import type {
  CreativeDimension,
  DialogueMove,
  MemoryUpdate,
  ProposedDialogueDecision,
  ResolvedDialogueDecision,
  TurnAnalysis,
  V01State,
  ValueGoal,
  SupportLevel,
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
  SCAFFOLD: {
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
  SCAFFOLD: "没关系，我们可以先把这个问题变小一点。",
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
  } else if (input.turnAnalysis.isStuck) {
    const supportLevel = supportLevelForState(input.currentState);
    if (supportLevel === 0) {
      decision = rejectedDecision(
        "ACKNOWLEDGE_AND_WAIT",
        null,
        "儿童已经连续卡住，先停止推动并保留思考空间",
        "stuck_support_exhausted",
      );
      reply = "没关系，这个地方可以以后再想。";
    } else {
      decision = resolveScaffoldDecision(
        proposed,
        supportLevel,
        availableQuestionBudget,
      );
      if (!decision.accepted) reply = safeScaffoldReply(supportLevel);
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
  } else if (proposed.creativeDimension != null) {
    decision = rejectedDecision(
      "ACKNOWLEDGE_AND_WAIT",
      null,
      "沟通动作不能携带创造性维度",
      "dimension_on_communication_move",
    );
    reply = SAFE_REPLIES.ACKNOWLEDGE_AND_WAIT;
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
  turnAnalysis?: Pick<TurnAnalysis, "isStuck">,
): V01State {
  const hasOneQuestion = countQuestionMarks(finalReply) === 1;
  const creativeCooldownTurnsRemaining =
    decision.primaryGoal === "CREATIVITY"
      ? 1
      : Math.max(0, state.creativeCooldownTurnsRemaining - 1);
  const acceptedCreativeDimension =
    decision.accepted && decision.primaryGoal === "CREATIVITY"
      ? decision.creativeDimension
      : null;
  const exploredCreativeDimensions = acceptedCreativeDimension
    ? dedupeCreativeDimensions([
        ...state.exploredCreativeDimensions,
        acceptedCreativeDimension,
      ])
    : state.exploredCreativeDimensions;
  const stuckStreak =
    turnAnalysis?.isStuck && decision.selectedMove !== "CLOSE"
      ? state.stuckStreak + 1
      : 0;

  return {
    ...state,
    lastAction: decision.selectedMove,
    lastGoal: decision.primaryGoal,
    lastMove: decision.selectedMove,
    consecutiveQuestionTurns: hasOneQuestion
      ? state.consecutiveQuestionTurns + 1
      : 0,
    creativeCooldownTurnsRemaining,
    stuckStreak,
    lastCreativeDimension:
      acceptedCreativeDimension ?? state.lastCreativeDimension,
    exploredCreativeDimensions,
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
  if (input.turnAnalysis.isStuck) return "creative_blocked_by_stuck";
  if (!input.turnAnalysis.anchor?.trim()) return "creative_missing_anchor";
  if (!validatedAnchor) return "creative_anchor_unverified";
  if (!input.proposedDecision.creativeDimension) {
    return "creative_dimension_missing";
  }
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

function supportLevelForState(state: V01State): SupportLevel {
  if (state.stuckStreak <= 0) return 1;
  if (state.stuckStreak === 1) return 2;
  return 0;
}

function resolveScaffoldDecision(
  proposed: ProposedDialogueDecision,
  supportLevel: Exclude<SupportLevel, 0>,
  availableQuestionBudget: 0 | 1,
): ResolvedDialogueDecision {
  const accepted =
    proposed.primaryGoal === "COMMUNICATION" &&
    proposed.selectedMove === "SCAFFOLD" &&
    proposed.creativeDimension == null;
  return {
    primaryGoal: "COMMUNICATION",
    selectedMove: "SCAFFOLD",
    creativeDimension: null,
    anchor: null,
    reason: accepted
      ? proposed.reason
      : supportLevel === 1
        ? "儿童第一次卡住，先缩小思考范围"
        : "儿童连续卡住，提供最多两个可拒绝的临时假设",
    questionBudget: availableQuestionBudget,
    supportLevel,
    accepted,
    fallbackReason: accepted ? null : `scaffold_level_${supportLevel}_forced`,
  };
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
    creativeDimension: null,
    anchor,
    reason: accepted ? proposed.reason : reason,
    questionBudget: MOVE_CATALOG[selectedMove].defaultQuestionBudget,
    supportLevel: 0,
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
    creativeDimension:
      proposed.primaryGoal === "CREATIVITY"
        ? proposed.creativeDimension
        : null,
    anchor,
    reason: proposed.reason,
    questionBudget,
    supportLevel: 0,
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
    creativeDimension: null,
    anchor,
    reason,
    questionBudget: MOVE_CATALOG[selectedMove].defaultQuestionBudget,
    supportLevel: 0,
    accepted: false,
    fallbackReason,
  };
}

function safeReplyForDecision(
  decision: ResolvedDialogueDecision,
): string {
  if (decision.selectedMove === "SCAFFOLD") {
    return safeScaffoldReply(
      decision.supportLevel === 2 ? 2 : 1,
    );
  }
  if (MOVE_CATALOG[decision.selectedMove].isCreative) {
    return `围绕“${decision.anchor ?? "刚才的想法"}”，你还想让它带来什么新变化？`;
  }
  return SAFE_REPLIES[
    decision.selectedMove as keyof typeof SAFE_REPLIES
  ];
}

function safeScaffoldReply(
  supportLevel: Exclude<SupportLevel, 0>,
): string {
  return supportLevel === 1
    ? "没关系，我们可以先从外形或能力里选一个方向。"
    : "可以先试两个想法，也可以都不要，再想自己的。";
}

function dedupeCreativeDimensions(
  dimensions: CreativeDimension[],
): CreativeDimension[] {
  return [...new Set(dimensions)];
}
