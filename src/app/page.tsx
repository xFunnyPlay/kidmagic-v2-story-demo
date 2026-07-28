"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import styles from "./page.module.css";
import type {
  GuideDebug,
  GuideMessage,
  GuideRequest,
  GuideResponse,
  MemoryUpdate,
  V01State,
} from "../types/guide";

const INITIAL_STATE: V01State = {
  activeFacts: [],
  activeEvents: [],
  lastAction: null,
  lastGoal: null,
  lastMove: null,
  consecutiveQuestionTurns: 0,
  creativeCooldownTurnsRemaining: 0,
  stuckStreak: 0,
  lastCreativeDimension: null,
  exploredCreativeDimensions: [],
  lastCompletedTurnId: 0,
  nextFactId: 1,
};

const EMPTY_UPDATE: MemoryUpdate = {
  factsToAdd: [],
  factIdsToRemove: [],
  eventsToAdd: [],
};

function createSessionId() {
  return globalThis.crypto.randomUUID();
}

function getRenderableFact(
  fact: V01State["activeFacts"][number],
  index: number,
) {
  const value = fact as unknown;
  const id =
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    value.id.trim()
      ? value.id.trim()
      : `unassigned-${index + 1}`;
  const text =
    typeof value === "object" &&
    value !== null &&
    "text" in value &&
    typeof value.text === "string"
      ? value.text
      : typeof value === "string"
        ? value
        : "";
  return {
    id,
    text,
    key: `${id}:${text}:${index}`,
  };
}

