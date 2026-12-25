# 07 · 协议规范：字段、序列化、方向、顺序与恢复

## 0. 范围与规范来源

本卷给出当前仓库内可静态确认的完整协议面：NDJSON 业务消息、`@zcode/rpc` 二进制 Channel、V4 三类生产 topic、窗口 Controller topic、V4 命令与只读查询、附件事务、旧协议兼容面、反向交互、App Control 与遥测。手机 Relay 的应用层外壳及 Source Server 握手另在 [08-remote-devices.md](08-remote-devices.md) 展开，本卷只保留必要的边界衔接。

**字段语法的规范来源是 Zod schema，不是本报告自行定义的新协议。** `z.object(...).strict()` 表示未声明键被拒绝；普通 `z.object()` 的未知键处理取决于 Zod 当前语义；`.optional()`、`.default()`、`.nullable()` 含义不同，不能互换。V4 分包文件由 `packages/shared/src/zcode-protocol-v4/index.ts:1-68` 汇总，旧协议集中在 `packages/shared/src/zcode-protocol/index.ts:139-177`。

计数基线：

- 旧 `ZCODE_PROTOCOL_VERSION = 1`，V4 物理 wire 版本为 3；两者不是同一字段。`packages/shared/src/zcode-protocol/index.ts:139-142`
- V4 `conversationSnapshot.protocolVersion` 独立固定为 1；不能把它当作 wire 3。`packages/shared/src/zcode-protocol-v4/core.ts:7-9`、`packages/shared/src/zcode-protocol-v4/snapshot.ts:559-566`
- `V4_METHODS` 当前有 **40 个 RPC 方法名**；其中 `v4/command` 再根据 `envelope.type` 选择 **39 种命令 payload**。一个 RPC 方法数与一个命令类型数不能混算。`packages/shared/src/zcode-protocol-v4/transport.ts:349-417`、`packages/shared/src/zcode-protocol-v4/command.ts:88-389`
- `zcodeProtocolMethods` 包含旧主链、兼容 case 和反向请求；`zcodeProtocolSessionMethodContracts` 只是 MCP/Browser/Hook 等最小显式 contract 子集，不是所有旧方法的 params/result 注册表。`packages/shared/src/zcode-protocol/index.ts:4412-4577`、`packages/shared/src/zcode-protocol/index.ts:4579-4672`
- CLI 实际入口仍以 `dispatchRequest` 的 case 为证；外部协议文件里的导出或 TS 类型不能单独证明线上已接通。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:657-793`

类型简写：`str` = string，`num` = number，`int` = integer，`bool` = boolean，`?` = optional，`[]` = array，`Record<K,V>` = 键值映射，`A|B` = 联合。`nonEmpty` 表示源码明确调用 `trim().min(1)` 或 `min(1)`；两者对全空格字符串的结果不同，不能把前者推广到所有 `string` 字段。

## 1. 五层协议栈与数据方向

```mermaid
flowchart TB
  U["Desktop Renderer / Mobile Web / Extension"] -->|"UI hook + typed service"| F["Connection-scoped IZCodeAgentService facade"]
  F -->|"Channel binary RPC"| C["ChannelClient ↔ ChannelServer"]
  C -->|"MessagePort / Socket / WS"| H["Window Host / Remote Host"]
  H -->|"trusted connection + workspace identity"| S["Base agent service / remote proxy"]
  S -->|"JSON lines over stdio"| A["ZCodeProtocolNdjsonConnection"]
  A -->|"request id + method + params"| D["dispatchRequest / V4 gateway / command inbox"]
  D -->|"runtime event → projection"| P["snapshot + ordered deltas"]
  P -->|"post-response initial wires / live notifications"| A
  A --> S --> H --> C --> F --> U
  Q["Agent → Host reverse request"] -->|"new server-N request id"| A
```

证据：Channel 只要求 `send(buffer)` 和 `onMessage`，因此同一 RPC 层可跨 MessagePort、Socket、子进程与 WebSocket。`packages/rpc/src/protocol.ts:18-28`；连接 facade 的宿主身份注入见 `packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:264-315`；NDJSON 的读、解析、分派与写回见 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:92-155`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:305-369`。

### 1.1 四类标识不可互相替代

| 标识               | 所有者 / 范围                       | 用途                                                          | 证据                                                                                                                                             |
| ------------------ | ----------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `request.id`       | 一条 NDJSON RPC 往返；string 或整数 | 关联 result/error；反向请求使用 `server-N`                    | `packages/shared/src/zcode-protocol/index.ts:420-420`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:1188-1202`                |
| Channel `id`       | 一条二进制连接；数值递增            | Promise 和 Event 共用编号；响应只处理本端注册的 handler       | `packages/rpc/src/channelClient.ts:54-60`、`packages/rpc/src/channelClient.ts:151-188`                                                           |
| `connectionId`     | 一个 attachment / 下游连接          | V4 subscription、flow、附件的可信路由                         | `packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:27-41`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:194-215` |
| `subscriptionId`   | 某次 topic 订阅代际                 | 拒绝旧流；`base` 恢复只在同一代际成立                         | `packages/shared/src/zcode-protocol-v4/transport.ts:122-143`、`packages/shared/src/zcode-protocol-v4/wire.ts:19-43`                              |
| `commandId`        | 客户端命令；重试保持不变            | 幂等键、`sourceCommandId` 与 `commands/query`                 | `packages/shared/src/zcode-protocol-v4/command.ts:439-489`                                                                                       |
| `workspaceKey`     | 业务身份                            | 优先取非空 `workspaceIdentity.trim()`，否则取 `workspacePath` | `packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:144-153`                                                                         |
| `logEpoch + seq`   | 某类投影日志                        | 判断恢复是否连续；fork/rewind/重启可更换 epoch                | `packages/shared/src/zcode-protocol-v4/transport.ts:123-143`                                                                                     |
| `rowId + entityId` | 行号与稳定实体成对                  | 行操作的目标校验；不能只用易重排的 rowId                      | `packages/shared/src/zcode-protocol-v4/core.ts:10-17`                                                                                            |

## 2. NDJSON 消息语法与实际调度

### 2.1 四种消息

| 消息         | 字段                                                                                       | 备注                             |
| ------------ | ------------------------------------------------------------------------------------------ | -------------------------------- |
| Request      | `{id: string / int, method: nonEmptyString, params?: unknown, trace?: ZCodeProtocolTrace}` | strict                           |
| Notification | `{method: nonEmptyString, params?: unknown, trace?: ZCodeProtocolTrace}`                   | strict，无 `id`，不等待 response |
| Response     | `{id: string / int, result: unknown}`                                                      | strict                           |
| Error        | `{id: string / int, error: {code:int,message:nonEmptyString,data?:unknown}}`               | strict                           |

字段定义：`packages/shared/src/zcode-protocol/index.ts:460-507`。实际传输是每行一个 JSON，以 `\n` 结尾；输入按 chunk 聚合、按换行切分，空行忽略，EOF 时还尝试分派最后一个无换行的尾部。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:126-168`。

示意：

```json
{
  "id": "request-1",
  "method": "v4/command",
  "params": {
    "workspace": { "workspacePath": "C:/work/example" },
    "commandId": "cmd-1",
    "clientId": "client-1",
    "sessionId": null,
    "type": "createSession",
    "payload": { "workspaceId": "C:/work/example" },
    "issuedAt": 0
  }
}
```

```json
{
  "id": "request-1",
  "result": {
    "commandId": "cmd-1",
    "status": "accepted",
    "revisionAtDecision": 0,
    "result": { "type": "createSession", "sessionId": "session-1" }
  }
}
```

以上仅展示结构；ID、路径和时间均由运行时在真实调用中生成。命令实际仍需完整的连接握手、payload schema 与命令准入，示意不构成可脱离环境执行的脚本。

### 2.2 错误与关闭

- JSON 解析失败：回 `id:"parse-error"`、`code:-32700`、`message:"Parse error"`；schema 失败：回 `id:"invalid-message"`、`code:-32600`，`data.issues` 带 Zod issues。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:305-328`
- 未找到方法：`-32601`；V4 gateway 未初始化：`-32603`。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:1041-1050`
- 普通异常经 `toProtocolError` 统一映射后回同 request id；请求结束释放 residency lease、session request count，插件变更后使 discovery/preparation 缓存失效。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:598-654`
- EOF 通知断开、停止接收新消息，并给已在途的短请求最多 100ms 排空窗口；abort 则立即终止连接。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:158-205`
- 断开会拒绝全部反向 pending request，停止各会话前台执行，abort workspace model/plugin operation，并处置 input prediction。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:462-498`

### 2.3 并非所有请求都走同一串行队列

```mermaid
flowchart TD
  R["decoded message"] --> T{"response / error?"}
  T -->|yes| I["立即 resolve / reject 反向 pending"]
  T -->|no| N{"process/networkCapture 通知?"}
  N -->|yes| X["立即处理观测开关，失败不关闭业务连接"]
  N -->|no| P{"插件只读 / V4 command / subscribe / commandsQuery / lifecycle?"}
  P -->|yes| C["独立 async handler；不等待普通 FIFO"]
  P -->|no| B{"stop / cancelGenerateText / MCP App 方法?"}
  B -->|yes| W["等 lastQueuedMessageStarted 后旁路执行"]
  B -->|no| D{"workspace/readPresentation?"}
  D -->|yes| E["等待已有 processing，但加入 presentationReads；不反向堵住后续"]
  D -->|no| Q["processing = processing.then(handleMessage)"]
```

白名单和理由见 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:28-73`；分派实现见同文件 `217-303`。V4 `CommandInbox` 的 FIFO 是业务准入层；NDJSON 对 `v4/command` 的并发接收不是第二条业务输入队列。

## 3. `@zcode/rpc` 二进制协议

### 3.1 值编码

每条 Channel 消息 = `serialize(header) + serialize(body)`。值编码规则如下。`packages/rpc/src/serialization.ts:109-187`

| tag | 类型                      | 后续编码                        |
| --: | ------------------------- | ------------------------------- |
|   0 | Undefined                 | 无                              |
|   1 | String                    | VQL UTF-8 字节长度 + 字节       |
|   2 | Buffer / Uint8Array       | VQL 字节长度 + 原始字节         |
|   3 | VSBuffer                  | VQL 字节长度 + 原始字节         |
|   4 | Array                     | VQL 元素数 + 逐项递归编码       |
|   5 | Object / 其他 JSON 值     | VQL JSON UTF-8 长度 + JSON 字节 |
|   6 | Int（满足 32 位整数判定） | VQL 整数                        |

VQL 每字节低 7 位存数据，最高位为续位；实现按小端 7-bit 组写入，例如 128 为 `0x80 0x01`。`packages/rpc/src/serialization.ts:63-103`。对象中嵌套的 `Uint8Array` 用 `{"__zcode_rpc_nested_uint8array_v1":true,"base64":"..."}` 保留二进制，解码时恢复；判断 holder 原值是为避免 Node Buffer 的 `toJSON` 先把内容变成 `{type,data}`。`packages/rpc/src/serialization.ts:136-137`、`packages/rpc/src/serialization.ts:180-240`

### 3.2 Channel 请求与响应

