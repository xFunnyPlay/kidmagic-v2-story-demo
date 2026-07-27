export type GuideTimingMetrics = {
  totalLatencyMs: number;
  modelLatencyMs: number;
  localProcessingLatencyMs: number;
  historyMessageCount: number;
  requestInputChars: number;
  modelContentLength: number;
};

type GuideTimingInput = {
  requestReceivedAt: number;
  modelRequestStartedAt: number;
  modelResponseReceivedAt: number;
  responsePreparedAt: number;
  historyMessageCount: number;
  requestInputChars: number;
  modelContentLength: number;
};

export function buildGuideTiming(
  input: GuideTimingInput,
): GuideTimingMetrics {
  const modelLatencyMs = elapsed(
    input.modelResponseReceivedAt,
    input.modelRequestStartedAt,
  );
  const localProcessingLatencyMs = elapsed(
    input.responsePreparedAt,
    input.modelResponseReceivedAt,
  );
  const measuredTotalLatencyMs = elapsed(
    input.responsePreparedAt,
    input.requestReceivedAt,
  );

  return {
    totalLatencyMs: Math.max(measuredTotalLatencyMs, modelLatencyMs),
    modelLatencyMs,
    localProcessingLatencyMs,
    historyMessageCount: nonNegativeInteger(input.historyMessageCount),
    requestInputChars: nonNegativeInteger(input.requestInputChars),
    modelContentLength: nonNegativeInteger(input.modelContentLength),
  };
}

export function countRequestInputChars(messages: unknown[]): number {
  return messages.reduce<number>((total, message) => {
    if (!isRecord(message)) return total;
    return total + countContentChars(message.content);
  }, 0);
}

function countContentChars(content: unknown): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce<number>((total, part) => {
    if (!isRecord(part) || typeof part.text !== "string") return total;
    return total + part.text.length;
  }, 0);
}

function elapsed(later: number, earlier: number): number {
  if (!Number.isFinite(later) || !Number.isFinite(earlier)) return 0;
  return Math.max(0, Math.round(later - earlier));
}

function nonNegativeInteger(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