export default function Home() {
  const initialSessionId = useId();
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<GuideMessage[]>([]);
  const [isReplying, setIsReplying] = useState(false);
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [turnId, setTurnId] = useState(0);
  const [v01State, setV01State] = useState<V01State>(INITIAL_STATE);
  const [debug, setDebug] = useState<GuideDebug | null>(null);
  const [memoryUpdate, setMemoryUpdate] =
    useState<MemoryUpdate>(EMPTY_UPDATE);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isReplying]);

  function getDisplayContent(message: GuideMessage) {
    if (message.role !== "assistant") return message.content;
    return message.content.replace(/^\s*引导\s*[:：]\s*/, "");
  }

  function handleRestart() {
    setMessages([]);
    setInput("");
    setIsReplying(false);
    setSessionId(createSessionId());
    setTurnId(0);
    setV01State(INITIAL_STATE);
    setDebug(null);
    setMemoryUpdate(EMPTY_UPDATE);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const content = input.trim();
    if (!content || isReplying) return;

    const userMessage: GuideMessage = { role: "user", content };
    const nextMessages = [...messages, userMessage];
    const nextTurnId = turnId + 1;
    const activeSessionId = sessionId || createSessionId();
    if (!sessionId) setSessionId(activeSessionId);
    const requestBody: GuideRequest = {
      message: content,
      history: messages,
      sessionId: activeSessionId,
      turnId: nextTurnId,
      v01State,
    };

    setMessages(nextMessages);
    setInput("");
    setIsReplying(true);

    try {
      const response = await fetch("/api/guide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        throw new Error("Guide request failed");
      }

      const data: GuideResponse = await response.json();
      setTurnId(nextTurnId);
      setV01State(data.v01State);
      setMemoryUpdate(data.memoryUpdate);
      setDebug(data.debug);
      setMessages((currentMessages) => [
        ...currentMessages,
        { role: "assistant", content: data.reply },
      ]);
    } catch {
      setDebug({
        mode: "fallback",
        questionGoal: "请求失败",
        usedKeywords: [],
        latencyMs: 0,
        totalLatencyMs: 0,
        modelLatencyMs: 0,
        localProcessingLatencyMs: 0,
        historyMessageCount: 0,
        requestInputChars: 0,
        modelContentLength: 0,
        error: "request_error",
        parseStatus: "parse_error",
        parseSource: "none",
        contentPresent: false,
        contentLength: 0,
        factsNormalization: "none",
        parsedAction: null,
        receivedMemoryUpdate: null,
        primaryGoal: "COMMUNICATION",
        selectedMove: "ACKNOWLEDGE_AND_WAIT",
        creativeDimension: null,
        anchor: null,
        questionBudget: 0,
        supportLevel: 0,
        stuckStreak: v01State.stuckStreak,
        decisionAccepted: false,
        fallbackReason: "request_error",
      });
      setMessages((currentMessages) => [
        ...currentMessages,
        { role: "assistant", content: "回复失败了，请再试一次。" },
      ]);
    } finally {
      setIsReplying(false);
    }
  }

  return (
    <main className={styles.main}>
      <section className={styles.chat}>
        <header className={styles.header}>
          <div>
            <h1>KidMagic</h1>
            <p className={styles.subtitle}>和我讲讲你的作品吧</p>
          </div>
          <button
            className={styles.restartButton}
            disabled={isReplying}
            onClick={handleRestart}
            type="button"
          >
            重新开始
          </button>
        </header>

        <div className={styles.messages} aria-live="polite">
          {messages.length === 0 && !isReplying && (
            <div className={`${styles.messageRow} ${styles.assistantRow}`}>
              <span className={styles.assistantAvatar} aria-hidden="true">
                ✦
              </span>
              <p className={`${styles.message} ${styles.assistantMessage}`}>
                你的作品是什么样子的？可以从最喜欢的地方开始讲。
              </p>
            </div>
          )}

          {messages.map((message, index) => (
            <div
              className={`${styles.messageRow} ${
                message.role === "assistant"
                  ? styles.assistantRow
                  : styles.userRow
              }`}
              key={`${message.role}-${message.content}-${index}`}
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
                }`}
              >
                {getDisplayContent(message)}
              </p>
            </div>
          ))}

          {isReplying && (
            <div className={`${styles.messageRow} ${styles.assistantRow}`}>
              <span className={styles.assistantAvatar} aria-hidden="true">
                ✦
              </span>
              <p
                className={`${styles.message} ${styles.assistantMessage} ${styles.thinking}`}
              >
                正在想一想……
              </p>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <details>
          <summary>V0.1 调试</summary>
          <div>
            <p>sessionId: {sessionId || "initializing"}</p>
            <p>turnId: {turnId}</p>
            <p>lastAction: {v01State.lastAction ?? "none"}</p>
            <p>primaryGoal: {debug?.primaryGoal ?? "none"}</p>
            <p>selectedMove: {debug?.selectedMove ?? "none"}</p>
            <p>
              creativeDimension: {debug?.creativeDimension ?? "none"}
            </p>
            <p>supportLevel: {debug?.supportLevel ?? "none"}</p>
            <p>anchor: {debug?.anchor ?? "none"}</p>
            <p>questionBudget: {debug?.questionBudget ?? "none"}</p>
            <p>
              decisionAccepted:{" "}
              {debug ? String(debug.decisionAccepted) : "none"}
            </p>
            <p>fallbackReason: {debug?.fallbackReason ?? "none"}</p>
            <p>
              consecutiveQuestionTurns:{" "}
              {v01State.consecutiveQuestionTurns}
            </p>
            <p>
              creativeCooldownTurnsRemaining:{" "}
              {v01State.creativeCooldownTurnsRemaining}
            </p>
            <p>stuckStreak: {v01State.stuckStreak}</p>
            <p>activeFacts:</p>
            {v01State.activeFacts.length > 0 ? (
              <ul>
                {v01State.activeFacts.map((fact, index) => {
                  const renderedFact = getRenderableFact(fact, index);
                  return (
                    <li key={renderedFact.key}>
                      {renderedFact.id}: {renderedFact.text}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>none</p>
            )}
            <p>activeEvents:</p>
            <pre>{JSON.stringify(v01State.activeEvents, null, 2)}</pre>
            <p>memoryUpdate:</p>
            <pre>{JSON.stringify(memoryUpdate, null, 2)}</pre>
            <p>
              latency (legacy model):{" "}
              {debug ? `${debug.latencyMs} ms` : "none"}
            </p>
            <div>
              <p>Timing</p>
              <p>
                totalLatencyMs: {debug?.totalLatencyMs ?? "none"}
              </p>
              <p>
                modelLatencyMs: {debug?.modelLatencyMs ?? "none"}
              </p>
              <p>
                localProcessingLatencyMs:{" "}
                {debug?.localProcessingLatencyMs ?? "none"}
              </p>
              <p>
                historyMessageCount:{" "}
                {debug?.historyMessageCount ?? "none"}
              </p>
              <p>
                requestInputChars: {debug?.requestInputChars ?? "none"}
              </p>
              <p>
                modelContentLength:{" "}
                {debug?.modelContentLength ?? "none"}
              </p>
            </div>
            <p>error: {debug?.error ?? "none"}</p>
            <p>parseStatus: {debug?.parseStatus ?? "none"}</p>
            <p>parseSource: {debug?.parseSource ?? "none"}</p>
            <p>
              contentPresent:{" "}
              {debug ? String(debug.contentPresent) : "none"}
            </p>
            <p>contentLength: {debug?.contentLength ?? "none"}</p>
            <p>
              factsNormalization: {debug?.factsNormalization ?? "none"}
            </p>
            {debug?.rawPreview !== undefined && (
              <>
                <p>rawPreview:</p>
                <pre>{debug.rawPreview}</pre>
              </>
            )}
            <p>parsedAction: {debug?.parsedAction ?? "none"}</p>
            <p>receivedMemoryUpdate:</p>
            <pre>
              {JSON.stringify(debug?.receivedMemoryUpdate ?? null, null, 2)}
            </pre>
          </div>
        </details>

        <form className={styles.form} onSubmit={handleSubmit}>
          <input
            aria-label="输入作品介绍"
            className={styles.input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="输入你想说的话"
            type="text"
            value={input}
            disabled={isReplying}
          />
          <button
            className={styles.button}
            disabled={isReplying || !input.trim()}
            type="submit"
          >
            发送
          </button>
        </form>
      </section>
    </main>
  );
}
