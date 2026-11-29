import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as GeoJSON from 'geojson';
import { Box, Globe2 } from 'lucide-react';
import { AgentTraceSidebar } from './components/AgentTraceSidebar.tsx';
import { BilingualDispatchCard } from './components/BilingualDispatchCard.tsx';
import { BusFleetSidebar } from './components/BusFleetSidebar.tsx';
import { FloodBasin3DScene } from './components/FloodBasin3DScene.tsx';
import {
  GeorgeTownMap,
  type CameraPresetKey,
  type MapFocusTarget,
} from './components/GeorgeTownMap.tsx';
import { TopNavBar } from './components/TopNavBar.tsx';
import { useAuth } from './context/AuthContext.tsx';
import type {
  AdvisoryPayload,
  AgentSkillDoc,
  AgentStepPayload,
  AgentTraceStep,
  BackendConnectionMode,
  BusRegionFilter,
  BusVehicle,
  DetourMetadata,
  FinalSummaryPayload,
  HydrologyStation,
  IncidentSummaryResponse,
  MapUpdatePayload,
  OrchestratorStartPayload,
  SavedDispatchLog,
  ScenarioPostResponse,
  ScenarioType,
  StationThresholdOverride,
  StationWatchlistEntry,
  TelemetryStateResponse,
  ToolResultPayload,
} from './types/telemetry.ts';
import {
  API_BASE,
  applyStationThresholdOverrides,
  buildFallbackSsePlan,
  buildScenarioChartData,
  DETOUR_FOCUS_CENTER,
  extractImpactedBusIdsFromToolOutput,
  formatRiderAlertClipboard,
  getFallbackBuses,
  getFallbackStations,
  getFallbackTelemetryState,
  getScenarioQueryPrompt,
  normalizeDetourGeoJson,
  normalizeHydrologyStations,
  PENANG_ISLAND_CENTER,
  PENANG_STATE_CENTER,
  resolveMandarinAdvisory,
  SEBERANG_PERAI_CENTER,
} from './utils/telemetry.ts';

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export default function App() {
  const { user, loading: authLoading, signInWithGoogle, logout, getIdToken } = useAuth();

  const initialFallback = getFallbackTelemetryState('NORMAL', 0);

  const [connectionMode, setConnectionMode] = useState<BackendConnectionMode>('fallback');
  const [activeScenario, setActiveScenario] = useState<ScenarioType>('NORMAL');
  const [buses, setBuses] = useState<BusVehicle[]>(initialFallback.buses);
  const [rawStations, setRawStations] = useState<HydrologyStation[]>(initialFallback.stations);
  const [thresholdOverrides, setThresholdOverrides] = useState<StationThresholdOverride[]>([]);
  const [loadingThresholds, setLoadingThresholds] = useState(false);
  const [thresholdsError, setThresholdsError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number>(Date.now());
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const stations = useMemo(
    () => applyStationThresholdOverrides(rawStations, thresholdOverrides),
    [rawStations, thresholdOverrides],
  );

  const [impactedBusIds, setImpactedBusIds] = useState<string[]>([]);
  const [detourGeoJson, setDetourGeoJson] = useState<GeoJSON.Feature<GeoJSON.LineString> | null>(
    null,
  );
  const [detourMeta, setDetourMeta] = useState<DetourMetadata | null>(null);
  const [advisory, setAdvisory] = useState<AdvisoryPayload | null>(null);

  const [orchestratorMessage, setOrchestratorMessage] = useState<string | null>(null);
  const [orchestratorModel, setOrchestratorModel] = useState<string>('gemini-3-flash-preview');
  const [agentSkills, setAgentSkills] = useState<AgentSkillDoc[]>([]);
  const [traceSteps, setTraceSteps] = useState<AgentTraceStep[]>([]);
  const [finalSummary, setFinalSummary] = useState<FinalSummaryPayload | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);

  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null);
  const [activeCameraPreset, setActiveCameraPreset] = useState<CameraPresetKey>('georgetown');
  const [mobileFleetOpen, setMobileFleetOpen] = useState(false);
  const [viewportMode, setViewportMode] = useState<'map2d' | 'basin3d'>('map2d');

  // Cloud SQL persisted incident logs, scenario summary & watchlists (authenticated operators)
  const [savedLogs, setSavedLogs] = useState<SavedDispatchLog[]>([]);
  const [watchlists, setWatchlists] = useState<StationWatchlistEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [incidentSummary, setIncidentSummary] = useState<IncidentSummaryResponse>(() =>
    buildScenarioChartData([]),
  );
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [isSavingIncident, setIsSavingIncident] = useState(false);
  const [isLoggingQuick, setIsLoggingQuick] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const scenarioRef = useRef<ScenarioType>(activeScenario);
  scenarioRef.current = activeScenario;

  const busesRef = useRef<BusVehicle[]>(buses);
  busesRef.current = buses;

  const stationsRef = useRef<HydrologyStation[]>(stations);
  stationsRef.current = stations;

  const thresholdOverridesRef = useRef<StationThresholdOverride[]>(thresholdOverrides);
  thresholdOverridesRef.current = thresholdOverrides;

  // Listen for Google Maps Platform Demo Key quota exhaustion events
  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const eventSourceRef = useRef<EventSource | null>(null);
  const fallbackTimersRef = useRef<number[]>([]);
  const tickRef = useRef(0);

  const cleanupActiveStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    for (const timerId of fallbackTimersRef.current) {
      window.clearTimeout(timerId);
    }
    fallbackTimersRef.current = [];
  }, []);

  const runSimulatedSse = useCallback(
    (scenario: ScenarioType, currentBuses: BusVehicle[], currentStations: HydrologyStation[]) => {
      cleanupActiveStream();
      const plan = buildFallbackSsePlan(scenario, currentBuses, currentStations);

      setIsStreaming(true);
      setTraceSteps([]);
      setFinalSummary(null);
      setOrchestratorMessage(plan.orchestratorStart.message);

      if (scenario === 'NORMAL') {
        setImpactedBusIds([]);
        setDetourGeoJson(null);
        setDetourMeta(null);
        setAdvisory(null);
      }

      const schedule = (delayMs: number, fn: () => void) => {
        const id = window.setTimeout(fn, delayMs);
        fallbackTimersRef.current.push(id);
      };

      let cursor = 140;
      for (const pair of plan.steps) {
        const startAt = cursor;
        const finishAt = cursor + 340;
        cursor = finishAt + 120;

        schedule(startAt, () => {
          setTraceSteps((prev) => [
            ...prev.filter((s) => s.step !== pair.stepEvent.step),
            {
              step: pair.stepEvent.step,
              agent: pair.stepEvent.agent,
              tool: pair.stepEvent.tool,
              args: pair.stepEvent.args,
              status: 'running',
            },
          ]);
        });

        schedule(finishAt, () => {
          setTraceSteps((prev) =>
            prev.map((item) =>
              item.step === pair.resultEvent.step
                ? {
                    ...item,
                    status: 'completed',
                    latency_ms: pair.resultEvent.latency_ms,
                    output: pair.resultEvent.output,
                  }
                : item,
            ),
          );

          if (pair.resultEvent.tool === 'transit_telemetry_impact') {
            setImpactedBusIds(extractImpactedBusIdsFromToolOutput(pair.resultEvent.output));
          }
        });
      }

      schedule(cursor + 60, () => {
        if (plan.mapUpdate) {
          setDetourGeoJson(plan.mapUpdate.detour_geojson);
          setDetourMeta({
            bypassCorridor: plan.mapUpdate.bypass_corridor ?? null,
            detourDistanceKm: plan.mapUpdate.detour_distance_km ?? null,
            addedTravelTimeMins: plan.mapUpdate.added_travel_time_mins ?? null,
            routingSource: plan.mapUpdate.routing_source ?? null,
          });
          setAdvisory({
            detour_geojson: plan.mapUpdate.detour_geojson,
            advisory_en: plan.mapUpdate.advisory_en,
            advisory_bm: plan.mapUpdate.advisory_bm,
            advisory_zh: plan.mapUpdate.advisory_zh,
          });
        } else {
          setDetourGeoJson(null);
          setDetourMeta(null);
          setAdvisory(null);
        }
      });

      schedule(cursor + 260, () => {
        setFinalSummary({
          ...plan.finalSummary,
          timestamp: Date.now(),
        });
        setIsStreaming(false);
      });
    },
    [cleanupActiveStream],
  );

  const openAgentStream = useCallback(
    (
      scenario: ScenarioType,
      modeOverride?: BackendConnectionMode,
      nextBuses?: BusVehicle[],
      nextStations?: HydrologyStation[],
    ) => {
      cleanupActiveStream();

      const activeMode = modeOverride ?? connectionMode;
      const effectiveBuses = nextBuses ?? busesRef.current;
      const effectiveStations = nextStations ?? stationsRef.current;

      if (activeMode === 'fallback') {
        runSimulatedSse(scenario, effectiveBuses, effectiveStations);
        return;
      }

      const encodedQuery = encodeURIComponent(getScenarioQueryPrompt(scenario));
      const streamUrl = `${API_BASE}/api/agent/stream?scenario=${encodeURIComponent(scenario)}&q=${encodedQuery}`;

      setIsStreaming(true);
      setTraceSteps([]);
      setFinalSummary(null);
      setOrchestratorMessage('Connecting to JalanSmart MY Vertex AI orchestrator…');

      let receivedAnyEvent = false;
      const es = new EventSource(streamUrl);
      eventSourceRef.current = es;

      const connectGuard = window.setTimeout(() => {
        if (!receivedAnyEvent && eventSourceRef.current === es) {
          es.close();
          eventSourceRef.current = null;
          setConnectionMode('fallback');
          runSimulatedSse(scenario, effectiveBuses, effectiveStations);
        }
      }, 15000);
      fallbackTimersRef.current.push(connectGuard);

      es.addEventListener('orchestrator_start', (event) => {
        receivedAnyEvent = true;
        try {
          const data = JSON.parse((event as MessageEvent).data) as OrchestratorStartPayload;
          setTraceSteps([]);
          setFinalSummary(null);
          setOrchestratorMessage(data.message);
          if (data.model) {
            setOrchestratorModel(data.model);
          }
        } catch {
          setOrchestratorMessage('Multi-agent sweep running…');
        }
      });

      es.addEventListener('agent_step', (event) => {
        receivedAnyEvent = true;
        try {
          const data = JSON.parse((event as MessageEvent).data) as AgentStepPayload;
          setTraceSteps((prev) => [
            ...prev.filter((s) => s.step !== data.step),
            {
              step: data.step,
              agent: data.agent,
              tool: data.tool,
              skill: data.skill,
              skill_path: data.skill_path,
              args: data.args,
              status: 'running',
            },
          ]);
        } catch {
          // Ignore malformed frame
        }
      });

      es.addEventListener('tool_result', (event) => {
        receivedAnyEvent = true;
        try {
          const data = JSON.parse((event as MessageEvent).data) as ToolResultPayload;
          setTraceSteps((prev) => {
            const exists = prev.some((s) => s.step === data.step);
            if (!exists) {
              return [
                ...prev,
                {
                  step: data.step,
                  agent: data.agent,
                  tool: data.tool,
                  skill: data.skill,
                  skill_path: data.skill_path,
                  args: {},
                  status: 'completed',
                  latency_ms: data.latency_ms,
                  output: data.output,
                },
              ];
            }
            return prev.map((s) =>
              s.step === data.step
                ? {
                    ...s,
                    status: 'completed',
                    latency_ms: data.latency_ms,
                    output: data.output,
                  }
                : s,
            );
          });

          if (data.tool === 'transit_telemetry_impact') {
            setImpactedBusIds(extractImpactedBusIdsFromToolOutput(data.output));
          }
        } catch {
          // Ignore malformed frame
        }
      });

      es.addEventListener('map_update', (event) => {
        receivedAnyEvent = true;
        try {
          const data = JSON.parse((event as MessageEvent).data) as MapUpdatePayload;
          const normalizedDetour = normalizeDetourGeoJson(data.detour_geojson);
          setDetourGeoJson(normalizedDetour);
          setDetourMeta(
            normalizedDetour || data.bypass_corridor || data.detour_distance_km || data.added_travel_time_mins
              ? {
                  bypassCorridor: data.bypass_corridor ?? null,
                  detourDistanceKm: data.detour_distance_km ?? null,
                  addedTravelTimeMins: data.added_travel_time_mins ?? null,
                  routingSource: data.routing_source ?? null,
                }
              : null,
          );
          if (data.advisory_en || data.advisory_bm || data.advisory_zh) {
            setAdvisory({
              detour_geojson: normalizedDetour ?? data.detour_geojson,
              advisory_en: data.advisory_en ?? '',
              advisory_bm: data.advisory_bm ?? '',
              advisory_zh: resolveMandarinAdvisory({
                advisory_zh: data.advisory_zh,
                advisory_en: data.advisory_en,
                scenario,
                bypass_corridor: data.bypass_corridor,
                detour_distance_km: data.detour_distance_km,
                added_travel_time_mins: data.added_travel_time_mins,
                stations: effectiveStations,
              }),
            });
          } else {
            setAdvisory(null);
          }
        } catch {
          // Ignore malformed frame
        }
      });

      es.addEventListener('final_summary', (event) => {
        receivedAnyEvent = true;
        try {
          const data = JSON.parse((event as MessageEvent).data) as FinalSummaryPayload;
          const rawTs = typeof data.timestamp === 'number' ? data.timestamp : Date.now();
          setFinalSummary({
            summary: data.summary,
            orchestrator_mode: data.orchestrator_mode,
            timestamp: rawTs < 1e12 ? Math.round(rawTs * 1000) : rawTs,
          });
        } catch {
          // Ignore malformed frame
        }
        setIsStreaming(false);
        es.close();
        if (eventSourceRef.current === es) {
          eventSourceRef.current = null;
        }
      });

      es.onerror = () => {
        es.close();
        if (eventSourceRef.current === es) {
          eventSourceRef.current = null;
        }
        if (!receivedAnyEvent) {
          setConnectionMode('fallback');
          runSimulatedSse(scenario, effectiveBuses, effectiveStations);
        } else {
          setIsStreaming(false);
        }
      };
    },
    [cleanupActiveStream, connectionMode, runSimulatedSse],
  );

  // Poll GET {API_BASE}/api/telemetry/state on mount and every 25s
  const fetchTelemetryState = useCallback(async (isInitial = false) => {
    try {
      const response = await fetchWithTimeout(`${API_BASE}/api/telemetry/state`, {}, 12000);
      if (!response.ok) {
        throw new Error(`Telemetry HTTP ${response.status}`);
      }
      const data = (await response.json()) as TelemetryStateResponse;
      setConnectionMode('connected');
      if (Array.isArray(data.buses) && data.buses.length > 0) {
        setBuses(data.buses);
        const flagged = data.buses.filter((b) => b.is_impacted).map((b) => b.vehicle_id);
        if (flagged.length > 0) {
          setImpactedBusIds(flagged);
        }
      }
      if (Array.isArray(data.stations) && data.stations.length > 0) {
        setRawStations(normalizeHydrologyStations(data.stations));
      }
      const liveScenario = data.active_scenario ?? data.scenario;
      if (liveScenario) {
        setActiveScenario(liveScenario);
      }
      const rawTs = data.timestamp;
      setLastUpdatedAt(
        typeof rawTs === 'number' ? (rawTs < 1e12 ? Math.round(rawTs * 1000) : rawTs) : Date.now(),
      );
    } catch {
      setConnectionMode('fallback');
      tickRef.current = isInitial ? 0 : tickRef.current + 1;
      const fallback = getFallbackTelemetryState(scenarioRef.current, tickRef.current);
      setBuses(fallback.buses);
      setRawStations(fallback.stations);
      setLastUpdatedAt(Date.now());
    }
  }, []);

  // Load bundled .agent/skills/*/SKILL.md metadata from live Cloud Run backend
  useEffect(() => {
    let active = true;
    fetchWithTimeout(`${API_BASE}/api/skills`, {}, 10000)
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { skills?: AgentSkillDoc[] } | null) => {
        if (active && json && Array.isArray(json.skills)) {
          setAgentSkills(json.skills);
        }
      })
      .catch(() => {
        // Optional skills inspector remains hidden in offline fallback mode
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void fetchTelemetryState(true);
    const intervalId = window.setInterval(() => {
      void fetchTelemetryState(false);
    }, 25000);
    return () => {
      window.clearInterval(intervalId);
      cleanupActiveStream();
    };
  }, [fetchTelemetryState, cleanupActiveStream]);

  // Stage Simulator scenario handler: POST /api/simulator/scenario -> update stations -> open /api/agent/stream
  const handleSelectScenario = useCallback(
    async (scenario: ScenarioType) => {
      setActiveScenario(scenario);
      setSaveFeedback(null);

      if (scenario === 'NORMAL') {
        setImpactedBusIds([]);
        setDetourGeoJson(null);
        setDetourMeta(null);
        setAdvisory(null);
      }

      try {
        const res = await fetchWithTimeout(
          `${API_BASE}/api/simulator/scenario`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scenario }),
          },
          10000,
        );
        if (!res.ok) {
          throw new Error(`Scenario HTTP ${res.status}`);
        }
        const data = (await res.json()) as ScenarioPostResponse;
        setConnectionMode('connected');
        const nextRawStations = Array.isArray(data.stations)
          ? normalizeHydrologyStations(data.stations)
          : getFallbackStations(scenario);
        setRawStations(nextRawStations);
        const effectiveStations = applyStationThresholdOverrides(
          nextRawStations,
          thresholdOverridesRef.current,
        );
        setLastUpdatedAt(Date.now());
        openAgentStream(
          data.active_scenario ?? data.scenario ?? scenario,
          'connected',
          busesRef.current,
          effectiveStations,
        );
      } catch {
        setConnectionMode('fallback');
        const nextBuses = getFallbackBuses(scenario, tickRef.current);
        const nextRawStations = getFallbackStations(scenario);
        setBuses(nextBuses);
        setRawStations(nextRawStations);
        const effectiveStations = applyStationThresholdOverrides(
          nextRawStations,
          thresholdOverridesRef.current,
        );
        setLastUpdatedAt(Date.now());
        openAgentStream(scenario, 'fallback', nextBuses, effectiveStations);
      }
    },
    [openAgentStream],
  );

  const handleRunSweep = useCallback(() => {
    openAgentStream(activeScenario);
  }, [activeScenario, openAgentStream]);

  const handleSelectBus = useCallback((bus: BusVehicle) => {
    setViewportMode('map2d');
    setSelectedVehicleId(bus.vehicle_id);
    setFocusTarget({
      lon: bus.lon,
      lat: bus.lat,
      zoom: 15,
      range: 1750,
      tilt: 60,
      seq: Date.now(),
    });
  }, []);

  const handleFocusBusById = useCallback(
    (vehicleId: string) => {
      const target = busesRef.current.find((b) => b.vehicle_id === vehicleId);
      if (target) {
        handleSelectBus(target);
      }
    },
    [handleSelectBus],
  );

  const handleFocusStationByKey = useCallback((stationKey: string) => {
    const target = stationsRef.current.find(
      (s) => s.station_key.toUpperCase() === stationKey.toUpperCase(),
    );
    if (!target) return;
    const [minLon, minLat, maxLon, maxLat] = target.bbox;
    setViewportMode('map2d');
    setFocusTarget({
      lon: (minLon + maxLon) / 2,
      lat: (minLat + maxLat) / 2,
      zoom: 14,
      range: 2250,
      tilt: 58,
      seq: Date.now(),
    });
  }, []);

  const handleFocusDetour = useCallback(() => {
    setViewportMode('map2d');
    setFocusTarget({
      lon: DETOUR_FOCUS_CENTER[0],
      lat: DETOUR_FOCUS_CENTER[1],
      zoom: 14,
      range: 2850,
      tilt: 58,
      heading: -16,
      seq: Date.now(),
    });
  }, []);

  const handleSelectRegionFocus = useCallback((region: BusRegionFilter) => {
    setViewportMode('map2d');
    if (region === 'island') {
      setFocusTarget({
        lon: PENANG_ISLAND_CENTER[0],
        lat: PENANG_ISLAND_CENTER[1],
        preset: 'island',
        seq: Date.now(),
      });
    } else if (region === 'mainland') {
      setFocusTarget({
        lon: SEBERANG_PERAI_CENTER[0],
        lat: SEBERANG_PERAI_CENTER[1],
        preset: 'mainland',
        seq: Date.now(),
      });
    } else {
      setFocusTarget({
        lon: PENANG_STATE_CENTER[0],
        lat: PENANG_STATE_CENTER[1],
        preset: 'penang_state',
        seq: Date.now(),
      });
    }
  }, []);

  const handleCopyAlertFromTrace = useCallback(async () => {
    if (!advisory) {
      return false;
    }
    try {
      await navigator.clipboard.writeText(
        formatRiderAlertClipboard(
          advisory.advisory_en,
          advisory.advisory_bm,
          advisory.advisory_zh,
        ),
      );
      return true;
    } catch {
      return false;
    }
  }, [advisory]);

  // Load PostgreSQL incident scenario summary distribution
  const loadIncidentSummary = useCallback(async () => {
    if (!user) {
      setIncidentSummary(buildScenarioChartData([]));
      setSummaryError(null);
      return;
    }
    setLoadingSummary(true);
    setSummaryError(null);
    try {
      const token = await getIdToken();
      if (!token) {
        return;
      }
      const res = await fetch('/api/incidents/summary', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error('Unable to load incident scenario distribution.');
      }
      const data = (await res.json()) as IncidentSummaryResponse;
      setIncidentSummary(data);
    } catch (err) {
      setSummaryError(
        err instanceof Error ? err.message : 'Unable to load incident scenario distribution.',
      );
    } finally {
      setLoadingSummary(false);
    }
  }, [user, getIdToken]);

  // Load operator Cloud SQL incident logs, summary chart, watchlists & station thresholds when signed in
  const loadOperatorRecords = useCallback(async () => {
    if (!user) {
      setSavedLogs([]);
      setWatchlists([]);
      setThresholdOverrides([]);
      setIncidentSummary(buildScenarioChartData([]));
      setLogsError(null);
      setSummaryError(null);
      setThresholdsError(null);
      return;
    }

    setLoadingLogs(true);
    setLoadingSummary(true);
    setLoadingThresholds(true);
    setLogsError(null);
    setSummaryError(null);
    setThresholdsError(null);
    try {
      const token = await getIdToken();
      if (!token) {
        return;
      }
      const headers = { Authorization: `Bearer ${token}` };
      const [incRes, watchRes, summaryRes, threshRes] = await Promise.all([
        fetch('/api/incidents', { headers }),
        fetch('/api/watchlists', { headers }),
        fetch('/api/incidents/summary', { headers }),
        fetch('/api/stations/thresholds', { headers }),
      ]);
      if (!incRes.ok || !watchRes.ok) {
        throw new Error('Unable to load saved operator records right now.');
      }
      const incJson = (await incRes.json()) as { incidents: SavedDispatchLog[] };
      const watchJson = (await watchRes.json()) as { watchlists: StationWatchlistEntry[] };
      setSavedLogs(incJson.incidents ?? []);
      setWatchlists(watchJson.watchlists ?? []);

      if (summaryRes.ok) {
        const summaryJson = (await summaryRes.json()) as IncidentSummaryResponse;
        setIncidentSummary(summaryJson);
      } else {
        setSummaryError('Unable to load incident scenario distribution.');
      }

      if (threshRes.ok) {
        const threshJson = (await threshRes.json()) as {
          thresholds: StationThresholdOverride[];
        };
        setThresholdOverrides(threshJson.thresholds ?? []);
      } else {
        setThresholdsError('Unable to load persisted station danger thresholds.');
      }
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : 'Unable to load saved operator records.');
    } finally {
      setLoadingLogs(false);
      setLoadingSummary(false);
      setLoadingThresholds(false);
    }
  }, [user, getIdToken]);

  useEffect(() => {
    void loadOperatorRecords();
  }, [loadOperatorRecords]);

  const handleSaveIncident = useCallback(async () => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (!advisory) {
      return;
    }
    setIsSavingIncident(true);
    setSaveFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) {
        return;
      }
      const primaryStation =
        stations.find((s) => s.station_key === 'SG_PINANG') ?? stations[0];
      const res = await fetch('/api/incidents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          scenario: activeScenario,
          stationKey: primaryStation?.station_key ?? 'SG_PINANG',
          waterLevelM: primaryStation?.water_level_m ?? 2.88,
          dangerThresholdM: primaryStation?.danger_threshold_m ?? 2.6,
          impactedBusIds,
          advisoryEn: advisory.advisory_en,
          advisoryBm: advisory.advisory_bm,
          summary:
            finalSummary?.summary ??
            `${activeScenario} dispatch issued for ${primaryStation?.name ?? 'Sungai Pinang'}.`,
        }),
      });
      if (!res.ok) {
        throw new Error('Failed to save dispatch log');
      }
      const data = (await res.json()) as { incident: SavedDispatchLog };
      setSavedLogs((prev) => [data.incident, ...prev]);
      void loadIncidentSummary();
      setSaveFeedback('Saved to Log');
      window.setTimeout(() => setSaveFeedback(null), 2500);
    } catch {
      setSaveFeedback('Save Failed');
      window.setTimeout(() => setSaveFeedback(null), 2500);
    } finally {
      setIsSavingIncident(false);
    }
  }, [
    user,
    signInWithGoogle,
    advisory,
    getIdToken,
    stations,
    activeScenario,
    impactedBusIds,
    finalSummary,
    loadIncidentSummary,
  ]);

  const handleQuickLogScenario = useCallback(async () => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setIsLoggingQuick(true);
    setSummaryError(null);
    try {
      const token = await getIdToken();
      if (!token) {
        return;
      }
      const primaryStation =
        stations.find((s) => s.station_key === 'SG_PINANG') ?? stations[0];
      const levelM = primaryStation?.water_level_m ?? 1.18;
      const thresholdM = primaryStation?.danger_threshold_m ?? 2.6;
      const stationName = primaryStation?.name ?? 'Sungai Pinang @ Jalan P. Ramlee';
      const defaultEn =
        advisory?.advisory_en ??
        `${activeScenario} corridor snapshot logged at ${stationName} (${levelM.toFixed(2)}m / ${thresholdM.toFixed(1)}m).`;
      const defaultBm =
        advisory?.advisory_bm ??
        `Rekod koridor ${activeScenario} dicatat di ${stationName} (${levelM.toFixed(2)}m / ${thresholdM.toFixed(1)}m).`;
      const res = await fetch('/api/incidents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          scenario: activeScenario,
          stationKey: primaryStation?.station_key ?? 'SG_PINANG',
          waterLevelM: levelM,
          dangerThresholdM: thresholdM,
          impactedBusIds,
          advisoryEn: defaultEn,
          advisoryBm: defaultBm,
          summary:
            finalSummary?.summary ??
            `${activeScenario} snapshot logged for ${stationName} at ${levelM.toFixed(2)}m.`,
        }),
      });
      if (!res.ok) {
        throw new Error('Unable to log scenario snapshot right now.');
      }
      const data = (await res.json()) as { incident: SavedDispatchLog };
      setSavedLogs((prev) => [data.incident, ...prev]);
      await loadIncidentSummary();
    } catch (err) {
      setSummaryError(
        err instanceof Error ? err.message : 'Unable to log scenario snapshot right now.',
      );
    } finally {
      setIsLoggingQuick(false);
    }
  }, [
    user,
    signInWithGoogle,
    getIdToken,
    stations,
    activeScenario,
    advisory,
    impactedBusIds,
    finalSummary,
    loadIncidentSummary,
  ]);

  const handleDeleteLog = useCallback(
    async (id: number) => {
      const token = await getIdToken();
      if (!token) {
        return;
      }
      const res = await fetch(`/api/incidents/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setSavedLogs((prev) => prev.filter((item) => item.id !== id));
        void loadIncidentSummary();
      }
    },
    [getIdToken, loadIncidentSummary],
  );

  const handleSaveWatchlist = useCallback(
    async (stationKey: string, customAlertLevelM: number, notes: string) => {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Please sign in first.');
      }
      const res = await fetch(`/api/watchlists/${encodeURIComponent(stationKey)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ customAlertLevelM, notes }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Unable to save station threshold.');
      }
      const data = (await res.json()) as { watchlist: StationWatchlistEntry };
      setWatchlists((prev) => [
        data.watchlist,
        ...prev.filter((item) => item.stationKey !== data.watchlist.stationKey),
      ]);
    },
    [getIdToken],
  );

  const handleSaveStationThreshold = useCallback(
    async (stationKey: string, dangerThresholdM: number) => {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Please sign in first.');
      }
      const res = await fetch(`/api/stations/thresholds/${encodeURIComponent(stationKey)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ dangerThresholdM }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Unable to persist station danger threshold.');
      }
      const data = (await res.json()) as { threshold: StationThresholdOverride };
      setThresholdOverrides((prev) => [
        data.threshold,
        ...prev.filter(
          (item) => item.stationKey.toUpperCase() !== data.threshold.stationKey.toUpperCase(),
        ),
      ]);
    },
    [getIdToken],
  );

  const handleResetStationThreshold = useCallback(
    async (stationKey: string) => {
      const token = await getIdToken();
      if (!token) {
        throw new Error('Please sign in first.');
      }
      const res = await fetch(`/api/stations/thresholds/${encodeURIComponent(stationKey)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Unable to reset station danger threshold.');
      }
      setThresholdOverrides((prev) =>
        prev.filter((item) => item.stationKey.toUpperCase() !== stationKey.toUpperCase()),
      );
    },
    [getIdToken],
  );

  return (
    <div
      data-scenario={activeScenario}
      className="flex min-h-screen flex-col bg-slate-950 text-slate-100 lg:h-screen lg:overflow-hidden"
    >
      {mapsQuotaExceeded && (
        <div
          role="alert"
          className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm"
        >
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <TopNavBar
        busCount={buses.length}
        connectionMode={connectionMode}
        activeScenario={activeScenario}
        isStreaming={isStreaming}
        onSelectScenario={handleSelectScenario}
        onRunSweep={handleRunSweep}
        onOpenMobileFleet={() => setMobileFleetOpen(true)}
        userEmail={user?.email ?? null}
        authLoading={authLoading}
        onSignIn={signInWithGoogle}
        onSignOut={logout}
      />

      <div className="flex flex-1 min-h-0 flex-col lg:flex-row lg:overflow-hidden">
        <BusFleetSidebar
          buses={buses}
          impactedBusIds={impactedBusIds}
          selectedVehicleId={selectedVehicleId}
          lastUpdatedAt={lastUpdatedAt}
          isMobileOpen={mobileFleetOpen}
          detourGeoJson={detourGeoJson}
          activeScenario={activeScenario}
          stations={stations}
          detourMeta={detourMeta}
          onCloseMobile={() => setMobileFleetOpen(false)}
          onSelectBus={handleSelectBus}
          onSelectRegionFocus={handleSelectRegionFocus}
        />

        <main className="grid flex-1 min-w-0 grid-cols-1 gap-3 p-3 lg:grid-cols-12 lg:overflow-hidden">
          {/* Left 8 Columns: Google Maps 3D Penang View / 3D Flood Basin Twin + Bottom Bilingual Dispatch Advisory */}
          <div className="flex min-h-0 flex-col gap-2.5 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Corridor Spatial View Mode"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewportMode === 'map2d'}
                  onClick={() => setViewportMode('map2d')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    viewportMode === 'map2d'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Google Maps 3D
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewportMode === 'basin3d'}
                  onClick={() => setViewportMode('basin3d')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    viewportMode === 'basin3d'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Box className="h-3.5 w-3.5" aria-hidden="true" />
                  3D Flood Basin
                </button>
              </div>

              {viewportMode === 'map2d' ? (
                <div
                  role="group"
                  aria-label="Penang 3D Camera Presets"
                  data-testid="penang-camera-presets"
                  className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-1"
                >
                  {(
                    [
                      ['georgetown', 'George Town 3D', 100.324, 5.411],
                      ['penang_state', 'Penang State', PENANG_STATE_CENTER[0], PENANG_STATE_CENTER[1]],
                      ['island', 'Penang Island', PENANG_ISLAND_CENTER[0], PENANG_ISLAND_CENTER[1]],
                      ['mainland', 'Seberang Perai', SEBERANG_PERAI_CENTER[0], SEBERANG_PERAI_CENTER[1]],
                    ] as const
                  ).map(([presetKey, label, lon, lat]) => (
                    <button
                      key={presetKey}
                      type="button"
                      aria-pressed={activeCameraPreset === presetKey}
                      onClick={() => {
                        setActiveCameraPreset(presetKey);
                        setFocusTarget({
                          lon,
                          lat,
                          preset: presetKey,
                          seq: Date.now(),
                        });
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        activeCameraPreset === presetKey
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  Sungai Pinang · Live 3D Flood Basin Twin
                </span>
              )}
            </div>

            <div className="relative flex flex-1 min-h-0 flex-col">
              {viewportMode === 'map2d' ? (
                <GeorgeTownMap
                  buses={buses}
                  stations={stations}
                  impactedBusIds={impactedBusIds}
                  detourGeoJson={detourGeoJson}
                  focusTarget={focusTarget}
                  selectedVehicleId={selectedVehicleId}
                  activePreset={activeCameraPreset}
                  onPresetChange={setActiveCameraPreset}
                  onSelectBus={handleSelectBus}
                />
              ) : (
                <FloodBasin3DScene
                  buses={buses}
                  stations={stations}
                  impactedBusIds={impactedBusIds}
                  activeScenario={activeScenario}
                  detourActive={Boolean(detourGeoJson)}
                />
              )}

              <BilingualDispatchCard
                advisory={advisory}
                canSaveIncident={Boolean(user)}
                isSavingIncident={isSavingIncident}
                saveFeedback={saveFeedback}
                onSaveIncident={handleSaveIncident}
                onDismiss={() => setAdvisory(null)}
              />
            </div>
          </div>

          {/* Right 4 Columns: Agent Orchestration Trace, Incident Analytics, Station Config & Gemini Copilot */}
          <div className="flex min-h-0 flex-col lg:col-span-4">
            <AgentTraceSidebar
              traceSteps={traceSteps}
              orchestratorMessage={orchestratorMessage}
              orchestratorModel={orchestratorModel}
              agentSkills={agentSkills}
              isStreaming={isStreaming}
              finalSummary={finalSummary}
              activeScenario={activeScenario}
              buses={buses}
              stations={stations}
              impactedBusIds={impactedBusIds}
              userEmail={user?.email ?? null}
              onSignIn={signInWithGoogle}
              savedLogs={savedLogs}
              watchlists={watchlists}
              loadingLogs={loadingLogs}
              logsError={logsError}
              incidentSummary={incidentSummary}
              loadingSummary={loadingSummary}
              summaryError={summaryError}
              isLoggingQuick={isLoggingQuick}
              onRefreshSummary={() => void loadIncidentSummary()}
              onQuickLogScenario={() => void handleQuickLogScenario()}
              onDeleteLog={handleDeleteLog}
              onSaveWatchlist={handleSaveWatchlist}
              thresholdOverrides={thresholdOverrides}
              loadingThresholds={loadingThresholds}
              thresholdsError={thresholdsError}
              onSaveThreshold={handleSaveStationThreshold}
              onResetThreshold={handleResetStationThreshold}
              onFocusStation={handleFocusStationByKey}
              onFocusBusById={handleFocusBusById}
              onFocusDetour={handleFocusDetour}
              onCopyAlert={handleCopyAlertFromTrace}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
