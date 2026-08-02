import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildCompactStoryMapPlannerPrompt,
  buildStoryMapPlannerModelRequest,
  buildStoryMapPlannerPrompt,
  parseStoryMapPlannerOutput,
} from "../src/lib/story-map-planner.ts";
import {
  INITIAL_STORY_MAP_STATE,
  applyStoryMapAnalysis,
  assessStoryMap,
} from "../src/lib/story-map.ts";

const fixtureUrl = new URL(
  "./fixtures/story_map_planner_cases.json",
  import.meta.url,
);
const cases = JSON.parse(readFileSync(fixtureUrl, "utf8"));

for (const fixture of cases) {
  test(`purpose: fixture ${fixture.id} — ${fixture.purpose}`, () => {
    const parsed = parseStoryMapPlannerOutput(
      JSON.stringify(fixture.plannerOutput),
      {
        childText: fixture.childText,
        systemContext: fixture.systemContext,
      },
    );
    assert.equal(parsed.status, "ok");

    const applied = applyStoryMapAnalysis(
      INITIAL_STORY_MAP_STATE,
      parsed.proposal,
      1,
    );
    assert.equal(applied.applied, true);
    assert.equal(
      applied.addedItemIds.length,
      fixture.expected.addedItemCount,
    );
    assert.equal(
      applied.ignoredProposalCount,
      fixture.expected.ignoredProposalCount,
    );

    const assessment = assessStoryMap(applied.state);
    assert.equal(assessment.shouldContinue, fixture.expected.shouldContinue);
    assert.equal(
      assessment.nextItem?.need ?? null,
      fixture.expected.nextNeed,
    );
    assert.equal(
      applied.state.items.filter(
        (item) => item.status === "KNOWN" && item.source === "SYSTEM_CONTEXT",
      ).length,
      fixture.expected.systemKnownCount,
    );
    assert.equal(
      applied.state.items.filter(
        (item) => item.status === "KNOWN" && item.source === "CHILD_DIRECT",
      ).length,
      fixture.expected.childKnownCount,
    );
  });
}

test("purpose: malformed planner text is a parse error, not an empty successful plan", () => {
  const result = parseStoryMapPlannerOutput("这里没有 JSON", {
    childText: "我讲了一个故事。",
  });

  assert.equal(result.status, "parse_error");
  assert.equal(result.proposal, null);
  assert.deepEqual(result.issues, ["invalid_json"]);
});

test("purpose: missing required arrays is a schema error", () => {
  const result = parseStoryMapPlannerOutput(
    JSON.stringify({ known: [] }),
    { childText: "我讲了一个故事。" },
  );

  assert.equal(result.status, "schema_error");
  assert.equal(result.proposal, null);
  assert.match(result.issues.join(","), /missing_must_be_array/);
});

test("purpose: predicted answers and other undeclared fields are rejected", () => {
  const result = parseStoryMapPlannerOutput(
    JSON.stringify({
      known: [],
      missing: [
        {
          kind: "MOTIVATION",
          importance: "CORE",
          purpose: "CHARACTER_DEPTH",
          source: "CHILD_DIRECT",
          anchorQuote: "戴着面具",
          need: "角色戴面具的原因",
          directlyUsable: true,
          predictedAnswer: "因为角色害羞",
        },
      ],
    }),
    { childText: "有一个戴着面具的角色。" },
  );

  assert.equal(result.status, "schema_error");
  assert.deepEqual(result.issues, ["invalid_missing_item:0"]);
});

test("purpose: known information requires a direct evidence field", () => {
  const result = parseStoryMapPlannerOutput(
    JSON.stringify({
      known: [
        {
          kind: "CHARACTER",
          importance: "CORE",
          purpose: "STORY_CLARITY",
          source: "CHILD_DIRECT",
          anchorQuote: "一位新角色",
          need: "主要角色",
          directlyUsable: true,
        },
      ],
      missing: [],
    }),
    { childText: "故事里有一位新角色。" },
  );

  assert.equal(result.status, "schema_error");
  assert.deepEqual(result.issues, ["invalid_known_item:0"]);
});

