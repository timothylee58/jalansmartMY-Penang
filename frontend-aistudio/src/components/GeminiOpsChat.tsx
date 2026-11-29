import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  ExternalLink,
  Loader2,
  MapPin,
  Send,
  Trash2,
  User,
} from 'lucide-react';
import type {
  BusVehicle,
  ChatMessage,
  ChatModelId,
  HydrologyStation,
  MapsGroundingLink,
  ScenarioType,
} from '../types/telemetry.ts';

interface GeminiOpsChatProps {
  activeScenario: ScenarioType;
  buses: BusVehicle[];
  stations: HydrologyStation[];
  impactedBusIds: string[];
}

const STARTER_PROMPTS = [
  'Nearest hospitals and flood relief shelters near Jalan P. Ramlee, George Town',
  'Suggest elevated bypass roads around Sungai Pinang for Rapid Penang Route 301',
  'Draft a short bilingual EN/BM SMS update for riders waiting at Komtar',
];

export function GeminiOpsChat({
  activeScenario,
  buses,
  stations,
  impactedBusIds,
}: GeminiOpsChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      model: 'gemini-4-hydrogen',
      text: 'Ready to assist with George Town transit operations, JPS river levels, bilingual rider advisories, and live Google Maps place lookups around Penang.',
      timestamp: Date.now(),
    },
  ]);
  const [input, setInput] = useState('');
  const [selectedModel, setSelectedModel] = useState<ChatModelId>('gemini-4-hydrogen');
  const [useMapsGrounding, setUseMapsGrounding] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(
    null,
  );

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  // Optionally request browser geolocation if available without blocking UI
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserLocation({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });
        },
        () => {
          // Default to George Town coordinates server-side
        },
        { timeout: 3000, maximumAge: 300000 },
      );
    }
  }, []);

  const buildTelemetryDigest = () => {
    const stationText = stations
      .map((s) => `${s.station_key}: ${s.water_level_m.toFixed(2)}m/${s.danger_threshold_m}m (${s.status})`)
      .join('; ');
    const busText = buses
      .map((b) => `${b.vehicle_id} Rt ${b.route} ${b.speed_kmh}km/h`)
      .join(', ');
    return `Stations [${stationText}] | Buses [${busText}] | Impacted [${impactedBusIds.join(', ') || 'None'}]`;
  };

  const sendMessage = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || isSending) {
      return;
    }

    setError(null);
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: Date.now(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setIsSending(true);

    try {
      const apiMessages = nextHistory
        .filter((m) => m.id !== 'welcome')
        .map((m) => ({ role: m.role, text: m.text }));

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: apiMessages,
          model: selectedModel,
          useMapsGrounding,
          scenario: activeScenario,
          userLocation,
          telemetryDigest: buildTelemetryDigest(),
        }),
      });

      const data = (await res.json()) as {
        reply?: string;
        model?: ChatModelId;
        mapLinks?: MapsGroundingLink[];
        error?: string;
      };

      if (!res.ok || !data.reply) {
        throw new Error(data.error || 'Unable to generate response right now.');
      }

      const botMsg: ChatMessage = {
        id: `model-${Date.now()}`,
        role: 'model',
        text: data.reply,
        model: data.model ?? selectedModel,
        mapLinks: data.mapLinks ?? [],
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Gemini Ops Copilot.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleClearThread = () => {
    setError(null);
    setMessages([
      {
        id: 'welcome',
        role: 'model',
        model: selectedModel,
        text: 'Conversation reset. Ask about George Town routes, flood bypasses, or nearby emergency places.',
        timestamp: Date.now(),
      },
    ]);
  };

  return (
    <div
      data-testid="gemini-ops-chat"
      className="flex flex-1 flex-col overflow-hidden"
    >
      {/* Model & Google Maps Grounding Controls */}
      <div className="flex items-center gap-1.5 border-b border-slate-800/80 bg-slate-950/70 px-3 py-2">
        <label htmlFor="chat-model-select" className="sr-only">
          Select Gemini model
        </label>
        <select
          id="chat-model-select"
          value={useMapsGrounding ? 'gemini-4-hydrogen' : selectedModel}
          disabled={useMapsGrounding}
          onChange={(e) => setSelectedModel(e.target.value as ChatModelId)}
          className="min-w-0 flex-1 truncate rounded-md border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none disabled:opacity-75"
        >
          <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
          <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
        </select>

        <button
          type="button"
          onClick={() => setUseMapsGrounding((prev) => !prev)}
          aria-pressed={useMapsGrounding}
          title="Toggle Google Maps Grounding"
          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
            useMapsGrounding
              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
          }`}
        >
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          Maps: {useMapsGrounding ? 'On' : 'Off'}
        </button>

        <button
          type="button"
          onClick={handleClearThread}
          aria-label="Clear chat history"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable Multi-Turn Conversation Thread */}
      <div
        data-testid="chat-message-thread"
        className="command-scroll flex-1 space-y-3 overflow-y-auto p-3.5"
      >
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            {msg.role === 'model' && (
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400">
                <Bot className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
            )}

            <div
              className={`max-w-[88%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-emerald-600 text-white'
                  : 'border border-slate-800 bg-slate-950/85 text-slate-200'
              }`}
            >
              <div className="whitespace-pre-wrap break-words">{msg.text}</div>

              {msg.mapLinks && msg.mapLinks.length > 0 && (
                <div
                  data-testid="maps-grounding-links"
                  className="mt-2.5 space-y-1.5 border-t border-slate-800 pt-2"
                >
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                    <MapPin className="h-3 w-3" aria-hidden="true" />
                    Google Maps Sources
                  </div>
                  {msg.mapLinks.map((link) => (
                    <div
                      key={link.uri}
                      className="rounded-md border border-slate-800/80 bg-slate-900/75 px-2 py-1.5"
                    >
                      <a
                        href={link.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-sky-300 hover:text-sky-200 hover:underline"
                      >
                        <span>{link.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                      {link.snippets.map((snippet, idx) => (
                        <p key={idx} className="mt-0.5 text-[11px] text-slate-400">
                          “{snippet}”
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              <div
                className={`mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums ${
                  msg.role === 'user' ? 'text-emerald-100/80' : 'text-slate-500'
                }`}
              >
                <span>{msg.model ?? (msg.role === 'user' ? 'Operator' : 'Copilot')}</span>
                <span>
                  {new Date(msg.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>

            {msg.role === 'user' && (
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-800 text-slate-300">
                <User className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
            )}
          </div>
        ))}

        {isSending && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
            <span>
              {useMapsGrounding
                ? 'Querying Gemini with Google Maps grounding…'
                : 'Generating operations response…'}
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/40 bg-red-950/35 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <div ref={threadEndRef} />
      </div>

      {/* Starter Prompts (when conversation is fresh) */}
      {messages.length <= 1 && (
        <div className="flex flex-wrap gap-1.5 border-t border-slate-800/70 bg-slate-950/50 px-3.5 py-2">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void sendMessage(prompt)}
              className="rounded-md border border-slate-800 bg-slate-900/90 px-2 py-1 text-left text-[11px] text-slate-300 transition-colors hover:border-emerald-500/40 hover:text-white"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-slate-800/80 bg-slate-950/90 p-3"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about Penang shelters, detours, or routes…"
          aria-label="Message JalanSmart MY Gemini Copilot"
          className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={isSending || !input.trim()}
          aria-label="Send message to Gemini Copilot"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
