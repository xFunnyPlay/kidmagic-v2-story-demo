import assert from "node:assert/strict";
import test from "node:test";

const SCENARIO = {
  id: "scenario-offline",
  background: "一座小城每天晚上都会停电。",
  creativeTask: "设计一种能帮助小城照明的作品。",
};

function modelDecision(overrides = {}) {
  const hookSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "FEATURE_REASON",
    anchor: "会发光屋子",
    focus: "屋子发光的原因",
    question: "这个屋子为什么会发光呀？",
  };
  return {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_NEW_HOOK",
    hookSelection,
    reply: hookSelection.question,
    ...overrides,
  };
}

function openAIResponse(decision) {
  return new Response(
    JSON.stringify({
      id: "completion-1",
      object: "chat.completion",
      created: 1,
      model: "test-model",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: JSON.stringify(decision),
          },
          finish_reason: "stop",
        },
      ],
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

function guideRequest() {
  return new Request("http://localhost/api/guide", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: "我做了一个会发光的屋子",
      history: [],
      scenario: SCENARIO,
      sessionId: "offline-test-session",
      turnId: 1,
      v2State: {
        lastCompletedTurnId: 0,
        meaningfulTurnCount: 0,
        stuckStreak: 0,
        usedDimensions: [],
        lastDimension: null,
        lastMove: null,
      },
      hookProgress: {
        phase: "COVERAGE",
        activeHookId: null,
        nextHookId: 1,
        lastUpdatedTurnId: 0,
        hooks: [],
      },
    }),
  });
}

