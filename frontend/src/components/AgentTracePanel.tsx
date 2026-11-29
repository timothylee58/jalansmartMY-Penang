"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bike,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  FileCode2,
  Loader2,
  RadioTower,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type { AgentTraceStep, DetourMapUpdate, SkillDefinition } from "@/types/telemetry";

interface AgentTracePanelProps {
  steps: AgentTraceStep[];
  skills: SkillDefinition[];
  detour: DetourMapUpdate | null;
  summary: string | null;
  isStreaming: boolean;
  orchestratorMode: string | null;
  totalDurationMs: number | null;
}

function summarizeStepOutput(step: AgentTraceStep): string | null {
  if (!step.output) return null;
  const out = step.output;

  if (step.tool === "hydrology_sentinel_check") {
    const stations = Array.isArray(out.stations) ? out.stations : [];
    const flagged = stations
      .filter((s: Record<string, unknown>) => s.status !== "NORMAL")
      .map((s: Record<string, unknown>) => `${s.station_key} ${s.water_level_m}m (${s.status})`);
    return flagged.length ? flagged.join(" • ") : "All stations NORMAL";
  }

  if (step.tool === "transit_telemetry_impact") {
    const impacted = Number(out.impacted_bus_count ?? 0);
    const total = Number(out.total_active_buses_tracked ?? 0);
    const buses = Array.isArray(out.impacted_buses) ? out.impacted_buses : [];
    const routes = Array.from(new Set(buses.map((b: Record<string, unknown>) => String(b.route_id))));
    return impacted > 0
      ? `${impacted}/${total} buses flagged • Routes: ${routes.join(", ")}`
      : `0/${total} buses impacted`;
  }

  if (step.tool === "dispatcher_compute_reroute") {
    const corridor = String(out.bypass_corridor ?? "");
    const km = out.detour_distance_km ?? "";
    const mins = out.added_travel_time_mins ?? "";
    const src = out.routing_source === "osrm_live_road_snapped" ? "OSRM Live" : "Static Fallback";
    const agile = out.agile_bypass as Record<string, unknown> | undefined;
    return `${corridor} (${km} km, +${mins}m • ${src})${
      agile ? ` | Riders: ${String(agile.corridor)}` : ""
    }`;
  }

  return null;
}

