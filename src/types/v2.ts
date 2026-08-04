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

export type EngagementStatus =
  | "ENGAGED"
  | "UNCERTAIN"
  | "DISENGAGED";

export type EngagementEvidence =
  | "ANSWERED_CURRENT_HOOK"
  | "ADDED_NEW_DETAIL"
  | "ADDED_NEW_EVENT"
  | "SPONTANEOUS_EXTENSION"
  | "CORRECTED_STORY"
  | "ASKED_FOR_HELP"
  | "CHANGED_DIRECTION"
  | "STUCK"
  | "VERY_SHORT_RESPONSE"
  | "DID_NOT_ANSWER_HOOK"
  | "UNCLEAR_REFERENCE"
  | "EXPLICIT_STOP";

export type StoryReadiness =
  | "NEEDS_COVERAGE"
  | "READY_TO_EXPAND"
  | "READY_TO_WRAP";

export type SemanticNextMove =
  | "ASK_COVERAGE"
  | "ASK_EXPANSION"
  | "OFFER_SCAFFOLD"
  | "WRAP_UP"
  | "STOP";

export type StoryHookType =
  | "CHARACTER_IDENTITY"
  | "FEATURE_REASON"
  | "EMOTION_CAUSE"
  | "ACTION_PROCESS"
  | "CAUSAL_LINK"
  | "RELATION_CHANGE"
  | "CHALLENGE"
  | "SOLUTION";

export type HookGuidancePhase =
  | "COVERAGE"
  | "EXPANSION"
  | "WRAP";

export type HookProgressStatus =
  | "COVERAGE_ASKED"
  | "ANSWERED"
  | "UNCERTAIN"
  | "EXPANSION_ASKED"
  | "COMPLETE"
  | "CLOSED";

export type HookExpansionKind =
  | "SCAFFOLD"
  | "CREATIVE";

export type StoryHookProgress = {
  id: string;
  hookType: StoryHookType;
  anchor: string;
  focus: string;
  coverageQuestion: string;
  coverageAnswerText: string | null;
  coverageTurnId: number;
  status: HookProgressStatus;
  expansionKind: HookExpansionKind | null;
  expansionQuestion: string | null;
  lastUpdatedTurnId: number;
};

export type HookProgressState = {
  phase: HookGuidancePhase;
  activeHookId: string | null;
  nextHookId: number;
  lastUpdatedTurnId: number;
  hooks: StoryHookProgress[];
};

export type HookResponseOutcome =
  | "ANSWERED"
  | "UNCERTAIN"
  | "REJECTED"
  | "STOP";

export type PreviousHookOutcome =
  | HookResponseOutcome
  | "NOT_APPLICABLE";

export type HookAwareNextMove =
  | "ASK_NEW_HOOK"
  | "ASK_EXPANSION"
  | "WRAP_UP"
  | "STOP";

export type HookSelectionMode =
  | "NEW_COVERAGE"
  | "REVISIT_UNCERTAIN"
  | "EXPAND_ANSWERED";

export type HookSelection = {
  mode: HookSelectionMode;
  targetHookId: string | null;
  hookType: StoryHookType;
  anchor: string;
  focus: string;
  question: string;
};

export type HookAwareTurnDecision = {
  previousHookOutcome: PreviousHookOutcome;
  nextMove: HookAwareNextMove;
  hookSelection: HookSelection | null;
  reply: string;
};

export type QuestionQuality = {
  grounded: boolean;
  newGap: boolean;
  taskRelevant: boolean;
  advancesStory: boolean;
  phaseAppropriate: boolean;
  notAlreadyAnswered: boolean;
  notRepeated: boolean;
};

export type CandidateQuestion = {
  hookType: StoryHookType;
  anchor: string;
  purpose: string;
  question: string;
  quality: QuestionQuality;
};

export type SemanticTurnDecision = {
  engagement: {
    status: EngagementStatus;
    evidence: EngagementEvidence[];
  };
  storyReadiness: StoryReadiness;
  nextMove: SemanticNextMove;
  candidateQuestion: CandidateQuestion | null;
  reply: string;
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
  hookProgress: HookProgressState;
};

export type StoryDraft = {
  background: string;
  childContributions: string[];
  text: string;
};

export type StreamDebug = {
  localControllerMs: number;
  firstContentMs: number | null;
  modelFirstContentMs: number | null;
  modelLatencyMs: number;
  totalLatencyMs: number;
  historyMessageCount: number;
  requestInputChars: number;
  storyMapRuntimeStatus:
    | "disabled"
    | "idle"
    | "running"
    | "ready"
    | "error";
  storyMapPendingCount: number;
  storyMapThroughTurnId: number;
  storyMapTotalItemCount: number;
  storyMapGuidanceStatus: "unavailable" | "target" | "exhausted";
  storyMapCandidateCount: number;
  storyMapSelectedNeed: string | null;
  decisionStatus:
    | "ok"
    | "parse_error"
    | "schema_error"
    | "quality_rejected"
    | "upstream_error";
  decisionReason: string | null;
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
      hookProgress: HookProgressState;
      contract: TurnContract;
      decision: HookAwareTurnDecision | null;
      storyDraft: StoryDraft | null;
      debug: StreamDebug;
    };
