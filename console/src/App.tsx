import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { APIError, api, connectEventStream } from "./api";
import type { DemoText, MockScenario } from "./api";
import {
  actionButtonsEnabled,
  initialState,
  latestEvent,
  latestEventOfTypes,
  reducer,
  transitionTo,
} from "./state";
import type {
  ActionProposal,
  AuditEvent,
  MemoryRecord,
  PersistedAction,
  SessionSnapshot,
  LiveHealth,
  TextAnalysisResponse,
} from "./types";

const SCENARIOS: Array<{ scenario: MockScenario; label: string; tone?: string }> = [
  { scenario: "success", label: "模拟人物回家", tone: "primary" },
  { scenario: "api_failed", label: "天气失败" },
  { scenario: "model_timeout", label: "Step3 超时" },
  { scenario: "asr_failed", label: "ASR 失败" },
  { scenario: "privacy_rejected", label: "隐私违规" },
];

const TEXT_OPTIONS: DemoText[] = ["主要是身体累", "主要是心情低落", "其他原因"];

const CLARIFICATION_BY_ANALYSIS: Record<string, DemoText> = {
  PHYSICAL_FATIGUE: "主要是身体累",
  EMOTIONAL_LOW: "主要是心情低落",
  STRESSED: "主要是心情低落",
  ANXIOUS: "主要是心情低落",
  LONELY: "主要是心情低落",
  ANGRY: "主要是心情低落",
  HAPPY: "其他原因",
  CALM: "其他原因",
  OTHER: "其他原因",
};

const STATE_COPY: Record<string, string> = {
  IDLE: "等待人物进入感知区域",
  PERSON_DETECTED: "已检测到人物，正在准备环境上下文",
  CONTEXT_READY: "环境上下文已就绪",
  LISTENING: "正在监听合成语音输入",
  MOOD_ANALYSIS: "Step3 正在生成结构化候选",
  CLARIFICATION_REQUIRED: "确定性策略要求用户澄清",
  USER_CLARIFIED: "已接收用户澄清，准备检索记忆",
  MEMORY_RETRIEVED: "已读取确认记忆",
  ACTION_PROPOSED: "已创建两个独立 Action",
  WAITING_MUSIC_AUTHORIZATION: "等待音乐 Action 授权",
  MUSIC_AUTHORIZED: "音乐已授权，正在调用 LOCAL 播放器",
  MUSIC_EXECUTED: "音乐执行完成，结果来源见 Action 卡片",
  WAITING_AC_AUTHORIZATION: "等待空调 Action 独立授权",
  AC_AUTHORIZED: "空调已授权，进入 Mock 执行",
  AC_EXECUTED: "空调 Mock 已完成，未发生物理动作",
  COMPLETED: "本轮 Demo 已完成；空调仍为 Mock",
  MODEL_TIMEOUT: "Step3 Mock 超时，流程已安全停止",
  API_FAILED: "天气 connector Mock 失败，流程已安全停止",
  CAMERA_FAILED: "Vision Mock 失败，未检测到人物",
  ASR_FAILED: "ASR Mock 失败，可重新开始并使用文本输入",
  PRIVACY_REJECTED: "Privacy Guard 已拒绝违规 Payload",
  ACTION_REJECTED: "用户拒绝当前 Action",
  ACTION_EXPIRED: "Action 授权已过期",
  ACTION_FAILED: "Action 执行失败，未伪造成功",
};

const LABELS: Record<string, string> = {
  PHYSICAL_FATIGUE: "身体疲劳",
  EMOTIONAL_LOW: "情绪低落",
  HAPPY: "开心",
  STRESSED: "压力",
  ANXIOUS: "焦虑",
  LONELY: "孤独",
  ANGRY: "愤怒",
  CALM: "平静",
  OTHER: "其他",
  PLAY_MUSIC: "播放舒缓音乐",
  SET_AC: "设置空调",
  SUGGEST_MUSIC: "建议音乐",
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pretty(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

function timeLabel(timestamp: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    fractionalSecondDigits: 3,
  }).format(new Date(timestamp));
}

function humanError(error: unknown): string {
  if (error instanceof APIError) return `${error.status} · ${error.message}`;
  return error instanceof Error ? error.message : "未知错误";
}

function ScopeBadge({ scope }: { scope: string }) {
  return <span className={`scope scope-${scope.toLowerCase()}`}>{scope}</span>;
}

