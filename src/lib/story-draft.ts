import type { StoryDraft, StoryScenario } from "../types/v2.ts";
import { isExplicitStopText } from "./fast-controller.ts";

export function buildStoryDraft(
  scenario: StoryScenario,
  childContext: string,
): StoryDraft {
  const background = cleanSentence(scenario.background);
  const childContributions = dedupe(
    childContext
      .split("\n")
      .map(cleanSentence)
      .filter((text) => text && isStoryContribution(text)),
  );
  return {
    background,
    childContributions,
    text: [background, ...childContributions]
      .filter(Boolean)
      .map(withSentenceEnding)
      .join(""),
  };
}

function isStoryContribution(text: string): boolean {
  const comparable = text.replace(/[。！!？?～~]+$/g, "").trim();
  if (!comparable) return false;
  if (isExplicitStopText(text)) return false;
  if (
    /^(?:我(?:还是|也|真的)?\s*)?(?:不知道|不清楚|没想好|没有想好|没想过|没有想过|没有|没了|没有了)$/.test(
      comparable,
    )
  ) {
    return false;
  }
  if (/^(?:嗯|嗯嗯|好|好的|对|对的|是|是的)$/.test(comparable)) {
    return false;
  }
  if (
    /^(?:(?:我|我们)(?:现在|还是|真的)?\s*)?(?:不想说|不想讲|不想继续|先不说|先不讲|结束|停下|到这里|就这样)/.test(
      comparable,
    )
  ) {
    return false;
  }
  return true;
}

function cleanSentence(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function withSentenceEnding(value: string): string {
  return /[。！!？?]$/.test(value) ? value : `${value}。`;
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const comparable = value.replace(/[。！!？?～~]+$/g, "").trim();
    if (!comparable || seen.has(comparable)) return false;
    seen.add(comparable);
    return true;
  });
}
