import assert from "node:assert/strict";
import test from "node:test";

import { parseStoryMapPlannerOutput } from "../src/lib/story-map-planner.ts";
import { runStoryMapReplay } from "../src/lib/story-map-replay.ts";

function known(overrides = {}) {
  return {
    kind: "CHARACTER",
    importance: "CORE",
    purpose: "STORY_CLARITY",
    source: "CHILD_DIRECT",
    anchorQuote: "阿禾",
    need: "故事中的主要人物",
    evidenceQuote: "阿禾",
    directlyUsable: true,
    ...overrides,
  };
}

function missing(overrides = {}) {
  return {
    kind: "ACTION_CAUSE",
    importance: "CORE",
    purpose: "STORY_CONTINUITY",
    source: "CHILD_DIRECT",
    anchorQuote: "把箱子送到山顶",
    need: "箱子送往山顶的目的",
    directlyUsable: true,
    ...overrides,
  };
}

function proposal({ childText, systemContext = "", knownItems = [], missingItems = [] }) {
  const parsed = parseStoryMapPlannerOutput(
    JSON.stringify({ known: knownItems, missing: missingItems }),
    { childText, systemContext },
  );
  assert.equal(parsed.status, "ok");
  return parsed.proposal;
}

test("purpose: replay follows the initial story map and adds one grounded branch from a later rich answer", () => {
  const firstStory =
    "阿禾在湖边遇到一只背着红色箱子的白鹭，白鹭想把箱子送到山顶，他们决定一起出发。";
  const initialAnalysis = proposal({
    childText: firstStory,
    knownItems: [known()],
    missingItems: [
      missing(),
      missing({
        kind: "RELATIONSHIP",
        importance: "HELPFUL",
        purpose: "RELATION_CHANGE",
        anchorQuote: "一起出发",
        need: "两名角色决定同行的具体经过",
      }),
    ],
  });
  const medicineAnswer = "箱子里装着给山顶爷爷的药。";
  const medicineAnalysis = proposal({
    childText: medicineAnswer,
    knownItems: [
      known({
        kind: "EVENT",
        importance: "CORE",
        purpose: "STORY_CONTINUITY",
        anchorQuote: "给山顶爷爷的药",
        need: "箱子中的重要物品",
        evidenceQuote: "给山顶爷爷的药",
      }),
    ],
    missingItems: [
      missing({
        importance: "CORE",
        anchorQuote: "药",
        need: "药在路上怎样保持安全",
      }),
    ],
  });

  const result = runStoryMapReplay({
    initialAnalysis,
    turns: [
      {
        turnId: 2,
        childText: medicineAnswer,
        outcome: "ANSWERED",
        analysis: medicineAnalysis,
      },
      {
        turnId: 3,
        childText: "他们把药放进防水袋里，再紧紧绑在箱子中间。",
        outcome: "ANSWERED",
      },
      {
        turnId: 4,
        childText: "白鹭不认识山路，所以阿禾答应和它一起走。",
        outcome: "ANSWERED",
      },
    ],
  });

  assert.equal(result.status, "completed");
  assert.equal(result.reason, "no_valuable_question");
  assert.equal(result.initialQuestion?.need, "箱子送往山顶的目的");
  assert.equal(result.steps[0].nextQuestion?.need, "药在路上怎样保持安全");
  assert.equal(
    result.steps[1].nextQuestion?.need,
    "两名角色决定同行的具体经过",
  );
  assert.equal(result.steps[2].nextQuestion, null);
  assert.deepEqual(result.steps[0].addedItemIds, ["item-4", "item-5"]);
  assert.equal(result.state.activeItemId, null);
  assert.deepEqual(
    result.state.items
      .filter((item) => ["item-2", "item-3", "item-5"].includes(item.id))
      .map((item) => item.status),
    ["COMPLETE", "COMPLETE", "COMPLETE"],
  );
});

