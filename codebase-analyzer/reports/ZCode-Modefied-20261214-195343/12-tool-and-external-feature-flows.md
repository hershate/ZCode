# 12 · 工具与外部功能详卷：注册、执行、Bot、传输和服务数据面

## 0. 范围与阅读约定

本卷补齐前序报告尚未展开的五条链：工具从注册到模型结果、Bot 从第三方事件到任务与回复、Web/stdio 接入、SSH/WSL/Docker 后端、文件/Git/记忆/分享服务。V4 命令与 RPC 词表见 [07-protocol-specification.md](07-protocol-specification.md)，共享嵌套字段见 [10-protocol-data-dictionary.md](10-protocol-data-dictionary.md)，Source Supervisor 和进程换代见 [11-remote-process-control.md](11-remote-process-control.md)。

文中使用以下术语：

- **注册**：工具进入 `ToolRegistry`，可被内核按名字找到；不代表已发送给模型。
- **投影**：按 Provider 能力、工具搜索历史与配置生成一轮模型可见契约；不代表权限已获批。
- **准入**：本次具体调用通过输入校验、Hook 和权限检查，可以开始 handler。
- **接收/accepted**：输入进入任务运行时的命令账本或队列；不等于任务已完成。
- **外部消费确认**：Telegram offset、微信 buf 等外部游标已持久化；只有业务处理成功后才允许推进。

```mermaid
flowchart LR
  U["Desktop / TUI / Web / Mobile / Bot"] --> A["V4 command or typed service call"]
  A --> B["Host / Server attachment"]
  B --> C["CLI command owner / service owner"]
  C --> D{"Operation kind"}
  D -->|model turn| M["Provider stream"]
  D -->|tool call| T["Registry → admission → handler"]
  D -->|file/Git/memory| F["Scoped service → adapter / OS"]
  D -->|remote workspace| R["SSH / WSL / Docker backend"]
  D -->|share/Bot delivery| X["Authenticated external adapter"]
  M --> E["Session event + persisted projection"]
  T --> E
  F --> S["Typed result / structured error"]
  R --> S
  X --> S
  E --> O["Client snapshot / delta / Bot outbound"]
  S --> O
```

## 1. 工具注册与模型投影

### 1.1 Registry 的身份规则

`ToolRegistryImpl` 同时保存 `tools: Map<canonicalName, ToolEntry>` 与 `aliases: Map<alias, canonicalName>`。注册、覆盖和注销遵循以下规则：`apps/zcode-cli/packages/core/src/tool/registry.ts:30-101`

1. 真实 canonical 名优先于旧 alias；同名真实工具注册时删除遮蔽它的 alias。
2. 覆盖真实工具时，先删除所有指向旧 canonical 名的 alias，再写新 `ToolEntry`。
3. alias 等于自身 canonical 名、撞上已有真实工具、或指向另一个 alias 目标时，该 alias 被拒绝；已有身份保持不变。
4. 注销 alias 只删除 alias；注销 canonical 会同时删除指向它的全部 alias。
5. `get(name)` 先把 alias 解析成 canonical，再读工具；`list()` 只返回 canonical 名。
6. `toContracts()` 排除 `providerVisible=false`，携带名称、说明、能力、输入/输出 schema、只读/破坏性/并发属性、审批、超时和结果预算；`execute` 明确置为 `undefined`，执行能力不会作为模型契约发送。
7. `modelInstructions` 会拼接到 `description` 的 `Usage:` 段；这说明 Provider 契约不仅包含 JSON Schema，还包含模型使用规则。`apps/zcode-cli/packages/core/src/tool/registry.ts:104-138`

权限规则中的名字另经 `getToolRuleName` 归一化：去掉首个 `(` 起的规则参数，`LocalToolSearch→ToolSearch`、`web_search→WebSearch`，再匹配 allow/deny 集合。`apps/zcode-cli/packages/core/src/tool/tool-visibility.ts:3-41`

### 1.2 当前内建工具候选全集

`builtInTools` 数组当前含 **47 个非会话控制槽位**；展开其中的 `sessionControlTools` 后，候选词表再含 **12 个会话控制名称**。这是一份“可装配候选表”，不是任意一次会话的实际上线数量。`apps/zcode-cli/packages/core/src/tool/handlers/index.ts:89-166`

| 功能域                | canonical 名称                                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 发现与延迟调用        | `SearchPlugins`、`SuggestPluginInstall`、`ToolSearch`、`DeferredToolCall`                                                                                                                                |
| 文件、搜索与网络      | `Read`、`Write`、`Edit`、`Bash`、`Glob`、`Grep`、`WebFetch`、`WebSearch`                                                                                                                                 |
| 任务清单              | `TodoRead`、`TodoWrite`                                                                                                                                                                                  |
| 自动化与离峰          | `CronCreate`、`CronList`、`CronUpdate`、`CronDelete`、`CronPauseSelf`、`OffPeakCreate`、`OffPeakList`                                                                                                    |
| 计划与用户交互        | `EnterPlanMode`、`ExitPlanMode`、`AskUserQuestion`                                                                                                                                                       |
| 协作与后台任务        | `SendMessage`、`RespondToCoordinator`、`submit_result`、`escalate`、`TaskOutput`、`TaskStop`                                                                                                             |
| 话题与子 Agent        | `ReadTopicResource`、`Agent`、`Task`、`Skill`、`js`                                                                                                                                                      |
| 动态工作流            | `CreateWorkflow`、`AmendWorkflow`、`SaveWorkflow`、`EvalWorkflowSnippet`、`ListWorkflowRuns`、`GetWorkflowRun`、`ResumeWorkflowRun`、`ResolveWorkflowQuestion`、`FillWorkflowHole`、`ListSavedWorkflows` |
| 模型与 MCP            | `ListModels`、`WaitForMcpServers`                                                                                                                                                                        |
| 会话控制共有 8 项     | `ListSessions`、`ReadSession`、`CreateSession`、`ForkSession`、`SendToSession`、`WaitSessions`、`InterruptSession`、`RenameSession`                                                                      |
| App 会话控制额外 4 项 | `ListProjects`、`OpenSession`、`SetSessionArchived`、`SetSessionPinned`                                                                                                                                  |

证据：通用数组 `apps/zcode-cli/packages/core/src/tool/handlers/index.ts:89-166`；工作流、延迟调用、计划等常量 `apps/zcode-cli/packages/contracts/src/tools/create-workflow.ts:13`、`apps/zcode-cli/packages/contracts/src/tools/deferred-tool-call.ts:4`、`apps/zcode-cli/packages/contracts/src/tools/plan-mode.ts:10-11`；会话控制定义 `apps/zcode-cli/packages/core/src/tool/session-control/index.ts:80-166`、`apps/zcode-cli/packages/core/src/tool/session-control/index.ts:283-335`。

三个保留实现不进入当前默认数组：`Workflow` 和 `ReplyToChannel` 的数组项被注释，`ApplyPatch` 同样只有注释项。不能仅凭存在 handler 文件就宣称模型当前可调用它们。`apps/zcode-cli/packages/core/src/tool/handlers/index.ts:1`、`apps/zcode-cli/packages/core/src/tool/handlers/index.ts:83`、`apps/zcode-cli/packages/core/src/tool/handlers/index.ts:98`、`apps/zcode-cli/packages/core/src/tool/handlers/index.ts:127-128`

### 1.3 注册开关与过滤顺序

`registerBuiltInTools` 按数组顺序处理，并按以下条件减少或替换工具：`apps/zcode-cli/packages/core/src/tool/handlers/index.ts:243-360`

