import assert from "node:assert/strict";
import test from "node:test";

import {
  buildStoryMapRecoveryDecision,
  decisionMatchesStoryMapTarget,
  selectAcceptableStoryMapRecovery,
  selectPublishedStoryMapGuidance,
} from "../src/lib/story-map-guidance.ts";

const TARGET = {
  id: "item-1",
  kind: "ACTION_CAUSE",
  importance: "HELPFUL",
  purpose: "ANCHOR_EXPLANATION",
  source: "CHILD_DIRECT",
  anchorQuote: "戴着面罩",
  need: "角色戴面罩的原因",
  status: "MISSING",
  evidenceQuote: null,
  directlyUsable: true,
  childElaboration: true,
  askCount: 0,
  createdTurnId: 1,
  updatedTurnId: 1,
};

function snapshot(items = [TARGET]) {
  return {
    status: "ready",
    latestSubmittedTurnId: 1,
    lastFinalizedTurnId: 1,
    throughTurnId: 1,
    pendingCount: 0,
    error: null,
    storyMap: {
      activeItemId: null,
      nextItemId: 2,
      lastUpdatedTurnId: 1,
      items,
    },
  };
}

function progress(focuses = []) {
  return {
    phase: "COVERAGE",
    activeHookId: null,
    nextHookId: focuses.length + 1,
    lastUpdatedTurnId: focuses.length,
    hooks: focuses.map((focus, index) => ({
      id: `hook-${index + 1}`,
      hookType: "FEATURE_REASON",
      anchor: "戴着面罩",
      focus,
      coverageQuestion: "一个问题？",
      coverageAnswerText: "一个回答",
      coverageTurnId: index + 1,
      status: "ANSWERED",
      expansionKind: null,
      expansionQuestion: null,
      lastUpdatedTurnId: index + 1,
    })),
  };
}

test("purpose: an unpublished background result cannot control the current question", () => {
  assert.deepEqual(
    selectPublishedStoryMapGuidance(
      { ...snapshot(), status: "running", throughTurnId: 0 },
      progress(),
    ),
    { status: "unavailable", target: null, candidates: [] },
  );
});

test("purpose: a published unused story gap becomes the next exact target", () => {
  const guidance = selectPublishedStoryMapGuidance(snapshot(), progress());
  assert.equal(guidance.status, "target");
  assert.equal(guidance.target.need, TARGET.need);
  assert.deepEqual(guidance.candidates.map((item) => item.id), [TARGET.id]);
});

test("purpose: consuming every valuable map gap makes guidance exhausted", () => {
  assert.deepEqual(
    selectPublishedStoryMapGuidance(snapshot(), progress([TARGET.need])),
    { status: "exhausted", target: null, candidates: [] },
  );
});

test("purpose: a temporarily empty map cannot end the story while newer analysis is pending", () => {
  assert.deepEqual(
    selectPublishedStoryMapGuidance(
      {
        ...snapshot([]),
        status: "running",
        latestSubmittedTurnId: 2,
        lastFinalizedTurnId: 1,
        pendingCount: 1,
      },
      progress(),
    ),
    { status: "unavailable", target: null, candidates: [] },
  );
});

test("purpose: an analysis error cannot be mistaken for a complete story", () => {
  assert.deepEqual(
    selectPublishedStoryMapGuidance(
      {
        ...snapshot([]),
        status: "error",
        latestSubmittedTurnId: 2,
        lastFinalizedTurnId: 2,
        error: "analysis_error",
      },
      progress(),
    ),
    { status: "unavailable", target: null, candidates: [] },
  );
});

test("purpose: inconsistent unfinished bookkeeping cannot close the story", () => {
  assert.deepEqual(
    selectPublishedStoryMapGuidance(
      {
        ...snapshot([]),
        latestSubmittedTurnId: 2,
        lastFinalizedTurnId: 1,
      },
      progress(),
    ),
    { status: "unavailable", target: null, candidates: [] },
  );
});

test("purpose: a running reconciliation never exposes stale published targets", () => {
  const second = {
    ...TARGET,
    id: "item-2",
    anchorQuote: "来到月球",
    need: "角色来到月球的方式",
  };
  assert.deepEqual(
    selectPublishedStoryMapGuidance(
      {
        ...snapshot([TARGET, second]),
        status: "running",
        latestSubmittedTurnId: 2,
        lastFinalizedTurnId: 1,
        pendingCount: 1,
      },
      progress(),
    ),
    { status: "unavailable", target: null, candidates: [] },
  );
});

