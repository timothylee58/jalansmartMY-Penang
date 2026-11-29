"use client";

import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { Droplets, Navigation, Radio } from "lucide-react";
import type { DetourMapUpdate, FusionPayload } from "@/types/telemetry";

interface PenangTelemetryMapProps {
  fusion: FusionPayload | null;
  detour: DetourMapUpdate | null;
}

const PENANG_CENTER: [number, number] = [100.3145, 5.4078];
const EMPTY_FC = { type: "FeatureCollection" as const, features: [] };

const DARK_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  sources: {
    carto_dark: {
      type: "raster",
      tiles: [
        "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png",
        "https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png",
        "https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png",
      ],
      tileSize: 256,
      attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
    },
  },
  layers: [
    {
      id: "carto-dark-base",
      type: "raster",
      source: "carto_dark",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

export default function PenangTelemetryMap({ fusion, detour }: PenangTelemetryMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_RASTER_STYLE,
      center: PENANG_CENTER,
      zoom: 13.1,
      pitch: 12,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    map.on("load", () => {
      loadedRef.current = true;

      // 1. JPS Hydrological Flood Zones
      map.addSource("flood-zones", {
        type: "geojson",
        data: EMPTY_FC,
      });

      map.addLayer({
        id: "flood-zones-fill",
        type: "fill",
        source: "flood-zones",
        paint: {
          "fill-color": [
            "match",
            ["get", "status"],
            "DANGER",
            "#ef4444",
            "WARNING",
            "#f59e0b",
            "#10b981",
          ],
          "fill-opacity": [
            "match",
            ["get", "status"],
            "DANGER",
            0.34,
            "WARNING",
            0.24,
            0.09,
          ],
        },
      });

      map.addLayer({
        id: "flood-zones-outline",
        type: "line",
        source: "flood-zones",
        paint: {
          "line-color": [
            "match",
            ["get", "status"],
            "DANGER",
            "#f87171",
            "WARNING",
            "#fbbf24",
            "#34d399",
          ],
          "line-width": [
            "match",
            ["get", "status"],
            "DANGER",
            2.5,
            "WARNING",
            2,
            1.2,
          ],
          "line-dasharray": [2, 1.5],
        },
      });

      // 2. OSRM Flood-Safe Bypass Polyline
      map.addSource("detour-route", {
        type: "geojson",
        data: EMPTY_FC,
      });

      map.addLayer({
        id: "detour-route-glow",
        type: "line",
        source: "detour-route",
        layout: {
          "line-join": "round",
          "line-cap": "round",
        },
        paint: {
          "line-color": "#10b981",
          "line-width": 10,
          "line-opacity": 0.25,
        },
      });

      map.addLayer({
        id: "detour-route-line",
        type: "line",
        source: "detour-route",
        layout: {
          "line-join": "round",
          "line-cap": "round",
        },
        paint: {
          "line-color": "#34d399",
          "line-width": 4.2,
          "line-opacity": 0.96,
        },
      });

      // 3. Rapid Penang GTFS-RT Buses
      map.addSource("rapid-buses", {
        type: "geojson",
        data: EMPTY_FC,
      });

      map.addLayer({
        id: "buses-impact-halo",
        type: "circle",
        source: "rapid-buses",
        filter: ["==", ["get", "is_impacted"], true],
        paint: {
          "circle-radius": 18,
          "circle-color": [
            "match",
            ["get", "impact_status"],
            "STRANDED_DANGER",
            "#ef4444",
            "#f59e0b",
          ],
          "circle-opacity": 0.28,
          "circle-stroke-width": 1.5,
          "circle-stroke-color": [
            "match",
            ["get", "impact_status"],
            "STRANDED_DANGER",
            "#fca5a5",
            "#fde68a",
          ],
        },
      });

      map.addLayer({
        id: "buses-circle",
        type: "circle",
        source: "rapid-buses",
        paint: {
          "circle-radius": 11,
          "circle-color": [
            "match",
            ["get", "impact_status"],
            "STRANDED_DANGER",
            "#dc2626",
            "WARNING_PROXIMITY",
            "#d97706",
            "#0ea5e9",
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#0f172a",
        },
      });

      map.addLayer({
        id: "buses-label",
        type: "symbol",
        source: "rapid-buses",
        layout: {
          "text-field": ["get", "route_id"],
          "text-size": 10,
          "text-font": ["Open Sans Bold"],
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": "#ffffff",
        },
      });

      // Interactive bus click popup
      map.on("click", "buses-circle", (e) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const props = feat.properties ?? {};
        const coords = feat.geometry.coordinates as [number, number];
        const statusColor =
          props.impact_status === "STRANDED_DANGER"
            ? "#f87171"
            : props.impact_status === "WARNING_PROXIMITY"
              ? "#fbbf24"
              : "#38bdf8";

        new maplibregl.Popup({ offset: 14 })
          .setLngLat(coords)
          .setHTML(`
            <div style="font-size:12px;line-height:1.45;min-width:190px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                <strong style="font-size:13px;color:#fff;">Rapid Penang ${props.route_id ?? ""}</strong>
                <span style="font-size:10px;font-weight:700;color:${statusColor};">${props.impact_status ?? "CLEAR"}</span>
              </div>
              <div style="color:#cbd5e1;">Vehicle: <code style="color:#f8fafc;">${props.vehicle_id ?? ""}</code></div>
              <div style="color:#94a3b8;">Speed: ${props.speed_kmh ?? 0} km/h</div>
              ${
                props.hazard_zone
                  ? `<div style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(148,163,184,0.2);color:#fca5a5;">
                      Hazard: ${props.hazard_zone}<br/>
                      Est. Delay: <strong>+${props.estimated_delay_mins} mins</strong>
                    </div>`
                  : ""
              }
            </div>
          `)
          .addTo(map);
      });

      map.on("mouseenter", "buses-circle", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "buses-circle", () => {
        map.getCanvas().style.cursor = "";
      });
    });

    mapRef.current = map;
    return () => {
      loadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync Feature 1 telemetry sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !fusion) return;

    const floodSrc = map.getSource("flood-zones") as maplibregl.GeoJSONSource | undefined;
    const busSrc = map.getSource("rapid-buses") as maplibregl.GeoJSONSource | undefined;

    floodSrc?.setData(fusion.flood_zones_geojson as unknown as GeoJSON.GeoJSON);
    busSrc?.setData(fusion.buses_geojson as unknown as GeoJSON.GeoJSON);
  }, [fusion]);

  // Sync Feature 2 OSRM detour polyline
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;

    const detourSrc = map.getSource("detour-route") as maplibregl.GeoJSONSource | undefined;
    if (!detourSrc) return;

    if (detour?.detour_geojson) {
      detourSrc.setData({
        type: "FeatureCollection",
        features: [detour.detour_geojson],
      } as unknown as GeoJSON.GeoJSON);

      const coords = detour.detour_geojson.geometry.coordinates;
      if (coords.length >= 2) {
        const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
        for (const c of coords) {
          bounds.extend(c);
        }
        map.fitBounds(bounds, { padding: 72, maxZoom: 14.2, duration: 700 });
      }
    } else {
      detourSrc.setData(EMPTY_FC);
    }
  }, [detour]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-xl border border-slate-800/90 bg-slate-950">
      <div ref={containerRef} className="h-full w-full min-h-[460px]" />

      {/* Top-Left Legend & Active Bypass Pill */}
      <div className="pointer-events-none absolute left-3 top-3 flex max-w-[calc(100%-64px)] flex-col gap-2">
        <div className="pointer-events-auto inline-flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/88 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
            Bus Clear
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            Warning Proximity
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-red-500/40" />
            Stranded / Flooded
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1 w-4 rounded bg-emerald-400" />
            OSRM Safe Bypass
          </span>
        </div>

        {detour && (
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/85 px-3 py-2 text-xs text-emerald-100 shadow-lg backdrop-blur">
            <Navigation className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="min-w-0">
              <div className="font-semibold text-emerald-200">
                Active Detour: {detour.bypass_corridor || detour.detour_geojson.properties.corridor}
              </div>
              <div className="text-[11px] text-emerald-300/85">
                {detour.detour_distance_km ?? detour.detour_geojson.properties.distance_km} km • +
                {detour.added_travel_time_mins ?? detour.detour_geojson.properties.added_minutes}{" "}
                mins •{" "}
                {detour.routing_source === "osrm_live_road_snapped"
                  ? "OSRM Road-Snapped"
                  : "Deterministic Safe Corridor"}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Left JPS Hydrological Telemetry HUD */}
      {fusion && (
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2">
          <div className="pointer-events-auto grid grid-cols-1 gap-2 sm:grid-cols-2">
            {fusion.stations.map((st) => {
              const pct = Math.min(100, Math.round((st.water_level_m / (st.danger_threshold_m + 0.4)) * 100));
              const badgeClass =
                st.status === "DANGER"
                  ? "border-red-500/40 bg-red-500/15 text-red-300"
                  : st.status === "WARNING"
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
              const barColor =
                st.status === "DANGER"
                  ? "bg-red-500"
                  : st.status === "WARNING"
                    ? "bg-amber-400"
                    : "bg-emerald-400";

              return (
                <div
                  key={st.station_key}
                  className="w-60 rounded-lg border border-slate-800/95 bg-slate-950/90 p-2.5 shadow-lg backdrop-blur"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                      <Droplets className="h-3.5 w-3.5 text-sky-400" />
                      <span className="truncate">{st.station_key}</span>
                    </div>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${badgeClass}`}>
                      {st.status}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">{st.name}</div>

                  <div className="mt-2 flex items-baseline justify-between text-[11px]">
                    <span className="font-mono font-semibold text-slate-100">
                      {st.water_level_m.toFixed(2)}m{" "}
                      <span className="font-normal text-slate-400">/ {st.danger_threshold_m.toFixed(2)}m</span>
                    </span>
                    <span className="font-mono text-sky-300">{st.rainfall_mm_hr.toFixed(1)} mm/hr</span>
                  </div>

                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div className={`h-full transition-all duration-300 ${barColor}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pointer-events-auto hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/88 px-2.5 py-1.5 text-[11px] text-slate-400 backdrop-blur xl:inline-flex">
            <Radio className="h-3.5 w-3.5 text-sky-400" />
            <span>
              Feed:{" "}
              <strong className="text-slate-200">
                {fusion.fleet_source === "gtfs_rt_live" ? "data.gov.my GTFS-RT" : "Penang Corridor Fleet"}
              </strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
