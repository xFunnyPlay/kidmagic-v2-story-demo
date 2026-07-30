import {
  normalizeHookProgressState,
  recordCoverageQuestion,
  recordExpansionQuestion,
  resolveActiveHook,
  startExpansionPhase,
  startWrapPhase,
} from "./hook-progress.ts";
import type {
  HookAwareTurnDecision,
  HookProgressState,
  HookSelection,
} from "../types/v2";

export type HookDecisionTransitionResult =
  | {
      applied: true;
      reason:
        | "new_hook_recorded"
        | "expansion_hook_recorded"
        | "wrap_recorded"
        | "stop_recorded";
      detail: null;
      state: HookProgressState;
    }
  | {
      applied: false;
      reason:
        | "invalid_turn"
        | "stale_turn"
        | "active_hook_outcome_missing"
        | "unexpected_hook_outcome"
        | "decision_transition_mismatch"
        | "hook_transition_rejected";
      detail: string | null;
      state: HookProgressState;
    };

export function applyHookAwareDecision(
  previousState: unknown,
  decision: HookAwareTurnDecision,
  turnId: number,
  childText?: string,
): HookDecisionTransitionResult {
  const original = normalizeHookProgressState(previousState);
  if (!positiveInteger(turnId)) {
    return rejected(original, "invalid_turn");
  }
  if (turnId <= original.lastUpdatedTurnId) {
    return rejected(original, "stale_turn");
  }

  let working = original;
  const activeHook = working.hooks.find(
    (hook) => hook.id === working.activeHookId,
  );

  if (activeHook) {
    if (decision.previousHookOutcome === "NOT_APPLICABLE") {
      return rejected(original, "active_hook_outcome_missing");
    }
    const resolved = resolveActiveHook(
      working,
      decision.previousHookOutcome,
      turnId,
      childText,
    );
    if (!resolved.applied) {
      return rejected(
        original,
        "hook_transition_rejected",
        resolved.reason,
      );
    }
    working = resolved.state;
  } else if (
    decision.previousHookOutcome !== "NOT_APPLICABLE" &&
    decision.previousHookOutcome !== "STOP"
  ) {
    return rejected(original, "unexpected_hook_outcome");
  }

  if (decision.nextMove === "ASK_NEW_HOOK") {
    const selection = decision.hookSelection;
    if (
      !selection ||
      selection.mode !== "NEW_COVERAGE" ||
      selection.targetHookId !== null ||
      decision.previousHookOutcome === "STOP"
    ) {
      return rejected(original, "decision_transition_mismatch");
    }
    const recorded = recordCoverageQuestion(working, {
      hookType: selection.hookType,
      anchor: selection.anchor,
      focus: selection.focus,
      question: selection.question,
      turnId,
    });
    if (!recorded.applied) {
      return rejected(
        original,
        "hook_transition_rejected",
        recorded.reason,
      );
    }
    return applied(recorded.state, "new_hook_recorded");
  }

  if (decision.nextMove === "ASK_EXPANSION") {
    const selection = decision.hookSelection;
    if (
      !validExpansionSelection(selection) ||
      decision.previousHookOutcome === "STOP"
    ) {
      return rejected(original, "decision_transition_mismatch");
    }

    if (working.phase === "COVERAGE") {
      const expanded = startExpansionPhase(working, turnId);
      if (!expanded.applied) {
        return rejected(
          original,
          "hook_transition_rejected",
          expanded.reason,
        );
      }
      working = expanded.state;
    } else if (working.phase !== "EXPANSION") {
      return rejected(original, "decision_transition_mismatch");
    }

    const recorded = recordExpansionQuestion(working, {
      targetHookId: selection.targetHookId,
      question: selection.question,
      turnId,
    });
    if (!recorded.applied) {
      return rejected(
        original,
        "hook_transition_rejected",
        recorded.reason,
      );
    }
    return applied(recorded.state, "expansion_hook_recorded");
  }

  if (decision.hookSelection !== null) {
    return rejected(original, "decision_transition_mismatch");
  }

  if (decision.nextMove === "STOP") {
    if (decision.previousHookOutcome !== "STOP") {
      return rejected(original, "decision_transition_mismatch");
    }
    if (working.phase === "WRAP") {
      return applied(working, "stop_recorded");
    }
    const wrapped = startWrapPhase(working, turnId);
    if (!wrapped.applied) {
      return rejected(
        original,
        "hook_transition_rejected",
        wrapped.reason,
      );
    }
    return applied(wrapped.state, "stop_recorded");
  }

  if (decision.nextMove === "WRAP_UP") {
    if (decision.previousHookOutcome === "STOP") {
      return rejected(original, "decision_transition_mismatch");
    }
    if (working.phase === "WRAP") {
      return applied(working, "wrap_recorded");
    }
    const wrapped = startWrapPhase(working, turnId);
    if (!wrapped.applied) {
      return rejected(
        original,
        "hook_transition_rejected",
        wrapped.reason,
      );
    }
    return applied(wrapped.state, "wrap_recorded");
  }

  return rejected(original, "decision_transition_mismatch");
}

function validExpansionSelection(
  selection: HookSelection | null,
): selection is HookSelection & { targetHookId: string } {
  return (
    selection !== null &&
    (
      selection.mode === "REVISIT_UNCERTAIN" ||
      selection.mode === "EXPAND_ANSWERED"
    ) &&
    typeof selection.targetHookId === "string"
  );
}

function applied(
  state: HookProgressState,
  reason: Extract<
    HookDecisionTransitionResult,
    { applied: true }
  >["reason"],
): HookDecisionTransitionResult {
  return {
    applied: true,
    reason,
    detail: null,
    state,
  };
}

function rejected(
  state: HookProgressState,
  reason: Extract<
    HookDecisionTransitionResult,
    { applied: false }
  >["reason"],
  detail: string | null = null,
): HookDecisionTransitionResult {
  return {
    applied: false,
    reason,
    detail,
    state,
  };
}

function positiveInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1
  );
}