test("guide route uses one model call and displays only a validated decision", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return openAIResponse(modelDecision());
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?decision-test=${Date.now()}`
    );
    const response = await POST(guideRequest());
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-type") ?? "",
      /application\/x-ndjson/,
    );

    const events = parseEvents(await response.text());
    assert.equal(events[0].type, "meta");
    assert.equal(events.at(-1).type, "done");
    assert.deepEqual(
      events
        .filter((event) => event.type === "delta")
        .map((event) => event.text),
      ["我听见你的想法了。", "这个屋子为什么会发光呀？"],
    );
    assert.equal(events.at(-1).decision.nextMove, "ASK_NEW_HOOK");
    assert.equal(events.at(-1).debug.decisionStatus, "ok");
    assert.equal(events.at(-1).debug.decisionReason, "new_hook_recorded");
    assert.equal(events.at(-1).v2State.lastCompletedTurnId, 1);
    assert.equal(events.at(-1).hookProgress.activeHookId, "hook-1");
    assert.equal(events.at(-1).hookProgress.hooks[0].status, "COVERAGE_ASKED");
    assert.ok(
      events.at(-1).debug.firstContentMs <=
        events.at(-1).debug.modelFirstContentMs,
    );

    assert.equal(requests.length, 1);
    const modelBody = JSON.parse(requests[0].init.body);
    assert.equal(modelBody.stream, false);
    assert.deepEqual(modelBody.thinking, { type: "disabled" });
    assert.deepEqual(modelBody.response_format, { type: "json_object" });
    assert.equal(modelBody.messages.at(-1).content, "我做了一个会发光的屋子");
    assert.equal(modelBody.messages.length, 2);
    assert.match(modelBody.messages[0].content, /一座小城每天晚上都会停电/);
    assert.match(modelBody.messages[0].content, /ASK_NEW_HOOK/);
    assert.match(modelBody.messages[0].content, /不得使用固定清单或固定问题数量/);
    assert.doesNotMatch(modelBody.messages[0].content, /外形或本领/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("a second turn resolves A1 and records a distinct B1", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  const nextSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "ACTION_PROCESS",
    anchor: "小城",
    focus: "屋子帮助小城的方法",
    question: "这个屋子会怎样帮助整座小城呀？",
  };
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return openAIResponse(
      modelDecision({
        previousHookOutcome: "ANSWERED",
        hookSelection: nextSelection,
        reply: nextSelection.question,
      }),
    );
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?second-turn-test=${Date.now()}`
    );
    const previousHook = {
      id: "hook-1",
      hookType: "FEATURE_REASON",
      anchor: "会发光的屋子",
      focus: "屋子发光的原因",
      coverageQuestion: "这个屋子为什么会发光呀？",
      coverageTurnId: 1,
      status: "COVERAGE_ASKED",
      expansionKind: null,
      expansionQuestion: null,
      lastUpdatedTurnId: 1,
    };
    const request = new Request("http://localhost/api/guide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "因为屋顶会收集白天的阳光",
        history: [
          { role: "user", content: "我做了一个会发光的屋子" },
          { role: "assistant", content: "这个屋子为什么会发光呀？" },
        ],
        scenario: SCENARIO,
        sessionId: "offline-test-session",
        turnId: 2,
        v2State: {
          lastCompletedTurnId: 1,
          meaningfulTurnCount: 1,
          stuckStreak: 0,
          usedDimensions: ["FUNCTION"],
          lastDimension: "FUNCTION",
          lastMove: "GUIDE",
        },
        hookProgress: {
          phase: "COVERAGE",
          activeHookId: "hook-1",
          nextHookId: 2,
          lastUpdatedTurnId: 1,
          hooks: [previousHook],
        },
      }),
    });
    const events = parseEvents(await (await POST(request)).text());
    const done = events.at(-1);

    assert.equal(requests.length, 1);
    assert.equal(done.debug.decisionStatus, "ok");
    assert.equal(done.hookProgress.hooks[0].status, "ANSWERED");
    assert.equal(done.hookProgress.hooks[1].id, "hook-2");
    assert.equal(done.hookProgress.activeHookId, "hook-2");
    const modelBody = JSON.parse(requests[0].init.body);
    assert.match(modelBody.messages[0].content, /"activeHookId":"hook-1"/);
    assert.match(modelBody.messages[0].content, /"focus":"屋子发光的原因"/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("an ungrounded model question is rejected without reviving the old generic fallback", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  const invalid = modelDecision();
  invalid.hookSelection.anchor = "从未出现的魔法钥匙";
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return openAIResponse(invalid);
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?rejection-test=${Date.now()}`
    );
    const events = parseEvents(await (await POST(guideRequest())).text());
    const deltas = events
      .filter((event) => event.type === "delta")
      .map((event) => event.text);

    assert.equal(requests.length, 1);
    assert.equal(events.at(-1).decision, null);
    assert.equal(events.at(-1).debug.decisionStatus, "quality_rejected");
    assert.equal(events.at(-1).debug.decisionReason, "anchor_not_grounded");
    assert.equal(events.at(-1).debug.error, "decision_rejected");
    assert.equal(deltas[0], "我听见你的想法了。");
    assert.equal(deltas.includes(invalid.reply), false);
    assert.equal(deltas.length, 2);
    assert.match(deltas[1], /没有想好合适的问题/);
    assert.doesNotMatch(deltas[1], /还有什么是你已经想好/);
    assert.doesNotMatch(deltas[1], /外形或本领/);
    assert.equal(events.at(-1).hookProgress.hooks.length, 0);
    assert.equal(
      events.at(-1).debug.proposedAnchor,
      "从未出现的魔法钥匙",
    );
    assert.equal(events.at(-1).debug.proposedFocus, "屋子发光的原因");
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("an incomplete model decision preserves hook progress and pauses safely", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return openAIResponse({
      reply: "这个输出缺少必要的决策字段。",
    });
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?schema-failure-test=${Date.now()}`
    );
    const events = parseEvents(await (await POST(guideRequest())).text());
    const done = events.at(-1);
    const deltas = events
      .filter((event) => event.type === "delta")
      .map((event) => event.text);

    assert.equal(requests.length, 1);
    assert.equal(done.decision, null);
    assert.equal(done.debug.decisionStatus, "schema_error");
    assert.equal(done.hookProgress.phase, "COVERAGE");
    assert.equal(done.hookProgress.activeHookId, null);
    assert.deepEqual(done.hookProgress.hooks, []);
    assert.equal(deltas.includes("这个输出缺少必要的决策字段。"), false);
    assert.match(deltas.at(-1), /没有想好合适的问题/);
    assert.doesNotMatch(deltas.at(-1), /还有什么是你已经想好/);
    assert.equal(done.debug.proposedAnchor, null);
    assert.equal(done.debug.proposedFocus, null);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

function parseEvents(responseText) {
  return responseText
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

function captureEnv() {
  return {
    apiKey: process.env.MODEL_API_KEY,
    baseURL: process.env.MODEL_BASE_URL,
    model: process.env.MODEL_ID,
  };
}

function setTestEnv() {
  process.env.MODEL_API_KEY = "test-key-not-a-real-secret";
  process.env.MODEL_BASE_URL = "https://example.invalid/v1";
  process.env.MODEL_ID = "test-model";
}

function restoreTestEnv(original) {
  restoreEnv("MODEL_API_KEY", original.apiKey);
  restoreEnv("MODEL_BASE_URL", original.baseURL);
  restoreEnv("MODEL_ID", original.model);
}

function restoreEnv(name, value) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
