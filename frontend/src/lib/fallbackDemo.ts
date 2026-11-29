import type {
  BusTelemetry,
  DetourMapUpdate,
  FusionPayload,
  HydrologyStation,
  ScenarioMode,
  SkillDefinition,
} from "@/types/telemetry";
import type { StreamHandlers } from "@/lib/api";

export const FALLBACK_SKILLS: SkillDefinition[] = [
  {
    step: 1,
    slug: "hydrology-sentinel",
    name: "hydrology-sentinel",
    agent_label: "Hydrology Sentinel Agent",
    tool: "hydrology_sentinel_check",
    path: ".agent/skills/hydrology-sentinel/SKILL.md",
    description:
      "Monitors Malaysian JPS Public Infobanjir river water levels and hourly rainfall rates across George Town, Penang.",
    content: `---
name: hydrology-sentinel
description: Monitors Malaysian JPS Public Infobanjir river water levels and hourly rainfall rates across George Town, Penang to detect flash-flood warnings or danger thresholds.
---

# Hydrology Sentinel Agent
1. Invoke hydrology_sentinel_check(zone="ALL")
2. Evaluate WARNING (>= 2.20m) and DANGER (>= 2.60m) at Sg. Pinang
3. Hand off flagged station_key values to Transit Telemetry Analyst.`,
  },
  {
    step: 2,
    slug: "transit-telemetry-analyst",
    name: "transit-telemetry-analyst",
    agent_label: "Transit Telemetry Analyst",
    tool: "transit_telemetry_impact",
    path: ".agent/skills/transit-telemetry-analyst/SKILL.md",
    description:
      "Decodes live Rapid Penang GTFS-RT protobuf feeds and computes ~800m spatial intersections against flood polygons.",
    content: `---
name: transit-telemetry-analyst
description: Decodes live Rapid Penang GTFS-RT protobuf vehicle feeds from data.gov.my, normalizes trip_id prefixes, and computes spatial intersections.
---

# Transit Telemetry Analyst
1. Invoke transit_telemetry_impact(flagged_station_keys=[...])
2. Apply ~800m (0.008 deg) spatial buffer around flooded stations
3. Hand off impacted Rapid Penang routes to Route Dispatcher.`,
  },
  {
    step: 3,
    slug: "route-dispatcher",
    name: "route-dispatcher",
    agent_label: "Route & Alert Dispatcher",
    tool: "dispatcher_compute_reroute",
    path: ".agent/skills/route-dispatcher/SKILL.md",
    description:
      "Computes flood-safe OSRM bypass corridors and generates EN & BM emergency advisories for commuters and p-hailing riders.",
    content: `---
name: route-dispatcher
description: Computes flood-safe GeoJSON bypass corridors around inundated Penang roads and generates bilingual (EN/BM) advisories.
---

# Route & Alert Dispatcher
1. Invoke dispatcher_compute_reroute(hazard_station_key, affected_routes)
2. Return road-snapped GeoJSON LineString via Jalan Perak -> Tun Dr Lim Chong Eu Expy
3. Generate English & Bahasa Melayu commuter + Grab/Foodpanda rider advisories.`,
  },
];

const BASE_BUSES: Omit<
  BusTelemetry,
  "is_impacted" | "impact_status" | "hazard_station_key" | "hazard_zone" | "estimated_delay_mins"
