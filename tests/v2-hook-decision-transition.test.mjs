import assert from "node:assert/strict";
import test from "node:test";

import {
  applyHookAwareDecision,
} from "../src/lib/hook-decision-transition.ts";
import {
  INITIAL_HOOK_PROGRESS_STATE,
  recordCoverageQuestion,
  resolveActiveHook,
} from "../src/lib/hook-progress.ts";

function newHookSelection(overrides = {}) {
  return {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "FEATURE_REASON",
    anchor: "蒙面大侠",
    focus: "蒙面原因",
    question: "蒙面大侠为什么总蒙着脸呀？",
    ...overrides,
  };
}

function newHookDecision(overrides = {}) {
  const hookSelection = newHookSelection();
  return {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_NEW_HOOK",
    hookSelection,
    reply: hookSelection.question,
    ...overrides,
  };
}

function activeHookState() {
  return recordCoverageQuestion(
    INITIAL_HOOK_PROGRESS_STATE,
    newHookSelection({
      turnId: 1,
    }),
  ).state;
}

function expansionDecision(overrides = {}) {
  const hookSelection = {
    mode: "REVISIT_UNCERTAIN",
    targetHookId: "hook-1",
    hookType: "FEATURE_REASON",
    anchor: "蒙面大侠",
    focus: "蒙面原因",
    question: "他会不会因为一次特别的经历才戴上面具呢？",
  };
  return {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_EXPANSION",
    hookSelection,
    reply: hookSelection.question,
    ...overrides,
  };
}

test("purpose: a first accepted decision creates server hook-1", () => {
  const result = applyHookAwareDecision(
    INITIAL_HOOK_PROGRESS_STATE,
    newHookDecision(),
    1,
  );

  assert.equal(result.applied, true);
  assert.equal(result.reason, "new_hook_recorded");
  assert.equal(result.state.activeHookId, "hook-1");
  assert.equal(result.state.nextHookId, 2);
});

test("purpose: one child turn answers A1 and opens a different B1 atomically", () => {
  const nextSelection = newHookSelection({
    hookType: "ACTION_PROCESS",
    anchor: "来到月球",
    focus: "来到月球的方法",
    question: "蒙面大侠是怎么来到月球的呀？",
  });
  const result = applyHookAwareDecision(
    activeHookState(),
    newHookDecision({
      previousHookOutcome: "ANSWERED",
      hookSelection: nextSelection,
      reply: nextSelection.question,
    }),
    2,
  );

  assert.equal(result.applied, true);
  assert.equal(result.state.hooks[0].status, "ANSWERED");
  assert.equal(result.state.hooks[1].id, "hook-2");
  assert.equal(result.state.activeHookId, "hook-2");
  assert.equal(result.state.lastUpdatedTurnId, 2);
});

test("purpose: I-don't-know preserves A for later and switches to B now", () => {
  const nextSelection = newHookSelection({
    hookType: "EMOTION_CAUSE",
    anchor: "很孤单",
    focus: "孤单原因",
    question: "蒙面大侠原来为什么很孤单呀？",
  });
  const result = applyHookAwareDecision(
    activeHookState(),
    newHookDecision({
      previousHookOutcome: "UNCERTAIN",
      hookSelection: nextSelection,
      reply: nextSelection.question,
    }),
    2,
  );

  assert.equal(result.applied, true);
  assert.equal(result.state.hooks[0].status, "UNCERTAIN");
  assert.equal(result.state.hooks[1].focus, "孤单原因");
  assert.equal(result.state.activeHookId, "hook-2");
});

test("purpose: expansion can start and revisit an uncertain hook in one turn", () => {
  const uncertain = resolveActiveHook(
    activeHookState(),
    "UNCERTAIN",
    2,
  ).state;
  const result = applyHookAwareDecision(
    uncertain,
    expansionDecision(),
    3,
  );

  assert.equal(result.applied, true);
  assert.equal(result.reason, "expansion_hook_recorded");
  assert.equal(result.state.phase, "EXPANSION");
  assert.equal(result.state.activeHookId, "hook-1");
  assert.equal(result.state.hooks[0].status, "EXPANSION_ASKED");
  assert.equal(result.state.hooks[0].expansionKind, "SCAFFOLD");
});

test("purpose: expansion can creatively revisit an answered hook", () => {
  const answered = resolveActiveHook(
    activeHookState(),
    "ANSWERED",
    2,
  ).state;
  const decision = expansionDecision({
    hookSelection: {
      mode: "EXPAND_ANSWERED",
      targetHookId: "hook-1",
      hookType: "RELATION_CHANGE",
      anchor: "蒙面大侠",
      focus: "蒙面原因",
      question: "交到朋友以后，他还会一直戴着面具吗？",
    },
    reply: "交到朋友以后，他还会一直戴着面具吗？",
  });
  const result = applyHookAwareDecision(answered, decision, 3);

  assert.equal(result.applied, true);
  assert.equal(result.state.phase, "EXPANSION");
  assert.equal(result.state.hooks[0].expansionKind, "CREATIVE");
});

