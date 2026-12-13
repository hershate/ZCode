# 02 · 运行原理

> 本文件按真实调用顺序解释启动、会话、远程连接、扩展和故障恢复。所有流程为当前源码的静态分析；验证范围见[工作流](03-workflow.md)。

## 1. Desktop 启动到业务首帧

```mermaid
sequenceDiagram
    autonumber
    participant M as Electron Main
    participant W as Renderer
    participant H as Window Host
    participant DB as Host/CLI SQLite
    participant X as Extension Host
    participant S as Scheduler

    M->>M: app.whenReady<br/>设置、协议、IPC、遥测、更新门禁
    M->>W: createBrowserWindow + loadWindow
    W-->>M: dom-ready
    M->>H: utilityProcess.fork<br/>InitLocal + MessagePort
    H->>DB: prepareHostStorage(tasks-index)
    H->>DB: prepareSessionStorage(cwd)
    H-->>W: DatabaseStartupState
    H->>H: createLocalServices<br/>base attachment / warmup
    M->>W: ServicePort + startupId
    W->>W: 等 DB ready 与 port admission
    W->>W: connectViaMessagePort + render Root
    H-->>M: window-ready
    M->>X: 首次启动或配对 Extension Host
    X-->>H: extension-window / extension-host channels
    M->>S: 首个本地 DB ready 后启动 scheduler
```

关键点：

- Host fork 发生在[desktopHostProcess.ts](../packages/desktop/src/main/desktopHostProcess.ts)，Renderer 与 Host 的业务数据走 MessagePort，Main 只转移端口。
- 数据库准备顺序为 Host tasks-index、相关 cwd 的 CLI session storage、服务初始化；失败进入明确启动失败路径。[hostDatabaseStartup.ts](../packages/desktop/src/host/database-startup/hostDatabaseStartup.ts)
- Renderer 在[main.tsx](../packages/desktop/src/renderer/src/main.tsx) 中完成 service registration、平台注入、错误边界和 `Root` 渲染。
- 预装工具进程与 Extension Host 由 Main 独立监管；它们不属于某个 workspace，也不进入 Host shutdown 的业务所有权。

## 2. 用户消息全链路

```mermaid
sequenceDiagram
    autonumber
    participant U as Composer / SessionPane
    participant P as Projection + pending registry
    participant H as Window Host attachment
    participant I as CLI CommandInbox
    participant R as AgentRuntime
    participant M as Model / Tools
    participant E as Event store + Projection
    participant T as Topic publisher

    U->>U: 附件 begin/chunk/commit
    U->>P: CommandEnvelope + optimistic pending
    P->>H: v4/command sendText
    H->>H: 注入 connection / clientMode / workspace
    H->>I: NDJSON command
    I->>I: keyGate → session FIFO gate<br/>schema / idempotency / CAS / guard
    I->>R: accepted intent + admissionSeq
    R->>R: startNow / queue / steer / guide
    R->>M: model step ↔ tool step
    M-->>R: text / reasoning / tool result
    R->>E: appendEvent → durable part/projection
    E-->>T: seq + delta
    T-->>P: reserve physical wires → emit → commit
    P->>P: continuous seq apply / pending 对账
    I-->>P: settled ACK + optional result
```

### 上行裁决

- 当前 V4 有 **39 类命令**，schema 唯一入口为[command.ts](../packages/shared/src/zcode-protocol-v4/command.ts)。信封含 `commandId/clientId/sessionId/type/payload`，部分命令还要求 `baseRevision/baseLogEpoch`。
- `CommandInbox` 先按 `(sessionId, commandId)` 做幂等，再按 session 串行 admission；不同 session 可并行。实现见[command-inbox.ts](../apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts)。
- `sendText` 负责协议与输入校验，Core 负责 start/queue/steer 等运行裁决；队首编辑锁、Highspeed、附件和 intent 元数据在同一净荷上处理。[session-flow.ts](../apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-flow.ts)
- `executeTurn` 只创建 runtime command 并入队；实际执行经过 queue drain、turn loop、model step 和 tool step。[turn.ts](../apps/zcode-cli/packages/core/src/runtime/methods/turn.ts)、[turn-loop.ts](../apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts)

