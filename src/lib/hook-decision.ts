import { normalizeHookProgressState } from "./hook-progress.ts";
import type {
  ChatMessage,
  HookAwareNextMove,
  HookAwareTurnDecision,
  HookProgressState,
  HookSelection,
  HookSelectionMode,
  PreviousHookOutcome,
  StoryHookProgress,
  StoryHookType,
  StoryScenario,
} from "../types/v2";

const PREVIOUS_OUTCOMES: PreviousHookOutcome[] = [
  "ANSWERED",
  "UNCERTAIN",
  "REJECTED",
  "STOP",
  "NOT_APPLICABLE",
];

const NEXT_MOVES: HookAwareNextMove[] = [
  "ASK_NEW_HOOK",
  "ASK_EXPANSION",
  "WRAP_UP",
  "STOP",
];

const SELECTION_MODES: HookSelectionMode[] = [
  "NEW_COVERAGE",
  "REVISIT_UNCERTAIN",
  "EXPAND_ANSWERED",
];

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

const DECISION_KEYS = [
  "previousHookOutcome",
  "nextMove",
  "hookSelection",
  "reply",
];

const SELECTION_KEYS = [
  "mode",
  "targetHookId",
  "hookType",
  "anchor",
  "focus",
  "question",
];

export type HookDecisionParseResult =
  | {
      status: "ok";
      decision: HookAwareTurnDecision;
      issues: [];
    }
  | {
      status: "parse_error" | "schema_error";
      decision: null;
      issues: string[];
    };

export type HookDecisionContext = {
  childText: string;
  history: ChatMessage[];
  scenario: StoryScenario;
  hookProgress: HookProgressState;
  explicitStop: boolean;
};

export type HookDecisionAssessment =
  | {
      accepted: true;
      reason:
        | "new_hook_allowed"
        | "existing_hook_allowed"
        | "non_question_allowed";
    }
  | {
      accepted: false;
      reason:
        | "explicit_stop_mismatch"
        | "active_hook_outcome_missing"
        | "unexpected_hook_outcome"
        | "stop_outcome_mismatch"
        | "wrong_phase"
        | "duplicate_hook_focus"
        | "target_hook_not_found"
        | "target_hook_status_mismatch"
        | "target_hook_focus_mismatch"
        | "anchor_not_grounded"
        | "question_repeated";
    };

export function parseHookAwareTurnDecision(
  content: string,
): HookDecisionParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      status: "parse_error",
      decision: null,
      issues: ["invalid_json"],
    };
  }

  const issues = validateDecisionSchema(parsed);
  if (issues.length > 0) {
    return {
      status: "schema_error",
      decision: null,
      issues,
    };
  }
  return {
    status: "ok",
    decision: parsed as HookAwareTurnDecision,
    issues: [],
  };
}

export function assessHookAwareDecision(
  decision: HookAwareTurnDecision,
  inputContext: HookDecisionContext,
): HookDecisionAssessment {
  const context = {
    ...inputContext,
    hookProgress: normalizeHookProgressState(inputContext.hookProgress),
  };
  const activeHook = context.hookProgress.hooks.find(
    (hook) => hook.id === context.hookProgress.activeHookId,
  );

  if (
    context.explicitStop &&
    (
      decision.previousHookOutcome !== "STOP" ||
      decision.nextMove !== "STOP"
    )
  ) {
    return rejected("explicit_stop_mismatch");
  }
  if (activeHook && decision.previousHookOutcome === "NOT_APPLICABLE") {
    return rejected("active_hook_outcome_missing");
  }
  if (
    !activeHook &&
    decision.previousHookOutcome !== "NOT_APPLICABLE" &&
    decision.previousHookOutcome !== "STOP"
  ) {
    return rejected("unexpected_hook_outcome");
  }
  if (
    decision.previousHookOutcome === "STOP" &&
    decision.nextMove !== "STOP"
  ) {
    return rejected("stop_outcome_mismatch");
  }

  if (decision.nextMove === "WRAP_UP" || decision.nextMove === "STOP") {
    return {
      accepted: true,
      reason: "non_question_allowed",
    };
  }

  const selection = decision.hookSelection as HookSelection;
  if (!anchorIsGrounded(selection.anchor, context)) {
    return rejected("anchor_not_grounded");
  }
  if (questionWasAlreadyAsked(selection.question, context.history)) {
    return rejected("question_repeated");
  }

  if (decision.nextMove === "ASK_NEW_HOOK") {
    if (context.hookProgress.phase !== "COVERAGE") {
      return rejected("wrong_phase");
    }
    if (
      context.hookProgress.hooks.some(
        (hook) =>
          normalizeComparable(hook.focus) ===
          normalizeComparable(selection.focus),
      )
    ) {
      return rejected("duplicate_hook_focus");
    }
    return {
      accepted: true,
      reason: "new_hook_allowed",
    };
  }

  if (context.hookProgress.phase === "WRAP") {
    return rejected("wrong_phase");
  }
  const targetHook = context.hookProgress.hooks.find(
    (hook) => hook.id === selection.targetHookId,
  );
  if (!targetHook) return rejected("target_hook_not_found");
  if (
    normalizeComparable(targetHook.focus) !==
    normalizeComparable(selection.focus)
  ) {
    return rejected("target_hook_focus_mismatch");
  }
  const effectiveStatus = effectiveTargetStatus(
    targetHook,
    activeHook,
    decision.previousHookOutcome,
  );
  if (
    (
      selection.mode === "REVISIT_UNCERTAIN" &&
      effectiveStatus !== "UNCERTAIN"
    ) ||
    (
      selection.mode === "EXPAND_ANSWERED" &&
      effectiveStatus !== "ANSWERED"
    )
  ) {
    return rejected("target_hook_status_mismatch");
  }
  return {
    accepted: true,
    reason: "existing_hook_allowed",
  };
}

