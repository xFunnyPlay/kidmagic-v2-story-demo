import assert from "node:assert/strict";
import test from "node:test";

import {
  coverageAreaForHookType,
  getCoverageReadiness,
} from "../src/lib/hook-coverage.ts";

function hook(id, hookType, status = "ANSWERED") {
  return {
    id,
    hookType,
    anchor: `anchor-${id}`,
    focus: `focus-${id}`,
    coverageQuestion: `问题${id}是什么？`,
    coverageAnswerText:
      status === "ANSWERED" ? `回答${id}` : null,
    coverageTurnId: Number(id.replace("hook-", "")),
    status,
    expansionKind: null,
    expansionQuestion: null,
    lastUpdatedTurnId: Number(id.replace("hook-", "")),
  };
}

function state(hooks, overrides = {}) {
  return {
    phase: "COVERAGE",
    activeHookId: null,
    nextHookId: hooks.length + 1,
    lastUpdatedTurnId: hooks.length,
    hooks,
    ...overrides,
  };
}

test("purpose: hook types map into three broad story coverage areas", () => {
  assert.equal(
    coverageAreaForHookType("FEATURE_REASON"),
    "CHARACTER_AND_MOTIVATION",
  );
  assert.equal(
    coverageAreaForHookType("CAUSAL_LINK"),
    "ACTION_AND_CAUSALITY",
  );
  assert.equal(
    coverageAreaForHookType("RELATION_CHANGE"),
    "RELATION_AND_CHANGE",
  );
});

test("purpose: repeated questions in one area cannot pretend Coverage is complete", () => {
  const result = getCoverageReadiness(
    state([
      hook("hook-1", "CHARACTER_IDENTITY"),
      hook("hook-2", "FEATURE_REASON"),
      hook("hook-3", "EMOTION_CAUSE"),
    ]),
  );

  assert.equal(result.readyForExpansion, false);
  assert.deepEqual(result.coveredAreas, [
    "CHARACTER_AND_MOTIVATION",
  ]);
  assert.deepEqual(result.missingAreas, [
    "ACTION_AND_CAUSALITY",
    "RELATION_AND_CHANGE",
  ]);
});

test("purpose: one resolved hook in each story area makes Coverage ready", () => {
  const result = getCoverageReadiness(
    state([
      hook("hook-1", "FEATURE_REASON", "ANSWERED"),
      hook("hook-2", "ACTION_PROCESS", "UNCERTAIN"),
      hook("hook-3", "RELATION_CHANGE", "CLOSED"),
    ]),
  );

  assert.equal(result.readyForExpansion, true);
  assert.deepEqual(result.missingAreas, []);
});

test("purpose: the current child answer can complete the final missing area in the same turn", () => {
  const hooks = [
    hook("hook-1", "FEATURE_REASON"),
    hook("hook-2", "ACTION_PROCESS"),
    hook("hook-3", "RELATION_CHANGE", "COVERAGE_ASKED"),
  ];
  const pending = state(hooks, {
    activeHookId: "hook-3",
    nextHookId: 4,
    lastUpdatedTurnId: 3,
  });

  assert.equal(
    getCoverageReadiness(pending).readyForExpansion,
    false,
  );
  assert.equal(
    getCoverageReadiness(pending, "ANSWERED").readyForExpansion,
    true,
  );
});

test("purpose: I-don't-know closes an attempted area instead of forcing repeated interrogation", () => {
  const hooks = [
    hook("hook-1", "FEATURE_REASON"),
    hook("hook-2", "ACTION_PROCESS"),
    hook("hook-3", "RELATION_CHANGE", "COVERAGE_ASKED"),
  ];
  const pending = state(hooks, {
    activeHookId: "hook-3",
    nextHookId: 4,
    lastUpdatedTurnId: 3,
  });

  assert.equal(
    getCoverageReadiness(pending, "UNCERTAIN").readyForExpansion,
    true,
  );
});
