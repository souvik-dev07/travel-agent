"""Evidence-backed location candidate resolution for analyzed media."""

from __future__ import annotations

import logging
import math
import re
from typing import Any

from config.config import get_settings
from contracts.media import (
    LocationCandidate,
    LocationVerificationStatus,
    MediaAnalyzed,
    MediaLocationGraph,
    VerifiedPlace,
)
from functions.media_analyzer.geocoding import NominatimGeocoder

logger = logging.getLogger(__name__)


def _normalize(value: str) -> str:
    return " ".join(re.sub(r"[^\w\s]", " ", value.casefold()).split())


def _text_match(query: str, candidate_name: str, display_name: str) -> float:
    normalized_query = _normalize(query)
    normalized_name = _normalize(candidate_name)
    normalized_display = _normalize(display_name)
    if normalized_query and normalized_name and normalized_query == normalized_name:
        return 1.0
    if normalized_query and normalized_name and (
        normalized_query in normalized_name
        or (len(normalized_name) >= 4 and normalized_name in normalized_query)
    ):
        return 0.93
    if normalized_query and normalized_query in normalized_display:
        return 0.82
    query_tokens = set(normalized_query.split())
    candidate_tokens = set(f"{normalized_name} {normalized_display}".split())
    if not query_tokens:
        return 0.0
    overlap = len(query_tokens & candidate_tokens) / len(query_tokens)
    return overlap if overlap >= 0.8 else 0.0


_PHYSICAL_PLACE_MERGE_RADIUS_KM = 2.5
_OSM_TYPE_PRIORITY = {"relation": 0, "way": 1, "node": 2}


def _clue_provenance_label(clue_type: str, source_field: str | None = None) -> str:
    if clue_type == "thumbnail_ocr" or source_field == "thumbnail_ocr":
        return "thumbnail_ocr"
    if clue_type == "text_ocr" or source_field == "ocr":
        return "frame_ocr"
    if clue_type == "text_asr" or source_field == "transcript":
        return "caption"
    if source_field in {"title", "description"}:
        return source_field
    return "metadata"


def _verification_modality(clue_type: str) -> str:
    """Group dependent text/audio/thumbnail signals so YouTube text alone never fakes multi-modal verification."""
    if clue_type == "text_ocr":
        return "ocr"
    if clue_type == "visual":
        return "visual"
    return "text_audio"


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_radius_km = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lon / 2.0) ** 2
    )
    return earth_radius_km * 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _extract_address_parts(result: dict[str, Any]) -> tuple[str, str, str, str]:
    address = result.get("address")
    addr = address if isinstance(address, dict) else {}
    explicit_locality = str(
        addr.get("city")
        or addr.get("town")
        or addr.get("village")
        or addr.get("municipality")
        or ""
    ).strip()
    state = str(addr.get("state") or "").strip()
    country = str(addr.get("country") or "India").strip()
    display_locality = explicit_locality or state or "India"
    return (
        display_locality,
        _normalize(explicit_locality),
        _normalize(state),
        _normalize(country),
    )


def _canonical_osm_rank(osm_type: str, osm_id: Any) -> tuple[int, str]:
    priority = _OSM_TYPE_PRIORITY.get(osm_type.casefold(), 3)
    id_str = str(osm_id) if osm_id is not None else ""
    return priority, id_str


def _is_same_physical_place(
    existing: dict[str, Any],
    *,
    incoming_name_norm: str,
    incoming_lat: float,
    incoming_lon: float,
    incoming_explicit_loc: str,
    incoming_state: str,
    incoming_country: str,
) -> bool:
    if not incoming_name_norm or existing["name_norm"] != incoming_name_norm:
        return False
    if existing["country_norm"] and incoming_country and existing["country_norm"] != incoming_country:
        return False
    if existing["state_norm"] and incoming_state and existing["state_norm"] != incoming_state:
        return False
    if (
        existing["explicit_locality_norm"]
        and incoming_explicit_loc
        and existing["explicit_locality_norm"] != incoming_explicit_loc
    ):
        return False
    return (
        _haversine_km(existing["lat"], existing["lon"], incoming_lat, incoming_lon)
        <= _PHYSICAL_PLACE_MERGE_RADIUS_KM
    )