| 方向          |                type | header                        | body / 语义                                                                                                                      |
| ------------- | ------------------: | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Client→Server |         100 Promise | `[100,id,channelName,method]` | arg；调用 `channel.call`                                                                                                         |
| Client→Server |   101 PromiseCancel | `[101,id]`                    | undefined；取消 active token，客户端本地 reject                                                                                  |
| Client→Server |     102 EventListen | `[102,id,channelName,event]`  | arg；注册 listener                                                                                                               |
| Client→Server |    103 EventDispose | `[103,id]`                    | undefined；释放订阅                                                                                                              |
| Server→Client |      200 Initialize | `[200]`                       | 无；Client 才释放初始化前排队的请求                                                                                              |
| Server→Client |  201 PromiseSuccess | `[201,id]`                    | result                                                                                                                           |
| Server→Client |    202 PromiseError | `[202,id]`                    | `{message,name,stack?:string[],code?,kind?,status?,retryAfterMs?,data?,detail?,details?,taskId?,traceId?,retryable?,profileId?}` |
| Server→Client | 203 PromiseErrorObj | `[203,id]`                    | 非 Error 原值                                                                                                                    |
| Server→Client |       204 EventFire | `[204,id]`                    | event data                                                                                                                       |
| Server→Client |      205 EventError | `[205,id]`                    | `{name,message,stack?}`；结束该事件订阅                                                                                          |

编号定义：`packages/rpc/src/channels.shared.ts:18-63`；请求编码：`packages/rpc/src/channelClient.ts:191-220`；响应编码：`packages/rpc/src/channelServer.ts:43-67`。

Channel 名尚未注册时暂存请求，默认 1 秒后 Promise 返回 `Unknown channel`；注册后用 `setTimeout(...,0)` flush。`packages/rpc/src/channelServer.ts:38-41`、`packages/rpc/src/channelServer.ts:251-295`。传输终结时 Client reject 所有 pending Promise，默认错误名 `ConnectionClosed`；取消和 Initialize 前的关闭都不会再把请求写入已终结连接。`packages/rpc/src/channelClient.ts:265-290`

### 3.3 Socket 与 MessagePort 物理帧

Socket 每帧使用 **13 字节大端 header**：

| offset |   宽度 | 含义                                                                                                       |
| -----: | -----: | ---------------------------------------------------------------------------------------------------------- |
|      0 |      1 | `type`：0 None、1 Regular、2 Control、3 Ack、5 Disconnect、6 ReplayRequest、7 Pause、8 Resume、9 KeepAlive |
|      1 |      4 | `id`                                                                                                       |
|      5 |      4 | `ack`                                                                                                      |
|      9 |      4 | body length                                                                                                |
|     13 | length | body                                                                                                       |

写入与读取：`packages/rpc/src/protocol.ts:184-230`、`packages/rpc/src/protocol.ts:261-297`。`ChunkStream.peek` 先确认 header+body 全部到齐再消费，解决 TCP 分包/粘包；基础 `SocketProtocol` 只向业务层交付 Regular。`packages/rpc/src/protocol.ts:86-177`、`packages/rpc/src/protocol.ts:233-307`

`PersistentProtocol` 才增加序号、ACK、心跳与重放：

- Regular 递增 `outgoingMsgId`，携带 `incomingAckId`；ACK 删除所有 `id <= ack` 的发送项。
- 默认 5 秒 KeepAlive；有未确认项且超过 20 秒无 ACK 时触发 socket close。
- 默认未 ACK 高水位 1 MiB、低水位为其四分之一；重放上限 8 MiB，最老项宽限 45 秒。
- `replaceSocket` 重置输入缓冲、绑定新 socket 并重放未确认项；重放超界发 Disconnect 并结束该协议代际。
- `dispose` 清理两个定时器、事件与 socket。

证据：`packages/rpc/src/persistent-protocol.ts:67-100`、`packages/rpc/src/persistent-protocol.ts:123-160`、`packages/rpc/src/persistent-protocol.ts:200-275`、`packages/rpc/src/persistent-protocol.ts:281-295`。

MessagePort 本身保留消息边界，只接受真实 `Uint8Array`；`{__zcodeRpcControl:"connection-flow-v1",state:"saturated"|"drained"}` 是独立控制对象，不能进入 Channel deserialize。`packages/rpc/src/protocol.ts:41-59`、`packages/rpc/src/protocol.ts:350-397`

## 4. V4 握手、能力和可信身份

### 4.1 Hello 序列

```mermaid
sequenceDiagram
  participant R as Renderer/Mobile
  participant F as Attachment facade
  participant B as Base/remote agent service
  participant C as CLI V4 gateway
  R->>F: helloConversationV4()
  F-->>R: hello(protocolVersion=3, connectionId, trusted clientMode)
  R->>F: clientHello(clientId, appVersion, optional capabilities)
  F->>F: parse + bind immutable clientId
  R->>F: command / subscribe / query
  F->>B: private trusted carrier + cleaned public params
  B->>C: namespaced connection + workspace identity
  Note over R,C: extension 来源在普通 attachment 被拒绝；仅专用 app-control 路径可注入
```

Host 下发的 hello 字段为：

| 字段              | 类型 / 约束                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `kind`            | literal `hello`                                                                                 |
| `protocolVersion` | literal 3                                                                                       |
| `connectionId`    | string，连接级                                                                                  |
| `clientMode`      | `desktop-continuous` 或 `web-remote-replayable`                                                 |
| `deliveryProfile` | `continuous` 或 `replayable`，必须与 clientMode 对应                                            |
| `serverTime`      | Host/CLI 时钟 timestamp                                                                         |
| `capabilities`    | `nativeDialogs`、`localTerminal`、`binaryFrames`、`compression` 必填；若干 optional additive 位 |
| `auth`            | `{userId?:string}`；当前 connection-scope 构造为 `{}`                                           |

schema：`packages/shared/src/zcode-protocol-v4/transport.ts:24-77`；当前构造：`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:222-255`。

ClientHello 为 `{kind:"clientHello",protocolVersion:3,clientId,clientKind?:"desktop"|"web"|"mobileRemote"|"mobileApp",appVersion,capabilities?:{workspaceHookReviewUi?,workflowRunDeltas?,pluginDiscoveryUi?,historyFirst?}}`。Host 必须先声明 workflowRunDeltas，旧 Host 才能避免收到不认识的 strict 子键。`packages/shared/src/zcode-protocol-v4/transport.ts:79-120`

### 4.2 可信边界

Facade 会删除调用方传入的 `connectionId`、`clientMode`、`deliveryProfile`、`subscriberScope`、增量/插件能力位和私有 carrier，再写 attachment 真值。`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:70-115`

- 首次 `clientHello` 绑定 `clientId`；后续更换报 `fault.connection.clientChanged`。
- 普通终端命令的 `envelope.clientId` 必须等于绑定值，否则 `fault.command.clientMismatch`。
- 普通 terminal/mobile/relay 发送 `source.kind:"extension"` 会报 `fault.command.extensionSourceUntrusted`。
- `commands/query` 除纯 clock probe 外绑定首个 workspace，跨 workspace 报 `fault.command.queryForeignWorkspace`。
- trusted relay 将上游和下游 connectionId 做长度前缀命名空间拼接，避免分隔符碰撞。
- 未握手、已关闭分别报 `fault.connection.handshakeRequired`、`fault.connection.closed`。

证据：`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:209-215`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:727-799`。

### 4.3 Delivery profile

| 属性                   | continuous | replayable |
| ---------------------- | ---------- | ---------- |
| `desktopOnlyRows`      | true       | false      |
| `flushWindowMs`        | 30         | 150        |
| `text` stream          | true       | true       |
| `inputText` stream     | true       | false      |
| `output.text` stream   | true       | false      |
| `summaryText` stream   | true       | false      |
| `streamOutputCapBytes` | 262144     | 0          |
| `toolProgress`         | false      | true       |

唯一定义：`packages/shared/src/zcode-protocol-v4/core.ts:23-60`。profile 只控制交付/合并策略，不改变 Core 中会话事实。

## 5. Topic、snapshot、delta 与恢复

### 5.1 三类生产 topic 与窗口 Controller

| topic                            | snapshot                                      | delta                                 | 所有者 / 备注                                         |
| -------------------------------- | --------------------------------------------- | ------------------------------------- | ----------------------------------------------------- |
| `conversation/<sessionId>`       | 会话全量状态 + 60 行尾窗                      | 11 种 op，见下表                      | CLI projection                                        |
| `sessions-index/<workspaceId>`   | workspace 会话摘要列表                        | `session.upserted`、`session.removed` | Host/CLI 列表日志；workspaceId 使用统一 workspace key |
| `workspace-config/<workspaceId>` | 配置目录 + slash 命令目录                     | `config.updated` 整体替换             | workspace 默认值，不等于 session 当前选择             |
| `controller/workspaces`          | 窗口内 local/remote workspace facts           | `workspace.upserted/removed`          | Window Host Controller                                |
| `controller/tasks-index`         | 窗口任务地址、metadata、membership、live 状态 | `task.upserted/removed`               | Window Host Controller                                |

生产 topic schema：`packages/shared/src/zcode-protocol-v4/transport.ts:175-344`。topic key 对偶函数：`packages/shared/src/zcode-protocol-v4/transport.ts:1228-1238`、`packages/shared/src/zcode-protocol-v4/sessions-index.ts:118-128`、`packages/shared/src/zcode-protocol-v4/workspace-config.ts:71-81`。Controller 字段与 `task.address`/`task.meta` 一致性检查见 `packages/shared/src/zcode-protocol-v4/controller.ts:8-163`。

### 5.2 Subscribe / Resync / Unsubscribe

通用 subscribe 参数：`{topic:string, base?:{logEpoch:string,seq:number}, retryInitialization?:nonEmptyString, visibility?:"foreground"|"background"}`。`base` 只能表示客户端确实已完整应用的一致水位。`packages/shared/src/zcode-protocol-v4/transport.ts:122-143`

Conversation 订阅增加：

- `additionalDirectories?:string[]`，最多 256；
- `connectionId:string`、可信 `clientMode`；
- `workspace?:{workspacePath,workspaceIdentity?}`，Host 注入冷恢复身份；
- `legacyTaskIds?`、`worktreeSessionIds?`，各最多 200；
- `resumeThoughtLevel?:string`；
- Host 注入的 `workflowRunDeltas?`、`pluginDiscoveryUi?`、`historyFirst?`。

证据：`packages/shared/src/zcode-protocol-v4/transport.ts:459-489`。

公共 response 只有 `{ack:{subscriptionId,mode:"snapshot"|"resume",logEpoch}}`；conversation 可增加 openTiming。initial frame 由 request-scoped post-response outbox 在 response 后作为 `v4/conversation/frame` notification 发送。`packages/shared/src/zcode-protocol-v4/transport.ts:491-516`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:664-701`

```mermaid
sequenceDiagram
  participant UI as Client
  participant H as Host ownership registry
  participant C as CLI publisher
  UI->>H: subscribe(topic, base)
  H->>C: reserved subscribe + trusted connection/workspace
  C-->>H: ACK(subscriptionId, mode, logEpoch)
  H-->>UI: RPC result {ack}
  C->>H: initial/recovery physical wires
  H->>H: 按 subscriptionId 释放已登记的 pending 帧
  H-->>UI: v4/conversation/frame notifications
  C-->>UI: online deltas...
  UI->>H: resync(subscriptionId, base|null, forceSnapshot?)
  H-->>UI: ACK first, recovery wires after
```

