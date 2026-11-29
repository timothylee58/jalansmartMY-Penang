import { useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Loader2,
  MessageSquare,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AgentSkillDoc,
  AgentTraceStep,
  BusVehicle,
  FinalSummaryPayload,
  HydrologyStation,
  IncidentSummaryResponse,
  SavedDispatchLog,
  ScenarioType,
  StationThresholdOverride,
  StationWatchlistEntry,
} from '../types/telemetry.ts';
import { getBusRegion } from '../utils/telemetry.ts';
import { GeminiOpsChat } from './GeminiOpsChat.tsx';
import { IncidentSummaryChart } from './IncidentSummaryChart.tsx';
import { InteractiveToolOutput } from './InteractiveToolOutput.tsx';
import { StationThresholdConfig } from './StationThresholdConfig.tsx';

interface AgentTraceSidebarProps {
  traceSteps: AgentTraceStep[];
  orchestratorMessage: string | null;
  orchestratorModel: string;
  agentSkills: AgentSkillDoc[];
  isStreaming: boolean;
  finalSummary: FinalSummaryPayload | null;
  activeScenario: ScenarioType;
  buses: BusVehicle[];
  stations: HydrologyStation[];
  impactedBusIds: string[];
  userEmail: string | null;
  onSignIn: () => void;
  savedLogs: SavedDispatchLog[];
  watchlists: StationWatchlistEntry[];
  loadingLogs: boolean;
  logsError: string | null;
  incidentSummary: IncidentSummaryResponse;
  loadingSummary: boolean;
  summaryError: string | null;
  isLoggingQuick: boolean;
  onRefreshSummary: () => void;
  onQuickLogScenario: () => void;
  onDeleteLog: (id: number) => Promise<void>;
  onSaveWatchlist: (stationKey: string, alertLevelM: number, notes: string) => Promise<void>;
  thresholdOverrides: StationThresholdOverride[];
  loadingThresholds: boolean;
  thresholdsError: string | null;
  onSaveThreshold: (stationKey: string, dangerThresholdM: number) => Promise<void>;
  onResetThreshold: (stationKey: string) => Promise<void>;
  onFocusStation?: (stationKey: string) => void;
  onFocusBusById?: (vehicleId: string) => void;
  onFocusDetour?: () => void;
  onCopyAlert?: () => Promise<boolean> | boolean;
}

