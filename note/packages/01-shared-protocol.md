# packages/shared — 共享契约与协议

## 1. 定位

`@zcode/shared` 是 Desktop、Web、services、CLI 和插件运行时共用的类型、zod schema 与纯函数边界。当前约 411 个源码文件，运行时依赖包括 zod 4、`@zcode/model-option-map`、`@zcode/session-control` 和系统 keyring 适配。公开 subpath 以[package.json](../../packages/shared/package.json)为准。

主要约束：

- 跨进程数据需要运行时 schema，不能只依赖 TypeScript 类型。
- `zcode-protocol-v4` 以 schema 和纯函数为主；Node 专属能力经独立 subpath 暴露。
- Renderer 可见入口不能意外带入 `node:fs`、进程环境或 Node logger。
- CLI contracts 使用 zod 3，shared 使用 zod 4；工具 schema 在模型边界转换为 JSON Schema，不能混装 schema 实例。

## 2. 领域地图

| 领域            | 关键目录/文件                                                                                                                                                                                                                                | 职责                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Agent 协议      | [zcode-protocol](../../packages/shared/src/zcode-protocol/index.ts)、[zcode-protocol-v4](../../packages/shared/src/zcode-protocol-v4/index.ts)                                                                                               | 旧兼容方法、V4 wire/topic/command/snapshot/delta   |
| App 会话控制    | [app-control](../../packages/shared/src/app-control/contract.ts)                                                                                                                                                                             | 12 个封闭 AppControl RPC 意图与 cancel             |
| 通用 RPC 与平台 | [channels.ts](../../packages/shared/src/channels.ts)、[platform.ts](../../packages/shared/src/platform.ts)、[validation.ts](../../packages/shared/src/validation.ts)                                                                         | 频道、Host 控制消息、IPlatformService、设置 schema |
| 任务与身份      | [task-realtime-core.ts](../../packages/shared/src/task-realtime-core.ts)、[remote-workspace-identity.ts](../../packages/shared/src/remote-workspace-identity.ts)                                                                             | workspaceKey、任务实时事件、远程 identity 构造解析 |
| 插件页面        | [mcp-apps](../../packages/shared/src/mcp-apps/contract.ts)、[gen-ui](../../packages/shared/src/gen-ui/contract.ts)                                                                                                                           | MCP Apps 沙箱、资源、Gen UI 状态与桥接             |
| 扩展进程        | [extension-host](../../packages/shared/src/extension-host/index.ts)                                                                                                                                                                          | 清单、插槽、能力、贡献表、控制消息、日志           |
| 手机远控        | [web-remote-relay](../../packages/shared/src/web-remote-relay/index.ts)、[web-remote-control-rpc-transport.ts](../../packages/shared/src/web-remote-control-rpc-transport.ts)                                                                | Relay V2、raw RPC 分片/ACK/重放                    |
| 数据与迁移      | [sqlite-migrations](../../packages/shared/src/sqlite-migrations/contract.ts)、[database-startup.ts](../../packages/shared/src/database-startup.ts)                                                                                           | 迁移合同、备份、启动状态                           |
| 项目与 Git      | [managed-worktree](../../packages/shared/src/managed-worktree/contract.ts)、[project-access-token.ts](../../packages/shared/src/project-access-token.ts)                                                                                     | 受管 worktree、项目访问凭据形状                    |
| 插件发现        | [plugin-discovery](../../packages/shared/src/plugin-discovery/contract.ts)、[plugin-types.ts](../../packages/shared/src/plugin-types.ts)                                                                                                     | 商店/安装发现、安装交互和插件类型                  |
| 预装工具        | [preinstalled-tools](../../packages/shared/src/preinstalled-tools/contract.ts)                                                                                                                                                               | catalog、安装记录、入口与进程消息                  |
| 安全与诊断      | [agent-crash-diagnostic](../../packages/shared/src/agent-crash-diagnostic/index.ts)、[feedback-privacy](../../packages/shared/src/feedback-privacy/index.ts)、[credential-security](../../packages/shared/src/credential-security/module.ts) | 崩溃归因、排障脱敏、凭据边界                       |
| 请求与遥测      | [request-security-edition](../../packages/shared/src/request-security-edition/index.ts)、[conversation-telemetry](../../packages/shared/src/conversation-telemetry/index.ts)                                                                 | 请求安全策略、会话遥测纯函数                       |
| Workspace Hook  | [workspace-hook-config.ts](../../packages/shared/src/workspace-hook-config.ts)、[workspace-hook-trust-store-file.ts](../../packages/shared/src/workspace-hook-trust-store-file.ts)                                                           | 发现、digest、审查、信任持久化                     |

## 3. V4 协议结构

### Wire 与 topic

- 物理 wire 版本为 3；projection snapshot 自有 `protocolVersion=1`。[core.ts](../../packages/shared/src/zcode-protocol-v4/core.ts)
- `hello/clientHello` 协商连接、能力和稳定 clientId；Host 注入 clientMode 与 deliveryProfile，客户端不能提权。
- 三类 topic：conversation、sessions-index、workspace-config；各自有独立 logEpoch/seq/subscription。
- `TopicWireFrame` 分 complete 与 fragment；编码按实际 envelope 计量，超大逻辑帧使用 CRC32 与 base64 分片。[wire-codec.ts](../../packages/shared/src/zcode-protocol-v4/wire-codec.ts)
- `TopicWireFrameAssembler` 检查序号、片数、字节、并发、checksum、UTF-8 和完整 schema，部分帧不能 apply。[wire-assembler.ts](../../packages/shared/src/zcode-protocol-v4/wire-assembler.ts)

