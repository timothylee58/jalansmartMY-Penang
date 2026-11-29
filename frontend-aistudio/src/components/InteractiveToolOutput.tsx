import { useState } from 'react';
import {
  AlertTriangle,
  Bus,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Crosshair,
  Droplets,
  Navigation,
  Route,
  SlidersHorizontal,
} from 'lucide-react';
import { computeFloodIntensity } from '../utils/telemetry.ts';

interface InteractiveToolOutputProps {
  tool: string;
  output: unknown;
  islandBusCount?: number;
  mainlandBusCount?: number;
  onFocusStation?: (stationKey: string) => void;
  onEditThresholds?: () => void;
  onFocusBusById?: (vehicleId: string) => void;
  onFocusDetour?: () => void;
  onCopyAlert?: () => Promise<boolean> | boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function InteractiveToolOutput({
  tool,
  output,
  islandBusCount,
  mainlandBusCount,
  onFocusStation,
  onEditThresholds,
  onFocusBusById,
  onFocusDetour,
  onCopyAlert,
}: InteractiveToolOutputProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [copiedAlert, setCopiedAlert] = useState(false);

  const data = asRecord(output);

  const handleCopy = async () => {
    if (!onCopyAlert) return;
    const ok = await onCopyAlert();
    if (ok) {
      setCopiedAlert(true);
      window.setTimeout(() => setCopiedAlert(false), 1800);
    }
  };

  if (showRaw) {
    return (
      <div className="mt-2 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] font-medium text-slate-400">Raw JSON Payload</span>
          <button
            type="button"
            onClick={() => setShowRaw(false)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 hover:border-emerald-500/50"
          >
            Interactive View
          </button>
        </div>
        <pre className="command-scroll max-h-40 overflow-auto rounded-md border border-slate-800/80 bg-slate-900/90 p-2 font-mono text-[10.5px] leading-relaxed text-slate-300">
          {JSON.stringify(output, null, 2)}
        </pre>
      </div>
    );
  }

  const rawToggle = (
    <button
      type="button"
      onClick={() => setShowRaw(true)}
      aria-label={`Inspect raw JSON for ${tool}`}
      className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200"
    >
      <Code2 className="h-3 w-3" aria-hidden="true" />
      JSON
    </button>
  );

  // [1] Hydrology Sentinel Agent — hydrology_sentinel_check()
  if (tool === 'hydrology_sentinel_check') {
    const rawStationsList = Array.isArray(data.stations)
      ? data.stations.map((s) => asRecord(s))
      : [];

    // Pick the highest-risk station if live Cloud Run returns stations[]
    const primaryStation =
      rawStationsList.length > 0
        ? [...rawStationsList].sort((a, b) => {
            const ra = Number(a.water_level_m ?? 0) / Math.max(0.1, Number(a.danger_threshold_m ?? 1));
            const rb = Number(b.water_level_m ?? 0) / Math.max(0.1, Number(b.danger_threshold_m ?? 1));
            return rb - ra;
          })[0]
        : null;

    const stationKey = String(
      data.critical_station ?? primaryStation?.station_key ?? 'SG_PINANG',
    );
    const waterLevelM = Number(data.water_level_m ?? primaryStation?.water_level_m ?? 0);
    const dangerThresholdM = Number(
      data.danger_threshold_m ?? primaryStation?.danger_threshold_m ?? 2.6,
    );
    const rainfallMmHr = Number(data.rainfall_mm_hr ?? primaryStation?.rainfall_mm_hr ?? 0);
    const status = String(
      data.status ?? data.overall_alert ?? primaryStation?.status ?? 'NORMAL',
    ).toUpperCase();
    const stationsChecked = Number(data.stations_checked ?? rawStationsList.length ?? 0);
    const islandStations = Number(data.island_stations ?? 0);
    const mainlandStations = Number(data.mainland_stations ?? 0);
    const rawRoads = Array.isArray(data.affected_roads)
      ? data.affected_roads
      : Array.isArray(primaryStation?.affected_roads)
        ? (primaryStation.affected_roads as unknown[])
        : [];
    const affectedRoads = rawRoads.map((r) => String(r)).filter(Boolean);

    const intensity = computeFloodIntensity(waterLevelM, dangerThresholdM);
    const statusBadgeClass =
      status === 'DANGER'
        ? 'border-red-500/40 bg-red-950/60 text-red-300'
        : status === 'WARNING'
          ? 'border-amber-500/40 bg-amber-950/60 text-amber-300'
          : 'border-emerald-500/40 bg-emerald-950/60 text-emerald-300';

    return (
      <div
        data-testid="interactive-tool-hydrology"
        className="mt-2 space-y-2.5 rounded-lg border border-slate-800/90 bg-slate-900/75 p-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Droplets className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
            <span className="truncate font-mono text-[11px] font-bold text-slate-100">
              {stationKey}
            </span>
            <span className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${statusBadgeClass}`}>
              {status}
            </span>
          </div>
          {rawToggle}
        </div>

        {/* Interactive Water Level vs Danger Threshold Bar */}
        <div>
          <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums">
            <span className="text-slate-300">
              Level <strong className="text-white">{waterLevelM.toFixed(2)}m</strong> /{' '}
              {dangerThresholdM.toFixed(2)}m
            </span>
            <span className="font-semibold" style={{ color: intensity.color }}>
              {intensity.percentage}% ({intensity.label})
            </span>
          </div>
          <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, intensity.percentage)}%`,
                backgroundColor: intensity.color,
              }}
            />
          </div>
        </div>

        {/* Compact KPI Grid */}
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded-md bg-slate-950/80 px-2 py-1.5">
            <div className="text-[9.5px] text-slate-400">Rainfall</div>
            <div className="font-mono text-[11px] font-bold text-sky-300 tabular-nums">
              {rainfallMmHr.toFixed(1)} mm/h
            </div>
          </div>
          <div className="rounded-md bg-slate-950/80 px-2 py-1.5">
            <div className="text-[9.5px] text-slate-400">Gauges</div>
            <div className="font-mono text-[11px] font-bold text-slate-100 tabular-nums">
              {stationsChecked}
            </div>
          </div>
          <div className="rounded-md bg-slate-950/80 px-2 py-1.5">
            <div className="text-[9.5px] text-slate-400">Coverage</div>
            <div className="font-mono text-[10.5px] font-semibold text-slate-200 tabular-nums">
              {islandStations > 0 && mainlandStations > 0
                ? `${islandStations}I · ${mainlandStations}M`
                : 'JPS Live'}
            </div>
          </div>
        </div>

        {/* If live backend returned multiple stations, list quick clickable gauge chips */}
        {rawStationsList.length > 1 && (
          <div className="space-y-1">
            {rawStationsList.map((st) => {
              const key = String(st.station_key ?? '');
              const lvl = Number(st.water_level_m ?? 0);
              const thr = Number(st.danger_threshold_m ?? 2.6);
              const stStatus = String(st.status ?? 'NORMAL').toUpperCase();
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onFocusStation?.(key)}
                  className="flex w-full items-center justify-between rounded-md border border-slate-800/80 bg-slate-950/60 px-2 py-1 text-[10.5px] transition-colors hover:border-sky-500/40"
                >
                  <span className="truncate font-mono text-slate-200">{key}</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      stStatus === 'DANGER'
                        ? 'text-red-400'
                        : stStatus === 'WARNING'
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                    }`}
                  >
                    {lvl.toFixed(2)}m / {thr.toFixed(2)}m
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {affectedRoads.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {affectedRoads.map((road) => (
              <span
                key={road}
                className="rounded border border-red-500/30 bg-red-950/40 px-1.5 py-0.5 text-[10px] text-red-200"
              >
                {road}
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5 pt-0.5">
          {onFocusStation && (
            <button
              type="button"
              onClick={() => onFocusStation(stationKey)}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-semibold text-slate-200 transition-colors hover:border-sky-500/50 hover:text-white"
            >
              <Crosshair className="h-3 w-3 text-sky-400" aria-hidden="true" />
              Focus Gauge
            </button>
          )}
          {onEditThresholds && (
            <button
              type="button"
              onClick={onEditThresholds}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-semibold text-slate-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
            >
              <SlidersHorizontal className="h-3 w-3 text-emerald-400" aria-hidden="true" />
              Edit Threshold
            </button>
          )}
        </div>
      </div>
    );
  }

  // [2] Transit Telemetry Analyst — transit_telemetry_impact()
  if (tool === 'transit_telemetry_impact') {
    const rawImpacted = Array.isArray(data.impacted_buses) ? data.impacted_buses : [];
    const impactedBuses = rawImpacted
      .map((item) => asRecord(item))
      .filter((item) => typeof item.vehicle_id === 'string');

    const scannedBuses = Number(
      data.total_active_buses_tracked ?? data.scanned_buses ?? 0,
    );
    const islandBuses = Number(data.island_buses ?? islandBusCount ?? 0);
    const mainlandBuses = Number(data.mainland_buses ?? mainlandBusCount ?? 0);
    const impactedCount = Number(
      data.impacted_bus_count ?? data.impacted_count ?? impactedBuses.length,
    );

    const impactPct = scannedBuses > 0 ? Math.round((impactedCount / scannedBuses) * 100) : 0;

    return (
      <div
        data-testid="interactive-tool-transit"
        className="mt-2 space-y-2.5 rounded-lg border border-slate-800/90 bg-slate-900/75 p-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Bus className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span className="text-[11px] font-semibold text-slate-100 tabular-nums">
              {scannedBuses} Penang Buses Scanned
            </span>
          </div>
          {rawToggle}
        </div>

        {/* Island vs Mainland + Impacted summary */}
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded-md bg-slate-950/80 px-2 py-1.5">
            <div className="text-[9.5px] text-slate-400">Island</div>
            <div className="font-mono text-[11px] font-bold text-slate-100 tabular-nums">
              {islandBuses || scannedBuses}
            </div>
          </div>
          <div className="rounded-md bg-slate-950/80 px-2 py-1.5">
            <div className="text-[9.5px] text-slate-400">Mainland</div>
            <div className="font-mono text-[11px] font-bold text-slate-100 tabular-nums">
              {mainlandBuses}
            </div>
          </div>
          <div className="rounded-md bg-slate-950/80 px-2 py-1.5">
            <div className="text-[9.5px] text-slate-400">Impacted</div>
            <div
              className={`font-mono text-[11px] font-bold tabular-nums ${
                impactedCount > 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {impactedCount} ({impactPct}%)
            </div>
          </div>
        </div>

        {impactedBuses.length === 0 ? (
          <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-950/25 px-2.5 py-2 text-[11px] text-emerald-200">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>All Island &amp; Mainland vehicles operating clear of flood basins.</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-red-300">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Click a flagged bus to locate on map
            </div>
            {impactedBuses.slice(0, 8).map((bus) => {
              const vehicleId = String(bus.vehicle_id);
              const route = String(bus.route ?? 'PG');
              const corridor = String(bus.corridor ?? bus.hazard_zone ?? 'Rapid Penang Corridor');
              const speed = Number(bus.speed_kmh ?? 0);
              return (
                <button
                  key={vehicleId}
                  type="button"
                  onClick={() => onFocusBusById?.(vehicleId)}
                  aria-label={`Locate impacted bus ${vehicleId} route ${route} on map`}
                  className="flex w-full items-center justify-between gap-2 rounded-md border border-red-500/35 bg-red-950/35 px-2.5 py-1.5 text-left transition-colors hover:border-red-400/70 hover:bg-red-950/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        {route}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-slate-100">
                        {vehicleId}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10.5px] text-slate-300">{corridor}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10.5px] font-semibold text-amber-300 tabular-nums">
                      {speed} km/h
                    </span>
                    <Crosshair className="h-3.5 w-3.5 text-red-300" aria-hidden="true" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // [3] Route & Alert Dispatcher — dispatcher_compute_reroute()
  if (tool === 'dispatcher_compute_reroute') {
    const detourActive = Boolean(
      data.detour_active ??
        data.detour_geojson ??
        data.bypass_corridor ??
        data.safe_bypass ??
        data.advisory_en,
    );
    const bypassCorridor = String(
      data.bypass_corridor ??
        data.safe_bypass ??
        data.route_summary ??
        'Jalan Perak → Tun Dr Lim Chong Eu Expressway',
    );
    const etaOverhead = Number(
      data.eta_overhead_min ?? data.estimated_delay_mins ?? data.duration_mins ?? 0,
    );
    const distanceKm = Number(data.corridor_distance_km ?? data.distance_km ?? 0);
    const languages = Array.isArray(data.languages_dispatched)
      ? data.languages_dispatched.map((l) => String(l))
      : data.advisory_en || data.advisory_bm || data.advisory_zh
        ? ['EN', 'BM', 'ZH']
        : [];

    return (
      <div
        data-testid="interactive-tool-dispatcher"
        className="mt-2 space-y-2.5 rounded-lg border border-slate-800/90 bg-slate-900/75 p-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Route
              className={`h-3.5 w-3.5 ${detourActive ? 'text-emerald-400' : 'text-slate-400'}`}
              aria-hidden="true"
            />
            <span
              className={`text-[11px] font-semibold ${
                detourActive ? 'text-emerald-300' : 'text-slate-300'
              }`}
            >
              {detourActive ? 'OSRM Safe Detour Active' : 'No Detour Required'}
            </span>
          </div>
          {rawToggle}
        </div>

        <div className="rounded-md border border-slate-800 bg-slate-950/80 px-2.5 py-2">
          <div className="text-[10px] font-medium text-slate-400">Assigned Bypass Alignment</div>
          <p className="mt-0.5 text-[11px] font-semibold leading-snug text-slate-100">
            {bypassCorridor}
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-amber-300 tabular-nums">
              ETA: {etaOverhead > 0 ? `+${Math.round(etaOverhead)} min` : 'On Schedule'}
            </span>
            {distanceKm > 0 && detourActive && (
              <span className="rounded bg-slate-900 px-1.5 py-0.5 text-sky-300 tabular-nums">
                {distanceKm.toFixed(1)} km
              </span>
            )}
            {languages.map((lang) => (
              <span
                key={lang}
                className="rounded border border-emerald-500/35 bg-emerald-950/40 px-1.5 py-0.5 font-semibold text-emerald-300"
              >
                {lang} Alert
              </span>
            ))}
          </div>
        </div>

        {detourActive && (
          <div className="flex items-center gap-1.5">
            {onFocusDetour && (
              <button
                type="button"
                onClick={onFocusDetour}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/35 px-2 py-1 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-950/60"
              >
                <Navigation className="h-3 w-3" aria-hidden="true" />
                Focus Detour
              </button>
            )}
            {onCopyAlert && (
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-semibold text-slate-200 transition-colors hover:border-slate-500 hover:text-white"
              >
                {copiedAlert ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    Copy Alert
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // Interactive Key-Value Inspector for any custom tool output
  const entries = Object.entries(data);
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-slate-800/90 bg-slate-900/75 p-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[10.5px] font-semibold text-slate-300">Structured Output</span>
        {rawToggle}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {entries.map(([key, val]) => (
          <div key={key} className="rounded-md bg-slate-950/80 px-2 py-1.5">
            <div className="truncate font-mono text-[9.5px] text-slate-400">{key}</div>
            <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-slate-100">
              {typeof val === 'object' ? JSON.stringify(val) : String(val)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
