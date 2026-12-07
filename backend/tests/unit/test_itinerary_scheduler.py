from datetime import UTC, datetime

import pytest

from contracts.routing import TimeWindow
from functions.optimizer.constraints import apply_time_window_constraints
from functions.optimizer.routing import validate_route_geometry
from functions.optimizer.solver import ItineraryScheduler


def test_solver_keeps_requested_media_endpoint_as_final_stop() -> None:
    schedule = ItineraryScheduler.solve_schedule(
        origin_name="Bengaluru",
        origin_lat=12.9716,
        origin_lng=77.5946,
        stops=[
            {"name": "Media stop", "lat": 12.0, "lng": 77.0},
            {"name": "Final media destination", "lat": 11.0, "lng": 76.0},
        ],
        start_datetime=datetime(2026, 11, 1, 9, tzinfo=UTC),
        transit_matrix=[
            [0, 1, 2],
            [1, 0, 10],
            [2, 1, 0],
        ],
        distance_matrix=[
            [0.0, 1.0, 2.0],
            [1.0, 0.0, 10.0],
            [2.0, 1.0, 0.0],
        ],
        end_node_index=2,
    )

    assert [stop.name for stop in schedule.stops][-1] == "Final media destination"


def test_solver_rejects_an_invalid_final_destination_index() -> None:
    with pytest.raises(ValueError, match="route endpoint"):
        ItineraryScheduler.solve_schedule(
            origin_name="Bengaluru",
            origin_lat=12.9716,
            origin_lng=77.5946,
            stops=[{"name": "Mysuru", "lat": 12.2958, "lng": 76.6394}],
            start_datetime=datetime(2026, 11, 1, 9, tzinfo=UTC),
            end_node_index=2,
        )


def test_solver_picks_exact_optimal_sequence_over_naive_order() -> None:
    # Origin=0; Stop A=1 (far: 100m direct, close from B: 10m); Stop B=2 (close: 10m from 0)
    schedule = ItineraryScheduler.solve_schedule(
        origin_name="Origin",
        origin_lat=12.97,
        origin_lng=77.59,
        stops=[
            {"name": "Stop A", "lat": 13.5, "lng": 77.5, "stay_minutes": 30},
            {"name": "Stop B", "lat": 13.0, "lng": 77.6, "stay_minutes": 30},
        ],
        start_datetime=datetime(2026, 11, 2, 9, tzinfo=UTC),
        transit_matrix=[
            [0, 100, 10],
            [100, 0, 10],
            [10, 10, 0],
        ],
        distance_matrix=[
            [0.0, 80.0, 8.0],
            [80.0, 0.0, 8.0],
            [8.0, 8.0, 0.0],
        ],
    )

    assert schedule.is_valid is True
    assert schedule.is_optimal is True
    assert [s.name for s in schedule.stops] == ["Origin", "Stop B", "Stop A"]
    assert schedule.total_travel_minutes == 20


def test_constraints_and_solver_reject_weekday_and_festival_closures() -> None:
    monday_dt = datetime(2026, 11, 2, 10, tzinfo=UTC)  # 2026-11-02 is Monday
    destinations = [
        {"name": "City Palace", "lat": 12.30, "lng": 76.65, "closed_days": ["Monday"]},
    ]
    windows = apply_time_window_constraints(destinations, monday_dt)
    assert windows[1].is_closed is True

    route_mon = ItineraryScheduler.solve_schedule(
        origin_name="Bengaluru",
        origin_lat=12.97,
        origin_lng=77.59,
        stops=destinations,
        start_datetime=monday_dt,
        time_windows=windows,
    )
    assert route_mon.is_valid is False
    assert "closed" in route_mon.validation_message.lower()

    fest_dt = datetime(2026, 11, 8, 10, tzinfo=UTC)
    fest_dests = [
        {
            "name": "Heritage Fort",
            "lat": 12.30,
            "lng": 76.65,
            "festival_closures": ["2026-11-08"],
            "closure_reason": "Diwali public holiday",
        }
    ]
    fest_windows = apply_time_window_constraints(fest_dests, fest_dt)
    route_fest = ItineraryScheduler.solve_schedule(
        origin_name="Bengaluru",
        origin_lat=12.97,
        origin_lng=77.59,
        stops=fest_dests,
        start_datetime=fest_dt,
        time_windows=fest_windows,
    )
    assert route_fest.is_valid is False
    assert "Diwali public holiday" in route_fest.validation_message


