import assert from "node:assert/strict";
import test from "node:test";

import {
  assessHookAwareDecision,
  parseHookAwareTurnDecision,
} from "../src/lib/hook-decision.ts";
import {
  INITIAL_HOOK_PROGRESS_STATE,
  recordCoverageQuestion,
  resolveActiveHook,
  startExpansionPhase,
} from "../src/lib/hook-progress.ts";

const BASE_CONTEXT = {
  childText:
    "蒙面大侠觉得很孤单，所以来到月球，后来和亮亮成了好朋友。",
  history: [],
  scenario: {
    id: "scenario-offline",
    background: "亮亮住在月球上，他想找到一个朋友。",
    creativeTask: "设计一位可能成为亮亮朋友的角色。",
  },
  hookProgress: INITIAL_HOOK_PROGRESS_STATE,
  explicitStop: false,
};

function newHookDecision(overrides = {}) {
  return {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_NEW_HOOK",
    hookSelection: {
      mode: "NEW_COVERAGE",
      targetHookId: null,
      hookType: "ACTION_PROCESS",
      anchor: "来到月球",
      focus: "来到月球的方法",
      question: "蒙面大侠是怎么来到月球的呀？",
    },
    reply: "蒙面大侠是怎么来到月球的呀？",
    ...overrides,
  };
}

function stateWithActiveHook() {
  return recordCoverageQuestion(
    INITIAL_HOOK_PROGRESS_STATE,
    {
      hookType: "FEATURE_REASON",
      anchor: "蒙面大侠",
      focus: "蒙面原因",
      question: "蒙面大侠为什么总蒙着脸呀？",
      turnId: 1,
    },
  ).state;
}

function coverageReadyAfterCurrentAnswer() {
  return {
    phase: "COVERAGE",
    activeHookId: "hook-3",
    nextHookId: 4,
    lastUpdatedTurnId: 3,
    hooks: [
      {
        id: "hook-1",
        hookType: "FEATURE_REASON",
        anchor: "蒙面大侠的面罩",
        focus: "蒙面原因",
        coverageQuestion: "蒙面大侠为什么总蒙着脸呀？",
        coverageAnswerText: "因为他不愿意露出脸。",
        coverageTurnId: 1,
        status: "ANSWERED",
        expansionKind: null,
        expansionQuestion: null,
        lastUpdatedTurnId: 2,
      },
      {
        id: "hook-2",
        hookType: "ACTION_PROCESS",
        anchor: "来到月球",
        focus: "来到月球的方法",
        coverageQuestion: "蒙面大侠是怎么来到月球的呀？",
        coverageAnswerText: "他坐火箭来的。",
        coverageTurnId: 2,
        status: "ANSWERED",
        expansionKind: null,
        expansionQuestion: null,
        lastUpdatedTurnId: 3,
      },
      {
        id: "hook-3",
        hookType: "RELATION_CHANGE",
        anchor: "成为朋友",
        focus: "成为朋友的过程",
        coverageQuestion: "他们是怎么成为朋友的呀？",
        coverageAnswerText: null,
        coverageTurnId: 3,
        status: "COVERAGE_ASKED",
        expansionKind: null,
        expansionQuestion: null,
        lastUpdatedTurnId: 3,
      },
    ],
  };
}

test("purpose: the simplified contract accepts one new grounded story hook", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(newHookDecision()),
  );

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessHookAwareDecision(result.decision, BASE_CONTEXT),
    {
      accepted: true,
      reason: "new_hook_allowed",
    },
  );
});

test("purpose: a semantic anchor paraphrase cannot hide a valid Coverage question", () => {
  const decision = newHookDecision();
  decision.hookSelection.anchor = "模型对当前故事点的简短概括";
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessHookAwareDecision(result.decision, BASE_CONTEXT),
    {
      accepted: true,
      reason: "new_hook_allowed",
    },
  );
});

