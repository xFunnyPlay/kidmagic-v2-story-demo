import assert from "node:assert/strict";
import test from "node:test";

import {
  buildGuideTiming,
  countRequestInputChars,
} from "../src/lib/guide-timing.ts";
import {
  buildV01ModelRequest,
  buildV01SystemPrompt,
  getModelMessageContent,
  INITIAL_V01_STATE,
  mergeMemoryUpdate,
  normalizeV01State,
  parseModelTurn,
} from "../src/lib/v01.ts";
const action = "ACKNOWLEDGE_AND_WAIT";
const validModelTurn = {
  turnAnalysis: {
    isCorrection: false,
    needsClarification: false,
    stopOrRefusal: false,
    expressionClear: true,
    isStuck: false,
    anchor: "主体",
  },
  proposedDecision: {
    primaryGoal: "COMMUNICATION",
    selectedMove: action,
    creativeDimension: null,
    reason: "儿童正在自然表达",
  },
  reply: "我在听。",
  memoryUpdate: {
    factsToAdd: ["作品有一个屋顶"],
    factIdsToRemove: [],
    eventsToAdd: [],
  },
  shouldFinish: false,
};

test("guide timing metrics are non-negative and total covers model latency", () => {
  const timing = buildGuideTiming({
    requestReceivedAt: 100,
    modelRequestStartedAt: 125,
    modelResponseReceivedAt: 245,
    responsePreparedAt: 270,
    historyMessageCount: 4,
    requestInputChars: 320,
    modelContentLength: 180,
  });
  for (const value of Object.values(timing)) {
    assert.equal(typeof value, "number");
    assert.ok(value >= 0);
  }
  assert.ok(timing.totalLatencyMs >= timing.modelLatencyMs);
  assert.equal(timing.modelLatencyMs, 120);
  assert.equal(timing.localProcessingLatencyMs, 25);
});

test("request character counting uses only message content lengths", () => {
  const count = countRequestInputChars([
    { role: "system", content: "12345" },
    { role: "user", content: "测试" },
    { role: "assistant", content: [{ type: "text", text: "abc" }] },
  ]);
  assert.equal(count, 10);
});

