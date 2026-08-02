import assert from "node:assert/strict";
import test from "node:test";

import {
  StoryMapBackgroundRuntime,
  isStoryMapBackgroundEnabled,
} from "../src/lib/story-map-background.ts";
import {
  shouldAnalyzeIncrementalStoryMap,
} from "../src/lib/story-map-background-service.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function proposal(input, need) {
  return {
    childText: input.childText,
    childContext: input.childContext,
    systemContext: input.systemContext,
    known: [],
    missing: [
      {
        kind: "ACTION_CAUSE",
        importance: "HELPFUL",
        purpose: "ANCHOR_EXPLANATION",
        source: "CHILD_DIRECT",
        anchorQuote: input.childText,
        need,
        directlyUsable: true,
      },
    ],
  };
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("purpose: feature flag is safely off by default and accepts explicit true values", () => {
  assert.equal(isStoryMapBackgroundEnabled(undefined), false);
  assert.equal(isStoryMapBackgroundEnabled("false"), false);
  assert.equal(isStoryMapBackgroundEnabled("TRUE"), true);
  assert.equal(isStoryMapBackgroundEnabled("1"), true);
});

test("purpose: only a rich later answer starts incremental Story Map analysis", () => {
  assert.equal(shouldAnalyzeIncrementalStoryMap("坐火箭来的。"), false);
  assert.equal(shouldAnalyzeIncrementalStoryMap("不知道。"), false);
  assert.equal(
    shouldAnalyzeIncrementalStoryMap(
      "他在地球上一直没有朋友，后来听说亮亮也很孤单，所以决定坐火箭去月球找他。",
    ),
    true,
  );
});

test("purpose: submitting background analysis returns before the analyzer finishes", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  const pending = deferred();
  const input = {
    sessionId: "session-a",
    turnId: 1,
    childText: "角色戴着面罩。",
  };

  const submitted = runtime.submit(input, () => pending.promise);
  assert.deepEqual(submitted, { accepted: true, reason: "accepted" });
  assert.equal(runtime.getSnapshot("session-a").status, "running");
  assert.equal(runtime.getSnapshot("session-a").throughTurnId, 0);

  pending.resolve(proposal(input, "角色戴面罩的原因"));
  await settle();
  const published = runtime.getSnapshot("session-a");
  assert.equal(published.status, "ready");
  assert.equal(published.throughTurnId, 1);
  assert.equal(published.storyMap.items[0].need, "角色戴面罩的原因");
});

test("purpose: disabled runtime never starts the analyzer", async () => {
  const runtime = new StoryMapBackgroundRuntime();
  let callCount = 0;
  const submitted = runtime.submit(
    { sessionId: "session-off", turnId: 1, childText: "一个故事。" },
    async () => {
      callCount += 1;
      throw new Error("must not run");
    },
  );

  await settle();
  assert.deepEqual(submitted, {
    accepted: false,
    reason: "feature_disabled",
  });
  assert.equal(callCount, 0);
});

test("purpose: out-of-order completions publish strictly in child turn order", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  const first = deferred();
  const second = deferred();
  const firstInput = {
    sessionId: "session-order",
    turnId: 1,
    childText: "角色戴着面罩。",
  };
  const secondInput = {
    sessionId: "session-order",
    turnId: 2,
    childText: "角色乘飞船出发。",
  };

  runtime.submit(firstInput, () => first.promise);
  runtime.submit(secondInput, () => second.promise);
  second.resolve(proposal(secondInput, "角色乘飞船时发生的事情"));
  await settle();
  assert.equal(runtime.getSnapshot("session-order").throughTurnId, 0);

  first.resolve(proposal(firstInput, "角色戴面罩的原因"));
  await settle();
  const published = runtime.getSnapshot("session-order");
  assert.equal(published.throughTurnId, 2);
  assert.deepEqual(
    published.storyMap.items.map((item) => item.need),
    ["角色戴面罩的原因", "角色乘飞船时发生的事情"],
  );
});

test("purpose: duplicate and stale turns never run twice or overwrite published state", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  let callCount = 0;
  const input = {
    sessionId: "session-duplicate",
    turnId: 1,
    childText: "角色去了新地方。",
  };
  const analyze = async (received) => {
    callCount += 1;
    return proposal(received, "角色去新地方的原因");
  };

  assert.equal(runtime.submit(input, analyze).accepted, true);
  assert.equal(runtime.submit(input, analyze).reason, "stale_turn");
  await settle();
  assert.equal(callCount, 1);
  assert.equal(runtime.getSnapshot("session-duplicate").throughTurnId, 1);
});

