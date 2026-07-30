import type {
  HookExpansionKind,
  HookGuidancePhase,
  HookProgressState,
  HookProgressStatus,
  HookResponseOutcome,
  StoryHookProgress,
  StoryHookType,
} from "../types/v2";

const HOOK_TYPES: StoryHookType[] = [
  "CHARACTER_IDENTITY",
  "FEATURE_REASON",
  "EMOTION_CAUSE",
  "ACTION_PROCESS",
  "CAUSAL_LINK",
  "RELATION_CHANGE",
  "CHALLENGE",
  "SOLUTION",
];

const HOOK_STATUSES: HookProgressStatus[] = [
  "COVERAGE_ASKED",
  "ANSWERED",
  "UNCERTAIN",
  "EXPANSION_ASKED",
  "COMPLETE",
  "CLOSED",
];

const PHASES: HookGuidancePhase[] = [
  "COVERAGE",
  "EXPANSION",
  "WRAP",
];

export const INITIAL_HOOK_PROGRESS_STATE: HookProgressState = {
  phase: "COVERAGE",
  activeHookId: null,
  nextHookId: 1,
  lastUpdatedTurnId: 0,
  hooks: [],
};

export type HookTransitionResult = {
  applied: boolean;
  reason:
    | "coverage_hook_recorded"
    | "active_hook_resolved"
    | "expansion_started"
    | "expansion_hook_recorded"
    | "wrap_started"
    | "invalid_turn"
    | "stale_turn"
    | "wrong_phase"
    | "active_hook_pending"
    | "duplicate_hook_focus"
    | "invalid_hook"
    | "hook_not_found"
    | "hook_not_eligible";
  state: HookProgressState;
};

export function normalizeHookProgressState(
  value: unknown,
): HookProgressState {
  if (!isRecord(value)) {
    return structuredClone(INITIAL_HOOK_PROGRESS_STATE);
  }

  const hooks = normalizeHooks(value.hooks);
  const maxHookNumber = hooks.reduce(
    (maximum, hook) => Math.max(maximum, hookNumber(hook.id)),
    0,
  );
  const maxHookTurnId = hooks.reduce(
    (maximum, hook) =>
      Math.max(
        maximum,
        hook.coverageTurnId,
        hook.lastUpdatedTurnId,
      ),
    0,
  );
  const requestedNextHookId = positiveInteger(value.nextHookId)
    ? value.nextHookId
    : 1;
  const nextHookId = Math.max(requestedNextHookId, maxHookNumber + 1);
  const phase = isPhase(value.phase) ? value.phase : "COVERAGE";
  const requestedActiveHookId =
    typeof value.activeHookId === "string"
      ? value.activeHookId
      : null;
  const activeHook = hooks.find(
    (hook) =>
      hook.id === requestedActiveHookId &&
      (
        hook.status === "COVERAGE_ASKED" ||
        hook.status === "EXPANSION_ASKED"
      ),
  );

  return {
    phase,
    activeHookId: activeHook?.id ?? null,
    nextHookId,
    lastUpdatedTurnId: Math.max(
      nonNegativeInteger(value.lastUpdatedTurnId),
      maxHookTurnId,
    ),
    hooks: structuredClone(hooks),
  };
}

export function recordCoverageQuestion(
  previousState: unknown,
  input: {
    hookType: StoryHookType;
    anchor: string;
    focus: string;
    question: string;
    turnId: number;
  },
): HookTransitionResult {
  const state = normalizeHookProgressState(previousState);
  const turnError = validateQuestionTurn(state, input.turnId);
  if (turnError) return unchanged(state, turnError);
  if (state.phase !== "COVERAGE") return unchanged(state, "wrong_phase");
  if (state.activeHookId) return unchanged(state, "active_hook_pending");

  const normalizedInput = normalizeHookInput(input);
  if (!normalizedInput) return unchanged(state, "invalid_hook");
  if (
    state.hooks.some(
      (hook) => normalizeComparable(hook.focus) ===
        normalizeComparable(normalizedInput.focus),
    )
  ) {
    return unchanged(state, "duplicate_hook_focus");
  }

  const hookId = `hook-${state.nextHookId}`;
  const hook: StoryHookProgress = {
    id: hookId,
    hookType: normalizedInput.hookType,
    anchor: normalizedInput.anchor,
    focus: normalizedInput.focus,
    coverageQuestion: normalizedInput.question,
    coverageAnswerText: null,
    coverageTurnId: input.turnId,
    status: "COVERAGE_ASKED",
    expansionKind: null,
    expansionQuestion: null,
    lastUpdatedTurnId: input.turnId,
  };
  return {
    applied: true,
    reason: "coverage_hook_recorded",
    state: {
      ...state,
      activeHookId: hookId,
      nextHookId: state.nextHookId + 1,
      lastUpdatedTurnId: input.turnId,
      hooks: [...state.hooks, hook],
    },
  };
}