Host 为“ACK 尚未返回但帧已到达”的竞态保存 pending ownership，最多 1,024 帧、32 MiB；超限整批失败，不 shift 单帧制造永久缺片。运行时换代使旧 owner 和旧 pending 失效，不向新 runtime 发送同名 unsubscribe。`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:194-197`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:451-500`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:605-680`

Resync 公共参数 `{subscriptionId,base:{logEpoch,seq}|null,forceSnapshot?:bool}`；CLI-facing 由 Host 补 `topic` 和 `connectionId`。Unsubscribe 要求 topic/subscriptionId/connectionId 精确匹配。`packages/shared/src/zcode-protocol-v4/transport.ts:518-558`

### 5.3 Logical frame 与全部 conversation delta

Logical frame：

| 字段                     | 类型 / 不变量                                                  |
| ------------------------ | -------------------------------------------------------------- |
| `topic`                  | string，必须与 wire outer 相同                                 |
| `subscriptionId`         | string，必须与 wire outer 相同                                 |
| `fromSeq,toSeq`          | number；增量区间 `(fromSeq,toSeq]`；snapshot 的 fromSeq 固定 0 |
| `sentAt`                 | CLI 时钟 timestamp                                             |
| `payload`                | `{kind:"snapshot",snapshot}` 或 `{kind:"deltas",deltas:[]}`    |
| `ttft?` / `ttftRelated?` | conversation 专用本地首字事实，后者最多 16 项                  |

证据：`packages/shared/src/zcode-protocol-v4/transport.ts:175-228`。

ConversationDelta 的 **11 种 op**：

| op                             | payload                                                                            | 施加语义                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `row.appended`                 | `{row}`                                                                            | 追加尾部                                                   |
| `row.upserted`                 | `{row}`                                                                            | 按 rowId 整行替换                                          |
| `row.removed`                  | `{fromRowId}`                                                                      | 删除已加载集合中 rowId 大于等于该值的所有行                |
| `row.delta`                    | `{rowId,path,append}`                                                              | 仅向流式行的 `text/inputText/output.text/summaryText` 追加 |
| `state.updated`                | `{patch:StatePatch}`                                                               | 在场键整键替换，不深合并                                   |
| `pluginUi.resourceUpdated`     | `{pluginId,serverName,uri,subscribers}`                                            | live-only，不改 snapshot                                   |
| `pluginUi.resourceListChanged` | `{pluginId,serverName,subscribers}`                                                | live-only                                                  |
| `pluginUi.instanceClosed`      | `{pluginId,serverName,subscribers}`                                                | live-only                                                  |
| `pluginUi.appToolCall`         | `{activity?,cancelled?,pluginId,serverName,subscribers,callId,toolName,arguments}` | 页面工具实例信箱，live-only                                |
| `workflowRun.updated`          | `{runId,revision,run?,cleared?,removedActors?,removedNodes?,actors?,nodes?}`       | header→删除→upsert，条目按 `(siteId,ordinal)` 整条替换     |
| `workflowRun.removed`          | `{runId,revision}`                                                                 | 生产者明确淘汰 run                                         |

证据：`packages/shared/src/zcode-protocol-v4/delta.ts:1-9`、`packages/shared/src/zcode-protocol-v4/delta.ts:42-71`、`packages/shared/src/zcode-protocol-v4/delta.ts:113-197`。没有中间插入、任意移动或任意字段级 JSON Patch；无法表达的结构变化走 snapshot 恢复。

### 5.4 ConversationSnapshot 全字段

| 顶层字段                                                | 关键子字段 / 状态                                                                                                                            | 证据                                                                                                                                     |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `runtimeInitialization?`                                | `initializing/ready/failed` + attemptId；failed 另带 reasonCode/message                                                                      | `packages/shared/src/zcode-protocol-v4/snapshot.ts:546-557`                                                                              |
| `protocolVersion`                                       | literal 1                                                                                                                                    | `packages/shared/src/zcode-protocol-v4/snapshot.ts:559-566`                                                                              |
| `sessionId,logEpoch,seq,revision`                       | 会话身份、日志代际、对齐水位、修订号                                                                                                         | 同上                                                                                                                                     |
| `control`                                               | phase、sessionEnded、canStop、stopState、stopTargetKind、activeWorks、lastError、apiRetry                                                    | `packages/shared/src/zcode-protocol-v4/snapshot.ts:137-150`                                                                              |
| `availability`                                          | fork、compact、switchModelConfig、setFollowupMode、queueEdit、sendQueuedNow、pauseGoal、resumeGoal、rewindFiles?；各项 allowed 或 reasonCode | `packages/shared/src/zcode-protocol-v4/snapshot.ts:152-173`                                                                              |
| `inputRouting`                                          | `startNow/enqueue/guide/reject/choice` + reasonCode?                                                                                         | `packages/shared/src/zcode-protocol-v4/snapshot.ts:175-182`                                                                              |
| `meta`                                                  | title、titleSource=`default/generated/custom`                                                                                                | `packages/shared/src/zcode-protocol-v4/snapshot.ts:184-190`                                                                              |
| `sharedContextImport?`                                  | 分享导入的只读来源状态                                                                                                                       | `packages/shared/src/zcode-protocol-v4/snapshot.ts:192-198`                                                                              |
| `config`                                                | modelSelection?、provider、model、thought、thoughtLevels、followupMode、mode、planEnabled?、permissionGrant?、planTransition?                | `packages/shared/src/zcode-protocol-v4/session-config.ts:4-29`                                                                           |
| `modelTransition`                                       | null 或 registryFallback 的 from/to provider+model 和 eventId                                                                                | `packages/shared/src/zcode-protocol-v4/session-config.ts:31-43`                                                                          |
| `usage`                                                 | contextWindow null 或 used/max/autoCompactThreshold/cache/breakdown；cumulative 四类 token                                                   | `packages/shared/src/zcode-protocol-v4/snapshot.ts:200-218`                                                                              |
| `queue`                                                 | items、autoDrain、pauseReason?；queue item 含 intent、dispatch、automationId?、toolDisallowlist?、editLock?                                  | `packages/shared/src/zcode-protocol-v4/snapshot.ts:220-254`                                                                              |
| `pendingInteractions`                                   | permission、userInput、workspaceHookReview、pluginInstall；kind 与 payload.kind 必须一致                                                     | `packages/shared/src/zcode-protocol-v4/snapshot.ts:256-391`                                                                              |
| `pendingCommands`                                       | commandId、clientId、type、state=`accepted/executing`、at                                                                                    | `packages/shared/src/zcode-protocol-v4/snapshot.ts:393-401`                                                                              |
| `backgroundWorks`                                       | workId、kind=`bash/subagent/workflow`、title、status、时间、anchorRowId 等                                                                   | `packages/shared/src/zcode-protocol-v4/snapshot.ts:403-424`                                                                              |
| `activitySummaryDismissed?`、`activityAvatarDismissed?` | at、workIds、subagentIds、workflowRunIds                                                                                                     | `packages/shared/src/zcode-protocol-v4/snapshot.ts:447-452`                                                                              |
| `completedActivityCount?`                               | 非负整数或 null；不含 Bash                                                                                                                   | `packages/shared/src/zcode-protocol-v4/snapshot.ts:584-590`                                                                              |
| `subagents?`                                            | revision、childSessionIds、running、endedTotal、ended?                                                                                       | `packages/shared/src/zcode-protocol-v4/snapshot.ts:426-468`                                                                              |
| `workflowRuns?`                                         | 动态工作流运行投影；冷恢复需从 journal 补种                                                                                                  | `packages/shared/src/zcode-protocol-v4/snapshot.ts:591-593`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/v4-bridge.ts:189-235` |
| `goal`                                                  | null 或 objective、status、iteration、verifications、iterations 等                                                                           | `packages/shared/src/zcode-protocol-v4/snapshot.ts:470-510`                                                                              |
| `plan`                                                  | null 或 items、updatedAt                                                                                                                     | `packages/shared/src/zcode-protocol-v4/snapshot.ts:512-516`                                                                              |
| `latestFileChanges?`                                    | 完整历史派生的轻量 turnHeader 或 null                                                                                                        | `packages/shared/src/zcode-protocol-v4/snapshot.ts:596-597`                                                                              |
| `workspaceHookAdmission?`                               | null 或 pendingCount、bundleDigest、workspaceIdentity?                                                                                       | `packages/shared/src/zcode-protocol-v4/snapshot.ts:530-537`                                                                              |
| `workspaceMcpAdmission?`                                | null 或 pendingCount、SHA-256 bundleDigest、workspaceIdentity?                                                                               | `packages/shared/src/zcode-protocol-v4/snapshot.ts:539-544`                                                                              |
| `rows`                                                  | `{window,totalCount,firstRowId}`；window 按 rowId 升序                                                                                       | `packages/shared/src/zcode-protocol-v4/snapshot.ts:518-528`                                                                              |

Session phase 为 `draft/prewarming/running/completedSuccess/completedInterrupted/error`；draft 为内存态、无 row、不落盘。`packages/shared/src/zcode-protocol-v4/snapshot.ts:28-39`。

Conversation row 共 9 种 wire kind：`turnHeader`、`userInput`、`assistantText`、`reasoning`、`toolCall`、`artifact`、`subagent`、`hookInvocation`、`timelineMarker`；display 另允许 `unreadable` 占位，防止单行未知字段使整段历史不可滚动。`packages/shared/src/zcode-protocol-v4/rows.ts:68-118`、`packages/shared/src/zcode-protocol-v4/rows.ts:121-203`、`packages/shared/src/zcode-protocol-v4/rows.ts:217-293`、`packages/shared/src/zcode-protocol-v4/rows.ts:333-355`、`packages/shared/src/zcode-protocol-v4/rows.ts:445-530`。Timeline marker 的 type 为 compact、forkNotice、forkCreated、modelChange、worktreeCreated、goalSet、goalVerify、retryNotice、checkpointRestored；其中 modelChange 有新旧两种载荷分支。`packages/shared/src/zcode-protocol-v4/rows.ts:359-428`

### 5.5 Sessions-index 与 workspace-config 载荷

`SessionSummary` 包含 sessionId/workspaceId/parentSessionId?/title/titleSource?/lastOutcome?/phase/sessionEnded/hasBackgroundWork/hasCompactWork?/workflowActivity?/pendingInteraction?/pendingInteractionSummary?/goalStatus?/activeInputClientId?/lastActivityAt/lastAssistantPreview?/createdAt。列表不携带 pending 问题正文。`packages/shared/src/zcode-protocol-v4/sessions-index.ts:12-63`

`workspace-config` 的 `configOptions` 项为 `{id,name,description?,category?,type:"select"|"boolean",currentValue:string|boolean,options?}`；option 为 `{value,name,description?,origin?,modelProviderId?,modelProviderName?,modelThoughtLevels?,modelDefaultThoughtLevel?}`；`slashCommands` 为 `{name,description,inputHint?,source?}`。`packages/shared/src/zcode-protocol-v4/workspace-config.ts:13-69`

## 6. V4 physical wire 分片

| 形态     | 字段                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| complete | `{wireVersion:3,kind:"complete",deliveryKind,logicalFrameId,logicalFrameOrdinal,topic,subscriptionId,frame}` |
| fragment | 公共字段 + `{fragmentIndex,fragmentCount,logicalBytes,checksum:{algorithm:"crc32",value:8hex},dataBase64}`   |

`deliveryKind = initial|online|recovery`；fragmentIndex 从零开始且小于 fragmentCount，fragmentCount 不超过 logicalBytes。`packages/shared/src/zcode-protocol-v4/wire.ts:7-43`、`packages/shared/src/zcode-protocol-v4/wire.ts:85-158`

默认限额：单物理帧 1 MiB；单 logical frame 16 MiB；1,024 片；32 个并发 assembly；总 staged 32 MiB；30 秒超时；subscriber buffer 500 ops/1 MiB；snapshot 60 行；rowsRange 单页最多 200 行。`packages/shared/src/zcode-protocol-v4/core.ts:64-101`

编码器先测 complete 的**真实外层 envelope**；超限才对 logical JSON 的 UTF-8 bytes 分片，每片 Base64，CRC32 校验整体。分片预算通过二分查找确定，不能仅按 logical JSON 长度猜测。`packages/shared/src/zcode-protocol-v4/wire-codec.ts:21-76`、`packages/shared/src/zcode-protocol-v4/wire-codec.ts:137-239`

Assembler 按 `(topic,subscriptionId)` 路由，以 ordinal tombstone 拒绝旧帧复活；逐片检查 metadata、canonical Base64、预算、片冲突、总长度、CRC32、严格 UTF-8、JSON 和业务 schema，全部通过才发布一个 logical frame。`packages/shared/src/zcode-protocol-v4/wire-assembler.ts:144-190`、`packages/shared/src/zcode-protocol-v4/wire-assembler.ts:192-253`、`packages/shared/src/zcode-protocol-v4/wire-assembler.ts:304-472`。`discard` 清路由 tombstone；`abort` 释放 active bytes 但保留 tombstone。`packages/shared/src/zcode-protocol-v4/wire-assembler.ts:475-506`

## 7. `v4/command`：39 种命令的完整参数面

### 7.1 Envelope、校验与 ACK

Envelope：`{workspace?:WorkspaceRef,pluginDiscoveryUi?:true,inputOrigin?:"desktop"|"mobile",ttft?,commandId:string,clientId:string,sessionId:string|null,baseRevision?:number,baseLogEpoch?:string,type:CommandType,payload:unknown,issuedAt:timestamp}`。`createSession` 的 sessionId 为 null。`issuedAt` 只用于遥测，不参与裁决。`packages/shared/src/zcode-protocol-v4/command.ts:439-459`

`parseCommandEnvelope` 先校 envelope，再按 `type` 选 payload schema；CAS 集合要求 baseRevision，row-target 集合要求 baseLogEpoch。`packages/shared/src/zcode-protocol-v4/command.ts:461-489`

ACK：`{memoryEnabled?:bool,ttftExcluded?:"capacity",commandId,status:"accepted"|"rejected"|"stale"|"duplicate"|"noop"|"failed",reasonCode?,message?,revisionAtDecision,result?}`。accepted 只表示当前进程接纳，最终事实以持久投影中的 sourceCommandId 为准。`packages/shared/src/zcode-protocol-v4/command.ts:491-578`

### 7.2 命令逐项表

记号：`Target` = `{rowId:int≥0,entityId:nonEmptyString}`；`Selection` = 共享 modelSelection schema；`AttachmentRef` 见 §8；所有条目权威 schema 位于 `packages/shared/src/zcode-protocol-v4/command.ts:88-389`，附加执行实现见 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/v4-bridge.ts:308-458`。