### 下行持久化与投影

- `appendEvent` 的顺序为 event store append、durable event、usage、live sink；live 与 replay 使用同一补号后事件。[events.ts](../apps/zcode-cli/packages/core/src/runtime/methods/events.ts)
- `ProductProjection` 产生 snapshot/delta。publisher 先 reserve，全部 physical wire 被 transport 接受后才 commit 水位，失败可重试同一逻辑帧。[conversation-topic-publisher.ts](../apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/conversation-topic-publisher.ts)
- UI 的 `SessionDataLayer` 按 topic 租约共享 store；引用归零后默认 keep-warm 30 秒。`ConversationProjectionStore` 对 snapshot 整体替换，对 delta 仅在 `fromSeq === localSeq` 时应用。[sessionDataLayer.ts](../packages/ui/src/v4/sessionDataLayer.ts)、[conversationProjectionStore.ts](../packages/ui/src/v4/conversationProjectionStore.ts)
- ACK 是裁决回执，不是最终渲染事实。pending command 在 queue/guide/transcript 等权威投影出现后退役；丢失 ACK 时通过 `commands/query` 对账。

## 3. 两种 delivery profile 与恢复

| 项              | Desktop continuous                     | Web / Mobile replayable                                  |
| --------------- | -------------------------------------- | -------------------------------------------------------- |
| clientMode      | `desktop-continuous`                   | `web-remote-replayable`                                  |
| profile         | `continuous`                           | `replayable`                                             |
| flush           | 30ms                                   | 150ms                                                    |
| 流式路径        | text/inputText/output.text/summaryText | text；toolProgress=true                                  |
| desktopOnlyRows | true                                   | false                                                    |
| 恢复重点        | direct live；连接/订阅重建             | snapshot/gap/resume、raw RPC ACK replay、bridge recovery |
| 业务 runtime    | 同一 CLI owner                         | 同一 CLI owner                                           |

profile 常量见[core.ts](../packages/shared/src/zcode-protocol-v4/core.ts)，Host 在[connection scope](../packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts) 中可信注入。UI 不能通过 subscribe 选择对方 profile。

### 帧与订阅不变量

- 每个 attachment 有独立 `connectionId`、subscription registry、buffer、assembly、flow 和 recovery lifecycle；关闭 port 只释放该 connection。
- subscriber buffer 上限为 500 ops / 1 MiB；超限清 buffer 并要求 snapshot。物理 frame 连 envelope 不超过 1 MiB。
- logical assembly 上限为 16 MiB / 1,024 片；每消费者最多 32 个并发、32 MiB staging、30 秒，checksum/schema 失败后整批丢弃。
- snapshot 完整装配后整体替换；重复帧丢弃；gap 触发 same-sub recovery。resume 再次断档可在同一 flight 升级 `forceSnapshot`。
- conversation、sessions-index、workspace-config 各有独立 seq/logEpoch 和 recovery，不能共享水位。

详细合同：[Task Realtime Sync](../docs/web-remote-control/task-realtime-sync.md)、[wire codec](../packages/shared/src/zcode-protocol-v4/wire-codec.ts)、[wire assembler](../packages/shared/src/zcode-protocol-v4/wire-assembler.ts)。

## 4. 权威队列、ACK 与重启

```mermaid
stateDiagram-v2
    [*] --> admitted: schema + idempotency + CAS
    admitted --> queued: busy / routing=enqueue
    admitted --> guided: follow-up guide
    admitted --> transcript: startNow / promotion committed
    queued --> reserved: sendQueuedNow
    reserved --> promoting: stop barrier passed
    promoting --> transcript: start succeeded
    reserved --> queued: timeout / failure release
    admitted --> rejected: invalid / guard reject
    admitted --> discarded: runtime restart before transcript
    guided --> transcript: next model request
```