export function resolveActiveHook(
  previousState: unknown,
  outcome: HookResponseOutcome,
  turnId: number,
  childText?: string,
): HookTransitionResult {
  const state = normalizeHookProgressState(previousState);
  const turnError = validateResolutionTurn(state, turnId);
  if (turnError) return unchanged(state, turnError);
  const activeHook = state.hooks.find(
    (hook) => hook.id === state.activeHookId,
  );
  if (!activeHook) return unchanged(state, "hook_not_found");

  const nextStatus = statusAfterOutcome(activeHook, outcome);
  const nextPhase = outcome === "STOP" ? "WRAP" : state.phase;
  return {
    applied: true,
    reason: "active_hook_resolved",
    state: {
      ...state,
      phase: nextPhase,
      activeHookId: null,
      lastUpdatedTurnId: turnId,
      hooks: state.hooks.map((hook) =>
        hook.id === activeHook.id
          ? {
              ...hook,
              status: nextStatus,
              coverageAnswerText:
                hook.status === "COVERAGE_ASKED" &&
                outcome === "ANSWERED" &&
                nonEmptyString(childText)
                  ? childText.trim()
                  : hook.coverageAnswerText,
              lastUpdatedTurnId: turnId,
            }
          : hook,
      ),
    },
  };
}

export function startExpansionPhase(
  previousState: unknown,
  turnId: number,
): HookTransitionResult {
  const state = normalizeHookProgressState(previousState);
  const turnError = validateSameOrNewTurn(state, turnId);
  if (turnError) return unchanged(state, turnError);
  if (state.activeHookId) return unchanged(state, "active_hook_pending");
  if (state.phase !== "COVERAGE") return unchanged(state, "wrong_phase");
  return {
    applied: true,
    reason: "expansion_started",
    state: {
      ...state,
      phase: "EXPANSION",
      lastUpdatedTurnId: turnId,
    },
  };
}

export function recordExpansionQuestion(
  previousState: unknown,
  input: {
    targetHookId: string;
    question: string;
    turnId: number;
  },
): HookTransitionResult {
  const state = normalizeHookProgressState(previousState);
  const turnError = validateQuestionTurn(state, input.turnId);
  if (turnError) return unchanged(state, turnError);
  if (state.phase !== "EXPANSION") return unchanged(state, "wrong_phase");
  if (state.activeHookId) return unchanged(state, "active_hook_pending");
  if (!validQuestion(input.question)) return unchanged(state, "invalid_hook");

  const targetHook = state.hooks.find(
    (hook) => hook.id === input.targetHookId,
  );
  if (!targetHook) return unchanged(state, "hook_not_found");
  if (
    targetHook.status !== "ANSWERED" &&
    targetHook.status !== "UNCERTAIN"
  ) {
    return unchanged(state, "hook_not_eligible");
  }

  const expansionKind: HookExpansionKind =
    targetHook.status === "UNCERTAIN" ? "SCAFFOLD" : "CREATIVE";
  return {
    applied: true,
    reason: "expansion_hook_recorded",
    state: {
      ...state,
      activeHookId: targetHook.id,
      lastUpdatedTurnId: input.turnId,
      hooks: state.hooks.map((hook) =>
        hook.id === targetHook.id
          ? {
              ...hook,
              status: "EXPANSION_ASKED",
              expansionKind,
              expansionQuestion: input.question.trim(),
              lastUpdatedTurnId: input.turnId,
            }
          : hook,
      ),
    },
  };
}

export function startWrapPhase(
  previousState: unknown,
  turnId: number,
): HookTransitionResult {
  const state = normalizeHookProgressState(previousState);
  const turnError = validateSameOrNewTurn(state, turnId);
  if (turnError) return unchanged(state, turnError);
  if (state.activeHookId) return unchanged(state, "active_hook_pending");
  return {
    applied: true,
    reason: "wrap_started",
    state: {
      ...state,
      phase: "WRAP",
      lastUpdatedTurnId: turnId,
    },
  };
}

function statusAfterOutcome(
  hook: StoryHookProgress,
  outcome: HookResponseOutcome,
): HookProgressStatus {
  if (outcome === "STOP" || outcome === "REJECTED") return "CLOSED";
  if (hook.status === "EXPANSION_ASKED") {
    return outcome === "ANSWERED" ? "COMPLETE" : "CLOSED";
  }
  return outcome === "ANSWERED" ? "ANSWERED" : "UNCERTAIN";
}

