# 08 · 远程设备与远程工作区：配对、转发、执行、恢复

## 0. 先区分五种“远程”

| 形态                      | 用户入口                        | 实际执行位置                                            | 主通道                                                             | 本卷位置                                                         |
| ------------------------- | ------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Desktop 本地工作区        | 桌面窗口                        | 本机 CLI/Core                                           | Main ↔ Window Host ↔ stdio CLI                                     | §2、§5                                                           |
| 手机浏览器远控桌面        | `/remote`、二维码、账号设备列表 | 桌面已有 Host/CLI；手机不另起 Agent                     | 手机 ↔ 外部 Relay ↔ Desktop Main ↔ shared-host attachment          | §1–§8                                                            |
| SSH/WSL/Docker 远程工作区 | Desktop 添加远程设备/项目       | 远端机器、WSL 发行版或容器内的 Source Server/Core/Agent | transport backend → loopback ingress → duplex HTTP/WS → binary RPC | §9–§11                                                           |
| 普通 Web + Server         | 浏览器直接连 Server             | 该 Server 上的 Host/Agent                               | `/api/server-info` + `/ws`，`web-remote-replayable`                | §9                                                               |
| Browser Use / CUA         | Agent 工具                      | 受控浏览器或本机 Computer Use 边界                      | 反向 interaction + Browser executor；与手机 Relay 不是同一协议     | [07-protocol-specification.md](07-protocol-specification.md) §10 |

手机远控的完整业务链如下；**Relay 只做账号鉴权后的配对和消息转发，桌面已有 runtime 才是会话执行者**。仓库提供 Relay 客户端与消息 schema，外部 Relay 服务端的私有存储/推送实现不在本仓库内。

```mermaid
flowchart LR
  M["Mobile browser<br/>Root + draft + V4 store"] <-->|"V2 JSON over WS"| R["External Relay"]
  R <-->|"device WS + terminal WS"| D["Desktop Main<br/>device registration + app payload router"]
  D <-->|"MessagePort binary RPC"| H["Existing Window Host"]
  H <-->|"NDJSON / V4"| L["Local CLI/Core"]
  H <-->|"trusted host relay over duplex"| S["Remote Source Server/Core"]
  S <-->|"NDJSON / V4"| A["Remote CLI/Core"]
  L --> FS1["Local workspace"]
  A --> FS2["SSH/WSL/Docker workspace"]
```

证据：本地/远程 shared-host attachment 都复用窗口 Host，见 `packages/desktop/src/main/webRemoteControlSharedHostAttachments.ts:78-155`；Source Server 的 `/ws/host` 将受信 Desktop Host 接为 `desktop-continuous`，见 `packages/zcode-server-cli/src/server-core/http.ts:297-330`。

## 1. 身份、二维码与设备列表

### 1.1 身份键

| 名称                                               | 含义                               | 持久性 / 信任边界                                                               |
| -------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| 账号 `userId` + endpoint origin                    | 远控和通知的租户身份               | 登录变化或 origin 变化会撤销旧窗口生命周期；JWT 由 Main/Auth 读取，不进入二维码 |
| `deviceMid`                                        | 一台电脑/安装的设备标识            | 用于分组、重注册后的同机接续；不是本次 WS 的授权证明                            |
| `deviceSid`                                        | 一次设备注册的服务端 ID            | 按账号+origin 持久化；失效后重新注册；也是 `windowControlSessionId`             |
| 临时 Relay token                                   | 本次 WS 连接凭证                   | HTTP 获取，拼入 WS URL；手机/桌面每次建连重新获取，不缓存                       |
| `terminalClientSessionId`                          | 手机页面实例                       | bootstrap 时认领页面 owner；更换页面实例会结束旧 owner                          |
| `bridgeSessionId + bridgeGeneration + recoveryId?` | 一次 workspace RPC 通道及恢复代际  | raw RPC 每帧必须匹配；失效后必须用新 identity 重建                              |
| `remoteSessionId`                                  | Desktop 到某 Source 的逻辑会话路由 | 远程 bridge 必填；与 workspaceIdentity 一起校验                                 |
| `workspaceIdentity`                                | 远程业务隔离身份                   | 与路径分离；远程任务不能只按路径猜测归属                                        |

设备注册复用条件与串行队列见 `packages/desktop/src/main/webRemoteControlManager.ts:412-465`；bridge 身份见 `packages/shared/src/validation.ts:188-213`；workspace key 见 `packages/shared/src/web-remote-control.ts:753-765`。

### 1.2 二维码内容

二维码 URL 仅添加 `sid`、`mid`、`name`、`app_version`；构造时删除旧 `hash`、`t`，解析时若它们存在则整条判为无效。`packages/shared/src/web-remote-control.ts:168-207`

```mermaid
flowchart TD
  Q["Desktop waiting_terminal → QR(sid,mid,name,app_version)"] --> B["Mobile /remote?..."]
  B --> L{"已有账号 JWT?"}
  L -->|no| O["登录/OAuth；appReturnTo 保留原 URL"]
  O --> B
  L -->|yes| P{"有 sid?"}
  P -->|no| D["按当前账号请求设备列表"]
  P -->|yes| C["申请 terminal token 并连接该 sid"]
  D --> A{"最近 SID 在线，或同 MID 只有一个在线 SID?"}
  A -->|yes| C
  A -->|no| S["展示设备组供用户选择"]
  S --> C
```

入口 admission 见 `packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:97-118`。设备列表使用当前 JWT 请求，401 进入登录，响应到达后再次核对 JWT/session revision，防止旧账号结果污染新登录。`packages/web/src/web-remote-control/adapters/webRemoteControlDeviceClient.ts:9-35`、`packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:150-197`

