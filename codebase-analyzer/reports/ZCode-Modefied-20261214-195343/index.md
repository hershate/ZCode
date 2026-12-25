# ZCode-Modefied 代码库深度分析索引

**分析时间**：2026-12-14 19:53:43（Asia/Shanghai）  
**分析根目录**：`F:/Github/repo/ZCode`  
**源码基线**：`b10127cf3fd048c11b3bb442ef43864a24ce4da7`  
**分析模式**：全 workspace 归类 + 核心链路逐函数追踪 + 其余目录代表性采样。  
**工作方式**：主会话静态分析，使用 Read/Grep/Glob 与已同步的 CodeGraph；未派发子 Agent，未修改产品源码。

## 1. 报告目录

| 报告                                                    | 内容                                                                                                       |   篇幅 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -----: |
| [项目架构](01-architecture.md)                          | 技术栈、57 个 workspace manifest 归类、进程/依赖/协议拓扑、状态所有权、双 SQLite、函数级调用链             | 346 行 |
| [运行原理](02-operation-principles.md)                  | Desktop/CLI/Web 启动、普通对话、工具权限、`/workflow` 时序、会话维护、MCP、远控、恢复、错误矩阵            | 660 行 |
| [工作流分析](03-workflow.md)                            | 20 个内建斜杠命令、39 个 V4 命令类型、用户/插件命令、工作流、开发测试、Windows 打包与发布                  | 414 行 |
| [运行方式详卷](04-runtime-surfaces.md)                  | 全部启动形态、CLI 参数与位置命令、Agent 命令选择、Desktop/Server 进程和关闭传递                            | 306 行 |
| [数据流详卷](05-data-flows.md)                          | 输入、附件、模型、工具、事件、V4 分片、RPC、远程身份、SQLite 与遥测的逐段转换                              | 464 行 |
| [控制流详卷](06-control-flows.md)                       | CAS/幂等、队列、权限、模型恢复、会话、DWF、MCP、订阅恢复和 Supervisor 状态机                               | 549 行 |
| [协议规范](07-protocol-specification.md)                | NDJSON、二进制 Channel、V4 的 40 个 RPC 方法与 39 种命令、topic、附件、旧协议、交互和偏斜恢复              | 814 行 |
| [远程设备详卷](08-remote-devices.md)                    | Relay V2、二维码/账号/设备、手机 owner 与 bridge、raw ACK/replay、Source 握手/安装/换代                    | 497 行 |
| [功能专题](09-feature-flows.md)                         | Service Channel 全集、Provider、worktree、插件/MCP、Browser、Office、自动化、分享、数据治理、终端/语音/CUA | 555 行 |
| [协议数据字典](10-protocol-data-dictionary.md)          | 行模型、输入 intent、交互、Workflow、App Control、MCP Apps、Browser 与共享嵌套字段                         | 466 行 |
| [远程进程控制](11-remote-process-control.md)            | Supervisor JSONL、Core 活性、release 更新回滚、Source Directory、attachment ready 与 Provider Provisioning | 373 行 |
| [工具与外部功能](12-tool-and-external-feature-flows.md) | 59 个工具候选名、工具全生命周期、32 种 Bot 解析结果、Web/stdio、SSH/WSL/Docker、文件/Git/记忆/分享         | 601 行 |

按用户指定范围，本次没有 AI 工作流替代报告或 Skill Blueprint，也没有对应 `blueprints/` 目录。

## 2. 核心阅读入口

