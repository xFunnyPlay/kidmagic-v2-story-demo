export type TypewriterPace = "acknowledgement" | "continuation";

export type TypewriterQueue = {
  enqueue(text: string, pace: TypewriterPace): void;
  drain(): Promise<void>;
  cancel(): void;
};

type TypewriterQueueOptions = {
  onCharacter(character: string): void;
  acknowledgementDelayMs?: number;
  continuationDelayMs?: number;
};

type QueuedCharacter = {
  value: string;
  delayMs: number;
};

export function createTypewriterQueue(
  options: TypewriterQueueOptions,
): TypewriterQueue {
  const acknowledgementDelayMs = nonNegativeDelay(
    options.acknowledgementDelayMs,
    150,
  );
  const continuationDelayMs = nonNegativeDelay(
    options.continuationDelayMs,
    55,
  );
  const queue: QueuedCharacter[] = [];
  const drainWaiters = new Set<() => void>();
  let running = false;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wakeDelay: (() => void) | null = null;

  function enqueue(text: string, pace: TypewriterPace) {
    if (cancelled || !text) return;
    const delayMs =
      pace === "acknowledgement"
        ? acknowledgementDelayMs
        : continuationDelayMs;
    queue.push(
      ...Array.from(text, (value) => ({
        value,
        delayMs: delayAfter(value, delayMs),
      })),
    );
    void run();
  }

  async function run() {
    if (running || cancelled) return;
    running = true;
    while (!cancelled && queue.length > 0) {
      const character = queue.shift();
      if (!character) break;
      options.onCharacter(character.value);
      await wait(character.delayMs);
    }
    running = false;
    if (queue.length === 0 || cancelled) resolveDrainWaiters();
  }

  function drain(): Promise<void> {
    if ((!running && queue.length === 0) || cancelled) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      drainWaiters.add(resolve);
    });
  }

  function cancel() {
    if (cancelled) return;
    cancelled = true;
    queue.length = 0;
    wakeDelay?.();
    resolveDrainWaiters();
  }

  function wait(delayMs: number): Promise<void> {
    if (delayMs === 0 || cancelled) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        timer = null;
        wakeDelay = null;
        resolve();
      };
      wakeDelay = finish;
      timer = setTimeout(finish, delayMs);
    });
  }

  function resolveDrainWaiters() {
    for (const resolve of drainWaiters) resolve();
    drainWaiters.clear();
  }

  return { enqueue, drain, cancel };
}

function delayAfter(character: string, baseDelayMs: number): number {
  return /[，。！？；、,.!?]/.test(character)
    ? baseDelayMs + Math.min(90, baseDelayMs)
    : baseDelayMs;
}

function nonNegativeDelay(value: unknown, fallback: number): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
    ? value
    : fallback;
}
