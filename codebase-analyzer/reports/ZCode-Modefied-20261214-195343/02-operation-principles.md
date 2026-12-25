# ZCode-Modefied：运行原理报告

**分析基线**：`b10127cf3fd048c11b3bb442ef43864a24ce4da7`  
**分析范围**：Desktop、Web/Server、CLI/TUI、Core、V4、插件/技能/MCP、动态工作流与后台任务。  
**模式**：静态函数级追踪。未启动应用、未调用真实模型或远端服务；下列“流程”描述源码定义的执行路径，不代表本轮运行验证通过。

## 1. 三个启动入口

### 1.1 Electron Desktop

```mermaid
sequenceDiagram
  participant OS as 操作系统
  participant Main as Electron Main
  participant Store as 设置与 SQLite
  participant Child as 辅助 UtilityProcess
  participant Host as Window Host
  participant UI as Preload / Renderer
  OS->>Main: 启动 packages/desktop/src/main/index.ts
  Main->>Main: 初始化凭据回退与协议 scheme<br/>index.ts:333-368
  Main->>Main: requestSingleInstanceLock<br/>index.ts:2583-2586
  Main->>Main: app.whenReady<br/>index.ts:2630
  Main->>Main: 安装本地媒体、插件沙箱和浏览器协议<br/>index.ts:2631-2660
  Main->>Store: 读取设置并应用数据根、语言、缩放<br/>index.ts:2661-2718
  Main->>Child: 启动预装工具进程<br/>index.ts:2720-2735
  Main->>Child: 数据库 ready 后启动 Scheduler<br/>index.ts:2737-2754
  Main->>Main: 网络策略、浏览器权限、更新、托盘、IPC<br/>index.ts:2783-2806、2896-2902
  Main->>Host: createWindowInstance → spawnHostProcess<br/>index.ts:2347-2457
  Main->>UI: loadURL 开发态 / loadFile 生产态<br/>desktopHostProcess.ts:137-176
  Host->>Store: createHostDatabaseStartup 完成统一准备<br/>host/index.ts:4164-4204
  Host->>Host: createLocalServices 并注册 RPC 服务<br/>host/index.ts:4205-4249
  UI->>Host: MessagePort 服务握手与 V4 订阅
```

启动有三个关键次序：

1. 单实例未获锁时直接 `app.quit()`；第二实例把 deep link、workspace 与附件交给已有实例（`packages/desktop/src/main/index.ts:2583-2628`）。
2. 设置中的 `dataBaseDir` 必须在 Host 启动前应用（`packages/desktop/src/main/index.ts:2661-2668`）。Host 的数据库启动协调器只初始化一次，重复 InitLocal 不再创建第二份服务（`packages/desktop/src/host/index.ts:4164-4181`）。
3. Host 与 Renderer 的生产/开发入口不同：开发仅信任非打包时的 `ELECTRON_RENDERER_URL`，生产从打包 renderer HTML 加载（`packages/desktop/src/main/desktopHostProcess.ts:164-175`）。

### 1.2 CLI、headless 与 app-server

```mermaid
flowchart TD
  Start["cli/src/main.ts:16 → main()"] --> Role{"argv 角色<br/>main.ts:18-43"}
  Role -->|plugin-host| PH["仅加载插件宿主<br/>main.ts:74-79"]
  Role -->|storage-migrate| SM["仅准备配置与 SQLite<br/>run.ts:314-344"]
  Role -->|dwf child| DWF["跳过常规参数解析<br/>run.ts:359-363"]
  Role -->|protocol / TUI| IO["console 和 stderr 边界<br/>main.ts:39-61"]
  Role --> Env["环境清洗与 SEA 工具准备<br/>main.ts:29-38、64-89"]
  Env --> Run["run(ctx, deps)<br/>run.ts:314"]
  Run --> Args["提取 disallowed tools + parseGlobalArgs<br/>run.ts:369-381"]
  Args --> Validate["locale、mode、output、target、cwd 等校验<br/>run.ts:383-597"]
  Validate --> Command{"prompt / target / 子命令<br/>run.ts:635-735"}
  Command -->|prompt / target| Prompt["runPrompt<br/>prompt-command.ts:71-87"]
  Command -->|app-server| Server["runZCodeProtocolAgent<br/>run.ts:261-303"]
  Command -->|tui / 默认| Tui["runTuiCommand<br/>run.ts:716-730"]
  Command -->|login/plugins/skills/commands| Manage["本地管理命令"]
  Command -->|未知| Fail["stderr + help + exit 1<br/>run.ts:731-735"]
```

进程级 stdout 是协议帧或 TUI 画面的专用通道，所以依赖中的普通 `console` 被重定向到 stderr；未捕获协议错误进入生命周期 shutdown（`apps/zcode-cli/packages/cli/src/main.ts:39-61`）。`main` 的 `finally` 统一等待 warning、完成 protocol lifecycle，并安排退出 watchdog（同文件 `99-121`）。

`runPrompt` 的初始化顺序为：加载 dotenv → 解析 resume → 动态加载 bootstrap → 准备 telemetry → 启动进程 Provider Registry → 创建 Browser Runtime → `createZCodeApp`（`apps/zcode-cli/packages/cli/src/prompt-command.ts:177-282`）。随后才解析命令分流并提交正文；`finally` 移除事件订阅、注销信号处理器，并关闭 App、浏览器和 telemetry（同文件 `478-482`）。

### 1.3 Hono Server 与 Web

`entry-http.main()` 先物化内置 Provider 配置，解析 port/host/staticRoot/authToken，创建 `createServerHostServices`，再调用 `createHttpServer`（`packages/server/src/entry-http.ts:12-40`）。HTTP 中间件顺序如下：

1. 若配置 token，对 `/ws` 和 `/api/` 检查 Bearer、query token 转 HttpOnly Cookie 或既有 Cookie（`packages/server/src/http.ts:245-266`、`353-364`）。
2. 注册 `/api/server-info` 和 `/api/rpc-host-capability`（`packages/server/src/http.ts:366-367`）。
3. `/ws` 固定为 `web-remote-replayable` 普通终端客户端（`packages/server/src/http.ts:369-383`）。
4. `/ws/host` 先消费一次性 capability，再建立 `desktop-continuous` 受信 Host 转发（`packages/server/src/http.ts:385-403`）。
5. 注册 Bot callback，再注册有路径越界检查的静态文件/SPA fallback，最后启动 HTTP 并注入 WebSocket（`packages/server/src/http.ts:405-480`）。

Web 主入口先补旧浏览器的少量 API polyfill，再初始化主题、React root、Auth 与稳定的移动端 client ID（`packages/web/src/main.tsx:1-10`、`194-236`）。分享、登录、回调、设备选择和远控是同一入口的路由分支，不为手机创建另一套 Agent。

## 2. 用户输入总路由

### 2.1 入口总图