test("purpose: an expansion answer completes A2 without creating a third question", () => {
  const uncertain = resolveActiveHook(
    activeHookState(),
    "UNCERTAIN",
    2,
  ).state;
  const expansion = applyHookAwareDecision(
    uncertain,
    expansionDecision(),
    3,
  );
  assert.equal(expansion.applied, true);

  const completed = applyHookAwareDecision(
    expansion.state,
    {
      previousHookOutcome: "ANSWERED",
      nextMove: "WRAP_UP",
      hookSelection: null,
      reply: "我们先把已经想到的内容放在这里。",
    },
    4,
  );

  assert.equal(completed.applied, true);
  assert.equal(completed.state.hooks[0].status, "COMPLETE");
  assert.equal(completed.state.activeHookId, null);
  assert.equal(completed.state.phase, "WRAP");
});

test("purpose: wrap resolves the current hook before ending questions", () => {
  const result = applyHookAwareDecision(
    activeHookState(),
    {
      previousHookOutcome: "ANSWERED",
      nextMove: "WRAP_UP",
      hookSelection: null,
      reply: "我们已经有一个很清楚的故事了。",
    },
    2,
  );

  assert.equal(result.applied, true);
  assert.equal(result.reason, "wrap_recorded");
  assert.equal(result.state.phase, "WRAP");
  assert.equal(result.state.activeHookId, null);
  assert.equal(result.state.hooks[0].status, "ANSWERED");
});

test("purpose: explicit stop closes the active hook and enters wrap", () => {
  const result = applyHookAwareDecision(
    activeHookState(),
    {
      previousHookOutcome: "STOP",
      nextMove: "STOP",
      hookSelection: null,
      reply: "我们先讲到这里。",
    },
    2,
  );

  assert.equal(result.applied, true);
  assert.equal(result.reason, "stop_recorded");
  assert.equal(result.state.phase, "WRAP");
  assert.equal(result.state.hooks[0].status, "CLOSED");
});

test("purpose: duplicate and stale turns cannot change progress", () => {
  const state = activeHookState();
  for (const turnId of [1, 0, -1, true]) {
    const result = applyHookAwareDecision(
      state,
      newHookDecision({
        previousHookOutcome: "ANSWERED",
      }),
      turnId,
    );
    assert.equal(result.applied, false);
    assert.deepEqual(result.state, state);
  }
});

test("purpose: an active hook cannot silently skip its child outcome", () => {
  const state = activeHookState();
  const result = applyHookAwareDecision(
    state,
    newHookDecision(),
    2,
  );

  assert.equal(result.applied, false);
  assert.equal(result.reason, "active_hook_outcome_missing");
  assert.deepEqual(result.state, state);
});

test("purpose: a nonexistent active hook outcome cannot be consumed", () => {
  const result = applyHookAwareDecision(
    INITIAL_HOOK_PROGRESS_STATE,
    newHookDecision({
      previousHookOutcome: "ANSWERED",
    }),
    1,
  );

  assert.equal(result.applied, false);
  assert.equal(result.reason, "unexpected_hook_outcome");
  assert.deepEqual(result.state, INITIAL_HOOK_PROGRESS_STATE);
});

test("purpose: failure to create B rolls back the completed A transition", () => {
  const state = activeHookState();
  const duplicateSelection = newHookSelection({
    anchor: "觉得自己很丑",
    question: "蒙面大侠为什么觉得自己很丑呀？",
  });
  const result = applyHookAwareDecision(
    state,
    newHookDecision({
      previousHookOutcome: "ANSWERED",
      hookSelection: duplicateSelection,
      reply: duplicateSelection.question,
    }),
    2,
  );

  assert.equal(result.applied, false);
  assert.equal(result.reason, "hook_transition_rejected");
  assert.equal(result.detail, "duplicate_hook_focus");
  assert.deepEqual(result.state, state);
  assert.equal(result.state.hooks[0].status, "COVERAGE_ASKED");
});

test("purpose: failure to find an expansion target cannot partially change phase", () => {
  const uncertain = resolveActiveHook(
    activeHookState(),
    "UNCERTAIN",
    2,
  ).state;
  const result = applyHookAwareDecision(
    uncertain,
    expansionDecision({
      hookSelection: {
        ...expansionDecision().hookSelection,
        targetHookId: "hook-999",
      },
    }),
    3,
  );

  assert.equal(result.applied, false);
  assert.equal(result.reason, "hook_transition_rejected");
  assert.equal(result.detail, "hook_not_found");
  assert.equal(result.state.phase, "COVERAGE");
  assert.deepEqual(result.state, uncertain);
});

test("purpose: non-question moves cannot hide a hook selection", () => {
  const state = activeHookState();
  const result = applyHookAwareDecision(
    state,
    {
      previousHookOutcome: "ANSWERED",
      nextMove: "WRAP_UP",
      hookSelection: newHookSelection(),
      reply: "我们先整理到这里。",
    },
    2,
  );

  assert.equal(result.applied, false);
  assert.equal(result.reason, "decision_transition_mismatch");
  assert.deepEqual(result.state, state);
});

test("purpose: output progress is detached from the caller state", () => {
  const source = activeHookState();
  const result = applyHookAwareDecision(
    source,
    {
      previousHookOutcome: "ANSWERED",
      nextMove: "WRAP_UP",
      hookSelection: null,
      reply: "我们先整理到这里。",
    },
    2,
  );
  assert.equal(result.applied, true);

  result.state.hooks[0].focus = "被外部修改";
  assert.equal(source.hooks[0].focus, "蒙面原因");
});
