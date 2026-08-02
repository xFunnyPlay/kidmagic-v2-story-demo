export type StoryInformationKind =
  | "CHARACTER"
  | "SETTING"
  | "MOTIVATION"
  | "EVENT"
  | "ACTION_CAUSE"
  | "RELATIONSHIP"
  | "OUTCOME"
  | "VISUAL_DETAIL";

export type StoryInformationImportance = "CORE" | "HELPFUL" | "OPTIONAL";

export type StoryInformationPurpose =
  | "STORY_CLARITY"
  | "STORY_CONTINUITY"
  | "ANCHOR_EXPLANATION"
  | "CHARACTER_DEPTH"
  | "RELATION_CHANGE"
  | "VIDEO_SCENE"
  | "DECORATIVE";

export type StoryInformationStatus =
  | "KNOWN"
  | "MISSING"
  | "UNCERTAIN"
  | "DECLINED"
  | "COMPLETE"
  | "NOT_NEEDED";

export type StoryInformationSource = "SYSTEM_CONTEXT" | "CHILD_DIRECT";

export type StoryInformationItem = {
  id: string;
  kind: StoryInformationKind;
  importance: StoryInformationImportance;
  purpose: StoryInformationPurpose;
  source: StoryInformationSource;
  anchorQuote: string;
  need: string;
  status: StoryInformationStatus;
  evidenceQuote: string | null;
  directlyUsable: boolean;
  childElaboration: boolean;
  askCount: number;
  createdTurnId: number;
  updatedTurnId: number;
};

export type StoryMapState = {
  activeItemId: string | null;
  nextItemId: number;
  lastUpdatedTurnId: number;
  items: StoryInformationItem[];
};

export type KnownInformationProposal = {
  kind: StoryInformationKind;
  importance: StoryInformationImportance;
  purpose: StoryInformationPurpose;
  source?: StoryInformationSource;
  anchorQuote: string;
  need: string;
  evidenceQuote: string;
  directlyUsable: boolean;
};

export type MissingInformationProposal = {
  kind: StoryInformationKind;
  importance: StoryInformationImportance;
  purpose: StoryInformationPurpose;
  source?: StoryInformationSource;
  anchorQuote: string;
  need: string;
  directlyUsable: boolean;
};

export type ResolvedInformationProposal = {
  itemId: string;
  evidenceQuote: string;
};

export type StoryMapAnalysisProposal = {
  childText: string;
  childContext?: string;
  systemContext?: string;
  resolved?: ResolvedInformationProposal[];
  known: KnownInformationProposal[];
  missing: MissingInformationProposal[];
};

export type ApplyStoryMapAnalysisResult =
  | {
      applied: true;
      state: StoryMapState;
      addedItemIds: string[];
      resolvedItemIds: string[];
      ignoredProposalCount: number;
    }
  | {
      applied: false;
      state: StoryMapState;
      reason: "invalid_turn" | "stale_turn" | "active_item_pending";
    };

export type StoryItemOutcome =
  | "ANSWERED"
  | "UNCERTAIN"
  | "DECLINED"
  | "NOT_NEEDED";