### Command

当前 `commandPayloadSchemas` 有 **39 个命令**，可分为：

| 组               | 代表命令                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 会话与输入       | createSession、createSelectionSideSession、sendText、sendGoalCommand、rename/deleteSession                                                        |
| 生成控制         | stop、stopSubagent、compact、retryTurn、forkAssistant、applyFileRewind、editUserQuery                                                             |
| 队列             | sendQueuedNow、lock/releaseQueueItemEdit、editQueueItem、applyQueueItemsConfig、reorder/deleteQueueItem、setAutoDrain                             |
| 交互与 Hook      | resolveInteraction、snoozeInteractionAutoResolution、respondWorkspaceHookReview、toggleWorkspaceHookReviewItem、revoke/requestWorkspaceHookReview |
| 配置             | switchModelConfig、switchCollaborationMode、setFollowupMode、setAssistantFeedback、setHighspeedMetrics                                            |
| Goal/后台/工作流 | pauseGoal、resumeGoal、cancelBackgroundWork、resumeWorkflowRun、startSavedWorkflow、amendWorkflowRunSettings                                      |
| 共享上下文       | discardSharedContext                                                                                                                              |

`parseCommandEnvelope` 先验信封，再按 type 验 payload，最后检查 CAS 和 row target。ACK 状态为 accepted/rejected/stale/duplicate/noop/failed；查询可附当前 turn 信息。[command.ts](../../packages/shared/src/zcode-protocol-v4/command.ts)

### Snapshot 与 delta

`ConversationSnapshot` 包含会话元信息、phase、rows 窗口、queue、inputRouting、pending interaction、模型配置、usage、goal、background work 和能力状态。基础 delta 包括：

- `row.appended / row.upserted / row.removed / row.delta / state.updated`；
- `workflowRun.updated / workflowRun.removed`；
- `pluginUi.resourceUpdated / pluginUi.resourceListChanged`。

通用 `applyConversationDeltas` 只按协议语义应用：row/state 与 workflow run 改变投影，Plugin UI 的两个通知在该纯函数中不直接修改 conversation。[apply.ts](../../packages/shared/src/zcode-protocol-v4/apply.ts)

## 4. 限额与交付语义

| 常量              | 当前值                                                   |
| ----------------- | -------------------------------------------------------- |
| maxFrameBytes     | 1 MiB                                                    |
| logical assembly  | 16 MiB / 1,024 片 / 32 并发 / 32 MiB / 30 秒             |
| subscriber buffer | 500 ops / 1 MiB                                          |
| event retention   | 2,000 / session                                          |
| snapshot tail     | 60 行；rowsRange 单次最多 200                            |
| pending command   | 24 小时；settled LRU 512/session；查询最多 64 key        |
| attachment        | 20 MiB；协议 chunk 最大 512 KiB；上传有独立并发/暂存限制 |

`continuous` 为 30ms flush、完整桌面行和四类流式路径；`replayable` 为 150ms flush、只流 text 且启用 toolProgress。[delivery profiles](../../packages/shared/src/zcode-protocol-v4/core.ts)

## 5. 身份与工作区

`resolveWorkspaceKey` 的唯一规则为 `workspaceIdentity?.trim() || workspacePath`，用于任务、缓存、队列、绑定和持久化。[task-realtime-core.ts](../../packages/shared/src/task-realtime-core.ts)

远程构造函数支持 SSH/WSL/Docker/Server。R3 正式控制端格式为 `remote:server:<sourceServerId>:<path>`；route-derived 旧格式继续用于兼容和 canonical 选举，业务代码不得手写解析。[remote-workspace-identity.ts](../../packages/shared/src/remote-workspace-identity.ts)

## 6. AppControl 与扩展协议

- `appControlProtocol` 是封闭的 12 个意图，参数包含 callerSessionId/callId，结果统一 discriminated union；另有 `appControl/cancel`。[app-control/contract.ts](../../packages/shared/src/app-control/contract.ts)
- `extension-host` 定义 extension manifest、插槽目录、贡献表、能力表和跨进程 channel。L0 控制消息与 L1 业务数据分开。[extension-host/control.ts](../../packages/shared/src/extension-host/control.ts)
- MCP Apps 与 Gen UI 是不同页面 API：前者连接插件 MCP 服务，后者使用宿主注入的 widget state/追问/Tweak 接口，不能混用 `window.zcode` 方法。
- `session-control` 是独立包，shared 只承载 App 侧线格式与适配，不把独立核心复制进 shared。

## 7. Workspace Hook 与 fail-closed

Workspace Hook 通过配置发现、声明 digest、bundle snapshot、信任记录和单调审查连接 CLI 与 UI。信任 store 非法时整体拒绝；修改配置前重算 digest 并原子写，避免审查后替换。[workspace-hook-mutation.ts](../../packages/shared/src/workspace-hook-mutation.ts)、[workspace-hook-review-monotonicity.ts](../../packages/shared/src/workspace-hook-review-monotonicity.ts)

## 8. 阅读入口

协议修改先读[当前协议事实](../../docs/zcode-protocol.md)，再沿 command → CLI inbox → projection → Host scope → UI store 验证。实时/远控修改还需同时阅读[Task Realtime Sync](../../docs/web-remote-control/task-realtime-sync.md)和[R3 identity seam](../../docs/architecture/r3-source-server-remote-architecture.md)。