|   # | type                              | payload 字段（`?` 为可选）                                                                                                                                                                                                                                                                                                                                                                                             | 特别约束 / 结果                                                                                                                  |
| --: | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
|   1 | `createSession`                   | sessionId?、additionalDirectories?≤256、workspaceId、cwd?、worktreeCreation?、permissionScope?:session、firstInput?、config?、mcpServers?、offPeakToolEnabled?、dynamicWorkflowEnabled?、dynamicWorkflowMode?                                                                                                                                                                                                          | firstInput 含 text/attachments?/modelSelection?/mode?/planEnabled?/source?；Host 独有 cwd/worktree 注入权；result 带新 sessionId |
|   2 | `createSelectionSideSession`      | firstInput?:`{text,modelSelection?}`                                                                                                                                                                                                                                                                                                                                                                                   | 父 session 由 envelope 指定；result 带 child sessionId                                                                           |
|   3 | `sendText`                        | text、attachments?、requestedDelivery?:startNow/queue/guide、genUiContext?、browserAmbientContext?、context_refs?≤1、source?、heldQueueDisposition?、expectedHeldQueueItemIds?、modelSelection?、modelSelectionBasis?、mode?、planEnabled?、modelExecution?、highspeedMeta?、automationId?、offPeakTaskId?、offPeakRunType?、botDeliveryTarget?、inputOrigin?、botGroupSource?、conversationQuotes?、toolDisallowlist? | automation 与 offPeak 互斥；offPeakRunType 需 offPeakTaskId；modelExecution 需 modelSelection；结果 inputAccepted                |
|   4 | `sendGoalCommand`                 | text、displayText?、modelSelection?、mode?、planEnabled?、heldQueueDisposition?、expectedHeldQueueItemIds?                                                                                                                                                                                                                                                                                                             | 输入型 goal 命令                                                                                                                 |
|   5 | `stop`                            | expectedForegroundExecutionId?                                                                                                                                                                                                                                                                                                                                                                                         | 防止迟到 stop 误停后续执行                                                                                                       |
|   6 | `stopSubagent`                    | taskId、executionId                                                                                                                                                                                                                                                                                                                                                                                                    | 双身份精确停止                                                                                                                   |
|   7 | `compact`                         | modelSelection?                                                                                                                                                                                                                                                                                                                                                                                                        | 输入型维护命令；idle 立即，busy/held 进 FIFO                                                                                     |
|   8 | `forkAssistant`                   | target、targetCwd?:`{cwd,childSessionId,worktreeCreation}`                                                                                                                                                                                                                                                                                                                                                             | CAS + row target；result 带 fork sessionId                                                                                       |
|   9 | `applyFileRewind`                 | target                                                                                                                                                                                                                                                                                                                                                                                                                 | CAS；结果含 applied/preview/response                                                                                             |
|  10 | `editUserQuery`                   | target、newText、replacementKind?、contextAttachmentCount?、genUiContext?、context_refs?≤1、source?、conversationQuotes?、attachments?、modelSelection?、modelExecution?、highspeedMeta?、workspaceMode?:preserve/rewind、mode?、planEnabled?                                                                                                                                                                          | CAS；结果 disposition=`rewind/fork/blocked`，新实现正常 edit 不另建 child                                                        |
|  11 | `retryTurn`                       | target                                                                                                                                                                                                                                                                                                                                                                                                                 | CAS + row target                                                                                                                 |
|  12 | `setAssistantFeedback`            | target、feedback:`like/dislike/null`                                                                                                                                                                                                                                                                                                                                                                                   | CAS + row target                                                                                                                 |
|  13 | `setHighspeedMetrics`             | target、regularTps、outputTokens、durationMs、highspeedTps、savedDurationMs、modelDurationMs?、toolDurationMs?、otherDurationMs?                                                                                                                                                                                                                                                                                       | row target，但不在 CAS 集合                                                                                                      |
|  14 | `sendQueuedNow`                   | queueItemId、modelSelection?、modelExecution?、highspeedMeta?                                                                                                                                                                                                                                                                                                                                                          | CAS；modelExecution 需 selection                                                                                                 |
|  15 | `lockQueueItemEdit`               | queueItemId、editorId                                                                                                                                                                                                                                                                                                                                                                                                  | 仅未锁 queued 项可锁                                                                                                             |
|  16 | `releaseQueueItemEdit`            | queueItemId                                                                                                                                                                                                                                                                                                                                                                                                            | 释放编辑锁                                                                                                                       |
|  17 | `editQueueItem`                   | queueItemId、newText、editorId?、attachments?、conversationQuotes?、modelSelection?、mode?、planEnabled?                                                                                                                                                                                                                                                                                                               | 不走 revision CAS；持锁是并发边界                                                                                                |
|  18 | `applyQueueItemsConfig`           | queueItemIds 非空、modelSelection?、mode?                                                                                                                                                                                                                                                                                                                                                                              | 至少一个配置字段；不合格项跳过                                                                                                   |
|  19 | `reorderQueueItem`                | queueItemId、beforeQueueItemId:string/null                                                                                                                                                                                                                                                                                                                                                                             | CAS；null 表示队尾                                                                                                               |
|  20 | `deleteQueueItem`                 | queueItemId                                                                                                                                                                                                                                                                                                                                                                                                            | CAS                                                                                                                              |
|  21 | `setAutoDrain`                    | autoDrain                                                                                                                                                                                                                                                                                                                                                                                                              | CAS                                                                                                                              |
|  22 | `resolveInteraction`              | interactionId、answer:`{optionId?,freeText?,action?:accept/decline/cancel,content?:Record}`                                                                                                                                                                                                                                                                                                                            | 先到先得；重复/迟到 noop                                                                                                         |
|  23 | `respondWorkspaceHookReview`      | Hook target + decision                                                                                                                                                                                                                                                                                                                                                                                                 | 具体 target/decision 由 workspace-hook-review schema 定义                                                                        |
|  24 | `toggleWorkspaceHookReviewItem`   | Hook target + reviewItemId、enabled                                                                                                                                                                                                                                                                                                                                                                                    | 单项开关                                                                                                                         |
|  25 | `revokeWorkspaceHookTrust`        | Hook target+reviewItemIds 非空，或 Hook trust revoke target                                                                                                                                                                                                                                                                                                                                                            | 联合 payload                                                                                                                     |
|  26 | `requestWorkspaceHookReview`      | requestWorkspaceHookReviewTarget                                                                                                                                                                                                                                                                                                                                                                                       | 软门禁开启审核 flow                                                                                                              |
|  27 | `snoozeInteractionAutoResolution` | interactionId                                                                                                                                                                                                                                                                                                                                                                                                          | 首次有效操作永久暂停本次自动结束                                                                                                 |
|  28 | `switchModelConfig`               | provider、model、thought                                                                                                                                                                                                                                                                                                                                                                                               | CAS                                                                                                                              |
|  29 | `switchCollaborationMode`         | mode:`build/edit/plan/yolo/guarded`                                                                                                                                                                                                                                                                                                                                                                                    | CAS；不接受 auto                                                                                                                 |
|  30 | `setFollowupMode`                 | mode:`queue/guide`                                                                                                                                                                                                                                                                                                                                                                                                     | CAS                                                                                                                              |
|  31 | `pauseGoal`                       | `{}`                                                                                                                                                                                                                                                                                                                                                                                                                   | CAS                                                                                                                              |
|  32 | `resumeGoal`                      | `{}`                                                                                                                                                                                                                                                                                                                                                                                                                   | CAS                                                                                                                              |
|  33 | `cancelBackgroundWork`            | workId                                                                                                                                                                                                                                                                                                                                                                                                                 | 取消拒绝有 `fault.command.backgroundWorkCancelRejected.*`                                                                        |
|  34 | `resumeWorkflowRun`               | workId、name?                                                                                                                                                                                                                                                                                                                                                                                                          | workId 等于 runId；CLI 判断可恢复性                                                                                              |
|  35 | `startSavedWorkflow`              | name、scope?:project/global、args?:Record                                                                                                                                                                                                                                                                                                                                                                              | 不经普通模型文案；ACK 带 runId/toolCallId                                                                                        |
|  36 | `amendWorkflowRunSettings`        | 共享 `amendWorkflowRunSettingsPayloadSchema`                                                                                                                                                                                                                                                                                                                                                                           | 结果/拒绝词表由同一模块导出                                                                                                      |
|  37 | `renameSession`                   | title                                                                                                                                                                                                                                                                                                                                                                                                                  | 修改会话 meta                                                                                                                    |
|  38 | `deleteSession`                   | `{}`                                                                                                                                                                                                                                                                                                                                                                                                                   | 与文件永久删除的 storage RPC 区分                                                                                                |
|  39 | `discardSharedContext`            | contextId                                                                                                                                                                                                                                                                                                                                                                                                              | 丢弃已导入共享上下文引用                                                                                                         |

