# ZCode-Modefied 项目理解索引

> 源码基线：[`zai-org/ZCode@82a618d4`](https://github.com/zai-org/ZCode/commit/82a618d43999f50b22115cfba5d602ec2c6b9e8b)，根版本 **4.2.0**，CLI workspace 版本 **0.18.4**，插件 API **1.4.0**。分析日期：2026-12-13。
>
> 方法：现行规格与 manifest 盘点、CodeGraph 调用图、关键源码深读、分包交叉核验。覆盖全部 workspace 和顶层支撑目录；生成物及第三方许可文本通过生成器和清单理解。运行行为与工程检查结果分开记录，详见[开发与验证](03-workflow.md)。
>
> 当前分支：ZCode-Modefied 是上述上游项目的第三方开源分支，产品身份、上游归属及兼容标识见[品牌与分支规格](../docs/branding/zcode-modefied-third-party-branch.md)。

## 1. 项目快照

| 项        | 当前事实                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 产品      | AI 编程工作台：Electron Desktop、浏览器工作台、终端 Agent、独立 Source Server                                                        |
| 技术栈    | TypeScript 6 / CLI TypeScript 5.9、React 19.2、Electron 44、Vite 8、Hono、Zustand、OpenTUI、node:sqlite、pnpm 12.30.1 / Node 26.15.1 |
| workspace | **57 个 manifest**：21 个外层包、32 个 CLI 包、3 个 CLI 工具、1 个文档应用；另有 `bundled-skills` 内容目录                           |
| 仓库规模  | 19,616 个 Git 跟踪文件，8,793 个 `.ts/.tsx` 文件；CodeGraph 索引 9,591 个代码文件、199,551 个节点、626,724 条边                      |
| 协议      | UI/Host 使用自有二进制 Channel RPC；Host/Agent 使用 stdio NDJSON ZCode Protocol；聊天主链使用 V4 snapshot/delta/command              |
| 状态权威  | CLI 持有会话正文与运行态；Window Host 持有服务装配、项目/连接归属与路由；Renderer 只持有草稿、展示投影和临时 UI 状态                 |
| 质量      | App 业务单测已退役；CLI、`session-control`、CUA 保持独立 Vitest；Desktop/Web 采用 E2E、浏览器验收和工程门禁测试                      |
| 架构治理  | 154 个登记模块：138 个 managed、16 个 legacy；新源码必须进入 managed 模块                                                            |

事实入口：[根 manifest](../package.json)、[workspace 配置](../pnpm-workspace.yaml)、[根开发规则](../AGENTS.md)、[运行时边界](../docs/agents/runtime-boundaries.md)、[CLI 开发规则](../apps/zcode-cli/AGENTS.md)、[架构策略](../architecture-policy.yaml)。

## 2. 产品形态与入口

| 形态          | 启动入口                                                               | 进程与权威                                                                                                 |
| ------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Desktop       | `pnpm dev:desktop`                                                     | Electron Main + Renderer + 每窗口 Window Host + App 级 Scheduler、Extension Host、预装工具进程 + Agent CLI |
| Web 工作台    | `pnpm dev:web` 或发行包 `zcode-modefied --web`                         | Hono HTTP/WS + 浏览器共享 UI + 本机 Agent CLI                                                              |
| 终端 Agent    | `zcode-modefied`（`zcode` 为兼容别名）/ `pnpm --filter @zcode/cli dev` | OpenTUI + React；可直接连接同一 core，也可经 app-server 驱动                                               |
| 手机远控      | `pnpm dev:web-remote-control`，页面 `/remote/v4`                       | 外部 Relay V2 + Desktop shared-host attachment；复用桌面已有 Host 和 runtime                               |
| Source Server | `zcode-modefied serve` / `zcode-modefied serve --daemon`               | Supervisor + Server Core + Workspace Agent；SSH/WSL/Docker 经 R3 Transport 接入                            |
| 分享页        | `pnpm build:web-share` / `pnpm dev:web-share:test`                     | 独立 `web-share` 入口，复用只读时间线和分享管理 UI                                                         |
| 开发者文档站  | `pnpm dev:docs`                                                        | 协议、结构、stdio 流量、能力图和功能边界可视化                                                             |

命令与构建参数以[根 README](../README.md)、[CLI 使用指南](../apps/zcode-cli/docs/usage/README.md)和[Relay V2 配对与运行说明](../docs/web-remote-control/relay-v2-pairing.md)为准。

## 3. 报告导航

### 全局理解

| 文档                                           | 内容                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| [01 · 全局架构](01-architecture.md)            | 包依赖、进程拓扑、共享 CLI、通信分层、身份与架构治理             |
| [02 · 运行原理](02-operation-principles.md)    | 启动、消息全链路、V4 恢复、R3 远程、手机远控、扩展进程与故障收口 |
| [03 · 开发与构建工作流](03-workflow.md)        | 初始化、开发、测试、pre-push、架构治理、打包发布及本次验证       |
| [04 · 数据与安全边界](04-data-and-security.md) | 数据目录、双库持久化、迁移、凭据、插件授权、传输限制和日志边界   |
| [4.2.0 · 版本理解基线](release/4.2.0.md)       | 上游同步后的主要功能变化、文档交付与验证摘要                     |

### 分包理解

| 文档                                                           | 覆盖范围                                                                                   |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [01 · shared 与协议](packages/01-shared-protocol.md)           | `@zcode/shared`、V4、app-control、MCP Apps、扩展协议和共享纯函数                           |
| [02 · RPC 与 Client](packages/02-rpc.md)                       | `@zcode/rpc`、`@zcode/client`、序列化、Channel、MessagePort/WS 与远控适配器                |
| [03 · Provider 与模型工具](packages/03-provider.md)            | provider(-node)、model-option-map、formal-proof、zcode-cua                                 |
| [04 · services](packages/04-services.md)                       | Host 服务、项目/任务库、Provider 装配、数据同步、扩展服务与平台能力                        |
| [05 · desktop](packages/05-desktop.md)                         | Main/Host/Renderer/Preload、Scheduler、Extension Host、预装工具和桌面安全                  |
| [06 · ui](packages/06-ui.md)                                   | 共享 React UI、Zustand、V4 投影、Composer、项目侧栏和插件界面                              |
| [07 · CLI 与 Agent 运行时](packages/07-zcode-cli.md)           | CLI 核心 14 包、Agent loop、工具权限、事件存储、TUI、动态工作流                            |
| [08 · Web / Server / Source Server](packages/08-web-server.md) | Web、Hono Server、Server CLI、R3、web-share 与 share-ui                                    |
| [09 · session-control](packages/09-session-control.md)         | 独立核心、CLI 8 个方法、App 12 个方法、授权、幂等与观察                                    |
| [10 · 插件与文档平台](packages/10-plugin-platform.md)          | plugin-api、design-runtime、office-runtime、17 个官方插件与 Gen UI/MCP Apps                |
| [11 · 辅助应用与工具](packages/11-auxiliary-tools.md)          | dev-docs、stream-animate、e2e-report、prompt-trajectory、provider-regression、共享 TS 配置 |

### 函数级深度分析（2026-12-14）

- [代码库深度分析索引](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/index.md)：含完整 workspace 归类、核心函数调用链、用户交互总路由和流程图。
- [项目架构](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/01-architecture.md)：进程、协议、状态所有者、双 SQLite、模块边界与依赖方向。
- [运行原理](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/02-operation-principles.md)：启动、对话、工具权限、`/workflow`、MCP、远程恢复和异常路径。
- [工作流与交互命令](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/03-workflow.md)：20 个内建斜杠命令、39 个 V4 命令类型、插件命令及开发交付流程。
- [协议规范](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/07-protocol-specification.md)：字段、序列化、全部 V4 方法/命令、旧协议、订阅、附件和错误恢复。
- [远程设备运行原理](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/08-remote-devices.md)：手机配对、共享 Host、raw ACK/replay、SSH/WSL/Docker Source Server 与换代。
- [功能数据面与控制流](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/09-feature-flows.md)：Provider、worktree、插件/MCP、Browser、Office、自动化、分享、数据治理和本机能力。
- [协议数据字典](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/10-protocol-data-dictionary.md)：行模型、输入 intent、Workflow、App Control、MCP Apps、Browser 与共享嵌套字段。
- [远程进程控制](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/11-remote-process-control.md)：Supervisor、control JSONL、Core 活性、release 更新回滚、attachment 和 Provider Provisioning 事务。
- [工具与外部功能详卷](../codebase-analyzer/reports/ZCode-Modefied-20261214-195343/12-tool-and-external-feature-flows.md)：工具注册/调度/权限/结果、Bot 命令与游标、Web/stdio、SSH/WSL/Docker、文件/Git/记忆/分享。
- 本次为静态采样与核心链路深读；运行验证边界和各报告的证据范围记录在上述索引中。

## 4. 核心结论

1. **会话事实在 CLI，不在界面。** V4 以 `ConversationSnapshot`、连续增量和 `sourceCommandId` 形成权威投影。Renderer 的 optimistic overlay 只覆盖等待回流的短暂区间。[协议事实](../docs/zcode-protocol.md)
2. **每个窗口只有一个 Window Host。** 本地 workspace 共享该 Host；SSH/WSL/Docker/Source Server 连接和 scoped services 也在同一 Host 内管理，不另建 Desktop Remote Host。[架构总览](../docs/architecture/zcode-code-architecture-overview.md)
3. **进程共享与业务身份是两套键。** 本地无项目 workspace 可共用 `shared-local-tasks` chat CLI；项目与远端保留独立运行归属。`workspaceIdentity?.trim() || workspacePath` 始终是业务隔离键。[共享 CLI](../docs/shared-task-cli.md)
4. **桌面与手机共享 runtime，使用不同交付语义。** Desktop 是 `desktop-continuous`，手机/Web 是 `web-remote-replayable`；subscription、buffer、flow、resync 和 assembly 均按连接隔离。[实时同步](../docs/web-remote-control/task-realtime-sync.md)
5. **已接受输入只有一条 FIFO。** Desktop/Mobile 的 busy 输入都进入 CLI `CommandInbox`，Host owner/lease 只负责路由。未进入 transcript 的旧 runtime 输入在重启后明确 discarded，不自动重放。[输入队列](../docs/web-remote-control-task-command-queue.md)
6. **R3 远程主链是常驻 Source Server。** Transport 负责 probe、安装/升级、确保 daemon 和建立通道；后续是 ingress token、server-info、一次性 capability、`/ws/host`。控制端身份为 `remote:server:<sourceServerId>:<path>`。[R3 规格](../docs/architecture/r3-source-server-remote-architecture.md)
7. **Agent loop 是事件优先的模型—工具循环。** `executeTurn` 进入 runtime command queue，模型步与工具步交替；事件先持久化，再通知 live sink，V4 projection 由同一事件链驱动。[CLI 核心](packages/07-zcode-cli.md)
8. **`session-control` 把跨会话操作独立成端口/用例核心。** CLI 暴露 8 个方法，App 扩展为 12 个；可信装配注入身份、范围和 fence，模型只提供业务输入。[包契约](../packages/session-control/src/CONTRACT.md)
9. **插件分为多条边界。** 普通插件由 CLI 播种和执行；MCP Apps 提供会话页面；Gen UI 由 Agent 生成页面；Extension Host 提供 App 级常驻扩展。四者共享部分协议，但状态和权限不互换。[UI Plugin](../UI_PLUGIN.md)、[Extension Host](../docs/plugins/extension-host.md)
10. **文档工具形成完整运行时。** documents/pdf/presentations/spreadsheets 复用 office-runtime；预装进程管理 Python、qpdf、Pandoc、Poppler、LibreOffice 及 Agent PATH。[预装工具](../docs/preinstalled-tools/README.md)
11. **开源 Computer Use 为 fail-closed 占位。** API 形状保留，运行时、Broker、Helper 和原生加载均报告 unavailable；Browser Use 与 CUA 不是同一能力。[占位说明](../packages/zcode-cua/README.md)
12. **当前测试策略按归属划分。** App 不恢复业务 test/spec；工程 Vitest 使用显式清单，CLI/CUA/session-control 走独立入口，E2E 状态以实际 artifact 和覆盖矩阵为准。[测试规格](../docs/testing/unit-test-quality.md)

## 5. 阅读顺序建议

- 快速建立模型：先读[全局架构](01-architecture.md)，再读[运行原理](02-operation-principles.md)的消息与远控章节。
- 修改会话/队列：读[共享协议](packages/01-shared-protocol.md)、[CLI 运行时](packages/07-zcode-cli.md)、[UI 投影](packages/06-ui.md)和[session-control](packages/09-session-control.md)。
- 修改远程：读[数据与安全](04-data-and-security.md)、[Web/Server](packages/08-web-server.md)、[Desktop](packages/05-desktop.md)，并回到 R3 与 Relay 的现行规格。
- 修改插件或文档能力：读[插件平台](packages/10-plugin-platform.md)、[Desktop](packages/05-desktop.md)和[数据与安全](04-data-and-security.md)。
- 修改构建与工程工具：读[工作流](03-workflow.md)和[辅助工具](packages/11-auxiliary-tools.md)。

## 6. 证据边界

- 本报告以更新后的当前检出为准；旧 `docs/` 中的迁移方案、历史数量和 pending 状态只作背景，不能直接当作当前行为或当前验证通过证明。
- 未启动真实 Desktop、Web、SSH、实体手机或模型上游的运行链在本文中属于静态源码结论。实际执行命令及结果集中登记在[工作流的验证记录](03-workflow.md#8-本次文档任务验证)。
- `architecture:check` 只证明策略已登记边界，不自动证明 legacy 模块、跨进程时序或运行时语义正确。
