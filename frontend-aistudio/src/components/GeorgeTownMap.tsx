import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  AltitudeMode,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Map3D,
  MapMode,
  Marker3D,
  Popover,
  useMap3D,
  type Map3DRef,
} from '@vis.gl/react-google-maps/3d';
import type * as GeoJSON from 'geojson';
import {
  AlertTriangle,
  Compass,
  Droplets,
  Globe2,
  Layers,
  LocateFixed,
  Map as MapIcon,
} from 'lucide-react';
import type { BusVehicle, HydrologyStation } from '../types/telemetry.ts';
import {
  computeFloodIntensity,
  DETOUR_FOCUS_CENTER,
  extractPolygonRing,
  GEORGE_TOWN_CENTER,
  getBusRegion,
  isBusMoving,
  PENANG_ISLAND_CENTER,
  PENANG_STATE_CENTER,
  SEBERANG_PERAI_CENTER,
} from '../utils/telemetry.ts';

const GOOGLE_MAPS_API_KEY: string =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

export type CameraPresetKey = 'georgetown' | 'penang_state' | 'island' | 'mainland';

interface CameraPreset {
  key: CameraPresetKey;
  label: string;
  center: { lat: number; lng: number; altitude: number };
  range: number;
  tilt: number;
  heading: number;
  zoom2d: number;
}

const CAMERA_PRESETS: Record<CameraPresetKey, CameraPreset> = {
  georgetown: {
    key: 'georgetown',
    label: 'George Town 3D',
    center: { lat: GEORGE_TOWN_CENTER[1], lng: GEORGE_TOWN_CENTER[0], altitude: 28 },
    range: 3300,
    tilt: 58,
    heading: -14,
    zoom2d: 14,
  },
  penang_state: {
    key: 'penang_state',
    label: 'Penang State',
    center: { lat: PENANG_STATE_CENTER[1], lng: PENANG_STATE_CENTER[0], altitude: 60 },
    range: 36500,
    tilt: 46,
    heading: -6,
    zoom2d: 11,
  },
  island: {
    key: 'island',
    label: 'Penang Island',
    center: { lat: PENANG_ISLAND_CENTER[1], lng: PENANG_ISLAND_CENTER[0], altitude: 40 },
    range: 19500,
    tilt: 50,
    heading: -10,
    zoom2d: 12,
  },
  mainland: {
    key: 'mainland',
    label: 'Seberang Perai',
    center: { lat: SEBERANG_PERAI_CENTER[1], lng: SEBERANG_PERAI_CENTER[0], altitude: 40 },
    range: 20500,
    tilt: 50,
    heading: -4,
    zoom2d: 12,
  },
};

export interface MapFocusTarget {
  lon: number;
  lat: number;
  zoom?: number;
  range?: number;
  tilt?: number;
  heading?: number;
  preset?: CameraPresetKey;
  seq: number;
}

