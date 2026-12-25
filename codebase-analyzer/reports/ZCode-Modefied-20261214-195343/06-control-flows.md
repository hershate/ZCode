# 控制流、状态机与恢复详卷

**源码基线**：`b10127cf3fd048c11b3bb442ef43864a24ce4da7`。  
**范围**：命令准入、队列、权限、模型/工具控制、会话、动态工作流、远程连接、进程与更新。  
**方法**：以 guard、状态字段、锁、lease、generation、事件次序和持久化点描述控制流；不以注释中的历史方案替代当前实现。

## 1. 控制平面与数据平面

```mermaid
flowchart TB
  Input["用户输入 / 客户端命令"] --> Validate["Schema + 身份 + revision/epoch"]
  Validate --> Admission["CommandInbox + Core reservation"]
  Admission --> Execute["模型、工具、会话或后台副作用"]
  Execute --> Facts["消息、part、SessionEvent、journal"]
  Facts --> Projection["ProductProjection / task index"]
  Projection --> Delivery["snapshot / delta / RPC response"]
  Delivery --> Client["Renderer / Mobile / Host"]
  Client --> Input
  Client -. "resolveInteraction / stop / resync / retry" .-> Admission
```

控制裁决发生在实际副作用之前，但 ACK 与完成不是同一时点：`CommandAck.accepted` 表示已接纳，不表示 turn/run 已完成（`packages/shared/src/zcode-protocol-v4/command.ts:564-578`）。`Core admission ACK` 不等待 TurnStarted 或 projection commit（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/prompt-turn.ts:139-147`）。

## 2. 命令准入的完整控制链

### 2.1 命令解析与幂等

```mermaid
flowchart TD
  Raw["raw command"] --> Parse["parseCommandEnvelope<br/>schema + type-specific payload"]
  Parse -->|非法| Invalid["rejected / proto.invalidPayload"]
  Parse -->|合法| KeyGate["按 sessionId+commandId 获取 key gate"]
  KeyGate --> Conflict{"同 ID 但 payload 身份不同?"}
  Conflict -->|是| Reject["rejected / proto.commandConflict"]
  Conflict -->|否| Existing{"在途 / live / settled / 持久事实?"}
  Existing -->|是| Duplicate["共享 final 或回放 ACK<br/>failed 保持 failed，其余标 duplicate"]
  Existing -->|否| SessionGate["按 session 获取 FIFO admission gate"]
  SessionGate --> Recheck["等待后再次查 conflict 和持久事实"]
  Recheck --> Prepare["prepareDecision + decide"]
  Prepare --> Decision{"allow / reject / stale / noop"}
  Decision -->|allow| Execute["分配 admissionSeq/admittedAt/queueItemId<br/>pin in-flight，释放 key gate"]
  Decision -->|其他| Ack["立即 ACK，按规则释放 session gate"]
  Execute --> Final["执行后 settle：更新 ACK、唤醒重复请求、释放 FIFO"]
```

实现见 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts:182-293`。在途 duplicate 等同一个 `final`，而不是只拿到 accepted 初始 ACK（同文件 `248-281`）。key gate 在 pin 后提前释放，session gate 则保留到 settle（同文件 `205-281`）。

### 2.2 所有 guard 与结果

| 检查顺序 | 条件                                     | 结果                                                            | 证据                                  |
| -------- | ---------------------------------------- | --------------------------------------------------------------- | ------------------------------------- |
| 1        | envelope 或 payload schema 失败          | rejected `proto.invalidPayload`                                 | `command-inbox.ts:182-193`            |
| 2        | app-control 命令同 ID 但内容 hash 不同   | rejected `proto.commandConflict`                                | `command-inbox.ts:100-138`、`546-561` |
| 3        | 精确命令已存在                           | 回放/共享结果；failed 不改写成 duplicate                        | `command-inbox.ts:380-401`、`564-567` |
| 4        | 未知 session，或非 create 的全局 session | rejected `proto.sessionNotFound`                                | `command-inbox.ts:404-419`            |
| 5        | CAS 命令缺 baseRevision                  | rejected `proto.missingBaseRevision`                            | `command-inbox.ts:421-433`            |
| 6        | 行定向命令 baseLogEpoch 与当前不符       | stale `proto.staleLogEpoch`                                     | `command-inbox.ts:434-447`            |
| 7        | CAS revision 不同                        | stale `proto.staleRevision`；Host 延迟 worktree fork 有专门例外 | `command-inbox.ts:448-463`            |
| 8        | 行/entity 同源 resolver 拒绝或过期       | stale/rejected + resolver reasonCode                            | `command-inbox.ts:466-492`            |
| 9        | 业务 guard                               | allow/stale/reject/noop                                         | `command-inbox.ts:494-543`            |
| 10       | handler 未实现或抛领域错误               | failed + reasonCode；普通错误为 executionFailed                 | `v4-gateway.ts:2819-2847`             |
| 11       | settle 前发生任何同步异常                | finally 强制写 failed final 并释放 FIFO                         | `v4-gateway.ts:2848-2859`             |

noop 也可是正常幂等收口，例如同值配置或已被其他端解决的交互；不能与执行失败混为同一类（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/v4-gateway.ts:2819-2829`）。

### 2.3 live input 与 settled LRU

queue/guide 的完整 intent 在 liveInputs 中 pin；进入 transcript、取消或失败后才释放并转 settled（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts:302-333`）。settled 每 session 保留 512 项，但 in-flight/live 不参与淘汰（同文件 `599-614`）。

`clearSession` 遇到 pin 必须失败；真正换代先等待 in-flight final，再清理 live/settled 状态（同文件 `343-365`）。查询依次读 in-flight final、live、settled、transcript、timeline、child、discarded 事实（同文件 `380-401`）。

