"""Routing matrix and geometry adapter for route optimization (OSRM and Google Routes)."""

from __future__ import annotations

import json
import math
from typing import Any

import httpx

from config.config import get_settings

_ELEMENTS_PER_REQUEST = 100


def _osrm_exclude_param(request: dict[str, object] | None) -> str | None:
    if not request:
        return None
    options = [
        name
        for enabled, name in (
            (request.get("avoid_tolls"), "toll"),
            (request.get("avoid_highways"), "motorway"),
            (request.get("avoid_ferries"), "ferry"),
        )
        if enabled
    ]
    return ",".join(options) if options else None


def _route_modifiers(request: dict[str, object] | None) -> dict[str, bool]:
    request = request or {}
    return {
        "avoidTolls": bool(request.get("avoid_tolls")),
        "avoidHighways": bool(request.get("avoid_highways")),
        "avoidFerries": bool(request.get("avoid_ferries")),
    }


def _waypoint(coordinate: tuple[float, float]) -> dict[str, object]:
    return {
        "waypoint": {
            "location": {
                "latLng": {
                    "latitude": coordinate[0],
                    "longitude": coordinate[1],
                }
            }
        }
    }


def _duration_seconds(value: object) -> int:
    if not isinstance(value, str) or not value.endswith("s"):
        raise RuntimeError("Google Routes returned an invalid duration.")
    try:
        return int(float(value[:-1]))
    except ValueError as exc:
        raise RuntimeError("Google Routes returned an invalid duration.") from exc


def _provider_http_error(response: httpx.Response, product: str) -> RuntimeError:
    try:
        message = response.json()["error"]["message"]
    except (ValueError, KeyError, TypeError):
        message = f"HTTP {response.status_code}"
    return RuntimeError(f"Google Routes {product} request failed: {message}")


def _redact_osrm_secret(message: str, api_key: str | None) -> str:
    if api_key and api_key.strip():
        return message.replace(api_key.strip(), "[REDACTED]")
    return message


