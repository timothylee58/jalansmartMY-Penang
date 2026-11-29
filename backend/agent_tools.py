import asyncio
import json
import os
import time
from typing import Any, AsyncGenerator
import httpx
from google import genai
from google.genai import types

from flood_service import get_hydrology_snapshot
from gtfs_service import fetch_live_rapid_penang

MODEL_ID = os.environ.get("GEMINI_MODEL_ID", "gemini-3-flash-preview")
OSRM_BASE_URL = "https://router.project-osrm.org/route/v1/driving"

# Station-specific constraint-aware flood-safe waypoints (lon, lat):
# - heavy_vehicle_bypass: wide arterial roads for 12m Rapid Penang buses
# - agile_bypass: secondary elevated streets/alleys for Grab/Foodpanda riders
SAFE_BYPASS_WAYPOINTS: dict[str, dict[str, Any]] = {
    "SG_PINANG": {
        "heavy_corridor_name": "Jalan Perak → Tun Dr Lim Chong Eu Expressway",
        "waypoints": [
            (100.3385, 5.4148),  # Weld Quay Bus Terminal
            (100.3280, 5.4142),  # Komtar / Jalan Magazine
            (100.3125, 5.4085),  # Jalan Perak (elevated inland arterial)
            (100.3245, 5.3940),  # Tun Dr Lim Chong Eu Expressway (Jelutong)
        ],
        "baseline_mins": 11,
        "agile_corridor_name": "Jalan Dato Keramat → Lorong Kulit → Jalan Jelutong",
        "agile_waypoints": [
            (100.3302, 5.4146),  # Komtar / Prangin
            (100.3215, 5.4138),  # Jalan Dato Keramat (elevated north edge)
            (100.3138, 5.4112),  # Lorong Kulit / Stadium Bandaraya
            (100.3155, 5.4018),  # Jalan Perak / Jalan Jelutong feeder
            (100.3218, 5.3962),  # Jelutong Market dry hub
        ],
        "agile_baseline_mins": 9,
        "handoff": {
            "last_safe_bus_stop": "Komtar Bus Terminal (Jalan Magazine, Platform 2)",
            "linkbike_station": "LinkBike Station 04 — Komtar / Prangin Mall",
            "walk_or_bike_target": "Jelutong / Jalan Perak Higher Ground (1.8 km)",
            "estimated_transfer_mins": 8,
        },
    },
    "SG_AIR_ITAM": {
        "heavy_corridor_name": "Jalan Macalister → Jalan Scotland → Jalan Masjid Negeri (Green Lane)",
        "waypoints": [
            (100.3280, 5.4142),  # Komtar
            (100.3168, 5.4178),  # Jalan Macalister
            (100.3045, 5.4162),  # Jalan Scotland
            (100.3018, 5.4065),  # Jalan Masjid Negeri (Green Lane)
        ],
        "baseline_mins": 10,
        "agile_corridor_name": "Jalan York → Jalan Scotland → Jalan Air Itam Bypass",
        "agile_waypoints": [
            (100.3220, 5.4150),  # Jalan Dato Keramat
            (100.3105, 5.4152),  # Jalan York (secondary ridge)
            (100.3045, 5.4130),  # Jalan Batu Gantung
            (100.2992, 5.4068),  # Green Lane elevated junction
        ],
        "agile_baseline_mins": 8,
        "handoff": {
            "last_safe_bus_stop": "Penang General Hospital / Jalan Residensi Stop",
            "linkbike_station": "LinkBike Station 18 — Jalan Macalister / Times Square",
            "walk_or_bike_target": "Jalan Scotland → Green Lane Dry Hub (1.5 km)",
            "estimated_transfer_mins": 7,
        },
    },
}