| 条件                                                                                          | 控制结果                                                                        |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `sessionControlKind`                                                                          | 缺省时全部会话控制工具不注册；`cli` 选择 8 项，`app` 选择同名 8 项加 App 4 项。 |
| `embeddedSearchEnabled=true`                                                                  | 不注册 `Glob`、`Grep`，由 Bash 的内嵌搜索分支承担对应搜索。                     |
| `allowedTools` / `disallowedTools`                                                            | 对 canonical 名做 allow/deny 过滤；deny 规则先归一化。                          |
| `includeAgent`                                                                                | 缺省排除 Agent/Task 子 Agent 分派工具。                                         |
| `includeSkill=false`                                                                          | 排除 `Skill`。                                                                  |
| `includeSendMessage`、`includeRespondToCoordinator`、`includeSubmitResult`、`includeEscalate` | 各通信/结果工具只有显式开启才注册。                                             |
| `includePluginDiscovery`                                                                      | 控制 `SearchPlugins`、`SuggestPluginInstall`。                                  |
| `includeAutomation`                                                                           | 控制五个 Cron 工具。                                                            |
| `includeOffPeak`                                                                              | 控制 `OffPeakCreate`、`OffPeakList`。                                           |
| `includeTopicResource`                                                                        | 控制 `ReadTopicResource`；注入端口后仍需执行时从当前会话验证资源授权。          |
| `includeDynamicWorkflow=false`                                                                | 下架十个动态工作流工具；缺省并不在该函数内关闭。                                |
| `ListModels` 消费者检查                                                                       | 动态工作流关闭且没有会话控制绑定时排除。                                        |
| `includeMcpServerWait`                                                                        | 控制 `WaitForMcpServers`。                                                      |
| `includeNodeRepl`                                                                             | 控制 `js`；`includeBrowserUse` 进一步决定该工具的 Browser Use 能力描述。        |

Bash、Agent、Task、EnterPlanMode、js 会在注册时生成与运行分支一致的 entry，避免“工具不存在，但描述仍引导模型调用”的漂移。`submit_result` 可由装配方注入更精确的返回 schema。`apps/zcode-cli/packages/core/src/tool/handlers/index.ts:363-402`

### 1.4 会话控制的跨层身份转换

会话控制是“模型工具”和“另一会话控制面”之间的受控适配器：

```mermaid
sequenceDiagram
  participant M as Model
  participant T as Session-control tool
  participant B as Trusted binding
  participant P as Session-control use case
  M->>T: tool variant input + toolCallId
  T->>B: requireBinding(kind, root session, runtimeScope)
  B-->>T: trusted context + signal + trace/turn/toolCallId
  T->>T: model schema parse; retryOf or toolCallId → requestId
  T->>P: finite method name + trusted context + parsed input
  P-->>T: typed result or SessionControlError
  T->>T: output schema parse
  T-->>M: operation / session result
```

关键约束：`runtimeScope=subagent`、binding kind 不匹配、rootSession 与当前 sessionId 不匹配都被拒绝。模型只看到 `.tool` 变体；`requestId` 由工具层从当前 `toolCallId` 或显式 `retryOf` 注入，不由模型自由生成。`apps/zcode-cli/packages/core/src/tool/session-control/index.ts:168-193`、`apps/zcode-cli/packages/core/src/tool/session-control/index.ts:20-49`

写工具在未决超时时把同一 requestId 和 `retryOf` 操作方式附到模型错误正文；取消目标工具调用不代表取消目标会话的执行。读工具不携带这类重试身份。`apps/zcode-cli/packages/core/src/tool/session-control/index.ts:35-49`、`apps/zcode-cli/packages/core/src/tool/session-control/index.ts:236-259`

## 2. 工具批次与单次执行的完整控制流

### 2.1 调度、并发和 turn stop

`ToolScheduler.schedule` 先把每次调用转成含 `toolCallId/toolName/dependencies/canRunParallel` 的 item，再做拓扑排序、依赖层分组和同组依赖检查。循环依赖以 `InvalidStateTransition` 抛出；默认组大小为 10。`apps/zcode-cli/packages/core/src/tool/scheduler.ts:48-83`、`apps/zcode-cli/packages/core/src/tool/scheduler.ts:105-151`

并行判定依次读取显式元数据：destructive 为真则串行；`concurrentSafe` 显式 true/false 优先；readOnly 可并行；否则只有 `sideEffectScope=none` 可并行。注册时的 `READ_ONLY_TOOLS` 是名字 fallback 集，不替代每个 entry 的安全声明。`apps/zcode-cli/packages/core/src/tool/scheduler.ts:85-103`、`apps/zcode-cli/packages/core/src/tool/scheduler.ts:233-245`

执行器按 `parallelGroups` 逐组等待。组内结果通过 `Promise.allSettled` 收口；普通工具失败不会自动取消后续组。只有某结果含 `turnControl.stopTurnAfterResult=true` 时，才为尚未执行的所有调用生成 `ToolCancelled`、发送错误事件并停止继续调度。`apps/zcode-cli/packages/core/src/tool/executor/batch-runner.ts:61-169`

```mermaid
flowchart TD
  S["ExecutableToolCall[] + dependsOn"] --> V["Topological sort + dependency levels"]
  V --> G["Parallel groups / bounded batches"]
  G --> B["emit batch_start"]
  B --> A["Promise.allSettled executeOne"]
  A --> R["append group results; emit batch_complete"]
  R --> Q{"Any stopTurnAfterResult?"}
  Q -->|no| N{"More groups?"}
  N -->|yes| B
  N -->|no| O["All results"]
  Q -->|yes| C["Remaining calls → ToolCancelled + ToolCallError"]
  C --> O
```

### 2.2 从模型 tool call 到 handler 的顺序

`executeToolCall` 和 `executeToolCallImpl` 的实际顺序如下；顺序本身就是权限与观测边界：`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:84-203`

1. **延迟入口解包**：`resolveDeferredToolCall` 将 LocalToolSearch 加载后的间接调用还原成目标调用；非法包装在执行前返回错误并发 `ToolCallError`。modelCallWrapper 的输入会被独立复制。
2. **初次 lookup**：空名直接视作找不到；其余名字经 alias 找 entry。随后按当前模型能力投影 entry。
3. **Trace**：继承 options、当前上下文或 session/turn 根上下文，派生含 `toolCallId/toolName` 的 child span。未注册工具在远端遥测中使用固定 `unknown` 名，避免模型自由文本扩大指标基数。
4. **未知工具早退**：产生 `ToolNotFound` 和 `<tool_use_error>`，补可用性说明；不执行 Hook、权限和 handler，但仍发错误事件以终止 UI 的输入流状态。
5. **执行实例保留**：`retainExecution(toolCallId)` 可返回 lifetime signal；它通过 `AbortSignal.any` 与父 signal 合并，旧 MCP/插件实例回收时可取消本次执行。
6. **live entry 再解析**：`resolveForExecution` 重新取得实时 descriptor/entry，并再次套用模型契约投影，避免使用审批等待期间已经变化的能力。
7. **首次输入处理**：检查 adapter 留下的 malformed JSON 标记，执行 runtime schema 与 JSON Schema 检查；随后运行工具自有 `validateInput` 和 `resolveInput`，把路径、shell、参数等转成真实执行输入。
8. **PreToolUse**：Hook 可 deny、阻止继续或提供 `updatedInput`；改写后再次规范化并校验。Hook/权限/handler 看到的是归一化后的同一执行事实。
9. **权限裁决**：guarded 模式冻结工作目录和权限输入快照；`resolveToolPermission` 返回 allow/deny、实际执行输入、等待时间与 input adjustments。
10. **开始事件**：只有权限允许后才发 `ToolCallStarted`，其中 capability flags 根据最终执行输入计算。此后才进入 handler 主执行段。
11. **构造执行上下文**：注入 abort、trace、emitEvent、文件系统、HTTP、浏览器、模型、会话、workflow、MCP 等待等端口；工作目录使用 guarded 快照或 session owner 的当前值。`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:495-647`

```mermaid
sequenceDiagram
  participant P as Provider tool call
  participant E as Tool executor
  participant H as Hooks
  participant A as Permission service
  participant T as Tool handler
  participant S as Event store / V4
  P->>E: name, input, toolCallId
  E->>E: deferred unwrap → lookup → live resolve
  E->>E: parse + schema + validateInput + resolveInput
  E->>H: PreToolUse(executionInput)
  H-->>E: deny / updatedInput / contexts
  E->>A: final normalized input + mode + cwd snapshot
  A-->>E: allowed + adjusted input
  E->>S: ToolCallStarted(capability flags)
  E->>T: handler(input, ToolExecutionContext)
  T-->>E: output or business failure
  E->>E: output validation → bounded serialization
  E->>H: PostToolUse or PostToolUseFailure
  E->>S: ToolCallResult / ToolCallError
  E-->>P: modelContent + display + terminal control
```

