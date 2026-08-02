import assert from "node:assert/strict";
import test from "node:test";

import {
  INITIAL_STORY_MAP_STATE,
  activateStoryItem,
  applyStoryMapAnalysis,
  assessStoryMap,
  completeStoryItems,
  normalizeStoryMapState,
  resolveActiveStoryItem,
  selectNextStoryItem,
} from "../src/lib/story-map.ts";

const firstStory =
  "亮亮住在月球上，他遇到了戴黄色面罩的蒙面大侠，他们每天聊天，后来成为了好朋友。";

function known(overrides = {}) {
  return {
    kind: "CHARACTER",
    importance: "CORE",
    purpose: "STORY_CLARITY",
    anchorQuote: "亮亮",
    need: "故事中的主要人物",
    evidenceQuote: "亮亮",
    directlyUsable: true,
    ...overrides,
  };
}

function missing(overrides = {}) {
  return {
    kind: "MOTIVATION",
    importance: "CORE",
    purpose: "CHARACTER_DEPTH",
    anchorQuote: "戴黄色面罩",
    need: "蒙面大侠戴面罩的原因",
    directlyUsable: true,
    ...overrides,
  };
}

function analyze({ childText = firstStory, knownItems = [], missingItems = [], turnId = 1, state = INITIAL_STORY_MAP_STATE } = {}) {
  return applyStoryMapAnalysis(
    state,
    {
      childText,
      known: knownItems,
      missing: missingItems,
    },
    turnId,
  );
}

test("purpose: first-turn analysis creates server-owned stable IDs", () => {
  const result = analyze({
    knownItems: [known()],
    missingItems: [missing()],
  });

  assert.equal(result.applied, true);
  assert.deepEqual(result.addedItemIds, ["item-1", "item-2"]);
  assert.equal(result.state.nextItemId, 3);
  assert.equal(result.state.items[0].status, "KNOWN");
  assert.equal(result.state.items[1].status, "MISSING");
});

test("purpose: a proposed answer without direct child evidence cannot become known story content", () => {
  const result = analyze({
    childText: "我设计了一个蓝色的小动物。",
    knownItems: [
      known({
        anchorQuote: "蓝色的小动物",
        evidenceQuote: "它会飞",
        need: "小动物的本领",
      }),
    ],
  });

  assert.equal(result.applied, true);
  assert.equal(result.state.items.length, 0);
  assert.equal(result.ignoredProposalCount, 1);
});

test("purpose: a CORE story gap is selected before helpful or optional detail", () => {
  const result = analyze({
    missingItems: [
      missing({
        importance: "OPTIONAL",
        purpose: "VIDEO_SCENE",
        need: "黄色面罩边缘的形状",
      }),
      missing({
        importance: "HELPFUL",
        purpose: "RELATION_CHANGE",
        anchorQuote: "成为了好朋友",
        need: "两个人关系变化的具体瞬间",
      }),
      missing(),
    ],
  });

  const next = selectNextStoryItem(result.state);
  assert.equal(next?.need, "蒙面大侠戴面罩的原因");
  assert.equal(assessStoryMap(result.state).reason, "core_information_missing");
});

test("purpose: explaining a salient existing anchor outranks generic helpful enrichment", () => {
  const result = analyze({
    missingItems: [
      missing({
        importance: "HELPFUL",
        purpose: "RELATION_CHANGE",
        anchorQuote: "成为了好朋友",
        need: "两个人相处时的更多细节",
      }),
      missing({
        importance: "HELPFUL",
        purpose: "ANCHOR_EXPLANATION",
        anchorQuote: "戴黄色面罩",
        need: "蒙面大侠戴面罩的原因",
      }),
    ],
  });

  const next = selectNextStoryItem(result.state);
  assert.equal(next?.need, "蒙面大侠戴面罩的原因");
  assert.equal(next?.purpose, "ANCHOR_EXPLANATION");
});

test("purpose: a helpful anchor explanation outranks optional detail about an already coherent event", () => {
  const result = analyze({
    missingItems: [
      missing({
        kind: "EVENT",
        importance: "HELPFUL",
        purpose: "STORY_CONTINUITY",
        anchorQuote: "遇到了",
        need: "两名角色相遇时的更多经过",
      }),
      missing({
        importance: "HELPFUL",
        purpose: "ANCHOR_EXPLANATION",
        anchorQuote: "戴黄色面罩",
        need: "蒙面大侠戴面罩的原因",
      }),
    ],
  });

  assert.equal(
    selectNextStoryItem(result.state)?.need,
    "蒙面大侠戴面罩的原因",
  );
});

