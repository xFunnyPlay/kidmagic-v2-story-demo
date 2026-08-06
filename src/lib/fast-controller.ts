import type {
  CreativeDimension,
  GuidanceStyle,
  TurnContract,
  V2Move,
  V2State,
} from "../types/v2";

export const CREATIVE_DIMENSION_ORDER: CreativeDimension[] = [
  "FUNCTION",
  "RELATION",
  "CHANGE",
  "RULE",
  "FORM",
];
export type ParticipationStatus =
  | "ENGAGED"
  | "UNCERTAIN"
  | "DISENGAGING"
  | "STOPPED";
const ALL_CREATIVE_DIMENSIONS: CreativeDimension[] = [
  ...CREATIVE_DIMENSION_ORDER,
  "STORY_HOOK",
];

export const INITIAL_V2_STATE: V2State = {
  lastCompletedTurnId: 0,
  meaningfulTurnCount: 0,
  stuckStreak: 0,
  usedDimensions: [],
  lastDimension: null,
  lastMove: null,
};

export type TurnSelection = {
  contract: TurnContract;
  nextState: V2State;
  applied: boolean;
};

export function selectTurnContract(
  childText: string,
  previousState: unknown,
  turnId: number,
): TurnSelection {
  const state = normalizeV2State(previousState);
  const text = normalizeText(childText);
  if (!validTurnId(turnId) || turnId <= state.lastCompletedTurnId) {
    return {
      applied: false,
      nextState: state,
      contract: buildContract({
        move: state.lastMove ?? "PAUSE",
        acknowledgement: "NORMAL",
        anchor: text,
        reason: "stale_turn_ignored",
      }),
    };
  }

  if (isExplicitStopText(text)) {
    const contract = buildContract({
      move: "CLOSE",
      acknowledgement: "STOP",
      anchor: text,
      reason: "child_stop_or_finish",
    });
    return appliedSelection(state, turnId, contract, {
      stuckStreak: 0,
    });
  }

  if (looksLikeCorrection(text)) {
    if (hasSubstantiveCorrection(text)) {
      const dimension = chooseNextDimension(state, text);
      const contract = buildContract({
        move: "GUIDE",
        acknowledgement: "CORRECTION",
        dimension,
        anchor: text,
        reason: "correction_then_grounded_guidance",
      });
      return appliedSelection(state, turnId, contract, {
        meaningfulTurnCount: state.meaningfulTurnCount + 1,
        stuckStreak: 0,
        usedDimensions: dedupeDimensions([
          ...state.usedDimensions,
          dimension,
        ]),
        lastDimension: dimension,
      });
    }
    const contract = buildContract({
      move: "REVISE",
      acknowledgement: "CORRECTION",
      anchor: text,
      reason: "child_correction",
    });
    return appliedSelection(state, turnId, contract, {
      meaningfulTurnCount: state.meaningfulTurnCount + 1,
      stuckStreak: 0,
    });
  }

  if (looksLikeStuck(text)) {
    const nextStuckStreak = state.stuckStreak + 1;
    const move: V2Move =
      nextStuckStreak === 1
        ? "SUPPORT_NARROW"
        : nextStuckStreak === 2
          ? "SUPPORT_OPTIONS"
          : "PAUSE";
    const contract = buildContract({
      move,
      acknowledgement: "STUCK",
      anchor: text,
      reason:
        nextStuckStreak === 1
          ? "first_stuck_narrow"
          : nextStuckStreak === 2
            ? "second_stuck_options"
            : "third_stuck_pause",
    });
    return appliedSelection(state, turnId, contract, {
      stuckStreak: nextStuckStreak,
    });
  }

  const dimension = chooseNextDimension(state, text);
  const contract = buildContract({
    move: "GUIDE",
    acknowledgement: "NORMAL",
    dimension,
    anchor: text,
    reason: "grounded_creative_guidance",
  });
  return appliedSelection(state, turnId, contract, {
    meaningfulTurnCount: state.meaningfulTurnCount + 1,
    stuckStreak: 0,
    usedDimensions: dedupeDimensions([...state.usedDimensions, dimension]),
    lastDimension: dimension,
  });
}