### 2.3 超时、取消与未决副作用

每次执行有独立 `AbortController` 和 `ToolDeadline`。deadline 只观察携带当前 `toolCallId` 的模型状态事件：`model_request_queued` 暂停、`model_request_admitted` 恢复；嵌套请求使用计数深度。Provider 自身退避不暂停计时。`apps/zcode-cli/packages/core/src/tool/executor/timeout.ts:19-100`

- timeout policy 可选无墙钟超时；否则取工具默认值、显式预算解析器或允许的调用覆盖值，再应用 maxMs 和 cleanup grace。`apps/zcode-cli/packages/core/src/tool/executor/timeout.ts:212-234`
- 超时先 abort handler 的执行 controller，再以 `ToolTimeout` 拒绝本次等待；父 signal 取消产生 `ToolCancelled`。
- “立即发送新输入”引起的抢占允许工具注册 `decide()`；返回 wait 时等待 handler 自然完成，例如前台 Agent 转后台。`apps/zcode-cli/packages/core/src/tool/executor/timeout.ts:102-198`
- `trackFileMutation` 把已提交文件 IO 放进 `pendingFileIO`，成功、失败和 finally 都会等待在途写入 settle；Promise 被拒绝不表示操作系统副作用被回滚。`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:537-576`、`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:817-905`
- 带 `describeUnsettledCall` 的工具在请求可能已被受理却收不到回执时补充对账身份，避免模型把不确定结果直接换成一个新副作用。`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:829-859`

### 2.4 输出从 handler 到模型与 UI 的分流

输出先接受 `runtimeOutputSchema.safeParse` 或 JSON Schema 校验；最多把 20 个错误放入结构化错误 context。校验失败不会作为普通成功结果送入模型。`apps/zcode-cli/packages/core/src/tool/executor/validation.ts:21-59`

`serializeOutput` 的决策树：`apps/zcode-cli/packages/core/src/tool/executor/result-serialization.ts:38-235`

1. 工具自己的 `formatModelContent` 或通用转换把 output 变成模型块；空输出转为“completed with no output”占位。
2. 计算 UTF-8 `originalBytes` 和 `maxModelBytes=min(maxModelBytes,maxInlineBytes)`；支持额外字符阈值。
3. 已按自身契约 bounded 的内容保持原文；`image_ref` 等引用走专门投影。
4. 超限且 strategy=artifact 时先尝试会话 artifact；成功则返回受控预览和路径，失败再走声明的降级。
5. 普通 truncate 使用 head/tail 方向、预算后缀和 artifactPath；记录 returnedBytes/truncated。
6. 官方 CUA 帧对 image 与 image_ref 做原子保护和最终 attestation，媒体真实字节计入 returnedBytes；结构非法时 fail closed。

Post Hook 依据模型错误语义选择 `PostToolUse` 或 `PostToolUseFailure`。Hook additional context 不混入工具原文，而作为结果后的附件；官方 CUA 凭据形态的文本会被过滤，并将 serialization 标为 truncated。最终 `ToolExecutionResult` 同时携带原始 output、UI display、模型 modelContent、serialization、性能、子 Agent/文件读取元数据和可选 turn control；`emitToolCallResult` 后由 background tracker 接管声明的后台任务。`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:649-816`

| 失败位置                                 | 结果与后续动作                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| deferred/lookup/初始 schema/工具语义校验 | 返回可恢复错误并写 ToolCallError；无 handler、无开始事件。                        |
| PreToolUse deny                          | 权限拒绝结果，可附 Hook context；Plan/Workflow 可附加专属 turn 控制。             |
| 权限 deny/timeout                        | 返回权限结果，不启动 handler；遥测区分 denied 与 permission failure。             |
| handler 返回业务失败                     | 转成统一异常控制流，再走输出失败 Hook 和 ToolCallError。                          |
| 输出校验/序列化/Post Hook 失败           | `failureStage` 区分 serialize/post_hook；保留已解析的 Skill/Subagent 元数据。     |
| 结果事件写入失败                         | 进入同一 catch；先等待文件 IO，再把事件失败告知调用链，不掩盖仍在执行的 sibling。 |

证据：`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:659-708`、`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:817-905`。

## 3. Tool Search 与 MCP 的动态投影

### 3.1 off / auto / native / local

`resolveToolSearchMode` 根据配置和模型能力决定模式。native 需要 Anthropic Messages 对应能力；local 需要工具调用能力；auto 只在 Provider 支持且默认开启时选 native，其他支持工具调用的模型选 local。`apps/zcode-cli/packages/core/src/tool/search/exposure.ts:28-45`

| 模式   | 模型看到的内容                                                              | 调用路径                             |
| ------ | --------------------------------------------------------------------------- | ------------------------------------ |
| off    | 当前范围内完整工具契约，无工具搜索公告                                      | 直接 canonical 调用                  |
| native | deferred 工具带 `deferLoading:true`；按历史引用和 Provider 发现结果提升     | Provider 原生搜索/引用，保留历史定义 |
| local  | 完整目录公告、`LocalToolSearch` 和 `DeferredToolCall`；已发现工具可直接出现 | 先搜索加载定义，再解包为目标调用     |

`shouldDefer=true` 或 MCP 工具可延迟，但 ToolSearch、DeferredToolCall、providerNative、alwaysLoad 不延迟。控制入口缺失或没有可延迟对象时，模式可降为 off。native 对常驻 MCP 的首次定义做冻结，对离开工具保留或撤销引用，避免 compact 后同一历史字节被重写。`apps/zcode-cli/packages/core/src/tool/search/exposure.ts:47-123`、`apps/zcode-cli/packages/core/src/tool/search/exposure.ts:126-262`

公告记录 `addedNames/removedNames/readdedNames`，以及 MCP pending/needsAuth/failed、撤销和恢复；生成器根据持久化 metadata 重建已公告集合，不重复累积公告。控制入口不可用时也不生成新公告。`apps/zcode-cli/packages/core/src/tool/search/exposure.ts:265-379`

### 3.2 MCP 从 descriptor 到真实调用

`registerMcpTools` 与实时搜索共用 `selectMcpTools`：新旧名称任一命中 deny 都拒绝，任一命中 allow 才接受。名称通常由 server/tool 命名空间生成；官方 CUA 只有 authority 已验证时才投影约定的模型名，原 descriptor 路由仍保留。`apps/zcode-cli/packages/core/src/mcp/index.ts:101-165`

- visibility 不含 model 的工具仍注册供 UI 调用，但不进入 Provider contracts。`readOnlyHint/destructiveHint/idempotentHint` 影响调度与风险；`catalogOnly=true` 或 `destructiveHint=true` 会把 `destructive` 标为真，非只读且未声明 idempotent 的工具不能进入并行组。`apps/zcode-cli/packages/core/src/mcp/index.ts:167-197`、`apps/zcode-cli/packages/core/src/mcp/index.ts:240-267`
- 每个 MCP entry 声明 `needsApproval=true` 和 `permission=mcp`，最终仍由统一权限策略决定 allow/ask/deny。普通 MCP 默认 100,000 inline bytes、50,000 model bytes；Host node_repl 和官方 CUA 有独立预算。`apps/zcode-cli/packages/core/src/mcp/index.ts:198-291`
- 执行时重新检查 catalog/target；`callTool` 传 serverName、toolName、arguments、完整 trace、runtimeScope、workspacePath/workspaceKey/workspaceIdentity、remoteSessionId、clientMode/deliveryKind、abort signal 和 timeout。`apps/zcode-cli/packages/core/src/mcp/index.ts:293-345`
- MCP progress 通知变成普通 `ToolCallProgress`；大图片在 handler 阶段先压缩/替换，官方 CUA 帧保留。调用期授权失败转换为稳定 unavailable 原因，用户取消不被改写。`apps/zcode-cli/packages/core/src/mcp/index.ts:346-367`、`apps/zcode-cli/packages/core/src/mcp/index.ts:423-447`
- live descriptor 若把 readOnly、concurrentSafe、destructive 或 provider visibility 收紧，本次不执行，要求在下一轮按新定义重新调用；不在旧并发组里用旧授权重试。`apps/zcode-cli/packages/core/src/mcp/index.ts:369-420`

