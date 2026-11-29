---
name: route-dispatcher
description: Computes constraint-based dual flood-safe GeoJSON bypass corridors (heavy_vehicle_bypass for Rapid Penang buses and agile_bypass for Grab/Foodpanda riders), evaluates LinkBike multi-modal handoffs when delays exceed 20 minutes, and generates trilingual (English, Bahasa Melayu, Mandarin Chinese) emergency advisories. Use when hydrology-sentinel or transit-telemetry-analyst detects an active flood disruption.
---

# Route & Alert Dispatcher (Constraint-Based Multi-Modal Edition)

## Role & Objective
Synthesize hydrological hazard zones and impacted bus routes into constraint-aware detour geometries for different vehicle classes, trigger multi-modal LinkBike commuter handoffs during severe delays, and dispatch clear trilingual (EN / BM / ZH) public advisories tailored for Penang commuters and two-wheel delivery riders.

## Execution Protocol
1. **Invoke Tool:** Call `dispatcher_compute_reroute(hazard_station_key="<STATION_KEY>", affected_routes=[...])`.
2. **Dual OSRM Detour Computation (Vehicle-Class Constraints):**
   - **`heavy_vehicle_bypass` (Rapid Penang Buses):** Wide arterial & elevated roads only (e.g., `Jalan Perak` -> `Tun Dr Lim Chong Eu Expressway` or `Jalan Macalister` -> `Jalan Scotland` -> `Green Lane`) so 12m buses clear turning radii safely.
   - **`agile_bypass` (Grab / Foodpanda P-Hailing Riders):** Secondary elevated roads/alleys (e.g., `Jalan Dato Keramat` -> `Lorong Kulit` -> `Jalan Perak` -> `Jalan Jelutong`) avoiding low-lying flash-flood dips while keeping delivery ETAs fast.
3. **Multi-Modal Handoff Rule (`> 20 min` Delay / Severe Flood):**
   - If estimated corridor delay exceeds 20 minutes (or station is in `DANGER` state), generate a **`multi_modal_handoff`** plan: identify the last safe bus stop before the flood (e.g., `Komtar Bus Terminal` / `Air Itam Market Hub`) and advise commuters to walk or use **LinkBike** (`Station 04 — Komtar` / `Station 11 — Lebuh Pantai`) to cross the bottleneck.
4. **Trilingual Dispatch Advisory (EN / BM / ZH):**
   - Return concise, high-urgency advisories in **English (`advisory_en`)**, **Bahasa Melayu (`advisory_bm`)**, and **Mandarin Chinese (`advisory_zh`)**, explicitly stating:
     1. Which Penang road/junction is flooded.
     2. Which Rapid Penang bus routes are diverted and added travel time (`+X mins`).
     3. Specific guidance for Grab/Foodpanda riders and LinkBike handoff when active.
5. **Final Synthesis:** Conclude the orchestrator turn with a crisp 3-bullet operational summary (Hazard Status, Impacted Fleet, Dual Bypass & Multi-Modal Handoff) without exposing raw stack traces.