## 3. 普通输入的所有路由

### 3.1 `sendText` 分支树

```mermaid
flowchart TD
  Input["sendText"] --> Nonempty{"正文/附件/引用至少一项<br/>session-flow.ts:48-64"}
  Nonempty -->|否| Empty["proto.invalidPayload"]
  Nonempty -->|是| Normalize["GenUI + automation/highspeed 净荷归一"]
  Normalize --> Intent["固定 Selection / mode / Plan / source"]
  Intent --> Force{"requestedDelivery=startNow?"}
  Force -->|是| Lease["取得前台 lease → held 队列裁决 → 抢占并等 idle<br/>session-flow.ts:188-227"]
  Force -->|否| Held{"held choice 队列?<br/>input-admission.ts:79-111"}
  Held -->|是，缺处置| HeldError["heldQueueDispositionRequired"]
  Held -->|是，队列已变化| Stale["guard.heldQueueConfirmationStale"]
  Held -->|clear| Clear["清 queue 后 startNow"]
  Held -->|keep/否| Highspeed{"Highspeed + busy/guide/enqueue?"}
  Highspeed -->|是| Queue["requireQueue；临时凭据只驻留 CLI 内存<br/>session-flow.ts:118-186"]
  Highspeed -->|否| Preflight["restoreWarning + 模型可用性预检<br/>prompt-turn.ts:170-207"]
  Lease --> Preflight
  Clear --> Preflight
  Preflight --> Core["app.sendInput → Core admitPrompt"]
  Core --> Busy{"Core 此刻是否忙?<br/>prompt-admission.ts:45-105"}
  Busy -->|否| Start["reserve turn → FIFO started"]
  Busy -->|可 guide 且无附件| Guide["steerTurn / guide 当前轮"]
  Busy -->|其余| Queue
  Queue --> Receipt["delivery=queue"]
  Guide --> Receipt
  Start --> Receipt["delivery=startNow"]
```

`sendText` 不支持“空正文且无附件/引用”，但 attachment-only 和 conversation quotes 是合法输入（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-flow.ts:52-64`）。如果 automation 身份与 Highspeed 材料同时出现，自动任务身份优先，去除 Highspeed 材料（同文件 `65-82`）。

### 3.2 Core 内部队列优先级

| 优先级                                            | 选择规则                                  | 证据                                                                |
| ------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------- |
| `now`                                             | rank 0，优先于 next/later；同级保持先到者 | `apps/zcode-cli/packages/core/src/runtime/command-queue.ts:132-167` |
| `next`                                            | rank 1                                    | 同上                                                                |
| `later`                                           | rank 2                                    | 同上                                                                |
| task-notification 同优先级、同 offPeakExecutionId | 可组成一批，保持原数组顺序                | `command-queue.ts:185-210`                                          |
| 其他 RuntimeCommand                               | 一批只能有一个，混合类型是不支持状态      | `runtime-command-queue.ts:57-82`                                    |

命令类型全集为 prompt、target-continuation、target-continuation-loop、task-notification、subagent-message、control-only-turn（`apps/zcode-cli/packages/core/src/runtime/command-queue.ts:10-18`、`110-116`）。control-only-turn 用于把 GUI 已完成的 run 修订写进会话，不应插入 Provider 的 assistant tool_use 与 tool_result 之间（同文件 `91-108`）。

### 3.3 入队后取消

`enqueueCancellableRuntimeCommand` 创建带 resolve/reject 的 Promise。若尚在队列，取消时直接 remove 并 reject；若刚出队尚未执行，记 cancelPending 让执行侧跳过；Promise settle 后取消不再生效（`apps/zcode-cli/packages/core/src/runtime/methods/runtime-command-submit.ts:11-75`）。这不是通过轮询或延迟掩盖竞态。

### 3.4 Queue 编辑与提升

| 操作                    | 控制条件                                                                      | 结果/恢复                                                  | 证据                                 |
| ----------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------ |
| `lockQueueItemEdit`     | queued 项、editorId/clientId；compact 不可编辑                                | reserved/lockedByOther/missing 有不同结果                  | `commands/handlers/queue.ts:206-224` |
| `releaseQueueItemEdit`  | 必须确有锁                                                                    | 无锁 noop；释放后重评 auto-drain                           | `queue.ts:227-238`                   |
| `editQueueItem`         | compact 禁改；持锁与归属检查；附件先映射                                      | missing/lockLost 不伪报成功；改模型清掉暂存 Highspeed 材料 | `queue.ts:120-170`                   |
| `applyQueueItemsConfig` | 跳过已提升、compact、编辑锁定项                                               | 全部跳过为 noop；部分成功只影响仍 queued 项                | `queue.ts:178-203`                   |
| `deleteQueueItem`       | 编辑锁拒绝；已被 drain 的项不再次恢复                                         | missing 为 noop；同时删除对应执行材料                      | `queue.ts:92-118`                    |
| `reorderQueueItem`      | 冻结项禁止移动；null 表示队尾                                                 | Core 发顺序事件，不改写正文                                | `queue.ts:241-258`                   |
| `setAutoDrain(true)`    | 既修改授权位，又重评空闲队首                                                  | busy 仅 armed，idle 立即提升                               | `queue.ts:261-273`                   |
| `sendQueuedNow`         | 完整 QueueItem → reservation → Core lease → stop barrier → admission → remove | start 成功前原项保留；失败释放 reservation/lease           | `queue.ts:286-330` 及同文件后续实现  |

队列项 schema 的 dispatch 状态只有 queued、reserved、promoting，编辑锁是 CLI 内存事实（`packages/shared/src/zcode-protocol-v4/snapshot.ts:220-254`）。不能把 UI 上的本地“正在编辑”当成服务端锁。

## 4. 会话操作控制流

### 4.1 新建、首发与 deferred 提升

```mermaid
stateDiagram-v2
  [*] --> Draft: createSession 无 firstInput
  Draft --> Prewarming: 首次输入 + 持久化准备
  Prewarming --> Running: Core admission / TurnStarted
  Draft --> Running: createSession.firstInput 直接准入
  Running --> CompletedSuccess: TurnComplete(success)
  Running --> CompletedInterrupted: Stop / 取消
  Running --> Error: 模型/工具/存储错误
  CompletedSuccess --> Running: 新输入
  CompletedInterrupted --> Running: 新输入 / 显式恢复目标
  Error --> Running: 新输入或重试
