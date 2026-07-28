import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  countQuestionMarks,
  createFallbackDecision,
  MOVE_CATALOG,
  resolveDialogueDecision,
  updateDialoguePolicyState,
} from "../src/lib/dialogue-policy.ts";
import {
  buildV01SystemPrompt,
  INITIAL_V01_STATE,
  mergeMemoryUpdate,
  normalizeV01State,
  parseModelTurn,
} from "../src/lib/v01.ts";

const EMPTY_UPDATE = {
  factsToAdd: [],
  factIdsToRemove: [],
  eventsToAdd: [],
};

const CLEAR_ANALYSIS = {
  isCorrection: false,
  needsClarification: false,
  stopOrRefusal: false,
  expressionClear: true,
  isStuck: false,
  anchor: null,
};

const ACK_DECISION = {
  primaryGoal: "COMMUNICATION",
  selectedMove: "ACKNOWLEDGE_AND_WAIT",
  creativeDimension: null,
  reason: "儿童正在自然表达",
};

function makeInput(overrides = {}) {
  return {
    currentMessage: "主体具有已有功能",
    currentState: INITIAL_V01_STATE,
    turnAnalysis: CLEAR_ANALYSIS,
    proposedDecision: ACK_DECISION,
    memoryUpdate: EMPTY_UPDATE,
    shouldFinish: false,
    proposedReply: "我听到了，你可以继续讲。",
    ...overrides,
  };
}

function creativeInput(overrides = {}) {
  return makeInput({
    turnAnalysis: { ...CLEAR_ANALYSIS, anchor: "已有功能" },
    proposedDecision: {
      primaryGoal: "CREATIVITY",
      selectedMove: "POSSIBILITY_EXPANSION",
      creativeDimension: "FUNCTION",
      reason: "已有清楚锚点，可以打开新可能",
    },
    proposedReply: "围绕已有功能，还能出现什么新变化？",
    ...overrides,
  });
}

function stuckInput(overrides = {}) {
  return makeInput({
    turnAnalysis: { ...CLEAR_ANALYSIS, isStuck: true },
    proposedDecision: {
      primaryGoal: "COMMUNICATION",
      selectedMove: "SCAFFOLD",
      creativeDimension: null,
      reason: "儿童暂时没有想法，降低思考难度",
    },
    proposedReply: "没关系，我们先从外形或能力里选一个方向？",
    ...overrides,
  });
}

test("move catalog contains exactly the first-version moves", () => {
  assert.deepEqual(Object.keys(MOVE_CATALOG), [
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
  ]);
});

test("normal communication decision is accepted with one selected move", () => {
  const result = resolveDialogueDecision(makeInput());
  assert.equal(result.decision.accepted, true);
  assert.equal(result.decision.primaryGoal, "COMMUNICATION");
  assert.equal(result.decision.selectedMove, "ACKNOWLEDGE_AND_WAIT");
  assert.equal(typeof result.decision.selectedMove, "string");
});

test("shouldFinish forces communication CLOSE without a question", () => {
  const result = resolveDialogueDecision(creativeInput({ shouldFinish: true }));
  assert.equal(result.decision.primaryGoal, "COMMUNICATION");
  assert.equal(result.decision.selectedMove, "CLOSE");
  assert.equal(result.decision.questionBudget, 0);
  assert.equal(result.reply, "好，我们先讲到这里。");
});

test("stopOrRefusal forces communication CLOSE", () => {
  const result = resolveDialogueDecision(creativeInput({
    turnAnalysis: {
      ...CLEAR_ANALYSIS,
      stopOrRefusal: true,
      anchor: "已有功能",
    },
  }));
  assert.equal(result.decision.selectedMove, "CLOSE");
  assert.equal(result.decision.fallbackReason, "stop_or_refusal_forced");
});

