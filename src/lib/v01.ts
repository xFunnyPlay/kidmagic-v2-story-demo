import type {
  CreativeDimension,
  DialogueAction,
  DialogueMove,
  FactsNormalization,
  MemoryUpdate,
  ParseSource,
  ProposedDialogueDecision,
  TurnAnalysis,
  V01Fact,
  V01State,
  ValueGoal,
} from "../types/guide";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

export const VALUE_GOALS: ValueGoal[] = [
  "COMMUNICATION",
  "CREATIVITY",
];

export const DIALOGUE_MOVES: DialogueMove[] = [
  "ACKNOWLEDGE_AND_WAIT",
  "CLARIFY",
  "ELABORATE",
  "SCAFFOLD",
  "REVISE",
  "REFLECT",
  "CLOSE",
  "POSSIBILITY_EXPANSION",
  "WHAT_IF_CHANGE",
  "RELATION_SCENE_EXPANSION",
];

export const DIALOGUE_ACTIONS: DialogueAction[] = DIALOGUE_MOVES;

export const CREATIVE_DIMENSIONS: CreativeDimension[] = [
  "FORM",
  "FUNCTION",
  "RELATION",
  "RULE",
  "CHANGE",
];

export const EMPTY_MEMORY_UPDATE: MemoryUpdate = {
  factsToAdd: [],
  factIdsToRemove: [],
  eventsToAdd: [],
};

export const INITIAL_V01_STATE: V01State = {
  activeFacts: [],
  activeEvents: [],
  lastAction: null,
  lastGoal: null,
  lastMove: null,
  consecutiveQuestionTurns: 0,
  creativeCooldownTurnsRemaining: 0,
  stuckStreak: 0,
  lastCreativeDimension: null,
  exploredCreativeDimensions: [],
  lastCompletedTurnId: 0,
  nextFactId: 1,
};

export type ParsedModelTurn = {
  turnAnalysis: TurnAnalysis;
  proposedDecision: ProposedDialogueDecision;
  reply: string;
  memoryUpdate: MemoryUpdate;
  shouldFinish: boolean;
};

export type ModelTurnParseResult =
  | {
      status: "ok";
      source: Exclude<ParseSource, "none">;
      parsed: ParsedModelTurn;
      parsedAction: DialogueAction;
      receivedMemoryUpdate: MemoryUpdate;
      factsNormalization: FactsNormalization;
    }
  | {
      status: "schema_error" | "parse_error";
      source: ParseSource;
      parsed: null;
      parsedAction: DialogueAction | null;
      receivedMemoryUpdate: MemoryUpdate | null;
      factsNormalization: FactsNormalization;
    };

export function buildV01ModelRequest(
  model: string,
  messages: ChatCompletionMessageParam[],
) {
  return {
    model,
    messages,
    max_completion_tokens: 320,
    temperature: 0.3,
    response_format: { type: "json_object" as const },
    stream: false as const,
    thinking: { type: "disabled" as const },
  };
}

export function getModelMessageContent(message: unknown): string {
  return isRecord(message) && typeof message.content === "string"
    ? message.content
    : "";
}

export function normalizeV01State(value: unknown): V01State {
  if (!isRecord(value)) return structuredClone(INITIAL_V01_STATE);
  const requestedNextFactId = validNextFactId(value.nextFactId)
    ? value.nextFactId
    : 1;
  const normalizedFacts = normalizeFacts(
    value.activeFacts,
    requestedNextFactId,
  );
  const lastMove = isDialogueMove(value.lastMove)
    ? value.lastMove
    : isDialogueMove(value.lastAction)
      ? value.lastAction
      : null;

  return {
    activeFacts: normalizedFacts.facts,
    activeEvents: normalizeStrings(value.activeEvents),
    lastAction: lastMove,
    lastGoal: isValueGoal(value.lastGoal) ? value.lastGoal : null,
    lastMove,
    consecutiveQuestionTurns: validNonNegativeInteger(
      value.consecutiveQuestionTurns,
    )
      ? value.consecutiveQuestionTurns
      : 0,
    creativeCooldownTurnsRemaining: validNonNegativeInteger(
      value.creativeCooldownTurnsRemaining,
    )
      ? value.creativeCooldownTurnsRemaining
      : 0,
    stuckStreak: validNonNegativeInteger(value.stuckStreak)
      ? value.stuckStreak
      : 0,
    lastCreativeDimension: isCreativeDimension(value.lastCreativeDimension)
      ? value.lastCreativeDimension
      : null,
    exploredCreativeDimensions: normalizeCreativeDimensions(
      value.exploredCreativeDimensions,
    ),
    lastCompletedTurnId: validTurnId(value.lastCompletedTurnId)
      ? value.lastCompletedTurnId
      : 0,
    nextFactId: normalizedFacts.nextFactId,
  };
}