CAS 集合的实际枚举：applyFileRewind、forkAssistant、editUserQuery、retryTurn、setAssistantFeedback、sendQueuedNow、reorderQueueItem、deleteQueueItem、setAutoDrain、switchModelConfig、switchCollaborationMode、setFollowupMode、pauseGoal、resumeGoal。Row-target 集合另含 setHighspeedMetrics。`packages/shared/src/zcode-protocol-v4/command.ts:410-437`

### 7.3 命令结果与对账

`commandResult` 的判别分支：create/fork 类带 sessionId 和可选 input；resolveInteraction 带 resolvedBy；applyFileRewind 带 preview；editUserQuery 带 disposition；startSavedWorkflow 带 runId/toolCallId；amendWorkflowRunSettings 使用独立结果；普通输入为 inputAccepted；恢复时还可能回 inputDisposition。`packages/shared/src/zcode-protocol-v4/command.ts:503-562`

`v4/commands/query` 入参 `{commands:[{sessionId:string|null,commandId}],clock?:true}`，1–64 项；clock 只能查 sessionId=null 的全局桶。返回 `{results:[{key,result:CommandAck|"unknown",turn?:{turnId,state}}],clock?}`。`packages/shared/src/zcode-protocol-v4/command.ts:580-634`。查询失败 `fault.command.queryUnavailable` 表示不能确认，不表示业务执行失败。

## 8. V4 全部 40 个 RPC 方法及查询载荷

### 8.1 控制与订阅（10 个）

| 方法                          | 参数 → 结果                                                                       | 实现                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `v4/connection/flow`          | `{connectionId,state:saturated/drained/closed}` → `{}`                            | `packages/shared/src/zcode-protocol-v4/transport.ts:427-438`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:659-663` |
| `v4/controller/subscribe`     | Controller topic + base? + visibility? → `{ack}`                                  | `packages/shared/src/zcode-protocol-v4/controller.ts:258-274`                                                                          |
| `v4/controller/resync`        | `{subscriptionId,base 或 null,forceSnapshot?}` → `{ack}`                          | `packages/shared/src/zcode-protocol-v4/controller.ts:276-292`                                                                          |
| `v4/controller/unsubscribe`   | `{subscriptionId}`                                                                | `packages/shared/src/zcode-protocol-v4/controller.ts:294-297`                                                                          |
| `v4/conversation/subscribe`   | 按 topic 前缀分派 conversation/sessions-index/workspace-config → `{ack}`          | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:664-687`                                                               |
| `v4/sessionsIndex/reconcile`  | `{workspaceId,sessionIds≤256}` → 每项 exists=false+deleted=false，或持久 metadata | `packages/shared/src/zcode-protocol-v4/sessions-index.ts:82-116`                                                                       |
| `v4/conversation/resync`      | subscriptionId/base/forceSnapshot → `{ack}`                                       | `packages/shared/src/zcode-protocol-v4/transport.ts:518-549`                                                                           |
| `v4/conversation/unsubscribe` | topic/subscriptionId/connectionId → `{}`                                          | `packages/shared/src/zcode-protocol-v4/transport.ts:551-558`                                                                           |
| `v4/command`                  | Envelope → CommandAck                                                             | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:788-791`                                                               |
| `v4/commands/query`           | 1–64 个命令键 → 对应对账结果                                                      | `packages/shared/src/zcode-protocol-v4/command.ts:595-634`                                                                             |

Controller 方法属于 Window Host 控制面；不要把它们当作 CLI `dispatchRequest` 中已有的会话 case。

### 8.2 Conversation 查询（17 个）

| 方法                                      | 参数与结果要点                                                                                                                         | 证据                                                                                                                        |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `v4/conversation/rowsRange`               | workspace?、sessionId、clientMode?、beforeRowId?、limit 1–200、residency?:resident-only → rows、atSeq、atRevision、atLogEpoch、hasMore | `packages/shared/src/zcode-protocol-v4/transport.ts:560-589`                                                                |
| `v4/conversation/inputPrediction`         | sessionId、revision、draft?≤4000、requestId?≤128 → decision、最多 3 个 `{text≤40,confidence}`、topConfidence、requestId?               | `packages/shared/src/zcode-protocol-v4/input-prediction/contract.ts:11-72`                                                  |
| `v4/conversation/plans`                   | workspace?、sessionId → 当前有效分支终态 ExitPlanMode rows（最新优先）、atSeq、atLogEpoch                                              | `packages/shared/src/zcode-protocol-v4/transport.ts:591-609`                                                                |
| `v4/conversation/fileChanges`             | workspace?、sessionId、target、baseRevision、baseLogEpoch → 文件/增删行总数、state?、逐文件 patches                                    | `packages/shared/src/zcode-protocol-v4/transport.ts:611-653`                                                                |
| `v4/conversation/backgroundBashOutput`    | sessionId、workId → 任务授权的有界输出；调用方不能传任意路径                                                                           | `packages/shared/src/zcode-protocol-v4/transport.ts:420-425`                                                                |
| `v4/conversation/offPeakControl`          | `action=replace_ticket` 或 `cancel` + sessionId/对应控制字段 → `{accepted}`；仅驻留 runtime                                            | `packages/shared/src/off-peak-execution.ts:39-64`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:719-725` |
| `v4/conversation/fileRewindPreview`       | workspace?、sessionId、target、baseRevision、baseLogEpoch → canApply、ignoredFiles、safeFiles、unsafeFiles                             | `packages/shared/src/zcode-protocol-v4/transport.ts:784-843`                                                                |
| `v4/conversation/workflowRunEvents`       | workspace?、sessionId、runId、afterSequence?、limit?≤500 → events、hasMore；journal cursor                                             | `packages/shared/src/zcode-protocol-v4/transport.ts:655-719`                                                                |
| `v4/conversation/workflowRuns`            | workspace?、sessionId、limit?≤64 → run summaries                                                                                       | `packages/shared/src/zcode-protocol-v4/transport.ts:721-782`                                                                |
| `v4/conversation/workflowRunArtifacts`    | workspace?、sessionId、runId → 全量产物元数据/版本，不含正文                                                                           | `packages/shared/src/zcode-protocol-v4/workflow-artifacts.ts:181-205`                                                       |
| `v4/conversation/workflowRunArtifactData` | 同上 + artifactId、afterSequence?、limit?≤500、fields?≤32 → items、hasMore                                                             | `packages/shared/src/zcode-protocol-v4/workflow-artifacts.ts:207-269`                                                       |
| `v4/conversation/workflowRunArtifactRead` | runId、artifactId、version、offset、limit≤512KiB → Base64、mediaType、totalBytes、nextOffset                                           | `packages/shared/src/zcode-protocol-v4/workflow-artifacts.ts:271-337`                                                       |
| `v4/conversation/workflowRunWorkspace`    | workspace?、sessionId、runId → world-read/world-run 节点轻清单、truncated?                                                             | `packages/shared/src/zcode-protocol-v4/workflow-workspace.ts:88-110`                                                        |
| `v4/conversation/workflowRunNodeResult`   | 同上 + siteId、ordinal、maxBytes?≤32KiB → status、result?、error?、truncated、totalBytes                                               | `packages/shared/src/zcode-protocol-v4/workflow-workspace.ts:112-144`                                                       |
| `v4/conversation/usage`                   | sessionId → input/output/reasoning/cache token、request/error count、inputBaselineBySource                                             | `packages/shared/src/zcode-protocol-v4/transport.ts:858-880`                                                                |
| `v4/conversation/contextComposition`      | sessionId、modelSelection? → `{composition:ContextComposition 或 null}`                                                                | `packages/shared/src/zcode-protocol-v4/context-composition/contract.ts:95-143`                                              |
| `v4/conversation/attachmentRead`          | workspace?、sessionId、ref、target、attachmentIndex、offset、limit → 任意已授权 MIME 的分块                                            | `packages/shared/src/zcode-protocol-v4/transport.ts:1149-1199`                                                              |

`ContextComposition` 的 11 个细分类别为 system_prompt、meta_user_context、skills、tool_prompt、system_tool_schemas、mcp_tool_schemas、app_tool_schemas、deferred_tool_schemas、reminders、compact_summary、messages；只返回名称、token 和分类统计，不返回正文。`packages/shared/src/zcode-protocol-v4/context-composition/contract.ts:11-29`、`packages/shared/src/zcode-protocol-v4/context-composition/contract.ts:69-123`

### 8.3 App usage 与存储治理（6 个）

| 方法                                          | 参数与结果                                                                                                 | 证据                                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `v4/usage/stats`                              | `{range:APP_USAGE_RANGES,timeZone?}` → AppUsageSnapshot                                                    | `packages/shared/src/zcode-protocol-v4/transport.ts:845-856`             |
| `v4/storage/sessionData/measure`              | `{sessionIds:[],directories:[{workspacePath,workspaceIdentity?}]}` → 每 session bytes 和 memory bytes      | `packages/shared/src/zcode-protocol-v4/session-data/contract.ts:6-25`    |
| `v4/storage/sessionData/purge`                | 同上 → deleted、kept(running/referenced)、failed、memory                                                   | `packages/shared/src/zcode-protocol-v4/session-data/contract.ts:27-51`   |
| `v4/storage/sessionData/deletionPreview`      | `{sessionId,workspace}` → revision、引用/fork 树、保留产物、blockedReason、incomplete/completed            | `packages/shared/src/zcode-protocol-v4/session-data/contract.ts:53-85`   |
| `v4/storage/sessionData/deletionPreviewBatch` | items 1–100 → 与输入顺序一致的 preview 或 error                                                            | `packages/shared/src/zcode-protocol-v4/session-data/contract.ts:86-111`  |
| `v4/storage/sessionData/deletionExecute`      | preview 参数 + revision + operationId → deleted/blocked/incomplete、sessionIds、retainedArtifacts、reason? | `packages/shared/src/zcode-protocol-v4/session-data/contract.ts:113-129` |

