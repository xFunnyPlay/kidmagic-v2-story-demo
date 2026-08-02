import type {
  KnownInformationProposal,
  MissingInformationProposal,
  ResolvedInformationProposal,
  StoryInformationImportance,
  StoryInformationItem,
  StoryInformationKind,
  StoryInformationPurpose,
  StoryInformationSource,
  StoryMapAnalysisProposal,
} from "./story-map.ts";

export type StoryMapPlannerInput = {
  childText: string;
  childContext?: string;
  systemContext?: string;
  existingNeeds?: string[];
  existingItems?: Array<
    Pick<StoryInformationItem, "id" | "anchorQuote" | "need" | "status">
  >;
  incremental?: boolean;
  allowExpansion?: boolean;
};

export type StoryMapPlannerModelRequestInput = StoryMapPlannerInput & {
  model: string;
};

export type StoryMapPlannerParseResult =
  | {
      status: "ok";
      proposal: StoryMapAnalysisProposal;
      issues: [];
    }
  | {
      status: "parse_error" | "schema_error";
      proposal: null;
      issues: string[];
    };

const KINDS: StoryInformationKind[] = [
  "CHARACTER",
  "SETTING",
  "MOTIVATION",
  "EVENT",
  "ACTION_CAUSE",
  "RELATIONSHIP",
  "OUTCOME",
  "VISUAL_DETAIL",
];

const IMPORTANCE_LEVELS: StoryInformationImportance[] = [
  "CORE",
  "HELPFUL",
  "OPTIONAL",
];

const PURPOSES: StoryInformationPurpose[] = [
  "STORY_CLARITY",
  "STORY_CONTINUITY",
  "ANCHOR_EXPLANATION",
  "CHARACTER_DEPTH",
  "RELATION_CHANGE",
  "VIDEO_SCENE",
  "DECORATIVE",
];

const SOURCES: StoryInformationSource[] = ["SYSTEM_CONTEXT", "CHILD_DIRECT"];

const INITIAL_TOP_LEVEL_KEYS = ["known", "missing"];
const INCREMENTAL_TOP_LEVEL_KEYS = ["resolved", "known", "missing"];
const RESOLVED_KEYS = ["itemId", "evidenceQuote"];
const KNOWN_KEYS = [
  "kind",
  "importance",
  "purpose",
  "source",
  "anchorQuote",
  "need",
  "evidenceQuote",
  "directlyUsable",
];
const MISSING_KEYS = [
  "kind",
  "importance",
  "purpose",
  "source",
  "anchorQuote",
  "need",
  "directlyUsable",
];

