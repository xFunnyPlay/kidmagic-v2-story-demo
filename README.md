# KidMagic V2 文本 Demo

KidMagic V2 是一个面向儿童创作表达的本地文本对话 Demo。当前核心目标是：

1. 先回应儿童已经说出的内容；
2. 在不替儿童决定作品内容的前提下，每轮只推动一个新的思考方向；
3. 儿童修正、停止或连续表示“不知道”时，使用明确的安全处理；
4. 通过流式返回减少等待完整回复的时间。

当前版本不包含语音、数据库或长期记忆，也不会调用旧 V0 实时 WebSocket。

## 运行条件

- Node.js 20 或更高版本；
- 一个可用的 OpenAI Compatible Chat Completions API Key；
- 对应的 Base URL 和模型 ID。

API Key 只保存在本机 `.env.local`，不会发送给浏览器，也不应提交到 Git。

## 第一次运行

在 Terminal 中进入项目：

```bash
cd /path/to/kidmagic-demo
```

安装依赖：

```bash
npm install
```

复制环境变量模板：

```bash
cp .env.example .env.local
```

打开 `.env.local`，填写团队 API Key：

```bash
MODEL_API_KEY=your_api_key
MODEL_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
MODEL_ID=doubao-seed-2-1-turbo-260628
```

启动：

```bash
npm run dev
```

浏览器访问：

```text
http://localhost:3000
```

本项目是 Next.js 项目，不需要运行 `source .venv/bin/activate`。

## 每次后续启动

环境文件和依赖已经存在时，只需要：

```bash
cd /path/to/kidmagic-demo
npm run dev
```

## 当前对话结构

```text
儿童输入
→ 本地快速控制器选择本轮动作和一个发散维度
→ 同一个回复模型进行一次流式请求
→ 页面逐步显示回复
```

本地控制器不调用模型。每轮仍然只有一次模型 API 请求。

## 离线检查

以下命令不会调用真实模型：

```bash
npm test
npx tsc --noEmit --incremental false
npm run lint
npm run build
```

只检查 V2 快速控制器：

```bash
node --test tests/v2-fast-controller.test.mjs
```

## 当前范围

本版重点验证“尊重儿童表达 + 有锚点的发散引导”和流式文本体验。以下功能留到后续版本：

- 后台 Monitor 与长期记忆；
- 语音输入输出；
- 多用户和数据库；
- 公网部署与访问控制。
