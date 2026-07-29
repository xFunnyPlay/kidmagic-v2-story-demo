import assert from "node:assert/strict";
import test from "node:test";

import {
  CREATIVE_DIMENSION_ORDER,
  INITIAL_V2_STATE,
  fastAcknowledgementForContract,
  normalizeV2State,
  selectTurnContract,
} from "../src/lib/fast-controller.ts";
import {
  buildV2ModelRequest,
  buildV2SystemPrompt,
} from "../src/lib/reply-prompt.ts";

const TEST_SCENARIO = {
  id: "scenario-offline",
  background: "一个旅行者来到一座安静的小岛。",
  creativeTask: "设计旅行者在岛上认识的新伙伴。",
};

test("normal child content gets grounded creative guidance", () => {
  const result = selectTurnContract(
    "我做了一个住在云上的小房子",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(result.applied, true);
  assert.equal(result.contract.move, "GUIDE");
  assert.equal(result.contract.acknowledgement, "NORMAL");
  assert.equal(result.contract.guidance.enabled, true);
  assert.equal(result.contract.guidance.dimension, "FUNCTION");
  assert.equal(result.contract.questionBudget, 1);
  assert.equal(result.contract.anchor, "我做了一个住在云上的小房子");
  assert.equal(result.nextState.stuckStreak, 0);
});

test("early guidance rotates across creative dimensions", () => {
  let state = INITIAL_V2_STATE;
  const dimensions = [];

  for (let turnId = 1; turnId <= CREATIVE_DIMENSION_ORDER.length; turnId += 1) {
    const result = selectTurnContract(`第${turnId}个新想法`, state, turnId);
    dimensions.push(result.contract.guidance.dimension);
    state = result.nextState;
  }

  assert.deepEqual(dimensions, CREATIVE_DIMENSION_ORDER);
  assert.deepEqual(state.usedDimensions, CREATIVE_DIMENSION_ORDER);
});

test("a multi-event child story selects one unresolved story hook", () => {
  const result = selectTurnContract(
    "这个机器人叫小石，他住在山洞里。有一天他遇到一只迷路的小鸟，所以带着小鸟去找家，后来他们成了朋友。",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(result.contract.move, "GUIDE");
  assert.equal(result.contract.guidance.dimension, "STORY_HOOK");
  assert.equal(result.contract.guidance.style, "STORY_HOOK");
  assert.equal(result.contract.questionBudget, 1);
});

test("a short description still uses a broad creative dimension", () => {
  const result = selectTurnContract(
    "它是圆形的",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(result.contract.guidance.dimension, "FUNCTION");
  assert.equal(result.contract.guidance.style, "POSSIBILITY");
});

test("substantive correction is respected and then continues guidance", () => {
  const previous = {
    ...INITIAL_V2_STATE,
    lastCompletedTurnId: 1,
    stuckStreak: 2,
    usedDimensions: ["FUNCTION"],
  };
  const result = selectTurnContract(
    "不对，我刚才说错了，应该是圆形",
    previous,
    2,
  );

  assert.equal(result.contract.move, "GUIDE");
  assert.equal(result.contract.acknowledgement, "CORRECTION");
  assert.equal(result.contract.guidance.enabled, true);
  assert.equal(result.contract.guidance.dimension, "RELATION");
  assert.equal(result.contract.questionBudget, 1);
  assert.equal(result.nextState.stuckStreak, 0);
});

test("bare correction without new content does not invent a direction", () => {
  const result = selectTurnContract("不对", INITIAL_V2_STATE, 1);

  assert.equal(result.contract.move, "REVISE");
  assert.equal(result.contract.acknowledgement, "CORRECTION");
  assert.equal(result.contract.guidance.enabled, false);
  assert.equal(result.contract.questionBudget, 0);
});

test("explicit stop closes without another question", () => {
  const result = selectTurnContract(
    "我不想继续了",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(result.contract.move, "CLOSE");
  assert.equal(result.contract.guidance.enabled, false);
  assert.equal(result.contract.questionBudget, 0);
});

test("first stuck turn narrows the thinking range", () => {
  const result = selectTurnContract("我不知道", INITIAL_V2_STATE, 1);

  assert.equal(result.contract.move, "SUPPORT_NARROW");
  assert.equal(result.contract.supportLevel, 1);
  assert.equal(result.contract.guidance.style, "NARROW");
  assert.equal(result.contract.questionBudget, 1);
  assert.equal(result.nextState.stuckStreak, 1);
});

test("second stuck turn allows at most the options support level", () => {
  const previous = {
    ...INITIAL_V2_STATE,
    lastCompletedTurnId: 1,
    stuckStreak: 1,
    lastMove: "SUPPORT_NARROW",
  };
  const result = selectTurnContract("还是不知道", previous, 2);

  assert.equal(result.contract.move, "SUPPORT_OPTIONS");
  assert.equal(result.contract.supportLevel, 2);
  assert.equal(result.contract.guidance.style, "OPTIONS");
  assert.equal(result.contract.questionBudget, 0);
  assert.equal(result.nextState.stuckStreak, 2);
});

test("third stuck turn stops pushing", () => {
  const previous = {
    ...INITIAL_V2_STATE,
    lastCompletedTurnId: 2,
    stuckStreak: 2,
    lastMove: "SUPPORT_OPTIONS",
  };
  const result = selectTurnContract("我还是不知道", previous, 3);

  assert.equal(result.contract.move, "PAUSE");
  assert.equal(result.contract.guidance.enabled, false);
  assert.equal(result.contract.supportLevel, 0);
  assert.equal(result.contract.questionBudget, 0);
  assert.equal(result.nextState.stuckStreak, 3);
});

test("new child content after being stuck resumes guidance and clears streak", () => {
  const previous = {
    ...INITIAL_V2_STATE,
    lastCompletedTurnId: 2,
    stuckStreak: 2,
    lastMove: "SUPPORT_OPTIONS",
  };
  const result = selectTurnContract(
    "我想到它可以收集雨水",
    previous,
    3,
  );

  assert.equal(result.contract.move, "GUIDE");
  assert.equal(result.contract.guidance.enabled, true);
  assert.equal(result.nextState.stuckStreak, 0);
});

test("stale or duplicate turn cannot overwrite newer state", () => {
  const previous = {
    ...INITIAL_V2_STATE,
    lastCompletedTurnId: 3,
    meaningfulTurnCount: 3,
    lastMove: "GUIDE",
  };
  const result = selectTurnContract("一个旧结果", previous, 2);

  assert.equal(result.applied, false);
  assert.deepEqual(result.nextState, previous);
  assert.equal(result.contract.reason, "stale_turn_ignored");
});

test("state normalization ignores invalid values safely", () => {
  const normalized = normalizeV2State({
    lastCompletedTurnId: -1,
    meaningfulTurnCount: "4",
    stuckStreak: null,
    usedDimensions: ["FUNCTION", "FUNCTION", "UNKNOWN"],
    lastDimension: "UNKNOWN",
    lastMove: "INVALID",
  });

  assert.equal(normalized.lastCompletedTurnId, 0);
  assert.equal(normalized.meaningfulTurnCount, 0);
  assert.equal(normalized.stuckStreak, 0);
  assert.deepEqual(normalized.usedDimensions, ["FUNCTION"]);
  assert.equal(normalized.lastDimension, null);
  assert.equal(normalized.lastMove, null);
});

test("reply prompt makes respect a boundary around required guidance", () => {
  const selection = selectTurnContract(
    "我做了一个会发光的东西",
    INITIAL_V2_STATE,
    1,
  );
  const prompt = buildV2SystemPrompt(selection.contract, TEST_SCENARIO);

  assert.match(prompt, /必须是一个真正推动表达或想象的问题/);
  assert.match(prompt, /历史 assistant 提出的想法不是儿童事实/);
  assert.match(prompt, /不能说成已经发生/);
  assert.match(prompt, /最多一个问号/);
  assert.match(prompt, /问题不能只是“还有呢”或“然后呢”/);
  assert.doesNotMatch(prompt, /蓝色|黄色|小狗|森林/);
});

test("story-hook prompt asks for one unanswered causal or motivational gap", () => {
  const result = selectTurnContract(
    "小船离开港口后遇到风浪，然后一只海鸟带它找到了小岛，所以它决定在那里休息。",
    INITIAL_V2_STATE,
    1,
  );
  const prompt = buildV2SystemPrompt(result.contract, TEST_SCENARIO);

  assert.match(prompt, /故事内部尚未说清的细节/);
  assert.match(prompt, /特征背后的动机/);
  assert.match(prompt, /怎样完成/);
  assert.match(prompt, /因果连接/);
  assert.match(prompt, /按以下优先级/);
  assert.match(prompt, /优先使用“为什么”或“怎么”/);
  assert.match(prompt, /禁止使用“如果”“假如”“要是”/);
  assert.match(prompt, /禁止添加新的地点、能力、道具或活动/);
  assert.match(prompt, /禁止在存在具体故事空白时泛问接下来发生什么/);
  assert.match(prompt, /不要询问儿童已经明确说过答案的信息/);
  assert.doesNotMatch(prompt, /需要提出假设时/);
});

test("fast acknowledgement is local and model prompt requests only continuation", () => {
  const result = selectTurnContract(
    "小钟叫滴答，它每天提醒大家回家。有一天它停了，所以大家开始寻找原因。",
    INITIAL_V2_STATE,
    1,
  );
  const acknowledgement = fastAcknowledgementForContract(result.contract);
  const prompt = buildV2SystemPrompt(result.contract, TEST_SCENARIO);

  assert.equal(acknowledgement, "我听懂这个故事了。");
  assert.match(prompt, /页面已经先向儿童显示/);
  assert.match(prompt, /只生成紧接在这句话后面的剩余内容/);
  assert.match(prompt, /不得重复、改写或再次回应这句话/);
});

test("scenario background and task stay explicitly separate from child content", () => {
  const result = selectTurnContract(
    "我设计了一个戴着斗篷的朋友",
    INITIAL_V2_STATE,
    1,
  );
  const prompt = buildV2SystemPrompt(result.contract, TEST_SCENARIO);

  assert.match(prompt, /系统提供的故事资料/);
  assert.match(prompt, /它们不是儿童发言，也不是儿童原创内容/);
  assert.match(prompt, new RegExp(TEST_SCENARIO.background));
  assert.match(prompt, new RegExp(TEST_SCENARIO.creativeTask));
  assert.match(prompt, /儿童明确修改背景时，接受儿童的新设定/);
});

test("model request is a single non-thinking stream without JSON mode", () => {
  const request = buildV2ModelRequest("model-name", [
    { role: "user", content: "测试" },
  ]);

  assert.equal(request.stream, true);
  assert.deepEqual(request.thinking, { type: "disabled" });
  assert.equal("response_format" in request, false);
  assert.equal(request.max_completion_tokens, 100);
});
