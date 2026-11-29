import os
import re
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from agent_tools import _build_genai_client, MODEL_ID, run_orchestrator_stream
from flood_service import (
    get_active_scenario,
    get_hydrology_geojson,
    get_hydrology_snapshot,
    set_active_scenario,
)
from gtfs_service import fetch_live_rapid_penang, get_fleet_source

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent
SKILLS_DIR = REPO_ROOT / ".agent" / "skills"

load_dotenv(BACKEND_DIR / ".env")

app = FastAPI(
    title="JalanSmart MY — Penang Flood-to-Transit Intelligence API",
    description=(
        "Road-To-DevFest George Town 2026 backend packaged into two declared features:\n"
        "1. Live Flood-to-Transit Impact Fusion (Interactive Map + Chaos Simulator)\n"
        "2. Autonomous OSRM Detour & Bilingual Dispatch Agent"
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ScenarioRequest(BaseModel):
    scenario: str = Field(
        ...,
        description="Stage simulator mode: NORMAL, HEAVY_RAIN, or FLASH_FLOOD_DANGER",
        examples=["FLASH_FLOOD_DANGER"],
    )


class DispatchRequest(BaseModel):
    query: str = Field(
        default="Assess Penang flash-flood risk, identify stranded Rapid Penang buses, and dispatch safe detours with EN/BM advisories.",
        description="Operational prompt passed to the Gemini Flash orchestrator.",
    )
    scenario: str | None = Field(
        default=None,
        description="Optional scenario override to apply immediately before running the agent sweep.",
    )


async def _build_fusion_payload(force_refresh: bool = False) -> dict[str, Any]:
    """Builds the unified Feature 1 payload correlating live Rapid Penang buses with JPS flood zones."""
    scenario = get_active_scenario()
    stations = get_hydrology_snapshot(scenario)
    flood_zones_geojson = get_hydrology_geojson(scenario)
    buses = await fetch_live_rapid_penang(force_refresh=force_refresh)

    flagged_stations = [s for s in stations if s["status"] != "NORMAL"]
    overall_alert = (
        "DANGER"
        if any(s["status"] == "DANGER" for s in flagged_stations)
        else ("WARNING" if flagged_stations else "NORMAL")
    )

    enriched_buses: list[dict[str, Any]] = []
    impacted_route_set: set[str] = set()
    impacted_count = 0

    for bus in buses:
        matched_station: dict[str, Any] | None = None
        for st in flagged_stations:
            min_lon, min_lat, max_lon, max_lat = st["bbox"]
            # ~800m proximity buffer matching transit-telemetry-analyst/SKILL.md
            if (min_lon - 0.008) <= bus["lon"] <= (max_lon + 0.008) and (min_lat - 0.008) <= bus["lat"] <= (max_lat + 0.008):
                if matched_station is None or st["status"] == "DANGER":
                    matched_station = st

        if matched_station:
            impacted_count += 1
            impacted_route_set.add(str(bus["route_id"]))
            is_danger = matched_station["status"] == "DANGER"
            enriched_buses.append(
                {
                    **bus,
                    "is_impacted": True,
                    "impact_status": "STRANDED_DANGER" if is_danger else "WARNING_PROXIMITY",
                    "hazard_station_key": matched_station["station_key"],
                    "hazard_zone": matched_station["name"],
                    "estimated_delay_mins": 18 if is_danger else 8,
                }
            )
        else:
            enriched_buses.append(
                {
                    **bus,
                    "is_impacted": False,
                    "impact_status": "CLEAR",
                    "hazard_station_key": None,
                    "hazard_zone": None,
                    "estimated_delay_mins": 0,
                }
            )

    buses_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "id": b["vehicle_id"],
                "properties": {
                    "vehicle_id": b["vehicle_id"],
                    "route_id": b["route_id"],
                    "route_name": b.get("route_name", f"Rapid Penang {b['route_id']}"),
                    "bearing": b.get("bearing", 0.0),
                    "speed_kmh": b.get("speed_kmh", 0.0),
                    "source": b.get("source", "penang_fallback_fleet"),
                    "is_impacted": b["is_impacted"],
                    "impact_status": b["impact_status"],
                    "hazard_station_key": b["hazard_station_key"],
                    "hazard_zone": b["hazard_zone"],
                    "estimated_delay_mins": b["estimated_delay_mins"],
                },
                "geometry": {
                    "type": "Point",
                    "coordinates": [b["lon"], b["lat"]],
                },
            }
            for b in enriched_buses
        ],
    }

    return {
        "feature": "Key Feature 1 — Live Flood-to-Transit Impact Fusion (Interactive Map + Chaos Simulator)",
        "scenario": scenario,
        "overall_alert": overall_alert,
        "fleet_source": get_fleet_source(),
        "summary": {
            "total_buses": len(enriched_buses),
            "impacted_buses": impacted_count,
            "impacted_routes": sorted(impacted_route_set),
            "flagged_stations": [s["station_key"] for s in flagged_stations],
        },
        "stations": stations,
        "flood_zones_geojson": flood_zones_geojson,
        "buses": enriched_buses,
        "buses_geojson": buses_geojson,
    }


