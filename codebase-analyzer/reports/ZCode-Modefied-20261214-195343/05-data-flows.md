# 数据流与传递流详卷

**源码基线**：`b10127cf3fd048c11b3bb442ef43864a24ce4da7`。  
**目标**：把输入从用户界面到 Core、模型/工具、事件、网络、SQLite，再回到界面的数据形态逐段展开。  
**粒度**：覆盖全部核心数据类别、事件族、协议族和持久化表族；插件内部私有数据按所属边界归类，不把未读内部文件写成已逐行分析。

## 1. 核心数据载体总表

| 载体                                      | 生成者 → 消费者                     | 必带身份/不变量                                                                                            | 证据                                                                                                                                                |
| ----------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PromptInput`                             | CLI/Composer → InputFacade          | 字符串或 `{text,attachments}`                                                                              | `apps/zcode-cli/packages/bootstrap/src/app/prompt-input.ts:12-23`                                                                                   |
| `AttachmentRef`                           | Composer/上传事务 → V4 命令         | `ref,fileName,mime,bytes`，另有 sourceKind/previewRef；不含内容本体                                        | `packages/shared/src/zcode-protocol-v4/attachment-ref.ts:4-15`                                                                                      |
| `TurnAttachment`                          | 命令适配 → Core                     | path/content + image/video/pdf/file/url 类型和展示元信息                                                   | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/attachment-refs.ts:24-45`、`62-118`                                               |
| `ResolvedTurnAttachment`                  | Core 附件解析 → 消息持久化/模型请求 | contentBlock + URL/MIME + recoverability/storageKind                                                       | `apps/zcode-cli/packages/core/src/runtime/helpers/attachments.ts:77-85`、`93-104`                                                                   |
| `CommandEnvelope`                         | Renderer → Host → CLI Inbox         | commandId、clientId、sessionId、type、payload、workspace；按类型补 revision/epoch                          | `packages/shared/src/zcode-protocol-v4/command.ts:439-489`                                                                                          |
| `ConversationInputIntent`                 | V4 admission → 队列/持久消息        | 固定输入类型、模型、mode、Plan、交付方式、sourceCommandId                                                  | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/input-admission.ts:132-181`                                                       |
| `RuntimeCommand`                          | Core admission → drain              | 六种 mode、priority、createdAt、traceContext；prompt 可携 reservation                                      | `apps/zcode-cli/packages/core/src/runtime/command-queue.ts:10-29`、`110-116`                                                                        |
| `MessageInfo` / `MessagePart`             | Core → SQLite / 冷恢复              | sessionID、messageID、role、语义、时间与 anchor；parts 按类型存正文/文件/tool                              | `apps/zcode-cli/packages/core/src/runtime/methods/message-persistence.ts:80-160`                                                                    |
| `SessionEvent`                            | Core → EventStore → Gateway         | eventId、sessionId、turnId、traceId、type、timestamp、sequenceNumber、payload                              | `apps/zcode-cli/packages/contracts/src/events/session.events.ts:72-82`                                                                              |
| `ModelInputMessage` / `ModelToolContract` | Core → Provider                     | system/messages、tools、模型有效选项；不暴露 handler                                                       | `apps/zcode-cli/packages/core/src/runtime/methods/model.ts:155-163`；`tool/registry.ts:104-128`                                                     |
| `RuntimeModelTextResult`                  | Provider → Core                     | text/reasoning/toolCalls、finishReason、usage、provider metadata                                           | `apps/zcode-cli/packages/core/src/runtime/methods/turn-model-step.ts:594-611`、`787-824`                                                            |
| `ToolExecutionResult`                     | Executor → Core → SessionStore      | toolCallId、toolName、输入、状态、output/error、文件变更与用量                                             | `apps/zcode-cli/packages/core/src/runtime/methods/turn-tools.ts:47-86`、`265-299`                                                                   |
| `ConversationDelta`                       | CLI ProductProjection → 客户端      | 对 snapshot 的字段替换、row 增删改、queue/workflow 状态等操作                                              | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/product-projection.ts:8-15`；`packages/ui/src/v4/conversationProjectionStore.ts:1004-1043` |
| `ConversationSnapshot`                    | CLI → 客户端重建状态                | protocolVersion=1、sessionId、logEpoch、seq、revision、control/config/usage/queue/rows 等                  | `packages/shared/src/zcode-protocol-v4/snapshot.ts:559-609`                                                                                         |
| `ConversationTopicFrame`                  | Publisher → subscriber              | topic、subscriptionId、`fromSeq,toSeq`、sentAt、snapshot 或 deltas                                         | `packages/shared/src/zcode-protocol-v4/transport.ts:176-221`                                                                                        |
| `TopicWireFrame`                          | 逻辑帧 → 物理传输                   | complete 或 fragment；逻辑 id/ordinal、topic、subscriptionId；fragment 另有 count/index/bytes/crc32/base64 | `packages/shared/src/zcode-protocol-v4/wire.ts:15-43`                                                                                               |
| `CommandAck`                              | CLI → Host → Renderer               | accepted/rejected/stale/duplicate/noop/failed、reasonCode、result、revisionAtDecision                      | `packages/shared/src/zcode-protocol-v4/command.ts:564-578`                                                                                          |
| `RunRecord` / `NodeRecord` / `RunEvent`   | DWF 引擎 → Journal → 观察面         | runId、siteId、ordinal、actorSeq、inputHash、sequence、终态                                                | `apps/zcode-cli/packages/adapters/src/storage/session-store/repositories/dwf-journal.ts:86-138`                                                     |
| `TraceContext`                            | 全调用链                            | root traceId 贯穿；query/turn/tool/span/parentSpan 组成子上下文                                            | `apps/zcode-cli/packages/core/src/runtime/methods/prompt-admission.ts:107-120`；`turn-model-step.ts:185-192`                                        |
| `IPlatformService` 参数/结果              | UI → Desktop Main / Web proxy       | 平台方法仅使用显式 payload；原生能力不直接暴露给业务组件                                                   | `packages/shared/src/platform.ts:847-921`；`desktopPlatform.ts:14-34`                                                                               |

## 2. 普通对话：逐段数据变换

### 2.1 从编辑器到命令信封