## 4. Bot：第三方消息到同一任务运行时

### 4.1 Provider、适配器与运行形态

公共 Provider 枚举为 `telegram`、`webhook`、`feishu`、`lark`、`weixin`、`discord`、`wecom`。枚举表示配置与消息协议可表达这些来源，实际收消息生命周期按适配器分别接线。`packages/shared/src/bots.ts:27-38`

| 来源      | 入站机制                                                              | 成功确认点                                     | 主要恢复                                                    |
| --------- | --------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| Telegram  | 持跨 Host 锁的 getUpdates 长轮询                                      | 单条 update 业务成功后写 `update_id+1`         | 409 专项等待；其他失败 5 秒起步指数退避，最长 5 分钟。      |
| 微信      | 持锁长轮询并保留附件与 context token                                  | 本批消息全部成功后持久化 `get_updates_buf`     | 失败保留旧游标，记录错误并指数退避。                        |
| 飞书/Lark | 持锁 SDK WebSocket，payload 回调进入同一管线                          | `processProviderCallback.ok`；支持同步卡片响应 | SDK 终止/重连耗尽进入 catch，释放 client 与锁后由外层恢复。 |
| Webhook   | Hono `POST /api/bots/:provider[/:botId]`，当前只接受 provider=webhook | HTTP response 的 `result.ok/status`            | 业务失败可回 503，使上游保留重试机会。                      |

证据：`packages/services/src/bots/telegramChannelRuntime.ts:180-273`、`packages/services/src/bots/weixinChannelRuntime.ts:140-205`、`packages/services/src/bots/feishuChannelRuntime.ts:90-169`、`packages/server/src/http.ts:405-450`。

### 4.2 入站数据形态

`BotActor` 包含 provider、botId、providerUserId、chatType、可选 chatId/threadId/conversationThreadId/rootMessageId/providerMessageId/providerContextToken，以及 Provider 已核验的 `mentionedBot`。附件为 image/audio/video/file，支持 providerFileId、downloadUrl、dataBase64 或 localPath 等来源。`packages/shared/src/bots.ts:498-530`

`BotInboundMessage.commandText` 仅供命令/唤醒识别，原 `text` 与 `contentParts` 保留完整内容。`formatBotInputClientId` 生成 `bot:<botId>:<chatId>:<senderId>`，让 CLI 能识别 Bot 输入来源；这不是 workspace 身份。`packages/shared/src/bots.ts:480-495`、`packages/shared/src/bots.ts:591-594`

### 4.3 命令解析的 32 种结果全集

解析器先 trim；非 `/` 开头时是普通 `message`，但纯文本 `0` 是 `selection.cancel`。slash 名称转小写，参数区单独 trim。未知命令和缺少必要参数返回 `unknown`，不会默认为执行普通提示。`packages/services/src/bots/commandParser.ts:3-25`

| 输入                                                                   | 解析 type 与载荷                 | 分派结果                                                       |
| ---------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------- |
| `/leave`                                                               | `topic.leave`                    | 退出当前话题，保留再次提及后续接原任务的能力。                 |
| `/history [on\|off]`                                                   | `group.history {enabled?}`       | 读取/设置群历史开关；其他参数 unknown。                        |
| `/queue-cancel <commandId>`                                            | `queue.cancel {commandId}`       | 取消指定群输入。                                               |
| `/enable` / `/disable`                                                 | `group.enable` / `group.disable` | 群启用/停用与授权代次处理。                                    |
| `/bind <code>`                                                         | `bind {code}`                    | 私聊校验未过期绑定码，更新 bot 的绑定用户与允许范围。          |
| `/help` / `/帮助`                                                      | `help`                           | 返回帮助。                                                     |
| `/cancel`、`/取消`、纯 `0`                                             | `selection.cancel`               | 取消待选菜单；部分渠道的数字 0 可继续按普通消息处理。          |
| `/status` / `/状态`                                                    | `status`                         | 读取当前 workspace/task/model/mode 状态。                      |
| `/new`、`/clear`、`/新建`                                              | `new`                            | 在空闲且允许时创建 draft context；话题内提示另开话题。         |
| `/reconnect` / `/重连`                                                 | `reconnect`                      | 触发已有远端 workspace 重连。                                  |
| `/workspace`、`/project`、`/项目`                                      | `workspace.list`                 | 生成允许范围 workspace 选择。                                  |
| 上述命令加 `value`                                                     | `workspace.set {value}`          | 解析 pending 选项/名称/序号并绑定完整 workspace 身份。         |
| `/model` / `/模型`                                                     | `model.list`                     | 显示 Provider 或模型选择。                                     |
| `/model provider <value>`                                              | `model.provider.set {value}`     | 选择 Provider。                                                |
| `/model model <value>` 或 `/model <value>`                             | `model.set {value}`              | 选择模型。                                                     |
| `/mode` / `/模式`                                                      | `mode.list`                      | 显示模式选项。                                                 |
| `/mode <value>` / `/模式 <value>`                                      | `mode.set {value}`               | 应用草稿或会话模式。                                           |
| `/thoughtlevel`、`/thought_level`、`/thought-level`、`/think`、`/思考` | `thoughtLevel.list`              | 显示推理强度选项。                                             |
| 上述思考命令加 `value`                                                 | `thoughtLevel.set {value}`       | 设置推理强度。                                                 |
| `/task`                                                                | `task.list`                      | 最多列出 10 个可选历史任务；话题内返回状态。                   |
| `/task <value>`                                                        | `task.set {value}`               | 通过 pending/当前列表解析 taskId 和完整 workspace 身份后切换。 |
| `/reply` / `/回复`                                                     | `reply.list`                     | 显示回复粒度选项。                                             |
| `/reply <value>` / `/回复 <value>`                                     | `reply.set {value}`              | 持久化 Bot replyMode。                                         |
| `/stop` / `/停止`                                                      | `stop`                           | 停止当前执行/话题运行，清理运行标记与 typing。                 |
| `/permission <value>`                                                  | `permission.respond {value}`     | 将数字序号映射到缓存的权限选项。                               |
| `/elicitation <value>`、`/answer <value>`、`/回答 <value>`             | `elicitation.respond {value}`    | 回答当前 elicitation。                                         |
| `/elicitation`、`/answer` 加 `submit`、`done`、`完成` 或 `提交`        | `elicitation.submit`             | 提交多题答案；非微信的裸文本提交会被拒绝。                     |
| `/approve <requestId> <optionId>`                                      | `approve {requestId,optionId}`   | 按两个身份字段精确匹配 pending 权限选项。                      |
| `/deny <requestId>`                                                    | `deny {requestId}`               | 使用已保存 deny response 或标准 deny response。                |
| 其他 `/name ...`                                                       | `unknown {name,raw}`             | 返回 unknownCommand。                                          |
| 其他文本                                                               | `message {text}`                 | 进入授权、材料准备与任务输入链。                               |

解析证据：`packages/services/src/bots/commandParser.ts:26-117`；公共 union 与 SelectionPrompt action：`packages/shared/src/bots.ts:532-589`；完整 switch：`packages/services/src/bots/botsService.ts:8960-9907`。

### 4.4 回调鉴权、去重与串行化

`processProviderCallback` 的顺序为：shutdown/storage recovery 检查 → adapter 存在性 → 找 callback Bot → 飞书 token 预校验 → 附件/回调材料准备 → 同步回调响应或退群处理 → `parseCallback` → 每条消息再做 webhook secret/飞书 token 检查、displayName 补全、去重与业务分派。准备失败和鉴权失败在产生业务副作用前结束。`packages/services/src/bots/botsService.ts:3730-3854`、`packages/services/src/bots/botsService.ts:3863-3935`

