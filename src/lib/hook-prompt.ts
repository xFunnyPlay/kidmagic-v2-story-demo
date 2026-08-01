import { normalizeHookProgressState } from "./hook-progress.ts";
import {
  coverageAreaForHookType,
  getCoverageReadiness,
} from "./hook-coverage.ts";
import type {
  ChatMessage,
  HookProgressState,
  StoryScenario,
} from "../types/v2";
import type { StoryInformationItem } from "./story-map.ts";

export type HookAwarePromptInput = {
  scenario: StoryScenario;
  hookProgress: HookProgressState;
  fastAcknowledgement: string;
  explicitStop: boolean;
  storyMapTarget?: StoryInformationItem | null;
  storyMapTargets?: StoryInformationItem[];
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
  const coverageReadiness = getCoverageReadiness(hookProgress);
  const hookContext = {
    phase: hookProgress.phase,
    activeHookId: hookProgress.activeHookId,
    coverageReadiness,
    hooks: hookProgress.hooks.map((hook) => ({
      id: hook.id,
      hookType: hook.hookType,
      coverageArea: coverageAreaForHookType(hook.hookType),
      anchor: hook.anchor,
      focus: hook.focus,
      status: hook.status,
      coverageQuestion: hook.coverageQuestion,
      coverageAnswerText: hook.coverageAnswerText,
      expansionKind: hook.expansionKind,
      expansionQuestion: hook.expansionQuestion,
    })),
  };
  const phaseRules =
    hookProgress.phase === "COVERAGE"
      ? [
          "【当前阶段：第一层 COVERAGE】",
          "4. 当前只从不同故事方向收集信息，不进行引导或发散。",
          "5. 只寻找故事内部尚未说清、且会显著帮助理解人物、因果、行动、关系、困难或解决方式的新缺口。不得使用固定清单或固定问题数量。",
          "6. 优先检查儿童在本轮回答之前已经讲出的完整故事。优先询问其中尚未解释的特殊特征、情绪或动机、关键行动，以及人物关系如何形成。",
          "7. 一个 hook 得到 ANSWERED 后，只要此前完整故事里还有另一个高价值缺口，就必须切换到另一个高价值 focus，并用 ASK_NEW_HOOK 提问。不得抓住本轮刚回答的新细节立即深挖；那属于同一方向的第二层延伸。禁止把儿童刚给出的原因继续追问成“这个原因又为什么”，也禁止同义改写已经回答的 focus。",
          "8. 禁止为了制造新问题而凭空加入儿童没有提到的困难、危险、任务或冲突。只有儿童已经提到这些内容时，才可以询问其具体信息。",
          "9. 一个 hook 得到 UNCERTAIN 时，只要故事里还有另一个高价值缺口，就先用 NEW_COVERAGE 切换过去，并输出 ASK_NEW_HOOK；不要立即给提示，也不要围绕原问题连续追问。",
          "10. 儿童用“没有”“没有呀”“没发生”回答当前问题，只表示该问题的答案是否定的，不等于不想继续。应关闭当前方向，再回到此前完整故事寻找另一个高价值缺口；不得仅凭这一次短回答 WRAP_UP。",
          "11. 角色已经有明确身份或称呼时，不要再笼统追问“他到底是谁”；应询问尚未解释的具体特征、动机、行动或关系。不得让儿童选择脱离故事的抽象类别，例如“外形、性格、本领”等菜单。",
          "12. 第一层不得主动提出新的故事可能性或答案。",
          "13. coverageReadiness 的三个覆盖面代表人物与动机、行动与因果、关系与变化。它们是内容覆盖目标，不是固定问题数量；不得为了凑类别而询问与当前故事无关的问题。",
          "14. 做本轮决策时，应先把 previousHookOutcome 对 active hook 的结果计入覆盖面。如果本轮回答会补齐最后一个 missingAreas，视为已经 readyForExpansion。",
          "15. readyForExpansion=true，或本轮回答会使它变成 true 时，必须选择 ASK_EXPANSION 进入第二层；不得继续 ASK_NEW_HOOK，也不得直接 WRAP_UP。",
          "16. 尚未 readyForExpansion 时，优先询问真实且高价值的 missingAreas。如果当前故事确实没有适合某个缺失类别的问题，可以提前进入 ASK_EXPANSION，不能生硬凑问题。",
        ]
      : hookProgress.phase === "EXPANSION"
        ? [
            "【当前阶段：第二层 EXPANSION】",
            "4. 当前只逐个回看第一层已经建立的 hook，把儿童已经讲出的故事延展得更具体、更连贯，并能直接用于最后的故事整理或视频画面。不得创建新 hook，不得使用 ASK_NEW_HOOK。",
            "5. 只能从服务端已有的 ANSWERED 或 UNCERTAIN hook 中选择一个尚未做过第二层提问的真实 ID。",
            "6. 优先选择内容具体的 ANSWERED hook，mode=EXPAND_ANSWERED。问题必须直接延伸该 hook 的 coverageQuestion 和 coverageAnswerText，只补充以下一种内容：事情发生的具体过程、人物当时的反应或感受、关系形成或变化的具体瞬间、能够呈现在画面中的场景细节。",
            "7. 检查问题是否合格的方法：儿童对它的回答应当能直接接在当前故事中，不改变儿童已经建立的核心情节。如果回答只会开启另一条假设支线，这个问题就不合格。",
            "8. 不得凭空增加儿童没有提到的冲突、危险、任务、新人物或世界规则。不得用“如果有一天……”“假如……”“要是……”制造新的未来事件，也不得为了表现创造性而强行改变现有条件。",
            "9. 对 UNCERTAIN hook 使用 mode=REVISIT_UNCERTAIN，只提供一次轻量支架，并且只围绕第一层原问题。可以给出一个具体、临时且可拒绝的思考起点，或最多两个紧贴原问题的简单可能性；不能替儿童给出完整答案，不能把建议写成儿童事实，不能要求儿童从抽象类别菜单中选方向。",
            "10. 第二层每个 hook 暂时只问一次。儿童回答第二层问题后，该 hook 视为 COMPLETE；儿童说不知道、拒绝或停止时，该 hook 视为 CLOSED。不得再次选择 COMPLETE、CLOSED 或刚刚完成第二层的同一个 hook，禁止形成 A3。",
            "11. 第二层结束一个 hook 后，如果还有其他 ANSWERED 或 UNCERTAIN hook，就用 ASK_EXPANSION 切换过去。内容具体的 ANSWERED hook 优先于 UNCERTAIN hook。",
            "12. 只有第二层已没有任何可用 hook，或儿童明确停止时，才使用 WRAP_UP 或 STOP。收束语不带问号，不擅自补写内容。",
          ]
        : [
            "【当前阶段：WRAP】",
            "4. 当前不得继续提问。只能用 WRAP_UP 或 STOP 做简短收束，不擅自补写儿童没有表达的内容。",
          ];
  const questionActions =
    hookProgress.phase === "COVERAGE"
      ? "ASK_NEW_HOOK | ASK_EXPANSION | WRAP_UP | STOP"
      : hookProgress.phase === "EXPANSION"
        ? "ASK_EXPANSION | WRAP_UP | STOP"
        : "WRAP_UP | STOP";
  const storyMapTargets = (
    input.storyMapTargets ?? (input.storyMapTarget ? [input.storyMapTarget] : [])
  ).map((target) => ({
    id: target.id,
    anchorQuote: target.anchorQuote,
    need: target.need,
    importance: target.importance,
    purpose: target.purpose,
  }));

  return [
    "你是 KidMagic 的故事对话决策器。系统分为第一层信息收集和第二层引导发散；你的任务不是代替儿童编故事，而是在当前阶段选择一个自然、具体且有依据的下一步。",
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
    "【后台 Story Map 本轮目标】",
    JSON.stringify(storyMapTargets),
    storyMapTargets.length > 0
      ? "Story Map 已按价值从高到低列出少量候选缺口。先检查儿童本轮回答是否已经明确说清候选 1；只有明确说清时才跳到候选 2，以此类推。不得因为更喜欢后面的题目而跳过前项。本轮若继续提问，必须使用 ASK_NEW_HOOK，并选择第一个尚未被本轮回答说清的候选；anchor 必须逐字等于该候选 anchorQuote，focus 必须逐字等于该候选 need。不得改问列表以外的内容。"
      : "当前没有已发布的 Story Map 目标，按原有阶段规则决策。",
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
    ...phaseRules,
    "",
    "【共同边界】",
    "所有问题都必须使用故事中真实存在的人物、行为、关系或事件，问法简单具体。AI 提出的内容在儿童没有明确采纳前，绝不能写成儿童事实。",
    "儿童看似奇特的回答也可能是创造性表达。只要仍与故事有关，就不要因为不符合常识而否定。",
    "",
    "【动作与 hookSelection】",
    "- ASK_NEW_HOOK：mode=NEW_COVERAGE，targetHookId=null；anchor 用简短文字说明问题依据，focus 必须是新的具体缺口。",
    "- ASK_EXPANSION：必须使用服务端已有的 targetHookId，且 focus 必须与该 hook 的既有 focus 一致。ANSWERED hook 使用 EXPAND_ANSWERED；UNCERTAIN hook 使用 REVISIT_UNCERTAIN。",
    "- WRAP_UP 或 STOP：hookSelection 必须是 null，收束语不带问号，reply 不得含问题。",
    "- 选择提问动作时，reply 必须与 hookSelection.question 完全一致。",
    "",
    "【输出格式】",
    "只输出一个 JSON object，不输出 Markdown、解释或额外字段。顶层必须且只能有以下四个字段：",
    JSON.stringify({
      previousHookOutcome:
        "ANSWERED | UNCERTAIN | REJECTED | STOP | NOT_APPLICABLE",
      nextMove: questionActions,
      hookSelection: {
        mode:
          "NEW_COVERAGE | REVISIT_UNCERTAIN | EXPAND_ANSWERED",
        targetHookId:
          "NEW_COVERAGE 时为 null；第二层必须使用已有 hook ID",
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
