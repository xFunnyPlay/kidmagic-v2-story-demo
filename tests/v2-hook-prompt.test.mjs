import assert from "node:assert/strict";
import test from "node:test";

import {
  buildHookAwareModelRequest,
  buildHookAwareSystemPrompt,
} from "../src/lib/hook-prompt.ts";

const scenario = {
  id: "scenario-test",
  background: "一位旅行者来到一座会移动的小岛。",
  creativeTask: "请儿童继续讲旅行者在岛上的经历。",
};

function progress(overrides = {}) {
  return {
    phase: "COVERAGE",
    activeHookId: "hook-1",
    nextHookId: 2,
    lastUpdatedTurnId: 1,
    hooks: [
      {
        id: "hook-1",
        hookType: "ACTION_PROCESS",
        anchor: "旅行者来到小岛",
        focus: "旅行者抵达小岛的方式",
        coverageQuestion: "旅行者是怎么来到这座小岛的？",
        coverageTurnId: 1,
        status: "COVERAGE_ASKED",
        expansionKind: null,
        expansionQuestion: null,
        lastUpdatedTurnId: 1,
      },
    ],
    ...overrides,
  };
}

function prompt(overrides = {}) {
  return buildHookAwareSystemPrompt({
    scenario,
    hookProgress: progress(),
    fastAcknowledgement: "我听见你的想法了。",
    explicitStop: false,
    ...overrides,
  });
}

test("系统故事情境被明确标记为非儿童事实", () => {
  const result = prompt();
  assert.match(result, /系统提供，不是儿童已经表达的事实/);
  assert.match(result, /只有儿童亲口说出或明确采纳/);
});

test("Prompt 提供真实 active hook 的 ID、focus、状态和旧问题", () => {
  const result = prompt();
  assert.match(result, /"activeHookId":"hook-1"/);
  assert.match(result, /"focus":"旅行者抵达小岛的方式"/);
  assert.match(result, /"status":"COVERAGE_ASKED"/);
  assert.match(result, /"coverageQuestion":"旅行者是怎么来到这座小岛的？"/);
});

test("已发布 Story Map 目标要求模型逐字使用服务端选定的 anchor 和 focus", () => {
  const result = prompt({
    storyMapTarget: {
      id: "item-1",
      kind: "ACTION_CAUSE",
      importance: "HELPFUL",
      purpose: "ANCHOR_EXPLANATION",
      source: "CHILD_DIRECT",
      anchorQuote: "旅行者带着一把钥匙",
      need: "旅行者带钥匙的原因",
      status: "MISSING",
      evidenceQuote: null,
      directlyUsable: true,
      childElaboration: true,
      askCount: 0,
      createdTurnId: 1,
      updatedTurnId: 1,
    },
  });

  assert.match(result, /后台 Story Map 本轮目标/);
  assert.match(result, /"anchorQuote":"旅行者带着一把钥匙"/);
  assert.match(result, /"need":"旅行者带钥匙的原因"/);
  assert.match(result, /anchor 必须逐字等于该候选 anchorQuote/);
  assert.match(result, /focus 必须逐字等于该候选 need/);
  assert.match(result, /选择第一个尚未被本轮回答说清的候选/);
  assert.match(result, /不得因为更喜欢后面的题目而跳过前项/);
});

test("Prompt 明确禁止回答后继续追问为什么的为什么", () => {
  const result = prompt();
  assert.match(result, /禁止把儿童刚给出的原因继续追问成“这个原因又为什么”/);
  assert.match(result, /必须切换到另一个高价值 focus/);
});

test("回答一个 hook 后优先回到此前完整故事，而不立刻深挖本轮新细节", () => {
  const result = prompt();
  assert.match(result, /本轮回答之前已经讲出的完整故事/);
  assert.match(result, /不得抓住本轮刚回答的新细节/);
  assert.match(result, /同一方向的第二层延伸/);
});

test("第一层不会凭空制造困难或冲突作为追问", () => {
  const result = prompt();
  assert.match(result, /禁止为了制造新问题而凭空加入/);
  assert.match(result, /困难、危险、任务或冲突/);
});

test("第一次不知道时优先切换其他高价值 coverage hook", () => {
  const result = prompt();
  assert.match(result, /得到 UNCERTAIN 时/);
  assert.match(result, /先用 NEW_COVERAGE 切换过去/);
  assert.match(result, /不要.*围绕原问题连续追问/);
});

test("一次“没有”只关闭当前问题，不能触发整段故事收尾", () => {
  const result = prompt();
  assert.match(result, /“没有”“没有呀”“没发生”/);
  assert.match(result, /不等于不想继续/);
  assert.match(result, /不得仅凭这一次短回答 WRAP_UP/);
});