内存投递键是 `[botId,provider,chatId或providerUserId,providerMessageId]`；没有 providerMessageId 时不能依赖此键去重。业务异常会释放短期去重记录，发送错误提示成功不等于业务消费成功，最终 `ok=false,status=503`。`packages/services/src/bots/botsService.ts:3110-3121`、`packages/services/src/bots/botsService.ts:3952-3995`、`packages/services/src/bots/botsService.ts:4120-4130`

`enqueueInboundProcessing` 按 actor context 串行普通输入；群控制请求进入独立 `:control` 队列，避免权限回复被附件下载或普通 admission 卡住。群内任务和卡片还检查 taskId、chatId/threadId、authorizationId；群主命令与群问答按 owner/initiator 与计划审批类型限制。最后统一校验 allowedCommands、allowedWorkspaces 和远端连接状态。`packages/services/src/bots/botsService.ts:3147-3175`、`packages/services/src/bots/botsService.ts:6324-6495`

`senderType=app` 的消息强制作为普通 `message`，其正文中的 `/stop`、`/approve` 等不进入控制 switch；这是防止机器人输出互相触发控制面的边界。`packages/services/src/bots/botsService.ts:8919-8954`

### 4.5 私聊 draft、首发、续发与事件回流

```mermaid
sequenceDiagram
  participant B as Bot user
  participant S as BotsService
  participant T as Scoped ZCodeTaskService
  participant C as CLI / Core owner
  participant P as Bot provider
  B->>S: text + attachments + actor identity
  S->>S: authorize → dedupe → prepare attachments/history
  alt draft or no activeTaskId
    S->>T: createTask(v4Create=true, modelSelection, workspace identity)
    S->>T: applyDraftConfigOptions(taskId, traceId)
    S->>S: persist activeTaskId; broadcast created/prompt_sent
  else existing task
    S->>T: resumeTask + read original/effective model selection
    S->>S: broadcast resumed/prompt_sent
  end
  S->>T: watchTaskStream before background prompt result settles
  S->>T: sendPrompt(taskId, traceId, content, attachments, bot clientId)
  T->>C: same V4 input admission and execution
  C-->>S: task stream / permission / elicitation / terminal state
  S->>P: send/update cards, replies, typing and delivery status
```

首次创建先解析有效模型选择，再建 V4 draft、应用配置、持久化 activeTaskId；初始配置失败会删除临时 task，然后抛出，避免留下无法继续的空任务。已有任务使用 Session 原模型选择及本次有效选择，不把 Bot 菜单默认值重新写成会话事实。`packages/services/src/bots/botsService.ts:7756-7986`

私聊 `traceId` 对无附件输入由投递键的 SHA-256 派生，使第三方重投得到 CLI `duplicate` ACK；有附件路径和缺失 providerMessageId 时保留每次生成的 trace 身份。收到 duplicate 后，只在权威任务已不 running/queued 时清理 typing、运行标记和展示状态，不能停止仍有效的原始执行。`packages/services/src/bots/botsService.ts:3123-3137`、`packages/services/src/bots/botsService.ts:7252-7268`

`sendPromptInBackground` 不等待整轮任务结束，Telegram 等轮询循环才能继续接收权限回调。发送失败清理运行状态、广播 error 并尝试向用户发送归一化错误；后台失败通知的发送失败不会再反向重复执行业务。`packages/services/src/bots/botsService.ts:7181-7249`

### 4.6 群话题的停止、合并与代次

群话题不是“每来一条就直接再发一次 prompt”：`receiveTopicMessage` 先查持久化 group.inputs，再合并内存中同一 providerMessageId；每个话题创建 `TopicContinuation`，读取当前 executionId、停止并等待旧 run、准备新批次，然后提交。`packages/services/src/bots/botsService.ts:7425-7483`

1. `generation` 标识当前话题代次；停用、退出或取消会递增 generation，使旧下载和旧停止回调失效。
2. 多条消息合并时以最后一条 actor/命令上下文为底，正文按 `显示名或用户ID: 原文` 拼接，附件 flatMap；历史材料单独转 topic attachment。
3. 提交后按最后一条 sourceCommandId 是否已有 accepted input 判定权威准入；失败或过期代次只更新相应 preparation/reaction，不改新代次。
4. `stopTopicRun` 以 workspace key+taskId+executionId 去重停止 Promise；如带 sourceCommandId，再持久化 stopped/newMessage 状态并广播。
5. 自动回复保护在持久化写锁内占用额度：连续 app 消息到 5 次后停止，真人消息把 consecutive 重置为 0；话题/提及条件和历史 messageId 同时参与判定。
6. 已接入话题中明确提及其他对象的普通消息可只更新 backgroundHistory checkpoint，不触发停止或 CLI admission。

证据：`packages/services/src/bots/botsService.ts:7270-7350`、`packages/services/src/bots/botsService.ts:7366-7422`、`packages/services/src/bots/botsService.ts:7483-7607`、`packages/services/src/bots/botsService.ts:7610-7776`、`packages/services/src/bots/botsService.ts:8893-8917`。

### 4.7 回复、权限和 Channel Reply 的提交边界

Bot 订阅先按 stream key 串行建立，并复用已有订阅。每次发送前重查 bot enabled、providerUserId、credentialRef、workspace scope、activeTaskId 或群 authorizationId；群输出附带 taskId/sourceCommandId/thread/rootMessageId 和稳定 deliveryId。飞书群长文本拆分后以 `sha256(deliveryId:index)` 得到各段投递身份，mention 只放第一段。`packages/services/src/bots/botsService.ts:4945-5067`、`packages/services/src/bots/botsService.ts:5075-5160`、`packages/services/src/bots/botsService.ts:2990-3028`

权限文本序号与按钮都映射到同一 `ZCodeTaskService.respondPermission`：

- `/permission N` 从 pendingPermissionOptions 取第 N 项，只有服务返回 submitted 后才写 handledAt；已 handled 或服务判定已处理时返回提示，不重复提交。`packages/services/src/bots/botsService.ts:9748-9807`
- `/approve requestId optionId` 必须精确匹配 requestId+optionId；`/deny requestId` 找已保存 deny 项或使用固定 deny response。二者同样以 submitted 为成功条件，然后广播 `permission_resolved`。`packages/services/src/bots/botsService.ts:9833-9894`
- 结构化 elicitation 优先走 `handleStructuredElicitationResponse`；普通回答与提交共用 pending 状态。第三方卡片 ACK、PATCH 更新与业务接受分开处理，卡片刷新失败不会把已接受回答变成可重复提交的新输入。`packages/services/src/bots/botsService.ts:8937-8942`、`packages/services/src/bots/botsService.ts:3996-4118`

`ReplyToChannel` 虽未进入默认工具数组，其 Host 服务链定义了更严格的授权与幂等边界：

1. schema 校验 request，按 taskId+完整 workspace key 找唯一 active group binding；校验 enabled、owner、authorizationId、topicActive。
2. 只从 accepted 且来源 appId/botId/provider/chat/thread/authorization 全匹配的 native inputs 选择锚点；指定 inputId 必须仍属于当前 task 且未 cancelled/discarded/stopped。
3. 幂等 ID 为 `sha256("channel-reply",botId,taskId,inputId,toolCallId)` 的 JSON 哈希，另计算 request parts 哈希；同 ID 不同请求是 idempotency conflict。
4. `mentionName` 只支持飞书/Lark。目录查询后重读 binding 和 scope，避免查询期间换绑沿用旧授权；候选只来自目录与已授权原生节点，最多展示 10 个。
5. 精确名唯一或总候选唯一才自动选择；其他情况返回 needs_clarification，reason 为 unavailable/selection_expired/ambiguous/not_found。
6. 最终文本必须有内容且不超过 2000 字符；发送记录含 requestHash、task/sourceCommandId、可信 replyToMessageId 和 pending 状态，再由既有 group delivery owner 执行。

证据：`packages/services/src/bots/channelReply.ts:27-105`、`packages/services/src/bots/channelReply.ts:120-224`、`packages/services/src/bots/channelMentionResolver.ts:15-100`。

### 4.8 跨 Host 锁与关闭

