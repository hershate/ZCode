# packages/services — Host 业务服务与 Node 装配

## 1. 定位与公开边界

`@zcode/services` 提供 ServiceDescriptor、browser-safe 接口与纯函数，以及 Node 侧 `createLocalServices` 组合根。根入口[index.ts](../../packages/services/src/index.ts) 只导出可在 Renderer 使用的契约；Node 实现在[node.ts](../../packages/services/src/node.ts) 和显式 subpath 中。

服务通过 `ServiceDescriptor` 注册到 `ServiceCollection`，再按 attachment 暴露为 RPC channel。Host 可按 local/remote/source-settings scope 替换实现，不需要 Renderer 感知远端细节。[collection.ts](../../packages/services/src/collection.ts)、[descriptors.ts](../../packages/services/src/descriptors.ts)

## 2. 服务领域

| 领域                | 代表目录                                                                                                                                                                                                                                                                                     | 职责                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 会话与 Agent        | [zcode-agent](../../packages/services/src/zcode-agent/zcodeAgentService.ts)、[zcode-session](../../packages/services/src/zcode-session/zcodeSessionService.ts)、[session](../../packages/services/src/session/zcodeTaskService.ts)                                                           | 协议门面、进程选择、V4 scope、任务组织与恢复          |
| App 会话控制        | [app-control](../../packages/services/src/app-control/contract.ts)                                                                                                                                                                                                                           | trusted binding、项目发现、执行、导航、扩展客户端绑定 |
| 项目与任务归属      | [project](../../packages/services/src/project/contract.ts)、[project-storage](../../packages/services/src/project-storage/index.ts)、[task-facts](../../packages/services/src/task-facts/index.ts)、[task-groups](../../packages/services/src/task-groups/index.ts)                          | 虚拟项目、roots、分组、任务事实与持久化               |
| 窗口目录            | [window-controller](../../packages/services/src/window-controller/windowController.ts)、[window-project-directory](../../packages/services/src/window-project-directory/contract.ts)                                                                                                         | local/remote 统一列表、目录变更和跨 Source 导航       |
| Source Server       | [source-server-management](../../packages/services/src/source-server-management/sourceServerManagement.ts)、[source-server-workspace](../../packages/services/src/source-server-workspace/sourceServerWorkspace.ts)、[remote-projects](../../packages/services/src/remote-projects/index.ts) | Source/Profile 管理、identity seam、远程项目          |
| Provider 与账号     | [model-provider](../../packages/services/src/model-provider/providerFacadeServices.ts)、[oauth](../../packages/services/src/oauth/oauthService.ts)、[credential](../../packages/services/src/credential/credentialService.ts)                                                                | Registry facade、OAuth、凭据与 provisioning           |
| 设置与同步          | [setting](../../packages/services/src/setting/settingService.ts)、[data-sync](../../packages/services/src/data-sync/index.ts)、[settings-sync](../../packages/services/src/settings-sync/settingsSyncService.ts)                                                                             | 设置写队列、设备同步状态、跨设备配置                  |
| 插件与扩展          | [plugins](../../packages/services/src/plugins/pluginManagementService.ts)、[extensions](../../packages/services/src/extensions/index.ts)、[plugin-ui-bridge](../../packages/services/src/plugin-ui-bridge/index.ts)、[gen-ui](../../packages/services/src/gen-ui/index.ts)                   | CLI 管理面转发、扩展能力网关、MCP Apps、Gen UI        |
| Skills/MCP/Commands | [skills](../../packages/services/src/skills/skillsService.ts)、[mcp-sync](../../packages/services/src/mcp-sync/mcpSyncService.ts)、[commands](../../packages/services/src/commands/commandsService.ts)                                                                                       | 发现、同步与配置状态                                  |
| 文件/Git/终端       | [file](../../packages/services/src/file/file.ts)、[git](../../packages/services/src/git/git.ts)、[terminal](../../packages/services/src/terminal/terminalService.ts)                                                                                                                         | 文件、Git/checkpoint/worktree、PTY                    |
| 媒体与文档          | [media-preview](../../packages/services/src/media-preview/mediaPreview.ts)、[prompt-attachment-transfer](../../packages/services/src/prompt-attachment-transfer/promptAttachmentTransferService.ts)                                                                                          | 媒体预览、附件上传与传输                              |
| Bot 与分享          | [bots](../../packages/services/src/bots/botsService.ts)、[conversation-share](../../packages/services/src/conversation-share/conversationShare.ts)                                                                                                                                           | Bot 工作区、分享发布/导入/管理                        |
| 遥测与反馈          | [conversation-telemetry](../../packages/services/src/conversation-telemetry/conversationTelemetry.ts)、[feedback](../../packages/services/src/feedback/feedbackService.ts)                                                                                                                   | 遥测、日志与诊断材料                                  |
| 系统能力            | [voice-input](../../packages/services/src/voice-input/index.ts)、[windows-runtime-host](../../packages/services/src/windows-runtime-host/index.ts)、[process](../../packages/services/src/process/processTreeTerminator.ts)                                                                  | 语音、Windows Job 宿主、进程与资源                    |
| 存储管理            | [storage](../../packages/services/src/storage/contract.ts)                                                                                                                                                                                                                                   | 存储扫描与清理；Main 持有，不注册 Host RPC            |