最近 SID/MID 和少量已知设备展示信息是浏览器偏好；存储不可用不阻断连接，也不能作为 admission 依据。`packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:120-147`、`packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:287-293`。`session-conflict` 不触发自动换 SID；只有 device-not-owned/desktop-disconnected 可在同 MID 唯一在线替代者存在时接续一次。`packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:50-54`、`packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:233-276`

## 2. Relay V2 HTTP 与 WebSocket 规范

### 2.1 HTTP API

公共 base 为当前账号 endpoint origin；请求使用 `Authorization: Bearer <JWT>`，POST 为 JSON，重定向拒绝。`packages/shared/src/web-remote-relay/contract.ts:118-170`

| 操作       | HTTP                                      | 请求体                           | 成功 data                                              |
| ---------- | ----------------------------------------- | -------------------------------- | ------------------------------------------------------ |
| 注册设备   | `POST /api/v1/remote/device`              | `{device_mid}`                   | `{device_sid,device_mid,online,created_at,meta}`       |
| 设备列表   | `GET /api/v1/remote/device`               | 无                               | 上述 device 数组                                       |
| 删除设备   | `POST /api/v1/remote/device/delete`       | `{device_sid}`                   | `null` 或缺省                                          |
| 申请 token | `POST /api/v1/remote/token`               | `role` 为 `device` 或 `terminal` | `{token,expires_in}`                                   |
| 通知资格   | `GET /api/v1/remote/notification/status`  | 无                               | `protocol_version=1`、`event_transport="http"`、status |
| 通知上报   | `POST /api/v1/remote/notification/events` | `{device_sid,event}`             | `{event_id,status:accepted/ignored/rejected}`          |

通用响应为 `{code:0,msg,data}` 或非零 code 的 `{code,msg,data?:null}`。token 是符合特定 Base64URL 形状且带正数 expires_in 的短期值；本报告不记录真实 token/JWT。`packages/shared/src/web-remote-relay/contract.ts:127-163`

桌面 HTTP 每次请求最多 15 秒，通知上报 20 秒；401 归一化为 auth-required，网络/超时为可重试 relay-unavailable，非法完整 JSON/业务失败不随意包装成可重试响应。`packages/desktop/src/main/web-remote-relay/webRemoteControlV2Http.ts:21-58`、`packages/desktop/src/main/web-remote-relay/webRemoteControlV2Http.ts:61-98`

手机 token 使用 `role:"terminal"`，桌面使用 `role:"device"`；两者都不缓存 token。`packages/web/src/web-remote-control/adapters/webRemoteControlV2Token.ts:8-44`、`packages/desktop/src/main/web-remote-relay/webRemoteControlV2Http.ts:100-112`

### 2.2 WS 连接与消息

端点为 `/api/v1/remote/ws2`；实际 URL 从 endpoint 配置读取，并带一次性 token 和 mid。`packages/shared/src/web-remote-relay/contract.ts:118-125`、`packages/desktop/src/main/web-remote-relay/webRemoteControlTransport.ts:98-125`

| 方向         | type                | 字段                                                                              |
| ------------ | ------------------- | --------------------------------------------------------------------------------- |
| client→relay | `auth_init`         | device_sid、meta?:name/platform/version、client_ts?（Unix 秒）                    |
| client→relay | `pair_status_query` | client_ts?                                                                        |
| client→relay | `data`              | payload:any JSON、client_ts?                                                      |
| relay→client | `auth_ack`          | device_sid、terminal_sid?、pair_status=waiting/matched、server_ts?                |
| relay→client | `pair_status_ack`   | terminal_sid?、pair_status、server_ts?                                            |
| relay→client | `data`              | payload、server_ts?                                                               |
| relay→client | `error`             | code=AUTH_FAILED/WRONG_PARAM/KICKED/INTERNAL/DEVICE_OFFLINE、message?、server_ts? |

严格 schema：`packages/shared/src/web-remote-relay/contract.ts:3-116`。

`waiting` 映射 `waiting_terminal`，`matched` 映射 `paired`。认证前收到 data 被忽略；手机只在 paired 时处理普通 app payload，在原已认证 socket 的 suspend/recovery 窗口可继续处理同 bridge raw 帧/ACK。`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:296-351`

### 2.3 心跳与退避

- 心跳默认每 5 秒，带最多 1 秒 jitter；ACK 超时 15 秒。`packages/shared/src/web-remote-relay/domain/heartbeatTiming.ts:1-45`
- 首次重连在 0–1,500ms 打散，后续按初始值、指数退避与 ±20% jitter；手机初始 500ms/上限 10 秒，桌面使用类默认值初始 1 秒/上限 30 秒。`packages/shared/src/web-remote-relay/domain/retry.ts:13-54`、`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:41-47`
- KICKED 允许一次 2–5 秒退避重连；60 秒内再次 KICKED 进入 session-conflict 终态。`packages/shared/src/web-remote-relay/domain/retry.ts:55-59`
- 桌面握手等待 QR-ready 最长 30 秒；手机首次 waiting 默认 30 秒；DEVICE_OFFLINE 默认 15 秒宽限。`packages/desktop/src/main/webRemoteControlManager.ts:242-245`、`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:466-479`、`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:547-560`
- 桌面手机断连显示/owner 宽限 3 秒；这与心跳超时不是同一计时器。`packages/desktop/src/main/webRemoteControlManager.ts:753-767`

## 3. Desktop 启动、授权与账号换代

Renderer 先经 `authorizeStart` 取得内部票据，Main 消费时校验同对象、30 秒有效期、windowId、workspaceKey 和 remoteSessionId；票据一次性使用，同窗口仅保留最近一次。`packages/desktop/src/main/webRemoteControlManager.ts:124-124`、`packages/desktop/src/main/webRemoteControlManager.ts:542-594`

