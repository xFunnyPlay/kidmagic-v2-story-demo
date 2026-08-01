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

  return runtime.submit(input, async (plannerInput) => {
    const client = new OpenAI({
      apiKey,
      baseURL,
      timeout: 20_000,
      maxRetries: 0,
    });
    const completion = await client.chat.completions.create(
      buildStoryMapPlannerModelRequest({
        model,
        childText: plannerInput.childText,
        systemContext: plannerInput.systemContext,
      }),
    );
    const content = completion.choices[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new Error("empty_story_map_content");
    }
    const parsed = parseStoryMapPlannerOutput(content, plannerInput);
    if (parsed.status !== "ok") {
      throw new Error(parsed.status);
    }
    return parsed.proposal;
  });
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
