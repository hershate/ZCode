# 10 · 协议数据字典：嵌套字段、行模型与语义不变量

## 0. 阅读规则

本卷展开 [07-protocol-specification.md](07-protocol-specification.md) 中引用的共享对象，包括 legacy 会话正文、V4 行、输入 intent、workflow 投影、权限/审核、App Control、MCP Apps 和 Browser 结果。

- `strict` 只用于源码确实调用 `.strict()` / `.strictObject()` 的对象；普通 `z.object()` 不在这里误写成 strict。
- `field?` 是 optional；`field:null` 是 nullable；`default` 是解析时补值。`unknown` 不表示缺少业务约束，可能是由其他层或领域实现继续校验。
- “语义不变量”可能是 producer/reducer 的约定，不一定是 Zod schema 能机械拒绝的条件；两者分别注明。

## 1. 公共标识、trace 与 WorkspaceRef

| 对象                 | 字段与类型                                                                                                                       | 证据                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `ZCodeProtocolTrace` | `traceId?:string`、`parentId?:string`、`spanId?:string`、`traceparent?:string`，均非空，strict                                   | `packages/shared/src/zcode-protocol/trace.ts:1-11`             |
| `ZCodeWorkspaceRef`  | `workspacePath:nonEmpty`、`workspaceIdentity?:nonEmpty`、`remoteSessionId?:nonEmpty`、`workspaceKey:nonEmpty`，strict            | `packages/shared/src/zcode-protocol-legacy-types.ts:36-43`     |
| `ModelSelection`     | `providerId:trimmed nonEmpty`、`modelId:trimmed nonEmpty`、`options?:{reasoningLevel?:trimmed nonEmpty}`；两层 strict            | `packages/shared/src/model-selection.ts:1-17`                  |
| `ModelExecution`     | `memoryExtraction?:"skip"`、`selectionScope:"execution"`、`offPeak?`、`requestAuth?`、`subagents?`、`selectionFallback?`，strict | `packages/shared/src/model-execution.ts:14-75`                 |
| `AttachmentRef`      | `ref:string`、`fileName:string`、`mime:string`、`bytes:number`、`sourceKind?`、`messageCount?:int≥0`、`previewRef?`，strict      | `packages/shared/src/zcode-protocol-v4/attachment-ref.ts:4-17` |

`ModelExecution.offPeak = {executionId,ticketId,providerErrorCode}`；`requestAuth` 可含 apiKey/apiKeyId/accountScope/headers；`subagents={foregroundModel:"submission",background:"deny"|"allow"}`；`selectionFallback={providerId,rules:[{reason,providerErrorCode?}],target?:ModelSelection}`。`reason` 只接受 highspeed_card_expired、highspeed_request_failed、highspeed_selection_unavailable。`packages/shared/src/model-execution.ts:19-71`

`requestAuth` 等字段是敏感执行材料。本报告只记录字段名和流向，不记录实际值。

## 2. Legacy 会话、消息与 part 的完整结构

### 2.1 SessionInfo 与状态词表

`ZCodeSessionInfo`：`sessionId`、`directorySessionId?`、`workspace`、`parentSessionId?`、`traceId?`、`sessionKind`、`title`、`titleSource?`、`mode`、`status`、`model?`、`target?:Goal|null`、`createdAt`、`updatedAt`，strict。`packages/shared/src/zcode-protocol-legacy-types.ts:148-166`

| 字段                | 闭集                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `sessionKind`       | interactive、fork、selection_side_chat、workflow_parent、workflow_child、subagent_child、nested_workflow_child |
| `mode`              | plan、build、edit、yolo、guarded、auto                                                                         |
| `status`            | idle、running、waiting、paused、completed、error                                                               |
| `titleSource`       | default、first_input、generated、custom                                                                        |
| `deliveryKind`      | desktop-continuous、web-remote-replayable                                                                      |
| `messageVisibility` | user-visible、model-only                                                                                       |

`subagent_child`、`workflow_child`、`nested_workflow_child` 是只读 Agent 会话；`selection_side_chat` 是辅助对话但仍可继续输入；fork 和 workflow_parent 即使有 parentSessionId 也不沿父链改项目。`packages/shared/src/zcode-protocol-legacy-types.ts:85-103`

Legacy `Goal` 包含 sessionId/targetId/objective/summaryTitle?、status=`active|paused|budget_limited|complete`、tokenBudget、tokensUsed、timeUsedSeconds、activeInputId?、activeRunStartedAtMs?、activeRunLastSeenAtMs?、createdAt/updatedAt。`summaryTitle` 可 null 且默认 null，用于旧记录恢复。`packages/shared/src/zcode-protocol-legacy-types.ts:105-123`

### 2.2 Message info

公共 time 为 `{created:int≥0,completed?:int≥0}`；TokenUsage 为可选 total + 必填 input/output/reasoning + `{cache:{read,write}}`。`packages/shared/src/zcode-protocol-legacy-types.ts:181-200`

| role      | 字段                                                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| user      | messageId、sessionId、role=user、time、agent、model?、system?、tools?:Record<string,bool>、synthetic?、source?、visibility?、semantics?、metadata?  |
| assistant | messageId、sessionId、role=assistant、time、parentMessageId、agent、model?、path:{cwd,root}、cost、tokens、finish?、error?、semantics?、structured? |