export function parseModelTurn(content: string): ModelTurnParseResult {
  const extracted = extractJsonValue(content);
  if (!extracted) {
    return {
      status: "parse_error",
      source: "none",
      parsed: null,
      parsedAction: null,
      receivedMemoryUpdate: null,
      factsNormalization: "none",
    };
  }
  const parsed = extracted.value;

  if (!isRecord(parsed)) {
    return {
      status: "schema_error",
      source: extracted.source,
      parsed: null,
      parsedAction: null,
      receivedMemoryUpdate: null,
      factsNormalization: "none",
    };
  }

  const turnAnalysis = parseTurnAnalysis(parsed.turnAnalysis);
  const proposedDecision = parseProposedDecision(parsed.proposedDecision);
  const parsedAction = proposedDecision?.selectedMove ?? null;
  const parsedMemoryUpdate = parseMemoryUpdate(parsed.memoryUpdate);
  const receivedMemoryUpdate = parsedMemoryUpdate?.memoryUpdate ?? null;
  const reply =
    typeof parsed.reply === "string" ? parsed.reply.trim() : "";
  if (
    !reply ||
    !turnAnalysis ||
    !proposedDecision ||
    !parsedMemoryUpdate ||
    !receivedMemoryUpdate ||
    typeof parsed.shouldFinish !== "boolean"
  ) {
    return {
      status: "schema_error",
      source: extracted.source,
      parsed: null,
      parsedAction,
      receivedMemoryUpdate,
      factsNormalization: parsedMemoryUpdate?.factsNormalization ?? "none",
    };
  }

  const modelTurn: ParsedModelTurn = {
    turnAnalysis,
    proposedDecision,
    reply,
    memoryUpdate: receivedMemoryUpdate,
    shouldFinish: parsed.shouldFinish,
  };
  return {
    status: "ok",
    source: extracted.source,
    parsed: modelTurn,
    parsedAction: proposedDecision.selectedMove,
    receivedMemoryUpdate,
    factsNormalization: parsedMemoryUpdate.factsNormalization,
  };
}

export function mergeMemoryUpdate(
  previous: V01State,
  update: MemoryUpdate,
  action: DialogueMove,
  turnId: number,
): { state: V01State; applied: boolean } {
  const state = normalizeV01State(previous);
  if (!validTurnId(turnId) || turnId <= state.lastCompletedTurnId) {
    return { state, applied: false };
  }

  const removals = new Set(normalizeFactIds(update.factIdsToRemove));
  const activeFacts = state.activeFacts.filter((fact) => !removals.has(fact.id));
  const knownFactTexts = new Set(activeFacts.map((fact) => fact.text));
  let nextFactId = state.nextFactId;

  for (const text of normalizeStrings(update.factsToAdd)) {
    if (knownFactTexts.has(text)) continue;
    activeFacts.push({ id: `fact-${nextFactId}`, text });
    knownFactTexts.add(text);
    nextFactId += 1;
  }

  return {
    applied: true,
    state: {
      ...state,
      activeFacts,
      activeEvents: dedupe([
        ...state.activeEvents,
        ...normalizeStrings(update.eventsToAdd),
      ]),
      lastAction: action,
      lastCompletedTurnId: turnId,
      nextFactId,
    },
  };
}