```mermaid
flowchart TD
  User["用户操作"] --> Surface{"交互面"}
  Surface -->|TUI / headless| CLI["parseSlashCommand<br/>cli/command-center/slash-commands.ts:40-249"]
  Surface -->|Desktop / Mobile| Composer["ConversationComposer.submit<br/>ui/v4/ConversationComposer.tsx:1518-1636"]
  Composer --> Local{"本地操作?<br/>reload / appCommands / plan"}
  Local -->|是| UILocal["仅 UI / Host 操作，不发模型<br/>ConversationComposer.tsx:1577-1608"]
  Local -->|否| V4Parse["resolveConversationSubmission<br/>shared/zcode-protocol-v4/submission.ts:84-97"]
  V4Parse -->|普通文本、命令展开候选| Send["sendText"]
  V4Parse -->|compact| Compact["compact 命令"]
  V4Parse -->|goal / target| Goal["sendGoalCommand"]
  V4Parse -->|side / btw| Side["createSelectionSideSession"]
  Send --> Envelope["CommandEnvelope + Zod<br/>command.ts:439-489"]
  Compact --> Envelope
  Goal --> Envelope
  Side --> Envelope
  Envelope --> Inbox["CommandInbox.handle<br/>command-inbox.ts:182-293"]
  Inbox --> Executor["V4CommandExecutor<br/>commands/executor.ts:31-60"]
  Executor --> Facade["createInputFacade<br/>input-facade.ts:60-145"]
  CLI -->|已知本地管理命令| LocalCLI["login/logout/mode/model/plugins 等<br/>command-center/create.ts:77-385"]
  CLI -->|init / workflow / 自定义命令| Facade
  CLI -->|普通文本| Facade
  CLI -->|未知 TUI 命令| Unknown["Unknown command + 可用列表<br/>command-center/create.ts:64-75"]
  Facade --> Runtime["AgentRuntime<br/>正文、队列、权限、事件"]
```

### 2.2 TUI/headless 与桌面命令范围不同

- CLI 的 `parseSlashCommand` 识别 20 个内建名；帮助正文统一来自 `packages/shared/src/zcode-slash-command-help.ts:9-199`。TUI 的本地分流集中在 `apps/zcode-cli/packages/cli/src/command-center/create.ts:39-75`。
- App 协议目录默认仅显示 `/goal`、`/workflow`、`/compact`、`/init`（`apps/zcode-cli/packages/bootstrap/src/slash-command-surface.ts:8-23`），再拼接非保留的自定义命令（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/slash-commands.ts:21-51`）。其他设置通过工具栏/设置页等 UI 入口完成。
- V4 在可见命令层只特殊识别 compact、goal、resumeGoal，以及启用时的 side/btw；其余按 `sendText` 进入输入门面（`packages/shared/src/zcode-protocol-v4/submission.ts:29-50`、`84-97`）。
- 桌面输入器的 `/side` 可以是“选中即执行”的 App 操作，不进入 Agent 命令目录（`packages/ui/src/slashCommandHelpers.ts:23-43`）；`/reload` 在 Composer 本地执行恢复命令，只有显式匹配、能力可用且没有 pending 时才允许（`packages/ui/src/v4/ConversationComposer.tsx:1577-1608`）。
- `/workflow` 灰度关闭时，CLI/TUI 在创建 App 前拒绝；目录也会隐藏它（`apps/zcode-cli/packages/cli/src/prompt-command.ts:102-110`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/slash-commands.ts:24-30`）。

### 2.3 输入合法性与本地副作用

TUI 普通文本先检查是否需要登录；通过后才 `getApp().submitPrompt`（`apps/zcode-cli/packages/cli/src/command-center/create.ts:45-55`）。所有已知斜杠命令带附件时直接提示仅普通 prompt 支持附件（同文件 `57-62`）。

Composer 提交时等待语音定稿，并检查会话目标在等待期间没有变化；随后冻结 Lexical 草稿、队列 ID、附件与上下文引用（`packages/ui/src/v4/ConversationComposer.tsx:1518-1577`）。空正文且没有附件/引用、已有 pending、目标选择未完成、运行时不可用或附件未就绪时直接不发送（同文件 `1619-1636`）。成功后草稿事务以“claim → 权威命令结果 → finalize”清理；失败恢复编辑器，同时用 `pendingCommandRegistry` 保留权威裁决追踪（同文件 `1691-1721`、`1776-1780`）。

## 3. 正常对话的完整执行链

### 3.1 Host → V4 → Core

```mermaid
sequenceDiagram
  participant UI as Composer
  participant Host as Window Host
  participant CLI as app-server / V4Gateway
  participant Core as AgentRuntime
  participant Store as SQLite / EventStore
  participant Model as Provider / Model
  UI->>Host: sendConversationCommandV4(envelope)
  Host->>Host: getClient + 能力/Registry/环境补充<br/>zcodeAgentService.ts:7183-7299
  Host->>CLI: v4/command + envelope<br/>zcodeAgentService.ts:7301-7303
  CLI->>CLI: parseCommandEnvelope + CommandInbox<br/>command.ts:461-489
  CLI->>Core: sendText → startPromptTurn → app.sendInput<br/>session-flow.ts:48-64、254-276
  Core->>Core: admitPrompt：started / queue / guide / rejected<br/>prompt-admission.ts:21-162
  Core-->>CLI: admission receipt
  CLI-->>Host: CommandAck
  Host-->>UI: accepted / rejected / stale / duplicate / noop / failed
  Core->>Store: 用户输入、TurnStarted、parts、events
  Core->>Model: 投影后的 system/messages/tools
  Model-->>Core: 流式 text/reasoning/tool calls
  Core->>Store: assistant step 与 tool 结果
  Core-->>UI: snapshot / delta / interaction / terminal frame
```

Host 会移除客户端伪造的能力标记，按实际 attachment 注入 inputOrigin 和 plugin discovery 能力（`packages/services/src/zcode-agent/zcodeAgentService.ts:7206-7243`）。它还在 `sendText` 中采集浏览器环境上下文（同文件 `7269-7293`）。真正的 CLI ACK 不等待整条模型回合结束（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/prompt-turn.ts:209-219`）。

`CommandInbox` 的决策顺序为：运行时校验 → 同 commandId 身份冲突检查 → 查内存/持久事实 → key gate → session FIFO gate → revision/epoch/row guard → 分配 admissionSeq → 执行后 settle（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts:182-293`）。in-flight 和 live input 与 settled 缓存分离，session gate 到 settle 才释放（同文件 `1-2`、`146-169`、`248-281`）。

### 3.2 Core admission 的四个结果

| 条件                                  | 路径与结果                                                        | 证据                                                                         |
| ------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `requireQueue=true`                   | 直接 `enqueueDeferredInput`，Highspeed 的临时执行材料留待提升边界 | `apps/zcode-cli/packages/core/src/runtime/methods/prompt-admission.ts:27-43` |
| 忙碌且可 steer、无附件、delivery 允许 | `steerTurn`，可向当前轮发送 guide                                 | 同文件 `53-87`                                                               |
| 忙碌但不能 steer                      | 进入 deferred queue；guide 遇到附件降级 queue                     | 同文件 `89-104`                                                              |
| 空闲                                  | 生成 queryId/turnId/traceContext，reserve turn，再进入可取消 FIFO | 同文件 `107-162`                                                             |
| `requireIdle` 或带单次执行材料时仍忙  | 返回 rejected，不猜测覆盖其他轮                                   | 同文件 `45-61`                                                               |

Core 的命令循环防重入，以 `dequeueNextRunnableBatch` 取命令；后台通知可合成一批，其他命令逐条执行（`apps/zcode-cli/packages/core/src/runtime/methods/runtime-command-queue.ts:57-100`）。前台提升 lease 能约束 send-now 的目标命令，不依赖 UI busy 快照（同文件 `104-119`、`143-182`）。

### 3.3 一轮内部：准备、模型、工具、结束

