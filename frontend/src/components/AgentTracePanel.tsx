"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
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
    return `${corridor} (${km} km, +${mins}m • ${src})`;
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
  const [copiedLang, setCopiedLang] = useState<"en" | "bm" | null>(null);

  const skillBySlug = new Map(skills.map((s) => [s.slug, s]));

  const handleCopy = async (lang: "en" | "bm", text: string) => {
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

      {/* 3-Step 1-to-1 Antigravity Skill Trace */}
      <div className="space-y-2">
        {steps.map((step) => {
          const skillDef = skillBySlug.get(step.skill);
          const isOpen = openSkillSlug === step.skill;
          const summaryLine = summarizeStepOutput(step);

          const statusPill =
            step.status === "done"
              ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
              : step.status === "running"
                ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                : "border-slate-700 bg-slate-900 text-slate-400";

          return (
            <div
              key={step.skill}
              className={`rounded-lg border transition-colors ${
                step.status === "running"
                  ? "border-sky-500/50 bg-sky-950/20"
                  : step.status === "done"
                    ? "border-slate-800 bg-slate-900/75"
                    : "border-slate-800/70 bg-slate-950/60"
              }`}
            >
              <div className="p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-800 font-mono text-[11px] font-bold text-slate-200">
                      {step.step}
                    </span>
                    <span className="truncate text-xs font-semibold text-slate-100">{step.agent}</span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {step.latency_ms !== undefined && (
                      <span className="font-mono text-[10px] text-slate-400">{step.latency_ms}ms</span>
                    )}
                    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusPill}`}>
                      {step.status === "running" && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                      {step.status === "done" && <CheckCircle2 className="h-2.5 w-2.5" />}
                      {step.status.toUpperCase()}
                    </span>
                  </div>
                </div>

                {/* 1-to-1 Skill Path & Tool Call */}
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <code className="rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300/90">
                    {step.skill_path}
                  </code>
                  <button
                    type="button"
                    onClick={() => setOpenSkillSlug(isOpen ? null : step.skill)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <FileCode2 className="h-3 w-3" />
                    SKILL.md
                    {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                </div>

                <div className="mt-1 font-mono text-[10px] text-slate-400">
                  tool: <span className="text-sky-300">{step.tool}()</span>
                </div>

                {summaryLine && (
                  <div className="mt-2 rounded border border-slate-800 bg-slate-950/80 px-2 py-1.5 text-[11px] text-slate-200">
                    {summaryLine}
                  </div>
                )}
              </div>

              {/* Expandable live SKILL.md viewer for pitch video proof */}
              {isOpen && skillDef && (
                <div className="border-t border-slate-800 bg-slate-950/95 p-2.5">
                  <pre className="max-h-44 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-slate-300">
                    {skillDef.content}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bilingual Commuter & Rider Dispatch Advisories */}
      <div className="space-y-2 border-t border-slate-800/90 pt-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
            <ShieldAlert className="h-3.5 w-3.5" />
            Bilingual Dispatch Advisories (EN / BM)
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
            <div className="rounded-lg border border-red-500/30 bg-red-950/20 p-2.5">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-red-300">
                  English — Commuters & Grab/Foodpanda Riders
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

            <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2.5">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  Bahasa Melayu — Penumpang & Penunggang P-Hailing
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
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400">
            Toggle <strong className="text-amber-300">Heavy Rain</strong> or{" "}
            <strong className="text-red-400">Flash Flood</strong> above to trigger the autonomous
            OSRM detour &amp; bilingual EN/BM dispatch agent.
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
