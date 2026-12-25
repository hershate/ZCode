# 11 · 远程进程控制详卷：Supervisor、Source、Attachment 与同步事务

## 0. 控制面分层

本卷补足 [08-remote-devices.md](08-remote-devices.md) 的进程与状态所有者实现。协议字段外壳见 [07-protocol-specification.md](07-protocol-specification.md)，嵌套协议字段见 [10-protocol-data-dictionary.md](10-protocol-data-dictionary.md)。

```mermaid
flowchart TB
  U["Desktop user / Mobile user"] --> S["SourceServerManagementService"]
  S --> D["SourceServerDirectory<br/>profiles / servers / workspace history"]
  S --> M["SourceServerConnectionManager<br/>flight / online owner / recovery intent"]
  M --> T["SSH/WSL/Docker transport adapter"]
  T --> C["Server CLI"]
  C -->|local control JSONL| P["Supervisor"]
  P -->|fork + IPC| K["Core"]
  K --> H["loopback Hono HTTP + WS"]
  M <-->|duplex HTTP/WS + host capability| H
  K --> A["remote CLI/Core session owner"]
```

CLI 的 Server 命令入口为 `runServerCli`；它统一处理 version、serve、stop、restart、status/running-tasks、update、uninstall、proxy-stdio 和 migrate retry，未知命令再委托随包 legacy CLI。`packages/zcode-server-cli/src/cli.ts:118-272`、`packages/zcode-server-cli/src/cli.ts:982-994`

## 1. Server 目录与单实例身份

### 1.1 运行目录合同

`ServerLayout` 统一派生：

| 类别       | 相对路径 / 用途                                                                         |
| ---------- | --------------------------------------------------------------------------------------- |
| 不可变制品 | `releases/`、`current.json`、`pending.json`、`downgrade.json`、`cache/components/`      |
| 稳定入口   | `bin/`，入口脚本只从 current 指针选择 release                                           |
| 运行观测   | `run/status.json`、`run/supervisor-startup-failure.json`                                |
| 鉴权       | `run/ingress-token`、共享 credentials 路径或 Server 自有 `credentials/credentials.json` |
| 互斥       | `run/server.lock`、`run/update.lock`                                                    |
| 控制       | POSIX `run/control.sock`；Windows `\\.\pipe\zcode-server-<stablePathId>`                |
| 服务与卸载 | `service/`、`uninstalled.json`、`install.json`、`update-transaction.json`               |

完整布局：`packages/zcode-server-cli/src/runtime/paths.ts:5-66`。`stablePathId` 是规范路径的短 FNV 风格哈希，防止完整 home path 进入 named pipe/service 名。`packages/zcode-server-cli/src/runtime/paths.ts:105-114`

生命周期命令先 canonicalize server root，消除同一物理目录的符号链接别名，避免生成两个 control endpoint/OS service 身份。`packages/zcode-server-cli/src/cli.ts:139-146`、`packages/zcode-server-cli/src/runtime/paths.ts:69-103`

### 1.2 安装所有权

`install.json` 是 strict `{product:"zcode-server",schemaVersion:1,canonicalServerRoot,installationId:UUID,installedAt}`。首次写入先写临时文件，再用 hard-link 不覆盖发布；已存在则回读并校验 canonical root。`packages/zcode-server-cli/src/runtime/installationOwnership.ts:10-91`

卸载只删除明确 allowlist 的运行资产，保留身份与用户数据；不会通过删除 `install.json` 换一个新设备身份。`packages/zcode-server-cli/src/cli.ts:769-831`

## 2. Supervisor 控制协议

### 2.1 JSONL 帧

控制连接每帧是单行 UTF-8 JSON，最多 64 KiB；未完成尾部在 EOF 时是错误。`packages/zcode-server-cli/src/contracts.ts:4-10`、`packages/zcode-server-cli/src/ipc/framing.ts:1-45`

请求与响应：