>[] = [
  {
    vehicle_id: "RP-PG-301A",
    route_id: "301",
    trip_id: "30000001_0830",
    route_name: "Weld Quay ↔ Relau (via Jalan P. Ramlee)",
    lat: 5.4076,
    lon: 100.3192,
    bearing: 215,
    speed_kmh: 18,
    timestamp: Math.floor(Date.now() / 1000),
    source: "demo_fallback_fleet",
  },
  {
    vehicle_id: "RP-PG-302B",
    route_id: "302",
    trip_id: "30000002_0840",
    route_name: "Weld Quay ↔ Batu Maung (via Sungai Pinang)",
    lat: 5.4052,
    lon: 100.3228,
    bearing: 195,
    speed_kmh: 14.5,
    timestamp: Math.floor(Date.now() / 1000),
    source: "demo_fallback_fleet",
  },
  {
    vehicle_id: "RP-PG-401E",
    route_id: "401E",
    trip_id: "40000001_0845",
    route_name: "Jetty ↔ Balik Pulau Express",
    lat: 5.4112,
    lon: 100.3248,
    bearing: 230,
    speed_kmh: 24,
    timestamp: Math.floor(Date.now() / 1000),
    source: "demo_fallback_fleet",
  },
  {
    vehicle_id: "RP-PG-201C",
    route_id: "201",
    trip_id: "20000001_0835",
    route_name: "Jetty ↔ Paya Terubong (via Air Itam)",
    lat: 5.4036,
    lon: 100.2898,
    bearing: 255,
    speed_kmh: 16,
    timestamp: Math.floor(Date.now() / 1000),
    source: "demo_fallback_fleet",
  },
  {
    vehicle_id: "RP-PG-204A",
    route_id: "204",
    trip_id: "20000004_0850",
    route_name: "Weld Quay ↔ Penang Hill",
    lat: 5.407,
    lon: 100.2952,
    bearing: 270,
    speed_kmh: 21,
    timestamp: Math.floor(Date.now() / 1000),
    source: "demo_fallback_fleet",
  },
  {
    vehicle_id: "RP-PG-101A",
    route_id: "101",
    trip_id: "10000001_0820",
    route_name: "Weld Quay ↔ Teluk Bahang (Coastal)",
    lat: 5.4245,
    lon: 100.318,
    bearing: 310,
    speed_kmh: 34,
    timestamp: Math.floor(Date.now() / 1000),
    source: "demo_fallback_fleet",
  },
  {
    vehicle_id: "RP-PG-CAT1",
    route_id: "CAT",
    trip_id: "CAT_0825",
    route_name: "George Town Free Heritage Shuttle",
    lat: 5.4168,
    lon: 100.3372,
    bearing: 10,
    speed_kmh: 19,
    timestamp: Math.floor(Date.now() / 1000),
    source: "demo_fallback_fleet",
  },
];

const SG_PINANG_POLY = [
  [100.3125, 5.4045],
  [100.3168, 5.412],
  [100.3255, 5.4105],
  [100.3242, 5.4025],
  [100.3142, 5.4028],
  [100.3125, 5.4045],
];

const SG_AIR_ITAM_POLY = [
  [100.282, 5.4005],
  [100.2865, 5.409],
  [100.298, 5.4075],
  [100.2965, 5.3985],
  [100.284, 5.3988],
  [100.282, 5.4005],
];

// Elevated George Town -> Jalan Perak -> Tun Dr Lim Chong Eu Expy bypass coordinates (heavy buses)
const FALLBACK_DETOUR_COORDS: [number, number][] = [
  [100.3385, 5.4148],
  [100.3338, 5.4145],
  [100.328, 5.4142],
  [100.3225, 5.4135],
  [100.3168, 5.4125],
  [100.3125, 5.4085],
  [100.3136, 5.4032],
  [100.3174, 5.3986],
  [100.3245, 5.394],
];

// Secondary elevated rider corridor (Grab / Foodpanda agile bypass)
const FALLBACK_AGILE_COORDS: [number, number][] = [
  [100.3302, 5.4146],
  [100.3215, 5.4138],
  [100.3138, 5.4112],
  [100.3155, 5.4018],
  [100.3218, 5.3962],
];

