"""Constraint-based Itinerary Scheduler using Google OR-Tools.

Optimizes multi-stop travel sequences and daily time schedules:
- Formulates visit ordering as a Traveling Salesperson / Routing Problem with Time Windows (TSPTW).
- Integrates external transit matrices (from Routing API) and constraint windows.
- Deterministic, reproducible, and lightweight.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Any, TypedDict

from ortools.constraint_solver import pywrapcp, routing_enums_pb2
from pydantic import BaseModel, ConfigDict

from contracts.routing import TimeWindow

# --- Domain Schemas ---

class Coordinate(TypedDict):
    lat: float
    lng: float


class ScheduledStop(BaseModel):
    """An ordered stop on the scheduled itinerary."""
    model_config = ConfigDict(frozen=True)

    position: int
    name: str
    latitude: float
    longitude: float
    arrival_time: datetime
    departure_time: datetime
    stay_duration_minutes: int
    cost_entry_inr: float = 0.0
    stop_type: str = "DESTINATION"


class ScheduledLeg(BaseModel):
    """Transit leg connecting two stops."""
    model_config = ConfigDict(frozen=True)

    from_stop: str
    to_stop: str
    duration_minutes: int
    distance_km: float
    fuel_cost_inr: float = 0.0
    toll_cost_inr: float = 0.0
    mode: str = "car"


class OptimizedRoute(BaseModel):
    """Complete optimized route output including costs and validation status."""
    model_config = ConfigDict(frozen=True)

    stops: list[ScheduledStop]
    legs: list[ScheduledLeg]
    total_travel_minutes: int
    total_fuel_cost_inr: float
    total_toll_cost_inr: float
    total_cost_inr: float
    is_valid: bool
    is_optimal: bool
    validation_message: str = ""
    geometry_geojson: dict[str, Any] | None = None
    routing_provider: str | None = None
    return_to_origin: bool = False


# --- Core Solver ---

class ItineraryScheduler:
    """Solves multi-stop routing, sequencing, and time window constraints."""

    @staticmethod
    def _haversine_distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        """Calculates great-circle distance (fallback if no Routing API matrix is provided)."""
        r = 6371.0
        d_lat = math.radians(lat2 - lat1)
        d_lon = math.radians(lon2 - lon1)
        a = (
            math.sin(d_lat / 2) ** 2
            + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lon / 2) ** 2
        )
        c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
        return r * c

    @classmethod
    def solve_schedule(
        cls,
        origin_name: str,
        origin_lat: float,
        origin_lng: float,
        stops: list[dict[str, Any]],
        start_datetime: datetime,
        # External integration parameters
        transit_matrix: list[list[int]] | None = None,  # duration in minutes
        distance_matrix: list[list[float]] | None = None,  # distance in km
        time_windows: list[TimeWindow] | None = None,  # constraints per node index
        end_node_index: int | None = None,
        fuel_price_per_liter: float = 102.5,
        vehicle_mileage_kmpl: float = 15.0,
        toll_cost_per_km: float = 5.0,
        return_to_origin: bool = False,
        solver_time_limit_ms: int = 5000,
    ) -> OptimizedRoute:
        """Optimizes stop order, respects time windows, and calculates cost breakdowns."""

        # 1. Assemble Location Nodes
        all_locations: list[dict[str, Any]] = [
            {
                "name": origin_name,
                "lat": origin_lat,
                "lng": origin_lng,
                "stay_minutes": 0,
                "stop_type": "ORIGIN",
            }
        ]
        for s in stops:
            all_locations.append(
                {
                    "name": str(s["name"]),
                    "lat": float(s["lat"]),
                    "lng": float(s["lng"]),
                    "stay_minutes": int(s.get("stay_minutes", 120)),
                    "cost_entry_inr": float(s.get("cost_entry_inr", 0.0)),
                    "stop_type": str(s.get("stop_type", "DESTINATION")),
                    "requires_parking": bool(s.get("requires_parking", False)),
                    "parking_name": s.get("parking_name"),
                    "parking_lat": s.get("parking_lat"),
                    "parking_lng": s.get("parking_lng"),
                }
            )
        if return_to_origin:
            all_locations.append(
                {
                    "name": origin_name,
                    "lat": origin_lat,
                    "lng": origin_lng,
                    "stay_minutes": 0,
                    "is_return": True,
                    "stop_type": "ORIGIN",
                }
            )

        n = len(all_locations)
        if n == 1:
            return OptimizedRoute(
                stops=[
                    ScheduledStop(
                        position=0,
                        name=origin_name,
                        latitude=origin_lat,
                        longitude=origin_lng,
                        arrival_time=start_datetime,
                        departure_time=start_datetime,
                        stay_duration_minutes=0,
                        stop_type="ORIGIN",
                    )
                ],
                legs=[],
                total_travel_minutes=0,
                total_fuel_cost_inr=0.0,
                total_toll_cost_inr=0.0,
                total_cost_inr=0.0,
                is_valid=True,
                is_optimal=True,
                routing_provider="osrm",
                return_to_origin=return_to_origin,
            )

        # 2. Build Matrices if not provided (Fallback to Haversine)
        if transit_matrix is None or distance_matrix is None:
            time_matrix: list[list[int]] = []
            dist_matrix: list[list[float]] = []
            for i in range(n):
                t_row: list[int] = []
                d_row: list[float] = []
                for j in range(n):
                    if i == j:
                        t_row.append(0)
                        d_row.append(0.0)
                    else:
                        dist = cls._haversine_distance_km(
                            all_locations[i]["lat"], all_locations[i]["lng"],
                            all_locations[j]["lat"], all_locations[j]["lng"]
                        )
                        # Assume average speed of 40 km/h in urban tourist areas
                        dur_mins = max(1, int((dist / 40.0) * 60))
                        t_row.append(dur_mins)
                        d_row.append(dist)
                time_matrix.append(t_row)
                dist_matrix.append(d_row)
        else:
            time_matrix = transit_matrix
            dist_matrix = distance_matrix

        # 2b. Check scheduled closures before running OR-Tools
        if time_windows:
            for node_idx, window in enumerate(time_windows):
                if 1 <= node_idx < n and not all_locations[node_idx].get("is_return") and window.is_closed:
                    reason = window.closure_reason or "scheduled closure"
                    return OptimizedRoute(
                        stops=[],
                        legs=[],
                        total_travel_minutes=0,
                        total_fuel_cost_inr=0.0,
                        total_toll_cost_inr=0.0,
                        total_cost_inr=0.0,
                        is_valid=False,
                        is_optimal=False,
                        validation_message=f"Stop '{all_locations[node_idx]['name']}' is closed: {reason}",
                        routing_provider="osrm",
                        return_to_origin=return_to_origin,
                    )

        # 3. Formulate OR-Tools Routing Model (TSPTW)
        if end_node_index is not None and not 1 <= end_node_index < n:
            raise ValueError("The route endpoint must identify one of the destination stops.")
        if return_to_origin:
            end_node_index = n - 1
        manager = (
            pywrapcp.RoutingIndexManager(n, 1, [0], [end_node_index])
            if end_node_index is not None
            else pywrapcp.RoutingIndexManager(n, 1, 0)
        )
        routing = pywrapcp.RoutingModel(manager)

        def transit_callback(from_index: int, to_index: int) -> int:
            from_node = manager.IndexToNode(from_index)
            to_node = manager.IndexToNode(to_index)
            return int(time_matrix[from_node][to_node])

        transit_callback_index = routing.RegisterTransitCallback(transit_callback)
        routing.SetArcCostEvaluatorOfAllVehicles(transit_callback_index)

        start_offset = start_datetime.hour * 60 + start_datetime.minute
        trip_midnight = start_datetime.replace(hour=0, minute=0, second=0, microsecond=0)
        normalized_windows: dict[int, tuple[int, int]] = {}

        # Add Time Windows Constraint if provided
        if time_windows:
            for node_idx, window in enumerate(time_windows):
                if node_idx == 0 or node_idx >= n or all_locations[node_idx].get("is_return"):
                    continue
                if window.end_minute < window.start_minute:
                    normalized_windows[node_idx] = (window.start_minute, window.end_minute + 1440)
                elif window.end_minute < start_offset:
                    normalized_windows[node_idx] = (
                        window.start_minute + 1440,
                        window.end_minute + 1440,
                    )
                else:
                    normalized_windows[node_idx] = (window.start_minute, window.end_minute)

            max_window_end = max(
                (win_end for _, win_end in normalized_windows.values()),
                default=start_offset + 1440,
            )
            horizon = max(2880, max_window_end + 1440, start_offset + 1440)
            routing.AddDimension(
                transit_callback_index,
                slack_max=1440,
                capacity=horizon,
                fix_start_cumul_to_zero=False,
                name="Time",
            )
            time_dimension = routing.GetDimensionOrDie("Time")
            time_dimension.CumulVar(routing.Start(0)).SetRange(start_offset, start_offset)
            for node_idx, (win_start, win_end) in normalized_windows.items():
                index = manager.NodeToIndex(node_idx)
                time_dimension.CumulVar(index).SetRange(win_start, min(horizon, win_end))

        search_parameters = pywrapcp.DefaultRoutingSearchParameters()
        search_parameters.first_solution_strategy = (
            routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
        )
        search_parameters.local_search_metaheuristic = (
            routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
        )
        if solver_time_limit_ms <= 0:
            solution = None
        else:
            search_parameters.time_limit.FromMilliseconds(solver_time_limit_ms)
            solution = routing.SolveWithParameters(search_parameters)
        is_optimal = solution is not None

        route_nodes: list[int] = []
        if solution:
            index = routing.Start(0)
            while not routing.IsEnd(index):
                route_nodes.append(manager.IndexToNode(index))
                index = solution.Value(routing.NextVar(index))
            if end_node_index is not None:
                route_nodes.append(end_node_index)
        else:
            # Fallback: Sequential order
            route_nodes = list(range(n))
            is_optimal = False

        # 4. Build Scheduled Stops & Legs with Cost Calculations
        scheduled_stops: list[ScheduledStop] = []
        scheduled_legs: list[ScheduledLeg] = []
        current_time = start_datetime
        total_travel_minutes = 0
        total_fuel = 0.0
        total_toll = 0.0

        last_stop_name = origin_name

        for pos, node_idx in enumerate(route_nodes):
            loc = all_locations[node_idx]
            stay = loc["stay_minutes"]

            if pos == 0:
                # Origin stop
                arr_time = current_time
                dep_time = current_time + timedelta(minutes=stay)
                current_time = dep_time
                scheduled_stops.append(
                    ScheduledStop(
                        position=0,
                        name=loc["name"],
                        latitude=loc["lat"],
                        longitude=loc["lng"],
                        arrival_time=arr_time,
                        departure_time=dep_time,
                        stay_duration_minutes=stay,
                        cost_entry_inr=loc.get("cost_entry_inr", 0.0),
                        stop_type="ORIGIN",
                    )
                )
                last_stop_name = loc["name"]
                continue

            prior_idx = route_nodes[pos - 1]
            travel_mins = time_matrix[prior_idx][node_idx]
            leg_dist = dist_matrix[prior_idx][node_idx]

            # Check if this stop requires parking & walking multimodal transition
            if loc.get("requires_parking"):
                p_name = str(loc.get("parking_name") or f"{loc['name']} Parking Hub")
                raw_p_lat = loc.get("parking_lat")
                raw_p_lng = loc.get("parking_lng")
                p_lat = float(raw_p_lat if raw_p_lat is not None else loc["lat"] - 0.002)
                p_lng = float(raw_p_lng if raw_p_lng is not None else loc["lng"] - 0.002)

                # 1. Drive to Parking Hub
                fuel_needed = leg_dist / vehicle_mileage_kmpl
                leg_fuel_cost = fuel_needed * fuel_price_per_liter
                leg_toll_cost = leg_dist * toll_cost_per_km
                total_fuel += leg_fuel_cost
                total_toll += leg_toll_cost
                total_travel_minutes += travel_mins

                scheduled_legs.append(
                    ScheduledLeg(
                        from_stop=last_stop_name,
                        to_stop=p_name,
                        duration_minutes=travel_mins,
                        distance_km=round(leg_dist, 2),
                        fuel_cost_inr=round(leg_fuel_cost, 2),
                        toll_cost_inr=round(leg_toll_cost, 2),
                        mode="car",
                    )
                )
                current_time = current_time + timedelta(minutes=travel_mins)

                # 2. Parking Hub arrival & park vehicle (5 min)
                p_arr = current_time
                p_dep = current_time + timedelta(minutes=5)
                current_time = p_dep
                scheduled_stops.append(
                    ScheduledStop(
                        position=len(scheduled_stops),
                        name=p_name,
                        latitude=p_lat,
                        longitude=p_lng,
                        arrival_time=p_arr,
                        departure_time=p_dep,
                        stay_duration_minutes=5,
                        stop_type="PARKING_HUB",
                    )
                )

                # 3. Walk to Destination
                walk_dist = max(
                    0.1,
                    round(cls._haversine_distance_km(p_lat, p_lng, loc["lat"], loc["lng"]), 2),
                )
                walk_mins = max(2, int(round((walk_dist / 4.0) * 60)))
                total_travel_minutes += walk_mins
                scheduled_legs.append(
                    ScheduledLeg(
                        from_stop=p_name,
                        to_stop=loc["name"],
                        duration_minutes=walk_mins,
                        distance_km=walk_dist,
                        fuel_cost_inr=0.0,
                        toll_cost_inr=0.0,
                        mode="walk",
                    )
                )
                current_time = current_time + timedelta(minutes=walk_mins)

                # 4. Destination stay
                dest_arr = current_time
                win = normalized_windows.get(node_idx)
                if win is not None:
                    open_dt = trip_midnight + timedelta(minutes=win[0])
                    if dest_arr < open_dt:
                        dest_arr = open_dt
                dest_dep = dest_arr + timedelta(minutes=stay)
                current_time = dest_dep
                scheduled_stops.append(
                    ScheduledStop(
                        position=len(scheduled_stops),
                        name=loc["name"],
                        latitude=loc["lat"],
                        longitude=loc["lng"],
                        arrival_time=dest_arr,
                        departure_time=dest_dep,
                        stay_duration_minutes=stay,
                        cost_entry_inr=loc.get("cost_entry_inr", 0.0),
                        stop_type="DESTINATION",
                    )
                )

                # 5. Walk back to Parking Hub
                total_travel_minutes += walk_mins
                scheduled_legs.append(
                    ScheduledLeg(
                        from_stop=loc["name"],
                        to_stop=p_name,
                        duration_minutes=walk_mins,
                        distance_km=walk_dist,
                        fuel_cost_inr=0.0,
                        toll_cost_inr=0.0,
                        mode="walk",
                    )
                )
                current_time = current_time + timedelta(minutes=walk_mins)

                # 6. Retrieve vehicle at Parking Hub (5 min)
                ret_arr = current_time
                ret_dep = current_time + timedelta(minutes=5)
                current_time = ret_dep
                scheduled_stops.append(
                    ScheduledStop(
                        position=len(scheduled_stops),
                        name=p_name,
                        latitude=p_lat,
                        longitude=p_lng,
                        arrival_time=ret_arr,
                        departure_time=ret_dep,
                        stay_duration_minutes=5,
                        stop_type="PARKING_HUB",
                    )
                )
                last_stop_name = p_name

            else:
                # Standard Driving Stop
                fuel_needed = leg_dist / vehicle_mileage_kmpl
                leg_fuel_cost = fuel_needed * fuel_price_per_liter
                leg_toll_cost = leg_dist * toll_cost_per_km
                total_fuel += leg_fuel_cost
                total_toll += leg_toll_cost
                total_travel_minutes += travel_mins

                scheduled_legs.append(
                    ScheduledLeg(
                        from_stop=last_stop_name,
                        to_stop=loc["name"],
                        duration_minutes=travel_mins,
                        distance_km=round(leg_dist, 2),
                        fuel_cost_inr=round(leg_fuel_cost, 2),
                        toll_cost_inr=round(leg_toll_cost, 2),
                        mode="car",
                    )
                )
                current_time = current_time + timedelta(minutes=travel_mins)

                arr_time = current_time
                win = normalized_windows.get(node_idx)
                if win is not None and not loc.get("is_return"):
                    open_dt = trip_midnight + timedelta(minutes=win[0])
                    if arr_time < open_dt:
                        arr_time = open_dt
                dep_time = arr_time + timedelta(minutes=stay)
                current_time = dep_time

                scheduled_stops.append(
                    ScheduledStop(
                        position=len(scheduled_stops),
                        name=loc["name"],
                        latitude=loc["lat"],
                        longitude=loc["lng"],
                        arrival_time=arr_time,
                        departure_time=dep_time,
                        stay_duration_minutes=stay,
                        cost_entry_inr=loc.get("cost_entry_inr", 0.0),
                        stop_type=loc.get("stop_type", "ORIGIN" if loc.get("is_return") else "DESTINATION"),
                    )
                )
                last_stop_name = loc["name"]

        total_cost = total_fuel + total_toll + sum(s.cost_entry_inr for s in scheduled_stops)
        is_valid = is_optimal

        return OptimizedRoute(
            stops=scheduled_stops,
            legs=scheduled_legs,
            total_travel_minutes=total_travel_minutes,
            total_fuel_cost_inr=round(total_fuel, 2),
            total_toll_cost_inr=round(total_toll, 2),
            total_cost_inr=round(total_cost, 2),
            is_valid=is_valid,
            is_optimal=is_optimal,
            validation_message="Route optimized successfully." if is_valid else "Solver fell back to sequential order.",
            routing_provider="osrm",
            return_to_origin=return_to_origin,
        )
