import assert from "node:assert/strict";
import test from "node:test";

import {
  assessDecisionPublishability,
  parseSemanticTurnDecision,
} from "../src/lib/turn-decision.ts";

function validQuestionDecision(overrides = {}) {
  return {
    engagement: {
      status: "ENGAGED",
      evidence: ["ADDED_NEW_EVENT"],
    },
    storyReadiness: "NEEDS_COVERAGE",
    nextMove: "ASK_COVERAGE",
    candidateQuestion: {
      hookType: "ACTION_PROCESS",
      anchor: "来到月球",
      purpose: "弄清已有事件是怎样发生的",
      question: "蒙面大侠是怎么来到月球的呀？",
      quality: {
        grounded: true,
        newGap: true,
        taskRelevant: true,
        advancesStory: true,
        phaseAppropriate: true,
        notAlreadyAnswered: true,
        notRepeated: true,
      },
    },
    reply: "蒙面大侠是怎么来到月球的呀？",
    ...overrides,
  };
}

test("purpose: a grounded unanswered story hook can pass every quality gate", () => {
  const result = parseSemanticTurnDecision(
    JSON.stringify(validQuestionDecision()),
  );

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessDecisionPublishability(result.decision),
    {
      publishable: true,
      reason: "quality_gate_passed",
    },
  );
});

test("purpose: an interesting but ungrounded question is blocked before display", () => {
  const decision = validQuestionDecision();
  decision.candidateQuestion.quality.grounded = false;
  const result = parseSemanticTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessDecisionPublishability(result.decision),
    {
      publishable: false,
      reason: "question_quality_failed",
    },
  );
});

test("purpose: asking moves must identify one concrete hook and one question", () => {
  const decision = validQuestionDecision();
  decision.candidateQuestion = null;
  const result = parseSemanticTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "schema_error");
  assert.ok(result.issues.includes("candidate_question_must_be_object"));
});

test("purpose: a response cannot secretly contain two competing questions", () => {
  const decision = validQuestionDecision();
  decision.candidateQuestion.question =
    "他怎么来到月球的？他为什么戴面具？";
  decision.reply = decision.candidateQuestion.question;
  const result = parseSemanticTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "schema_error");
  assert.ok(result.issues.includes("question_must_have_one_question_mark"));
});

test("purpose: the displayed reply cannot disagree with the selected question", () => {
  const decision = validQuestionDecision({
    reply: "他们接下来会去哪里呀？",
  });
  const result = parseSemanticTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "schema_error");
  assert.ok(result.issues.includes("reply_must_match_candidate_question"));
});

test("purpose: uncertain is not treated as disengaged or forced to stop", () => {
  const decision = validQuestionDecision({
    engagement: {
      status: "UNCERTAIN",
      evidence: ["STUCK", "DID_NOT_ANSWER_HOOK"],
    },
    nextMove: "OFFER_SCAFFOLD",
  });
  const result = parseSemanticTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "ok");
  assert.equal(result.decision.engagement.status, "UNCERTAIN");
  assert.equal(
    assessDecisionPublishability(result.decision).publishable,
    true,
  );
});

test("purpose: explicit stop always overrides a proposed follow-up question", () => {
  const decision = validQuestionDecision({
    engagement: {
      status: "DISENGAGED",
      evidence: ["EXPLICIT_STOP"],
    },
  });
  const result = parseSemanticTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessDecisionPublishability(result.decision),
    {
      publishable: false,
      reason: "explicit_stop_mismatch",
    },
  );
});

test("purpose: wrap-up is valid without inventing another candidate question", () => {
  const decision = validQuestionDecision({
    storyReadiness: "READY_TO_WRAP",
    nextMove: "WRAP_UP",
    candidateQuestion: null,
    reply: "我已经听懂这个故事了，我们可以把它整理起来。",
  });
  const result = parseSemanticTurnDecision(JSON.stringify(decision));

  assert.equal(result.status, "ok");
  assert.deepEqual(
    assessDecisionPublishability(result.decision),
    {
      publishable: true,
      reason: "non_question_move",
    },
  );
});

test("purpose: malformed model output never becomes a silent default decision", () => {
  assert.equal(
    parseSemanticTurnDecision("我觉得可以继续问问他。").status,
    "parse_error",
  );

  const missingQuality = validQuestionDecision();
  delete missingQuality.candidateQuestion.quality.notRepeated;
  const result = parseSemanticTurnDecision(
    JSON.stringify(missingQuality),
  );
  assert.equal(result.status, "schema_error");
  assert.ok(
    result.issues.includes("quality_notRepeated_must_be_boolean"),
  );
});