test("purpose: a first unknown switches to another missing story need before one final revisit", () => {
  const childText = "小云看见一扇发光的门，门后传来唱歌声，她决定走进去。";
  const result = runStoryMapReplay({
    initialAnalysis: proposal({
      childText,
      missingItems: [
        missing({
          kind: "MOTIVATION",
          purpose: "STORY_CLARITY",
          anchorQuote: "决定走进去",
          need: "小云决定进门的原因",
        }),
        missing({
          kind: "EVENT",
          anchorQuote: "门后传来唱歌声",
          need: "门后是谁在唱歌",
        }),
      ],
    }),
    turns: [
      { turnId: 2, childText: "不知道。", outcome: "UNCERTAIN" },
      {
        turnId: 3,
        childText: "是一群会唱歌的小石头。",
        outcome: "ANSWERED",
      },
      { turnId: 4, childText: "还是不知道。", outcome: "UNCERTAIN" },
    ],
  });

  assert.equal(result.status, "completed");
  assert.equal(result.initialQuestion?.need, "小云决定进门的原因");
  assert.equal(result.steps[0].nextQuestion?.need, "门后是谁在唱歌");
  assert.equal(result.steps[1].nextQuestion?.need, "小云决定进门的原因");
  assert.equal(result.steps[2].nextQuestion, null);
  assert.equal(result.state.items[0].status, "NOT_NEEDED");
  assert.equal(result.state.items[1].status, "COMPLETE");
});

test("purpose: an explicit child stop ends replay immediately even when valuable items remain", () => {
  const childText = "有一辆会潜水的小火车，它准备去海底送礼物。";
  const result = runStoryMapReplay({
    initialAnalysis: proposal({
      childText,
      missingItems: [
        missing({
          anchorQuote: "去海底送礼物",
          need: "礼物要送给谁",
        }),
        missing({
          kind: "EVENT",
          importance: "HELPFUL",
          anchorQuote: "会潜水的小火车",
          need: "小火车怎样进入海底",
        }),
      ],
    }),
    turns: [
      { turnId: 2, childText: "我不想继续讲了。", outcome: "STOP" },
    ],
  });

  assert.equal(result.status, "stopped");
  assert.equal(result.reason, "explicit_child_stop");
  assert.equal(result.steps[0].nextQuestion, null);
  assert.equal(result.state.activeItemId, null);
  assert.equal(result.state.items[0].status, "DECLINED");
  assert.equal(result.state.items[1].status, "MISSING");
});

test("purpose: a complete initial story does not open a question for decorative detail", () => {
  const childText = "雨停以后，小鹿找到回家的桥，它过桥回家和家人拥抱。";
  const result = runStoryMapReplay({
    initialAnalysis: proposal({
      childText,
      knownItems: [
        known({
          kind: "OUTCOME",
          purpose: "STORY_CONTINUITY",
          anchorQuote: "它过桥回家和家人拥抱",
          need: "故事的解决结果",
          evidenceQuote: "它过桥回家和家人拥抱",
        }),
      ],
      missingItems: [
        missing({
          kind: "VISUAL_DETAIL",
          importance: "OPTIONAL",
          purpose: "DECORATIVE",
          anchorQuote: "桥",
          need: "桥边有多少朵小花",
        }),
      ],
    }),
    turns: [],
  });

  assert.equal(result.status, "completed");
  assert.equal(result.initialQuestion, null);
  assert.equal(result.consumedTurnCount, 0);
});

test("purpose: a follow-up analysis cannot consume text from a different child turn", () => {
  const childText = "机器人拿着一封信去找住在山顶的朋友。";
  const initialAnalysis = proposal({
    childText,
    missingItems: [
      missing({
        anchorQuote: "一封信",
        need: "信里写了什么",
      }),
    ],
  });
  const mismatchedAnalysis = proposal({
    childText: "另一段没有在当前轮出现的话。",
    missingItems: [],
  });
  const result = runStoryMapReplay({
    initialAnalysis,
    turns: [
      {
        turnId: 2,
        childText: "信里写着生日邀请。",
        outcome: "ANSWERED",
        analysis: mismatchedAnalysis,
      },
    ],
  });

  assert.equal(result.status, "invalid");
  assert.equal(result.reason, "analysis_text_mismatch");
  assert.equal(result.state.activeItemId, "item-1");
  assert.equal(result.state.items[0].status, "MISSING");
});

test("purpose: exhausting fixture turns reports that one specific answer is still pending", () => {
  const childText = "一只风筝飞进云里，云朵邀请它留下。";
  const result = runStoryMapReplay({
    initialAnalysis: proposal({
      childText,
      missingItems: [
        missing({
          anchorQuote: "邀请它留下",
          need: "风筝是否愿意留在云里",
        }),
      ],
    }),
    turns: [],
  });

  assert.equal(result.status, "awaiting_answer");
  assert.equal(result.reason, "turns_exhausted");
  assert.equal(result.state.activeItemId, "item-1");
  assert.equal(result.initialQuestion?.need, "风筝是否愿意留在云里");
});