| 形状                                                                               | 字段                                                                              |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| request 公共                                                                       | `id:trimmed string≤128`、`command`                                                |
| response                                                                           | `id`、`ok:boolean`、`result?:unknown`、`error?:{code,message,retryable?}`，strict |
| `ping/status/running-tasks/stop/runtime-identity/prepare-update/prepare-uninstall` | 仅公共字段                                                                        |
| `apply-update`                                                                     | 另加 `force?:boolean`                                                             |
| `confirm-uninstall`                                                                | 另加 `confirmation:string`，Supervisor 要求精确 `DELETE`                          |

完整 union：`packages/zcode-server-cli/src/contracts.ts:118-182`。

Server 按请求 schema 分派，写回前再次校验 response；坏帧回 invalid-frame 后销毁 socket，未知/非法请求回 invalid-request。关闭 control server 时主动销毁活动 socket，最多等待 2 秒再收 endpoint，避免挂起客户端永久持有生命周期锁。`packages/zcode-server-cli/src/ipc/controlServer.ts:18-67`、`packages/zcode-server-cli/src/ipc/controlServer.ts:70-150`

Client 为每次调用生成 UUID，只接受同 id response；默认超时 10 秒，错误转换为带公开 code/retryable 的 `ControlRequestError`。`packages/zcode-server-cli/src/ipc/controlClient.ts:13-72`

### 2.2 Supervisor 状态与 Core 消息

LifecycleState：starting、ready、stopping、stop-failed、stopped、crashed、crash-loop-stopped、updating、uninstalling、uninstalled。`packages/zcode-server-cli/src/contracts.ts:31-42`

`ServerStatus` 字段：protocolVersion=1、state、pid/port/host 可空、version、generation、startedAt、lastExitReason、serviceRegistered、runningTaskCount、crashBudget、updatedAt。`packages/zcode-server-cli/src/contracts.ts:44-71`

Core→Supervisor 消息：

| type          | 字段 / 作用                                 |
| ------------- | ------------------------------------------- |
| ready         | host、port、version、releaseId?、generation |
| heartbeat     | at、runningTaskCount、runningTasks?         |
| task-activity | runningTaskCount、runningTasks?             |
| shutdown-ack  | 无额外字段                                  |
| fatal         | message≤500                                 |
| exit          | reason≤500                                  |

`packages/zcode-server-cli/src/contracts.ts:149-182`。Supervisor 只接受当前 child 的消息，ready 还必须匹配当前 generation 且 state=starting，旧代消息不能复活新状态。`packages/zcode-server-cli/src/supervisor/supervisor.ts:498-542`

### 2.3 启动顺序

```mermaid
sequenceDiagram
  participant C as Server CLI
  participant P as Supervisor
  participant R as ReleaseManager
  participant K as Core
  C->>P: serve --supervisor / service entry
  P->>R: ensure install ownership + directories
  P->>P: acquire data-root lock
  P->>R: recover interrupted update
  R-->>P: current release safe for execution
  P->>P: create control server; state=starting
  P->>K: fork(generation,current release)
  K-->>P: ready(host,port,version,generation)
  P->>P: state=ready; persist status; start liveness watch
  P-->>C: current ServerStatus / control query
```

实现：`packages/zcode-server-cli/src/supervisor/supervisor.ts:97-216`。启动失败会先停止已启动 Core、关闭 control，再释放锁；Core/control 尚未收口时保持 stop-failed，不制造第二个 owner。`packages/zcode-server-cli/src/supervisor/supervisor.ts:168-215`

### 2.4 Core 活性与崩溃预算

- Core 心跳 10 秒；ready 后若连续 6 个周期没有任何当前 Core IPC 消息，Supervisor 发送 SIGKILL，随后按崩溃路径处理。
- 崩溃退避为 1、2、4、8、16 秒；窗口为 5 分钟，耗尽后 crash-loop-stopped。
- `exit` 和 `close` 共用一次性终态；spawn error 也汇入终态，避免错误事件逃逸或重复重启。

