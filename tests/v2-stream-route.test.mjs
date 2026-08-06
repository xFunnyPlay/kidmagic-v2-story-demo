import assert from "node:assert/strict";
import test from "node:test";

const SCENARIO = {
  id: "scenario-offline",
  background: "一座小城每天晚上都会停电。",
  creativeTask: "设计一种能帮助小城照明的作品。",
};

const INITIAL_V2_STATE = {
  lastCompletedTurnId: 0,
  meaningfulTurnCount: 0,
  stuckStreak: 0,
  usedDimensions: [],
  lastDimension: null,
  lastMove: null,
};

const INITIAL_HOOK_PROGRESS = {
  phase: "COVERAGE",
  activeHookId: null,
  nextHookId: 1,
  lastUpdatedTurnId: 0,
  hooks: [],
};

function modelDecision(overrides = {}) {
  const hookSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "FEATURE_REASON",
    anchor: "儿童作品中的发光屋子",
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

function guideRequest(overrides = {}) {
  return new Request("http://localhost/api/guide", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: "我做了一个会发光的屋子",
      history: [],
      scenario: SCENARIO,
      sessionId: "offline-test-session",
      turnId: 1,
      v2State: INITIAL_V2_STATE,
      hookProgress: INITIAL_HOOK_PROGRESS,
      ...overrides,
    }),
  });
}

function activeFirstHook() {
  return {
    phase: "COVERAGE",
    activeHookId: "hook-1",
    nextHookId: 2,
    lastUpdatedTurnId: 1,
    hooks: [
      {
        id: "hook-1",
        hookType: "FEATURE_REASON",
        anchor: "儿童作品中的发光屋子",
        focus: "屋子发光的原因",
        coverageQuestion: "这个屋子为什么会发光呀？",
        coverageTurnId: 1,
        status: "COVERAGE_ASKED",
        expansionKind: null,
        expansionQuestion: null,
        lastUpdatedTurnId: 1,
      },
    ],
  };
}

