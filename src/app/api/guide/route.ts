import OpenAI from "openai";
import {
  fastAcknowledgementForContract,
  selectTurnContract,
} from "../../../lib/fast-controller.ts";
import {
  applyHookAwareDecision,
} from "../../../lib/hook-decision-transition.ts";
import {
  assessHookAwareDecision,
  parseHookAwareTurnDecision,
} from "../../../lib/hook-decision.ts";
import {
  normalizeHookProgressState,
} from "../../../lib/hook-progress.ts";
import {
  buildHookAwareModelRequest,
  buildHookAwareSystemPrompt,
} from "../../../lib/hook-prompt.ts";
import { normalizeStoryScenario } from "../../../lib/story-scenario.ts";
import { buildStoryDraft } from "../../../lib/story-draft.ts";
import {
  getPublishedStoryMapSnapshot,
  submitIncrementalStoryMapPlanning,
  submitInitialStoryMapPlanning,
} from "../../../lib/story-map-background-service.ts";
import {
  findMatchingStoryMapTarget,
  selectAcceptableStoryMapRecovery,
  selectPublishedStoryMapGuidance,
} from "../../../lib/story-map-guidance.ts";
import type {
  ChatMessage,
  GuideRequest,
  GuideStreamEvent,
  HookAwareTurnDecision,
  HookProgressState,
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
const STORY_MAP_CHILD_HISTORY_LIMIT = 20;
const STORY_MAP_CHILD_CONTEXT_CHARS = 6000;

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
  const sessionId = body.sessionId.trim();
  const turnId = body.turnId;
  const hookProgress = normalizeHookProgressState(body.hookProgress);
  if (turnId <= hookProgress.lastUpdatedTurnId) {
    return jsonError("较旧或重复轮次已忽略", "stale_turn", 409);
  }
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
  const childContext = buildCumulativeChildContext(body.history, childText);
  submitInitialStoryMapPlanning({
    sessionId,
    turnId,
    childText,
    systemContext: JSON.stringify({
      background: scenario.background,
      creativeTask: scenario.creativeTask,
    }),
  });
  const storyMapSnapshot = getPublishedStoryMapSnapshot(sessionId);
  const storyMapGuidance = selectPublishedStoryMapGuidance(
    storyMapSnapshot,
    hookProgress,
  );
  const fastAcknowledgement = fastAcknowledgementForContract(
    selection.contract,
  );
  const systemPrompt = buildHookAwareSystemPrompt({
    scenario,
    hookProgress,
    fastAcknowledgement,
    explicitStop: selection.contract.move === "CLOSE",
    storyMapTargets: storyMapGuidance.candidates,
  });
  const modelRequest = buildHookAwareModelRequest({
    model,
    systemPrompt,
    history,
    childText,
  });
  const requestInputChars = modelRequest.messages.reduce(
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
        childContext,
        controller,
        encoder,
        history,
        requestReceivedAt,
        localControllerMs,
        historyMessageCount: history.length,
        requestInputChars,
        modelRequest,
        scenario,
        sessionId,
        turnId,
        selection,
        hookProgress,
        fastAcknowledgement,
        storyMapSnapshot,
        storyMapGuidance,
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
  childContext: string;
  controller: ReadableStreamDefaultController<Uint8Array>;
  encoder: TextEncoder;
  history: ChatMessage[];
  requestReceivedAt: number;
  localControllerMs: number;
  historyMessageCount: number;
  requestInputChars: number;
  modelRequest: ReturnType<typeof buildHookAwareModelRequest>;
  scenario: NonNullable<ReturnType<typeof normalizeStoryScenario>>;
  sessionId: string;
  turnId: number;
  selection: ReturnType<typeof selectTurnContract>;
  hookProgress: HookProgressState;
  fastAcknowledgement: string;
  storyMapSnapshot: ReturnType<typeof getPublishedStoryMapSnapshot>;
  storyMapGuidance: ReturnType<typeof selectPublishedStoryMapGuidance>;
};

async function streamModelReply(input: StreamModelInput): Promise<void> {
  const {
    childText,
    childContext,
    controller,
    encoder,
    history,
    requestReceivedAt,
    localControllerMs,
    historyMessageCount,
    requestInputChars,
    modelRequest,
    scenario,
    sessionId,
    turnId,
    selection,
    hookProgress,
    fastAcknowledgement,
    storyMapSnapshot,
    storyMapGuidance,
  } = input;
  const modelStartedAt = performance.now();
  enqueueEvent(controller, encoder, {
    type: "delta",
    text: fastAcknowledgement,
  });
  const firstContentMs = elapsedMs(performance.now(), requestReceivedAt);
  let modelFirstContentMs: number | null = null;
  let modelContinuation = "";
  let decision: HookAwareTurnDecision | null = null;
  let nextHookProgress = hookProgress;
  let decisionStatus: StreamDebug["decisionStatus"] = "upstream_error";
  let decisionReason: string | null = null;
  let error: string | null = null;
  let selectedStoryMapNeed =
    storyMapGuidance.status === "target"
      ? storyMapGuidance.target.need
      : null;

  const localClosingDecision =
    buildLocalClosingDecision(selection.contract, hookProgress) ??
    buildStoryMapClosingDecision(
      selection.contract,
      hookProgress,
      storyMapGuidance,
    );
  if (localClosingDecision) {
    const transition = applyHookAwareDecision(
      hookProgress,
      localClosingDecision,
      turnId,
      childText,
    );
    if (transition.applied) {
      decision = localClosingDecision;
      nextHookProgress = transition.state;
      decisionStatus = "ok";
      decisionReason = transition.reason;
      modelContinuation = localClosingDecision.reply;
    } else {
      decisionStatus = "quality_rejected";
      decisionReason = transition.detail
        ? `${transition.reason}:${transition.detail}`
        : transition.reason;
      error = "decision_transition_rejected";
    }
  } else {
    try {
      const completion = await client!.chat.completions.create(modelRequest);
      const content = completion.choices[0]?.message?.content;
      if (typeof content === "string" && content.trim()) {
        modelFirstContentMs = elapsedMs(
          performance.now(),
          requestReceivedAt,
        );
        const parsed = parseHookAwareTurnDecision(content);
        if (parsed.status === "ok") {
          const matchingStoryMapTarget =
            storyMapGuidance.status === "target"
              ? findMatchingStoryMapTarget(
                  parsed.decision,
                  storyMapGuidance.candidates,
                )
              : null;
          const storyMapAccepted =
            storyMapGuidance.status !== "target" || matchingStoryMapTarget;
          const assessment = storyMapAccepted
              ? assessHookAwareDecision(parsed.decision, {
                childText,
                childContext,
                history,
                scenario,
                hookProgress,
                explicitStop: false,
                storyMapTargetActive: storyMapGuidance.status === "target",
              })
            : { accepted: false as const, reason: "story_map_target_mismatch" };
          if (assessment.accepted) {
            const transition = applyHookAwareDecision(
              hookProgress,
              parsed.decision,
              turnId,
              childText,
            );
            if (transition.applied) {
              decision = parsed.decision;
              nextHookProgress = transition.state;
              decisionStatus = "ok";
              decisionReason = transition.reason;
              if (matchingStoryMapTarget) {
                selectedStoryMapNeed = matchingStoryMapTarget.need;
              }
              modelContinuation = decision.reply;
            } else {
              decisionStatus = "quality_rejected";
              decisionReason = transition.detail
                ? `${transition.reason}:${transition.detail}`
                : transition.reason;
              error = "decision_transition_rejected";
            }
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
  }

  if (localClosingDecision && modelContinuation) {
    enqueueEvent(controller, encoder, {
      type: "delta",
      text: modelContinuation,
    });
  }

  if (!modelContinuation.trim() && storyMapGuidance.status === "target") {
    const recovery = selectAcceptableStoryMapRecovery(
      storyMapGuidance.candidates,
      selection.contract,
      hookProgress,
      (candidate) =>
        assessHookAwareDecision(candidate, {
          childText,
          childContext,
          history,
          scenario,
          hookProgress,
          explicitStop: false,
          storyMapTargetActive: true,
        }).accepted,
    );
    if (recovery) {
      const recoveryTransition = applyHookAwareDecision(
        hookProgress,
        recovery.decision,
        turnId,
        childText,
      );
      if (recoveryTransition.applied) {
        const originalFailure = `${decisionStatus}:${decisionReason ?? "unknown"}`;
        decision = recovery.decision;
        nextHookProgress = recoveryTransition.state;
        decisionStatus = "ok";
        decisionReason = `story_map_recovery:${originalFailure}`;
        selectedStoryMapNeed = recovery.target.need;
        error = null;
        modelContinuation = recovery.decision.reply;
        enqueueEvent(controller, encoder, {
          type: "delta",
          text: modelContinuation,
        });
      }
    } else {
      const closingDecision = buildNoUsableStoryMapTargetClosingDecision(
        selection.contract,
        hookProgress,
      );
      const closingTransition = applyHookAwareDecision(
        hookProgress,
        closingDecision,
        turnId,
        childText,
      );
      if (closingTransition.applied) {
        const originalFailure = `${decisionStatus}:${decisionReason ?? "unknown"}`;
        decision = closingDecision;
        nextHookProgress = closingTransition.state;
        decisionStatus = "ok";
        decisionReason = `story_map_no_acceptable_target:${originalFailure}`;
        selectedStoryMapNeed = null;
        error = null;
        modelContinuation = closingDecision.reply;
        enqueueEvent(controller, encoder, {
          type: "delta",
          text: modelContinuation,
        });
      }
    }
  }

  if (!modelContinuation.trim()) {
    const fallback = safeCoverageFallback(selection.contract);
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
    storyMapRuntimeStatus: storyMapSnapshot?.status ?? "disabled",
    storyMapPendingCount: storyMapSnapshot?.pendingCount ?? 0,
    storyMapThroughTurnId: storyMapSnapshot?.throughTurnId ?? 0,
    storyMapTotalItemCount: storyMapSnapshot?.storyMap.items.length ?? 0,
    storyMapGuidanceStatus: storyMapGuidance.status,
    storyMapCandidateCount: storyMapGuidance.candidates.length,
    storyMapSelectedNeed: selectedStoryMapNeed,
    decisionStatus,
    decisionReason,
    error,
  };
  enqueueEvent(controller, encoder, {
    type: "done",
    turnId,
    v2State: selection.nextState,
    hookProgress: nextHookProgress,
    contract: selection.contract,
    decision,
    storyDraft:
      nextHookProgress.phase === "WRAP"
        ? buildStoryDraft(scenario, childContext)
        : null,
    debug,
  });
  controller.close();

  if (turnId > 1) {
    submitIncrementalStoryMapPlanning({
      sessionId,
      turnId,
      childText,
      childContext,
      systemContext: JSON.stringify({
        background: scenario.background,
        creativeTask: scenario.creativeTask,
      }),
    });
  }

  console.log("[guide-v2] request complete", {
    turnId,
    move: selection.contract.move,
    nextMove: decision?.nextMove ?? null,
    hookPhase: nextHookProgress.phase,
    activeHookId: nextHookProgress.activeHookId,
    decisionStatus,
    decisionReason,
    firstContentMs,
    modelFirstContentMs,
    totalLatencyMs: debug.totalLatencyMs,
    error,
  });
}

function buildStoryMapClosingDecision(
  contract: ReturnType<typeof selectTurnContract>["contract"],
  hookProgress: HookProgressState,
  guidance: ReturnType<typeof selectPublishedStoryMapGuidance>,
): HookAwareTurnDecision | null {
  if (guidance.status !== "exhausted" || contract.move === "CLOSE") {
    return null;
  }
  return buildNoUsableStoryMapTargetClosingDecision(contract, hookProgress);
}

function buildNoUsableStoryMapTargetClosingDecision(
  contract: ReturnType<typeof selectTurnContract>["contract"],
  hookProgress: HookProgressState,
): HookAwareTurnDecision {
  const previousHookOutcome = hookProgress.activeHookId
    ? contract.acknowledgement === "STUCK"
      ? "UNCERTAIN"
      : "ANSWERED"
    : "NOT_APPLICABLE";
  return {
    previousHookOutcome,
    nextMove: "WRAP_UP",
    hookSelection: null,
    reply: "我们已经把这个故事的重要部分想得很完整啦，我先帮你整理到这里。",
  };
}

function buildLocalClosingDecision(
  contract: ReturnType<typeof selectTurnContract>["contract"],
  hookProgress: HookProgressState,
): HookAwareTurnDecision | null {
  if (contract.move === "CLOSE") {
    return {
      previousHookOutcome: "STOP",
      nextMove: "STOP",
      hookSelection: null,
      reply: "我们先讲到这里。",
    };
  }
  if (contract.move === "PAUSE") {
    return {
      previousHookOutcome: hookProgress.activeHookId
        ? "UNCERTAIN"
        : "NOT_APPLICABLE",
      nextMove: "WRAP_UP",
      hookSelection: null,
      reply: "我已经把我们想到的故事记下来啦。",
    };
  }
  return null;
}

function safeCoverageFallback(
  contract: ReturnType<typeof selectTurnContract>["contract"],
): string {
  if (contract.move === "CLOSE") {
    return "我们先讲到这里。";
  }
  if (contract.move === "PAUSE") {
    return "这个地方可以先不想。我们先把已经想到的故事放在这里。";
  }
  if (contract.acknowledgement === "CORRECTION") {
    return "我会按你刚才的新说法来理解。你可以接着讲。";
  }
  if (contract.acknowledgement === "STUCK") {
    return "这个问题可以先跳过。你可以接着讲别的故事细节。";
  }
  return "你可以接着讲，我还在听。";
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

function buildCumulativeChildContext(
  value: unknown,
  childText: string,
): string {
  const childMessages = Array.isArray(value)
    ? value
        .filter(
          (message) =>
            isRecord(message) &&
            message.role === "user" &&
            typeof message.content === "string" &&
            Boolean(message.content.trim()),
        )
        .map((message) => message.content.trim().slice(0, MAX_MESSAGE_CHARS))
    : [];
  if (childMessages.at(-1) !== childText) childMessages.push(childText);
  return childMessages
    .slice(-STORY_MAP_CHILD_HISTORY_LIMIT)
    .join("\n")
    .slice(-STORY_MAP_CHILD_CONTEXT_CHARS);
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