SYSTEM_PROMPT = """You are the JalanSmart MY Orchestrator Agent for Penang civic transit and flood resilience.
Follow this strict multi-agent investigation protocol:
1. Always invoke `hydrology_sentinel_check` first to inspect JPS river telemetry across George Town.
2. Next, invoke `transit_telemetry_impact` using any flagged flood zones (or 'ALL' if normal) to cross-reference live Rapid Penang GTFS-RT bus positions.
3. If any station is in WARNING or DANGER status, invoke `dispatcher_compute_reroute` to compute dual constraint-based OSRM detours (heavy_vehicle_bypass for Rapid Penang buses + agile_bypass for Grab/Foodpanda riders), evaluate LinkBike multi-modal handoffs when delays exceed 20 minutes, and generate trilingual (EN/BM/ZH) advisories.
4. Conclude with a concise, high-signal operational summary covering Hazard Status, Impacted Fleet, Dual Bypass, and Multi-Modal Handoff."""


async def hydrology_sentinel_check(zone: str = "ALL") -> dict:
    """Queries JPS Public Infobanjir hydrological stations in George Town for water levels and flood status."""
    stations = get_hydrology_snapshot()
    flagged = [s for s in stations if s["status"] != "NORMAL"]
    return {
        "zone_queried": zone,
        "overall_alert": "DANGER" if any(s["status"] == "DANGER" for s in flagged) else ("WARNING" if flagged else "NORMAL"),
        "stations": [
            {
                "station_key": s["station_key"],
                "name": s["name"],
                "water_level_m": s["water_level_m"],
                "danger_threshold_m": s["danger_threshold_m"],
                "rainfall_mm_hr": s["rainfall_mm_hr"],
                "status": s["status"],
                "affected_roads": s["affected_roads"],
            }
            for s in stations
        ],
    }


async def transit_telemetry_impact(flagged_station_keys: list[str]) -> dict:
    """Cross-references live Rapid Penang GTFS-RT bus coordinates against flood station bounding boxes."""
    buses = await fetch_live_rapid_penang()
    stations = {s["station_key"]: s for s in get_hydrology_snapshot()}

    impacted_buses = []
    for bus in buses:
        for key in flagged_station_keys:
            st = stations.get(key)
            if not st or st["status"] == "NORMAL":
                continue
            min_lon, min_lat, max_lon, max_lat = st["bbox"]
            # ~800m proximity buffer to catch approaching buses before deep water
            if (min_lon - 0.008) <= bus["lon"] <= (max_lon + 0.008) and (min_lat - 0.008) <= bus["lat"] <= (max_lat + 0.008):
                impacted_buses.append({
                    **bus,
                    "hazard_zone": st["name"],
                    "estimated_delay_mins": 18 if st["status"] == "DANGER" else 8,
                })

    return {
        "total_active_buses_tracked": len(buses),
        "impacted_bus_count": len(impacted_buses),
        "impacted_buses": impacted_buses,
    }


async def _query_osrm_corridor(
    waypoints: list[tuple[float, float]],
    baseline_mins: int,
    corridor_label: str,
    vehicle_class: str,
    default_distance_km: float,
    default_added_mins: int,
) -> dict[str, Any]:
    """Queries public OSRM for a single vehicle-class corridor with instant static GeoJSON fallback."""
    coord_str = ";".join(f"{lon},{lat}" for lon, lat in waypoints)
    osrm_url = f"{OSRM_BASE_URL}/{coord_str}"

    route_coords: list[list[float]] = [[lon, lat] for lon, lat in waypoints]
    added_mins = default_added_mins
    distance_km = default_distance_km
    routing_source = "static_fallback"

    try:
        async with httpx.AsyncClient(timeout=4.5) as client:
            resp = await client.get(
                osrm_url,
                params={"overview": "full", "geometries": "geojson", "steps": "false"},
            )
            resp.raise_for_status()
            data = resp.json()

        if data.get("code") == "Ok" and data.get("routes"):
            best_route = data["routes"][0]
            route_coords = best_route["geometry"]["coordinates"]
            duration_mins = max(1, round(best_route["duration"] / 60))
            added_mins = max(3, duration_mins - baseline_mins)
            distance_km = round(best_route["distance"] / 1000, 1)
            routing_source = "osrm_live_road_snapped"
    except Exception:
        pass

    return {
        "vehicle_class": vehicle_class,
        "corridor": corridor_label,
        "distance_km": distance_km,
        "added_minutes": added_mins,
        "routing_source": routing_source,
        "geojson": {
            "type": "Feature",
            "properties": {
                "vehicle_class": vehicle_class,
                "corridor": corridor_label,
                "added_minutes": added_mins,
                "distance_km": distance_km,
                "routing_source": routing_source,
            },
            "geometry": {
                "type": "LineString",
                "coordinates": route_coords,
            },
        },
    }