export function buildV01SystemPrompt(state: V01State): string {
  return `你是 KidMagic 儿童双价值对话助手。你需要在每轮只选择一个主要目标和一个主要动作，帮助儿童表达已有想法，或在时机合适时培养创造性思维。你不能替儿童决定作品内容，也不能评价作品好不好。

【两个目标】
- COMMUNICATION：帮助儿童表达、澄清、修正、整理或继续讲述已有想法。
- CREATIVITY：只基于儿童已经表达的具体内容，推动新功能、新情节、新关系、新规则、新视角或新解决方式。
- 第一版不使用 BLEND。每轮只能有一个 primaryGoal 和一个 selectedMove。

【动作集合】
- COMMUNICATION：ACKNOWLEDGE_AND_WAIT、CLARIFY、ELABORATE、SCAFFOLD、REVISE、REFLECT、CLOSE。
- CREATIVITY：POSSIBILITY_EXPANSION、WHAT_IF_CHANGE、RELATION_SCENE_EXPANSION。
- 不得输出集合之外的动作。

【创造性维度】
- FORM：外形、颜色、形状、材质、大小或身体特点。
- FUNCTION：能力、用途或解决问题的方式。
- RELATION：已有角色、物体与环境之间的关系。
- RULE：作品或故事世界中的规则、限制与条件。
- CHANGE：改变一个已有条件后产生的影响。
- 维度是选择发散方向的工具，不是必须逐项填满的检查表。
- 选择 CREATIVITY 时 creativeDimension 必须为上述一项；选择 COMMUNICATION 时必须为 null。
- 优先选择与当前锚点相关、尚未探索或值得继续发展的一个维度；每轮只能使用一个维度。

【优先级与时机】
- 结束或拒绝最高优先；修正其次；需要澄清或表达不清时也优先处理沟通任务。以上场景不得选择 CREATIVITY。
- 提问或 CREATIVITY 不能成为每轮默认动作。儿童仍在自然表达时，可以 ACKNOWLEDGE_AND_WAIT。
- 合格的创造性引导必须同时有锚点、有推进、有时机：锚点来自儿童当前原话或 activeFacts；回答后能增加功能、情节、关系、规则、视角或解决方式；当前没有修正、澄清、拒绝或结束任务。
- 与儿童已有内容没有连接、只为延长对话、在表达不清时强行扩展、连续发散、同轮执行多个任务，均属于无意义追问，不得选择。

【turnAnalysis】
- anchor 必须原样复制儿童当前输入中的具体短语，或原样复制某条 activeFacts.text 的全部或明确子串；不得创造、改写或推测。
- 找不到可验证锚点时 anchor 必须为 null。
- isStuck 只在儿童暂时没有想法、明确说不知道或主动求助时为 true。
- “我不知道你在说什么”应设 needsClarification=true；“不知道，我不想继续”应设 stopOrRefusal=true；不要把所有“不知道”都当成同一种情况。
- 模型不要输出 questionBudget；它由服务端代码计算。

【儿童卡住时的支持】
- isStuck=true 时选择 COMMUNICATION / SCAFFOLD，不选择 CREATIVITY。
- 当前 stuckStreak=0：只缩小思考范围，可提供两个抽象维度供儿童选择，不给具体作品设定。
- 当前 stuckStreak=1：最多给两个与儿童锚点相关的临时假设，并明确儿童可以都不要或提出自己的想法。
- 当前 stuckStreak>=2：停止继续推动，选择 ACKNOWLEDGE_AND_WAIT，不再提出问题。
- 系统在 SCAFFOLD 中提出的维度、假设和选项都不得写入 memoryUpdate。
- 儿童重新提供有效内容后 isStuck=false，代码会清零 stuckStreak。

【回复与记忆】
- 先回应儿童当前表达，再决定是否提问。
- 不要机械地每轮追问；儿童仍在自然表达时，可以简短回应并等待。
- 不替儿童编造作品事实或剧情，不评价作品好坏。
- 当前 activeFacts 中的每条事实都带有服务端分配的 id 和 text。
- 当儿童明确陈述作品主体、属性、位置、关系或事件时，必须把对应信息写入 factsToAdd 或 eventsToAdd，不能把所有更新数组都留空。
- factsToAdd 中每项只能包含一条原子事实；不同信息必须拆成多项，不能合并成一句。
- factsToAdd 必须是 JSON 字符串数组。正确："factsToAdd":["作品主体是某物","主体具有某属性"]。错误："factsToAdd":[{"id":1,"text":"某条事实"}]。
- 不得为新增事实生成 id；新增事实 id 仅由服务端生成。
- 儿童明确修正已有事实时，isCorrection 必须为 true，selectedMove 必须是 REVISE；把对应旧事实的 id 放入 factIdsToRemove，并把新的原子事实放入 factsToAdd。
- factIdsToRemove 只能引用当前 activeFacts 中已有的 id；不要复述旧事实文本，也不要自行创建新事实 id。
- 即使选择 ACKNOWLEDGE_AND_WAIT、提问或创造性动作，也必须正常完成本轮 memoryUpdate。
- 系统回复里提出的创意不得自动写入儿童事实。只有儿童本轮明确说出或明确确认的内容才能进入 factsToAdd 或 eventsToAdd。
- 回复最多 40 个汉字，每次最多问一个问题。
- 只输出一个 JSON 对象，不输出 Markdown、代码围栏或解释。

当前简化记忆：${JSON.stringify(state)}

输出格式：
{"turnAnalysis":{"isCorrection":false,"needsClarification":false,"stopOrRefusal":false,"expressionClear":true,"isStuck":false,"anchor":null},"proposedDecision":{"primaryGoal":"COMMUNICATION","selectedMove":"ACKNOWLEDGE_AND_WAIT","creativeDimension":null,"reason":"简短说明选择原因"},"reply":"给儿童的回复","memoryUpdate":{"factsToAdd":[],"factIdsToRemove":[],"eventsToAdd":[]},"shouldFinish":false}`;
}

function normalizeStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return dedupe(
    value
      .filter((item): item is string => typeof item === "string")
      .map(normalizeText)
      .filter(Boolean),
  );
}

function parseTurnAnalysis(value: unknown): TurnAnalysis | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.isCorrection !== "boolean" ||
    typeof value.needsClarification !== "boolean" ||
    typeof value.stopOrRefusal !== "boolean" ||
    typeof value.expressionClear !== "boolean" ||
    (value.isStuck !== undefined && typeof value.isStuck !== "boolean")
  ) {
    return null;
  }
  const anchor =
    value.anchor === null
      ? null
      : typeof value.anchor === "string" && value.anchor.trim()
        ? value.anchor.trim()
        : undefined;
  if (anchor === undefined) return null;
  return {
    isCorrection: value.isCorrection,
    needsClarification: value.needsClarification,
    stopOrRefusal: value.stopOrRefusal,
    expressionClear: value.expressionClear,
    isStuck: typeof value.isStuck === "boolean" ? value.isStuck : false,
    anchor,
  };
}

function parseProposedDecision(
  value: unknown,
): ProposedDialogueDecision | null {
  if (!isRecord(value)) return null;
  const reason = typeof value.reason === "string" ? value.reason.trim() : "";
  if (
    !isValueGoal(value.primaryGoal) ||
    !isDialogueMove(value.selectedMove) ||
    !validCreativeDimensionValue(value.creativeDimension) ||
    !reason
  ) {
    return null;
  }
  return {
    primaryGoal: value.primaryGoal,
    selectedMove: value.selectedMove,
    creativeDimension: isCreativeDimension(value.creativeDimension)
      ? value.creativeDimension
      : null,
    reason,
  };
}

function parseMemoryUpdate(
  value: unknown,
): {
  memoryUpdate: MemoryUpdate;
  factsNormalization: FactsNormalization;
} | null {
  if (!isRecord(value)) return null;
  const normalizedFacts = normalizeFactsToAdd(value.factsToAdd);
  if (
    !normalizedFacts ||
    !isStringArray(value.factIdsToRemove) ||
    !isStringArray(value.eventsToAdd)
  ) {
    return null;
  }
  return {
    memoryUpdate: {
      factsToAdd: normalizedFacts.facts,
      factIdsToRemove: normalizeFactIds(value.factIdsToRemove),
      eventsToAdd: normalizeStrings(value.eventsToAdd),
    },
    factsNormalization: normalizedFacts.factsNormalization,
  };
}

function normalizeFactsToAdd(
  value: unknown,
): {
  facts: string[];
  factsNormalization: FactsNormalization;
} | null {
  if (!Array.isArray(value)) return null;

  const facts: string[] = [];
  let factsNormalization: FactsNormalization = "none";
  for (const item of value) {
    if (typeof item === "string") {
      const text = normalizeText(item);
      if (!text) return null;
      facts.push(text);
      continue;
    }

    if (isRecord(item) && typeof item.text === "string") {
      const text = normalizeText(item.text);
      if (!text) return null;
      facts.push(text);
      factsNormalization = "object_text_to_string";
      continue;
    }

    return null;
  }

  return {
    facts: dedupe(facts),
    factsNormalization,
  };
}

function extractJsonValue(
  content: string,
): { value: unknown; source: Exclude<ParseSource, "none"> } | null {
  const trimmed = content.trim();
  if (!trimmed) return null;

  const directValue = tryParseJson(trimmed);
  if (directValue.ok) {
    return { value: directValue.value, source: "direct_json" };
  }

  const fencedContent = unwrapJsonFence(trimmed);
  if (fencedContent !== null) {
    const fencedValue = tryParseJson(fencedContent);
    if (fencedValue.ok) {
      return { value: fencedValue.value, source: "fenced_json" };
    }
  }

  const extractedObject = extractFirstBalancedJsonObject(trimmed);
  if (extractedObject !== null) {
    const extractedValue = tryParseJson(extractedObject);
    if (extractedValue.ok) {
      return { value: extractedValue.value, source: "extracted_json" };
    }
  }

  return null;
}