```mermaid
flowchart TD
  Execute["executeTurnCommand<br/>turn.ts:149-210"] --> Freeze["冻结 admission Selection、输出样式、trace<br/>turn.ts:156-210"]
  Freeze --> Create["createTurnModel / 可用的执行模型"]
  Create --> Context["ensureContextInitialized<br/>turn.ts:417-428"]
  Context --> Hooks["SessionStart hooks<br/>turn.ts:430-439"]
  Hooks --> Maintenance{"compact / rewind?<br/>turn.ts:442-469"}
  Maintenance -->|compact| Compact["executeManualCompact"]
  Maintenance -->|rewind| Rewind["executeRewindCommand"]
  Maintenance -->|普通| Begin["beginActiveTurn + 持久用户输入<br/>turn.ts:470-490"]
  Begin --> Loop["runRegularTurnLoop<br/>turn-loop.ts:68-284"]
  Loop --> Drain["取后台通知与 guide<br/>turn-loop.ts:72-100"]
  Drain --> MCP["initializeMcp + getTurnTools<br/>turn-loop.ts:102-128"]
  MCP --> Attach["输入附件、memory、microcompact<br/>turn-loop.ts:130-170"]
  Attach --> Auto["autoCompactIfNeeded<br/>turn-loop.ts:173-201"]
  Auto --> Projection["prepareRuntimeProviderRequest<br/>turn-loop.ts:203-249"]
  Projection --> Step["runModelBackedTurnStep<br/>turn-model-step.ts:113-157"]
  Step --> Call["runModelTextRequest<br/>turn-model-step.ts:261-299"]
  Call --> Decision{"文本结束 / 工具 / 续写 / 恢复"}
  Decision -->|工具| Tools["executeToolCallsForModelStep<br/>turn-tools.ts:47-360"]
  Tools --> Loop
  Decision -->|继续| Loop
  Decision -->|结束| Finish["goal/usage 结算 → TurnComplete → rebuildProjection<br/>turn.ts:936-1004"]
```

`ContextBuilder.build()` 将身份、动态行为、桌面/工作流身份、环境、memory、指令、日期等 section 排序，分别装配 system messages 与 meta-user attachments（`apps/zcode-cli/packages/core/src/context/builder.ts:82-128`、`194-227`）。工具描述通过模型请求的 `tools` 字段提供，不再复制进 system prompt（同文件 `47-51`）。工具表的 `toContracts()` 会带 schema、并发/风险声明和权限，但不把内部 handler 暴露给 Provider（`apps/zcode-cli/packages/core/src/tool/registry.ts:104-128`）。

## 4. 工具调用、权限与副作用

### 4.1 工具生命周期

```mermaid
stateDiagram-v2
  [*] --> InputStreaming
  InputStreaming --> Pending: persistPendingToolPart<br/>turn-tools.ts:121-143
  Pending --> Rejected: registry / schema / hook / permission<br/>call-runner.ts:302-489
  Pending --> Scheduled: scheduleTools + ToolCallScheduled<br/>runtime/methods/tools.ts:36-59、129-172
  Scheduled --> Running: onBatchStart + persist running<br/>turn-tools.ts:184-256
  Running --> Completed: handler 成功并序列化
  Running --> Failed: handler / timeout / adapter 错误
  Running --> Cancelled: abort 后生成取消结果
  Completed --> Settled: settleToolResults<br/>turn-tools.ts:265-299
  Failed --> Settled
  Cancelled --> Settled
  Rejected --> [*]
  Settled --> [*]
```

调度器读取工具声明的只读、破坏性、并发安全和 side-effect scope（`apps/zcode-cli/packages/core/src/runtime/methods/tools.ts:36-59`），再由 `ToolExecutorImpl.executeSchedule` 进入批次执行（`apps/zcode-cli/packages/core/src/tool/executor/impl.ts:203-215`）。工具的流式结果与未执行结果按 toolCallId 合并，最终按规范调用顺序写回（`apps/zcode-cli/packages/core/src/runtime/methods/turn-tools.ts:82-143`、`265-299`）。

`call-runner` 的输入顺序是：registry/schema → 工具专属 `validateInput` → `resolveInput` 归一 → PreToolUse → 权限 → ToolCallStarted → handler（`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:302-375`、`377-506`）。这条次序确保确认窗和 handler 看到同一执行输入。schema/语义校验失败发 ToolCallError 并把错误交给模型，不能留下永远 pending 的 UI 行（同文件 `302-344`）。

### 4.2 权限决策树

```mermaid
flowchart TD
  Input["归一化执行输入"] --> Mode{"Plan transition / 需用户交互<br/>permission/service.ts:112-143"}
  Mode -->|拒绝| Deny["PermissionDenied → 模型可见工具结果"]
  Mode -->|继续| Guarded{"Guarded 单次授权?<br/>service.ts:145-149"}
  Guarded -->|是| Ask["创建 perm_ 请求"]
  Guarded -->|否| Always{"alwaysAsk?<br/>service.ts:151-154"}
  Always -->|是且未获会话豁免| Ask
  Always -->|否| Yolo{"yolo / guarded 且非 Plan?<br/>service.ts:156-167"}
  Yolo -->|是| Allow["允许执行"]
  Yolo -->|否| Rules["disallowed → project deny → project ask<br/>service.ts:169-194"]
  Rules -->|拒绝| Deny
  Rules -->|询问| Ask
  Rules -->|继续| Plan["Plan 限制与项目 allow 等<br/>service.ts:214-251"]
  Plan -->|拒绝| Deny
  Plan -->|允许| Allow
  Plan -->|询问| Ask
  Ask --> Preview["prepareApproval / Hook PermissionRequest<br/>call-runner.ts:450-506"]
  Preview --> Decision{"allow / deny / modify / cancel"}
  Decision -->|deny / cancel| Deny
  Decision -->|modify| Recheck["校验新输入并重判<br/>permission-flow.ts:285-330"]
  Recheck --> Rules
  Decision -->|allow| Updates["持久规则或会话授权 → 调整输入<br/>permission-flow.ts:350-394"]
  Updates --> Handler["ToolCallStarted → handler<br/>call-runner.ts:495-550"]
  Handler --> Result["Tool result → 下一模型步骤"]
```

项目规则读取失败会转成可恢复 StorageError，不能把读取失败当作允许（`apps/zcode-cli/packages/core/src/tool/executor/permission-flow.ts:144-158`）。每次权限请求结束都发 PermissionResolved；改写会终止旧请求并生成新决策，避免旧响应批准新输入（同文件 `256-352`、`367-373`）。项目持久授权与会话内存授权分开处理（同文件 `384-392`）。

**`/workflow` 特例**：`CreateWorkflow` 即使 yolo 也要求确认；会话级 Always allow 存在，但持久免确认不支持（`apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:420-441`）。headless 没有正常交互面，因此使用最小 broker，只放行 CreateWorkflow 的确认，其他工具仍委托 deny broker（`apps/zcode-cli/packages/cli/src/prompt-command.ts:245-255`）。

### 4.3 文件变更与 checkpoint

工具成功且发生文件变更时，Core 将 before/after 与 structured patch 写入 ArtifactStore，再发 CheckpointCreated（`apps/zcode-cli/packages/core/src/runtime/methods/tools.ts:174-205`、`208-273`）。副作用已经发生后的记录收尾不沿用 turn 的取消信号，避免 Stop 丢掉实际修改记录（同文件 `225-242`）。checkpoint 写入失败会把缺口标为 `checkpointMissing`，不把不完整回退伪装成完整成功（同文件 `274-288`）。

## 5. 变量级数据变换

### 5.1 普通对话

