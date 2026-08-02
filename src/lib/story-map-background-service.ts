import OpenAI from "openai";
import {
  StoryMapBackgroundRuntime,
  isStoryMapBackgroundEnabled,
} from "./story-map-background.ts";
import type {
  StoryMapBackgroundSnapshot,
  StoryMapBackgroundSubmitResult,
} from "./story-map-background.ts";
import {
  buildStoryMapPlannerModelRequest,
  parseStoryMapPlannerOutput,
} from "./story-map-planner.ts";

const runtime = new StoryMapBackgroundRuntime({ enabled: true });

const INCREMENTAL_MIN_CHARS = 28;

export function submitInitialStoryMapPlanning(input: {
  sessionId: string;
  turnId: number;
  childText: string;
  systemContext: string;
}): StoryMapBackgroundSubmitResult {
  if (!isStoryMapBackgroundEnabled()) {
    return { accepted: false, reason: "feature_disabled" };
  }
  if (input.turnId !== 1) {
    return { accepted: false, reason: "stale_turn" };
  }

  const apiKey = process.env.MODEL_API_KEY;
  const baseURL = process.env.MODEL_BASE_URL;
  const model = process.env.MODEL_ID;
  if (!apiKey || !baseURL || !model) {
    return { accepted: false, reason: "invalid_input" };
  }

  return runtime.submit(input, (plannerInput) =>
    analyzeStoryMapTurn(plannerInput, {
      apiKey,
      baseURL,
      model,
      incremental: false,
      existingNeeds: [],
      existingItems: [],
      allowExpansion: true,
    }),
  );
}

export function submitIncrementalStoryMapPlanning(input: {
  sessionId: string;
  turnId: number;
  childText: string;
  childContext: string;
  systemContext: string;
}): StoryMapBackgroundSubmitResult {
  if (!isStoryMapBackgroundEnabled()) {
    return { accepted: false, reason: "feature_disabled" };
  }
  if (input.turnId <= 1) {
    return { accepted: false, reason: "stale_turn" };
  }

  const shouldAnalyze = shouldAnalyzeIncrementalStoryMap(input.childText);
  const snapshot = runtime.getSnapshot(input.sessionId);
  const existingItems = snapshot.storyMap.items
    .filter(
      (item) => item.status === "MISSING" || item.status === "UNCERTAIN",
    )
    .map(({ id, anchorQuote, need, status }) => ({
      id,
      anchorQuote,
      need,
      status: status as "MISSING" | "UNCERTAIN",
    }));
  const existingNeeds = existingItems.map((item) => item.need);
  return runtime.submit(input, async (plannerInput) => {
    if (!shouldAnalyze && existingItems.length === 0) {
      return {
        childText: plannerInput.childText,
        childContext: plannerInput.childContext,
        systemContext: plannerInput.systemContext,
        resolved: [],
        known: [],
        missing: [],
      };
    }

    const apiKey = process.env.MODEL_API_KEY;
    const baseURL = process.env.MODEL_BASE_URL;
    const model = process.env.MODEL_ID;
    if (!apiKey || !baseURL || !model) {
      throw new Error("story_map_configuration_error");
    }
    return analyzeStoryMapTurn(plannerInput, {
      apiKey,
      baseURL,
      model,
      incremental: true,
      existingNeeds,
      existingItems,
      allowExpansion: shouldAnalyze,
    });
  });
}

export function shouldAnalyzeIncrementalStoryMap(childText: string): boolean {
  const normalized = childText.trim().replace(/\s+/g, " ");
  if (normalized.length < INCREMENTAL_MIN_CHARS) return false;
  if (/^(?:不知道|不清楚|没有|没想过|不想说|不想讲)[。！!？?]*$/.test(normalized)) {
    return false;
  }
  const clauses = normalized
    .split(/[，。；！？!?]/)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length >= 4);
  const connectors = normalized.match(
    /然后|后来|因为|所以|但是|突然|接着|发现|决定|为了|于是/g,
  );
  return clauses.length >= 2 || (connectors?.length ?? 0) >= 2;
}

export function getPublishedStoryMapSnapshot(
  sessionId: string,
): StoryMapBackgroundSnapshot | null {
  if (!isStoryMapBackgroundEnabled()) return null;
  return runtime.getSnapshot(sessionId);
}

export function completePublishedStoryMapItems(input: {
  sessionId: string;
  itemIds: string[];
  childText: string;
  turnId: number;
}): boolean {
  if (!isStoryMapBackgroundEnabled()) return false;
  return runtime.completeItems(
    input.sessionId,
    input.itemIds,
    input.childText,
    input.turnId,
  );
}

export function resetPublishedStoryMap(sessionId: string): void {
  runtime.reset(sessionId);
}

async function analyzeStoryMapTurn(
  plannerInput: {
    childText: string;
    childContext?: string;
    systemContext?: string;
  },
  options: {
    apiKey: string;
    baseURL: string;
    model: string;
    incremental: boolean;
    existingNeeds: string[];
    existingItems: Array<{
      id: string;
      anchorQuote: string;
      need: string;
      status: "MISSING" | "UNCERTAIN";
    }>;
    allowExpansion: boolean;
  },
) {
  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
    timeout: 20_000,
    maxRetries: 0,
  });
  const completion = await client.chat.completions.create(
    buildStoryMapPlannerModelRequest({
      model: options.model,
      childText: plannerInput.childText,
      childContext: plannerInput.childContext,
      systemContext: plannerInput.systemContext,
      incremental: options.incremental,
      existingNeeds: options.existingNeeds,
      existingItems: options.existingItems,
      allowExpansion: options.allowExpansion,
    }),
  );
  const content = completion.choices[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("empty_story_map_content");
  }
  const parsed = parseStoryMapPlannerOutput(content, {
    childText: plannerInput.childText,
    childContext: plannerInput.childContext,
    systemContext: plannerInput.systemContext,
    incremental: options.incremental,
    existingNeeds: options.existingNeeds,
    existingItems: options.existingItems,
    allowExpansion: options.allowExpansion,
  });
  if (parsed.status !== "ok") {
    throw new Error(parsed.status);
  }
  return parsed.proposal;
}