test("timing debug metrics contain no request content or secret fields", () => {
  const timing = buildGuideTiming({
    requestReceivedAt: 0,
    modelRequestStartedAt: 1,
    modelResponseReceivedAt: 2,
    responsePreparedAt: 3,
    historyMessageCount: 0,
    requestInputChars: 999,
    modelContentLength: 88,
  });
  assert.deepEqual(Object.keys(timing).sort(), [
    "historyMessageCount",
    "localProcessingLatencyMs",
    "modelContentLength",
    "modelLatencyMs",
    "requestInputChars",
    "totalLatencyMs",
  ]);
  const serialized = JSON.stringify(timing);
  for (const forbidden of [
    "apiKey",
    "Authorization",
    "headers",
    "system prompt",
    "reasoning_content",
  ]) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

test("new facts receive stable server-generated IDs", () => {
  const result = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    { factsToAdd: ["主体具有功能A"], factIdsToRemove: [], eventsToAdd: [] },
    action,
    1,
  );
  assert.deepEqual(result.state.activeFacts, [
    { id: "fact-1", text: "主体具有功能A" },
  ]);
  assert.equal(result.state.nextFactId, 2);
});

test("adds multiple atomic facts in one turn", () => {
  const result = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    {
      factsToAdd: ["作品主体是某物", "主体位于地点A"],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
    action,
    1,
  );
  assert.deepEqual(result.state.activeFacts, [
    { id: "fact-1", text: "作品主体是某物" },
    { id: "fact-2", text: "主体位于地点A" },
  ]);
});

test("removes a specified fact by ID before adding its correction", () => {
  const previous = {
    ...INITIAL_V01_STATE,
    activeFacts: [
      { id: "fact-1", text: "外壳是圆形的" },
      { id: "fact-2", text: "作品放在窗边" },
    ],
    lastCompletedTurnId: 1,
    nextFactId: 3,
  };
  const result = mergeMemoryUpdate(
    previous,
    {
      factsToAdd: ["外壳是方形的"],
      factIdsToRemove: ["fact-1"],
      eventsToAdd: [],
    },
    "REVISE",
    2,
  );
  assert.deepEqual(result.state.activeFacts, [
    { id: "fact-2", text: "作品放在窗边" },
    { id: "fact-3", text: "外壳是方形的" },
  ]);
});

test("removing one attribute fact does not remove a location fact", () => {
  const previous = {
    ...INITIAL_V01_STATE,
    activeFacts: [
      { id: "fact-4", text: "表面是光滑的" },
      { id: "fact-5", text: "作品放在书架上" },
    ],
    nextFactId: 6,
  };
  const result = mergeMemoryUpdate(
    previous,
    {
      factsToAdd: ["表面是粗糙的"],
      factIdsToRemove: ["fact-4"],
      eventsToAdd: [],
    },
    "REVISE",
    1,
  );
  assert.deepEqual(result.state.activeFacts, [
    { id: "fact-5", text: "作品放在书架上" },
    { id: "fact-6", text: "表面是粗糙的" },
  ]);
});

test("unknown and invalid fact IDs are ignored safely", () => {
  const previous = {
    ...INITIAL_V01_STATE,
    activeFacts: [{ id: "fact-1", text: "有一扇门" }],
    nextFactId: 2,
  };
  const result = mergeMemoryUpdate(
    previous,
    {
      factsToAdd: [],
      factIdsToRemove: ["fact-99", "not-an-id"],
      eventsToAdd: [],
    },
    action,
    1,
  );
  assert.deepEqual(result.state.activeFacts, previous.activeFacts);
});

test("deduplicates new facts by normalized text", () => {
  const result = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    {
      factsToAdd: ["有一扇门", "  有一扇门  ", "\t有一扇门\n"],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
    action,
    1,
  );
  assert.deepEqual(result.state.activeFacts, [{ id: "fact-1", text: "有一扇门" }]);
  assert.equal(result.state.nextFactId, 2);
});

test("nextFactId remains monotonic across deletion and legacy missing counters", () => {
  const previousWithoutCounter = {
    activeFacts: [
      { id: "fact-2", text: "主体类型是A" },
      { id: "fact-7", text: "主体位于地点B" },
    ],
    activeEvents: [],
    lastAction: action,
    lastCompletedTurnId: 1,
  };
  const result = mergeMemoryUpdate(
    previousWithoutCounter,
    {
      factsToAdd: ["主体具有属性B"],
      factIdsToRemove: ["fact-7"],
      eventsToAdd: [],
    },
    action,
    2,
  );
  assert.deepEqual(result.state.activeFacts.at(-1), {
    id: "fact-8",
    text: "主体具有属性B",
  });
  assert.equal(result.state.nextFactId, 9);
});

test("legacy string facts receive unique IDs", () => {
  const normalized = normalizeV01State({
    activeFacts: ["主体类型是A", "主体位于地点A"],
    activeEvents: [],
    lastAction: null,
    lastCompletedTurnId: 0,
  });
  assert.deepEqual(normalized.activeFacts, [
    { id: "fact-1", text: "主体类型是A" },
    { id: "fact-2", text: "主体位于地点A" },
  ]);
  assert.equal(normalized.nextFactId, 3);
});

test("duplicate fact IDs are reassigned without dropping facts", () => {
  const normalized = normalizeV01State({
    activeFacts: [
      { id: "fact-3", text: "主体类型是A" },
      { id: "fact-3", text: "主体位于地点A" },
    ],
    activeEvents: [],
    lastAction: null,
    lastCompletedTurnId: 0,
    nextFactId: 1,
  });
  assert.deepEqual(normalized.activeFacts, [
    { id: "fact-3", text: "主体类型是A" },
    { id: "fact-4", text: "主体位于地点A" },
  ]);
  assert.equal(normalized.nextFactId, 5);
});

test("missing empty and invalid fact IDs are reassigned", () => {
  const normalized = normalizeV01State({
    activeFacts: [
      { text: "作品有一扇窗" },
      { id: "", text: "窗户是圆形的" },
      { id: "invalid", text: "窗户在屋顶上" },
    ],
    activeEvents: [],
    lastAction: null,
    lastCompletedTurnId: 0,
    nextFactId: 2,
  });
  assert.deepEqual(normalized.activeFacts, [
    { id: "fact-2", text: "作品有一扇窗" },
    { id: "fact-3", text: "窗户是圆形的" },
    { id: "fact-4", text: "窗户在屋顶上" },
  ]);
  assert.equal(normalized.nextFactId, 5);
});

test("normalization advances nextFactId beyond every existing ID", () => {
  const normalized = normalizeV01State({
    activeFacts: [
      { id: "fact-8", text: "主体类型是A" },
      { id: null, text: "主体具有属性A" },
    ],
    activeEvents: [],
    lastAction: null,
    lastCompletedTurnId: 0,
    nextFactId: 2,
  });
  assert.deepEqual(normalized.activeFacts.at(-1), {
    id: "fact-9",
    text: "主体具有属性A",
  });
  assert.equal(normalized.nextFactId, 10);
});

test("normalization deduplicates facts by normalized text", () => {
  const normalized = normalizeV01State({
    activeFacts: [
      { id: "fact-2", text: "作品有两扇门" },
      { id: "fact-5", text: "  作品有两扇门  " },
    ],
    activeEvents: [],
    lastAction: null,
    lastCompletedTurnId: 0,
    nextFactId: 6,
  });
  assert.deepEqual(normalized.activeFacts, [
    { id: "fact-2", text: "作品有两扇门" },
  ]);
  assert.equal(normalized.nextFactId, 6);
});

test("adds and deduplicates events", () => {
  const result = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    { factsToAdd: [], factIdsToRemove: [], eventsToAdd: ["出发", "出发"] },
    "ELABORATE",
    1,
  );
  assert.deepEqual(result.state.activeEvents, ["出发"]);
});

