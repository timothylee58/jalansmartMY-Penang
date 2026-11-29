"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bus,
  CloudRain,
  Play,
  RefreshCw,
  ShieldCheck,
  Waves,
} from "lucide-react";
import AgentTracePanel from "@/components/AgentTracePanel";
import PenangTelemetryMap from "@/components/PenangTelemetryMap";
import {
  fetchFusionTelemetry,
  fetchSkills,
  setSimulatorScenario,
  streamAgentDispatch,
} from "@/lib/api";
import {
  buildFallbackFusion,
  FALLBACK_SKILLS,
  runSimulatedAgentStream,
} from "@/lib/fallbackDemo";
import type {
  AgentTraceStep,
  DetourMapUpdate,
  FusionPayload,
  ScenarioMode,
  SkillDefinition,
} from "@/types/telemetry";

const INITIAL_STEPS: AgentTraceStep[] = [
  {
    step: 1,
    agent: "Hydrology Sentinel Agent",
    skill: "hydrology-sentinel",
    skill_path: ".agent/skills/hydrology-sentinel/SKILL.md",
    tool: "hydrology_sentinel_check",
    status: "idle",
  },
  {
    step: 2,
    agent: "Transit Telemetry Analyst",
    skill: "transit-telemetry-analyst",
    skill_path: ".agent/skills/transit-telemetry-analyst/SKILL.md",
    tool: "transit_telemetry_impact",
    status: "idle",
  },
  {
    step: 3,
    agent: "Route & Alert Dispatcher",
    skill: "route-dispatcher",
    skill_path: ".agent/skills/route-dispatcher/SKILL.md",
    tool: "dispatcher_compute_reroute",
    status: "idle",
  },
];

const SCENARIO_BUTTONS: Array<{
  mode: ScenarioMode;
  label: string;
  activeClass: string;
}> = [
  {
    mode: "NORMAL",
    label: "Normal",
    activeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/50",
  },
  {
    mode: "HEAVY_RAIN",
    label: "Heavy Rain",
    activeClass: "bg-amber-500/20 text-amber-300 border-amber-500/50",
  },
  {
    mode: "FLASH_FLOOD_DANGER",
    label: "Flash Flood",
    activeClass: "bg-red-500/25 text-red-200 border-red-500/60",
  },
];

