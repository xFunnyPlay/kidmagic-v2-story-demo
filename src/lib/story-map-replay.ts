import {
  INITIAL_STORY_MAP_STATE,
  activateStoryItem,
  applyStoryMapAnalysis,
  assessStoryMap,
  normalizeStoryMapState,
  resolveActiveStoryItem,
} from "./story-map.ts";
import type {
  StoryInformationImportance,
  StoryInformationPurpose,
  StoryItemOutcome,
  StoryMapAnalysisProposal,
  StoryMapState,
} from "./story-map.ts";

export type StoryMapReplayOutcome = StoryItemOutcome | "STOP";

export type StoryMapReplayTurn = {
  turnId: number;
  childText: string;
  outcome: StoryMapReplayOutcome;
  analysis?: StoryMapAnalysisProposal;
};

export type StoryMapReplayQuestion = {
  turnId: number;
  itemId: string;
  need: string;
  anchorQuote: string;
  importance: StoryInformationImportance;
  purpose: StoryInformationPurpose;
};

export type StoryMapReplayStep = {
  turnId: number;
  resolvedItemId: string;
  outcome: StoryMapReplayOutcome;
  addedItemIds: string[];
  nextQuestion: StoryMapReplayQuestion | null;
  shouldContinue: boolean;
  assessmentReason:
    | "core_information_missing"
    | "helpful_story_information"
    | "child_anchored_enrichment"
    | "no_valuable_question"
    | "explicit_child_stop";
};

export type StoryMapReplayInput = {
  initialTurnId?: number;
  initialState?: StoryMapState;
  initialAnalysis: StoryMapAnalysisProposal;
  turns: StoryMapReplayTurn[];
};

export type StoryMapReplayResult = {
  status: "completed" | "awaiting_answer" | "stopped" | "invalid";
  reason:
    | "no_valuable_question"
    | "turns_exhausted"
    | "explicit_child_stop"
    | "initial_analysis_rejected"
    | "turn_rejected"
    | "analysis_text_mismatch";
  detail: string | null;
  state: StoryMapState;
  initialQuestion: StoryMapReplayQuestion | null;
  steps: StoryMapReplayStep[];
  consumedTurnCount: number;
};