function StatusPill({ value, muted = false }: { value: string; muted?: boolean }) {
  return <span className={`status-pill ${muted ? "muted" : ""}`}>{value}</span>;
}

interface ActionCardProps {
  title: string;
  proposal: ActionProposal | null;
  persisted?: PersistedAction;
  session: SessionSnapshot | null;
  enabled: boolean;
  busy: boolean;
  onDecision: (approved: boolean) => void;
  testId: string;
}

function ActionCard({
  title,
  proposal,
  persisted,
  session,
  enabled,
  busy,
  onDecision,
  testId,
}: ActionCardProps) {
  const authorization = proposal ? session?.authorizations[proposal.action_id] : undefined;
  const result = proposal ? session?.results[proposal.action_id] : undefined;
  const authorizationStatus = persisted?.authorization_status ?? authorization?.authorization_status;
  const executionStatus = persisted?.execution_status ?? result?.execution_status ?? "NOT_STARTED";
  const resultData = persisted?.result ?? result?.result;
  const isMusic = proposal?.action_type === "PLAY_MUSIC";
  const resultTitle = isMusic && resultData?.mock === false
    ? "LOCAL 播放结果"
    : "Mock 执行结果";
  const resultDetail = isMusic && resultData?.playback_started === true
    ? "音频设备已开始播放"
    : String(resultData?.message ?? "physical_action_performed = false");
  return (
    <article className="action-card">
      <div className="card-heading">
        <div>
          <span className="eyebrow">独立授权对象</span>
          <h3>{title}</h3>
        </div>
        <ScopeBadge scope="LOCAL" />
      </div>
      {proposal ? (
        <>
          <code className="identifier" data-testid={testId}>{proposal.action_id}</code>
          <div className="status-row">
            <span>授权</span><StatusPill value={authorizationStatus ?? "PENDING"} />
            <span>执行</span><StatusPill value={executionStatus} />
          </div>
          <pre className="mini-json">{pretty(proposal.payload)}</pre>
          <div className="button-pair">
            <button disabled={!enabled || busy} onClick={() => onDecision(true)}>
              批准此 Action
            </button>
            <button className="secondary" disabled={!enabled || busy} onClick={() => onDecision(false)}>
              拒绝
            </button>
          </div>
          {resultData && (
            <div className="mock-result">
              <strong>{resultTitle}</strong>
              <span>{resultDetail}</span>
            </div>
          )}
        </>
      ) : (
        <p className="empty-copy">等待后端创建 Action。</p>
      )}
    </article>
  );
}

