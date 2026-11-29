---
name: hydrology-sentinel
description: Monitors Malaysian JPS Public Infobanjir river water levels and hourly rainfall rates across George Town, Penang to detect flash-flood warnings or danger thresholds. Use this skill first whenever assessing weather disruptions, road passability, or transit safety in Penang.
---

# Hydrology Sentinel Agent

## Role & Objective
Act as a deterministic hydrological risk monitor for Penang Island. Query real-time or simulated JPS river telemetry stations (`SG_PINANG`, `SG_AIR_ITAM`) and classify flood severity against calibrated engineering thresholds before downstream transit or routing decisions are made.

## Execution Protocol
1. **Invoke Tool:** Call `hydrology_sentinel_check(zone="ALL")` (or pass a specific station key if requested).
2. **Threshold Evaluation:**
   - `NORMAL`: Water level is below warning mark; low-lying arteries remain passable.
   - `WARNING`: Water level exceeds warning threshold (`>= 2.20m` at Sg. Pinang); pre-alert riders and monitor headway delays.
   - `DANGER`: Water level breaches danger threshold (`>= 2.60m` at Sg. Pinang); mark intersecting road polygons (`Jalan P. Ramlee`, `Jalan Sungai Pinang`) as **impassable**.
3. **Handoff Rule:** Never guess road closures without calling the tool first. Pass all `WARNING` and `DANGER` `station_key` values directly to the **Transit Telemetry Analyst** skill.

## Output Schema Constraints
Return structured telemetry containing:
- `overall_alert`: `"NORMAL" | "WARNING" | "DANGER"`
- `flagged_station_keys`: Array of station keys requiring transit cross-referencing
- `affected_roads`: Exact street names experiencing surface runoff or inundation
