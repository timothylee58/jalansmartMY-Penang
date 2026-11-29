# PRD: JalanSmart MY (Road-To-DevFest George Town 2026)

## 1. Overview & Track
- **Builder:** Timothy Lee (Solo — Professional / Open Track)
- **Core Stack:** Google Antigravity, Gemini Flash (GCP Agent Platform), FastAPI, Next.js 15, MapLibre GL JS, Rapid Penang GTFS-RT (`data.gov.my`), OSRM.
- **Problem:** Penang commuters and p-hailing riders lack real-time correlation between JPS flash-flood alerts and Rapid Penang bus positions, leading to stranded commuters on low-lying corridors (e.g., Jalan P. Ramlee / Sungai Pinang).

## 2. Declared Key Features (Submission Scope)
### Feature 1: Live Flood-to-Transit Telemetry Map & Disruption Simulator
- Displays live Rapid Penang GTFS-RT vehicles alongside JPS hydrological station polygons (`SG_PINANG`, `SG_AIR_ITAM`).
- Includes an interactive Scenario Simulator (`NORMAL`, `HEAVY_RAIN`, `FLASH_FLOOD_DANGER`) to demonstrate real-time spatial intersection detection.

### Feature 2: Autonomous Multi-Skill Detour & Bilingual Dispatch Agent
- Powered by Gemini Flash inside Antigravity using 3 modular skills (`hydrology-sentinel`, `transit-telemetry-analyst`, `route-dispatcher`).
- Streams live tool-calling steps via SSE, computes a road-snapped flood-safe bypass polyline via OSRM, and generates actionable English & Bahasa Melayu advisories for commuters and Grab/Foodpanda riders.

## 3. Non-Goals (Cut for 4-Hour Sprint)
- User authentication/OAuth, historical ML model training, voice turn-by-turn GPS, and native mobile wrappers.

## 4. Success Criteria for Demo Video (< 5 Mins)
- End-to-end scenario toggle triggers agent trace -> map detour render -> bilingual advisory in < 5 seconds with zero crashes.
- **Pitch Video Split-Screen Proof:** Show `.agent/skills/` side-by-side with the live SSE Agent Trace in the Next.js UI so judges see a 1-to-1 mapping between the three modular Antigravity `SKILL.md` definitions (`[1] Hydrology Sentinel` -> `[2] Transit Telemetry Analyst` -> `[3] Route & Alert Dispatcher`) and each streamed tool call (`hydrology_sentinel_check` -> `transit_telemetry_impact` -> `dispatcher_compute_reroute`).

## 5. Agent Skills Structure
```text
jalansmart-my/
└── .agent/
    └── skills/
        ├── hydrology-sentinel/
        │   └── SKILL.md
        ├── transit-telemetry-analyst/
        │   └── SKILL.md
        └── route-dispatcher/
            └── SKILL.md
```