test("purpose: decorative detail is never treated as a reason to keep questioning", () => {
  const result = analyze({
    missingItems: [
      missing({
        importance: "OPTIONAL",
        purpose: "DECORATIVE",
        need: "面罩上有多少颗装饰亮片",
      }),
    ],
  });

  const assessment = assessStoryMap(result.state);
  assert.equal(assessment.shouldContinue, false);
  assert.equal(assessment.reason, "no_valuable_question");
});

test("purpose: optional expansion requires observable child elaboration and direct story use", () => {
  const shortResult = analyze({
    childText: "他戴着黄色面罩。",
    missingItems: [
      missing({
        importance: "OPTIONAL",
        purpose: "VIDEO_SCENE",
        anchorQuote: "黄色面罩",
        need: "摘下面罩时的画面",
      }),
    ],
  });
  assert.equal(assessStoryMap(shortResult.state).shouldContinue, false);

  const detailedText =
    "他戴着黄色面罩，他一直低着头不敢看亮亮，后来亮亮主动走过去和他说话。";
  const detailedResult = analyze({
    childText: detailedText,
    missingItems: [
      missing({
        importance: "OPTIONAL",
        purpose: "RELATION_CHANGE",
        anchorQuote: "亮亮主动走过去和他说话",
        need: "亮亮主动靠近时蒙面大侠的反应",
      }),
    ],
  });
  const assessment = assessStoryMap(detailedResult.state);
  assert.equal(assessment.shouldContinue, true);
  assert.equal(assessment.reason, "child_anchored_enrichment");
});

test("purpose: answering an active item records child evidence and completes that item", () => {
  const analyzed = analyze({ missingItems: [missing()] });
  const activated = activateStoryItem(analyzed.state, "item-1", 1);
  const resolved = resolveActiveStoryItem(
    activated.state,
    "ANSWERED",
    "因为他觉得自己不够好看。",
    2,
  );

  assert.equal(activated.applied, true);
  assert.equal(resolved.applied, true);
  assert.equal(resolved.state.activeItemId, null);
  assert.equal(resolved.state.items[0].status, "COMPLETE");
  assert.equal(
    resolved.state.items[0].evidenceQuote,
    "因为他觉得自己不够好看。",
  );
  assert.equal(assessStoryMap(resolved.state).shouldContinue, false);
});

test("purpose: one unknown switches to another missing item before offering one revisit", () => {
  const analyzed = analyze({
    missingItems: [
      missing(),
      missing({
        kind: "RELATIONSHIP",
        purpose: "RELATION_CHANGE",
        anchorQuote: "成为了好朋友",
        need: "两个人怎样慢慢成为朋友",
      }),
    ],
  });
  const firstActive = activateStoryItem(analyzed.state, "item-1", 1);
  const firstUnknown = resolveActiveStoryItem(
    firstActive.state,
    "UNCERTAIN",
    "不知道",
    2,
  );

  assert.equal(selectNextStoryItem(firstUnknown.state)?.id, "item-2");

  const secondActive = activateStoryItem(firstUnknown.state, "item-2", 2);
  const secondAnswered = resolveActiveStoryItem(
    secondActive.state,
    "ANSWERED",
    "他们每天聊天，所以慢慢熟悉了。",
    3,
  );
  assert.equal(selectNextStoryItem(secondAnswered.state)?.id, "item-1");

  const revisit = activateStoryItem(secondAnswered.state, "item-1", 3);
  const stillUnknown = resolveActiveStoryItem(
    revisit.state,
    "UNCERTAIN",
    "还是不知道",
    4,
  );
  assert.equal(stillUnknown.state.items[0].status, "NOT_NEEDED");
  assert.equal(assessStoryMap(stillUnknown.state).shouldContinue, false);
});