def _resolve_osrm_config(
    settings: Any,
    mode: str,
) -> tuple[str, str, dict[str, str], str | None]:
    raw_key = getattr(settings, "OSRM_API_KEY", None)
    api_key = raw_key.strip() if isinstance(raw_key, str) and raw_key.strip() else None
    base_url = str(getattr(settings, "OSRM_BASE_URL", "https://router.project-osrm.org")).rstrip("/")

    if api_key and "router.project-osrm.org" in base_url:
        base_url = "https://osrmroute.com/api/v1/osrm"
    if "osrmroute.com" in base_url and not base_url.endswith("/api/v1/osrm"):
        base_url = f"{base_url}/api/v1/osrm"

    profile = "walking" if ("osrmroute.com" in base_url and mode == "foot") else mode
    headers = (
        {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
        if api_key
        else {}
    )
    return base_url, profile, headers, api_key


async def _get_osrm_transit_matrix(
    coordinates: list[tuple[float, float]],
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    route_options: dict[str, object] | None = None,
    mode: str = "driving",
) -> tuple[list[list[int]], list[list[float]]]:
    """Fetch transit matrix from OpenStreetMap / OSRM table service."""
    settings = get_settings()
    base_url, profile, headers, api_key = _resolve_osrm_config(settings, mode)
    if not coordinates:
        raise ValueError("At least one coordinate is required to build a route matrix.")

    size = len(coordinates)
    time_matrix = [[0] * size for _ in range(size)]
    distance_matrix = [[0.0] * size for _ in range(size)]

    coords_str = ";".join(f"{coord[1]:.6f},{coord[0]:.6f}" for coord in coordinates)
    url = f"{base_url}/table/v1/{profile}/{coords_str}?annotations=duration,distance"
    exclude = _osrm_exclude_param(route_options)
    if exclude:
        url = f"{url}&exclude={exclude}"

    async with httpx.AsyncClient(
        timeout=max(float(settings.HTTP_REQUEST_TIMEOUT_SECONDS), 30.0),
        trust_env=False,
        transport=transport,
    ) as client:
        try:
            response = await client.get(url, headers=headers)
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise RuntimeError(f"OSRM table request failed: HTTP {exc.response.status_code}") from None
        except httpx.RequestError as exc:
            safe_exc = _redact_osrm_secret(str(exc), api_key)
            raise RuntimeError(
                f"OSRM table request network error ({type(exc).__name__}): {safe_exc}"
            ) from None

    data = response.json()
    if data.get("code") != "Ok":
        raise RuntimeError(f"OSRM returned error code: {data.get('code')}")

    durations = data.get("durations", [])
    distances = data.get("distances", [])

    for i in range(size):
        for j in range(size):
            if i == j:
                continue
            dur = durations[i][j] if i < len(durations) and j < len(durations[i]) else None
            dist = distances[i][j] if i < len(distances) and j < len(distances[i]) else None
            if dur is not None and dist is not None:
                time_matrix[i][j] = max(1, int(round(dur / 60.0)))
                distance_matrix[i][j] = round(dist / 1000.0, 2)
            else:
                time_matrix[i][j] = 9999
                distance_matrix[i][j] = 9999.0

    return time_matrix, distance_matrix


async def _get_google_transit_matrix(
    coordinates: list[tuple[float, float]],
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    route_options: dict[str, object] | None = None,
) -> tuple[list[list[int]], list[list[float]]]:
    """Fetch driving durations and distances from Google Maps Distance Matrix."""
    settings = get_settings()
    if not settings.GOOGLE_MAPS_API_KEY:
        raise RuntimeError("GOOGLE_MAPS_API_KEY is required for route optimization.")
    if not coordinates:
        raise ValueError("At least one coordinate is required to build a route matrix.")

    size = len(coordinates)
    time_matrix = [[0] * size for _ in range(size)]
    distance_matrix = [[0.0] * size for _ in range(size)]
    chunk_size = int(_ELEMENTS_PER_REQUEST**0.5)
    async with httpx.AsyncClient(
        timeout=settings.HTTP_REQUEST_TIMEOUT_SECONDS,
        trust_env=False,
        transport=transport,
    ) as client:
        for origin_start in range(0, size, chunk_size):
            origin_end = min(origin_start + chunk_size, size)
            for destination_start in range(0, size, chunk_size):
                destination_end = min(destination_start + chunk_size, size)
                origins = coordinates[origin_start:origin_end]
                destinations = coordinates[destination_start:destination_end]
                if len(origins) * len(destinations) > _ELEMENTS_PER_REQUEST:
                    raise RuntimeError("Route matrix request exceeded the provider element limit.")
                try:
                    body: dict[str, object] = {
                        "origins": [_waypoint(coordinate) for coordinate in origins],
                        "destinations": [_waypoint(coordinate) for coordinate in destinations],
                        "travelMode": "DRIVE",
                        "routingPreference": "TRAFFIC_AWARE",
                    }
                    modifiers = _route_modifiers(route_options)
                    if any(modifiers.values()):
                        body["routeModifiers"] = modifiers
                    response = await client.post(
                        settings.GOOGLE_MAPS_MATRIX_URL,
                        headers={
                            "X-Goog-Api-Key": settings.GOOGLE_MAPS_API_KEY,
                            "X-Goog-FieldMask": (
                                "originIndex,destinationIndex,"
                                "condition,distanceMeters,duration"
                            ),
                            "Content-Type": "application/json",
                        },
                        json=body,
                    )
                    response.raise_for_status()
                except httpx.HTTPStatusError as exc:
                    raise _provider_http_error(exc.response, "matrix") from None
                except httpx.RequestError:
                    raise RuntimeError("Google Maps route request failed.") from None
                entries = [
                    json.loads(line)
                    for line in response.text.splitlines()
                    if line.strip()
                ]
                expected = len(origins) * len(destinations)
                if len(entries) != expected:
                    raise RuntimeError("Google Routes returned an incomplete route matrix.")
                for entry in entries:
                    try:
                        local_origin = int(entry["originIndex"])
                        local_destination = int(entry["destinationIndex"])
                        distance = float(entry["distanceMeters"])
                        duration = _duration_seconds(entry["duration"])
                    except (KeyError, TypeError, ValueError) as exc:
                        raise RuntimeError(
                            "Google Routes returned invalid route duration or distance."
                        ) from exc
                    if entry.get("condition") != "ROUTE_EXISTS":
                        raise RuntimeError(
                            "Google Routes could not find a driving route for a destination pair."
                        )
                    origin_index = origin_start + local_origin
                    destination_index = destination_start + local_destination
                    if origin_index == destination_index:
                        continue
                    if duration <= 0 or distance <= 0:
                        raise RuntimeError("Google Routes returned a non-positive route leg.")
                    time_matrix[origin_index][destination_index] = max(1, duration // 60)
                    distance_matrix[origin_index][destination_index] = round(distance / 1000, 2)

    return time_matrix, distance_matrix


async def get_transit_matrix(
    coordinates: list[tuple[float, float]],
    average_speed_kmh: float = 45.0,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    route_options: dict[str, object] | None = None,
) -> tuple[list[list[int]], list[list[float]]]:
    """Fetch durations and distances from OSRM or Google Routes."""
    del average_speed_kmh
    settings = get_settings()
    provider = getattr(settings, "ROUTING_PROVIDER", "osrm")
    if provider == "osrm":
        mode = (
            "foot"
            if route_options and str(route_options.get("mode", "")).lower() in ("walk", "walking")
            else "driving"
        )
        return await _get_osrm_transit_matrix(
            coordinates,
            transport=transport,
            route_options=route_options,
            mode=mode,
        )
    return await _get_google_transit_matrix(
        coordinates,
        transport=transport,
        route_options=route_options,
    )


def _decode_polyline(encoded: str) -> list[list[float]]:
    points: list[list[float]] = []
    index = lat = lng = 0
    while index < len(encoded):
        result = shift = 0
        while True:
            byte = ord(encoded[index]) - 63
            index += 1
            result |= (byte & 0x1F) << shift
            shift += 5
            if byte < 0x20:
                break
        lat += ~(result >> 1) if result & 1 else result >> 1
        result = shift = 0
        while True:
            byte = ord(encoded[index]) - 63
            index += 1
            result |= (byte & 0x1F) << shift
            shift += 5
            if byte < 0x20:
                break
        lng += ~(result >> 1) if result & 1 else result >> 1
        points.append([lng / 1e5, lat / 1e5])
    return points


async def _get_osrm_route_geometry(
    coordinates: list[tuple[float, float]],
    *,
    route_options: dict[str, object] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    mode: str = "driving",
) -> dict[str, object]:
    """Fetch route geometry from OpenStreetMap / OSRM route service."""
    settings = get_settings()
    base_url, profile, headers, api_key = _resolve_osrm_config(settings, mode)
    if len(coordinates) < 2:
        raise ValueError("At least two coordinates are required for route geometry.")

    coords_str = ";".join(f"{coord[1]:.6f},{coord[0]:.6f}" for coord in coordinates)
    url = f"{base_url}/route/v1/{profile}/{coords_str}?overview=full&geometries=geojson&steps=true"
    exclude = _osrm_exclude_param(route_options)
    if exclude:
        url = f"{url}&exclude={exclude}"

    async with httpx.AsyncClient(
        timeout=max(float(settings.HTTP_REQUEST_TIMEOUT_SECONDS), 30.0),
        trust_env=False,
        transport=transport,
    ) as client:
        try:
            response = await client.get(url, headers=headers)
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise RuntimeError(f"OSRM route request failed: HTTP {exc.response.status_code}") from None
        except httpx.RequestError as exc:
            safe_exc = _redact_osrm_secret(str(exc), api_key)
            raise RuntimeError(
                f"OSRM route request network error ({type(exc).__name__}): {safe_exc}"
            ) from None

    data = response.json()
    if data.get("code") != "Ok" or not data.get("routes"):
        raise RuntimeError(f"OSRM could not compute route geometry: {data.get('code')}")

    route = data["routes"][0]
    geometry = route.get("geometry")
    if not geometry or not geometry.get("coordinates") or len(geometry["coordinates"]) < 2:
        raise RuntimeError("OSRM returned incomplete route geometry.")

    return {
        "type": "Feature",
        "properties": {
            "provider": "osrm",
            "routing_basis": "osrmroute" if "osrmroute.com" in base_url else "openstreetmap",
            "distance_meters": route.get("distance", 0.0),
            "duration_seconds": route.get("duration", 0.0),
        },
        "geometry": geometry,
    }


async def _get_google_route_geometry(
    coordinates: list[tuple[float, float]],
    *,
    route_options: dict[str, object] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, object]:
    """Fetch route geometry from Google Maps Directions API."""
    settings = get_settings()
    if not settings.GOOGLE_MAPS_API_KEY:
        raise RuntimeError("GOOGLE_MAPS_API_KEY is required for route geometry.")
    if len(coordinates) < 2:
        raise ValueError("At least two coordinates are required for route geometry.")
    body: dict[str, object] = {
        "origin": _waypoint(coordinates[0])["waypoint"],
        "destination": _waypoint(coordinates[-1])["waypoint"],
        "travelMode": "DRIVE",
        "routingPreference": "TRAFFIC_AWARE",
        "polylineQuality": "OVERVIEW",
    }
    if len(coordinates) > 2:
        body["intermediates"] = [
            _waypoint(coordinate)["waypoint"] for coordinate in coordinates[1:-1]
        ]
    modifiers = _route_modifiers(route_options)
    if any(modifiers.values()):
        body["routeModifiers"] = modifiers
    async with httpx.AsyncClient(
        timeout=settings.HTTP_REQUEST_TIMEOUT_SECONDS,
        trust_env=False,
        transport=transport,
    ) as client:
        try:
            response = await client.post(
                settings.GOOGLE_MAPS_DIRECTIONS_URL,
                headers={
                    "X-Goog-Api-Key": settings.GOOGLE_MAPS_API_KEY,
                    "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline",
                    "Content-Type": "application/json",
                },
                json=body,
            )
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise _provider_http_error(exc.response, "geometry") from None
        except httpx.RequestError:
            raise RuntimeError("Google Directions request failed.") from None
    try:
        encoded = response.json()["routes"][0]["polyline"]["encodedPolyline"]
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError("Google Directions returned no route geometry.") from exc
    coordinates_geojson = _decode_polyline(encoded)
    if len(coordinates_geojson) < 2:
        raise RuntimeError("Google Directions returned incomplete route geometry.")
    return {
        "type": "Feature",
        "properties": {"provider": "google"},
        "geometry": {"type": "LineString", "coordinates": coordinates_geojson},
    }


async def get_route_geometry(
    coordinates: list[tuple[float, float]],
    *,
    route_options: dict[str, object] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, object]:
    """Fetch the selected route geometry as GeoJSON LineString coordinates."""
    settings = get_settings()
    provider = getattr(settings, "ROUTING_PROVIDER", "osrm")
    if provider == "osrm":
        mode = (
            "foot"
            if route_options and str(route_options.get("mode", "")).lower() in ("walk", "walking")
            else "driving"
        )
        return await _get_osrm_route_geometry(
            coordinates,
            route_options=route_options,
            transport=transport,
            mode=mode,
        )
    return await _get_google_route_geometry(
        coordinates,
        route_options=route_options,
        transport=transport,
    )


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_r_km = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lng / 2.0) ** 2
    )
    return 2.0 * earth_r_km * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def validate_route_geometry(
    geometry: dict[str, Any],
    expected_points: list[tuple[float, float]],
    *,
    max_endpoint_drift_km: float = 50.0,
) -> tuple[bool, str]:
    """Validate GeoJSON Feature/LineString bounds, coordinate order, and endpoint proximity."""
    if not isinstance(geometry, dict) or geometry.get("type") != "Feature":
        return False, "Route geometry must be a GeoJSON Feature."
    geom_obj = geometry.get("geometry")
    if not isinstance(geom_obj, dict) or geom_obj.get("type") != "LineString":
        return False, "Route geometry must contain a LineString geometry."
    coords = geom_obj.get("coordinates")
    if not isinstance(coords, list) or len(coords) < 2:
        return False, "Route geometry LineString must have at least two coordinates."

    parsed_points: list[tuple[float, float]] = []
    for pt in coords:
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            return False, "Route geometry contains a malformed coordinate."
        lng, lat = pt[0], pt[1]
        if (
            isinstance(lng, bool)
            or isinstance(lat, bool)
            or not isinstance(lng, (int, float))
            or not isinstance(lat, (int, float))
        ):
            return False, "Route geometry coordinate values must be numeric."
        if not (math.isfinite(lng) and math.isfinite(lat)):
            return False, "Route geometry contains non-finite coordinates."
        if not (-180.0 <= lng <= 180.0 and -90.0 <= lat <= 90.0):
            return False, "Route geometry coordinates are out of WGS84 bounds."
        parsed_points.append((float(lat), float(lng)))

    if len(expected_points) >= 2:
        start_drift = _haversine_km(
            parsed_points[0][0],
            parsed_points[0][1],
            expected_points[0][0],
            expected_points[0][1],
        )
        end_drift = _haversine_km(
            parsed_points[-1][0],
            parsed_points[-1][1],
            expected_points[-1][0],
            expected_points[-1][1],
        )
        if start_drift > max_endpoint_drift_km or end_drift > max_endpoint_drift_km:
            return (
                False,
                f"Route geometry endpoints drifted beyond {max_endpoint_drift_km} km from scheduled stops.",
            )

    return True, "Geometry valid."
