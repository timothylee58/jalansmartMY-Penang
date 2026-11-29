# JalanSmart MY — Penang Flood-to-Transit Command Center

> **Road-To-DevFest George Town 2026** • Solo Build (Timothy Lee — Open / Professional Track)  
> Built with **Google Antigravity**, **Google Cloud Vertex AI (`gemini-3-flash-preview`)**, **Cloud Run (`asia-southeast1`)**, **FastAPI**, **React + Vite + Three.js + MapLibre GL JS + Framer Motion**, **Rapid Penang GTFS-RT (`data.gov.my`)**, and **OSRM**.

---

## Live Deployments

| Surface | URL | GCP Project / Role |
| :--- | :--- | :--- |
| **Live App (Primary Demo URL)** | `https://jalansmart-my.ai.studio/` | `gen-lang-client-0032034863` (`jalansmart-my`, rev `00007-pr5`) — AI Studio 3D UI + Express/Firebase/SQL |
| **Live App (Direct Cloud Run URL)** | `https://jalansmart-my-779861958572.asia-southeast1.run.app` | Same live AI Studio revision (`00007-pr5`, `asia-southeast1`) |
| **FastAPI + Vertex AI Backend** | `https://jalansmart-backend-374068279512.asia-southeast1.run.app` | `jalansmart-penangmy` (`374068279512`, `asia-southeast1`) — GTFS-RT, JPS Simulator, Vertex AI `gemini-3-flash-preview` SSE, dual OSRM & trilingual dispatch |

---

## Declared Key Features (Submission Scope)

### Key Feature 1 — Live Flood-to-Transit Impact Fusion (Interactive Map + 3D Basin + Chaos Simulator)
- Plots **real-time Rapid Penang GTFS-RT vehicle positions** (`api.data.gov.my`, ~150 live buses) alongside **JPS hydrological station polygons** (`SG_PINANG` / Jalan P. Ramlee, `SG_AIR_ITAM` / Kampung Melayu).
- Includes a **3D George Town Map** (MapLibre GL JS `fill-extrusion` buildings + Three.js **3D Flood Basin Scene**) and a one-click **Stage Simulator** (`NORMAL`, `HEAVY_RAIN`, `FLASH_FLOOD_DANGER`) applying an ~800m (`0.008°`) spatial buffer to highlight stranded/at-risk bus routes in real time.

### Key Feature 2 — Autonomous Multi-Skill OSRM Detour & Trilingual Dispatch Agent
- Orchestrated by **Gemini Flash on GCP Vertex AI** (`gemini-3-flash-preview`, `GOOGLE_CLOUD_LOCATION=global`), mapped **1-to-1** to three modular Antigravity skills under `.agent/skills/`:
  1. `[1] Hydrology Sentinel` → [`.agent/skills/hydrology-sentinel/SKILL.md`](./.agent/skills/hydrology-sentinel/SKILL.md) (`hydrology_sentinel_check`)
  2. `[2] Transit Telemetry Analyst` → [`.agent/skills/transit-telemetry-analyst/SKILL.md`](./.agent/skills/transit-telemetry-analyst/SKILL.md) (`transit_telemetry_impact`)
  3. `[3] Route & Alert Dispatcher` → [`.agent/skills/route-dispatcher/SKILL.md`](./.agent/skills/route-dispatcher/SKILL.md) (`dispatcher_compute_reroute`)
- Streams live SSE events (`orchestrator_start` → `agent_step` → `tool_result` → `map_update` → `final_summary`), computes **dual constraint-based OSRM bypass corridors** (`heavy_vehicle_bypass` for Rapid Penang wide buses via `Jalan Perak → Tun Dr Lim Chong Eu Expressway` + `agile_bypass` for Grab/Foodpanda riders via `Jalan Dato Keramat → Lorong Kulit → Jalan Jelutong`), triggers a **LinkBike Multi-Modal Handoff** when projected delays exceed 20 minutes, and dispatches **Trilingual (`EN` / `BM` / `中文`)** operational advisories.

---

## API Reference

- `GET /api/health` — Live service health, active scenario, and Vertex AI GCP project metadata
- `GET /api/telemetry/state` — Normalized `BusVehicle[]` + `HydrologyStation[]` (`GeoJSON.Feature<GeoJSON.Polygon>`) contract
- `GET /api/telemetry/fusion` — Enriched buses + GeoJSON `FeatureCollection` layers for MapLibre
- `POST /api/simulator/scenario` — One-click Stage Simulator (`{ "scenario": "NORMAL" | "HEAVY_RAIN" | "FLASH_FLOOD_DANGER" }`)
- `GET /api/agent/stream?scenario=FLASH_FLOOD_DANGER` — Native `EventSource` SSE stream
- `POST /api/agent/dispatch` — `fetch` SSE stream (`{ "scenario": "...", "query": "..." }`)
- `POST /api/chat` — Vertex AI Gemini Ops Copilot chat endpoint
- `GET /api/skills` — Serves the 3 `.agent/skills/*/SKILL.md` files live for pitch split-screen verification

---

## Monorepo Structure

```text
jalansmartMY-Penang/
├── PRD.md
├── README.md
├── Dockerfile                      # Multi-stage build: AI Studio Vite UI + FastAPI runtime
├── .dockerignore
├── .agent/
│   └── skills/
│       ├── hydrology-sentinel/SKILL.md
│       ├── transit-telemetry-analyst/SKILL.md
│       └── route-dispatcher/SKILL.md
├── backend/
│   ├── main.py                     # FastAPI app (Feature 1, Feature 2, Ops Copilot, static UI mount)
│   ├── agent_tools.py              # Vertex AI Gemini Flash SSE orchestrator + dual OSRM rerouter
│   ├── flood_service.py            # JPS SG_PINANG / SG_AIR_ITAM stations & Stage Simulator
│   ├── gtfs_service.py             # Rapid Penang GTFS-RT protobuf decoder & normalizer
│   ├── requirements.txt
│   └── .env.example
├── frontend-aistudio/              # Primary AI Studio Vite + React + Three.js + MapLibre UI
│   ├── src/
│   │   ├── App.tsx
│   │   ├── components/             # FloodBasin3DScene, GeorgeTownMap, AgentTraceSidebar, BilingualDispatchCard, GeminiOpsChat
│   │   └── utils/telemetry.ts
│   └── package.json
└── frontend/                       # Next.js 15 + 3D MapLibre + Framer Motion companion frontend
```

---

## Local Development

### 1. FastAPI Backend (Port 8000)
```bash
cd backend
cp .env.example .env
# Uses gcloud Application Default Credentials for Vertex AI (or optional GEMINI_API_KEY)
.venv/bin/uvicorn main:app --reload --port 8000
```

### 2. AI Studio Frontend (Vite)
```bash
cd frontend-aistudio
npm install --legacy-peer-deps
npm run dev
```

### 3. Deploy Unified App to Cloud Run
```bash
gcloud run deploy jalansmart-my \
  --source . \
  --project gen-lang-client-0032034863 \
  --region asia-southeast1 \
  --allow-unauthenticated
```
