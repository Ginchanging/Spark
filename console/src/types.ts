export type NetworkScope = "LOCAL" | "LAN" | "INTERNET";
export type ConnectionState = "idle" | "connecting" | "live" | "offline";

export type TextStateLabel =
  | "PHYSICAL_FATIGUE"
  | "EMOTIONAL_LOW"
  | "HAPPY"
  | "STRESSED"
  | "ANXIOUS"
  | "LONELY"
  | "ANGRY"
  | "CALM"
  | "OTHER";

export interface TextStateResult {
  label: TextStateLabel;
  display_name: string;
  confidence: number;
  evidence: string[];
}

export interface TextAnalysisResponse {
  analysis_id: string;
  experimental: true;
  model_source: "STEP3";
  confidence_kind: "MODEL_SELF_REPORTED_UNCALIBRATED";
  primary_state: TextStateResult;
  candidates: TextStateResult[];
  latency_ms: number;
}

export interface StateHypothesis {
  label: string;
  confidence: number;
  evidence: string[];
}

export interface Step3Output {
  state_hypotheses: StateHypothesis[];
  recommended_action: { type: string; category: string | null };
  recommendation_reason: Array<{ code: string; text: string }>;
  clarification_candidates: Array<{
    question_id: string;
    question: string;
    target_labels: string[];
  }>;
}

export interface ActionProposal {
  action_id: string;
  session_id: string;
  action_type: "PLAY_MUSIC" | "SET_AC";
  payload: Record<string, unknown>;
  proposed_at: string;
  expires_at: string;
}

export interface Authorization {
  action_id: string;
  action_type: string;
  authorization_status: string;
  decided_at: string | null;
  expires_at: string;
}

export interface ActionResult {
  action_id: string;
  action_type: string;
  execution_status: string;
  result: Record<string, unknown>;
  completed_at: string;
}

export interface SessionSnapshot {
  session_id: string;
  state: string;
  state_history: string[];
  transcript: string | null;
  step3_output: Step3Output | null;
  clarification_answer: string | null;
  music_action: ActionProposal | null;
  ac_action: ActionProposal | null;
  authorizations: Record<string, Authorization>;
  results: Record<string, ActionResult>;
  event_count: number;
  storage: string;
  active: boolean;
  person_present: boolean;
  perception_source: "MOCK" | "CAMERA" | "VIDEO" | "STATIC_SYNTHETIC" | "TEXT_ONLY";
  interaction_source:
    | "NONE"
    | "MOCK_ASR"
    | "TEXT"
    | "STEPAUDIO_ASR"
    | "TEXT_FALLBACK_PENDING"
    | "TEXT_FALLBACK"
    | "TEXT_ANALYSIS";
  last_text_input: string | null;
  runtime_mode: "MOCK" | "LIVE" | "TEXT_ANALYSIS";
  model_source: "MOCK_STEP3" | "NOT_CALLED" | "STEP3" | "RULE_FALLBACK";
  degraded_reasons: string[];
  component_health: Record<
    string,
    { available: boolean; status: string; latency_ms: number }
  >;
  text_analysis: {
    state_hypotheses: Array<{
      label: TextStateLabel;
      confidence: number;
      evidence: string[];
    }>;
  } | null;
}

export interface LiveHealth {
  mode: "LIVE_WITH_SAFE_FALLBACKS";
  components: Array<{
    component: string;
    available: boolean;
    status: string;
    latency_ms: number;
  }>;
  raw_media_persisted: false;
}

export interface AuditEvent {
  event_id: string;
  session_id: string;
  timestamp: string;
  source_agent: string;
  event_type: string;
  payload: Record<string, unknown>;
  confidence: number | null;
  privacy_level: string;
  network_scope: NetworkScope;
  action_id: string | null;
  latency_ms: number | null;
  status: string;
}

export interface MemoryRecord {
  memory_id: string;
  context: "workday_evening";
  preference: "calm_piano";
  confirmed: true;
  created_at: string;
  updated_at: string;
}

export interface PersistedAction {
  action_id: string;
  session_id: string;
  action_type: string;
  authorization_status: string;
  execution_status: string;
  payload: Record<string, unknown>;
  created_at: string;
  expires_at: string;
  authorized_at: string | null;
  executed_at: string | null;
  result: Record<string, unknown> | null;
}