```

Draft 仅内存可见，不进入任务 SQLite；首发时 record persistence 从 deferred 切 immediate（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-mgmt.ts:22-33`；`commands/prompt-turn.ts:234-240`）。`sessionPhaseSchema` 的合法集合为 draft、prewarming、running、completedSuccess、completedInterrupted、error（`packages/shared/src/zcode-protocol-v4/snapshot.ts:29-39`）。

createSession 先建 record，再应用 config，再发 firstInput；Guarded 配置失败需要清理草稿并失败，其他配置失败按既定 warn 路径保留 runtime 缺省（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-mgmt.ts:35-95`）。

### 4.2 停止

```mermaid
flowchart TD
  Stop["stop(expectedForegroundExecutionId?)"] --> Inspect["stopActiveForegroundExecution"]
  Inspect --> Match{"有指定 id 且 idle/mismatch?"}
  Match -->|是| Noop["guard.stopTargetChanged，不杀新执行"]
  Match -->|否| StopCore["停止 runtime-owned verifier/continuation"]
  StopCore --> Queue{"仍有队列?"}
  Queue -->|是| Hold["setQueueAutoDrain(false)"]
  Queue -->|否| Goal["active goal → paused"]
  Hold --> Goal
  Goal --> Events["持久状态与投影更新"]
  Inspect -->|旧 compact/客户端| Legacy["activeAbortController.abort 兼容路径"]
  Legacy --> Goal
```

实现见 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-flow.ts:305-371`。抢占重发还必须等 Bootstrap controller、Core foreground id 和 activeTurn 都释放；当前等待策略是 25ms 轮询、5 秒超时（同文件 `396-445`）。

### 4.3 编辑、重试、fork

| 操作           | 控制顺序                                                                                                                         | 证据                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 编辑用户输入   | 校验最新 realUser 目标 → 准备 replacement → 获前台 lease → 停止当前轮 → 可选安全文件 rewind → 对话 branch cut → admission 新输入 | `commands/handlers/fork-edit-retry.ts:114-253` |
| 重试 assistant | 校验最新 assistant → rewind 前解析 canonical intent → 模型预检 → 截断原分支 → 重放原输入                                         | `fork-edit-retry.ts:255-300`                   |
| fork assistant | 行/entity 同源校验 → stable fork resolver → 复制对话 → Host 注册 child；不停止父轮                                               | `fork-edit-retry.ts:302-340`                   |

编辑且 `workspaceMode=rewind` 时，先预览文件变更。存在不安全文件、ignored 文件、无安全项或应用冲突时返回 blocked + preview，不把半套回滚当成功（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/fork-edit-retry.ts:163-217`）。只有文件恢复与对话截断按同一 commit 边界完成后才执行 replacement（同文件 `197-223`）。

### 4.4 模型与模式变更

`switchModelConfig` 在串行 mutation 中先读旧值，同值 noop；目标 Provider 不在当前 Registry 时 failed；身份改变则一次设置完整 Selection，再发 ModelSelected（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/model-config.ts:76-139`）。模式切换同值也 noop，真正改变经 App 写 SessionModeChanged（同文件 `151-163`）。新选择只影响后续输入，不改写已冻结的当前 turn 或队列项（同文件 `106-128`）。

## 5. 权限控制的精确优先级

### 5.1 判定总顺序

以下顺序按 `PermissionService.checkPermission` 实际代码排列，不把“工具无需确认”误当作跳过所有规则（`apps/zcode-cli/packages/core/src/permission/service.ts:112-313`）。

| 顺序 | 判定                            | 可能结果                                                                                       |
| ---- | ------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1    | Plan 模式进入/退出转换          | EnterPlanMode 允许；未处于 Plan 时 ExitPlanMode 拒绝（`permission/plan-mode-policy.ts:20-42`） |
| 2    | `requiresUserInteraction`       | 禁用则 deny，否则 ask（`service.ts:127-143`）                                                  |
| 3    | 非 Plan 的 Guarded 单次危险命令 | `approvalMode=user-once` 的 ask（`service.ts:145-149`）                                        |
| 4    | 工具 `alwaysAsk`                | 先重查 auto/禁用/project deny，再查会话 allow/工作流 owner，否则 ask（`service.ts:404-474`）   |
| 5    | 非 Plan 的 yolo/guarded         | allow（`service.ts:156-158`）                                                                  |
| 6    | auto                            | deny：保留但未实现（`service.ts:160-167`）                                                     |
| 7    | disallowedTools                 | deny（`service.ts:169-175`）                                                                   |
| 8    | project deny → project ask      | 分别 deny/ask（`service.ts:178-194`）                                                          |
| 9    | Plan 限制                       | 只读直通或回原模式；MCP/写能力按条件 ask/deny（`service.ts:214-233`、`511-567`）               |
| 10   | project allow 与特定工具预批    | allow（`service.ts:235-289`）                                                                  |
| 11   | allowedTools 与工具自己收集确认 | allow（`service.ts:291-307`）                                                                  |
| 12   | edit                            | 仅明确的 workspace edit capability 直通，其余回 build（`service.ts:639-653`）                  |
| 13   | build                           | 只读、critical、high、session、副作用逐级判定（`service.ts:573-637`）                          |