function validateDecisionSchema(value: unknown): string[] {
  if (!isRecord(value)) return ["decision_must_be_object"];
  const issues: string[] = [];

  if (!hasExactKeys(value, DECISION_KEYS)) {
    issues.push("decision_fields_mismatch");
  }
  if (!isPreviousOutcome(value.previousHookOutcome)) {
    issues.push("invalid_previous_hook_outcome");
  }
  if (!isNextMove(value.nextMove)) {
    issues.push("invalid_next_move");
  }
  if (!nonEmptyString(value.reply)) {
    issues.push("reply_must_be_non_empty_string");
  }

  if (
      value.nextMove === "ASK_NEW_HOOK" ||
      value.nextMove === "ASK_EXPANSION"
  ) {
    issues.push(...validateSelection(value.hookSelection));
    if (
      value.nextMove === "ASK_NEW_HOOK" &&
      isRecord(value.hookSelection) &&
      value.hookSelection.mode !== "NEW_COVERAGE"
    ) {
      issues.push("new_move_requires_new_coverage");
    }
    if (
      value.nextMove === "ASK_EXPANSION" &&
      isRecord(value.hookSelection) &&
      (
        value.hookSelection.mode !== "REVISIT_UNCERTAIN" &&
        value.hookSelection.mode !== "EXPAND_ANSWERED"
      )
    ) {
      issues.push("expansion_move_requires_existing_hook");
    }
    if (
      isRecord(value.hookSelection) &&
      nonEmptyString(value.hookSelection.question) &&
      nonEmptyString(value.reply) &&
      normalizeComparable(value.hookSelection.question) !==
        normalizeComparable(value.reply)
    ) {
      issues.push("reply_must_match_question");
    }
  } else {
    if (value.hookSelection !== null) {
      issues.push("non_question_move_requires_null_selection");
    }
    if (
      nonEmptyString(value.reply) &&
      countQuestionMarks(value.reply) > 0
    ) {
      issues.push("non_question_move_cannot_ask_question");
    }
  }

  if (
    value.nextMove === "STOP" &&
    value.previousHookOutcome !== "STOP"
  ) {
    issues.push("stop_requires_stop_outcome");
  }

  return issues;
}

function validateSelection(value: unknown): string[] {
  if (!isRecord(value)) return ["hook_selection_must_be_object"];
  const issues: string[] = [];

  if (!hasExactKeys(value, SELECTION_KEYS)) {
    issues.push("hook_selection_fields_mismatch");
  }
  if (!isSelectionMode(value.mode)) {
    issues.push("invalid_selection_mode");
  }
  if (!isHookType(value.hookType)) {
    issues.push("invalid_hook_type");
  }
  if (!nonEmptyString(value.anchor)) {
    issues.push("anchor_must_be_non_empty_string");
  }
  if (!nonEmptyString(value.focus)) {
    issues.push("focus_must_be_non_empty_string");
  }
  if (!validQuestion(value.question)) {
    issues.push("question_must_have_one_question_mark");
  }

  if (value.mode === "NEW_COVERAGE") {
    if (value.targetHookId !== null) {
      issues.push("new_hook_requires_null_target");
    }
  } else if (!validHookId(value.targetHookId)) {
    issues.push("existing_hook_requires_valid_target");
  }

  return issues;
}