这些方法直接访问 store 和 registry，不经过 conversation projection；删除预检/执行之间的 revision 是变更闸门。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:777-787`

### 8.4 附件独立方法（7 个，加 conversationAttachmentRead 共 8 个）

| 方法                             | 参数 → 结果                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `v4/attachment/begin`            | workspace?、connectionId、uploadId、sessionId、fileName、mime、totalBytes、totalChunks、SHA-256 → staging+nextChunkIndex 或 committed+ref |
| `v4/attachment/chunk`            | connectionId、uploadId、sessionId、chunkIndex、dataBase64 → uploadId、nextChunkIndex                                                      |
| `v4/attachment/commit`           | connectionId、uploadId、sessionId → `{ref}`                                                                                               |
| `v4/attachment/abort`            | 同 commit → `{}`                                                                                                                          |
| `v4/attachment/read`             | workspace?、sessionId、ref、target?+attachmentIndex?、offset、limit → 有界 Base64/类型/总字节/nextOffset                                  |
| `v4/attachment/previewSource`    | 同 read 的无 offset/limit 版本 + clientMode → local_path(video) 或 chunked                                                                |
| `v4/conversation/attachmentStat` | workspace?、sessionId、ref、target、attachmentIndex → mediaType、totalBytes、mtimeMs?                                                     |
| `v4/conversation/attachmentRead` | Share 用的严格 target+index 授权读取，见 §8.2                                                                                             |

逐字段 schema：`packages/shared/src/zcode-protocol-v4/transport.ts:900-1072`、`packages/shared/src/zcode-protocol-v4/transport.ts:1088-1226`。

上传默认限制：总文件 20 MiB、单片解码 512 KiB、最多 64 片、16 个并发上传、总 staged 64 MiB、上传 TTL 5 分钟；零字节必须零片。`packages/shared/src/zcode-protocol-v4/core.ts:85-100`、`packages/shared/src/zcode-protocol-v4/transport.ts:927-1004`

`v4AttachmentPutParamsSchema` 虽然存在，但只描述 Renderer 内部 full-data 调用，**不是生产 RPC 方法**；线上只允许 begin/chunk/commit/abort。`packages/shared/src/zcode-protocol-v4/transport.ts:882-898`

Command 中只传 `{ref,fileName,mime,bytes,sourceKind?,messageCount?,previewRef?}`，不传附件正文。`packages/shared/src/zcode-protocol-v4/attachment-ref.ts:4-17`

```mermaid
sequenceDiagram
  participant U as UI file input
  participant H as Host attachment facade
  participant C as CLI attachment store
  U->>H: begin(metadata,totalBytes,totalChunks,sha256)
  H->>C: begin + trusted connection/workspace
  C-->>U: staging(nextChunkIndex) or committed(ref)
  loop each ordered chunk
    U->>H: chunk(uploadId,chunkIndex,canonical base64)
    H->>C: bounded decoded bytes
    C-->>U: nextChunkIndex
  end
  alt commit
    U->>C: commit(uploadId)
    C-->>U: AttachmentRef
    U->>C: v4/command(sendText, refs only)
  else cancel/failure/closed attachment
    U->>C: abort(uploadId)
    C-->>U: {}
  end
```

## 9. 旧协议：完整方法名、方向与 schema 归属

旧协议仍与 V4 并存，不应把“deprecated”理解为“当前没有处理”。V4 主链的新输入、停止、后台取消、usage 已切换；旧 case 仍用于旧 Host 和少量内部调用。弃用边界逐条见 `packages/shared/src/zcode-protocol/index.ts:4444-4469`、`packages/shared/src/zcode-protocol/index.ts:4556-4563`。

**词表、schema、dispatch 是三层独立事实。** `zcodeProtocolMethods` 中 appControl、interaction、automation、OffPeak、topic resource 等名字可以由专用端口或其他方向使用，并不会仅因列入对象就自动成为 `ZCodeProtocolAgentServer.dispatchRequest` 的入站 case；实际入站以 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:657-1043` 为准。下表同时保留 schema 级兼容词汇，功能是否可用及真实调用入口在 [09-feature-flows.md](09-feature-flows.md) 另列。

下表的“入”是 Host/App→CLI，“反”是 CLI→Host/App，“双向事件”是 subscription 下行/反向请求上行。

### 9.1 会话与生命周期

| 方法                                | 方向         | 参数 / 结果 schema 或行为                                                                                                       |
| ----------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `runtime/capabilities`              | 入           | Host capabilities → CLI 能力位；当前 CLI 返回 residentRowsRange、worktreeCwd、extensionInputSource 等 true                      |
| `session/create`                    | 入           | workspace、sessionId?、parentSessionId?、model/mode/thought、MCP、工具 allow/deny、importedHistory、OffPeak/DWF 开关等          |
| `session/resume`                    | 入           | sessionId、workspace?、MCP、工具约束与功能开关；冷恢复保持 create 约束                                                          |
| `session/list`                      | 入           | workspace?、sessionIds?1–64、limit? → sessions                                                                                  |
| `session/subagents`                 | 入           | sessionId、endedCursor?、endedLimit≤100 → revision、childSessionIds、running、ended 分页                                        |
| `session/requestRuntimePreferences` | 入           | sessionId、scope、workspace?、directorySessionId? → 目录、搜索、记忆、模型预算等 Host 偏好                                      |
| `subagents/readRuntimeConfig`       | 入           | sessionId、workspace? → 结构化 subagent 配置                                                                                    |
| `session/readReplyLanguage`         | 入           | sessionId → language 或 null；2 秒请求预算                                                                                      |
| `session/read`                      | 入           | sessionId、deliveryKind?、messageLimit?、afterSeq?、contentProfile?:full/index → SessionStateSnapshot                           |
| `session/messages`                  | 入           | sessionId、afterMessageId?、limit?、direction?:forward/backward → messages                                                      |
| `session/events`                    | 入           | sessionId、afterSeq?、limit? → events                                                                                           |
| `session/debug`                     | 入           | 实际分派 `querySessionDebug`                                                                                                    |
| `session/subscribe`                 | 入           | sessionId、deliveryKind、afterSeq?、includeSnapshot 默认 false → sessionId、eventSeq、events、snapshot?                         |
| `session/send`                      | 入，兼容     | content、附件、模型选择/执行、inputId/queryId、revision、automation/offPeak、botDeliveryTarget 等 → accepted=true/stateRevision |
| `session/stop`                      | 入，兼容     | sessionId；NDJSON 可旁路长任务                                                                                                  |
| `session/cancelBackgroundTask`      | 入，兼容     | sessionId、taskId → cancelled、reason?、snapshot?、status、taskId                                                               |
| `session/fork`                      | 内部 op 兼容 | sessionId、target、expectedRevision? → forkedSessionId、target ids、response、snapshot                                          |
| `session/compact`                   | 入           | sessionId、inputId?、instructions?、expectedRevision? → response/snapshot/compact 状态                                          |
| `session/goal`                      | 入           | sessionId、action=show/set/replace/pause/resume/clear、objective? 等 → response/snapshot/startedTurn?                           |
| `session/close`                     | 入           | sessionId、expectedPersistence? → closed?                                                                                       |
| `session/releaseUnderDirectory`     | 入           | directory → released[]、busy[]；任一会话忙则全部不卸载                                                                          |
| `session/setModel`                  | 入，桌面旧链 | sessionId、model、expectedRevision?、persistAsWorkspaceLastUsed 默认 true                                                       |
| `session/setThoughtLevel`           | 入，旧链     | sessionId、thoughtLevel?、expectedRevision?、persistAsWorkspaceLastUsed 默认 true                                               |
| `session/setMode`                   | 入，旧链     | sessionId、mode、expectedRevision?                                                                                              |
| `session/lifecycle/getState`        | 入           | sessionId → state、generation、revision、lastError                                                                              |
| `session/lifecycle/ensureReady`     | 入           | sessionId、workspace? → completed=true                                                                                          |
| `session/lifecycle/stop`            | 入           | sessionId → completed=true；停止 runtime，不只是停止生成                                                                        |
| `session/lifecycle/restart`         | 入           | sessionId、workspace? → completed=true                                                                                          |
| `session/lifecycle/changed`         | 通知         | SessionLifecycleSnapshot                                                                                                        |
| `session/usage`                     | 入，兼容     | sessionId → 会话 token 聚合                                                                                                     |
| `usage/stats`                       | 入，兼容     | range/timeZone? → AppUsageSnapshot                                                                                              |
| `computer-use/operation-event`      | 上行事件     | turn/tool/session 的 operation event；kind 与 eventId/sequenceNumber/sessionId/timestamp                                        |

方法名：`packages/shared/src/zcode-protocol/index.ts:4426-4469`、`packages/shared/src/zcode-protocol/index.ts:4556-4573`；分派：`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:794-854`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:971-1043`。字段：`packages/shared/src/zcode-protocol/index.ts:1966-2398`、`packages/shared/src/zcode-protocol/index.ts:2400-2526`、`packages/shared/src/zcode-protocol/index.ts:4377-4410`。

SessionStateSnapshot 为 `{protocol:{name:"ZCode Protocol",version:1},session,settings,projection,runtime,messages,goalStats?,todos?,todoGroups?,slashCommands?}`。`packages/shared/src/zcode-protocol/index.ts:1462-1481`

### 9.2 旧 session event 全集

公共 envelope：`{eventId,sessionId,turnId?,seq:int≥0,traceId?,timestamp, deliveryKind?}`；由 `type` 判别 payload。`packages/shared/src/zcode-protocol/index.ts:1483-1493`

| type                     | payload 要点                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `session.created`        | mode、contextWindow                                                                                |
| `session.resumed`        | directory、interruptedToolCount、messageCount、partCount、若干恢复计数                             |
| `session.updated`        | 有界 JSON object                                                                                   |
| `session.titleUpdated`   | messageID?、previousTitle、source、title                                                           |
| `session.closed`         | reason?                                                                                            |
| `turn.started`           | turnNumber、input、inputId?/queryId?、来源、workflowLaunch?、executionKind?、attachments? 等       |
| `turn.steerQueued`       | pendingInputId、input、inputPreview、targetTurnId、queueLength、delivery? 等                       |
| `turn.steerDrained`      | pendingInputIds、queryIds?、targetTurnId、injectedMessageIds、drainedInputs?                       |
| `turn.completed`         | response、tokenCount、usage?、toolCallCount、duration、cacheStats?、resultType、inputId?           |
| `turn.failed`            | error detail、turnPhase、inputId?、backgroundSubagentResultConsumed?                               |
| `message.upserted`       | content、attachments?、toolCalls?、type?、compactBoundary?                                         |
| `message.removed`        | messageId、reason?                                                                                 |
| `part.started/upserted`  | part                                                                                               |
| `part.delta`             | messageId、partId、field?:text/reasoning/input/output、delta                                       |
| `part.removed`           | messageId、partId、reason?                                                                         |
| `model.streaming`        | kind=start/finish/error/text/reasoning/tool_input/tool_call 等，附带 message/part/tool ID 与 delta |
| `tool.updated`           | kind=scheduled/started/progress/result/error/batch/raw                                             |
| `permission.requested`   | tool 身份、riskLevel、reason、input、options、origin? 等                                           |
| `permission.resolved`    | request/tool 身份、decision?、reason?、modifiedInput?、inputSummary?                               |
| `userInput.requested`    | requestId、prompt、inputType?:text/choice/confirm、choices?                                        |
| `userInput.resolved`     | requestId、value?、cancelled?                                                                      |
| `checkpoint.created`     | JSON object                                                                                        |
| `rewind.triggered`       | JSON object                                                                                        |
| `streamRecovery.updated` | JSON object                                                                                        |

枚举与 union 绑定：`packages/shared/src/zcode-protocol/index.ts:1547-1574`、`packages/shared/src/zcode-protocol/index.ts:1590-1941`。

### 9.3 Workspace、Provider 与模型辅助

| 方法                                        | 参数 → 结果 / 约束                                                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace/readPresentation`                | workspace → mode + slashCommands                                                                                                                           |
| `workspace/hooks/trustGrant`                | workspace、bundleDigest、hookDeclarationDigest → accepted、结构化 reasonCode?                                                                              |
| `provider/updateAccountConfig`              | revision、basedOnZCodeBuiltinRevision、providers、states → receivedRevision/providerCount/status                                                           |
| `provider/refreshRegistry`                  | reason → refreshed=true                                                                                                                                    |
| `workspace/updateInteractionPreferences`    | workspace、AskUserQuestion 自动结束开关 → workspace、开关、snoozedInteractionCount                                                                         |
| `workspace/updateModelIoPreferences`        | workspace、fullRetentionEnabled → workspace、开关、updatedSessionCount                                                                                     |
| `workspace/updateOffPeakToolPolicy`         | workspace、enabled → 同形结果                                                                                                                              |
| `workspace/updateDynamicWorkflowPolicy`     | workspace、enabled、mode? → workspace/enabled                                                                                                              |
| `workspace/generateText`                    | workspace、selection、prompt 或 messages、tools?、querySource、maxOutputTokens?、operationId? → text、selection、toolCalls?、finishReason?、usage?         |
| `workspace/cancelGenerateText`              | operationId → operationId、cancelled；活跃 operationId 不允许重复占用                                                                                      |
| `provider/testModelConnectivity`            | workspace、selection → success=true                                                                                                                        |
| `interaction/requestProviderRuntimeHeaders` | **反向**：requestId/session/workspace/model/provider、accountAccess?、expectedAccountScope?、拒绝指纹?、reason → headersApplied=true+requestAuth，或 false |
| `interaction/requestOfficialMcpAuthHeaders` | **反向**：pluginId/workspace/targetOrigin、consumer?、mcpKey? → `{ok:true,headers}` 或 `{ok:false,reason}`                                                 |
| `interaction/requestCredentialCipher`       | **反向**：UUID requestId、operation=encrypt/decrypt、value → `{ok:true,value}` 或结构化 error；不是通用明文传输通道                                        |

