import { useMemo, useState } from 'react';
import type * as GeoJSON from 'geojson';
import {
  AlertTriangle,
  Bus,
  CirclePause,
  Clock,
  Compass,
  Navigation,
  Search,
  X,
} from 'lucide-react';
import type {
  BusFilterMode,
  BusRegionFilter,
  BusVehicle,
  DetourMetadata,
  HydrologyStation,
  ScenarioType,
} from '../types/telemetry.ts';
import {
  filterBuses,
  getBusRegion,
  isBusMoving,
  summarizeImpactedDelays,
} from '../utils/telemetry.ts';

interface BusFleetSidebarProps {
  buses: BusVehicle[];
  impactedBusIds: string[];
  selectedVehicleId: string | null;
  lastUpdatedAt: number | null;
  isMobileOpen: boolean;
  detourGeoJson?: GeoJSON.Feature<GeoJSON.LineString> | null;
  activeScenario?: ScenarioType;
  stations?: HydrologyStation[];
  detourMeta?: DetourMetadata | null;
  onCloseMobile: () => void;
  onSelectBus: (bus: BusVehicle) => void;
  onSelectRegionFocus?: (region: BusRegionFilter) => void;
}

export function BusFleetSidebar({
  buses,
  impactedBusIds,
  selectedVehicleId,
  lastUpdatedAt,
  isMobileOpen,
  detourGeoJson = null,
  activeScenario = 'NORMAL',
  stations = [],
  detourMeta = null,
  onCloseMobile,
  onSelectBus,
  onSelectRegionFocus,
}: BusFleetSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<BusFilterMode>('all');
  const [regionFilter, setRegionFilter] = useState<BusRegionFilter>('all');

  const impactedSet = useMemo(() => new Set(impactedBusIds), [impactedBusIds]);

  const regionCounts = useMemo(() => {
    let island = 0;
    let mainland = 0;
    for (const bus of buses) {
      if (getBusRegion(bus) === 'mainland') {
        mainland += 1;
      } else {
        island += 1;
      }
    }
    return {
      all: buses.length,
      island,
      mainland,
    };
  }, [buses]);

  const regionScopedBuses = useMemo(() => {
    if (regionFilter === 'all') {
      return buses;
    }
    return buses.filter((bus) => getBusRegion(bus) === regionFilter);
  }, [buses, regionFilter]);

  const counts = useMemo(() => {
    let moving = 0;
    let stationary = 0;
    for (const bus of regionScopedBuses) {
      if (isBusMoving(bus)) {
        moving += 1;
      } else {
        stationary += 1;
      }
    }
    return {
      all: regionScopedBuses.length,
      moving,
      stationary,
      impacted: regionScopedBuses.filter((b) => impactedSet.has(b.vehicle_id)).length,
    };
  }, [regionScopedBuses, impactedSet]);

  const visibleBuses = useMemo(
    () => filterBuses(buses, searchQuery, filterMode, impactedBusIds, regionFilter),
    [buses, searchQuery, filterMode, impactedBusIds, regionFilter],
  );

  const delaySummary = useMemo(
    () =>
      summarizeImpactedDelays(regionScopedBuses, impactedBusIds, {
        detourGeoJson,
        scenario: activeScenario,
        detourDistanceKm: detourMeta?.detourDistanceKm ?? null,
        addedTravelTimeMins: detourMeta?.addedTravelTimeMins ?? null,
        bypassCorridor: detourMeta?.bypassCorridor ?? null,
        stations,
      }),
    [regionScopedBuses, impactedBusIds, detourGeoJson, activeScenario, detourMeta, stations],
  );

  const handleRegionChange = (nextRegion: BusRegionFilter) => {
    setRegionFilter(nextRegion);
    onSelectRegionFocus?.(nextRegion);
  };

  const formattedTime = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Syncing';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-950/95">
      {/* Header */}
      <div className="border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bus className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold text-slate-100">Penang Fleet</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {formattedTime}
            </span>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close active bus fleet sidebar"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <p className="mt-1 text-xs text-slate-400 tabular-nums">
          {counts.moving} moving · {counts.stationary} stationary
          {counts.impacted > 0 ? ` · ${counts.impacted} impacted` : ''}
        </p>

        {delaySummary.impactedCount > 0 && (
          <div
            data-testid="sidebar-delay-summary"
            className="mt-2 border-t border-slate-800/80 pt-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-amber-300">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                Est. Detour Delay
              </span>
              <span className="font-mono font-semibold text-red-300 tabular-nums">
                {delaySummary.minDelayMins === delaySummary.maxDelayMins
                  ? `+${delaySummary.avgDelayMins} min`
                  : `+${delaySummary.minDelayMins}–${delaySummary.maxDelayMins} min`}
              </span>
            </div>
            <p
              className="mt-0.5 truncate font-mono text-[10px] text-slate-400 tabular-nums"
              title={delaySummary.bypassCorridor ?? undefined}
            >
              Avg +{delaySummary.avgDelayMins} min
              {delaySummary.detourDistanceKm !== null
                ? ` · ${delaySummary.detourDistanceKm.toFixed(1)} km detour`
                : ''}
              {delaySummary.bypassCorridor ? ` · ${delaySummary.bypassCorridor}` : ''}
            </p>
          </div>
        )}

        {/* Penang State Region Switcher: All | Island | Mainland */}
        <div
          role="group"
          aria-label="Filter Rapid Penang fleet by Penang State region"
          data-testid="bus-region-filter"
          className="mt-2.5 grid grid-cols-3 gap-1 rounded-lg border border-slate-800/90 bg-slate-900/95 p-1"
        >
          {(
            [
              ['all', `All (${regionCounts.all})`],
              ['island', `Island (${regionCounts.island})`],
              ['mainland', `Mainland (${regionCounts.mainland})`],
            ] as const
          ).map(([region, label]) => (
            <button
              key={region}
              type="button"
              onClick={() => handleRegionChange(region)}
              aria-pressed={regionFilter === region}
              className={`rounded-md px-1.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
                regionFilter === region
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Search input */}
        <div className="relative mt-2">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Route, bus ID, or district…"
            aria-label="Filter active buses by route, vehicle ID, district, or corridor"
            className="w-full rounded-lg border border-slate-800 bg-slate-900/90 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
          />
        </div>

        {/* Motion / Risk filter tabs */}
        <div
          role="group"
          aria-label="Filter buses by motion or alert status"
          className="mt-2 grid grid-cols-4 gap-1 rounded-lg bg-slate-900 p-1"
        >
          {(
            [
              ['all', `All (${counts.all})`],
              ['moving', `Mov (${counts.moving})`],
              ['stationary', `Stop (${counts.stationary})`],
              ['impacted', `Risk (${counts.impacted})`],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilterMode(mode)}
              aria-pressed={filterMode === mode}
              className={`rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                filterMode === mode
                  ? mode === 'impacted' && counts.impacted > 0
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Bus List */}
      <div
        data-testid="bus-fleet-list"
        className="command-scroll flex-1 divide-y divide-slate-800/70 overflow-y-auto"
      >
        {visibleBuses.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-xs font-medium text-slate-300">No buses match this filter</p>
            <p className="mt-1 text-xs text-slate-500">
              Clear your search or switch back to All Penang vehicles.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setFilterMode('all');
                setRegionFilter('all');
              }}
              className="mt-3 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Show All Buses
            </button>
          </div>
        ) : (
          visibleBuses.map((bus) => {
            const moving = isBusMoving(bus);
            const impacted = impactedSet.has(bus.vehicle_id);
            const selected = selectedVehicleId === bus.vehicle_id;
            const region = getBusRegion(bus);
            const delayEstimate = impacted ? delaySummary.byVehicleId[bus.vehicle_id] : undefined;

            return (
              <button
                key={bus.vehicle_id}
                type="button"
                onClick={() => {
                  onSelectBus(bus);
                  onCloseMobile();
                }}
                aria-label={`Focus bus ${bus.vehicle_id} on route ${bus.route} in ${bus.district ?? region}, ${moving ? 'moving' : 'stationary'} at ${bus.speed_kmh} km/h${
                  delayEstimate
                    ? `, estimated arrival delay plus ${delayEstimate.delayMins} minutes via detour`
                    : ''
                }`}
                className={`w-full px-4 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-emerald-400 ${
                  selected
                    ? 'bg-slate-800/80'
                    : impacted
                      ? 'bg-red-950/25 hover:bg-red-950/40'
                      : 'hover:bg-slate-900/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center justify-center rounded px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums ${
                          impacted
                            ? 'bg-red-600 text-white'
                            : 'bg-slate-800 text-emerald-300'
                        }`}
                      >
                        {bus.route}
                      </span>
                      <span className="truncate font-mono text-xs font-semibold text-slate-100">
                        {bus.vehicle_id}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-400" title={bus.corridor}>
                      {bus.corridor}
                    </p>
                  </div>

                  {/* Moving vs Stationary explicit icon + text */}
                  <div className="flex shrink-0 flex-col items-end">
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap ${
                        moving ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {moving ? (
                        <Navigation
                          className="h-3.5 w-3.5"
                          style={{ transform: `rotate(${bus.bearing}deg)` }}
                          aria-hidden="true"
                        />
                      ) : (
                        <CirclePause className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {moving ? 'Moving' : 'Stationary'}
                    </span>
                    <span className="mt-0.5 font-mono text-xs font-semibold text-slate-200 tabular-nums">
                      {bus.speed_kmh} km/h
                    </span>
                  </div>
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                  <span className="inline-flex items-center gap-1 truncate font-mono tabular-nums">
                    <span
                      className={`rounded px-1 py-0.5 text-[9.5px] font-semibold ${
                        region === 'mainland'
                          ? 'bg-sky-950/70 text-sky-300'
                          : 'bg-emerald-950/70 text-emerald-300'
                      }`}
                    >
                      {region === 'mainland' ? 'Mainland' : 'Island'}
                    </span>
                    <span className="truncate text-slate-400">
                      {bus.district ?? `${bus.lat.toFixed(3)}, ${bus.lon.toFixed(3)}`}
                    </span>
                  </span>

                  <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums">
                    {impacted ? (
                      <span
                        data-testid={`bus-delay-${bus.vehicle_id}`}
                        className="inline-flex items-center gap-1 font-semibold text-red-300"
                        title={
                          delayEstimate
                            ? `Historical ${delayEstimate.baselineMins} min vs detour ${delayEstimate.detourMins} min (${delayEstimate.detourDistanceKm} km @ ${delayEstimate.effectiveDetourSpeedKmh} km/h)`
                            : undefined
                        }
                      >
                        <Clock className="h-3 w-3 text-amber-300" aria-hidden="true" />
                        {delayEstimate ? `+${delayEstimate.delayMins} min` : 'Reroute'}
                      </span>
                    ) : (
                      <>
                        <Compass className="h-3 w-3" aria-hidden="true" />
                        {bus.bearing}°
                      </>
                    )}
                  </span>
                </div>

                {delayEstimate && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-red-900/35 pt-1.5 font-mono text-[10px] text-red-200/80 tabular-nums">
                    <span className="inline-flex shrink-0 items-center gap-1 text-red-400">
                      <AlertTriangle className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      Reroute
                    </span>
                    <span className="truncate text-right">
                      {Math.round(delayEstimate.baselineMins)}m hist → {Math.round(delayEstimate.detourMins)}m ({delayEstimate.detourDistanceKm.toFixed(1)} km)
                    </span>
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent responsive sidebar */}
      <aside
        aria-label="Active Bus Fleet"
        className="hidden shrink-0 border-r border-slate-800/80 bg-slate-950 lg:flex lg:w-64 xl:w-[276px] lg:flex-col"
      >
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {isMobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Active Bus Fleet Drawer"
          className="fixed inset-0 z-50 flex lg:hidden"
        >
          <button
            type="button"
            aria-label="Dismiss active bus fleet backdrop"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
          />
          <div className="relative z-10 flex h-full w-80 max-w-[86vw] flex-col border-r border-slate-800 bg-slate-950 shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