| 阶段          | 关键变量                              | 类型与变化                                                    | 边界/副作用                                                           | 证据                                                                           |
| ------------- | ------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 编辑器        | `submittedDraft`                      | Lexical 快照 → `text`、editorStateJson、草稿 scope            | 冻结目标，防止异步等待串会话                                          | `packages/ui/src/v4/ConversationComposer.tsx:1560-1618`                        |
| 协议解析      | `V4VisibleSlashCommand`               | `/goal` → objective；其他普通内容 → `{kind:"sendText", text}` | 有附件时不按特殊 slash 解析                                           | `packages/shared/src/zcode-protocol-v4/submission.ts:29-50`、`84-97`           |
| 命令信封      | `envelope`                            | `unknown` → 严格 `CommandEnvelope`；payload 按 type 二次校验  | CAS/row 命令必须带 revision/epoch                                     | `packages/shared/src/zcode-protocol-v4/command.ts:439-489`                     |
| Host 补全     | `envelope`                            | 增加可信 inputOrigin、宿主能力和浏览器环境                    | 清除客户端伪造的 capability                                           | `packages/services/src/zcode-agent/zcodeAgentService.ts:7206-7243`             |
| 输入门面      | `promptInput`                         | 字符串/结构化输入 → 规范正文 + 外部化附件                     | ArtifactStore 写入；自定义命令可展开为另一文本，displayInput 保留原文 | `apps/zcode-cli/packages/bootstrap/src/app/input-facade.ts:103-145`            |
| 准入          | `receipt`                             | 文本与固定 Selection → started/queued/rejected                | 分配 turnId/queryId/trace；可能产生持久队列项                         | `apps/zcode-cli/packages/core/src/runtime/methods/prompt-admission.ts:107-162` |
| Provider 请求 | `requestEntries` → `prepared.request` | RuntimeMessageEntry[] → 模型消息、工具 contract、cache 控制   | 记录 prompt 元数据与 ToolSearch 暴露                                  | `apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts:211-249`        |
| 流式步骤      | `result`                              | Provider deltas → assistant message/parts/tool calls          | 先建 assistant 锚点，再持久流式 part                                  | `apps/zcode-cli/packages/core/src/runtime/methods/turn-model-step.ts:174-240`  |
| 工具结算      | `resultById` → `results`              | 按 toolCallId 合并流式和本批结果，再按规范调用顺序排列        | 写 tool 终态、文件 checkpoint、事件                                   | `apps/zcode-cli/packages/core/src/runtime/methods/turn-tools.ts:265-299`       |
| UI 恢复       | wire → `ConversationTopicFrame`       | 分片组装、schema 校验，再通知 projection listeners            | runtime restart 清 barrier/decoder/旧代际                             | `packages/ui/src/v4/agentConversationTransport.ts:146-167`、`227-238`          |

序列化与数组处理的直接成本是随内容/条目线性增长；模型上下文构造还包含排序、诊断与估算，见 `ContextBuilder.build()` 的 section 聚合与统计（`apps/zcode-cli/packages/core/src/context/builder.ts:212-227`）。本次没有通过性能测试量化这些成本。

### 5.2 `/workflow` 的命令到运行数据

| 阶段     | 变量与转换                                                                        | 证据                                                                                                                 |
| -------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 原始命令 | `/workflow <args>` → `{name:"workflow", args}`                                    | `apps/zcode-cli/packages/bootstrap/src/builtin-prompt-command.ts:68-77`                                              |
| 内建正文 | `args` 替换 `$ARGUMENTS`；加入 dynamic-workflows skill 要求                       | `apps/zcode-cli/packages/bootstrap/src/builtin-workflow-command.ts:32-65`                                            |
| 工具输入 | inline/path/saved 经 `resolveInput` 归一为同一 `script`；并发和模型在确认前规范化 | `apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:384-414`                                          |
| 静态分析 | `script` → TypeScript `Program`、诊断、因果图与模型绑定                           | `apps/zcode-cli/packages/dynamic-workflow/src/compiler/compile.ts:95-132`；`create-workflow.ts:100-151`              |
| 运行提交 | `{scriptText,cwd,parentSessionId,toolCallId,args,phaseNames,trace}` → runId       | `apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:167-219`；`dynamic-workflow-run-submit.ts:80-105` |
| 降阶     | 作者 TypeScript → async 函数体 JavaScript + `__host` 调用 + siteIds               | `apps/zcode-cli/packages/dynamic-workflow/src/lowering/lower.ts:22-67`、`116-146`                                    |
| 沙箱     | `{lowered,args,run,maxOldSpaceSizeMb}` → 写入入口文件，经 NDJSON 通讯             | `apps/zcode-cli/packages/dynamic-workflow-runtime/src/harness.ts:272-315`                                            |
| ask      | `siteId` → 每站点 ordinal → actor FIFO 的 actorSeq → inputHash                    | `apps/zcode-cli/packages/dynamic-workflow/src/engine/scheduler.ts:127-181`                                           |
| 持久化   | `RunRecord`、`NodeRecord`、`RunEvent` → SQLite 行和 sequence                      | `apps/zcode-cli/packages/adapters/src/storage/session-store/repositories/dwf-journal.ts:86-138`                      |
| 终态     | 脚本 return → completed；取消 → stopped；脚本错误 → errored                       | `apps/zcode-cli/packages/dynamic-workflow/src/engine/engine-settlement.ts:22-72`                                     |

## 6. `/workflow` 的完整运行时序

```mermaid
sequenceDiagram
  participant U as 用户
  participant C as CLI / Composer
  participant B as Bootstrap InputFacade
  participant A as 主 Agent
  participant S as Skill 工具
  participant T as CreateWorkflow
  participant P as 权限 Broker / 用户
  participant R as DWF Run Service
  participant E as WorkflowEngine / Sandbox
  participant J as SQLite Journal
  U->>C: /workflow 设计并执行某任务
  C->>B: 原始命令，进入普通 prompt 通道
  B->>B: resolveZCodeBuiltinPromptCommandInvocation<br/>create-app.ts:1123-1130
  B->>B: activateDynamicWorkflowTools + 记录 feature<br/>create-app.ts:1131-1146
  B-->>A: 展开正文 + skills 前言<br/>builtin-workflow-command.ts:32-65
  A->>S: Skill(dynamic-workflows)
  S-->>A: 技能正文、baseDirectory、约束<br/>handlers/skill.ts:92-154
  A->>T: CreateWorkflow(script / path / saved)
  T->>T: schema + validate + resolveInput + PreToolUse<br/>call-runner.ts:320-385
  T->>T: analyzeScript + 写草稿 + 模型绑定检查<br/>create-workflow.ts:100-151
  alt 编译或绑定失败
    T-->>A: diagnostics + 未执行说明<br/>create-workflow.ts:134-151
    A-->>U: 修改脚本后可重试
  else 没有运行端口
    T-->>A: 编译成功但执行不可用<br/>create-workflow.ts:154-163
  else 可运行
    T->>P: prepareApproval + alwaysAsk<br/>create-workflow.ts:351-364、420-441
    P-->>U: 因果图、脚本与可调设置
    U-->>P: 拒绝 / 允许 / 修改设置
    alt 拒绝
      P-->>A: PermissionDenied 工具结果
    else 允许
      T->>R: port.submit(scriptText, args, cwd, trace)<br/>create-workflow.ts:167-219
      R->>R: mintRunId + compileOnce + 注册 controller<br/>dynamic-workflow-run-submit.ts:80-105、278-290
      R->>E: launchDynamicWorkflowRun → runWorkflowScript<br/>dynamic-workflow-run-launch.ts:165-216
      E->>J: 引擎创建 running run 与 journal<br/>engine.ts:267-295
      E->>E: 子进程 vm 执行 __host.*<br/>harness.ts:272-332
      E->>J: ask / actor / node / event / 终态
      R-->>T: backgroundTaskId = runId
      T-->>A: status=backgrounded，不轮询<br/>create-workflow.ts:221-246
      E-->>A: 终态通知触发后续总结
      A-->>U: 进度、结果或失败原因
    end
  end
```

注意三个容易误读的边界：

1. `/workflow` 自身不是 scheduler；它是带技能要求的提示词模板，模型必须显式调用 CreateWorkflow（`apps/zcode-cli/packages/bootstrap/src/builtin-workflow-command.ts:31-40`）。
2. 无效脚本不会弹“批准后执行”的窗口，直接返回诊断供模型修复（`apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:341-365`）。
3. 返回 `backgrounded` 不表示工作流已经完成。工具结果明确要求后续等通知而非轮询（同文件 `234-246`）。

