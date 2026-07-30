import assert from "node:assert/strict";
import test from "node:test";

const SCENARIO = {
  id: "scenario-offline",
  background: "一座小城每天晚上都会停电。",
  creativeTask: "设计一种能帮助小城照明的作品。",
};

function modelDecision(overrides = {}) {
  return {
    engagement: {
      status: "ENGAGED",
      evidence: ["ADDED_NEW_DETAIL"],
    },
    storyReadiness: "NEEDS_COVERAGE",
    nextMove: "ASK_COVERAGE",
    candidateQuestion: {
      hookType: "FEATURE_REASON",
      anchor: "会发光的屋子",
      purpose: "补充已有特征的原因",
      question: "这个屋子为什么会发光呀？",
      quality: {
        grounded: true,
        newGap: true,
        taskRelevant: true,
        advancesStory: true,
        phaseAppropriate: true,
        notAlreadyAnswered: true,
        notRepeated: true,
      },
    },
    reply: "这个屋子为什么会发光呀？",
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
    assert.equal(events.at(-1).decision.nextMove, "ASK_COVERAGE");
    assert.equal(events.at(-1).debug.decisionStatus, "ok");
    assert.equal(events.at(-1).debug.decisionReason, "quality_gate_passed");
    assert.equal(events.at(-1).v2State.lastCompletedTurnId, 1);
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
    assert.match(modelBody.messages[0].content, /ASK_COVERAGE/);
    assert.match(modelBody.messages[0].content, /不要按固定问题数量停止/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("an ungrounded model question is rejected and safely falls back", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  const invalid = modelDecision();
  invalid.candidateQuestion.anchor = "从未出现的魔法钥匙";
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