```mermaid
sequenceDiagram
  participant UI as Desktop Renderer
  participant M as Main manager
  participant A as Auth/config
  participant H as Relay HTTP/WS
  UI->>M: authorizeStart(window, context)
  M-->>UI: one-shot authorization
  UI->>M: startAuthorized(authorization)
  M->>M: feature gate + stop old window runtime
  M->>A: read login + endpoint with revision check
  A-->>M: userId/JWT/origin
  M->>H: resolve registration(serialized by manager)
  M->>H: token(role=device)
  M->>H: WS auth_init(device_sid,meta)
  H-->>M: auth_ack(waiting/matched)
  M->>M: QR + startup-restore persistence
  M-->>UI: running or active
```

实现：`packages/desktop/src/main/webRemoteControlManager.ts:1820-2045`。

启动意图只在 waiting_terminal/paired 且落盘成功后结束 ready 等待。手动 stop 先释放 transport/attachment，再清启动恢复记录。`packages/desktop/src/main/webRemoteControlManager.ts:1941-1961`、`packages/desktop/src/main/webRemoteControlManager.ts:2047-2057`

身份变化处理：

- 新登录只刷新通知资格；同账号重复通知不销毁当前 owner。
- 账号或 origin 变化的窗口全部停止，旧 socket 不等待下次取 token 才失效。
- 登出中止所有窗口的启动/连接并进入 auth-required。
- 旧 JWT 的迟到 401 若发现 JWT 已替换，转成可重试链路错误，下一轮读取新 JWT。

证据：`packages/desktop/src/main/webRemoteControlManager.ts:397-410`、`packages/desktop/src/main/webRemoteControlManager.ts:2066-2124`。

## 4. 手机端状态机与页面恢复

### 4.1 Transport 状态

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> connecting: start
  connecting --> authenticating: WS open
  authenticating --> waiting: auth_ack(waiting)
  authenticating --> paired: auth_ack(matched)
  waiting --> paired: pair_status_ack(matched)
  paired --> waiting: waiting / retained relay waiting
  paired --> reconnecting: close / heartbeat timeout
  connecting --> reconnecting: recoverable failure
  reconnecting --> connecting: delayed connect
  paired --> suspended: hidden/pagehide/freeze
  suspended --> reconnecting: visible + original socket probe
  reconnecting --> paired: same socket probe matched
  paired --> kicked: repeated KICKED
  waiting --> error: terminal timeout/auth failure
  kicked --> [*]
  error --> [*]
```

源码状态集合及状态更新：`packages/web/src/web-remote-control/contracts/transport.ts:1-99`；实现：`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:83-194`、`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:353-438`、`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:625-670`。

`suspend` 停心跳、重连和等待计时器，未认证 socket 直接关闭；已认证 socket 可保留。回前台先用原 socket 发 pair_status_query，默认 3 秒探测，失败才重建；单次 recover 等待默认 15 秒。`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:223-270`

恢复分为两条路径：

- transport 尚未 paired：保留现有页面/草稿，后台继续重连；
- transport 已 paired 且 bridge 健康：版本检查后复用，不重建 React Root；
- bridge 已 degraded：保持同一 recoveryId，使用新 bridgeGeneration 重新 bootstrap/open，按有界 retry 重试。

`packages/web/src/main.tsx:1029-1137`、`packages/web/src/main.tsx:1215-1275`

### 4.2 App payload 请求与恢复

普通请求默认 10 秒；工作区重连允许 120 秒。requester 按 requestId + 类型/workspace 等谓词匹配，未发送成功立即回 relay-unavailable，不等超时。`packages/web/src/web-remote-control/adapters/payloadRequester.ts:65-149`、`packages/web/src/main.tsx:1395-1428`

Relay 不可用和允许恢复的 bootstrap 超时会共用一次 recovery Promise，然后重发一次请求；这适用于幂等读取/bridge open。`packages/web/src/web-remote-control/adapters/payloadRequester.ts:20-63`。真正的业务发送仍由 V4 commandId 与 `commands/query` 对账，不靠普通 payload 重发制造第二次命令。

## 5. Bootstrap、页面 owner 与 workspace bridge

### 5.1 Bootstrap 与视图状态

手机发送 `{zcode_type:"bootstrap-request",requestId,terminalClientSessionId?}`。桌面返回 windowControlSessionId、desktopAppVersion、workspaces、initialViewState/mobileViewState、mobileTaskViewEpoch。`packages/shared/src/validation.ts:389-399`、`packages/shared/src/validation.ts:255-268`

首次 bootstrap 建立 terminal owner；同 clientSessionId 重复 bootstrap 幂等复用，新 clientSessionId 先结束旧 owner。旧客户端没有该 ID 时按兼容策略回收旧 owner，不因每次 bootstrap 无差别销毁自己的活跃 bridge。`packages/desktop/src/main/webRemoteControlManager.ts:619-653`、`packages/desktop/src/main/webRemoteControlManager.ts:1578-1588`

手机保存的 `mobileViewState` 用于恢复 active workspace/task；瞬时 `mobileTaskView` 只接受当前 paired epoch、递增 seq、当前 ready bridge identity 和匹配 workspace。远程 `remoteSessionId` 由所属 bridge 注入，不能采用 Web 自报值。`packages/desktop/src/main/webRemoteControlManager.ts:1490-1539`

### 5.2 Bridge open 的完整控制链

请求字段：`terminalClientSessionId?`、requestId、bridgeSessionId、bridgeGeneration?、recoveryId?、workspaceKey、taskId?、taskHostId?、fileTreeTaskId?、project?。project 为 `{projectId:string|null,hostId?,draftId?,reuseDraft?}`，已有任务、文件树任务和新建项目意图有互斥条件。`packages/shared/src/validation.ts:414-449`

```mermaid
sequenceDiagram
  participant W as Mobile Web
  participant M as Desktop Main
  participant P as Existing Host/remote registry
  participant C as CLI/Core
  W->>M: workspace-bridge-open(identity,workspaceKey,intent)
  M->>M: validate owner + dedupe identical in-flight intent
  M->>M: resolve target / prepare project navigation
  M->>M: reject disconnected remote or missing identity/session
  M->>P: attach shared Host(web-remote-replayable,owner)
  P-->>M: existing process + MessagePort + attachmentId
  M->>M: MessagePortProtocol ↔ acknowledged raw adapter
  M-->>W: workspace-bridge-ready before raw frames open
  W->>P: capability RPC over new bridge
  P-->>W: capability result
  W->>W: register scoped services + replace Root
  W->>C: V4 hello/clientHello + subscribe/commands
  C-->>W: ACK then snapshot/deltas