均为 strict；完整定义：`packages/shared/src/zcode-protocol-legacy-types.ts:225-270`。

`MessageSemantics` 为：

- origin：real_user、agent_runtime、system、migration、import；
- kind：user_prompt、slash_command、system_reminder、background_notification、subagent_notification、todo_reminder、rewind_notice、fork_notice、timeline_event、compact_summary、shared_context、assistant_response；
- 可选 source/commandName；
- uiVisibility：visible/hidden/debug；
- providerVisibility 与 transcriptVisibility：visible/hidden。

证据：`packages/shared/src/zcode-protocol-legacy-types.ts:201-224`。

### 2.3 MessagePart 判别联合

所有 part 都有 partId/sessionId/messageId；完整 union 为 `MessageWithParts={info,parts[]}`。`packages/shared/src/zcode-protocol-legacy-types.ts:271-275`、`packages/shared/src/zcode-protocol-legacy-types.ts:469-475`

| type        | 额外字段                                                                     |
| ----------- | ---------------------------------------------------------------------------- |
| text        | text、synthetic?、ignored?、metadata?                                        |
| reasoning   | text、metadata?                                                              |
| file        | mime、filename?、url、metadata?                                              |
| tool        | callId、tool、state、metadata?                                               |
| step-start  | snapshot?                                                                    |
| step-finish | reason、snapshot?、cost、tokens                                              |
| snapshot    | snapshot                                                                     |
| patch       | hash、files:string[]                                                         |
| compaction  | auto、reason?、summaryMessageId?、metadata?                                  |
| timeline    | timelineType、display 以及 compact/goal/fork/model/worktree 对应的可选元数据 |
| subagent    | prompt、description、agent、model?、command?                                 |
| agent       | name                                                                         |
| retry       | attempt、error                                                               |

逐字段来源：`packages/shared/src/zcode-protocol-legacy-types.ts:324-467`。

Tool state：

| status    | 额外字段                                               |
| --------- | ------------------------------------------------------ |
| pending   | input:Record、raw:string                               |
| running   | input、title?、metadata?、startedAt                    |
| completed | input、output、title、metadata、startedAt、completedAt |
| error     | input、error、metadata?、startedAt、completedAt        |

`packages/shared/src/zcode-protocol-legacy-types.ts:276-314`

### 2.4 Runtime 与用量对象

- `SessionRuntimeState`：eventSeq、stateRevision、deliveryKind?、activeTurnId?、activeTurnKind?=regular/compact/rewind、pendingRequestIds[]、apiRetry?、contextUsage?、goalVerifications?、goalVerificationTimeline?。`packages/shared/src/zcode-protocol-legacy-types.ts:476-546`
- `ContextUsage`：used、size、cost?:`{amount,currency}` 或 null、cache?、breakdown?。breakdown 项是 `{source,chars}`，source 为 system_prompt/meta_user_context/skills/tool_prompt/system_tool_schemas/mcp_tool_schemas/messages。`packages/shared/src/zcode-protocol-legacy-types.ts:486-531`
- `SessionStateSnapshot` 由 protocol、session、settings、projection、runtime、messages 和可选 goalStats/todos/todoGroups/slashCommands 组成。`packages/shared/src/zcode-protocol/index.ts:1462-1481`

## 3. V4 输入 intent 与提交解析

### 3.1 ConversationInputIntent 全字段

| 字段                  | 类型 / 语义                                                                             |
| --------------------- | --------------------------------------------------------------------------------------- |
| `inputOrigin?`        | desktop 或 mobile，由可信 Host 注入                                                     |
| `botGroupSource?`     | 共享 Bot group 来源                                                                     |
| `conversationQuotes?` | 选区引用数组                                                                            |
| `sourceCommandId`     | 非空命令身份                                                                            |
| `queueItemId`         | 非空队列项身份                                                                          |
| `clientId`            | 非空客户端身份                                                                          |
| `kind`                | sendText、sendGoalCommand、compact                                                      |
| `text`                | 输入正文                                                                                |
| `attachments`         | AttachmentRef[]，默认 `[]`                                                              |
| `modelSelection?`     | 本次完整模型选择                                                                        |
| `mode?`               | build/edit/plan/yolo/guarded                                                            |
| `planEnabled?`        | 独立 Plan 状态                                                                          |
| `genUiContext?`       | Gen UI 模型上下文                                                                       |
| `sharedContextRefs?`  | 最多一个 `{kind:"shared_context_import",context_id}`                                    |
| `delivery`            | requested=auto/startNow/queue/guide；admitted=startNow/queue/guide；fallbackReasonCode? |
| `order`               | admissionSeq:int≥0、queuePosition?:int≥0                                                |
| `steer`               | state=notRequested/submitting/steering/guided/fellBack、reasonCode?                     |
| `dispatch`            | state=admitted/queued/reserved/promoting/drained、reservationId?                        |
| `admittedAt`          | timestamp                                                                               |
| `highspeed?`          | Highspeed 消息元数据                                                                    |
| `provenance?`         | `{sourceCommandId,queueItemId?,clientId?}`                                              |
| `source?`             | 输入来源判别联合                                                                        |