### 5.2 模式判定表

| 模式/能力                                       | 结果                                                | 证据                            |
| ----------------------------------------------- | --------------------------------------------------- | ------------------------------- |
| Plan + 只读、非破坏、无需审批                   | allow `mode.plan.readOnly`                          | `permission/service.ts:514-525` |
| Plan + 只读但仍需审批                           | 回原模式，不能免审批                                | `service.ts:527-531`            |
| Plan + 非只读 MCP                               | ask，且不提供 always allow；yolo/guarded 回其原策略 | `service.ts:533-545`            |
| Plan + 明确允许的 session 非破坏能力            | allow                                               | `service.ts:547-559`            |
| Plan + 其他写入                                 | deny `mode.plan.nonReadOnly`                        | `service.ts:561-566`            |
| Build + 只读非破坏且无需审批                    | allow                                               | `service.ts:573-584`            |
| Build + critical                                | ask                                                 | `service.ts:586-593`            |
| Build + high 且未配置自动批准                   | ask                                                 | `service.ts:595-602`            |
| Build + 低风险、非破坏、无需审批的 session 更新 | allow                                               | `service.ts:604-616`            |
| Build + 需审批/破坏/有外部副作用                | ask                                                 | `service.ts:618-629`            |
| Build + 其他低风险                              | allow                                               | `service.ts:631-636`            |
| Edit + workspace 文件编辑 capability            | allow                                               | `service.ts:639-649`            |
| Edit + 其他                                     | 复用 Build                                          | `service.ts:651-653`            |
| Yolo/Guarded + 非 Plan                          | 常规 allow，但前面的交互/alwaysAsk/模式转换仍可拦截 | `service.ts:145-158`            |
| Auto                                            | deny，未实现                                        | `service.ts:160-167`            |

### 5.3 权限请求与答复

```mermaid
sequenceDiagram
  participant Tool as Tool Executor
  participant Policy as PermissionService
  participant Broker as Protocol Interaction Broker
  participant UI as Desktop / Mobile
  participant Store as Permission / Session Store
  Tool->>Policy: 归一后的输入 + mode + project rules
  Policy-->>Tool: allow / deny / ask
  opt ask
    Tool->>Broker: requestId + input + options + display
    Broker->>UI: 旧反向 RPC 与 V4 pending interaction 双通道登记
    UI->>Broker: 旧 response 或 V4 resolveInteraction
    Broker->>Broker: Promise.race，先到先得，清理另一通道
    Broker->>Tool: allow/deny/modify + updates + adjustments
    Tool->>Store: 项目规则或会话授权落定
    Tool->>Tool: 修改后重校验/重判；再执行 handler
  end
```

V4 registry 在 resolve 前先删 pending，避免重入重复投递；同 session 校验失败不消费请求（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/interaction-registry.ts:155-183`）。权限模式切换有 `fullAccessPending` 共享事务，只有实际授权完成的请求才能作为偏好证据（同文件 `186-213`）。未知权限 optionId 默认 deny（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/interaction-broker.ts:189-245`）。

AskUserQuestion 的自动结束有 hiddenGrace、visibleCountdown、snoozed 状态；用户首次有效操作永久暂停本次自动结束（`packages/shared/src/zcode-protocol-v4/snapshot.ts:332-390`；`interaction-registry.ts:215-264`）。状态更新通过 Core durable append，让 Desktop 与手机共享相同绝对时间（`apps/zcode-cli/packages/core/src/runtime/methods/interaction-auto-resolution.ts:8-29`）。

## 6. 工具调度与执行控制

### 6.1 工具调度算法

`ToolScheduler.schedule` 的控制步骤为：

1. 根据 readOnly、destructive、concurrentSafe 和 sideEffectScope 计算 `canRunParallel`；destructive 或显式 false 串行，只读和 `none` 可并行（`apps/zcode-cli/packages/core/src/tool/scheduler.ts:60-103`）。
2. 用拓扑排序处理 `dependsOn`，有环时抛 InvalidStateTransition（同文件 `105-152`）。
3. 按依赖层级建 parallel groups；同层可并行项按 maxConcurrency 切片，不可并行项单独成组（同文件 `154-201`）。
4. 再检查组内依赖，禁止同组自依赖/循环（同文件 `204-225`）。

默认工具并发上限为 10，但运行时可按 config 替换（`apps/zcode-cli/packages/core/src/tool/scheduler.ts:43-58`；`runtime/agent-runtime.ts:341-348`）。工具仍受自身 handler 的锁、进程资源和远端状态约束，调度声明不是所有外部系统的全局并发证明。

### 6.2 执行控制点

```mermaid
flowchart TD
  Call["本地工具调用"] --> Registry{"注册且有合法 schema?"}
  Registry -->|否| Error["ToolCallError → 模型修复"]
  Registry -->|是| Hook["PreToolUse"]
  Hook -->|deny| Denied["权限错误结果，不执行 handler"]
  Hook -->|修改| Validate["重新校验 updatedInput"]
  Validate --> Permission["静态规则 + Hook 决策 + 审批"]
  Permission -->|deny/cancel| Denied
  Permission -->|allow/modify| Start["ToolCallStarted + deadline + abort link"]
  Start --> Handler["handler / adapter / external process"]
  Handler -->|超时| Timeout["工具超时与清理策略"]
  Handler -->|取消| Cancel["取消结果；已发生副作用如实记录"]
  Handler -->|异常| Failed["保留 CoreError cause + 可恢复性"]
  Handler -->|成功| Settle["output schema + result budget + 文件变更"]
  Timeout --> Settle
  Cancel --> Settle
  Failed --> Settle
  Settle --> Next["完整工具批次 → 下一模型步骤或结束"]
```