## 7. 工作流引擎、并发与恢复

### 7.1 编译、沙箱与调用边界

编译器将作者正文包入 `async function __workflowScript__()`，用内置 facade 声明和 ES2022 标准库构造纯内存 TypeScript Program（`apps/zcode-cli/packages/dynamic-workflow/src/compiler/compile.ts:23-60`、`95-168`）。`process`、`require` 和 `fetch` 不在类型环境中；降阶把 facade 调用改为带稳定 site id 的 `__host.*`（`apps/zcode-cli/packages/dynamic-workflow/src/lowering/lower.ts:22-48`）。

父进程把 lowered 源码写入 `.zcode/workflow-runs` 的入口文件，避免 Windows 命令行长度限制；子进程通过 stdio NDJSON 与引擎通讯（`apps/zcode-cli/packages/dynamic-workflow-runtime/src/harness.ts:289-315`）。沙箱使用独立 `vm` realm，只通过字符串传递 host 请求与响应；动态 import 没有回调支持（`apps/zcode-cli/packages/dynamic-workflow-runtime/src/child-source.ts:14-37`）。

### 7.2 AskScheduler

每个 actor 采用 FIFO。`admitAsk` 先分配 `siteId + ordinal`，计算 inputHash 并查 journal：

- 已存在且 hash 不同：`failRun`，拒绝把新输入绑定到旧结果。
- `running` 历史记录：按 actorSeq 恢复次序并重新 live 派发。
- completed/failed 历史记录：短路返回已存结果，不再调用 driver。
- 新调用：等待已记录项排空，再决定 amend 导入命中或 live 执行。

以上分支见 `apps/zcode-cli/packages/dynamic-workflow/src/engine/scheduler.ts:127-181`。live 准入立即写 `running` 节点并入队，确保崩溃后有恢复依据（同文件 `190-240`）。

### 7.3 状态机与终态

```mermaid
stateDiagram-v2
  [*] --> Pending: 已登记或待启动
  Pending --> Running: 引擎建 run / resume
  Running --> Completed: 脚本正常 return<br/>engine-settlement.ts:22-33
  Running --> Stopped: user / model / provider / interrupted / superseded<br/>engine-settlement.ts:35-63
  Running --> Errored: 脚本或引擎 run 级错误<br/>engine-settlement.ts:65-72
  Stopped --> Running: resume 且校验通过<br/>dynamic-workflow-run-submit.ts:426-580
  Errored --> Running: 修订后形成新 run，而非原地 resume
  Completed --> [*]
  Stopped --> [*]: 本次生命周期结束，可再次 resume
  Errored --> [*]
```

`RunStatus` 枚举为 pending/running/completed/errored/stopped，停止原因另列（`apps/zcode-cli/packages/dynamic-workflow/src/engine/types.ts:503-516`）。三个终态都有 first-wins 门，并统一经 `finishRun` 更新 journal、发 run-settled、释放 driver（`apps/zcode-cli/packages/dynamic-workflow/src/engine/engine-settlement.ts:22-31`、`74-90`）。

### 7.4 Resume、Amend 与关闭

Resume 的拒绝顺序是 not_found → already_running → superseded → not_resumable → script_missing → compile_failed → script_mismatch（`apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-submit.ts:426-480`）。通过后先替换注册表的 AbortController/控制面，再 launch；args、caps、模型与脚本从 journal 恢复，不能由调用方临时换一套（同文件 `499-580`）。引擎构造时再次校验 scriptHash 并从 journal 恢复状态（`apps/zcode-cli/packages/dynamic-workflow/src/engine/engine.ts:296-328`）。

Amend 会预检前驱、为新 run 铸 ID、停止并等待前驱结算，再建立导入缓存并启动新 run（`apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-submit.ts:107-150`、`182-239`）。它不是改写旧 run 的脚本。

Run service 在关闭时先禁止新操作，abort 所有活 run，等待结算、actor drain 和清理（`apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-lifecycle.ts:170-210`）。结算监听在计数更新后发送，终态内存条目最多保留 32 个（同文件 `16-18`、`105-149`）。

## 8. 会话维护与用户历史操作

### 8.1 创建、恢复与冷会话

V4 `createSession` 先校验空 firstInput 和 worktree 条件，再通过宿主创建 deferred record；配置在 firstInput 之前应用（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-mgmt.ts:35-95`）。firstInput 使用与 sendText 相同的 prompt admission（同文件 `96-155`）。`session-mgmt.ts:22-33` 明确 draft 不进入 SQLite，首条发送时再提升为 immediate。

冷订阅由 `ColdSessionResumeCoordinator` 调用宿主的 `resumePersistedSession`，再返回持久消息供 gateway 继续 READY hydration（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/cold-session-resume.ts:59-133`）。不存在返回 `fault.subscribe.sessionNotFound`，中途失败返回 `fault.subscribe.resumeFailed` 并保留 cause；只读热会话的调用方收到 `proto.sessionNotResident`（同文件 `36-56`、`88-132`）。

TUI `/resume` 无参数时先打开会话选择；恢复完成后加载 transcript 并请求重置展示投影（`apps/zcode-cli/packages/cli/src/command-center/create.ts:346-381`）。`/new` 通过 `newApp` 创建新根会话，并重置 TUI projection（同文件 `306-331`）。

### 8.2 Compact

手动 `/compact` 建立 compact active turn，发 model-only TurnStarted，调用 `compactActiveConversation`，再写 TurnComplete、用量和重建投影（`apps/zcode-cli/packages/core/src/runtime/methods/compact.ts:40-139`）。V4 若已有 running/queued compact，返回 `compactOperationLock`；忙碌时把 compact 放入 FIFO，空闲时启动后台 compact（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/goal-compact.ts:45-67`、`90-146`）。失败或停止后若队列仍有内容，会关闭 auto-drain，防止后续输入越过维护屏障（同文件 `200-239`）。

自动 compact 在模型步骤前按投影后的历史、token、上下文限制与 rapid-refill 条件决定；必要时先执行 compact，再继续同一主循环（`apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts:163-201`；判定见 `compact.ts:179-235`）。

### 8.3 Rewind 与 Fork

`/rewind` 可以是 status、workspace checkpoint 恢复、message/cascade 或 fork 分支；不同动作共享 turn 的 TurnStarted、TurnComplete、错误与清理（`apps/zcode-cli/packages/core/src/runtime/methods/rewind.ts:36-108`、`111-182`）。无 checkpoint 时返回不可用原因，而非创建空恢复（同文件 `185-220`）。

Workspace fork 先读取父会话、消息、事件与目标之后的 checkpoints；只有目标之后存在文件变更时才需要 ArtifactStore 和 FileSystemPort（`apps/zcode-cli/packages/core/src/runtime/methods/workspace-fork.ts:83-171`）。它先读完所有 artifact 再产生文件副作用；同一文件选择目标后最早的 before 内容作为恢复来源（同文件 `173-197`）。恢复动作包括删除新建文件和原子写回原内容（同文件 `32-80`）。

V4 的行定向操作还要求 baseLogEpoch，由同源 resolver 校验目标；支持的操作集合在 `packages/shared/src/zcode-protocol-v4/command.ts:410-437`。

### 8.4 队列、停止、编辑与反馈

V4 命令全集还包括：stop/stopSubagent、sendQueuedNow、queue 项锁定/编辑/重排/删除、auto-drain、interaction 解决、模型与模式切换、工作流控制、会话重命名/删除、共享上下文丢弃等（`packages/shared/src/zcode-protocol-v4/command.ts:211-389`）。`resolveInteraction` 采用先到先得，重复/迟到决议可 noop；schema 支持选项、自由文本、accept/decline/cancel 与结构化 content（同文件 `317-349`）。

## 9. Goal、后台任务、定时与闲时任务

### 9.1 Goal 的持续执行

```mermaid
flowchart TD
  Input["/goal objective / resume"] --> Store["准备执行边界 + SessionStore 写入<br/>session-facade.ts:194-240"]
  Store --> Queue["continueActiveTargetLoop 入 Core FIFO<br/>target-continuation-loop.ts:16-47"]
  Queue --> Candidate{"目标仍 active?<br/>target.ts:128-145"}
  Candidate -->|否| Stop["结束续跑"]
  Candidate -->|是| Background{"有后台任务?<br/>target.ts:85-97"}
  Background -->|是| Wait["延后，等通知再续"]
  Background -->|否| Verify["验证目标是否完成<br/>target.ts:99-127"]
  Verify -->|完成| Stop
  Verify -->|验证失败且无 nextAction| Stop
  Verify -->|需继续| Turn["构造 model-only goal continuation turn<br/>target.ts:146-178"]
  Turn --> Queue