- QueueItem 与 user message 共用原 `sourceCommandId`；编辑、排序、立即发送不得换成操作命令 ID。
- `sendQueuedNow` 按 reserve → stop barrier → start/promote → remove 执行；失败只 release reservation，原项保留。
- 查询顺序包括 in-flight、live queue/guide、settled LRU、transcript/message anchor、timeline/fork fact、discarded ledger，最后才是 unknown。
- 持久 `session_input` ledger 用于幂等与 promotion，不是重启后继续执行的持久队列。旧 runtime 中未进入 transcript/明确终态的输入在重启后转成 discarded；只有 startNow/unknown 向用户提供确认重发，绝不自动重放。

证据：[输入队列规格](../docs/web-remote-control-task-command-queue.md)、[V4 协议](../docs/zcode-protocol.md)。

## 5. R3 Source Server 连接

```mermaid
sequenceDiagram
    autonumber
    participant H as Window Host
    participant A as Transport Adapter
    participant D as Remote Supervisor + Core
    participant W as /ws/host + services
    participant C as Remote Agent CLI

    H->>A: connect(profile / target)
    A->>A: probe platform / install / version / status
    opt 需要安装或升级
        A->>D: installOrUpdate(release archive)
    end
    A->>D: serve --daemon --json --prepare-credentials
    D-->>A: loopback port + service mode
    A->>D: 读取 run/ingress-token
    A->>D: HTTP server-info + compatibility
    A->>D: POST /api/rpc-host-capability
    A->>W: WebSocket + one-time capability
    W->>W: create scoped ServiceCollection
    W->>C: workspace 首次需要时启动 stdio Agent
    W-->>H: Source services + remoteSessionId
```

身份与权威：

- `sourceServerId` 来自远端 `install.json.installationId`；Profile 只描述线路和凭据引用。
- 控制端使用 `remote:server:<sourceServerId>:<path>`，与 IP、别名、传输方式解耦。
- 远端 identity seam 将稳定 Source identity 与迁移期 canonical storage key 映射；V4 logical frame 必须先完整重组、映射，再重新编码，不能对 base64 分片做字符串替换。
- Desktop 断开只释放 attachment/transport；daemon 与任务继续。Supervisor 不持有会话正文、queue 或 snapshot。

实现：[transportAdapter.ts](../packages/server/src/source-server/transportAdapter.ts)、[serverRemoteConnection.ts](../packages/desktop/src/host/serverRemoteConnection.ts)、[R3 规格](../docs/architecture/r3-source-server-remote-architecture.md)。

## 6. 手机 Relay V2 与 shared-host attachment

```mermaid
sequenceDiagram
    autonumber
    participant P as Mobile Web
    participant R as External Relay V2
    participant M as Desktop Main
    participant H as Existing Window Host
    participant C as CLI runtime

    P->>R: terminal token + auth_init + pair_status_query
    M->>R: device token + auth_init + heartbeat
    P->>M: workspace-bridge-open via data.payload
    M->>H: AttachServicePort(web-remote-replayable)
    H-->>M: scoped MessagePort attachment
    M-->>P: workspace-bridge-ready
    P->>M: rpc-frame fragments + cumulative ACK
    M->>H: raw Channel message
    H->>C: V4 command / subscribe
    C-->>P: replayable snapshot / deltas<br/>经 Host + Main + Relay
```

- Main 和 Relay 只负责鉴权、配对、心跳、payload 与 attachment 调度；手机不创建 Host、Agent 或新的物理远程连接。
- `rpc-frame` 每片最终 outer JSON 不超过 1 MiB；单 logical raw message 上限 16 MiB / 64 片。每 bridge/direction 的未 ACK 外壳预算为 32 MiB / 45 秒。
- raw cumulative ACK 只证明 transport 接收，不是 command ACK，也不携带 conversation 事实。
- terminal fault/dispose 必须同步关闭 RPC client 并拒绝在途请求；恢复创建新 bridge，不自动重发用户命令。
- flow high/low 经 owning attachment sideband 上行，只暂停对应 connection；Desktop sibling 继续。

实现：[shared-host attachment](../packages/desktop/src/main/webRemoteControlSharedHostAttachments.ts)、[window attachment registry](../packages/desktop/src/host/windowHostAttachmentRegistry.ts)、[远控架构](../docs/web-remote-control/web-remote-control-architecture.md)。

