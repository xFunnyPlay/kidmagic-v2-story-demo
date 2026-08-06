import assert from "node:assert/strict";
import test from "node:test";

import {
  CREATIVE_DIMENSION_ORDER,
  INITIAL_V2_STATE,
  fastAcknowledgementForContract,
  normalizeV2State,
  participationStatusForState,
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

test("natural requests to finish or organize the story close without another question", () => {
  for (const childText of [
    "这个故事我已经讲完了，请帮我整理吧。",
    "我已经说完了。",
    "请帮我整理成一个完整的故事吧。",
  ]) {
    const result = selectTurnContract(childText, INITIAL_V2_STATE, 1);
    assert.equal(result.contract.move, "CLOSE", childText);
    assert.equal(result.contract.reason, "child_stop_or_finish", childText);
  }
});

test("a story event after the words '故事讲完了' is not mistaken for child stop", () => {
  const result = selectTurnContract(
    "故事讲完了以后，书页上出现了一幅画。",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(result.contract.move, "GUIDE");
});

test("a story detail containing '没有了' is not mistaken for a session stop", () => {
  const result = selectTurnContract(
    "后来他的魔法没有了",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(result.contract.move, "GUIDE");
  assert.equal(result.contract.acknowledgement, "NORMAL");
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

test("participation status uses observable turn signals instead of an interest score", () => {
  assert.equal(participationStatusForState(INITIAL_V2_STATE), "ENGAGED");
  assert.equal(
    participationStatusForState({
      ...INITIAL_V2_STATE,
      stuckStreak: 1,
      lastMove: "SUPPORT_NARROW",
    }),
    "UNCERTAIN",
  );
  assert.equal(
    participationStatusForState({
      ...INITIAL_V2_STATE,
      stuckStreak: 2,
      lastMove: "SUPPORT_OPTIONS",
    }),
    "DISENGAGING",
  );
  assert.equal(
    participationStatusForState({
      ...INITIAL_V2_STATE,
      stuckStreak: 3,
      lastMove: "PAUSE",
    }),
    "STOPPED",
  );
});

test("valuable child content is not stopped by an arbitrary high turn number", () => {
  const result = selectTurnContract(
    "他们后来一起修好了飞船",
    {
      ...INITIAL_V2_STATE,
      lastCompletedTurnId: 39,
      meaningfulTurnCount: 39,
    },
    40,
  );

  assert.equal(result.contract.move, "GUIDE");
  assert.equal(result.contract.reason, "grounded_creative_guidance");
  assert.equal(result.contract.questionBudget, 1);
  assert.equal(result.nextState.lastCompletedTurnId, 40);
});

test("an explicit child stop still works at a high turn number", () => {
  const result = selectTurnContract(
    "我不想继续了",
    {
      ...INITIAL_V2_STATE,
      lastCompletedTurnId: 39,
    },
    40,
  );

  assert.equal(result.contract.move, "CLOSE");
  assert.equal(result.contract.reason, "child_stop_or_finish");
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

  assert.match(prompt, /判断下一步是否还值得提问/);
  assert.match(prompt, /历史 assistant 提出的想法不是儿童事实/);
  assert.match(prompt, /不得添加新事实/);
  assert.match(prompt, /每轮最多一个主要问题、一个问号/);
  assert.match(prompt, /不要按固定问题数量停止/);
  assert.doesNotMatch(prompt, /蓝色|黄色|小狗|森林/);
});

test("story-hook prompt asks for one unanswered causal or motivational gap", () => {
  const result = selectTurnContract(
    "小船离开港口后遇到风浪，然后一只海鸟带它找到了小岛，所以它决定在那里休息。",
    INITIAL_V2_STATE,
    1,
  );
  const prompt = buildV2SystemPrompt(result.contract, TEST_SCENARIO);

  assert.match(prompt, /故事内部是否还有真正有价值的空白/);
  assert.match(prompt, /角色身份或独特特征的原因/);
  assert.match(prompt, /动作怎样完成/);
  assert.match(prompt, /事件间因果/);
  assert.match(prompt, /优先问“为什么”或“怎么”/);
  assert.match(prompt, /不能询问已经回答的内容/);
  assert.match(prompt, /只有核心人物和主要情节已经能理解/);
  assert.match(prompt, /才选择 ASK_EXPANSION/);
});

test("fast acknowledgement stays local while the model returns one decision", () => {
  const result = selectTurnContract(
    "小钟叫滴答，它每天提醒大家回家。有一天它停了，所以大家开始寻找原因。",
    INITIAL_V2_STATE,
    1,
  );
  const acknowledgement = fastAcknowledgementForContract(result.contract);
  const prompt = buildV2SystemPrompt(result.contract, TEST_SCENARIO);

  assert.match(acknowledgement, /小钟叫滴答/);
  assert.doesNotMatch(acknowledgement, /我听明白这个故事/);
  assert.doesNotMatch(acknowledgement, /[？?]/);
  assert.match(prompt, /页面已经先显示/);
  assert.match(prompt, /不要重复页面已经显示的承接句/);
  assert.match(prompt, /输出严格 JSON/);
});

test("a short causal answer gets a warm exact reflection without a new fact", () => {
  const result = selectTurnContract(
    "因为他觉得自己丑",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(
    fastAcknowledgementForContract(result.contract),
    "噢～原来是因为他觉得自己丑呀！",
  );
});

test("a short action answer gets a brief natural reflection", () => {
  const result = selectTurnContract(
    "坐火箭来的",
    INITIAL_V2_STATE,
    1,
  );

  assert.equal(
    fastAcknowledgementForContract(result.contract),
    "噢～原来是坐火箭来的呀！",
  );
});

test("a local negative answer is acknowledged without sounding like session stop", () => {
  const result = selectTurnContract("没有", INITIAL_V2_STATE, 1);

  assert.equal(
    fastAcknowledgementForContract(result.contract),
    "噢～原来没有呀！",
  );
  assert.equal(result.contract.move, "GUIDE");
});

test("long or first-person input is not copied back as the assistant's own claim", () => {
  const result = selectTurnContract(
    "我做了一座会飞的小屋，它每天带我去不同的地方旅行",
    INITIAL_V2_STATE,
    1,
  );
  const acknowledgement = fastAcknowledgementForContract(result.contract);

  assert.doesNotMatch(acknowledgement, /我做了一座/);
  assert.match(acknowledgement, /[～！]/);
  assert.doesNotMatch(acknowledgement, /[？?]/);
});

test("a long child answer reflects one concrete clause instead of a generic filler", () => {
  const first = selectTurnContract(
    "我设计了一个会飞的小机器人",
    INITIAL_V2_STATE,
    1,
  );
  const second = selectTurnContract(
    "机器人先送给亮亮一颗发光石头，他们就一起玩了起来。",
    first.nextState,
    2,
  );
  const acknowledgement = fastAcknowledgementForContract(second.contract);

  assert.match(acknowledgement, /机器人先送给亮亮一颗发光石头/);
  assert.doesNotMatch(
    acknowledgement,
    /我明白你的想法|我跟上你的故事|我听明白/,
  );
  assert.doesNotMatch(acknowledgement, /他们就一起玩了起来/);
});

test("scenario background and task stay explicitly separate from child content", () => {
  const result = selectTurnContract(
    "我设计了一个戴着斗篷的朋友",
    INITIAL_V2_STATE,
    1,
  );
  const prompt = buildV2SystemPrompt(result.contract, TEST_SCENARIO);

  assert.match(prompt, /系统提供的故事资料/);
  assert.match(prompt, /不是儿童说的话，也不是儿童原创事实/);
  assert.match(prompt, new RegExp(TEST_SCENARIO.background));
  assert.match(prompt, new RegExp(TEST_SCENARIO.creativeTask));
  assert.match(prompt, /儿童明确修改背景时，以儿童的新说法为准/);
});

test("model request is one non-thinking structured call without retry logic", () => {
  const request = buildV2ModelRequest("model-name", [
    { role: "user", content: "测试" },
  ]);

  assert.equal(request.stream, false);
  assert.deepEqual(request.thinking, { type: "disabled" });
  assert.deepEqual(request.response_format, { type: "json_object" });
  assert.equal(request.max_completion_tokens, 520);
});
