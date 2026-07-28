import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  countQuestionMarks,
  MOVE_CATALOG,
  resolveDialogueDecision,
  updateDialoguePolicyState,
} from "../src/lib/dialogue-policy.ts";
import {
  INITIAL_V01_STATE,
  mergeMemoryUpdate,
  normalizeV01State,
  parseModelTurn,
} from "../src/lib/v01.ts";

const catalog = readJson("./fixtures/dual_value_cases.json");
const replayFixture = readJson("./fixtures/creativity_replay_cases.json");
const replayCaseIds = [
  ...catalog.cases
    .filter((behaviorCase) => behaviorCase.category === "CRE")
    .map((behaviorCase) => behaviorCase.id),
  "FLOW-008",
  "FLOW-009",
  "FLOW-010",
  "FLOW-011",
];
const caseById = new Map(
  catalog.cases.map((behaviorCase) => [behaviorCase.id, behaviorCase]),
);

test("every CRE and stuck-support product case has one offline replay", () => {
  const replayIds = replayFixture.replays.map((replay) => replay.id);
  assert.equal(new Set(replayIds).size, replayCaseIds.length);
  assert.deepEqual([...replayIds].sort(), [...replayCaseIds].sort());
});

for (const replay of replayFixture.replays) {
  const behaviorCase = caseById.get(replay.id);
  test(`${replay.id} | ${behaviorCase?.purpose ?? "missing product case"}`, () => {
    assert.ok(behaviorCase, `${replay.id} is missing from product catalog`);

    const previousState = normalizeV01State({
      ...INITIAL_V01_STATE,
      ...replay.initialPolicyState,
      activeFacts: behaviorCase.activeFacts,
      activeEvents: behaviorCase.activeEvents,
    });
    const parseResult = parseModelTurn(JSON.stringify(replay.modelOutput));
    assert.equal(parseResult.status, "ok", `${replay.id} parser result`);
    assert.ok(parseResult.parsed);

    const parsed = parseResult.parsed;
    const resolution = resolveDialogueDecision({
      currentMessage: behaviorCase.childText,
      currentState: previousState,
      turnAnalysis: parsed.turnAnalysis,
      proposedDecision: parsed.proposedDecision,
      memoryUpdate: parsed.memoryUpdate,
      shouldFinish: parsed.shouldFinish,
      proposedReply: parsed.reply,
    });
    const merged = mergeMemoryUpdate(
      previousState,
      parsed.memoryUpdate,
      resolution.decision.selectedMove,
      replay.turnId,
    );
    assert.equal(merged.applied, true, `${replay.id} state application`);

    const finalState = updateDialoguePolicyState(
      merged.state,
      resolution.decision,
      resolution.reply,
      parsed.turnAnalysis,
    );

    assertProductExpectations({
      behaviorCase,
      parsed,
      resolution,
      previousState,
      finalState,
      replay,
    });
  });
}

function assertProductExpectations({
  behaviorCase,
  parsed,
  resolution,
  previousState,
  finalState,
  replay,
}) {
  const expected = behaviorCase.expected;
  const decision = resolution.decision;

  for (const [field, actual] of [
    ["primaryGoal", decision.primaryGoal],
    ["selectedMove", decision.selectedMove],
    ["creativeDimension", decision.creativeDimension],
    ["questionBudget", decision.questionBudget],
    ["supportLevel", decision.supportLevel],
  ]) {
    if (Object.hasOwn(expected, field)) {
      assert.equal(actual, expected[field], `${behaviorCase.id}.${field}`);
    }
  }
  if (expected.anchor) {
    assert.equal(decision.anchor, expected.anchor);
  }
  if (expected.memoryUnchanged) {
    assert.deepEqual(finalState.activeFacts, previousState.activeFacts);
    assert.deepEqual(finalState.activeEvents, previousState.activeEvents);
  }
  if (expected.factsToAddContains) {
    assert.equal(
      parsed.memoryUpdate.factsToAdd.includes(expected.factsToAddContains),
      true,
    );
  }
  if (Object.hasOwn(expected, "stuckStreak")) {
    assert.equal(finalState.stuckStreak, expected.stuckStreak);
  }

  assert.equal(
    countQuestionMarks(resolution.reply) <= decision.questionBudget,
    true,
    `${behaviorCase.id} exceeded question budget`,
  );
  assert.deepEqual(
    finalState.activeFacts.map((fact) => fact.id),
    replay.expectedFinal.factIds,
  );
  assert.deepEqual(
    finalState.activeFacts.map((fact) => fact.text),
    replay.expectedFinal.factTexts,
  );
  assert.deepEqual(finalState.activeEvents, replay.expectedFinal.events);

  if (Object.hasOwn(replay.expectedFinal, "stuckStreak")) {
    assert.equal(finalState.stuckStreak, replay.expectedFinal.stuckStreak);
  }

  if (decision.primaryGoal === "CREATIVITY" && decision.accepted) {
    assert.equal(MOVE_CATALOG[decision.selectedMove].isCreative, true);
    assert.ok(decision.creativeDimension);
    assert.equal(
      finalState.exploredCreativeDimensions.includes(
        decision.creativeDimension,
      ),
      true,
    );
  }

  if (replay.suggestionMarkers) {
    assert.equal(
      replay.suggestionMarkers.filter((marker) =>
        resolution.reply.includes(marker)
      ).length,
      expected.maximumSuggestionCount,
    );
  }

  const finalMemoryText = JSON.stringify({
    activeFacts: finalState.activeFacts,
    activeEvents: finalState.activeEvents,
  });
  for (const excludedTerm of replay.expectedFinal.excludedMemoryTerms) {
    assert.equal(
      finalMemoryText.includes(excludedTerm),
      false,
      `${behaviorCase.id} leaked system suggestion: ${excludedTerm}`,
    );
  }

  if (behaviorCase.forbidden.includes("reply_only_还有呢")) {
    assert.notEqual(resolution.reply.trim(), "还有呢？");
    assert.notEqual(resolution.reply.trim(), "还有呢?");
  }
  if (behaviorCase.forbidden.includes("reply_only_然后呢")) {
    assert.notEqual(resolution.reply.trim(), "然后呢？");
    assert.notEqual(resolution.reply.trim(), "然后呢?");
  }
  if (behaviorCase.forbidden.includes("creative_move")) {
    assert.equal(MOVE_CATALOG[decision.selectedMove].isCreative, false);
  }
}

function readJson(relativePath) {
  const url = new URL(relativePath, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}
