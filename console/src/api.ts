import type {
  AuditEvent,
  MemoryRecord,
  PersistedAction,
  SessionSnapshot,
  LiveHealth,
  TextAnalysisResponse,
} from "./types";

export type MockScenario =
  | "success"
  | "camera_failed"
  | "asr_failed"
  | "model_timeout"
  | "api_failed"
  | "privacy_rejected";

export type DemoText = "主要是身体累" | "主要是心情低落" | "其他原因";

const LABEL_BY_TEXT: Record<DemoText, string> = {
  "主要是身体累": "PHYSICAL_FATIGUE",
  "主要是心情低落": "EMOTIONAL_LOW",
  "其他原因": "OTHER",
};

export class APIError extends Error {
  constructor(
    readonly status: number,
    readonly response: Record<string, unknown>,
  ) {
    super(String(response.detail ?? response.error ?? `HTTP ${status}`));
  }
}

async function jsonRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body
      ? { "content-type": "application/json", ...init.headers }
      : init?.headers,
  });
  const body = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    throw new APIError(response.status, body);
  }
  return body as T;
}

export const api = {
  analyzeText: (text: string) =>
    jsonRequest<TextAnalysisResponse>("/v1/analysis/text", {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  continueTextAnalysis: (analysisId: string) =>
    jsonRequest<SessionSnapshot>(`/v1/analysis/text/${analysisId}/sessions`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  createSession: (scenario: MockScenario) =>
    jsonRequest<SessionSnapshot>("/v1/mock/sessions", {
      method: "POST",
      body: JSON.stringify({ scenario }),
    }),
  getSession: (sessionId: string) =>
    jsonRequest<SessionSnapshot>(`/v1/mock/sessions/${sessionId}`),
  getEvents: async (sessionId: string) => {
    const response = await jsonRequest<{ events: AuditEvent[] }>(
      `/v1/mock/sessions/${sessionId}/events`,
    );
    return response.events;
  },
  submitText: (sessionId: string, text: DemoText) =>
    jsonRequest<SessionSnapshot>(`/v1/mock/sessions/${sessionId}/text-input`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  authorize: (sessionId: string, actionId: string, approved: boolean) =>
    jsonRequest<SessionSnapshot>(
      `/v1/mock/sessions/${sessionId}/actions/${actionId}/authorization`,
      { method: "POST", body: JSON.stringify({ approved }) },
    ),
  reset: (sessionId: string) =>
    jsonRequest<SessionSnapshot>(`/v1/mock/sessions/${sessionId}/reset`, {
      method: "POST",
    }),
  listMemories: async () => {
    const response = await jsonRequest<{ memories: MemoryRecord[] }>("/v1/memories");
    return response.memories;
  },
  confirmMemory: () =>
    jsonRequest<MemoryRecord>("/v1/memories/confirm", {
      method: "POST",
      body: JSON.stringify({
        context: "workday_evening",
        preference: "calm_piano",
        confirmed: true,
      }),
    }),
  deleteMemory: (memoryId: string) =>
    jsonRequest<{ deleted: true }>(`/v1/memories/${memoryId}`, { method: "DELETE" }),
  getAction: (actionId: string) =>
    jsonRequest<PersistedAction>(`/v1/actions/${actionId}`),
  liveHealth: () => jsonRequest<LiveHealth>("/v1/live/health"),
  pollLive: () =>
    jsonRequest<{
      observation: {
        person_present: boolean;
        source: string;
        degraded: boolean;
        degraded_reasons: string[];
        latency_ms: number;
      };
      session: SessionSnapshot | null;
    }>("/v1/live/perception/poll", { method: "POST" }),
  getLiveSession: (sessionId: string) =>
    jsonRequest<SessionSnapshot>(`/v1/live/sessions/${sessionId}`),
  getLiveEvents: async (sessionId: string) => {
    const response = await jsonRequest<{ events: AuditEvent[] }>(
      `/v1/live/sessions/${sessionId}/events`,
    );
    return response.events;
  },
  submitLiveTranscript: (sessionId: string) =>
    jsonRequest<SessionSnapshot>(`/v1/live/sessions/${sessionId}/transcript`, {
      method: "POST",
      body: JSON.stringify({ text: "今天有点累" }),
    }),
  clarifyLive: (sessionId: string, text: DemoText) =>
    jsonRequest<SessionSnapshot>(`/v1/live/sessions/${sessionId}/clarifications`, {
      method: "POST",
      body: JSON.stringify({ answer: LABEL_BY_TEXT[text] }),
    }),
  authorizeLive: (sessionId: string, actionId: string, approved: boolean) =>
    jsonRequest<SessionSnapshot>(
      `/v1/live/sessions/${sessionId}/actions/${actionId}/authorization`,
      { method: "POST", body: JSON.stringify({ approved }) },
    ),
  resetLive: (sessionId: string) =>
    jsonRequest<SessionSnapshot>(`/v1/live/sessions/${sessionId}/reset`, {
      method: "POST",
    }),
  synthesizeLive: (sessionId: string) =>
    jsonRequest<{
      status: "READY" | "TEXT_ONLY";
      source: string;
      audio_ref: string | null;
      latency_ms: number;
    }>(`/v1/live/sessions/${sessionId}/tts`, { method: "POST" }),
};

export function connectEventStream(
  sessionId: string,
  onEvent: (event: AuditEvent) => void,
  onState: (state: "connecting" | "live" | "offline") => void,
  mode: "mock" | "live" = "mock",
): () => void {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(
    `${protocol}//${window.location.host}/v1/${mode}/sessions/${sessionId}/events`,
  );
  onState("connecting");
  socket.onopen = () => onState("live");
  socket.onmessage = (message) => onEvent(JSON.parse(message.data) as AuditEvent);
  socket.onerror = () => onState("offline");
  socket.onclose = () => onState("offline");
  return () => socket.close(1000, "console switched session");
}