Bot 锁位于 App 配置目录的 `bots-runtime-locks/<namespace>/<sha256(lockKey)>.lock`。owner.json 含 pid/botId/nonce/createdAt；先在唯一 pending 目录完整写 owner 和 lease，再原子 rename。30 秒 lease、10 秒心跳；只有存活进程且 lease 未过期才直接判冲突。释放时再次匹配 pid/botId/nonce，避免删除新 owner 的锁。`packages/services/src/bots/channelRuntime.ts:118-168`、`packages/services/src/bots/channelRuntime.ts:179-267`

Host 关闭使用单一 `shutdownPromise`：先失效活动代次、取消上传、使 Bot topic input 失效，再 `Promise.allSettled` 回收 Telegram、微信和飞书 runtime；并发 disposeAllAndWait 复用同一 Promise。启动恢复只读取已有连接和状态，不为 Bot 新建远端 runtime。`packages/services/src/bots/botsService.ts:9933-10011`

## 5. Web、HTTP、WebSocket 与 stdio 接入

### 5.1 Web bootstrap 的地址与初始 workspace

浏览器按当前页面协议选择 `ws:` 或 `wss:`，host 使用 `window.location.host`。普通页面连接 `/ws`；有 `remote` query 时构造 `/ws/remote/<remoteId>`。无 remote 时还会请求 `/api/server-info`，取首个 workspace 的 path 和 workspaceIdentity 作为初始值；请求失败仍返回已计算的 wsUrl。`packages/web/src/main.tsx:448-482`

### 5.2 Hono HTTP/WS 路由全集

`createHttpServer` 注册以下路由；当配置 authToken 时，`/ws`、`/ws/...`、`/api/...` 都进入 token 保护。`packages/server/src/http.ts:344-367`

| 路由                              | 数据流与身份                                                                                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /api/server-info`            | 返回 server/workspace 与 capability 信息，供 Web 初始化。                                                   |
| `POST /api/rpc-host-capability`   | 在进程内签发短期 host capability。                                                                          |
| `GET /ws` + Upgrade               | 建立 Channel Server，固定 `web-remote-replayable`；旧 client-mode header 不能提升为 trusted host。          |
| `GET /ws/host` + Upgrade          | 先消费一次性 capability，再建立 `desktop-continuous` trusted-host Channel Server，可带 topicResourcePeers。 |
| `POST /api/bots/:provider`        | 只接受 webhook Provider，正文尝试 JSON 解析，否则包装为 payload；加入 rawBody 与可选 secret。               |
| `POST /api/bots/:provider/:botId` | 同上，另把路径 botId 加入回调 payload。                                                                     |
| `GET *`                           | 在配置 staticRoot 后提供静态文件或受控 SPA fallback。                                                       |

Lite token 可来自 `Authorization: Bearer`、`?token=` 或 `zcode_lite_token` Cookie；query 登录会设置 HttpOnly、SameSite=Lax Cookie。host capability 是 32 字节随机 base64url，默认 30 秒有效，只在内存保存；consume 无论成功、过期或重放都先删除。`packages/server/src/http.ts:245-265`、`packages/server/src/hostCapability.ts:4-52`

静态路径先 URL decode、拒绝 Windows 盘符形式，再 resolve 并检查 relative 不越界、不跨盘；目录尝试 index.html，只有非 API/WS 路径允许 SPA fallback。index 使用 no-cache，其余静态资源使用一年 immutable。`packages/server/src/http.ts:272-337`、`packages/server/src/http.ts:455-469`

### 5.3 stdio 握手与 RPC 切换

stdio entry 的 stdout 先发送一行 `zcode-hello`，含 version/platform/arch/pid；随后最多等 10 秒 hello-ack。ack 通过 schema 后，首个换行后的剩余字节用 `process.stdin.unshift` 放回流，再启动二进制 RPC，避免握手后的首帧丢失。`packages/server/src/entry-stdio.ts:47-60`、`packages/server/src/entry-stdio.ts:114-151`

RPC 阶段 stdout 专用于 SocketProtocol 二进制帧，日志走 stderr。stdin data 包成 VSBuffer，end/error 触发关闭；ChannelServer 暴露服务，Agent 连接 scope 使用 `desktop-continuous` 和 `trusted-host-relay`。关闭先摘 ChannelServer/ReverseClient listener，等待 scope 异步退订，再销毁 stdio socket；入口还要等待 ServiceCollection 的 Agent 等资源清理。`packages/server/src/stdio.ts:16-108`、`packages/server/src/entry-stdio.ts:70-111`

```mermaid
sequenceDiagram
  participant H as Desktop Host
  participant R as Remote stdio entry
  participant S as Service collection / Agent scope
  H->>R: spawn SSH/WSL/Docker process with pipes
  R-->>H: NDJSON zcode-hello(version,platform,arch,pid)
  H->>R: NDJSON hello-ack(clientId,version)
  R->>R: validate ack; unshift bytes after first newline
  R->>S: create services and connection scope
  H<<->>R: binary SocketProtocol Channel RPC on stdin/stdout
  H->>R: EOF or shutdown
  R->>S: stop RPC → await scope disposal → await services
  R-->>H: process exit after owned resources settle
```

### 5.4 Source Server 的 workspace identity 转换

Source Server 内部 CLI 使用 canonical storage identity，对外业务协议使用 stable identity。`SourceServerWorkspaceIdentityChannelServer` 包装普通业务 channel，在 call 的 args 和 result、listen 的订阅参数和事件值之间双向映射；`SourceServerWorkspace` 自身保留真实 canonical 值供诊断。`packages/services/src/source-server-workspace/sourceServerWorkspaceIdentityChannelServer.ts:164-180`、`packages/services/src/source-server-workspace/sourceServerWorkspaceIdentityChannelServer.ts:230-256`

映射只递归 plain object 和数组，保留 Uint8Array、ArrayBuffer、Date 等运行时对象。字符串除了精确查表，还识别 sessions-index 和 workspace-config topic grammar，避免对任意正文做替换。`packages/services/src/source-server-workspace/sourceServerWorkspaceIdentityChannelServer.ts:32-74`

动态 topic 物理分片先用受控 assembler 重组 logical frame，再映射 topic/内容，按对外 envelope 重新分片。缺失/非法分片产生 typed fault 以触发 resync；映射后的编码失败只让当前 topic 出错，不直接把异常冒泡成整个 stdio 的 protocol parse error。`packages/services/src/source-server-workspace/sourceServerWorkspaceIdentityChannelServer.ts:76-162`、`packages/services/src/source-server-workspace/sourceServerWorkspaceIdentityChannelServer.ts:182-227`

```mermaid
flowchart LR
  A["External stable workspaceIdentity"] --> B["mapIncoming args/subscription"]
  B --> C["Inner service / CLI canonical storage key"]
  C --> D["Canonical topic fragment stream"]
  D --> E["Bounded logical-frame reassembly"]
  E --> F["mapOutgoing stable identity"]
  F --> G["Re-encode + measure envelope"]
  G --> H["External complete/fragment or typed resync fault"]