整个 intent 为 strict；queue/guide/runtime/transcript 共用同一对象，不能各层自行重建。`packages/shared/src/zcode-protocol-v4/input-intent.ts:65-130`

`source` 的分支：

- `{kind:"pluginUi",pluginId,toolCallId}`；
- `{kind:"session",sessionId,title?}`，title 只兼容旧记录，新数据不再写；
- `{kind:"genUi",path,title?}`；
- `{kind:"extension",pluginId}`，只能由扩展网关注入。

`packages/shared/src/zcode-protocol-v4/input-intent.ts:19-63`

### 3.2 可见 slash 到输入类型的映射

`parseV4VisibleSlashCommand` 只在无附件/上下文附件时识别内建形式：compact/compress→compact；goal/target 空参数→emptyGoal；goal resume→resumeGoal；pause/clear/show→unsupportedGoal；其余非空目标→sendGoalCommand。`packages/shared/src/zcode-protocol-v4/submission.ts:29-51`

`/side` 和 `/btw` 需要非空 text 且命令在 enabledCommandNames 内，才映射为 createSelectionSideSession；否则回退普通 sendText。`packages/shared/src/zcode-protocol-v4/submission.ts:53-97`

编辑时 replacementKind 可为 sendText/sendGoalCommand/compact/resumeGoal/createSelectionSideSession；未提供时按原文与 originalKind 走兼容映射。`packages/shared/src/zcode-protocol-v4/submission.ts:74-121`

### 3.3 选区引用

`conversationQuote` 字段：text≤8000、path?、senderName?、senderId?、messageId?、sentAt?:datetime、comment?≤2000、agent?≤200。数组长度的限制不是条数上限，而是所有 quote.text 长度合计≤16000。`packages/shared/src/conversationSelection.ts:1-27`

进入模型的选区块只选择 path/text/agent/comment，senderId/messageId 等内部身份不进入该 JSON；格式为 `# userselect:` + `userselect` fenced JSON。`packages/shared/src/conversationSelection.ts:29-49`

## 4. V4 ConversationRow 逐字段字典

### 4.1 RowBase 与行序号

所有 wire 行共享：

- `rowId:number`、`turnId:string`；
- `entityId?:string`、`productTurnId?:string`；
- `visibility?:"visible"`；
- `createdAt:timestamp`、`createdAtSeq:number`；
- `actions?:{canFork?:true,canEdit?:true,canRetry?:true,canRewindFiles?:true,editDisposition?:"rewind"|"fork"}`。

`rowId` 的单调与永不复用由投影实现保证；schema 没有调用 `int()`，所以不能声称 Zod 会拒绝所有非整数 rowId。`packages/shared/src/zcode-protocol-v4/rows.ts:16-40`

### 4.2 turnHeader

额外字段：

| 字段组       | 内容                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------- |
| 来源         | origin=userInput/backgroundResult/goalContinuation/editRerun/workflowLaunch；originMeta?；workflowLaunch? |
| 执行         | executionKind?=agent/controlOnly；sourceCommandId?；historyRoundCount?                                    |
| 状态         | state=running/completedSuccess/completedInterrupted/failed；startedAt、endedAt?                           |
| 工时与 token | activeMs?、outputTokens?、modelDurationMs?、toolDurationMs?、otherDurationMs?                             |
| guide 工作段 | workSegments?:`{segmentId,triggerEntityId?,startedAt,endedAt?,activeMs?}[]`                               |
| 文件摘要     | fileChanges?:`{version?,discontinuous?,additions,deletions,files,state?:active/reverted}`                 |

`activeMs` 的“排除权限/输入/verifier 等待”是 producer 语义；schema 只校类型。`packages/shared/src/zcode-protocol-v4/rows.ts:57-118`

### 4.3 userInput

字段为 `inputKind?:sendText/sendGoalCommand`、`inputOrigin?`、`botGroupSource?`、`conversationQuotes?`、`modelSelection?`、`mode?`、`planEnabled?`、`text`、`epilogueStart?`、`origin`、`originMeta?`、`workflowLaunch?`、`guided?:true`、`sourceCommandId?`、`rootSourceCommandId?`、`clientId?`、`highspeed?`、`attachments?`、`source?`。

origin 为 realUser/backgroundResult/goalContinuation/mailbox/synthetic/workflowLaunch；originMeta 可含 backgroundSource=bash/subagent/workflow、workId?、senderSessionId?、senderLabel?。`rootSourceCommandId` 用于 edit/retry 后仍定位 canonical 根，不能换成最新一次命令 ID。`packages/shared/src/zcode-protocol-v4/rows.ts:120-176`

### 4.4 assistantText、reasoning、subagent

| kind          | 字段                                                                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| assistantText | assistantResponseId?、text、state=streaming/complete/interrupted/failed、model?、feedback?=like/dislike                                                   |
| reasoning     | assistantResponseId?、text、state=streaming/complete/interrupted、durationMs?                                                                             |
| subagent      | parentToolCallId?、subagentType、status=running/success/failed/cancelled、summaryText、childSessionId?、backgrounded?:true、workId?、startedAt?、endedAt? |

