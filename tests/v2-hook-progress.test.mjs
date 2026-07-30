import assert from "node:assert/strict";
import test from "node:test";

import {
  INITIAL_HOOK_PROGRESS_STATE,
  normalizeHookProgressState,
  recordCoverageQuestion,
  recordExpansionQuestion,
  resolveActiveHook,
  startExpansionPhase,
  startWrapPhase,
} from "../src/lib/hook-progress.ts";

function coverageInput(overrides = {}) {
  return {
    hookType: "FEATURE_REASON",
    anchor: "蒙着脸",
    focus: "蒙面原因",
    question: "蒙面大侠为什么总蒙着脸呀？",
    turnId: 1,
    ...overrides,
  };
}

function recordFirstHook() {
  return recordCoverageQuestion(
    INITIAL_HOOK_PROGRESS_STATE,
    coverageInput(),
  ).state;
}

test("purpose: the server creates a stable hook ID for the first coverage question", () => {
  const result = recordCoverageQuestion(
    INITIAL_HOOK_PROGRESS_STATE,
    coverageInput(),
  );

  assert.equal(result.applied, true);
  assert.equal(result.reason, "coverage_hook_recorded");
  assert.equal(result.state.activeHookId, "hook-1");
  assert.equal(result.state.nextHookId, 2);
  assert.equal(result.state.hooks[0].status, "COVERAGE_ASKED");
});

test("purpose: a child answer completes A1 and clears it before B1", () => {
  const result = resolveActiveHook(recordFirstHook(), "ANSWERED", 2);

  assert.equal(result.applied, true);
  assert.equal(result.state.activeHookId, null);
  assert.equal(result.state.hooks[0].status, "ANSWERED");
});

test("purpose: I-don't-know preserves the hook for later support and switches away now", () => {
  const result = resolveActiveHook(recordFirstHook(), "UNCERTAIN", 2);

  assert.equal(result.applied, true);
  assert.equal(result.state.activeHookId, null);
  assert.equal(result.state.hooks[0].status, "UNCERTAIN");
  assert.equal(result.state.phase, "COVERAGE");
});

test("purpose: coverage cannot recursively open the same semantic focus again", () => {
  const answered = resolveActiveHook(
    recordFirstHook(),
    "ANSWERED",
    2,
  ).state;
  const result = recordCoverageQuestion(
    answered,
    coverageInput({
      anchor: "觉得自己很丑",
      question: "蒙面大侠为什么会觉得自己很丑呀？",
      turnId: 3,
    }),
  );

  assert.equal(result.applied, false);
  assert.equal(result.reason, "duplicate_hook_focus");
  assert.deepEqual(result.state, answered);
});

test("purpose: after A1 is answered, a genuinely different B1 can be asked", () => {
  const answered = resolveActiveHook(
    recordFirstHook(),
    "ANSWERED",
    2,
  ).state;
  const result = recordCoverageQuestion(answered, {
    hookType: "ACTION_PROCESS",
    anchor: "来到月球",
    focus: "来到月球的方法",
    question: "蒙面大侠是怎么来到月球的呀？",
    turnId: 3,
  });

  assert.equal(result.applied, true);
  assert.equal(result.state.activeHookId, "hook-2");
  assert.equal(result.state.hooks[1].focus, "来到月球的方法");
});

test("purpose: one child turn can resolve A1 and open B1 without inventing another turn", () => {
  const afterA = resolveActiveHook(
    recordFirstHook(),
    "ANSWERED",
    2,
  ).state;
  const result = recordCoverageQuestion(afterA, {
    hookType: "ACTION_PROCESS",
    anchor: "来到月球",
    focus: "来到月球的方法",
    question: "蒙面大侠是怎么来到月球的呀？",
    turnId: 2,
  });

  assert.equal(result.applied, true);
  assert.equal(result.state.lastUpdatedTurnId, 2);
  assert.equal(result.state.activeHookId, "hook-2");

  const duplicateQuestion = recordCoverageQuestion(result.state, {
    hookType: "EMOTION_CAUSE",
    anchor: "很孤单",
    focus: "孤单原因",
    question: "蒙面大侠原来为什么很孤单呀？",
    turnId: 2,
  });
  assert.equal(duplicateQuestion.applied, false);
  assert.equal(duplicateQuestion.reason, "stale_turn");
});

test("purpose: expansion can revisit an uncertain hook with one scaffold", () => {
  const uncertain = resolveActiveHook(
    recordFirstHook(),
    "UNCERTAIN",
    2,
  ).state;
  const expansion = startExpansionPhase(uncertain, 3).state;
  const result = recordExpansionQuestion(expansion, {
    targetHookId: "hook-1",
    question: "他会不会用特殊本领，或者乘特别的交通工具来呢？",
    turnId: 4,
  });

  assert.equal(result.applied, true);
  assert.equal(result.state.activeHookId, "hook-1");
  assert.equal(result.state.hooks[0].status, "EXPANSION_ASKED");
  assert.equal(result.state.hooks[0].expansionKind, "SCAFFOLD");
});

test("purpose: coverage can end and expansion can start within the same child turn", () => {
  const uncertain = resolveActiveHook(
    recordFirstHook(),
    "UNCERTAIN",
    2,
  ).state;
  const expansion = startExpansionPhase(uncertain, 2);
  const scaffold = recordExpansionQuestion(expansion.state, {
    targetHookId: "hook-1",
    question: "他会不会用特殊本领，或者乘特别的交通工具来呢？",
    turnId: 2,
  });

  assert.equal(expansion.applied, true);
  assert.equal(scaffold.applied, true);
  assert.equal(scaffold.state.phase, "EXPANSION");
  assert.equal(scaffold.state.activeHookId, "hook-1");
});