test("purpose: a failed turn preserves the last good Story Map and allows the next turn", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  const firstInput = {
    sessionId: "session-error",
    turnId: 1,
    childText: "角色有一把钥匙。",
  };
  runtime.submit(firstInput, async (received) =>
    proposal(received, "钥匙能够打开的地方"),
  );
  await settle();

  runtime.submit(
    { sessionId: "session-error", turnId: 2, childText: "下一段。" },
    async () => {
      throw new Error("timeout");
    },
  );
  await settle();
  const failed = runtime.getSnapshot("session-error");
  assert.equal(failed.status, "error");
  assert.equal(failed.throughTurnId, 1);
  assert.equal(failed.storyMap.items[0].need, "钥匙能够打开的地方");

  const thirdInput = {
    sessionId: "session-error",
    turnId: 3,
    childText: "角色走进了一座塔。",
  };
  runtime.submit(thirdInput, async (received) =>
    proposal(received, "角色走进塔的原因"),
  );
  await settle();
  const recovered = runtime.getSnapshot("session-error");
  assert.equal(recovered.status, "ready");
  assert.equal(recovered.throughTurnId, 3);
  assert.equal(recovered.storyMap.items.length, 2);
});

test("purpose: reset invalidates late work from the previous session generation", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  const pending = deferred();
  const input = {
    sessionId: "session-reset",
    turnId: 1,
    childText: "角色正在出发。",
  };
  runtime.submit(input, () => pending.promise);
  runtime.reset("session-reset");
  pending.resolve(proposal(input, "角色出发的原因"));
  await settle();

  assert.deepEqual(runtime.getSnapshot("session-reset"), {
    status: "idle",
    latestSubmittedTurnId: 0,
    lastFinalizedTurnId: 0,
    throughTurnId: 0,
    pendingCount: 0,
    error: null,
    storyMap: {
      activeItemId: null,
      nextItemId: 1,
      lastUpdatedTurnId: 0,
      items: [],
    },
  });
});

test("purpose: snapshots are detached from internal Story Map state", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  const input = {
    sessionId: "session-copy",
    turnId: 1,
    childText: "角色发现了一扇门。",
  };
  runtime.submit(input, async (received) =>
    proposal(received, "门后面的关键地点"),
  );
  await settle();

  const external = runtime.getSnapshot("session-copy");
  external.storyMap.items[0].need = "外部污染";
  assert.equal(
    runtime.getSnapshot("session-copy").storyMap.items[0].need,
    "门后面的关键地点",
  );
});

test("purpose: a proposal cannot publish under a different child turn", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  runtime.submit(
    { sessionId: "session-mismatch", turnId: 1, childText: "儿童原话。" },
    async () => ({
      childText: "另一轮文字。",
      known: [],
      missing: [],
    }),
  );
  await settle();

  const snapshot = runtime.getSnapshot("session-mismatch");
  assert.equal(snapshot.status, "error");
  assert.equal(snapshot.throughTurnId, 0);
  assert.equal(snapshot.error, "proposal_input_mismatch");
});

test("purpose: a later background turn reconciles an old item from cumulative child evidence", async () => {
  const runtime = new StoryMapBackgroundRuntime({ enabled: true });
  const firstInput = {
    sessionId: "session-reconcile",
    turnId: 1,
    childText: "角色戴着面罩。",
  };
  runtime.submit(firstInput, async (received) =>
    proposal(received, "角色戴面罩的原因"),
  );
  await settle();

  const secondInput = {
    sessionId: "session-reconcile",
    turnId: 2,
    childText: "因为他很害羞。",
    childContext: "角色戴着面罩。 因为他很害羞。",
  };
  runtime.submit(secondInput, async (received) => ({
    childText: received.childText,
    childContext: received.childContext,
    systemContext: received.systemContext,
    resolved: [{ itemId: "item-1", evidenceQuote: "因为他很害羞" }],
    known: [],
    missing: [],
  }));
  await settle();

  const snapshot = runtime.getSnapshot("session-reconcile");
  assert.equal(snapshot.status, "ready");
  assert.equal(snapshot.throughTurnId, 2);
  assert.equal(snapshot.storyMap.items[0].status, "COMPLETE");
  assert.equal(snapshot.storyMap.items[0].evidenceQuote, "因为他很害羞");
});