test("purpose: a stable child-given character label cannot trigger another name question", () => {
  const decision = newHookDecision({
    hookSelection: {
      mode: "NEW_COVERAGE",
      targetHookId: null,
      hookType: "CHARACTER_IDENTITY",
      anchor: "蒙面大侠",
      focus: "蒙面大侠的名字",
      question: "那这个蒙面大侠叫什么名字呀？",
    },
    reply: "那这个蒙面大侠叫什么名字呀？",
  });

  assert.deepEqual(
    assessHookAwareDecision(decision, {
      ...BASE_CONTEXT,
      childContext:
        "亮亮遇到了一个蒙面大侠。蒙面大侠戴着面罩，后来和亮亮成了朋友。",
    }),
    {
      accepted: false,
      reason: "stable_character_label_already_available",
    },
  );
});

test("purpose: a genuinely unnamed generic character may still receive a name question", () => {
  const decision = newHookDecision({
    hookSelection: {
      mode: "NEW_COVERAGE",
      targetHookId: null,
      hookType: "CHARACTER_IDENTITY",
      anchor: "新角色",
      focus: "新角色的名字",
      question: "这个新角色叫什么名字呀？",
    },
    reply: "这个新角色叫什么名字呀？",
  });

  assert.deepEqual(
    assessHookAwareDecision(decision, {
      ...BASE_CONTEXT,
      childContext: "一个新角色来到月球，想和亮亮交朋友。",
    }),
    { accepted: true, reason: "new_hook_allowed" },
  );
});

test("purpose: an identity explicitly left as a mystery remains askable", () => {
  const decision = newHookDecision({
    hookSelection: {
      mode: "NEW_COVERAGE",
      targetHookId: null,
      hookType: "CHARACTER_IDENTITY",
      anchor: "守夜人",
      focus: "守夜人的身份",
      question: "守夜人到底是谁呀？",
    },
    reply: "守夜人到底是谁呀？",
  });

  assert.deepEqual(
    assessHookAwareDecision(decision, {
      ...BASE_CONTEXT,
      childContext: "守夜人隐藏了身份，没有人知道守夜人是谁。",
    }),
    { accepted: true, reason: "new_hook_allowed" },
  );
});

test("purpose: the new contract no longer asks the model to grade seven quality booleans", () => {
  const decision = newHookDecision();

  assert.equal("quality" in decision.hookSelection, false);
  assert.deepEqual(Object.keys(decision).sort(), [
    "hookSelection",
    "nextMove",
    "previousHookOutcome",
    "reply",
  ]);
});

test("purpose: an active A1 requires the model to report what the child did with it", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(newHookDecision()),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: stateWithActiveHook(),
    }),
    {
      accepted: false,
      reason: "active_hook_outcome_missing",
    },
  );
});

test("purpose: after A1 is answered the model may select a different B1", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        previousHookOutcome: "ANSWERED",
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: stateWithActiveHook(),
    }),
    {
      accepted: true,
      reason: "new_hook_allowed",
    },
  );
});

test("purpose: once the third story area is answered Coverage cannot create D1", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        previousHookOutcome: "ANSWERED",
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: coverageReadyAfterCurrentAnswer(),
    }),
    {
      accepted: false,
      reason: "coverage_ready_for_expansion",
    },
  );
});

test("purpose: a published Story Map target may continue Coverage after the old three-area threshold", () => {
  const selection = {
    mode: "NEW_COVERAGE",
    targetHookId: null,
    hookType: "EMOTION_CAUSE",
    anchor: "觉得很孤单",
    focus: "蒙面大侠感到孤单的原因",
    question: "蒙面大侠为什么会觉得很孤单呀？",
  };
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        previousHookOutcome: "ANSWERED",
        hookSelection: selection,
        reply: selection.question,
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: coverageReadyAfterCurrentAnswer(),
      storyMapTargetActive: true,
    }),
    {
      accepted: true,
      reason: "new_hook_allowed",
    },
  );
});