export type StoryMapAssessment = {
  coreReady: boolean;
  shouldContinue: boolean;
  nextItem: StoryInformationItem | null;
  reason:
    | "core_information_missing"
    | "helpful_story_information"
    | "child_anchored_enrichment"
    | "no_valuable_question";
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

const STATUSES: StoryInformationStatus[] = [
  "KNOWN",
  "MISSING",
  "UNCERTAIN",
  "DECLINED",
  "COMPLETE",
  "NOT_NEEDED",
];

const SOURCES: StoryInformationSource[] = ["SYSTEM_CONTEXT", "CHILD_DIRECT"];

export const INITIAL_STORY_MAP_STATE: StoryMapState = {
  activeItemId: null,
  nextItemId: 1,
  lastUpdatedTurnId: 0,
  items: [],
};

export function normalizeStoryMapState(value: unknown): StoryMapState {
  if (!isRecord(value)) return structuredClone(INITIAL_STORY_MAP_STATE);

  const items: StoryInformationItem[] = [];
  const seenIds = new Set<string>();
  const seenNeeds = new Set<string>();
  if (Array.isArray(value.items)) {
    for (const candidate of value.items) {
      const item = normalizeItem(candidate);
      if (!item || seenIds.has(item.id)) continue;
      const needKey = comparable(item.need);
      if (seenNeeds.has(needKey)) continue;
      seenIds.add(item.id);
      seenNeeds.add(needKey);
      items.push(item);
    }
  }

  const highestId = items.reduce(
    (highest, item) => Math.max(highest, itemNumber(item.id)),
    0,
  );
  const activeItem = items.find(
    (item) =>
      item.id === value.activeItemId &&
      (item.status === "MISSING" || item.status === "UNCERTAIN"),
  );

  return {
    activeItemId: activeItem?.id ?? null,
    nextItemId: Math.max(positiveInteger(value.nextItemId) ? value.nextItemId : 1, highestId + 1),
    lastUpdatedTurnId: Math.max(
      nonNegativeInteger(value.lastUpdatedTurnId),
      ...items.map((item) => item.updatedTurnId),
    ),
    items: structuredClone(items),
  };
}

export function applyStoryMapAnalysis(
  previousState: unknown,
  proposal: StoryMapAnalysisProposal,
  turnId: number,
): ApplyStoryMapAnalysisResult {
  const state = normalizeStoryMapState(previousState);
  if (!positiveInteger(turnId)) {
    return { applied: false, state, reason: "invalid_turn" };
  }
  if (turnId < state.lastUpdatedTurnId) {
    return { applied: false, state, reason: "stale_turn" };
  }
  if (state.activeItemId) {
    return { applied: false, state, reason: "active_item_pending" };
  }

  const childText = normalizeText(proposal.childText);
  const childContext = normalizeText(proposal.childContext ?? childText);
  const systemContext = normalizeText(proposal.systemContext ?? "");
  const childElaboration = hasElaborationEvidence(childText);
  const items = structuredClone(state.items);
  const addedItemIds: string[] = [];
  const resolvedItemIds: string[] = [];
  let ignoredProposalCount = 0;
  let nextItemId = state.nextItemId;

  const seenResolvedIds = new Set<string>();
  for (const candidate of Array.isArray(proposal.resolved)
    ? proposal.resolved
    : []) {
    if (
      !isRecord(candidate) ||
      !validItemId(candidate.itemId) ||
      !nonEmptyString(candidate.evidenceQuote) ||
      seenResolvedIds.has(candidate.itemId)
    ) {
      ignoredProposalCount += 1;
      continue;
    }
    seenResolvedIds.add(candidate.itemId);
    const evidenceQuote = normalizeText(candidate.evidenceQuote);
    const itemIndex = items.findIndex(
      (item) =>
        item.id === candidate.itemId &&
        (item.status === "MISSING" || item.status === "UNCERTAIN"),
    );
    if (itemIndex < 0 || !childContext.includes(evidenceQuote)) {
      ignoredProposalCount += 1;
      continue;
    }
    items[itemIndex] = {
      ...items[itemIndex],
      status: "COMPLETE",
      evidenceQuote,
      updatedTurnId: turnId,
    };
    resolvedItemIds.push(candidate.itemId);
  }

  const addItem = (
    candidate: KnownInformationProposal | MissingInformationProposal,
    status: "KNOWN" | "MISSING",
  ) => {
    const normalized = normalizeProposal(
      candidate,
      status,
      childText,
      systemContext,
      childElaboration,
      turnId,
    );
    if (!normalized || items.some((item) => sameInformationGoal(item, normalized))) {
      ignoredProposalCount += 1;
      return;
    }
    const id = `item-${nextItemId}`;
    nextItemId += 1;
    items.push({ ...normalized, id });
    addedItemIds.push(id);
  };

  for (const known of Array.isArray(proposal.known) ? proposal.known : []) {
    addItem(known, "KNOWN");
  }
  for (const missing of Array.isArray(proposal.missing) ? proposal.missing : []) {
    addItem(missing, "MISSING");
  }

  return {
    applied: true,
    state: {
      activeItemId:
        state.activeItemId && !resolvedItemIds.includes(state.activeItemId)
          ? state.activeItemId
          : null,
      nextItemId,
      lastUpdatedTurnId: turnId,
      items,
    },
    addedItemIds,
    resolvedItemIds,
    ignoredProposalCount,
  };
}

export function selectNextStoryItem(
  previousState: unknown,
  excludedNeeds: string[] = [],
): StoryInformationItem | null {
  const state = normalizeStoryMapState(previousState);
  const excluded = new Set(
    excludedNeeds
      .filter((need): need is string => typeof need === "string")
      .map(comparable)
      .filter(Boolean),
  );
  const eligible = state.items
    .filter(
      (item) => isWorthAsking(item) && !excluded.has(comparable(item.need)),
    )
    .sort(compareQuestionValue);
  return eligible.length > 0 ? structuredClone(eligible[0]) : null;
}

export function activateStoryItem(
  previousState: unknown,
  itemId: string,
  turnId: number,
): { applied: boolean; state: StoryMapState; reason: string } {
  const state = normalizeStoryMapState(previousState);
  if (!positiveInteger(turnId)) return unchanged(state, "invalid_turn");
  if (turnId !== state.lastUpdatedTurnId) {
    return unchanged(state, "question_turn_mismatch");
  }
  if (state.activeItemId) return unchanged(state, "active_item_pending");

  const target = state.items.find((item) => item.id === itemId);
  if (!target) return unchanged(state, "item_not_found");
  if (!isWorthAsking(target)) return unchanged(state, "item_not_askable");

  return {
    applied: true,
    reason: "item_activated",
    state: {
      ...state,
      activeItemId: target.id,
      lastUpdatedTurnId: turnId,
      items: state.items.map((item) =>
        item.id === target.id
          ? {
              ...item,
              askCount: item.askCount + 1,
              updatedTurnId: turnId,
            }
          : item,
      ),
    },
  };
}

export function resolveActiveStoryItem(
  previousState: unknown,
  outcome: StoryItemOutcome,
  childText: string,
  turnId: number,
): { applied: boolean; state: StoryMapState; reason: string } {
  const state = normalizeStoryMapState(previousState);
  if (!positiveInteger(turnId)) return unchanged(state, "invalid_turn");
  if (turnId <= state.lastUpdatedTurnId) return unchanged(state, "stale_turn");
  const active = state.items.find((item) => item.id === state.activeItemId);
  if (!active) return unchanged(state, "active_item_missing");

  const text = normalizeText(childText);
  if (outcome === "ANSWERED" && !text) {
    return unchanged(state, "answer_required");
  }
  const nextStatus = resolvedStatus(active, outcome);
  return {
    applied: true,
    reason: "active_item_resolved",
    state: {
      ...state,
      activeItemId: null,
      lastUpdatedTurnId: turnId,
      items: state.items.map((item) =>
        item.id === active.id
          ? {
              ...item,
              status: nextStatus,
              evidenceQuote: outcome === "ANSWERED" ? text : item.evidenceQuote,
              updatedTurnId: turnId,
            }
          : item,
      ),
    },
  };
}

export function completeStoryItems(
  previousState: unknown,
  itemIds: string[],
  childText: string,
  turnId: number,
): { applied: boolean; state: StoryMapState; reason: string } {
  const state = normalizeStoryMapState(previousState);
  if (!positiveInteger(turnId)) return unchanged(state, "invalid_turn");
  if (turnId <= state.lastUpdatedTurnId) return unchanged(state, "stale_turn");

  const evidenceQuote = normalizeText(childText);
  if (!evidenceQuote) return unchanged(state, "answer_required");
  const requestedIds = new Set(
    Array.isArray(itemIds)
      ? itemIds.filter(
          (id): id is string =>
            typeof id === "string" && Boolean(id.trim()),
        )
      : [],
  );
  if (requestedIds.size === 0) return unchanged(state, "items_required");

  let completedCount = 0;
  const items = state.items.map((item) => {
    if (
      !requestedIds.has(item.id) ||
      (item.status !== "MISSING" && item.status !== "UNCERTAIN")
    ) {
      return item;
    }
    completedCount += 1;
    return {
      ...item,
      status: "COMPLETE" as const,
      evidenceQuote,
      updatedTurnId: turnId,
    };
  });
  if (completedCount === 0) return unchanged(state, "items_not_askable");

  return {
    applied: true,
    reason: "items_completed",
    state: {
      ...state,
      activeItemId: requestedIds.has(state.activeItemId ?? "")
        ? null
        : state.activeItemId,
      lastUpdatedTurnId: turnId,
      items,
    },
  };
}

export function assessStoryMap(previousState: unknown): StoryMapAssessment {
  const state = normalizeStoryMapState(previousState);
  const nextItem = selectNextStoryItem(state);
  const coreReady = !state.items.some(
    (item) => item.importance === "CORE" && isWorthAsking(item),
  );

  if (!nextItem) {
    return {
      coreReady,
      shouldContinue: false,
      nextItem: null,
      reason: "no_valuable_question",
    };
  }
  if (nextItem.importance === "CORE") {
    return {
      coreReady: false,
      shouldContinue: true,
      nextItem,
      reason: "core_information_missing",
    };
  }
  if (nextItem.importance === "HELPFUL") {
    return {
      coreReady,
      shouldContinue: true,
      nextItem,
      reason: "helpful_story_information",
    };
  }
  return {
    coreReady,
    shouldContinue: true,
    nextItem,
    reason: "child_anchored_enrichment",
  };
}

function isWorthAsking(item: StoryInformationItem): boolean {
  if (item.status !== "MISSING" && item.status !== "UNCERTAIN") return false;
  if (item.purpose === "DECORATIVE") return false;
  if (!item.anchorQuote || !item.directlyUsable) return false;
  if (item.status === "MISSING" && item.askCount > 0) return false;
  if (item.status === "UNCERTAIN" && item.askCount >= 2) return false;
  if (item.importance === "OPTIONAL" && !item.childElaboration) return false;
  return true;
}

function sameInformationGoal(
  existing: StoryInformationItem,
  candidate: Omit<StoryInformationItem, "id">,
): boolean {
  if (comparable(existing.need) === comparable(candidate.need)) return true;
  if (
    !isExplanationPurpose(existing.purpose) ||
    !isExplanationPurpose(candidate.purpose) ||
    existing.kind !== candidate.kind
  ) {
    return false;
  }

  const existingAnchor = comparableAnchor(existing.anchorQuote);
  const candidateAnchor = comparableAnchor(candidate.anchorQuote);
  const shorterLength = Math.min(existingAnchor.length, candidateAnchor.length);
  return (
    shorterLength >= 3 &&
    (existingAnchor.includes(candidateAnchor) ||
      candidateAnchor.includes(existingAnchor))
  );
}

function isExplanationPurpose(
  purpose: StoryInformationPurpose,
): boolean {
  return purpose === "ANCHOR_EXPLANATION" || purpose === "CHARACTER_DEPTH";
}

function comparableAnchor(value: string): string {
  return comparable(value).replace(/[的了着]/g, "");
}

function compareQuestionValue(
  left: StoryInformationItem,
  right: StoryInformationItem,
): number {
  const importanceDifference = importanceRank(left.importance) - importanceRank(right.importance);
  if (importanceDifference !== 0) return importanceDifference;
  const statusDifference = statusRank(left.status) - statusRank(right.status);
  if (statusDifference !== 0) return statusDifference;
  const purposeDifference = purposeRank(left.purpose) - purposeRank(right.purpose);
  if (purposeDifference !== 0) return purposeDifference;
  return left.createdTurnId - right.createdTurnId || itemNumber(left.id) - itemNumber(right.id);
}

function importanceRank(value: StoryInformationImportance): number {
  if (value === "CORE") return 0;
  if (value === "HELPFUL") return 1;
  return 2;
}

function statusRank(value: StoryInformationStatus): number {
  return value === "MISSING" ? 0 : 1;
}

function purposeRank(value: StoryInformationPurpose): number {
  if (value === "STORY_CLARITY") return 0;
  if (value === "ANCHOR_EXPLANATION") return 1;
  if (value === "STORY_CONTINUITY") return 2;
  if (value === "RELATION_CHANGE") return 3;
  if (value === "CHARACTER_DEPTH") return 4;
  if (value === "VIDEO_SCENE") return 5;
  return 6;
}

function resolvedStatus(
  item: StoryInformationItem,
  outcome: StoryItemOutcome,
): StoryInformationStatus {
  if (outcome === "ANSWERED") return "COMPLETE";
  if (outcome === "DECLINED") return "DECLINED";
  if (outcome === "NOT_NEEDED") return "NOT_NEEDED";
  return item.askCount >= 2 ? "NOT_NEEDED" : "UNCERTAIN";
}

function normalizeProposal(
  value: KnownInformationProposal | MissingInformationProposal,
  status: "KNOWN" | "MISSING",
  childText: string,
  systemContext: string,
  childElaboration: boolean,
  turnId: number,
): Omit<StoryInformationItem, "id"> | null {
  if (
    !isRecord(value) ||
    !isKind(value.kind) ||
    !isImportance(value.importance) ||
    !isPurpose(value.purpose) ||
    !nonEmptyString(value.anchorQuote) ||
    !nonEmptyString(value.need) ||
    typeof value.directlyUsable !== "boolean"
  ) {
    return null;
  }
  const source = isSource(value.source) ? value.source : "CHILD_DIRECT";
  const anchorQuote = value.anchorQuote.trim();
  const sourceText = source === "SYSTEM_CONTEXT" ? systemContext : childText;
  if (!sourceText || !sourceText.includes(anchorQuote)) return null;

  let evidenceQuote: string | null = null;
  if (status === "KNOWN") {
    if (!("evidenceQuote" in value) || !nonEmptyString(value.evidenceQuote)) {
      return null;
    }
    const knownEvidence = value.evidenceQuote.trim();
    if (!sourceText.includes(knownEvidence)) return null;
    evidenceQuote = knownEvidence;
  }

  return {
    kind: value.kind,
    importance: value.importance,
    purpose: value.purpose,
    source,
    anchorQuote,
    need: value.need.trim(),
    status,
    evidenceQuote,
    directlyUsable: value.directlyUsable,
    childElaboration: source === "CHILD_DIRECT" && childElaboration,
    askCount: 0,
    createdTurnId: turnId,
    updatedTurnId: turnId,
  };
}

function normalizeItem(value: unknown): StoryInformationItem | null {
  if (
    !isRecord(value) ||
    !validItemId(value.id) ||
    !isKind(value.kind) ||
    !isImportance(value.importance) ||
    !isPurpose(value.purpose) ||
    !isSource(value.source) ||
    !nonEmptyString(value.anchorQuote) ||
    !nonEmptyString(value.need) ||
    !isStatus(value.status) ||
    typeof value.directlyUsable !== "boolean" ||
    typeof value.childElaboration !== "boolean" ||
    !nonNegativeIntegerGuard(value.askCount) ||
    !positiveInteger(value.createdTurnId) ||
    !positiveInteger(value.updatedTurnId)
  ) {
    return null;
  }
  return {
    id: value.id,
    kind: value.kind,
    importance: value.importance,
    purpose: value.purpose,
    source: value.source,
    anchorQuote: value.anchorQuote.trim(),
    need: value.need.trim(),
    status: value.status,
    evidenceQuote: nonEmptyString(value.evidenceQuote)
      ? value.evidenceQuote.trim()
      : null,
    directlyUsable: value.directlyUsable,
    childElaboration: value.childElaboration,
    askCount: value.askCount,
    createdTurnId: value.createdTurnId,
    updatedTurnId: value.updatedTurnId,
  };
}

function hasElaborationEvidence(text: string): boolean {
  if (text.length >= 32) return true;
  const clauses = text
    .split(/[，。！？；,.!?;]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return text.length >= 18 && clauses.length >= 3;
}

function unchanged(state: StoryMapState, reason: string) {
  return { applied: false, state, reason };
}

function comparable(value: string): string {
  return value.trim().replace(/\s+/g, "").toLocaleLowerCase();
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function validItemId(value: unknown): value is string {
  return typeof value === "string" && /^item-[1-9]\d*$/.test(value);
}

function itemNumber(id: string): number {
  const match = /^item-(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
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

function isStatus(value: unknown): value is StoryInformationStatus {
  return STATUSES.includes(value as StoryInformationStatus);
}

function isSource(value: unknown): value is StoryInformationSource {
  return SOURCES.includes(value as StoryInformationSource);
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function nonNegativeInteger(value: unknown): number {
  return nonNegativeIntegerGuard(value) ? value : 0;
}

function nonNegativeIntegerGuard(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