```

TUI 支持查询、pause、resume、clear、replace；已有 goal 时普通 set 需要选择替换（`apps/zcode-cli/packages/cli/src/command-center/handlers/goal.ts:30-87`）。Plan mode 记录 goal 但不自动续跑（同文件 `89-119`）；V4 对 Plan + Goal 直接返回互斥拒绝（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/goal-compact.ts:69-80`）。

### 9.2 后台任务通知

Core 的后台命令队列聚合 task notifications，避免每条通知都创建单独模型轮（`apps/zcode-cli/packages/core/src/runtime/methods/runtime-command-queue.ts:57-82`）。任务通知之后可再次进入目标续跑；续跑失败会记录 warning，不覆盖已完成的原始命令（同文件 `185-226`）。headless 会等待 Agent、Bash、workflow 及其通知回合稳定后再输出最后结果（`apps/zcode-cli/packages/cli/src/prompt-command.ts:353-381`）。

### 9.3 Cron 与 manual run

```mermaid
sequenceDiagram
  participant Timer as Scheduler tick
  participant DB as tasks-index SQLite
  participant Main as Desktop Main
  participant Host as Window Host
  participant Agent as CLI Runtime
  Timer->>DB: claimDue / claimManualRuns / offPeak claimDue<br/>scheduler/index.ts:87-106
  DB-->>Timer: 事务认领的到期项
  Timer->>Timer: misfire、一次性与 runId 裁决<br/>scheduler/index.ts:129-179
  Timer->>Main: cron/offpeak dispatch request
  Main->>Main: 选择可用本地 Host<br/>desktopCronScheduler.ts:107-131
  Main->>Host: CronRun / OffPeakRun<br/>desktopCronScheduler.ts:132-199
  Host->>Agent: 创建/复用会话并派发
  Agent-->>Host: 运行中及终态事件
  Host-->>Main: CronRunResult / OffPeakRunResult
  Main-->>Timer: dispatch result
  Timer->>DB: 成功、失败、退避、下一次时间
```

Scheduler 每 20 秒轮询，misfire 宽限 5 分钟；一次性任务错过窗口后终结，不顺延为周期任务（`packages/desktop/src/scheduler/index.ts:32-38`、`129-161`）。无可用 Host 时返回 transient，由 Scheduler 退避而不是把任务标为业务失败（`packages/desktop/src/main/desktopCronScheduler.ts:120-130`）。

`AutomationService.create` 对相对延迟、间隔和 cron 做领域校验，使用真实时钟生成 anchor/nextRunAt，再写 Repo（`packages/services/src/session/automationService.ts:79-175`）。这与模型工具直接提交绝对 cron 的路径共享规则，避免模型自行换算“几分钟后”。

### 9.4 Off-peak

闲时任务创建先取服务端 ticket，再持久化；client validation、ticket request、local persist 有不同错误分类（`packages/services/src/session/offPeakTaskService.ts:97-128`、`209-220`）。Scheduler 对 schedulable 任务认领并派发；退避中的任务释放认领，缺模型时也释放而不派发（`packages/desktop/src/scheduler/index.ts:237-276`）。票据释放失败进入 outbox 或后续同步，不直接改变业务终态（`packages/services/src/session/offPeakTaskService.ts:130-169`）。

## 10. 插件、命令与技能

### 10.1 安装、启停和发现

```mermaid
flowchart TD
  Manage["插件管理 UI / CLI"] --> Mutation["pluginMutation：插件存储锁<br/>bootstrap/plugins.ts:99-117"]
  Mutation --> Action{"安装 / 启停 / 卸载"}
  Action -->|安装| Install["物化市场 → 安装用户 inventory → 默认启用<br/>plugins.ts:731-890"]
  Action -->|启停| Toggle["重新发现插件 → 解析 selector → 更新配置<br/>plugins.ts:561-595"]
  Action -->|卸载| Uninstall["安装记录 → 清缓存/data/config/secrets；内置写 suppression<br/>plugins.ts:893-930"]
  Install --> Discover["resolveZCodePlugins<br/>plugins.ts:295-348"]
  Toggle --> Discover
  Uninstall --> Discover
  Discover --> Components["信任与 enabled 判定 → commands/skills/hooks/MCP<br/>adapters/plugins/index.ts:225-303"]
  Components --> Next["后续目录读取与新会话"]
```

普通 Marketplace 安装的 inventory 与默认启用都落在用户级配置，即使旧调用传 workspace scope 也不改变安装归属（`apps/zcode-cli/packages/bootstrap/src/plugins.ts:847-879`）。内置插件有单独的 suppression/restore 语义，不能把它误当普通下载缓存删除（同文件 `785-837`、`893-930`）。

发现时重复 plugin id 被忽略并产生诊断；待信任项目插件不展开 Hook、MCP、技能和命令；单个插件组件准备失败只移除该插件并留下诊断（`apps/zcode-cli/packages/adapters/src/plugins/index.ts:203-293`）。`/plugins` 的空参数展示面板，enable/disable 更新配置；uninstall 需要 `--force`，因为无状态 slash 命令不能做 y/N 确认（`apps/zcode-cli/packages/cli/src/command-center/handlers/plugins.ts:15-75`、`77-128`）。

### 10.2 用户与插件命令

根发现顺序是：额外 roots → 用户 home → 当前目录至 worktree 根的项目目录 → additionalDirectories → 插件 roots（`apps/zcode-cli/packages/adapters/src/commands/roots.ts:21-71`）。同级 `.zcode/commands` 先于 `.agents/commands`；同名先扫描者获胜，后续重复产生 warning（同文件 `107-117`；`adapters/src/commands/index.ts:61-88`）。

Markdown 命令名允许小写字母、数字、下划线、冒号和连字符，最长 64 字符；扫描最深 12 层，默认正文读取上限 100,000 字节（`apps/zcode-cli/packages/adapters/src/commands/index.ts:21-33`、`116-129`、`234-280`）。frontmatter 支持 allowed-tools、argument-hint、description、disable-noninteractive、model、skills；未知键产生诊断（同文件 `184-224`）。App 协议目录过滤 `disableNonInteractive` 和保留名（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/slash-commands.ts:40-50`）。

```mermaid
flowchart TD
  Slash["/name args"] --> Reserved{"内建/保留名?<br/>slash-command-surface.ts:16-31"}
  Reserved -->|是| Builtin["内建解析；禁用自定义覆盖"]
  Reserved -->|否| Load["NodeCustomCommandAdapter.loadCommand<br/>adapters/commands/index.ts:92-130"]
  Load -->|不存在| Missing["TUI/headless 显示 Unknown；普通协议文本可保留原文"]
  Load -->|成功| Shell["改写 !`...` 和 fenced ! 块<br/>contracts/commands/index.ts:150-216"]
  Shell --> Args["$ARGUMENTS / $1 位置参数替换<br/>contracts/commands/index.ts:237-259"]
  Args --> Prompt["添加来源与 Required skills 前言<br/>contracts/commands/index.ts:262-288"]
  Prompt --> Turn["正常 Agent turn"]
  Turn --> Skill["先调用 Skill 工具"]
  Turn --> Bash["shell 块仍由模型调用 Bash<br/>进入普通权限与审计链"]