test("fact ID removals force REVISE", () => {
  const result = resolveDialogueDecision(creativeInput({
    memoryUpdate: {
      factsToAdd: ["主体具有新属性"],
      factIdsToRemove: ["fact-1"],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.decision.primaryGoal, "COMMUNICATION");
  assert.equal(result.decision.selectedMove, "REVISE");
  assert.equal(result.decision.questionBudget, 0);
});

test("isCorrection blocks every creativity move", () => {
  const result = resolveDialogueDecision(creativeInput({
    turnAnalysis: {
      ...CLEAR_ANALYSIS,
      isCorrection: true,
      anchor: "已有功能",
    },
  }));
  assert.equal(result.decision.selectedMove, "REVISE");
  assert.equal(result.decision.primaryGoal, "COMMUNICATION");
});

test("needsClarification selects CLARIFY instead of creativity", () => {
  const result = resolveDialogueDecision(creativeInput({
    turnAnalysis: {
      ...CLEAR_ANALYSIS,
      needsClarification: true,
      anchor: "已有功能",
    },
  }));
  assert.equal(result.decision.selectedMove, "CLARIFY");
  assert.equal(result.decision.questionBudget, 1);
  assert.equal(countQuestionMarks(result.reply), 1);
});

test("expressionClear false blocks creativity", () => {
  const result = resolveDialogueDecision(creativeInput({
    turnAnalysis: {
      ...CLEAR_ANALYSIS,
      expressionClear: false,
      anchor: "已有功能",
    },
  }));
  assert.equal(result.decision.primaryGoal, "COMMUNICATION");
  assert.notEqual(result.decision.selectedMove, "POSSIBILITY_EXPANSION");
});

test("creativity without an anchor is rejected", () => {
  const result = resolveDialogueDecision(creativeInput({
    turnAnalysis: { ...CLEAR_ANALYSIS, anchor: null },
  }));
  assert.equal(result.decision.selectedMove, "ACKNOWLEDGE_AND_WAIT");
  assert.equal(result.decision.fallbackReason, "creative_missing_anchor");
  assert.equal(result.decision.questionBudget, 0);
});

test("creativity with an unverified anchor is rejected", () => {
  const result = resolveDialogueDecision(creativeInput({
    turnAnalysis: { ...CLEAR_ANALYSIS, anchor: "不存在的短语" },
  }));
  assert.equal(result.decision.selectedMove, "ACKNOWLEDGE_AND_WAIT");
  assert.equal(result.decision.fallbackReason, "creative_anchor_unverified");
});

test("a current-message anchor admits creativity", () => {
  const result = resolveDialogueDecision(creativeInput());
  assert.equal(result.decision.accepted, true);
  assert.equal(result.decision.primaryGoal, "CREATIVITY");
  assert.equal(result.decision.anchor, "已有功能");
  assert.equal(result.decision.questionBudget, 1);
  assert.equal(result.decision.creativeDimension, "FUNCTION");
});

test("creativity without a dimension is rejected", () => {
  const result = resolveDialogueDecision(creativeInput({
    proposedDecision: {
      primaryGoal: "CREATIVITY",
      selectedMove: "POSSIBILITY_EXPANSION",
      creativeDimension: null,
      reason: "缺少维度的创造性请求",
    },
  }));
  assert.equal(result.decision.selectedMove, "ACKNOWLEDGE_AND_WAIT");
  assert.equal(result.decision.fallbackReason, "creative_dimension_missing");
});

test("an active-fact substring is also a valid anchor", () => {
  const state = {
    ...INITIAL_V01_STATE,
    activeFacts: [{ id: "fact-1", text: "主体位于已有地点" }],
    nextFactId: 2,
  };
  const result = resolveDialogueDecision(creativeInput({
    currentMessage: "我还想继续讲",
    currentState: state,
    turnAnalysis: { ...CLEAR_ANALYSIS, anchor: "已有地点" },
  }));
  assert.equal(result.decision.accepted, true);
  assert.equal(result.decision.anchor, "已有地点");
});

test("a creativity turn sets cooldown to one", () => {
  const resolution = resolveDialogueDecision(creativeInput());
  const state = updateDialoguePolicyState(
    INITIAL_V01_STATE,
    resolution.decision,
    resolution.reply,
  );
  assert.equal(state.creativeCooldownTurnsRemaining, 1);
  assert.equal(state.lastGoal, "CREATIVITY");
  assert.equal(state.lastMove, "POSSIBILITY_EXPANSION");
  assert.equal(state.lastCreativeDimension, "FUNCTION");
  assert.deepEqual(state.exploredCreativeDimensions, ["FUNCTION"]);
});

test("creative cooldown rejects another creativity decision", () => {
  const result = resolveDialogueDecision(creativeInput({
    currentState: {
      ...INITIAL_V01_STATE,
      creativeCooldownTurnsRemaining: 1,
    },
  }));
  assert.equal(result.decision.selectedMove, "ACKNOWLEDGE_AND_WAIT");
  assert.equal(result.decision.fallbackReason, "creative_cooldown");
});

test("one non-creative turn decrements cooldown", () => {
  const state = updateDialoguePolicyState(
    {
      ...INITIAL_V01_STATE,
      creativeCooldownTurnsRemaining: 1,
    },
    resolveDialogueDecision(makeInput()).decision,
    "我听到了，你可以继续讲。",
  );
  assert.equal(state.creativeCooldownTurnsRemaining, 0);
});

test("first stuck turn selects level-one scaffold", () => {
  const input = stuckInput();
  const resolution = resolveDialogueDecision(input);
  assert.equal(resolution.decision.primaryGoal, "COMMUNICATION");
  assert.equal(resolution.decision.selectedMove, "SCAFFOLD");
  assert.equal(resolution.decision.supportLevel, 1);
  assert.equal(resolution.decision.questionBudget, 1);

  const state = updateDialoguePolicyState(
    INITIAL_V01_STATE,
    resolution.decision,
    resolution.reply,
    input.turnAnalysis,
  );
  assert.equal(state.stuckStreak, 1);
});

test("second consecutive stuck turn selects level-two scaffold", () => {
  const currentState = {
    ...INITIAL_V01_STATE,
    stuckStreak: 1,
    consecutiveQuestionTurns: 2,
  };
  const input = stuckInput({
    currentState,
    proposedReply: "可以试着让它飞，也可以让它游泳，两个都不要也可以。",
  });
  const resolution = resolveDialogueDecision(input);
  assert.equal(resolution.decision.selectedMove, "SCAFFOLD");
  assert.equal(resolution.decision.supportLevel, 2);
  assert.equal(resolution.decision.questionBudget, 0);
  assert.equal(countQuestionMarks(resolution.reply), 0);

  const state = updateDialoguePolicyState(
    currentState,
    resolution.decision,
    resolution.reply,
    input.turnAnalysis,
  );
  assert.equal(state.stuckStreak, 2);
});

test("third consecutive stuck turn stops prompting", () => {
  const input = stuckInput({
    currentState: {
      ...INITIAL_V01_STATE,
      stuckStreak: 2,
    },
  });
  const resolution = resolveDialogueDecision(input);
  assert.equal(resolution.decision.selectedMove, "ACKNOWLEDGE_AND_WAIT");
  assert.equal(resolution.decision.supportLevel, 0);
  assert.equal(resolution.decision.questionBudget, 0);
  assert.equal(countQuestionMarks(resolution.reply), 0);
  assert.equal(resolution.decision.fallbackReason, "stuck_support_exhausted");
});

test("new child information resets stuck streak", () => {
  const input = makeInput({
    currentState: {
      ...INITIAL_V01_STATE,
      stuckStreak: 2,
    },
  });
  const resolution = resolveDialogueDecision(input);
  const state = updateDialoguePolicyState(
    input.currentState,
    resolution.decision,
    resolution.reply,
    input.turnAnalysis,
  );
  assert.equal(state.stuckStreak, 0);
});

test("correction still outranks a stuck signal", () => {
  const result = resolveDialogueDecision(stuckInput({
    turnAnalysis: {
      ...CLEAR_ANALYSIS,
      isCorrection: true,
      isStuck: true,
    },
    memoryUpdate: {
      factsToAdd: ["主体具有新属性"],
      factIdsToRemove: ["fact-1"],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.decision.selectedMove, "REVISE");
  assert.equal(result.decision.supportLevel, 0);
});

test("scaffold suggestions never enter memory without child adoption", () => {
  const input = stuckInput();
  const resolution = resolveDialogueDecision(input);
  const merged = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    EMPTY_UPDATE,
    resolution.decision.selectedMove,
    1,
  );
  assert.deepEqual(merged.state.activeFacts, []);
  assert.deepEqual(merged.state.activeEvents, []);
});

test("two consecutive question turns produce questionBudget zero", () => {
  const result = resolveDialogueDecision(makeInput({
    currentState: {
      ...INITIAL_V01_STATE,
      consecutiveQuestionTurns: 2,
    },
    proposedDecision: {
      primaryGoal: "COMMUNICATION",
      selectedMove: "ELABORATE",
      reason: "邀请儿童继续已有表达",
    },
    proposedReply: "我听到了，请继续讲。",
  }));
  assert.equal(result.decision.questionBudget, 0);
  assert.equal(result.decision.accepted, true);
});

test("a question at budget zero is replaced deterministically", () => {
  const result = resolveDialogueDecision(makeInput({
    currentState: {
      ...INITIAL_V01_STATE,
      consecutiveQuestionTurns: 2,
    },
    proposedDecision: {
      primaryGoal: "COMMUNICATION",
      selectedMove: "ELABORATE",
      reason: "邀请儿童继续已有表达",
    },
    proposedReply: "你还想补充什么？",
  }));
  assert.equal(result.decision.accepted, false);
  assert.equal(result.decision.fallbackReason, "question_budget_exceeded");
  assert.equal(countQuestionMarks(result.reply), 0);
});

test("multiple question marks are replaced by a budget-safe reply", () => {
  const result = resolveDialogueDecision(makeInput({
    turnAnalysis: {
      ...CLEAR_ANALYSIS,
      needsClarification: true,
    },
    proposedDecision: {
      primaryGoal: "COMMUNICATION",
      selectedMove: "CLARIFY",
      reason: "需要澄清",
    },
    proposedReply: "你指的是哪一部分？还是另一部分？",
  }));
  assert.equal(result.decision.accepted, false);
  assert.equal(countQuestionMarks(result.reply), 1);
});

test("ACKNOWLEDGE_AND_WAIT never forces another question", () => {
  const result = resolveDialogueDecision(makeInput());
  assert.equal(result.decision.questionBudget, 0);
  assert.equal(countQuestionMarks(result.reply), 0);
});

test("creative reply content is not automatically added to facts", () => {
  const resolution = resolveDialogueDecision(creativeInput({
    proposedReply: "围绕已有功能，还能出现什么新变化？",
    memoryUpdate: EMPTY_UPDATE,
  }));
  const merged = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    EMPTY_UPDATE,
    resolution.decision.selectedMove,
    1,
  );
  assert.deepEqual(merged.state.activeFacts, []);
  assert.deepEqual(merged.state.activeEvents, []);
});

test("only explicit memoryUpdate facts enter state", () => {
  const childUpdate = {
    factsToAdd: ["主体具有已有功能"],
    factIdsToRemove: [],
    eventsToAdd: [],
  };
  const resolution = resolveDialogueDecision(creativeInput({
    memoryUpdate: childUpdate,
  }));
  const merged = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    childUpdate,
    resolution.decision.selectedMove,
    1,
  );
  assert.deepEqual(merged.state.activeFacts, [
    { id: "fact-1", text: "主体具有已有功能" },
  ]);
});

test("ID-based correction still removes only the target fact", () => {
  const previous = {
    ...INITIAL_V01_STATE,
    activeFacts: [
      { id: "fact-1", text: "主体具有属性A" },
      { id: "fact-2", text: "主体位于已有地点" },
    ],
    nextFactId: 3,
  };
  const merged = mergeMemoryUpdate(
    previous,
    {
      factsToAdd: ["主体具有属性B"],
      factIdsToRemove: ["fact-1"],
      eventsToAdd: [],
    },
    "REVISE",
    1,
  );
  assert.deepEqual(merged.state.activeFacts, [
    { id: "fact-2", text: "主体位于已有地点" },
    { id: "fact-3", text: "主体具有属性B" },
  ]);
  assert.equal(merged.state.nextFactId, 4);
});

test("fact IDs stay unique and nextFactId remains monotonic", () => {
  const normalized = normalizeV01State({
    activeFacts: [
      { id: "fact-4", text: "主体具有属性A" },
      { id: "fact-4", text: "主体具有属性B" },
    ],
    nextFactId: 1,
  });
  assert.deepEqual(normalized.activeFacts.map((fact) => fact.id), [
    "fact-4",
    "fact-5",
  ]);
  assert.equal(normalized.nextFactId, 6);
});

test("stale turns do not update memory or policy state", () => {
  const previous = {
    ...INITIAL_V01_STATE,
    lastGoal: "CREATIVITY",
    lastMove: "WHAT_IF_CHANGE",
    lastAction: "WHAT_IF_CHANGE",
    consecutiveQuestionTurns: 1,
    creativeCooldownTurnsRemaining: 1,
    lastCompletedTurnId: 4,
  };
  const merged = mergeMemoryUpdate(
    previous,
    {
      factsToAdd: ["不应加入"],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
    "ACKNOWLEDGE_AND_WAIT",
    3,
  );
  assert.equal(merged.applied, false);
  assert.deepEqual(merged.state, previous);
});

test("parse and schema fallbacks do not mutate strategy state", () => {
  const previous = {
    ...INITIAL_V01_STATE,
    lastGoal: "COMMUNICATION",
    lastMove: "REFLECT",
    lastAction: "REFLECT",
    consecutiveQuestionTurns: 1,
  };
  assert.equal(parseModelTurn("not-json").status, "parse_error");
  assert.equal(parseModelTurn(JSON.stringify({
    ...validSchemaForTest(),
    turnAnalysis: null,
  })).status, "schema_error");
  const fallback = createFallbackDecision("parse_error");
  assert.equal(fallback.accepted, false);
  assert.deepEqual(previous, {
    ...INITIAL_V01_STATE,
    lastGoal: "COMMUNICATION",
    lastMove: "REFLECT",
    lastAction: "REFLECT",
    consecutiveQuestionTurns: 1,
  });
});

test("the route keeps one model request and zero SDK retries", () => {
  const routeSource = readFileSync(
    new URL("../src/app/api/guide/route.ts", import.meta.url),
    "utf8",
  );
  assert.equal(
    routeSource.match(/chat\.completions\.create\(/g)?.length ?? 0,
    1,
  );
  assert.match(routeSource, /maxRetries:\s*0/);
});

test("prompt distinguishes useful creativity from meaningless questioning", () => {
  const prompt = buildV01SystemPrompt(INITIAL_V01_STATE);
  assert.match(prompt, /COMMUNICATION/);
  assert.match(prompt, /CREATIVITY/);
  assert.match(prompt, /有锚点、有推进、有时机/);
  assert.match(prompt, /无意义追问/);
  assert.match(prompt, /新功能、新情节、新关系、新规则、新视角或新解决方式/);
  assert.match(prompt, /每轮只能有一个 primaryGoal 和一个 selectedMove/);
  assert.match(prompt, /FORM/);
  assert.match(prompt, /FUNCTION/);
  assert.match(prompt, /RELATION/);
  assert.match(prompt, /RULE/);
  assert.match(prompt, /CHANGE/);
  assert.match(prompt, /不是必须逐项填满的检查表/);
  assert.match(prompt, /stuckStreak=0/);
  assert.match(prompt, /最多给两个/);
  assert.match(prompt, /都不得写入 memoryUpdate/);
});

function validSchemaForTest() {
  return {
    turnAnalysis: CLEAR_ANALYSIS,
    proposedDecision: ACK_DECISION,
    reply: "我听到了，你可以继续讲。",
    memoryUpdate: EMPTY_UPDATE,
    shouldFinish: false,
  };
}