export function runStoryMapReplay(
  input: StoryMapReplayInput,
): StoryMapReplayResult {
  const initialTurnId = input.initialTurnId ?? 1;
  const startingState = normalizeStoryMapState(
    input.initialState ?? INITIAL_STORY_MAP_STATE,
  );
  const initialized = applyStoryMapAnalysis(
    startingState,
    input.initialAnalysis,
    initialTurnId,
  );
  if (!initialized.applied) {
    return invalidResult(
      startingState,
      "initial_analysis_rejected",
      initialized.reason,
    );
  }

  let state = initialized.state;
  const firstOpening = openNextQuestion(state, initialTurnId);
  if (!firstOpening.applied) {
    return invalidResult(
      state,
      "initial_analysis_rejected",
      firstOpening.reason,
    );
  }
  state = firstOpening.state;
  const initialQuestion = firstOpening.question;
  if (!initialQuestion) {
    return {
      status: "completed",
      reason: "no_valuable_question",
      detail: null,
      state,
      initialQuestion: null,
      steps: [],
      consumedTurnCount: 0,
    };
  }

  const steps: StoryMapReplayStep[] = [];
  let consumedTurnCount = 0;
  for (const turn of input.turns) {
    const beforeTurn = state;
    const resolvedItemId = state.activeItemId;
    if (!resolvedItemId) {
      return invalidResult(
        beforeTurn,
        "turn_rejected",
        "active_item_missing",
        initialQuestion,
        steps,
        consumedTurnCount,
      );
    }

    if (turn.outcome === "STOP") {
      const stopped = resolveActiveStoryItem(
        state,
        "DECLINED",
        turn.childText,
        turn.turnId,
      );
      if (!stopped.applied) {
        return invalidResult(
          beforeTurn,
          "turn_rejected",
          stopped.reason,
          initialQuestion,
          steps,
          consumedTurnCount,
        );
      }
      state = stopped.state;
      steps.push({
        turnId: turn.turnId,
        resolvedItemId,
        outcome: "STOP",
        addedItemIds: [],
        nextQuestion: null,
        shouldContinue: false,
        assessmentReason: "explicit_child_stop",
      });
      return {
        status: "stopped",
        reason: "explicit_child_stop",
        detail: null,
        state,
        initialQuestion,
        steps,
        consumedTurnCount: consumedTurnCount + 1,
      };
    }

    const resolved = resolveActiveStoryItem(
      state,
      turn.outcome,
      turn.childText,
      turn.turnId,
    );
    if (!resolved.applied) {
      return invalidResult(
        beforeTurn,
        "turn_rejected",
        resolved.reason,
        initialQuestion,
        steps,
        consumedTurnCount,
      );
    }
    state = resolved.state;

    let addedItemIds: string[] = [];
    if (turn.analysis) {
      if (!sameText(turn.analysis.childText, turn.childText)) {
        return invalidResult(
          beforeTurn,
          "analysis_text_mismatch",
          "analysis_child_text_must_match_turn",
          initialQuestion,
          steps,
          consumedTurnCount,
        );
      }
      const expanded = applyStoryMapAnalysis(
        state,
        turn.analysis,
        turn.turnId,
      );
      if (!expanded.applied) {
        return invalidResult(
          beforeTurn,
          "turn_rejected",
          expanded.reason,
          initialQuestion,
          steps,
          consumedTurnCount,
        );
      }
      state = expanded.state;
      addedItemIds = expanded.addedItemIds;
    }

    const assessment = assessStoryMap(state);
    const opening = openNextQuestion(state, turn.turnId);
    if (!opening.applied) {
      return invalidResult(
        beforeTurn,
        "turn_rejected",
        opening.reason,
        initialQuestion,
        steps,
        consumedTurnCount,
      );
    }
    state = opening.state;
    steps.push({
      turnId: turn.turnId,
      resolvedItemId,
      outcome: turn.outcome,
      addedItemIds,
      nextQuestion: opening.question,
      shouldContinue: assessment.shouldContinue,
      assessmentReason: assessment.reason,
    });
    consumedTurnCount += 1;

    if (!opening.question) {
      return {
        status: "completed",
        reason: "no_valuable_question",
        detail: null,
        state,
        initialQuestion,
        steps,
        consumedTurnCount,
      };
    }
  }

  return {
    status: "awaiting_answer",
    reason: "turns_exhausted",
    detail: null,
    state,
    initialQuestion,
    steps,
    consumedTurnCount,
  };
}

function openNextQuestion(
  state: StoryMapState,
  turnId: number,
):
  | {
      applied: true;
      state: StoryMapState;
      question: StoryMapReplayQuestion | null;
      reason: "question_opened" | "no_valuable_question";
    }
  | {
      applied: false;
      state: StoryMapState;
      question: null;
      reason: string;
    } {
  const assessment = assessStoryMap(state);
  if (!assessment.nextItem) {
    return {
      applied: true,
      state,
      question: null,
      reason: "no_valuable_question",
    };
  }
  const activated = activateStoryItem(
    state,
    assessment.nextItem.id,
    turnId,
  );
  if (!activated.applied) {
    return {
      applied: false,
      state,
      question: null,
      reason: activated.reason,
    };
  }
  return {
    applied: true,
    state: activated.state,
    question: {
      turnId,
      itemId: assessment.nextItem.id,
      need: assessment.nextItem.need,
      anchorQuote: assessment.nextItem.anchorQuote,
      importance: assessment.nextItem.importance,
      purpose: assessment.nextItem.purpose,
    },
    reason: "question_opened",
  };
}

function invalidResult(
  state: StoryMapState,
  reason: "initial_analysis_rejected" | "turn_rejected" | "analysis_text_mismatch",
  detail: string,
  initialQuestion: StoryMapReplayQuestion | null = null,
  steps: StoryMapReplayStep[] = [],
  consumedTurnCount = 0,
): StoryMapReplayResult {
  return {
    status: "invalid",
    reason,
    detail,
    state: normalizeStoryMapState(state),
    initialQuestion,
    steps: structuredClone(steps),
    consumedTurnCount,
  };
}

function sameText(left: string, right: string): boolean {
  return normalizeText(left) === normalizeText(right);
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}