```

同 identity 同 intent 复用 in-flight Promise；同 identity 改 intent 拒绝；degraded identity 必须更换。新导航使旧异步 attachment 立即失效并只释放迟到资源。`packages/desktop/src/main/webRemoteControlManager.ts:1146-1195`、`packages/desktop/src/main/webRemoteControlManager.ts:1197-1393`

Desktop ready 通知先经普通 app transport 发送，再置 readyAnnounced 并放行 queued raw frames。`packages/desktop/src/main/webRemoteControlManager.ts:1395-1436`

本地 attachment 通过 `HostMessageTypes.AttachServicePort`、`scope:{kind:"local"}`、`clientMode:"web-remote-replayable"` 进入已有窗口 Host；远程 attachment 先校验 remoteSessionId/workspaceIdentity，再进入现有 remote-session registry。`packages/desktop/src/main/webRemoteControlSharedHostAttachments.ts:78-155`

### 5.3 服务发布与身份映射

新 bridge 在能力 RPC 前先成为 pending 收帧目标；`windowProjectDirectory` 存在时验证 changesService capability version=1。服务注册成功后才替换 active bridge，旧 bridge 后释放。`packages/web/src/web-remote-control/app/webRemoteControlWorkspaceBridgeSession.ts:38-84`、`packages/web/src/main.tsx:1479-1541`

远程 bridge 将 remoteSessionId→services、workspaceIdentity→remoteSessionId、workspacePath→remoteSessionId 注册到 UI 的 remote session store；旧 bridge 的迟到 dispose 若发现 services 已换成新实例，不得删除新映射。`packages/web/src/web-remote-control/app/webRemoteControlWorkspaceBridgeSession.ts:86-114`

Host attachment registry 在暴露前先 resolve scope；同 attachmentId 替换会释放旧实例，port close 只释放自己那一代。`web-remote-replayable` 不能使用 `source-settings` scope。`packages/desktop/src/host/windowHostAttachmentRegistry.ts:58-121`

## 6. 手机 RPC 的二层分片、ACK 与背压

### 6.1 两层不能混淆

| 层                   | 输入                                                     | 物理形态                                          | 主要限制                                                |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------- |
| V4 topic wire        | logical Conversation/SessionsIndex/WorkspaceConfig frame | complete 或 Base64 fragment                       | 单帧 1 MiB、logical 16 MiB、最多 1,024 片               |
| Mobile raw RPC relay | 已 Channel 序列化的二进制消息                            | `data.payload` 内的 `rpc-frame` / `rpc-frame-ack` | 单外壳 1 MiB、单 RPC 16 MiB、最多 64 片、assembly 30 秒 |

V4 规范见 [07-protocol-specification.md](07-protocol-specification.md) §6；raw 限制与字段见 `packages/shared/src/web-remote-control-rpc-transport.ts:10-143`。

raw `rpc-frame` 字段：`bridgeSessionId`、bridgeGeneration?、recoveryId?、`seq`、`messageSeq`、fragmentIndex、fragmentCount、messageBytes、CRC32 checksum、canonical Base64 dataBase64。`seq` 是逐物理片序号，`messageSeq` 是完整 Channel 消息序号；一条消息多片共享 messageSeq。`packages/shared/src/web-remote-control-rpc-transport.ts:60-123`

### 6.2 双向可靠适配器

```mermaid
sequenceDiagram
  participant H as Host Channel
  participant A as Desktop acknowledged adapter
  participant R as Relay
  participant W as Mobile acknowledged adapter
  H->>A: Channel binary message
  A->>A: reserve full batch; measure final outer bytes
  loop fragments
    A->>R: rpc-frame(seq,messageSeq,index,...)
    R->>W: data(payload)
    W->>W: identity/order/base64/CRC32/schema
  end
  W->>W: deliver complete bytes to ChannelClient/Server
  W->>R: rpc-frame-ack(ackMessageSeq)
  R->>A: data(ack)
  A->>A: release all batches <= ACK; update watermarks
