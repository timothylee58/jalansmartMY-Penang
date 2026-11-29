import { GoogleGenAI } from '@google/genai';
import type { ChatModelId, MapsGroundingLink, ScenarioType } from '../types/telemetry.ts';
import { extractMapsGroundingLinks } from '../utils/telemetry.ts';

let cachedAi: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
    );
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

export interface OpsChatRequest {
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  model: ChatModelId;
  useMapsGrounding: boolean;
  scenario: ScenarioType;
  userLocation: { latitude: number; longitude: number } | null;
  telemetryDigest?: string;
}

export interface OpsChatResponse {
  reply: string;
  model: ChatModelId;
  mapLinks: MapsGroundingLink[];
}

export async function runOpsCopilotChat(input: OpsChatRequest): Promise<OpsChatResponse> {
  const ai = getGeminiClient();

  // Google Maps Grounding uses gemini-4-hydrogen with the googleMaps tool
  const effectiveModel: ChatModelId = input.useMapsGrounding ? 'gemini-4-hydrogen' : input.model;

  const latLng = input.userLocation ?? {
    latitude: 5.411,
    longitude: 100.324,
  };

  const systemInstruction = [
    'You are the JalanSmart MY Civic Transit & Flash-Flood Operations Copilot for George Town, Penang.',
    'Help transit dispatchers and civic responders assess Rapid Penang bus routes (301, 302, 401E, 101), JPS Infobanjir river gauges (Sungai Pinang @ Jalan P. Ramlee, Sungai Air Itam, Sungai Jelutong), flood detours, nearby emergency shelters, hospitals, and bilingual English/Bahasa Malaysia rider advisories.',
    `Current command scenario: ${input.scenario}.`,
    input.telemetryDigest ? `Live telemetry context: ${input.telemetryDigest}` : '',
    'Keep responses concise, structured, operationally actionable, and grounded in real George Town Penang geography.',
  ]
    .filter(Boolean)
    .join('\n');

  const history = input.messages.slice(0, -1).map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }));
  const latestUserMessage = input.messages[input.messages.length - 1].text;

  const config: Record<string, unknown> = {
    systemInstruction,
  };

  if (input.useMapsGrounding) {
    config.tools = [{ googleMaps: {} }];
    config.toolConfig = {
      retrievalConfig: {
        latLng,
      },
    };
  }

  const chat = ai.chats.create({
    model: effectiveModel,
    history,
    config,
  });

  const response = await chat.sendMessage({
    message: latestUserMessage,
  });

  const reply = (response.text ?? '').trim();
  if (!reply) {
    throw new Error('Gemini returned an empty response. Please try again.');
  }

  const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  const mapLinks = extractMapsGroundingLinks(groundingChunks);

  return {
    reply,
    model: effectiveModel,
    mapLinks,
  };
}