```mermaid
flowchart LR
  Draft["Lexical editor state"] --> Snapshot["submittedDraft<br/>text + editorStateJson + scope"]
  Snapshot --> Normalize["trim + 附件/引用快照 + queue ids<br/>ConversationComposer.tsx:1560-1636"]
  Normalize --> Route{"resolveConversationSubmission<br/>submission.ts:84-97"}
  Route -->|普通/内建展开候选| Text["sendText text + attachment refs"]
  Route -->|goal| Goal["sendGoalCommand objective"]
  Route -->|compact| Compact["compact"]
  Route -->|side/btw| Side["createSelectionSideSession"]
  Text --> Validate["Zod envelope + payload parse"]
  Goal --> Validate
  Compact --> Validate
  Side --> Validate
  Validate --> Canonical["固定 modelSelection/mode/plan<br/>input-admission.ts:132-181"]
  Canonical --> Core["InputFacade → Core admission"]
```

Composer 在异步语音等待前冻结目标，目标改变时放弃；发送时冻结真实草稿 scope，避免首发后误清另一个会话的草稿（`packages/ui/src/v4/ConversationComposer.tsx:1518-1558`、`1609-1618`）。claim/restore/finalize 三个操作分别负责占用草稿、失败恢复与成功清理（同文件 `1691-1775`）。

`normalizeGenUiInput` 在 V4 sendText 前把 Gen UI 上下文归一到原始 payload；附件引用在闸门后映射为 `TurnAttachment`（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-flow.ts:48-64`、`236-276`）。Host 只从真实 attachment 注入 inputOrigin/capability，客户端同名字段不是授权（`packages/services/src/zcode-agent/zcodeAgentService.ts:7206-7243`）。

### 2.2 命令解析不是正文改写

`parseCommandEnvelope` 先验证 envelope，再按 `type` 选 `commandPayloadSchemas[type]` 验证 payload；返回的 envelope 才使用解析后 payload（`packages/shared/src/zcode-protocol-v4/command.ts:461-489`）。`COMMANDS_REQUIRING_BASE_REVISION` 和 `ROW_TARGETING_COMMANDS` 的约束在同处执行（同文件 `410-437`、`469-483`）。

模型/模式不是从变化中的 UI 状态延迟读取：`resolveSubmittedExecutionState` 优先消费提交值，旧客户端缺省才读 Session 当前值；`auto` 在提交面归一成 build（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/input-admission.ts:136-181`）。如果 Host 的 basis 已落后当前 Session，以当前 owner 值为准（同文件 `113-130`）。

### 2.3 输入门面与命令展开

`createInputFacade.sendInput` 的顺序为：

1. `prepareUserExecutionBoundary` 准备 shell、恢复和 workspace 权限边界（`apps/zcode-cli/packages/bootstrap/src/app/input-facade.ts:197-220`）。
2. `normalizePromptInput` 统一 string/object（`prompt-input.ts:12-23`）。
3. `externalizePromptAttachments` 把内联图片/PDF data URL 外置为 Artifact URI（`prompt-input.ts:43-77`）。
4. `customCommandPromptResolver` 先解析内建 `/init`、`/workflow`，再尝试自定义命令（`create-app.ts:1120-1158`）。
5. 展开后正文与原始 `displayInput` 分离；附件和 `inputId/queryId/intent` 原样进入 Core（`input-facade.ts:118-144`）。
6. `runtime.admitPrompt` 返回 started/queued/rejected；只有已接纳的输入才记录 input history（`input-facade.ts:221-250`）。

自定义命令保留“展示原文”和“模型正文”两个值，避免 UI 把整份展开提示词当作用户气泡（`apps/zcode-cli/packages/bootstrap/src/app/input-facade.ts:131-143`）。

## 3. 附件与媒体的全部转换路径

### 3.1 上传事务

```mermaid
sequenceDiagram
  participant UI as Composer
  participant Tx as uploadAttachmentTransaction
  participant Host as Host / CLI attachment registry
  participant Store as ArtifactStore
  UI->>Tx: dataBase64 + fileName + mime + sessionId
  Tx->>Tx: 校验 Base64、20MiB 上限、SHA-256<br/>attachmentUploadTransaction.ts:122-145
  Tx->>Host: attachmentBegin(uploadId,totalBytes,totalChunks,checksum)
  Host-->>Tx: committed ref 或 nextChunkIndex
  loop 从 nextChunkIndex 到最后一片
    Tx->>Tx: 384KiB 切片 → Base64<br/>:172-181
    Tx->>Host: attachmentChunk(chunkIndex,dataBase64)
    Host-->>Tx: nextChunkIndex 必须恰为当前+1<br/>:182-186
  end
  Tx->>Host: attachmentCommit(uploadId)
  Host-->>UI: AttachmentRef
  Note over Tx,Host: 任一失败且已 begin → attachmentAbort；abort 失败只记录日志<br/>:202-210
```

每个物理 RPC 请求都用真实 Channel serializer 计量，超过 frame 上限拒绝；不是只测 base64 正文（`packages/ui/src/v4/attachmentUploadTransaction.ts:107-119`）。Base64 字符、padding、长度与解码后字节数分别校验（同文件 `50-78`、`128-135`）。断点续传由服务端返回 `nextChunkIndex` 驱动，重复 committed 可直接返回 ref（同文件 `150-170`）。

V4 的全局限额包括 20MiB 附件、上传 TTL 5 分钟、未引用 24 小时、最多 64 个并发/分片计数等；具体常量见 `packages/shared/src/zcode-protocol-v4/core.ts:64-101`。UI 实际发送片大小为 384KiB，低于协议 512KiB 片上限，为 envelope 留空间（`attachmentUploadTransaction.ts:17-18`）。

### 3.2 `AttachmentRef` → `TurnAttachment`