证据：`packages/zcode-server-cli/src/contracts.ts:7-29`、`packages/zcode-server-cli/src/supervisor/supervisor.ts:425-496`、`packages/zcode-server-cli/src/supervisor/supervisor.ts:550-574`、`packages/zcode-server-cli/src/supervisor/crashBudget.ts:1-40`。

### 2.5 停止的确认条件

```mermaid
sequenceDiagram
  participant C as CLI stop --wait
  participant P as Supervisor
  participant K as Core
  C->>P: control stop
  P-->>C: {stopping:true} after lifecycle gate
  P->>K: {command:"shutdown"}
  alt grace exceeded or IPC already closed
    P->>K: SIGKILL
  end
  K-->>P: exit or close proves terminal
  P->>P: persist stopped; close control; release data-root lock
  C->>C: wait for fresh stopped snapshot AND released lock
```

优雅停止默认 5 秒，SIGKILL 后等待终态最多 10 秒；control close 2 秒，外部停止等待总预算 20 秒。`packages/zcode-server-cli/src/contracts.ts:12-25`、`packages/zcode-server-cli/src/supervisor/supervisor.ts:243-315`

仅看到旧 stopped 快照不足以证明本次停止已完成；`stopSupervisorAndWait` 要求锁缺失/stale，并在已有基线时要求更新的 stopped 快照。stop-failed、无效/不可读快照或锁均 fail-closed。`packages/zcode-server-cli/src/runtime/shutdownWait.ts:28-117`

## 3. Release 安装、更新、回滚与换代

### 3.1 不可变 release

ReleaseManifest 字段：version、releaseDir、nodeVersion?、releaseId?、appVersion?、target?、archiveSha256?、archiveSizeBytes?、components?；component 含 id、sha256、paths[]、sizeBytes、archivePath?。`packages/zcode-server-cli/src/contracts.ts:184-216`

安装步骤：

1. 流式计算 archive SHA-256；
2. 在 `releases/.incoming-*` 解包并识别唯一 runtime 根；
3. 校验 runtime manifest 的 target/version；
4. 以 `version-target-sha256[:12]` 生成 releaseId；
5. 计算整棵内容树 hash（含路径、文件 mode 和内容）并写 `.release-integrity.json`；
6. 原子 promote，写 pending 和稳定 launcher。

`packages/zcode-server-cli/src/runtime/releaseInstaller.ts:14-105`

相同 releaseId 的已存在目录若内容相同可复用；损坏副本会移开后替换；身份不符是真冲突。替换失败且无法恢复旧目录时返回 AggregateError，不隐藏第二个错误。`packages/zcode-server-cli/src/runtime/immutableRelease.ts:17-99`、`packages/zcode-server-cli/src/runtime/immutableRelease.ts:110-193`

### 3.2 current/pending/update transaction

```mermaid
stateDiagram-v2
  [*] --> prepared: verified archive + pending.json
  prepared --> updating: apply-update + running-task gate
  updating --> ready: current.json + candidate Core ready
  ready --> [*]: completeUpdate + daemon handoff converged
  updating --> rollback: candidate failed
  rollback --> ready: stop candidate + restore previous current + old Core ready
  rollback --> stop_failed: pointer/process recovery failed
```

`beginUpdate` 先写 previous；`applyPending` 校验 releaseDir 与凭据兼容后原子写 current，再删 pending；启动恢复若发现 update transaction，先恢复 previous 并清 marker，防止下次启动继续执行未验证的 candidate。`packages/zcode-server-cli/src/runtime/releaseManager.ts:57-170`

回滚还检查目标 release 能否读取当前凭据格式；不能读取时拒绝降级，保留凭据。`packages/zcode-server-cli/src/runtime/releaseManager.ts:173-216`

### 3.3 更新守卫与时机

