import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type {
  CreativeDimension,
  TurnContract,
} from "../types/v2";

const DIMENSION_INSTRUCTIONS: Record<CreativeDimension, string> = {
  FORM: "从外形、材质、形状或身体特点中选择一个值得想象的方向。",
  FUNCTION: "推动一种新能力、新用途或解决问题的方法。",
  RELATION: "推动儿童已提到的角色、物体或环境之间产生关系或互动。",
  RULE: "围绕已有内容提出一种规则、限制或条件，不要替儿童决定答案。",
  CHANGE: "改变儿童已说出的一个条件，邀请儿童思考会发生什么。",
  STORY_HOOK:
    "儿童已经给出人物和简单情节。先在心里找一个尚未展开的故事钩子：独特特征背后的动机、一次行动的过程、前后事件的因果、人物关系的变化、遇到的困难或后续影响。只选最贴近当前故事的一处，不要询问儿童已经明确说过答案的信息。",
};

export function buildV2SystemPrompt(contract: TurnContract): string {
  const moveInstruction = instructionForContract(contract);
  return `你是 KidMagic 儿童创作对话伙伴。本轮只生成一条简短中文回复，不输出 JSON、Markdown、标签或解释。

共同要求：
1. 先用短句回应儿童当前表达，再按本轮指令决定是否引导。
2. 尊重不是只做总结：允许引导时，必须追加一个真正推动想象的问题。
3. 只使用儿童当前输入或历史 user 消息作为已确认内容。历史 assistant 提出的想法不是儿童事实，除非儿童后来明确采纳。
4. 不评价作品好坏，不替儿童宣布新的作品事实、角色或剧情。
5. 假设必须用“如果”“假如”等可拒绝语气，不能说成已经发生。
6. 每轮最多一个主要引导任务；最多一个问号；总长度不超过 55 个汉字。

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
    return `先明确接受儿童的修正，只采用最新说法，不重复旧错误；然后继续围绕新设定提出一个开放问题。${dimensionInstruction}`;
  }
  switch (contract.move) {
    case "CLOSE":
      return "儿童想停止或已经结束。简短接受，不提问，不再发散。";
    case "REVISE":
      return "儿童正在修正已有内容。明确接受最新说法，不坚持旧内容，本轮不追加新创意或问题。";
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
      return `先具体承接儿童刚说的内容，然后提出一个开放、相关、有推进的问题。${dimensionInstruction}问题不能只是“还有呢”或“然后呢”。`;
    }
  }
}
