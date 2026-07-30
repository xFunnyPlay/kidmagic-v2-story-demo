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
      expansionKind: hook.expansionKind,
      expansionQuestion: hook.expansionQuestion,
    })),
  };

  return [
    "你是 KidMagic 的故事提问决策器。你的任务不是代替儿童编故事，而是选择下一步唯一一个值得问的问题。",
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
    "4. COVERAGE 阶段只寻找故事内部尚未说清、且会显著帮助理解人物、因果、行动、关系、困难或解决方式的新缺口。不得使用固定清单或固定问题数量。",
    "4a. 优先询问儿童已经提到的特别特征为什么存在、角色怎样完成关键行动、情绪从哪里来、事件如何连接。除非故事明确把身份秘密作为核心矛盾，否则不要优先问抽象的“真实身份是谁”。",
    "5. COVERAGE 中一个 hook 得到 ANSWERED 后，默认切换到另一个高价值 focus。禁止把儿童刚给出的原因继续追问成“这个原因又为什么”，也禁止用同义改写再次询问已经回答的 focus。",
    "6. COVERAGE 中得到 UNCERTAIN 时，如果故事里还有另一个高价值缺口，先用 NEW_COVERAGE 切换过去；不要立即围绕原问题连续追问。",
    "7. 只有不存在新的高价值 COVERAGE 缺口时，才进入 ASK_EXPANSION。扩展必须引用真实的已有 hook id。",
    "8. REVISIT_UNCERTAIN 只能用于 UNCERTAIN hook。用故事中的具体元素给最多两个可选方向，并组成一个自然问题；不得让儿童选择脱离故事的抽象类别。",
    "9. EXPAND_ANSWERED 只能用于 ANSWERED hook。问题应推动新的后果、关系、规则、功能、解决办法或视角，不能继续盘问同一条因果链。",
    "10. EXPANSION_ASKED、COMPLETE、CLOSED 的 hook 不得再次提问。第二层回答后默认完成或关闭该 hook，不产生第三层连续追问。",
    "11. AI 提出的可能性只是可选脚手架；儿童没有明确采纳前，不得把它写成儿童事实。",
    "12. 儿童看似奇特的回答也可能是创造性表达。只要仍与故事有关，就不要因为不符合常识而否定。",
    "13. 如果已没有高价值问题，或儿童持续表现出不想继续，使用 WRAP_UP。收束语不带问号，可自然提出稍后整理故事，但不要擅自补写内容。",
    "14. 永远不要问“还有什么是你已经想好但没有说出来的”“你想从哪个方向开始”或类似的元问题。问题必须直接落在一个具体故事细节上。",
    "",
    "【动作与 hookSelection】",
    "- ASK_NEW_HOOK：mode=NEW_COVERAGE，targetHookId=null；anchor 必须来自故事情境、儿童表达或对话历史，focus 必须是新的具体缺口。",
    "- ASK_EXPANSION：mode 只能是 REVISIT_UNCERTAIN 或 EXPAND_ANSWERED，targetHookId 必须是上方进度中的真实 id，focus 必须与该 hook 的 focus 完全一致。",
    "- WRAP_UP 或 STOP：hookSelection 必须是 null，reply 不得含问题。",
    "- 选择提问动作时，reply 必须与 hookSelection.question 完全一致。",
    "",
    "【输出格式】",
    "只输出一个 JSON object，不输出 Markdown、解释或额外字段。顶层必须且只能有以下四个字段：",
    JSON.stringify({
      previousHookOutcome:
        "ANSWERED | UNCERTAIN | REJECTED | STOP | NOT_APPLICABLE",
      nextMove:
        "ASK_NEW_HOOK | ASK_EXPANSION | WRAP_UP | STOP",
      hookSelection: {
        mode:
          "NEW_COVERAGE | REVISIT_UNCERTAIN | EXPAND_ANSWERED",
        targetHookId: "hook-N 或 null",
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