def _parse_skill_frontmatter(skill_md: str) -> tuple[str, str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n", skill_md, flags=re.DOTALL)
    if not match:
        return "", ""
    block = match.group(1)
    name_m = re.search(r"^name:\s*(.+)$", block, flags=re.MULTILINE)
    desc_m = re.search(r"^description:\s*(.+)$", block, flags=re.MULTILINE)
    return (
        name_m.group(1).strip() if name_m else "",
        desc_m.group(1).strip() if desc_m else "",
    )


@app.get("/api/health", tags=["System"])
async def health_check() -> dict[str, Any]:
    use_vertex = os.environ.get("GOOGLE_GENAI_USE_VERTEXAI", "").lower() in ("1", "true", "yes")
    gcp_project = os.environ.get("GOOGLE_CLOUD_PROJECT")
    gcp_project_number = os.environ.get("GOOGLE_CLOUD_PROJECT_NUMBER")
    gcp_location = os.environ.get("GOOGLE_CLOUD_LOCATION", "global")
    return {
        "status": "ok",
        "service": "jalansmart-my-backend",
        "active_scenario": get_active_scenario(),
        "use_vertexai": use_vertex,
        "gcp_project": gcp_project,
        "gcp_project_number": gcp_project_number,
        "gcp_location": gcp_location,
        "gemini_configured": bool((use_vertex and gcp_project) or os.environ.get("GEMINI_API_KEY")),
    }


# ---------------------------------------------------------------------------
# Key Feature 1 — Live Flood-to-Transit Impact Fusion (Interactive Map + Chaos Simulator)
# ---------------------------------------------------------------------------


@app.get(
    "/api/telemetry/fusion",
    tags=["Feature 1 — Live Flood-to-Transit Impact Fusion"],
    summary="Get live fused Rapid Penang GTFS-RT buses + JPS flood polygons",
)
async def get_telemetry_fusion(
    refresh: bool = Query(default=False, description="Force bypass of 15s GTFS-RT cache"),
) -> dict[str, Any]:
    return await _build_fusion_payload(force_refresh=refresh)


@app.get(
    "/api/telemetry/state",
    tags=["Feature 1 — Live Flood-to-Transit Impact Fusion"],
    summary="Get normalized telemetry state (BusVehicle + HydrologyStation GeoJSON Feature contract)",
)
async def get_telemetry_state(
    refresh: bool = Query(default=False, description="Force bypass of 15s GTFS-RT cache"),
) -> dict[str, Any]:
    fusion = await _build_fusion_payload(force_refresh=refresh)
    buses = [
        {
            "vehicle_id": b["vehicle_id"],
            "trip_id": b.get("trip_id", ""),
            "route": str(b["route_id"]),
            "corridor": b.get("route_name", f"Rapid Penang Route {b['route_id']}"),
            "lat": b["lat"],
            "lon": b["lon"],
            "speed_kmh": b.get("speed_kmh", 0.0),
            "bearing": b.get("bearing", 0.0),
            "source": b.get("source", "penang_fallback_fleet"),
            "is_impacted": b["is_impacted"],
            "impact_status": b["impact_status"],
            "hazard_zone": b["hazard_zone"],
            "estimated_delay_mins": b["estimated_delay_mins"],
        }
        for b in fusion["buses"]
    ]
    stations = [
        {
            "station_key": s["station_key"],
            "station_id": s["station_id"],
            "name": s["name"],
            "water_level_m": s["water_level_m"],
            "danger_threshold_m": s["danger_threshold_m"],
            "rainfall_mm_hr": s["rainfall_mm_hr"],
            "status": s["status"],
            "bbox": s["bbox"],
            "affected_roads": s["affected_roads"],
            "safe_bypass": s["safe_bypass"],
            "polygon": {
                "type": "Feature",
                "id": s["station_key"],
                "properties": {
                    "station_key": s["station_key"],
                    "name": s["name"],
                    "status": s["status"],
                    "water_level_m": s["water_level_m"],
                },
                "geometry": s["polygon"],
            },
        }
        for s in fusion["stations"]
    ]
    return {
        "scenario": fusion["scenario"],
        "overall_alert": fusion["overall_alert"],
        "fleet_source": fusion["fleet_source"],
        "summary": fusion["summary"],
        "buses": buses,
        "stations": stations,
    }


@app.post(
    "/api/simulator/scenario",
    tags=["Feature 1 — Live Flood-to-Transit Impact Fusion"],
    summary="One-click Stage Simulator toggle (NORMAL / HEAVY_RAIN / FLASH_FLOOD_DANGER)",
)
async def update_simulator_scenario(payload: ScenarioRequest) -> dict[str, Any]:
    try:
        set_active_scenario(payload.scenario)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return await _build_fusion_payload(force_refresh=False)


# ---------------------------------------------------------------------------
# Key Feature 2 — Autonomous OSRM Detour & Bilingual Dispatch Agent
# ---------------------------------------------------------------------------


@app.get(
    "/api/agent/stream",
    tags=["Feature 2 — Autonomous OSRM Detour & Bilingual Dispatch Agent"],
    summary="Stream live multi-skill SSE trace, OSRM bypass GeoJSON, and EN/BM advisories",
)
async def stream_agent_get(
    query: str = Query(
        default="Assess Penang flash-flood risk, identify stranded Rapid Penang buses, and dispatch safe detours with EN/BM advisories."
    ),
    scenario: str | None = Query(default=None, description="Optional scenario mode to activate before streaming"),
) -> StreamingResponse:
    if scenario:
        try:
            set_active_scenario(scenario)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return StreamingResponse(
        run_orchestrator_stream(query),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post(
    "/api/agent/dispatch",
    tags=["Feature 2 — Autonomous OSRM Detour & Bilingual Dispatch Agent"],
    summary="Trigger autonomous multi-skill OSRM detour & bilingual dispatch agent (SSE)",
)
async def stream_agent_post(payload: DispatchRequest) -> StreamingResponse:
    if payload.scenario:
        try:
            set_active_scenario(payload.scenario)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return StreamingResponse(
        run_orchestrator_stream(payload.query),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get(
    "/api/skills",
    tags=["Feature 2 — Autonomous OSRM Detour & Bilingual Dispatch Agent"],
    summary="Expose local .agent/skills/ SKILL.md definitions for pitch split-screen proof",
)
async def list_antigravity_skills() -> dict[str, Any]:
    ordered_specs = [
        (1, "hydrology-sentinel", "Hydrology Sentinel Agent", "hydrology_sentinel_check"),
        (2, "transit-telemetry-analyst", "Transit Telemetry Analyst", "transit_telemetry_impact"),
        (3, "route-dispatcher", "Route & Alert Dispatcher", "dispatcher_compute_reroute"),
    ]
    skills: list[dict[str, Any]] = []
    for step, slug, label, tool in ordered_specs:
        skill_file = SKILLS_DIR / slug / "SKILL.md"
        content = skill_file.read_text(encoding="utf-8") if skill_file.exists() else ""
        parsed_name, parsed_desc = _parse_skill_frontmatter(content)
        skills.append(
            {
                "step": step,
                "slug": slug,
                "name": parsed_name or slug,
                "agent_label": label,
                "tool": tool,
                "path": f".agent/skills/{slug}/SKILL.md",
                "description": parsed_desc,
                "content": content,
            }
        )
    return {"skills": skills}


class ChatMessageIn(BaseModel):
    role: str
    text: str


class OpsChatRequest(BaseModel):
    messages: list[ChatMessageIn] = Field(default_factory=list)
    model: str | None = None
    useMapsGrounding: bool = True
    scenario: str | None = None
    telemetryDigest: str | None = None


@app.post(
    "/api/chat",
    tags=["Feature 2 — Autonomous OSRM Detour & Bilingual Dispatch Agent"],
    summary="Gemini Ops Copilot chat powered by Vertex AI",
)
async def ops_copilot_chat(payload: OpsChatRequest) -> dict[str, Any]:
    if not payload.messages:
        raise HTTPException(status_code=400, detail="messages cannot be empty")

    last_user_msg = payload.messages[-1].text.strip()
    scenario = payload.scenario or get_active_scenario()
    digest = payload.telemetryDigest or "George Town JPS & Rapid Penang telemetry active."

    client, _ = _build_genai_client()
    if client is not None:
        try:
            prompt = (
                "You are the JalanSmart MY Penang Transit & Flash-Flood Ops Copilot. "
                "Give concise, actionable answers referencing real Penang roads (Jalan P. Ramlee, Jalan Perak, "
                "Tun Dr Lim Chong Eu Expressway, Komtar, Air Itam) and Rapid Penang routes.\n"
                f"Active scenario: {scenario}\n"
                f"Live telemetry: {digest}\n\n"
                f"Operator question: {last_user_msg}"
            )
            model_id = os.environ.get("GEMINI_MODEL_ID", MODEL_ID)
            resp = await client.aio.models.generate_content(model=model_id, contents=prompt)
            reply_text = (resp.text or "").strip()
            if reply_text:
                return {
                    "reply": reply_text,
                    "model": payload.model or model_id,
                    "mapLinks": [],
                }
        except Exception:
            pass

    return {
        "reply": (
            f"Penang Ops Copilot ({scenario}): Monitor SG_PINANG (Jalan P. Ramlee) and SG_AIR_ITAM. "
            "Use Jalan Perak → Tun Dr Lim Chong Eu Expressway for Rapid Penang heavy buses, "
            "and Jalan Dato Keramat → Lorong Kulit for Grab/Foodpanda riders."
        ),
        "model": payload.model or MODEL_ID,
        "mapLinks": [],
    }


# Serve AI Studio Vite build (preferred) or Next.js static export at "/" for unified Cloud Run deployment
AISTUDIO_DIST_DIR = REPO_ROOT / "frontend-aistudio" / "dist"
NEXTJS_DIST_DIR = REPO_ROOT / "frontend" / "out"
FRONTEND_DIST_DIR = AISTUDIO_DIST_DIR if AISTUDIO_DIST_DIR.exists() else NEXTJS_DIST_DIR
if FRONTEND_DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST_DIR), html=True), name="frontend")
else:
    @app.get("/", tags=["System"])
    async def root_info() -> dict[str, Any]:
        return {
            "service": "JalanSmart MY API",
            "docs": "/docs",
            "health": "/api/health",
            "telemetry_state": "/api/telemetry/state",
            "agent_stream": "/api/agent/stream",
        }
