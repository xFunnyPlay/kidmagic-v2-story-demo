import {
  INITIAL_STORY_MAP_STATE,
  applyStoryMapAnalysis,
  completeStoryItems,
  normalizeStoryMapState,
} from "./story-map.ts";
import type {
  StoryMapAnalysisProposal,
  StoryMapState,
} from "./story-map.ts";

export type StoryMapBackgroundInput = {
  sessionId: string;
  turnId: number;
  childText: string;
  childContext?: string;
  systemContext?: string;
};

export type StoryMapBackgroundAnalyzer = (
  input: StoryMapBackgroundInput,
) => Promise<StoryMapAnalysisProposal>;

export type StoryMapBackgroundSubmitResult =
  | { accepted: true; reason: "accepted" }
  | {
      accepted: false;
      reason: "feature_disabled" | "invalid_input" | "stale_turn";
    };

export type StoryMapBackgroundSnapshot = {
  status: "idle" | "running" | "ready" | "error";
  latestSubmittedTurnId: number;
  lastFinalizedTurnId: number;
  throughTurnId: number;
  pendingCount: number;
  error: string | null;
  storyMap: StoryMapState;
};

type CompletedJob =
  | {
      status: "ok";
      input: StoryMapBackgroundInput;
      proposal: StoryMapAnalysisProposal;
    }
  | {
      status: "error";
      input: StoryMapBackgroundInput;
      error: string;
    };

type SessionRuntime = {
  generation: number;
  latestSubmittedTurnId: number;
  lastFinalizedTurnId: number;
  pendingTurnIds: Set<number>;
  completedJobs: Map<number, CompletedJob>;
  error: string | null;
  storyMap: StoryMapState;
};

export class StoryMapBackgroundRuntime {
  readonly enabled: boolean;
  readonly #sessions = new Map<string, SessionRuntime>();

  constructor(options: { enabled?: boolean } = {}) {
    this.enabled = options.enabled ?? false;
  }

  submit(
    input: StoryMapBackgroundInput,
    analyze: StoryMapBackgroundAnalyzer,
  ): StoryMapBackgroundSubmitResult {
    if (!this.enabled) {
      return { accepted: false, reason: "feature_disabled" };
    }
    const normalized = normalizeInput(input);
    if (!normalized || typeof analyze !== "function") {
      return { accepted: false, reason: "invalid_input" };
    }

    const session = this.#session(normalized.sessionId);
    if (normalized.turnId <= session.latestSubmittedTurnId) {
      return { accepted: false, reason: "stale_turn" };
    }

    session.latestSubmittedTurnId = normalized.turnId;
    session.pendingTurnIds.add(normalized.turnId);
    const generation = session.generation;

    void Promise.resolve()
      .then(() => analyze(structuredClone(normalized)))
      .then((proposal) => {
        this.#complete(normalized.sessionId, generation, {
          status: "ok",
          input: normalized,
          proposal,
        });
      })
      .catch(() => {
        this.#complete(normalized.sessionId, generation, {
          status: "error",
          input: normalized,
          error: "analysis_error",
        });
      });

    return { accepted: true, reason: "accepted" };
  }

  getSnapshot(sessionId: string): StoryMapBackgroundSnapshot {
    const normalizedSessionId = normalizeText(sessionId);
    const session = normalizedSessionId
      ? this.#sessions.get(normalizedSessionId)
      : undefined;
    if (!session) return emptySnapshot();

    const pendingCount = session.pendingTurnIds.size;
    return structuredClone({
      status:
        pendingCount > 0
          ? "running"
          : session.error
            ? "error"
            : session.lastFinalizedTurnId > 0
              ? "ready"
              : "idle",
      latestSubmittedTurnId: session.latestSubmittedTurnId,
      lastFinalizedTurnId: session.lastFinalizedTurnId,
      throughTurnId: session.storyMap.lastUpdatedTurnId,
      pendingCount,
      error: session.error,
      storyMap: session.storyMap,
    });
  }

  completeItems(
    sessionId: string,
    itemIds: string[],
    childText: string,
    turnId: number,
  ): boolean {
    const normalizedSessionId = normalizeText(sessionId);
    const session = normalizedSessionId
      ? this.#sessions.get(normalizedSessionId)
      : undefined;
    if (!session) return false;

    const completed = completeStoryItems(
      session.storyMap,
      itemIds,
      childText,
      turnId,
    );
    if (!completed.applied) return false;
    session.storyMap = normalizeStoryMapState(completed.state);
    return true;
  }

  reset(sessionId: string): void {
    const normalizedSessionId = normalizeText(sessionId);
    if (!normalizedSessionId) return;
    const previousGeneration =
      this.#sessions.get(normalizedSessionId)?.generation ?? 0;
    this.#sessions.set(
      normalizedSessionId,
      createSession(previousGeneration + 1),
    );
  }

  #session(sessionId: string): SessionRuntime {
    const existing = this.#sessions.get(sessionId);
    if (existing) return existing;
    const created = createSession(1);
    this.#sessions.set(sessionId, created);
    return created;
  }

  #complete(
    sessionId: string,
    generation: number,
    completed: CompletedJob,
  ): void {
    const session = this.#sessions.get(sessionId);
    if (!session || session.generation !== generation) return;
    if (!session.pendingTurnIds.has(completed.input.turnId)) return;

    session.completedJobs.set(completed.input.turnId, completed);
    this.#publishCompletedInOrder(session);
  }

  #publishCompletedInOrder(session: SessionRuntime): void {
    let nextTurnId = session.lastFinalizedTurnId + 1;
    while (session.completedJobs.has(nextTurnId)) {
      const completed = session.completedJobs.get(nextTurnId)!;
      session.completedJobs.delete(nextTurnId);
      session.pendingTurnIds.delete(nextTurnId);
      session.lastFinalizedTurnId = nextTurnId;

      if (completed.status === "error") {
        session.error = completed.error;
        nextTurnId += 1;
        continue;
      }
      if (!proposalMatchesInput(completed.proposal, completed.input)) {
        session.error = "proposal_input_mismatch";
        nextTurnId += 1;
        continue;
      }

      const applied = applyStoryMapAnalysis(
        session.storyMap,
        completed.proposal,
        nextTurnId,
      );
      if (applied.applied) {
        session.storyMap = normalizeStoryMapState(applied.state);
        session.error = null;
      } else {
        session.error = `analysis_rejected:${applied.reason}`;
      }
      nextTurnId += 1;
    }
  }
}