| 引用/类型                                   | 转换结果                                | 失败语义                                   | 证据                                                                                        |
| ------------------------------------------- | --------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| 本地绝对路径 + video                        | `{path,type:"video"}`                   | 读取交给 Core 媒体链                       | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/attachment-refs.ts:62-73` |
| 本地路径 + image/pdf/file                   | 对应 path 类型 + filename/mime/size     | 不在命令层读取整个文件                     | 同上                                                                                        |
| artifact URI + topic-history/clipboard-text | `{content:URI,type:"file"}`             | 保留 durable 引用，避免全文注入            | `attachment-refs.ts:75-78`                                                                  |
| artifact URI + image/video/pdf              | content 保留 URI，path 放文件名         | 模型请求阶段再解析                         | `attachment-refs.ts:79-90`                                                                  |
| artifact URI + 普通文本                     | 读 artifact；data URL 解码为 UTF-8 文本 | 超过 64KiB、解码失败、引用失效仅保留元信息 | `attachment-refs.ts:92-105`                                                                 |
| 空附件列表                                  | `undefined`                             | 不产生无意义字段                           | `attachment-refs.ts:108-119`                                                                |

### 3.3 Core 的附件解析与模型可见形态

```mermaid
flowchart TD
  Input["TurnAttachment"] --> Type{"type / 来源"}
  Type -->|url| Link["resource_link + remote_ref + metadata_only<br/>attachments.ts:93-104"]
  Type -->|长文本材料| Materialize["读 URI → 校验 text/plain Base64 → 写 session 文件<br/>attachments.ts:107-144"]
  Type -->|PDF 非 data/artifact| Placeholder["attachment_pdf_invalid，不按文本伪造<br/>attachments.ts:146-160"]
  Type -->|inline 普通文本| InlineText["resolvedInlineTextAttachment"]
  Type -->|inline 媒体| InlineMedia["读 data/artifact → 媒体解析<br/>attachments.ts:161-173"]
  Type -->|本地媒体| LocalMedia["resolveLocalMediaAttachment<br/>attachments.ts:176-187"]
  Type -->|本地文件| LocalFile["stat → 二进制/长文本/普通文本判定<br/>attachments.ts:224-290"]
  Materialize --> Ref["只交路径引用，模型按需 Read"]
  LocalFile --> Content["文本 content 或路径引用/placeholder"]
  InlineText --> Content
  InlineMedia --> Content
  LocalMedia --> Content
  Link --> Persist["ResolvedTurnAttachment → file part + model content block"]
  Ref --> Persist
  Placeholder --> Persist
  Content --> Persist
```

`persistUserPrompt` 把正文写 text part，把解析后附件写 file part，记录 MIME、filename、URL、source 和 metadata（`apps/zcode-cli/packages/core/src/runtime/methods/message-persistence.ts:131-160`）。带 `sessionInputId` 时，队列账本 promotion 与 message/parts 在同一事务提交，之后才发 SessionInputPromoted（同文件 `162-200`）。

模型请求前，再做 `projectMessagesWithMediaAttachmentPaths → projectMessagesForInputFormat → projectMessagesForMediaBudget`，将历史附件变成当前 Provider 能力和本轮预算允许的格式（`apps/zcode-cli/packages/core/src/runtime/methods/model.ts:60-105`）。这三层分别解决存储路径、Provider 输入格式和媒体预算，不能把存储 URI 原样误当成所有 Provider 都能读的 URL。

### 3.4 文件预览与本地媒体

FileService 对文本默认读 128KiB、最大 512KiB；普通媒体预览默认 4MiB、最大 8MiB；二进制预览有独立限制（`packages/services/src/file/fileService.ts:32-43`、`57-80`）。工作区文件索引以 workspace identity 隔离，并校验根目录和 `.zcodeignore` 指纹（同文件 `199-227`）。

`MediaPreviewService.prepare` 先校验格式和文件 stat；桌面优先走“授权真实路径 → 本地 URL”，其余环境在大小允许时读取为 Base64 inline，超限明确失败（`packages/services/src/media-preview/mediaPreview.ts:46-93`）。远程桌面可使用 Host Range URL，类型由 `MediaPreviewPreparation` 区分（同文件 `5-28`）。

## 4. 上下文与 Provider 请求数据流

### 4.1 上下文组成

`ContextBuilder.build()` 的顺序来源包括：CLI prefix、稳定身份/custom prompt/workflow actor、桌面与动态行为、session guidance、memory、环境、context management、结束约束、token 提醒、Git、用户指令/项目 memory、日期与自定义 section（`apps/zcode-cli/packages/core/src/context/builder.ts:82-210`）。最终分装为 `systemMessages` 与 `metaUserAttachments`，并统计 chars/tokens（同文件 `212-227`）。

工具说明通过请求的 tools 字段，不再复制进 system prompt（`apps/zcode-cli/packages/core/src/context/builder.ts:47-51`）。技能目录由实时增量收集，而非在首次 Context 固化整份（同文件 `190-192`）。

### 4.2 配置/文件变化如何进入下一次请求

```mermaid
flowchart LR
  Files["AGENTS.md / memory / 环境 / locale / model"] --> Snapshot["当前 ContextSourceSnapshot + InstructionFile hash"]
  Snapshot --> Delta["变化、新增、删除的增量公告<br/>instruction-files.ts:40-64"]
  Delta --> History["持久化 RuntimeAttachmentEntry<br/>再加入 messageHistory"]
  Prefix["已发送 prompt snapshot"] --> Rebuild["rebuildContextPrefix<br/>context-refresh.ts:51-100"]
  Rebuild --> History
  History --> Request["prepareRuntimeProviderRequest<br/>turn-loop.ts:203-249"]
  Request --> Provider["Provider messages + tools + cache control"]
```

指令正文 trim 后计算 SHA-256，变化时发完整新文件块，删除时单独列路径（`apps/zcode-cli/packages/core/src/context/sections/instruction-files.ts:40-64`）。重建时优先复用已发送 prompt snapshot 的 system 字节，避免代码升级或冷恢复无意改写缓存前缀（`apps/zcode-cli/packages/core/src/runtime/methods/context-refresh.ts:83-100`）。回复语言读取失败只跳过本次公告，不伪造“已清除”（同文件 `140-164`）。

### 4.3 Provider 请求和流式结果

```mermaid
sequenceDiagram
  participant Core as AgentRuntime
  participant Model as Model handle
  participant Provider as Provider API
  participant Parts as Message parts
  participant Events as Session events
  Core->>Model: {messages,tools,abortSignal,maxOutputTokens}<br/>model.ts:155-163
  Model->>Provider: generateText 或 streamText
  alt 非流式
    Provider-->>Model: 完整 result
    Model-->>Core: 规范化 toolCalls + usage<br/>model.ts:183-198
  else 流式
    Provider-->>Model: text/reasoning/tool deltas + provider tool events
    Model-->>Core: snapshot + onStream* 回调
    Core->>Parts: text/reasoning/tool parts，带 blockIndex
    Core->>Events: ModelStreaming / Tool ledger / Network status
  end
  Core->>Core: 过滤 provider-executed 调用，保留本地工具<br/>turn-model-step.ts:602-611、837-839
  Core->>Events: ModelComplete + usage + fileChanges + context usage<br/>turn-model-step.ts:787-821
