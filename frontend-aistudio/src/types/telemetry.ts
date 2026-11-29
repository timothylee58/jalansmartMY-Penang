import type * as GeoJSON from 'geojson';

export type ScenarioType = 'NORMAL' | 'HEAVY_RAIN' | 'FLASH_FLOOD_DANGER';

export type BackendConnectionMode = 'connected' | 'fallback';

export type BusFilterMode = 'all' | 'moving' | 'stationary' | 'impacted';

export type PenangRegion = 'island' | 'mainland';

export type BusRegionFilter = 'all' | PenangRegion;

export interface BusVehicle {
  vehicle_id: string;
  trip_id: string;
  route: string;
  corridor: string;
  lat: number;
  lon: number;
  speed_kmh: number;
  bearing: number;
  source: string;
  region?: PenangRegion;
  district?: string;
  is_impacted?: boolean;
  impact_status?: string;
  hazard_zone?: string | null;
  estimated_delay_mins?: number;
}

export interface HydrologyStation {
  station_key: string;
  station_id: string;
  name: string;
  water_level_m: number;
  danger_threshold_m: number;
  rainfall_mm_hr: number;
  status: 'NORMAL' | 'WARNING' | 'DANGER';
  bbox: [number, number, number, number];
  affected_roads: string[];
  safe_bypass: string;
  polygon: GeoJSON.Feature<GeoJSON.Polygon>;
  region?: PenangRegion;
}

export interface TelemetryStateResponse {
  active_scenario?: ScenarioType;
  scenario?: ScenarioType;
  overall_alert?: string;
  fleet_source?: string;
  buses: BusVehicle[];
  stations: HydrologyStation[];
  timestamp?: number;
}

export interface ScenarioPostResponse {
  active_scenario?: ScenarioType;
  scenario?: ScenarioType;
  stations: HydrologyStation[];
}

export interface OrchestratorStartPayload {
  message: string;
  orchestrator_mode?: string;
  auth_source?: string;
  model?: string;
}

export interface AgentStepPayload {
  step: number;
  agent: string;
  tool: string;
  skill?: string;
  skill_path?: string;
  args: Record<string, unknown>;
  status: 'running';
}

export interface ToolResultPayload {
  step: number;
  agent: string;
  tool: string;
  skill?: string;
  skill_path?: string;
  latency_ms: number;
  output: unknown;
}

export interface AdvisoryPayload {
  detour_geojson: GeoJSON.Feature<GeoJSON.LineString>;
  advisory_en: string;
  advisory_bm: string;
  advisory_zh: string;
}

export interface MapUpdatePayload extends AdvisoryPayload {
  routing_source?: string;
  bypass_corridor?: string;
  detour_distance_km?: number;
  added_travel_time_mins?: number;
}

export interface DetourMetadata {
  bypassCorridor?: string | null;
  detourDistanceKm?: number | null;
  addedTravelTimeMins?: number | null;
  routingSource?: string | null;
}

export interface FinalSummaryPayload {
  summary: string;
  orchestrator_mode?: string;
  timestamp: number;
}

export interface AgentTraceStep {
  step: number;
  agent: string;
  tool: string;
  skill?: string;
  skill_path?: string;
  args: Record<string, unknown>;
  status: 'running' | 'completed';
  latency_ms?: number;
  output?: unknown;
}

export interface AgentSkillDoc {
  step: number;
  slug: string;
  name: string;
  agent_label: string;
  tool: string;
  path: string;
  description: string;
  content: string;
}

export interface SavedDispatchLog {
  id: number;
  userId: number;
  scenario: string;
  stationKey: string;
  waterLevelM: number;
  dangerThresholdM: number;
  impactedBusIds: string[];
  advisoryEn: string;
  advisoryBm: string;
  summary: string;
  operatorNote: string | null;
  createdAt: string;
}

export interface StationWatchlistEntry {
  id: number;
  userId: number;
  stationKey: string;
  customAlertLevelM: number;
  notes: string | null;
  updatedAt: string;
}

export interface StationThresholdOverride {
  id: number;
  userId: number;
  stationKey: string;
  dangerThresholdM: number;
  updatedAt: string;
}

export interface ScenarioSummaryDatum {
  scenario: ScenarioType;
  label: string;
  count: number;
  percentage: number;
  color: string;
}

export interface IncidentSummaryResponse {
  total: number;
  distribution: ScenarioSummaryDatum[];
}

export type ChatModelId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export interface MapsGroundingLink {
  title: string;
  uri: string;
  snippets: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  model?: ChatModelId;
  mapLinks?: MapsGroundingLink[];
  timestamp: number;
}