test("purpose: once Coverage is ready the same child turn may enter A2", () => {
  const decision = {
    previousHookOutcome: "ANSWERED",
    nextMove: "ASK_EXPANSION",
    hookSelection: {
      mode: "EXPAND_ANSWERED",
      targetHookId: "hook-1",
      hookType: "RELATION_CHANGE",
      anchor: "蒙面大侠的面罩",
      focus: "蒙面原因",
      question: "亮亮知道面罩的原因以后，是怎么回应他的呀？",
    },
    reply: "亮亮知道面罩的原因以后，是怎么回应他的呀？",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: coverageReadyAfterCurrentAnswer(),
    }),
    {
      accepted: true,
      reason: "existing_hook_allowed",
    },
  );
});

test("purpose: completed Coverage cannot skip the second layer by wrapping immediately", () => {
  const decision = {
    previousHookOutcome: "ANSWERED",
    nextMove: "WRAP_UP",
    hookSelection: null,
    reply: "我已经记住这个故事了。",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: coverageReadyAfterCurrentAnswer(),
    }),
    {
      accepted: false,
      reason: "coverage_ready_for_expansion",
    },
  );
});

test("purpose: a reworded question cannot reuse an existing normalized focus", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        previousHookOutcome: "ANSWERED",
        hookSelection: {
          mode: "NEW_COVERAGE",
          targetHookId: null,
          hookType: "EMOTION_CAUSE",
          anchor: "觉得自己很丑",
          focus: " 蒙 面 原 因 ",
          question: "蒙面大侠为什么觉得自己很丑呀？",
        },
        reply: "蒙面大侠为什么觉得自己很丑呀？",
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      childText: "因为他觉得自己很丑。",
      hookProgress: stateWithActiveHook(),
    }),
    {
      accepted: false,
      reason: "duplicate_hook_focus",
    },
  );
});

test("purpose: an uncertain B1 can be revisited only through its real server hook ID", () => {
  const uncertain = resolveActiveHook(
    stateWithActiveHook(),
    "UNCERTAIN",
    2,
  ).state;
  const expansion = startExpansionPhase(uncertain, 3).state;
  const decision = {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_EXPANSION",
    hookSelection: {
      mode: "REVISIT_UNCERTAIN",
      targetHookId: "hook-1",
      hookType: "FEATURE_REASON",
      anchor: "蒙面大侠",
      focus: "蒙面原因",
      question: "他会不会因为一种特别的经历才戴上面具呢？",
    },
    reply: "他会不会因为一种特别的经历才戴上面具呢？",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: expansion,
    }),
    {
      accepted: true,
      reason: "existing_hook_allowed",
    },
  );
});

test("purpose: Coverage may enter A2 only through an eligible completed A1 hook", () => {
  const answered = resolveActiveHook(
    stateWithActiveHook(),
    "ANSWERED",
    2,
  ).state;
  const decision = {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_EXPANSION",
    hookSelection: {
      mode: "EXPAND_ANSWERED",
      targetHookId: "hook-1",
      hookType: "RELATION_CHANGE",
      anchor: "蒙面大侠",
      focus: "蒙面原因",
      question: "交到朋友以后，他还会一直戴着面具吗？",
    },
    reply: "交到朋友以后，他还会一直戴着面具吗？",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: answered,
    }),
    {
      accepted: true,
      reason: "existing_hook_allowed",
    },
  );
});

test("purpose: answering A2 cannot select the same hook again as A3", () => {
  const answered = resolveActiveHook(
    stateWithActiveHook(),
    "ANSWERED",
    2,
  ).state;
  const expansion = startExpansionPhase(answered, 3).state;
  const asked = {
    ...expansion,
    activeHookId: "hook-1",
    lastUpdatedTurnId: 4,
    hooks: expansion.hooks.map((hook) => ({
      ...hook,
      status: "EXPANSION_ASKED",
      expansionKind: "CREATIVE",
      expansionQuestion: "交到朋友以后，他还会一直戴着面具吗？",
      lastUpdatedTurnId: 4,
    })),
  };
  const decision = {
    previousHookOutcome: "ANSWERED",
    nextMove: "ASK_EXPANSION",
    hookSelection: {
      mode: "EXPAND_ANSWERED",
      targetHookId: "hook-1",
      hookType: "RELATION_CHANGE",
      anchor: "交到朋友",
      focus: "蒙面原因",
      question: "摘下面具以后，他又会做什么呢？",
    },
    reply: "摘下面具以后，他又会做什么呢？",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      childText: "他会摘下面具。",
      hookProgress: asked,
    }),
    {
      accepted: false,
      reason: "target_hook_status_mismatch",
    },
  );
});

