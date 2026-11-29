import type * as GeoJSON from 'geojson';
import type {
  AgentStepPayload,
  BusFilterMode,
  BusRegionFilter,
  BusVehicle,
  FinalSummaryPayload,
  HydrologyStation,
  MapUpdatePayload,
  OrchestratorStartPayload,
  PenangRegion,
  ScenarioType,
  TelemetryStateResponse,
  ToolResultPayload,
} from '../types/telemetry.ts';

export const CLOUD_RUN_API_BASE =
  'https://jalansmart-backend-374068279512.asia-southeast1.run.app';

export function resolveApiBase(configuredUrl?: string, currentOrigin?: string): string {
  const trimmed = configuredUrl?.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return CLOUD_RUN_API_BASE;
  }
  if (/^https?:\/\/(localhost|127\.0\.0\.1):3000$/i.test(trimmed)) {
    return CLOUD_RUN_API_BASE;
  }
  if (currentOrigin && trimmed === currentOrigin.replace(/\/+$/, '')) {
    return trimmed;
  }
  return trimmed;
}

export const API_BASE: string = resolveApiBase(
  typeof import.meta !== 'undefined'
    ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL
    : undefined,
  typeof window !== 'undefined' ? window.location.origin : undefined,
);

export const GEORGE_TOWN_CENTER: [number, number] = [100.324, 5.411];
export const DETOUR_FOCUS_CENTER: [number, number] = [100.321, 5.408];
export const PENANG_STATE_CENTER: [number, number] = [100.372, 5.382];
export const PENANG_ISLAND_CENTER: [number, number] = [100.286, 5.382];
export const SEBERANG_PERAI_CENTER: [number, number] = [100.422, 5.382];

export const ALLOWED_SCENARIOS: readonly ScenarioType[] = [
  'NORMAL',
  'HEAVY_RAIN',
  'FLASH_FLOOD_DANGER',
];

