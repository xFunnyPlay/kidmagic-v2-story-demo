import { selectNextStoryItem } from "./story-map.ts";
import type { StoryMapBackgroundSnapshot } from "./story-map-background.ts";
import type { StoryInformationItem } from "./story-map.ts";
import type {
  HookAwareTurnDecision,
  HookProgressState,
  StoryHookType,
  TurnContract,
} from "../types/v2.ts";

export type PublishedStoryMapGuidance =
  | { status: "unavailable"; target: null; candidates: [] }
  | {
      status: "target";
      target: StoryInformationItem;
      candidates: StoryInformationItem[];
    }
  | { status: "exhausted"; target: null; candidates: [] };

export function selectPublishedStoryMapGuidance(
  snapshot: StoryMapBackgroundSnapshot | null,
  hookProgress: HookProgressState,
): PublishedStoryMapGuidance {
  if (
    !snapshot ||
    snapshot.throughTurnId < 1 ||
    snapshot.status !== "ready" ||
    snapshot.pendingCount > 0 ||
    snapshot.lastFinalizedTurnId < snapshot.latestSubmittedTurnId ||
    hookProgress.phase !== "COVERAGE"
  ) {
    return { status: "unavailable", target: null, candidates: [] };
  }

  const askedFocuses = hookProgress.hooks.map((hook) => hook.focus);
  const candidates: StoryInformationItem[] = [];
  const excludedNeeds = [...askedFocuses];
  for (let index = 0; index < 4; index += 1) {
    const candidate = selectNextStoryItem(snapshot.storyMap, excludedNeeds);
    if (!candidate) break;
    candidates.push(candidate);
    excludedNeeds.push(candidate.need);
  }
  if (candidates.length > 0) {
    return { status: "target", target: candidates[0], candidates };
  }

  const backgroundSettled =
    snapshot.status === "ready" &&
    snapshot.pendingCount === 0 &&
    snapshot.lastFinalizedTurnId >= snapshot.latestSubmittedTurnId;

  return backgroundSettled
    ? { status: "exhausted", target: null, candidates: [] }
    : { status: "unavailable", target: null, candidates: [] };
}

export function findMatchingStoryMapTarget(
  decision: HookAwareTurnDecision,
  targets: StoryInformationItem[],
): StoryInformationItem | null {
  return (
    targets.find((target) => decisionMatchesStoryMapTarget(decision, target)) ??
    null
  );
}

export function decisionMatchesStoryMapTarget(
  decision: HookAwareTurnDecision,
  target: StoryInformationItem,
): boolean {
  return (
    decision.nextMove === "ASK_NEW_HOOK" &&
    decision.hookSelection?.mode === "NEW_COVERAGE" &&
    comparable(decision.hookSelection.anchor) === comparable(target.anchorQuote) &&
    comparable(decision.hookSelection.focus) === comparable(target.need)
  );
}

export function buildStoryMapRecoveryDecision(
  target: StoryInformationItem,
  contract: TurnContract,
  hookProgress: HookProgressState,
): HookAwareTurnDecision {
  const question = recoveryQuestion(target);
  return {
    previousHookOutcome: hookProgress.activeHookId
      ? contract.acknowledgement === "STUCK"
        ? "UNCERTAIN"
        : "ANSWERED"
      : "NOT_APPLICABLE",
    nextMove: "ASK_NEW_HOOK",
    hookSelection: {
      mode: "NEW_COVERAGE",
      targetHookId: null,
      hookType: recoveryHookType(target),
      anchor: target.anchorQuote,
      focus: target.need,
      question,
    },
    reply: question,
  };
}

export function selectAcceptableStoryMapRecovery(
  targets: StoryInformationItem[],
  contract: TurnContract,
  hookProgress: HookProgressState,
  accepts: (decision: HookAwareTurnDecision) => boolean,
): { target: StoryInformationItem; decision: HookAwareTurnDecision } | null {
  for (const target of targets) {
    const decision = buildStoryMapRecoveryDecision(
      target,
      contract,
      hookProgress,
    );
    if (accepts(decision)) {
      return { target, decision };
    }
  }
  return null;
}

function recoveryQuestion(target: StoryInformationItem): string {
  const anchor = cleanQuestionText(target.anchorQuote);
  const need = cleanQuestionText(target.need);
  if (/为什么|怎么|怎样|什么|哪里|哪儿|谁|何时|什么时候|是否|有没有/.test(need)) {
    return `${need}呀？`;
  }
  return `关于“${anchor}”，${need}是什么呀？`;
}

function recoveryHookType(target: StoryInformationItem): StoryHookType {
  if (target.purpose === "ANCHOR_EXPLANATION") return "FEATURE_REASON";
  if (target.purpose === "RELATION_CHANGE") return "RELATION_CHANGE";
  if (target.kind === "CHARACTER") return "CHARACTER_IDENTITY";
  if (target.kind === "VISUAL_DETAIL") return "FEATURE_REASON";
  if (target.kind === "MOTIVATION") return "EMOTION_CAUSE";
  if (target.kind === "RELATIONSHIP") return "RELATION_CHANGE";
  if (target.kind === "ACTION_CAUSE" || target.kind === "OUTCOME") {
    return "CAUSAL_LINK";
  }
  return "ACTION_PROCESS";
}

function cleanQuestionText(value: string): string {
  return value.trim().replace(/[？?。！!]+/g, "").replace(/呀+$/g, "");
}

function comparable(value: string): string {
  return value.trim().replace(/\s+/g, "").toLocaleLowerCase();
}