export default function JalanSmartDashboard() {
  const [fusion, setFusion] = useState<FusionPayload | null>(null);
  const [skills, setSkills] = useState<SkillDefinition[]>(FALLBACK_SKILLS);
  const [steps, setSteps] = useState<AgentTraceStep[]>(INITIAL_STEPS);
  const [detour, setDetour] = useState<DetourMapUpdate | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isUpdatingScenario, setIsUpdatingScenario] = useState(false);
  const [autoDispatch, setAutoDispatch] = useState(true);
  const [orchestratorMode, setOrchestratorMode] = useState<string | null>(null);
  const [totalDurationMs, setTotalDurationMs] = useState<number | null>(null);
  const [backendStatus, setBackendStatus] = useState<"connected" | "fallback">("fallback");

  const abortRef = useRef<AbortController | null>(null);
  const scenarioRef = useRef<ScenarioMode>("NORMAL");

  const loadFusion = useCallback(async (refresh = false) => {
    try {
      const data = await fetchFusionTelemetry(refresh);
      scenarioRef.current = data.scenario;
      setFusion(data);
      setBackendStatus("connected");
    } catch {
      setBackendStatus("fallback");
      setFusion((prev) => buildFallbackFusion(prev?.scenario ?? scenarioRef.current));
    }
  }, []);

  useEffect(() => {
    loadFusion(false);
    fetchSkills()
      .then((loaded) => {
        if (loaded.length > 0) setSkills(loaded);
      })
      .catch(() => {});

    const interval = setInterval(() => {
      loadFusion(false);
    }, 25000);

    return () => clearInterval(interval);
  }, [loadFusion]);

  const runAgentSweep = useCallback(async (scenarioOverride?: ScenarioMode) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const targetScenario = scenarioOverride ?? scenarioRef.current;

    setIsStreaming(true);
    setDetour(null);
    setSummary(null);
    setTotalDurationMs(null);
    setSteps(INITIAL_STEPS.map((s) => ({ ...s, status: "idle", latency_ms: undefined, output: undefined })));

    const t0 = performance.now();

    const handlers = {
      onStart: (data: { message: string; orchestrator_mode?: string; model?: string }) => {
        if (data.orchestrator_mode) setOrchestratorMode(data.orchestrator_mode);
      },
      onAgentStep: (evt: {
        step: number;
        agent: string;
        skill?: string;
        skill_path?: string;
        tool: string;
        args: Record<string, unknown>;
        status: string;
      }) => {
        setSteps((prev) =>
          prev.map((item) =>
            item.tool === evt.tool
              ? {
                  ...item,
                  status: "running",
                  args: evt.args,
                  skill: evt.skill || item.skill,
                  skill_path: evt.skill_path || item.skill_path,
                }
              : item
          )
        );
      },
      onToolResult: (evt: {
        step: number;
        agent: string;
        skill?: string;
        skill_path?: string;
        tool: string;
        latency_ms: number;
        output: Record<string, unknown>;
      }) => {
        setSteps((prev) =>
          prev.map((item) =>
            item.tool === evt.tool
              ? {
                  ...item,
                  status: "done",
                  latency_ms: evt.latency_ms,
                  output: evt.output,
                }
              : item
          )
        );
      },
      onMapUpdate: (update: DetourMapUpdate) => {
        setDetour(update);
      },
      onFinalSummary: (finalEvt: { summary: string; orchestrator_mode?: string; timestamp: number }) => {
        setSummary(finalEvt.summary);
        if (finalEvt.orchestrator_mode) setOrchestratorMode(finalEvt.orchestrator_mode);
        setTotalDurationMs(Math.round(performance.now() - t0));
      },
    };

    try {
      await streamAgentDispatch({ scenario: targetScenario }, handlers, controller.signal);
      setBackendStatus("connected");
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setBackendStatus("fallback");
        try {
          await runSimulatedAgentStream(targetScenario, handlers, controller.signal);
        } catch {
          // Aborted by a newer trigger
        }
      }
    } finally {
      setIsStreaming(false);
    }
  }, []);

  const handleScenarioChange = async (mode: ScenarioMode) => {
    setIsUpdatingScenario(true);
    scenarioRef.current = mode;

    try {
      const updated = await setSimulatorScenario(mode);
      setFusion(updated);
      setBackendStatus("connected");
    } catch {
      setBackendStatus("fallback");
      setFusion(buildFallbackFusion(mode));
    } finally {
      setIsUpdatingScenario(false);
    }

    if (mode === "NORMAL") {
      abortRef.current?.abort();
      setDetour(null);
      setSummary(null);
      setTotalDurationMs(null);
      setSteps(INITIAL_STEPS);
    } else if (autoDispatch) {
      void runAgentSweep(mode);
    }
  };

  const activeScenario: ScenarioMode = fusion?.scenario ?? "NORMAL";
  const alertStatus = fusion?.overall_alert ?? "NORMAL";

  return (
    <div className="flex min-h-screen flex-col bg-[#090d16] text-slate-100">
      {/* Top Command Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-[#0b101d]/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3">
          {/* Brand + Live KPI Strip */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/35 bg-sky-500/15 text-sky-400">
                <Waves className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base font-bold tracking-tight text-white">JalanSmart MY</h1>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                    George Town • DevFest 2026
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      backendStatus === "connected"
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        backendStatus === "connected" ? "bg-emerald-400" : "bg-amber-400"
                      }`}
                    />
                    {backendStatus === "connected" ? "Backend: Connected" : "Demo Fallback Mode"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Live Flood-to-Transit Fusion &amp; Autonomous OSRM Dispatch
                </p>
              </div>
            </div>

            {/* Live Status Pills */}
            <div className="hidden items-center gap-2 border-l border-slate-800 pl-4 lg:flex">
              <div
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${
                  alertStatus === "DANGER"
                    ? "border-red-500/45 bg-red-500/15 text-red-300"
                    : alertStatus === "WARNING"
                      ? "border-amber-500/45 bg-amber-500/15 text-amber-300"
                      : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                }`}
              >
                {alertStatus === "NORMAL" ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                JPS: {alertStatus}
              </div>

              <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-xs text-slate-300">
                <Bus className="h-3.5 w-3.5 text-sky-400" />
                <span>
                  <strong className="text-white">{fusion?.summary.total_buses ?? 0}</strong> Tracked
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-xs text-slate-300">
                <Activity className="h-3.5 w-3.5 text-red-400" />
                <span>
                  <strong className={fusion?.summary.impacted_buses ? "text-red-300" : "text-white"}>
                    {fusion?.summary.impacted_buses ?? 0}
                  </strong>{" "}
                  Impacted
                </span>
              </div>
            </div>
          </div>

          {/* Right Controls: Stage Simulator + Agent Dispatch */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-1">
              <span className="hidden items-center gap-1 px-2 text-[11px] font-medium text-slate-400 sm:inline-flex">
                <CloudRain className="h-3.5 w-3.5 text-sky-400" />
                Stage Simulator
              </span>
              {SCENARIO_BUTTONS.map((btn) => {
                const isActive = activeScenario === btn.mode;
                return (
                  <button
                    key={btn.mode}
                    type="button"
                    disabled={isUpdatingScenario}
                    onClick={() => handleScenarioChange(btn.mode)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
                      isActive
                        ? btn.activeClass
                        : "border-transparent text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            <label className="hidden cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-300 sm:inline-flex">
              <input
                type="checkbox"
                checked={autoDispatch}
                onChange={(e) => setAutoDispatch(e.target.checked)}
                className="h-3.5 w-3.5 accent-sky-500"
              />
              Auto-Dispatch
            </label>

            <button
              type="button"
              disabled={isStreaming}
              onClick={() => runAgentSweep(activeScenario)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400 disabled:opacity-60"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {isStreaming ? "Dispatching…" : "Dispatch Agent"}
            </button>

            <button
              type="button"
              onClick={() => loadFusion(true)}
              title="Refresh live GTFS-RT feed"
              className="inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Workspace: Feature 1 Map + Feature 2 SSE Agent Trace */}
      <main className="mx-auto grid w-full max-w-[1680px] flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12">
        <section className="flex flex-col lg:col-span-8 lg:h-[calc(100vh-88px)]">
          <PenangTelemetryMap fusion={fusion} detour={detour} />
        </section>

        <section className="lg:col-span-4 lg:h-[calc(100vh-88px)]">
          <AgentTracePanel
            steps={steps}
            skills={skills}
            detour={detour}
            summary={summary}
            isStreaming={isStreaming}
            orchestratorMode={orchestratorMode}
            totalDurationMs={totalDurationMs}
          />
        </section>
      </main>
    </div>
  );
}
