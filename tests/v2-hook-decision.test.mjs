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

test("purpose: harmless wording changes do not make a grounded anchor disappear", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        hookSelection: {
          mode: "NEW_COVERAGE",
          targetHookId: null,
          hookType: "RELATION_CHANGE",
          anchor: "蒙面大侠和亮亮成为朋友",
          focus: "两人成为朋友后的关系",
          question: "他们成为朋友以后，第一次一起做了什么呀？",
        },
        reply: "他们成为朋友以后，第一次一起做了什么呀？",
      }),
    ),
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

test("purpose: the live wording change from meeting to encountering remains grounded", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        hookSelection: {
          mode: "NEW_COVERAGE",
          targetHookId: null,
          hookType: "FEATURE_REASON",
          anchor: "亮亮遇到的蒙面大侠",
          focus: "蒙面大侠戴面罩的原因",
          question: "蒙面大侠为什么一直戴着面罩呀？",
        },
        reply: "蒙面大侠为什么一直戴着面罩呀？",
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      childText:
        "亮亮在星球上，有一天碰到一个蒙面大侠，他有黄色的面罩。",
    }),
    {
      accepted: true,
      reason: "new_hook_allowed",
    },
  );
});

test("purpose: a paraphrased attribute remains grounded after harmless particles are removed", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        hookSelection: {
          mode: "NEW_COVERAGE",
          targetHookId: null,
          hookType: "FEATURE_REASON",
          anchor: "蒙面大侠黄色面罩",
          focus: "黄色面罩的来历",
          question: "蒙面大侠的黄色面罩是从哪里来的呀？",
        },
        reply: "蒙面大侠的黄色面罩是从哪里来的呀？",
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      childText:
        "亮亮遇到一个蒙面大侠，然后他有黄色的面罩，他们成为了好朋友。",
    }),
    {
      accepted: true,
      reason: "new_hook_allowed",
    },
  );
});

test("purpose: sharing a character name cannot smuggle a new object into the story", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        hookSelection: {
          mode: "NEW_COVERAGE",
          targetHookId: null,
          hookType: "SOLUTION",
          anchor: "蒙面大侠有魔法钥匙",
          focus: "魔法钥匙的用途",
          question: "蒙面大侠会用魔法钥匙打开什么呀？",
        },
        reply: "蒙面大侠会用魔法钥匙打开什么呀？",
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, BASE_CONTEXT),
    {
      accepted: false,
      reason: "anchor_not_grounded",
    },
  );
});

test("purpose: a short historical character mention cannot approve a longer invented anchor", () => {
  const result = parseHookAwareTurnDecision(
    JSON.stringify(
      newHookDecision({
        hookSelection: {
          mode: "NEW_COVERAGE",
          targetHookId: null,
          hookType: "SOLUTION",
          anchor: "蒙面大侠有魔法钥匙",
          focus: "魔法钥匙的用途",
          question: "蒙面大侠会用魔法钥匙打开什么呀？",
        },
        reply: "蒙面大侠会用魔法钥匙打开什么呀？",
      }),
    ),
  );
  assert.equal(result.status, "ok");

  assert.deepEqual(
    assessHookAwareDecision(result.decision, {
      ...BASE_CONTEXT,
      childText: "嗯。",
      history: [
        {
          role: "user",
          content: "蒙面大侠",
        },
      ],
    }),
    {
      accepted: false,
      reason: "anchor_not_grounded",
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
