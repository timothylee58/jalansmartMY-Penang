import type {
  DetourMapUpdate,
  FusionPayload,
  ScenarioMode,
  SkillDefinition,
} from "@/types/telemetry";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ??
  (typeof window !== "undefined" && window.location.hostname.endsWith(".run.app")
    ? ""
    : "https://jalansmart-my-779861958572.asia-southeast1.run.app");

export async function fetchFusionTelemetry(refresh = false): Promise<FusionPayload> {
  const res = await fetch(`${API_BASE_URL}/api/telemetry/fusion?refresh=${refresh}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Telemetry fusion failed (${res.status})`);
  }
  return res.json();
}

export async function setSimulatorScenario(scenario: ScenarioMode): Promise<FusionPayload> {
  const res = await fetch(`${API_BASE_URL}/api/simulator/scenario`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scenario }),
  });
  if (!res.ok) {
    throw new Error(`Simulator update failed (${res.status})`);
  }
  return res.json();
}

export async function fetchSkills(): Promise<SkillDefinition[]> {
  const res = await fetch(`${API_BASE_URL}/api/skills`, { cache: "no-store" });
  if (!res.ok) {
    return [];
  }
  const data = await res.json();
  return data.skills ?? [];
}

export interface StreamHandlers {
  onStart?: (data: { message: string; orchestrator_mode?: string; model?: string }) => void;
  onAgentStep?: (data: {
    step: number;
    agent: string;
    skill?: string;
    skill_path?: string;
    tool: string;
    args: Record<string, unknown>;
    status: string;
  }) => void;
  onToolResult?: (data: {
    step: number;
    agent: string;
    skill?: string;
    skill_path?: string;
    tool: string;
    latency_ms: number;
    output: Record<string, unknown>;
  }) => void;
  onMapUpdate?: (data: DetourMapUpdate) => void;
  onFinalSummary?: (data: { summary: string; orchestrator_mode?: string; timestamp: number }) => void;
  onError?: (err: Error) => void;
}

export async function streamAgentDispatch(
  params: { scenario?: ScenarioMode; query?: string },
  handlers: StreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/agent/dispatch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scenario: params.scenario,
      query:
        params.query ||
        "Assess Penang flash-flood risk, identify stranded Rapid Penang buses, and dispatch road-snapped OSRM detours with EN/BM advisories.",
    }),
    signal,
  });

  if (!res.ok || !res.body) {
    throw new Error(`Agent SSE dispatch failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const rawEvents = buffer.split("\n\n");
    buffer = rawEvents.pop() ?? "";

    for (const block of rawEvents) {
      let eventName = "message";
      const dataLines: string[] = [];

      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (!dataLines.length) continue;
      const payload = JSON.parse(dataLines.join("\n"));

      if (eventName === "orchestrator_start") {
        handlers.onStart?.(payload);
      } else if (eventName === "agent_step") {
        handlers.onAgentStep?.(payload);
      } else if (eventName === "tool_result") {
        handlers.onToolResult?.(payload);
      } else if (eventName === "map_update") {
        handlers.onMapUpdate?.(payload);
      } else if (eventName === "final_summary") {
        handlers.onFinalSummary?.(payload);
      }
    }
  }
}