```

流式 `blockIndex` 是一次响应中 reasoning/text/tool 的统一到达序号，不使用 toolCallId 代替位置（`apps/zcode-cli/packages/core/src/runtime/methods/model.ts:201-222`）。工具参数增量遇换行或累计 4096 字符时 flush；finish/error/tool_call 边界显式 drain（同文件 `254-299`；写队列见 `model-streaming-event-queue.ts:40-72`）。

Provider 已执行的工具有独立 `providerToolRounds`，不会再进入本地执行器；本地 toolCalls 先按规范顺序持久化，再交给调度器（`apps/zcode-cli/packages/core/src/runtime/methods/turn-model-step.ts:602-611`；`turn-tools.ts:64-86`）。

## 5. 工具输入、输出与大结果

### 5.1 工具声明到执行输入

```mermaid
flowchart LR
  Entry["ToolEntry<br/>schemas + metadata + permission + handler"] --> Contract["ModelToolContract<br/>registry.toContracts"]
  Contract --> ModelCall["模型 tool call<br/>id + name + input + blockIndex"]
  ModelCall --> Validate["runtime schema + 工具 validateInput"]
  Validate --> Resolve["resolveInput：读文件、解析引用、规范化设置"]
  Resolve --> Hooks["PreToolUse：可 deny / updatedInput / context"]
  Hooks --> Permission["权限检查：同一 executionInput"]
  Permission --> Execute["handler + adapter + cancellation/timeout"]
  Execute --> OutputSchema["runtime output schema"]
  OutputSchema --> Format["formatModelContent / result budget / artifact"]
  Format --> Result["Tool result part + 下一模型请求"]
```

`resolveInput` 位于 hooks 与权限之前，保证确认窗、hook 和 handler 看到同一执行事实（`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:347-375`）。工具错误输出仍回灌模型，UI 同步收到 ToolCallError，不会只剩悬挂 pending 状态（同文件 `302-344`）。

### 5.2 全部工具族的数据归属

`builtInTools` 的权威注册表位于 `apps/zcode-cli/packages/core/src/tool/handlers/index.ts:89-166`。下表按数据/副作用类型完整归组，而非假定每个工具都操作文件。

| 工具族              | 成员                                                                           | 输入 → 输出/外部边界                                                      | 证据                                                                        |
| ------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 本地文件与搜索      | `Read`、`Write`、`Edit`、`Glob`、`Grep`；`ApplyPatch` 有实现但未列入默认表     | path/patch/search → 文本、变更、文件 checkpoint                           | `handlers/index.ts:95-101`；文件变更见 `runtime/methods/tools.ts:208-273`   |
| Shell               | `Bash`                                                                         | command/cwd/timeout → ExecutionPort → stdout/stderr/exit/文件输出         | `handlers/bash.ts:645-705`；`adapters/exec/execution-command.ts:72-143`     |
| 网络                | `WebFetch`、`WebSearch`、Provider `web_search`                                 | URL/query → 网络适配器 → 有界结果                                         | `handlers/index.ts:102-103`；`websearch.ts:159-182`                         |
| Agent               | `Agent`、兼容 `Task`、`SendMessage`                                            | profile、prompt、session/execution 身份 → child runtime/结果文件/后台通知 | `handlers/agent.ts:296-373`；`runtime/methods/subagent.ts:82-157`           |
| 任务观察            | `TaskOutput`、`TaskStop`                                                       | task/execution identity → 读取输出或精确取消                              | `handlers/index.ts:124-125`                                                 |
| Skill/Todo          | `Skill`、`TodoRead`、`TodoWrite`                                               | 技能名/待办 → 会话指令或 todo 持久状态                                    | `handlers/skill.ts:92-154`；`handlers/index.ts:104-105`                     |
| 定时/闲时           | `CronCreate/List/Update/Delete/PauseSelf`、`OffPeakCreate/List`                | 调度规则/workspace/ticket → Automation 或 OffPeak service                 | `handlers/index.ts:106-112`；`services/session/automationService.ts:79-175` |
| Plan/问答           | `EnterPlanMode`、`ExitPlanMode`、`AskUserQuestion`                             | 计划或问题 → 模式状态/pending interaction/答案                            | `handlers/index.ts:113-115`；`interaction-broker.ts:66-103`                 |
| 工作流              | 10 个动态工作流工具 + `ListModels`                                             | 脚本/run/定义/模型目录 → DWF 端口/journal                                 | `handlers/index.ts:133-164`、`178-189`                                      |
| 会话控制            | 共享 8 个 + App 独有 4 个                                                      | 模型输入 → 可信 binding → 对应会话/项目用例                               | `tool/session-control/index.ts:80-166`、`283-329`                           |
| 插件发现            | `SearchPlugins`、`SuggestPluginInstall`                                        | 查询/插件 id → 目录/待确认安装交互                                        | `handlers/index.ts:90-92`、`301-305`                                        |
| Workflow child 协作 | `submit_result`、`escalate`、`RespondToCoordinator`、`ResolveWorkflowQuestion` | 子代理结果/升级 → 父运行或用户问答                                        | `handlers/index.ts:115-123`、`149-156`                                      |
| REPL/Browser/CUA    | `js`、MCP tools、App-provided tools                                            | JS/工具参数 → Node REPL broker/MCP/宿主                                   | `node-repl-host/server.ts:192-250`；`runtime/methods/mcp.ts:188-253`        |
| Topic/协调          | `ReadTopicResource`、`WaitForMcpServers`                                       | 资源/MCP server → 当前授权资源或连接状态                                  | `handlers/index.ts:126`、`163-164`                                          |

共享会话控制工具为 ListSessions、ReadSession、CreateSession、ForkSession、SendToSession、WaitSessions、InterruptSession、RenameSession；App 独有 ListProjects、OpenSession、SetSessionArchived、SetSessionPinned（`apps/zcode-cli/packages/core/src/tool/session-control/index.ts:80-166`、`283-329`）。写工具由可信执行上下文注入 `requestId`，模型重试通过 `retryOf` 复用同一身份（同文件 `20-49`、`260-279`）。

### 5.3 Shell 数据与环境传递

`buildExecutionEnv` 先复制允许继承的进程环境并执行安全清洗，再应用输出编码、网络策略、unset/set overlay（`apps/zcode-cli/packages/adapters/src/exec/execution-command.ts:29-69`）。`resolveExecutionCommand` 分开 argv 和 shell 两类命令；Windows `.cmd/.bat` 经 `cmd.exe /d /s /c`，普通 `.exe` 保持 `shell:false`（同文件 `72-143`、`245-254`）。

Shell 选择在会话 owner 固定，权限规则匹配与实际执行使用同一选择；不能确认时看到 A、实际运行 B（`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:446-466`）。Bash 输出有 30,000 字节模型预览预算和 artifact 策略，完整大输出不直接回灌模型（`apps/zcode-cli/packages/core/src/tool/handlers/bash.ts:682-694`）。

## 6. 事件、持久化与投影传递

### 6.1 一个事件的完整生命周期

```mermaid
sequenceDiagram
  participant Producer as Core / child runtime
  participant Store as EventStore
  participant DB as SessionStore / Usage
  participant Sink as Protocol event sinks
  participant Gateway as V4 Gateway
  participant Projection as ProductProjection
  participant Wire as Topic publisher
  Producer->>Producer: createEvent(type,payload,trace)<br/>events.ts:71-81
  Producer->>Store: append(event)
  Store-->>Producer: storedEvent + 权威 sequenceNumber
  Producer->>DB: persistDurableSessionEvent + record usage<br/>events.ts:83-111
  Producer->>Sink: notifyEventSinks(storedEvent)
  Sink->>Gateway: ingest(sessionId,event)
  Gateway->>Gateway: hydration 去重 + raw sequence normalize<br/>v4-gateway.ts:919-941
  Gateway->>Projection: 同一事件生成 ConversationDelta
  Projection->>Wire: profile filter → coalesce → reserveFlush
  Wire-->>Sink: physical initial/online/recovery frame
