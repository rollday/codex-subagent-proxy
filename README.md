# codex-subagent-proxy

Local Responses-API proxy that restores Codex MultiAgentV2 subagent payloads when the
upstream provider drops the `encrypted_content` part.

## 背景

Codex MultiAgentV2 在派发子代理时，会把任务正文放进 `agent_message` 的
`content[].encrypted_content` 字段，`input_text` 里只留一个空信封：

```json
{
  "type": "agent_message",
  "author": "/root",
  "recipient": "/root/probe_run",
  "content": [
    { "type": "input_text", "text": "Message Type: NEW_TASK\nTask name: ...\nPayload:\n" },
    { "type": "encrypted_content", "encrypted_content": "真正的任务正文" }
  ]
}
```

OpenAI 官方链路会解密该字段；非 OpenAI 中转（如 NewAPI）会**静默丢弃**它，
于是子代理收到空载荷，且没有任何报错。

本代理在本地把该 part 改写成上游能识别的 `input_text`，其余字节原样转发。

## 改写规则

只做一件事，且只在这一种情况下动手：

| 位置 | 条件 | 动作 |
|---|---|---|
| `input[].content[]` | 所在 item 的 `type === "agent_message"` | `encrypted_content` → `input_text` |

明确**不会**改动的：

- `agent_message` 以外的任何 item（`message`、`reasoning`、`function_call` …）
- `include: ["reasoning.encrypted_content"]` 这类参数
- item 的 `id` / `author` / `recipient` / 顺序
- 请求头、响应体、流式行为

## 安全设计（fail-open）

代理是纯转发 + 窄改写，任何异常都退回原样转发，绝不阻断请求：

- 原始 body 里没有 `encrypted_content` 字样 → 跳过解析，直接透传
- 路径不匹配 `PROXY_PATH_SUFFIX` → 不改写
- JSON 解析失败 → 原样转发并记 warn
- 改写命中 0 处 → 不重新序列化
- 上游连接失败 → 返回 502 并记录

## 用法

```bash
pnpm install
pnpm run check     # 类型检查
pnpm test          # 单元测试
UPSTREAM_BASE=https://api.example.com pnpm start   # 启动（UPSTREAM_BASE 必填）
```

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PROXY_PORT` | `8787` | 本地监听端口 |
| `PROXY_HOST` | `127.0.0.1` | 监听地址 |
| `UPSTREAM_BASE` | **必填** | 上游基址（不含 `/v1`），例如 `https://api.example.com` |
| `PROXY_PATH_SUFFIX` | `/v1/responses` | 只对此后缀的路径做改写 |
| `PROXY_MAX_BODY_BYTES` | `67108864` | 请求体上限（64 MB） |
| `PROXY_LOG_DIR` | `logs` | 日志目录（JSONL） |
| `PROXY_DUMP_REWRITTEN` | `0` | 设为 `1` 时把改写后的 body 落盘到 `dumps/`（**含任务正文，谨慎开启**） |

### 健康检查

```bash
curl -s http://127.0.0.1:8787/__health
```

## 接入 Codex

在 `~/.codex/config.toml` 里把 provider 的 `base_url` 指向本代理：

```toml
[model_providers.custom]
base_url = "http://127.0.0.1:8787/v1"
```

回退：还原 `base_url` 为上游地址，或还原备份的 `config.toml`。

## 实测数据

基于真实抓包（372 KB 请求体）：

| 指标 | 数值 |
|---|---|
| 快速探测（`includes`） | 0.006 ms |
| `JSON.parse` | 2.70 ms |
| 改写逻辑 | 0.029 ms |
| `JSON.stringify` | 1.59 ms |
| **全流程** | **2.71 ms**（端到端实测 8 ms） |
| 空服务 RSS | 46 MB |
| 改写峰值 RSS | 52 MB |