export function buildStoryMapPlannerPrompt(
  input: StoryMapPlannerInput,
): string {
  return [
    "你是 KidMagic 的离线故事信息规划器。你不直接回复儿童，也不替儿童编写答案。",
    "你的任务是把系统背景与儿童本轮原话分开分析，列出已经明确的信息，以及为了整理成连贯故事仍值得了解的信息。",
    "",
    "【判断原则】",
    "1. SYSTEM_CONTEXT 只代表系统给定背景，CHILD_DIRECT 才代表儿童已经表达的内容。不得混淆两者。",
    "2. known 中的 anchorQuote 和 evidenceQuote 必须逐字来自相应来源文本，不得改写、推测或补全。",
    "3. missing 只描述需要了解的信息，不得提供 predictedAnswer、suggestedAnswer、选项或假定答案。",
    "4. need 必须是一个单一、明确的信息目标；不能把多个问题合并成一项。禁止使用逗号、分号或“或/或者/还是”连接两个待回答目标，例如不得把“从哪里来”和“为什么来”、把“原因”和“意义或作用”写在同一项中；必须只选其中更有价值的一项。",
    "5. CORE 只表示缺少后会让主要人物、关键行动、因果、关系变化或结局出现明显断裂。故事已经能听懂、只是还可以更具体的内容必须是 HELPFUL 或 OPTIONAL，不能为了让某项优先而滥用 CORE。",
    "6. 儿童主动提到一个显眼而尚未解释的特征、反复行为、情绪或选择时，优先考虑其原因、意义或形成过程，并使用 ANCHOR_EXPLANATION。它必须解释已经存在的具体锚点，不能借机索要新的设定。",
    "在相同 importance 下，解释儿童主动提出的特殊锚点，优先于把一个已经能够理解的事件继续问得更具体。真正存在因果断裂的事件应通过更高 importance 表达。",
    "7. 不得生成“还有什么特点”“还有什么外形或能力”“还可以发生什么”等泛泛缺口，也不得把外形、能力、性格等多个类别合并成一项。这样的内容 directlyUsable=false，不应进入高价值 missing。",
    "8. directlyUsable=true 只用于答案能够直接进入最终故事文本或视频画面的信息。纯装饰、重复内容或与主线无关的发散应设为 false，通常不要提出。",
    "9. 不使用固定清单，也不凑固定数量。故事已经完整时可以返回空 missing；故事有多个真实缺口时可以返回多项。",
    "10. 儿童后来主动讲出新的事件、人物、关系或困难时，可以围绕该真实内容增加新缺口；不能从一个词无限生成无关分支。",
    "11. 儿童已经用稳定的姓名、称呼、角色名或描述性称号指代一个角色时，角色的身份或名字已经足以用于当前故事，不得再生成询问其“真实身份”或“真正名字”的 missing。只有儿童明确说身份未知、被隐藏，或把身份本身设为故事谜团时，才可以把它作为缺口。",
    "12. 生成每个 missing 前，必须检查系统背景和儿童原话是否已经直接回答了该信息目标；已经回答的内容不得换一种说法再次追问。",
    "13. missing 列表中的各项必须相互独立。同一个具体锚点的原因、意义、作用、形成原因或背后故事通常属于同一个解释方向，只保留其中最能直接补进故事的一项；不得把同一解释目标换词后列成多个问题。",
    ...(input.incremental
      ? [
          "14. resolved 用来核销 Story Map 中已被儿童回答的旧目标。只能返回下方已有 item 的准确 itemId，evidenceQuote 必须逐字来自累计儿童表达，并且能直接回答该 item 的 need。",
          "15. 不得根据常识、系统背景、助手问题或猜测核销旧目标；不得返回不存在的 itemId。儿童已经回答的旧目标应优先放入 resolved，不得再放入 missing。",
        ]
      : []),
    "",
    "【输出格式】",
    input.incremental
      ? "只输出一个 JSON object，不输出 Markdown、解释或额外字段。顶层必须且只能包含 resolved、known 和 missing。"
      : "只输出一个 JSON object，不输出 Markdown、解释或额外字段。顶层必须且只能包含 known 和 missing。",
    ...(input.incremental
      ? ["resolved 每项必须且只能包含：itemId、evidenceQuote。"]
      : []),
    "known 每项必须且只能包含：kind、importance、purpose、source、anchorQuote、need、evidenceQuote、directlyUsable。",
    "missing 每项必须且只能包含：kind、importance、purpose、source、anchorQuote、need、directlyUsable。",
    `kind 只能是：${KINDS.join(" | ")}`,
    `importance 只能是：${IMPORTANCE_LEVELS.join(" | ")}`,
    `purpose 只能是：${PURPOSES.join(" | ")}`,
    `source 只能是：${SOURCES.join(" | ")}`,
    "",
    "【本次输入】",
    JSON.stringify({
      systemContext: normalizeText(input.systemContext ?? ""),
      childText: normalizeText(input.childText),
      childContext: normalizeText(input.childContext ?? input.childText),
    }),
    "【当前 Story Map 已有目标（只能按这里的 ID 核销）】",
    JSON.stringify(normalizeExistingItems(input.existingItems, input.existingNeeds)),
    input.incremental
      ? "这是后续增量分析。只分析儿童本轮新增加的人物、行动、关系、因果或场景内容；不得重复已有目标，不得重新打开儿童刚刚已经回答的问题。"
      : "这是第一轮初始分析。",
  ].join("\n");
}