```

## 6. SSH / WSL / Docker 后端的真实传输

### 6.1 统一接口与 target 选择

`createRemoteBackend` 对 `ssh/wsl/docker` 动态加载对应实现；`server` 表示已有 Server，没有部署 backend，直接报错。SSH 私钥路径若存在则由本机 backend factory 异步读取为私钥字节，连接配置同时保留必要的路径与 passphrase 元数据。`packages/server/src/remote/create-backend.ts:6-36`

统一 `IRemoteBackend` 提供 detect/upload/exec/exists/readFile/dispose，可选 runtime proxy 解析、等待自有子进程回收、底层断连事件和 exec 失败诊断。`StdioStream` 暴露 stdin/stdout/stderr 和只触发一次的 onClose(exitCode)；上传进度为 uploadedBytes/totalBytes，可带 AbortSignal。`packages/server/src/remote/backend.ts:3-55`

| 后端   | 命令执行                                      | 文件上传                                          | 路径/身份解析                              | 断连与回收                                                     |
| ------ | --------------------------------------------- | ------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------- |
| SSH    | ssh2 exec，统一进入 `/bin/sh`                 | SFTP 优先，特定 session/write 失败回退 exec `cat` | `$HOME` 缓存；POSIX 引号；ssh2 认证配置    | error/close/end 归一化为单次断连；dispose 使在途连接立即失败。 |
| WSL    | `wsl.exe --exec bash -lc <command>`           | 无进度/取消时 UNC copy 优先；否则流式 stdin `cat` | distro 列表+无 profile 身份哨兵+HOME       | 只结束本 backend 创建的 wsl.exe；不终止整个 distro。           |
| Docker | `docker exec -i <container> sh -lc <command>` | 先 mkdir，再由容器当前用户 stdin `cat`            | container 名/完整 ID/前缀；需要时探测 HOME | 没有常驻连接；exec 失败后重新探测 daemon。                     |

### 6.2 SSH 的顺序与异常

`ensureConnected` 在 ready 时设置 connected，在 connect error 时归一化认证错误；dispose 后拒绝新连接，并通过独立 `failPendingConnect` 结束尚未 ready 的 Promise，避免旧 continuation 在新生命周期复活。`packages/server/src/remote/ssh-backend.ts:191-253`

detect 在一个 POSIX channel 中读取 uname platform/arch 与 kernel ostype。exec 包装 `/bin/sh`，exit 和 close 共享一次性退出码结算；execSimple 等 close 再汇总 stdout，避免先收 exit 时丢失迟到的数据。`packages/server/src/remote/ssh-backend.ts:255-280`、`packages/server/src/remote/ssh-backend.ts:326-368`、`packages/server/src/remote/ssh-backend.ts:417-460`

上传先解析 home 相对路径、创建父目录，再启动 SFTP；只有 `sftp-session` 和 `sftp-write` 标记回退 exec，channel 提前关闭、本地读失败和 abort 不进入该回退。回退在同一 SSH shell 视图执行 `mkdir -p && cat > target`，当前 backend 记住 exec-only。`packages/server/src/remote/ssh-backend.ts:283-323`、`packages/server/src/remote/ssh-backend.ts:471-603`

SSH 还支持受端口范围校验的 `forwardOut` 到远端 loopback。非零 exec 后可额外诊断原生 Windows OpenSSH 默认 shell；确认 Windows_NT 时返回明确的 unsupported platform 错误。`packages/server/src/remote/ssh-backend.ts:370-415`

### 6.3 WSL 的顺序与异常

WSL 只允许 Windows Host。distro/user 身份通过 `wsl.exe --exec bash --noprofile --norc -c ...` 获取，以哨兵分隔 profile 噪声；$WSL_DISTRO_NAME、id -un、$HOME 形成 ResolvedWSLInfo，失败 Promise 不缓存。`packages/server/src/remote/wsl-backend.ts:51-108`、`packages/server/src/remote/wsl-backend.ts:529-597`

`buildWslArgs` 使用 `--exec` 保持 argv 字节边界，再显式 `bash -lc` 取得登录环境；输出可按 UTF-16LE 或 UTF-8 解码并去除 NUL/BOM/CR。UNC 候选为 `\\wsl.localhost\<distro>` 和 `\\wsl$<distro>`，不可用才回退 stdin 写入；要求进度或取消时直接走可观测的 exec 上传。`packages/server/src/remote/wsl-backend.ts:69-142`、`packages/server/src/remote/wsl-backend.ts:222-347`

loopback 代理解析先探测 WSL 内原地址；只有不可用才解析 Host gateway 并再探测，失败保留规范化原值。disposeAndWait 只跟踪 ownedChildren，先关闭 stdin，默认 300ms 宽限后 kill，再最多等 250ms；不终止共享 distro。`packages/server/src/remote/wsl-backend.ts:188-219`、`packages/server/src/remote/wsl-backend.ts:447-527`

### 6.4 Docker 的顺序与异常

Docker 的纯 exec 使用用户 container ref，不预先叠加 daemon/list 命令；直接 exec argv 会拒绝选项形态和非法容器引用。只有 detect、路径解析或显式诊断需要 ensureAvailable/resolveInfo。`packages/server/src/remote/docker-backend.ts:43-49`、`packages/server/src/remote/docker-backend.ts:177-231`

daemon 可用性 Promise 在 backend 生命周期内缓存，失败清空；exec 失败后诊断会主动丢弃旧成功缓存。路径相关操作解析 container 名/ID/前缀，要求 state=running，再读 HOME。上传由容器当前用户写文件，stderr 仅保留最后 2048 字符用于错误摘要；取消关闭本地流与 stdin。`packages/server/src/remote/docker-backend.ts:84-175`、`packages/server/src/remote/docker-backend.ts:269-341`

## 7. 文件、Git 与记忆服务的数据流

### 7.1 文件读取的边界与 wire 形态

`IFileService` 提供目录/stat/存在性/路径解析、workspace 创建、文本/媒体/二进制读取、文件索引分块、`.zcodeignore` 编辑和设计源码写回。Renderer 经服务代理使用这些能力，实际 fs 操作位于 Host 或远端 Source Server 的同一服务实现。`packages/services/src/file/file.ts:21-93`

| 方法                             | 输入 → 输出                                                              | 上限/边界                                                                         |
| -------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `readTextFile`                   | path/offset/length → content、bytesRead、totalBytes、truncated、isBinary | 默认 128 KiB，最大 512 KiB；EOF 返回空；疑似二进制 content 为空但仍报告读取字节。 |
| `readFileRange`                  | path/offset/length → 顶层 `Uint8Array`                                   | 默认 256 KiB，最大 1 MiB；顶层二进制走 RPC 原始字节通道。                         |
| `readMediaPreview`               | path/maxBytes → mediaType、dataBase64、totalBytes                        | 默认 4 MiB、最大 8 MiB；超限拒绝整文件预览。                                      |
| `readBinaryPreview`              | path/maxBytes → dataBase64、totalBytes                                   | 默认/最大均 25 MiB，用于 Office ZIP/OLE 完整解析。                                |
| `searchWorkspaceFiles`           | rootPath/workspaceIdentity/query/limit/refresh → 有界候选                | Host 建索引并只返回匹配项，不下传完整索引。                                       |
| `listWorkspaceFilesLength/Range` | rootPath、offset、length → number 或裸 string                            | 列式索引分块，利用 RPC Int/String 快速路径。                                      |
| `writeDesignSourceFile`          | path/expectedContent/content → `{written}`                               | 按文件串行比较再写；内容已变化返回 false。                                        |

常量与文本/二进制判断：`packages/services/src/file/fileService.ts:32-104`；读取实现：`packages/services/src/file/fileService.ts:552-662`；索引和写回：`packages/services/src/file/fileService.ts:664-734`。

### 7.2 Git 的快照与副作用

`createGitService` 默认使用 `GitCliRepo`。查询分支、提交图、diff、changes 都委托 repo；workspace 可以是 monorepo 子目录，service 按 sourceId 将一份 status 切成 staged/unstaged 变化，避免 UI 发多个 RPC 重复跑 git status。`packages/services/src/git/gitService.ts:200-274`、`packages/services/src/git/gitService.ts:343-392`

生成提交说明时先按当前 Session 文件范围筛选 staged/unstaged 文件，没有文件则报错；各 diff 使用 allSettled，只有成功且含 patch/summary 的项进入生成器，并传 workspaceIdentity、locale、branchName、files 和可选 conversationContext。commit 返回 commitHash 和提交后的 status summary；stage/unstage/discard/push 则直接表现为 Git 副作用。`packages/services/src/git/gitService.ts:276-337`

`refresh` 并行读取 status、可选 identity 和可选 branch comparison。分支比较失败被收进同一快照的 `branchComparisonError`；status 失败仍使整体失败。`packages/services/src/git/gitService.ts:339-392`

### 7.3 用户记忆与项目记忆

当前用户 Memory 固定读写用户目录 `.claude/memory/MEMORY.md`，`workspacePath/agentId` 不改变这个文件名；读取失败/不存在返回 `memory:null`，保存创建目录，清空写入空字符串。这是当前源码中的兼容数据位置，不是 V4 会话数据库。`packages/services/src/memory/memoryService.ts:136-228`

项目记忆 list 只接收普通目录和普通文件，跳过符号链接、非白名单文件及扫描中消失的对象，返回 workspace/file summary 和 mtime。读取时校验 workspaceId/fileName 为单段路径、文件扩展/名称白名单、精确大小写和 containment，并在稳定句柄读取期间重复验证，降低扫描后替换造成的路径漂移。`packages/services/src/memory/memoryService.ts:240-371`

## 8. 分享 HTTP 协议与发布事务

### 8.1 客户端端点全集

`ConversationShareHttpClient` 使用注入的 `baseUrl/apiClient/tokenProvider`，下表路径拼接在 baseUrl 之后。它是外部分享服务的客户端；本仓库的本地 Hono `/api/...` 不是这些 `/shares/...` 端点的同义实现。`packages/services/src/conversation-share/conversationShareHttpClient.ts:224-254`

| 方法与路径                                 | 鉴权     | 请求与响应处理                                                                      |
| ------------------------------------------ | -------- | ----------------------------------------------------------------------------------- |
| `GET /shares/capabilities`                 | required | 校验 wire capabilities，收窄本端支持的 artifact/access mode，并记录被丢弃的未知值。 |
| `POST /shares/preparations`                | required | schema 校验 preparation request，返回 preparation。                                 |
| `POST /shares/preparations/{id}/artifacts` | required | multipart 字段 `descriptor` 和 `file`；按文件大小延长超时。                         |
| `POST /shares/preparations/{id}/confirm`   | required | 校验 confirm request；默认单请求超时 120 秒。                                       |
| `GET /shares/{shareCode}/preview`          | optional | 校验 schema_version，逐行解码，统计不可渲染行。                                     |
| `POST /shares/{shareCode}/continuation`    | optional | 校验 continuation 请求/响应、版本和原始行/块/artifact 完整性，再解码展示行。        |
| `GET /shares/mine?limit=...&cursor=...`    | required | 使用固定管理页大小，原样传递分页 cursor。                                           |
| `POST /shares/mine/{shareId}/revoke`       | required | 校验 managed item。                                                                 |
| `POST /shares/mine/{shareId}/restore`      | required | 校验 managed item。                                                                 |
| `DELETE /shares/mine/{shareId}`            | required | 成功 data 可为 null，只校验成功信封。                                               |

逐端点证据：`packages/services/src/conversation-share/conversationShareHttpClient.ts:256-449`。

### 8.2 请求、超时、响应和错误的共同路径

```mermaid
sequenceDiagram
  participant U as Share UI / Service
  participant C as ConversationShareHttpClient
  participant A as ApiClient
  participant S as Share backend
  U->>C: typed request / shareCode / artifact Blob
  C->>C: local schema parse + token policy + request id
  C->>A: request(url, headers, body, timeoutMs)
  A->>S: HTTP request with optional Bearer token
  S-->>A: status + response request id + body
  A-->>C: Response
  alt non-2xx
    C->>C: parse error envelope or classify HTTP gateway error
    C-->>U: ConversationShareClientError(kind,status,code,ids,retryAfterMs)
  else 2xx
    C->>C: JSON parse + success envelope + endpoint data schema
    C-->>U: typed data or invalid_contract
  end