```

发送前按完整批次做 replay-buffer admission，避免对端收到半条 RPC；ACK 先于待发数据 flush。重连后只重放未确认项，不重置原始 queuedAt。`packages/client/src/webRemoteControlAcknowledgedRelayProtocol.ts:124-174`、`packages/client/src/webRemoteControlAcknowledgedRelayProtocol.ts:192-250`

限额：高水位 1 MiB、低水位 256 KiB、重放预算 32 MiB、45 秒。future ACK、断档、冲突重复、checksum/长度错误、assembly 超时等使 bridge degraded，不继续把坏字节交给业务层。`packages/client/src/webRemoteControlAcknowledgedRelayProtocolTypes.ts:10-18`、`packages/client/src/webRemoteControlAcknowledgedRelayProtocol.ts:251-334`、`packages/shared/src/web-remote-control-rpc-transport.ts:520-765`

Raw adapter 独占 replay；普通 50 项/5 秒 app payload buffer 不保存 raw RPC 帧。普通 buffer 溢出或超时丢弃普通通知/响应，oversize 永久项不反复入队。`packages/desktop/src/main/webRemoteControlManager.ts:769-877`、`packages/desktop/src/main/webRemoteControlManager.ts:1323-1340`

### 6.3 背压传递

raw adapter saturated/drained 经 `MessagePortProtocol.sendFlowState` 传给 Host；Host connection-scope 再按已拥有 route 把 saturated/drained/closed 序列化转发给 CLI。最后一条订阅先 closed 再 unsubscribe，port dispose 的 closed 排在既有状态更新之后。`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:354-397`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:567-579`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:1107-1144`

## 7. 手机上的实际功能数据流

### 7.1 会话与输入

手机 Root 使用与 Desktop 相同的服务接口和 V4 transport。每个 service proxy 通过 WeakMap 共享一次 hello/clientHello；clientId 与 commandFactory 使用同一个持久化 V4 ID。`packages/ui/src/v4/agentV4ConnectionHandshake.ts:18-53`

输入路径：UI draft → `v4/command` → Host 可信 connection/workspace → CLI `CommandInbox` → Core → event/projection → V4 snapshot/delta → raw RPC ACK/replay → 手机 store。命令类型、queue、权限、goal、workflow 与 Desktop 同源，详见 [07-protocol-specification.md](07-protocol-specification.md) §7。Attachment 先走 begin/chunk/commit，再把 ref 放进 command，不把正文塞进 topic。

手机 `rowsRange` 可用 `resident-only` 预加载热会话；Host/CLI 必须声明能力，不能把“只读热会话”变成隐式冷启动。`packages/shared/src/zcode-protocol-v4/transport.ts:560-589`、`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:248-252`

### 7.2 工作区与项目

- `workspace-list-request/response` 和 `workspace-list-updated` 提供当前窗口的 local/remote 列表、activeWorkspaceKey/activeTaskId；列表签名包含身份、连接状态和错误文本。`packages/desktop/src/main/webRemoteControlManager.ts:1003-1105`
- `workspace-reconnect-request` 调 Desktop 已有 reconnectWorkspace，不直接操作 SSH 凭据。`packages/desktop/src/main/webRemoteControlManager.ts:1439-1460`
- `workspace-create-request`、task pin/archive 经 Main 转发到目标 Renderer，由 requestId/windowId 限制应答。`packages/desktop/src/main/webRemoteControlManager.ts:1462-1476`
- 文件树/任务目录可通过 `fileTreeTaskId + taskHostId` 解析目录，不会仅因查看文件树就选择任务或标记已读。`packages/shared/src/web-remote-control.ts:440-453`
- 项目服务、文件、Git、终端、skills、plugins、commands 等由 `RemoteServiceAccess` 按 channel 建代理；可选能力必须在创建 scope 时声明，惰性 proxy 的存在不能证明服务端已注册。`packages/client/src/remoteServiceAccess.ts:77-171`、`packages/client/src/remoteServiceAccess.ts:223-309`

### 7.3 平台代理白名单

当前 app payload schema 的 `platform-request.method` 仅允许：isDockerAvailable、listWSLDistros、listDockerContainers、listSSHConfigAliases、loadMcpFromUserDirectory、saveMcpToUserDirectory、migrateLegacyCommonMcp。`packages/shared/src/validation.ts:270-278`

Main 调依赖注入的 platformHandlers，成功回 `{requestId,method,success:true,result}`，异常回 `{success:false,error}`。`packages/desktop/src/main/webRemoteControlManager.ts:1107-1137`。该白名单不是任意 shell/文件路径执行接口。

### 7.4 附件、预览与远程文件传输

普通图片/视频/PDF/文本/Office 附件通过 V4 `attachmentRead` 按 session、ref、row target、attachmentIndex 授权并分块读取；Share 有独立 `conversationAttachmentRead/Stat`。远端与 Web 的 preview source 返回 chunked；只有本地 Desktop 视频可返回 local_path。`packages/shared/src/zcode-protocol-v4/transport.ts:1030-1226`

Source Server 的 Host 文件暂存复用当前 transport 的 `exec/upload`，不会为暂存另建不受管连接；每次操作前核对当前 online generation。`packages/server/src/source-server/transportAdapter.ts:131-160`、`packages/server/src/source-server/transportAdapter.ts:192-200`、`packages/desktop/src/host/sourceServerConnectionManager.ts:612-624`

### 7.5 终端

手机 bootstrap 建立的 owner 经 `SetTerminalOwner` 写入窗口已有 Host，而非临时 port。`packages/desktop/src/main/webRemoteControlSharedHostAttachments.ts:190-197`

侧边终端 registry 将 PTY id、xterm、DOM host、workspaceKey、clientNamespace 和 terminalOwnerId 作为同一常驻条目；bridge 换代只 rebind service 和事件订阅，owner 真正变化才释放旧终端。`packages/ui/src/terminal/sidePaneTerminalSessionRegistry.ts:22-65`、`packages/ui/src/terminal/sidePaneTerminalSessionRegistry.ts:68-105`、`packages/ui/src/terminal/sidePaneTerminalSessionRegistry.ts:217-224`

### 7.6 功能边界

手机 Root 当前显式 `supportsEmbeddedBrowser={false}`、`allowRemoteWorkspace={false}`、`allowOpenWorkspace={false}`；这里禁止的是在远程控制页内再任意打开/嵌套目标，不妨碍通过列表切换 Desktop 已打开的远程工作区。`packages/web/src/main.tsx:1544-1636`

语音输入只在本机 Desktop base attachment 创建代理，Web/手机远控/远程 workspace 不创建。`packages/client/src/remoteServiceAccess.ts:303-309`

Source Server 的 `/ws` replayable 客户端即使知道频道名，也不能使用 Provider Provisioning 或设备级 managed-worktree 管理；这些只开放给 `/ws/host` 受信 Desktop Host。`packages/zcode-server-cli/src/server-core/http.ts:177-210`

## 8. 通知、诊断与手机日志

### 8.1 离线通知

通知主链独立于远控 WebSocket，走 HTTP。事件字段：version=1、locale?、session_title?、desktop_platform?、event_id、kind=`question/approval/plan/task_completed/task_failed`、workspace_id、session_id、run_id、interaction_id?、state=open/resolved、occurred_at。`packages/shared/src/web-remote-relay/contract.ts:41-61`

Main 每分钟刷新资格；发送前检查 status=available、当前账号/endpoint 对 run 的所有权、事件去重和用户开关。`desktop_platform` 取桌面宿主 OS，不取远程工作区平台。请求开始时计入 seen；失败或响应丢失不自动重放，避免重复通知。`packages/desktop/src/main/web-remote-relay/mobilePushConnection.ts:42-115`、`packages/desktop/src/main/web-remote-relay/mobilePushConnection.ts:116-201`

### 8.2 实时日志与拉取

- `mobile-log`：手机→桌面，1–100 条，每条 ts/level/name?/tag?/message?；按设备与手机启动会话落盘。
- `mobile-log-pull-request`：桌面→手机，支持时间窗、级别、keyword、maxEntries、opaque cursor、gzip 协商。
- `mobile-log-pull-response`：明文最多 100 条，或 gzip+Base64；解压上限 8 MiB、最多 2,000 条，声明 entryCount 必须与实际一致。

字段：`packages/shared/src/web-remote-relay/mobileLog.ts:11-161`；桌面路由：`packages/desktop/src/main/webRemoteControlManager.ts:1628-1677`。

一次拉取同一 requestId 可分片；上一片解压并落盘完成后才请求下一 cursor，形成逐片背压。默认单片 30 秒、最多 5,000 片；owner 同时只允许一次拉取，断开时按 owner 取消。`packages/desktop/src/main/web-remote-relay/mobileLogPull.ts:21-27`、`packages/desktop/src/main/web-remote-relay/mobileLogPull.ts:151-207`、`packages/desktop/src/main/web-remote-relay/mobileLogPull.ts:210-296`

`mobile-diagnostic` 仅携带状态、close 分类、可见性、在线状态和延迟等诊断字段；开发态 Relay trace 只记摘要。`packages/shared/src/validation.ts:554-578`、`packages/web/src/web-remote-control/adapters/webRemoteControlTransport.ts:698-734`

## 9. SSH/WSL/Docker Source Server：设备与目录模型

### 9.1 Profile、Source 与 workspace 的分离

| 对象              | 身份 / 作用                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| ConnectionProfile | profileId；一条连接线路，transport=ssh/wsl/docker；含 target、sourceServerId?、显示名、连接错误和生命周期 |
| SourceServer      | sourceServerId；远端常驻服务身份，含版本、osUser/hostname、preferredProfileId、声明的 workspaces          |
| workspace         | workspacePath 用于执行/展示，workspaceIdentity 用于业务隔离                                               |
| remoteSessionId   | Desktop 对已连接 Source 的逻辑路由和 attachment 代际边界                                                  |

schema：`packages/shared/src/source-server/contracts.ts:14-61`、`packages/shared/src/source-server/contracts.ts:147-223`。Profile.target 必须与 transport 相同；`target.kind=server` 不能直接进入 Source Server manager 的 probe 链。`packages/desktop/src/host/sourceServerConnectionManager.ts:1214-1223`

Source 状态为 absent、bootstrapping、needs-install、needs-upgrade、updating、online、retrying、offline、identity-change-pending、failed。状态快照还包括版本、升级方向、运行任务、恢复次数/预算和公开 errorCode。`packages/shared/src/source-server/contracts.ts:292-381`

### 9.2 一次 probe 的数据流

```mermaid
sequenceDiagram
  participant UI as Desktop window
  participant M as SourceServerConnectionManager
  participant T as SSH/WSL/Docker adapter
  participant R as Remote POSIX shell
  UI->>M: connect(profile,target,allowInstall?)
  M->>M: dedupe same-profile flight / reject update conflict
  M->>T: probe(target,signal)
  T->>R: one read-only marked-section command
  R-->>T: platform,arch,root,kernel,libc,installed,release,version,status,end
  T->>T: validate mandatory fields + diagnose transport separately
  T-->>M: SourceServerProbeResult
  M->>M: compatibility / needs-install / needs-upgrade decision
