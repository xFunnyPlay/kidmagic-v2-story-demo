# KidMagic V2 文本故事 Demo

KidMagic V2 是一个帮助儿童讲述、补充并发展故事的本地网页 Demo。它尝试同时做到：

1. 尊重儿童已经说出的设定，不替儿童决定故事；
2. 从儿童故事中的具体人物、动作、原因和关系出发继续提问；
3. 不把 Story Map 暂时没有候选误判成儿童想停止；
4. 儿童明确讲完或连续第三次表示“不知道”时，停止推动；
5. 最后整理出一份可供后续故事视频功能使用的儿童故事初稿。

当前版本是文本 Demo，不依赖旧 V0 实时语音系统。

项目演进、当前限制和后续开发建议见：

[阶段性汇报与后续建议](./PROJECT_HANDOFF_REPORT.md)

正式汇报文件：

- [KidMagic V2 项目总结与交接报告（Word）](./docs/KidMagic_V2_项目总结与交接报告.docx)
- [KidMagic V2 项目总结与交接报告（PDF）](./docs/KidMagic_V2_项目总结与交接报告.pdf)

## 快速开始

### 1. 准备环境

需要：

- Node.js 22.18 或更高版本；
- npm；
- 一个可用的 OpenAI Compatible Chat Completions API Key。

不需要 Python、`.venv`、语音设备或 WebSocket 服务。

### 2. 下载并安装

```bash
git clone https://github.com/xFunnyPlay/kidmagic-v2-story-demo.git
cd kidmagic-v2-story-demo
npm ci
```

如果项目已经在本机，只需进入项目目录并运行 `npm ci`。

### 3. 配置模型

```bash
cp .env.example .env.local
```

打开 `.env.local`，只填写 `MODEL_API_KEY`：

```bash
MODEL_API_KEY=your_api_key
MODEL_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
MODEL_ID=doubao-seed-2-1-turbo-260628
STORY_MAP_BACKGROUND_ENABLED=true
```

`.env.local` 已被 Git 忽略，不要把 API Key 写入 README、截图或提交记录。

### 4. 启动

```bash
npm run dev
```

浏览器打开：

```text
http://localhost:3000
```

## 最短演示流程

1. 在“系统故事设置”中填写可随时更换的故事背景和创作任务；
2. 点击“开始这次故事”；
3. 输入一段包含人物和简单情节的儿童故事；
4. 系统会接住儿童刚说的具体内容，并只问一个与故事相关的问题；
5. 儿童继续回答时，系统根据仍缺失且值得询问的故事信息继续；
6. Story Map 暂时没有候选时，系统把表达空间交还给儿童，不擅自宣布故事完成；
7. 儿童连续三次表示“不知道”或明确要求停止时，对话结束；
8. 页面显示“儿童故事整理”。

故事整理只包含系统背景和儿童有效表达，不包含助手的问题、内部候选信息或 AI 自行补写的剧情。

## 当前运行结构

```text
儿童输入
├─ 本地快速控制器：立即生成承接语，并处理修正、不知道和停止
├─ 前台回复模型：选择当前唯一的问题
└─ 后台 Story Map：维护还值得了解的故事信息
       ↓
后续轮次读取已完成的 Story Map，不等待仍在运行的分析
       ↓
儿童明确讲完或连续第三次卡住时结束，并生成儿童故事初稿
```

### 模型请求说明

- 正常对话轮会有一次前台回复模型请求；
- 第一个故事输入以及部分信息丰富的后续输入，可能额外触发一次后台 Story Map 请求；
- 后台请求不会阻塞当前可见回复，也不会控制当前已经发出的回答；
- 明确停止和第三次连续“不知道”由本地代码处理，不需要再请求模型；
- 当前没有重试模型请求。

页面先逐字显示本地承接语，再接上模型返回的问题，用来减轻等待感。实际模型耗时仍取决于网络和模型服务。

## 核心行为边界

- 每轮最多问一个主要问题；
- 问题必须锚定儿童已经说出的故事内容；
- 儿童说“不知道”时，先换角度或降低难度，不立即强迫回答；
- 连续第三次“不知道”后停止推动；
- 明确停止拥有最高优先级；
- 已有稳定角色称呼时，不机械追问名字；
- Story Map 暂时没有候选时，不替儿童决定结束；
- 最终故事初稿不包含助手编造的信息。

## 离线检查

以下命令不会调用真实 API：

```bash
npm test
npx tsc --noEmit --incremental false
npm run lint
npm run build
```

只运行当前 V2 的重点测试：

```bash
node --test --experimental-strip-types \
  tests/v2-fast-controller.test.mjs \
  tests/v2-story-map-guidance.test.mjs \
  tests/v2-story-draft.test.mjs \
  tests/v2-stream-route.test.mjs
```

## 数据与安全

- API Key 仅由 Next.js 服务端读取；
- 页面不会显示 API Key、请求 headers 或完整 system prompt；
- 当前没有数据库；
- 刷新或重新开始后，对话状态不会长期保存；
- 不记录原始音频，因为当前版本没有语音功能。

## 当前限制

- 仅支持单个本地文本会话；
- 没有语音输入输出；
- 没有用户账号或数据库；
- Story Map 和问题质量仍依赖模型输出；
- Story Map 可能从核心情节继续扩展到价值较低的装饰细节，仍需真人体验校准；
- 最终故事是忠实拼接的初稿，不是经过文学润色的成品；
- 儿童多次修正同一事实时，初稿可能同时保留修正前后的原话；
- 暂未接入 AI 视频生成。

这些限制不影响当前 Demo 验证的核心闭环：

```text
儿童讲故事 → 基于故事提问和发散 → 按价值停止 → 输出儿童故事初稿
```
