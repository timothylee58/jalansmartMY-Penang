from datetime import datetime, timezone
from typing import Any, Literal

ScenarioMode = Literal["NORMAL", "HEAVY_RAIN", "FLASH_FLOOD_DANGER"]

SCENARIO_ALIASES: dict[str, ScenarioMode] = {
    "NORMAL": "NORMAL",
    "CLEAR": "NORMAL",
    "HEAVY_RAIN": "HEAVY_RAIN",
    "WARNING": "HEAVY_RAIN",
    "RAIN": "HEAVY_RAIN",
    "FLASH_FLOOD_DANGER": "FLASH_FLOOD_DANGER",
    "FLASH_FLOOD": "FLASH_FLOOD_DANGER",
    "DANGER": "FLASH_FLOOD_DANGER",
}

_ACTIVE_SCENARIO: ScenarioMode = "NORMAL"

# Calibrated JPS Public Infobanjir hydrological stations in George Town, Penang
STATION_DEFINITIONS: dict[str, dict[str, Any]] = {
    "SG_PINANG": {
        "station_key": "SG_PINANG",
        "station_id": "5403401",
        "name": "Sungai Pinang (Jalan P. Ramlee)",
        "district": "Timur Laut, Penang",
        "warning_threshold_m": 2.20,
        "danger_threshold_m": 2.60,
        "center": [100.3188, 5.4074],
        # [min_lon, min_lat, max_lon, max_lat] covering Jalan P. Ramlee & Sungai Pinang basin
        "bbox": [100.3125, 5.4025, 100.3255, 5.4120],
        "polygon": {
            "type": "Polygon",
            "coordinates": [[
                [100.3125, 5.4045],
                [100.3168, 5.4120],
                [100.3255, 5.4105],
                [100.3242, 5.4025],
                [100.3142, 5.4028],
                [100.3125, 5.4045],
            ]],
        },
        "corridor_roads": ["Jalan P. Ramlee", "Jalan Sungai Pinang", "Jalan Patani"],
        "safe_bypass": "Jalan Perak → Tun Dr Lim Chong Eu Expressway",
        "profiles": {
            "NORMAL": {"water_level_m": 1.42, "rainfall_mm_hr": 2.0},
            "HEAVY_RAIN": {"water_level_m": 2.34, "rainfall_mm_hr": 48.5},
            "FLASH_FLOOD_DANGER": {"water_level_m": 2.86, "rainfall_mm_hr": 86.0},
        },
    },
    "SG_AIR_ITAM": {
        "station_key": "SG_AIR_ITAM",
        "station_id": "5402402",
        "name": "Sungai Air Itam (Kampung Melayu)",
        "district": "Timur Laut, Penang",
        "warning_threshold_m": 2.00,
        "danger_threshold_m": 2.45,
        "center": [100.2895, 5.4038],
        # [min_lon, min_lat, max_lon, max_lat] covering Jalan Air Itam & upstream feeder basin
        "bbox": [100.2820, 5.3985, 100.2980, 5.4090],
        "polygon": {
            "type": "Polygon",
            "coordinates": [[
                [100.2820, 5.4005],
                [100.2865, 5.4090],
                [100.2980, 5.4075],
                [100.2965, 5.3985],
                [100.2840, 5.3988],
                [100.2820, 5.4005],
            ]],
        },
        "corridor_roads": ["Jalan Air Itam", "Jalan Kampung Melayu"],
        "safe_bypass": "Jalan Macalister → Jalan Scotland → Jalan Masjid Negeri (Green Lane)",
        "profiles": {
            "NORMAL": {"water_level_m": 1.18, "rainfall_mm_hr": 1.5},
            "HEAVY_RAIN": {"water_level_m": 2.12, "rainfall_mm_hr": 41.0},
            "FLASH_FLOOD_DANGER": {"water_level_m": 2.58, "rainfall_mm_hr": 74.5},
        },
    },
}


def get_active_scenario() -> ScenarioMode:
    return _ACTIVE_SCENARIO


def set_active_scenario(scenario: str) -> ScenarioMode:
    global _ACTIVE_SCENARIO
    normalized = SCENARIO_ALIASES.get(scenario.strip().upper())
    if not normalized:
        raise ValueError(
            f"Unsupported scenario '{scenario}'. Valid options: NORMAL, HEAVY_RAIN, FLASH_FLOOD_DANGER"
        )
    _ACTIVE_SCENARIO = normalized
    return _ACTIVE_SCENARIO


def _classify_status(water_level_m: float, warning_m: float, danger_m: float) -> str:
    if water_level_m >= danger_m:
        return "DANGER"
    if water_level_m >= warning_m:
        return "WARNING"
    return "NORMAL"


def get_hydrology_snapshot(scenario: ScenarioMode | None = None) -> list[dict[str, Any]]:
    """Returns calibrated JPS Penang station snapshots for the active (or specified) scenario."""
    active = scenario or _ACTIVE_SCENARIO
    now_iso = datetime.now(timezone.utc).isoformat()
    snapshot: list[dict[str, Any]] = []

    for st in STATION_DEFINITIONS.values():
        reading = st["profiles"][active]
        water_level_m = reading["water_level_m"]
        status = _classify_status(water_level_m, st["warning_threshold_m"], st["danger_threshold_m"])
        affected_roads = st["corridor_roads"] if status != "NORMAL" else []

        snapshot.append(
            {
                "station_key": st["station_key"],
                "station_id": st["station_id"],
                "name": st["name"],
                "district": st["district"],
                "water_level_m": water_level_m,
                "warning_threshold_m": st["warning_threshold_m"],
                "danger_threshold_m": st["danger_threshold_m"],
                "rainfall_mm_hr": reading["rainfall_mm_hr"],
                "status": status,
                "impassable": status == "DANGER",
                "affected_roads": affected_roads,
                "safe_bypass": st["safe_bypass"],
                "center": st["center"],
                "bbox": st["bbox"],
                "polygon": st["polygon"],
                "scenario": active,
                "updated_at": now_iso,
            }
        )

    return snapshot


def get_hydrology_geojson(scenario: ScenarioMode | None = None) -> dict[str, Any]:
    """Returns a MapLibre-ready GeoJSON FeatureCollection of JPS flood telemetry zones."""
    stations = get_hydrology_snapshot(scenario)
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "id": st["station_key"],
                "properties": {
                    "station_key": st["station_key"],
                    "station_id": st["station_id"],
                    "name": st["name"],
                    "status": st["status"],
                    "impassable": st["impassable"],
                    "water_level_m": st["water_level_m"],
                    "warning_threshold_m": st["warning_threshold_m"],
                    "danger_threshold_m": st["danger_threshold_m"],
                    "rainfall_mm_hr": st["rainfall_mm_hr"],
                    "affected_roads": st["affected_roads"],
                    "safe_bypass": st["safe_bypass"],
                    "updated_at": st["updated_at"],
                },
                "geometry": st["polygon"],
            }
            for st in stations
        ],
    }