test("purpose: first child turn creates A1 with one model request", async () => {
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
      `../src/app/api/guide/route.ts?coverage-a1=${Date.now()}`
    );
    const response = await POST(guideRequest());
    assert.equal(response.status, 200);
    const events = parseEvents(await response.text());
    const done = events.at(-1);

    assert.deepEqual(
      events
        .filter((event) => event.type === "delta")
        .map((event) => event.text),
      ["嗯嗯～我跟上你的故事啦！", "这个屋子为什么会发光呀？"],
    );
    assert.equal(done.decision.nextMove, "ASK_NEW_HOOK");
    assert.equal(done.debug.decisionStatus, "ok");
    assert.equal(done.storyDraft, null);
    assert.equal(done.debug.decisionReason, "new_hook_recorded");
    assert.equal(done.hookProgress.activeHookId, "hook-1");
    assert.equal(done.hookProgress.hooks[0].status, "COVERAGE_ASKED");
    assert.equal(done.v2State.lastCompletedTurnId, 1);
    assert.ok(done.debug.firstContentMs <= done.debug.modelFirstContentMs);

    assert.equal(requests.length, 1);
    const modelBody = JSON.parse(requests[0].init.body);
    assert.equal(modelBody.stream, false);
    assert.deepEqual(modelBody.thinking, { type: "disabled" });
    assert.deepEqual(modelBody.response_format, { type: "json_object" });
    assert.equal(modelBody.messages.at(-1).content, "我做了一个会发光的屋子");
    assert.match(modelBody.messages[0].content, /一座小城每天晚上都会停电/);
    assert.match(modelBody.messages[0].content, /当前阶段：第一层 COVERAGE/);
    assert.match(
      modelBody.messages[0].content,
      /readyForExpansion=true.*ASK_EXPANSION/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: a model name question cannot reach the child after a stable label is already given", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  setTestEnv();
  process.env.STORY_MAP_BACKGROUND_ENABLED = "false";
  const nameSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "CHARACTER_IDENTITY",
    anchor: "蒙面大侠",
    focus: "蒙面大侠的名字",
    question: "这个蒙面大侠叫什么名字呀？",
  };
  globalThis.fetch = async () =>
    openAIResponse(
      modelDecision({
        hookSelection: nameSelection,
        reply: nameSelection.question,
      }),
    );

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?stable-label=${Date.now()}`
    );
    const response = await POST(
      guideRequest({
        message:
          "亮亮遇到了一个蒙面大侠。蒙面大侠戴着面罩，后来和亮亮成了朋友。",
        sessionId: `stable-label-${Date.now()}`,
      }),
    );
    const events = parseEvents(await response.text());
    const done = events.at(-1);
    const visibleReply = events
      .filter((event) => event.type === "delta")
      .map((event) => event.text)
      .join("");

    assert.equal(done.decision, null);
    assert.equal(done.debug.decisionStatus, "quality_rejected");
    assert.equal(
      done.debug.decisionReason,
      "stable_character_label_already_available",
    );
    assert.doesNotMatch(visibleReply, /叫什么名字/);
    assert.match(visibleReply, /接着讲/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: answering A1 resolves A and atomically creates a different B1", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  setTestEnv();
  const selection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "ACTION_PROCESS",
    anchor: "屋子与小城的关系",
    focus: "屋子帮助整座小城的方法",
    question: "这个屋子会怎样帮助整座小城呀？",
  };
  globalThis.fetch = async () =>
    openAIResponse(
      modelDecision({
        previousHookOutcome: "ANSWERED",
        hookSelection: selection,
        reply: selection.question,
      }),
    );

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?coverage-b1=${Date.now()}`
    );
    const response = await POST(
      guideRequest({
        message: "因为屋顶会收集白天的阳光",
        history: [
          { role: "user", content: "我做了一个会发光的屋子" },
          { role: "assistant", content: "这个屋子为什么会发光呀？" },
        ],
        turnId: 2,
        v2State: {
          ...INITIAL_V2_STATE,
          lastCompletedTurnId: 1,
          meaningfulTurnCount: 1,
          usedDimensions: ["FUNCTION"],
          lastDimension: "FUNCTION",
          lastMove: "GUIDE",
        },
        hookProgress: activeFirstHook(),
      }),
    );
    const done = parseEvents(await response.text()).at(-1);

    assert.equal(done.debug.decisionStatus, "ok");
    assert.equal(done.hookProgress.hooks[0].status, "ANSWERED");
    assert.equal(
      done.hookProgress.hooks[0].coverageAnswerText,
      "因为屋顶会收集白天的阳光",
    );
    assert.equal(done.hookProgress.hooks[1].id, "hook-2");
    assert.equal(
      done.hookProgress.hooks[1].focus,
      "屋子帮助整座小城的方法",
    );
    assert.equal(done.hookProgress.activeHookId, "hook-2");
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: answering the last Coverage hook can enter the first Expansion hook with the same single model request", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  const selection = {
    mode: "EXPAND_ANSWERED",
    targetHookId: "hook-1",
    hookType: "RELATION_CHANGE",
    anchor: "屋子帮助小城照明",
    focus: "屋子发光的原因",
    question: "当大家第一次看到屋子发光时，会发生什么呀？",
  };
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return openAIResponse(
      modelDecision({
        previousHookOutcome: "ANSWERED",
        nextMove: "ASK_EXPANSION",
        hookSelection: selection,
        reply: selection.question,
      }),
    );
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?coverage-to-expansion=${Date.now()}`
    );
    const response = await POST(
      guideRequest({
        message: "它会把收集到的光送到小城里",
        history: [
          { role: "user", content: "我做了一个会发光的屋子" },
          { role: "assistant", content: "这个屋子为什么会发光呀？" },
          { role: "user", content: "因为屋顶会收集白天的阳光" },
          { role: "assistant", content: "它会怎样帮助整座小城呀？" },
        ],
        turnId: 3,
        v2State: {
          ...INITIAL_V2_STATE,
          lastCompletedTurnId: 2,
          meaningfulTurnCount: 2,
          usedDimensions: ["FUNCTION"],
          lastDimension: "FUNCTION",
          lastMove: "GUIDE",
        },
        hookProgress: {
          phase: "COVERAGE",
          activeHookId: "hook-2",
          nextHookId: 3,
          lastUpdatedTurnId: 2,
          hooks: [
            {
              ...activeFirstHook().hooks[0],
              status: "ANSWERED",
              coverageAnswerText: "因为屋顶会收集白天的阳光",
              lastUpdatedTurnId: 2,
            },
            {
              id: "hook-2",
              hookType: "ACTION_PROCESS",
              anchor: "屋子与小城的关系",
              focus: "屋子帮助整座小城的方法",
              coverageQuestion: "它会怎样帮助整座小城呀？",
              coverageAnswerText: null,
              coverageTurnId: 2,
              status: "COVERAGE_ASKED",
              expansionKind: null,
              expansionQuestion: null,
              lastUpdatedTurnId: 2,
            },
          ],
        },
      }),
    );
    const events = parseEvents(await response.text());
    const done = events.at(-1);

    assert.equal(requests.length, 1);
    assert.equal(done.debug.decisionStatus, "ok");
    assert.equal(done.debug.decisionReason, "expansion_hook_recorded");
    assert.equal(done.decision.nextMove, "ASK_EXPANSION");
    assert.equal(done.hookProgress.phase, "EXPANSION");
    assert.equal(done.hookProgress.activeHookId, "hook-1");
    assert.equal(done.hookProgress.hooks[0].status, "EXPANSION_ASKED");
    assert.equal(done.hookProgress.hooks[0].expansionKind, "CREATIVE");
    assert.equal(done.hookProgress.hooks[1].status, "ANSWERED");
    assert.deepEqual(
      events
        .filter((event) => event.type === "delta")
        .map((event) => event.text),
      [
        "噢～原来它会把收集到的光送到小城里呀！",
        selection.question,
      ],
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: I-don't-know marks A uncertain and switches to B1 without A2", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  setTestEnv();
  const selection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "RELATION_CHANGE",
    anchor: "作品和小城居民",
    focus: "居民第一次使用屋子的反应",
    question: "小城里的人第一次看到它时，会做什么呀？",
  };
  globalThis.fetch = async () =>
    openAIResponse(
      modelDecision({
        previousHookOutcome: "UNCERTAIN",
        hookSelection: selection,
        reply: selection.question,
      }),
    );

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?coverage-unknown=${Date.now()}`
    );
    const response = await POST(
      guideRequest({
        message: "不知道",
        history: [
          { role: "user", content: "我做了一个会发光的屋子" },
          { role: "assistant", content: "这个屋子为什么会发光呀？" },
        ],
        turnId: 2,
        v2State: {
          ...INITIAL_V2_STATE,
          lastCompletedTurnId: 1,
          meaningfulTurnCount: 1,
          lastMove: "GUIDE",
        },
        hookProgress: activeFirstHook(),
      }),
    );
    const events = parseEvents(await response.text());
    const done = events.at(-1);

    assert.equal(done.hookProgress.hooks[0].status, "UNCERTAIN");
    assert.equal(done.hookProgress.hooks[1].id, "hook-2");
    assert.equal(done.hookProgress.activeHookId, "hook-2");
    assert.equal(
      events
        .filter((event) => event.type === "delta")
        .map((event) => event.text)
        .includes("这个屋子为什么会发光呀？"),
      false,
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: the third consecutive I-don't-know wraps locally without another model question", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  globalThis.fetch = async (...args) => {
    requests.push(args);
    throw new Error("model_request_must_not_run");
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?third-stuck-wrap=${Date.now()}`
    );
    const pendingHook = activeFirstHook();
    pendingHook.lastUpdatedTurnId = 2;
    pendingHook.hooks[0].lastUpdatedTurnId = 2;
    const response = await POST(
      guideRequest({
        message: "我还是不知道",
        turnId: 3,
        v2State: {
          ...INITIAL_V2_STATE,
          lastCompletedTurnId: 2,
          stuckStreak: 2,
          lastMove: "SUPPORT_OPTIONS",
        },
        hookProgress: pendingHook,
      }),
    );
    const events = parseEvents(await response.text());
    const done = events.at(-1);
    const reply = events
      .filter((event) => event.type === "delta")
      .map((event) => event.text)
      .join("");

    assert.equal(requests.length, 0);
    assert.equal(done.contract.move, "PAUSE");
    assert.equal(done.decision.nextMove, "WRAP_UP");
    assert.equal(done.hookProgress.phase, "WRAP");
    assert.equal(done.hookProgress.activeHookId, null);
    assert.equal(done.hookProgress.hooks[0].status, "UNCERTAIN");
    assert.equal(done.debug.decisionStatus, "ok");
    assert.equal(done.debug.modelFirstContentMs, null);
    assert.equal(/[?？]/.test(reply), false);
    assert.match(reply, /故事/);
    assert.equal(done.storyDraft.background, SCENARIO.background);
    assert.doesNotMatch(done.storyDraft.text, /我还是不知道/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: an explicit child stop closes locally without calling the model", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  globalThis.fetch = async (...args) => {
    requests.push(args);
    throw new Error("model_request_must_not_run");
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?explicit-stop=${Date.now()}`
    );
    const response = await POST(
      guideRequest({
        message: "这个故事我已经讲完了，请帮我整理吧。",
      }),
    );
    const events = parseEvents(await response.text());
    const done = events.at(-1);
    const reply = events
      .filter((event) => event.type === "delta")
      .map((event) => event.text)
      .join("");

    assert.equal(requests.length, 0);
    assert.equal(done.contract.move, "CLOSE");
    assert.equal(done.decision.nextMove, "STOP");
    assert.equal(done.hookProgress.phase, "WRAP");
    assert.equal(done.debug.decisionStatus, "ok");
    assert.equal(/[?？]/.test(reply), false);
    assert.equal(done.storyDraft.text, SCENARIO.background);
    assert.doesNotMatch(done.storyDraft.text, /已经讲完|帮我整理/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: turn fourteen continues when the story still has a useful unanswered direction", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const requests = [];
  setTestEnv();
  process.env.STORY_MAP_BACKGROUND_ENABLED = "false";
  const nextSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "ACTION_PROCESS",
    anchor: "一起修好了飞船",
    focus: "他们修好飞船的过程",
    question: "他们是怎么一起修好飞船的呀？",
  };
  globalThis.fetch = async (...args) => {
    requests.push(args);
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
      `../src/app/api/guide/route.ts?turn-value-continues=${Date.now()}`
    );
    const pendingHook = activeFirstHook();
    pendingHook.lastUpdatedTurnId = 13;
    pendingHook.hooks[0].lastUpdatedTurnId = 13;
    const response = await POST(
      guideRequest({
        message: "他们后来一起修好了飞船",
        turnId: 14,
        v2State: {
          ...INITIAL_V2_STATE,
          lastCompletedTurnId: 13,
          meaningfulTurnCount: 13,
          lastMove: "GUIDE",
        },
        hookProgress: pendingHook,
      }),
    );
    const events = parseEvents(await response.text());
    const done = events.at(-1);
    const reply = events
      .filter((event) => event.type === "delta")
      .map((event) => event.text)
      .join("");

    assert.equal(requests.length, 1);
    assert.equal(done.contract.reason, "grounded_creative_guidance");
    assert.equal(done.decision.nextMove, "ASK_NEW_HOOK");
    assert.equal(done.hookProgress.phase, "COVERAGE");
    assert.equal(done.hookProgress.hooks[0].status, "ANSWERED");
    assert.equal(done.hookProgress.hooks[1].status, "COVERAGE_ASKED");
    assert.equal(
      done.hookProgress.hooks[0].coverageAnswerText,
      "他们后来一起修好了飞船",
    );
    assert.match(reply, /怎么一起修好飞船/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: semantic anchor paraphrasing no longer hides a valid question", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  setTestEnv();
  const decision = modelDecision();
  decision.hookSelection.anchor = "模型对儿童作品所做的简短概括";
  globalThis.fetch = async () => openAIResponse(decision);

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?anchor-paraphrase=${Date.now()}`
    );
    const events = parseEvents(await (await POST(guideRequest())).text());
    const done = events.at(-1);

    assert.equal(done.debug.decisionStatus, "ok");
    assert.equal(done.decision.reply, decision.reply);
    assert.equal(done.hookProgress.activeHookId, "hook-1");
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: incomplete model output preserves Coverage progress", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  setTestEnv();
  globalThis.fetch = async () =>
    openAIResponse({ reply: "缺少必要字段" });

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?coverage-schema=${Date.now()}`
    );
    const events = parseEvents(await (await POST(guideRequest())).text());
    const done = events.at(-1);

    assert.equal(done.decision, null);
    assert.equal(done.debug.decisionStatus, "schema_error");
    assert.equal(done.hookProgress.phase, "COVERAGE");
    assert.equal(done.hookProgress.activeHookId, null);
    assert.deepEqual(done.hookProgress.hooks, []);
  } finally {
    globalThis.fetch = originalFetch;
    restoreTestEnv(originalEnv);
  }
});