`assistantResponseId` 把同一模型响应的 reasoning、正文与工具关联；`childSessionId` 允许下钻独立 child topic，不把 child rows 内嵌父行。`packages/shared/src/zcode-protocol-v4/rows.ts:178-203`、`packages/shared/src/zcode-protocol-v4/rows.ts:277-293`

### 4.5 toolCall

字段为 assistantResponseId?、toolCallId、toolName、status、inputText、input?、cuaApp?、output?、display?、error?、progress?、outputPreview?、approvalInteractionId?、backgrounded?:true、workId?、startedAt?、endedAt?。

status 闭集：inputStreaming、pendingApproval、running、success、error、cancelled。`display` 使用 `.catch(undefined)`，装饰载荷失败只使该卡退化为无 display；`status=error 必带 error` 是实现语义，当前对象本身没有对应 superRefine。`packages/shared/src/zcode-protocol-v4/rows.ts:205-246`

### 4.6 artifact、hookInvocation、timelineMarker

- artifact：artifactVersionId、logicalArtifactKey、displayName、artifactType=pdf/pptx/docx/xlsx/image/html/md/text、mimeType、sizeBytes、sha256、ref、state=current。公开分享必须把本地 ref 替换为公开 artifact 引用。`packages/shared/src/zcode-protocol-v4/rows.ts:248-275`
- hookInvocation：hookInvocationId、hookEventName、hookCount、state、startedAt、endedAt?、durationMs?、lane=assistantWork/toolBefore/toolAfter、anchorToolCallId?、executions[]。事件名为 SessionStart/UserPromptSubmit/PreToolUse/PermissionRequest/PostToolUse/PostToolUseFailure/Stop。`packages/shared/src/zcode-protocol-v4/rows.ts:295-355`
- timelineMarker：sourceCommandId?、lane?=assistantWork/turnTailBoundary/lightBoundary、marker。marker type 为 compact/forkNotice/forkCreated/modelChange/worktreeCreated/goalSet/goalVerify/retryNotice/checkpointRestored；modelChange 有两代结构。`packages/shared/src/zcode-protocol-v4/rows.ts:357-453`

### 4.7 unreadable 是消费端占位而非生产行

严格 wire union 解析失败时，snapshot.window 和 rows/range 可把一行降级为 `{kind:"unreadable",rowId,turnId,createdAt,createdAtSeq,sourceKind}`；不保留 entityId/productTurnId/actions 等不可信偏斜字段。deltas 不走该降级，因为丢一条 delta 会破坏状态一致性。`packages/shared/src/zcode-protocol-v4/rows.ts:472-535`

## 5. ToolOutput、展示载荷与有界化

### 5.1 通用工具输出

`ToolOutput = {text:string,display?:ToolResultDisplay,truncated?:{totalBytes:number,ref:string}}`；display 使用 catch 降级。`ToolProgress={bytes?,previewLine?,fraction?:0..1,total?,message?≤200,updatedAt}`。`packages/shared/src/zcode-protocol-v4/toolDisplay.ts:156-199`

`ToolResultDisplay` 的成员包括：

| kind                   | 核心字段                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bash_output            | 共享 Bash 展示 schema                                                                                                                                      |
| file_diff              | filePath、additions、deletions、structuredPatch、hunk lines、truncated?                                                                                    |
| local_agent_message    | status=success/failed、error?、message?                                                                                                                    |
| task_stop              | taskId、taskType、command?、message、truncated?                                                                                                            |
| task_output            | retrievalStatus=success/not_ready/timeout、taskStatus?、output?≤2000、truncated?                                                                           |
| respond_to_coordinator | status=success/failed                                                                                                                                      |
| cua                    | schemaVersion=1、toolName、status、历史 input?、structuredContent?、text?、errorCode?、suggestedAction?、permissionStatus?、targetApp?、media?、truncated? |
| mcp_tool               | serverName、toolName、description?、unavailable?.code、ui?                                                                                                 |
| create_workflow        | ok、errorCount、diagnostics[]、causalityGraph?、truncated?、fill?                                                                                          |
| workflow observation   | GetWorkflowRun、ListWorkflowRuns、EvalWorkflowSnippet、SavedWorkflowList、ListModels、ResumeWorkflowRun 等共享 schema                                      |

成员与限制：`packages/shared/src/zcode-protocol-v4/toolDisplay.ts:20-153`。`toolCallDisplaySchema` 另含 node_repl_images/task_output/respond_to_coordinator/mcp_tool 与 workflow 观察分支。`packages/shared/src/zcode-protocol-v4/toolDisplay.ts:205-292`

### 5.2 CreateWorkflow display 的完整形状

`{kind:"create_workflow",ok,errorCount,diagnostics:[{line,column,code,message}],causalityGraph?,truncated?,fill?}`；diagnostics 最多 100 条，message≤2048。`fill={siteId,name,draftPath?,line?}`。`packages/shared/src/zcode-protocol-v4/create-workflow-display.ts:169-202`