```

Shell 块只在解析时改写，不在文件加载阶段执行；无法解析的插件/skill 变量会留下未执行说明（`apps/zcode-cli/packages/contracts/src/commands/index.ts:171-216`）。若正文没有参数占位符但用户给了参数，会追加 `User arguments`；位置参数支持引号与转义（同文件 `237-259`、`290-330`）。

### 10.3 Skill

技能根与命令根采用相同 home/project/additionalDirectories 层级，插件 roots 后追加（`apps/zcode-cli/packages/adapters/src/skills/roots.ts:21-71`）。`Skill` handler 调用 `skillPort.loadSkill`，再返回带 `<skill_content>` 和 base directory 的正文；`ZCODE_SKILL_DIR`/兼容变量在此展开（`apps/zcode-cli/packages/core/src/tool/handlers/skill.ts:92-154`、`218-220`）。找不到时重新发现目录并给出最相近名称（同文件 `167-203`）。

普通 skill 正文默认上限 100,000 字节，dynamic-workflows 为 200,000；工具输出预算也含外壳和提示（同文件 `28-39`、`79-90`）。在 on-demand 会话中，仅加载 dynamic-workflows 文本不会隐式激活十个工作流工具；主会话需使用 `/workflow` 激活，子会话报告能力限制（同文件 `48-77`；激活点见 `bootstrap/src/app/create-app.ts:1131-1146`）。

## 11. MCP、OAuth 与工具目录

### 11.1 会话内 MCP 生命周期

```mermaid
flowchart TD
  Start["mcpSession.start / initializeMcp"] --> Trust["首次读取 workspace trust admission<br/>runtime/methods/mcp.ts:98-111"]
  Trust --> Prepare["session.prepare：等待或后台连接<br/>mcp/runtime/session.ts:183-211"]
  Prepare --> View["读取 configuration + servers + tools<br/>session.ts:109-138"]
  View --> Filter["allow/deny + CUA authority 过滤<br/>runtime/methods/mcp.ts:112-141"]
  Filter --> Registry["替换 ToolRegistry 中的 MCP 快照<br/>mcp.ts:133-155"]
  Registry --> Model["Provider tools 列表"]
  Model --> Resolve["执行时 resolve + waitForServer<br/>session.ts:212-253"]
  Resolve -->|connected 且定义仍在| Call["调用 MCP tool → 普通工具权限"]
  Resolve -->|disabled / absent / failed| Unavailable["结构化不可用原因，模型应继续或请求授权"]
```

`classifyServer` 统一计算 disabled、not_configured、absent、pending、needs_auth、failed、connected（`apps/zcode-cli/packages/core/src/mcp/runtime/session.ts:25-63`）。同配置的连接换代可以在执行时继续，但配置变化、已断连或工具下线会拒绝调用（同文件 `226-253`）。TUI `/mcp` 支持 status/list/connect/disconnect，并对缺少能力和连接异常给出用户提示（`apps/zcode-cli/packages/cli/src/command-center/handlers/mcp.ts:7-83`）。

### 11.2 OAuth

MCP OAuth 默认事务 TTL 为 5 分钟，支持 leader/follower 共用授权事务；凭据代际变化时 follower 返回 already-authorized（`apps/zcode-cli/packages/adapters/src/mcp/oauth-interactive.ts:35-48`、`77-110`）。leader 创建随机 state 和临时 localhost callback listener，驱动 SDK discovery/authorization；授权完成后由普通 MCP 重连链路使用新凭据（同文件 `113-180`）。监听器失败返回 failed，不以端口复用绕过问题（同文件 `121-137`）。

官方 CUA 的 server 不能仅凭名称获得信任，还必须有受信 server 清单、stdio 类型、官方 plugin id 与进程私有 authority 同时匹配（`apps/zcode-cli/packages/core/src/runtime/methods/mcp.ts:64-89`）。

## 12. Browser、REPL、插件 UI 与分享

### 12.1 Browser Use

```mermaid
sequenceDiagram
  participant Agent as Agent / Browser tool
  participant Host as Window Host
  participant Main as Desktop Main
  participant Manager as BrowserGuestManager / Extension Bridge
  participant Web as Guest tab / Chrome tab
  Agent->>Host: BrowserCommand + session/turn/workspace
  Host->>Main: browser execute request
  Main->>Main: runBrowserCommandOnView<br/>main/index.ts:618-633
  alt Chrome extension browser id
    Main->>Manager: chromeExtensionBrowserBridge.execute<br/>main/index.ts:634-652
  else 内嵌浏览器
    Main->>Manager: browserGuestManager.execute<br/>main/index.ts:654-697
    Manager->>Web: CDP / 导航 / 输入 / 截图
    Web-->>Manager: 页面状态或操作结果
  end
  Manager-->>Agent: BrowserCommandResult
```

Main 同时更新浏览器操作指示，并防止 guest 切换后旧代际继续执行（`packages/desktop/src/main/index.ts:654-714`；guest generation 见 `browserGuestManager.ts:145-168`）。取消若发生在实际派发后，会报告 `sideEffect: uncertain`（同文件 `3140-3150`）。

### 12.2 Node REPL 与桌面插件沙箱

`node-repl-host` 对 `tools/call` 中的 `js` 校验参数，以 session key 串行执行，并组合 MCP abort、调用取消和 timeout（`apps/zcode-cli/packages/node-repl-host/src/server.ts:217-290`）。Browser/CUA 能力通过 broker 和调用账本定向提供，不默认向所有 MCP 进程暴露（同文件 `200-216`、`268-284`）。

插件 UI 使用 Main 安装的 sandbox scheme/preload/registry；桌面 `IPlatformService.pluginSandbox` 注入实现，Web/手机可以退回普通 MCP 工具卡片（`packages/desktop/src/main/index.ts:2630-2654`；`packages/shared/src/platform.ts:847-861`）。

### 12.3 分享、导入与导出

分享服务使用当前 attachment 的 connection scope，避免绕过 V4 信任边界（`packages/desktop/src/host/index.ts:2918-2930`）。其公开服务契约包含预览、发布与导入操作（`packages/services/src/conversation-share/conversationShare.ts:493-525`）；实现把公开投影、artifact 发现、完整性校验和网络客户端拆成独立模块（`packages/services/src/conversation-share/conversationShareService.ts:65-94`）。预检采用有界并发并固定错误排序，默认确认轮询间隔 5 秒、上限 120 秒（同文件 `96-107`、`113-146`）。这些是源码中的边界配置，本轮未调用分享服务。

## 13. 远程工作区与手机远控

### 13.1 角色与握手

`createZCodeAgentConnectionScope` 为每个 attachment 保存独立订阅、连接代际、路由与 flow 状态；普通客户端必须 hello/clientHello，受信 Host relay 只转发下游身份（`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:264-315`）。`hello` 把 desktop 映射为 continuous，把 Web/mobile 映射为 replayable，并声明各自能力（同文件 `222-254`）。

普通客户端不能通过声明 header 把 `/ws` 提升为 Host 角色；`/ws/host` 必须先消费一次性 capability（`packages/server/src/http.ts:369-403`）。stdio Server 则明确以 `desktop-continuous + trusted-host-relay` 暴露给桌面（`packages/server/src/stdio.ts:63-85`）。

### 13.2 手机配对、连接和恢复

```mermaid
flowchart TD
  Entry["WebRemoteControlEntry.start<br/>webRemoteControlEntry.ts:97-118"] --> OAuth{"OAuth callback?"}
  OAuth -->|是| Callback["回调处理"]
  OAuth -->|否| Auth{"已有账号 JWT?"}
  Auth -->|否| Login["登录页"]
  Auth -->|是| QR{"QR 参数有效且有 deviceSid?"}
  QR -->|无效| Failure["invalid-mobile-connection"]
  QR -->|无设备| Devices["拉取设备列表；必要时按最近 SID/MID 选择<br/>webRemoteControlEntry.ts:120-197"]
  QR -->|有设备| Connect["bootstrapExternalRelayWebRemoteControl<br/>web/main.tsx:843-891"]
  Devices --> Connect
  Connect --> Version["版本检查 + Relay transport + recovery"]
  Version --> Open["workspace-bridge-open：带 session/generation/recoveryId<br/>web/main.tsx:1443-1477"]
  Open --> Bridge["创建 ACK relay protocol + 服务 attachment<br/>web/main.tsx:1479-1521"]
  Bridge --> Root["复用共享 Root 与已有 Desktop Host<br/>web/main.tsx:1544-1609"]
  Root --> Frames["snapshot/replay + command ACK + resync"]
  Frames -->|代际变化或失败| Open