export function buildFallbackFusion(scenario: ScenarioMode): FusionPayload {
  const nowIso = new Date().toISOString();
  const isDanger = scenario === "FLASH_FLOOD_DANGER";
  const isWarning = scenario === "HEAVY_RAIN";
  const status = isDanger ? "DANGER" : isWarning ? "WARNING" : "NORMAL";

  const stations: HydrologyStation[] = [
    {
      station_key: "SG_PINANG",
      station_id: "5403401",
      name: "Sungai Pinang (Jalan P. Ramlee)",
      district: "Timur Laut, Penang",
      water_level_m: isDanger ? 2.86 : isWarning ? 2.34 : 1.42,
      warning_threshold_m: 2.2,
      danger_threshold_m: 2.6,
      rainfall_mm_hr: isDanger ? 86.0 : isWarning ? 48.5 : 2.0,
      status,
      impassable: isDanger,
      affected_roads: status === "NORMAL" ? [] : ["Jalan P. Ramlee", "Jalan Sungai Pinang", "Jalan Patani"],
      safe_bypass: "Jalan Perak → Tun Dr Lim Chong Eu Expressway",
      center: [100.3188, 5.4074],
      bbox: [100.3125, 5.4025, 100.3255, 5.412],
      updated_at: nowIso,
    },
    {
      station_key: "SG_AIR_ITAM",
      station_id: "5402402",
      name: "Sungai Air Itam (Kampung Melayu)",
      district: "Timur Laut, Penang",
      water_level_m: isDanger ? 2.58 : isWarning ? 2.12 : 1.18,
      warning_threshold_m: 2.0,
      danger_threshold_m: 2.45,
      rainfall_mm_hr: isDanger ? 74.5 : isWarning ? 41.0 : 1.5,
      status,
      impassable: isDanger,
      affected_roads: status === "NORMAL" ? [] : ["Jalan Air Itam", "Jalan Kampung Melayu"],
      safe_bypass: "Jalan Macalister → Jalan Scotland → Jalan Masjid Negeri (Green Lane)",
      center: [100.2895, 5.4038],
      bbox: [100.282, 5.3985, 100.298, 5.409],
      updated_at: nowIso,
    },
  ];

  const flagged = stations.filter((s) => s.status !== "NORMAL");
  const impactedRoutes = new Set<string>();
  let impactedCount = 0;

  const buses: BusTelemetry[] = BASE_BUSES.map((bus) => {
    const matched = flagged.find((st) => {
      const [minLon, minLat, maxLon, maxLat] = st.bbox;
      return (
        bus.lon >= minLon - 0.008 &&
        bus.lon <= maxLon + 0.008 &&
        bus.lat >= minLat - 0.008 &&
        bus.lat <= maxLat + 0.008
      );
    });

    if (matched) {
      impactedCount += 1;
      impactedRoutes.add(bus.route_id);
      return {
        ...bus,
        is_impacted: true,
        impact_status: matched.status === "DANGER" ? "STRANDED_DANGER" : "WARNING_PROXIMITY",
        hazard_station_key: matched.station_key,
        hazard_zone: matched.name,
        estimated_delay_mins: matched.status === "DANGER" ? 18 : 8,
      };
    }

    return {
      ...bus,
      is_impacted: false,
      impact_status: "CLEAR",
      hazard_station_key: null,
      hazard_zone: null,
      estimated_delay_mins: 0,
    };
  });

  return {
    feature: "Key Feature 1 — Live Flood-to-Transit Impact Fusion (Demo Fallback Mode)",
    scenario,
    overall_alert: status,
    fleet_source: "demo_fallback_fleet",
    summary: {
      total_buses: buses.length,
      impacted_buses: impactedCount,
      impacted_routes: Array.from(impactedRoutes).sort(),
      flagged_stations: flagged.map((s) => s.station_key),
    },
    stations,
    flood_zones_geojson: {
      type: "FeatureCollection",
      features: stations.map((st, idx) => ({
        type: "Feature",
        id: st.station_key,
        properties: {
          station_key: st.station_key,
          name: st.name,
          status: st.status,
          water_level_m: st.water_level_m,
          rainfall_mm_hr: st.rainfall_mm_hr,
        },
        geometry: {
          type: "Polygon",
          coordinates: [idx === 0 ? SG_PINANG_POLY : SG_AIR_ITAM_POLY],
        },
      })),
    },
    buses,
    buses_geojson: {
      type: "FeatureCollection",
      features: buses.map((b) => ({
        type: "Feature",
        id: b.vehicle_id,
        properties: {
          vehicle_id: b.vehicle_id,
          route_id: b.route_id,
          route_name: b.route_name,
          speed_kmh: b.speed_kmh,
          source: b.source,
          is_impacted: b.is_impacted,
          impact_status: b.impact_status,
          hazard_zone: b.hazard_zone,
          estimated_delay_mins: b.estimated_delay_mins,
        },
        geometry: {
          type: "Point",
          coordinates: [b.lon, b.lat],
        },
      })),
    },
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    });
  });
}

