# apps/zcode-cli — Agent CLI 与运行时

## 1. 包结构

本文件覆盖 14 个核心包；office-runtime 与 17 个官方插件见[插件平台](10-plugin-platform.md)，3 个工具包见[辅助工具](11-auxiliary-tools.md)。

| 包                                | 职责                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------- |
| `@zcode/shared-types`             | 零/低依赖共享类型                                                            |
| `@zcode/contracts`                | port、event、error、capability、tool schema；zod 3 边界                      |
| `@zcode/core`                     | AgentRuntime、turn、工具、权限、session、subagent、memory、workflow          |
| `@zcode/adapters`                 | fs/exec/http/SQLite/model/MCP/config/plugin 等外部 I/O 实现                  |
| `@zcode/bootstrap`                | composition root、app-server、V4 gateway、projection、插件播种和会话控制适配 |
| `@zcode/cli`                      | 参数、进程边界、TUI 桥、headless、构建与 SEA                                 |
| `@zcode/tui`                      | OpenTUI + React 终端组件和交互状态                                           |
| `@zcode/dynamic-workflow`         | 纯 facade、编译、分析、引擎、图投影与 fixtures                               |
| `@zcode/dynamic-workflow-runtime` | 子进程沙箱、NDJSON host bridge、取消和超时                                   |
| `@zcode/node-repl-host`           | node_repl MCP 宿主、调用账本、Browser/CUA 共用桥                             |
| `@zcode/i18n`                     | CLI/TUI 文案与语言                                                           |
| `@zcode/telemetry`                | OTLP、agent trace、模型 I/O 记录与脱敏                                       |
| `debug`                           | Hono+Vite 调试工作台、网络捕获和时间线                                       |
| `@zcode/swift-bridge`             | 平台桥接边界；当前不是完整 Computer Use 实现                                 |

[CLI 架构规格](../../apps/zcode-cli/docs/design/v2/architecture.md)、[workspace manifest](../../apps/zcode-cli/package.json)。

## 2. 入口与进程边界

[main.ts](../../apps/zcode-cli/packages/cli/src/main.ts) 在加载 bootstrap 前完成：

1. 进程名与环境清洗，区分 plugin-host、TUI、protocol、storage migration；
2. protocol/TUI 的 stderr 和 console 边界，保证 stdout 只承载协议或终端画面；
3. 未捕获异常、stdin EOF、信号与唯一 shutdown deadline；
4. SEA 运行资源准备、Provider runtime env；
5. 动态导入 `run.ts`，由入口统一退出码。

[run.ts](../../apps/zcode-cli/packages/cli/src/run.ts) 支持内部搜索、plugin-host、workflow child、hooks、headless prompt/target、app-server/agent-server、doctor、login、plugins、skills 和 TUI。`zcode --web` 不属于该 CLI 参数；它由外层发行 runner 分流到 Web Server。

app-server 的 stdout 是 NDJSON 帧通道，普通 console 一律去 stderr。EOF 停止接单，已接收请求只有有限 drain；迟到 handler 不能无限延长退出。[协议进程规格](../../apps/zcode-cli/docs/design/v2/zcode-protocol-agent-server.md)

## 3. AgentRuntime 主循环

```mermaid
flowchart TD
    A["executeTurn / admitted prompt"] --> Q["RuntimeCommandQueue<br/>now / next / later"]
    Q --> D["drainRuntimeCommandQueue"]
    D --> T["executeTurnCommand"]
    T --> L["runRegularTurnLoop"]
    L --> P["准备 MCP / tools / context / compact"]
    P --> M["runModelBackedTurnStep"]
    M --> X{"tool calls?"}
    X -- 否 --> F["完成 turn + 持久化"]
    X -- 是 --> E["executeToolCallsForModelStep"]
    E --> S["权限 / hooks / execution / checkpoints"]
    S --> L
```

- `executeTurn` 创建 PromptRuntimeCommand，不在调用栈中直接跑模型。[turn.ts](../../apps/zcode-cli/packages/core/src/runtime/methods/turn.ts)
- queue 防重入 drain，同优先级后台通知可合批；只有 task-notification 使用批量模型轮。[command-queue.ts](../../apps/zcode-cli/packages/core/src/runtime/command-queue.ts)、[runtime-command-queue.ts](../../apps/zcode-cli/packages/core/src/runtime/methods/runtime-command-queue.ts)
- 新模型请求才刷新 MCP/tools 和收集新输入附件；重试、降级、续写沿用原请求快照，避免重复插入。
- 工具按 blockIndex 稳定排序；流式期间只执行允许的工具，流结束后继续结算。[turn-tools.ts](../../apps/zcode-cli/packages/core/src/runtime/methods/turn-tools.ts)
- 长程任务不靠固定工具调用次数硬停；边界由 compact、取消、权限、超时、输出预算和 provider retry 决定。

## 4. 工具与权限

执行链：schema/语义校验 → PreToolUse → ruleset/PermissionService → PermissionRequest/broker 竞速 → handler → PostToolUse/Failure → 结果与 checkpoint。

当前用户语义：

| 模式    | 行为                                                                               |
| ------- | ---------------------------------------------------------------------------------- |
| plan    | 普通写入和执行受限；不是操作系统沙箱，部分只读/会话控制仍可能允许                  |
| build   | 常规写入和有副作用工具通常需要审批                                                 |
| edit    | workspace 文件编辑通常免审批，其余沿用 build                                       |
| guarded | 普通调用较宽松，危险命令仍需逐次批准；无审批客户端时 fail closed                   |
| yolo    | 普通工具跳过权限提示，但工具 alwaysAsk、Hook、workspace trust 和独立 Plan 仍可拒绝 |
| auto    | 内部保留值，不是可用自动模式                                                       |

