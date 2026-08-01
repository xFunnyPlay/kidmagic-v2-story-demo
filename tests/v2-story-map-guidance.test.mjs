import assert from "node:assert/strict";
import test from "node:test";

import {
  decisionMatchesStoryMapTarget,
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
    { status: "unavailable", target: null },
  );
});

test("purpose: a published unused story gap becomes the next exact target", () => {
  const guidance = selectPublishedStoryMapGuidance(snapshot(), progress());
  assert.equal(guidance.status, "target");
  assert.equal(guidance.target.need, TARGET.need);
});

test("purpose: consuming every valuable map gap makes guidance exhausted", () => {
  assert.deepEqual(
    selectPublishedStoryMapGuidance(snapshot(), progress([TARGET.need])),
    { status: "exhausted", target: null },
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