export function normalizeV2State(value: unknown): V2State {
  if (!isRecord(value)) return structuredClone(INITIAL_V2_STATE);
  const usedDimensions = Array.isArray(value.usedDimensions)
    ? dedupeDimensions(value.usedDimensions.filter(isCreativeDimension))
    : [];
  return {
    lastCompletedTurnId: nonNegativeInteger(value.lastCompletedTurnId),
    meaningfulTurnCount: nonNegativeInteger(value.meaningfulTurnCount),
    stuckStreak: nonNegativeInteger(value.stuckStreak),
    usedDimensions,
    lastDimension: isCreativeDimension(value.lastDimension)
      ? value.lastDimension
      : null,
    lastMove: isV2Move(value.lastMove) ? value.lastMove : null,
  };
}

export function participationStatusForState(
  value: unknown,
): ParticipationStatus {
  const state = normalizeV2State(value);
  if (state.lastMove === "CLOSE" || state.lastMove === "PAUSE") {
    return "STOPPED";
  }
  if (state.stuckStreak >= 2) return "DISENGAGING";
  if (state.stuckStreak === 1) return "UNCERTAIN";
  return "ENGAGED";
}

export function fallbackReplyForContract(contract: TurnContract): string {
  if (
    contract.acknowledgement === "CORRECTION" &&
    contract.guidance.enabled
  ) {
    return "好，以你刚说的新设定为准。围绕这个变化，你还想让什么变得不一样？";
  }
  switch (contract.move) {
    case "CLOSE":
      return "好，我们先讲到这里。";
    case "REVISE":
      return "好，我按你刚刚的新说法来理解。";
    case "SUPPORT_NARROW":
      return "没关系，我们先从外形或本领里选一个方向想想？";
    case "SUPPORT_OPTIONS":
      return "可以先试两个临时想法，也可以都不要，再想自己的。";
    case "PAUSE":
      return "没关系，这个地方可以先不想。我们先把已经想到的故事放在这里。";
    case "GUIDE":
    default:
      return "我听到你的想法了。你希望它接下来带来什么新变化？";
  }
}

export function fastAcknowledgementForContract(
  contract: TurnContract,
): string {
  if (
    contract.acknowledgement === "CORRECTION" &&
    contract.guidance.enabled
  ) {
    return "噢～好，以你刚说的新设定为准！";
  }
  switch (contract.move) {
    case "CLOSE":
      return "好～";
    case "REVISE":
      return "好～我先按你刚才的修正来理解。";
    case "SUPPORT_NARROW":
    case "SUPPORT_OPTIONS":
      return "没关系～";
    case "PAUSE":
      return "没关系～这个地方可以先不想。";
    case "GUIDE":
      return contract.guidance.dimension === "STORY_HOOK"
        ? "哇～我听明白这个故事啦！"
        : naturalAcknowledgementForChildText(contract.anchor);
  }
}

function naturalAcknowledgementForChildText(childText: string): string {
  const text = childText
    .trim()
    .replace(/[。！？!?～~]+$/g, "")
    .replace(/[呀啊呢啦]+$/g, "")
    .trim();

  if (!text) return "噢～我明白啦！";
  if (/^(没有|没发生|没遇到|没有遇到)$/.test(text)) {
    return "噢～原来没有呀！";
  }
  if (/^(是|是的|对|对的|嗯|嗯嗯|好|好的)$/.test(text)) {
    return "噢～原来是这样呀！";
  }
  if (
    !/[？?]/.test(childText) &&
    !/^(我|我的|我们|我们的)/.test(text)
  ) {
    const reflectionClause = selectReflectionClause(text);
    if (reflectionClause && reflectionClause !== text) {
      return specificClauseAcknowledgement(reflectionClause);
    }
  }
  if (
    text.length > 22 ||
    /[，,；;：:]/.test(text) ||
    /[？?]/.test(childText) ||
    /^(我|我的|我们|我们的)/.test(text)
  ) {
    return genericAcknowledgement(text);
  }
  if (text.startsWith("因为")) {
    return `噢～原来是${text}呀！`;
  }
  if (text.startsWith("是因为")) {
    return `噢～原来${text}呀！`;
  }
  if (
    text.endsWith("的") ||
    text.endsWith("来的") ||
    /^(坐|乘|用|从|在)/.test(text)
  ) {
    return `噢～原来是${text}呀！`;
  }
  return `噢～原来${text}呀！`;
}