- 非 force 更新在准备前、准备后、实际 apply-update 都检查 runningTaskCount；减少下载副作用仍不改变最终 gate。
- 本地 archive 更新在持锁后按真实 current 判断是否降级，不用旧 probe 代替当前事实。
- 本机 probe/release 下载阶段可取消；进入远端 installOrUpdate 后去掉本机取消标记，避免把半写入远端误报成“未写入”。

`packages/zcode-server-cli/src/runtime/updateCommand.ts:90-171`、`packages/zcode-server-cli/src/runtime/updateCommand.ts:187-249`、`packages/desktop/src/host/sourceServerConnectionManager.ts:705-815`

APPLY_UPDATE_TIMEOUT 按三次 Core 停止预算、两次 ready 预算和 30 秒文件/IPC 余量推导，而不是只覆盖 happy path。`packages/zcode-server-cli/src/cli.ts:585-600`

### 3.4 Daemon handoff 的完成定义

“候选 Core ready”不是整个更新完成：旧 Supervisor 仍可能驻留。handoff 会停止旧 daemon、从目标 release 启动新 daemon，并逐项校验 Supervisor/active/Core 的 version 与 releaseId。`packages/zcode-server-cli/src/runtime/updateHandoff.ts:96-129`、`packages/zcode-server-cli/src/runtime/updateHandoff.ts:160-188`

若不能收敛，停止目标 daemon、恢复 previous current、启动旧 release；handoff 与回滚都失败时返回 AggregateError。`packages/zcode-server-cli/src/runtime/updateHandoff.ts:131-158`

### 3.5 OS 服务与 fallback

服务描述符按 launchd/systemd/Task Scheduler 生成，服务名绑定 canonical server root；stable launcher 从 current 指针选择 `runtime/node` 和 `server-cli.js`。`packages/zcode-server-cli/src/platform/serviceManager.ts:28-84`、`packages/zcode-server-cli/src/runtime/stableLauncher.ts:16-83`

Linux 通过有界 `systemctl --user show --property=Version` 确认管理器；装载阶段失败可回退 detached，启动阶段已启用 unit 时不能假装从未启动。`packages/zcode-server-cli/src/platform/serviceManager.ts:163-205`、`packages/zcode-server-cli/src/platform/serviceManager.ts:207-261`

WSL/Docker 启动 daemon 时跳过用户服务注册；SSH 才允许注册 OS 用户服务。`packages/server/src/source-server/transportAdapter.ts:486-506`

## 4. Desktop Source/Profile/Workspace 数据面

### 4.1 三类实体

- Profile：连接线路与凭据引用，身份含 transport、SSH host/port/user/key path，WSL distro/user，Docker container；assetInstallMode、alias 和资源包不是连接身份。
- Source：远端 serverId、显示名、osUser/hostname、lastSeenVersion/lastOnlineAt、preferredProfileId、声明的 workspace。
- Workspace history：profileId、sourceServerId、workspacePath、workspaceIdentity、legacyWorkspaceIdentity?、lastOpenedAt。

证据：`packages/shared/src/source-server/contracts.ts:147-223`、`packages/desktop/src/host/sourceServerDirectory.ts:100-152`。

Directory 的初始化、凭据修复、握手和修改经同一个 writeChain；初始化失败不缓存永久 rejected Promise。`packages/desktop/src/host/sourceServerDirectory.ts:154-212`

### 4.2 握手的持久化与身份改变

正常握手更新 Profile→Source 绑定、版本、声明的 workspace 和 workspace history 的 canonical identity。`packages/desktop/src/host/sourceServerDirectory.ts:396-505`

若已有 sourceServerId 与新握手不同，且没有 `confirmIdentityChange:true`，返回 identityChanged 且 **Profile/history 零写入**；只有明确确认后才走 replacement/migration。`packages/desktop/src/host/sourceServerDirectory.ts:412-431`

设备列表展示名与身份分离：已有显示名优先保留，新设备可用 SSH alias 或 hostname/osUser 作默认名，名称不进入 identity 计算。`packages/desktop/src/host/sourceServerDirectory.ts:67-83`、`packages/desktop/src/host/sourceServerDirectory.ts:441-463`

