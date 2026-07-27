import type {
  DialogueMove,
  MemoryUpdate,
  ProposedDialogueDecision,
  ResolvedDialogueDecision,
  TurnAnalysis,
  V01State,
  ValueGoal,
} from "../types/guide";

type MoveDefinition = {
  goal: ValueGoal;
  isCreative: boolean;
  requiresAnchor: boolean;
  allowsQuestion: boolean;
  defaultQuestionBudget: 0 | 1;
};

export const MOVE_CATALOG = {
  ACKNOWLEDGE_AND_WAIT: {
    goal: "COMMUNICATION",
    isCreative: false,
    requiresAnchor: false,
    allowsQuestion: false,
    defaultQuestionBudget: 0,
  },
  CLARIFY: {
    goal: "COMMUNICATION",
    isCreative: false,
    requiresAnchor: false,
    allowsQuestion: true,
    defaultQuestionBudget: 1,
  },
  ELABORATE: {
    goal: "COMMUNICATION",
    isCreative: false,
    requiresAnchor: false,
    allowsQuestion: true,
    defaultQuestionBudget: 1,
  },
  REVISE: {
    goal: "COMMUNICATION",
    isCreative: false,
    requiresAnchor: false,
    allowsQuestion: false,
    defaultQuestionBudget: 0,
  },
  REFLECT: {
    goal: "COMMUNICATION",
    isCreative: false,
    requiresAnchor: false,
    allowsQuestion: false,
    defaultQuestionBudget: 0,
  },
  CLOSE: {
    goal: "COMMUNICATION",
    isCreative: false,
    requiresAnchor: false,
    allowsQuestion: false,
    defaultQuestionBudget: 0,
  },
  POSSIBILITY_EXPANSION: {
    goal: "CREATIVITY",
    isCreative: true,
    requiresAnchor: true,
    allowsQuestion: true,
    defaultQuestionBudget: 1,
  },
  WHAT_IF_CHANGE: {
    goal: "CREATIVITY",
    isCreative: true,
    requiresAnchor: true,
    allowsQuestion: true,
    defaultQuestionBudget: 1,
  },
  RELATION_SCENE_EXPANSION: {
    goal: "CREATIVITY",
    isCreative: true,
    requiresAnchor: true,
    allowsQuestion: true,
    defaultQuestionBudget: 1,
  },
} as const satisfies Record<DialogueMove, MoveDefinition>;

export type DialogueDecisionInput = {
  currentMessage: string;
  currentState: V01State;
  turnAnalysis: TurnAnalysis;
  proposedDecision: ProposedDialogueDecision;
  memoryUpdate: MemoryUpdate;
  shouldFinish: boolean;
  proposedReply: string;
};

export type DialogueDecisionResolution = {
  decision: ResolvedDialogueDecision;
  reply: string;
};

const SAFE_REPLIES: Record<
  Exclude<DialogueMove, "POSSIBILITY_EXPANSION" | "WHAT_IF_CHANGE" | "RELATION_SCENE_EXPANSION">,
  string
> = {
  ACKNOWLEDGE_AND_WAIT: "我听到了，你可以继续讲。",
  CLARIFY: "我还没完全听明白，可以再说清楚一点吗？",
  ELABORATE: "我听到了，请接着讲你刚才的想法。",
  REVISE: "明白了，我会按你刚刚的修改来记。",
  REFLECT: "我记住了你刚才表达的内容。",
  CLOSE: "好，我们先讲到这里。",
};