function selectReflectionClause(text: string): string | null {
  const clauses = text
    .split(/[，,；;：:。！？!?]/)
    .map((clause) => clause.trim())
    .filter(Boolean);
  return clauses.find(
    (clause) =>
      clause.length >= 4 &&
      clause.length <= 22 &&
      !/^(我|我的|我们|我们的)/.test(clause),
  ) ?? null;
}

function specificClauseAcknowledgement(clause: string): string {
  if (
    clause.startsWith("因为") ||
    clause.startsWith("是因为") ||
    clause.endsWith("来的") ||
    /^(坐|乘|用|从|在)/.test(clause)
  ) {
    return clause.startsWith("因为")
      ? `噢～原来是${clause}呀！`
      : clause.startsWith("是因为")
        ? `噢～原来${clause}呀！`
        : `噢～原来是${clause}呀！`;
  }
  const options = [
    `噢～原来${clause}呀！`,
    `哦～看来${clause}！`,
    `好呀～原来${clause}！`,
  ];
  const index = [...clause].reduce(
    (total, character) => total + (character.codePointAt(0) ?? 0),
    0,
  ) % options.length;
  return options[index];
}

function genericAcknowledgement(text: string): string {
  const options = [
    "噢～我明白你的想法啦！",
    "嗯嗯～我跟上你的故事啦！",
    "好呀～我听明白啦！",
  ];
  const index = [...text].reduce(
    (total, character) => total + (character.codePointAt(0) ?? 0),
    0,
  ) % options.length;
  return options[index];
}

export function fallbackContinuationForContract(
  contract: TurnContract,
): string {
  switch (contract.move) {
    case "CLOSE":
      return "我们先讲到这里。";
    case "REVISE":
      return "我会按你接下来的新说法来理解。";
    case "SUPPORT_NARROW":
      return "我们先从外形或本领里选一个方向想想？";
    case "SUPPORT_OPTIONS":
      return "可以先试两个临时想法，也可以都不要。";
    case "PAUSE":
      return "这个地方可以先不决定。";
    case "GUIDE":
      return contract.guidance.dimension === "STORY_HOOK"
        ? "故事里哪个还没说清的原因，你最想先讲讲？"
        : "它还能带来什么新变化？";
  }
}

function appliedSelection(
  state: V2State,
  turnId: number,
  contract: TurnContract,
  updates: Partial<V2State>,
): TurnSelection {
  return {
    applied: true,
    contract,
    nextState: {
      ...state,
      ...updates,
      lastCompletedTurnId: turnId,
      lastMove: contract.move,
    },
  };
}

function buildContract(input: {
  move: V2Move;
  acknowledgement: TurnContract["acknowledgement"];
  anchor: string;
  reason: string;
  dimension?: CreativeDimension;
}): TurnContract {
  const dimension = input.dimension ?? null;
  const style = styleForMove(input.move, dimension);
  const guidanceEnabled =
    input.move === "GUIDE" ||
    input.move === "SUPPORT_NARROW" ||
    input.move === "SUPPORT_OPTIONS";
  const questionBudget: 0 | 1 =
    input.move === "GUIDE" || input.move === "SUPPORT_NARROW" ? 1 : 0;
  const supportLevel: 0 | 1 | 2 =
    input.move === "SUPPORT_NARROW"
      ? 1
      : input.move === "SUPPORT_OPTIONS"
        ? 2
        : 0;
  return {
    move: input.move,
    acknowledgement: input.acknowledgement,
    guidance: {
      enabled: guidanceEnabled,
      dimension,
      style,
    },
    questionBudget,
    supportLevel,
    anchor: input.anchor,
    reason: input.reason,
  };
}

function styleForMove(
  move: V2Move,
  dimension: CreativeDimension | null,
): GuidanceStyle | null {
  if (move === "SUPPORT_NARROW") return "NARROW";
  if (move === "SUPPORT_OPTIONS") return "OPTIONS";
  if (move !== "GUIDE") return null;
  if (dimension === "STORY_HOOK") return "STORY_HOOK";
  if (dimension === "RELATION") return "RELATION";
  if (dimension === "CHANGE" || dimension === "RULE") return "WHAT_IF";
  return "POSSIBILITY";
}

