import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import {
  fallbackContinuationForContract,
  fastAcknowledgementForContract,
  selectTurnContract,
} from "../../../lib/fast-controller.ts";
import {
  buildV2ModelRequest,
  buildV2SystemPrompt,
} from "../../../lib/reply-prompt.ts";
import { normalizeStoryScenario } from "../../../lib/story-scenario.ts";
import {
  assessDecisionForContext,
  parseSemanticTurnDecision,
} from "../../../lib/turn-decision.ts";
import type {
  ChatMessage,
  GuideRequest,
  GuideStreamEvent,
  SemanticTurnDecision,
  StreamDebug,
} from "../../../types/v2";

const apiKey = process.env.MODEL_API_KEY;
const baseURL = process.env.MODEL_BASE_URL;
const model = process.env.MODEL_ID;

const client =
  apiKey && baseURL
    ? new OpenAI({
        apiKey,
        baseURL,
        timeout: 8000,
        maxRetries: 0,
      })
    : null;

const MAX_MESSAGE_CHARS = 2000;
const HISTORY_LIMIT = 6;

export async function POST(request: Request) {
  const requestReceivedAt = performance.now();
  let body: Partial<GuideRequest>;

  try {
    body = await request.json();
  } catch {
    return jsonError("请求内容无效", "invalid_request", 400);
  }

  if (
    typeof body.message !== "string" ||
    !body.message.trim() ||
    body.message.trim().length > MAX_MESSAGE_CHARS ||
    typeof body.sessionId !== "string" ||
    !body.sessionId.trim() ||
    !validTurnId(body.turnId)
  ) {
    return jsonError("请求状态无效", "invalid_request", 400);
  }
  const scenario = normalizeStoryScenario(body.scenario);
  if (!scenario) {
    return jsonError("故事背景或创作任务无效", "invalid_scenario", 400);
  }

  if (!client || !model) {
    return jsonError(
      "模型服务配置不完整，请检查 .env.local。",
      "configuration_error",
      500,
    );
  }

  const childText = body.message.trim();
  const turnId = body.turnId;
  const controllerStartedAt = performance.now();
  const selection = selectTurnContract(childText, body.v2State, turnId);
  const localControllerMs = elapsedMs(
    performance.now(),
    controllerStartedAt,
  );
  if (!selection.applied) {
    return jsonError("较旧或重复轮次已忽略", "stale_turn", 409);
  }

  const history = sanitizeHistory(body.history);
  const systemPrompt = buildV2SystemPrompt(selection.contract, scenario);
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    ...history,
    { role: "user", content: childText },
  ];
  const requestInputChars = messages.reduce(
    (total, message) =>
      total +
      (typeof message.content === "string" ? message.content.length : 0),
    0,
  );

  const encoder = new TextEncoder();
  const responseStream = new ReadableStream<Uint8Array>({
    start(controller) {
      enqueueEvent(controller, encoder, {
        type: "meta",
        turnId,
        contract: selection.contract,
      });

      void streamModelReply({
        childText,
        controller,
        encoder,
        history,
        requestReceivedAt,
        localControllerMs,
        historyMessageCount: history.length,
        requestInputChars,
        messages,
        scenario,
        turnId,
        selection,
      });
    },
  });

  return new Response(responseStream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

type StreamModelInput = {
  childText: string;
  controller: ReadableStreamDefaultController<Uint8Array>;
  encoder: TextEncoder;
  history: ChatMessage[];
  requestReceivedAt: number;
  localControllerMs: number;
  historyMessageCount: number;
  requestInputChars: number;
  messages: ChatCompletionMessageParam[];
  scenario: NonNullable<ReturnType<typeof normalizeStoryScenario>>;
  turnId: number;
  selection: ReturnType<typeof selectTurnContract>;
};

async function streamModelReply(input: StreamModelInput): Promise<void> {
  const {
    childText,
    controller,
    encoder,
    history,
    requestReceivedAt,
    localControllerMs,
    historyMessageCount,
    requestInputChars,
    messages,
    scenario,
    turnId,
    selection,
  } = input;
  const modelStartedAt = performance.now();
  const fastAcknowledgement = fastAcknowledgementForContract(
    selection.contract,
  );
  enqueueEvent(controller, encoder, {
    type: "delta",
    text: fastAcknowledgement,
  });
  const firstContentMs = elapsedMs(performance.now(), requestReceivedAt);
  let modelFirstContentMs: number | null = null;
  let modelContinuation = "";
  let decision: SemanticTurnDecision | null = null;
  let decisionStatus: StreamDebug["decisionStatus"] = "upstream_error";
  let decisionReason: string | null = null;
  let error: string | null = null;

  try {
    const modelRequest = buildV2ModelRequest(model as string, messages);
    const completion = await client!.chat.completions.create(modelRequest);
    const content = completion.choices[0]?.message?.content;
    if (typeof content === "string" && content.trim()) {
      modelFirstContentMs = elapsedMs(
        performance.now(),
        requestReceivedAt,
      );
      const parsed = parseSemanticTurnDecision(content);
      if (parsed.status === "ok") {
        const assessment = assessDecisionForContext(parsed.decision, {
          childText,
          history,
          scenario,
          explicitStop: selection.contract.move === "CLOSE",
        });
        if (assessment.publishable) {
          decision = parsed.decision;
          decisionStatus = "ok";
          decisionReason = assessment.reason;
          modelContinuation = decision.reply;
        } else {
          decisionStatus = "quality_rejected";
          decisionReason = assessment.reason;
          error = "decision_rejected";
        }
      } else {
        decisionStatus = parsed.status;
        decisionReason = parsed.issues[0] ?? null;
        error = parsed.status;
      }
    } else {
      decisionStatus = "parse_error";
      decisionReason = "empty_model_content";
      error = "empty_model_reply";
    }
    if (modelContinuation) {
      enqueueEvent(controller, encoder, {
        type: "delta",
        text: modelContinuation,
      });
    }
  } catch (cause) {
    decisionStatus = "upstream_error";
    decisionReason = "upstream_api_error";
    error = "upstream_api_error";
    console.error("[guide-v2] upstream request failed", safeError(cause));
  }

  if (!modelContinuation.trim()) {
    const fallback = fallbackContinuationForContract(selection.contract);
    enqueueEvent(controller, encoder, {
      type: "delta",
      text: fallback,
    });
    error ??= "empty_model_reply";
  }

  const debug: StreamDebug = {
    localControllerMs,
    firstContentMs,
    modelFirstContentMs,
    modelLatencyMs: elapsedMs(performance.now(), modelStartedAt),
    totalLatencyMs: elapsedMs(performance.now(), requestReceivedAt),
    historyMessageCount,
    requestInputChars,
    decisionStatus,
    decisionReason,
    error,
  };
  enqueueEvent(controller, encoder, {
    type: "done",
    turnId,
    v2State: selection.nextState,
    contract: selection.contract,
    decision,
    debug,
  });
  controller.close();

  console.log("[guide-v2] request complete", {
    turnId,
    move: selection.contract.move,
    dimension: selection.contract.guidance.dimension,
    nextMove: decision?.nextMove ?? null,
    decisionStatus,
    decisionReason,
    firstContentMs,
    modelFirstContentMs,
    totalLatencyMs: debug.totalLatencyMs,
    error,
  });
}

function sanitizeHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (message): message is ChatMessage =>
        isRecord(message) &&
        (message.role === "user" || message.role === "assistant") &&
        typeof message.content === "string" &&
        Boolean(message.content.trim()),
    )
    .slice(-HISTORY_LIMIT)
    .map((message) => ({
      role: message.role,
      content: message.content.trim().slice(0, MAX_MESSAGE_CHARS),
    }));
}

function enqueueEvent(
  controller: ReadableStreamDefaultController<Uint8Array>,
  encoder: TextEncoder,
  event: GuideStreamEvent,
) {
  controller.enqueue(
    encoder.encode(`${JSON.stringify(event)}\n`),
  );
}

function jsonError(message: string, errorType: string, status: number) {
  return Response.json(
    { error: message, errorType },
    { status },
  );
}

function safeError(error: unknown) {
  if (!(error instanceof Error)) return { name: "UnknownError" };
  const code =
    "code" in error && typeof error.code === "string"
      ? error.code
      : undefined;
  const status =
    "status" in error && typeof error.status === "number"
      ? error.status
      : undefined;
  return {
    name: error.name,
    message: error.message,
    code,
    status,
  };
}

function elapsedMs(later: number, earlier: number): number {
  if (!Number.isFinite(later) || !Number.isFinite(earlier)) return 0;
  return Math.max(0, Math.round(later - earlier));
}

function validTurnId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
