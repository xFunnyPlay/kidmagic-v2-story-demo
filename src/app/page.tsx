"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  INITIAL_V2_STATE,
  participationStatusForState,
} from "../lib/fast-controller";
import { INITIAL_HOOK_PROGRESS_STATE } from "../lib/hook-progress";
import {
  MAX_SCENARIO_BACKGROUND_CHARS,
  MAX_SCENARIO_TASK_CHARS,
} from "../lib/story-scenario";
import {
  createTypewriterQueue,
  type TypewriterQueue,
} from "../lib/typewriter";
import type {
  ChatMessage,
  GuideRequest,
  GuideStreamEvent,
  HookAwareTurnDecision,
  HookProgressState,
  StoryDraft,
  StoryScenario,
  StreamDebug,
  TurnContract,
  V2State,
} from "../types/v2";
import styles from "./page.module.css";

type DisplayMessage = ChatMessage & {
  id: string;
};

const DEFAULT_BACKGROUND =
  "亮亮住在月球上，他感到很孤单，想找到一个朋友。";
const DEFAULT_CREATIVE_TASK =
  "请设计一个可能成为亮亮朋友的角色。";

function createId(prefix: string) {
  return `${prefix}-${globalThis.crypto.randomUUID()}`;
}

export default function Home() {
  const [draftBackground, setDraftBackground] = useState(DEFAULT_BACKGROUND);
  const [draftCreativeTask, setDraftCreativeTask] = useState(
    DEFAULT_CREATIVE_TASK,
  );
  const [scenario, setScenario] = useState<StoryScenario | null>(null);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [isReplying, setIsReplying] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const [turnId, setTurnId] = useState(0);
  const [v2State, setV2State] = useState<V2State>(INITIAL_V2_STATE);
  const [hookProgress, setHookProgress] = useState<HookProgressState>(
    INITIAL_HOOK_PROGRESS_STATE,
  );
  const [contract, setContract] = useState<TurnContract | null>(null);
  const [decision, setDecision] = useState<HookAwareTurnDecision | null>(null);
  const [storyDraft, setStoryDraft] = useState<StoryDraft | null>(null);
  const [debug, setDebug] = useState<StreamDebug | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typewriterRef = useRef<TypewriterQueue | null>(null);
  const conversationStopped = hookProgress.phase === "WRAP";

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isReplying]);

  useEffect(
    () => () => {
      typewriterRef.current?.cancel();
    },
    [],
  );

  function handleRestart() {
    typewriterRef.current?.cancel();
    typewriterRef.current = null;
    setScenario(null);
    setMessages([]);
    setInput("");
    setIsReplying(false);
    setSessionId(globalThis.crypto.randomUUID());
    setTurnId(0);
    setV2State(INITIAL_V2_STATE);
    setHookProgress(INITIAL_HOOK_PROGRESS_STATE);
    setContract(null);
    setDecision(null);
    setStoryDraft(null);
    setDebug(null);
  }

  function handleStartScenario(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const background = draftBackground.trim();
    const creativeTask = draftCreativeTask.trim();
    if (!background || !creativeTask) return;

    typewriterRef.current?.cancel();
    typewriterRef.current = null;
    setScenario({
      id: createId("scenario"),
      background,
      creativeTask,
    });
    setMessages([]);
    setInput("");
    setIsReplying(false);
    setSessionId(globalThis.crypto.randomUUID());
    setTurnId(0);
    setV2State(INITIAL_V2_STATE);
    setHookProgress(INITIAL_HOOK_PROGRESS_STATE);
    setContract(null);
    setDecision(null);
    setStoryDraft(null);
    setDebug(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const content = input.trim();
    if (!content || isReplying || !scenario || conversationStopped) return;

    const activeSessionId = sessionId || globalThis.crypto.randomUUID();
    const nextTurnId = turnId + 1;
    const userMessage: DisplayMessage = {
      id: createId("user"),
      role: "user",
      content,
    };
    const assistantMessageId = createId("assistant");
    const history: ChatMessage[] = messages.map(({ role, content }) => ({
      role,
      content,
    }));
    const requestBody: GuideRequest = {
      message: content,
      history,
      scenario,
      sessionId: activeSessionId,
      turnId: nextTurnId,
      v2State,
      hookProgress,
    };

    if (!sessionId) setSessionId(activeSessionId);
    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantMessageId, role: "assistant", content: "" },
    ]);
    setInput("");
    setIsReplying(true);
    setContract(null);
    setDecision(null);
    setDebug(null);

    const typewriter = createTypewriterQueue({
      onCharacter(character) {
        appendAssistantText(assistantMessageId, character);
      },
    });
    typewriterRef.current = typewriter;

    try {
      const response = await fetch("/api/guide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      if (!response.ok || !response.body) {
        throw new Error("guide_request_failed");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let receivedDone = false;
      let receivedDeltaCount = 0;

      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const streamEvent = JSON.parse(line) as GuideStreamEvent;
          if (streamEvent.type === "meta") {
            setContract(streamEvent.contract);
          } else if (streamEvent.type === "delta") {
            typewriter.enqueue(
              streamEvent.text,
              receivedDeltaCount === 0
                ? "acknowledgement"
                : "continuation",
            );
            receivedDeltaCount += 1;
          } else if (streamEvent.type === "done") {
            receivedDone = true;
            setTurnId(streamEvent.turnId);
            setV2State(streamEvent.v2State);
            setHookProgress(streamEvent.hookProgress);
            setContract(streamEvent.contract);
            setDecision(streamEvent.decision);
            setStoryDraft(streamEvent.storyDraft);
            setDebug(streamEvent.debug);
          }
        }
        if (done) break;
      }

      if (!receivedDone) throw new Error("stream_ended_early");
      await typewriter.drain();
    } catch {
      typewriter.cancel();
      replaceAssistantText(
        assistantMessageId,
        "回复暂时没有连上，请再试一次。",
      );
      setDebug({
        localControllerMs: 0,
        firstContentMs: null,
        modelFirstContentMs: null,
        modelLatencyMs: 0,
        totalLatencyMs: 0,
        historyMessageCount: 0,
        requestInputChars: 0,
        storyMapRuntimeStatus: "disabled",
        storyMapPendingCount: 0,
        storyMapThroughTurnId: 0,
        storyMapTotalItemCount: 0,
        storyMapGuidanceStatus: "unavailable",
        storyMapCandidateCount: 0,
        storyMapSelectedNeed: null,
        decisionStatus: "upstream_error",
        decisionReason: "request_error",
        error: "request_error",
      });
    } finally {
      if (typewriterRef.current === typewriter) {
        typewriterRef.current = null;
      }
      setIsReplying(false);
    }
  }

  function appendAssistantText(messageId: string, text: string) {
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId
          ? { ...message, content: message.content + text }
          : message,
      ),
    );
  }

  function replaceAssistantText(messageId: string, text: string) {
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId ? { ...message, content: text } : message,
      ),
    );
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <main className={styles.main}>
      <section className={styles.chat}>
        <header className={styles.header}>
          <div>
            <h1>KidMagic V2</h1>
            <p className={styles.subtitle}>听见你的想法，也一起打开新可能</p>
          </div>
          <button
            className={styles.restartButton}
            disabled={isReplying || !scenario}
            onClick={handleRestart}
            type="button"
          >
            重新开始
          </button>
        </header>

        {!scenario ? (
          <form className={styles.setupForm} onSubmit={handleStartScenario}>
            <div>
              <p className={styles.setupEyebrow}>系统故事设置（测试用）</p>
              <h2>为这次对话给定一个故事起点</h2>
              <p className={styles.setupHelp}>
                这里的内容来自系统，不会被当成儿童自己说的话。
              </p>
            </div>
            <label className={styles.setupLabel}>
              故事背景
              <textarea
                className={styles.setupTextarea}
                maxLength={MAX_SCENARIO_BACKGROUND_CHARS}
                onChange={(event) => setDraftBackground(event.target.value)}
                rows={4}
                value={draftBackground}
              />
            </label>
            <label className={styles.setupLabel}>
              这次希望儿童创造什么
              <textarea
                className={styles.setupTextarea}
                maxLength={MAX_SCENARIO_TASK_CHARS}
                onChange={(event) => setDraftCreativeTask(event.target.value)}
                rows={3}
                value={draftCreativeTask}
              />
            </label>
            <button
              className={styles.setupButton}
              disabled={
                !draftBackground.trim() || !draftCreativeTask.trim()
              }
              type="submit"
            >
              开始这次故事
            </button>
          </form>
        ) : (
          <>
            <section className={styles.scenarioCard}>
              <p className={styles.scenarioLabel}>系统故事背景</p>
              <p>{scenario.background}</p>
              <p className={styles.scenarioLabel}>你的创作任务</p>
              <p>{scenario.creativeTask}</p>
            </section>

            <div className={styles.messages} aria-live="polite">
              {messages.length === 0 && (
                <div className={`${styles.messageRow} ${styles.assistantRow}`}>
                  <span className={styles.assistantAvatar} aria-hidden="true">
                    ✦
                  </span>
                  <p className={`${styles.message} ${styles.assistantMessage}`}>
                    准备好了，请讲讲你想到的内容吧。
                  </p>
                </div>
              )}

              {messages.map((message) => (
                <div
                  className={`${styles.messageRow} ${
                    message.role === "assistant"
                      ? styles.assistantRow
                      : styles.userRow
                  }`}
                  key={message.id}
                >
                  {message.role === "assistant" && (
                    <span className={styles.assistantAvatar} aria-hidden="true">
                      ✦
                    </span>
                  )}
                  <p
                    className={`${styles.message} ${
                      message.role === "assistant"
                        ? styles.assistantMessage
                        : styles.userMessage
                    } ${
                      message.role === "assistant" &&
                      message.id === messages.at(-1)?.id &&
                      isReplying
                        ? `${styles.thinking} ${styles.typingCursor}`
                        : ""
                    }`}
                  >
                    {message.content ||
                      (isReplying ? "正在回应…" : "暂时没有收到回复")}
                  </p>
                </div>
              ))}

              {storyDraft && (
                <section
                  aria-label="故事整理"
                  className={styles.storyDraftCard}
                >
                  <p className={styles.storyDraftLabel}>儿童故事整理</p>
                  <p className={styles.storyDraftText}>{storyDraft.text}</p>
                  <p className={styles.storyDraftNote}>
                    只整理系统背景和儿童表达，没有补写新的剧情。
                  </p>
                </section>
              )}

              <div ref={messagesEndRef} />
            </div>

            <details>
              <summary>V2 对话观察</summary>
              <div>
                <p>sessionId: {sessionId || "initializing"}</p>
                <p>scenarioId: {scenario.id}</p>
                <p>turnId: {turnId}</p>
                <p>move: {contract?.move ?? "none"}</p>
                <p>
                  guidance:{" "}
                  {contract ? String(contract.guidance.enabled) : "none"}
                </p>
                <p>dimension: {contract?.guidance.dimension ?? "none"}</p>
                <p>style: {contract?.guidance.style ?? "none"}</p>
                <p>questionBudget: {contract?.questionBudget ?? "none"}</p>
                <p>supportLevel: {contract?.supportLevel ?? "none"}</p>
                <p>reason: {contract?.reason ?? "none"}</p>
                <p>hookPhase: {hookProgress.phase}</p>
                <p>activeHookId: {hookProgress.activeHookId ?? "none"}</p>
                <p>
                  previousHookOutcome:{" "}
                  {decision?.previousHookOutcome ?? "none"}
                </p>
                <p>nextMove: {decision?.nextMove ?? "none"}</p>
                <p>
                  hookMode: {decision?.hookSelection?.mode ?? "none"}
                </p>
                <p>
                  hookType: {decision?.hookSelection?.hookType ?? "none"}
                </p>
                <p>
                  hookFocus: {decision?.hookSelection?.focus ?? "none"}
                </p>
                <p>hookProgress:</p>
                <ul>
                  {hookProgress.hooks.map((hook) => (
                    <li key={hook.id}>
                      {hook.id}: {hook.focus} [{hook.status}]
                    </li>
                  ))}
                </ul>
                <p>stuckStreak: {v2State.stuckStreak}</p>
                <p>
                  participationStatus: {participationStatusForState(v2State)}
                </p>
                <p>firstContentMs: {debug?.firstContentMs ?? "none"}</p>
                <p>
                  modelFirstContentMs:{" "}
                  {debug?.modelFirstContentMs ?? "none"}
                </p>
                <p>totalLatencyMs: {debug?.totalLatencyMs ?? "none"}</p>
                <p>modelLatencyMs: {debug?.modelLatencyMs ?? "none"}</p>
                <p>
                  localControllerMs: {debug?.localControllerMs ?? "none"}
                </p>
                <p>
                  historyMessageCount:{" "}
                  {debug?.historyMessageCount ?? "none"}
                </p>
                <p>
                  requestInputChars: {debug?.requestInputChars ?? "none"}
                </p>
                <p>
                  storyMapRuntimeStatus:{" "}
                  {debug?.storyMapRuntimeStatus ?? "none"}
                </p>
                <p>
                  storyMapPendingCount:{" "}
                  {debug?.storyMapPendingCount ?? "none"}
                </p>
                <p>
                  storyMapThroughTurnId:{" "}
                  {debug?.storyMapThroughTurnId ?? "none"}
                </p>
                <p>
                  storyMapTotalItemCount:{" "}
                  {debug?.storyMapTotalItemCount ?? "none"}
                </p>
                <p>
                  storyMapGuidanceStatus:{" "}
                  {debug?.storyMapGuidanceStatus ?? "none"}
                </p>
                <p>
                  storyMapCandidateCount:{" "}
                  {debug?.storyMapCandidateCount ?? "none"}
                </p>
                <p>
                  storyMapSelectedNeed:{" "}
                  {debug?.storyMapSelectedNeed ?? "none"}
                </p>
                <p>
                  decisionStatus: {debug?.decisionStatus ?? "none"}
                </p>
                <p>
                  decisionReason: {debug?.decisionReason ?? "none"}
                </p>
                <p>error: {debug?.error ?? "none"}</p>
              </div>
            </details>

            <form className={styles.form} onSubmit={handleSubmit}>
              <textarea
                aria-label="输入作品介绍"
                className={styles.input}
                disabled={isReplying || conversationStopped}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={
                  conversationStopped
                    ? "这次故事已完成，可以点击重新开始"
                    : "输入你想说的话"
                }
                rows={2}
                value={input}
              />
              <button
                className={styles.button}
                disabled={isReplying || conversationStopped || !input.trim()}
                type="submit"
              >
                {isReplying
                  ? "回复中"
                  : conversationStopped
                    ? "已完成"
                    : "发送"}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
