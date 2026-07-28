export type MessageRole = "assistant" | "user";

export type GuideMessage = {
  role: MessageRole;
  content: string;
};

export type GuideRequest = {
  message: string;
  history: GuideMessage[];
  sessionId: string;
  turnId: number;
  v01State: V01State;
};

export type ValueGoal =
  | "COMMUNICATION"
  | "CREATIVITY";

export type CreativeDimension =
  | "FORM"
  | "FUNCTION"
  | "RELATION"
  | "RULE"
  | "CHANGE";

export type SupportLevel = 0 | 1 | 2;

export type DialogueMove =
  | "ACKNOWLEDGE_AND_WAIT"
  | "CLARIFY"
  | "ELABORATE"
  | "SCAFFOLD"
  | "REVISE"
  | "REFLECT"
  | "CLOSE"
  | "POSSIBILITY_EXPANSION"
  | "WHAT_IF_CHANGE"
  | "RELATION_SCENE_EXPANSION";

// Temporary response/state compatibility name. The value is always derived
// from the resolved move; the model no longer returns an `action` field.
export type DialogueAction = DialogueMove;

export type TurnAnalysis = {
  isCorrection: boolean;
  needsClarification: boolean;
  stopOrRefusal: boolean;
  expressionClear: boolean;
  isStuck: boolean;
  anchor: string | null;
};

export type ProposedDialogueDecision = {
  primaryGoal: ValueGoal;
  selectedMove: DialogueMove;
  creativeDimension: CreativeDimension | null;
  reason: string;
};

export type ResolvedDialogueDecision = {
  primaryGoal: ValueGoal;
  selectedMove: DialogueMove;
  creativeDimension: CreativeDimension | null;
  anchor: string | null;
  reason: string;
  questionBudget: 0 | 1;
  supportLevel: SupportLevel;
  accepted: boolean;
  fallbackReason: string | null;
};

export type MemoryUpdate = {
  factsToAdd: string[];
  factIdsToRemove: string[];
  eventsToAdd: string[];
};

export type V01Fact = {
  id: string;
  text: string;
};

export type V01State = {
  activeFacts: V01Fact[];
  activeEvents: string[];
  lastAction: DialogueAction | null;
  lastGoal: ValueGoal | null;
  lastMove: DialogueMove | null;
  consecutiveQuestionTurns: number;
  creativeCooldownTurnsRemaining: number;
  stuckStreak: number;
  lastCreativeDimension: CreativeDimension | null;
  exploredCreativeDimensions: CreativeDimension[];
  lastCompletedTurnId: number;
  nextFactId: number;
};

export type ParseStatus = "ok" | "schema_error" | "parse_error";
export type ParseSource =
  | "direct_json"
  | "fenced_json"
  | "extracted_json"
  | "none";
export type FactsNormalization = "none" | "object_text_to_string";

export type GuideDebug = {
  mode: "mock" | "model" | "fallback";
  questionGoal: string;
  usedKeywords: string[];
  // Kept for compatibility; this is the model request wait time.
  latencyMs: number;
  totalLatencyMs: number;
  modelLatencyMs: number;
  localProcessingLatencyMs: number;
  historyMessageCount: number;
  requestInputChars: number;
  modelContentLength: number;
  error: string | null;
  parseStatus: ParseStatus;
  parseSource: ParseSource;
  contentPresent: boolean;
  contentLength: number;
  rawPreview?: string;
  factsNormalization: FactsNormalization;
  parsedAction: DialogueAction | null;
  receivedMemoryUpdate: MemoryUpdate | null;
  primaryGoal: ValueGoal;
  selectedMove: DialogueMove;
  creativeDimension: CreativeDimension | null;
  anchor: string | null;
  questionBudget: 0 | 1;
  supportLevel: SupportLevel;
  stuckStreak: number;
  decisionAccepted: boolean;
  fallbackReason: string | null;
};

export type GuideResponse = {
  reply: string;
  action: DialogueAction;
  memoryUpdate: MemoryUpdate;
  v01State: V01State;
  shouldFinish: boolean;
  decision: ResolvedDialogueDecision;
  debug: GuideDebug;
};