方法表：`packages/shared/src/zcode-protocol/index.ts:4470-4486`、`packages/shared/src/zcode-protocol/index.ts:4565-4569`；字段：`packages/shared/src/zcode-protocol/index.ts:2527-3078`；凭据 envelope：`packages/shared/src/validation.ts:18-61`。Provider 错误码 -32032 和 -32033 用于配置网络错误与 project token 网络失败分类。`packages/shared/src/zcode-protocol/index.ts:2969-3009`

### 9.4 MCP、插件 UI 与 App-Provided Tools

公共插件作用域包含 `instance`、workspace、sessionId、pluginId、serverName；实例身份还包括 `scopeId` 与 `generation`。`packages/shared/src/zcode-protocol/index.ts:939-969`、`packages/shared/src/zcode-protocol/index.ts:1077-1098`

| 方法                          | 方向 | 参数 → 结果                                                                                            |
| ----------------------------- | ---- | ------------------------------------------------------------------------------------------------------ |
| `mcp/list`                    | 入   | workspace、mcpServers?、mode=connect/status 默认 connect → statuses                                    |
| `workspace/mcp/trust`         | 入   | workspace、serverName、declarationDigest、trusted → accepted、reasonCode?                              |
| `mcp/readResource`            | 入   | 实例作用域 + uri → contents（URI/mime/text/blob/\_meta）                                               |
| `mcp/uiOpenInstance`          | 入   | accountContext?、workspace/session/plugin/server/scope/resourceUri/ownerWebContentsId → McpAppInstance |
| `mcp/uiCloseInstance`         | 入   | 实例作用域 + onlyIfIdle? → closed                                                                      |
| `mcp/uiValidateInstance`      | 入   | 与 close 参数同形 → `{}`                                                                               |
| `mcp/uiSampling`              | 入   | 实例作用域 + operationId + sampling request → sampling result                                          |
| `mcp/uiCancelSampling`        | 入   | 实例作用域 + operationId → cancelled                                                                   |
| `mcp/uiCallTool`              | 入   | 实例作用域 + toolName、arguments?、callId → content/structuredContent/isError/\_meta                   |
| `mcp/uiCancelCall`            | 入   | 实例作用域 + callId → cancelled                                                                        |
| `mcp/uiReadResource`          | 入   | 同 readResource，但 UI 结果移除 `_meta`，另受大小/MIME 策略限制                                        |
| `mcp/uiListResources`         | 入   | 实例作用域 + cursor? → resources、nextCursor?                                                          |
| `mcp/uiListResourceTemplates` | 入   | 同 list → resourceTemplates、nextCursor?                                                               |
| `mcp/uiSubscribeResource`     | 入   | 实例作用域 + scopeId、generation、uri → `{}`                                                           |
| `mcp/uiUnsubscribeResource`   | 入   | 同 subscribe → `{}`                                                                                    |
| `mcp/uiRegisterAppTools`      | 入   | 实例代际 + tools → `{tools:[{name,modelName}]}`                                                        |
| `mcp/uiUnregisterAppTools`    | 入   | 实例代际 → removed 数量                                                                                |
| `mcp/uiClaimAppToolCall`      | 入   | 实例代际 + callId → accepted                                                                           |
| `mcp/uiResolveAppToolCall`    | 入   | 实例代际 + callId + result/error 恰好一个 → accepted                                                   |

显式 params/result 对照表：`packages/shared/src/zcode-protocol/index.ts:4581-4661`；CLI 分派：`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:893-930`。这些方法在 NDJSON 中有独立并发/取消路径，避免 uiCallTool 阻塞自己的 cancel/close。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:53-73`

### 9.5 插件、技能与已保存工作流

| 方法                                                                | 参数 / 结果要点                                                                                                           |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `plugins/list`                                                      | workspace、configScope? → plugins、diagnostics                                                                            |
| `plugins/referenceCatalog` / `plugins/referenceCatalogWithCategory` | workspace、sessionId? → authority=session/workspace + identifiers-only catalog                                            |
| `plugins/listUiSurfaces`                                            | workspace → UI surfaces                                                                                                   |
| `skills/referenceCatalog`                                           | workspace、sessionId? → authority + enabled skills                                                                        |
| `plugins/resolveSuggestedReference`                                 | workspace、stableId、operationId、clientMode、deliveryKind → ready/disabled/missing/conflict/unavailable 等               |
| `plugins/setEnabled`                                                | workspace、pluginId、enabled、operationId?、scope? → plugin、enabled                                                      |
| `plugins/workspaceTrust`                                            | workspace、pluginRoot、declarationDigest、trusted → accepted、reasonCode?                                                 |
| `plugins/overview`                                                  | workspace、configScope?、includeExtensionSummary? → marketplaces、available/installed/restorable、diagnostics、capability |
| `plugins/marketplace/add`                                           | workspace、source、dryRun?、operationId?                                                                                  |
| `plugins/marketplace/remove`                                        | workspace、marketplace                                                                                                    |
| `plugins/marketplace/update`                                        | workspace、marketplace?、operationId?                                                                                     |
| `plugins/install`                                                   | workspace、pluginName、marketplace、scope?、dryRun?、operationId? → installedPlugins、dependencyClosure、diagnostics      |
| `plugins/cancelOperation`                                           | operationId → operationId、cancelled                                                                                      |
| `plugins/uninstall`                                                 | workspace、pluginId?/pluginName?/marketplace?、removeCache? → removedPlugin?、diagnostics                                 |
| `plugins/update`                                                    | workspace、pluginId?、marketplace?                                                                                        |
| `plugins/restoreBuiltin`                                            | workspace、pluginId → pluginId、diagnostics                                                                               |
| `plugins/configure`                                                 | workspace、pluginId、options、clearOptionKeys?、scope?、dryRun?                                                           |
| `plugins/resetConfig`                                               | workspace、pluginId、scope?                                                                                               |
| `plugins/validate`                                                  | workspace、pluginName?/marketplace?/source? → ok、diagnostics、compatibility                                              |
| `plugins/describe`                                                  | workspace、pluginName、marketplace → components、diagnostics?、metadata?                                                  |
| `plugins/readUserOptions`                                           | pluginId → values；含敏感值，只供专用扩展 settings 能力                                                                   |
| `plugins/mentionItems`                                              | sessionId、pluginId、原始 tool、query → 最多 50 个插入候选                                                                |

方法名：`packages/shared/src/zcode-protocol/index.ts:4507-4543`；字段：`packages/shared/src/zcode-protocol/index.ts:3080-3333`、`packages/shared/src/zcode-protocol/index.ts:3682-4113`；扩展查询的精确字段、限制与错误码：`packages/shared/src/zcode-protocol/plugin-host-queries/contract.ts:16-95`。

| 工作流方法             | 参数 / 结果要点                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `workflows/list`       | workspace、scope?=project/global → workflows、invalid、dir                                                   |
| `workflows/get`        | workspace、name、scope? → 成功 name/path/scope/meta/script，或 invalid_name/not_found/parse_error/read_error |
| `workflows/updateMeta` | workspace、name、meta、scope? → path 或失败                                                                  |
| `workflows/delete`     | workspace、name、scope? → path 或失败                                                                        |
| `workflows/runs`       | workspace、name?、limit 1–50、scope? → runs、truncated?                                                      |
| `workflows/move`       | workspace、name → 全局档移入项目档；目标存在拒绝覆盖                                                         |
| `workflows/save`       | workspace、runId、name、meta、scope?、overwrite? → 从 journal 取实际执行脚本并保存                           |
| `workflows/forRun`     | workspace、runId、candidates?≤8 → entry?、match?、runArgs?                                                   |

完整字段：`packages/shared/src/zcode-protocol/index.ts:3335-3680`；CLI case：`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:941-956`。

### 9.6 Automation、Off-Peak、主题资源与进程观测

| 方法                          | 参数 / 结果                                                                                                                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `automation/create`           | workspace?、title?、cronExpr、relativeDelayMinutes?、prompt、modelSelection?、mode?、targetTaskId?、botDeliveryTarget?、recurring?、maxRuns?、intervalUnit?+interval? → automation |
| `automation/update`           | workspace?、automationId + 至少一个变更字段；重复规则有跨字段校验 → automation                                                                                                     |
| `automation/list`             | workspace? → automations                                                                                                                                                           |
| `automation/checkTaskBinding` | workspace?、targetTaskId → bound                                                                                                                                                   |
| `automation/delete`           | workspace?、automationId → deleted                                                                                                                                                 |
| `automation/pause`            | workspace?、automationId → paused；仅 active 且 enabled 才生效                                                                                                                     |
| `offPeak/create`              | workspace?、title、prompt、permissionMode?、model?、thoughtLevel?、boundSessionId? → task 或分阶段/分类错误                                                                        |
| `offPeak/list`                | workspace? → tasks                                                                                                                                                                 |
| `topic/resource/read`         | requestId/taskId/inputId/authorizationId/messageId/resourceIndex → ref、fileName、mime、bytes                                                                                      |
| `topic/resource/cancel`       | requestId/taskId → cancelled                                                                                                                                                       |
| `bot/channel/reply`           | Bot 反向回复的名字解析/待澄清，共享 channel-mention schema                                                                                                                         |
| `process/childProcesses`      | `{}` → MCP 子进程 pid、serverName、来源与可选插件名                                                                                                                                |
| `process/networkCapture`      | 通知；`captureId` 控制观测开关，不进入普通 FIFO                                                                                                                                    |

字段：`packages/shared/src/zcode-protocol/index.ts:4115-4375`、`packages/shared/src/zcode-protocol/index.ts:58-79`；方法名：`packages/shared/src/zcode-protocol/index.ts:4544-4564`。主题资源跨远程连接时使用 `host-topic-resource` 私有反向频道，单块 384 KiB，并携带 request/task/workspace/remoteSession 身份与 SHA-256。`packages/shared/src/zcode-protocol/index.ts:423-458`

## 10. 反向交互、Browser 与 App Control

### 10.1 反向请求生命周期

Agent 用 `requestClient` 发出 `id:"server-N"`；Host 回同 id 的 result/error。可选 timeout、AbortSignal 与 reannounce；reannounce 使用新 request id，但全部归到同一个 pending 逻辑请求。首个有效响应清理其余 request key。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:1130-1227`

