/**
 * Domain types for Route Optimization, GeoJSON Map presentation, and Version Lineage.
 * Conforms to spec 0006 (AC-5, AC-7, AC-8, AC-10).
 */

export type RouteStatus = "OPTIMAL" | "FEASIBLE" | "PARTIAL" | "INFEASIBLE" | "UNAVAILABLE";

export type TransportMode = "DRIVE" | "WALK" | "BICYCLE" | "TRANSIT";

export type StopType = "ORIGIN" | "DESTINATION" | "WAYPOINT" | "PARKING_HUB" | "RETURN_ORIGIN";

export interface GeoJsonGeometry {
  type: "Point" | "LineString" | "Polygon" | "MultiPolygon";
  coordinates: any;
}

export interface StopFeatureProperties {
  feature_type: "stop";
  id: string;
  stop_order: number;
  name: string;
  title?: string;
  stop_name?: string;
  stop_type: string;
  planned_arrival_at: string | null;
  planned_departure_at: string | null;
  dwell_seconds: number;
  wait_seconds: number;
  is_completed?: boolean;
  is_skipped: boolean;
  skip_reason: string | null;
  "marker-color": string;
  "marker-symbol": string;
}

export interface LegFeatureProperties {
  feature_type: "leg";
  leg_order: number;
  from_stop_id: string;
  to_stop_id: string;
  transport_mode: string;
  mode?: string;
  distance_m: number;
  travel_seconds: number;
  traffic_basis?: string;
  stroke: string;
  "stroke-width": number;
  "stroke-dasharray": string;
}

export interface RestrictionFeatureProperties {
  feature_type: "restriction";
  restriction_type: string;
  fill: string;
  "fill-opacity": number;
  stroke: string;
  description: string;
}

export interface GeoJsonFeature {
  type: "Feature";
  geometry: GeoJsonGeometry;
  properties:
    | StopFeatureProperties
    | LegFeatureProperties
    | RestrictionFeatureProperties
    | Record<string, any>;
}

export interface RouteMapGeoJsonResponse {
  type: "FeatureCollection";
  bbox: [number, number, number, number] | null;
  features: GeoJsonFeature[];
  properties: {
    route_id: string | null;
    route_version: number;
    parent_route_id: string | null;
    status: RouteStatus;
    solver_status: string;
    total_distance_m: number;
    total_travel_seconds: number;
    fuel_cost: string | null;
    warnings: string[];
    diagnostics: string[];
  };
  route_id?: string | null;
  route_version?: number;
  parent_route_id?: string | null;
  status?: RouteStatus;
  solver_status?: string;
  total_distance_m?: number;
  total_travel_seconds?: number;
  fuel_cost?: string | null;
  warnings?: string[];
  diagnostics?: string[];
}

export interface RouteVersionItem {
  route_id: string;
  route_version: number;
  parent_route_id: string | null;
  created_at: string;
  status: RouteStatus;
  total_distance_m: number;
  total_travel_seconds: number;
  distance_delta_m: number | null;
  duration_delta_seconds: number | null;
  dropped_stop_ids: string[];
  replan_origin: [number, number] | null;
}

export interface RouteVersionHistoryResponse {
  root_route_id: string;
  current_route_id: string;
  versions: RouteVersionItem[];
}

export interface BackendRouteStop {
  position?: number;
  name: string;
  latitude: number;
  longitude: number;
  arrival_time?: string | null;
  departure_time?: string | null;
  stay_duration_minutes?: number;
  cost_entry_inr?: number;
  stop_type?: string;
}

export interface BackendRouteLeg {
  from_stop: string;
  to_stop: string;
  duration_minutes: number;
  distance_km: number;
  fuel_cost_inr?: number;
  toll_cost_inr?: number;
  mode?: string;
}

export interface BackendOptimizedRouteResult {
  stops: BackendRouteStop[];
  legs: BackendRouteLeg[];
  total_travel_minutes?: number;
  total_fuel_cost_inr?: number | null;
  total_toll_cost_inr?: number | null;
  total_cost_inr?: number | null;
  is_valid?: boolean;
  is_optimal?: boolean;
  validation_message?: string;
  geometry_geojson?: {
    type?: string;
    geometry?: {
      type?: string;
      coordinates?: unknown;
    };
    coordinates?: unknown;
    properties?: Record<string, unknown>;
  } | null;
  routing_provider?: string | null;
  return_to_origin?: boolean;
}

export type OptimizationJobStatus =
  | "CREATED"
  | "PENDING"
  | "RUNNING"
  | "WAITING_TASKS"
  | "WAITING_USER"
  | "SUCCEEDED"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export interface OptimizationJobResponse {
  job_id: string;
  status: OptimizationJobStatus;
  context_version?: number;
  progress?: Record<string, unknown>;
  missing_inputs?: string[];
  warnings?: string[];
  retry_after_seconds?: number;
  result_available?: boolean;
  result?: {
    route?: BackendOptimizedRouteResult | null;
    [key: string]: unknown;
  } | null;
  error: {
    message?: string;
    code?: string;
    [key: string]: unknown;
  } | null;
}

export type OptimizationProduct = "media" | "travel" | "route";

export interface RouteDestinationPayload {
  name: string;
  lat: number;
  lng: number;
  stay_minutes?: number;
  requires_parking?: boolean;
  parking_name?: string | null;
  parking_lat?: number | null;
  parking_lng?: number | null;
  stop_type?: string;
}

export interface RouteRequestPayload {
  origin_name: string;
  origin_lat: number;
  origin_lng: number;
  destinations: RouteDestinationPayload[];
  start_datetime: string;
  average_speed_kmh?: number;
  vehicle_mileage_kmpl?: number;
  fuel_price_per_liter?: number;
  return_to_origin?: boolean;
  avoid_tolls?: boolean;
  avoid_highways?: boolean;
  avoid_ferries?: boolean;
  detour_waypoints?: Array<Record<string, unknown>>;
  road_condition?: string | null;
}

export interface RouteOptimizationRequestPayload {
  products: OptimizationProduct[];
  route_request: RouteRequestPayload;
  media_url?: string | null;
  trip_id?: string | null;
}