```

探测检查 `~/.zcode/server` 的 current/status/downgrade 元数据，并仅当 status PID 仍存活时复用 status。强制要求 platform、arch、root、installed 和 END 齐全，避免把截断输出当作“未安装”。`packages/server/src/source-server/sourceServerProbe.ts:20-73`、`packages/server/src/source-server/sourceServerProbe.ts:126-175`

Linux 随包 Node 的 glibc 2.28/musl 风险只形成警告，实际运行由安装/启动结果决定；不在探测阶段仅凭 libc 推断失败。`packages/server/src/source-server/sourceServerProbe.ts:80-109`

启动恢复默认每个候选 10 秒，首个候选独占窗口，其余最多 3 并发，Docker 内部串行。`packages/desktop/src/host/sourceServerConnectionManager.ts:541-610`

## 10. 安装、daemon 与 RPC 握手

### 10.1 安装和升级

安装/更新输入为 release `{localArchivePath?,target,version,sha256,sizeBytes,urls}` 和可选 force/allowDowngrade；SSH 可在允许时 remote-download，其他情况上传本机 archive。`packages/server/src/source-server/transportAdapter.ts:56-79`、`packages/server/src/source-server/transportAdapter.ts:249-365`

归档在远端 `~/.zcode/server/.bootstrap-<pid>-<epoch>` 私有 staging 解压，installer 校验并应用，EXIT trap 清理本次 staging；超过 30 分钟的合法旧 staging 才被回收。WSL/Docker 设置 `ZCODE_SERVER_SKIP_SERVICE_REGISTRATION=1`，不尝试注册 systemd 用户服务。`packages/server/src/source-server/transportAdapter.ts:249-393`、`packages/server/src/source-server/transportAdapter.ts:486-506`

普通连接遇到 needs-install/needs-upgrade/identity-change-pending 时抛出明确等待用户操作的错误；不会绕过确认自动覆盖旧端。`packages/desktop/src/host/sourceServerConnectionManager.ts:1294-1410`、`packages/desktop/src/host/sourceServerConnectionManager.ts:1535-1544`

### 10.2 Daemon 与 ingress token

`ensureDaemon` 可复用 probe 已确认 ready 的 port，但每次仍读取 `run/ingress-token`；否则执行 `serve --daemon --json --prepare-credentials`，从 stdout 最后的 JSON 对象行读取状态。`packages/server/src/source-server/transportAdapter.ts:395-460`

Core 启动时创建本机服务集合、工作区 identity mapper、topic-resource peers、任务活动 tracker、ingress token 和 HTTP server，然后向 Supervisor 发 ready(host,port,version,releaseId?,generation)。`packages/zcode-server-cli/src/server-core/core.ts:88-139`

Core 默认只监听 loopback；非 loopback 在当前鉴权模型下 fail-closed。`packages/zcode-server-cli/src/server-core/http.ts:220-241`

### 10.3 端到端握手

```mermaid
sequenceDiagram
  participant M as Desktop Source manager
  participant T as Transport backend
  participant S as Source Core(loopback)
  M->>T: ensureDaemon(target)
  T-->>M: port + ingress token
  M->>S: GET /api/server-info over duplex + Bearer ingress
  S-->>M: serverId/version/protocolVersion=1/workspaces/compatibility/capabilities
  M->>M: compare versions + record directory identity
  M->>S: POST /api/rpc-host-capability + Bearer ingress
  S-->>M: one-time capability + expiresAt
  M->>S: WS /ws/host + Bearer ingress + x-zcode-rpc-host-capability
  S->>S: consume capability exactly once
  S-->>M: SocketProtocol + ChannelServer/Client, desktop-continuous
  M->>M: publish online owner; notify reattach/replacement