test("stale turns cannot overwrite newer state", () => {
  const previous = {
    activeFacts: [{ id: "fact-1", text: "已确认" }],
    activeEvents: ["已发生"],
    lastAction: action,
    lastCompletedTurnId: 4,
    nextFactId: 2,
  };
  const result = mergeMemoryUpdate(
    previous,
    { factsToAdd: ["不应加入"], factIdsToRemove: ["fact-1"], eventsToAdd: [] },
    "CLOSE",
    3,
  );
  assert.equal(result.applied, false);
  assert.deepEqual(result.state, normalizeV01State(previous));
});

test("invalid model JSON is rejected and old state remains detachable", () => {
  const previous = {
    activeFacts: [{ id: "fact-1", text: "已有事实" }],
    activeEvents: [],
    lastAction: action,
    lastCompletedTurnId: 2,
    nextFactId: 2,
  };
  assert.equal(parseModelTurn("not-json").status, "parse_error");
  assert.deepEqual(normalizeV01State(previous), {
    ...previous,
    lastGoal: null,
    lastMove: action,
    consecutiveQuestionTurns: 0,
    creativeCooldownTurnsRemaining: 0,
    stuckStreak: 0,
    lastCreativeDimension: null,
    exploredCreativeDimensions: [],
  });
});

test("parses the single-call model schema defensively", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    reply: "我在听。",
    memoryUpdate: {
      factsToAdd: ["新信息", "新信息"],
      factIdsToRemove: ["fact-2", "bad-id"],
      eventsToAdd: [],
    },
    shouldFinish: false,
  }));
  assert.equal(result.status, "ok");
  assert.equal(result.source, "direct_json");
  assert.equal(result.factsNormalization, "none");
  assert.equal(result.parsed?.reply, "我在听。");
  assert.deepEqual(result.parsed?.memoryUpdate.factsToAdd, ["新信息"]);
  assert.deepEqual(result.parsed?.memoryUpdate.factIdsToRemove, ["fact-2"]);
  assert.equal(
    result.parsed?.proposedDecision.selectedMove,
    "ACKNOWLEDGE_AND_WAIT",
  );
  assert.equal(result.parsed?.proposedDecision.creativeDimension, null);
  assert.equal(result.parsed?.turnAnalysis.isStuck, false);
});

test("parses creative dimension and stuck signal", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    turnAnalysis: {
      ...validModelTurn.turnAnalysis,
      isStuck: true,
    },
    proposedDecision: {
      primaryGoal: "COMMUNICATION",
      selectedMove: "SCAFFOLD",
      creativeDimension: null,
      reason: "儿童暂时卡住",
    },
  }));
  assert.equal(result.status, "ok");
  assert.equal(result.parsed?.turnAnalysis.isStuck, true);
  assert.equal(result.parsed?.proposedDecision.selectedMove, "SCAFFOLD");
});

