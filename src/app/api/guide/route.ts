import { NextResponse } from "next/server";
import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import {
  buildGuideTiming,
  countRequestInputChars,
} from "../../../lib/guide-timing";
import {
  createFallbackDecision,
  resolveDialogueDecision,
  safeAcknowledgeReply,
  updateDialoguePolicyState,
} from "../../../lib/dialogue-policy";
import {
  buildV01ModelRequest,
  buildV01SystemPrompt,
  EMPTY_MEMORY_UPDATE,
  getModelMessageContent,
  mergeMemoryUpdate,
  normalizeV01State,
  parseModelTurn,
} from "../../../lib/v01";
import type {
  GuideRequest,
  GuideResponse,
} from "../../../types/guide";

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

const SAFE_REPLY = safeAcknowledgeReply();

function getSafeCause(error: unknown) {
  if (!(error instanceof Error) || !error.cause) return undefined;
  const cause = error.cause;
  if (cause instanceof Error) {
    return {
      name: cause.name,
      message: cause.message,
      code:
        "code" in cause && typeof cause.code === "string"
          ? cause.code
          : undefined,
    };
  }
  return typeof cause === "string" ? cause : "Unknown cause";
}

export async function POST(request: Request) {
  const requestReceivedAt = Date.now();
  let body: Partial<GuideRequest>;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "请求内容无效", errorType: "invalid_request" },
      { status: 400 },
    );
  }

  if (
    typeof body.message !== "string" ||
    !body.message.trim() ||
    typeof body.sessionId !== "string" ||
    !body.sessionId.trim() ||
    !Number.isInteger(body.turnId) ||
    (body.turnId ?? -1) < 1
  ) {
    return NextResponse.json(
      { error: "请求状态无效", errorType: "invalid_request" },
      { status: 400 },
    );
  }

  if (!client || !model) {
    return NextResponse.json(
      {
        error: "模型服务配置不完整，请联系管理员。",
        errorType: "configuration_error",
      },
      { status: 500 },
    );
  }

  const previousState = normalizeV01State(body.v01State);
  const turnId = body.turnId as number;

  try {
    const recentHistory = Array.isArray(body.history)
      ? body.history.slice(-4)
      : [];
    const messages: ChatCompletionMessageParam[] = [
      { role: "system", content: buildV01SystemPrompt(previousState) },
      ...recentHistory,
      { role: "user", content: body.message.trim() },
    ];
    const historyMessageCount = recentHistory.length;
    const requestInputChars = countRequestInputChars(messages);

    const modelRequestStartedAt = Date.now();
    const modelRequest = buildV01ModelRequest(model, messages);
    const completion = await client.chat.completions.create(modelRequest);
    const modelResponseReceivedAt = Date.now();
    const content = getModelMessageContent(
      completion.choices[0]?.message,
    );
    const contentPresent = content.trim().length > 0;
    const contentLength = content.length;
    const parseResult = parseModelTurn(content);

    if (parseResult.status !== "ok") {
      const fallbackDecision = createFallbackDecision(parseResult.status);
      const timing = buildGuideTiming({
        requestReceivedAt,
        modelRequestStartedAt,
        modelResponseReceivedAt,
        responsePreparedAt: Date.now(),
        historyMessageCount,
        requestInputChars,
        modelContentLength: contentLength,
      });
      const response: GuideResponse = {
        reply: SAFE_REPLY,
        action: fallbackDecision.selectedMove,
        memoryUpdate: EMPTY_MEMORY_UPDATE,
        v01State: previousState,
        shouldFinish: false,
        decision: fallbackDecision,
        debug: {
          mode: "fallback",
          questionGoal: "安全降级",
          usedKeywords: [],
          latencyMs: timing.modelLatencyMs,
          ...timing,
          error: parseResult.status,
          parseStatus: parseResult.status,
          parseSource: parseResult.source,
          contentPresent,
          contentLength,
          rawPreview: content.slice(0, 300),
          factsNormalization: parseResult.factsNormalization,
          parsedAction: parseResult.parsedAction,
          receivedMemoryUpdate: parseResult.receivedMemoryUpdate,
          primaryGoal: fallbackDecision.primaryGoal,
          selectedMove: fallbackDecision.selectedMove,
          creativeDimension: fallbackDecision.creativeDimension,
          anchor: fallbackDecision.anchor,
          questionBudget: fallbackDecision.questionBudget,
          supportLevel: fallbackDecision.supportLevel,
          stuckStreak: previousState.stuckStreak,
          decisionAccepted: fallbackDecision.accepted,
          fallbackReason: fallbackDecision.fallbackReason,
        },
      };
      return NextResponse.json(response);
    }

    const parsed = parseResult.parsed;
    const resolution = resolveDialogueDecision({
      currentMessage: body.message.trim(),
      currentState: previousState,
      turnAnalysis: parsed.turnAnalysis,
      proposedDecision: parsed.proposedDecision,
      memoryUpdate: parsed.memoryUpdate,
      shouldFinish: parsed.shouldFinish,
      proposedReply: parsed.reply,
    });
    const merged = mergeMemoryUpdate(
      previousState,
      parsed.memoryUpdate,
      resolution.decision.selectedMove,
      turnId,
    );
    const staleDecision = createFallbackDecision(
      "stale_turn",
      "较旧或重复轮次不更新状态",
    );
    const decision = merged.applied ? resolution.decision : staleDecision;
    const reply = merged.applied
      ? Array.from(resolution.reply).slice(0, 40).join("")
      : SAFE_REPLY;
    const state = merged.applied
      ? updateDialoguePolicyState(
          merged.state,
          decision,
          reply,
          parsed.turnAnalysis,
        )
      : merged.state;
    const action = decision.selectedMove;
    const timing = buildGuideTiming({
      requestReceivedAt,
      modelRequestStartedAt,
      modelResponseReceivedAt,
      responsePreparedAt: Date.now(),
      historyMessageCount,
      requestInputChars,
      modelContentLength: contentLength,
    });
    const response: GuideResponse = {
      reply,
      action,
      memoryUpdate: merged.applied ? parsed.memoryUpdate : EMPTY_MEMORY_UPDATE,
      v01State: state,
      shouldFinish: merged.applied && decision.selectedMove === "CLOSE",
      decision,
      debug: {
        mode: "model",
        questionGoal: decision.reason,
        usedKeywords: [],
        latencyMs: timing.modelLatencyMs,
        ...timing,
        error: merged.applied ? null : "stale_turn",
        parseStatus: "ok",
        parseSource: parseResult.source,
        contentPresent,
        contentLength,
        factsNormalization: parseResult.factsNormalization,
        parsedAction: parseResult.parsedAction,
        receivedMemoryUpdate: parseResult.receivedMemoryUpdate,
        primaryGoal: decision.primaryGoal,
        selectedMove: decision.selectedMove,
        creativeDimension: decision.creativeDimension,
        anchor: decision.anchor,
        questionBudget: decision.questionBudget,
        supportLevel: decision.supportLevel,
        stuckStreak: state.stuckStreak,
        decisionAccepted: decision.accepted,
        fallbackReason: decision.fallbackReason,
      },
    };

    console.log("[guide] request complete", {
      sessionId: body.sessionId,
      turnId: body.turnId,
      latencyMs: Date.now() - requestReceivedAt,
      action,
      error: response.debug.error,
    });
    return NextResponse.json(response);
  } catch (error) {
    const apiError = error as {
      status?: number;
      code?: string;
      request_id?: string;
    };
    console.error("[guide] upstream API request failed", {
      name: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : "Unknown error",
      status: apiError.status,
      code: apiError.code,
      requestId: apiError.request_id,
      cause: getSafeCause(error),
    });
    return NextResponse.json(
      {
        error: "模型服务调用失败，请稍后再试。",
        errorType: "upstream_api_error",
      },
      { status: 502 },
    );
  }
}
