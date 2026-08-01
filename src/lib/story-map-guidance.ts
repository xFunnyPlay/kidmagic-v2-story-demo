import { selectNextStoryItem } from "./story-map.ts";
import type { StoryMapBackgroundSnapshot } from "./story-map-background.ts";
import type { StoryInformationItem } from "./story-map.ts";
import type {
  HookAwareTurnDecision,
  HookProgressState,
} from "../types/v2.ts";

export type PublishedStoryMapGuidance =
  | { status: "unavailable"; target: null }
  | { status: "target"; target: StoryInformationItem }
  | { status: "exhausted"; target: null };

export function selectPublishedStoryMapGuidance(
  snapshot: StoryMapBackgroundSnapshot | null,
  hookProgress: HookProgressState,
): PublishedStoryMapGuidance {
  if (
    !snapshot ||
    snapshot.throughTurnId < 1 ||
    hookProgress.phase !== "COVERAGE"
  ) {
    return { status: "unavailable", target: null };
  }

  const askedFocuses = hookProgress.hooks.map((hook) => hook.focus);
  const target = selectNextStoryItem(snapshot.storyMap, askedFocuses);
  return target
    ? { status: "target", target }
    : { status: "exhausted", target: null };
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

function comparable(value: string): string {
  return value.trim().replace(/\s+/g, "").toLocaleLowerCase();
}
