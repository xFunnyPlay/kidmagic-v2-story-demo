import type {
  ChatMessage,
  EngagementEvidence,
  EngagementStatus,
  QuestionQuality,
  SemanticNextMove,
  SemanticTurnDecision,
  StoryScenario,
  StoryHookType,
  StoryReadiness,
} from "../types/v2";

const ENGAGEMENT_STATUSES: EngagementStatus[] = [
  "ENGAGED",
  "UNCERTAIN",
  "DISENGAGED",
];

const ENGAGEMENT_EVIDENCE: EngagementEvidence[] = [
  "ANSWERED_CURRENT_HOOK",
  "ADDED_NEW_DETAIL",
  "ADDED_NEW_EVENT",
  "SPONTANEOUS_EXTENSION",
  "CORRECTED_STORY",
  "ASKED_FOR_HELP",
  "CHANGED_DIRECTION",
  "STUCK",
  "VERY_SHORT_RESPONSE",
  "DID_NOT_ANSWER_HOOK",
  "UNCLEAR_REFERENCE",
  "EXPLICIT_STOP",
];

const STORY_READINESS: StoryReadiness[] = [
  "NEEDS_COVERAGE",
  "READY_TO_EXPAND",
  "READY_TO_WRAP",
];

const NEXT_MOVES: SemanticNextMove[] = [
  "ASK_COVERAGE",
  "ASK_EXPANSION",
  "OFFER_SCAFFOLD",
  "WRAP_UP",
  "STOP",
];

const QUESTION_MOVES: SemanticNextMove[] = [
  "ASK_COVERAGE",
  "ASK_EXPANSION",
  "OFFER_SCAFFOLD",
];

const STORY_HOOK_TYPES: StoryHookType[] = [
  "CHARACTER_IDENTITY",
  "FEATURE_REASON",
  "EMOTION_CAUSE",
  "ACTION_PROCESS",
  "CAUSAL_LINK",
  "RELATION_CHANGE",
  "CHALLENGE",
  "SOLUTION",
];

const QUALITY_FIELDS: Array<keyof QuestionQuality> = [
  "grounded",
  "newGap",
  "taskRelevant",
  "advancesStory",
  "phaseAppropriate",
  "notAlreadyAnswered",
  "notRepeated",
];

export type TurnDecisionParseResult =
  | {
      status: "ok";
      decision: SemanticTurnDecision;
      issues: [];
    }
  | {
      status: "parse_error" | "schema_error";
      decision: null;
      issues: string[];
    };

export type DecisionPublishability =
  | {
      publishable: true;
      reason: "quality_gate_passed" | "non_question_move";
    }
  | {
      publishable: false;
      reason:
        | "question_quality_failed"
        | "explicit_stop_mismatch"
        | "explicit_stop_evidence_missing"
        | "disengagement_mismatch"
        | "stop_without_disengagement"
        | "anchor_not_grounded"
        | "question_repeated";
    };

export type DecisionContext = {
  childText: string;
  history: ChatMessage[];
  scenario: StoryScenario;
  explicitStop: boolean;
};

export function parseSemanticTurnDecision(
  content: string,
): TurnDecisionParseResult {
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
    decision: parsed as SemanticTurnDecision,
    issues: [],
  };
}

export function assessDecisionPublishability(
  decision: SemanticTurnDecision,
): DecisionPublishability {
  const explicitlyStopped = decision.engagement.evidence.includes(
    "EXPLICIT_STOP",
  );
  if (explicitlyStopped && decision.nextMove !== "STOP") {
    return {
      publishable: false,
      reason: "explicit_stop_mismatch",
    };
  }
  if (
    decision.engagement.status === "DISENGAGED" &&
    decision.nextMove !== "STOP"
  ) {
    return {
      publishable: false,
      reason: "disengagement_mismatch",
    };
  }
  if (
    decision.nextMove === "STOP" &&
    decision.engagement.status !== "DISENGAGED" &&
    !explicitlyStopped
  ) {
    return {
      publishable: false,
      reason: "stop_without_disengagement",
    };
  }
  if (!isQuestionMove(decision.nextMove)) {
    return {
      publishable: true,
      reason: "non_question_move",
    };
  }
  const quality = decision.candidateQuestion?.quality;
  if (
    !quality ||
    QUALITY_FIELDS.some((field) => quality[field] !== true)
  ) {
    return {
      publishable: false,
      reason: "question_quality_failed",
    };
  }
  return {
    publishable: true,
    reason: "quality_gate_passed",
  };
}

export function assessDecisionForContext(
  decision: SemanticTurnDecision,
  context: DecisionContext,
): DecisionPublishability {
  if (
    context.explicitStop &&
    (
      decision.nextMove !== "STOP" ||
      decision.engagement.status !== "DISENGAGED" ||
      !decision.engagement.evidence.includes("EXPLICIT_STOP")
    )
  ) {
    return {
      publishable: false,
      reason:
        decision.nextMove === "STOP"
          ? "explicit_stop_evidence_missing"
          : "explicit_stop_mismatch",
    };
  }

  const baseAssessment = assessDecisionPublishability(decision);
  if (!baseAssessment.publishable || !isQuestionMove(decision.nextMove)) {
    return baseAssessment;
  }

  const candidate = decision.candidateQuestion;
  if (!candidate || !anchorIsGrounded(candidate.anchor, context)) {
    return {
      publishable: false,
      reason: "anchor_not_grounded",
    };
  }
  if (questionWasAlreadyAsked(candidate.question, context.history)) {
    return {
      publishable: false,
      reason: "question_repeated",
    };
  }
  return baseAssessment;
}