test("purpose: expansion may creatively revisit an answered hook without treating it as coverage", () => {
  const answered = resolveActiveHook(
    recordFirstHook(),
    "ANSWERED",
    2,
  ).state;
  const expansion = startExpansionPhase(answered, 3).state;
  const result = recordExpansionQuestion(expansion, {
    targetHookId: "hook-1",
    question: "交到朋友以后，他还会一直戴着面具吗？",
    turnId: 4,
  });

  assert.equal(result.applied, true);
  assert.equal(result.state.hooks[0].expansionKind, "CREATIVE");
});

test("purpose: saying I-don't-know after a scaffold closes that hook instead of creating B3", () => {
  const uncertain = resolveActiveHook(
    recordFirstHook(),
    "UNCERTAIN",
    2,
  ).state;
  const expansion = startExpansionPhase(uncertain, 3).state;
  const scaffolded = recordExpansionQuestion(expansion, {
    targetHookId: "hook-1",
    question: "他会不会用特殊本领，或者乘特别的交通工具来呢？",
    turnId: 4,
  }).state;
  const result = resolveActiveHook(scaffolded, "UNCERTAIN", 5);

  assert.equal(result.applied, true);
  assert.equal(result.state.activeHookId, null);
  assert.equal(result.state.hooks[0].status, "CLOSED");
});

test("purpose: no global question count blocks a new valuable story area", () => {
  let state = INITIAL_HOOK_PROGRESS_STATE;

  for (let index = 1; index <= 12; index += 1) {
    const asked = recordCoverageQuestion(state, {
      hookType: "CAUSAL_LINK",
      anchor: `事件${index}`,
      focus: `故事区域${index}`,
      question: `事件${index}是怎么发生的呀？`,
      turnId: index * 2 - 1,
    });
    assert.equal(asked.applied, true);
    state = resolveActiveHook(
      asked.state,
      "ANSWERED",
      index * 2,
    ).state;
  }

  assert.equal(state.hooks.length, 12);
  assert.equal(state.hooks.every((hook) => hook.status === "ANSWERED"), true);
});

test("purpose: stale updates and invalid target IDs cannot corrupt progress", () => {
  const answered = resolveActiveHook(
    recordFirstHook(),
    "ANSWERED",
    2,
  ).state;
  const stale = recordCoverageQuestion(
    answered,
    coverageInput({
      focus: "新的区域",
      turnId: 1,
    }),
  );
  assert.equal(stale.applied, false);
  assert.equal(stale.reason, "stale_turn");
  assert.deepEqual(stale.state, answered);

  const expansion = startExpansionPhase(answered, 3).state;
  const missing = recordExpansionQuestion(expansion, {
    targetHookId: "hook-999",
    question: "这个故事点还可能发生什么变化呢？",
    turnId: 4,
  });
  assert.equal(missing.applied, false);
  assert.equal(missing.reason, "hook_not_found");
});

test("purpose: explicit stop moves the progress state directly to wrap", () => {
  const result = resolveActiveHook(recordFirstHook(), "STOP", 2);

  assert.equal(result.applied, true);
  assert.equal(result.state.phase, "WRAP");
  assert.equal(result.state.hooks[0].status, "CLOSED");
});

test("purpose: normalization returns detached valid progress and advances IDs", () => {
  const source = {
    phase: "COVERAGE",
    activeHookId: null,
    nextHookId: 1,
    lastUpdatedTurnId: 6,
    hooks: [
      {
        id: "hook-4",
        hookType: "EMOTION_CAUSE",
        anchor: "很孤单",
        focus: "孤单原因",
        coverageQuestion: "他原来为什么很孤单呀？",
        coverageTurnId: 5,
        status: "ANSWERED",
        expansionKind: null,
        expansionQuestion: null,
        lastUpdatedTurnId: 6,
      },
    ],
  };
  const normalized = normalizeHookProgressState(source);

  assert.equal(normalized.nextHookId, 5);
  assert.equal(normalized.lastUpdatedTurnId, 6);
  normalized.hooks[0].focus = "被测试修改";
  assert.equal(source.hooks[0].focus, "孤单原因");
});

test("purpose: normalization cannot make an existing hook look newer than the state clock", () => {
  const normalized = normalizeHookProgressState({
    phase: "COVERAGE",
    activeHookId: null,
    nextHookId: 1,
    lastUpdatedTurnId: 0,
    hooks: [
      {
        id: "hook-3",
        hookType: "ACTION_PROCESS",
        anchor: "来到月球",
        focus: "来到月球的方法",
        coverageQuestion: "他是怎么来到月球的呀？",
        coverageTurnId: 5,
        status: "ANSWERED",
        expansionKind: null,
        expansionQuestion: null,
        lastUpdatedTurnId: 6,
      },
    ],
  });

  assert.equal(normalized.lastUpdatedTurnId, 6);
  assert.equal(normalized.nextHookId, 4);
});

test("purpose: wrap can begin whenever no valuable hook remains, without a count threshold", () => {
  const answered = resolveActiveHook(
    recordFirstHook(),
    "ANSWERED",
    2,
  ).state;
  const result = startWrapPhase(answered, 3);

  assert.equal(result.applied, true);
  assert.equal(result.state.phase, "WRAP");
});