function tryParseJson(
  value: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(value) };
  } catch {
    return { ok: false };
  }
}

function unwrapJsonFence(value: string): string | null {
  if (!value.startsWith("```")) return null;
  const openingLineEnd = value.indexOf("\n");
  if (openingLineEnd < 0) return null;

  const language = value.slice(3, openingLineEnd).trim().toLowerCase();
  if (language !== "" && language !== "json") return null;

  const closingFenceStart = value.lastIndexOf("```");
  if (closingFenceStart <= openingLineEnd) return null;
  if (value.slice(closingFenceStart + 3).trim() !== "") return null;

  return value.slice(openingLineEnd + 1, closingFenceStart).trim();
}

function extractFirstBalancedJsonObject(value: string): string | null {
  const start = value.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const character = value[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) return value.slice(start, index + 1);
      if (depth < 0) return null;
    }
  }

  return null;
}

function normalizeFacts(
  value: unknown,
  requestedNextFactId: number,
): { facts: V01Fact[]; nextFactId: number } {
  if (!Array.isArray(value)) {
    return { facts: [], nextFactId: requestedNextFactId };
  }

  const candidates: Array<{ id: string | null; text: string }> = [];
  const candidateByText = new Map<string, number>();

  for (const item of value) {
    const text =
      typeof item === "string"
        ? normalizeText(item)
        : isRecord(item) && typeof item.text === "string"
          ? normalizeText(item.text)
          : "";
    if (!text) continue;

    const id =
      isRecord(item) && typeof item.id === "string"
        ? normalizeFactId(item.id)
        : null;
    const existingIndex = candidateByText.get(text);
    if (existingIndex !== undefined) {
      if (!candidates[existingIndex].id && id) {
        candidates[existingIndex].id = id;
      }
      continue;
    }

    candidateByText.set(text, candidates.length);
    candidates.push({ id, text });
  }

  const usedIds = new Set<string>();
  const assignedIds = candidates.map((candidate) => {
    if (!candidate.id || usedIds.has(candidate.id)) return null;
    usedIds.add(candidate.id);
    return candidate.id;
  });
  const highestExistingId = [...usedIds].reduce((highest, id) => {
    const numericId = parseFactId(id);
    return numericId === null ? highest : Math.max(highest, numericId);
  }, 0);
  let nextFactId = Math.max(requestedNextFactId, highestExistingId + 1);

  const facts = candidates.map((candidate, index) => {
    let id = assignedIds[index];
    if (!id) {
      while (usedIds.has(`fact-${nextFactId}`)) nextFactId += 1;
      id = `fact-${nextFactId}`;
      usedIds.add(id);
      nextFactId += 1;
    }
    return { id, text: candidate.text };
  });

  return { facts, nextFactId };
}

function normalizeFactIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return dedupe(
    value
      .filter((item): item is string => typeof item === "string")
      .map(normalizeFactId)
      .filter((item): item is string => item !== null),
  );
}

function normalizeFactId(value: string): string | null {
  const normalized = value.trim();
  return parseFactId(normalized) === null ? null : normalized;
}

function parseFactId(value: string): number | null {
  const match = /^fact-([1-9]\d*)$/.exec(value);
  if (!match) return null;
  const numericId = Number(match[1]);
  return Number.isSafeInteger(numericId) ? numericId : null;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

function validTurnId(value: unknown): value is number {
  return Number.isInteger(value) && typeof value === "number" && value >= 0;
}

function validNextFactId(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) &&
    typeof value === "number" &&
    value >= 1
  );
}

function validNonNegativeInteger(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) &&
    typeof value === "number" &&
    value >= 0
  );
}

function normalizeCreativeDimensions(value: unknown): CreativeDimension[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isCreativeDimension))];
}

function validCreativeDimensionValue(value: unknown): boolean {
  return value === undefined || value === null || isCreativeDimension(value);
}

export function isCreativeDimension(
  value: unknown,
): value is CreativeDimension {
  return (
    typeof value === "string" &&
    CREATIVE_DIMENSIONS.includes(value as CreativeDimension)
  );
}

function isValueGoal(value: unknown): value is ValueGoal {
  return typeof value === "string" && VALUE_GOALS.includes(value as ValueGoal);
}

function isDialogueMove(value: unknown): value is DialogueMove {
  return (
    typeof value === "string" &&
    DIALOGUE_MOVES.includes(value as DialogueMove)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