def test_solver_handles_midnight_rollover_and_opening_wait() -> None:
    late_start = datetime(2026, 11, 2, 23, 0, tzinfo=UTC)
    stops = [
        {"name": "Night Viewpoint", "lat": 12.98, "lng": 77.60, "stay_minutes": 45},
    ]
    # Window opens after midnight: 00:30 - 03:00 (minutes 30 - 180)
    windows = [
        TimeWindow(start_minute=0, end_minute=2879),
        TimeWindow(start_minute=30, end_minute=180),
    ]
    route = ItineraryScheduler.solve_schedule(
        origin_name="Base",
        origin_lat=12.97,
        origin_lng=77.59,
        stops=stops,
        start_datetime=late_start,
        transit_matrix=[[0, 45], [45, 0]],
        distance_matrix=[[0.0, 20.0], [20.0, 0.0]],
        time_windows=windows,
    )

    assert route.is_valid is True
    assert route.stops[1].arrival_time.date().isoformat() == "2026-11-03"
    assert route.stops[1].arrival_time.hour == 0
    assert route.stops[1].arrival_time.minute == 30
    assert route.stops[1].departure_time.hour == 1
    assert route.stops[1].departure_time.minute == 15


def test_solver_mode_transfer_parking_with_time_windows() -> None:
    stops = [
        {
            "name": "Lalbagh Botanical Garden",
            "lat": 12.9507,
            "lng": 77.5848,
            "stay_minutes": 60,
            "requires_parking": True,
            "parking_name": "Lalbagh East Gate Parking",
            "parking_lat": 12.9490,
            "parking_lng": 77.5880,
            "time_window": {"start_minute": 540, "end_minute": 1080},
        }
    ]
    start_dt = datetime(2026, 11, 4, 8, 45, tzinfo=UTC)
    windows = apply_time_window_constraints(stops, start_dt)
    route = ItineraryScheduler.solve_schedule(
        origin_name="Hotel",
        origin_lat=12.9716,
        origin_lng=77.5946,
        stops=stops,
        start_datetime=start_dt,
        transit_matrix=[[0, 15], [15, 0]],
        distance_matrix=[[0.0, 4.0], [4.0, 0.0]],
        time_windows=windows,
    )

    assert route.is_valid is True
    assert [leg.mode for leg in route.legs] == ["car", "walk", "walk"]
    assert route.stops[2].name == "Lalbagh Botanical Garden"
    assert route.stops[2].arrival_time.hour >= 9


def test_solver_timeout_falls_back_cleanly() -> None:
    route = ItineraryScheduler.solve_schedule(
        origin_name="Origin",
        origin_lat=12.97,
        origin_lng=77.59,
        stops=[
            {"name": "Stop 1", "lat": 13.0, "lng": 77.6},
            {"name": "Stop 2", "lat": 13.1, "lng": 77.7},
        ],
        start_datetime=datetime(2026, 11, 2, 9, tzinfo=UTC),
        solver_time_limit_ms=0,
    )

    assert route.is_optimal is False
    assert route.is_valid is False
    assert "sequential" in route.validation_message.lower()
    assert [s.name for s in route.stops] == ["Origin", "Stop 1", "Stop 2"]


def test_validate_route_geometry_checks_bounds_and_endpoint_drift() -> None:
    expected = [(12.9716, 77.5946), (12.2958, 76.6394)]
    valid_geo = {
        "type": "Feature",
        "geometry": {
            "type": "LineString",
            "coordinates": [[77.5946, 12.9716], [77.1000, 12.6000], [76.6394, 12.2958]],
        },
    }
    ok, _ = validate_route_geometry(valid_geo, expected)
    assert ok is True

    swapped_lat_lng = {
        "type": "Feature",
        "geometry": {
            "type": "LineString",
            "coordinates": [[12.9716, 177.5946], [76.6394, 12.2958]],  # lat > 90 invalid
        },
    }
    ok_swapped, reason_swapped = validate_route_geometry(swapped_lat_lng, expected)
    assert ok_swapped is False
    assert "WGS84" in reason_swapped

    drifted_geo = {
        "type": "Feature",
        "geometry": {
            "type": "LineString",
            "coordinates": [[77.5946, 12.9716], [72.8777, 19.0760]],  # Mumbai != Mysuru
        },
    }
    ok_drift, reason_drift = validate_route_geometry(drifted_geo, expected)
    assert ok_drift is False
    assert "drifted" in reason_drift