test("purpose: prompt treats each supplied background as data instead of a permanent story", () => {
  const prompt = buildStoryMapPlannerPrompt({
    systemContext: "背景甲中有一座移动的城市。",
    childText: "角色乙在城市里寻找丢失的声音。",
  });

  assert.match(prompt, /背景甲中有一座移动的城市/);
  assert.match(prompt, /角色乙在城市里寻找丢失的声音/);
  assert.match(prompt, /SYSTEM_CONTEXT 只代表系统给定背景/);
  assert.match(prompt, /CHILD_DIRECT 才代表儿童已经表达的内容/);
  assert.doesNotMatch(prompt, /亮亮|月球|蒙面大侠|小狗|蓝色|黄色|森林/);
});

test("purpose: prompt asks for useful gaps without fixed counts or prewritten answers", () => {
  const prompt = buildStoryMapPlannerPrompt({
    childText: "角色甲完成了一件事。",
  });

  assert.match(prompt, /不使用固定清单，也不凑固定数量/);
  assert.match(prompt, /故事已经完整时可以返回空 missing/);
  assert.match(prompt, /不得提供 predictedAnswer、suggestedAnswer、选项或假定答案/);
  assert.match(prompt, /答案能够直接进入最终故事文本或视频画面/);
});

test("purpose: prompt prioritizes explaining an existing salient anchor over requesting generic new traits", () => {
  const prompt = buildStoryMapPlannerPrompt({
    childText: "角色甲带着一个特别物件来到新地点。",
  });

  assert.match(prompt, /使用 ANCHOR_EXPLANATION/);
  assert.match(prompt, /解释已经存在的具体锚点/);
  assert.match(prompt, /优先于把一个已经能够理解的事件继续问得更具体/);
  assert.match(prompt, /不得生成“还有什么特点”/);
  assert.match(prompt, /不得把外形、能力、性格等多个类别合并成一项/);
  assert.match(prompt, /不能为了让某项优先而滥用 CORE/);
});

test("purpose: prompt treats a stable child-given character label as sufficient identity", () => {
  const prompt = buildStoryMapPlannerPrompt({
    childText: "角色甲遇到了一位被称作守门人的角色。",
  });

  assert.match(prompt, /稳定的姓名、称呼、角色名或描述性称号/);
  assert.match(prompt, /不得再生成询问其“真实身份”或“真正名字”的 missing/);
  assert.match(prompt, /只有儿童明确说身份未知、被隐藏/);
  assert.match(prompt, /已经回答的内容不得换一种说法再次追问/);
  assert.doesNotMatch(prompt, /亮亮|月球|蒙面大侠|小狗|蓝色|黄色|森林/);
});

test("purpose: planner keeps only one explanation direction for the same concrete anchor", () => {
  const prompt = buildStoryMapPlannerPrompt({
    childText: "角色甲带着一个显眼物件出发了。",
  });

  assert.match(prompt, /各项必须相互独立/);
  assert.match(prompt, /原因、意义、作用、形成原因或背后故事/);
  assert.match(prompt, /只保留其中最能直接补进故事的一项/);
  assert.match(prompt, /不得把“从哪里来”和“为什么来”/);
  assert.match(prompt, /把“原因”和“意义或作用”/);
});

test("purpose: a compound model need is narrowed to its first atomic information goal", () => {
  const parsed = parseStoryMapPlannerOutput(
    JSON.stringify({
      known: [],
      missing: [
        {
          kind: "CHARACTER",
          importance: "HELPFUL",
          purpose: "CHARACTER_DEPTH",
          source: "CHILD_DIRECT",
          anchorQuote: "角色戴着面具",
          need: "角色为什么戴着面具，面具对他有什么特殊意义或作用",
          directlyUsable: true,
        },
      ],
    }),
    { childText: "角色戴着面具出发了。" },
  );

  assert.equal(parsed.status, "ok");
  assert.equal(parsed.proposal.missing[0].need, "角色为什么戴着面具");
});

test("purpose: live evaluator request is one non-streaming JSON call with thinking disabled", () => {
  const request = buildStoryMapPlannerModelRequest({
    model: "test-model",
    systemContext: "可替换背景。",
    childText: "儿童讲出的故事。",
  });

  assert.equal(request.model, "test-model");
  assert.equal(request.messages.length, 1);
  assert.equal(request.response_format.type, "json_object");
  assert.equal(request.thinking.type, "disabled");
  assert.equal(request.stream, false);
  assert.equal(request.temperature, 0.1);
  assert.equal(request.max_completion_tokens, 900);
  assert.match(request.messages[0].content, /known 必须返回空数组/);
  assert.match(request.messages[0].content, /missing 最多返回 5 项/);
});