export function isStoryMapBackgroundEnabled(
  value: string | undefined = process.env.STORY_MAP_BACKGROUND_ENABLED,
): boolean {
  return typeof value === "string" && ["1", "true", "yes", "on"].includes(
    value.trim().toLowerCase(),
  );
}

function createSession(generation: number): SessionRuntime {
  return {
    generation,
    latestSubmittedTurnId: 0,
    lastFinalizedTurnId: 0,
    pendingTurnIds: new Set(),
    completedJobs: new Map(),
    error: null,
    storyMap: structuredClone(INITIAL_STORY_MAP_STATE),
  };
}

function emptySnapshot(): StoryMapBackgroundSnapshot {
  return {
    status: "idle",
    latestSubmittedTurnId: 0,
    lastFinalizedTurnId: 0,
    throughTurnId: 0,
    pendingCount: 0,
    error: null,
    storyMap: structuredClone(INITIAL_STORY_MAP_STATE),
  };
}

function normalizeInput(
  input: StoryMapBackgroundInput,
): StoryMapBackgroundInput | null {
  if (
    !input ||
    typeof input !== "object" ||
    !normalizeText(input.sessionId) ||
    !positiveInteger(input.turnId) ||
    !normalizeText(input.childText) ||
    (input.childContext !== undefined &&
      typeof input.childContext !== "string") ||
    (input.systemContext !== undefined &&
      typeof input.systemContext !== "string")
  ) {
    return null;
  }
  return {
    sessionId: normalizeText(input.sessionId),
    turnId: input.turnId,
    childText: normalizeText(input.childText),
    childContext: normalizeText(input.childContext ?? input.childText),
    systemContext: normalizeText(input.systemContext ?? ""),
  };
}

function proposalMatchesInput(
  proposal: StoryMapAnalysisProposal,
  input: StoryMapBackgroundInput,
): boolean {
  return (
    proposal !== null &&
    typeof proposal === "object" &&
    normalizeText(proposal.childText) === input.childText &&
    normalizeText(proposal.childContext ?? proposal.childText) ===
      normalizeText(input.childContext ?? input.childText) &&
    normalizeText(proposal.systemContext ?? "") ===
      normalizeText(input.systemContext ?? "")
  );
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