test("角色已有称呼时不再使用笼统身份问题", () => {
  const result = prompt();
  assert.match(result, /不要再笼统追问“他到底是谁”/);
  assert.match(result, /尚未解释的具体特征、动机、行动或关系/);
});

test("第一层优先补真实覆盖缺口，覆盖完成或无适合缺口时进入 Expansion", () => {
  const result = prompt();
  assert.match(result, /优先询问真实且高价值的 missingAreas/);
  assert.match(result, /可以提前进入 ASK_EXPANSION/);
  assert.match(result, /readyForExpansion=true/);
  assert.match(result, /必须选择 ASK_EXPANSION 进入第二层/);
  assert.match(result, /当前阶段：第一层 COVERAGE/);
});

test("第一层按三个故事覆盖面切换阶段，而不是按问题数量", () => {
  const result = prompt();

  assert.match(result, /人物与动机、行动与因果、关系与变化/);
  assert.match(result, /内容覆盖目标，不是固定问题数量/);
  assert.match(result, /本轮回答会补齐最后一个 missingAreas/);
  assert.match(result, /不得继续 ASK_NEW_HOOK，也不得直接 WRAP_UP/);
});

test("Prompt 向模型提供服务端计算的 coveredAreas 和 missingAreas", () => {
  const result = prompt({
    hookProgress: progress({
      activeHookId: null,
      hooks: [
        {
          ...progress().hooks[0],
          status: "ANSWERED",
          coverageAnswerText: "旅行者乘着纸船来到小岛。",
        },
      ],
      lastUpdatedTurnId: 2,
    }),
  });

  assert.match(result, /"coverageArea":"ACTION_AND_CAUSALITY"/);
  assert.match(result, /"coveredAreas":\["ACTION_AND_CAUSALITY"\]/);
  assert.match(
    result,
    /"missingAreas":\["CHARACTER_AND_MOTIVATION","RELATION_AND_CHANGE"\]/,
  );
});

test("第二层优先扩展具体回答，再对不知道的 hook 提供一次轻量支架", () => {
  const result = prompt({
    hookProgress: progress({
      phase: "EXPANSION",
      activeHookId: null,
      hooks: [
        {
          ...progress().hooks[0],
          status: "ANSWERED",
          coverageAnswerText: "旅行者乘着一艘纸船来到小岛。",
        },
        {
          ...progress().hooks[0],
          id: "hook-2",
          focus: "小岛移动的原因",
          status: "UNCERTAIN",
        },
      ],
      nextHookId: 3,
      lastUpdatedTurnId: 2,
    }),
  });

  assert.match(result, /mode=EXPAND_ANSWERED/);
  assert.match(result, /内容具体的 ANSWERED hook 优先于 UNCERTAIN/);
  assert.match(result, /mode=REVISIT_UNCERTAIN/);
  assert.match(result, /只提供一次轻量支架/);
  assert.match(result, /不得使用 ASK_NEW_HOOK/);
});

test("第二层每个 hook 只问一次，不会形成 A3", () => {
  const result = prompt({
    hookProgress: progress({
      phase: "EXPANSION",
      activeHookId: null,
      hooks: [
        {
          ...progress().hooks[0],
          status: "COMPLETE",
          expansionKind: "CREATIVE",
          expansionQuestion: "到了小岛以后，纸船发生了什么变化？",
        },
      ],
      lastUpdatedTurnId: 2,
    }),
  });

  assert.match(result, /第二层每个 hook 暂时只问一次/);
  assert.match(result, /不得再次选择 COMPLETE、CLOSED/);
  assert.match(result, /禁止形成 A3/);
});

test("第二层答案必须能直接进入最终故事或视频画面", () => {
  const result = prompt({
    hookProgress: progress({
      phase: "EXPANSION",
      activeHookId: null,
      hooks: [
        {
          ...progress().hooks[0],
          status: "ANSWERED",
          coverageAnswerText: "旅行者乘着一艘纸船来到小岛。",
        },
      ],
      lastUpdatedTurnId: 2,
    }),
  });

  assert.match(result, /直接用于最后的故事整理或视频画面/);
  assert.match(result, /直接延伸该 hook 的 coverageQuestion 和 coverageAnswerText/);
  assert.match(result, /回答应当能直接接在当前故事中/);
  assert.match(result, /不改变儿童已经建立的核心情节/);
});

