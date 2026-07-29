export type MessageRole = "assistant" | "user";

export type ChatMessage = {
  role: MessageRole;
  content: string;
};

export type StoryScenario = {
  id: string;
  background: string;
  creativeTask: string;
};

export type CreativeDimension =
  | "FORM"
  | "FUNCTION"
  | "RELATION"
  | "RULE"
  | "CHANGE"
  | "STORY_HOOK";

export type GuidanceStyle =
  | "POSSIBILITY"
  | "WHAT_IF"
  | "RELATION"
  | "STORY_HOOK"
  | "NARROW"
  | "OPTIONS";

export type V2Move =
  | "GUIDE"
  | "REVISE"
  | "CLOSE"
  | "SUPPORT_NARROW"
  | "SUPPORT_OPTIONS"
  | "PAUSE";

export type V2State = {
  lastCompletedTurnId: number;
  meaningfulTurnCount: number;
  stuckStreak: number;
  usedDimensions: CreativeDimension[];
  lastDimension: CreativeDimension | null;
  lastMove: V2Move | null;
};

export type TurnGuidance = {
  enabled: boolean;
  dimension: CreativeDimension | null;
  style: GuidanceStyle | null;
};

export type TurnContract = {
  move: V2Move;
  acknowledgement: "NORMAL" | "CORRECTION" | "STOP" | "STUCK";
  guidance: TurnGuidance;
  questionBudget: 0 | 1;
  supportLevel: 0 | 1 | 2;
  anchor: string;
  reason: string;
};

export type GuideRequest = {
  message: string;
  history: ChatMessage[];
  scenario: StoryScenario;
  sessionId: string;
  turnId: number;
  v2State: V2State;
};

export type StreamDebug = {
  localControllerMs: number;
  firstContentMs: number | null;
  modelFirstContentMs: number | null;
  modelLatencyMs: number;
  totalLatencyMs: number;
  historyMessageCount: number;
  requestInputChars: number;
  error: string | null;
};

export type GuideStreamEvent =
  | {
      type: "meta";
      turnId: number;
      contract: TurnContract;
    }
  | {
      type: "delta";
      text: string;
    }
  | {
      type: "done";
      turnId: number;
      v2State: V2State;
      contract: TurnContract;
      debug: StreamDebug;
    };