function effectiveTargetStatus(
  targetHook: StoryHookProgress,
  activeHook: StoryHookProgress | undefined,
  outcome: PreviousHookOutcome,
): StoryHookProgress["status"] {
  if (activeHook?.id !== targetHook.id) return targetHook.status;
  if (outcome === "ANSWERED") return "ANSWERED";
  if (outcome === "UNCERTAIN") return "UNCERTAIN";
  if (outcome === "REJECTED" || outcome === "STOP") return "CLOSED";
  return targetHook.status;
}

function anchorIsGrounded(
  anchor: string,
  context: HookDecisionContext,
): boolean {
  const sources = [
    context.scenario.background,
    context.scenario.creativeTask,
    context.childText,
    ...context.history
      .filter((message) => message.role === "user")
      .map((message) => message.content),
  ];
  return sources.some((source) => anchorMatchesSource(anchor, source));
}

function anchorMatchesSource(anchor: string, source: string): boolean {
  const normalizedAnchor = normalizeGroundingText(anchor);
  const normalizedSource = normalizeGroundingText(source);
  if (!normalizedAnchor || !normalizedSource) return false;
  if (normalizedSource.includes(normalizedAnchor)) {
    return true;
  }
  if (normalizedAnchor.length < 4) return false;

  const sourceCharacters = new Set([...normalizedSource]);
  const matchingCharacters = [...normalizedAnchor].filter(
    (character) => sourceCharacters.has(character),
  ).length;
  const unmatchedCharacters =
    normalizedAnchor.length - matchingCharacters;
  const characterCoverage =
    matchingCharacters / normalizedAnchor.length;
  const anchorPairs = characterPairs(normalizedAnchor);
  const sourcePairs = new Set(characterPairs(normalizedSource));
  const matchingPairs = anchorPairs.filter(
    (pair) => sourcePairs.has(pair),
  ).length;
  const pairCoverage =
    anchorPairs.length > 0 ? matchingPairs / anchorPairs.length : 0;

  return (
    unmatchedCharacters <= 1 &&
    characterCoverage >= 0.85 &&
    pairCoverage >= 0.4 &&
    matchingPairs >= 2
  );
}

function normalizeGroundingText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/(这个|那个|一个|一种|然后|后来|已经|就是|他们|她们|它们)/g, "")
    .replace(/[的了着过和与在是有也就又把被]/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function characterPairs(value: string): string[] {
  const characters = [...value];
  return characters
    .slice(0, -1)
    .map((character, index) => character + characters[index + 1]);
}

function questionWasAlreadyAsked(
  question: string,
  history: ChatMessage[],
): boolean {
  const normalizedQuestion = normalizeComparable(question);
  return history
    .filter((message) => message.role === "assistant")
    .some((message) =>
      normalizeComparable(message.content).includes(normalizedQuestion)
    );
}

function rejected(
  reason: Extract<HookDecisionAssessment, { accepted: false }>["reason"],
): HookDecisionAssessment {
  return { accepted: false, reason };
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: string[],
): boolean {
  const actual = Object.keys(value).sort();
  const required = [...expected].sort();
  return (
    actual.length === required.length &&
    actual.every((key, index) => key === required[index])
  );
}

function validQuestion(value: unknown): value is string {
  return nonEmptyString(value) && countQuestionMarks(value) === 1;
}

function countQuestionMarks(value: string): number {
  return [...value].filter(
    (character) => character === "？" || character === "?",
  ).length;
}

function validHookId(value: unknown): value is string {
  return typeof value === "string" && /^hook-[1-9]\d*$/.test(value);
}

function normalizeComparable(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, "")
    .replace(/[“”"'‘’]/g, "")
    .toLocaleLowerCase();
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function isPreviousOutcome(value: unknown): value is PreviousHookOutcome {
  return (
    typeof value === "string" &&
    PREVIOUS_OUTCOMES.includes(value as PreviousHookOutcome)
  );
}

function isNextMove(value: unknown): value is HookAwareNextMove {
  return (
    typeof value === "string" &&
    NEXT_MOVES.includes(value as HookAwareNextMove)
  );
}

function isSelectionMode(value: unknown): value is HookSelectionMode {
  return (
    typeof value === "string" &&
    SELECTION_MODES.includes(value as HookSelectionMode)
  );
}

function isHookType(value: unknown): value is StoryHookType {
  return (
    typeof value === "string" &&
    HOOK_TYPES.includes(value as StoryHookType)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