export default function AgentTracePanel({
  steps,
  skills,
  detour,
  summary,
  isStreaming,
  orchestratorMode,
  totalDurationMs,
}: AgentTracePanelProps) {
  const [openSkillSlug, setOpenSkillSlug] = useState<string | null>(null);
  const [openJsonSlug, setOpenJsonSlug] = useState<string | null>(null);
  const [copiedLang, setCopiedLang] = useState<"en" | "bm" | "zh" | null>(null);

  const skillBySlug = new Map(skills.map((s) => [s.slug, s]));

  const handleCopy = async (lang: "en" | "bm" | "zh", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLang(lang);
      setTimeout(() => setCopiedLang(null), 1500);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  return (
    <aside className="flex h-full flex-col gap-3 overflow-y-auto rounded-xl border border-slate-800/90 bg-[#0d1322] p-3.5">
      {/* Feature 2 Header */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-800/90 pb-3">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-400">
            <Sparkles className="h-3.5 w-3.5" />
            Feature 2 • Autonomous Dispatch Agent
          </div>
          <h2 className="mt-0.5 text-sm font-semibold text-slate-100">
            Live SSE Trace ↔ <code className="text-emerald-300">.agent/skills/</code>
          </h2>
        </div>

        <div className="flex flex-col items-end gap-1">
          {orchestratorMode && (
            <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300">
              {orchestratorMode === "gemini_live"
                ? "Vertex AI • Gemini Flash"
                : orchestratorMode === "demo_fallback"
                  ? "Demo Fallback"
                  : "Deterministic Protocol"}
            </span>
          )}
          {totalDurationMs !== null && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400">
              <Clock className="h-3 w-3" />
              {(totalDurationMs / 1000).toFixed(2)}s
            </span>
          )}
        </div>
      </div>

      {/* Staggered Framer Motion 3-Step Antigravity Skill Trace */}
      <div className="space-y-2.5">
        <AnimatePresence>
          {steps.map((step, index) => {
            const skillDef = skillBySlug.get(step.skill);
            const isSkillOpen = openSkillSlug === step.skill;
            const isJsonOpen = openJsonSlug === step.skill;
            const summaryLine = summarizeStepOutput(step);

            const statusPill =
              step.status === "done"
                ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                : step.status === "running"
                  ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                  : "border-slate-700 bg-slate-900 text-slate-400";

            return (
              <motion.div
                key={step.skill}
                initial={{ opacity: 0, x: 30 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: index * 0.08, duration: 0.28 }}
                className={`rounded-lg border shadow-md transition-colors ${
                  step.status === "running"
                    ? "border-sky-500/55 bg-sky-950/25 shadow-sky-900/20"
                    : step.status === "done"
                      ? "border-slate-700/80 bg-slate-900/80"
                      : "border-slate-800/70 bg-slate-950/60"
                }`}
              >
                <div className="p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-800 font-mono text-[11px] font-bold text-sky-300">
                        {step.step}
                      </span>
                      <span className="truncate text-xs font-semibold text-slate-100">
                        {step.agent}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {step.latency_ms !== undefined && (
                        <span className="font-mono text-[10px] text-slate-400">
                          {step.latency_ms}ms
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusPill}`}
                      >
                        {step.status === "running" && (
                          <Loader2 className="h-2.5 w-2.5 animate-spin text-amber-400" />
                        )}
                        {step.status === "done" && <CheckCircle2 className="h-2.5 w-2.5" />}
                        {step.status.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  {/* 1-to-1 Skill Path & Toggles */}
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                    <code className="rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300/90">
                      {step.skill_path}
                    </code>
                    <div className="flex items-center gap-1">
                      {step.output && (
                        <button
                          type="button"
                          onClick={() => setOpenJsonSlug(isJsonOpen ? null : step.skill)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-sky-300/80 hover:bg-slate-800 hover:text-sky-200"
                        >
                          <Code2 className="h-3 w-3" />
                          JSON
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setOpenSkillSlug(isSkillOpen ? null : step.skill)}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      >
                        <FileCode2 className="h-3 w-3" />
                        SKILL.md
                        {isSkillOpen ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="mt-1 font-mono text-[10px] text-slate-400">
                    tool: <span className="text-sky-300">{step.tool}()</span>
                  </div>

                  {summaryLine && (
                    <div className="mt-2 rounded border border-slate-800 bg-slate-950/85 px-2 py-1.5 text-[11px] text-slate-200">
                      {summaryLine}
                    </div>
                  )}

                  {/* Animated Compact JSON Payload Drawer */}
                  <AnimatePresence>
                    {isJsonOpen && step.output && (
                      <motion.pre
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="mt-2 max-h-36 overflow-auto rounded-md border border-slate-800 bg-slate-950 p-2 font-mono text-[10px] text-sky-200/85"
                      >
                        {JSON.stringify(step.output, null, 2)}
                      </motion.pre>
                    )}
                  </AnimatePresence>
                </div>

                {/* Expandable live SKILL.md viewer for pitch video proof */}
                {isSkillOpen && skillDef && (
                  <div className="border-t border-slate-800 bg-slate-950/95 p-2.5">
                    <pre className="max-h-44 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-slate-300">
                      {skillDef.content}
                    </pre>
                  </div>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Multi-Modal LinkBike Handoff Card */}
      {detour?.multi_modal_handoff?.triggered && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-lg border border-indigo-500/40 bg-indigo-950/30 p-2.5"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-300">
            <Bike className="h-3.5 w-3.5 text-indigo-400" />
            Multi-Modal LinkBike Handoff
          </div>
          <p className="mt-1 text-xs leading-relaxed text-indigo-100">
            {detour.multi_modal_handoff.instruction}
          </p>
        </motion.div>
      )}

      {/* Trilingual Commuter & Rider Dispatch Advisories (EN / BM / ZH) */}
      <div className="space-y-2 border-t border-slate-800/90 pt-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
            <ShieldAlert className="h-3.5 w-3.5" />
            Trilingual Dispatch Advisories (EN / BM / 中文)
          </div>
          {isStreaming && (
            <span className="inline-flex items-center gap-1 text-[10px] text-sky-400">
              <RadioTower className="h-3 w-3 animate-pulse" />
              Streaming SSE…
            </span>
          )}
        </div>

        {detour ? (
          <div className="space-y-2">
            <div className="rounded-lg border border-red-500/35 bg-red-950/20 p-2.5">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-red-300">
                  English — Commuters &amp; Grab/Foodpanda Riders
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy("en", detour.advisory_en)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                >
                  <Copy className="h-3 w-3" />
                  {copiedLang === "en" ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-slate-100">{detour.advisory_en}</p>
            </div>

            <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 p-2.5">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  Bahasa Melayu — Penumpang &amp; Penunggang P-Hailing
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy("bm", detour.advisory_bm)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                >
                  <Copy className="h-3 w-3" />
                  {copiedLang === "bm" ? "Disalin" : "Salin"}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-slate-100">{detour.advisory_bm}</p>
            </div>

            {detour.advisory_zh && (
              <div className="rounded-lg border border-sky-500/35 bg-sky-950/20 p-2.5">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                    中文 — 槟城巴士乘客与外卖骑手警报
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy("zh", detour.advisory_zh || "")}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedLang === "zh" ? "已复制" : "复制"}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-slate-100">{detour.advisory_zh}</p>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400">
            Toggle <strong className="text-amber-300">Heavy Rain</strong> or{" "}
            <strong className="text-red-400">Flash Flood</strong> above to trigger dual OSRM
            detours, LinkBike handoff, and trilingual EN / BM / 中文 advisories.
          </div>
        )}
      </div>

      {/* Final Operational Summary */}
      {summary && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Orchestrator Operational Summary
          </div>
          <div className="whitespace-pre-line text-xs leading-relaxed text-slate-200">{summary}</div>
        </div>
      )}
    </aside>
  );
}