test("purpose: an exhausted Story Map does not end an engaged child's story", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = captureEnv();
  const sessionId = `story-map-route-${Date.now()}`;
  let foregroundRequestCount = 0;
  let plannerRequestCount = 0;
  let releasePlanner;
  let markPlannerStarted;
  const plannerStarted = new Promise((resolve) => {
    markPlannerStarted = resolve;
  });
  setTestEnv();
  process.env.STORY_MAP_BACKGROUND_ENABLED = "true";

  const firstSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "ACTION_PROCESS",
    anchor: "会发光的屋子",
    focus: "屋子帮助小城的方法",
    question: "这个屋子会怎么帮助小城呀？",
  };
  const mapSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "FEATURE_REASON",
    anchor: "会发光的屋子",
    focus: "屋子发光的原因",
    question: "这个屋子为什么会发光呀？",
  };
  const continuedSelection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "RELATION_CHANGE",
    anchor: "照亮小城的街道",
    focus: "小城居民得到帮助后的变化",
    question: "小城的居民看到街道重新亮起来后怎么样了呀？",
  };
  const plannerOutput = {
    known: [],
    missing: [
      {
        kind: "ACTION_CAUSE",
        importance: "HELPFUL",
        purpose: "ANCHOR_EXPLANATION",
        source: "CHILD_DIRECT",
        anchorQuote: "会发光的屋子",
        need: "屋子发光的原因",
        directlyUsable: true,
      },
    ],
  };
  const sentModelBodies = [];

  globalThis.fetch = async (url, init) => {
    const modelBody = JSON.parse(String(init.body));
    sentModelBodies.push(modelBody);
    if (modelBody.max_completion_tokens === 900) {
      plannerRequestCount += 1;
      if (plannerRequestCount === 1) {
        markPlannerStarted();
        return new Promise((resolve) => {
          releasePlanner = () => resolve(openAIResponse(plannerOutput));
        });
      }
      return openAIResponse({ resolved: [], known: [], missing: [] });
    }
    foregroundRequestCount += 1;
    const selection = foregroundRequestCount === 1
      ? firstSelection
      : foregroundRequestCount === 2
        ? mapSelection
        : continuedSelection;
    return openAIResponse(
      modelDecision({
        previousHookOutcome:
          foregroundRequestCount === 1 ? "NOT_APPLICABLE" : "ANSWERED",
        hookSelection: selection,
        reply: selection.question,
      }),
    );
  };

  try {
    const { POST } = await import(
      `../src/app/api/guide/route.ts?story-map-closed-loop=${Date.now()}`
    );
    const firstResponse = await POST(
      guideRequest({ sessionId }),
    );
    const firstDone = parseEvents(await firstResponse.text()).at(-1);
    await plannerStarted;

    assert.equal(firstDone.decision.hookSelection.focus, firstSelection.focus);
    assert.equal(foregroundRequestCount, 1);
    assert.equal(plannerRequestCount, 1);
    assert.equal(firstDone.debug.storyMapRuntimeStatus, "running");
    assert.equal(firstDone.debug.storyMapPendingCount, 1);
    assert.equal(firstDone.debug.storyMapThroughTurnId, 0);
    assert.equal(firstDone.debug.storyMapTotalItemCount, 0);
    assert.equal(firstDone.debug.storyMapGuidanceStatus, "unavailable");
    assert.equal(firstDone.debug.storyMapCandidateCount, 0);
    assert.equal(firstDone.debug.storyMapSelectedNeed, null);

    releasePlanner();
    const { getPublishedStoryMapSnapshot } = await import(
      "../src/lib/story-map-background-service.ts"
    );
    let published = getPublishedStoryMapSnapshot(sessionId);
    for (let attempt = 0; attempt < 20 && published?.throughTurnId !== 1; attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      published = getPublishedStoryMapSnapshot(sessionId);
    }
    assert.equal(published?.throughTurnId, 1);

    const secondResponse = await POST(
      guideRequest({
        message: "它会照亮小城的街道",
        history: [
          { role: "user", content: "我做了一个会发光的屋子" },
          { role: "assistant", content: firstSelection.question },
        ],
        sessionId,
        turnId: 2,
        v2State: firstDone.v2State,
        hookProgress: firstDone.hookProgress,
      }),
    );
    const secondDone = parseEvents(await secondResponse.text()).at(-1);
    assert.equal(secondDone.debug.decisionStatus, "ok");
    assert.equal(secondDone.decision.hookSelection.focus, mapSelection.focus);
    assert.equal(secondDone.debug.storyMapRuntimeStatus, "ready");
    assert.equal(secondDone.debug.storyMapPendingCount, 0);
    assert.equal(secondDone.debug.storyMapThroughTurnId, 1);
    assert.equal(secondDone.debug.storyMapTotalItemCount, 1);
    assert.equal(secondDone.debug.storyMapGuidanceStatus, "target");
    assert.equal(secondDone.debug.storyMapCandidateCount, 1);
    assert.equal(
      secondDone.debug.storyMapSelectedNeed,
      "屋子发光的原因",
    );
    assert.match(
      sentModelBodies.at(-1).messages[0].content,
      /"need":"屋子发光的原因"/,
    );

    published = getPublishedStoryMapSnapshot(sessionId);
    for (
      let attempt = 0;
      attempt < 20 && published?.lastFinalizedTurnId !== 2;
      attempt += 1
    ) {
      await new Promise((resolve) => setImmediate(resolve));
      published = getPublishedStoryMapSnapshot(sessionId);
    }
    assert.equal(published?.lastFinalizedTurnId, 2);

    const foregroundCountBeforeContinuation = foregroundRequestCount;
    const thirdResponse = await POST(
      guideRequest({
        message: "因为它会收集白天的阳光",
        history: [
          { role: "user", content: "我做了一个会发光的屋子" },
          { role: "assistant", content: firstSelection.question },
          { role: "user", content: "它会照亮小城的街道" },
          { role: "assistant", content: mapSelection.question },
        ],
        sessionId,
        turnId: 3,
        v2State: secondDone.v2State,
        hookProgress: secondDone.hookProgress,
      }),
    );
    const thirdEvents = parseEvents(await thirdResponse.text());
    const thirdDone = thirdEvents.at(-1);
    assert.equal(
      foregroundRequestCount,
      foregroundCountBeforeContinuation + 1,
    );
    assert.equal(thirdDone.debug.storyMapGuidanceStatus, "exhausted");
    assert.equal(thirdDone.decision.nextMove, "ASK_NEW_HOOK");
    assert.equal(
      thirdDone.decision.hookSelection.focus,
      continuedSelection.focus,
    );
    assert.equal(thirdDone.hookProgress.phase, "COVERAGE");
    assert.notEqual(thirdDone.hookProgress.activeHookId, null);
    assert.equal(thirdDone.storyDraft, null);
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
    storyMapBackgroundEnabled: process.env.STORY_MAP_BACKGROUND_ENABLED,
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
  restoreEnv(
    "STORY_MAP_BACKGROUND_ENABLED",
    original.storyMapBackgroundEnabled,
  );
}

function restoreEnv(name, value) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