`causalityGraph` 字段：steps、lanes、participants、handoffs、phases?、phaseEdges?、phaseStreams?、holes?、exits?、sink?、truncated?。step 含 id/kind=ask|world-read|hole/label/labelPattern?/line?/column?/lane/lanes?/source?/phase?/repeat?/fill?；边只有 from/to/back?:true。`packages/shared/src/zcode-protocol-v4/create-workflow-display.ts:20-164`

“字段缺失时的降级”由各自 producer/consumer 处理，不能从对象存在就推断每条边的语义都经 Zod 额外校验。

## 6. WorkflowRun 状态、日志与通知

### 6.1 RunState 全字段

`workflowRunsState={revision:int≥0,runs:WorkflowRun[]}`，最多 8 个 run。`packages/shared/src/zcode-protocol-v4/workflow-runs.ts:585-589`

| 字段组     | 字段                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 身份与终态 | runId、toolCallId?、status=pending/running/completed/errored/stopped、stopReason?=user/model/provider/interrupted/superseded |
| lineage    | resumedFrom?、supersededBy?                                                                                                  |
| 结果       | usage、error?、resumable?:true、resultPreview?、lastEventSequence                                                            |
| 表         | actors[]、nodes[]、reports?、pendingQuestions?、artifacts?、phases?、holes?、unlistedByPhase?                                |
| 并发与模型 | concurrency?、concurrencyCeiling?、subagentModel?                                                                            |
| 阶段轨道   | currentPhase?、phaseNames?、phaseAlongside?、phaseHoles?                                                                     |
| 截断       | truncated?                                                                                                                   |

逐字段：`packages/shared/src/zcode-protocol-v4/workflow-runs.ts:419-582`。

嵌套对象：

- `usage={spentTokens,nodesUsed,nodesUnlisted?,nodesUnlistedSettled?}`；
- `actor={siteId,ordinal,name?,sessionId?,status=waiting/running/completed,phaseName?,model?}`；
- `node={siteId,ordinal,kind?:ask/world-read,phase=queued/dispatched/executing/waiting/repairing/nudged/settled,outcome?,cached?,actorSiteId?,actorOrdinal?,phaseName?,instructionsHead?,turn?,toolCalls?,lastTool?}`；
- `report={siteId,ordinal,preview,artifactId?}`；
- `pendingQuestion={qid,actorSiteId?,actorOrdinal?,actorName?,question,context?,askedAt?}`；
- `hole={siteId,ordinal,name,type?,prompt?,state=waiting/filled,since?,filledAt?,filledBy?}`；
- `concurrency={key?,cap,ceiling,limit?,cooldownMs?}`；
- `phase={name,rounds}`；`unlistedByPhase={phaseName?,actors,actorsSettled?,actorsFailed?,settled}`。

来源：`packages/shared/src/zcode-protocol-v4/workflow-runs.ts:140-417`。

旧消费者 actor/node 上限为各 256；新协议各 1,024，但总 entries 预算 6,144。运行时最多 8 run、64 report、32 pending question、32 artifacts、32 phase/hole。`packages/shared/src/zcode-protocol-v4/workflow-runs.ts:14-133`

### 6.2 后台通知元数据

`BackgroundResultOriginMeta={backgroundSource:bash/subagent/workflow,workId,title,workflowNotification?,workflowBlocked?,subagentResult?}`。workflowNotification 的 kind 为 terminal/escalation/hole/stall；workflowBlocked 是独立可选键，用于兼容旧消费者，不是 union 新成员。`packages/shared/src/zcode-protocol-v4/workflow-row-meta.ts:12-130`

- terminal：status、stopReason?、summary、result?、resultForm?、resultTruncated?、error?、reports?、artifacts?、artifactsTruncated?、durationMs?；
- escalation：qid、actor、question、context?、askedAt?；
- hole：siteId、ordinal、name、type、prompt?、draftPath?、line?、before?、after?、reachedAt?；
- stall：sinceMs、reason?、cap?；
- blocked：questions、holes、sinceMs；
- subagentResult：status=completed/failed/killed、error?。

### 6.3 直接启动/修订元数据

`workflowLaunchMeta={runId,toolCallId,name?,scope?,path?,args?,description?,display?,script?,amend?}`；`amend={predecessorRunId?,subagentModel?:{from?,to?},maxConcurrency?:{from?,to?},ceiling?}`。`packages/shared/src/zcode-protocol-v4/workflow-row-meta.ts:132-208`

## 7. 权限、Hook 审核与插件安装交互

### 7.1 通用权限响应

`PermissionResponse={decision:allow/deny/escalate/modify,reason?,modifiedInput?,permissionUpdates?}`；update 当前为 `{type:"addRules",behavior:allow/deny/ask,rules:[{toolName,ruleContent?}]}`，至少一条。`packages/shared/src/zcode-protocol-legacy-types.ts:44-74`

V4 pendingInteraction 公共字段为 interactionId、kind=permission/userInput/workspaceHookReview/pluginInstall、anchorRowId:null|number、createdAt、autoResolution?、payload。kind 与 payload.kind 必须一致；Hook/PluginInstall 不可带 AskUserQuestion autoResolution。`packages/shared/src/zcode-protocol-v4/snapshot.ts:347-391`

### 7.2 Workspace Hook Review