## 7. `session-control` 调用链

```mermaid
flowchart LR
    T["模型工具或可信扩展"] --> S["session-control facade"]
    S --> A["AccessPort.authorize<br/>trusted ctx + scope + fence"]
    A --> Q["Query / Execution / Organization / Navigation port"]
    Q --> O["CLI owner 或 Window Host owner"]
    S --> W["WaitSessions<br/>snapshot + ordered updates"]
    W --> O
    O --> V["结果 schema + 授权范围复验"]
```

- CLI 提供 list/read/create/fork/send/wait/interrupt/rename 8 个方法；App 增加 listProjects/open/archive/pin 共 12 个。
- 模型只看到 `sessionId` 与业务字段；完整 SessionRef、caller、allowedScopes、requestId 和 fence 由可信侧注入或解析。
- `requestId` 由工具从 `retryOf ?? toolCallId` 生成，端口负责幂等。结果仍须按原 trusted context 复验，不能只信 owner 返回。
- Wait 默认 30 秒、上限 300 秒；`timeoutMs=0` 只读初始快照。完成、interrupted、failed、needs_attention 是满足条件的状态；取消观察不会停止目标执行。

详见[session-control 分包](packages/09-session-control.md)和[包契约](../packages/session-control/src/CONTRACT.md)。

## 8. Extension Host 启动与数据流

```mermaid
sequenceDiagram
    autonumber
    participant M as Main Supervisor
    participant X as Extension Host
    participant H as Window Host extensions-service
    participant R as Renderer extension-slots

    M->>X: fork + init(gen) + 网络白名单
    X-->>M: ready(gen)
    M->>H: pair(gen) + MessagePort
    M->>X: attach-window(gen) + MessagePort
    H->>X: 合法静态声明 + 清单 revision
    X-->>H: 运行快照 + 插槽动态值
    H-->>R: 静态表 / 运行快照 / 增量
    R->>H: workbench / env 报告或视图意图
    H->>X: capability.call / subscribe<br/>查表、schema、授权、审计
```

Main 只监管进程和日志；业务面是 Window Host ↔ Extension Host 直连。Renderer 不连接扩展进程，扩展也不直连 CLI。状态按 `gen/rev` 整体替换，动态值按 revision 合并，旧代际和旧 revision 被丢弃。[扩展架构](../docs/plugins/extension-host.md)、[监管实现](../packages/desktop/src/main/extensionHostSupervisor.ts)。

## 9. 故障与释放边界

| 故障                     | 权威处理                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| Agent 启动失败/崩溃      | 绑定 runtime generation 失效；只有真实 spawn 后发布 restart；清理旧树后才允许新分配，不自动重发输入 |
| Windows CLI/后代回收     | Job Object 是唯一归属证据；根 exit 不等于树清空，未确认前保留 binding                               |
| RPC client dispose       | 所有 pending 请求 fail-closed reject，避免 Promise 永久悬挂                                         |
| subscriber 断档/溢出     | 只影响 owning connection；重订阅或 snapshot，不清空其他连接/Topic                                   |
| CLI restart 前未提交输入 | 写 discarded ledger；客户端查询后决定提示重发，不自动恢复执行                                       |
| Remote Source 断线       | 保留最后可信投影并标 offline；mutation fail-closed，禁止回落本地；新 Source snapshot 原子替换       |
| Host 关闭                | 先关 attachment/远端 registry，再释放本地 services；手机断开不触发 Host shutdown                    |
| Extension 卡死           | Main 活性探测达到预算后终止并按 crash budget 重启；旧 gen 的贡献和连接失效                          |
| 设置文件损坏             | 设置走隔离/默认恢复，凭据损坏拒绝静默覆盖；写操作使用锁与原子替换                                   |
| 预装失败                 | 安装记录发布前失败保留旧版本；发布后入口失败标 `entryOutOfSync`，不回滚已发布资源                   |

进程释放规格：[Agent Server](../apps/zcode-cli/docs/design/v2/zcode-protocol-agent-server.md)、[共享 CLI](../docs/shared-task-cli.md)、[预装工具](../docs/preinstalled-tools/README.md)。