function validateDecisionSchema(value: unknown): string[] {
  if (!isRecord(value)) return ["decision_must_be_object"];
  const issues: string[] = [];

  if (!isRecord(value.engagement)) {
    issues.push("engagement_must_be_object");
  } else {
    if (!isEngagementStatus(value.engagement.status)) {
      issues.push("invalid_engagement_status");
    }
    if (
      !Array.isArray(value.engagement.evidence) ||
      value.engagement.evidence.length === 0 ||
      !value.engagement.evidence.every(isEngagementEvidence)
    ) {
      issues.push("invalid_engagement_evidence");
    }
  }

  if (!isStoryReadiness(value.storyReadiness)) {
    issues.push("invalid_story_readiness");
  }
  if (!isSemanticNextMove(value.nextMove)) {
    issues.push("invalid_next_move");
  }
  if (!nonEmptyString(value.reply)) {
    issues.push("reply_must_be_non_empty_string");
  }

  if (isQuestionMove(value.nextMove)) {
    issues.push(...validateCandidateQuestion(value.candidateQuestion));
    if (
      isRecord(value.candidateQuestion) &&
      nonEmptyString(value.candidateQuestion.question) &&
      nonEmptyString(value.reply) &&
      normalizeText(value.reply) !==
        normalizeText(value.candidateQuestion.question)
    ) {
      issues.push("reply_must_match_candidate_question");
    }
  } else {
    if (value.candidateQuestion !== null) {
      issues.push("non_question_move_requires_null_candidate");
    }
    if (
      nonEmptyString(value.reply) &&
      countQuestionMarks(value.reply) > 0
    ) {
      issues.push("non_question_move_cannot_ask_question");
    }
  }

  return issues;
}

function validateCandidateQuestion(value: unknown): string[] {
  if (!isRecord(value)) return ["candidate_question_must_be_object"];
  const issues: string[] = [];

  if (!isStoryHookType(value.hookType)) {
    issues.push("invalid_hook_type");
  }
  if (!nonEmptyString(value.anchor)) {
    issues.push("anchor_must_be_non_empty_string");
  }
  if (!nonEmptyString(value.purpose)) {
    issues.push("purpose_must_be_non_empty_string");
  }
  if (!nonEmptyString(value.question)) {
    issues.push("question_must_be_non_empty_string");
  } else if (countQuestionMarks(value.question) !== 1) {
    issues.push("question_must_have_one_question_mark");
  }
  issues.push(...validateQuestionQuality(value.quality));

  return issues;
}

function validateQuestionQuality(value: unknown): string[] {
  if (!isRecord(value)) return ["quality_must_be_object"];
  return QUALITY_FIELDS.flatMap((field) =>
    typeof value[field] === "boolean"
      ? []
      : [`quality_${field}_must_be_boolean`],
  );
}

function isQuestionMove(value: unknown): value is SemanticNextMove {
  return (
    typeof value === "string" &&
    QUESTION_MOVES.includes(value as SemanticNextMove)
  );
}

function isEngagementStatus(value: unknown): value is EngagementStatus {
  return (
    typeof value === "string" &&
    ENGAGEMENT_STATUSES.includes(value as EngagementStatus)
  );
}

function isEngagementEvidence(value: unknown): value is EngagementEvidence {
  return (
    typeof value === "string" &&
    ENGAGEMENT_EVIDENCE.includes(value as EngagementEvidence)
  );
}

function isStoryReadiness(value: unknown): value is StoryReadiness {
  return (
    typeof value === "string" &&
    STORY_READINESS.includes(value as StoryReadiness)
  );
}

function isSemanticNextMove(value: unknown): value is SemanticNextMove {
  return (
    typeof value === "string" &&
    NEXT_MOVES.includes(value as SemanticNextMove)
  );
}

function isStoryHookType(value: unknown): value is StoryHookType {
  return (
    typeof value === "string" &&
    STORY_HOOK_TYPES.includes(value as StoryHookType)
  );
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function normalizeText(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[“”"'‘’]/g, "");
}

function countQuestionMarks(value: string): number {
  return [...value].filter((character) =>
    character === "？" || character === "?"
  ).length;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function anchorIsGrounded(
  anchor: string,
  context: DecisionContext,
): boolean {
  const normalizedAnchor = normalizeText(anchor);
  if (!normalizedAnchor) return false;
  const sources = [
    context.scenario.background,
    context.scenario.creativeTask,
    context.childText,
    ...context.history
      .filter((message) => message.role === "user")
      .map((message) => message.content),
  ];
  return sources.some((source) =>
    normalizeText(source).includes(normalizedAnchor)
  );
}

function questionWasAlreadyAsked(
  question: string,
  history: ChatMessage[],
): boolean {
  const normalizedQuestion = normalizeText(question);
  return history
    .filter((message) => message.role === "assistant")
    .some((message) =>
      normalizeText(message.content).includes(normalizedQuestion)
    );
}