工具调度事件先于 handler；权限后才发 ToolCallStarted（`apps/zcode-cli/packages/core/src/runtime/methods/turn-tools.ts:145-184`；`tool/executor/call-runner.ts:495-550`）。已取消的批次仍会生成取消结果，但不会把从未进入 handler 的调用标成 running（`turn-tools.ts:208-256`）。

## 7. 模型循环的控制与恢复

### 7.1 正常结束前的所有续跑机会

```mermaid
flowchart TD
  Response["Provider 响应"] --> Tool{"有本地工具调用?"}
  Tool -->|是| Execute["工具执行与结果结算 → 下一模型步骤"]
  Tool -->|否| Limit{"输出 token 需续写?"}
  Limit -->|continue| Continuation["保存有效 assistant → 追加续写提示 → 下一请求"]
  Limit -->|耗尽| Fail["ModelError：保留独立错误 carrier"]
  Limit -->|否| Guide{"有可在本边界消费的 guide?"}
  Guide -->|是| NextInput["作为真实 user entry 入历史 → 同一 product turn 继续"]
  Guide -->|否| StopHook["Stop hooks"]
  StopHook -->|要求继续| HookContext["写 Hook context → 下一请求"]
  StopHook -->|结束| Complete["稳定边界 + turn.complete + usage/goal 结算"]
  Execute --> Response
  Continuation --> Response
  NextInput --> Response
  HookContext --> Response
```

工具批次后的循环见 `apps/zcode-cli/packages/core/src/runtime/methods/turn-model-step.ts:837-925`；文本结束时的 guide/Stop hook 见 `turn-stop.ts:169-255`。自动化达到创建上限后不再允许工具、guide 或 Stop hook 延长该轮（同文件 `188-205`）。

### 7.2 超窗与 compact

- 每个模型请求前先做 microcompact 和 autoCompact；只有真正需要时才调用 compact（`apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts:163-201`）。
- 对上下文超限错误，每个 model step 最多尝试一次 reactive compact；rapid-refill 连续 3 次且工具轮不足 3 时触发断路（`turn-model-step.ts:948-1010`；`turn-loop-state.ts:197-210`）。
- compact 成功后重建当前 turn request，再重试；未压缩则沿原错误失败（`turn-model-step.ts:979-1010`）。
- 手动 compact 的 operation lock 和队列屏障见 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/goal-compact.ts:45-67`、`182-239`。

### 7.3 流恢复

`recoverPartialAssistantOutputFailure` 只在已有正文、思考或工具参数尾部且错误属于可恢复网络/超时/限流类别时生效（`apps/zcode-cli/packages/core/src/runtime/methods/streaming-recovery.ts:207-240`）。它先 abort 旧流、记录 StreamRecoveryStarted、将旧 assistant 标为 discarded，再选择安全锚点并发新请求（同文件 `238-260`；锚点与重试事件见 `140-205`）。

默认流恢复上限为 10 次（`apps/zcode-cli/packages/core/src/runtime/methods/streaming-recovery.ts:12-21`）。Start Plan 特定 busy 错误还有独立的主轮重试延迟表（同文件 `16-23`、`93-113`）。恢复不是把半截文本直接接到新响应上，而是从已提交工具或前一消息锚点重建。

### 7.4 执行模型退回

只有 execution-scoped Selection、同 Provider 的 fallback 声明、明确的 Provider/Network 归因和匹配规则同时满足时才允许退回；用户取消与超窗不进入该分支（`apps/zcode-cli/packages/core/src/runtime/methods/turn-execution-fallback.ts:105-136`）。候选顺序为声明目标、启动时冻结的普通 Session Selection；排除失败的 execution Provider（同文件 `67-96`）。

退回前先结算已接受的工具；找不到目标则保留真实失败，不伪造退回成功（同文件 `138-228`）。成功后标记旧 assistant discarded、发 TurnExecutionModelFallback、重建 Context，并清空 fallback 以防二次降级（同文件 `248-303`）。

### 7.5 异常输出与内容过滤

超窗 finish reason 在空结果判断之前处理，避免被误归类为普通空输出（`apps/zcode-cli/packages/core/src/runtime/methods/turn-model-step.ts:669-693`）。内容过滤与 suspicious empty 分别产生不同诊断（同文件 `694-744`）。Provider 原始 finishReason 保存在诊断里，确认可续写时才统一投影为 length（同文件 `745-747`）。

## 8. Goal 与后台工作控制

### 8.1 Goal 状态

SessionStore 的目标管理状态是 active、paused、budget_limited、complete（`apps/zcode-cli/packages/cli/src/command-center/types.ts:117-131`）；V4 展示投影则派生 active、paused、verifying、verified、notSatisfied、failed（`packages/shared/src/zcode-protocol-v4/snapshot.ts:485-510`）。二者不是同一层的字符串表。

续跑控制器先检查 Core 是否空闲、目标仍 active，再考虑后台工作和完成验证；验证过程中 Stop 或换目标后必须重读，不能继续使用旧对象（`apps/zcode-cli/packages/core/src/runtime/methods/target.ts:77-178`）。队首出现其他用户命令时，目标循环让出执行权（`target-continuation-loop.ts:65-100`）。

### 8.2 后台任务与子代理

子代理继承父上下文、模型选择、workspace 和权限边界，但其工具有独立 allow/deny 策略（`apps/zcode-cli/packages/core/src/runtime/methods/subagent.ts:129-240`）。子事件保留 childSessionId，父层负责把完成通知投入自己的 RuntimeCommandQueue；不能由 renderer 伪造完成（同文件 `82-127`）。

后台条目状态包括 running、resultPending、failed、cancelled；子代理 parked 表示当前轮结束但后台工作仍活，不等于进程退出（`packages/shared/src/zcode-protocol-v4/snapshot.ts:403-424`）。停止子代理使用 taskId + executionId，避免迟到 stop 杀掉新执行（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/interaction-background.ts:218-233`）。

