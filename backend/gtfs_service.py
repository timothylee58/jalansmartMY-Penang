import re
import time
from typing import Any
import httpx

try:
    from google.transit import gtfs_realtime_pb2
except ImportError:  # pragma: no cover - graceful fallback if protobuf bindings missing
    gtfs_realtime_pb2 = None

from flood_service import get_active_scenario, get_hydrology_snapshot

GTFS_RT_URL = "https://api.data.gov.my/gtfs-realtime/vehicle-position/prasarana?category=rapid-bus-penang"
CACHE_TTL_SECONDS = 15.0

_bus_cache: dict[str, Any] = {"timestamp": 0.0, "buses": [], "source": "penang_fallback_fleet"}

# Known Prasarana Rapid Penang numeric trip/route prefix mapping
RAPID_PENANG_ROUTE_PREFIX_MAP: dict[str, str] = {
    "101": "101",
    "102": "102",
    "201": "201",
    "202": "202",
    "203": "203",
    "204": "204",
    "206": "206",
    "301": "301",
    "302": "302",
    "303": "303",
    "304": "304",
    "306": "306",
    "401": "401E",
    "401E": "401E",
    "30000001": "301",
    "30000002": "302",
    "30000003": "303",
    "30000004": "304",
    "10000001": "101",
    "20000001": "201",
    "20000004": "204",
    "40000001": "401E",
}

# Realistic Penang Island Rapid Penang fleet snapshot covering George Town, Sungai Pinang & Air Itam
FALLBACK_PENANG_FLEET: list[dict[str, Any]] = [
    {
        "vehicle_id": "RP-PG-301A",
        "route_id": "301",
        "trip_id": "30000001_0830",
        "route_name": "Weld Quay ↔ Relau (via Jalan P. Ramlee)",
        "lat": 5.4076,
        "lon": 100.3192,
        "bearing": 215.0,
        "speed_kmh": 18.0,
        "source": "penang_fallback_fleet",
    },
    {
        "vehicle_id": "RP-PG-302B",
        "route_id": "302",
        "trip_id": "30000002_0840",
        "route_name": "Weld Quay ↔ Batu Maung (via Sungai Pinang)",
        "lat": 5.4052,
        "lon": 100.3228,
        "bearing": 195.0,
        "speed_kmh": 14.5,
        "source": "penang_fallback_fleet",
    },
    {
        "vehicle_id": "RP-PG-401E",
        "route_id": "401E",
        "trip_id": "40000001_0845",
        "route_name": "Jetty ↔ Balik Pulau Express",
        "lat": 5.4112,
        "lon": 100.3248,
        "bearing": 230.0,
        "speed_kmh": 24.0,
        "source": "penang_fallback_fleet",
    },
    {
        "vehicle_id": "RP-PG-201C",
        "route_id": "201",
        "trip_id": "20000001_0835",
        "route_name": "Jetty ↔ Paya Terubong (via Air Itam)",
        "lat": 5.4036,
        "lon": 100.2898,
        "bearing": 255.0,
        "speed_kmh": 16.0,
        "source": "penang_fallback_fleet",
    },
    {
        "vehicle_id": "RP-PG-204A",
        "route_id": "204",
        "trip_id": "20000004_0850",
        "route_name": "Weld Quay ↔ Penang Hill",
        "lat": 5.4070,
        "lon": 100.2952,
        "bearing": 270.0,
        "speed_kmh": 21.0,
        "source": "penang_fallback_fleet",
    },
    {
        "vehicle_id": "RP-PG-101A",
        "route_id": "101",
        "trip_id": "10000001_0820",
        "route_name": "Weld Quay ↔ Teluk Bahang (Coastal)",
        "lat": 5.4245,
        "lon": 100.3180,
        "bearing": 310.0,
        "speed_kmh": 34.0,
        "source": "penang_fallback_fleet",
    },
    {
        "vehicle_id": "RP-PG-CAT1",
        "route_id": "CAT",
        "trip_id": "CAT_0825",
        "route_name": "George Town Free Heritage Shuttle",
        "lat": 5.4168,
        "lon": 100.3372,
        "bearing": 10.0,
        "speed_kmh": 19.0,
        "source": "penang_fallback_fleet",
    },
]

# Corridor probe vehicles used only when a simulated flood scenario has zero overlapping live GTFS buses
SIMULATION_CORRIDOR_PROBES: list[dict[str, Any]] = [
    {
        "vehicle_id": "SIM-301-PRAMLEE",
        "route_id": "301",
        "trip_id": "30000001_SIM",
        "route_name": "Weld Quay ↔ Relau (via Jalan P. Ramlee)",
        "lat": 5.4076,
        "lon": 100.3192,
        "bearing": 215.0,
        "speed_kmh": 12.0,
        "source": "stage_simulator_probe",
    },
    {
        "vehicle_id": "SIM-302-SGPINANG",
        "route_id": "302",
        "trip_id": "30000002_SIM",
        "route_name": "Weld Quay ↔ Batu Maung (via Sungai Pinang)",
        "lat": 5.4050,
        "lon": 100.3230,
        "bearing": 195.0,
        "speed_kmh": 9.5,
        "source": "stage_simulator_probe",
    },
    {
        "vehicle_id": "SIM-201-AIRITAM",
        "route_id": "201",
        "trip_id": "20000001_SIM",
        "route_name": "Jetty ↔ Paya Terubong (via Air Itam)",
        "lat": 5.4038,
        "lon": 100.2896,
        "bearing": 255.0,
        "speed_kmh": 11.0,
        "source": "stage_simulator_probe",
    },
]