### 4.3 启动恢复与生命周期路由

启动重连按 Source 最近在线排序，单 Source 内优先 preferredProfile，再按 lastConnectedAt；只选可静默取得凭据的线路，否则设备操作返回 credentials-required。`packages/desktop/src/host/sourceServerDirectory.ts:317-377`

Source Management 的快照读取会比较开始/结束 generation，若读取期间目录或状态改变则重读，避免把不同代数据拼成一份快照。`packages/desktop/src/host/sourceServerManagementService.ts:100-165`

删除 Source 的顺序是“断开运行态 → 清理 Host attachments → 持久化 Directory 删除 → 清 Profile 状态”；清理 callback 缺失或失败有稳定错误码。`packages/desktop/src/host/sourceServerManagementService.ts:346-382`

## 5. 远程会话从创建到可用

### 5.1 创建与 route 登记

```mermaid
sequenceDiagram
  participant R as Desktop Renderer
  participant M as Main remote session manager
  participant H as Window Host
  participant S as Source Server
  R->>M: createRemoteWorkspaceSession(target,context,requestId)
  M->>M: reject shutdown/destroyed/duplicate requestId
  M->>H: ConnectRemoteWorkspace(target,assets,identity)
  H->>S: probe/install/handshake (if needed)
  H-->>M: RemoteWorkspaceConnected(descriptor)
  M->>M: register route + provisioning initialSync
  M->>H: AttachServicePort(desktop-continuous,remote scope)
  H-->>R: scoped MessagePort
  R-->>M: ScopedServicePortReady(attachmentId)
  M->>M: promote candidate, detach previous, resolve request
```

请求字段和 pending 生命周期：`packages/desktop/src/main/desktopRemoteSessions.ts:1184-1240`；route 登记：`packages/desktop/src/main/desktopRemoteSessions.ts:524-639`。

相同窗口/target 的 join 复用 route；冲突时拒绝新请求而不 dispose 旧 owner。手机建立的 mobileOnly route 在桌面采用时才创建 Renderer attachment，并重新走 ready 屏障。`packages/desktop/src/main/desktopRemoteSessions.ts:541-589`

### 5.2 Attachment ready 的提交点

Main 把候选 port 同时交给 Host 与 Renderer；默认 ready 等待 15 秒。只有匹配当前 session、window 和 attachmentId 的 ACK 才提升 route。`packages/desktop/src/main/desktopRemoteSessions.ts:309-405`

- 若 route 已被删除，迟到的 ready 会触发 ScopedServicePortReleased，让 Renderer 撤销刚登记的孤立 session；
- 若 candidate 有 previousAttachmentId，在新 candidate ready 后才 detach 旧 port；
- Host 已换代时旧 port 可先 fail-closed，但 Main 不在新 Renderer 就绪前宣称成功。

`packages/desktop/src/main/desktopRemoteSessions.ts:454-508`

Host registry 还会按 remoteSessionId/generation 清掉旧 attachment；port close 只释放自己那一代。`packages/desktop/src/host/windowHostAttachmentRegistry.ts:58-134`

### 5.3 Workspace context bind

bind 接受 workspacePath/identity/purpose；Source Server 身份由 serverId+path 构造，legacy route hint 单独传递。相同 session 同时只允许一个 contextKey flight；相同已绑定 context 只等待 ready，不重复换代。`packages/desktop/src/main/desktopRemoteSessions.ts:1242-1304`

Bind ACK 超时会发送 CancelRemoteWorkspaceBind，并返回 `REMOTE_BIND_CANCELED_ERROR_CODE` 的可重试错误；成功后更新 descriptor generation，再等新 Renderer attachment ready。`packages/desktop/src/main/desktopRemoteSessions.ts:1306-1401`

### 5.4 Source 重连换代