export function resolveDialogueDecision(
  input: DialogueDecisionInput,
): DialogueDecisionResolution {
  const proposedReply = input.proposedReply.trim();
  const proposed = input.proposedDecision;
  const proposedDefinition = MOVE_CATALOG[proposed.selectedMove];
  const availableQuestionBudget: 0 | 1 =
    input.currentState.consecutiveQuestionTurns >= 2 ? 0 : 1;
  const validatedAnchor = validateAnchor(
    input.turnAnalysis.anchor,
    input.currentMessage,
    input.currentState,
  );

  let decision: ResolvedDialogueDecision;
  let reply = proposedReply;

  if (input.shouldFinish || input.turnAnalysis.stopOrRefusal) {
    decision = resolveForcedMove(
      proposed,
      "CLOSE",
      null,
      "结束或拒绝优先于其他动作",
      input.shouldFinish ? "finish_forced" : "stop_or_refusal_forced",
    );
    if (!decision.accepted) reply = SAFE_REPLIES.CLOSE;
  } else if (
    input.turnAnalysis.isCorrection ||
    input.memoryUpdate.factIdsToRemove.length > 0
  ) {
    decision = resolveForcedMove(
      proposed,
      "REVISE",
      null,
      "儿童修正优先于扩展或追问",
      "correction_forced",
    );
    if (!decision.accepted) reply = SAFE_REPLIES.REVISE;
  } else if (
    input.turnAnalysis.needsClarification ||
    !input.turnAnalysis.expressionClear
  ) {
    if (availableQuestionBudget === 0) {
      decision = rejectedDecision(
        "ACKNOWLEDGE_AND_WAIT",
        null,
        "当前连续提问预算已用完，先等待儿童继续表达",
        "clarification_question_budget_exhausted",
      );
      reply = SAFE_REPLIES.ACKNOWLEDGE_AND_WAIT;
    } else {
      decision = resolveForcedMove(
        proposed,
        "CLARIFY",
        null,
        "当前表达需要先澄清",
        "clarification_forced",
      );
      if (!decision.accepted) reply = SAFE_REPLIES.CLARIFY;
    }
  } else if (proposedDefinition.goal !== proposed.primaryGoal) {
    decision = rejectedDecision(
      "ACKNOWLEDGE_AND_WAIT",
      null,
      "目标与动作类型不一致，安全回到沟通等待",
      "goal_move_mismatch",
    );
    reply = SAFE_REPLIES.ACKNOWLEDGE_AND_WAIT;
  } else if (proposedDefinition.isCreative) {
    const creativeBlock = getCreativeBlockReason(
      input,
      validatedAnchor,
      availableQuestionBudget,
    );
    if (creativeBlock !== null) {
      decision = rejectedDecision(
        "ACKNOWLEDGE_AND_WAIT",
        null,
        "创造性引导未满足统一准入条件",
        creativeBlock,
      );
      reply = SAFE_REPLIES.ACKNOWLEDGE_AND_WAIT;
    } else {
      decision = acceptedDecision(
        proposed,
        validatedAnchor,
        1,
      );
    }
  } else if (proposed.selectedMove === "CLOSE") {
    decision = rejectedDecision(
      "ACKNOWLEDGE_AND_WAIT",
      null,
      "儿童没有表示结束，继续保持倾听",
      "close_without_stop",
    );
    reply = SAFE_REPLIES.ACKNOWLEDGE_AND_WAIT;
  } else {
    const questionBudget: 0 | 1 =
      proposedDefinition.allowsQuestion &&
      proposedDefinition.defaultQuestionBudget === 1 &&
      availableQuestionBudget === 1
        ? 1
        : 0;
    decision = acceptedDecision(
      proposed,
      validatedAnchor,
      questionBudget,
    );
  }

  const questionCount = countQuestionMarks(reply);
  if (questionCount > 1 || questionCount > decision.questionBudget) {
    decision = {
      ...decision,
      accepted: false,
      fallbackReason: decision.fallbackReason ?? "question_budget_exceeded",
    };
    reply = safeReplyForDecision(decision);
  }

  return { decision, reply };
}

export function updateDialoguePolicyState(
  state: V01State,
  decision: ResolvedDialogueDecision,
  finalReply: string,
): V01State {
  const hasOneQuestion = countQuestionMarks(finalReply) === 1;
  const creativeCooldownTurnsRemaining =
    decision.primaryGoal === "CREATIVITY"
      ? 1
      : Math.max(0, state.creativeCooldownTurnsRemaining - 1);

  return {
    ...state,
    lastAction: decision.selectedMove,
    lastGoal: decision.primaryGoal,
    lastMove: decision.selectedMove,
    consecutiveQuestionTurns: hasOneQuestion
      ? state.consecutiveQuestionTurns + 1
      : 0,
    creativeCooldownTurnsRemaining,
  };
}

