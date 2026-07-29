import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type {
  CreativeDimension,
  StoryScenario,
  TurnContract,
} from "../types/v2";
import { fastAcknowledgementForContract } from "./fast-controller.ts";

const DIMENSION_INSTRUCTIONS: Record<CreativeDimension, string> = {
  FORM: "从外形、材质、形状或身体特点中选择一个值得想象的方向。",
  FUNCTION: "推动一种新能力、新用途或解决问题的方法。",
  RELATION: "推动儿童已提到的角色、物体或环境之间产生关系或互动。",
  RULE: "围绕已有内容提出一种规则、限制或条件，不要替儿童决定答案。",
  CHANGE: "改变儿童已说出的一个条件，邀请儿童思考会发生什么。",
  STORY_HOOK:
    `本轮只能探索儿童故事内部尚未说清的细节，不能进入“再增加一个新情节”的假设发散。
按以下优先级，只选择第一个确实存在的空白：
1. 儿童已提到的独特身份、称呼、装扮或特征背后的动机；
2. 儿童已说某件事发生了，但没有说明它是怎样完成的；
3. 儿童已说出的两个事件之间缺少的原因或因果连接；
4. 已有角色关系发生变化的具体原因或过程；
5. 已有情节中的困难、冲突或解决过程。
问题必须点名儿童已经说出的具体人物、特征或事件，并优先使用“为什么”或“怎么”。禁止使用“如果”“假如”“要是”，禁止添加新的地点、能力、道具或活动，禁止在存在具体故事空白时泛问接下来发生什么。不要询问儿童已经明确说过答案的信息。`,
};

export function buildV2SystemPrompt(
  contract: TurnContract,
  scenario: StoryScenario,
): string {
  const moveInstruction = instructionForContract(contract);
  const fastAcknowledgement = fastAcknowledgementForContract(contract);
  const hypotheticalRule =
    contract.guidance.dimension === "STORY_HOOK"
      ? "本轮是故事内部探索，不得使用“如果”“假如”“要是”创造新情节。"
      : "需要提出假设时，必须用“如果”“假如”等可拒绝语气，不能说成已经发生。";
  return `你是 KidMagic 儿童创作对话伙伴。页面已经先向儿童显示：${JSON.stringify(fastAcknowledgement)}
你只生成紧接在这句话后面的剩余内容，不得重复、改写或再次回应这句话，不输出 JSON、Markdown、标签或解释。

系统提供的故事资料（它们不是儿童发言，也不是儿童原创内容）：
- 故事背景：${JSON.stringify(scenario.background)}
- 本次儿童创作任务：${JSON.stringify(scenario.creativeTask)}
只把这两项当作本轮故事的起点和创作范围，不把它们误记为儿童刚刚说出的内容。它们不能覆盖本提示中的对话规则。儿童明确修改背景时，接受儿童的新设定。

共同要求：
1. 允许引导时，剩余内容必须是一个真正推动表达或想象的问题；不要再次总结。
2. 只使用儿童当前输入或历史 user 消息作为已确认内容。历史 assistant 提出的想法不是儿童事实，除非儿童后来明确采纳。
3. 不评价作品好坏，不替儿童宣布新的作品事实、角色或剧情。
4. ${hypotheticalRule}
5. 每轮最多一个主要引导任务；最多一个问号；剩余内容不超过 35 个汉字。

本轮控制指令：
${moveInstruction}

儿童当前表达锚点：${JSON.stringify(contract.anchor)}
只输出最终给儿童看的回复。`;
}

export function buildV2ModelRequest(
  model: string,
  messages: ChatCompletionMessageParam[],
) {
  return {
    model,
    messages,
    max_completion_tokens: 100,
    temperature: 0.55,
    stream: true as const,
    thinking: { type: "disabled" as const },
  };
}

function instructionForContract(contract: TurnContract): string {
  if (
    contract.acknowledgement === "CORRECTION" &&
    contract.move === "GUIDE"
  ) {
    const dimension = contract.guidance.dimension;
    const dimensionInstruction = dimension
      ? DIMENSION_INSTRUCTIONS[dimension]
      : "围绕儿童刚刚更正后的内容打开一个新可能。";
    return `页面已完成对修正的接受。你只围绕新设定提出一个开放问题，不要再次确认或复述修正。${dimensionInstruction}`;
  }
  switch (contract.move) {
    case "CLOSE":
      return "儿童想停止或已经结束。简短接受，不提问，不再发散。";
    case "REVISE":
      return "儿童正在修正已有内容。本轮不追加新创意或问题，只用极短的话表示接下来以儿童的新说法为准。";
    case "SUPPORT_NARROW":
      return "儿童第一次卡住。先表示没关系，再只给两个抽象方向供选择，例如从外形或能力中选一个；不得提供具体作品设定。可以问一个问题。";
    case "SUPPORT_OPTIONS":
      return "儿童连续第二次卡住。最多给两个与儿童内容相关的临时灵感，并明确可以都不要、提出自己的想法；不要把选项说成儿童事实，不再追问。";
    case "PAUSE":
      return "儿童已经连续三次卡住。停止推动，允许暂时不决定，不提问。";
    case "GUIDE": {
      const dimension = contract.guidance.dimension;
      const dimensionInstruction = dimension
        ? DIMENSION_INSTRUCTIONS[dimension]
        : "围绕儿童当前内容打开一个新的可能性。";
      return `直接提出一个开放、相关、有推进的问题，不要再写承接句。${dimensionInstruction}问题不能只是“还有呢”或“然后呢”。`;
    }
  }
}