test("invalid creative dimension or stuck type returns schema_error", () => {
  const invalidDimension = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    proposedDecision: {
      ...validModelTurn.proposedDecision,
      creativeDimension: "COLOR",
    },
  }));
  assert.equal(invalidDimension.status, "schema_error");

  const invalidStuck = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    turnAnalysis: {
      ...validModelTurn.turnAnalysis,
      isStuck: "false",
    },
  }));
  assert.equal(invalidStuck.status, "schema_error");
});

test("missing turnAnalysis or proposedDecision returns schema_error", () => {
  for (const missingField of ["turnAnalysis", "proposedDecision"]) {
    const modelTurn = { ...validModelTurn };
    delete modelTurn[missingField];
    assert.equal(
      parseModelTurn(JSON.stringify(modelTurn)).status,
      "schema_error",
      missingField,
    );
  }
});

test("the legacy action-only model schema is no longer accepted", () => {
  const result = parseModelTurn(JSON.stringify({
    reply: "我在听。",
    action: "ACKNOWLEDGE_AND_WAIT",
    memoryUpdate: validModelTurn.memoryUpdate,
    shouldFinish: false,
  }));
  assert.equal(result.status, "schema_error");
});

test("normalizes factsToAdd objects by extracting text", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    memoryUpdate: {
      factsToAdd: [{ text: "作品主体是某物" }],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.status, "ok");
  assert.equal(result.factsNormalization, "object_text_to_string");
  assert.deepEqual(result.parsed?.memoryUpdate.factsToAdd, ["作品主体是某物"]);
});

test("ignores model-provided fact IDs and keeps only text", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    memoryUpdate: {
      factsToAdd: [{ id: 91, text: "主体具有某属性", extra: "ignored" }],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.status, "ok");
  assert.deepEqual(result.parsed?.memoryUpdate.factsToAdd, ["主体具有某属性"]);
  assert.equal(typeof result.parsed.memoryUpdate.factsToAdd[0], "string");
});

test("server assigns fact-N after model object IDs are discarded", () => {
  const parsed = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    memoryUpdate: {
      factsToAdd: [{ id: 91, text: "作品主体是某物" }],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
  }));
  assert.equal(parsed.status, "ok");
  const merged = mergeMemoryUpdate(
    INITIAL_V01_STATE,
    parsed.parsed.memoryUpdate,
    parsed.parsed.proposedDecision.selectedMove,
    1,
  );
  assert.deepEqual(merged.state.activeFacts, [
    { id: "fact-1", text: "作品主体是某物" },
  ]);
  assert.equal(merged.state.nextFactId, 2);
});

test("mixed strings and valid fact objects normalize successfully", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    memoryUpdate: {
      factsToAdd: [
        "作品主体是某物",
        { id: "model-id", text: "主体位于某处" },
      ],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.status, "ok");
  assert.equal(result.factsNormalization, "object_text_to_string");
  assert.deepEqual(result.parsed?.memoryUpdate.factsToAdd, [
    "作品主体是某物",
    "主体位于某处",
  ]);
});

test("fact objects without text return schema_error", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    memoryUpdate: {
      factsToAdd: [{ id: 1 }],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.status, "schema_error");
  assert.equal(result.receivedMemoryUpdate, null);
});

test("fact objects with non-string text return schema_error", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    memoryUpdate: {
      factsToAdd: [{ id: 1, text: 42 }],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.status, "schema_error");
  assert.equal(result.receivedMemoryUpdate, null);
});

test("parses JSON inside a json code fence", () => {
  const result = parseModelTurn(
    `\`\`\`json\n${JSON.stringify(validModelTurn)}\n\`\`\``,
  );
  assert.equal(result.status, "ok");
  assert.equal(result.source, "fenced_json");
});

test("parses JSON inside a plain code fence", () => {
  const result = parseModelTurn(
    `\`\`\`\n${JSON.stringify(validModelTurn)}\n\`\`\``,
  );
  assert.equal(result.status, "ok");
  assert.equal(result.source, "fenced_json");
});