function chooseNextDimension(
  state: V2State,
  childText: string,
): CreativeDimension {
  if (looksLikeRichNarrative(childText)) return "STORY_HOOK";
  const unused = CREATIVE_DIMENSION_ORDER.find(
    (dimension) => !state.usedDimensions.includes(dimension),
  );
  if (unused) return unused;
  return CREATIVE_DIMENSION_ORDER[
    state.meaningfulTurnCount % CREATIVE_DIMENSION_ORDER.length
  ];
}

function looksLikeRichNarrative(text: string): boolean {
  const signals = [
    "有一天",
    "然后",
    "后来",
    "所以",
    "因为",
    "为了",
    "遇到",
    "发现",
    "感觉",
    "来到",
    "去了",
    "成了",
    "想找",
    "想要",
  ];
  const signalCount = signals.reduce(
    (count, signal) => count + (text.includes(signal) ? 1 : 0),
    0,
  );
  const clauses = text
    .split(/[，。！？；,.!?;]/)
    .map((part) => part.trim())
    .filter(Boolean).length;
  return (
    (text.length >= 42 && clauses >= 3) ||
    signalCount >= 3 ||
    (signalCount >= 2 && clauses >= 3)
  );
}

export function isExplicitStopText(value: string): boolean {
  const text = normalizeText(value);
  const standalone = text.replace(/[。！!？?～~\s]+$/g, "");
  if (standalone === "没有了" || standalone === "没了") {
    return true;
  }
  return [
    /^(?:我)?不想(?:再)?(?:继续|说|讲|聊|玩)(?:了|啦|啊|呀|呢)?(?:[，,。！!？?]|$)/,
    /^(?:不聊|不玩)(?:了|啦|啊|呀|呢)?(?:[，,。！!？?]|$)/,
    /^(?:请)?(?:先)?(?:结束|停止)(?:吧|了|啦)?(?:[，,。！!？?]|$)/,
    /^(?:我们)?(?:先)?(?:到这里|就到这里|就这样)(?:吧|了|啦)?(?:[，,。！!？?]|$)/,
    /^(?:这个|这次)?(?:故事)?我(?:已经|都|也)?(?:讲完|说完|讲好)(?:了|啦)?(?:[，,。！!？?]|$)/,
    /^(?:这个|这次)?故事(?:已经)?(?:讲完|说完|结束)(?:了|啦)?(?:[，,。！!？?]|$)/,
    /^(?:请|可以|现在|那就)?(?:帮我|给我)整理(?:一下|成(?:一个)?(?:完整的?)?故事)?(?:吧|了|啦)?(?:[，,。！!？?]|$)/,
  ].some((pattern) => pattern.test(text));
}

function looksLikeCorrection(text: string): boolean {
  return [
    "不对",
    "说错了",
    "我改成",
    "应该是",
    "其实是",
    "不是",
  ].some((phrase) => text.includes(phrase));
}

function hasSubstantiveCorrection(text: string): boolean {
  const withoutMarkers = text
    .replace(
      /不对|说错了|我改成|应该是|其实是|不是|而是|是/g,
      "",
    )
    .replace(/[，。！？,.!?、\s]/g, "");
  return withoutMarkers.length >= 2;
}

function looksLikeStuck(text: string): boolean {
  return (
    /^(我)?(还是|也)?(不知道|想不到|没想法|不会)(了|啊|呀|呢)?[。！!？?]*$/.test(
      text,
    ) ||
    /^我(还是)?不知道(该|要|怎么)/.test(text) ||
    /^我(还是)?想不到/.test(text)
  );
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : 0;
}

function validTurnId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1
  );
}

function isCreativeDimension(value: unknown): value is CreativeDimension {
  return (
    typeof value === "string" &&
    ALL_CREATIVE_DIMENSIONS.includes(value as CreativeDimension)
  );
}

function isV2Move(value: unknown): value is V2Move {
  return (
    typeof value === "string" &&
    [
      "GUIDE",
      "REVISE",
      "CLOSE",
      "SUPPORT_NARROW",
      "SUPPORT_OPTIONS",
      "PAUSE",
    ].includes(value)
  );
}

function dedupeDimensions(
  dimensions: CreativeDimension[],
): CreativeDimension[] {
  return [...new Set(dimensions)];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