```

只有最近 SID 在线，或同 MID 恰好一个在线 SID 时才自动选择；多个候选留给用户（`packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:31-48`）。账号或 session revision 变化会使迟到的设备响应失效（同文件 `150-191`）。bridge 的 generation 与 abort controller 防止旧连接覆盖当前 Root（`packages/web/src/main.tsx:1443-1477`）。

手机 Root 的 `restoreSession=false`、`allowOpenWorkspace=false`，工作区切换由远控 bridge 提供（`packages/web/src/main.tsx:1544-1609`）。这使手机复用桌面已有 Host/runtime，而非启动第二个 Agent。

### 13.3 快照、增量与重同步

`ConversationTopicPublisher` 保留带 `logEpoch + seq` 的有界 delta log；同一 connection 重订阅会替换旧订阅，旧 subscriptionId 不再产帧（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/conversation-topic-publisher.ts:1-12`、`207-230`）。恢复时，若 base 在保留窗内可续传；越过 floor 或 buffer 超限则要求 snapshot/resync（同文件 `70-95`、`176-205`、`214-217`）。

浏览器端的回放通过 `synthesizeEventsFromMessages → mergeColdConversationEvents → ProductProjection` 完成，复用 CLI 的纯归约器（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/replay.ts:1-12`）。Runtime restart 时 UI 清掉 barrier、decoder 和 topic ownership，再重新订阅（`packages/ui/src/v4/agentConversationTransport.ts:227-238`）。

## 14. 更新、退出与错误收敛

### 14.1 更新

桌面启动后台初始化自动更新；构建为 production 且构建期开关启用时才启用，Preview 不进入正式更新 feed（`packages/desktop/src/main/index.ts:2811-2841`）。安装前复用 `prepareAppQuit`，Windows 额外清理占用打包资源的进程（同文件 `2818-2830`）。

### 14.2 退出

普通退出与更新安装共用严格关闭策略：9 秒等待上界、7.5 秒强制 kill 延迟（`packages/desktop/src/main/appShutdownPolicy.ts:14-24`）。窗口关闭根据平台、托盘可用性、活跃任务和确认器选择隐藏或退出（`packages/desktop/src/main/index.ts:2347-2378`）。Renderer 异常退会进入原生恢复对话框，正常 clean-exit 不弹（同文件 `2501-2515`）。

CLI 按角色处理退出；plugin-host 在 stdio server 存活时不会被误判为泄漏（`apps/zcode-cli/packages/cli/src/main.ts:99-121`）。headless 的 App、Browser Runtime、telemetry 和 Provider Registry 各自有清理边界（`apps/zcode-cli/packages/cli/src/prompt-command.ts:157-169`）。

### 14.3 错误传播矩阵

| 失败点                | 源码中的传播/恢复                         | 用户可见事实                        | 证据                                                                                               |
| --------------------- | ----------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| CLI 参数非法          | stderr + help 或 usage，退出码 1          | 不创建会话                          | `apps/zcode-cli/packages/cli/src/run.ts:369-405`、`731-735`                                        |
| 空 headless prompt    | 返回 1                                    | `--prompt requires non-empty text`  | `apps/zcode-cli/packages/cli/src/prompt-command.ts:88-91`                                          |
| 模型不在当前 Registry | 在 admission 前以 modelUnavailable 拒绝   | 保留原会话选择，等待用户重选        | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/prompt-turn.ts:61-69`、`170-207` |
| 同 session 输入冲突   | rejected/duplicate/stale/noop，不重复执行 | pending overlay 依权威 ACK 结算     | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts:182-293`                 |
| 工具 schema/权限失败  | 结构化 Tool result 回模型                 | 工具行离开 pending，可继续修正      | `apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:302-344`、`450-489`                 |
| MCP 连接/授权失败     | 状态分类与不可用原因；执行前重查          | 提示连接/重新授权，不假装工具已调用 | `apps/zcode-cli/packages/core/src/mcp/runtime/session.ts:45-81`、`212-253`                         |
| DWF 编译失败          | 不弹执行确认、不建 run                    | 返回诊断与未执行说明                | `apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:134-163`                        |
| DWF 沙箱启动失败      | 引擎写 stopped(interrupted)，可恢复       | run 不永久卡 running                | `apps/zcode-cli/packages/dynamic-workflow-runtime/src/harness.ts:289-330`                          |
| DWF 恢复脚本哈希不同  | 返回 script_mismatch，不启动              | 引导修订而非错配 journal            | `apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-submit.ts:467-480`                 |
| 冷会话不存在/恢复失败 | 结构化 subscribe error                    | UI 显示 reasonCode/错误             | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/cold-session-resume.ts:36-47`、`88-132`   |
| 远程订阅断档          | snapshot/resync，清旧代际                 | 不拼接不连续增量                    | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/conversation-topic-publisher.ts:176-217`  |
| Scheduler 无可用 Host | transient 失败并退避                      | 保留任务与后续执行机会              | `packages/desktop/src/main/desktopCronScheduler.ts:120-130`                                        |
| 插件组件失败          | 隔离该插件并记录 diagnostics              | 其他插件仍可加载                    | `apps/zcode-cli/packages/adapters/src/plugins/index.ts:225-293`                                    |
| 预装工具启动前退出    | 停止重拉、拒绝/放行等待请求               | 避免无限 fork 和悬挂                | `packages/desktop/src/preinstalled-tools/mainBridge.ts:97-114`                                     |

## 15. 生命周期与验证边界

本报告覆盖了启动、普通对话、内建与自定义命令、技能、工具权限、工作流、目标、后台通知、会话维护、MCP/OAuth、Browser/REPL、插件 UI、分享、远程工作区、手机恢复、更新与退出的主要路径。完整 CLI 命令逐项行为和 V4 操作全集见[工作流分析报告](03-workflow.md)；模块与进程归属见[架构报告](01-architecture.md)。

以下内容仍需针对相应环境做运行时验证：真实 Provider 的流式/重试行为、OAuth 浏览器往返、SSH/WSL/Docker 建连、手机休眠恢复、原生更新安装、Windows 原生工具链、第三方插件的代码执行和每个 UI 视觉分支。本次仅做静态分析，不将这些路径标记为“已测试”。
