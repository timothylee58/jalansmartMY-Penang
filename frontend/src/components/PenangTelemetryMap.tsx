"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bike,
  Box,
  Droplets,
  Navigation,
  Radio,
  X,
} from "lucide-react";
import type { DetourMapUpdate, FusionPayload } from "@/types/telemetry";

interface PenangTelemetryMapProps {
  fusion: FusionPayload | null;
  detour: DetourMapUpdate | null;
}

const GEORGE_TOWN_CENTER: [number, number] = [100.324, 5.411];
const EMPTY_FC = { type: "FeatureCollection" as const, features: [] };

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;
// Keyless OpenFreeMap dark vector tiles (supports 3D OSM building extrusions out of the box),
// or MapTiler dataviz-dark when NEXT_PUBLIC_MAPTILER_KEY is configured.
const VECTOR_MAP_STYLE = MAPTILER_KEY
  ? `https://api.maptiler.com/maps/dataviz-dark/style.json?key=${MAPTILER_KEY}`
  : "https://tiles.openfreemap.org/styles/dark";

export default function PenangTelemetryMap({ fusion, detour }: PenangTelemetryMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef(false);
  const [is3D, setIs3D] = useState(true);
  const [dismissedPopup, setDismissedPopup] = useState(false);

  // Re-open the spring dispatch card whenever a fresh detour arrives
  useEffect(() => {
    if (detour) setDismissedPopup(false);
  }, [detour]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: VECTOR_MAP_STYLE,
      center: GEORGE_TOWN_CENTER,
      zoom: 14.4,
      pitch: 60,
      bearing: -20,
      canvasContextAttributes: { antialias: true },
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "top-right");

    map.on("load", () => {
      loadedRef.current = true;

      // 1. Inject 3D George Town Buildings Layer (Komtar & heritage shophouses)
      const style = map.getStyle();
      const sources = style?.sources ?? {};
      const buildingSource = sources["v3"]
        ? "v3"
        : sources["openmaptiles"]
          ? "openmaptiles"
          : Object.keys(sources).find((k) => sources[k]?.type === "vector");

      const firstLabelLayerId = style?.layers?.find(
        (l) => l.type === "symbol" && l.layout && "text-field" in l.layout
      )?.id;

      if (buildingSource && !map.getLayer("3d-buildings")) {
        try {
          map.addLayer(
            {
              id: "3d-buildings",
              source: buildingSource,
              "source-layer": "building",
              filter: ["!=", ["get", "hide_3d"], true],
              type: "fill-extrusion",
              minzoom: 13,
              paint: {
                "fill-extrusion-color": [
                  "interpolate",
                  ["linear"],
                  ["coalesce", ["get", "render_height"], 12],
                  0,
                  "#1e293b",
                  50,
                  "#38bdf8",
                  150,
                  "#818cf8",
                ],
                "fill-extrusion-height": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  13,
                  0,
                  14.2,
                  ["coalesce", ["get", "render_height"], 12],
                ],
                "fill-extrusion-base": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  13,
                  0,
                  14.2,
                  ["coalesce", ["get", "render_min_height"], 0],
                ],
                "fill-extrusion-opacity": 0.78,
              },
            },
            firstLabelLayerId
          );
        } catch {
          // Graceful skip if style source does not expose a building vector layer
        }
      }

      // 2. JPS Hydrological Flood Zones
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
            0.38,
            "WARNING",
            0.25,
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
            2.8,
            "WARNING",
            2,
            1.2,
          ],
          "line-dasharray": [2, 1.5],
        },
      });

      // 3A. OSRM Heavy Vehicle Bypass (Rapid Penang Wide Arterials — Emerald)
      map.addSource("detour-route", {
        type: "geojson",
        data: EMPTY_FC,
      });

      map.addLayer({
        id: "detour-route-glow",
        type: "line",
        source: "detour-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#10b981", "line-width": 11, "line-opacity": 0.28 },
      });

      map.addLayer({
        id: "detour-route-line",
        type: "line",
        source: "detour-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#34d399", "line-width": 4.4, "line-opacity": 0.96 },
      });

      // 3B. OSRM Agile Bypass (Grab / Foodpanda Secondary Streets — Neon Cyan Dashed)
      map.addSource("agile-detour-route", {
        type: "geojson",
        data: EMPTY_FC,
      });

      map.addLayer({
        id: "agile-detour-route-line",
        type: "line",
        source: "agile-detour-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#38bdf8",
          "line-width": 3.2,
          "line-dasharray": [2, 1.4],
          "line-opacity": 0.92,
        },
      });

      // 4. Rapid Penang GTFS-RT Buses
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
          "circle-opacity": 0.3,
          "circle-stroke-width": 1.6,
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
          "text-allow-overlap": true,
        },
        paint: { "text-color": "#ffffff" },
      });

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

  const toggle3DView = () => {
    const map = mapRef.current;
    if (!map) return;
    const next = !is3D;
    setIs3D(next);
    map.easeTo({
      pitch: next ? 60 : 0,
      bearing: next ? -20 : 0,
      zoom: next ? 14.4 : 13.1,
      duration: 650,
    });
  };

  // Sync Feature 1 telemetry sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !fusion) return;

    const floodSrc = map.getSource("flood-zones") as maplibregl.GeoJSONSource | undefined;
    const busSrc = map.getSource("rapid-buses") as maplibregl.GeoJSONSource | undefined;

    floodSrc?.setData(fusion.flood_zones_geojson as unknown as GeoJSON.GeoJSON);
    busSrc?.setData(fusion.buses_geojson as unknown as GeoJSON.GeoJSON);
  }, [fusion]);

  // Sync Feature 2 dual OSRM detour polylines (heavy bus + agile rider)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;

    const detourSrc = map.getSource("detour-route") as maplibregl.GeoJSONSource | undefined;
    const agileSrc = map.getSource("agile-detour-route") as maplibregl.GeoJSONSource | undefined;

    if (detour?.detour_geojson) {
      detourSrc?.setData({
        type: "FeatureCollection",
        features: [detour.detour_geojson],
      } as unknown as GeoJSON.GeoJSON);

      if (detour.agile_detour_geojson) {
        agileSrc?.setData({
          type: "FeatureCollection",
          features: [detour.agile_detour_geojson],
        } as unknown as GeoJSON.GeoJSON);
      } else {
        agileSrc?.setData(EMPTY_FC);
      }

      const coords = detour.detour_geojson.geometry.coordinates;
      if (coords.length >= 2) {
        const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
        for (const c of coords) {
          bounds.extend(c);
        }
        map.fitBounds(bounds, {
          padding: 80,
          maxZoom: 14.6,
          pitch: is3D ? 55 : 0,
          bearing: is3D ? -20 : 0,
          duration: 750,
        });
      }
    } else {
      detourSrc?.setData(EMPTY_FC);
      agileSrc?.setData(EMPTY_FC);
    }
  }, [detour, is3D]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-xl border border-slate-800/90 bg-slate-950">
      <div ref={containerRef} className="h-full w-full min-h-[480px]" />

      {/* Top-Left Legend, 3D Toggle & Active Dual-Bypass Pill */}
      <div className="pointer-events-none absolute left-3 top-3 flex max-w-[calc(100%-64px)] flex-col gap-2">
        <div className="pointer-events-auto inline-flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/88 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
            Bus Clear
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-red-500/40" />
            Stranded
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1 w-4 rounded bg-emerald-400" />
            Bus Bypass (Wide)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1 w-4 rounded border-b-2 border-dashed border-sky-400" />
            Rider Bypass (Agile)
          </span>
          <button
            type="button"
            onClick={toggle3DView}
            className={`ml-1 inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold transition ${
              is3D
                ? "border-indigo-500/50 bg-indigo-500/20 text-indigo-200"
                : "border-slate-700 bg-slate-900 text-slate-300"
            }`}
          >
            <Box className="h-3 w-3" />
            {is3D ? "3D 60°" : "2D Map"}
          </button>
        </div>

        {detour && (
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/85 px-3 py-2 text-xs text-emerald-100 shadow-lg backdrop-blur">
            <Navigation className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="min-w-0">
              <div className="font-semibold text-emerald-200">
                Bus Bypass: {detour.bypass_corridor || detour.detour_geojson.properties.corridor}
              </div>
              <div className="text-[11px] text-emerald-300/85">
                {detour.detour_distance_km ?? detour.detour_geojson.properties.distance_km} km • +
                {detour.added_travel_time_mins ?? detour.detour_geojson.properties.added_minutes}{" "}
                mins •{" "}
                {detour.routing_source === "osrm_live_road_snapped"
                  ? "OSRM Road-Snapped"
                  : "Deterministic Safe Corridor"}
                {detour.agile_bypass ? ` | Riders: ${detour.agile_bypass.corridor}` : ""}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Spring Pop-Up Trilingual Neon Telemetry Dispatch Advisory Card */}
      <AnimatePresence>
        {detour && !dismissedPopup && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ type: "spring", stiffness: 300, damping: 25 }}
            className="absolute bottom-3 right-3 z-20 max-w-md rounded-r-xl border-y border-r border-l-4 border-slate-700 border-l-red-500 bg-slate-950/92 p-4 shadow-[0_10px_40px_rgba(220,38,38,0.24)] backdrop-blur-xl"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wide text-red-400">
                <AlertTriangle className="h-4 w-4 animate-pulse" />
                AUTONOMOUS TRILINGUAL DISPATCH
              </div>
              <button
                type="button"
                onClick={() => setDismissedPopup(true)}
                aria-label="Dismiss advisory overlay"
                className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-slate-100">{detour.advisory_en}</p>

            <p className="mt-2 border-t border-red-900/50 pt-2 text-[11px] italic leading-relaxed text-red-200/80">
              {detour.advisory_bm}
            </p>

            {detour.advisory_zh && (
              <p className="mt-2 border-t border-sky-900/50 pt-2 text-[11px] leading-relaxed text-sky-200/90">
                {detour.advisory_zh}
              </p>
            )}

            {detour.multi_modal_handoff?.triggered && (
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-indigo-500/40 bg-indigo-950/45 px-2.5 py-2 text-[11px] text-indigo-200">
                <Bike className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
                <div>
                  <div className="font-semibold text-indigo-100">
                    Multi-Modal LinkBike Handoff (&gt;20m Delay)
                  </div>
                  <div className="text-indigo-200/85">{detour.multi_modal_handoff.instruction}</div>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom-Left JPS Hydrological Telemetry HUD */}
      {fusion && (
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col items-start gap-2">
          <div className="pointer-events-auto grid grid-cols-1 gap-2 sm:grid-cols-2">
            {fusion.stations.map((st) => {
              const pct = Math.min(
                100,
                Math.round((st.water_level_m / (st.danger_threshold_m + 0.4)) * 100)
              );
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
                  className="w-56 rounded-lg border border-slate-800/95 bg-slate-950/90 p-2.5 shadow-lg backdrop-blur"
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
                      <span className="font-normal text-slate-400">
                        / {st.danger_threshold_m.toFixed(2)}m
                      </span>
                    </span>
                    <span className="font-mono text-sky-300">{st.rainfall_mm_hr.toFixed(1)} mm/hr</span>
                  </div>

                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pointer-events-auto hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/88 px-2.5 py-1 text-[10px] text-slate-400 backdrop-blur sm:inline-flex">
            <Radio className="h-3 w-3 text-sky-400" />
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
