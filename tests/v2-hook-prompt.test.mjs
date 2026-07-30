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

test("第一阶段明确禁止提前进入 Expansion", () => {
  const result = prompt();
  assert.match(result, /只执行第一层 COVERAGE/);
  assert.match(result, /不得输出 ASK_EXPANSION/);
  assert.match(result, /ASK_EXPANSION 是后续阶段保留动作/);
  assert.match(result, /"mode":"NEW_COVERAGE"/);
  assert.doesNotMatch(result, /"mode":"REVISIT_UNCERTAIN"/);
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