test("purpose: a declined direction closes only that item and is never asked again", () => {
  const analyzed = analyze({ missingItems: [missing()] });
  const activated = activateStoryItem(analyzed.state, "item-1", 1);
  const declined = resolveActiveStoryItem(
    activated.state,
    "DECLINED",
    "根本没有这个原因",
    2,
  );

  assert.equal(declined.state.items[0].status, "DECLINED");
  assert.equal(selectNextStoryItem(declined.state), null);
});

test("purpose: completion depends on remaining valuable information, not a fixed turn count", () => {
  const result = analyze({
    knownItems: [
      known(),
      known({
        kind: "SETTING",
        anchorQuote: "月球上",
        need: "故事发生地点",
        evidenceQuote: "月球上",
      }),
      known({
        kind: "EVENT",
        anchorQuote: "遇到了",
        need: "主要相遇事件",
        evidenceQuote: "遇到了",
      }),
      known({
        kind: "OUTCOME",
        purpose: "STORY_CONTINUITY",
        anchorQuote: "成为了好朋友",
        need: "故事结果",
        evidenceQuote: "成为了好朋友",
      }),
    ],
  });

  const assessment = assessStoryMap(result.state);
  assert.equal(result.state.lastUpdatedTurnId, 1);
  assert.equal(assessment.coreReady, true);
  assert.equal(assessment.shouldContinue, false);
  assert.equal(assessment.reason, "no_valuable_question");
});

test("purpose: later detailed child content can add grounded new branches without duplicating old needs", () => {
  const initial = analyze({
    knownItems: [known()],
    missingItems: [missing()],
  });
  const newText =
    "他坐火箭来的，路上火箭坏了，他修了很久，亮亮后来发现了他的求救信号。";
  const expanded = analyze({
    state: initial.state,
    turnId: 2,
    childText: newText,
    missingItems: [
      missing({
        kind: "ACTION_CAUSE",
        importance: "HELPFUL",
        purpose: "STORY_CONTINUITY",
        anchorQuote: "发现了他的求救信号",
        need: "亮亮看到求救信号后怎样帮助他",
      }),
      missing({
        kind: "ACTION_CAUSE",
        importance: "HELPFUL",
        purpose: "STORY_CONTINUITY",
        anchorQuote: "火箭坏了",
        need: "亮亮看到求救信号后怎样帮助他",
      }),
    ],
  });

  assert.equal(expanded.applied, true);
  assert.equal(expanded.addedItemIds.length, 1);
  assert.equal(expanded.ignoredProposalCount, 1);
  assert.equal(
    expanded.state.items.filter(
      (item) => item.need === "亮亮看到求救信号后怎样帮助他",
    ).length,
    1,
  );
});

test("purpose: state normalization keeps IDs unique and nextItemId above existing IDs", () => {
  const analyzed = analyze({
    knownItems: [known()],
    missingItems: [missing()],
  });
  const corrupted = {
    ...analyzed.state,
    nextItemId: 1,
    items: [
      ...analyzed.state.items,
      { ...analyzed.state.items[1], id: "item-1" },
    ],
  };

  const normalized = normalizeStoryMapState(corrupted);
  assert.deepEqual(
    normalized.items.map((item) => item.id),
    ["item-1", "item-2"],
  );
  assert.equal(normalized.nextItemId, 3);
});

test("purpose: stale analysis cannot overwrite a newer story map", () => {
  const current = analyze({ knownItems: [known()], turnId: 2 });
  const stale = analyze({
    state: current.state,
    turnId: 1,
    missingItems: [missing()],
  });

  assert.equal(stale.applied, false);
  assert.equal(stale.reason, "stale_turn");
  assert.deepEqual(stale.state, current.state);
});

test("purpose: a story gap already asked by the dialogue is excluded from the next selection", () => {
  const applied = applyStoryMapAnalysis(
    INITIAL_STORY_MAP_STATE,
    {
      childText: "角色戴着面罩，并且乘飞船来到这里。",
      known: [],
      missing: [
        {
          kind: "ACTION_CAUSE",
          importance: "HELPFUL",
          purpose: "ANCHOR_EXPLANATION",
          source: "CHILD_DIRECT",
          anchorQuote: "戴着面罩",
          need: "角色戴面罩的原因",
          directlyUsable: true,
        },
        {
          kind: "EVENT",
          importance: "HELPFUL",
          purpose: "STORY_CONTINUITY",
          source: "CHILD_DIRECT",
          anchorQuote: "乘飞船来到这里",
          need: "角色乘飞船时发生的关键事情",
          directlyUsable: true,
        },
      ],
    },
    1,
  );
  assert.equal(applied.applied, true);

  const next = selectNextStoryItem(applied.state, [" 角色戴面罩的原因 "]);
  assert.equal(next?.need, "角色乘飞船时发生的关键事情");
});