_GENERIC_LANDMARK_TOKENS = frozenset(
    {
        "temple",
        "mandir",
        "masjid",
        "church",
        "cathedral",
        "gurudwara",
        "fort",
        "palace",
        "mahal",
        "qila",
        "haveli",
        "falls",
        "waterfalls",
        "lake",
        "river",
        "ghat",
        "valley",
        "peak",
        "pass",
        "sanctuary",
        "national park",
        "tiger reserve",
        "zoo",
        "beach",
        "hill",
        "hills",
        "monastery",
        "caves",
        "island",
    }
)


def _find_segment_mention_seconds(analyzed: MediaAnalyzed, query: str) -> float | None:
    norm_q = _normalize(query)
    if not norm_q or not analyzed.asr_segments:
        return None
    for seg in sorted(analyzed.asr_segments, key=lambda s: float(s.start_time)):
        if norm_q in _normalize(seg.transcript or ""):
            return round(float(seg.start_time), 1)
    return None


class LocationGraphBuilder:
    """Uses geographic lookup only to corroborate observed media clues."""

    def __init__(self, geocoder: Any | None = None) -> None:
        self._geocoder = geocoder

    async def build_graph(self, analyzed: MediaAnalyzed) -> MediaLocationGraph:
        provider_name = get_settings().MEDIA_GEOCODER_PROVIDER
        if provider_name == "none":
            return MediaLocationGraph(
                job_id=analyzed.job_id,
                analysis_job_id=analyzed.job_id,
                queries_attempted=0,
                geocoder_provider="none",
            )
        geocoder = self._geocoder or NominatimGeocoder()
        clues_by_query: dict[str, list[dict[str, Any]]] = {}

        extracted_places = (
            analyzed.source_metadata.get("extracted_places")
            if isinstance(analyzed.source_metadata, dict)
            else None
        )
        if isinstance(extracted_places, list) and extracted_places:
            for idx, item in enumerate(extracted_places):
                if not isinstance(item, dict):
                    continue
                query = str(item.get("query") or "").strip()
                normalized = _normalize(query)
                if 3 <= len(normalized) <= 100:
                    raw_ts = item.get("first_mention_seconds")
                    first_ts = (
                        float(raw_ts)
                        if isinstance(raw_ts, (int, float))
                        and not isinstance(raw_ts, bool)
                        and math.isfinite(float(raw_ts))
                        else None
                    )
                    raw_order = item.get("mention_order")
                    mention_order = (
                        int(raw_order)
                        if isinstance(raw_order, int) and not isinstance(raw_order, bool)
                        else idx
                    )
                    clues_by_query.setdefault(normalized, []).append(
                        {
                            "clue_type": str(item.get("clue_type") or "metadata"),
                            "source_field": str(item.get("source_field") or "metadata"),
                            "confidence": float(item.get("confidence", 0.7) or 0.7),
                            "evidence_quote": str(item.get("evidence_quote") or query),
                            "mention_order": mention_order,
                            "first_mention_seconds": first_ts,
                        }
                    )
        else:
            fallback_conf = min(float(analyzed.overall_confidence or 0.75), 0.75)
            fallback_order = 0
            for landmark in analyzed.fused_clues.landmarks_identified:
                normalized_lm = _normalize(landmark)
                if (
                    3 <= len(normalized_lm) <= 100
                    and normalized_lm not in _GENERIC_LANDMARK_TOKENS
                ):
                    clues_by_query.setdefault(normalized_lm, []).append(
                        {
                            "clue_type": "text_asr" if analyzed.asr_segments else "metadata",
                            "source_field": "transcript" if analyzed.asr_segments else "title",
                            "confidence": fallback_conf,
                            "evidence_quote": landmark.strip(),
                            "mention_order": fallback_order,
                            "first_mention_seconds": _find_segment_mention_seconds(
                                analyzed, landmark
                            ),
                        }
                    )
                    fallback_order += 1

            clue_type_by_text = {
                _normalize(c.text_content): c for c in analyzed.fused_clues.clues if c.text_content
            }
            for signage in analyzed.fused_clues.signage_texts:
                normalized_sign = _normalize(signage)
                if 3 <= len(normalized_sign) <= 100 and len(normalized_sign.split()) <= 5:
                    matched_clue = clue_type_by_text.get(normalized_sign)
                    ctype = matched_clue.clue_type if matched_clue else "text_ocr"
                    sfield = matched_clue.provenance if matched_clue else "ocr"
                    clues_by_query.setdefault(normalized_sign, []).append(
                        {
                            "clue_type": ctype,
                            "source_field": sfield,
                            "confidence": float(matched_clue.confidence) if matched_clue else fallback_conf,
                            "evidence_quote": signage.strip(),
                            "mention_order": fallback_order,
                            "first_mention_seconds": (
                                matched_clue.source_timestamp_seconds if matched_clue else None
                            ),
                        }
                    )
                    fallback_order += 1

            for keyword in analyzed.fused_clues.audio_keywords:
                normalized_kw = _normalize(keyword)
                if 3 <= len(normalized_kw) <= 100:
                    clues_by_query.setdefault(normalized_kw, []).append(
                        {
                            "clue_type": "text_asr",
                            "source_field": "transcript",
                            "confidence": fallback_conf,
                            "evidence_quote": keyword.strip(),
                            "mention_order": fallback_order,
                            "first_mention_seconds": _find_segment_mention_seconds(
                                analyzed, keyword
                            ),
                        }
                    )
                    fallback_order += 1

            if not clues_by_query:
                for clue in analyzed.fused_clues.clues:
                    query = clue.text_content.strip()
                    normalized = _normalize(query)
                    if 3 <= len(normalized) <= 100 and 1 <= len(normalized.split()) <= 4:
                        clues_by_query.setdefault(normalized, []).append(
                            {
                                "clue_type": clue.clue_type,
                                "source_field": clue.provenance,
                                "confidence": float(clue.confidence),
                                "evidence_quote": query,
                                "mention_order": fallback_order,
                                "first_mention_seconds": clue.source_timestamp_seconds,
                            }
                        )
                        fallback_order += 1

        entries: list[dict[str, Any]] = []
        osm_index: dict[str, dict[str, Any]] = {}
        ranked_queries = sorted(
            clues_by_query.items(),
            key=lambda item: (
                1 if 1 <= len(item[0].split()) <= 5 else 0,
                len(item[0].split()),
                len(item[0]),
            ),
            reverse=True,
        )
        selected_queries = ranked_queries[:6]
        for query, source_clues in selected_queries:
            results = await geocoder.search(query)
            scored_results: list[tuple[float, dict[str, Any], float, float]] = []
            for result in results:
                name = str(result.get("name") or "").strip()
                display_name = str(result.get("display_name") or name).strip()
                match_score = _text_match(query, name, display_name)
                if match_score == 0:
                    continue
                try:
                    lat = float(result["lat"])
                    lon = float(result["lon"])
                except (KeyError, TypeError, ValueError):
                    continue
                if not (math.isfinite(lat) and math.isfinite(lon)):
                    continue
                scored_results.append((match_score, result, lat, lon))

            has_strong_name_match = any(score >= 0.93 for score, _, _, _ in scored_results)
            if has_strong_name_match:
                scored_results = [
                    item for item in scored_results if item[0] >= 0.90
                ]

            for match_score, result, lat, lon in scored_results:
                name = str(result.get("name") or "").strip()
                display_name = str(result.get("display_name") or name).strip()

                osm_id = result.get("osm_id")
                osm_type = str(result.get("osm_type") or "place")
                osm_key = f"{osm_type}:{osm_id}" if osm_id else f"{lat:.6f}:{lon:.6f}"
                candidate_name = str(name or display_name or "Unknown place")
                name_norm = _normalize(candidate_name)
                display_locality, explicit_loc_norm, state_norm, country_norm = (
                    _extract_address_parts(result)
                )
                rank = _canonical_osm_rank(osm_type, osm_id)

                entry = osm_index.get(osm_key)
                if entry is None:
                    for existing in entries:
                        if _is_same_physical_place(
                            existing,
                            incoming_name_norm=name_norm,
                            incoming_lat=lat,
                            incoming_lon=lon,
                            incoming_explicit_loc=explicit_loc_norm,
                            incoming_state=state_norm,
                            incoming_country=country_norm,
                        ):
                            entry = existing
                            break

                if entry is None:
                    entry = {
                        "candidate_id": osm_key,
                        "rank": rank,
                        "result": result,
                        "name_norm": name_norm,
                        "lat": lat,
                        "lon": lon,
                        "display_locality": display_locality,
                        "explicit_locality_norm": explicit_loc_norm,
                        "state_norm": state_norm,
                        "country_norm": country_norm,
                        "osm_refs": {osm_key},
                        "signals": {},
                        "modalities": set(),
                        "clue_provenance": set(),
                        "queries": [],
                        "evidence_quotes": set(),
                        "mention_order": None,
                        "first_mention_seconds": None,
                    }
                    entries.append(entry)
                    osm_index[osm_key] = entry
                else:
                    entry["osm_refs"].add(osm_key)
                    osm_index[osm_key] = entry
                    if rank < entry["rank"] or (
                        not entry["explicit_locality_norm"] and explicit_loc_norm
                    ):
                        entry["candidate_id"] = osm_key
                        entry["rank"] = rank
                        entry["result"] = result
                        entry["lat"] = lat
                        entry["lon"] = lon
                        entry["display_locality"] = display_locality
                        if explicit_loc_norm:
                            entry["explicit_locality_norm"] = explicit_loc_norm
                        if state_norm:
                            entry["state_norm"] = state_norm
                        if country_norm:
                            entry["country_norm"] = country_norm

                for clue_entry in source_clues:
                    ctype = clue_entry["clue_type"]
                    entry["signals"][ctype] = max(
                        float(clue_entry["confidence"]),
                        entry["signals"].get(ctype, 0.0),
                    )
                    entry["modalities"].add(_verification_modality(ctype))
                    entry["clue_provenance"].add(
                        _clue_provenance_label(ctype, clue_entry.get("source_field"))
                    )
                    quote = str(clue_entry.get("evidence_quote") or "").strip()
                    if quote:
                        entry["evidence_quotes"].add(quote[:160])
                    clue_order = clue_entry.get("mention_order")
                    if isinstance(clue_order, int) and (
                        entry["mention_order"] is None or clue_order < entry["mention_order"]
                    ):
                        entry["mention_order"] = clue_order
                    clue_ts = clue_entry.get("first_mention_seconds")
                    if isinstance(clue_ts, (int, float)) and (
                        entry["first_mention_seconds"] is None
                        or float(clue_ts) < entry["first_mention_seconds"]
                    ):
                        entry["first_mention_seconds"] = float(clue_ts)
                entry["queries"].append((query, match_score))

        candidates: list[LocationCandidate] = []
        verified_places: list[VerifiedPlace] = []
        verified_candidate_ids: set[str] = set()
        for entry in entries:
            candidate_id = str(entry["candidate_id"])
            result = entry["result"]
            address = result.get("address", {})
            signals: dict[str, float] = entry["signals"]
            independent_modalities = len(entry["modalities"])
            match_score = max(score for _, score in entry["queries"])
            confidence = max(signals.values(), default=0.0) * match_score
            if independent_modalities >= 2:
                confidence = min(0.99, confidence + 0.12)
            candidate_name = str(result.get("name") or result.get("display_name") or "Unknown place")
            locality = str(entry["display_locality"])
            country = str(address.get("country") or "India")
            signal_names = sorted(signals)
            evidence_quotes = sorted(entry["evidence_quotes"])
            deduped_clues = list(dict.fromkeys(query for query, _ in entry["queries"]))
            is_verified = independent_modalities >= 2 and confidence >= 0.8
            explanation = (
                f"Nominatim matched observed media text; corroborated by "
                f"{', '.join(signal_names) or 'no independent signals'}."
                if is_verified
                else (
                    f"Nominatim matched text clue(s) ({', '.join(signal_names) or 'text'}); "
                    "remains unverified because independent visual or OCR evidence is required."
                )
            )
            evidence_payload: dict[str, Any] = {
                "geocoder": "nominatim",
                "osm_type": result.get("osm_type"),
                "osm_id": result.get("osm_id"),
                "display_name": result.get("display_name"),
                "independent_modalities": signal_names,
                "verification_modalities": sorted(entry["modalities"]),
                "clue_provenance": sorted(entry["clue_provenance"]),
                "evidence_quotes": evidence_quotes,
            }
            if len(entry["osm_refs"]) > 1:
                evidence_payload["merged_osm_refs"] = sorted(entry["osm_refs"])
            if entry["mention_order"] is not None:
                evidence_payload["mention_order"] = entry["mention_order"]
            if entry["first_mention_seconds"] is not None:
                evidence_payload["first_mention_seconds"] = round(
                    float(entry["first_mention_seconds"]), 1
                )

            candidate = LocationCandidate(
                candidate_id=candidate_id,
                name=candidate_name,
                locality=locality,
                state=address.get("state"),
                country=country,
                latitude=float(entry["lat"]),
                longitude=float(entry["lon"]),
                confidence=round(confidence, 2),
                match_type=(
                    "fused"
                    if independent_modalities >= 2
                    else "ocr_text"
                    if ("text_ocr" in signals or "thumbnail_ocr" in signals)
                    else "metadata"
                    if "metadata" in signals and "text_asr" not in signals
                    else "asr_text"
                ),
                matched_clues=deduped_clues,
                evidence=evidence_payload,
                explanation=explanation,
            )
            candidates.append(candidate)
            if is_verified:
                verified_candidate_ids.add(candidate.candidate_id)
                verified_places.append(
                    VerifiedPlace(
                        primary_name=candidate_name,
                        locality=locality,
                        latitude=candidate.latitude,
                        longitude=candidate.longitude,
                        confidence=round(confidence, 2),
                        verification_status=LocationVerificationStatus.VERIFIED,
                        corroborating_evidence=candidate.matched_clues,
                        candidates_reviewed=[candidate],
                    )
                )

        candidates.sort(key=lambda candidate: candidate.confidence, reverse=True)
        verified_places.sort(key=lambda place: place.confidence, reverse=True)
        verified_candidates = [
            candidate for candidate in candidates if candidate.candidate_id in verified_candidate_ids
        ]
        ambiguous = [
            candidate for candidate in candidates if candidate.candidate_id not in verified_candidate_ids
        ]
        logger.info(
            "Media location graph resolved: queries=%d candidates=%d verified=%d ambiguous=%d",
            min(len(ranked_queries), 5),
            len(candidates),
            len(verified_candidates),
            len(ambiguous),
        )
        return MediaLocationGraph(
            job_id=analyzed.job_id,
            analysis_job_id=analyzed.job_id,
            candidates=candidates,
            verified_locations=verified_candidates,
            ambiguous_locations=ambiguous,
            inaccessible_locations=[],
            queries_attempted=len(selected_queries),
            geocoder_provider=provider_name,
        )