export async function runSimulatedAgentStream(
  scenario: ScenarioMode,
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const fusion = buildFallbackFusion(scenario);

  handlers.onStart?.({
    message: "Demo Fallback Mode: Executing 3-skill Penang telemetry protocol...",
    orchestrator_mode: "demo_fallback",
  });

  // Step 1: Hydrology Sentinel
  await sleep(220, signal);
  handlers.onAgentStep?.({
    step: 1,
    agent: "Hydrology Sentinel Agent",
    skill: "hydrology-sentinel",
    skill_path: ".agent/skills/hydrology-sentinel/SKILL.md",
    tool: "hydrology_sentinel_check",
    args: { zone: "ALL" },
    status: "running",
  });
  await sleep(340, signal);
  handlers.onToolResult?.({
    step: 1,
    agent: "Hydrology Sentinel Agent",
    skill: "hydrology-sentinel",
    skill_path: ".agent/skills/hydrology-sentinel/SKILL.md",
    tool: "hydrology_sentinel_check",
    latency_ms: 340,
    output: {
      overall_alert: fusion.overall_alert,
      stations: fusion.stations,
    },
  });

  // Step 2: Transit Telemetry Analyst
  await sleep(180, signal);
  handlers.onAgentStep?.({
    step: 2,
    agent: "Transit Telemetry Analyst",
    skill: "transit-telemetry-analyst",
    skill_path: ".agent/skills/transit-telemetry-analyst/SKILL.md",
    tool: "transit_telemetry_impact",
    args: { flagged_station_keys: fusion.summary.flagged_stations },
    status: "running",
  });
  await sleep(360, signal);
  const impactedBuses = fusion.buses.filter((b) => b.is_impacted);
  handlers.onToolResult?.({
    step: 2,
    agent: "Transit Telemetry Analyst",
    skill: "transit-telemetry-analyst",
    skill_path: ".agent/skills/transit-telemetry-analyst/SKILL.md",
    tool: "transit_telemetry_impact",
    latency_ms: 360,
    output: {
      total_active_buses_tracked: fusion.summary.total_buses,
      impacted_bus_count: fusion.summary.impacted_buses,
      impacted_buses: impactedBuses,
    },
  });

  // Step 3: Route & Alert Dispatcher (if WARNING or DANGER)
  if (scenario !== "NORMAL") {
    await sleep(180, signal);
    handlers.onAgentStep?.({
      step: 3,
      agent: "Route & Alert Dispatcher",
      skill: "route-dispatcher",
      skill_path: ".agent/skills/route-dispatcher/SKILL.md",
      tool: "dispatcher_compute_reroute",
      args: {
        hazard_station_key: "SG_PINANG",
        affected_routes: fusion.summary.impacted_routes,
      },
      status: "running",
    });
    await sleep(420, signal);

    const routesStr = fusion.summary.impacted_routes.join(", ") || "301, 302";
    const mapUpdate: DetourMapUpdate = {
      routing_source: "static_fallback",
      bypass_corridor: "Jalan Perak → Tun Dr Lim Chong Eu Expressway",
      detour_distance_km: 5.4,
      added_travel_time_mins: 6,
      detour_geojson: {
        type: "Feature",
        properties: {
          vehicle_class: "heavy_vehicle_bypass",
          corridor: "Jalan Perak → Tun Dr Lim Chong Eu Expressway",
          added_minutes: 6,
          distance_km: 5.4,
          routing_source: "static_fallback",
        },
        geometry: {
          type: "LineString",
          coordinates: FALLBACK_DETOUR_COORDS,
        },
      },
      agile_detour_geojson: {
        type: "Feature",
        properties: {
          vehicle_class: "agile_bypass",
          corridor: "Jalan Dato Keramat → Lorong Kulit → Jalan Jelutong",
          added_minutes: 4,
          distance_km: 4.2,
          routing_source: "static_fallback",
        },
        geometry: {
          type: "LineString",
          coordinates: FALLBACK_AGILE_COORDS,
        },
      },
      multi_modal_handoff: {
        triggered: true,
        reason: "Projected corridor delay (+24 mins) exceeds 20-minute threshold.",
        last_safe_bus_stop: "Komtar Bus Terminal (Jalan Magazine, Platform 2)",
        linkbike_station: "LinkBike Station 04 — Komtar / Prangin Mall",
        walk_or_bike_target: "Jelutong / Jalan Perak Higher Ground (1.8 km)",
        estimated_transfer_mins: 8,
        instruction:
          "Alight at Komtar Bus Terminal (Jalan Magazine, Platform 2) and switch to LinkBike Station 04 — Komtar / Prangin Mall or walk across higher ground toward Jelutong / Jalan Perak (~8 mins).",
      },
      advisory_en: `FLASH FLOOD ALERT at Sungai Pinang (Jalan P. Ramlee, Jalan Sungai Pinang impassable). Rapid Penang routes (${routesStr}) diverted via Jalan Perak → Tun Dr Lim Chong Eu Expressway (+6 mins). Grab/Foodpanda riders: take Jalan Dato Keramat → Lorong Kulit (+4 mins) and avoid low-lying stretches.`,
      advisory_bm: `AMARAN BANJIR KILAT di Sungai Pinang (Jalan P. Ramlee, Jalan Sungai Pinang dinaiki air). Laluan Rapid Penang (${routesStr}) dilencongkan melalui Jalan Perak → Tun Dr Lim Chong Eu Expressway (+6 minit). Penunggang p-hailing: guna Jalan Dato Keramat → Lorong Kulit (+4 minit) & elakkan kawasan rendah.`,
      advisory_zh: `突发洪水警报：Sungai Pinang（Jalan P. Ramlee、Jalan Sungai Pinang 无法通行）。Rapid Penang 巴士路线 (${routesStr}) 已改道至 Jalan Perak → Tun Dr Lim Chong Eu Expressway (+6 分钟)。外卖骑手请改走 Jalan Dato Keramat → Lorong Kulit 并避开低洼路段。`,
    };

    handlers.onToolResult?.({
      step: 3,
      agent: "Route & Alert Dispatcher",
      skill: "route-dispatcher",
      skill_path: ".agent/skills/route-dispatcher/SKILL.md",
      tool: "dispatcher_compute_reroute",
      latency_ms: 420,
      output: mapUpdate as unknown as Record<string, unknown>,
    });

    handlers.onMapUpdate?.(mapUpdate);

    handlers.onFinalSummary?.({
      summary:
        `- Hazard Status: ${fusion.overall_alert} at SG_PINANG & SG_AIR_ITAM (Jalan P. Ramlee impassable).\n` +
        `- Impacted Fleet: ${fusion.summary.impacted_buses} of ${fusion.summary.total_buses} tracked Rapid Penang buses flagged (Routes ${routesStr}).\n` +
        `- Active Bypass: Diverting via Jalan Perak → Tun Dr Lim Chong Eu Expressway (5.4 km, +6 mins).`,
      orchestrator_mode: "demo_fallback",
      timestamp: Date.now() / 1000,
    });
  } else {
    handlers.onFinalSummary?.({
      summary:
        `- Hazard Status: NORMAL across all monitored JPS Penang river stations.\n` +
        `- Impacted Fleet: 0 of ${fusion.summary.total_buses} tracked Rapid Penang buses impacted.\n` +
        `- Active Bypass: All George Town corridors clear.`,
      orchestrator_mode: "demo_fallback",
      timestamp: Date.now() / 1000,
    });
  }
}