test("第二层不凭空制造冲突、人物或假设支线", () => {
  const result = prompt({
    hookProgress: progress({
      phase: "EXPANSION",
      activeHookId: null,
      hooks: [
        {
          ...progress().hooks[0],
          status: "ANSWERED",
          coverageAnswerText: "旅行者乘着一艘纸船来到小岛。",
        },
      ],
      lastUpdatedTurnId: 2,
    }),
  });

  assert.match(result, /不得凭空增加儿童没有提到的冲突、危险、任务、新人物或世界规则/);
  assert.match(result, /不得用“如果有一天……”/);
  assert.match(result, /开启另一条假设支线.*不合格/);
});

test("第二层只补过程、反应、关系瞬间或场景细节", () => {
  const result = prompt({
    hookProgress: progress({
      phase: "EXPANSION",
      activeHookId: null,
      hooks: [
        {
          ...progress().hooks[0],
          status: "ANSWERED",
          coverageAnswerText: "旅行者乘着一艘纸船来到小岛。",
        },
      ],
      lastUpdatedTurnId: 2,
    }),
  });

  assert.match(result, /事情发生的具体过程/);
  assert.match(result, /人物当时的反应或感受/);
  assert.match(result, /关系形成或变化的具体瞬间/);
  assert.match(result, /能够呈现在画面中的场景细节/);
});

test("不知道的 hook 只得到紧贴原问题且不进入儿童事实的支架", () => {
  const result = prompt({
    hookProgress: progress({
      phase: "EXPANSION",
      activeHookId: null,
      hooks: [
        {
          ...progress().hooks[0],
          status: "UNCERTAIN",
        },
      ],
      lastUpdatedTurnId: 2,
    }),
  });

  assert.match(result, /只提供一次轻量支架/);
  assert.match(result, /只围绕第一层原问题/);
  assert.match(result, /最多两个紧贴原问题的简单可能性/);
  assert.match(result, /不能把建议写成儿童事实/);
});

test("Prompt 不使用固定问题数量或固定清单", () => {
  const result = prompt();
  assert.match(result, /不得使用固定清单或固定问题数量/);
  assert.doesNotMatch(result, /最多问[三四五六七八九十]个问题/);
});

test("Prompt 要求四个顶层字段且不再让模型自评质量布尔值", () => {
  const result = prompt();
  assert.match(result, /顶层必须且只能有以下四个字段/);
  assert.match(result, /"previousHookOutcome"/);
  assert.match(result, /"nextMove"/);
  assert.match(result, /"hookSelection"/);
  assert.match(result, /"reply"/);
  assert.doesNotMatch(result, /"grounded":true/);
  assert.doesNotMatch(result, /"notRepeated":true/);
});

test("每轮只能问一个问题且禁止抽象类别菜单", () => {
  const result = prompt();
  assert.match(result, /最多问一个问题/);
  assert.match(result, /不得让儿童选择脱离故事的抽象类别/);
  assert.doesNotMatch(result, /外形或本领/);
});

test("AI 提议在儿童采纳前不会成为儿童事实", () => {
  const result = prompt();
  assert.match(result, /儿童没有明确采纳前.*不能写成儿童事实/);
});

test("停止和收束均禁止继续提问", () => {
  const result = prompt();
  assert.match(result, /previousHookOutcome=STOP、nextMove=STOP/);
  assert.match(result, /WRAP_UP 或 STOP：hookSelection 必须是 null/);
  assert.match(result, /收束语不带问号/);
});

test("Prompt 不写死此前人工体验中的作品词汇", () => {
  const result = prompt();
  for (const word of ["小狗", "蓝色", "黄色", "森林"]) {
    assert.doesNotMatch(result, new RegExp(word));
  }
});

test("生成 Prompt 不会修改传入的 hook state", () => {
  const hookProgress = progress();
  const before = structuredClone(hookProgress);
  buildHookAwareSystemPrompt({
    scenario,
    hookProgress,
    fastAcknowledgement: "收到。",
    explicitStop: false,
  });
  assert.deepEqual(hookProgress, before);
});

test("模型请求保持单次非流式 JSON 请求并关闭 thinking", () => {
  const request = buildHookAwareModelRequest({
    model: "test-model",
    systemPrompt: prompt(),
    history: [
      {
        role: "assistant",
        content: "之前的问题",
      },
    ],
    childText: "儿童本轮回答",
  });

  assert.equal(request.model, "test-model");
  assert.equal(request.stream, false);
  assert.deepEqual(request.response_format, { type: "json_object" });
  assert.deepEqual(request.thinking, { type: "disabled" });
  assert.ok(request.max_completion_tokens <= 360);
  assert.equal(
    request.messages.filter((message) => message.role === "user").length,
    1,
  );
});
