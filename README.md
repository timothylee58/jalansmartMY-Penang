# JalanSmart MY — Penang Flood-to-Transit Command Center

> **Road-To-DevFest George Town 2026** • Solo Build (Timothy Lee)  
> Built with **Google Antigravity**, **Gemini 2.5 Flash**, **FastAPI**, **Next.js 15**, **MapLibre GL JS**, **Rapid Penang GTFS-RT (`data.gov.my`)**, and **OSRM**.

---

## Declared Key Features

### Key Feature 1 — Live Flood-to-Transit Impact Fusion (Interactive Map + Chaos Simulator)
- Plots real-time Rapid Penang GTFS-RT vehicle positions (`api.data.gov.my`) alongside JPS hydrological flood zones (`SG_PINANG`, `SG_AIR_ITAM`).
- One-click **Stage Simulator** (`Normal` / `Heavy Rain` / `Flash Flood`) computes real-time ~800m proximity & polygon intersections to highlight stranded/at-risk Rapid Penang routes (`301`, `302`, `401E`, `201`, `204`) on MapLibre GL JS.
- Endpoints: `GET /api/telemetry/fusion`, `POST /api/simulator/scenario`.

### Key Feature 2 — Autonomous OSRM Detour & Bilingual Dispatch Agent
- Driven by **Gemini 2.5 Flash** mapped 1-to-1 to three modular Antigravity skills under `.agent/skills/`:
  1. `[1] Hydrology Sentinel` → `.agent/skills/hydrology-sentinel/SKILL.md` (`hydrology_sentinel_check`)
  2. `[2] Transit Telemetry Analyst` → `.agent/skills/transit-telemetry-analyst/SKILL.md` (`transit_telemetry_impact`)
  3. `[3] Route & Alert Dispatcher` → `.agent/skills/route-dispatcher/SKILL.md` (`dispatcher_compute_reroute`)
- Streams real-time SSE events (`orchestrator_start` → `agent_step` → `tool_result` → `map_update` → `final_summary`), queries **OSRM** (`router.project-osrm.org`) via flood-safe George Town / Jelutong waypoints (`Jalan Perak → Tun Dr Lim Chong Eu Expressway`) with deterministic fallback, and dispatches instant **English & Bahasa Melayu** advisories for Rapid Penang commuters and Grab/Foodpanda riders.
- Endpoints: `GET /api/agent/stream`, `POST /api/agent/dispatch`, `GET /api/skills`.

---

## Monorepo Structure

```text
jalansmartMY-Penang/
├── PRD.md
├── README.md
├── .agent/
│   └── skills/
│       ├── hydrology-sentinel/SKILL.md
│       ├── transit-telemetry-analyst/SKILL.md
│       └── route-dispatcher/SKILL.md
├── backend/
│   ├── main.py              # FastAPI app (Feature 1 & Feature 2 endpoints)
│   ├── agent_tools.py       # Gemini 2.5 Flash SSE orchestrator + OSRM rerouter
│   ├── flood_service.py     # JPS SG_PINANG / SG_AIR_ITAM stations & Stage Simulator
│   ├── gtfs_service.py      # Rapid Penang GTFS-RT protobuf decoder & normalizer
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    ├── src/
    │   ├── app/             # Next.js 15 App Router
    │   ├── components/
    │   │   ├── JalanSmartDashboard.tsx
    │   │   ├── PenangTelemetryMap.tsx   # MapLibre GL JS map + JPS HUD
    │   │   └── AgentTracePanel.tsx      # Live SSE trace + SKILL.md viewer + EN/BM alerts
    │   ├── lib/api.ts
    │   └── types/telemetry.ts
    └── package.json
```

---

## Live Cloud Run Backend

- **Primary Backend URL (`jalansmart-my`):** `https://jalansmart-my-779861958572.asia-southeast1.run.app` (`gen-lang-client-0032034863`, `asia-southeast1`)
- **Mirror Backend URL (`jalansmart-backend`):** `https://jalansmart-backend-374068279512.asia-southeast1.run.app` (`jalansmart-penangmy`, `asia-southeast1`)
- **Vertex AI Model:** `gemini-3-flash-preview` (`GOOGLE_CLOUD_LOCATION=global`)

### AI Studio Build Integration (via GitHub & Cloud Run)
1. **Live HTTPS API from AI Studio Preview:**
   ```ts
   const API_BASE =
     import.meta.env.VITE_API_URL ||
     "https://jalansmart-my-779861958572.asia-southeast1.run.app";
   ```
2. **Endpoints Ready for AI Studio:**
   - `GET {API_BASE}/api/health` — Live Vertex AI & GCP project check
   - `GET {API_BASE}/api/telemetry/state` — `BusVehicle[]` + `HydrologyStation[]` (`GeoJSON.Feature<GeoJSON.Polygon>`)
   - `POST {API_BASE}/api/simulator/scenario` — `{ "scenario": "NORMAL" | "HEAVY_RAIN" | "FLASH_FLOOD_DANGER" }`
   - `GET {API_BASE}/api/agent/stream?scenario=FLASH_FLOOD_DANGER` (or `POST {API_BASE}/api/agent/dispatch`) — Live SSE trace + OSRM detour GeoJSON + EN/BM advisories
   - `GET {API_BASE}/api/skills` — Live `.agent/skills/*/SKILL.md` definitions
3. **Syncing AI Studio Frontend via GitHub:**
   - In Google AI Studio Build, use **Save to GitHub** to push your Vite/React UI to a branch (e.g. `ai-studio-frontend`) or a dedicated frontend repo, then merge/replace `frontend/` here so both `backend/`, `.agent/skills/`, and the AI Studio frontend live in one repository.

---

## Quick Start

### 1. Start the FastAPI Backend (Port 8000)
```bash
cd backend
cp .env.example .env
# Add your GEMINI_API_KEY in backend/.env
.venv/bin/uvicorn main:app --reload --port 8000
```

### 2. Start the Next.js 15 Frontend (Port 3000)
```bash
cd frontend
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Click **Flash Flood** in the top **Stage Simulator** bar to watch the full `< 5s` flow: JPS polygon escalation → stranded bus highlight → 3-step live SSE trace (`SKILL.md` expandable inline) → road-snapped OSRM bypass render → English & Bahasa Melayu advisories.