test("extracts the first balanced JSON object from brief surrounding text", () => {
  const result = parseModelTurn(
    `这是结果：\n${JSON.stringify(validModelTurn)}\n以上。`,
  );
  assert.equal(result.status, "ok");
  assert.equal(result.source, "extracted_json");
});

test("plain natural language returns parse_error", () => {
  const result = parseModelTurn("我在听，你可以继续说。");
  assert.equal(result.status, "parse_error");
  assert.equal(result.source, "none");
});

test("an incomplete JSON object returns parse_error", () => {
  const result = parseModelTurn('说明：{"reply":"我在听。"');
  assert.equal(result.status, "parse_error");
  assert.equal(result.source, "none");
});

test("empty content returns parse_error", () => {
  const result = parseModelTurn("   ");
  assert.equal(result.status, "parse_error");
  assert.equal(result.source, "none");
});

test("reasoning_content is ignored when final content is valid", () => {
  const content = getModelMessageContent({
    reasoning_content: "这段内容不是最终 JSON。",
    content: JSON.stringify(validModelTurn),
  });
  const result = parseModelTurn(content);
  assert.equal(result.status, "ok");
  assert.equal(result.source, "direct_json");
});

test("only message.content is selected for parsing", () => {
  assert.equal(
    getModelMessageContent({
      reasoning_content: JSON.stringify(validModelTurn),
      content: null,
    }),
    "",
  );
});

test("the single model request explicitly disables thinking", () => {
  const request = buildV01ModelRequest("model-id", []);
  assert.deepEqual(request.thinking, { type: "disabled" });
  assert.equal(request.stream, false);
});

test("missing memoryUpdate returns schema_error", () => {
  const withoutMemoryUpdate = { ...validModelTurn };
  delete withoutMemoryUpdate.memoryUpdate;
  const result = parseModelTurn(JSON.stringify(withoutMemoryUpdate));
  assert.equal(result.status, "schema_error");
});

test("missing required memoryUpdate arrays return schema_error", () => {
  for (const missingField of [
    "factsToAdd",
    "factIdsToRemove",
    "eventsToAdd",
  ]) {
    const memoryUpdate = {
      factsToAdd: [],
      factIdsToRemove: [],
      eventsToAdd: [],
    };
    delete memoryUpdate[missingField];
    const result = parseModelTurn(JSON.stringify({
      ...validModelTurn,
      memoryUpdate,
    }));
    assert.equal(result.status, "schema_error", missingField);
  }
});

test("wrong required field types return schema_error", () => {
  const result = parseModelTurn(JSON.stringify({
    ...validModelTurn,
    memoryUpdate: {
      factsToAdd: [3],
      factIdsToRemove: [],
      eventsToAdd: [],
    },
  }));
  assert.equal(result.status, "schema_error");
});

test("prompt requires atomic facts and ID-based corrections without hard-coded content", () => {
  const state = {
    ...INITIAL_V01_STATE,
    activeFacts: [{ id: "fact-4", text: "主体具有属性A" }],
    nextFactId: 5,
  };
  const prompt = buildV01SystemPrompt(state);
  assert.match(prompt, /原子事实/);
  assert.match(prompt, /factIdsToRemove/);
  assert.match(prompt, /"id":"fact-4"/);
  assert.match(prompt, /必须把对应信息写入 factsToAdd 或 eventsToAdd/);
  assert.match(prompt, /isCorrection 必须为 true/);
  assert.match(prompt, /selectedMove 必须是 REVISE/);
  assert.match(prompt, /factsToAdd 必须是 JSON 字符串数组/);
  assert.match(prompt, /不得为新增事实生成 id/);
  assert.match(prompt, /新增事实 id 仅由服务端生成/);
  assert.match(prompt, /"factsToAdd":\["作品主体是某物","主体具有某属性"\]/);
  assert.match(prompt, /每轮只能有一个 primaryGoal 和一个 selectedMove/);
  assert.match(prompt, /有锚点、有推进、有时机/);
  assert.match(prompt, /无意义追问/);
  assert.match(prompt, /系统回复里提出的创意不得自动写入儿童事实/);
  assert.match(prompt, /模型不要输出 questionBudget/);
  assert.doesNotMatch(prompt, /"action"/);
  assert.doesNotMatch(prompt, /factsToRemove/);
});