```

事件只在 EventStore append 后通知，live、replay 和 snapshot 因而读同一序号（`apps/zcode-cli/packages/core/src/runtime/methods/events.ts:83-111`）。stream/progress 事件按 turn+type 聚合计数，避免日志复制全部 chunk；低频生命周期事件保留开始/完成/失败日志（同文件 `35-69`、`151-193`）。

子 runtime 自行 append，父 runtime 只转发事件；权限等交互可镜像到父会话，但不能重复 append（`apps/zcode-cli/packages/core/src/runtime/methods/config.ts:173-219`）。共享 EventStore 仍以 childSessionId 隔离事件。

### 6.2 全事件族清单

当前 `SessionEventType` 定义见 `apps/zcode-cli/packages/contracts/src/events/session.events.ts:84-195`。按用途完整归组如下；同一事件的 payload 必须回看该定义及 `product-projection.ts` 的 reducer 分支。

| 事件族              | 当前成员                                                                                                                                                                                                                                                                                                                                                                                                                         | 证据                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 会话生命周期        | `session_created`、`session_resumed`、`session_forked`、`worktree_created`、`session_compacted`、`session_title_updated`、`session_mode_changed`、`session_ended`                                                                                                                                                                                                                                                                | `session.events.ts:85-93`                                                     |
| Turn 与输入准入     | `turn_started`、`turn_input_received`、`turn_complete`、`turn_error`、`turn_steer_queued`、`turn_steer_delivery_changed`、`turn_steer_dispatch_changed`、`turn_steer_edit_lock_changed`、`turn_steer_drained`、`turn_steer_rejected`、`turn_steer_discarded`、`session_input_promoted`、`turn_steer_reordered`、`queue_auto_drain_changed`、`followup_mode_changed`                                                              | `session.events.ts:94-115`                                                    |
| 消息与反馈          | `user_message`、`assistant_message`、`assistant_feedback_updated`、`highspeed_metrics_updated`、`system_message`                                                                                                                                                                                                                                                                                                                 | `session.events.ts:116-122`                                                   |
| 模型与流恢复        | `model_request`、`model_selected`、`turn_execution_model_fallback`、`model_streaming`、`streaming_tool_ledger_updated`、`stream_recovery_anchor_created`、`stream_recovery_started`、`stream_recovery_anchor_selected`、`stream_recovery_tail_discarded`、`stream_recovery_retry_started`、`stream_recovery_blocked`、`model_network_status`、`model_anomaly_warning`、`network_request_status`、`model_complete`、`model_error` | `session.events.ts:123-138`                                                   |
| 工具                | `tool_call_scheduled`、`tool_call_started`、`tool_call_progress`、`tool_call_result`、`tool_call_error`、`tool_batch_complete`                                                                                                                                                                                                                                                                                                   | `session.events.ts:139-144`                                                   |
| 后台与工作流        | `background_task_started`、`background_task_updated`、`background_task_completed`、`dynamic_workflow_run_progress`                                                                                                                                                                                                                                                                                                               | `session.events.ts:145-152`                                                   |
| 权限与插件安装      | `permission_requested`、`permission_resolved`、`permission_denied`、`plugin_install_requested`、`plugin_install_resolved`                                                                                                                                                                                                                                                                                                        | `session.events.ts:153-157`                                                   |
| 插件 UI 与 MCP App  | `plugin_ui_resource_updated`、`plugin_ui_resource_list_changed`、`plugin_ui_instance_closed`、`plugin_ui_app_tool_call_requested`                                                                                                                                                                                                                                                                                                | `session.events.ts:158-163`；其中若标注 live-only，就不能把冷恢复当作等价来源 |
| 交互与 workspace 门 | `user_input_auto_resolution_updated`、`workspace_hook_review_requested`、`workspace_hook_review_settled`、`workspace_hook_review_superseded`、`workspace_hook_admission_updated`、`workspace_mcp_admission_updated`                                                                                                                                                                                                              | `session.events.ts:164-170`                                                   |
| Hooks               | `hook_run_started`、`hook_run_progress`、`hook_run_completed`、`hook_run_failed`、`hook_run_blocked`                                                                                                                                                                                                                                                                                                                             | `session.events.ts:171-175`                                                   |
| Compact             | `compact_started`、`compact_completed`、`compact_failed`、`compact_boundary`、`microcompact_boundary`                                                                                                                                                                                                                                                                                                                            | `session.events.ts:176-180`                                                   |
| 文件历史            | `rewind_triggered`、`checkpoint_created`、`workspace_file_change_summary`                                                                                                                                                                                                                                                                                                                                                        | `session.events.ts:181-183`                                                   |
| Goal                | `target_changed`、`target_completion_verification`                                                                                                                                                                                                                                                                                                                                                                               | `session.events.ts:184-185`                                                   |
| 子代理              | `subagent_spawned`、`subagent_message`、`subagent_stopped`                                                                                                                                                                                                                                                                                                                                                                       | `session.events.ts:186-188`                                                   |
| 通用控制/错误       | `interrupt`、`cancel`、`resume`、`error`                                                                                                                                                                                                                                                                                                                                                                                         | `session.events.ts:189-192`                                                   |

### 6.3 冷恢复：消息与事件的归一

历史恢复不是只读 JSON 展示。Core `resumeFromStore` 先检查软删除、修复远端路径、读取消息、恢复 cwd/identity，再重建 read state、Context、消息历史、mode、动态工作流激活、标题、goal/todos 与后台中断信息（`apps/zcode-cli/packages/core/src/runtime/methods/resume.ts:81-195`、`222-291`）。

V4 的 transcript hydration 将 message/parts 反向合成为 reducer 可消费的 SessionEvent，解决 fork/rewind 后事件日志与可见 transcript 不等长的问题（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/transcript-hydration.ts:1-12`）。它保留真实用户、工具、reasoning、compact、子代理、goal、worktree 等足迹（同文件 `75-93`）。冷 DWF 进度从 journal 重放，并排除内存事件已经存在的 runId（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/v4-bridge.ts:189-235`）。

### 6.4 Snapshot 与 Delta

`ConversationSnapshot` 的 A 区包含 control、availability、inputRouting、meta、config、usage、queue、pending interactions/commands、background work、subagents、workflowRuns、goal、plan、workspace 准入；B 区为 rows 窗口（`packages/shared/src/zcode-protocol-v4/snapshot.ts:559-609`）。

`rows.window` 只是尾窗，`totalCount` 和 `firstRowId` 描述完整顺序；无法理解的行可退化为 unreadable 占位，不抹掉其位置（同文件 `518-528`）。ProductProjection 的快照推进与 delta apply 共用 `applyConversationDeltas`，避免两种形态走两套状态语义（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/product-projection.ts:8-15`）。

