"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { INITIAL_V2_STATE } from "../lib/fast-controller";
import type {
  ChatMessage,
  GuideRequest,
  GuideStreamEvent,
  StreamDebug,
  TurnContract,
  V2State,
} from "../types/v2";
import styles from "./page.module.css";

type DisplayMessage = ChatMessage & {
  id: string;
};

function createId(prefix: string) {
  return `${prefix}-${globalThis.crypto.randomUUID()}`;
}

export default function Home() {
  const initialSessionId = useId();
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [isReplying, setIsReplying] = useState(false);
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [turnId, setTurnId] = useState(0);
  const [v2State, setV2State] = useState<V2State>(INITIAL_V2_STATE);
  const [contract, setContract] = useState<TurnContract | null>(null);
  const [debug, setDebug] = useState<StreamDebug | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isReplying]);

  function handleRestart() {
    setMessages([]);
    setInput("");
    setIsReplying(false);
    setSessionId(globalThis.crypto.randomUUID());
    setTurnId(0);
    setV2State(INITIAL_V2_STATE);
    setContract(null);
    setDebug(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const content = input.trim();
    if (!content || isReplying) return;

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
      sessionId: activeSessionId,
      turnId: nextTurnId,
      v2State,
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
    setDebug(null);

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
            appendAssistantText(assistantMessageId, streamEvent.text);
          } else if (streamEvent.type === "done") {
            receivedDone = true;
            setTurnId(streamEvent.turnId);
            setV2State(streamEvent.v2State);
            setContract(streamEvent.contract);
            setDebug(streamEvent.debug);
          }
        }
        if (done) break;
      }

      if (!receivedDone) throw new Error("stream_ended_early");
    } catch {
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
        error: "request_error",
      });
    } finally {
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
            disabled={isReplying}
            onClick={handleRestart}
            type="button"
          >
            重新开始
          </button>
        </header>

        <div className={styles.messages} aria-live="polite">
          {messages.length === 0 && (
            <div className={`${styles.messageRow} ${styles.assistantRow}`}>
              <span className={styles.assistantAvatar} aria-hidden="true">
                ✦
              </span>
              <p className={`${styles.message} ${styles.assistantMessage}`}>
                跟我讲讲你的作品吧，它现在最特别的地方是什么？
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
                  message.role === "assistant" && !message.content
                    ? styles.thinking
                    : ""
                }`}
              >
                {message.content ||
                  (isReplying ? "正在回应…" : "暂时没有收到回复")}
              </p>
            </div>
          ))}

          <div ref={messagesEndRef} />
        </div>

        <details>
          <summary>V2 对话观察</summary>
          <div>
            <p>sessionId: {sessionId || "initializing"}</p>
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
            <p>stuckStreak: {v2State.stuckStreak}</p>
            <p>firstContentMs: {debug?.firstContentMs ?? "none"}</p>
            <p>
              modelFirstContentMs: {debug?.modelFirstContentMs ?? "none"}
            </p>
            <p>totalLatencyMs: {debug?.totalLatencyMs ?? "none"}</p>
            <p>modelLatencyMs: {debug?.modelLatencyMs ?? "none"}</p>
            <p>
              localControllerMs: {debug?.localControllerMs ?? "none"}
            </p>
            <p>
              historyMessageCount: {debug?.historyMessageCount ?? "none"}
            </p>
            <p>requestInputChars: {debug?.requestInputChars ?? "none"}</p>
            <p>error: {debug?.error ?? "none"}</p>
          </div>
        </details>

        <form className={styles.form} onSubmit={handleSubmit}>
          <textarea
            aria-label="输入作品介绍"
            className={styles.input}
            disabled={isReplying}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="输入你想说的话"
            rows={2}
            value={input}
          />
          <button
            className={styles.button}
            disabled={isReplying || !input.trim()}
            type="submit"
          >
            {isReplying ? "回复中" : "发送"}
          </button>
        </form>
      </section>
    </main>
  );
}
