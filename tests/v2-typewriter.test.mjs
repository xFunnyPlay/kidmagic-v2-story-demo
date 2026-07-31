import assert from "node:assert/strict";
import test from "node:test";

import { createTypewriterQueue } from "../src/lib/typewriter.ts";

test("typewriter emits every character separately in queued order", async () => {
  const characters = [];
  const typewriter = createTypewriterQueue({
    onCharacter(character) {
      characters.push(character);
    },
    acknowledgementDelayMs: 0,
    continuationDelayMs: 0,
  });

  typewriter.enqueue("噢～", "acknowledgement");
  typewriter.enqueue("为什么呀？", "continuation");
  await typewriter.drain();

  assert.deepEqual(characters, ["噢", "～", "为", "什", "么", "呀", "？"]);
  assert.equal(characters.join(""), "噢～为什么呀？");
});

test("typewriter keeps unicode symbols as complete display characters", async () => {
  const characters = [];
  const typewriter = createTypewriterQueue({
    onCharacter(character) {
      characters.push(character);
    },
    acknowledgementDelayMs: 0,
    continuationDelayMs: 0,
  });

  typewriter.enqueue("✨好呀～", "acknowledgement");
  await typewriter.drain();

  assert.deepEqual(characters, ["✨", "好", "呀", "～"]);
});

test("cancel stops pending characters and lets drain finish safely", async () => {
  const characters = [];
  const typewriter = createTypewriterQueue({
    onCharacter(character) {
      characters.push(character);
    },
    acknowledgementDelayMs: 20,
    continuationDelayMs: 20,
  });

  typewriter.enqueue("这段文字不应全部出现", "acknowledgement");
  typewriter.cancel();
  await typewriter.drain();

  assert.ok(characters.length < Array.from("这段文字不应全部出现").length);
});