export interface FloodIntensityMetrics {
  ratio: number;
  normalized: number;
  percentage: number;
  color: string;
  fillOpacity: number;
  label: 'Low' | 'Elevated' | 'Warning' | 'Critical';
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function toHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`;
}

/**
 * Computes flood intensity metrics and continuous green -> amber -> red hex color
 * from current water_level_m versus danger_threshold_m.
 */
export function computeFloodIntensity(
  waterLevelM: number,
  dangerThresholdM: number,
): FloodIntensityMetrics {
  const safeThreshold = dangerThresholdM > 0 ? dangerThresholdM : 1;
  const ratio = Math.max(0, waterLevelM / safeThreshold);
  const normalized = Math.min(1, Math.max(0, ratio));
  const percentage = Math.round(ratio * 100);

  // Ramp stops:
  // 0.00 - 0.55: Emerald (#10b981 -> 16,185,129) to Lime-Yellow (#eab308 -> 234,179,8)
  // 0.55 - 0.85: Yellow (#eab308 -> 234,179,8) to Orange (#f97316 -> 249,115,22)
  // 0.85 - 1.00+: Orange (#f97316 -> 249,115,22) to Red (#ef4444 -> 239,68,68)
  let color: string;
  if (normalized <= 0.55) {
    const t = normalized / 0.55;
    color = toHex(lerpChannel(16, 132, t), lerpChannel(185, 204, t), lerpChannel(129, 22, t));
  } else if (normalized <= 0.85) {
    const t = (normalized - 0.55) / 0.3;
    color = toHex(lerpChannel(132, 245, t), lerpChannel(204, 158, t), lerpChannel(22, 11, t));
  } else {
    const t = Math.min(1, (normalized - 0.85) / 0.15);
    color = toHex(lerpChannel(245, 239, t), lerpChannel(158, 68, t), lerpChannel(11, 68, t));
  }

  let label: FloodIntensityMetrics['label'] = 'Low';
  if (ratio >= 1.0) {
    label = 'Critical';
  } else if (ratio >= 0.8) {
    label = 'Warning';
  } else if (ratio >= 0.55) {
    label = 'Elevated';
  }

  const fillOpacity = Number((0.12 + normalized * 0.44).toFixed(2));

  return {
    ratio: Number(ratio.toFixed(3)),
    normalized: Number(normalized.toFixed(3)),
    percentage,
    color,
    fillOpacity,
    label,
  };
}

export function isBusMoving(bus: Pick<BusVehicle, 'speed_kmh'>): boolean {
  return bus.speed_kmh > 0.5;
}

export function getBusRegion(bus: Pick<BusVehicle, 'lon' | 'region'>): PenangRegion {
  if (bus.region === 'island' || bus.region === 'mainland') {
    return bus.region;
  }
  // Penang Strait separates Penang Island (< 100.355E) from Seberang Perai Mainland (>= 100.355E)
  return bus.lon >= 100.355 ? 'mainland' : 'island';
}

export function filterBuses(
  buses: BusVehicle[],
  searchQuery: string,
  filterMode: BusFilterMode,
  impactedBusIds: string[],
  regionFilter: BusRegionFilter = 'all',
): BusVehicle[] {
  const q = searchQuery.trim().toLowerCase();
  const impactedSet = new Set(impactedBusIds);

  return buses.filter((bus) => {
    const region = getBusRegion(bus);
    if (regionFilter !== 'all' && region !== regionFilter) {
      return false;
    }
    if (filterMode === 'moving' && !isBusMoving(bus)) {
      return false;
    }
    if (filterMode === 'stationary' && isBusMoving(bus)) {
      return false;
    }
    if (filterMode === 'impacted' && !impactedSet.has(bus.vehicle_id)) {
      return false;
    }
    if (!q) {
      return true;
    }
    return (
      bus.vehicle_id.toLowerCase().includes(q) ||
      bus.route.toLowerCase().includes(q) ||
      bus.corridor.toLowerCase().includes(q) ||
      (bus.district?.toLowerCase().includes(q) ?? false) ||
      region.includes(q)
    );
  });
}

/**
 * Safely extracts the outer polygon coordinate ring from a HydrologyStation,
 * supporting GeoJSON Feature<Polygon>, raw GeoJSON Polygon geometry (returned
 * by POST /api/simulator/scenario), or bbox fallback when polygon is absent.
 */
export function extractPolygonRing(
  station: Pick<HydrologyStation, 'polygon' | 'bbox'> | null | undefined,
): GeoJSON.Position[] {
  if (!station) {
    return [];
  }
  const poly = station.polygon as unknown;
  if (poly && typeof poly === 'object') {
    const asFeature = poly as { geometry?: { coordinates?: unknown } };
    const featureCoords = asFeature.geometry?.coordinates;
    if (Array.isArray(featureCoords) && Array.isArray(featureCoords[0])) {
      return featureCoords[0] as GeoJSON.Position[];
    }
    const asGeometry = poly as { coordinates?: unknown };
    const geomCoords = asGeometry.coordinates;
    if (Array.isArray(geomCoords) && Array.isArray(geomCoords[0])) {
      return geomCoords[0] as GeoJSON.Position[];
    }
  }
  if (Array.isArray(station.bbox) && station.bbox.length === 4) {
    const [minLon, minLat, maxLon, maxLat] = station.bbox;
    if (
      Number.isFinite(minLon) &&
      Number.isFinite(minLat) &&
      Number.isFinite(maxLon) &&
      Number.isFinite(maxLat)
    ) {
      return [
        [minLon, minLat],
        [maxLon, minLat],
        [maxLon, maxLat],
        [minLon, maxLat],
        [minLon, minLat],
      ];
    }
  }
  return [];
}

/**
 * Normalizes a HydrologyStation returned from either GET /api/telemetry/state
 * (Feature<Polygon>) or POST /api/simulator/scenario (raw Polygon geometry)
 * so station.polygon is always a valid GeoJSON Feature<Polygon>.
 */
export function normalizeHydrologyStation(station: HydrologyStation): HydrologyStation {
  const ring = extractPolygonRing(station);
  const featurePolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: {
      station_key: station.station_key,
      name: station.name,
    },
    geometry: {
      type: 'Polygon',
      coordinates: ring.length >= 3 ? [ring] : [],
    },
  };

  return {
    ...station,
    affected_roads: Array.isArray(station.affected_roads) ? station.affected_roads : [],
    polygon: featurePolygon,
  };
}

export function normalizeHydrologyStations(stations: HydrologyStation[]): HydrologyStation[] {
  if (!Array.isArray(stations)) {
    return [];
  }
  return stations.filter(Boolean).map(normalizeHydrologyStation);
}

/**
 * Normalizes detour_geojson from SSE map_update whether sent as
 * GeoJSON Feature<LineString> or raw GeoJSON LineString geometry.
 */
export function normalizeDetourGeoJson(
  raw: unknown,
): GeoJSON.Feature<GeoJSON.LineString> | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as {
    type?: string;
    geometry?: { type?: string; coordinates?: unknown };
    coordinates?: unknown;
    properties?: Record<string, unknown>;
  };

  if (
    obj.type === 'Feature' &&
    obj.geometry?.type === 'LineString' &&
    Array.isArray(obj.geometry.coordinates) &&
    obj.geometry.coordinates.length >= 2
  ) {
    return obj as GeoJSON.Feature<GeoJSON.LineString>;
  }

  if (
    obj.type === 'LineString' &&
    Array.isArray(obj.coordinates) &&
    obj.coordinates.length >= 2
  ) {
    return {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: obj.coordinates as GeoJSON.Position[],
      },
    };
  }

  return null;
}

export function buildStationGeoJson(
  stations: HydrologyStation[],
): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  return {
    type: 'FeatureCollection',
    features: stations
      .map((station) => {
        const ring = extractPolygonRing(station);
        if (ring.length < 3) {
          return null;
        }
        const intensity = computeFloodIntensity(station.water_level_m, station.danger_threshold_m);
        return {
          type: 'Feature' as const,
          id: station.station_key,
          geometry: {
            type: 'Polygon' as const,
            coordinates: [ring],
          },
          properties: {
            station_key: station.station_key,
            station_id: station.station_id,
            name: station.name,
            status: station.status,
            water_level_m: station.water_level_m,
            danger_threshold_m: station.danger_threshold_m,
            rainfall_mm_hr: station.rainfall_mm_hr,
            safe_bypass: station.safe_bypass,
            intensity_ratio: intensity.ratio,
            intensity_pct: intensity.percentage,
            intensity_color: intensity.color,
            intensity_opacity: intensity.fillOpacity,
            intensity_label: intensity.label,
          },
        };
      })
      .filter((feature): feature is NonNullable<typeof feature> => feature !== null),
  };
}

export function extractImpactedBusIdsFromToolOutput(output: unknown): string[] {
  if (!output || typeof output !== 'object') {
    return [];
  }
  const maybeImpacted = (output as { impacted_buses?: unknown }).impacted_buses;
  if (!Array.isArray(maybeImpacted)) {
    return [];
  }
  const ids: string[] = [];
  for (const item of maybeImpacted) {
    if (item && typeof item === 'object' && typeof (item as { vehicle_id?: unknown }).vehicle_id === 'string') {
      ids.push((item as { vehicle_id: string }).vehicle_id);
    }
  }
  return Array.from(new Set(ids));
}

export function formatRiderAlertClipboard(
  advisoryEn: string,
  advisoryBm: string,
  advisoryZh?: string | null,
): string {
  const parts = [
    '[JalanSmart MY — Rapid Penang Advisory]',
    `EN: ${advisoryEn.trim()}`,
    `BM: ${advisoryBm.trim()}`,
  ];
  if (advisoryZh && advisoryZh.trim()) {
    parts.push(`ZH: ${advisoryZh.trim()}`);
  }
  return parts.join('\n\n');
}

/**
 * Returns the backend-provided Mandarin advisory verbatim when present,
 * or synthesizes a concise Malaysian Chinese (Simplified) advisory from the
 * live dispatch payload metadata so the trilingual card is always complete.
 */
export function resolveMandarinAdvisory(input: {
  advisory_zh?: string | null;
  advisory_en?: string | null;
  scenario?: ScenarioType;
  bypass_corridor?: string | null;
  detour_distance_km?: number | null;
  added_travel_time_mins?: number | null;
  stations?: HydrologyStation[];
}): string {
  if (typeof input.advisory_zh === 'string' && input.advisory_zh.trim().length > 0) {
    return input.advisory_zh.trim();
  }

  const corridor =
    (typeof input.bypass_corridor === 'string' && input.bypass_corridor.trim()) ||
    'Jalan Perak → 敦林苍祐医生大道 (Tun Dr Lim Chong Eu Expy)';

  const routeMatch = input.advisory_en?.match(/routes?\s*\(([^)]+)\)/i);
  const routesLabel = routeMatch?.[1]?.trim() || '301、302';

  const metrics: string[] = [];
  if (typeof input.detour_distance_km === 'number' && input.detour_distance_km > 0) {
    metrics.push(`${input.detour_distance_km.toFixed(1)} 公里`);
  }
  if (typeof input.added_travel_time_mins === 'number' && input.added_travel_time_mins > 0) {
    metrics.push(`预计延误 +${Math.round(input.added_travel_time_mins)} 分钟`);
  }
  const metricsSuffix = metrics.length > 0 ? `（${metrics.join('，')}）` : '';

  const isAirItam = /sungai\s+air\s+itam|kampung\s+melayu/i.test(input.advisory_en ?? '');
  const matchedStation =
    input.stations?.find((s) =>
      isAirItam ? s.station_key === 'SG_AIR_ITAM' : s.station_key === 'SG_PINANG',
    ) ?? input.stations?.[0];

  const locationZh = isAirItam ? '亚依淡河（甘榜马来由）' : '槟榔河（比南利路）';
  const roadZh = isAirItam ? '亚依淡路及甘榜马来由低洼路段' : '比南利路及周边低洼路段';

  const levelInfo =
    matchedStation && Number.isFinite(matchedStation.water_level_m)
      ? `（水位 ${matchedStation.water_level_m.toFixed(2)}m / 危险线 ${matchedStation.danger_threshold_m.toFixed(2)}m）`
      : '';

  if (input.scenario === 'HEAVY_RAIN') {
    return `暴雨预警：${locationZh}水位上升${levelInfo}。槟城快捷通（${routesLabel}）巴士可能出现积水延误，已启动 ${corridor} 备用绕道方案${metricsSuffix || '（预计 +4 分钟）'}，请乘客及外送骑士避开低洼路段。`;
  }

  return `突发水灾警报：${locationZh}水位已超警戒线${levelInfo}，${roadZh}受淹。槟城快捷通巴士（${routesLabel}）已改道行驶 ${corridor}${metricsSuffix || '（预计延误 +7 分钟）'}。请乘客与送餐骑士避开低洼路段。`;
}

export function getScenarioQueryPrompt(scenario: ScenarioType): string {
  switch (scenario) {
    case 'FLASH_FLOOD_DANGER':
      return 'Run emergency flood sweep for Sungai Pinang @ Jalan P. Ramlee, identify impacted Rapid Penang buses, and dispatch safe detour.';
    case 'HEAVY_RAIN':
      return 'Run precautionary rain monitoring sweep across George Town hydrology stations and evaluate corridor speeds.';
    default:
      return 'Verify normal river levels across George Town JPS stations and confirm unimpeded Rapid Penang GTFS-RT operations.';
  }
}

export function getFallbackStations(scenario: ScenarioType): HydrologyStation[] {
  const sgPinangPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: { station_key: 'SG_PINANG' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [100.314, 5.4075],
          [100.323, 5.4075],
          [100.323, 5.4145],
          [100.314, 5.4145],
          [100.314, 5.4075],
        ],
      ],
    },
  };

  const sgAirItamPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: { station_key: 'SG_AIR_ITAM' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [100.3035, 5.4045],
          [100.3125, 5.4045],
          [100.3125, 5.4102],
          [100.3035, 5.4102],
          [100.3035, 5.4045],
        ],
      ],
    },
  };

  const sgJelutongPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: { station_key: 'SG_JELUTONG' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [100.3155, 5.3945],
          [100.3248, 5.3945],
          [100.3248, 5.4008],
          [100.3155, 5.4008],
          [100.3155, 5.3945],
        ],
      ],
    },
  };

  const sgPeraiPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: { station_key: 'SG_PERAI' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [100.376, 5.3835],
          [100.402, 5.3835],
          [100.402, 5.3985],
          [100.376, 5.3985],
          [100.376, 5.3835],
        ],
      ],
    },
  };

  const sgJuruPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: { station_key: 'SG_JURU' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [100.408, 5.3245],
          [100.436, 5.3245],
          [100.436, 5.3415],
          [100.408, 5.3415],
          [100.408, 5.3245],
        ],
      ],
    },
  };

  if (scenario === 'FLASH_FLOOD_DANGER') {
    return [
      {
        station_key: 'SG_PINANG',
        station_id: 'JPS-PG-01',
        name: 'Sungai Pinang @ Jalan P. Ramlee',
        water_level_m: 2.88,
        danger_threshold_m: 2.6,
        rainfall_mm_hr: 74.5,
        status: 'DANGER',
        bbox: [100.314, 5.4075, 100.323, 5.4145],
        affected_roads: ['Jalan P. Ramlee', 'Jalan Sungai Pinang', 'Jalan Patani'],
        safe_bypass: 'Jalan Dato Keramat -> Jalan Macalister -> Tun Dr Lim Chong Eu Expy',
        polygon: sgPinangPolygon,
        region: 'island',
      },
      {
        station_key: 'SG_AIR_ITAM',
        station_id: 'JPS-PG-02',
        name: 'Sungai Air Itam @ Jalan Dato Keramat',
        water_level_m: 2.26,
        danger_threshold_m: 2.4,
        rainfall_mm_hr: 51.2,
        status: 'WARNING',
        bbox: [100.3035, 5.4045, 100.3125, 5.4102],
        affected_roads: ['Lorong Kulit', 'Jalan Air Itam Lower'],
        safe_bypass: 'Jalan Scotland -> Jalan Utama',
        polygon: sgAirItamPolygon,
        region: 'island',
      },
      {
        station_key: 'SG_JELUTONG',
        station_id: 'JPS-PG-03',
        name: 'Sungai Jelutong @ Jalan Perak',
        water_level_m: 1.84,
        danger_threshold_m: 2.2,
        rainfall_mm_hr: 38.0,
        status: 'WARNING',
        bbox: [100.3155, 5.3945, 100.3248, 5.4008],
        affected_roads: ['Jalan Perak South'],
        safe_bypass: 'Lebuhraya Tun Dr Lim Chong Eu',
        polygon: sgJelutongPolygon,
        region: 'island',
      },
      {
        station_key: 'SG_PERAI',
        station_id: 'JPS-SP-04',
        name: 'Sungai Perai @ Butterworth / Seberang Jaya',
        water_level_m: 2.52,
        danger_threshold_m: 2.8,
        rainfall_mm_hr: 48.6,
        status: 'WARNING',
        bbox: [100.376, 5.3835, 100.402, 5.3985],
        affected_roads: ['Jalan Baru Perai', 'Seberang Jaya Underpass'],
        safe_bypass: 'BKE Expressway -> Lebuhraya Utara-Selatan',
        polygon: sgPeraiPolygon,
        region: 'mainland',
      },
      {
        station_key: 'SG_JURU',
        station_id: 'JPS-SP-05',
        name: 'Sungai Juru @ Bukit Tengah',
        water_level_m: 1.96,
        danger_threshold_m: 2.5,
        rainfall_mm_hr: 34.2,
        status: 'NORMAL',
        bbox: [100.408, 5.3245, 100.436, 5.3415],
        affected_roads: [],
        safe_bypass: 'Jalan Kebun Nenas Elevated',
        polygon: sgJuruPolygon,
        region: 'mainland',
      },
    ];
  }

  if (scenario === 'HEAVY_RAIN') {
    return [
      {
        station_key: 'SG_PINANG',
        station_id: 'JPS-PG-01',
        name: 'Sungai Pinang @ Jalan P. Ramlee',
        water_level_m: 2.24,
        danger_threshold_m: 2.6,
        rainfall_mm_hr: 42.8,
        status: 'WARNING',
        bbox: [100.314, 5.4075, 100.323, 5.4145],
        affected_roads: ['Jalan P. Ramlee (Low-lying Curb Lanes)'],
        safe_bypass: 'Jalan Dato Keramat -> Jalan Perak Elevated',
        polygon: sgPinangPolygon,
        region: 'island',
      },
      {
        station_key: 'SG_AIR_ITAM',
        station_id: 'JPS-PG-02',
        name: 'Sungai Air Itam @ Jalan Dato Keramat',
        water_level_m: 1.92,
        danger_threshold_m: 2.4,
        rainfall_mm_hr: 31.4,
        status: 'WARNING',
        bbox: [100.3035, 5.4045, 100.3125, 5.4102],
        affected_roads: ['Jalan Air Itam Curbside'],
        safe_bypass: 'Jalan Scotland',
        polygon: sgAirItamPolygon,
        region: 'island',
      },
      {
        station_key: 'SG_JELUTONG',
        station_id: 'JPS-PG-03',
        name: 'Sungai Jelutong @ Jalan Perak',
        water_level_m: 1.36,
        danger_threshold_m: 2.2,
        rainfall_mm_hr: 24.0,
        status: 'NORMAL',
        bbox: [100.3155, 5.3945, 100.3248, 5.4008],
        affected_roads: [],
        safe_bypass: 'Standard Corridor',
        polygon: sgJelutongPolygon,
        region: 'island',
      },
      {
        station_key: 'SG_PERAI',
        station_id: 'JPS-SP-04',
        name: 'Sungai Perai @ Butterworth / Seberang Jaya',
        water_level_m: 2.28,
        danger_threshold_m: 2.8,
        rainfall_mm_hr: 36.5,
        status: 'WARNING',
        bbox: [100.376, 5.3835, 100.402, 5.3985],
        affected_roads: ['Jalan Baru Perai'],
        safe_bypass: 'BKE Expressway',
        polygon: sgPeraiPolygon,
        region: 'mainland',
      },
      {
        station_key: 'SG_JURU',
        station_id: 'JPS-SP-05',
        name: 'Sungai Juru @ Bukit Tengah',
        water_level_m: 1.54,
        danger_threshold_m: 2.5,
        rainfall_mm_hr: 22.1,
        status: 'NORMAL',
        bbox: [100.408, 5.3245, 100.436, 5.3415],
        affected_roads: [],
        safe_bypass: 'Standard Corridor',
        polygon: sgJuruPolygon,
        region: 'mainland',
      },
    ];
  }

  return [
    {
      station_key: 'SG_PINANG',
      station_id: 'JPS-PG-01',
      name: 'Sungai Pinang @ Jalan P. Ramlee',
      water_level_m: 1.18,
      danger_threshold_m: 2.6,
      rainfall_mm_hr: 2.4,
      status: 'NORMAL',
      bbox: [100.314, 5.4075, 100.323, 5.4145],
      affected_roads: [],
      safe_bypass: 'Standard Corridor',
      polygon: sgPinangPolygon,
      region: 'island',
    },
    {
      station_key: 'SG_AIR_ITAM',
      station_id: 'JPS-PG-02',
      name: 'Sungai Air Itam @ Jalan Dato Keramat',
      water_level_m: 1.04,
      danger_threshold_m: 2.4,
      rainfall_mm_hr: 1.6,
      status: 'NORMAL',
      bbox: [100.3035, 5.4045, 100.3125, 5.4102],
      affected_roads: [],
      safe_bypass: 'Standard Corridor',
      polygon: sgAirItamPolygon,
      region: 'island',
    },
    {
      station_key: 'SG_JELUTONG',
      station_id: 'JPS-PG-03',
      name: 'Sungai Jelutong @ Jalan Perak',
      water_level_m: 0.92,
      danger_threshold_m: 2.2,
      rainfall_mm_hr: 0.8,
      status: 'NORMAL',
      bbox: [100.3155, 5.3945, 100.3248, 5.4008],
      affected_roads: [],
      safe_bypass: 'Standard Corridor',
      polygon: sgJelutongPolygon,
      region: 'island',
    },
    {
      station_key: 'SG_PERAI',
      station_id: 'JPS-SP-04',
      name: 'Sungai Perai @ Butterworth / Seberang Jaya',
      water_level_m: 1.24,
      danger_threshold_m: 2.8,
      rainfall_mm_hr: 1.4,
      status: 'NORMAL',
      bbox: [100.376, 5.3835, 100.402, 5.3985],
      affected_roads: [],
      safe_bypass: 'Standard Corridor',
      polygon: sgPeraiPolygon,
      region: 'mainland',
    },
    {
      station_key: 'SG_JURU',
      station_id: 'JPS-SP-05',
      name: 'Sungai Juru @ Bukit Tengah',
      water_level_m: 1.08,
      danger_threshold_m: 2.5,
      rainfall_mm_hr: 1.1,
      status: 'NORMAL',
      bbox: [100.408, 5.3245, 100.436, 5.3415],
      affected_roads: [],
      safe_bypass: 'Standard Corridor',
      polygon: sgJuruPolygon,
      region: 'mainland',
    },
  ];
}

export function getFallbackBuses(scenario: ScenarioType, tickOffset = 0): BusVehicle[] {
  const driftLon = tickOffset === 0 ? 0 : Math.sin(tickOffset * 0.7) * 0.0005;
  const driftLat = tickOffset === 0 ? 0 : Math.cos(tickOffset * 0.6) * 0.0004;
  const speedDelta = tickOffset === 0 ? 0 : ((tickOffset % 3) - 1) * 2;

  return [
    // Penang Island — George Town Core (4 required stage seed buses preserved at exact positions)
    {
      vehicle_id: 'PG-301-A',
      trip_id: 'RAPID-301-0840',
      route: '301',
      corridor: 'Weld Quay - Komtar - Relau',
      lat: Number((5.4112 + driftLat).toFixed(5)),
      lon: Number((100.3186 + driftLon).toFixed(5)),
      speed_kmh: scenario === 'FLASH_FLOOD_DANGER' ? 6 : Math.max(12, 28 + speedDelta),
      bearing: 214,
      source: 'gtfs-rt-penang-sim',
      region: 'island',
      district: 'George Town',
    },
    {
      vehicle_id: 'PG-302-B',
      trip_id: 'RAPID-302-0845',
      route: '302',
      corridor: 'Weld Quay - Jalan P. Ramlee - Batu Maung',
      lat: Number((5.4058 - driftLat * 0.5).toFixed(5)),
      lon: Number((100.3142 + driftLon * 0.5).toFixed(5)),
      speed_kmh: 0,
      bearing: 162,
      source: 'gtfs-rt-penang-sim',
      region: 'island',
      district: 'George Town',
    },
    {
      vehicle_id: 'PG-401E-C',
      trip_id: 'RAPID-401E-0830',
      route: '401E',
      corridor: 'Komtar - Jelutong - Bayan Lepas Airport',
      lat: Number((5.3985 + driftLat * 0.8).toFixed(5)),
      lon: Number((100.3274 - driftLon * 0.6).toFixed(5)),
      speed_kmh: scenario === 'FLASH_FLOOD_DANGER' ? 24 : Math.max(18, 36 + speedDelta),
      bearing: 188,
      source: 'gtfs-rt-penang-sim',
      region: 'island',
      district: 'Jelutong',
    },
    {
      vehicle_id: 'PG-101-D',
      trip_id: 'RAPID-101-0850',
      route: '101',
      corridor: 'Weld Quay - Penang Road - Teluk Bahang',
      lat: Number((5.4184 - driftLat * 0.4).toFixed(5)),
      lon: Number((100.3312 - driftLon * 0.7).toFixed(5)),
      speed_kmh: scenario === 'HEAVY_RAIN' ? 14 : Math.max(10, 21 + speedDelta),
      bearing: 295,
      source: 'gtfs-rt-penang-sim',
      region: 'island',
      district: 'George Town',
    },
    // Penang Island — Wider Island Corridors
    {
      vehicle_id: 'PG-204-E',
      trip_id: 'RAPID-204-0852',
      route: '204',
      corridor: 'Weld Quay - Air Itam - Penang Hill',
      lat: Number((5.4024 + driftLat * 0.6).toFixed(5)),
      lon: Number((100.2815 - driftLon * 0.5).toFixed(5)),
      speed_kmh: scenario === 'FLASH_FLOOD_DANGER' ? 14 : Math.max(15, 26 + speedDelta),
      bearing: 258,
      source: 'gtfs-rt-penang-sim',
      region: 'island',
      district: 'Air Itam',
    },
    {
      vehicle_id: 'PG-306-F',
      trip_id: 'RAPID-306-0835',
      route: '306',
      corridor: 'Penang Airport - Bayan Baru - Hospital Penang',
      lat: Number((5.3248 + driftLat * 0.9).toFixed(5)),
      lon: Number((100.2892 + driftLon * 0.4).toFixed(5)),
      speed_kmh: scenario === 'HEAVY_RAIN' ? 22 : Math.max(20, 38 + speedDelta),
      bearing: 14,
      source: 'gtfs-rt-penang-sim',
      region: 'island',
      district: 'Bayan Baru',
    },
    {
      vehicle_id: 'PG-502-G',
      trip_id: 'RAPID-502-0820',
      route: '502',
      corridor: 'Weld Quay - Balik Pulau - Pekan Genting',
      lat: Number((5.3518 - driftLat * 0.5).toFixed(5)),
      lon: Number((100.2376 + driftLon * 0.6).toFixed(5)),
      speed_kmh: Math.max(16, 31 + speedDelta),
      bearing: 232,
      source: 'gtfs-rt-penang-sim',
      region: 'island',
      district: 'Balik Pulau',
    },
    // Seberang Perai (Mainland Penang) Corridors
    {
      vehicle_id: 'SP-701-H',
      trip_id: 'RAPID-701-0842',
      route: '701',
      corridor: 'Penang Sentral (Butterworth) - Bukit Mertajam',
      lat: Number((5.3945 + driftLat * 0.6).toFixed(5)),
      lon: Number((100.3712 + driftLon * 0.8).toFixed(5)),
      speed_kmh: scenario === 'FLASH_FLOOD_DANGER' ? 12 : Math.max(18, 34 + speedDelta),
      bearing: 112,
      source: 'gtfs-rt-penang-sim',
      region: 'mainland',
      district: 'Butterworth',
    },
    {
      vehicle_id: 'SP-703-J',
      trip_id: 'RAPID-703-0848',
      route: '703',
      corridor: 'Penang Sentral - Seberang Jaya - Sunway Carnival',
      lat: Number((5.3976 - driftLat * 0.3).toFixed(5)),
      lon: Number((100.3985 + driftLon * 0.4).toFixed(5)),
      speed_kmh: 0,
      bearing: 88,
      source: 'gtfs-rt-penang-sim',
      region: 'mainland',
      district: 'Seberang Jaya',
    },
    {
      vehicle_id: 'SP-601-K',
      trip_id: 'RAPID-601-0830',
      route: '601',
      corridor: 'Butterworth - Kepala Batas - Bertam',
      lat: Number((5.5122 + driftLat * 0.7).toFixed(5)),
      lon: Number((100.4276 - driftLon * 0.5).toFixed(5)),
      speed_kmh: Math.max(24, 42 + speedDelta),
      bearing: 22,
      source: 'gtfs-rt-penang-sim',
      region: 'mainland',
      district: 'Kepala Batas',
    },
    {
      vehicle_id: 'SP-801-L',
      trip_id: 'RAPID-801-0825',
      route: '801',
      corridor: 'Butterworth - Perai - Nibong Tebal',
      lat: Number((5.2768 - driftLat * 0.8).toFixed(5)),
      lon: Number((100.4765 + driftLon * 0.5).toFixed(5)),
      speed_kmh: scenario === 'HEAVY_RAIN' ? 28 : Math.max(26, 46 + speedDelta),
      bearing: 164,
      source: 'gtfs-rt-penang-sim',
      region: 'mainland',
      district: 'Simpang Ampat',
    },
    {
      vehicle_id: 'SP-709-M',
      trip_id: 'RAPID-709-0850',
      route: '709',
      corridor: 'Bukit Mertajam - Alma - Machang Bubok',
      lat: Number((5.3632 + driftLat * 0.2).toFixed(5)),
      lon: Number((100.4614 - driftLon * 0.3).toFixed(5)),
      speed_kmh: 0,
      bearing: 138,
      source: 'gtfs-rt-penang-sim',
      region: 'mainland',
      district: 'Bukit Mertajam',
    },
    {
      vehicle_id: 'SP-CAT-N',
      trip_id: 'RAPID-CATBK-0844',
      route: 'CAT-BK',
      corridor: 'Penang Bridge Express - Batu Kawan Industrial',
      lat: Number((5.2492 + driftLat * 0.9).toFixed(5)),
      lon: Number((100.4368 - driftLon * 0.7).toFixed(5)),
      speed_kmh: scenario === 'FLASH_FLOOD_DANGER' ? 32 : Math.max(30, 52 + speedDelta),
      bearing: 196,
      source: 'gtfs-rt-penang-sim',
      region: 'mainland',
      district: 'Batu Kawan',
    },
  ];
}

export function getFallbackTelemetryState(
  scenario: ScenarioType,
  tickOffset = 0,
): TelemetryStateResponse {
  return {
    active_scenario: scenario,
    buses: getFallbackBuses(scenario, tickOffset),
    stations: getFallbackStations(scenario),
    timestamp: Date.now(),
  };
}

export interface FallbackSsePlan {
  orchestratorStart: OrchestratorStartPayload;
  steps: Array<{
    stepEvent: AgentStepPayload;
    resultEvent: ToolResultPayload;
  }>;
  mapUpdate: MapUpdatePayload | null;
  finalSummary: FinalSummaryPayload;
}

export function buildFallbackSsePlan(
  scenario: ScenarioType,
  buses: BusVehicle[],
  stations: HydrologyStation[],
): FallbackSsePlan {
  const sgPinang = stations.find((s) => s.station_key === 'SG_PINANG') ?? stations[0];
  const impactedBuses =
    scenario === 'FLASH_FLOOD_DANGER'
      ? buses.filter((b) => b.vehicle_id === 'PG-301-A' || b.vehicle_id === 'PG-302-B')
      : scenario === 'HEAVY_RAIN'
        ? buses.filter((b) => b.vehicle_id === 'PG-302-B')
        : [];

  const islandBuses = buses.filter((b) => getBusRegion(b) === 'island').length;
  const mainlandBuses = buses.length - islandBuses;
  const islandStations = stations.filter((s) => (s.region ?? 'island') === 'island').length;
  const mainlandStations = stations.length - islandStations;

  const detourGeoJson: GeoJSON.Feature<GeoJSON.LineString> = {
    type: 'Feature',
    properties: {
      name: 'OSRM Safe Flood Bypass (Jalan Macalister -> Tun Dr Lim Chong Eu Expy)',
      distance_km: 4.8,
      eta_delta_min: 7,
    },
    geometry: {
      type: 'LineString',
      coordinates: [
        [100.3292, 5.4146],
        [100.3256, 5.4158],
        [100.3198, 5.4164],
        [100.3125, 5.4152],
        [100.3106, 5.4114],
        [100.3118, 5.4052],
        [100.3175, 5.4024],
        [100.3254, 5.4021],
        [100.3282, 5.3982],
      ],
    },
  };

  const mapUpdate: MapUpdatePayload | null =
    scenario === 'NORMAL'
      ? null
      : scenario === 'HEAVY_RAIN'
        ? {
            detour_geojson: detourGeoJson,
            advisory_en:
              `Heavy rain warning near Sungai Pinang (${sgPinang.water_level_m.toFixed(2)}m / ${sgPinang.danger_threshold_m.toFixed(2)}m). Route 302 experiencing standing water delays along Jalan P. Ramlee; precautionary bypass via Jalan Dato Keramat is on standby (+4 min).`,
            advisory_bm:
              `Amaran hujan lebat berhampiran Sungai Pinang (${sgPinang.water_level_m.toFixed(2)}m / ${sgPinang.danger_threshold_m.toFixed(2)}m). Laluan 302 mengalami kelewatan air bertakung di Jalan P. Ramlee; lencongan berjaga-jaga melalui Jalan Dato Keramat sedia diaktifkan (+4 minit).`,
            advisory_zh:
              `暴雨预警：槟榔河水位升至 ${sgPinang.water_level_m.toFixed(2)}m（危险线 ${sgPinang.danger_threshold_m.toFixed(2)}m）。槟城快捷通 302 号巴士在比南利路受积水影响，已准备经柑仔园路（Jalan Dato Keramat）绕道（+4 分钟）。`,
          }
        : {
            detour_geojson: detourGeoJson,
            advisory_en:
              `FLASH FLOOD ALERT: Sungai Pinang at Jalan P. Ramlee has exceeded danger level (${sgPinang.water_level_m.toFixed(2)}m / ${sgPinang.danger_threshold_m.toFixed(2)}m). Rapid Penang Routes 301 & 302 are rerouted via Jalan Macalister and Tun Dr Lim Chong Eu Expy (+7 min). Avoid Jalan P. Ramlee stops.`,
            advisory_bm:
              `AMARAN BANJIR KILAT: Paras air Sungai Pinang di Jalan P. Ramlee melebihi tahap bahaya (${sgPinang.water_level_m.toFixed(2)}m / ${sgPinang.danger_threshold_m.toFixed(2)}m). Bas Rapid Penang Laluan 301 & 302 dilencongkan melalui Jalan Macalister dan Lebuhraya Tun Dr Lim Chong Eu (+7 minit). Elakkan hentian Jalan P. Ramlee.`,
            advisory_zh:
              `突发水灾警报：槟榔河（比南利路）水位已达 ${sgPinang.water_level_m.toFixed(2)}m，超过危险线（${sgPinang.danger_threshold_m.toFixed(2)}m）。槟城快捷通 301 及 302 号巴士已改道经中路（Jalan Macalister）与敦林苍祐医生大道（+7 分钟）。请避开比南利路巴士站。`,
          };

  const summary =
    scenario === 'FLASH_FLOOD_DANGER'
      ? `Sungai Pinang reached ${sgPinang.water_level_m.toFixed(2)}m against ${sgPinang.danger_threshold_m.toFixed(2)}m danger threshold. Scanned ${buses.length} Penang buses (${islandBuses} Island, ${mainlandBuses} Mainland); 2 George Town vehicles (PG-301-A, PG-302-B) rerouted via Jalan Macalister.`
      : scenario === 'HEAVY_RAIN'
        ? `Elevated rainfall (${sgPinang.rainfall_mm_hr.toFixed(1)} mm/hr) detected across Island & Seberang Perai gauges (${sgPinang.water_level_m.toFixed(2)}m at SG_PINANG). Standby bypass plotted for Jalan P. Ramlee.`
        : `All ${stations.length} Penang Island & Seberang Perai JPS sensors report nominal river levels. All ${buses.length} Rapid Penang buses (${islandBuses} Island, ${mainlandBuses} Mainland) operating on standard schedules.`;

  return {
    orchestratorStart: {
      message:
        scenario === 'FLASH_FLOOD_DANGER'
          ? 'Emergency multi-agent flood sweep initiated across Penang State'
          : scenario === 'HEAVY_RAIN'
            ? 'Heavy rainfall readiness sweep initiated for Island & Mainland gauges'
            : 'Routine Penang Island & Seberang Perai telemetry sweep initiated',
    },
    steps: [
      {
        stepEvent: {
          step: 1,
          agent: 'Hydrology Sentinel Agent',
          tool: 'hydrology_sentinel_check',
          args: { region: 'penang_state', scenario },
          status: 'running',
        },
        resultEvent: {
          step: 1,
          agent: 'Hydrology Sentinel Agent',
          tool: 'hydrology_sentinel_check',
          latency_ms: 142,
          output: {
            scenario,
            critical_station: sgPinang.station_key,
            water_level_m: sgPinang.water_level_m,
            danger_threshold_m: sgPinang.danger_threshold_m,
            rainfall_mm_hr: sgPinang.rainfall_mm_hr,
            status: sgPinang.status,
            stations_checked: stations.length,
            island_stations: islandStations,
            mainland_stations: mainlandStations,
            affected_roads: sgPinang.affected_roads,
          },
        },
      },
      {
        stepEvent: {
          step: 2,
          agent: 'Transit Telemetry Analyst',
          tool: 'transit_telemetry_impact',
          args: {
            station_key: sgPinang.station_key,
            active_bus_count: buses.length,
          },
          status: 'running',
        },
        resultEvent: {
          step: 2,
          agent: 'Transit Telemetry Analyst',
          tool: 'transit_telemetry_impact',
          latency_ms: 186,
          output: {
            scanned_buses: buses.length,
            island_buses: islandBuses,
            mainland_buses: mainlandBuses,
            impacted_count: impactedBuses.length,
            impacted_buses: impactedBuses.map((bus) => ({
              vehicle_id: bus.vehicle_id,
              route: bus.route,
              corridor: bus.corridor,
              speed_kmh: bus.speed_kmh,
              region: getBusRegion(bus),
            })),
          },
        },
      },
      {
        stepEvent: {
          step: 3,
          agent: 'Route & Alert Dispatcher',
          tool: 'dispatcher_compute_reroute',
          args: {
            corridor: 'Jalan P. Ramlee',
            bypass_preference: sgPinang.safe_bypass,
            impacted_vehicle_ids: impactedBuses.map((b) => b.vehicle_id),
          },
          status: 'running',
        },
        resultEvent: {
          step: 3,
          agent: 'Route & Alert Dispatcher',
          tool: 'dispatcher_compute_reroute',
          latency_ms: 214,
          output: {
            detour_active: mapUpdate !== null,
            bypass_corridor: mapUpdate ? sgPinang.safe_bypass : 'None (Standard Flow)',
            eta_overhead_min: scenario === 'FLASH_FLOOD_DANGER' ? 7 : scenario === 'HEAVY_RAIN' ? 4 : 0,
            corridor_distance_km: mapUpdate ? 4.8 : 0,
            languages_dispatched: mapUpdate ? ['EN', 'BM', 'ZH'] : [],
          },
        },
      },
    ],
    mapUpdate,
    finalSummary: {
      summary,
      timestamp: Date.now(),
    },
  };
}

export interface ValidatedIncidentPayload {
  scenario: ScenarioType;
  stationKey: string;
  waterLevelM: number;
  dangerThresholdM: number;
  impactedBusIds: string[];
  advisoryEn: string;
  advisoryBm: string;
  summary: string;
  operatorNote: string | null;
}

export function validateIncidentPayload(
  raw: unknown,
): { ok: true; data: ValidatedIncidentPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const scenario = obj.scenario;
  if (typeof scenario !== 'string' || !ALLOWED_SCENARIOS.includes(scenario as ScenarioType)) {
    return { ok: false, error: 'Invalid scenario type.' };
  }

  const stationKey = typeof obj.stationKey === 'string' ? obj.stationKey.trim().toUpperCase() : '';
  if (!stationKey || stationKey.length > 48 || !/^[A-Z0-9_-]+$/.test(stationKey)) {
    return { ok: false, error: 'Invalid station key.' };
  }

  const waterLevelM = Number(obj.waterLevelM);
  const dangerThresholdM = Number(obj.dangerThresholdM);
  if (!Number.isFinite(waterLevelM) || waterLevelM < 0 || waterLevelM > 30) {
    return { ok: false, error: 'Water level must be a valid measurement between 0 and 30m.' };
  }
  if (!Number.isFinite(dangerThresholdM) || dangerThresholdM <= 0 || dangerThresholdM > 30) {
    return { ok: false, error: 'Danger threshold must be a positive measurement up to 30m.' };
  }

  const rawIds = Array.isArray(obj.impactedBusIds) ? obj.impactedBusIds : [];
  const impactedBusIds = rawIds
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 32)
    .slice(0, 50)
    .map((id) => id.trim());

  const advisoryEn = typeof obj.advisoryEn === 'string' ? obj.advisoryEn.trim().slice(0, 1200) : '';
  const advisoryBm = typeof obj.advisoryBm === 'string' ? obj.advisoryBm.trim().slice(0, 1200) : '';
  const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 1200) : '';
  if (!advisoryEn || !advisoryBm || !summary) {
    return { ok: false, error: 'Advisory (EN & BM) and summary are required.' };
  }

  const operatorNote =
    typeof obj.operatorNote === 'string' && obj.operatorNote.trim().length > 0
      ? obj.operatorNote.trim().slice(0, 500)
      : null;

  return {
    ok: true,
    data: {
      scenario: scenario as ScenarioType,
      stationKey,
      waterLevelM,
      dangerThresholdM,
      impactedBusIds,
      advisoryEn,
      advisoryBm,
      summary,
      operatorNote,
    },
  };
}

export function validateWatchlistPayload(raw: {
  stationKey?: unknown;
  customAlertLevelM?: unknown;
  notes?: unknown;
}):
  | { ok: true; data: { stationKey: string; customAlertLevelM: number; notes: string | null } }
  | { ok: false; error: string } {
  const stationKey = typeof raw.stationKey === 'string' ? raw.stationKey.trim().toUpperCase() : '';
  if (!stationKey || stationKey.length > 48 || !/^[A-Z0-9_-]+$/.test(stationKey)) {
    return { ok: false, error: 'Invalid station key.' };
  }
  const customAlertLevelM = Number(raw.customAlertLevelM);
  if (!Number.isFinite(customAlertLevelM) || customAlertLevelM < 0.2 || customAlertLevelM > 20) {
    return { ok: false, error: 'Alert threshold must be between 0.2m and 20m.' };
  }
  const notes =
    typeof raw.notes === 'string' && raw.notes.trim().length > 0
      ? raw.notes.trim().slice(0, 400)
      : null;

  return { ok: true, data: { stationKey, customAlertLevelM, notes } };
}

const SCENARIO_CHART_META: Record<
  ScenarioType,
  { label: string; color: string }
> = {
  NORMAL: { label: 'Normal', color: '#10b981' },
  HEAVY_RAIN: { label: 'Heavy Rain', color: '#f59e0b' },
  FLASH_FLOOD_DANGER: { label: 'Flash Flood', color: '#ef4444' },
};

export function buildScenarioChartData(
  rows: Array<{ scenario: string; count: number }>,
): {
  total: number;
  distribution: Array<{
    scenario: ScenarioType;
    label: string;
    count: number;
    percentage: number;
    color: string;
  }>;
} {
  const countMap = new Map<ScenarioType, number>([
    ['NORMAL', 0],
    ['HEAVY_RAIN', 0],
    ['FLASH_FLOOD_DANGER', 0],
  ]);

  for (const row of rows) {
    const key = String(row.scenario).toUpperCase() as ScenarioType;
    if (countMap.has(key)) {
      const n = Number(row.count);
      if (Number.isFinite(n) && n >= 0) {
        countMap.set(key, (countMap.get(key) ?? 0) + Math.floor(n));
      }
    }
  }

  let total = 0;
  for (const c of countMap.values()) {
    total += c;
  }

  const distribution = ALLOWED_SCENARIOS.map((scenario) => {
    const count = countMap.get(scenario) ?? 0;
    const percentage = total > 0 ? Math.round((count / total) * 100) : 0;
    return {
      scenario,
      label: SCENARIO_CHART_META[scenario].label,
      count,
      percentage,
      color: SCENARIO_CHART_META[scenario].color,
    };
  });

  return { total, distribution };
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function extractMapsGroundingLinks(
  groundingChunks: unknown,
): Array<{ title: string; uri: string; snippets: string[] }> {
  if (!Array.isArray(groundingChunks)) {
    return [];
  }

  const seen = new Set<string>();
  const links: Array<{ title: string; uri: string; snippets: string[] }> = [];

  for (const chunk of groundingChunks) {
    if (!chunk || typeof chunk !== 'object') {
      continue;
    }
    const maps = (chunk as { maps?: unknown }).maps;
    if (!maps || typeof maps !== 'object') {
      continue;
    }
    const mapsObj = maps as {
      uri?: unknown;
      title?: unknown;
      placeAnswerSources?: { reviewSnippets?: unknown };
    };

    const uri = typeof mapsObj.uri === 'string' ? mapsObj.uri.trim() : '';
    const title = typeof mapsObj.title === 'string' ? mapsObj.title.trim() : '';

    const snippets: string[] = [];
    const rawSnippets = mapsObj.placeAnswerSources?.reviewSnippets;
    if (Array.isArray(rawSnippets)) {
      for (const snip of rawSnippets) {
        if (snip && typeof snip === 'object') {
          const text =
            typeof (snip as { content?: unknown }).content === 'string'
              ? (snip as { content: string }).content.trim()
              : typeof (snip as { text?: unknown }).text === 'string'
                ? (snip as { text: string }).text.trim()
                : '';
          if (text) {
            snippets.push(text.slice(0, 220));
          }
          const snipUri =
            typeof (snip as { googleMapsUri?: unknown }).googleMapsUri === 'string'
              ? (snip as { googleMapsUri: string }).googleMapsUri.trim()
              : typeof (snip as { uri?: unknown }).uri === 'string'
                ? (snip as { uri: string }).uri.trim()
                : '';
          if (snipUri && isSafeHttpUrl(snipUri) && !seen.has(snipUri)) {
            seen.add(snipUri);
            links.push({
              title: title ? `${title} (Review)` : 'Google Maps Place Review',
              uri: snipUri,
              snippets: text ? [text.slice(0, 220)] : [],
            });
          }
        }
      }
    }

    if (uri && isSafeHttpUrl(uri) && !seen.has(uri)) {
      seen.add(uri);
      links.push({
        title: title || 'View on Google Maps',
        uri,
        snippets: snippets.slice(0, 2),
      });
    }
  }

  return links;
}

export const ALLOWED_CHAT_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

export function validateChatPayload(raw: unknown):
  | {
      ok: true;
      data: {
        messages: Array<{ role: 'user' | 'model'; text: string }>;
        model: (typeof ALLOWED_CHAT_MODELS)[number];
        useMapsGrounding: boolean;
        scenario: ScenarioType;
        userLocation: { latitude: number; longitude: number } | null;
      };
    }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const rawMessages = obj.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return { ok: false, error: 'At least one chat message is required.' };
  }

  const messages: Array<{ role: 'user' | 'model'; text: string }> = [];
  for (const item of rawMessages.slice(-20)) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const role = (item as { role?: unknown }).role;
    const text = typeof (item as { text?: unknown }).text === 'string'
      ? (item as { text: string }).text.trim()
      : '';
    if ((role === 'user' || role === 'model') && text.length > 0) {
      messages.push({ role, text: text.slice(0, 2000) });
    }
  }

  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    return { ok: false, error: 'The latest message must be a non-empty user prompt.' };
  }

  const requestedModel = typeof obj.model === 'string' ? obj.model : 'gemini-4-hydrogen';
  const model = ALLOWED_CHAT_MODELS.includes(requestedModel as (typeof ALLOWED_CHAT_MODELS)[number])
    ? (requestedModel as (typeof ALLOWED_CHAT_MODELS)[number])
    : 'gemini-4-hydrogen';

  const useMapsGrounding = Boolean(obj.useMapsGrounding);
  const scenario =
    typeof obj.scenario === 'string' && ALLOWED_SCENARIOS.includes(obj.scenario as ScenarioType)
      ? (obj.scenario as ScenarioType)
      : 'NORMAL';

  let userLocation: { latitude: number; longitude: number } | null = null;
  if (obj.userLocation && typeof obj.userLocation === 'object') {
    const lat = Number((obj.userLocation as { latitude?: unknown }).latitude);
    const lng = Number((obj.userLocation as { longitude?: unknown }).longitude);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      userLocation = { latitude: lat, longitude: lng };
    }
  }

  return {
    ok: true,
    data: {
      messages,
      model,
      useMapsGrounding,
      scenario,
      userLocation,
    },
  };
}

export function validateStationThresholdPayload(raw: unknown):
  | {
      ok: true;
      data: {
        stationKey: string;
        dangerThresholdM: number;
      };
    }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const stationKey =
    typeof obj.stationKey === 'string' ? obj.stationKey.trim().toUpperCase() : '';
  if (!/^[A-Z0-9_]{2,40}$/.test(stationKey)) {
    return { ok: false, error: 'Valid station key is required (e.g. SG_PINANG).' };
  }

  const dangerThresholdM = Number(obj.dangerThresholdM);
  if (!Number.isFinite(dangerThresholdM) || dangerThresholdM < 0.5 || dangerThresholdM > 15) {
    return {
      ok: false,
      error: 'Danger threshold must be between 0.50m and 15.00m.',
    };
  }

  return {
    ok: true,
    data: {
      stationKey,
      dangerThresholdM: Number(dangerThresholdM.toFixed(2)),
    },
  };
}

export function applyStationThresholdOverrides(
  stations: HydrologyStation[],
  overrides: ReadonlyArray<{ stationKey: string; dangerThresholdM: number }>,
): HydrologyStation[] {
  if (overrides.length === 0) {
    return stations;
  }
  const byKey = new Map<string, number>();
  for (const item of overrides) {
    if (
      typeof item.stationKey === 'string' &&
      Number.isFinite(item.dangerThresholdM) &&
      item.dangerThresholdM >= 0.5 &&
      item.dangerThresholdM <= 15
    ) {
      byKey.set(item.stationKey.toUpperCase(), Number(item.dangerThresholdM.toFixed(2)));
    }
  }

  return stations.map((station) => {
    const customThreshold = byKey.get(station.station_key.toUpperCase());
    if (customThreshold === undefined) {
      return station;
    }
    const status: HydrologyStation['status'] =
      station.water_level_m >= customThreshold
        ? 'DANGER'
        : station.water_level_m >= customThreshold * 0.8
          ? 'WARNING'
          : 'NORMAL';

    return {
      ...station,
      danger_threshold_m: customThreshold,
      status,
    };
  });
}

export interface HistoricalCorridorProfile {
  routeKey: string;
  baselineSegmentKm: number;
  historicalAvgSpeedKmh: number;
  historicalSegmentMins: number;
  bypassSpeedKmh: number;
}

const HISTORICAL_CORRIDOR_PROFILES: Record<string, HistoricalCorridorProfile> = {
  '301': {
    routeKey: '301',
    baselineSegmentKm: 3.4,
    historicalAvgSpeedKmh: 22,
    historicalSegmentMins: 9.3,
    bypassSpeedKmh: 28,
  },
  '302': {
    routeKey: '302',
    baselineSegmentKm: 3.6,
    historicalAvgSpeedKmh: 21,
    historicalSegmentMins: 10.3,
    bypassSpeedKmh: 27,
  },
  '303': {
    routeKey: '303',
    baselineSegmentKm: 3.5,
    historicalAvgSpeedKmh: 23,
    historicalSegmentMins: 9.1,
    bypassSpeedKmh: 29,
  },
  '304': {
    routeKey: '304',
    baselineSegmentKm: 3.8,
    historicalAvgSpeedKmh: 24,
    historicalSegmentMins: 9.5,
    bypassSpeedKmh: 30,
  },
  '306': {
    routeKey: '306',
    baselineSegmentKm: 4.1,
    historicalAvgSpeedKmh: 26,
    historicalSegmentMins: 9.5,
    bypassSpeedKmh: 31,
  },
  '401E': {
    routeKey: '401E',
    baselineSegmentKm: 4.5,
    historicalAvgSpeedKmh: 31,
    historicalSegmentMins: 8.7,
    bypassSpeedKmh: 34,
  },
  '101': {
    routeKey: '101',
    baselineSegmentKm: 3.3,
    historicalAvgSpeedKmh: 21,
    historicalSegmentMins: 9.4,
    bypassSpeedKmh: 26,
  },
  '102': {
    routeKey: '102',
    baselineSegmentKm: 3.7,
    historicalAvgSpeedKmh: 23,
    historicalSegmentMins: 9.7,
    bypassSpeedKmh: 28,
  },
  '201': {
    routeKey: '201',
    baselineSegmentKm: 3.5,
    historicalAvgSpeedKmh: 20,
    historicalSegmentMins: 10.5,
    bypassSpeedKmh: 26,
  },
  '202': {
    routeKey: '202',
    baselineSegmentKm: 3.4,
    historicalAvgSpeedKmh: 20,
    historicalSegmentMins: 10.2,
    bypassSpeedKmh: 26,
  },
  '203': {
    routeKey: '203',
    baselineSegmentKm: 3.6,
    historicalAvgSpeedKmh: 21,
    historicalSegmentMins: 10.3,
    bypassSpeedKmh: 27,
  },
  '204': {
    routeKey: '204',
    baselineSegmentKm: 3.7,
    historicalAvgSpeedKmh: 22,
    historicalSegmentMins: 10.1,
    bypassSpeedKmh: 27,
  },
  '502': {
    routeKey: '502',
    baselineSegmentKm: 4.4,
    historicalAvgSpeedKmh: 25,
    historicalSegmentMins: 10.6,
    bypassSpeedKmh: 29,
  },
  '11': {
    routeKey: '11',
    baselineSegmentKm: 3.2,
    historicalAvgSpeedKmh: 22,
    historicalSegmentMins: 8.7,
    bypassSpeedKmh: 28,
  },
  '701': {
    routeKey: '701',
    baselineSegmentKm: 4.6,
    historicalAvgSpeedKmh: 28,
    historicalSegmentMins: 9.9,
    bypassSpeedKmh: 34,
  },
  '703': {
    routeKey: '703',
    baselineSegmentKm: 4.2,
    historicalAvgSpeedKmh: 26,
    historicalSegmentMins: 9.7,
    bypassSpeedKmh: 33,
  },
  '601': {
    routeKey: '601',
    baselineSegmentKm: 4.8,
    historicalAvgSpeedKmh: 30,
    historicalSegmentMins: 9.6,
    bypassSpeedKmh: 35,
  },
  '801': {
    routeKey: '801',
    baselineSegmentKm: 5.0,
    historicalAvgSpeedKmh: 32,
    historicalSegmentMins: 9.4,
    bypassSpeedKmh: 36,
  },
  '709': {
    routeKey: '709',
    baselineSegmentKm: 4.1,
    historicalAvgSpeedKmh: 25,
    historicalSegmentMins: 9.8,
    bypassSpeedKmh: 31,
  },
  'CAT-BK': {
    routeKey: 'CAT-BK',
    baselineSegmentKm: 5.2,
    historicalAvgSpeedKmh: 34,
    historicalSegmentMins: 9.2,
    bypassSpeedKmh: 38,
  },
};

const DEFAULT_ISLAND_PROFILE: HistoricalCorridorProfile = {
  routeKey: 'ISLAND_DEFAULT',
  baselineSegmentKm: 3.5,
  historicalAvgSpeedKmh: 22,
  historicalSegmentMins: 9.5,
  bypassSpeedKmh: 28,
};

const DEFAULT_MAINLAND_PROFILE: HistoricalCorridorProfile = {
  routeKey: 'MAINLAND_DEFAULT',
  baselineSegmentKm: 4.4,
  historicalAvgSpeedKmh: 28,
  historicalSegmentMins: 9.4,
  bypassSpeedKmh: 34,
};

export function getHistoricalCorridorProfile(
  bus: Pick<BusVehicle, 'route' | 'lon' | 'region'>,
): HistoricalCorridorProfile {
  const normalizedRoute = (bus.route || '').trim().toUpperCase();
  if (normalizedRoute && HISTORICAL_CORRIDOR_PROFILES[normalizedRoute]) {
    return HISTORICAL_CORRIDOR_PROFILES[normalizedRoute];
  }
  return getBusRegion(bus) === 'mainland' ? DEFAULT_MAINLAND_PROFILE : DEFAULT_ISLAND_PROFILE;
}

export function haversineDistanceKm(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function positiveFiniteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function computeDetourRouteDistanceKm(
  detourGeoJson: GeoJSON.Feature<GeoJSON.LineString> | null | undefined,
): number | null {
  if (!detourGeoJson || detourGeoJson.geometry?.type !== 'LineString') {
    return null;
  }
  const coords = detourGeoJson.geometry.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) {
    return null;
  }

  let totalKm = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const prev = coords[i - 1];
    const curr = coords[i];
    if (
      Array.isArray(prev) &&
      Array.isArray(curr) &&
      Number.isFinite(prev[0]) &&
      Number.isFinite(prev[1]) &&
      Number.isFinite(curr[0]) &&
      Number.isFinite(curr[1])
    ) {
      totalKm += haversineDistanceKm(prev[0], prev[1], curr[0], curr[1]);
    }
  }
  return totalKm > 0.05 ? Number(totalKm.toFixed(2)) : null;
}

function nearestDistanceToLineKm(
  lon: number,
  lat: number,
  coords: GeoJSON.Position[],
): number | null {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || coords.length === 0) {
    return null;
  }
  let best = Number.POSITIVE_INFINITY;
  for (const pt of coords) {
    if (Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      const dist = haversineDistanceKm(lon, lat, pt[0], pt[1]);
      if (dist < best) {
        best = dist;
      }
    }
  }
  return Number.isFinite(best) ? best : null;
}

export interface BusDelayEstimate {
  delayMins: number;
  baselineMins: number;
  detourMins: number;
  detourDistanceKm: number;
  historicalSpeedKmh: number;
  effectiveDetourSpeedKmh: number;
  bypassCorridor: string | null;
  basis: 'detour_route' | 'corridor_estimate';
}

export interface DelayCalculationContext {
  detourGeoJson?: GeoJSON.Feature<GeoJSON.LineString> | null;
  scenario: ScenarioType;
  detourDistanceKm?: number | null;
  addedTravelTimeMins?: number | null;
  bypassCorridor?: string | null;
  stations?: HydrologyStation[];
}

/**
 * Estimates arrival delay (in minutes) for an impacted bus by comparing travel time
 * along the active detour route (adjusted for flood congestion, queue clearance, and
 * detour entry approach) against historical Rapid Penang corridor travel times.
 */
export function estimateImpactedBusDelay(
  bus: BusVehicle,
  context: DelayCalculationContext,
): BusDelayEstimate {
  const profile = getHistoricalCorridorProfile(bus);
  const detourProps =
    context.detourGeoJson?.properties && typeof context.detourGeoJson.properties === 'object'
      ? (context.detourGeoJson.properties as Record<string, unknown>)
      : null;

  const geomDistanceKm = computeDetourRouteDistanceKm(context.detourGeoJson);
  const propDistanceKm =
    positiveFiniteNumber(context.detourDistanceKm) ??
    positiveFiniteNumber(detourProps?.distance_km);

  const hasExplicitDetour = geomDistanceKm !== null || propDistanceKm !== null;
  const fallbackDetourFactor =
    context.scenario === 'FLASH_FLOOD_DANGER'
      ? 1.45
      : context.scenario === 'HEAVY_RAIN'
        ? 1.28
        : 1.15;

  const detourDistanceKm = Number(
    (
      propDistanceKm ??
      geomDistanceKm ??
      profile.baselineSegmentKm * fallbackDetourFactor
    ).toFixed(1),
  );

  // Determine peak hydrology severity factor from stations (0 = normal, 1 = at danger, >1 = overflow)
  let maxFloodRatio = context.scenario === 'FLASH_FLOOD_DANGER' ? 1.1 : context.scenario === 'HEAVY_RAIN' ? 0.85 : 0.45;
  if (Array.isArray(context.stations) && context.stations.length > 0) {
    for (const st of context.stations) {
      if (st.danger_threshold_m > 0) {
        const ratio = st.water_level_m / st.danger_threshold_m;
        if (ratio > maxFloodRatio) {
          maxFloodRatio = ratio;
        }
      }
    }
  }

  // Bypass corridors (e.g., Jalan Macalister -> Tun Dr Lim Chong Eu Expy) carry arterial traffic
  // faster than inner flooded streets, dampened by flood congestion & rainfall runoff.
  const weatherCongestionFactor =
    context.scenario === 'FLASH_FLOOD_DANGER' || maxFloodRatio >= 1.0
      ? 0.68
      : context.scenario === 'HEAVY_RAIN' || maxFloodRatio >= 0.8
        ? 0.8
        : 0.9;

  const expectedBypassSpeedKmh = profile.bypassSpeedKmh * weatherCongestionFactor;
  const moving = isBusMoving(bus);

  // Incorporate live vehicle speed telemetry when crawling below expected bypass flow
  let effectiveDetourSpeedKmh = expectedBypassSpeedKmh;
  if (moving && bus.speed_kmh < expectedBypassSpeedKmh) {
    effectiveDetourSpeedKmh = Math.max(11, expectedBypassSpeedKmh * 0.78 + bus.speed_kmh * 0.22);
  } else if (!moving) {
    effectiveDetourSpeedKmh = Math.max(11, expectedBypassSpeedKmh * 0.9);
  }

  // Stationary vehicles stuck near flooded junctions incur queue clearance delay before joining bypass
  const queuePenaltyMins = !moving
    ? context.scenario === 'FLASH_FLOOD_DANGER'
      ? 2.6
      : 1.4
    : bus.speed_kmh <= 10
      ? 0.9
      : 0;

  // Approach distance from bus GPS position to nearest detour polyline coordinate (capped at 1.8 km)
  let approachPenaltyMins = 0;
  const lineCoords = context.detourGeoJson?.geometry?.coordinates;
  if (Array.isArray(lineCoords) && lineCoords.length >= 2) {
    const nearestKm = nearestDistanceToLineKm(bus.lon, bus.lat, lineCoords);
    if (nearestKm !== null && nearestKm > 0.15) {
      const cappedApproachKm = Math.min(1.8, nearestKm);
      approachPenaltyMins = (cappedApproachKm / Math.max(14, profile.historicalAvgSpeedKmh * 0.75)) * 60;
    }
  }

  // Scale historical baseline when detour spans a longer multi-junction expressway bypass
  const effectiveBaselineKm = Math.max(profile.baselineSegmentKm, detourDistanceKm * 0.72);
  const baselineMins = Number(((effectiveBaselineKm / profile.historicalAvgSpeedKmh) * 60).toFixed(1));

  const rawDetourMins =
    (detourDistanceKm / effectiveDetourSpeedKmh) * 60 + queuePenaltyMins + approachPenaltyMins;

  // Check if backend supplied an authoritative detour overhead or per-bus delay
  const backendAddedMins =
    positiveFiniteNumber(context.addedTravelTimeMins) ??
    positiveFiniteNumber(detourProps?.added_minutes) ??
    positiveFiniteNumber(detourProps?.eta_delta_min);

  const busProvidedDelay = positiveFiniteNumber(bus.estimated_delay_mins);

  let computedDeltaMins = Math.max(1, rawDetourMins - baselineMins);
  if (busProvidedDelay !== null) {
    computedDeltaMins = Math.max(1, busProvidedDelay * 0.65 + computedDeltaMins * 0.35);
  } else if (backendAddedMins !== null) {
    // Anchor gently toward backend OSRM added minutes while preserving per-bus speed/queue variance
    const perBusVariance = queuePenaltyMins + approachPenaltyMins * 0.6;
    const anchoredDelta = backendAddedMins + perBusVariance;
    computedDeltaMins = Math.max(1, computedDeltaMins * 0.55 + anchoredDelta * 0.45);
  }

  const delayMins = Math.max(1, Math.round(computedDeltaMins));
  const detourMins = Number((baselineMins + delayMins).toFixed(1));

  const bypassCorridor =
    (typeof context.bypassCorridor === 'string' && context.bypassCorridor.trim()) ||
    (typeof detourProps?.corridor === 'string' && detourProps.corridor.trim()) ||
    (typeof detourProps?.name === 'string' && detourProps.name.trim()) ||
    context.stations?.find((s) => s.status === 'DANGER' || s.status === 'WARNING')?.safe_bypass ||
    null;

  return {
    delayMins,
    baselineMins,
    detourMins,
    detourDistanceKm,
    historicalSpeedKmh: profile.historicalAvgSpeedKmh,
    effectiveDetourSpeedKmh: Number(effectiveDetourSpeedKmh.toFixed(1)),
    bypassCorridor,
    basis: hasExplicitDetour ? 'detour_route' : 'corridor_estimate',
  };
}

export interface ImpactedDelaySummary {
  impactedCount: number;
  avgDelayMins: number;
  minDelayMins: number;
  maxDelayMins: number;
  detourDistanceKm: number | null;
  bypassCorridor: string | null;
  byVehicleId: Record<string, BusDelayEstimate>;
}

export function summarizeImpactedDelays(
  buses: BusVehicle[],
  impactedBusIds: string[],
  context: DelayCalculationContext,
): ImpactedDelaySummary {
  const impactedSet = new Set(impactedBusIds);
  const byVehicleId: Record<string, BusDelayEstimate> = {};
  let totalDelay = 0;
  let minDelay = Number.POSITIVE_INFINITY;
  let maxDelay = 0;
  let count = 0;
  let detourDistanceKm: number | null = null;
  let bypassCorridor: string | null = null;

  for (const bus of buses) {
    if (!impactedSet.has(bus.vehicle_id)) {
      continue;
    }
    const estimate = estimateImpactedBusDelay(bus, context);
    byVehicleId[bus.vehicle_id] = estimate;
    totalDelay += estimate.delayMins;
    if (estimate.delayMins < minDelay) {
      minDelay = estimate.delayMins;
    }
    if (estimate.delayMins > maxDelay) {
      maxDelay = estimate.delayMins;
    }
    if (detourDistanceKm === null) {
      detourDistanceKm = estimate.detourDistanceKm;
    }
    if (!bypassCorridor && estimate.bypassCorridor) {
      bypassCorridor = estimate.bypassCorridor;
    }
    count += 1;
  }

  return {
    impactedCount: count,
    avgDelayMins: count > 0 ? Math.round(totalDelay / count) : 0,
    minDelayMins: count > 0 ? minDelay : 0,
    maxDelayMins: count > 0 ? maxDelay : 0,
    detourDistanceKm,
    bypassCorridor,
    byVehicleId,
  };
}

