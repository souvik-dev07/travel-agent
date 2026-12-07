"""Bridge between media discovery outputs and the existing trip-planning workflow.

Handles:
- Stripping raw transcripts / transient extraction objects for JSON-safe checkpoints.
- Resolving unambiguous media-derived stops (chronologically ordered) vs pausing for user
  selection when candidates are missing, conflicting, or overly ambiguous.
- Preserving truthful provenance ("verified_media" vs "media_inferred" — never marking
  transcript/Geocoder-only inferred places as independently verified).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel

from contracts.trips import TripBrief, is_placeholder_coordinates
from functions.media_analyzer.graph import _haversine_km, _is_same_physical_place, _normalize

_MAX_INFERRED_STOPS = 6
_MAX_COHERENT_SPAN_KM = 2500.0
_PHYSICAL_MERGE_RADIUS_KM = 2.5


def _as_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if isinstance(value, dict):
        return dict(value)
    return {}


def _as_list(value: Any) -> list[Any]:
    if isinstance(value, (list, tuple)):
        return list(value)
    return []


def _coerce_finite_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _coerce_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _extract_candidate_order_keys(
    candidate: dict[str, Any], fallback_index: int
) -> tuple[bool, float, bool, int, int]:
    evidence = _as_dict(candidate.get("evidence"))
    first_ts = _coerce_finite_float(evidence.get("first_mention_seconds"))
    mention_order = _coerce_int(evidence.get("mention_order"))
    return (
        first_ts is None,
        first_ts if first_ts is not None else 0.0,
        mention_order is None,
        mention_order if mention_order is not None else fallback_index,
        fallback_index,
    )


def _compact_evidence_quotes(candidate: dict[str, Any]) -> list[str]:
    evidence = _as_dict(candidate.get("evidence"))
    raw_quotes = evidence.get("evidence_quotes")
    quotes: list[str] = []
    if isinstance(raw_quotes, list):
        for q in raw_quotes:
            cleaned = str(q or "").strip()
            if cleaned and cleaned[:160] not in quotes:
                quotes.append(cleaned[:160])
            if len(quotes) >= 2:
                break
    if not quotes:
        for clue in _as_list(candidate.get("matched_clues")):
            cleaned = str(clue or "").strip()
            if cleaned and cleaned[:160] not in quotes:
                quotes.append(cleaned[:160])
            if len(quotes) >= 2:
                break
    return quotes


def _build_entry_identity(item: dict[str, Any]) -> dict[str, Any]:
    lat = _coerce_finite_float(item.get("latitude")) or 0.0
    lon = _coerce_finite_float(item.get("longitude")) or 0.0
    locality = str(item.get("locality") or "").strip()
    state = str(item.get("state") or "").strip()
    country = str(item.get("country") or "").strip()
    return {
        "name_norm": _normalize(str(item.get("name") or "")),
        "lat": lat,
        "lon": lon,
        "explicit_locality_norm": _normalize(locality),
        "state_norm": _normalize(state),
        "country_norm": _normalize(country),
    }


def _sanitize_metadata_fields(raw_meta: dict[str, Any]) -> dict[str, Any]:
    safe_meta: dict[str, Any] = {}
    for key in (
        "video_id",
        "author_name",
        "author_url",
        "source_provider",
        "language",
        "entity_extraction_status",
        "entity_extraction_limitation",
        "oembed_status",
        "oembed_error",
        "thumbnail_status",
        "thumbnail_error",
        "thumbnail_ocr_status",
        "caption_status",
        "caption_error",
    ):
        val = raw_meta.get(key)
        if isinstance(val, str) and val.strip():
            safe_meta[key] = val.strip()[:200]

    title = raw_meta.get("title")
    if isinstance(title, str) and title.strip():
        safe_meta["title"] = title.strip()[:200]

    desc = raw_meta.get("description_excerpt") or raw_meta.get("description")
    if isinstance(desc, str) and desc.strip():
        safe_meta["description_excerpt"] = " ".join(desc.split())[:300]
    return safe_meta


def sanitize_media_output_for_checkpoint(raw_media_result: dict[str, Any]) -> dict[str, Any]:
    """Strip raw transcripts and heavy binary fields before storing media state in checkpoints."""
    analyzed = _as_dict(raw_media_result.get("analyzed"))
    source_meta = _as_dict(analyzed.get("source_metadata"))
    safe_source_meta = _sanitize_metadata_fields(source_meta)

    raw_extracted = _as_list(source_meta.get("extracted_places"))
    safe_extracted: list[dict[str, Any]] = []
    for place in raw_extracted[:12]:
        pdata = _as_dict(place)
        if not pdata:
            continue
        compact_place: dict[str, Any] = {
            "query": str(pdata.get("query") or "")[:120],
            "place_name": str(pdata.get("place_name") or "")[:120],
            "source_field": str(pdata.get("source_field") or "metadata")[:32],
            "evidence_quote": str(pdata.get("evidence_quote") or "")[:160],
            "confidence": float(pdata.get("confidence", 0.0) or 0.0),
            "clue_type": str(pdata.get("clue_type") or "metadata")[:32],
        }
        if (mo := _coerce_int(pdata.get("mention_order"))) is not None:
            compact_place["mention_order"] = mo
        if (ts := _coerce_finite_float(pdata.get("first_mention_seconds"))) is not None:
            compact_place["first_mention_seconds"] = round(ts, 1)
        safe_extracted.append(compact_place)
    if safe_extracted:
        safe_source_meta["extracted_places"] = safe_extracted

    safe_analyzed: dict[str, Any] = {
        "job_id": str(analyzed.get("job_id") or ""),
        "status": str(analyzed.get("status") or "COMPLETED"),
        "primary_language": str(analyzed.get("primary_language") or "en-IN"),
        "overall_confidence": float(analyzed.get("overall_confidence", 0.0) or 0.0),
        "uncertainty": _as_dict(analyzed.get("uncertainty")),
        "models_used": _as_dict(analyzed.get("models_used")),
        "source_metadata": safe_source_meta,
    }

    location_graph = _as_dict(raw_media_result.get("location_graph"))
    safe_graph = {
        "job_id": str(location_graph.get("job_id") or ""),
        "analysis_job_id": str(location_graph.get("analysis_job_id") or ""),
        "candidates": [_as_dict(c) for c in _as_list(location_graph.get("candidates"))],
        "verified_locations": [
            _as_dict(c) for c in _as_list(location_graph.get("verified_locations"))
        ],
        "ambiguous_locations": [
            _as_dict(c) for c in _as_list(location_graph.get("ambiguous_locations"))
        ],
        "inaccessible_locations": [
            _as_dict(c) for c in _as_list(location_graph.get("inaccessible_locations"))
        ],
        "queries_attempted": int(location_graph.get("queries_attempted", 0) or 0),
        "geocoder_provider": str(location_graph.get("geocoder_provider") or ""),
    }

    verified_places = [_as_dict(p) for p in _as_list(raw_media_result.get("verified_places"))]
    top_media_meta = _sanitize_metadata_fields(_as_dict(raw_media_result.get("media_metadata")))

    sanitized: dict[str, Any] = {
        "url": str(raw_media_result.get("url") or ""),
        "verified_places": verified_places,
        "location_graph": safe_graph,
        "analyzed": safe_analyzed,
        "attempt_count": int(raw_media_result.get("attempt_count", 0) or 0),
    }
    if top_media_meta:
        sanitized["media_metadata"] = top_media_meta
    return sanitized


@dataclass(frozen=True)
class MediaDestinationResolution:
    """Decision record describing whether media stops can feed planning directly."""

    action: Literal["proceed", "needs_selection"]
    destination_source: Literal["verified_media", "media_inferred", "none"]
    planning_state: Literal["ready", "needs_destination_selection"]
    reason: str
    message: str
    selected_stops: list[dict[str, Any]]
    media_context: dict[str, Any]


def _build_media_context(
    *,
    media_output: dict[str, Any],
    destination_source: str,
    stops: list[dict[str, Any]],
) -> dict[str, Any]:
    analyzed = _as_dict(media_output.get("analyzed"))
    source_meta = _as_dict(analyzed.get("source_metadata"))
    title = str(source_meta.get("title") or "").strip()[:200]
    desc = str(
        source_meta.get("description_excerpt") or source_meta.get("description") or ""
    ).strip()
    desc_excerpt = " ".join(desc.split())[:300]
    compact_stops: list[dict[str, Any]] = []
    for stop in stops[:_MAX_INFERRED_STOPS]:
        compact_stop: dict[str, Any] = {
            "name": str(stop.get("name") or "")[:120],
            "locality": str(stop.get("locality") or "India")[:120],
            "verification_status": str(stop.get("verification_status") or "inferred"),
            "evidence_quotes": [
                str(q)[:160] for q in _as_list(stop.get("evidence_quotes"))[:2] if str(q).strip()
            ],
        }
        if (ts := _coerce_finite_float(stop.get("first_mention_seconds"))) is not None:
            compact_stop["first_mention_seconds"] = round(ts, 1)
        compact_stops.append(compact_stop)
    return {
        "source_url": str(media_output.get("url") or "")[:500],
        "title": title,
        "description_excerpt": desc_excerpt,
        "destination_source": destination_source,
        "stops": compact_stops,
    }


def _dedupe_usable_candidates(raw_candidates: list[Any]) -> list[dict[str, Any]]:
    deduped: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for raw in raw_candidates:
        cand = _as_dict(raw)
        name = str(cand.get("name") or "").strip()
        lat = _coerce_finite_float(cand.get("latitude"))
        lon = _coerce_finite_float(cand.get("longitude"))
        conf = _coerce_finite_float(cand.get("confidence"))
        if not name or is_placeholder_coordinates(lat, lon, conf):
            continue
        cid = str(cand.get("candidate_id") or "").strip()
        if cid and cid in seen_ids:
            continue

        identity = _build_entry_identity(cand)
        is_duplicate = False
        for existing in deduped:
            existing_id = _build_entry_identity(existing)
            if _is_same_physical_place(
                existing_id,
                incoming_name_norm=identity["name_norm"],
                incoming_lat=lat or 0.0,
                incoming_lon=lon or 0.0,
                incoming_explicit_loc=identity["explicit_locality_norm"],
                incoming_state=identity["state_norm"],
                incoming_country=identity["country_norm"],
            ):
                is_duplicate = True
                break
        if is_duplicate:
            continue
        if cid:
            seen_ids.add(cid)
        deduped.append(cand)
    return deduped


def resolve_media_trip_destinations(media_output: dict[str, Any]) -> MediaDestinationResolution:
    """Resolve media-discovered places into unambiguous itinerary stops or pause for selection."""
    location_graph = _as_dict(media_output.get("location_graph"))
    graph_candidates = [
        _as_dict(c) for c in _as_list(location_graph.get("candidates")) if _as_dict(c)
    ]
    cand_by_id = {
        str(c.get("candidate_id")): c for c in graph_candidates if c.get("candidate_id")
    }

    verified_stops: list[dict[str, Any]] = []
    for idx, raw_place in enumerate(_as_list(media_output.get("verified_places"))):
        place = _as_dict(raw_place)
        if place.get("verification_status") != "verified":
            continue
        lat = _coerce_finite_float(place.get("latitude"))
        lon = _coerce_finite_float(place.get("longitude"))
        conf = _coerce_finite_float(place.get("confidence"))
        name = str(place.get("primary_name") or "").strip()
        if not name or is_placeholder_coordinates(lat, lon, conf):
            continue
        reviewed = _as_list(place.get("candidates_reviewed"))
        reviewed_cand = _as_dict(reviewed[0]) if reviewed else {}
        if not reviewed_cand and cand_by_id:
            norm_name = _normalize(name)
            for cand in graph_candidates:
                if _normalize(str(cand.get("name") or "")) == norm_name:
                    reviewed_cand = cand
                    break
        evidence = _as_dict(reviewed_cand.get("evidence"))
        sort_key = _extract_candidate_order_keys(reviewed_cand, idx)
        stop_entry: dict[str, Any] = {
            "name": name,
            "locality": str(place.get("locality") or "India"),
            "latitude": lat,
            "longitude": lon,
            "confidence": round(min(float(conf or 0.9), 1.0), 2),
            "verification_status": "verified",
            "evidence_quotes": _compact_evidence_quotes(reviewed_cand)
            or [
                str(q)[:160]
                for q in _as_list(place.get("corroborating_evidence"))[:2]
                if str(q).strip()
            ],
            "first_mention_seconds": _coerce_finite_float(evidence.get("first_mention_seconds")),
            "_sort_key": sort_key,
        }
        verified_stops.append(stop_entry)

    if verified_stops:
        verified_stops.sort(key=lambda item: item["_sort_key"])
        for item in verified_stops:
            item.pop("_sort_key", None)
        media_context = _build_media_context(
            media_output=media_output,
            destination_source="verified_media",
            stops=verified_stops,
        )
        return MediaDestinationResolution(
            action="proceed",
            destination_source="verified_media",
            planning_state="ready",
            reason="resolved_verified",
            message=(
                f"Resolved {len(verified_stops)} verified destination"
                f"{'s' if len(verified_stops) != 1 else ''} from the linked media."
            ),
            selected_stops=verified_stops,
            media_context=media_context,
        )

    raw_pool = _as_list(location_graph.get("ambiguous_locations")) or graph_candidates
    usable = _dedupe_usable_candidates(raw_pool)

    # Prune broad state/country container candidates when specific stops exist inside that region
    if len(usable) >= 2:
        covered_states: set[str] = set()
        covered_countries: set[str] = set()
        specific_stops: list[dict[str, Any]] = []
        for cand in usable:
            name_n = _normalize(str(cand.get("name") or ""))
            state_n = _normalize(str(cand.get("state") or ""))
            country_n = _normalize(str(cand.get("country") or ""))
            if name_n and name_n != state_n and name_n != country_n:
                specific_stops.append(cand)
                if state_n:
                    covered_states.add(state_n)
                if country_n:
                    covered_countries.add(country_n)
        if specific_stops:
            filtered = [
                cand
                for cand in usable
                if not (
                    (
                        _normalize(str(cand.get("name") or "")) in covered_states
                        and _normalize(str(cand.get("name") or ""))
                        == _normalize(str(cand.get("state") or ""))
                    )
                    or (
                        _normalize(str(cand.get("name") or "")) in covered_countries
                        and _normalize(str(cand.get("name") or ""))
                        == _normalize(str(cand.get("country") or ""))
                    )
                )
            ]
            if filtered:
                usable = filtered

    if not usable:
        analyzed = _as_dict(media_output.get("analyzed"))
        source_meta = _as_dict(analyzed.get("source_metadata"))
        caption_status = str(source_meta.get("caption_status") or "").strip()
        extracted_places = _as_list(source_meta.get("extracted_places"))
        queries_attempted = _coerce_int(location_graph.get("queries_attempted")) or 0
        geocoder_provider = str(
            location_graph.get("geocoder_provider") or ""
        ).strip().casefold()

        if geocoder_provider == "none" and (extracted_places or queries_attempted > 0):
            reason = "geocoder_unconfigured"
            message = (
                "Place clues were extracted from the media, but geocoding is disabled "
                "(MEDIA_GEOCODER_PROVIDER=none). Enable Nominatim or enter destinations manually."
            )
        elif (
            caption_status in {"no_captions", "captions_blocked"}
            and queries_attempted == 0
            and not extracted_places
        ):
            reason = "no_captions"
            message = (
                "Public captions were unavailable for this video and no place names were found "
                "in its title or thumbnail. Enter destinations manually or try a captioned video."
            )
        elif queries_attempted == 0 and not extracted_places:
            reason = "no_place_clues"
            message = (
                "Captions and metadata were analyzed, but no explicit destination names were identified. "
                "Enter your destinations manually below."
            )
        else:
            reason = "no_geocoder_match"
            message = (
                "Place clues were extracted from the media, but none resolved to unambiguous "
                "map coordinates. Enter your destinations manually below."
            )

        return MediaDestinationResolution(
            action="needs_selection",
            destination_source="none",
            planning_state="needs_destination_selection",
            reason=reason,
            message=message,
            selected_stops=[],
            media_context={},
        )

    # Check same-name conflict across distinct physical places (e.g., MG Road in Bengaluru vs Pune)
    names_seen: dict[str, list[dict[str, Any]]] = {}
    for cand in usable:
        names_seen.setdefault(_normalize(str(cand.get("name") or "")), []).append(cand)
    conflicting_names = [
        group[0].get("name") for norm, group in names_seen.items() if norm and len(group) > 1
    ]
    if conflicting_names:
        return MediaDestinationResolution(
            action="needs_selection",
            destination_source="none",
            planning_state="needs_destination_selection",
            reason="conflicting_candidates",
            message=(
                f"Found {len(usable)} candidate locations, including multiple distinct places named "
                f"{', '.join(str(n) for n in conflicting_names[:3])}. "
                "Select the intended stop(s) or enter destinations manually."
            ),
            selected_stops=[],
            media_context={},
        )

    # Check if a single ambiguous query/clue split into genuinely distinct destinations (>15 km or different localities)
    clue_owners: dict[str, list[int]] = {}
    candidate_clues: list[set[str]] = []
    for idx, cand in enumerate(usable):
        norm_clues = {
            _normalize(str(clue))
            for clue in _as_list(cand.get("matched_clues"))
            if _normalize(str(clue))
        }
        candidate_clues.append(norm_clues)
        for clue in norm_clues:
            clue_owners.setdefault(clue, []).append(idx)

    drop_indices: set[int] = set()
    for _clue, owners in clue_owners.items():
        if len(owners) <= 1 or not any(len(candidate_clues[idx]) <= 1 for idx in owners):
            continue
        is_far_or_distinct_locality = False
        for a_i in range(len(owners)):
            for b_i in range(a_i + 1, len(owners)):
                ca = usable[owners[a_i]]
                cb = usable[owners[b_i]]
                dist = _haversine_km(
                    float(ca["latitude"]),
                    float(ca["longitude"]),
                    float(cb["latitude"]),
                    float(cb["longitude"]),
                )
                loc_a = _normalize(str(ca.get("locality") or ""))
                loc_b = _normalize(str(cb.get("locality") or ""))
                state_a = _normalize(str(ca.get("state") or ""))
                state_b = _normalize(str(cb.get("state") or ""))
                if (
                    dist > 15.0
                    or (state_a and state_b and state_a != state_b)
                    or (loc_a and loc_b and loc_a != loc_b)
                ):
                    is_far_or_distinct_locality = True
                    break
            if is_far_or_distinct_locality:
                break
        if is_far_or_distinct_locality:
            return MediaDestinationResolution(
                action="needs_selection",
                destination_source="none",
                planning_state="needs_destination_selection",
                reason="conflicting_candidates",
                message=(
                    f"Found {len(usable)} candidate locations where a clue matched multiple distinct places. "
                    "Select the intended stop(s) or enter destinations manually."
                ),
                selected_stops=[],
                media_context={},
            )
        ranked_owners = sorted(
            owners,
            key=lambda i: (
                float(usable[i].get("confidence", 0.0) or 0.0),
                1 if _normalize(str(usable[i].get("name") or "")) == _clue else 0,
            ),
            reverse=True,
        )
        drop_indices.update(ranked_owners[1:])

    if drop_indices:
        usable = [cand for idx, cand in enumerate(usable) if idx not in drop_indices]

    # Check count, cross-country scatter, or extreme geographic spread
    distinct_countries = {
        _normalize(str(cand.get("country") or ""))
        for cand in usable
        if _normalize(str(cand.get("country") or ""))
    }
    if len(distinct_countries) > 1:
        return MediaDestinationResolution(
            action="needs_selection",
            destination_source="none",
            planning_state="needs_destination_selection",
            reason="ambiguous_candidates",
            message=(
                "Media clues span multiple countries and cannot be auto-scheduled safely. "
                "Select the intended stop(s) or enter destinations manually."
            ),
            selected_stops=[],
            media_context={},
        )

    if len(usable) > _MAX_INFERRED_STOPS:
        return MediaDestinationResolution(
            action="needs_selection",
            destination_source="none",
            planning_state="needs_destination_selection",
            reason="ambiguous_candidates",
            message=(
                f"Found {len(usable)} candidate places, which is too many to auto-select reliably. "
                "Pick up to 6 stops or enter destinations manually."
            ),
            selected_stops=[],
            media_context={},
        )

    max_span_km = 0.0
    for i in range(len(usable)):
        for j in range(i + 1, len(usable)):
            dist = _haversine_km(
                float(usable[i]["latitude"]),
                float(usable[i]["longitude"]),
                float(usable[j]["latitude"]),
                float(usable[j]["longitude"]),
            )
            if dist > max_span_km:
                max_span_km = dist
    if max_span_km > _MAX_COHERENT_SPAN_KM:
        return MediaDestinationResolution(
            action="needs_selection",
            destination_source="none",
            planning_state="needs_destination_selection",
            reason="ambiguous_candidates",
            message=(
                "Resolved candidates are too far apart to assume a single coherent itinerary. "
                "Select your intended stops or enter destinations manually."
            ),
            selected_stops=[],
            media_context={},
        )

    has_timestamps = any(
        _coerce_finite_float(_as_dict(cand.get("evidence")).get("first_mention_seconds")) is not None
        for cand in usable
    )
    if has_timestamps:
        ordered = sorted(
            enumerate(usable),
            key=lambda pair: _extract_candidate_order_keys(pair[1], pair[0]),
        )
    else:
        ordered = sorted(
            enumerate(usable),
            key=lambda pair: (
                _coerce_int(_as_dict(pair[1].get("evidence")).get("mention_order")) is None,
                _coerce_int(_as_dict(pair[1].get("evidence")).get("mention_order")) or pair[0],
                -float(_coerce_finite_float(pair[1].get("confidence")) or 0.0),
                pair[0],
            ),
        )
    inferred_stops: list[dict[str, Any]] = []
    for _, cand in ordered:
        evidence = _as_dict(cand.get("evidence"))
        conf = _coerce_finite_float(cand.get("confidence")) or 0.65
        stop_entry = {
            "name": str(cand["name"]).strip(),
            "locality": str(cand.get("locality") or cand.get("state") or cand.get("country") or "India"),
            "latitude": float(cand["latitude"]),
            "longitude": float(cand["longitude"]),
            "confidence": round(min(conf, 0.75), 2),
            "verification_status": "inferred",
            "evidence_quotes": _compact_evidence_quotes(cand),
            "first_mention_seconds": _coerce_finite_float(evidence.get("first_mention_seconds")),
        }
        inferred_stops.append(stop_entry)

    media_context = _build_media_context(
        media_output=media_output,
        destination_source="media_inferred",
        stops=inferred_stops,
    )
    return MediaDestinationResolution(
        action="proceed",
        destination_source="media_inferred",
        planning_state="ready",
        reason="resolved_inferred",
        message=(
            f"Inferred {len(inferred_stops)} destination stop"
            f"{'s' if len(inferred_stops) != 1 else ''} from linked media clues (unverified)."
        ),
        selected_stops=inferred_stops,
        media_context=media_context,
    )


def build_brief_from_media_seed(
    trip_seed: dict[str, Any],
    resolved_stops: list[dict[str, Any]],
) -> dict[str, Any]:
    """Assemble and validate a canonical TripBrief from a user seed and media-resolved stops."""
    if not resolved_stops:
        raise ValueError("At least one resolved destination is required to build a trip brief.")

    raw_start = trip_seed["start_date"]
    raw_end = trip_seed["end_date"]
    start_dt = raw_start if isinstance(raw_start, date) else date.fromisoformat(str(raw_start))
    end_dt = raw_end if isinstance(raw_end, date) else date.fromisoformat(str(raw_end))
    total_nights = max(1, (end_dt - start_dt).days)
    base_days, extra_days = divmod(total_nights, len(resolved_stops))

    destinations_payload: list[dict[str, Any]] = []
    for idx, stop in enumerate(resolved_stops):
        stay_days = max(1, base_days + (1 if idx < extra_days else 0))
        destinations_payload.append(
            {
                "name": str(stop["name"]),
                "latitude": float(stop["latitude"]),
                "longitude": float(stop["longitude"]),
                "confidence": float(stop.get("confidence", 0.7) or 0.7),
                "stay_days": stay_days,
            }
        )

    brief_input = {
        "origin_name": trip_seed["origin_name"],
        "origin_lat": trip_seed["origin_lat"],
        "origin_lng": trip_seed["origin_lng"],
        "destinations": destinations_payload,
        "start_date": start_dt,
        "end_date": end_dt,
        "adults": trip_seed.get("adults", 1),
        "rooms": trip_seed.get("rooms", 1),
        "preferred_modes": trip_seed.get("preferred_modes", ["car_petrol"]),
        "target_budget": trip_seed.get("target_budget"),
        "dietary_preferences": trip_seed.get("dietary_preferences", []),
        "accessibility_requirements": trip_seed.get("accessibility_requirements", []),
        "hard_constraints": trip_seed.get("hard_constraints", []),
    }
    validated = TripBrief.model_validate(brief_input)
    return validated.model_dump(mode="json")