```mermaid
flowchart LR
  Event["SessionEvent"] --> Reduce["ProductProjection<br/>canonical state + deltas"]
  Reduce --> Profile{"continuous / replayable<br/>core.ts:35-60"}
  Profile --> Buffer["每订阅者 buffer + coalesce + 限额"]
  Buffer --> Frame["snapshot 或 deltas<br/>fromSeq,toSeq"]
  Frame --> Wire["完整帧或 CRC32 分片"]
  Wire --> Assemble["ownership + ordinal + 齐片 + UTF-8 + JSON + schema"]
  Assemble --> Apply["snapshot 替换 / delta 连续应用"]
  Apply --> UI["React selectors + 本地草稿/overlay"]
```

continuous 默认 30ms flush，replayable 默认 150ms；两者可流式字段和 toolProgress 支持不同（`packages/shared/src/zcode-protocol-v4/core.ts:35-60`）。Publisher 的有界保留窗默认 2000 事件、每订阅者 500 ops/1MiB，超限进入 snapshot/resync（同文件 `64-85`；`conversation-topic-publisher.ts:176-217`）。

## 7. RPC 与网络传递

### 7.1 服务代理 → 物理帧

```mermaid
flowchart LR
  Call["RemoteServiceAccess.service.method(args)"] --> Proxy["ProxyChannel.toService"]
  Proxy --> Channel["ChannelClient.getChannel(name).call"]
  Channel --> Serialize["[Promise,id,channel,method] + args<br/>channelClient.ts:191-205"]
  Serialize --> Protocol["MessagePortProtocol 或 SocketProtocol"]
  Protocol --> Peer["ChannelServer.onRawMessage<br/>channelServer.ts:69-100"]
  Peer --> Service["ProxyChannel.fromService → service method"]
  Service --> Response["PromiseSuccess / PromiseError / PromiseErrorObj"]
  Response --> Client["按 request id 找到 pending handler<br/>channelClient.ts:222-256"]
```

`ProxyChannel` 将普通方法映射 call，将 `onX` 映射 listen，`onDynamicX(arg)` 返回参数化事件；symbol 和 `then` 走普通对象语义，避免 Promise 误判（`packages/rpc/src/proxy-channel.ts:106-145`）。服务端错误透传白名单中的 code、kind、status、data、traceId、retryable、profileId 等字段（`packages/rpc/src/channelServer.ts:136-193`）。客户端 dispose 会拒绝所有 pending 和等 Initialize 的请求，避免永久等待（`packages/rpc/src/channelClient.ts:265-290`）。

### 7.2 字节流、帧与 ACK

SocketProtocol 的帧为 13 字节 header：`type:1 + id:4 + ack:4 + length:4`，然后才是 payload（`packages/rpc/src/protocol.ts:184-230`）。`ChunkStream.peek` 先检查完整帧，body 未到齐不能提前消费 header（同文件 `86-177`、`261-297`）。

PersistentProtocol 在其上加入：

- 每条 Regular 消息分配单调 id，并携带当前 incomingAckId；
- ACK 清掉已确认队列；
- 默认未确认高水位 1MiB、低水位 1/4；
- 重放缓冲默认 8MiB、45 秒宽限；
- 默认 5 秒心跳、20 秒 ACK 超时；
- 超限放弃协议会话，让上层走 `subscribe(base)`，不把缺帧链路当正常续传。

证据：`packages/rpc/src/persistent-protocol.ts:46-100`、`123-160`、`200-249`。

### 7.3 V4 物理分片与原子交付

V4 的 complete/fragment 外形先支持路由，完整 inner 校验在 ownership 过滤后进行（`packages/shared/src/zcode-protocol-v4/wire.ts:45-83`）。fragment 检查 fragmentIndex/count、logicalBytes、CRC32 和 Base64（同文件 `85-158`）。Assembler 只有在全部片段、校验和、UTF-8、JSON、schema 通过后才产出一个 logical frame（`packages/shared/src/zcode-protocol-v4/wire-assembler.ts:1-24`）。

已 settle ordinal 的旧帧静默丢弃；同 ordinal 不同 logicalFrameId 产生冲突；更高 ordinal 的 recovery 可以替换不完整旧 assembly（同文件 `192-259`）。Decoder 对 fault route fail-closed，只允许真实 recovery 解除（`packages/ui/src/v4/topicWireDecoder.ts:31-74`、`94-128`）。

## 8. 协议方法分组与数据消费

### 8.1 V4 读写方法