### 8.3 自动任务限制

自动轮通过显式 automationId/offPeakTaskId、trace 前缀和 turn denylist 识别限制范围，不从任意持久 metadata 猜测（`apps/zcode-cli/packages/core/src/runtime/methods/turn-loop-state.ts:173-195`）。闲时轮禁止递归 OffPeakCreate；Cron 自动轮与闲时限制是两套规则（同文件 `28-43`）。自动任务达到上限后，模型本轮被强制转为纯文本收尾（`turn-model-step.ts:612-626`）。

## 9. MCP 与插件控制

### 9.1 MCP 连接控制

```mermaid
stateDiagram-v2
  [*] --> Absent: 无连接记录
  Absent --> Pending: start / reconcile
  Pending --> Connected: tools/list 成功
  Pending --> NeedsAuth: OAuth/授权要求
  Pending --> Failed: 传输或启动失败
  NeedsAuth --> Pending: 完成授权后重连
  Failed --> Pending: reconnect / 新配置
  Connected --> Pending: 同配置重建
  Connected --> Failed: 意外断连
  Connected --> Disabled: 用户/全局禁用
  Disabled --> Pending: 再次启用并重连
  Connected --> Absent: lease 释放/目录撤销
```

分类规则见 `apps/zcode-cli/packages/core/src/mcp/runtime/session.ts:45-63`。工具执行时重新检查 connected、配置 key 和工具是否仍存在，而不是用上次模型请求的旧目录永久授权（同文件 `212-253`）。

MCP 配置 source 变化会使变化 server 的目录失效并重新 reconcile（同文件 `183-207`）。后台连接模式下，普通输入可继续，但自动化/闲时写操作等无人交互轮仍等启动完成（`apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts:102-124`）。

### 9.2 插件启停与信任控制

- 全局 plugins.enabled=false 时直接空目录（`apps/zcode-cli/packages/adapters/src/plugins/index.ts:185-191`）。
- 同 plugin id 去重；suppressed 官方插件不再发现（同文件 `203-224`）。
- workspace trust pending 时不展开任何 Hook/MCP/技能/命令（同文件 `225-264`）。
- 单插件组件失败仅移除该插件，诊断保留（同文件 `283-293`）。
- 安装/启停后让 plugin preparation/discovery 失效；读请求不被无关安装长操作阻塞（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:612-648`；`transport.ts:41-52`）。
- 工作区 Hook 审核要求 payload.sessionId 与 envelope.sessionId 一致，防止错会话授权（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/interaction-background.ts:156-165`）。

## 10. 动态工作流控制详图

### 10.1 引擎调度的双重并发限制

```mermaid
flowchart TD
  Call["脚本 __host.ask(siteId,actor,input)"] --> Identity["分配 site ordinal + actorSeq + inputHash"]
  Identity --> Journal{"journal 已有该实例?"}
  Journal -->|hash 不同| Fail["run 级 InputHashMismatch"]
  Journal -->|completed/failed| Cached["按原结算次序回放结果或 rejection"]
  Journal -->|running| Resume["恢复崩溃前的 live ask"]
  Journal -->|无| Import{"amend 导入缓存可用?"}
  Import -->|命中且世界未改写| Cached
  Import -->|否| Live["写 running → actor.liveQueue"]
  Cached --> Join["释放后续控制流，不再调模型"]
  Resume --> Live
  Live --> Pump{"actor 无 current 且全局 ask 数低于 cap?<br/>scheduler.ts:408-417"}
  Pump -->|否| Wait["等待结算或 cap 提高"]
  Pump -->|是| Session["ensureSession → node-dispatched → driver.startAsk"]
  Session --> Agent["子 Agent 模型请求仍受进程级治理器/座位闸门"]
  Agent --> Settle["写 completed/failed → 释放 actor.current → pumpAll"]
  Settle --> Join
```

实现见 `apps/zcode-cli/packages/dynamic-workflow/src/engine/scheduler.ts:127-181`、`357-417`、`419-524`。ask 级 cap 只限制节点派发，模型请求的准入在 driver/runtime deps，两个控制点不能混成一个计数器（同文件 `438-461`）。

失败节点只 reject 当前 ask，脚本可以 try/catch；run 级 purity/hash/授权错误才终结整个 run（同文件 `505-515`）。已失败节点在 replay 时也必须重放 rejection，而不是改成成功或重新执行（同文件 `387-395`）。

### 10.2 World read/run

World 调用以 `{op,args}` 计算 hash；journal 已完结则回放，running 则重新执行（`apps/zcode-cli/packages/dynamic-workflow/src/engine/engine-world.ts:24-79`）。`world.run` 必须先通过用户批准过的命令集；未声明命令不占序号、不写 journal、不执行（同文件 `142-170`）。

world.run 是实际写入，所以在派发前关闭 amend 导入缓存；world.read 不改变世界，不因此关闭（同文件 `81-124`）。来自缓存的 world 结果不会再调用 driver（同文件 `90-104`）。

### 10.3 留白与修订

留白是脚本等待主代理补代码的控制点，不是普通 ask（`apps/zcode-cli/packages/dynamic-workflow/src/engine/engine-holes.ts:1-13`）。先 park，再发 hole-reached，确保同步监听者可以立即补全；同一站点多个分支由一次 release 全部唤醒（同文件 `94-140`、`172-198`）。

补全时同步替换 askSpecs、阶段和 world.run 授权表，更新有效脚本 hash，再记 hole-filled 并放行（同文件 `200-230`）。已结算或无等待的补全为 no-op；不能修改已结束 run。

### 10.4 终态与恢复