test("purpose: a child answer may complete an unasked map item before the next question", () => {
  const applied = applyStoryMapAnalysis(
    INITIAL_STORY_MAP_STATE,
    {
      childText: "一个角色来到月球，因为他没有朋友。",
      known: [],
      missing: [
        missing({ anchorQuote: "角色", need: "角色孤单的原因" }),
        missing({ anchorQuote: "来到月球", need: "角色来到月球的方式" }),
      ],
    },
    1,
  );
  assert.equal(applied.applied, true);

  const completed = completeStoryItems(
    applied.state,
    ["item-1"],
    "他在原来的地方没有朋友。",
    2,
  );
  assert.equal(completed.applied, true);
  assert.equal(completed.state.items[0].status, "COMPLETE");
  assert.equal(selectNextStoryItem(completed.state)?.id, "item-2");
});

test("purpose: background reconciliation completes an existing item only with child evidence", () => {
  const initial = applyStoryMapAnalysis(
    INITIAL_STORY_MAP_STATE,
    {
      childText: "一个角色戴着面罩来到这里。",
      known: [],
      missing: [
        missing({
          anchorQuote: "戴着面罩",
          need: "角色戴面罩的原因",
        }),
      ],
    },
    1,
  );
  assert.equal(initial.applied, true);

  const reconciled = applyStoryMapAnalysis(
    initial.state,
    {
      childText: "因为他有一点害羞。",
      childContext: "一个角色戴着面罩来到这里。 因为他有一点害羞。",
      resolved: [
        { itemId: "item-1", evidenceQuote: "因为他有一点害羞" },
      ],
      known: [],
      missing: [],
    },
    2,
  );

  assert.equal(reconciled.applied, true);
  assert.deepEqual(reconciled.resolvedItemIds, ["item-1"]);
  assert.equal(reconciled.state.items[0].status, "COMPLETE");
  assert.equal(
    reconciled.state.items[0].evidenceQuote,
    "因为他有一点害羞",
  );
});

test("purpose: reconciliation ignores unknown IDs, duplicate IDs, and invented evidence", () => {
  const initial = applyStoryMapAnalysis(
    INITIAL_STORY_MAP_STATE,
    {
      childText: "一个角色乘飞船出发。",
      known: [],
      missing: [missing({ anchorQuote: "乘飞船", need: "角色出发的原因" })],
    },
    1,
  );
  assert.equal(initial.applied, true);

  const reconciled = applyStoryMapAnalysis(
    initial.state,
    {
      childText: "他说自己还没有想好。",
      childContext: "一个角色乘飞船出发。 他说自己还没有想好。",
      resolved: [
        { itemId: "item-99", evidenceQuote: "还没有想好" },
        { itemId: "item-1", evidenceQuote: "因为他要寻找朋友" },
        { itemId: "item-1", evidenceQuote: "还没有想好" },
      ],
      known: [],
      missing: [],
    },
    2,
  );

  assert.equal(reconciled.applied, true);
  assert.deepEqual(reconciled.resolvedItemIds, []);
  assert.equal(reconciled.state.items[0].status, "MISSING");
  assert.equal(reconciled.ignoredProposalCount, 3);
});

test("purpose: semantically repeated explanations of one concrete anchor are stored once", () => {
  const applied = analyze({
    missingItems: [
      missing({
        purpose: "ANCHOR_EXPLANATION",
        anchorQuote: "戴黄色面罩",
        need: "蒙面大侠戴面罩的原因",
      }),
      missing({
        purpose: "ANCHOR_EXPLANATION",
        anchorQuote: "黄色面罩",
        need: "黄色面罩对蒙面大侠的特殊意义",
      }),
    ],
  });

  assert.equal(applied.applied, true);
  assert.equal(applied.state.items.length, 1);
  assert.equal(applied.state.items[0].need, "蒙面大侠戴面罩的原因");
  assert.equal(applied.ignoredProposalCount, 1);
});