重连时 route key 从 previousRemoteSessionId 移到新 id，重新登记 Provisioning lane，先让 Desktop attachment 换代，再旁路通知手机重建 bridge；手机失败不能反向拆除已恢复的 Desktop 会话。`packages/desktop/src/main/desktopRemoteSessions.ts:641-748`

若换代 attachment 无法交付，清理新 route、通知旧 session 终止，并让各端回到可重试边界；不能永久留下“连接中”的旧 id。`packages/desktop/src/main/desktopRemoteSessions.ts:725-748`

## 6. 远程 Provider Provisioning 同步

### 6.1 Envelope 字段

`ProviderProvisioningEnvelope={schemaVersion:1|2|3,syncId,personalConfig,accountSettings,credentials[]≤256}`。

- personalConfig：providerConfigRules、modelConfigRules、providerOrder?、defaultModelSelection?；
- accountSettings：providerFamilyDomain:null|zai|bigmodel、providerFamilyConnectionSelections；
- credential entry：scope=oauth-session/account-provider、key、value；
- 新 v2/v3 只接 OAuth scope；目标端仍额外校验允许的 key 和重复项。

`packages/shared/src/provider-provisioning.ts:7-93`。真实凭据值不进入报告、lane 状态或公开日志。

### 6.2 Main 的 lane 协调器

每个 Environment lane 持有 registrations、generation、completedGeneration、trigger、单一 drain 和最近结果。环境上线、配置变化、用户重试推进 generation；同一 drain 的尾随变更合并执行。`packages/desktop/src/main/providerProvisioningEnvironmentCoordinator.ts:21-58`、`packages/desktop/src/main/providerProvisioningEnvironmentCoordinator.ts:66-145`

首次 environment-online 失败会阻断远程会话发布；已上线后的同步失败记录固定 errorCode，不自动重试。若原 Host 注册被移除而仍有其他 Host，下一注册可接管当前代际。`packages/desktop/src/main/providerProvisioningEnvironmentCoordinator.ts:176-224`

### 6.3 目标端事务与回滚

```mermaid
sequenceDiagram
  participant M as Main lane
  participant H as Selected Host
  participant T as Target Environment
  M->>H: ProviderProvisioningExecute(requestId,environmentKey,trigger)
  H->>T: apply(envelope)
  T->>T: lock state file; same syncId => already-applied
  T->>T: capture settings + credentials + personal config
  T->>T: CAS update settings → credential set → personal config
  T->>T: refresh account + registry; append success state
  alt any write/refresh fails
    T->>T: rollback only if current still equals this operation's values
    T-->>H: failed(rolledBack:true) or rollback_failed
  else success
    T-->>H: applied + counts + configRevision
  end
  H-->>M: execution result(requestId,status,errorCode)
```

实现：`packages/services/src/model-provider/providerProvisioningTarget.ts:55-191`。

回滚按 domain 检查当前值是否仍是本操作写入的值；若用户/其他 Host 已修改则跳过覆盖并报告 rollback_failed，而不是用过期快照删除新配置。`packages/services/src/model-provider/providerProvisioningTarget.ts:236-313`

## 7. 功能启停、断开与资源回收

### 7.1 更新/重启/停止

| 操作              | 互斥与执行                                                                | 最终确认                                                    |
| ----------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------- |
| update            | 同 Profile 单 flight；Source 更新与 stop/restart 互斥；清旧恢复 timer     | 新 online owner + runtime identity 收敛                     |
| restart           | 解析路由前后各检查一次互斥；执行 `restart --json`                         | status=ready，主动失效旧连接后重新 connect                  |
| stop              | 先删除恢复意图并显式断开，再执行 `stop --wait --json`                     | 仅 stopped/uninstalled 视为已停止；成功或失败都保持 offline |
| disconnect/remove | 清 timer、abort flight、删除 reconnectInputs/online owner、释放 transport | 所有相关 Profile 为 offline；迟到成功不能复活               |

