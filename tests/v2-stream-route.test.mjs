import assert from "node:assert/strict";
import test from "node:test";

test("guide route makes one model call and streams reply deltas", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = {
    apiKey: process.env.MODEL_API_KEY,
    baseURL: process.env.MODEL_BASE_URL,
    model: process.env.MODEL_ID,
  };
  const requests = [];

  process.env.MODEL_API_KEY = "test-key-not-a-real-secret";
  process.env.MODEL_BASE_URL = "https://example.invalid/v1";
  process.env.MODEL_ID = "test-model";
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    const chunks = [
      {
        id: "chunk-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "test-model",
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: "它还能" },
            finish_reason: null,
          },
        ],
      },
      {
        id: "chunk-2",
        object: "chat.completion.chunk",
        created: 1,
        model: "test-model",
        choices: [
          {
            index: 0,
            delta: { content: "解决什么新问题？" },
            finish_reason: null,
          },
        ],
      },
    ];
    const sse = `${chunks
      .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
      .join("")}data: [DONE]\n\n`;
    return new Response(sse, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?stream-test=${Date.now()}`
    );
    const request = new Request("http://localhost/api/guide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "我做了一个会发光的屋子",
        history: [],
        scenario: {
          id: "scenario-offline",
          background: "一座小城每天晚上都会停电。",
          creativeTask: "设计一种能帮助小城照明的作品。",
        },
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

    const response = await POST(request);
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-type") ?? "",
      /application\/x-ndjson/,
    );

    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(events[0].type, "meta");
    assert.equal(events[0].contract.move, "GUIDE");
    assert.equal(events.at(-1).type, "done");
    assert.deepEqual(
      events
        .filter((event) => event.type === "delta")
        .map((event) => event.text),
      ["我听见你的想法了。", "它还能", "解决什么新问题？"],
    );
    assert.equal(events.at(-1).v2State.lastCompletedTurnId, 1);
    assert.equal(typeof events.at(-1).debug.totalLatencyMs, "number");
    assert.equal(typeof events.at(-1).debug.firstContentMs, "number");
    assert.equal(
      typeof events.at(-1).debug.modelFirstContentMs,
      "number",
    );
    assert.ok(
      events.at(-1).debug.firstContentMs <=
        events.at(-1).debug.modelFirstContentMs,
    );

    assert.equal(requests.length, 1);
    const modelBody = JSON.parse(requests[0].init.body);
    assert.equal(modelBody.stream, true);
    assert.deepEqual(modelBody.thinking, { type: "disabled" });
    assert.equal("response_format" in modelBody, false);
    assert.equal(
      modelBody.messages.at(-1).content,
      "我做了一个会发光的屋子",
    );
    assert.equal(modelBody.messages.length, 2);
    assert.match(
      modelBody.messages[0].content,
      /一座小城每天晚上都会停电/,
    );
    assert.match(
      modelBody.messages[0].content,
      /设计一种能帮助小城照明的作品/,
    );
    assert.doesNotMatch(
      modelBody.messages.at(-1).content,
      /小城|照明/,
    );
    assert.match(
      modelBody.messages[0].content,
      /只生成紧接在这句话后面的剩余内容/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv("MODEL_API_KEY", originalEnv.apiKey);
    restoreEnv("MODEL_BASE_URL", originalEnv.baseURL);
    restoreEnv("MODEL_ID", originalEnv.model);
  }
});

function restoreEnv(name, value) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