def normalize_prasarana_route(route_id: str | None, trip_id: str | None) -> str:
    """Normalizes Rapid Penang GTFS-RT route/trip IDs after stripping service prefixes."""
    if route_id:
        cleaned_route = route_id.strip().upper()
        if cleaned_route in RAPID_PENANG_ROUTE_PREFIX_MAP:
            return RAPID_PENANG_ROUTE_PREFIX_MAP[cleaned_route]
        if re.match(r"^[0-9]{2,3}[A-Z]?$", cleaned_route) or cleaned_route.startswith("CAT"):
            return cleaned_route

    if trip_id:
        # Strip leading static schedule service prefixes (e.g., weekday_30000001_...)
        stripped = re.sub(
            r"^(weekday|weekend|saturday|sunday|daily|public_holiday)_",
            "",
            trip_id.strip(),
            flags=re.IGNORECASE,
        )
        prefix = stripped.split("_")[0].upper()
        if prefix in RAPID_PENANG_ROUTE_PREFIX_MAP:
            return RAPID_PENANG_ROUTE_PREFIX_MAP[prefix]

        match = re.search(r"(401E|[1-5][0-9]{2}[A-Z]?|CAT)", stripped.upper())
        if match:
            return match.group(1)

    return route_id or "301"


def _parse_gtfs_rt_protobuf(raw_bytes: bytes) -> list[dict[str, Any]]:
    if gtfs_realtime_pb2 is None:
        return []

    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(raw_bytes)

    now_ts = int(time.time())
    buses: list[dict[str, Any]] = []
    for entity in feed.entity:
        if not entity.HasField("vehicle"):
            continue
        v = entity.vehicle
        pos = v.position
        # Filter to Penang Island & Seberang Perai bounding box
        if not (5.15 <= pos.latitude <= 5.60 and 100.15 <= pos.longitude <= 100.60):
            continue

        trip_id = v.trip.trip_id or ""
        raw_route = v.trip.route_id or ""
        route_num = normalize_prasarana_route(raw_route, trip_id)
        vehicle_label = v.vehicle.license_plate or v.vehicle.label or v.vehicle.id or entity.id

        buses.append(
            {
                "vehicle_id": vehicle_label,
                "route_id": route_num,
                "trip_id": trip_id,
                "route_name": f"Rapid Penang Route {route_num}",
                "lat": round(float(pos.latitude), 6),
                "lon": round(float(pos.longitude), 6),
                "bearing": round(float(pos.bearing), 1) if pos.bearing else 0.0,
                "speed_kmh": round(float(pos.speed) * 3.6, 1) if pos.speed else 0.0,
                "timestamp": int(v.timestamp) if v.timestamp else now_ts,
                "source": "gtfs_rt_live",
            }
        )

    return buses


def _ensure_corridor_coverage_for_simulation(buses: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """During simulated disruption demos, ensure corridor vehicles exist if live buses are off-corridor."""
    if get_active_scenario() == "NORMAL":
        return buses

    stations = [s for s in get_hydrology_snapshot() if s["status"] != "NORMAL"]
    has_intersection = False
    for bus in buses:
        for st in stations:
            min_lon, min_lat, max_lon, max_lat = st["bbox"]
            if (min_lon - 0.008) <= bus["lon"] <= (max_lon + 0.008) and (min_lat - 0.008) <= bus["lat"] <= (max_lat + 0.008):
                has_intersection = True
                break
        if has_intersection:
            break

    if has_intersection:
        return buses

    now_ts = int(time.time())
    probes = [{**p, "timestamp": now_ts} for p in SIMULATION_CORRIDOR_PROBES]
    return buses + probes


async def fetch_live_rapid_penang(force_refresh: bool = False) -> list[dict[str, Any]]:
    """Fetches live Rapid Penang GTFS-RT positions from data.gov.my with short TTL cache & fallback."""
    now = time.time()
    if not force_refresh and _bus_cache["buses"] and (now - _bus_cache["timestamp"]) < CACHE_TTL_SECONDS:
        return _ensure_corridor_coverage_for_simulation(list(_bus_cache["buses"]))

    buses: list[dict[str, Any]] = []
    source = "penang_fallback_fleet"

    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
            resp = await client.get(GTFS_RT_URL)
            resp.raise_for_status()
            parsed = _parse_gtfs_rt_protobuf(resp.content)
            if parsed:
                buses = parsed
                source = "gtfs_rt_live"
    except Exception:
        # Graceful fallback keeps stage demo responsive if data.gov.my is slow or unreachable
        pass

    if not buses:
        now_ts = int(now)
        buses = [{**bus, "timestamp": now_ts} for bus in FALLBACK_PENANG_FLEET]
        source = "penang_fallback_fleet"

    _bus_cache["timestamp"] = now
    _bus_cache["buses"] = buses
    _bus_cache["source"] = source

    return _ensure_corridor_coverage_for_simulation(list(buses))


def get_fleet_source() -> str:
    return str(_bus_cache.get("source", "penang_fallback_fleet"))