[权限使用说明](../../apps/zcode-cli/docs/usage/05-permissions.md)、[权限服务](../../apps/zcode-cli/packages/core/src/permission/service.ts)、[工具变更链](../../apps/zcode-cli/docs/design/v2/tool/00-tool-change-chain.md)。

工具 JSON Schema、描述与顺序进入模型请求缓存前缀；修改 schema、权限、执行、事件或 UI 投影时，必须沿同一变更链核对，而不是只改 handler。

## 5. 事件与 SQLite 持久化

`appendEvent` 先写 event store，再写 durable session event、usage，最后通知 live sink。[events.ts](../../apps/zcode-cli/packages/core/src/runtime/methods/events.ts)

核心存储：

- `session`：身份、目录、标题、配置、归档、revert 等；
- `message`：user/assistant 的角色与模型信息；
- `part`：text/reasoning/tool/file/patch/compaction/subtask 等内容块；
- 辅助：todo、session_entry、permission、input_history、usage、session_input、command facts、workflow journal。

[SqliteSessionStore](../../apps/zcode-cli/packages/adapters/src/storage/session-store/sqlite-session-store.ts) 组合多个 repository 和 migration runner。运行中的 busy/cancel 等 map 不直接作为持久事实；重启通过持久 message/part、input ledger 和 command facts 决定恢复或 discarded。

[Session Persistence](../../apps/zcode-cli/docs/design/v2/session-persistence.md)、[迁移规则](../../apps/zcode-cli/docs/design/v2/local-setting-migrations.md)。

## 6. V4 Gateway 与 ProductProjection

`bootstrap` 将 core event/projection 暴露为：

- `v4/command`：39 类命令、幂等/CAS/guard、settled ACK；
- `commands/query`：in-flight/live/settled/durable facts 对账；
- conversation/sessions-index/workspace-config topics；
- attachment begin/chunk/commit/read、interaction、workflow、context composition 等能力；
- continuous/replayable delivery profile、reserve/commit 和 per-subscriber recovery。

`CommandInbox` 的 key gate 与 session gate固定锁序；in-flight 和 live input 不参与 LRU 淘汰。完整 intent 在 handler 前 pin，promotion 后才解 pin，避免高 churn 时结果退化为 unknown。[command-inbox.ts](../../apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts)

## 7. Subagent 与后台工作

- 子 runtime 由端口创建，拥有独立 session、工具 allowlist、权限与模型上下文。
- 后台子代理在一轮结束但仍有后台工作时进入 parked；通知唤醒后续轮，终态先认领再写文件和父事件。
- SendMessage 对 parked/steer/terminal 分别有明确语义；上一次执行的关闭和收尾未结束时不允许恢复。
- 目录查询同时考虑本实例 registry 与持久 metadata；旧 runtime 的后台 Agent 不凭历史 running 字段复活。
- `TaskOutput` 只给 workflow actor；main/subagent 通过结束本轮并等待通知，避免长阻塞。[子代理规格](../../apps/zcode-cli/docs/design/v2/tool/07-subagent.md)

## 8. Dynamic Workflow

三层边界：

1. `dynamic-workflow`：纯 facade、虚拟 TypeScript compiler、site/taint/causality 分析、AskScheduler、journal replay 和 Mermaid projections。
2. `dynamic-workflow-runtime`：把脚本 lowering 后放入受控子进程，父进程经 NDJSON 桥接 host；负责取消、超时与进程清理。
3. `bootstrap`：把 CreateWorkflow 等工具、审批、SQLite journal、actor session 和 V4 workflow projection 接入产品。

纯包包含大量 workflow/graph fixtures 和 Vitest，不应再按旧开源快照描述为“测试未发布”。[package.json](../../apps/zcode-cli/packages/dynamic-workflow/package.json)、[runtime 说明](../../apps/zcode-cli/packages/dynamic-workflow-runtime/README.md)。

## 9. TUI

TUI 使用 OpenTUI + React 19，不使用 `@zcode/ui`。它负责输入、布局、滚动、选择、弹窗与审批队列；session、turn、model、permission、todo 等业务状态由 core/bootstrap 提供。

首次提交时惰性准备 runtime；`/new /resume /fork` 替换 App 并重新挂接常驻事件 relay。后台根会话也使用同一个 TUI permissionBroker，headless 没有审批客户端时 fail closed。[TUI 设计](../../apps/zcode-cli/docs/design/v2/tui-turn-elapsed.md)、[session-control 审批链](../../docs/architecture/zcode-app-control-design.md)。

## 10. 构建、SEA 与 zod 边界

- 普通构建由 Turbo 按拓扑执行，CLI bundle 使用 esbuild。
- contracts 为 zod 3，shared/bootstrap 为 zod 4；bundle 按版本归并且校验身份，工具跨边界转 JSON Schema。
- SEA 将 bundle 注入 Node 可执行文件，携带 OpenTUI、官方插件、搜索工具、Playwright、Provider 配置和许可材料。
- `node-repl-host` 的 dist/mcp/server.js 是 Browser Use 与 CUA 共用 seed；独立宿主避免 browser-use 缺失时同时失去 node_repl。

[CLI build](../../apps/zcode-cli/packages/cli/scripts/build.mjs)、[官方 seed 定义](../../apps/zcode-cli/packages/bootstrap/src/app/official-plugin-definitions.ts)、[CLI 使用指南](../../apps/zcode-cli/docs/usage/README.md)。