| 目标                       | 报告位置                                                                                                                                                                                                                                           | 主要源码入口                                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 建立整体结构               | [技术栈与目录](01-architecture.md#2-技术栈与运行形态)、[总体进程拓扑](01-architecture.md#4-总体进程与依赖拓扑)                                                                                                                                     | `packages/desktop/src/main/index.ts:2630`、`apps/zcode-cli/packages/cli/src/main.ts:18`                                                              |
| 理解普通聊天               | [正常对话完整执行链](02-operation-principles.md#3-正常对话的完整执行链)                                                                                                                                                                            | `apps/zcode-cli/packages/core/src/runtime/methods/prompt-admission.ts:21`、`turn-loop.ts:68`                                                         |
| 理解 `/workflow`           | [完整时序](02-operation-principles.md#6-workflow-的完整运行时序)、[业务步骤](03-workflow.md#5-workflow-端到端业务工作流)                                                                                                                           | `apps/zcode-cli/packages/bootstrap/src/builtin-workflow-command.ts:32`、`apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:86`       |
| 查找内建命令               | [20 个内建命令表](03-workflow.md#3-20-个内建斜杠命令逐项路由)                                                                                                                                                                                      | `packages/shared/src/zcode-slash-command-help.ts:9`、`apps/zcode-cli/packages/cli/src/command-center/create.ts:39`                                   |
| 查找桌面操作               | [V4 用户操作全集](03-workflow.md#6-v4-用户操作全集)                                                                                                                                                                                                | `packages/shared/src/zcode-protocol-v4/command.ts:88`                                                                                                |
| 理解权限                   | [权限决策树](02-operation-principles.md#42-权限决策树)                                                                                                                                                                                             | `apps/zcode-cli/packages/core/src/permission/service.ts:112`、`tool/executor/permission-flow.ts:132`                                                 |
| 理解插件和自定义命令       | [插件、命令与技能](02-operation-principles.md#10-插件命令与技能)、[自定义命令工作流](03-workflow.md#4-用户插件自定义命令)                                                                                                                          | `apps/zcode-cli/packages/adapters/src/plugins/index.ts:185`、`apps/zcode-cli/packages/adapters/src/commands/index.ts:41`                             |
| 理解手机/远程恢复          | [手机配对与设备连接](08-remote-devices.md#1-身份二维码与设备列表)、[Source Server](08-remote-devices.md#9-sshwsldocker-source-server设备与目录模型)、[恢复矩阵](08-remote-devices.md#11-断线重连与换代的完整矩阵)                                  | `packages/desktop/src/main/webRemoteControlManager.ts:1820-2045`、`packages/desktop/src/host/serverRemoteConnection.ts:372-437`                      |
| 开发、测试和构建           | [开发工作流](03-workflow.md#8-开发工作流)、[构建打包](03-workflow.md#9-构建与打包工作流)                                                                                                                                                           | `package.json:15-95`、`packages/desktop/scripts/bundle.mjs:744`                                                                                      |
| 枚举全部运行方式           | [运行形态总表](04-runtime-surfaces.md#1-运行形态总表)、[CLI 参数全集](04-runtime-surfaces.md#22-全部已注册全局参数)                                                                                                                                | `apps/zcode-cli/packages/cli/src/arguments.ts:3-118`、`packages/zcode-server-cli/src/cli.ts:118-272`                                                 |
| 追踪数据形态与序列化       | [核心数据载体](05-data-flows.md#1-核心数据载体总表)、[附件转换](05-data-flows.md#3-附件与媒体的全部转换路径)、[RPC 与网络传递](05-data-flows.md#7-rpc-与网络传递)                                                                                  | `packages/shared/src/zcode-protocol-v4/attachment-ref.ts:4-15`、`packages/rpc/src/protocol.ts:184-230`                                               |
| 查询协议字段与命令         | [协议分层](07-protocol-specification.md#1-五层协议栈与数据方向)、[39 种命令](07-protocol-specification.md#7-v4command39-种命令的完整参数面)、[40 个 RPC 方法](07-protocol-specification.md#8-v4-全部-40-个-rpc-方法及查询载荷)                     | `packages/shared/src/zcode-protocol-v4/command.ts:88-489`、`packages/shared/src/zcode-protocol-v4/transport.ts:349-417`                              |
| 追踪每个控制分支           | [命令准入](06-control-flows.md#2-命令准入的完整控制链)、[权限优先级](06-control-flows.md#5-权限控制的精确优先级)、[V4 恢复](06-control-flows.md#11-v4-订阅断档与恢复控制)                                                                          | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts:182-293`、`apps/zcode-cli/packages/core/src/permission/service.ts:112-313` |
| 查询具体功能的真实执行路径 | [功能总路由](09-feature-flows.md#01-全部用户交互的总分派)、[远程之外的功能专题](09-feature-flows.md#2-登录provider-与模型执行材料)                                                                                                                 | `packages/services/src/model-provider/providerRuntime.ts:65-140`、`packages/client/src/remoteServiceAccess.ts:77-171`                                |
| 展开协议嵌套字段           | [输入 intent](10-protocol-data-dictionary.md#3-v4-输入-intent-与提交解析)、[行模型](10-protocol-data-dictionary.md#4-v4-conversationrow-逐字段字典)、[App Control](10-protocol-data-dictionary.md#8-app-control--session-control-的完整参数和结果) | `packages/shared/src/zcode-protocol-v4/rows.ts:16-535`、`packages/shared/src/zcode-protocol-v4/input-intent.ts:19-130`                               |
| 追踪远端进程与换代         | [Supervisor 协议](11-remote-process-control.md#2-supervisor-控制协议)、[远程会话创建与 attachment](11-remote-process-control.md#5-远程会话从创建到可用)                                                                                            | `packages/zcode-server-cli/src/contracts.ts:118-182`、`packages/zcode-server-cli/src/supervisor/supervisor.ts:498-542`                               |
| 追踪工具、Bot 与外部服务   | [工具注册](12-tool-and-external-feature-flows.md#1-工具注册与模型投影)、[Bot 全链](12-tool-and-external-feature-flows.md#4-bot第三方消息到同一任务运行时)、[远端后端](12-tool-and-external-feature-flows.md#6-ssh--wsl--docker-后端的真实传输)     | `apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:84-905`、`packages/services/src/bots/botsService.ts:8960-9907`                        |
| 既有项目说明               | [note 项目理解索引](../../../note/index.md)                                                                                                                                                                                                        | 已有架构、数据安全和分包文档                                                                                                                         |

## 3. 主要结论

1. **Desktop 是多进程宿主，Agent 才是会话权威。** Main 管理窗口、原生能力和进程；每窗口 Host 管理服务与连接；CLI/Core 持有会话正文、输入队列、工具与权限；Renderer 持有草稿和展示投影。证据链见 `packages/desktop/src/host/index.ts:9-20`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts:182-293`。
2. **正常聊天是可持续的事件驱动循环。** 输入先完成 V4/Core 准入，再按“准备上下文 → 模型步骤 → 工具批次 → 结果结算”循环；事件与投影来自同一运行时。见 `apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts:68-284`。
3. **`/workflow` 是“内建提示词 + 技能 + 工具 + 可恢复执行引擎”。** 它先展开提示词，模型加载 dynamic-workflows 技能并调用 CreateWorkflow；通过编译、因果分析和用户确认后，才创建后台 run。见 `apps/zcode-cli/packages/bootstrap/src/builtin-workflow-command.ts:31-65`、`apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:351-441`。
4. **命令支持范围按客户端区分。** TUI 的 CommandCenter 有完整本地管理命令；V4 将普通文本、compact、goal 和副会话输入映射为协议命令；App 的默认内建目录只展示 goal/workflow/compact/init。见 `apps/zcode-cli/packages/bootstrap/src/slash-command-surface.ts:8-23`、`packages/shared/src/zcode-protocol-v4/submission.ts:84-97`。
5. **插件与自定义命令最终进入普通 Agent/权限链。** 命令正文不会绕过工具生命周期；shell 块只改写成模型执行指令，实际 Bash 调用仍需权限裁决。见 `apps/zcode-cli/packages/contracts/src/commands/index.ts:150-216`。
6. **桌面 continuous 与手机 replayable 共用 Host 和 runtime，但交付语义不同。** 连接、订阅、代际、分片与恢复均有独立边界；冷恢复和断档使用明确的结构化路径。见 `packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:222-315`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/cold-session-resume.ts:59-133`。

## 4. 覆盖范围与采样边界

### 4.1 已覆盖

- 根 manifest、workspace 配置、Node/pnpm 工具链、构建和发布入口。
- 21 个外层包、32 个 CLI 子包、3 个 CLI 工具包和文档应用的完整名称归类；非核心插件的内部实现未展开。
- Desktop Main/Host/Preload/Renderer、Scheduler、Extension Host、预装工具进程的代表性入口。
- CLI 参数、headless/TUI、Core turn、工具调度、权限、会话库、目标、compact/fork/rewind/resume。
- `/workflow` 从用户输入到命令展开、Skill、CreateWorkflow、审批、编译、降阶、沙箱、journal、终态、恢复和修订。
- 插件安装/启停/发现、用户与插件命令、技能加载、MCP 状态和 OAuth、Browser Use、REPL、插件 UI、分享接口。
- 远程 Source Server、手机配对、shared-host attachment、V4 snapshot/delta/resume/resync。
- 开发检查、测试入口、Windows Desktop 打包、CLI/Web/Server 发行包和 release-it 配置。
- 全部 CLI 全局参数和位置命令、Source Server CLI/control 命令、进程/Worker 入口与关闭路径。
- 所有核心数据载体、事件族、V4/兼容协议方法族、两类数据库表族及遥测/日志分流。
- 命令 CAS/幂等、输入队列、编辑/重试/fork、权限优先级、模型恢复、MCP 状态、V4 订阅恢复和 Supervisor 状态转换。
- V4 的 40 个 RPC 方法名、39 种命令 payload、全部旧方法词表、旧 session event、生产与 Controller topic、附件事务和版本/错误边界。
- Relay V2 的 HTTP/WS 字段、二维码与账号设备身份、手机页面 owner、workspace bridge、raw RPC 分片/ACK/重放、Source Server 的 probe/install/daemon/握手/恢复。
- Service Channel 完整词汇，以及 Provider、OAuth、worktree、插件/技能/MCP、Browser、Office、Automation、OffPeak、Share、设置/凭据、终端/语音/CUA 和数据删除的真实功能链。
- Legacy/V4 行与 part、输入 intent、WorkflowRun、权限与插件交互、App/Session Control、MCP Apps、Browser、delta 合并及 ACK 前有界队列的嵌套字段。
- Supervisor 控制帧、Core 活性与崩溃预算、不可变 release/更新事务、Source 身份目录、attachment ready 和 Provider Provisioning 回滚。
- 工具注册/调度/校验/Hook/权限/超时/结果预算、Tool Search/MCP 动态投影、Bot 命令与游标、Web/stdio、远端 backend、文件/Git/记忆及分享 HTTP 客户端。

### 4.2 明确限制

- 仓库有 8,806 个 `.ts/.tsx` 文件，约 216 万行；本次采用采样与核心链路深读，未逐文件阅读全部生产代码和测试。
- Desktop E2E 的 854 个测试文件中，`manual-review/pending` 有 126 个；这些数量不构成通过率证据。
- 本次未启动 Electron、TUI、Web、Provider、MCP、SSH/WSL/Docker 或手机连接；未执行模型调用、构建、E2E、更新安装或真实发布。
- 未逐项展开每个设置控件、每个视觉状态、每种 Provider 错误响应以及每个第三方插件的内部实现。
- 当前检出中未找到 `.github/workflows/*` 或 `.gitlab-ci.yml`；报告只记录仓库内的本地检查与发布入口，不推断远端平台配置。
- 代码注释中记录的历史事故与修复说明仅用于定位当前分支；最终行为以当前函数与 schema 为准。

## 5. 校验与交付

| 项目             | 结果                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Markdown 校验器  | `C:/Users/Z/.kimi-code/skills/codebase-analyzer/scripts/validate-markdown.py`，使用本机已有 Python 标准库               |
| 校验范围         | 本目录全部 `.md`，递归检查代码围栏、表格、Mermaid、相对链接与 frontmatter                                               |
| 首次结果         | 主体 3 份报告仅缺少尚未创建的 `index.md` 链接；无其他 ERROR/WARN                                                        |
| 最终结果         | 本目录全部 13 个 Markdown 文件与 `note/index.md` 均为 0 ERROR、0 WARN；1,443 处带行号源码引用均通过文件存在性与范围复核 |
| `pnpm typecheck` | 通过；本机 Node 24.22.1 高于声明的 24.14.0，pnpm 输出 engine 提示，无类型错误                                           |
| `pnpm lint`      | 通过；现有源码 525 条 warning、0 error，session-control 边界、LibreOffice 启动器和 Python 解释器检查通过                |
| CodeGraph        | `codegraph sync` 完成；随后 `codegraph status` 显示 9,592 files、199,564 nodes、626,757 edges，索引为 up to date        |
| 运行时验证       | 本次未启动应用、模型、真实远端或第三方 Bot，静态分析结论与运行时通过证明分开记录                                        |

所有路径引用均指向当前检出源码。报告生成后的 Git 提交属于文档变化，不改变上述源码基线。