async def dispatcher_compute_reroute(hazard_station_key: str, affected_routes: list[str]) -> dict:
    """Computes dual constraint-based OSRM detours (heavy bus + agile rider), LinkBike handoff, and EN/BM/ZH advisories."""
    stations = {s["station_key"]: s for s in get_hydrology_snapshot()}
    st = stations.get(hazard_station_key, next(iter(stations.values())))

    bypass_cfg = SAFE_BYPASS_WAYPOINTS.get(hazard_station_key, SAFE_BYPASS_WAYPOINTS["SG_PINANG"])

    heavy_res, agile_res = await asyncio.gather(
        _query_osrm_corridor(
            waypoints=bypass_cfg["waypoints"],
            baseline_mins=bypass_cfg["baseline_mins"],
            corridor_label=bypass_cfg.get("heavy_corridor_name", st["safe_bypass"]),
            vehicle_class="heavy_vehicle_bypass",
            default_distance_km=5.4,
            default_added_mins=6,
        ),
        _query_osrm_corridor(
            waypoints=bypass_cfg["agile_waypoints"],
            baseline_mins=bypass_cfg["agile_baseline_mins"],
            corridor_label=bypass_cfg["agile_corridor_name"],
            vehicle_class="agile_bypass",
            default_distance_km=4.2,
            default_added_mins=4,
        ),
    )

    routing_source = heavy_res["routing_source"]
    distance_km = heavy_res["distance_km"]
    added_mins = heavy_res["added_minutes"]
    detour_geojson = heavy_res["geojson"]
    agile_detour_geojson = agile_res["geojson"]

    # Total corridor delay includes flood queue penalty (+18m DANGER / +8m WARNING) + bypass delta
    corridor_delay_mins = (18 if st["status"] == "DANGER" else 8) + added_mins
    handoff_cfg = bypass_cfg["handoff"]
    multi_modal_handoff = (
        {
            "triggered": True,
            "reason": f"Projected corridor delay (+{corridor_delay_mins} mins) exceeds 20-minute threshold.",
            "last_safe_bus_stop": handoff_cfg["last_safe_bus_stop"],
            "linkbike_station": handoff_cfg["linkbike_station"],
            "walk_or_bike_target": handoff_cfg["walk_or_bike_target"],
            "estimated_transfer_mins": handoff_cfg["estimated_transfer_mins"],
            "instruction": (
                f"Alight at {handoff_cfg['last_safe_bus_stop']} and switch to {handoff_cfg['linkbike_station']} "
                f"or walk across higher ground toward {handoff_cfg['walk_or_bike_target']} "
                f"(~{handoff_cfg['estimated_transfer_mins']} mins)."
            ),
        }
        if corridor_delay_mins >= 20 or st["status"] == "DANGER"
        else {
            "triggered": False,
            "reason": f"Delay (+{corridor_delay_mins} mins) below 20-minute multi-modal threshold.",
        }
    )

    routes_str = ", ".join(affected_routes) if affected_routes else "301, 302"
    blocked_str = ", ".join(st["affected_roads"]) if st["affected_roads"] else st["name"]

    return {
        "routing_source": routing_source,
        "bypass_corridor": st["safe_bypass"],
        "detour_distance_km": distance_km,
        "added_travel_time_mins": added_mins,
        "projected_corridor_delay_mins": corridor_delay_mins,
        "detour_geojson": detour_geojson,
        "agile_detour_geojson": agile_detour_geojson,
        "heavy_vehicle_bypass": heavy_res,
        "agile_bypass": agile_res,
        "multi_modal_handoff": multi_modal_handoff,
        "advisory_en": (
            f"FLASH FLOOD ALERT at {st['name']} ({blocked_str} impassable). "
            f"Rapid Penang routes ({routes_str}) diverted via {st['safe_bypass']} "
            f"(+{added_mins} mins). Grab/Foodpanda riders: take {agile_res['corridor']} (+{agile_res['added_minutes']} mins) and avoid low-lying stretches."
        ),
        "advisory_bm": (
            f"AMARAN BANJIR KILAT di {st['name']} ({blocked_str} dinaiki air). "
            f"Laluan Rapid Penang ({routes_str}) dilencongkan melalui {st['safe_bypass']} "
            f"(+{added_mins} minit). Penunggang p-hailing: guna {agile_res['corridor']} (+{agile_res['added_minutes']} minit) & elakkan kawasan rendah."
        ),
        "advisory_zh": (
            f"突发洪水警报：{st['name']}（{blocked_str} 无法通行）。"
            f"Rapid Penang 巴士路线 ({routes_str}) 已改道至 {st['safe_bypass']} "
            f"(+{added_mins} 分钟)。外卖骑手请改走 {agile_res['corridor']} 并避开低洼路段。"
        ),
    }