命令 target 为 `{sessionId,taskId,runId,remoteSessionId?,workspaceIdentity,bundleDigest,reviewFlowId,generation,interactionId}`；审核 payload 还含 workspaceLabel、createdAt、deadlineAt、sourceFiles[]、summary、items[]、warningCode=workspace_hooks_execute_code。`packages/shared/src/zcode-protocol-v4/workspace-hook-review.ts:33-48`、`packages/shared/src/zcode-protocol-v4/workspace-hook-review.ts:79-139`

每个 item：reviewItemId、event、matcher?、type=command/process、displayName、displayCommand、sourcePath、resolvedTimeoutMs、resolvedMaxOutputBytes、executionMode=foreground/background、configuredEnabled、editable、trustState。trustState 为 not_applicable/pending_trust/trusted_persistent/blocked_untrusted/blocked_policy/revoked/stale_digest。`packages/shared/src/zcode-protocol-v4/workspace-hook-review.ts:9-18`、`packages/shared/src/zcode-protocol-v4/workspace-hook-review.ts:110-136`

schema 会检查 deadline 不早于 createdAt、hookCount=items.length、eventCount=不同 event 数、pendingCount=指定待审 trustState 数和 reviewItemId 唯一。`packages/shared/src/zcode-protocol-v4/workspace-hook-review.ts:140-178`

信任/撤销的输入：trust_selected 需要非空且唯一的 reviewItemIds；revoke 可用普通 flow target+reviewItemIds，也可用 session/workspace/bundleDigest/hookDeclarationDigests；request review 只需 session/workspace/bundleDigest 等。`packages/shared/src/zcode-protocol-v4/workspace-hook-review.ts:20-77`

### 7.3 PluginInstall

`{kind:"pluginInstall",pluginId,name,displayName?,displayNameI18n?,description?,descriptionI18n?,icon?,reason,action=install/enable,scope=user/workspace,toolCallId}`，strict。pluginId 还需满足 discoverable official plugin 判定。`packages/shared/src/zcode-protocol-v4/pluginInstall.ts:96-113`

本地化 map 最多 16 项、key≤64、单值≤4000 字符且 JSON≤4096 bytes、map JSON≤24KiB；producer 还按支持语言优先保留并处理 UTF-16 截断边界。`packages/shared/src/zcode-protocol-v4/pluginInstall.ts:5-95`

## 8. App Control / Session Control 的完整参数和结果

### 8.1 两层 schema：工具面与端口面

通用 `withSessionTarget` 规则：端口可接 `session` 或 `sessionId` 恰好一个；工具面只接 sessionId，防止模型伪造嵌套完整引用。写操作端口收 requestId，工具面改成可选 retryOf，由可信执行上下文注入真实 requestId。`packages/session-control/src/contract/common.ts:77-150`

SessionRef 分 CLI 与 App：

- CLI scope：`{kind:"cli",workspacePath,workspaceIdentity?}`；session 再加 sessionId；
- App project：`{kind:"app",projectId,sourceServerId?}`；
- App workspace：`{kind:"app",workspacePath,workspaceIdentity?,sourceServerId?}`；session 另加 sessionId/project?；
- App scope 另有 host/project/workspace 三种。

`packages/session-control/src/contract/common.ts:3-74`

### 8.2 每个操作的参数

| 操作               | CLI 工具面                                                                       | App 工具面 / 可信端口补充                                                     |
| ------------------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| listProjects       | CLI 无此操作                                                                     | query?                                                                        |
| listSessions       | query?、cursor?、limit?                                                          | project?、archived=exclude/include/only 默认 exclude、query?、cursor?、limit? |
| readSession        | sessionId、view=summary/messages、cursor?、limit?                                | 同 CLI；端口可带完整 App session                                              |
| createSession      | prompt、model?、retryOf?                                                         | project、prompt、model?、retryOf?；可信客户端端口可加 mode=build/guarded/yolo |
| forkSession        | sessionId、atMessage、retryOf?                                                   | 同 CLI                                                                        |
| sendToSession      | sessionId、prompt、retryOf?                                                      | 同 CLI；可信客户端端口可加 model                                              |
| waitSessions       | 1–100 个 `{sessionId,commandId}`、mode=any/all、timeoutMs 默认 30000/最大 300000 | 同 CLI；端口允许 session 与 sessionId 同时存在但必须一致                      |
| interruptSession   | sessionId、expectedExecutionId、retryOf?                                         | 同 CLI                                                                        |
| renameSession      | sessionId、title、retryOf?                                                       | 同 CLI                                                                        |
| openSession        | 无                                                                               | sessionId；uiTarget 由可信上下文决定，不开放给模型                            |
| setSessionArchived | 无                                                                               | sessionId、archived、retryOf?                                                 |
| setSessionPinned   | 无                                                                               | sessionId、pinned、retryOf?                                                   |

字段来源：`packages/session-control/src/contract/cli.ts:39-68`、`packages/session-control/src/contract/app.ts:42-110`、`packages/session-control/src/contract/observation.ts:92-152`。

### 8.3 结果结构与跨字段不变量

