import { normalizeHookProgressState } from "./hook-progress.ts";
import type {
  HookProgressStatus,
  PreviousHookOutcome,
  StoryHookType,
} from "../types/v2";

export type CoverageArea =
  | "CHARACTER_AND_MOTIVATION"
  | "ACTION_AND_CAUSALITY"
  | "RELATION_AND_CHANGE";

const COVERAGE_AREAS: CoverageArea[] = [
  "CHARACTER_AND_MOTIVATION",
  "ACTION_AND_CAUSALITY",
  "RELATION_AND_CHANGE",
];

export type CoverageReadiness = {
  readyForExpansion: boolean;
  coveredAreas: CoverageArea[];
  missingAreas: CoverageArea[];
};

export function coverageAreaForHookType(
  hookType: StoryHookType,
): CoverageArea {
  if (
    hookType === "CHARACTER_IDENTITY" ||
    hookType === "FEATURE_REASON" ||
    hookType === "EMOTION_CAUSE"
  ) {
    return "CHARACTER_AND_MOTIVATION";
  }
  if (hookType === "RELATION_CHANGE") {
    return "RELATION_AND_CHANGE";
  }
  return "ACTION_AND_CAUSALITY";
}

export function getCoverageReadiness(
  previousState: unknown,
  activeHookOutcome: PreviousHookOutcome = "NOT_APPLICABLE",
): CoverageReadiness {
  const state = normalizeHookProgressState(previousState);
  const covered = new Set<CoverageArea>();

  for (const hook of state.hooks) {
    if (
      coverageStatusIsResolved(hook.status) ||
      (
        hook.id === state.activeHookId &&
        outcomeResolvesActiveHook(activeHookOutcome)
      )
    ) {
      covered.add(coverageAreaForHookType(hook.hookType));
    }
  }

  const coveredAreas = COVERAGE_AREAS.filter((area) =>
    covered.has(area),
  );
  const missingAreas = COVERAGE_AREAS.filter(
    (area) => !covered.has(area),
  );
  return {
    readyForExpansion: missingAreas.length === 0,
    coveredAreas,
    missingAreas,
  };
}

function coverageStatusIsResolved(
  status: HookProgressStatus,
): boolean {
  return (
    status === "ANSWERED" ||
    status === "UNCERTAIN" ||
    status === "EXPANSION_ASKED" ||
    status === "COMPLETE" ||
    status === "CLOSED"
  );
}

function outcomeResolvesActiveHook(
  outcome: PreviousHookOutcome,
): boolean {
  return (
    outcome === "ANSWERED" ||
    outcome === "UNCERTAIN" ||
    outcome === "REJECTED" ||
    outcome === "STOP"
  );
}