function normalizeHooks(value: unknown): StoryHookProgress[] {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();
  const seenFocus = new Set<string>();
  const hooks: StoryHookProgress[] = [];

  for (const item of value) {
    const hook = normalizeHookRecord(item);
    if (!hook || seenIds.has(hook.id)) continue;
    const focusKey = normalizeComparable(hook.focus);
    if (seenFocus.has(focusKey)) continue;
    seenIds.add(hook.id);
    seenFocus.add(focusKey);
    hooks.push(hook);
  }
  return hooks;
}

function normalizeHookRecord(value: unknown): StoryHookProgress | null {
  if (
    !isRecord(value) ||
    !validHookId(value.id) ||
    !isHookType(value.hookType) ||
    !nonEmptyString(value.anchor) ||
    !nonEmptyString(value.focus) ||
    !validQuestion(value.coverageQuestion) ||
    !positiveInteger(value.coverageTurnId) ||
    !isHookStatus(value.status) ||
    !nonNegativeIntegerGuard(value.lastUpdatedTurnId)
  ) {
    return null;
  }
  const expansionKind =
    value.expansionKind === "SCAFFOLD" ||
    value.expansionKind === "CREATIVE"
      ? value.expansionKind
      : null;
  const expansionQuestion =
    nonEmptyString(value.expansionQuestion) &&
    validQuestion(value.expansionQuestion)
      ? value.expansionQuestion.trim()
      : null;
  return {
    id: value.id,
    hookType: value.hookType,
    anchor: value.anchor.trim(),
    focus: value.focus.trim(),
    coverageQuestion: value.coverageQuestion.trim(),
    coverageAnswerText: nonEmptyString(value.coverageAnswerText)
      ? value.coverageAnswerText.trim()
      : null,
    coverageTurnId: value.coverageTurnId,
    status: value.status,
    expansionKind,
    expansionQuestion,
    lastUpdatedTurnId: value.lastUpdatedTurnId,
  };
}

function normalizeHookInput(input: {
  hookType: unknown;
  anchor: unknown;
  focus: unknown;
  question: unknown;
}) {
  if (
    !isHookType(input.hookType) ||
    !nonEmptyString(input.anchor) ||
    !nonEmptyString(input.focus) ||
    !validQuestion(input.question)
  ) {
    return null;
  }
  return {
    hookType: input.hookType,
    anchor: input.anchor.trim(),
    focus: input.focus.trim(),
    question: input.question.trim(),
  };
}

function validateResolutionTurn(
  state: HookProgressState,
  turnId: number,
): "invalid_turn" | "stale_turn" | null {
  if (!positiveInteger(turnId)) return "invalid_turn";
  return turnId <= state.lastUpdatedTurnId ? "stale_turn" : null;
}

function validateQuestionTurn(
  state: HookProgressState,
  turnId: number,
): "invalid_turn" | "stale_turn" | null {
  const baseError = validateSameOrNewTurn(state, turnId);
  if (baseError) return baseError;
  return state.hooks.some(
    (hook) =>
      hook.coverageTurnId === turnId ||
      (
        hook.expansionQuestion !== null &&
        hook.lastUpdatedTurnId === turnId
      ),
  )
    ? "stale_turn"
    : null;
}

function validateSameOrNewTurn(
  state: HookProgressState,
  turnId: number,
): "invalid_turn" | "stale_turn" | null {
  if (!positiveInteger(turnId)) return "invalid_turn";
  return turnId < state.lastUpdatedTurnId ? "stale_turn" : null;
}

function unchanged(
  state: HookProgressState,
  reason: HookTransitionResult["reason"],
): HookTransitionResult {
  return {
    applied: false,
    reason,
    state,
  };
}

function validQuestion(value: unknown): value is string {
  if (!nonEmptyString(value)) return false;
  return [...value].filter(
    (character) => character === "？" || character === "?",
  ).length === 1;
}

function validHookId(value: unknown): value is string {
  return typeof value === "string" && /^hook-[1-9]\d*$/.test(value);
}

function hookNumber(value: string): number {
  const match = /^hook-([1-9]\d*)$/.exec(value);
  return match ? Number(match[1]) : 0;
}

function normalizeComparable(value: string): string {
  return value.trim().replace(/\s+/g, "").toLocaleLowerCase();
}

function positiveInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1
  );
}

function nonNegativeIntegerGuard(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function nonNegativeInteger(value: unknown): number {
  return nonNegativeIntegerGuard(value) ? value : 0;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function isHookType(value: unknown): value is StoryHookType {
  return (
    typeof value === "string" &&
    HOOK_TYPES.includes(value as StoryHookType)
  );
}

function isHookStatus(value: unknown): value is HookProgressStatus {
  return (
    typeof value === "string" &&
    HOOK_STATUSES.includes(value as HookProgressStatus)
  );
}

function isPhase(value: unknown): value is HookGuidancePhase {
  return (
    typeof value === "string" &&
    PHASES.includes(value as HookGuidancePhase)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
