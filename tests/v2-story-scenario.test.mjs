import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_SCENARIO_BACKGROUND_CHARS,
  MAX_SCENARIO_TASK_CHARS,
  normalizeStoryScenario,
} from "../src/lib/story-scenario.ts";

test("normalizes a complete system-provided story scenario", () => {
  const normalized = normalizeStoryScenario({
    id: "  scenario-1  ",
    background: "  一个角色正在寻找回家的路。  ",
    creativeTask: "  设计一种帮助他回家的办法。  ",
  });

  assert.deepEqual(normalized, {
    id: "scenario-1",
    background: "一个角色正在寻找回家的路。",
    creativeTask: "设计一种帮助他回家的办法。",
  });
});

test("rejects missing empty or oversized scenario fields", () => {
  assert.equal(normalizeStoryScenario(null), null);
  assert.equal(
    normalizeStoryScenario({
      id: "scenario-1",
      background: "",
      creativeTask: "设计一个角色",
    }),
    null,
  );
  assert.equal(
    normalizeStoryScenario({
      id: "scenario-1",
      background: "a".repeat(MAX_SCENARIO_BACKGROUND_CHARS + 1),
      creativeTask: "设计一个角色",
    }),
    null,
  );
  assert.equal(
    normalizeStoryScenario({
      id: "scenario-1",
      background: "一个新的故事背景",
      creativeTask: "a".repeat(MAX_SCENARIO_TASK_CHARS + 1),
    }),
    null,
  );
});

test("returns a detached scenario value", () => {
  const source = {
    id: "scenario-1",
    background: "原始背景",
    creativeTask: "原始任务",
  };
  const normalized = normalizeStoryScenario(source);
  assert.ok(normalized);
  normalized.background = "外部修改";

  assert.equal(source.background, "原始背景");
  assert.equal(
    normalizeStoryScenario(source)?.background,
    "原始背景",
  );
});