```

普通默认超时 30 秒，confirm 120 秒；上传超时为 `max(floor,30s+ceil(bytes/(128KiB/s))*1s)`。该时间预算是客户端等待策略，不是上游服务处理时长承诺。`packages/services/src/conversation-share/conversationShareHttpClient.ts:201-217`

`requestData` 对 required 且没有 token 的请求在发网前抛 `authentication_required`；有 token 时写 Bearer Authorization，并保留 client request id。网络异常和响应正文中断都归为 network；非 2xx 优先解析业务错误信封，保留数字 code/msg/logid 和限流 retry 信息，HTML/纯文本网关响应按 HTTP 分类。`packages/services/src/conversation-share/conversationShareHttpClient.ts:459-594`

2xx 也必须通过对应 success envelope 和 data schema，否则为 invalid_contract。continuation 的完整性基于服务端原始 rows/content_blocks/artifacts 校验，避免新增 optional 字段改变旧客户端哈希；新版本号产生 unsupported_schema_version，未知行降级并记录 dropped 数量。`packages/services/src/conversation-share/conversationShareHttpClient.ts:328-409`、`packages/services/src/conversation-share/conversationShareHttpClient.ts:596-652`

## 9. 全链错误、状态与所有权对照

| 层              | 持有的关键身份/状态                       | 成功提交点                          | 失败或重试的权威边界                                                 |
| --------------- | ----------------------------------------- | ----------------------------------- | -------------------------------------------------------------------- |
| Tool Registry   | canonical→entry、alias→canonical          | register 完成                       | 冲突 alias 拒绝；canonical 不被 alias 静默遮蔽。                     |
| Tool Scheduler  | 本批依赖和 parallelGroups                 | 每组 allSettled 且发 batch_complete | 普通失败继续；显式 turn stop 给剩余调用补取消结果。                  |
| Tool Executor   | toolCallId、trace、deadline、pending IO   | 输出校验/序列化、结果事件完成       | 已发生副作用不假设回滚；未决写工具附对账身份。                       |
| Session Control | trusted root binding、requestId           | 目标用例返回 accepted/operation     | accepted 不等于 completed；retryOf 对账，不另起新写操作。            |
| Bot 私聊        | actor context、activeTaskId、稳定 traceId | CLI sendPrompt ACK + 后续任务事件   | duplicate 不新建轮次；运行中不误清原执行状态。                       |
| Bot 话题        | generation、executionId、group inputs     | sourceCommandId 对应 accepted input | 旧 generation 的下载/停止/回复不能修改新代次。                       |
| Bot 外部消费    | Telegram offset、微信 buf、runtime lock   | 业务 ok 后持久化游标                | 错误提示发送成功不等于业务成功；失败保留旧游标。                     |
| Bot 权限        | requestId/optionId、pendingInteraction    | respondPermission submitted         | submitted 前不写文本序号的 handledAt；过期不回退到另一请求。         |
| Host capability | 内存 ticket 与 expiresAt                  | 首次且 TTL 内 consume               | 重放/过期即失效；旧 mode header 不提升身份。                         |
| Source identity | stable↔canonical、topic assembler         | 完整 logical frame 映射并重新编码   | 分片/映射错误形成 typed fault 和 resync，不透传未映射 canonical 帧。 |
| 文件设计写回    | path 锁、expectedContent                  | compare-and-write 同一串行段        | 内容变化 written=false；其他写入者由内容比较兜底。                   |
| 分享            | preparationId/shareId/clientRequestId     | 各端点 2xx 且 schema 通过           | confirm 后 HTTP 失败不能凭空推断未创建；以分享管理/查询结果核对。    |

最后一行的“先查询核对”来自该客户端提供的 `listManagedShares` 和 confirm 错误分类能力；具体发布工作流如何轮询/重试见 [09-feature-flows.md](09-feature-flows.md)。本卷不把 HTTP 超时写成服务端已提交或已回滚的证明。

## 10. 本卷证据边界

- 工具 59 个候选名来自当前内建数组及 session-control 静态定义；MCP、插件和 Provider 原生工具会动态增加运行时可注册项，因此不把 59 写成所有可能工具的总量。
- Bot 的 32 种结果覆盖当前 `parseBotCommand` 与总 switch；第三方 Provider 的私密网络协议、平台限流和实际账号行为不由静态源码证明。`botsService.ts` 共 10,012 行，本卷深读回调、准入、任务、流订阅、权限、回复与关闭主链，未把每条文案和每个适配器分支逐行转录。
- SSH/WSL/Docker 章节覆盖 backend 的建连、探测、执行、上传、路径和释放；Source 安装、release、Supervisor、token 与 attachment 见第 08/11 卷。
- 文件/Git/记忆章节描述服务实现的数据变换与副作用，不把类型接口本身当作操作系统执行成功证明。
- 分享 `/shares/...` 是外部服务客户端契约；仓库未包含该远端服务全部实现时，本卷只证明客户端请求、校验和错误归一化。
- 本卷为静态分析，未启动应用、真实模型、第三方 Bot、SSH/WSL/Docker 或分享后端。