test("purpose: a model-created hook ID can never target memory", () => {
  const uncertain = resolveActiveHook(
    stateWithActiveHook(),
    "UNCERTAIN",
    2,
  ).state;
  const expansion = startExpansionPhase(uncertain, 3).state;
  const decision = {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_EXPANSION",
    hookSelection: {
      mode: "REVISIT_UNCERTAIN",
      targetHookId: "hook-999",
      hookType: "FEATURE_REASON",
      anchor: "蒙面大侠",
      focus: "蒙面原因",
      question: "他会不会因为一种特别的经历才戴上面具呢？",
    },
    reply: "他会不会因为一种特别的经历才戴上面具呢？",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: expansion,
    }),
    {
      accepted: false,
      reason: "target_hook_not_found",
    },
  );
});

test("purpose: an answered hook cannot be mislabeled as uncertain scaffolding", () => {
  const answered = resolveActiveHook(
    stateWithActiveHook(),
    "ANSWERED",
    2,
  ).state;
  const expansion = startExpansionPhase(answered, 3).state;
  const decision = {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_EXPANSION",
    hookSelection: {
      mode: "REVISIT_UNCERTAIN",
      targetHookId: "hook-1",
      hookType: "FEATURE_REASON",
      anchor: "蒙面大侠",
      focus: "蒙面原因",
      question: "他会不会因为一种特别的经历才戴上面具呢？",
    },
    reply: "他会不会因为一种特别的经历才戴上面具呢？",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: expansion,
    }),
    {
      accepted: false,
      reason: "target_hook_status_mismatch",
    },
  );
});

test("purpose: an answered hook may be selected for a distinct creative expansion", () => {
  const answered = resolveActiveHook(
    stateWithActiveHook(),
    "ANSWERED",
    2,
  ).state;
  const expansion = startExpansionPhase(answered, 3).state;
  const decision = {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "ASK_EXPANSION",
    hookSelection: {
      mode: "EXPAND_ANSWERED",
      targetHookId: "hook-1",
      hookType: "RELATION_CHANGE",
      anchor: "蒙面大侠",
      focus: "蒙面原因",
      question: "交到朋友以后，他还会一直戴着面具吗？",
    },
    reply: "交到朋友以后，他还会一直戴着面具吗？",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: expansion,
    }),
    {
      accepted: true,
      reason: "existing_hook_allowed",
    },
  );
});

test("purpose: Expansion cannot wrap while an unused story hook remains", () => {
  const answered = resolveActiveHook(
    stateWithActiveHook(),
    "ANSWERED",
    2,
  ).state;
  const expansion = startExpansionPhase(answered, 3).state;
  const decision = {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "WRAP_UP",
    hookSelection: null,
    reply: "我已经把故事记下来啦。",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: expansion,
    }),
    {
      accepted: false,
      reason: "expansion_hook_remaining",
    },
  );
});

test("purpose: Expansion may wrap after the final second-layer answer", () => {
  const answered = resolveActiveHook(
    stateWithActiveHook(),
    "ANSWERED",
    2,
  ).state;
  const expansion = startExpansionPhase(answered, 3).state;
  const asked = {
    ...expansion,
    activeHookId: "hook-1",
    lastUpdatedTurnId: 4,
    hooks: expansion.hooks.map((hook) => ({
      ...hook,
      status: "EXPANSION_ASKED",
      expansionKind: "CREATIVE",
      expansionQuestion: "亮亮知道面罩的原因后，是怎么回应他的呀？",
      lastUpdatedTurnId: 4,
    })),
  };
  const decision = {
    previousHookOutcome: "ANSWERED",
    nextMove: "WRAP_UP",
    hookSelection: null,
    reply: "我已经把故事记下来啦。",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: asked,
    }),
    {
      accepted: true,
      reason: "non_question_allowed",
    },
  );
});

