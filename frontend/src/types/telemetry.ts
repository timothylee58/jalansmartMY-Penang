export type ScenarioMode = "NORMAL" | "HEAVY_RAIN" | "FLASH_FLOOD_DANGER";
export type AlertLevel = "NORMAL" | "WARNING" | "DANGER";

export interface HydrologyStation {
  station_key: string;
  station_id: string;
  name: string;
  district: string;
  water_level_m: number;
  warning_threshold_m: number;
  danger_threshold_m: number;
  rainfall_mm_hr: number;
  status: AlertLevel;
  impassable: boolean;
  affected_roads: string[];
  safe_bypass: string;
  center: [number, number];
  bbox: [number, number, number, number];
  updated_at: string;
}

export interface BusTelemetry {
  vehicle_id: string;
  route_id: string;
  trip_id: string;
  route_name: string;
  lat: number;
  lon: number;
  bearing: number;
  speed_kmh: number;
  timestamp: number;
  source: string;
  is_impacted: boolean;
  impact_status: "CLEAR" | "WARNING_PROXIMITY" | "STRANDED_DANGER";
  hazard_station_key: string | null;
  hazard_zone: string | null;
  estimated_delay_mins: number;
}

export interface GeoJSONFeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    id?: string;
    properties: Record<string, unknown>;
    geometry: {
      type: string;
      coordinates: unknown;
    };
  }>;
}

export interface DetourLineFeature {
  type: "Feature";
  properties: {
    vehicle_class?: string;
    corridor: string;
    added_minutes: number;
    distance_km: number;
    routing_source: string;
  };
  geometry: {
    type: "LineString";
    coordinates: [number, number][];
  };
}

export interface BypassCorridorResult {
  vehicle_class: string;
  corridor: string;
  distance_km: number;
  added_minutes: number;
  routing_source: string;
  geojson: DetourLineFeature;
}

export interface MultiModalHandoff {
  triggered: boolean;
  reason: string;
  last_safe_bus_stop?: string;
  linkbike_station?: string;
  walk_or_bike_target?: string;
  estimated_transfer_mins?: number;
  instruction?: string;
}

export interface FusionPayload {
  feature: string;
  scenario: ScenarioMode;
  overall_alert: AlertLevel;
  fleet_source: string;
  summary: {
    total_buses: number;
    impacted_buses: number;
    impacted_routes: string[];
    flagged_stations: string[];
  };
  stations: HydrologyStation[];
  flood_zones_geojson: GeoJSONFeatureCollection;
  buses: BusTelemetry[];
  buses_geojson: GeoJSONFeatureCollection;
}

export interface SkillDefinition {
  step: number;
  slug: string;
  name: string;
  agent_label: string;
  tool: string;
  path: string;
  description: string;
  content: string;
}

export interface AgentTraceStep {
  step: number;
  agent: string;
  skill: string;
  skill_path: string;
  tool: string;
  status: "idle" | "running" | "done";
  latency_ms?: number;
  args?: Record<string, unknown>;
  output?: Record<string, unknown>;
}

export interface DetourMapUpdate {
  detour_geojson: DetourLineFeature;
  agile_detour_geojson?: DetourLineFeature;
  heavy_vehicle_bypass?: BypassCorridorResult;
  agile_bypass?: BypassCorridorResult;
  multi_modal_handoff?: MultiModalHandoff;
  advisory_en: string;
  advisory_bm: string;
  advisory_zh?: string;
  routing_source?: string;
  bypass_corridor?: string;
  detour_distance_km?: number;
  added_travel_time_mins?: number;
}
