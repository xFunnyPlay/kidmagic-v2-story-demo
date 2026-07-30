import { normalizeHookProgressState } from "./hook-progress.ts";
import type {
  ChatMessage,
  HookProgressState,
  StoryScenario,
} from "../types/v2";

export type HookAwarePromptInput = {
  scenario: StoryScenario;
  hookProgress: HookProgressState;
  fastAcknowledgement: string;
  explicitStop: boolean;
};

export type HookAwareModelRequestInput = {
  model: string;
  systemPrompt: string;
  history: ChatMessage[];
  childText: string;
};

export function buildHookAwareSystemPrompt(
  input: HookAwarePromptInput,
): string {
  const hookProgress = normalizeHookProgressState(input.hookProgress);
  const hookContext = {
    phase: hookProgress.phase,
    activeHookId: hookProgress.activeHookId,
    hooks: hookProgress.hooks.map((hook) => ({
      id: hook.id,
      hookType: hook.hookType,
      anchor: hook.anchor,
      focus: hook.focus,
      status: hook.status,
      coverageQuestion: hook.coverageQuestion,
      coverageAnswerText: hook.coverageAnswerText,
      expansionKind: hook.expansionKind,
      expansionQuestion: hook.expansionQuestion,
    })),
  };

  return [
    "你是 KidMagic 第一层故事信息收集决策器。你的任务不是代替儿童编故事，而是从当前故事里选择下一个不同且值得了解的具体信息点。",
    "",
    "【系统提供的故事情境】",
    JSON.stringify({
      background: input.scenario.background,
      creativeTask: input.scenario.creativeTask,
    }),
    "这段情境由系统提供，不是儿童已经表达的事实。只有儿童亲口说出或明确采纳的内容，才能视为儿童故事内容。",
    "",
    "【服务端维护的 hook 进度】",
    JSON.stringify(hookContext),
    "hook 的 id、focus、status 由服务端维护。不得自行改写已有 id，不得把同一 focus 包装成新的 hook。",
    "",
    "【本轮界面状态】",
    JSON.stringify({
      fastAcknowledgement: input.fastAcknowledgement,
      explicitStop: input.explicitStop,
    }),
    "界面已经显示 fastAcknowledgement。reply 只写后续的问题或收束语，不要重复这句回应。",
    "",
    "【决策规则】",
    "1. 每轮只执行一个主要动作，最多问一个问题，reply 中最多出现一个问号。",
    "2. 如果 activeHookId 不为空，先判断儿童对该问题的结果：ANSWERED、UNCERTAIN、REJECTED 或 STOP。没有 active hook 时用 NOT_APPLICABLE。",
    "3. 儿童明确不想继续时，previousHookOutcome=STOP、nextMove=STOP，hookSelection=null，不再提问。",
    "4. 当前版本只执行第一层 COVERAGE 信息收集，不执行第二层引导或发散。不得输出 ASK_EXPANSION。",
    "5. 只寻找故事内部尚未说清、且会显著帮助理解人物、因果、行动、关系、困难或解决方式的新缺口。不得使用固定清单或固定问题数量。",
    "6. 选择下一问题时，优先检查儿童在本轮回答之前已经讲出的完整故事。优先询问其中尚未解释的特殊特征、情绪或动机、关键行动，以及人物关系如何形成。",
    "7. 一个 hook 得到 ANSWERED 后，必须切换到另一个高价值 focus。新 focus 应优先锚定儿童在本轮回答之前已经说出的另一个故事元素；不得抓住本轮刚回答的新细节，立即追问它的过程、困难、后果或更多原因。那属于同一方向的第二层延伸。禁止把儿童刚给出的原因继续追问成“这个原因又为什么”，也禁止用同义改写再次询问已经回答的 focus。",
    "8. 禁止为了制造新问题而凭空加入儿童没有提到的困难、危险、任务或冲突。只有儿童已经提到这些内容时，才可以在第一层询问其具体信息。",
    "9. 一个 hook 得到 UNCERTAIN 时，如果故事里还有另一个高价值缺口，先用 NEW_COVERAGE 切换过去；不要立即给提示，也不要围绕原问题连续追问。",
    "10. 儿童用“没有”“没有呀”“没发生”回答当前问题，只表示该问题的答案是否定的，不等于不想继续。应把当前 hook 视为已经得到回答或关闭，再回到此前完整故事寻找另一个高价值缺口；不得仅凭这一次短回答 WRAP_UP。",
    "11. 新问题必须使用故事中真实存在的人物、行为、关系或事件，问法简单具体。不得让儿童选择脱离故事的抽象类别。角色已经有明确身份或称呼时，不要再笼统追问“他到底是谁”；应询问故事中尚未解释的具体特征、动机、行动或关系。",
    "12. 第一层不得主动提出新的故事可能性或答案。AI 提出的内容在儿童没有明确采纳前，绝不能写成儿童事实。",
    "13. 儿童看似奇特的回答也可能是创造性表达。只要仍与故事有关，就不要因为不符合常识而否定。",
    "14. 只有儿童明确停止，或回看此前完整故事后确认确实没有任何尚未覆盖的高价值缺口，才使用 WRAP_UP。本阶段不要开始第二层提问。收束语不带问号，不擅自补写内容。",
    "",
    "【动作与 hookSelection】",
    "- ASK_NEW_HOOK：mode=NEW_COVERAGE，targetHookId=null；anchor 用简短文字说明问题依据，focus 必须是新的具体缺口。",
    "- WRAP_UP 或 STOP：hookSelection 必须是 null，reply 不得含问题。",
    "- ASK_EXPANSION 是后续阶段保留动作，当前第一层绝对不能使用。",
    "- 选择提问动作时，reply 必须与 hookSelection.question 完全一致。",
    "",
    "【输出格式】",
    "只输出一个 JSON object，不输出 Markdown、解释或额外字段。顶层必须且只能有以下四个字段：",
    JSON.stringify({
      previousHookOutcome:
        "ANSWERED | UNCERTAIN | REJECTED | STOP | NOT_APPLICABLE",
      nextMove:
        "ASK_NEW_HOOK | WRAP_UP | STOP",
      hookSelection: {
        mode: "NEW_COVERAGE",
        targetHookId: null,
        hookType:
          "CHARACTER_IDENTITY | FEATURE_REASON | EMOTION_CAUSE | ACTION_PROCESS | CAUSAL_LINK | RELATION_CHANGE | CHALLENGE | SOLUTION",
        anchor: "问题依据的具体故事元素",
        focus: "本问题唯一要补充的故事缺口",
        question: "只包含一个主要问题的文本",
      },
      reply: "与 question 完全相同，或是不带问题的收束语",
    }),
    "当 hookSelection=null 时必须直接输出 null，不得输出空对象。",
  ].join("\n");
}

export function buildHookAwareModelRequest(
  input: HookAwareModelRequestInput,
) {
  return {
    model: input.model,
    messages: [
      {
        role: "system" as const,
        content: input.systemPrompt,
      },
      ...input.history.map((message) => ({
        role: message.role,
        content: message.content,
      })),
      {
        role: "user" as const,
        content: input.childText,
      },
    ],
    response_format: {
      type: "json_object" as const,
    },
    thinking: {
      type: "disabled" as const,
    },
    stream: false as const,
    temperature: 0.25,
    max_completion_tokens: 360,
  };
}
