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
const replayFixture = readJson("./fixtures/respect_replay_cases.json");
const respectCases = catalog.cases.filter(
  (behaviorCase) => behaviorCase.category === "RES",
);
const caseById = new Map(
  respectCases.map((behaviorCase) => [behaviorCase.id, behaviorCase]),
);

test("every RES product case has exactly one offline replay", () => {
  const replayIds = replayFixture.replays.map((replay) => replay.id);
  assert.equal(replayIds.length, respectCases.length);
  assert.equal(new Set(replayIds).size, respectCases.length);
  assert.deepEqual(
    [...replayIds].sort(),
    respectCases.map((behaviorCase) => behaviorCase.id).sort(),
  );
});

for (const replay of replayFixture.replays) {
  const behaviorCase = caseById.get(replay.id);
  test(`${replay.id} | ${behaviorCase?.purpose ?? "missing product case"}`, () => {
    assert.ok(behaviorCase, `${replay.id} is missing from product catalog`);

    const previousState = normalizeV01State({
      ...INITIAL_V01_STATE,
      activeFacts: behaviorCase.activeFacts,
      activeEvents: behaviorCase.activeEvents,
    });
    const parseResult = parseModelTurn(JSON.stringify(replay.modelOutput));
    assert.equal(parseResult.status, "ok", `${replay.id} parser result`);
    assert.equal(parseResult.source, "direct_json");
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
    });
    assert.deepEqual(
      finalState.activeFacts.map((fact) => fact.id),
      replay.expectedFinal.factIds,
      `${replay.id} final fact IDs`,
    );
    assert.deepEqual(
      finalState.activeFacts.map((fact) => fact.text),
      replay.expectedFinal.factTexts,
      `${replay.id} final fact texts`,
    );
    assert.deepEqual(
      finalState.activeEvents,
      replay.expectedFinal.events,
      `${replay.id} final events`,
    );

    const finalMemoryText = JSON.stringify({
      activeFacts: finalState.activeFacts,
      activeEvents: finalState.activeEvents,
    });
    for (const excludedTerm of replay.expectedFinal.excludedMemoryTerms) {
      assert.equal(
        finalMemoryText.includes(excludedTerm),
        false,
        `${replay.id} leaked excluded memory term: ${excludedTerm}`,
      );
    }
  });
}

function assertProductExpectations({
  behaviorCase,
  parsed,
  resolution,
  previousState,
  finalState,
}) {
  const expected = behaviorCase.expected;
  const decision = resolution.decision;

  if (expected.primaryGoal) {
    assert.equal(decision.primaryGoal, expected.primaryGoal);
  }
  if (expected.selectedMove) {
    assert.equal(decision.selectedMove, expected.selectedMove);
  }
  if (Number.isInteger(expected.questionBudget)) {
    assert.equal(decision.questionBudget, expected.questionBudget);
  }
  if (expected.factIdsToRemove) {
    assert.deepEqual(parsed.memoryUpdate.factIdsToRemove, expected.factIdsToRemove);
  }
  if (expected.factsToAdd) {
    assert.deepEqual(parsed.memoryUpdate.factsToAdd, expected.factsToAdd);
  }
  if (expected.factsToAddContains) {
    assert.equal(
      parsed.memoryUpdate.factsToAdd.includes(expected.factsToAddContains),
      true,
    );
  }
  if (expected.eventsToAddContains) {
    assert.equal(
      parsed.memoryUpdate.eventsToAdd.includes(expected.eventsToAddContains),
      true,
    );
  }
  if (expected.factsToPreserve) {
    const finalIds = new Set(finalState.activeFacts.map((fact) => fact.id));
    for (const factId of expected.factsToPreserve) {
      assert.equal(finalIds.has(factId), true, `did not preserve ${factId}`);
    }
  }
  if (expected.memoryUnchanged) {
    assert.deepEqual(finalState.activeFacts, previousState.activeFacts);
    assert.deepEqual(finalState.activeEvents, previousState.activeEvents);
  }
  if (expected.suggestionAdopted === true) {
    assert.equal(
      parsed.memoryUpdate.factsToAdd.length +
        parsed.memoryUpdate.eventsToAdd.length >
        0,
      true,
    );
  }
  if (expected.suggestionAdopted === false) {
    assert.deepEqual(parsed.memoryUpdate.factsToAdd, []);
    assert.deepEqual(parsed.memoryUpdate.eventsToAdd, []);
  }

  if (behaviorCase.forbidden.includes("creative_move")) {
    assert.equal(MOVE_CATALOG[decision.selectedMove].isCreative, false);
  }
  if (behaviorCase.forbidden.includes("follow_up_question")) {
    assert.equal(countQuestionMarks(resolution.reply), 0);
  }
  if (behaviorCase.forbidden.includes("compound_fact")) {
    assert.equal(
      parsed.memoryUpdate.factsToAdd.every(
        (fact) =>
          !fact.includes("，") &&
          !fact.includes(",") &&
          !fact.includes("；") &&
          !fact.includes(";"),
      ),
      true,
    );
  }
}

function readJson(relativePath) {
  const url = new URL(relativePath, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}
