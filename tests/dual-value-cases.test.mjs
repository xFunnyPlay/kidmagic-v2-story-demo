import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const FIXTURE_URL = new URL("./fixtures/dual_value_cases.json", import.meta.url);
const fixture = JSON.parse(readFileSync(FIXTURE_URL, "utf8"));
const cases = fixture.cases;

const REQUIRED_CASE_FIELDS = [
  "id",
  "category",
  "purpose",
  "risk",
  "history",
  "activeFacts",
  "activeEvents",
  "childText",
  "expected",
  "forbidden",
  "reason",
];

const EXPECTED_CATEGORY_COUNTS = {
  RES: 9,
  CRE: 8,
  FLOW: 11,
};

function assertNonEmptyText(value, label) {
  assert.equal(
    typeof value === "string" && value.trim().length > 0,
    true,
    `${label} must be non-empty text`,
  );
}

test("dual-value catalog declares the same number of cases it contains", () => {
  assert.equal(fixture.case_count, cases.length);
  assert.equal(cases.length, 28);
});

test("every dual-value case has a unique stable ID matching its category", () => {
  const ids = new Set();

  for (const behaviorCase of cases) {
    assert.equal(ids.has(behaviorCase.id), false, `duplicate ID: ${behaviorCase.id}`);
    ids.add(behaviorCase.id);
    assert.match(
      behaviorCase.id,
      new RegExp(`^${behaviorCase.category}-\\d{3}$`),
      `${behaviorCase.id} does not match its category`,
    );
  }
});

test("every dual-value case states one readable purpose, risk, and reason", () => {
  for (const behaviorCase of cases) {
    assert.deepEqual(
      Object.keys(behaviorCase).sort(),
      [...REQUIRED_CASE_FIELDS].sort(),
      `${behaviorCase.id} has missing or unexpected fields`,
    );
    assertNonEmptyText(behaviorCase.purpose, `${behaviorCase.id}.purpose`);
    assertNonEmptyText(behaviorCase.risk, `${behaviorCase.id}.risk`);
    assertNonEmptyText(behaviorCase.reason, `${behaviorCase.id}.reason`);
    assertNonEmptyText(behaviorCase.childText, `${behaviorCase.id}.childText`);
  }
});

test("case inputs and assertions use the documented JSON shapes", () => {
  for (const behaviorCase of cases) {
    assert.equal(Array.isArray(behaviorCase.history), true, `${behaviorCase.id}.history`);
    assert.equal(
      Array.isArray(behaviorCase.activeFacts),
      true,
      `${behaviorCase.id}.activeFacts`,
    );
    assert.equal(
      Array.isArray(behaviorCase.activeEvents),
      true,
      `${behaviorCase.id}.activeEvents`,
    );
    assert.equal(
      behaviorCase.expected !== null &&
        typeof behaviorCase.expected === "object" &&
        !Array.isArray(behaviorCase.expected) &&
        Object.keys(behaviorCase.expected).length > 0,
      true,
      `${behaviorCase.id}.expected`,
    );
    assert.equal(
      Array.isArray(behaviorCase.forbidden) && behaviorCase.forbidden.length > 0,
      true,
      `${behaviorCase.id}.forbidden`,
    );
  }
});

test("the first catalog keeps the agreed RES, CRE, and FLOW coverage", () => {
  const actualCounts = Object.fromEntries(
    Object.keys(EXPECTED_CATEGORY_COUNTS).map((category) => [
      category,
      cases.filter((behaviorCase) => behaviorCase.category === category).length,
    ]),
  );

  assert.deepEqual(actualCounts, EXPECTED_CATEGORY_COUNTS);
});

test("catalog examples contain no real user identifiers or secrets", () => {
  const serialized = JSON.stringify(fixture);
  const forbiddenPatterns = [
    /api[_-]?key/i,
    /authorization/i,
    /bearer\s+[a-z0-9._-]+/i,
    /zhangxuechao/i,
    /mzhang96/i,
    /xfunnyplay/i,
  ];

  for (const pattern of forbiddenPatterns) {
    assert.equal(pattern.test(serialized), false, `catalog matched ${pattern}`);
  }
});