所有终态 first-wins；complete/stop/fail 都会结算在飞 ask、更新 run、发 run-settled 并 dispose driver（`apps/zcode-cli/packages/dynamic-workflow/src/engine/engine-settlement.ts:22-90`）。Run service 将启动异常归一为 errored，把宿主中断保持 stopped(interrupted)，二者恢复语义不同（`apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-lifecycle.ts:113-167`）。

## 11. V4 订阅、断档与恢复控制

### 11.1 订阅建立与替换

```mermaid
flowchart TD
  Connect["Renderer connect"] --> Generation["generation++，作废旧 recovery"]
  Generation --> Lifecycle["查询 session lifecycle；stopping/faulted 不订阅"]
  Lifecycle --> Subscribe["携带当前 logEpoch+seq 调 subscribe"]
  Subscribe --> Cold{"publisher/live 状态?"}
  Cold -->|冷/需 history| Hydrate["冷恢复 + transcript hydration"]
  Cold -->|live| Reuse["复用现有 publisher"]
  Hydrate --> Decision{"base 是否有效?"}
  Reuse --> Decision
  Decision -->|有效| Resume["ACK mode=resume；发送 base 后的增量"]
  Decision -->|无效| Snapshot["ACK mode=snapshot；构造完整状态"]
  Resume --> Ack["先写 ACK，再经 outbox 发 initial notification"]
  Snapshot --> Ack
  Ack --> Activate["记录新 subscriptionId → activate 放行 initial"]
  Activate --> Live["projectionReady / live"]
```

Gateway 按实际 attachment 的 clientMode 决定 profile，不能由 UI 自选（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/v4-gateway.ts:1683-1697`）。订阅替换只有 initial encode 成功才生效，失败通过 rollback 保留旧订阅（同文件 `1703-1741`）。公共 subscribe response 只带 ACK，initial 帧通过专用 post-response outbox 发送，避免 ACK/帧次序靠 microtask 猜测（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:657-701`）。

### 11.2 Renderer 应用规则

| 条件                          | 控制动作                                              | 证据                                                        |
| ----------------------------- | ----------------------------------------------------- | ----------------------------------------------------------- |
| subscriptionId 不是当前项     | 丢弃迟到旧帧                                          | `packages/ui/src/v4/conversationProjectionStore.ts:887-904` |
| 没有已应用 base 却收到 delta  | 不拼接旧状态，进入 recovery                           | `conversationProjectionStore.ts:919-930`                    |
| snapshot                      | 整体替换并建立 base；对行做引用复用                   | `conversationProjectionStore.ts:942-979`                    |
| `toSeq <= current.seq`        | 重复/迟到帧不重复 apply                               | `conversationProjectionStore.ts:981-987`                    |
| `fromSeq !== current.seq`     | 保持旧状态不变，重订阅或 same-sub recovery            | `conversationProjectionStore.ts:988-1002`                   |
| 合法 delta                    | apply → seq=toSeq → 同步派生目录与监听器              | `conversationProjectionStore.ts:1004-1043`                  |
| runtime 换代                  | 清 barrier/decoder/topic ownership，按新 runtime 重订 | `packages/ui/src/v4/agentConversationTransport.ts:227-238`  |
| subscribe 返回过期 generation | 立即退订无人消费的 ACK                                | `conversationProjectionStore.ts:692-704`                    |
| initial 分片溢出              | 最多自动一次 fresh forceSnapshot                      | `conversationProjectionStore.ts:742-754`                    |
| runtime recycle 暂时失败      | 250ms/1s/3s 有界退避                                  | `conversationProjectionStore.ts:33-42`、`805-807`           |

same-sub recovery 必须同时考虑 ACK、有效 recovery frame、后续 online gap 和 subscription generation；不能只看 Promise resolve（`packages/ui/src/v4/conversationProjectionStore.ts:1157-1243`）。physical recovery 可解除 fault gate，但 ordinal tombstone 仍拒绝旧片（`packages/ui/src/v4/topicWireDecoder.ts:94-128`）。

### 11.3 连接共享与回收

UI 的 workspace connection key 为 `remoteSessionId或__base__ + workspaceKey`，同 endpoint+workspace 的多个 pane 共用 transport 和 SessionDataLayer（`packages/ui/src/v4/workspaceConnectionRegistry.ts:1-16`、`85-97`）。引用归零后 keep-warm 30 秒；stale entry 在最后 lease 释放时立即释放（同文件 `99-153`）。关 pane 不等于停止会话。

## 12. 进程与 Supervisor 控制流

### 12.1 CLI Session 常驻池

池的默认目标为 8、高水位 16、空闲 TTL 10 分钟（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/session-resident-pool.ts:7-10`）。可回收必须同时满足：已持久、无 residency blocking work、无 pending interaction、无队列、无 V4/legacy 订阅、无操作 lease、无正在进行的 deactivation（同文件 `234-244`）。

请求释放后 touch 并重新评估；候选收集后和执行前各读一次事实，防止旧 LRU 快照关闭刚恢复的会话（同文件 `151-220`）。高水位回收到 target，而 idle TTL 只处理连续空闲者。

### 12.2 Agent 进程回收

Agent manager 在 workspace binding 与真实 processKey 之间保持映射；runtime generation 与进程身份决定订阅是否换代（`packages/services/src/zcode-agent/zcodeAgentProcessManager.ts:612-694`）。Windows 的正常 app-server 关闭先请求 stdin EOF，再按进程树和 Job owner 回收，不直接 taskkill 跳过 Core 清理（`packages/services/src/zcode-agent/zcodeStdioTransport.ts:137-200`）。

### 12.3 Source Server Core 崩溃控制

```mermaid
stateDiagram-v2
  [*] --> Starting: Supervisor 取得锁并 launchCore
  Starting --> Ready: 当前 child + generation 匹配的 ready
  Starting --> Crashed: error/exit/close 或 fatal
  Ready --> Crashed: 退出或连续无 IPC 达到阈值
  Ready --> Stopping: 控制 stop / 更新 / 卸载
  Stopping --> Stopped: Core 资源释放、control close、锁释放
  Stopping --> StopFailed: 无法证明 Core/control 收口
  Crashed --> Starting: crash budget 内退避重启
  Crashed --> CrashLoopStopped: 超出预算
  StopFailed --> Stopped: 人工重试且所有资源收口
  Ready --> Updating: 准备并应用候选 release
  Updating --> Ready: candidate ready
  Updating --> Crashed: candidate 失败 → 回滚当前指针与 release