export function buildStoryMapPlannerModelRequest(
  input: StoryMapPlannerModelRequestInput,
) {
  return {
    model: input.model,
    messages: [
      {
        role: "system" as const,
        content: buildCompactStoryMapPlannerPrompt(input),
      },
    ],
    response_format: {
      type: "json_object" as const,
    },
    thinking: {
      type: "disabled" as const,
    },
    stream: false as const,
    temperature: 0.1,
    max_completion_tokens: 900,
  };
}

export function buildCompactStoryMapPlannerPrompt(
  input: StoryMapPlannerInput,
): string {
  const missingLimit = input.incremental ? 2 : 5;
  return [
    buildStoryMapPlannerPrompt(input),
    "",
    "【后台紧凑模式】",
    "为了让后台规划尽快完成，本次 known 必须返回空数组。儿童原话和系统背景由其他状态保存，不需要在输出中复述。",
    `missing 最多返回 ${missingLimit} 项，只保留最值得在后续对话中了解的具体缺口，并按价值从高到低排列。`,
    input.incremental
      ? input.allowExpansion === false
        ? "本轮只做旧目标核销：missing 必须返回空数组；即使儿童回答很短，也仍要检查 resolved。"
        : "如果本轮只是简短回答当前问题，没有带来新的故事分支，必须返回空 missing；但仍要检查它是否回答了已有目标并写入 resolved。"
      : "第一轮可以从儿童完整描述中建立初始故事缺口。",
    "数量上限只限制本次模型输出，不限制以后根据儿童新表达向 Story Map 增加有依据的新分支。",
  ].join("\n");
}

function normalizeExistingNeeds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((need): need is string => typeof need === "string")
    .map(normalizeText)
    .filter(Boolean)
    .slice(0, 20);
}

function normalizeExistingItems(
  value: StoryMapPlannerInput["existingItems"],
  fallbackNeeds: unknown,
) {
  if (!Array.isArray(value)) {
    return normalizeExistingNeeds(fallbackNeeds).map((need) => ({ need }));
  }
  return value
    .filter(
      (item) =>
        item &&
        typeof item === "object" &&
        nonEmptyString(item.id) &&
        nonEmptyString(item.anchorQuote) &&
        nonEmptyString(item.need) &&
        (item.status === "MISSING" || item.status === "UNCERTAIN"),
    )
    .map((item) => ({
      id: item.id.trim(),
      anchorQuote: item.anchorQuote.trim(),
      need: item.need.trim(),
      status: item.status,
    }))
    .slice(0, 30);
}

export function parseStoryMapPlannerOutput(
  content: string,
  input: StoryMapPlannerInput,
): StoryMapPlannerParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      status: "parse_error",
      proposal: null,
      issues: ["invalid_json"],
    };
  }

  if (!isRecord(parsed)) {
    return schemaError(["output_must_be_object"]);
  }

  const issues: string[] = [];
  const expectedTopLevelKeys = input.incremental
    ? INCREMENTAL_TOP_LEVEL_KEYS
    : INITIAL_TOP_LEVEL_KEYS;
  if (!hasExactKeys(parsed, expectedTopLevelKeys)) {
    issues.push("invalid_top_level_fields");
  }
  const resolvedValues = input.incremental ? parsed.resolved : [];
  const knownValues = parsed.known;
  const missingValues = parsed.missing;
  if (
    !Array.isArray(resolvedValues) ||
    !Array.isArray(knownValues) ||
    !Array.isArray(missingValues)
  ) {
    if (!Array.isArray(resolvedValues)) issues.push("resolved_must_be_array");
    if (!Array.isArray(knownValues)) issues.push("known_must_be_array");
    if (!Array.isArray(missingValues)) issues.push("missing_must_be_array");
    return schemaError(issues);
  }
  if (issues.length > 0) return schemaError(issues);

  const known: KnownInformationProposal[] = [];
  const missing: MissingInformationProposal[] = [];
  const resolved: ResolvedInformationProposal[] = [];

  for (const [index, value] of resolvedValues.entries()) {
    const proposal = parseResolvedProposal(value);
    if (!proposal) {
      issues.push(`invalid_resolved_item:${index}`);
    } else {
      resolved.push(proposal);
    }
  }

  for (const [index, value] of knownValues.entries()) {
    const proposal = parseKnownProposal(value);
    if (!proposal) {
      issues.push(`invalid_known_item:${index}`);
    } else {
      known.push(proposal);
    }
  }
  for (const [index, value] of missingValues.entries()) {
    const proposal = parseMissingProposal(value);
    if (!proposal) {
      issues.push(`invalid_missing_item:${index}`);
    } else {
      missing.push(proposal);
    }
  }
  if (issues.length > 0) return schemaError(issues);

  return {
    status: "ok",
    proposal: {
      childText: normalizeText(input.childText),
      childContext: normalizeText(input.childContext ?? input.childText),
      systemContext: normalizeText(input.systemContext ?? ""),
      resolved,
      known,
      missing,
    },
    issues: [],
  };
}