| 反向方法                        | 用途 / 结果                                                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `interaction/requestPermission` | request/session/turn/tool、reason、riskLevel、input、origin?、options → Host 权限交互                                        |
| `interaction/requestUserInput`  | request/session/turn/tool、prompt?、questions?、input?、origin?、schema? → `{action:accept/decline/cancel,content?,reason?}` |
| `interaction/browserList`       | request/session/turn/workspace key/path/identity/remoteSession、clientMode、sessionContext → `{browsers}`                    |
| `interaction/browserExecute`    | discovery 字段 + controlScopeId?、browserId?、browserGeneration?、command → BrowserCommandResult                             |

字段：`packages/shared/src/zcode-protocol/index.ts:2829-2955`。

Browser backend 为 `iab/extension/cdp`；descriptor 带 id、generation、type、name、capabilities、apiSupportOverrides?、metadata?，只有已握手可用实例才进入 discovery。`packages/shared/src/browser-use/backend.ts:37-61`

BrowserCommand 的 method 全集为：navigate、back、forward、reload、snapshot、click、fill、type、press、cuaKeypress、scroll、cuaScroll、domCuaScroll、screenshot、getState、hover、select、check、drag、cuaDrag、elementInfo、evaluate、getDialog、handleDialog、waitFor、playwrightWaitForTimeout、playwright、capabilities、browserVisibilityGet、browserVisibilitySet、browserViewportSet、browserViewportReset、recordingStart、recordingStatus、recordingCancel、activateTab、newTab、listUserTabs、claimTab、finalizeTabs、markDeliverable、markHandoff、nameSession、finalize、openScope、releaseScope、turnEnded、closeSession、cancelRequest、close、list。每项参数 union 位于 `packages/shared/src/browser-use/commands.ts:307-591`。

统一结果字段：`ok`、scope?、state?、snapshot?、image?、tabs?、userTabs?、tab?、value?、element?、dialog?、recording?、error?、meta?、elapsedMs。`packages/shared/src/browser-use/result.ts:91-134`

### 10.2 App Control 的封闭方法面

App Control 不向模型开放任意 service/method 字符串，只有 12 个意图：

`appControl/listProjects`、`listSessions`、`readSession`、`createSession`、`forkSession`、`sendToSession`、`waitSessions`、`interruptSession`、`renameSession`、`openSession`、`setSessionArchived`、`setSessionPinned`；另有 `appControl/cancel`。

每个调用 params 为 `{callerSessionId,callId,turnId?,input}`，结果为 `{ok:true,result}` 或 `{ok:false,error:{code,message}}`；cancel 只收 callerSessionId/callId，返回 cancelled。`packages/shared/src/app-control/contract.ts:27-88`。这属于工具到 App 的受控能力，不等于给任意 Renderer 开放平台 RPC。

## 11. 通知与遥测协议

### 11.1 旧通知名

| 方法                                          | 载荷 / 说明                                                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `startup/pluginsDegraded`                     | `{reason:"timeout"}`                                                                                                   |
| `startup/storageState`                        | schemaVersion=1、attemptId、sequence、databaseId、databaseKind、phase、migration?、elapsedMs、进度和 errorCode/details |
| `interaction/providerRuntimeHeadersCancelled` | requestId、sessionId、workspace；只取消同范围凭据刷新                                                                  |
| `process/mcpTelemetry`                        | process_start/process_crash/session_startup/memory                                                                     |
| `process/mcpResourceSamples`                  | 最多 1,024 项 MCP 资源样本                                                                                             |
| `process/toolExecResource`                    | Bash 完成事实；禁止命令、路径与会话标识进入该遥测旁路                                                                  |
| `plugins/operationProgress`                   | operationId、state=refreshing                                                                                          |
| `process/resourceSample`                      | 平台、架构、CPU/RSS、heap/uptime、instanceToken 等                                                                     |
| `process/networkRequests`                     | 网络观测批次；stdout 背压达 256 KiB 时该观测通知可丢弃                                                                 |

名字：`packages/shared/src/zcode-protocol/index.ts:509-519`；载荷：`packages/shared/src/zcode-protocol/index.ts:521-756`；背压：`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:126-141`。

### 11.2 V4 通知名与持久性

| 通知                                        | 语义                                           |
| ------------------------------------------- | ---------------------------------------------- |
| `v4/offPeak/lifecycle`                      | 闲时生命周期                                   |
| `v4/conversation/frame`                     | 三类生产 topic 的 snapshot/delta physical wire |
| `v4/telemetry/event`                        | live-only ConversationTelemetryFact            |
| `v4/telemetry/local-ttft`                   | 本地首字事实                                   |
| `v4/cua/permission-observation`             | 当前进程 live 工具结果，历史不补造             |
| `v4/plugin-ui/tool-result`                  | 插件页面工具结果                               |
| `v4/conversation/contextCompositionChanged` | `{sessionId,revision}`，提示按需重取           |
| `v4/telemetry/model-request-metrics`        | 模型请求耗时/token，独立 additive 通道         |
| `v4/telemetry/turn-admission`               | 输入接纳事实                                   |
| `v4/telemetry/turn-failure`                 | 失败归因，在 turn.terminal 之前发送            |

方法名：`packages/shared/src/zcode-protocol-v4/transport.ts:440-457`。

`v4/telemetry/event` 的 11 种 kind：turn.started、model.request.status、stream.chunk、tool.lifecycle、permission.lifecycle、usage.delta、subagent.lifecycle、workflow.lifecycle、turn.terminal、compaction.terminal、plugin.discovery。公共基字段为 memoryEnabled?、version=1、eventId、eventSeq、occurredAt、sessionId、sourceCommandId?、turnId?。`packages/shared/src/zcode-protocol-v4/telemetry.ts:6-16`、`packages/shared/src/zcode-protocol-v4/telemetry.ts:63-340`

Attachment 的 telemetry/native-dialog/plugin guest/CUA observation 订阅按 clientMode 与 role 分流；手机 replay attachment 不会因此取得桌面原生副作用。`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:923-1000`

## 12. 错误、偏斜与恢复规则汇总

| 层                | 可恢复 / 可重试                                                   | 必须换代或拒绝                                                           | 证据                                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NDJSON            | 已接收的合法请求按白名单分派；短 EOF 可排空                       | 非法 JSON/schema 回错误；连接关闭拒绝反向 pending                        | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:158-183`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/transport.ts:305-328` |
| Channel           | Initialize 前排队；未知 channel 短暂等待；Cancel 可取消           | dispose reject pending；EventError 终止对应订阅                          | `packages/rpc/src/channelClient.ts:125-148`、`packages/rpc/src/channelClient.ts:173-185`、`packages/rpc/src/channelClient.ts:265-290`                    |
| Persistent socket | replaceSocket 重放未 ACK 数据                                     | 8 MiB/45 秒重放越界结束协议代际                                          | `packages/rpc/src/persistent-protocol.ts:145-160`、`packages/rpc/src/persistent-protocol.ts:236-275`                                                     |
| V4 subscription   | 同 epoch 且 base 有效可 resume；pending ownership 有界暂存        | epoch 不连续/显式 forceSnapshot 走 snapshot；runtime 换代使旧 owner 失效 | `packages/shared/src/zcode-protocol-v4/transport.ts:122-143`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:659-701`                   |
| V4 command        | commandId 重试不变，可 commands/query 对账                        | stale/rejected/noop/failed 按 reasonCode；不能盲重放产生新意图           | `packages/shared/src/zcode-protocol-v4/command.ts:564-634`                                                                                               |
| V4 physical frame | 相同 ordinal/ID 的合法重复可忽略；同片指纹相同可去重              | checksum、长度、metadata、gap、超时等 typed fault 触发恢复               | `packages/shared/src/zcode-protocol-v4/wire-assembler.ts:192-253`、`packages/shared/src/zcode-protocol-v4/wire-assembler.ts:342-472`                     |
| Attachment        | begin 可返回已 committed，支持幂等续传语义；chunk 返回 next index | 超字节/片数/时间限制；连接已关闭时迟到 begin 会先 abort                  | `packages/shared/src/zcode-protocol-v4/transport.ts:939-1028`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:813-877`                  |

版本偏斜采用能力位、additive optional 字段、strict schema 或旧方法不存在后的明确降级；不能统一假定“未知键都被忽略”。Host/CLI runtime 能力集合见 `packages/shared/src/zcode-protocol/index.ts:143-188`；V4 hello 双向能力集合见 `packages/shared/src/zcode-protocol-v4/transport.ts:24-120`。

## 13. 完整性与边界说明

- 本卷枚举了 `V4_METHODS` 的 40 个名字、`commandPayloadSchemas` 的 39 个命令、旧 `zcodeProtocolMethods` 的全部方法名、旧 session event 类型、生产/Controller topic、V4 通知和 Channel 编号。方法的分派证据以 CLI `server.ts:657-1043` 和 Host facade 为准。
- 字段表覆盖所有公共 envelope、命令、查询和附件；对插件 store listing、workflow 内部运行投影、MCP sampling 等嵌套领域对象，表中给出其共享 schema 的逐字段源码位置，避免把外部标准或第三方包私有协议误写成 ZCode 自有线格式。
- JSON-RPC 风格 NDJSON、二进制 Channel、V4 physical wire 和 Relay JSON 是四层不同语法；不能用其中一个版本的兼容性规则推断另一层。
- 本卷是静态协议重构，不是互操作认证；未启动 Host/CLI、未发送真实 token、未连接远端 Provider 或 Relay。运行时可观察到的实际外部服务错误仍需对应环境实测。