TOOL_REGISTRY = {
    "hydrology_sentinel_check": {
        "agent_label": "Hydrology Sentinel Agent",
        "skill": "hydrology-sentinel",
        "skill_path": ".agent/skills/hydrology-sentinel/SKILL.md",
        "fn": hydrology_sentinel_check,
        "is_async": True,
    },
    "transit_telemetry_impact": {
        "agent_label": "Transit Telemetry Analyst",
        "skill": "transit-telemetry-analyst",
        "skill_path": ".agent/skills/transit-telemetry-analyst/SKILL.md",
        "fn": transit_telemetry_impact,
        "is_async": True,
    },
    "dispatcher_compute_reroute": {
        "agent_label": "Route & Alert Dispatcher",
        "skill": "route-dispatcher",
        "skill_path": ".agent/skills/route-dispatcher/SKILL.md",
        "fn": dispatcher_compute_reroute,
        "is_async": True,
    },
}


def _sse_pack(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def _run_deterministic_protocol_stream(reason: str) -> AsyncGenerator[str, None]:
    """Executes the exact 3-skill protocol deterministically if Gemini API key is unset or unreachable."""
    yield _sse_pack(
        "orchestrator_start",
        {
            "message": "Initializing Penang multi-agent telemetry sweep...",
            "orchestrator_mode": "deterministic_fallback",
            "fallback_reason": reason,
        },
    )

    # Step 1: Hydrology Sentinel
    meta_1 = TOOL_REGISTRY["hydrology_sentinel_check"]
    args_1 = {"zone": "ALL"}
    t0 = time.perf_counter()
    yield _sse_pack(
        "agent_step",
        {
            "step": 1,
            "agent": meta_1["agent_label"],
            "skill": meta_1["skill"],
            "skill_path": meta_1["skill_path"],
            "tool": "hydrology_sentinel_check",
            "args": args_1,
            "status": "running",
        },
    )
    hydro_result = await hydrology_sentinel_check(**args_1)
    yield _sse_pack(
        "tool_result",
        {
            "step": 1,
            "agent": meta_1["agent_label"],
            "skill": meta_1["skill"],
            "skill_path": meta_1["skill_path"],
            "tool": "hydrology_sentinel_check",
            "latency_ms": int((time.perf_counter() - t0) * 1000),
            "output": hydro_result,
        },
    )

    flagged_keys = [s["station_key"] for s in hydro_result["stations"] if s["status"] != "NORMAL"]

    # Step 2: Transit Telemetry Analyst
    meta_2 = TOOL_REGISTRY["transit_telemetry_impact"]
    args_2 = {"flagged_station_keys": flagged_keys or ["SG_PINANG", "SG_AIR_ITAM"]}
    t1 = time.perf_counter()
    yield _sse_pack(
        "agent_step",
        {
            "step": 2,
            "agent": meta_2["agent_label"],
            "skill": meta_2["skill"],
            "skill_path": meta_2["skill_path"],
            "tool": "transit_telemetry_impact",
            "args": args_2,
            "status": "running",
        },
    )
    transit_result = await transit_telemetry_impact(**args_2)
    yield _sse_pack(
        "tool_result",
        {
            "step": 2,
            "agent": meta_2["agent_label"],
            "skill": meta_2["skill"],
            "skill_path": meta_2["skill_path"],
            "tool": "transit_telemetry_impact",
            "latency_ms": int((time.perf_counter() - t1) * 1000),
            "output": transit_result,
        },
    )

    # Step 3: Route & Alert Dispatcher (when WARNING or DANGER)
    reroute_result: dict[str, Any] | None = None
    if hydro_result["overall_alert"] in ("WARNING", "DANGER") and flagged_keys:
        primary_station = "SG_PINANG" if "SG_PINANG" in flagged_keys else flagged_keys[0]
        affected_routes = sorted(
            {str(b["route_id"]) for b in transit_result["impacted_buses"] if b.get("route_id")}
        ) or ["301", "302"]

        meta_3 = TOOL_REGISTRY["dispatcher_compute_reroute"]
        args_3 = {"hazard_station_key": primary_station, "affected_routes": affected_routes}
        t2 = time.perf_counter()
        yield _sse_pack(
            "agent_step",
            {
                "step": 3,
                "agent": meta_3["agent_label"],
                "skill": meta_3["skill"],
                "skill_path": meta_3["skill_path"],
                "tool": "dispatcher_compute_reroute",
                "args": args_3,
                "status": "running",
            },
        )
        reroute_result = await dispatcher_compute_reroute(**args_3)
        yield _sse_pack(
            "tool_result",
            {
                "step": 3,
                "agent": meta_3["agent_label"],
                "skill": meta_3["skill"],
                "skill_path": meta_3["skill_path"],
                "tool": "dispatcher_compute_reroute",
                "latency_ms": int((time.perf_counter() - t2) * 1000),
                "output": reroute_result,
            },
        )
        yield _sse_pack(
            "map_update",
            {
                "detour_geojson": reroute_result["detour_geojson"],
                "agile_detour_geojson": reroute_result.get("agile_detour_geojson"),
                "heavy_vehicle_bypass": reroute_result.get("heavy_vehicle_bypass"),
                "agile_bypass": reroute_result.get("agile_bypass"),
                "multi_modal_handoff": reroute_result.get("multi_modal_handoff"),
                "advisory_en": reroute_result["advisory_en"],
                "advisory_bm": reroute_result["advisory_bm"],
                "advisory_zh": reroute_result.get("advisory_zh"),
                "routing_source": reroute_result["routing_source"],
                "bypass_corridor": reroute_result["bypass_corridor"],
                "detour_distance_km": reroute_result["detour_distance_km"],
                "added_travel_time_mins": reroute_result["added_travel_time_mins"],
            },
        )

    if reroute_result:
        routes_label = ", ".join(
            sorted({str(b["route_id"]) for b in transit_result["impacted_buses"]}) or ["301", "302"]
        )
        summary = (
            f"- **Hazard Status:** {hydro_result['overall_alert']} across {', '.join(flagged_keys)} "
            f"(JPS thresholds breached).\n"
            f"- **Impacted Fleet:** {transit_result['impacted_bus_count']} of "
            f"{transit_result['total_active_buses_tracked']} tracked Rapid Penang buses flagged "
            f"(Routes: {routes_label}).\n"
            f"- **Active Bypass:** Diverting via {reroute_result['bypass_corridor']} "
            f"({reroute_result['detour_distance_km']} km, +{reroute_result['added_travel_time_mins']} mins, "
            f"source: {reroute_result['routing_source']})."
        )
    else:
        summary = (
            f"- **Hazard Status:** NORMAL across all monitored Penang JPS stations.\n"
            f"- **Impacted Fleet:** 0 of {transit_result['total_active_buses_tracked']} tracked Rapid Penang buses impacted.\n"
            f"- **Active Bypass:** No detour required; Jalan P. Ramlee and Air Itam corridors remain clear."
        )

    yield _sse_pack(
        "final_summary",
        {
            "summary": summary,
            "orchestrator_mode": "deterministic_fallback",
            "timestamp": time.time(),
        },
    )


def _build_genai_client() -> tuple[genai.Client | None, str]:
    """Builds a google-genai client targeting GCP Vertex AI (preferred) or Gemini API Key."""
    use_vertex = os.environ.get("GOOGLE_GENAI_USE_VERTEXAI", "").lower() in ("1", "true", "yes")
    project = os.environ.get("GOOGLE_CLOUD_PROJECT")
    location = os.environ.get("GOOGLE_CLOUD_LOCATION", "global")
    api_key = os.environ.get("GEMINI_API_KEY")

    if use_vertex and project:
        return genai.Client(vertexai=True, project=project, location=location), f"vertexai:{project}/{location}"
    if api_key:
        return genai.Client(api_key=api_key), "gemini_api_key"
    return None, "unconfigured"


async def run_orchestrator_stream(user_query: str) -> AsyncGenerator[str, None]:
    """Executes the Gemini multi-turn tool loop and yields real-time SSE events."""
    client, auth_source = _build_genai_client()
    model_id = os.environ.get("GEMINI_MODEL_ID", MODEL_ID)
    if client is None:
        async for chunk in _run_deterministic_protocol_stream("Neither GCP Vertex AI nor GEMINI_API_KEY configured"):
            yield chunk
        return

    try:
        config = types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            temperature=0.1,
            tools=[hydrology_sentinel_check, transit_telemetry_impact, dispatcher_compute_reroute],
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )

        chat = client.aio.chats.create(model=model_id, config=config)

        response = await chat.send_message(user_query)

        yield _sse_pack(
            "orchestrator_start",
            {
                "message": "Initializing Penang multi-agent telemetry sweep...",
                "orchestrator_mode": "gemini_live",
                "auth_source": auth_source,
                "model": model_id,
            },
        )

        for step_idx in range(1, 6):
            if not response.function_calls:
                break

            function_response_parts = []
            for fc in response.function_calls:
                tool_name = fc.name
                tool_args = dict(fc.args) if fc.args else {}
                meta = TOOL_REGISTRY.get(tool_name)

                if not meta:
                    continue

                t0 = time.perf_counter()
                yield _sse_pack(
                    "agent_step",
                    {
                        "step": step_idx,
                        "agent": meta["agent_label"],
                        "skill": meta["skill"],
                        "skill_path": meta["skill_path"],
                        "tool": tool_name,
                        "args": tool_args,
                        "status": "running",
                    },
                )

                try:
                    if meta["is_async"]:
                        result = await meta["fn"](**tool_args)
                    else:
                        result = meta["fn"](**tool_args)
                except Exception as exc:
                    result = {"error": str(exc)}

                latency_ms = int((time.perf_counter() - t0) * 1000)

                yield _sse_pack(
                    "tool_result",
                    {
                        "step": step_idx,
                        "agent": meta["agent_label"],
                        "skill": meta["skill"],
                        "skill_path": meta["skill_path"],
                        "tool": tool_name,
                        "latency_ms": latency_ms,
                        "output": result,
                    },
                )

                if tool_name == "dispatcher_compute_reroute" and "detour_geojson" in result:
                    yield _sse_pack(
                        "map_update",
                        {
                            "detour_geojson": result["detour_geojson"],
                            "agile_detour_geojson": result.get("agile_detour_geojson"),
                            "heavy_vehicle_bypass": result.get("heavy_vehicle_bypass"),
                            "agile_bypass": result.get("agile_bypass"),
                            "multi_modal_handoff": result.get("multi_modal_handoff"),
                            "advisory_en": result["advisory_en"],
                            "advisory_bm": result["advisory_bm"],
                            "advisory_zh": result.get("advisory_zh"),
                            "routing_source": result.get("routing_source"),
                            "bypass_corridor": result.get("bypass_corridor"),
                            "detour_distance_km": result.get("detour_distance_km"),
                            "added_travel_time_mins": result.get("added_travel_time_mins"),
                        },
                    )

                function_response_parts.append(
                    types.Part.from_function_response(name=tool_name, response={"result": result})
                )

            response = await chat.send_message(function_response_parts)

        yield _sse_pack(
            "final_summary",
            {
                "summary": response.text or "Telemetry sweep complete.",
                "orchestrator_mode": "gemini_live",
                "timestamp": time.time(),
            },
        )
    except Exception as exc:
        async for chunk in _run_deterministic_protocol_stream(f"Gemini live fallback ({type(exc).__name__})"):
            yield chunk
