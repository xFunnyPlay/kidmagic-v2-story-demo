import assert from "node:assert/strict";
import test from "node:test";

import { buildStoryDraft } from "../src/lib/story-draft.ts";

const SCENARIO = {
  id: "story-draft-test",
  background: "亮亮住在月球上，想找到一个朋友。",
  creativeTask: "请设计亮亮的新朋友。",
};

test("story draft combines the system background with child-authored details", () => {
  const draft = buildStoryDraft(
    SCENARIO,
    [
      "亮亮遇到了一个戴面罩的大侠",
      "大侠从地球坐火箭来到月球",
      "他们每天聊天，后来成为了朋友",
    ].join("\n"),
  );

  assert.equal(draft.background, SCENARIO.background);
  assert.deepEqual(draft.childContributions, [
    "亮亮遇到了一个戴面罩的大侠",
    "大侠从地球坐火箭来到月球",
    "他们每天聊天，后来成为了朋友",
  ]);
  assert.equal(
    draft.text,
    "亮亮住在月球上，想找到一个朋友。亮亮遇到了一个戴面罩的大侠。大侠从地球坐火箭来到月球。他们每天聊天，后来成为了朋友。",
  );
});

test("story draft ignores stuck, stop, confirmation, and duplicate turns", () => {
  const draft = buildStoryDraft(
    SCENARIO,
    [
      "大侠戴着黄色面罩。",
      "不知道",
      "嗯嗯",
      "大侠戴着黄色面罩",
      "我不想继续了",
      "这个故事我已经讲完了，请帮我整理吧。",
      "请帮我整理成一个完整的故事吧。",
    ].join("\n"),
  );

  assert.deepEqual(draft.childContributions, ["大侠戴着黄色面罩。"]);
  assert.doesNotMatch(draft.text, /不知道|不想继续|已经讲完|帮我整理|嗯嗯/);
});