| 结果              | 字段 / 不变量                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| SessionSummary    | session、title、status=unknown/idle/running/needs_attention、availableActions[]、updatedAt?、executionId?、archived?、pinned? |
| ListSessions      | sessions[]、nextCursor?；App 还返回 searchScope                                                                               |
| ReadSession       | summary 分支含 view+summary；messages 分支含 view+session+messages[]+nextCursor?                                              |
| SendToSession     | requestId、session、operation、admission=accepted/rejected/unknown、delivery=start_now/queued/none/unknown、reason?           |
| CreateSession     | requestId、creation=created/rejected/unknown、firstInput、delivery、session?、operation?、reason?                             |
| ForkSession       | status=created/rejected/unknown、session?、requestId、reason?                                                                 |
| Mutation          | status=applied/rejected/unknown、requestId、reason?                                                                           |
| OpenSession       | status=opened/unavailable、uiTarget?、reason?                                                                                 |
| OperationSnapshot | operation、epoch、revision、status、executionId?、reason?、attention?                                                         |
| WaitSessions      | status=completed/timed_out/cancelled/unknown、operations[]                                                                    |

证据：`packages/session-control/src/contract/results.ts:11-130`、`packages/session-control/src/contract/observation.ts:18-75`、`packages/session-control/src/contract/observation.ts:155-162`。

机械跨字段检查：accepted input 只能 delivery=start_now/queued/unknown；rejected 只能 none；unknown 只能 unknown。created session 必须有 session；accepted firstInput 必须 creation=created 且有 operation；有 operation 必有 session；created fork 必有 session。`packages/session-control/src/contract/results.ts:52-126`

App 的 searchScope 为 `{scopes:AppScope[],unavailableSources:[{sourceServerId,reason}]}`，用于解释真实搜索范围。`packages/session-control/src/contract/app.ts:111-127`

### 8.4 错误与授权

稳定错误码：invalid_input、invalid_output、forbidden、self_wait、unavailable、conflict、cancelled、observation_invalid。`packages/session-control/src/contract/common.ts:248-266`

授权返回 `{scope,fence}`；预检和最终提交都必须校验，模型不能从 JSON 构造 trusted context。OperationFeed 的 initial 与 updates 必须同水位；只交付同 epoch 且严格递增 revision，断连/换代/丢事件必须显式 invalidated。`packages/session-control/src/contract/common.ts:171-239`、`packages/session-control/src/contract/observation.ts:77-91`

## 9. MCP Apps 的嵌套协议与限制

### 9.1 实例与采样

`McpAppInstance={runtimeId,generation:int>0,appIdentity:64hex,token}`，strict。`packages/shared/src/mcp-apps/instance.ts:1-12`

Sampling 请求字段：messages[]（role=user/assistant，content 为 text/image block 或非空数组）、systemPrompt?、maxTokens、includeContext?:"none"、modelPreferences?、metadata?、\_meta?。仅开放宿主实现的子集。`packages/shared/src/mcp-apps/sampling.ts:20-102`

- text block：text、annotations?、\_meta?；
- image block：mimeType=png/jpeg/webp、Base64 data、annotations?、\_meta?；
- annotations：audience?=user/assistant[]、priority?:0..1、lastModified?；
- preferences：hints?≤16、cost/speed/intelligencePriority?；
- 默认总内容/元数据预算 8 MiB，最多 64 blocks，图片单张≤4 MiB；
- 结果为 `{role:"assistant",model,content:{type:"text",text},stopReason}`。

来源：`packages/shared/src/mcp-apps/sampling.ts:4-115`、`packages/shared/src/mcp-apps/contract.ts:139-143`

### 9.2 App-Provided Tools

描述符：`{name,title?,description?,inputSchema:{type:"object",...},outputSchema?,annotations?}`；annotations 为 title?/readOnlyHint?/destructiveHint?/idempotentHint?/openWorldHint?。`packages/shared/src/mcp-apps/appTools.ts:45-69`

每实例最多 50 个工具；schema≤64KiB；claim 5 秒、call 30 秒；结果≤10MiB；模型参数≤1MiB；模型名为 `app__<server>__<tool>` 的清洗结果。`packages/shared/src/mcp-apps/appTools.ts:10-43`

调用结果：`{content:Record<string,unknown>[],structuredContent?,isError?,_meta?}`；投递载荷含 activity?/cancelled?/callId/toolName/arguments。`packages/shared/src/mcp-apps/appTools.ts:132-148`

### 9.3 插件 UI 资源与沙箱注册

ZCode 自有扩展键包括 `zcode/csp`、`zcode/widgetState`、`zcode/resourceSubscribe`、`zcode/surface`、`zcode/nestedFrames`；官方 `ui/*` 握手仍由 `@modelcontextprotocol/ext-apps` 定义。`packages/shared/src/mcp-apps/contract.ts:1-35`、`packages/shared/src/mcp-apps/contract.ts:150-170`

`mcpToolDisplayUi` 字段：pluginId、resourceUri、preferredDisplayMode?、prefersBorder?、csp?、structuredContent?、widgetMeta?、content?、truncated?、truncatedBytes?、isError?:true、showInline?:true、surface?。`packages/shared/src/mcp-apps/schemas.ts:51-78`

