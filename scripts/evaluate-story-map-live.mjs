import OpenAI from "openai";

import {
  buildStoryMapPlannerModelRequest,
  parseStoryMapPlannerOutput,
} from "../src/lib/story-map-planner.ts";
import {
  INITIAL_STORY_MAP_STATE,
  applyStoryMapAnalysis,
  assessStoryMap,
} from "../src/lib/story-map.ts";

const argumentsResult = parseArguments(process.argv.slice(2));
if (!argumentsResult.ok) {
  console.error(argumentsResult.message);
  console.error(
    'Usage: node --env-file=.env.local scripts/evaluate-story-map-live.mjs --story "儿童故事" [--background "系统背景"]',
  );
  process.exitCode = argumentsResult.help ? 0 : 2;
} else {
  await evaluateOnce(argumentsResult.value);
}

async function evaluateOnce({ childText, systemContext }) {
  const apiKey = process.env.MODEL_API_KEY;
  const baseURL = process.env.MODEL_BASE_URL;
  const model = process.env.MODEL_ID;
  if (!apiKey || !baseURL || !model) {
    console.error(
      JSON.stringify({
        status: "configuration_error",
        configured: {
          MODEL_API_KEY: Boolean(apiKey),
          MODEL_BASE_URL: Boolean(baseURL),
          MODEL_ID: Boolean(model),
        },
      }),
    );
    process.exitCode = 2;
    return;
  }

  const client = new OpenAI({
    apiKey,
    baseURL,
    timeout: 30000,
    maxRetries: 0,
  });
  const request = buildStoryMapPlannerModelRequest({
    model,
    childText,
    systemContext,
  });
  const startedAt = performance.now();

  try {
    const completion = await client.chat.completions.create(request);
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const content = completion.choices[0]?.message?.content;
    const parsed = parseStoryMapPlannerOutput(
      typeof content === "string" ? content : "",
      { childText, systemContext },
    );
    if (parsed.status !== "ok") {
      console.log(
        JSON.stringify(
          {
            status: parsed.status,
            latencyMs,
            issues: parsed.issues,
          },
          null,
          2,
        ),
      );
      process.exitCode = 1;
      return;
    }

    const applied = applyStoryMapAnalysis(
      INITIAL_STORY_MAP_STATE,
      parsed.proposal,
      1,
    );
    if (!applied.applied) {
      console.log(
        JSON.stringify(
          {
            status: "application_error",
            latencyMs,
            reason: applied.reason,
          },
          null,
          2,
        ),
      );
      process.exitCode = 1;
      return;
    }

    const assessment = assessStoryMap(applied.state);
    console.log(
      JSON.stringify(
        {
          status: "ok",
          latencyMs,
          acceptedItemCount: applied.state.items.length,
          ignoredProposalCount: applied.ignoredProposalCount,
          shouldContinue: assessment.shouldContinue,
          nextNeed: assessment.nextItem?.need ?? null,
          nextImportance: assessment.nextItem?.importance ?? null,
          items: applied.state.items.map((item) => ({
            id: item.id,
            source: item.source,
            kind: item.kind,
            importance: item.importance,
            purpose: item.purpose,
            status: item.status,
            need: item.need,
            anchorQuote: item.anchorQuote,
            evidenceQuote: item.evidenceQuote,
            directlyUsable: item.directlyUsable,
          })),
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        status: "upstream_error",
        error: safeError(error),
      }),
    );
    process.exitCode = 1;
  }
}

function parseArguments(values) {
  if (values.includes("--help")) {
    return { ok: false, help: true, message: "Story Map single-call evaluator" };
  }
  const allowed = new Set(["--story", "--background"]);
  const parsed = {};
  for (let index = 0; index < values.length; index += 2) {
    const flag = values[index];
    const value = values[index + 1];
    if (!allowed.has(flag) || typeof value !== "string" || value.startsWith("--")) {
      return { ok: false, help: false, message: `Invalid argument: ${flag ?? ""}` };
    }
    parsed[flag] = value.trim();
  }
  if (!parsed["--story"]) {
    return { ok: false, help: false, message: "Missing required --story" };
  }
  return {
    ok: true,
    value: {
      childText: parsed["--story"],
      systemContext: parsed["--background"] ?? "",
    },
  };
}

function safeError(error) {
  if (!(error instanceof Error)) return { name: "UnknownError" };
  return {
    name: error.name,
    constructorName: error.constructor?.name,
    status:
      "status" in error && typeof error.status === "number"
        ? error.status
        : undefined,
    code:
      "code" in error && typeof error.code === "string"
        ? error.code
        : undefined,
  };
}