| 方法族         | 当前方法与数据流                                                                                                                                           | 证据                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 连接/订阅      | `connectionFlow`、`conversationSubscribe`、`conversationResync`、`conversationUnsubscribe`；按 topic 前缀分派 conversation/sessions-index/workspace-config | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:657-708` |
| 查询           | rowsRange、inputPrediction、plans、backgroundBashOutput、offPeakControl、fileChanges、fileRewindPreview                                                    | `server.ts:709-730`                                                      |
| 工作流观察     | workflowRunEvents、workflowRuns、workflowRunArtifacts、workflowRunArtifactData、workflowRunArtifactRead、workflowRunWorkspace、workflowRunNodeResult       | `server.ts:731-749`                                                      |
| 附件           | attachmentBegin/Chunk/Commit/Abort/Read、conversationAttachmentRead/Stat、attachmentPreviewSource                                                          | `server.ts:750-767`                                                      |
| 使用与上下文   | usageStats、conversationUsage、conversationContextComposition                                                                                              | `server.ts:768-776`                                                      |
| 会话数据治理   | sessionDeletionPreview/PreviewBatch/Execute、sessionDataMeasure/Purge                                                                                      | `server.ts:777-787`                                                      |
| 命令与列表恢复 | command、commandsQuery、sessionsIndexReconcile                                                                                                             | `server.ts:788-793`                                                      |

### 8.2 兼容协议方法族

| 方法族                  | 方法范围                                                                                                                                                                                                                                                                                      | 证据                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 会话与生命周期          | sessionCreate、sessionLifecycleGetState/Stop/EnsureReady/Restart、sessionResume/List/Subagents/Read/Messages/Events/Subscribe/Send/Stop/CancelBackgroundTask/Fork/Compact/Goal/SetModel/SetThoughtLevel/SetMode/Close/ReleaseUnderDirectory                                                   | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:794-855` |
| Workspace/Provider/偏好 | workspaceReadPresentation、workspaceHookTrustGrant、providerUpdateAccountConfig/RefreshRegistry、workspaceUpdateInteractionPreferences/ModelIoPreferences/OffPeakToolPolicy/DynamicWorkflowPolicy、workspaceGenerateText/CancelGenerateText、providerTestModelConnectivity、workspaceMcpTrust | `server.ts:855-895`                                                      |
| MCP App 与资源          | mcpList、mcpReadResource，以及 mcpUiOpen/Close/Validate/Call/Sampling/Cancel/Read/List/Subscribe/Register/Claim/Resolve 系列                                                                                                                                                                  | `server.ts:895-930`                                                      |
| 插件与引用目录          | pluginsList、pluginsReferenceCatalog(WithCategory)、pluginsListUiSurfaces、skillsReferenceCatalog、pluginsResolveSuggestedReference                                                                                                                                                           | `server.ts:931-940`、`957-959`                                           |
| 已保存工作流            | workflowsList/Get/UpdateMeta/Delete/Runs/Move/Save/ForRun                                                                                                                                                                                                                                     | `server.ts:941-956`                                                      |
| 插件管理                | pluginsSetEnabled、WorkspaceTrust、Overview、MarketplaceAdd/Remove/Update、Install/CancelOperation/Uninstall/Update/RestoreBuiltin/Configure/ResetConfig/Validate/Describe/ReadUserOptions/MentionItems                                                                                       | `server.ts:961-1034`                                                     |
| 诊断与统计              | processChildProcesses、runtimeCapabilities、usageStats、sessionDebug、sessionUsage                                                                                                                                                                                                            | `server.ts:969-971`、`1035-1039`                                         |

这些兼容方法与 V4 并存，共享 App/SessionStore 等底层能力；V4 不是对所有兼容方法的简单字符串替换。示例：usage 查询可以复用数据访问层但不经过会话投影（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:768-776`）。

## 9. 远程身份与跨 Environment 数据

`workspaceIdentity` 是业务身份，`workspacePath` 是实际文件/cwd。二者在 Source Server 间经过 mapper 的 incoming/outgoing 映射；反向 topic-resource 请求也需要把 Desktop stable identity 还原，防止同一 attachment 被当成跨 workspace（`packages/zcode-server-cli/src/server-core/http.ts:106-147`）。

Host attachment registry 在替换同 attachmentId 时先验证 scope，再创建新服务端口并释放旧端口；旧 remote generation 被清理（`packages/desktop/src/host/windowHostAttachmentRegistry.ts:58-120`）。Source settings attachment 只允许 Desktop，不允许 replayable 手机（同文件 `65-68`）。

## 10. 持久化数据映射

### 10.1 CLI 会话库

| 表族                                        | 数据与关系                                                                               | 证据                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `session`                                   | id、project/workspace、parent、目录、标题、权限、revert、创建/更新/compact/delete 等时间 | `apps/zcode-cli/packages/adapters/src/storage/session-store/migrations.ts:23-48` |
| `message`                                   | id、session_id、时间、JSON data；session 删除级联                                        | `migrations.ts:50-59`                                                            |
| `part`                                      | id、message_id、session_id、时间、JSON data；消息删除级联                                | `migrations.ts:61-71`                                                            |
| `todo`                                      | session + position 主键，content/status/priority/time                                    | `migrations.ts:73-84`                                                            |
| `session_entry`                             | 可扩展类型化事实：模型、执行状态、compact、checkpoint、激活等                            | `migrations.ts:86-97`                                                            |
| `permission`                                | project 级规则 JSON 与时间                                                               | `migrations.ts:99-104`                                                           |
| `input_history`                             | 项目/会话、正文、kind、时间与附件投影                                                    | `migrations.ts:106-118`                                                          |
| `session_target` / `session_target_next`    | goal、状态、运行轮与恢复事实                                                             | `migrations.ts:178-193`                                                          |
| `workflow_*`                                | 旧 expert/script workflow 的定义、run、activity、event                                   | `migrations.ts:256-362`                                                          |
| `session_task_link`                         | 父会话与子工作流的关联                                                                   | `migrations.ts:362`                                                              |
| `model_usage` / `turn_usage` / `tool_usage` | 模型、Turn、工具用量事实                                                                 | `migrations.ts:421-506`                                                          |
| `session_input`                             | admitted/promoted/discarded 等输入账本；用于重启对账                                     | `migrations.ts:722-796`                                                          |
| `dwf_*`                                     | 新动态工作流 run、actor、node、event                                                     | `migrations.ts:865-945`                                                          |
| `session_runtime_presence`                  | 运行实例存在性与恢复辅助                                                                 | `migrations.ts:1007`                                                             |

`projectInputHistoryAttachments` 对输入历史显式收窄类型，video 不进入该旧端口；image/pdf/file 保留 path/content（`apps/zcode-cli/packages/bootstrap/src/app/prompt-input.ts:25-41`）。读取历史时只有 `zcode-artifact://` 内容才需要重新物化（同文件 `79-101`）。