沙箱注册公共字段：instance、requestId、workspacePath?/workspaceIdentity?、ownerWebContentsId、scopeId、html、csp?、cspRelaxations?、permissions?、prefersBorder?、heightHint?、minFrameHeight?、showInline?、backgroundRetention?；内容分支为 MCP App、Gen UI、Extension view，各有不同的 session/plugin/server 必填约束。`packages/shared/src/mcp-apps/contract.ts:215-298`

UI 资源读取上限 8 MiB；允许 text/\*、指定 JSON/XML/YAML、Office/PDF、图片、音视频、归档、字体、模型和 octet-stream MIME，精确匹配忽略参数与大小写。`packages/shared/src/mcp-apps/resourceMime.ts:1-73`

## 10. Browser 的嵌套结果与页面状态

`BrowserPageState={url,title,canGoBack,canGoForward,scrollX?,scrollY?,viewportWidth?,viewportHeight?}`。`BrowserSnapshot={url,title,dom?,domTruncated?,elements[],truncated}`。`packages/shared/src/browser-use/command-metadata.ts:172-185`、`packages/shared/src/browser-use/snapshot.ts:60-77`

快照元素字段：ref、tag、role?、name?、text?、value?、disabled?、checked?、selector、xpath、rect{x,y,width,height}、inViewport、parentRef?、framePath?、attributes?。语义 DOM node 则是 tag/depth/inViewport/ref?/role?/name?/text?/attributes?。`packages/shared/src/browser-use/snapshot.ts:3-58`

`BrowserResponseMeta={browserUse:true,backendType:iab/extension/cdp,browserId,browserGeneration,openTabIds[],tabId?,currentUrl?,lifecycle?:active/deliverable/handoff/closed}`；录制结果含 job id/status/phase/progress/timestamps/artifact/error。`packages/shared/src/browser-use/result.ts:49-89`

统一错误 `{code,message,sideEffect?:none/uncertain}`；错误码闭集为 backend_unavailable、capability_unsupported、duplicate_request_id、ref_not_found、navigation_blocked、timeout、renderer_unreachable、cancelled、execution_error。`packages/shared/src/browser-use/command-metadata.ts:158-170`、`packages/shared/src/browser-use/result.ts:91-134`

## 11. Delta 应用与合并的规范实现

### 11.1 逐条应用

- append：尾插、totalCount+1，首个 firstRowId 用新 rowId；
- upsert：只替换已加载 rowId，未加载为 no-op；
- removed：删除 `rowId>=fromRowId`；若裁掉当前 active branch 首行，重置 totalCount=0、firstRowId=null；
- row.delta：未加载或路径不适用为 no-op；
- state.updated：在场键 Object.assign 整体替换；
- plugin UI：不改 snapshot，由 renderer 分发；
- workflow run：调用专用 reducer。

规范函数：`packages/shared/src/zcode-protocol-v4/apply.ts:71-165`。另有仅供未发布候选快照的 mutable accumulator，用 rowId→index 避免冷恢复 O(N²)，不能把可变对象泄露给订阅者。`packages/shared/src/zcode-protocol-v4/apply.ts:19-35`、`packages/shared/src/zcode-protocol-v4/apply.ts:167-239`

### 11.2 Coalesce 的语义保持规则

- 相邻同 rowId/path 的 row.delta 合并 append；
- 相邻 state.updated 浅合并键；
- row.upserted 可吞掉同一代行之前的 delta，但不能越过 removed 或前一代 append/upsert；
- removed 是行操作屏障；
- workflowRun.updated 向最近的同 run 增量合并，遇到 state.updated(workflowRuns) 或同 run removed 停止；
- workflowRun.removed 可吞掉同窗口该 run 之前的 updates；
- 合并后超 wire 界就保留原 op，不能为压缩改变终态。

证据：`packages/shared/src/zcode-protocol-v4/coalesce.ts:18-73`、`packages/shared/src/zcode-protocol-v4/coalesce.ts:82-163`。

Profile 过滤只按 streamPaths 过滤 row.delta；结构行在两个 profile 中保留同一产品事实。被滤掉的流式输入必须由后续完整 row 收口。`packages/shared/src/zcode-protocol-v4/profiles.ts:1-35`

## 12. 订阅 ACK 前的有界排队

Renderer 的 `AckActivationBarrier` 在 ACK 未绑定 subscriptionId 前，只按 topic 暂存 physical wires；bind 后 activate 只释放匹配 subId 的帧。`packages/ui/src/v4/ackActivationBarrier.ts:1-91`

每个 pending 最多 1,024 帧/32MiB；超界整批标错，不 shift 头部留下缺片。`clear` 同时清 active/pending ownership，供 runtime/attachment 换代。`packages/ui/src/v4/ackActivationBarrier.ts:106-144`

## 13. 剩余规范边界

本卷展开的是仓库自有共享对象，不重写 Provider SDK、MCP 官方 `ui/*`、CDP、OAuth 服务或外部 Relay 的完整行业标准/私有协议。对这些外部协议，当前报告只记录本项目封装的字段、能力位、限制和实现边界。

静态字段分析未执行真实序列化互操作、第三方 Provider、远端 Source 或模型调用；语义不变量的运行时证明仍需对应协议黄金测试与端到端场景。