export function AgentTraceSidebar({
  traceSteps,
  orchestratorMessage,
  orchestratorModel,
  agentSkills,
  isStreaming,
  finalSummary,
  activeScenario,
  buses,
  stations,
  impactedBusIds,
  userEmail,
  onSignIn,
  savedLogs,
  watchlists,
  loadingLogs,
  logsError,
  incidentSummary,
  loadingSummary,
  summaryError,
  isLoggingQuick,
  onRefreshSummary,
  onQuickLogScenario,
  onDeleteLog,
  onSaveWatchlist,
  thresholdOverrides,
  loadingThresholds,
  thresholdsError,
  onSaveThreshold,
  onResetThreshold,
  onFocusStation,
  onFocusBusById,
  onFocusDetour,
  onCopyAlert,
}: AgentTraceSidebarProps) {
  const [activeTab, setActiveTab] = useState<'trace' | 'analytics' | 'config' | 'copilot'>('trace');
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({
    1: true,
    2: true,
    3: true,
  });
  const [showSkillsDrawer, setShowSkillsDrawer] = useState(false);
  const [expandedSkillSlug, setExpandedSkillSlug] = useState<string | null>(null);

  const busRegionCounts = useMemo(() => {
    let island = 0;
    let mainland = 0;
    for (const bus of buses) {
      if (getBusRegion(bus) === 'mainland') mainland += 1;
      else island += 1;
    }
    return { island, mainland };
  }, [buses]);

  // Watchlist form state
  const [selectedStationKey, setSelectedStationKey] = useState('SG_PINANG');
  const [customThreshold, setCustomThreshold] = useState('2.35');
  const [watchNotes, setWatchNotes] = useState('');
  const [watchlistSaving, setWatchlistSaving] = useState(false);
  const [watchlistError, setWatchlistError] = useState<string | null>(null);

  const toggleStep = (step: number) => {
    setExpandedSteps((prev) => ({
      ...prev,
      [step]: !(prev[step] ?? true),
    }));
  };

  const handleWatchlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWatchlistError(null);
    const parsed = Number.parseFloat(customThreshold);
    if (!Number.isFinite(parsed) || parsed < 0.2 || parsed > 20) {
      setWatchlistError('Enter a valid water threshold between 0.2m and 20.0m.');
      return;
    }
    setWatchlistSaving(true);
    try {
      await onSaveWatchlist(selectedStationKey, parsed, watchNotes);
      setWatchNotes('');
    } catch (err) {
      setWatchlistError(err instanceof Error ? err.message : 'Unable to save watch threshold.');
    } finally {
      setWatchlistSaving(false);
    }
  };

  const headerTitle =
    activeTab === 'trace'
      ? 'Agent Orchestration Trace'
      : activeTab === 'analytics'
        ? 'Incident Analytics & Log'
        : activeTab === 'config'
          ? 'Hydrology Threshold Config'
          : 'Gemini Ops Copilot';

  const headerBadge =
    activeTab === 'trace'
      ? orchestratorModel
      : activeTab === 'analytics'
        ? `${incidentSummary.total} logged`
        : activeTab === 'config'
          ? `${stations.length} gauges`
          : 'Maps Grounded';

  return (
    <aside
      aria-label="Agent Orchestration Trace, Incident Analytics, Station Configuration, and Ops Copilot"
      className="flex h-full min-h-[460px] flex-col overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/65"
    >
      {/* Top Header + 4-Tab Switcher */}
      <div className="border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Cpu className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold text-slate-100">{headerTitle}</h2>
          </div>
          <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-300 whitespace-nowrap shrink-0 tabular-nums">
            {headerBadge}
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Command Sidebar Views"
          className="mt-2.5 grid grid-cols-4 gap-1 rounded-lg bg-slate-950/90 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trace'}
            onClick={() => setActiveTab('trace')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'trace'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
            Trace
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'analytics'}
            onClick={() => setActiveTab('analytics')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'analytics'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="h-3 w-3 shrink-0" aria-hidden="true" />
            Analytics
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'config'}
            onClick={() => setActiveTab('config')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'config'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
            Config
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'copilot'}
            onClick={() => setActiveTab('copilot')}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'copilot'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
            Copilot
          </button>
        </div>
      </div>

      {activeTab === 'trace' ? (
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Orchestrator status banner + Live .agent/skills inspector toggle */}
          {(orchestratorMessage || agentSkills.length > 0) && (
            <div className="border-b border-slate-800/70 bg-slate-950/60 px-4 py-2 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                <div className="flex items-center gap-2 min-w-0">
                  {isStreaming ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  )}
                  <span className="truncate">
                    {orchestratorMessage ?? 'Vertex AI orchestrator ready'}
                  </span>
                </div>
                {agentSkills.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSkillsDrawer((prev) => !prev)}
                    aria-expanded={showSkillsDrawer}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-300 hover:border-sky-500/50 hover:text-sky-200 whitespace-nowrap"
                  >
                    <BookOpen className="h-3 w-3" aria-hidden="true" />
                    Skills ({agentSkills.length})
                  </button>
                )}
              </div>

              {showSkillsDrawer && agentSkills.length > 0 && (
                <div
                  data-testid="agent-skills-inspector"
                  className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-2"
                >
                  {agentSkills.map((sk) => {
                    const isOpen = expandedSkillSlug === sk.slug;
                    return (
                      <div key={sk.slug} className="rounded border border-slate-800/80 bg-slate-900/70 p-2">
                        <button
                          type="button"
                          onClick={() => setExpandedSkillSlug(isOpen ? null : sk.slug)}
                          className="flex w-full items-center justify-between gap-2 text-left"
                        >
                          <div className="min-w-0">
                            <span className="font-mono text-[10.5px] font-bold text-emerald-400">
                              [{sk.step}] {sk.agent_label}
                            </span>
                            <div className="truncate font-mono text-[9.5px] text-slate-400">
                              {sk.path}
                            </div>
                          </div>
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                        </button>
                        {isOpen && (
                          <pre className="command-scroll mt-2 max-h-32 overflow-auto rounded bg-slate-950 p-2 font-mono text-[10px] leading-relaxed text-slate-300 whitespace-pre-wrap">
                            {sk.content}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Vertical Timeline of Streamed Steps with Interactive Tool Output */}
          <div
            data-testid="agent-trace-timeline"
            className="command-scroll flex-1 space-y-3 overflow-y-auto p-4"
          >
            {traceSteps.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-5 text-center">
                <p className="text-xs font-medium text-slate-300">
                  Awaiting Multi-Agent Sweep
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Select a Stage Simulator scenario above or press Run Sweep to stream specialist
                  hydrology, transit, and reroute steps.
                </p>
              </div>
            ) : (
              traceSteps.map((item) => {
                const expanded = expandedSteps[item.step] ?? true;
                return (
                  <div
                    key={item.step}
                    data-testid={`trace-step-${item.step}`}
                    className="rounded-lg border border-slate-800/90 bg-slate-950/75 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-emerald-400 tabular-nums">
                            [{item.step}]
                          </span>
                          <span className="truncate text-xs font-semibold text-slate-100">
                            {item.agent}
                          </span>
                        </div>
                        <code className="mt-1 block truncate font-mono text-[11px] text-sky-300">
                          {item.tool}()
                        </code>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.status === 'running' ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-300">
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            running
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-400 tabular-nums">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {item.latency_ms ?? 0}ms
                          </span>
                        )}
                      </div>
                    </div>

                    {item.output !== undefined && (
                      <div className="mt-2 border-t border-slate-800/70 pt-2">
                        <button
                          type="button"
                          onClick={() => toggleStep(item.step)}
                          aria-expanded={expanded}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-slate-200"
                        >
                          {expanded ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Interactive Tool Result
                        </button>

                        {expanded && (
                          <InteractiveToolOutput
                            tool={item.tool}
                            output={item.output}
                            islandBusCount={busRegionCounts.island}
                            mainlandBusCount={busRegionCounts.mainland}
                            onFocusStation={onFocusStation}
                            onEditThresholds={() => setActiveTab('config')}
                            onFocusBusById={onFocusBusById}
                            onFocusDetour={onFocusDetour}
                            onCopyAlert={onCopyAlert}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Highlighted Orchestrator Synthesis Card */}
          <div className="border-t border-slate-800/80 bg-slate-950/90 p-3.5">
            <div
              data-testid="orchestrator-synthesis"
              className={`rounded-lg border p-3 ${
                finalSummary
                  ? 'border-emerald-500/45 bg-emerald-950/25'
                  : 'border-slate-800 bg-slate-900/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-300">
                  Orchestrator Synthesis
                </span>
                {finalSummary && (
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {new Date(
                      finalSummary.timestamp < 1e12
                        ? finalSummary.timestamp * 1000
                        : finalSummary.timestamp,
                    ).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                )}
              </div>
              <p className="command-scroll mt-1.5 max-h-28 overflow-y-auto whitespace-pre-line text-xs leading-relaxed text-slate-200">
                {finalSummary
                  ? finalSummary.summary.replace(/#{1,4}\s*/g, '').replace(/\*\*/g, '')
                  : isStreaming
                    ? 'Synthesizing hydrology readings, impacted bus positions, and OSRM bypass routes…'
                    : 'Run a sweep to generate a real-time corridor synthesis.'}
              </p>
            </div>
          </div>
        </div>
      ) : activeTab === 'config' ? (
        <StationThresholdConfig
          stations={stations}
          overrides={thresholdOverrides}
          loading={loadingThresholds}
          error={thresholdsError}
          isAuthenticated={Boolean(userEmail)}
          onSignIn={onSignIn}
          onSaveThreshold={onSaveThreshold}
          onResetThreshold={onResetThreshold}
        />
      ) : activeTab === 'analytics' ? (
        /* Incident Scenario Distribution Chart, Watchlist & Saved Dispatch Log */
        <div className="command-scroll flex-1 space-y-4 overflow-y-auto p-4">
          <IncidentSummaryChart
            summary={incidentSummary}
            loading={loadingSummary}
            error={summaryError}
            isAuthenticated={Boolean(userEmail)}
            activeScenario={activeScenario}
            isLoggingQuick={isLoggingQuick}
            onRefresh={onRefreshSummary}
            onSignIn={onSignIn}
            onQuickLogScenario={onQuickLogScenario}
          />

          {userEmail && (
            <>
              {/* Station Watchlist Form */}
              <form
                onSubmit={handleWatchlistSubmit}
                className="rounded-lg border border-slate-800 bg-slate-950/75 p-3 space-y-2.5"
              >
                <div className="text-xs font-semibold text-slate-100">
                  Station Custom Alert Threshold
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="watchlist-station"
                      className="block text-[11px] text-slate-400"
                    >
                      JPS Station
                    </label>
                    <select
                      id="watchlist-station"
                      value={selectedStationKey}
                      onChange={(e) => setSelectedStationKey(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    >
                      {stations.map((s) => (
                        <option key={s.station_key} value={s.station_key}>
                          {s.station_key}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="watchlist-level"
                      className="block text-[11px] text-slate-400"
                    >
                      Alert Level (m)
                    </label>
                    <input
                      id="watchlist-level"
                      type="number"
                      step="0.05"
                      min="0.2"
                      max="20"
                      value={customThreshold}
                      onChange={(e) => setCustomThreshold(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-800 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 tabular-nums focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="watchlist-notes" className="block text-[11px] text-slate-400">
                    Dispatch Note (Optional)
                  </label>
                  <input
                    id="watchlist-notes"
                    type="text"
                    value={watchNotes}
                    onChange={(e) => setWatchNotes(e.target.value)}
                    placeholder="e.g. Pre-stage Route 301 bypass"
                    className="mt-1 w-full rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                {watchlistError && (
                  <p className="text-[11px] text-red-400">{watchlistError}</p>
                )}
                <button
                  type="submit"
                  disabled={watchlistSaving}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  {watchlistSaving ? 'Saving Threshold…' : 'Save Watch Threshold'}
                </button>

                {watchlists.length > 0 && (
                  <div className="space-y-1 border-t border-slate-800/80 pt-2">
                    {watchlists.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between text-[11px] text-slate-300"
                      >
                        <span className="font-mono font-semibold text-sky-300">
                          {w.stationKey}
                        </span>
                        <span className="font-mono tabular-nums text-amber-300">
                          Alert @ {w.customAlertLevelM.toFixed(2)}m
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </form>

              {/* Saved Dispatch Logs */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">Saved Dispatch History</h3>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {savedLogs.length} records
                  </span>
                </div>

                {logsError && (
                  <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                    {logsError}
                  </div>
                )}

                {loadingLogs ? (
                  <div className="flex items-center justify-center py-6 text-xs text-slate-400">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading dispatch records…
                  </div>
                ) : savedLogs.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-4 text-center text-xs text-slate-400">
                    No advisories logged yet. Click Log Current above or trigger a Heavy Rain /
                    Flash Flood sweep and click Log Advisory.
                  </div>
                ) : (
                  savedLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/75 p-3 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              log.scenario === 'FLASH_FLOOD_DANGER'
                                ? 'text-red-400'
                                : log.scenario === 'HEAVY_RAIN'
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {log.scenario}
                          </span>
                          <span className="mx-1.5 text-slate-600">·</span>
                          <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                            {log.stationKey} ({log.waterLevelM.toFixed(2)}m)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDeleteLog(log.id)}
                          aria-label={`Delete dispatch log ${log.id}`}
                          className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-800 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="text-xs leading-relaxed text-slate-300 line-clamp-3">
                        {log.summary}
                      </p>
                      <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono tabular-nums">
                        <span>
                          Impacted: {log.impactedBusIds.length > 0 ? log.impactedBusIds.join(', ') : 'None'}
                        </span>
                        <span>
                          {new Date(log.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <GeminiOpsChat
          activeScenario={activeScenario}
          buses={buses}
          stations={stations}
          impactedBusIds={impactedBusIds}
        />
      )}
    </aside>
  );
}