test("purpose: the visible model decision must use the exact server Story Map target", () => {
  const matching = {
    previousHookOutcome: "ANSWERED",
    nextMove: "ASK_NEW_HOOK",
    hookSelection: {
      mode: "NEW_COVERAGE",
      targetHookId: null,
      hookType: "FEATURE_REASON",
      anchor: TARGET.anchorQuote,
      focus: TARGET.need,
      question: "角色为什么戴着面罩呀？",
    },
    reply: "角色为什么戴着面罩呀？",
  };
  assert.equal(decisionMatchesStoryMapTarget(matching, TARGET), true);
  assert.equal(
    decisionMatchesStoryMapTarget(
      {
        ...matching,
        hookSelection: {
          ...matching.hookSelection,
          focus: "另一个无关问题",
        },
      },
      TARGET,
    ),
    false,
  );
});

test("purpose: a model failure can recover with the exact published Story Map target", () => {
  const decision = buildStoryMapRecoveryDecision(
    TARGET,
    {
      move: "GUIDE",
      acknowledgement: "NORMAL",
      guidance: { enabled: true, dimension: "STORY_HOOK", style: "STORY_HOOK" },
      questionBudget: 1,
      supportLevel: 0,
      anchor: "儿童本轮回答",
      reason: "grounded_creative_guidance",
    },
    progress(["已经回答的其他故事点"]),
  );

  assert.equal(decision.previousHookOutcome, "NOT_APPLICABLE");
  assert.equal(decision.nextMove, "ASK_NEW_HOOK");
  assert.equal(decision.hookSelection.anchor, TARGET.anchorQuote);
  assert.equal(decision.hookSelection.focus, TARGET.need);
  assert.equal(decision.hookSelection.hookType, "FEATURE_REASON");
  assert.equal(decision.reply, "关于“戴着面罩”，角色戴面罩的原因是什么呀？");
  assert.equal(decisionMatchesStoryMapTarget(decision, TARGET), true);
});

test("purpose: recovery resolves an active unanswered hook before asking the next map target", () => {
  const activeProgress = progress(["已经问过的故事点"]);
  activeProgress.activeHookId = "hook-1";
  activeProgress.hooks[0].status = "COVERAGE_ASKED";
  const decision = buildStoryMapRecoveryDecision(
    { ...TARGET, need: "角色为什么戴着面罩" },
    {
      move: "GUIDE",
      acknowledgement: "STUCK",
      guidance: { enabled: true, dimension: "STORY_HOOK", style: "STORY_HOOK" },
      questionBudget: 1,
      supportLevel: 0,
      anchor: "不知道",
      reason: "stuck_once",
    },
    activeProgress,
  );

  assert.equal(decision.previousHookOutcome, "UNCERTAIN");
  assert.equal(decision.reply, "角色为什么戴着面罩呀？");
});

test("purpose: a rejected first map target falls through to the next useful target", () => {
  const lowValueNameTarget = {
    ...TARGET,
    id: "item-name",
    kind: "CHARACTER",
    purpose: "CHARACTER_DEPTH",
    anchorQuote: "蒙面大侠",
    need: "角色的名字",
  };
  const recovery = selectAcceptableStoryMapRecovery(
    [lowValueNameTarget, TARGET],
    {
      move: "GUIDE",
      acknowledgement: "NORMAL",
      guidance: { enabled: true, dimension: "STORY_HOOK", style: "STORY_HOOK" },
      questionBudget: 1,
      supportLevel: 0,
      anchor: "儿童本轮回答",
      reason: "grounded_creative_guidance",
    },
    progress(),
    (decision) => decision.hookSelection?.focus !== "角色的名字",
  );

  assert.equal(recovery?.target.id, TARGET.id);
  assert.equal(recovery?.decision.hookSelection?.focus, TARGET.need);
});

test("purpose: no recovery is returned when every remaining map target is low value", () => {
  const recovery = selectAcceptableStoryMapRecovery(
    [TARGET],
    {
      move: "GUIDE",
      acknowledgement: "NORMAL",
      guidance: { enabled: true, dimension: "STORY_HOOK", style: "STORY_HOOK" },
      questionBudget: 1,
      supportLevel: 0,
      anchor: "儿童本轮回答",
      reason: "grounded_creative_guidance",
    },
    progress(),
    () => false,
  );

  assert.equal(recovery, null);
});