function parseResolvedProposal(
  value: unknown,
): ResolvedInformationProposal | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, RESOLVED_KEYS) ||
    !nonEmptyString(value.itemId) ||
    !nonEmptyString(value.evidenceQuote)
  ) {
    return null;
  }
  return {
    itemId: value.itemId.trim(),
    evidenceQuote: value.evidenceQuote.trim(),
  };
}

function parseKnownProposal(value: unknown): KnownInformationProposal | null {
  if (!isRecord(value) || !hasExactKeys(value, KNOWN_KEYS)) return null;
  const common = parseCommonProposal(value);
  if (!common || !nonEmptyString(value.evidenceQuote)) return null;
  return {
    ...common,
    evidenceQuote: value.evidenceQuote.trim(),
  };
}

function parseMissingProposal(
  value: unknown,
): MissingInformationProposal | null {
  if (!isRecord(value) || !hasExactKeys(value, MISSING_KEYS)) return null;
  const proposal = parseCommonProposal(value);
  if (!proposal) return null;
  return {
    ...proposal,
    need: firstAtomicNeed(proposal.need),
  };
}

function firstAtomicNeed(value: string): string {
  const firstClause = value.split(/[，；;]/, 1)[0]?.trim() ?? "";
  const firstAlternative = firstClause.split(/(?:或者|还是|或)/, 1)[0]?.trim();
  return firstAlternative || firstClause || value.trim();
}

function parseCommonProposal(
  value: Record<string, unknown>,
): Omit<KnownInformationProposal, "evidenceQuote"> | null {
  if (
    !isKind(value.kind) ||
    !isImportance(value.importance) ||
    !isPurpose(value.purpose) ||
    !isSource(value.source) ||
    !nonEmptyString(value.anchorQuote) ||
    !nonEmptyString(value.need) ||
    typeof value.directlyUsable !== "boolean"
  ) {
    return null;
  }
  return {
    kind: value.kind,
    importance: value.importance,
    purpose: value.purpose,
    source: value.source,
    anchorQuote: value.anchorQuote.trim(),
    need: value.need.trim(),
    directlyUsable: value.directlyUsable,
  };
}

function schemaError(issues: string[]): StoryMapPlannerParseResult {
  return {
    status: "schema_error",
    proposal: null,
    issues,
  };
}

function hasExactKeys(
  value: Record<string, unknown>,
  expectedKeys: string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function isKind(value: unknown): value is StoryInformationKind {
  return KINDS.includes(value as StoryInformationKind);
}

function isImportance(value: unknown): value is StoryInformationImportance {
  return IMPORTANCE_LEVELS.includes(value as StoryInformationImportance);
}

function isPurpose(value: unknown): value is StoryInformationPurpose {
  return PURPOSES.includes(value as StoryInformationPurpose);
}

function isSource(value: unknown): value is StoryInformationSource {
  return SOURCES.includes(value as StoryInformationSource);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