test("purpose: compact mode caps one planner response without imposing a dialogue turn limit", () => {
  const prompt = buildCompactStoryMapPlannerPrompt({
    childText: "儿童讲出了一个可以继续发展的故事。",
  });

  assert.match(prompt, /只限制本次模型输出/);
  assert.match(prompt, /不限制以后.*增加有依据的新分支/);
  assert.doesNotMatch(prompt, /最多提问 5 次|五轮后停止/);
});

test("purpose: incremental planning sees existing needs and adds at most two grounded branches", () => {
  const prompt = buildCompactStoryMapPlannerPrompt({
    childText: "角色发现一封信，然后决定去山顶寻找写信的人。",
    childContext:
      "角色先离开了家。角色发现一封信，然后决定去山顶寻找写信的人。",
    existingNeeds: ["角色出发的原因", "信里写了什么"],
    existingItems: [
      {
        id: "item-1",
        anchorQuote: "离开了家",
        need: "角色出发的原因",
        status: "MISSING",
      },
    ],
    incremental: true,
  });

  assert.match(prompt, /当前 Story Map 已有目标/);
  assert.match(prompt, /角色出发的原因/);
  assert.match(prompt, /不得重复已有目标/);
  assert.match(prompt, /只能返回下方已有 item 的准确 itemId/);
  assert.match(prompt, /累计儿童表达/);
  assert.match(prompt, /item-1/);
  assert.match(prompt, /missing 最多返回 2 项/);
  assert.match(prompt, /没有带来新的故事分支，必须返回空 missing/);
});

test("purpose: incremental output strictly parses resolved IDs and child evidence", () => {
  const parsed = parseStoryMapPlannerOutput(
    JSON.stringify({
      resolved: [
        { itemId: "item-3", evidenceQuote: "因为他想找到朋友" },
      ],
      known: [],
      missing: [],
    }),
    {
      childText: "因为他想找到朋友。",
      childContext: "角色离开了家。因为他想找到朋友。",
      incremental: true,
    },
  );

  assert.equal(parsed.status, "ok");
  assert.deepEqual(parsed.proposal.resolved, [
    { itemId: "item-3", evidenceQuote: "因为他想找到朋友" },
  ]);
  assert.equal(
    parsed.proposal.childContext,
    "角色离开了家。因为他想找到朋友。",
  );
});

test("purpose: incremental output cannot omit its resolved reconciliation field", () => {
  const parsed = parseStoryMapPlannerOutput(
    JSON.stringify({ known: [], missing: [] }),
    {
      childText: "一个简短回答。",
      incremental: true,
    },
  );

  assert.equal(parsed.status, "schema_error");
  assert.match(parsed.issues.join(","), /resolved_must_be_array/);
});

test("purpose: standalone live evaluator contains one model call and zero SDK retries", () => {
  const source = readFileSync(
    new URL("../scripts/evaluate-story-map-live.mjs", import.meta.url),
    "utf8",
  );

  assert.equal((source.match(/chat\.completions\.create/g) ?? []).length, 1);
  assert.match(source, /maxRetries:\s*0/);
  assert.doesNotMatch(source, /console\.(?:log|error)\([^\n]*apiKey/);
});

test("purpose: successful parsing returns detached planner data", () => {
  const raw = {
    known: [],
    missing: [
      {
        kind: "EVENT",
        importance: "CORE",
        purpose: "STORY_CONTINUITY",
        source: "CHILD_DIRECT",
        anchorQuote: "出发了",
        need: "角色出发后的关键行动",
        directlyUsable: true,
      },
    ],
  };
  const parsed = parseStoryMapPlannerOutput(JSON.stringify(raw), {
    childText: "角色出发了。",
  });
  assert.equal(parsed.status, "ok");

  raw.missing[0].need = "外部被修改";
  assert.equal(parsed.proposal.missing[0].need, "角色出发后的关键行动");
});