export function createFallbackDecision(
  fallbackReason: string,
  reason = "当前决策不可用，保留旧状态并安全等待",
): ResolvedDialogueDecision {
  return rejectedDecision(
    "ACKNOWLEDGE_AND_WAIT",
    null,
    reason,
    fallbackReason,
  );
}

export function safeAcknowledgeReply(): string {
  return SAFE_REPLIES.ACKNOWLEDGE_AND_WAIT;
}

export function countQuestionMarks(reply: string): number {
  return reply.match(/[?？]/g)?.length ?? 0;
}

function getCreativeBlockReason(
  input: DialogueDecisionInput,
  validatedAnchor: string | null,
  availableQuestionBudget: 0 | 1,
): string | null {
  if (
    !input.turnAnalysis.expressionClear ||
    input.turnAnalysis.isCorrection ||
    input.turnAnalysis.needsClarification ||
    input.turnAnalysis.stopOrRefusal ||
    input.shouldFinish
  ) {
    return "creative_blocked_by_priority";
  }
  if (!input.turnAnalysis.anchor?.trim()) return "creative_missing_anchor";
  if (!validatedAnchor) return "creative_anchor_unverified";
  if (input.currentState.creativeCooldownTurnsRemaining > 0) {
    return "creative_cooldown";
  }
  if (
    input.currentState.consecutiveQuestionTurns >= 2 ||
    availableQuestionBudget === 0
  ) {
    return "creative_question_streak";
  }
  return null;
}

function validateAnchor(
  anchor: string | null,
  currentMessage: string,
  state: V01State,
): string | null {
  if (typeof anchor !== "string") return null;
  const normalizedAnchor = anchor.trim();
  if (!normalizedAnchor) return null;
  if (currentMessage.trim().includes(normalizedAnchor)) return normalizedAnchor;
  if (
    state.activeFacts.some((fact) => fact.text.includes(normalizedAnchor))
  ) {
    return normalizedAnchor;
  }
  return null;
}

function resolveForcedMove(
  proposed: ProposedDialogueDecision,
  selectedMove: "CLOSE" | "REVISE" | "CLARIFY",
  anchor: string | null,
  reason: string,
  fallbackReason: string,
): ResolvedDialogueDecision {
  const accepted =
    proposed.primaryGoal === "COMMUNICATION" &&
    proposed.selectedMove === selectedMove;
  return {
    primaryGoal: "COMMUNICATION",
    selectedMove,
    anchor,
    reason: accepted ? proposed.reason : reason,
    questionBudget: MOVE_CATALOG[selectedMove].defaultQuestionBudget,
    accepted,
    fallbackReason: accepted ? null : fallbackReason,
  };
}

function acceptedDecision(
  proposed: ProposedDialogueDecision,
  anchor: string | null,
  questionBudget: 0 | 1,
): ResolvedDialogueDecision {
  return {
    primaryGoal: proposed.primaryGoal,
    selectedMove: proposed.selectedMove,
    anchor,
    reason: proposed.reason,
    questionBudget,
    accepted: true,
    fallbackReason: null,
  };
}

function rejectedDecision(
  selectedMove: DialogueMove,
  anchor: string | null,
  reason: string,
  fallbackReason: string,
): ResolvedDialogueDecision {
  return {
    primaryGoal: MOVE_CATALOG[selectedMove].goal,
    selectedMove,
    anchor,
    reason,
    questionBudget: MOVE_CATALOG[selectedMove].defaultQuestionBudget,
    accepted: false,
    fallbackReason,
  };
}

function safeReplyForDecision(
  decision: ResolvedDialogueDecision,
): string {
  if (MOVE_CATALOG[decision.selectedMove].isCreative) {
    return `围绕“${decision.anchor ?? "刚才的想法"}”，你还想让它带来什么新变化？`;
  }
  return SAFE_REPLIES[
    decision.selectedMove as keyof typeof SAFE_REPLIES
  ];
}