test("purpose: explicit stop requires STOP and contains no hidden question", () => {
  const decision = {
    previousHookOutcome: "STOP",
    nextMove: "STOP",
    hookSelection: null,
    reply: "我们先讲到这里。",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      hookProgress: stateWithActiveHook(),
      explicitStop: true,
    }),
    {
      accepted: true,
      reason: "non_question_allowed",
    },
  );
});

test("purpose: a first-turn explicit stop is valid without an active hook", () => {
  const decision = {
    previousHookOutcome: "STOP",
    nextMove: "STOP",
    hookSelection: null,
    reply: "我们先讲到这里。",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      explicitStop: true,
    }),
    {
      accepted: true,
      reason: "non_question_allowed",
    },
  );
});

test("purpose: the model cannot stop without reporting stop evidence", () => {
  const decision = {
    previousHookOutcome: "NOT_APPLICABLE",
    nextMove: "STOP",
    hookSelection: null,
    reply: "我们先讲到这里。",
  };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "schema_error");
  assert.ok(result.issues.includes("stop_requires_stop_outcome"));
});

test("purpose: new and expansion moves cannot disguise each other's selection mode", () => {
  const disguisedExpansion = newHookDecision({
    hookSelection: {
      mode: "REVISIT_UNCERTAIN",
      targetHookId: "hook-1",
      hookType: "ACTION_PROCESS",
      anchor: "来到月球",
      focus: "来到月球的方法",
      question: "他会不会乘特别的交通工具来呢？",
    },
    reply: "他会不会乘特别的交通工具来呢？",
  });
  const expansionResult = parseHookAwareTurnDecision(
    JSON.stringify(disguisedExpansion),
  );
  assert.equal(expansionResult.status, "schema_error");
  assert.ok(
    expansionResult.issues.includes("new_move_requires_new_coverage"),
  );

  const disguisedCoverage = newHookDecision({
    nextMove: "ASK_EXPANSION",
  });
  const coverageResult = parseHookAwareTurnDecision(
    JSON.stringify(disguisedCoverage),
  );
  assert.equal(coverageResult.status, "schema_error");
  assert.ok(
    coverageResult.issues.includes(
      "expansion_move_requires_existing_hook",
    ),
  );
});

test("purpose: extra self-scoring fields are rejected instead of silently reviving complexity", () => {
  const decision = newHookDecision();
  decision.quality = { grounded: true };
  const result = parseHookAwareTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "schema_error");
  assert.ok(result.issues.includes("decision_fields_mismatch"));
});

test("purpose: one output cannot contain multiple questions or a mismatched reply", () => {
  const multiple = newHookDecision();
  multiple.hookSelection.question =
    "他怎么来到月球的？他为什么要来？";
  multiple.reply = multiple.hookSelection.question;
  const multipleResult = parseHookAwareTurnDecision(
    JSON.stringify(multiple),
  );
  assert.equal(multipleResult.status, "schema_error");
  assert.ok(
    multipleResult.issues.includes("question_must_have_one_question_mark"),
  );

  const mismatched = newHookDecision({
    reply: "蒙面大侠为什么很孤单呀？",
  });
  const mismatchedResult = parseHookAwareTurnDecision(
    JSON.stringify(mismatched),
  );
  assert.equal(mismatchedResult.status, "schema_error");
  assert.ok(
    mismatchedResult.issues.includes("reply_must_match_question"),
  );
});

test("purpose: malformed JSON never becomes a default hook decision", () => {
  const result = parseHookAwareTurnDecision("继续问另一个故事点。");

  assert.equal(result.status, "parse_error");
  assert.equal(result.decision, null);
});
