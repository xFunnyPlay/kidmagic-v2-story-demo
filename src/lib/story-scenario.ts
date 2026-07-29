import type { StoryScenario } from "../types/v2";

export const MAX_SCENARIO_BACKGROUND_CHARS = 1200;
export const MAX_SCENARIO_TASK_CHARS = 500;

export function normalizeStoryScenario(value: unknown): StoryScenario | null {
  if (!isRecord(value)) return null;
  const id = normalizeField(value.id, 100);
  const background = normalizeField(
    value.background,
    MAX_SCENARIO_BACKGROUND_CHARS,
  );
  const creativeTask = normalizeField(
    value.creativeTask,
    MAX_SCENARIO_TASK_CHARS,
  );
  if (!id || !background || !creativeTask) return null;
  return { id, background, creativeTask };
}

function normalizeField(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) return null;
  return normalized;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