## 3. `createLocalServices` 组合根

[node.ts](../../packages/services/src/node.ts) 负责创建：

- 设置、凭据、网络 transport、Provider Config/Registry runtime；
- 任务库与同步器、项目/目录服务、Agent ProcessManager 和会话服务；
- 插件/扩展/Gen UI、数据同步、语音、Bot、分享、文件和终端能力；
- AppControlServiceHandle，供进程内可信扩展网关注入，不在普通 RPC 上公开；
- 生命周期释放与日志、诊断、运行态事件。

Host 注入 `parentPort`、启动环境、远程能力、runtime reporter 和回调；服务本身不决定 Electron 窗口行为。

## 4. Agent 与 V4 服务链

```mermaid
flowchart LR
    A["UI service call"] --> S["zcodeSessionService / zcodeAgentService"]
    S --> P["ZCodeAgentProcessManager"]
    P --> B["RuntimeBinding<br/>workspaceKey → processKey"]
    B --> C["ZCodeProtocolClient<br/>stdio NDJSON"]
    C --> G["CLI V4Gateway"]
    S --> SC["ConnectionScope<br/>connectionId + clientMode + owned subscriptions"]
    G --> SC
```

- ProcessManager 负责并发启动、共享/独立归属、runtime generation、进程树释放和重新分配。
- AgentService 负责 Provider readiness、协议调用、workspace/session 路由和独立控制面 lane。
- ConnectionScope 负责 hello/clientHello、owned subscription、pending staging、flow、runtime 换代和旧 ACK 防护。
- Host 不重建 CLI 的 conversation reducer 或 accepted queue。

实现：[ProcessManager](../../packages/services/src/zcode-agent/zcodeAgentProcessManager.ts)、[ConnectionScope](../../packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts)。

## 5. 项目、任务与持久化

- `TaskIndexRepo` 等仓库共享 tasks-index；写路径按 workspaceKey 串行，标量列覆盖旧 JSON，防止其他 Host 写回过期整体。
- `project-storage` 与 shared sqlite-migrations 负责启动、备份、checksum、迁移和恢复；Source Server 有独立 migration scope。
- 虚拟项目只保存项目/roots/任务关联，不改变 workspacePath 的物理含义；共享 CLI 的进程分配读取这些关联。
- ControllerProjection 合并本地/远程列表事实；Source 离线保留最后可信快照并标 offline，不能回落到本地同路径。

[任务迁移](../../packages/services/src/session/tasksDatabase/migrations.ts)、[项目契约](../../packages/services/src/project/contract.ts)、[共享任务库规则](../../docs/agents/runtime-boundaries.md)。

## 6. 设置、凭据与数据同步

- 设置读取先等待在途写，写入经过 update queue、write generation 和 atomic rename；广播只包含允许的字段。
- 凭据文件锁覆盖完整 read-modify-write；系统安全存储和显式 credentials 分配通过独立边界接入。
- 数据同步服务提供分类服务形状、本机设备同步状态和 Provider Provisioning lane；UI 不直接拼远端 API。
- Source/Profile 与凭据 key 分离，线路变化不自动改变 Source identity。

[paths.ts](../../packages/services/src/paths.ts)、[settingService.ts](../../packages/services/src/setting/settingService.ts)、[credentialService.ts](../../packages/services/src/credential/credentialService.ts)。

## 7. 扩展、MCP Apps 与 Gen UI

`extensions-service` 是扩展访问 App 的唯一能力网关，包含：

1. 调现有服务：设置、模型、会话写、项目等；
2. 数据泵：context 组成、生成速率、会话列表与正文，大内容按 revision 拉取；
3. Renderer 报告与执行：workbench、env、打开视图。

它还负责静态声明、授权 grants、审计、扩展视图沙箱注册和清单变更后的刷新。[windowHostExtensions.ts](../../packages/services/src/extensions/windowHostExtensions.ts)

`plugin-ui-bridge` 与 `gen-ui` 分别服务 MCP Apps 和 Agent 生成页面；它们的 API、存储和权限不互通。UI Plugin 业务数据归插件服务，Gen UI 输出与 widget state 归 Host。

## 8. 存储与日志

`storage` 采用 domain/app/adapters 分层：纯函数分类与清理计划、扫描 job 编排、文件系统 adapter；IStorageService 由 Desktop Main 持有，不是普通 Host RPC。[contract.ts](../../packages/services/src/storage/contract.ts)

Agent/session/runtime 日志统一使用[createServiceLogger](../../packages/services/src/logger/serviceLogger.ts)，携带 scope 与 traceId；debug 处理高频帧，生产生命周期使用 info，避免把流式内容写入生产日志。