interface GeorgeTownMapProps {
  buses: BusVehicle[];
  stations: HydrologyStation[];
  impactedBusIds: string[];
  detourGeoJson: GeoJSON.Feature<GeoJSON.LineString> | null;
  focusTarget: MapFocusTarget | null;
  selectedVehicleId: string | null;
  activePreset?: CameraPresetKey;
  onPresetChange?: (preset: CameraPresetKey) => void;
  onSelectBus: (bus: BusVehicle) => void;
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) {
    return hex;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0.05, Math.min(1, alpha)).toFixed(2)})`;
}

function supportsWebGL2(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function getStationPolygonColors(
  station: HydrologyStation,
  showFloodIntensity: boolean,
): { fillHex: string; strokeHex: string; fillOpacity: number; extrudeMeters: number } {
  const intensity = computeFloodIntensity(station.water_level_m, station.danger_threshold_m);

  if (showFloodIntensity) {
    const extrudeMeters =
      station.status === 'DANGER'
        ? 85
        : station.status === 'WARNING'
          ? 48
          : Math.max(18, Math.round(intensity.normalized * 42));
    return {
      fillHex: intensity.color,
      strokeHex:
        station.status === 'DANGER'
          ? '#fca5a5'
          : station.status === 'WARNING'
            ? '#fcd34d'
            : '#6ee7b7',
      fillOpacity: Math.min(0.62, Math.max(0.24, intensity.fillOpacity + 0.08)),
      extrudeMeters,
    };
  }

  if (station.status === 'DANGER') {
    return { fillHex: '#ef4444', strokeHex: '#f87171', fillOpacity: 0.42, extrudeMeters: 75 };
  }
  if (station.status === 'WARNING') {
    return { fillHex: '#f59e0b', strokeHex: '#fbbf24', fillOpacity: 0.3, extrudeMeters: 42 };
  }
  return { fillHex: '#10b981', strokeHex: '#34d399', fillOpacity: 0.14, extrudeMeters: 16 };
}

/**
 * Imperatively mounts Google Maps 3D flood polygons (Polygon3DElement)
 * and the green OSRM detour polyline (Polyline3DElement) onto the active Map3DElement.
 */
function Map3DOperationalLayers({
  stations,
  showFloodIntensity,
  detourGeoJson,
}: {
  stations: HydrologyStation[];
  showFloodIntensity: boolean;
  detourGeoJson: GeoJSON.Feature<GeoJSON.LineString> | null;
}) {
  const map3d = useMap3D();
  const maps3dLib = useMapsLibrary('maps3d');

  // Attach attribution ID to the underlying gmp-map-3d element for compliance
  useEffect(() => {
    if (!map3d) return;
    map3d.setAttribute('internal-usage-attribution-ids', GMP_ATTRIBUTION_IDS.join(' '));
  }, [map3d]);

  // 3D Flood Zone Extruded Polygons
  useEffect(() => {
    if (!map3d || !maps3dLib) {
      return;
    }

    const createdPolygons: google.maps.maps3d.Polygon3DElement[] = [];

    for (const station of stations) {
      const ring = extractPolygonRing(station);
      if (ring.length < 3) {
        continue;
      }

      const { fillHex, strokeHex, fillOpacity, extrudeMeters } = getStationPolygonColors(
        station,
        showFloodIntensity,
      );

      const path: google.maps.LatLngAltitudeLiteral[] = ring.map(([lng, lat]) => ({
        lat,
        lng,
        altitude: extrudeMeters,
      }));

      const polygon = new maps3dLib.Polygon3DElement({
        path,
        altitudeMode: 'RELATIVE_TO_GROUND',
        extruded: true,
        drawsOccludedSegments: true,
        fillColor: hexWithAlpha(fillHex, fillOpacity),
        strokeColor: strokeHex,
        strokeWidth: 3,
      });

      map3d.append(polygon);
      createdPolygons.push(polygon);
    }

    return () => {
      for (const poly of createdPolygons) {
        poly.remove();
      }
    };
  }, [map3d, maps3dLib, stations, showFloodIntensity]);

  // 3D Safe Detour Polyline (#22c55e)
  useEffect(() => {
    if (!map3d || !maps3dLib || !detourGeoJson) {
      return;
    }

    const coords = detourGeoJson?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      return;
    }

    const path: google.maps.LatLngAltitudeLiteral[] = coords.map(([lng, lat]) => ({
      lat,
      lng,
      altitude: 22,
    }));

    const polyline = new maps3dLib.Polyline3DElement({
      path,
      altitudeMode: 'RELATIVE_TO_GROUND',
      extruded: true,
      drawsOccludedSegments: true,
      strokeColor: '#22c55e',
      strokeWidth: 8,
      outerColor: '#052e16',
      outerWidth: 0.35,
    } as google.maps.maps3d.Polyline3DElementOptions);

    map3d.append(polyline);
    return () => {
      polyline.remove();
    };
  }, [map3d, maps3dLib, detourGeoJson]);

  return null;
}

/**
 * Imperatively mounts 2D/Tilted Google Maps polygons & detour polyline in Hybrid fallback mode.
 */
function Map2DOperationalLayers({
  stations,
  showFloodIntensity,
  detourGeoJson,
  focusTarget,
}: {
  stations: HydrologyStation[];
  showFloodIntensity: boolean;
  detourGeoJson: GeoJSON.Feature<GeoJSON.LineString> | null;
  focusTarget: MapFocusTarget | null;
}) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');

  useEffect(() => {
    if (!map || !mapsLib) {
      return;
    }

    const polygons: google.maps.Polygon[] = [];
    for (const station of stations) {
      const ring = extractPolygonRing(station);
      if (ring.length < 3) {
        continue;
      }
      const { fillHex, strokeHex, fillOpacity } = getStationPolygonColors(
        station,
        showFloodIntensity,
      );
      const poly = new mapsLib.Polygon({
        paths: ring.map(([lng, lat]) => ({ lat, lng })),
        fillColor: fillHex,
        fillOpacity,
        strokeColor: strokeHex,
        strokeOpacity: 0.95,
        strokeWeight: 2,
        map,
      });
      polygons.push(poly);
    }

    return () => {
      for (const poly of polygons) {
        poly.setMap(null);
      }
    };
  }, [map, mapsLib, stations, showFloodIntensity]);

  useEffect(() => {
    if (!map || !mapsLib || !detourGeoJson) {
      return;
    }

    const coords = detourGeoJson?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      return;
    }
    const path = coords.map(([lng, lat]) => ({ lat, lng }));
    const casing = new mapsLib.Polyline({
      path,
      strokeColor: '#052e16',
      strokeOpacity: 0.85,
      strokeWeight: 9,
      map,
    });
    const line = new mapsLib.Polyline({
      path,
      strokeColor: '#22c55e',
      strokeOpacity: 0.98,
      strokeWeight: 5,
      map,
    });

    map.panTo({ lat: DETOUR_FOCUS_CENTER[1], lng: DETOUR_FOCUS_CENTER[0] });
    map.setZoom(14);

    return () => {
      casing.setMap(null);
      line.setMap(null);
    };
  }, [map, mapsLib, detourGeoJson]);

  useEffect(() => {
    if (!map || !focusTarget) {
      return;
    }
    if (focusTarget.preset) {
      const p = CAMERA_PRESETS[focusTarget.preset];
      map.panTo({ lat: p.center.lat, lng: p.center.lng });
      map.setZoom(p.zoom2d);
      return;
    }
    map.panTo({ lat: focusTarget.lat, lng: focusTarget.lon });
    map.setZoom(Math.round(focusTarget.zoom ?? 14));
  }, [map, focusTarget]);

  return null;
}

export function GeorgeTownMap({
  buses,
  stations,
  impactedBusIds,
  detourGeoJson,
  focusTarget,
  selectedVehicleId,
  activePreset: controlledPreset,
  onPresetChange,
  onSelectBus,
}: GeorgeTownMapProps) {
  const map3dRef = useRef<Map3DRef | null>(null);
  const [showFloodIntensity, setShowFloodIntensity] = useState(true);
  const [internalPreset, setInternalPreset] = useState<CameraPresetKey>('georgetown');
  const activePreset = controlledPreset ?? internalPreset;
  const setActivePreset = useCallback(
    (next: CameraPresetKey) => {
      setInternalPreset(next);
      onPresetChange?.(next);
    },
    [onPresetChange],
  );
  const [renderEngine, setRenderEngine] = useState<'3d' | '2d'>(() =>
    supportsWebGL2() ? '3d' : '2d',
  );
  const [openBusId, setOpenBusId] = useState<string | null>(null);

  const impactedSet = useMemo(() => new Set(impactedBusIds), [impactedBusIds]);

  const selectedBus = useMemo(
    () => buses.find((b) => b.vehicle_id === (openBusId ?? selectedVehicleId)) ?? null,
    [buses, openBusId, selectedVehicleId],
  );

  useEffect(() => {
    if (selectedVehicleId) {
      setOpenBusId(selectedVehicleId);
    }
  }, [selectedVehicleId]);

  const flyTo3DCamera = useCallback(
    (camera: {
      center: { lat: number; lng: number; altitude: number };
      range: number;
      tilt: number;
      heading: number;
    }) => {
      const handle = map3dRef.current;
      if (!handle) {
        return;
      }
      try {
        handle.flyCameraTo({
          endCamera: camera,
          durationMillis: 950,
        });
      } catch {
        // Ignore if 3D map element is still initializing
      }
    },
    [],
  );

  // Smoothly fly 3D camera to George Town detour alignment when OSRM reroute activates
  useEffect(() => {
    if (!detourGeoJson || renderEngine !== '3d') {
      return;
    }
    setActivePreset('georgetown');
    flyTo3DCamera({
      center: { lat: DETOUR_FOCUS_CENTER[1], lng: DETOUR_FOCUS_CENTER[0], altitude: 25 },
      range: 2850,
      tilt: 58,
      heading: -16,
    });
  }, [detourGeoJson, renderEngine, flyTo3DCamera]);

  // Respond to external focusTarget (bus click, region filter, tool output buttons)
  useEffect(() => {
    if (!focusTarget) {
      return;
    }
    if (focusTarget.preset) {
      setActivePreset(focusTarget.preset);
      const preset = CAMERA_PRESETS[focusTarget.preset];
      if (renderEngine === '3d') {
        flyTo3DCamera({
          center: preset.center,
          range: preset.range,
          tilt: preset.tilt,
          heading: preset.heading,
        });
      }
      return;
    }

    if (renderEngine === '3d') {
      flyTo3DCamera({
        center: { lat: focusTarget.lat, lng: focusTarget.lon, altitude: 30 },
        range: focusTarget.range ?? 1900,
        tilt: focusTarget.tilt ?? 60,
        heading: focusTarget.heading ?? -12,
      });
    }
  }, [focusTarget, renderEngine, flyTo3DCamera]);

  const handleSelectPreset = (presetKey: CameraPresetKey) => {
    setActivePreset(presetKey);
    const preset = CAMERA_PRESETS[presetKey];
    if (renderEngine === '3d') {
      flyTo3DCamera({
        center: preset.center,
        range: preset.range,
        tilt: preset.tilt,
        heading: preset.heading,
      });
    }
  };

  const handleFocusStation = (station: HydrologyStation) => {
    const [minLon, minLat, maxLon, maxLat] = station.bbox;
    const centerLat = (minLat + maxLat) / 2;
    const centerLng = (minLon + maxLon) / 2;
    if (renderEngine === '3d') {
      flyTo3DCamera({
        center: { lat: centerLat, lng: centerLng, altitude: 30 },
        range: 2250,
        tilt: 58,
        heading: -12,
      });
    }
  };

  const sensorsPanel = (
    <div
      data-testid="jps-sensors-card"
      className="rounded-xl border border-slate-800/90 bg-slate-950/90 p-2.5 shadow-xl backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-1.5">
        <div className="flex items-center gap-1.5">
          <Droplets className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-slate-100">JPS Infobanjir Sensors</h3>
        </div>
        <span className="font-mono text-[10px] text-slate-400 tabular-nums">
          {stations.length} Active
        </span>
      </div>

      <div className="command-scroll mt-1.5 max-h-[168px] space-y-1.5 overflow-y-auto pr-0.5">
        {stations.map((station) => {
          const intensity = computeFloodIntensity(
            station.water_level_m,
            station.danger_threshold_m,
          );
          const statusTextClass =
            station.status === 'DANGER'
              ? 'text-red-400'
              : station.status === 'WARNING'
                ? 'text-amber-300'
                : 'text-emerald-400';

          return (
            <button
              key={station.station_key}
              type="button"
              onClick={() => handleFocusStation(station)}
              className="block w-full rounded-lg px-2 py-1 text-left transition-colors hover:bg-slate-800/60"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-semibold ${
                      station.region === 'mainland'
                        ? 'bg-sky-950/80 text-sky-300'
                        : 'bg-emerald-950/80 text-emerald-300'
                    }`}
                  >
                    {station.region === 'mainland' ? 'M' : 'I'}
                  </span>
                  <span
                    className="truncate text-[11px] font-medium text-slate-200"
                    title={station.name}
                  >
                    {station.name}
                  </span>
                </div>
                <span
                  className={`shrink-0 font-mono text-[11px] font-bold tabular-nums ${statusTextClass}`}
                >
                  {station.water_level_m.toFixed(2)}m {station.status}
                </span>
              </div>

              <div className="mt-1 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, intensity.percentage)}%`,
                      backgroundColor: intensity.color,
                    }}
                  />
                </div>
                <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                  /{station.danger_threshold_m.toFixed(1)}m · {station.rainfall_mm_hr.toFixed(0)}mm/h
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const initialPreset = CAMERA_PRESETS.georgetown;

  return (
    <div className="flex flex-1 flex-col gap-2.5 min-h-0">
      <div
        data-testid="georgetown-map-canvas"
        data-flood-intensity={showFloodIntensity ? 'on' : 'off'}
        data-map-engine={`google-maps-${renderEngine}`}
        className="relative flex-1 min-h-[340px] sm:min-h-[380px] overflow-hidden rounded-xl border border-slate-800/90 bg-[#09111f]"
      >
        {!GOOGLE_MAPS_API_KEY ? (
          <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
            <Globe2 className="h-8 w-8 text-amber-400" aria-hidden="true" />
            <h3 className="mt-2 text-sm font-semibold text-slate-100">
              Google Maps Platform API Key Required
            </h3>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-400">
              Configure <code className="font-mono text-sky-300">VITE_GOOGLE_MAPS_API_KEY</code> to
              stream Photorealistic 3D Tiles for Penang State &amp; George Town.
            </p>
          </div>
        ) : (
          <APIProvider
            apiKey={GOOGLE_MAPS_API_KEY}
            version="beta"
            libraries={['maps3d', 'marker']}
            language="en"
            region="MY"
          >
            {renderEngine === '3d' ? (
              <div className="h-full w-full">
                <Map3D
                  ref={map3dRef}
                  id="penang-3d-map"
                  mode={MapMode.HYBRID}
                  defaultCenter={initialPreset.center}
                  defaultRange={initialPreset.range}
                  defaultTilt={initialPreset.tilt}
                  defaultHeading={initialPreset.heading}
                  defaultRoll={0}
                  defaultUIHidden={false}
                  style={{ width: '100%', height: '100%' }}
                >
                  <Map3DOperationalLayers
                    stations={stations}
                    showFloodIntensity={showFloodIntensity}
                    detourGeoJson={detourGeoJson}
                  />

                  {buses.map((bus) => {
                    const impacted = impactedSet.has(bus.vehicle_id);
                    const selected = selectedVehicleId === bus.vehicle_id;
                    const moving = isBusMoving(bus);
                    const bg = impacted
                      ? '#dc2626'
                      : selected
                        ? '#10b981'
                        : moving
                          ? '#0f766e'
                          : '#d97706';
                    const border = impacted
                      ? '#fecaca'
                      : selected
                        ? '#a7f3d0'
                        : moving
                          ? '#5eead4'
                          : '#fde68a';

                    return (
                      <Marker3D
                        key={bus.vehicle_id}
                        position={{
                          lat: bus.lat,
                          lng: bus.lon,
                          altitude: impacted ? 58 : 34,
                        }}
                        altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
                        extruded
                        title={`${bus.vehicle_id} · Route ${bus.route} (${bus.speed_kmh} km/h)`}
                        onClick={() => {
                          setOpenBusId(bus.vehicle_id);
                          onSelectBus(bus);
                        }}
                      >
                        <Pin
                          background={bg}
                          borderColor={border}
                          glyphText={(bus.route || 'PG').slice(0, 5)}
                          glyphColor="#ffffff"
                          scale={impacted || selected ? 1.15 : 0.92}
                        />
                      </Marker3D>
                    );
                  })}

                  {selectedBus && openBusId === selectedBus.vehicle_id && (
                    <Popover
                      open
                      position={{
                        lat: selectedBus.lat,
                        lng: selectedBus.lon,
                        altitude: impactedSet.has(selectedBus.vehicle_id) ? 72 : 48,
                      }}
                      altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
                      onClose={() => setOpenBusId(null)}
                    >
                      <div className="min-w-[215px] rounded-lg bg-slate-950 p-2.5 text-xs text-slate-100">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="font-mono text-xs font-bold text-white">
                            {selectedBus.vehicle_id} · Rt {selectedBus.route}
                          </strong>
                          <span
                            className={`font-mono text-[10px] font-bold ${
                              isBusMoving(selectedBus) ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {isBusMoving(selectedBus) ? 'MOVING' : 'STOPPED'}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-300">{selectedBus.corridor}</p>
                        <div className="mt-1.5 flex items-center justify-between border-t border-slate-800 pt-1.5 font-mono text-[10.5px] text-slate-300">
                          <span>
                            {getBusRegion(selectedBus) === 'mainland' ? 'Mainland' : 'Island'} ·{' '}
                            {selectedBus.district ?? 'Penang'}
                          </span>
                          <span>
                            {selectedBus.speed_kmh} km/h · {selectedBus.bearing}°
                          </span>
                        </div>
                        {impactedSet.has(selectedBus.vehicle_id) && (
                          <div className="mt-1.5 flex items-center gap-1 rounded bg-red-600/25 px-2 py-1 text-[10.5px] font-semibold text-red-300">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            Flood zone risk — detour dispatched
                          </div>
                        )}
                      </div>
                    </Popover>
                  )}
                </Map3D>
              </div>
            ) : (
              <div className="h-full w-full">
                <GoogleMap
                  id="penang-2d-hybrid-map"
                  mapId="DEMO_MAP_ID"
                  defaultCenter={{
                    lat: CAMERA_PRESETS[activePreset].center.lat,
                    lng: CAMERA_PRESETS[activePreset].center.lng,
                  }}
                  defaultZoom={CAMERA_PRESETS[activePreset].zoom2d}
                  mapTypeId="hybrid"
                  tilt={45}
                  heading={CAMERA_PRESETS[activePreset].heading}
                  gestureHandling="greedy"
                  disableDefaultUI={false}
                  internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                  style={{ width: '100%', height: '100%' }}
                >
                  <Map2DOperationalLayers
                    stations={stations}
                    showFloodIntensity={showFloodIntensity}
                    detourGeoJson={detourGeoJson}
                    focusTarget={focusTarget}
                  />

                  {buses.map((bus) => {
                    const impacted = impactedSet.has(bus.vehicle_id);
                    const selected = selectedVehicleId === bus.vehicle_id;
                    const moving = isBusMoving(bus);

                    return (
                      <AdvancedMarker
                        key={bus.vehicle_id}
                        position={{ lat: bus.lat, lng: bus.lon }}
                        title={`${bus.vehicle_id} · Route ${bus.route}`}
                        onClick={() => {
                          setOpenBusId(bus.vehicle_id);
                          onSelectBus(bus);
                        }}
                      >
                        <div
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-xs font-bold shadow-lg ${
                            impacted
                              ? 'animate-pulse border-red-300 bg-red-600 text-white'
                              : selected
                                ? 'border-emerald-300 bg-emerald-600 text-white'
                                : moving
                                  ? 'border-emerald-400/80 bg-slate-950/90 text-emerald-200'
                                  : 'border-amber-400/80 bg-slate-950/90 text-amber-200'
                          }`}
                        >
                          {bus.route}
                        </div>
                      </AdvancedMarker>
                    );
                  })}

                  {selectedBus && openBusId === selectedBus.vehicle_id && (
                    <InfoWindow
                      position={{ lat: selectedBus.lat, lng: selectedBus.lon }}
                      onCloseClick={() => setOpenBusId(null)}
                    >
                      <div className="min-w-[205px] space-y-1 text-xs text-slate-100">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="font-mono font-bold text-white">
                            {selectedBus.vehicle_id} · Rt {selectedBus.route}
                          </strong>
                          <span className="font-mono text-[10px] font-semibold text-emerald-300">
                            {selectedBus.speed_kmh} km/h
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300">{selectedBus.corridor}</p>
                        <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                          <span>{selectedBus.district ?? getBusRegion(selectedBus)}</span>
                          <span className="inline-flex items-center gap-0.5">
                            <Compass className="h-3 w-3" />
                            {selectedBus.bearing}°
                          </span>
                        </div>
                      </div>
                    </InfoWindow>
                  )}
                </GoogleMap>
              </div>
            )}
          </APIProvider>
        )}

        {/* Floating Top-Right Engine Switcher (3D Model vs 2D Hybrid) + Flood Intensity */}
        <div className="pointer-events-auto absolute right-3 top-3 z-10 flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <div
              role="group"
              aria-label="Google Maps Render Mode"
              className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-950/90 p-0.5 backdrop-blur-md"
            >
              <button
                type="button"
                onClick={() => setRenderEngine('3d')}
                aria-pressed={renderEngine === '3d'}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  renderEngine === '3d'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Globe2 className="h-3 w-3" aria-hidden="true" />
                3D Model
              </button>
              <button
                type="button"
                onClick={() => setRenderEngine('2d')}
                aria-pressed={renderEngine === '2d'}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  renderEngine === '2d'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <MapIcon className="h-3 w-3" aria-hidden="true" />
                2D Hybrid
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowFloodIntensity((prev) => !prev)}
              aria-pressed={showFloodIntensity}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold backdrop-blur-md transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                showFloodIntensity
                  ? 'border-emerald-500/50 bg-slate-900/90 text-emerald-300'
                  : 'border-slate-700 bg-slate-900/80 text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Flood Intensity: {showFloodIntensity ? 'On' : 'Off'}
            </button>

            <button
              type="button"
              onClick={() => handleSelectPreset('georgetown')}
              aria-label="Reset Google Maps 3D camera to George Town"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900/85 text-slate-300 backdrop-blur-md transition-colors hover:border-slate-600 hover:text-white"
            >
              <LocateFixed className="h-3.5 w-3.5" />
            </button>
          </div>

          {showFloodIntensity && (
            <div className="hidden rounded-lg border border-slate-800/90 bg-slate-950/88 px-2.5 py-1.5 backdrop-blur-md sm:block">
              <div className="flex items-center justify-between gap-3 text-[10px] font-medium text-slate-300">
                <span>Safe</span>
                <span>3D Flood Extrusion (Level / Threshold)</span>
                <span>Danger</span>
              </div>
              <div
                aria-hidden="true"
                className="mt-1 h-1.5 w-52 rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-red-500"
              />
            </div>
          )}
        </div>

        {/* Floating Bottom-Left JPS Infobanjir Sensors Overlay (Desktop / Tablet) */}
        <div className="pointer-events-auto absolute bottom-3 left-3 z-10 hidden w-[268px] sm:block">
          {sensorsPanel}
        </div>
      </div>

      {/* Stacked JPS Infobanjir Sensors Panel on Mobile (< sm) to avoid obstructing map */}
      <div className="sm:hidden">{sensorsPanel}</div>
    </div>
  );
}