function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [textInput, setTextInput] = useState<DemoText>(TEXT_OPTIONS[0]);
  const [livePolling, setLivePolling] = useState(false);
  const [liveHealth, setLiveHealth] = useState<LiveHealth | null>(null);
  const [ttsStatus, setTtsStatus] = useState<string | null>(null);
  const [analysisText, setAnalysisText] = useState("");
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<TextAnalysisResponse | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const disconnectRef = useRef<(() => void) | null>(null);
  const liveSessionRef = useRef<string | null>(null);

  const refreshMemories = useCallback(async () => {
    dispatch({ type: "memory", value: await api.listMemories() });
  }, []);

  const refreshActions = useCallback(async (snapshot: SessionSnapshot) => {
    const proposals = [snapshot.music_action, snapshot.ac_action].filter(
      (item): item is ActionProposal => Boolean(item),
    );
    await Promise.all(
      proposals.map(async (proposal) => {
        const action = await api.getAction(proposal.action_id);
        dispatch({ type: "action", value: action });
      }),
    );
  }, []);

  const openStream = useCallback((sessionId: string, mode: "mock" | "live" = "mock") => {
    disconnectRef.current?.();
    disconnectRef.current = connectEventStream(
      sessionId,
      (event) => dispatch({ type: "events", value: [event] }),
      (connection) => dispatch({ type: "connection", value: connection }),
      mode,
    );
  }, []);

  const hydrate = useCallback(
    async (snapshot: SessionSnapshot, connect = true) => {
      dispatch({ type: "session", value: snapshot });
      const events = snapshot.runtime_mode === "LIVE"
        ? await api.getLiveEvents(snapshot.session_id)
        : await api.getEvents(snapshot.session_id);
      dispatch({ type: "events", value: events });
      await refreshActions(snapshot);
      if (connect && snapshot.active) {
        openStream(snapshot.session_id, snapshot.runtime_mode === "LIVE" ? "live" : "mock");
      }
    },
    [openStream, refreshActions],
  );

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      try {
        await refreshMemories();
        const sessionId = sessionStorage.getItem("spark-demo-session-id");
        if (!sessionId) return;
        const mode = sessionStorage.getItem("spark-demo-session-mode");
        const snapshot = mode === "live"
          ? await api.getLiveSession(sessionId)
          : await api.getSession(sessionId);
        if (!cancelled) {
          await hydrate(snapshot);
          if (snapshot.runtime_mode === "LIVE" && snapshot.active) {
            liveSessionRef.current = snapshot.session_id;
            setLivePolling(true);
          }
        }
      } catch (restoreError) {
        sessionStorage.removeItem("spark-demo-session-id");
        if (!cancelled && !(restoreError instanceof APIError && restoreError.status === 404)) {
          setError(humanError(restoreError));
        }
      }
    };
    void restore();
    return () => {
      cancelled = true;
      disconnectRef.current?.();
    };
  }, [hydrate, refreshMemories]);

  const execute = useCallback(async (operation: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (operationError) {
      setError(humanError(operationError));
    } finally {
      setBusy(false);
    }
  }, []);

  const startScenario = (scenario: MockScenario) =>
    execute(async () => {
      disconnectRef.current?.();
      dispatch({ type: "new-session" });
      setLivePolling(false);
      liveSessionRef.current = null;
      const snapshot = await api.createSession(scenario);
      sessionStorage.setItem("spark-demo-session-id", snapshot.session_id);
      sessionStorage.setItem("spark-demo-session-mode", "mock");
      await hydrate(snapshot);
      await refreshMemories();
    });

  const submitText = () => {
    if (!state.session) return;
    void execute(async () => {
      const snapshot = state.session!.runtime_mode === "LIVE"
        ? state.session!.state === "LISTENING"
          ? await api.submitLiveTranscript(state.session!.session_id)
          : await api.clarifyLive(state.session!.session_id, textInput)
        : await api.submitText(state.session!.session_id, textInput);
      await hydrate(snapshot, false);
    });
  };

  const decide = (proposal: ActionProposal | null, approved: boolean) => {
    if (!state.session || !proposal) return;
    void execute(async () => {
      const snapshot = state.session!.runtime_mode === "LIVE"
        ? await api.authorizeLive(state.session!.session_id, proposal.action_id, approved)
        : await api.authorize(state.session!.session_id, proposal.action_id, approved);
      await hydrate(snapshot, false);
    });
  };

  const resetDemo = () => {
    if (!state.session) return;
    void execute(async () => {
      const snapshot = state.session!.runtime_mode === "LIVE"
        ? await api.resetLive(state.session!.session_id)
        : await api.reset(state.session!.session_id);
      dispatch({ type: "session", value: snapshot });
      dispatch({
        type: "events",
        value: snapshot.runtime_mode === "LIVE"
          ? await api.getLiveEvents(snapshot.session_id)
          : await api.getEvents(snapshot.session_id),
      });
      sessionStorage.removeItem("spark-demo-session-id");
      sessionStorage.removeItem("spark-demo-session-mode");
      setLivePolling(false);
      liveSessionRef.current = null;
      disconnectRef.current?.();
      dispatch({ type: "connection", value: "offline" });
    });
  };

  const confirmMemory = () =>
    execute(async () => {
      await api.confirmMemory();
      await refreshMemories();
    });

  const deleteMemory = (memory: MemoryRecord) =>
    execute(async () => {
      await api.deleteMemory(memory.memory_id);
      await refreshMemories();
    });

  const startLive = () => {
    disconnectRef.current?.();
    dispatch({ type: "new-session" });
    setError(null);
    setLivePolling(true);
    setTtsStatus(null);
    void api.liveHealth().then(setLiveHealth).catch((healthError) => {
      setError(humanError(healthError));
    });
  };

  useEffect(() => {
    if (!livePolling) return;
    let cancelled = false;
    let running = false;
    const poll = async () => {
      if (running) return;
      running = true;
      try {
        const result = await api.pollLive();
        if (cancelled || !result.session) return;
        const isNew = liveSessionRef.current !== result.session.session_id;
        liveSessionRef.current = result.session.session_id;
        sessionStorage.setItem("spark-demo-session-id", result.session.session_id);
        sessionStorage.setItem("spark-demo-session-mode", "live");
        await hydrate(result.session, isNew);
      } catch (pollError) {
        if (!cancelled) setError(humanError(pollError));
      } finally {
        running = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hydrate, livePolling]);

  const requestTTS = () => {
    if (!state.session || state.session.runtime_mode !== "LIVE") return;
    void execute(async () => {
      const result = await api.synthesizeLive(state.session!.session_id);
      setTtsStatus(`${result.status} · ${result.latency_ms} ms`);
    });
  };

  const analyzeTextState = async () => {
    const text = analysisText.trim();
    if (!text) return;
    setAnalysisBusy(true);
    setAnalysisError(null);
    setAnalysisResult(null);
    try {
      setAnalysisResult(await api.analyzeText(text));
    } catch (analysisFailure) {
      setAnalysisError(humanError(analysisFailure));
    } finally {
      setAnalysisBusy(false);
    }
  };

  const continueTextAnalysis = async () => {
    if (!analysisResult) return;
    setAnalysisBusy(true);
    setAnalysisError(null);
    try {
      disconnectRef.current?.();
      dispatch({ type: "new-session" });
      const snapshot = await api.continueTextAnalysis(analysisResult.analysis_id);
      setTextInput(
        CLARIFICATION_BY_ANALYSIS[analysisResult.primary_state.label] ?? "其他原因",
      );
      sessionStorage.setItem("spark-demo-session-id", snapshot.session_id);
      sessionStorage.setItem("spark-demo-session-mode", "mock");
      await hydrate(snapshot);
      window.setTimeout(
        () => document.getElementById("decision-panel")?.scrollIntoView({ behavior: "smooth" }),
        0,
      );
    } catch (continuationFailure) {
      setAnalysisError(humanError(continuationFailure));
    } finally {
      setAnalysisBusy(false);
    }
  };

  const session = state.session;
  const weatherTransition = transitionTo(state, "CONTEXT_READY");
  const weather = asRecord(asRecord(asRecord(weatherTransition?.payload).details).weather);
  const policyEvent = latestEvent(state, "POLICY_CLARIFICATION_DECISION");
  const policy = asRecord(policyEvent?.payload);
  const outboundEvent = latestEventOfTypes(state, [
    "INTERNET_REQUEST",
    "INTERNET_MOCK_REQUEST",
  ]);
  const outbound = asRecord(asRecord(outboundEvent?.payload).outbound_payload);
  const rejectedInternetEvent = latestEvent(state, "INTERNET_REQUEST_REJECTED");
  const localActionEvent = latestEvent(state, "LOCAL_ACTION_REQUEST");
  const localOutbound = asRecord(asRecord(localActionEvent?.payload).outbound_payload);
  const privacyTransition = transitionTo(state, "PRIVACY_REJECTED");
  const privacyDetails = asRecord(asRecord(privacyTransition?.payload).details);
  const rejectedDetails = asRecord(rejectedInternetEvent?.payload);
  const rawViolationPaths = privacyDetails.violation_paths ?? rejectedDetails.violation_paths;
  const violationPaths = Array.isArray(rawViolationPaths)
    ? rawViolationPaths.map(String)
    : [];
  const musicPersistent = session?.music_action
    ? state.actions[session.music_action.action_id]
    : undefined;
  const acPersistent = session?.ac_action
    ? state.actions[session.ac_action.action_id]
    : undefined;
  const connectionLabel = {
    idle: "未连接",
    connecting: "连接中",
    live: "实时",
    offline: "离线",
  }[state.connection];
  const canSubmitText = Boolean(
    session?.active &&
      (session.state === "CLARIFICATION_REQUIRED" ||
        (session.runtime_mode === "LIVE" && session.state === "LISTENING")),
  );

  const orderedHypotheses = useMemo(
    () =>
      [...(
        session?.text_analysis?.state_hypotheses ??
        session?.step3_output?.state_hypotheses ??
        []
      )].sort(
        (left, right) => right.confidence - left.confidence,
      ),
    [session?.step3_output?.state_hypotheses, session?.text_analysis?.state_hypotheses],
  );

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <span className="brand-mark">S</span>
          <div>
            <span className="eyebrow">DGX SPARK · ACTIVE COMPANION</span>
            <h1>决策与隐私控制台</h1>
          </div>
        </div>
        <div className="header-status">
          <span className="pure-mock">
            {session?.runtime_mode === "LIVE"
              ? "LIVE WEATHER + LOCAL MUSIC · AC MOCK"
              : session?.runtime_mode === "TEXT_ANALYSIS"
                ? "STEP3 TEXT · EXPLICIT CONFIRMATION · ACTIONS MOCK"
              : "PURE MOCK · 无物理动作"}
          </span>
          <span className={`connection connection-${state.connection}`}>
            <i /> WebSocket {connectionLabel}
          </span>
          <StatusPill value={session?.state ?? "NO_SESSION"} muted={!session} />
        </div>
      </header>

      <section className="analysis-panel" aria-labelledby="text-analysis-title">
        <div className="analysis-copy">
          <span className="eyebrow">EXPERIMENTAL · DGX SPARK STEP3</span>
          <h2 id="text-analysis-title">实验性文本状态分析</h2>
          <p>输入一段短文本，由 DGX Spark 上的 Step3 模型返回候选状态；确认结果后可显式进入陪伴 Demo 的交互与判断区。</p>
          <strong>实验性结果，不构成心理或医疗判断。</strong>
        </div>
        <div className="analysis-workspace">
          <label htmlFor="analysis-text">用户文本</label>
          <textarea
            id="analysis-text"
            maxLength={500}
            rows={4}
            value={analysisText}
            placeholder="例如：今天项目终于完成了，我特别开心。"
            onChange={(event) => setAnalysisText(event.target.value)}
          />
          <div className="analysis-controls">
            <small>{analysisText.length} / 500</small>
            <button
              className="primary"
              disabled={analysisBusy || !analysisText.trim()}
              onClick={() => void analyzeTextState()}
            >
              {analysisBusy ? "Step3 分析中…" : "分析状态"}
            </button>
          </div>
          {analysisError && (
            <div className="analysis-error" role="alert">
              模型分析不可用：{analysisError}。未使用规则兜底。
            </div>
          )}
        </div>
        <div className="analysis-results" aria-live="polite">
          {analysisResult ? (
            <>
              <div className="analysis-primary">
                <span>主要候选</span>
                <strong>{analysisResult.primary_state.display_name}</strong>
                <code>{analysisResult.primary_state.label}</code>
                <b>{Math.round(analysisResult.primary_state.confidence * 100)}%</b>
              </div>
              <div className="analysis-candidates">
                {analysisResult.candidates.map((candidate) => (
                  <article key={candidate.label}>
                    <div>
                      <strong>{candidate.display_name}</strong>
                      <span>{Math.round(candidate.confidence * 100)}%</span>
                    </div>
                    <code>{candidate.label}</code>
                    {candidate.evidence.length > 0 && (
                      <ul>{candidate.evidence.map((item) => <li key={item}>{item}</li>)}</ul>
                    )}
                  </article>
                ))}
              </div>
              <small>模型自报置信度（未校准） · {analysisResult.latency_ms} ms · LOCAL</small>
              <button
                className="primary analysis-continue"
                disabled={analysisBusy}
                onClick={() => void continueTextAnalysis()}
              >
                {analysisBusy ? "正在进入交互…" : "使用此结果进入交互与判断"}
              </button>
            </>
          ) : (
            <p className="analysis-placeholder">尚未分析。文本不会写入 SQLite，也不会触发动作。</p>
          )}
        </div>
      </section>

      <section className="command-bar" aria-label="Demo 场景控制">
        <div className="scenario-buttons">
          <button
            className="live-button"
            data-testid="start-live"
            disabled={busy || livePolling}
            onClick={startLive}
          >
            {livePolling ? "正在低频感知…" : "启动真实 / 降级链"}
          </button>
          {SCENARIOS.map((item) => (
            <button
              key={item.scenario}
              className={item.tone === "primary" ? "primary" : "secondary"}
              disabled={busy}
              onClick={() => void startScenario(item.scenario)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="session-meta">
          <span>SESSION</span>
          <code data-testid="session-id">{session?.session_id ?? "—"}</code>
          <button className="danger" disabled={!session?.active || busy} onClick={resetDemo}>
            重置当前 Demo
          </button>
        </div>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}

      <section className="dashboard-grid">
        <section className="panel perception-panel">
          <div className="panel-title">
            <div><span className="eyebrow">01 · PERCEPTION</span><h2>感知区</h2></div>
            <StatusPill value={session?.perception_source ?? "MOCK"} />
          </div>
          <div
            className={`mock-scene ${session?.person_present ? "person-present" : ""}`}
            data-testid="mock-scene"
          >
            <div className="scene-grid" />
            <div className="room-label">
              {session?.perception_source === "TEXT_ONLY"
                ? "TEXT ENTRY · NO CAMERA OR RAW MEDIA"
                : session?.perception_source === "CAMERA"
                  ? "CAMERA METADATA · RAW FRAME NOT STORED"
                  : session?.perception_source === "VIDEO"
                    ? "APPROVED DEMO VIDEO · RAW FRAME NOT STORED"
                    : "LIVING ROOM · SYNTHETIC STATIC SCENE"}
            </div>
            <div className="person-shape"><span /><i /></div>
            {session?.person_present && (
              <div className="detection-box">
                <span>PERSON 0.98</span><i className="corner c1" /><i className="corner c2" />
                <i className="corner c3" /><i className="corner c4" />
              </div>
            )}
            <div className="scene-footer">
              <span>{session?.person_present ? "● PERSON PRESENT" : "○ NO PERSON"}</span>
              <span>
                {session?.runtime_mode === "TEXT_ANALYSIS"
                  ? "TEXT ONLY · NO PERSON CLAIM"
                  : session?.runtime_mode === "LIVE"
                    ? `${session.perception_source} · LOCAL ADAPTER`
                    : "CAMERA OFFLINE · MOCK ACTIVE"}
              </span>
            </div>
          </div>
          <div className="agent-list">
            <div><span>Vision Agent</span><strong>{session?.perception_source === "TEXT_ONLY" ? "NOT_USED" : session ? "MOCK_READY" : "IDLE"}</strong></div>
            <div><span>人物事件</span><strong>{session?.perception_source === "TEXT_ONLY" ? "NOT_APPLICABLE" : session?.person_present ? "PERSON_DETECTED" : session && !session.active ? "PERSON_LEFT" : "—"}</strong></div>
            <div><span>Step3-VL</span><strong>{session?.model_source ?? (session?.step3_output ? "STRUCTURED_OUTPUT" : "IDLE")}</strong></div>
            <div><span>交互来源</span><strong>{session?.interaction_source ?? "NONE"}</strong></div>
          </div>
          {(session?.runtime_mode === "LIVE" || liveHealth) && (
            <div className="live-health" data-testid="live-health">
              <span className="section-label">LOCAL ADAPTER HEALTH</span>
              {Object.entries(session?.component_health ?? {}).map(([component, value]) => (
                <div key={component}>
                  <strong>{component}</strong>
                  <span>{value.status} · {value.latency_ms} ms</span>
                </div>
              ))}
              {!session && liveHealth?.components.map((component) => (
                <div key={component.component}>
                  <strong>{component.component}</strong>
                  <span>{component.status} · {component.latency_ms} ms</span>
                </div>
              ))}
              {session?.degraded_reasons.map((reason) => <code key={reason}>{reason}</code>)}
            </div>
          )}
        </section>

        <section className="panel decision-panel" id="decision-panel">
          <div className="panel-title">
            <div><span className="eyebrow">02 · REASONING</span><h2>交互与判断</h2></div>
            <span className="state-code" data-testid="state">{session?.state ?? "NO_SESSION"}</span>
          </div>

          <div className="transcript-block">
            <span className="section-label">
              {session?.runtime_mode === "TEXT_ANALYSIS" ? "TEXT · NOT PERSISTED" : "ASR · MOCK TRANSCRIPT"}
            </span>
            <p>
              {session?.runtime_mode === "TEXT_ANALYSIS"
                ? "原始分析文本未写入 Session 或 SQLite。"
                : session?.transcript ?? "等待合成输入。"}
            </p>
            {session?.last_text_input && <blockquote>文本澄清：{session.last_text_input}</blockquote>}
          </div>

          <div className="clarification-control">
            <label htmlFor="clarification-text">文本输入备用入口</label>
            {session?.step3_output?.clarification_candidates?.[0] && (
              <p className="clarification-question">
                {session.step3_output.clarification_candidates[0].question}
              </p>
            )}
            <div className="input-row">
              <select
                id="clarification-text"
                value={textInput}
                disabled={session?.state !== "CLARIFICATION_REQUIRED" || busy}
                onChange={(event) => setTextInput(event.target.value as DemoText)}
              >
                {TEXT_OPTIONS.map((option) => <option key={option}>{option}</option>)}
              </select>
              <button
                disabled={!canSubmitText || busy}
                onClick={submitText}
              >
                {session?.runtime_mode === "LIVE" && session.state === "LISTENING"
                  ? "使用固定文字继续"
                  : "提交澄清"}
              </button>
            </div>
            <small>
              {session?.runtime_mode === "TEXT_ANALYSIS"
                ? "分析候选已带入；必须使用固定选项显式确认后，Policy 才能创建待授权 Action。"
                : "仅接受固定 Demo 选项；不进行自由文本模型推理。"}
            </small>
          </div>

          <div className="reasoning-stages">
            <article>
              <span className="stage-number">A</span>
              <div className="stage-content">
                <div className="stage-title"><strong>Step3 结构化输出</strong><span>模型不授权</span></div>
                {orderedHypotheses.length ? orderedHypotheses.map((item) => (
                  <div className="hypothesis" key={item.label}>
                    <div><span>{LABELS[item.label] ?? item.label}</span><strong>{Math.round(item.confidence * 100)}%</strong></div>
                    <div className="confidence-track"><i style={{ width: `${item.confidence * 100}%` }} /></div>
                  </div>
                )) : <p className="empty-copy">暂无候选状态。</p>}
                {session?.step3_output?.recommendation_reason?.length ? (
                  <div className="recommendation-reasons">
                    <span className="section-label">Step3 推荐理由 · 仅供 Policy 参考</span>
                    {session.step3_output.recommendation_reason.map((reason) => (
                      <p key={reason.code}><code>{reason.code}</code>{reason.text}</p>
                    ))}
                  </div>
                ) : null}
              </div>
            </article>
            <article>
              <span className="stage-number policy">B</span>
              <div className="stage-content">
                <div className="stage-title"><strong>Policy Engine 决策</strong><span>确定性阈值</span></div>
                {policyEvent ? (
                  <div className="policy-grid">
                    <span>最高置信度 <b>{Number(policy.top_confidence).toFixed(2)}</b></span>
                    <span>候选差值 <b>{Number(policy.confidence_gap).toFixed(2)}</b></span>
                    <span>是否澄清 <b>{String(policy.required).toUpperCase()}</b></span>
                  </div>
                ) : <p className="empty-copy">等待 Policy Event。</p>}
              </div>
            </article>
            <article>
              <span className="stage-number user">C</span>
              <div className="stage-content">
                <div className="stage-title"><strong>用户授权</strong><span>Action ID 逐一确认</span></div>
                <p>{session?.clarification_answer ? `澄清标签：${LABELS[session.clarification_answer] ?? session.clarification_answer}` : "尚未完成澄清。"}</p>
              </div>
            </article>
            <article>
              <span className="stage-number result">D</span>
              <div className="stage-content">
                <div className="stage-title"><strong>系统响应 / 执行结果</strong><span>后端状态派生</span></div>
                <p data-testid="system-response">{session ? STATE_COPY[session.state] ?? session.state : "请从上方启动一个场景。"}</p>
                {session?.runtime_mode === "LIVE" && session.step3_output && (
                  <div className="tts-control">
                    <button className="secondary" disabled={busy} onClick={requestTTS}>
                      请求 StepAudio TTS
                    </button>
                    <small>{ttsStatus ?? "文本已先显示；音频不可用时保持 TEXT_ONLY。"}</small>
                  </div>
                )}
              </div>
            </article>
          </div>
        </section>

        <aside className="right-column">
          <section className="panel compact-panel">
            <div className="panel-title"><div><span className="eyebrow">03 · CONTEXT</span><h2>环境与记忆</h2></div></div>
            <div className="weather-card">
              <span className="weather-icon">
                {weather.temperature_c === undefined ? "—" : `${Number(weather.temperature_c).toFixed(1)}°`}
              </span>
              <div>
                <strong>{String(weather.condition ?? "等待天气")}</strong>
                <small>城市码 {String(weather.city_code ?? "310000")} · 来源 {String(weather.source ?? "WAITING")}</small>
                {Boolean(weather.fetched_at) && <small>{String(weather.fetched_at)}</small>}
                {weather.provider === "OPEN_METEO" && <small>Weather data by Open-Meteo.com</small>}
              </div>
              <ScopeBadge scope={outboundEvent?.network_scope ?? "INTERNET"} />
            </div>
            <div className="memory-header">
              <span className="section-label">已确认 SQLite 记忆</span>
              <button className="text-button" disabled={busy} onClick={() => void confirmMemory()}>确认示例偏好</button>
            </div>
            <div className="memory-list">
              {state.memories.length ? state.memories.map((memory) => (
                <div className="memory-item" key={memory.memory_id}>
                  <div><strong>工作日晚间 · 舒缓钢琴</strong><code>{memory.memory_id}</code></div>
                  <button className="icon-button" aria-label="删除记忆" disabled={busy} onClick={() => void deleteMemory(memory)}>×</button>
                </div>
              )) : <p className="empty-copy">当前没有已确认记忆。</p>}
            </div>
          </section>

          <ActionCard
            title="Music Action"
            proposal={session?.music_action ?? null}
            persisted={musicPersistent}
            session={session}
            enabled={actionButtonsEnabled(session, "music")}
            busy={busy}
            onDecision={(approved) => decide(session?.music_action ?? null, approved)}
            testId="music-action-id"
          />
          <ActionCard
            title="AC Action"
            proposal={session?.ac_action ?? null}
            persisted={acPersistent}
            session={session}
            enabled={actionButtonsEnabled(session, "ac")}
            busy={busy}
            onDecision={(approved) => decide(session?.ac_action ?? null, approved)}
            testId="ac-action-id"
          />

          <section className="panel compact-panel privacy-panel">
            <div className="card-heading">
              <div><span className="eyebrow">PRIVACY GUARD</span><h3>{violationPaths.length || rejectedInternetEvent ? "REJECTED" : outboundEvent ? "PASSED" : "WAITING"}</h3></div>
              <ScopeBadge scope={outboundEvent?.network_scope ?? "LOCAL"} />
            </div>
            {violationPaths.length > 0 && (
              <div className="violation-list">{violationPaths.map((path) => <code key={path}>{path}</code>)}</div>
            )}
            <span className="section-label">实际外发 JSON</span>
            <pre className="outbound-json" data-testid="outbound-json">
              {outboundEvent ? pretty(outbound) : "// 请求未发送或尚未产生"}
            </pre>
            <small>{outboundEvent ? "via external-connector = true" : violationPaths.length || rejectedInternetEvent ? "Privacy Guard 在 send boundary 前阻断" : "等待网络事件"}</small>
            <span className="section-label">LOCAL 播放器实际 Payload</span>
            <pre className="outbound-json" data-testid="local-outbound-json">
              {localActionEvent ? pretty(localOutbound) : "// 尚未调用 LOCAL 播放器"}
            </pre>
            <div className="network-boundaries" data-testid="network-boundaries">
              <div><ScopeBadge scope="LOCAL" /><span>本地音乐 / AC Mock</span><strong>{localActionEvent ? "OBSERVED" : "READY"}</strong></div>
              <div><ScopeBadge scope="LAN" /><span>未来实体空调接口</span><strong>NOT INVOKED</strong></div>
              <div><ScopeBadge scope="INTERNET" /><span>天气 external-connector</span><strong>{outboundEvent ? outboundEvent.status : "WAITING"}</strong></div>
            </div>
          </section>
        </aside>
      </section>

      <section className="panel timeline-panel" data-testid="timeline">
        <div className="panel-title">
          <div><span className="eyebrow">04 · LIVE AUDIT</span><h2>Agent 事件时间线</h2></div>
          <span className="event-count">{state.events.length} REAL BACKEND EVENTS</span>
        </div>
        <div className="timeline-table">
          <div className="timeline-head"><span>时间</span><span>Agent / Event</span><span>网络</span><span>Action</span><span>延迟</span><span>状态</span></div>
          {state.events.length ? [...state.events].reverse().map((event: AuditEvent) => (
            <details className="timeline-row" key={event.event_id}>
              <summary>
                <time title={event.timestamp}>{timeLabel(event.timestamp)}</time>
                <span><strong>{event.source_agent}</strong><small>{event.event_type}</small></span>
                <ScopeBadge scope={event.network_scope} />
                <code>{event.action_id ?? "—"}</code>
                <span>{event.latency_ms === null ? "—" : `${event.latency_ms} ms`}</span>
                <StatusPill value={event.status} />
              </summary>
              <pre>{pretty(event.payload)}</pre>
            </details>
          )) : <div className="timeline-empty">启动场景后，真实后端 Event 将在这里回放并实时追加。</div>}
        </div>
      </section>

      <footer>
        <span>PHASE 4 · WEATHER / LOCAL MUSIC / AC MOCK</span>
        <span>Step3 提议 ≠ Policy 决策 ≠ 用户授权 ≠ 执行</span>
        <span data-testid="completion">{session?.state === "COMPLETED" ? "本轮 COMPLETED · AC 模拟执行成功" : "AC PHYSICAL CONTROL = FALSE"}</span>
      </footer>
    </main>
  );
}

export default App;