### 10.2 DWF 记录结构

`dwf_run` 保存 parent session、cwd、name、原始脚本、script hash、args、toolCallId、前驱、并发上限、用量、状态和结算（`apps/zcode-cli/packages/adapters/src/storage/session-store/migrations.ts:865-888`）。`dwf_actor` 保存 run/site/ordinal/name/persona/model/session；`dwf_node` 保存站点、actor 坐标、actorSeq、inputHash、输入、状态、结果、错误、stats 和转录边界（同文件 `892-928`）。`dwf_event` 以 `(run_id,sequence)` 唯一，payload 为 JSON（同文件 `933-945`）。

原始 `script_text` 是 resume 的比对基准，不是降阶后的函数体；引擎只在建新 run 时写元数据，resume 恢复既有行（`apps/zcode-cli/packages/dynamic-workflow/src/engine/engine.ts:267-328`）。终态和 result 使用同一 journal 更新，防止 completed 但结果丢失（`apps/zcode-cli/packages/adapters/src/storage/session-store/repositories/dwf-journal.ts:147-170`）。

### 10.3 Desktop tasks-index

任务索引独立于 CLI 会话库，包含 tasks、task_groups、task_group_members、视图顺序、workspace bootstrap、automations、automation_runs、off_peak_tasks（`packages/services/src/session/tasksDatabase/schema-v1.ts:3-148`）。Scheduler 只写调度承诺和运行台账；正文仍由 Agent 的会话库持有（`packages/desktop/src/scheduler/index.ts:1-10`）。

## 11. 遥测、日志与业务数据的分流

| 数据                              | 去向                                         | 是否成为会话事实                               | 证据                                                    |
| --------------------------------- | -------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| 模型正文、工具结果、权限、队列    | SessionEvent + SessionStore → V4 projection  | 是                                             | `core/runtime/methods/events.ts:83-111`                 |
| 事件 append 聚合                  | turn/type 聚合为低频 debug 统计              | 否                                             | `events.ts:151-193`                                     |
| 请求指标、Turn 归因、插件发现事实 | Gateway normalizer → Host 专用 emitter       | 否；旁路失败不阻断对话                         | `v4-gateway.ts:944-1000`                                |
| 进程/MCP/工具资源                 | Host → Main 的资源与遥测通道                 | 否；不给普通手机 attachment                    | `zcodeAgentConnectionScope.ts:971-1000`                 |
| 高频 NDJSON/流 chunk              | debug 日志或协议专用出口                     | 取决于事件是否显式持久化；日志本身不是业务事实 | `packages/services/AGENTS.md:5-17`                      |
| 本地 pending 命令线索             | Renderer localStorage，含 payload 或敏感摘要 | 否；只用于对账，不自动重放                     | `packages/ui/src/v4/pendingCommandRegistry.ts:113-181`  |
| 草稿/临时 UI                      | Composer/store 的本地作用域                  | 否；被接纳后才进入 Core                        | `packages/ui/src/v4/ConversationComposer.tsx:1691-1775` |

敏感交互的 pending 记录只保存稳定摘要，不把权限答案或 Hook 审核内容当作普通 prompt 重放（`packages/ui/src/v4/pendingCommandReplay.ts:20-55`、`72-80`）。V4 `snapshot` 中 plugin UI widget state 已不属于 CLI 会话事实（`packages/shared/src/zcode-protocol-v4/snapshot.ts:603-605`）。

## 12. 数据流完整性与失败边界

| 边界            | 不允许的静默结果                  | 实际处理                                                       | 证据                                                                                         |
| --------------- | --------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 附件上传        | 服务端跳过片、Base64 损坏仍成功   | invalid progress/invalidBase64；已 begin 则 abort              | `packages/ui/src/v4/attachmentUploadTransaction.ts:161-210`                                  |
| 本地/远端工作区 | 同路径远端会话误回落本机          | remoteSessionId/identity 精确选择；缺失返回 disconnected error | `packages/ui/src/hooks/useWorkspaceServices.tsx:23-74`                                       |
| 用户输入        | ACK 丢失被当成未执行并自动重发    | 持久 pending 线索 + commands/query + transcript 对账           | `packages/ui/src/v4/pendingCommandRegistry.ts:113-181`                                       |
| 队列提升        | 已消费输入但 transcript 无消息    | session_input promotion 与 message/parts 同事务                | `core/runtime/methods/message-persistence.ts:162-200`                                        |
| 模型工具        | Provider 已执行工具被本地重复执行 | 过滤 providerToolRounds 对应调用                               | `core/runtime/methods/turn-model-step.ts:602-611`                                            |
| 工具副作用      | Stop 后实际文件改动没有恢复记录   | checkpoint 收尾不沿用已取消的 turn signal                      | `core/runtime/methods/tools.ts:225-288`                                                      |
| 会话恢复        | 软删除会话被复活                  | resume 前置拒绝                                                | `core/runtime/methods/resume.ts:93-102`                                                      |
| V4 帧           | 分片、epoch 或序号断裂仍拼接      | fail closed → resync/snapshot                                  | `ui/v4/conversationProjectionStore.ts:919-1004`                                              |
| DWF 恢复        | 不同脚本复用旧站点结果            | scriptHash 二次校验与结构化拒绝                                | `bootstrap/app/dynamic-workflow-run-submit.ts:467-480`；`dynamic-workflow/engine.ts:296-313` |
| RPC 连接结束    | pending RPC 永不 settle           | ChannelClient dispose 全部拒绝                                 | `packages/rpc/src/channelClient.ts:265-290`                                                  |

## 13. 数据流覆盖说明

本卷覆盖主输入、命令、上下文、附件、模型、工具、子代理、事件、V4 投影、RPC、远程身份、两类 SQLite、后台调度与遥测数据。每个数据类别都有当前源码的类型、转换函数和失败边界；对全部事件名、V4/兼容协议方法族进行了归组。

未逐字段复制所有第三方插件 manifest 和所有 Provider 私有 payload；这些在各自 adapter 边界校验后进入上述通用通道。逐条条件、锁、代际和状态转换见[控制流详卷](06-control-flows.md)，进程与启动差异见[运行方式详卷](04-runtime-surfaces.md)。