```

当前实现见 `packages/zcode-server-cli/src/supervisor/supervisor.ts:425-495`、`498-542`。只有当前 child 且 generation 匹配、Supervisor 正处 starting 的 ready 才能生效（同文件 `498-525`）。旧 child 的迟到 heartbeat 不得覆盖新 Core。

Core 心跳每 10 秒，连续 6 个周期无任何 IPC 判为无响应并 SIGKILL，再进入普通崩溃预算（`packages/zcode-server-cli/src/contracts.ts:26-29`；`supervisor.ts:550-573`）。崩溃退避为 1/2/4/8/16 秒，5 分钟窗口，预算耗尽进入 crash-loop-stopped（`contracts.ts:7-10`；`supervisor/crashBudget.ts:9-20`）。

### 12.4 更新与卸载

`prepare-update` 和 `prepare-uninstall` 都会返回 runningTaskCount 和 ready/blocked；真正 apply/confirm 仍有最后守卫（`packages/zcode-server-cli/src/supervisor/supervisor.ts:590-624`）。卸载 confirmation 必须精确为 `DELETE`（同文件 `619-624`）。

候选 Core 失败时先停止自动重启，再恢复 release 指针和旧 runtime；回滚失败进入 stop-failed，不写成正常 stopped（`packages/zcode-server-cli/src/supervisor/supervisor.ts:323-408`）。桌面 Preview 不连接正式更新 feed（`packages/desktop/src/main/index.ts:2811-2841`）。

## 13. 跨层失败与恢复责任表

| 失败层级                | 直接控制动作                                      | 能否恢复/重试            | 证据                                                                          |
| ----------------------- | ------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------- |
| 参数/Schema             | 不进入业务状态                                    | 修正输入后重试           | `packages/shared/src/zcode-protocol-v4/command.ts:461-489`                    |
| 命令 revision/epoch/row | stale/rejected，不执行                            | 读新快照后由用户重试     | `command-inbox.ts:404-543`                                                    |
| 命令传输/ACK 丢失       | 查询权威命令与 transcript，不自动重放             | 同 commandId 对账        | `packages/ui/src/v4/pendingCommandRegistry.ts:113-181`                        |
| 模型创建/Registry       | 准入前 modelUnavailable 或创建期受控 fallback     | 重选可用模型             | `bootstrap/.../commands/prompt-turn.ts:170-207`                               |
| Provider 临时流错误     | 安全锚点恢复，有次数上限                          | 可自动重试               | `core/.../streaming-recovery.ts:207-260`                                      |
| 上下文超限              | reactive compact，每 step 一次；rapid-refill 断路 | 可恢复，超限报错         | `turn-model-step.ts:948-1010`                                                 |
| 工具权限                | 未执行 handler；模型收到 deny                     | 用户修改审批或配置后重试 | `tool/executor/call-runner.ts:450-489`                                        |
| 工具实际副作用后取消    | 保存取消与 checkpoint 缺口，不撤销不存在的事实    | 可显式 rewind/人工处理   | `runtime/methods/tools.ts:225-288`                                            |
| 会话冷恢复              | 不存在/失败结构化错误，可手动重试初始化           | 按 reasonCode 处理       | `bootstrap/.../cold-session-resume.ts:88-133`                                 |
| V4 帧断档/损坏          | 保持旧状态，重订/resync/force snapshot            | 可恢复，禁止猜帧         | `ui/v4/conversationProjectionStore.ts:919-1004`                               |
| DWF 脚本错误            | errored，保留 journal                             | 修改后 Amend 新 run      | `dynamic-workflow/engine-settlement.ts:65-72`                                 |
| DWF 宿主中断            | stopped(interrupted)                              | 可 resume，hash 必须一致 | `dynamic-workflow-runtime/harness.ts:316-330`                                 |
| Remote backend 断连     | 清理连接、标记不可用、按代际重连                  | 不回落本机 Host          | `server/remote/connect.ts:237-280`；`ui/hooks/useWorkspaceServices.tsx:23-74` |
| Source Core 卡死        | Supervisor 活性检查 → SIGKILL → 有限退避          | 预算内重启，耗尽停止     | `zcode-server-cli/supervisor/supervisor.ts:550-573`                           |
| 更新回滚失败            | stop-failed 并保留可诊断状态                      | 人工重试 stop/restart    | `zcode-server-cli/supervisor/supervisor.ts:323-408`                           |

## 14. 控制流覆盖说明

本卷按当前实现展开命令、队列、会话、权限、工具、模型恢复、目标、后台任务、MCP、插件、DWF、V4 恢复、进程与 Source Server 的主要判断点和所有公开状态族。与[运行方式详卷](04-runtime-surfaces.md)和[数据流详卷](05-data-flows.md)合并后，可分别追踪“在哪运行”“传递什么”“为什么允许/停止/恢复”。

第三方插件自己的内部状态机、每种 Provider 的私有响应细节以及每个 UI 控件的视觉状态仍需在对应实现内单独展开；本报告未把这些未读内容标为已逐行覆盖，也未执行任何运行时场景。