```

端点解析：`packages/desktop/src/host/serverRemoteConnection.ts:72-124`；duplex 握手：`packages/desktop/src/host/serverRemoteConnection.ts:372-437`；server 端 middleware：`packages/zcode-server-cli/src/server-core/http.ts:242-331`。

Host capability 默认 30 秒、32 随机字节的 Base64URL，Core 内存保存，首次消费无论成功/过期/重放都删除。`packages/zcode-server-cli/src/server-core/hostCapability.ts:4-55`

ServerRemoteInfo 的 capabilities 包括 desktopContinuous、websocketRpc、virtualProjects?、processResourceTelemetry?、remoteConversationTelemetry?、managedWorktrees?。`packages/shared/src/server-remote.ts:20-76`

普通 `/ws` 只给 web-remote-replayable；`/ws/host` 是 desktop-continuous + trusted-host-relay，并额外开放反向 topic-resource channel。`packages/zcode-server-cli/src/server-core/http.ts:106-177`、`packages/zcode-server-cli/src/server-core/http.ts:297-330`

### 10.4 通道回退与资源释放

SSH 优先 direct-tcpip 到 ingress port，失败回退 `server proxy-stdio`；WSL/Docker 使用该 stdio duplex。`packages/server/src/source-server/transportAdapter.ts:462-484`

复用 status 的握手失败时，只有在 `reusedProbeStatus` 条件下才重新 ensureDaemon 并重试一次，避免残留 status/PID 复用造成永久失败。`packages/desktop/src/host/sourceServerConnectionManager.ts:1417-1477`

发布 online 前的 socket 由当前 flight 持有；任何目录、兼容性或成员提交失败统一 dispose。发布后的 close 只影响同一个 connection owner，旧连接的迟到 close 不能拆掉新 owner。`packages/desktop/src/host/sourceServerConnectionManager.ts:1417-1433`、`packages/desktop/src/host/sourceServerConnectionManager.ts:1559-1662`、`packages/desktop/src/host/sourceServerConnectionManager.ts:1688-1722`

## 11. 断线、重连与换代的完整矩阵

| 事件                                 | Relay/device WS                              | 手机页面/bridge                                          | Source 连接                               | Agent/会话事实                    |
| ------------------------------------ | -------------------------------------------- | -------------------------------------------------------- | ----------------------------------------- | --------------------------------- |
| 手机短暂后台                         | suspend 心跳和发送门，可保留已认证 socket    | 保存导航和草稿；健康 bridge 不重建                       | 不变                                      | 不变                              |
| 手机/桌面短网络抖动                  | 指数退避、重新 token、auth_init、pair status | 同 bridge 重放未 ACK raw RPC；3 秒宽限后才确认断开       | 不变                                      | 不变                              |
| raw RPC gap/checksum/future ACK/超时 | Relay 可仍 paired                            | 当前 bridge degraded，新 identity 重建                   | 不变                                      | 由 V4 resync/snapshot 恢复        |
| V4 seq/epoch 断档                    | 无需重 pairing                               | 同 bridge 可发 resync                                    | 不变                                      | base 有效则 resume，否则 snapshot |
| 单个 Source 断开                     | 手机与 Desktop 的 device WS 可保持 paired    | 仅受影响 bridge 报 workspace-bridge-error                | retry 2s/4s/8s，耗尽后 offline 120s probe | runtime 仍由其持久 store 恢复     |
| Source update/restart                | 不改变账号配对                               | 收到 source-session-replaced 后以新 bridge identity 重建 | 先失效旧 owner，再连接新 Core             | 不将旧 runtime 输入自动重放       |
| 远端 session id 换代                 | 不需要新二维码                               | 当前 bridge invalidated；列表与状态使用新 session        | 新物理/逻辑 owner                         | 沿用会话存储，不沿用旧 port       |
| 登出/切账号/切 endpoint              | 中止旧全部窗口生命周期                       | 释放 owner、bridge、通知 run ownership                   | 按窗口/来源释放相关 attachment            | 不把旧账号事件交给新账号          |
| KICKED 重复冲突                      | session-conflict 终态                        | 当前远控关闭                                             | Source 本身不因此停止                     | 不变                              |

证据：手机恢复 `packages/web/src/main.tsx:1059-1137`；Source 断开与远控隔离 `packages/desktop/src/main/webRemoteControlManager.ts:2324-2367`；session replacement `packages/desktop/src/main/webRemoteControlManager.ts:2264-2312`；Source 重试 `packages/desktop/src/host/sourceServerConnectionManager.ts:1688-1888`。

### 11.1 会话输入恢复边界

手机或桌面的已接受输入都由 CLI admission 统一处理；普通 app request 重试、raw frame replay、V4 base resume 和 commandId 对账分别保护不同层，不能相互替代。`packages/shared/src/zcode-protocol-v4/command.ts:439-489`、`packages/shared/src/zcode-protocol-v4/command.ts:564-634`

Queue 的进程内项随 CLI 进程死亡而丢失；snapshot 明确把恢复决定交给客户端/用户，而不是重启后自动重放旧输入。`packages/shared/src/zcode-protocol-v4/snapshot.ts:220-254`

### 11.2 错误分类

手机/桌面公共 failure reason：device-not-owned、auth-required、session-not-found、session-expired、session-conflict、workspace-closed、desktop-disconnected、invalid-mobile-connection、desktop-bootstrap-timeout、connection-recovery-timeout、relay-unavailable、unsupported-action、unexpected-error。`packages/shared/src/web-remote-control.ts:49-76`

旧兼容 close code 映射：4004 session-not-found、4009 session-conflict、4010 desktop-disconnected、4011 session-expired、4012 workspace-closed、4013 invalid-mobile-connection。`packages/shared/src/web-remote-control.ts:214-241`

Source 公开状态里的 `available:false` 只表示设备没有提供可信运行任务清单；只有空数组才表示没有任务。`packages/shared/src/source-server/contracts.ts:326-341`

## 12. 状态所有权与安全边界汇总

| 状态/秘密                      | 唯一所有者                                         | 其他层能持有什么                                     |
| ------------------------------ | -------------------------------------------------- | ---------------------------------------------------- |
| 会话正文、turn、工具、输入准入 | CLI/Core + session store                           | Host/Renderer 只持有投影和路由                       |
| Relay 配对与设备状态           | Desktop `WebRemoteControlManager` + 两端 transport | Relay 转发消息；外部服务端内部实现不在仓库           |
| 当前手机 workspace/task        | 页面报告 + Main 校验后的视图状态                   | 桌面状态弹层只能读 Main 投影                         |
| workspace bridge raw 序号      | 每方向 acknowledged adapter                        | Main/Web 不自行重拼或修改业务 ACK                    |
| Source online services         | SourceServerConnectionManager / remote registry    | Main 只保 port/request/session 路由和脱敏 descriptor |
| JWT                            | 当前 Auth/Main 登录上下文                          | 不写二维码、不写入日志、不由 Renderer 自报           |
| Relay token                    | 当次连接                                           | 每次建连重新申请，错误日志不含带 token URL           |
| Source ingress token           | 远端 Server 运行目录 + 当前 transport              | 只在受控 duplex 握手使用                             |
| Host capability                | Source Core 内存一次性 store                       | 30 秒、一次消费，不能作为长期 role 凭据              |
| 手机草稿                       | 手机 UI 对应 clientNamespace                       | 不属于服务端 accepted queue                          |

证据：Main remote route 的职责见 `packages/desktop/src/main/desktopRemoteSessions.ts:73-97`；可信 V4 字段清写见 `packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:70-115`；Relay 错误脱敏见 `packages/desktop/src/main/web-remote-relay/webRemoteControlTransport.ts:136-159`。

## 13. 静态分析边界

本卷逐段读取了桌面/手机 transport、Manager、bootstrap/bridge、shared-host attachment、connection-scope、Source probe/install/handshake/recovery、终端 registry、通知与日志协调器。未读取外部 Relay 的私有服务端实现，未把代码注释中的历史事故当作当前运行时结果。

本次未实际扫码、登录账号、连接 SSH/WSL/Docker、安装远端 release、打开 PTY、传输附件或发送通知；因此上述内容是当前源码定义的控制流和协议合同，不是这些外部环境的实测通过结论。