证据：`packages/desktop/src/host/sourceServerConnectionManager.ts:689-815`、`packages/desktop/src/host/sourceServerConnectionManager.ts:927-1057`、`packages/desktop/src/host/sourceServerConnectionManager.ts:1059-1212`。

### 7.2 自动恢复停止条件

needs-install、needs-upgrade、identity-change-pending，以及 failed 且 retryable=false，都会截断自动恢复；普通意外断线按 2/4/8 秒重试，耗尽进入离线探测。`packages/desktop/src/host/sourceServerRecoveryPolicy.ts:4-38`、`packages/desktop/src/host/sourceServerConnectionManager.ts:1791-1888`

### 7.3 Host 退出

Host 退出时，Main 拒绝该 Host 的 pending connect/bind/provisioning/attachment， retire 其 route；不会把旧请求留到另一代 Host 上。`packages/desktop/src/main/desktopRemoteSessions.ts:1145-1181`

Supervisor/Core 的父断连、CLI 连接消失和 Host 退出分别由不同进程边界处理，不能共享一个“断线即忽略”的兜底。

## 8. 手机动作的实际 Desktop 执行点

手机 pin/archive/workspace-create 经 Main 只做协议翻译，然后调用目标窗口 Renderer 的正式 controller 路由；不在 Main 直接写任务库。`packages/desktop/src/main/web-remote-relay/webRemoteControlActionRequests.ts:38-126`

Main→Renderer 动作包含新 requestId；响应必须同时匹配目标 `webContents.id`、requestId 和严格 result schema，超时或业务失败转成手机的 `success:false` 响应。`packages/desktop/src/main/web-remote-relay/webRemoteControlRendererAction.ts:25-60`

设备身份持久化在设置的 `webRemoteControlRelayV2Device`；旧远控凭据和旧外部 Relay device 设置由一次性迁移清理。`packages/desktop/src/main/web-remote-relay/webRemoteControlDeviceStorage.ts:5-25`

## 9. 所有权与不变量总表

| 不变量                                           | 强制位置                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 同一 server root 只有一个当前 Supervisor owner   | DataRootLock + ownerToken + process identity；`packages/zcode-server-cli/src/runtime/lock.ts:30-143`                                 |
| 旧 Core 消息不得改变新代                         | child identity + generation + state 检查；`packages/zcode-server-cli/src/supervisor/supervisor.ts:498-542`                           |
| 停止必须以真实进程终态和锁释放为证               | `packages/zcode-server-cli/src/runtime/shutdownWait.ts:28-117`                                                                       |
| current release 必须位于 releases 内且完整       | `packages/zcode-server-cli/src/runtime/releaseManager.ts:110-170`、`packages/zcode-server-cli/src/runtime/releaseManager.ts:282-301` |
| 更新失败不能让 candidate 与 old Core 并存        | `packages/zcode-server-cli/src/supervisor/supervisor.ts:317-389`                                                                     |
| 远程会话提交以 Renderer ready 为准               | `packages/desktop/src/main/desktopRemoteSessions.ts:454-508`                                                                         |
| 旧 ready/旧 close/旧 attachment 不得删除新 route | 当前 route、attachmentId、generation 与 service identity 比对                                                                        |
| 身份改变未经确认不得写 Profile/history           | `packages/desktop/src/host/sourceServerDirectory.ts:412-431`                                                                         |
| Provisioning 重试保持同一 lane，秘密不进状态     | `packages/desktop/src/main/providerProvisioningEnvironmentCoordinator.ts:21-58`                                                      |
| 同步回滚不得覆盖其他写入者的新状态               | `packages/services/src/model-provider/providerProvisioningTarget.ts:236-313`                                                         |

## 10. 静态验证边界

本卷逐段读取了 Server CLI、control framing/client/server、Supervisor、release manager/installer、update handoff、Source Directory/Manager/ManagementService、Desktop remote session manager 和 Provisioning coordinator/target。未实际安装 release、停止用户进程、连接 SSH/WSL/Docker 或修改远端配置；所述是当前代码定义的控制流，不是实测结果。
