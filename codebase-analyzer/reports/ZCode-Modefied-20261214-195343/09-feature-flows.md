# 09 · 功能专题：真实入口、数据面、控制面与副作用

## 0. 本卷如何补足前序报告

本卷把用户可达功能按“入口 → 参数/身份 → 状态所有者 → 执行与外部副作用 → 持久化 → 回传 → 失败恢复”串起来。字段全集见 [07-protocol-specification.md](07-protocol-specification.md)，手机/Source Server 见 [08-remote-devices.md](08-remote-devices.md)，普通 turn 与 `/workflow` 的逐函数链见 [02-operation-principles.md](02-operation-principles.md)、[03-workflow.md](03-workflow.md)、[06-control-flows.md](06-control-flows.md)。

本卷使用“已实现并接线”“schema/类型存在”“明确不可用”三种不同描述。函数所在路径不自动表示该函数已被生产入口调用，方法词表也不等于 CLI 入站 dispatch 白名单。

### 0.1 全部用户交互的总分派

```mermaid
flowchart TD
  U["用户输入/点击/快捷键/深链"] --> K{"输入形态"}
  K -->|普通文本、附件、引用| V["V4 sendText/createSession/edit/retry"]
  K -->|内建 slash| B["CommandCenter 或 bootstrap 内建展开"]
  K -->|用户/插件 Markdown 命令| C["custom command discover → load → 正文展开"]
  K -->|@ Skill/Plugin/MCP| M["reference catalog / mentionItems → 模型上下文或输入正文"]
  K -->|设置、文件、终端、分享| S["typed service hook → scoped Host/Main"]
  K -->|插件命令/扩展命令| E["plugin runtime 或 Extension Host capability"]
  K -->|手机操作| R["Relay app payload → shared Host → 同一 V4/Core"]
  B --> V
  C --> V
  M --> V
  E --> A["封闭 appControl 或 capability call"]
  V --> Q["CLI admission → Core model/tool loop"]
  A --> H["Host/App service"]
  S --> H
  Q --> P["event store + V4 projection + tool result"]
  H --> P
```

普通文本的完整 turn、权限和模型失败路径见 `apps/zcode-cli/packages/core/src/runtime/methods/prompt-admission.ts:21-142`、`apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts:68-284`。自定义命令的发现和读取见 `apps/zcode-cli/packages/adapters/src/commands/index.ts:41-130`；插件命令与技能见 `apps/zcode-cli/packages/adapters/src/plugins/index.ts:185-303`、`apps/zcode-cli/packages/adapters/src/skills/index.ts:47-112`。

## 1. Service Channel 与平台边界的完整词汇索引

### 1.1 服务 Channel 名

`RemoteServiceAccess` 通过 `channelName` 建服务代理；具体可用性仍由 attachment scope 决定。`packages/client/src/remoteServiceAccess.ts:72-171`

| 领域                | 当前 `ServiceChannels` 的 key → wire value                                                                                                                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 文件与系统          | File→`file`；MediaPreview→`media-preview`；System→`system`；FileWatcher→`file-watcher`                                                                                                                                                                                                                          |
| 终端与 Git          | Terminal→`terminal`；Git→`git`；GitCheckpoint→`git-checkpoint`；ManagedWorktrees→`managed-worktrees`；ManagedWorktreeInventory→`managed-worktree-inventory`                                                                                                                                                     |
| 设置与身份          | Setting→`setting`；Credential→`credential`；Broadcast→`broadcast`；OAuth→`oauth`；OnboardingRecord→`onboarding-record`                                                                                                                                                                                          |
| 会话与任务          | ZCodeTask→`zcode-task`；ZCodeAgent→`zcode-agent`；ZCodeSession→`zcode-session`；WindowController→`window-controller`；TaskGroups→`task-groups`                                                                                                                                                                  |
| 项目与远程          | Project→`project`；RemoteProjects→`remote-projects`；WindowProject→`window-project`；WindowRemoteProjects→`window-remote-projects`；WindowProjectChanges→`window-project-changes`；SourceServerWorkspace→`source-server-workspace`；SourceServerManagement→`source-server-management`                           |
| Provider 与账号能力 | ProviderSettings→`provider-settings`；ModelSelection→`model-selection`；ProviderProvisioningTarget→`provider-provisioning-target`；ProviderProvisioningStatus→`provider-provisioning-status`；DeviceSyncState→`device-sync-state`；CodingPlanSubscription→`coding-plan-subscription`                            |
| 扩展                | Extensions→`extensions`；ExtensionViews→`extension-views`；ExtensionGrants→`extension-grants`                                                                                                                                                                                                                   |
| 内容/客户端配置     | ClientConfig→`client-config`；ClientScenes→`client-scenes`；CloudContent→`cloud-content`；MarketingTouch→`marketing-touch`；HighspeedCard→`highspeed-card`                                                                                                                                                      |
| Agent 能力          | Skills→`skills`；SkillSync→`skill-sync`；McpSync→`mcp-sync`；PluginSync→`plugin-sync`；UserConfigSync→`user-config-sync`；Plugins→`plugins`；PluginManagement→`plugin-management`；Subagents→`subagents`；Commands→`commands`；Hooks→`hooks`；Memory→`memory`；OutputStyle→`output-style`                       |
| 插件 UI             | PluginUiBridge→`plugin-ui-bridge`；PluginUiSampling→`plugin-ui-sampling`；PluginUiAppTools→`plugin-ui-app-tools`                                                                                                                                                                                                |
| 其他业务            | CuaPermission→`cua-permission`；CuaPipSession→`cua-pip-session`；ConversationShare→`conversation-share`；UsageStats→`usage-stats`；VoiceInput→`voice-input`；Bots→`bots`；Feedback→`feedback`；PromptAttachmentTransfer→`prompt-attachment-transfer`；OffPeakTask→`off-peak-task`；SettingsSync→`settings-sync` |

逐字来源：`packages/shared/src/channels.ts:108-224`。`CuaPermission/CuaPipSession` 等名字存在不推翻 §12.3 的当前 CUA 占位状态。

### 1.2 原生 IPC 与 Host 控制消息

- Main↔Preload/Renderer 的 scoped port 元数据使用 `zcode:scoped-service-port`、ready 和 released 内部频道；附件不是只靠一个裸 MessagePort 就获得任意服务。`packages/shared/src/channels.ts:672-689`、`packages/shared/src/validation.ts:770-804`
- Host 控制包括 InitLocal、ConnectRemoteWorkspace、BindRemoteWorkspaceContext、AttachServicePort/DetachServicePort、SetTerminalOwner、CronRun、OffPeakRun、BrowserExecuteResult、ProviderProvisioningExecute、resource/network control 等。`packages/shared/src/channels.ts:701-774`
- Host→Main 回传包括远程连接状态、进程生命周期、资源样本、跨窗口广播、task lease/owner command、Browser 结果与 Provider Provisioning lane。`packages/shared/src/channels.ts:777-861`
- `/ws/host` 的能力头是 `x-zcode-rpc-host-capability`；旧 `x-zcode-rpc-client-mode` 已不用于 `/ws` 选择身份。`packages/shared/src/channels.ts:691-694`

## 2. 登录、Provider 与模型执行材料

### 2.1 OAuth 发起与回调

OAuthService 位于 Host，持有当前 pending flow、OAuth generation、session mutation queue 和凭据 repo。`packages/services/src/oauth/oauthService.ts:119-181`

```mermaid
sequenceDiagram
  participant U as User/Renderer
  participant O as Host OAuthService
  participant B as Authorization website
  participant C as Credential repo
  U->>O: startOAuth(provider)
  O->>O: increment generation; clear old pending; snapshot credential store
  alt polling-capable provider
    O->>B: POST /api/v1/oauth/cli/init(provider)
    B-->>O: flow_id/authorize_url/expires_at/poll_interval_sec/server_time
    O->>O: validate HTTPS/state/lifetime; start bounded polling
  else callback provider
    O->>O: random state + pending expiry
    O-->>U: authorizeUrl/state
    U->>B: authorize
    B-->>O: callback(state,code/authCode)
  end
  O->>O: verify state + generation + callback phase
  O->>C: conditional commit expected snapshot + tokenSet + profile
  C-->>O: committed only if still current
  O-->>U: signed-in session event
```

Polling 的过期寿命优先由同一服务端响应的 `expires_at - server_time` 计算；授权地址必须为 HTTPS，poll interval 至少 1 秒且小于剩余寿命。`packages/services/src/oauth/oauthService.ts:734-875`

普通回调 state 必须等于 pending；纯归因回调只推进 phase，不提前消费授权码；Polling 已成功后的回调只补归因。`packages/services/src/oauth/oauthService.ts:1020-1150`。会话写入使用期望快照与 generation，旧登录不能覆盖新登录。`packages/services/src/oauth/oauthService.ts:508-528`

### 2.2 缓存恢复与登出

- 启动读取 active provider、缓存 profile 和 token；JWT 过期时清理仍以同一 provider/profile/JWT/恢复快照为条件，避免删除另一个刚完成的登录。`packages/services/src/oauth/oauthService.ts:274-391`、`packages/services/src/oauth/oauthService.ts:394-440`
- 手动登出先在串行队列清认证事实并发 signed-out，再清理派生 Provider/远控；派生清理失败不能把 UI 留在伪登录态。`packages/services/src/oauth/oauthService.ts:1254-1368`
- 凭据解密失败按强制登出处理，并只清 OAuth 命名空间及对应派生配置。`packages/services/src/oauth/oauthService.ts:173-181`

### 2.3 Provider Registry 与模型选择

ProviderRuntime 组合 ConfigRuntime、Account source、ProviderRegistryService、ProviderSettingsFacade 与 ModelSelection facade；start 共用 Promise，失败后允许重试，dispose 停止全部所属源。`packages/services/src/model-provider/providerRuntime.ts:65-140`

配置来源分为 Built-in、Account overlay 和 Personal 配置；普通 API Provider 可独立运行，账号能力不足时 Account 配置以 `entitled=false` overlay fail-closed。Built-in revision 改变会触发 Account 对齐刷新。`packages/services/src/model-provider/providerRuntime.ts:49-99`、`packages/services/src/model-provider/providerConfigRuntime.ts:26-83`

Provider 设置变更包括 Personal Provider/模型创建、overlay、排序、启停、草稿保存与删除；刷新时 Built-in 远端失败可以保留本地配置，Account 刷新失败仍上抛。`packages/services/src/model-provider/providerRuntime.ts:143-201`

设置页“测试连接”只把已落盘且进入 Registry 的 providerId/modelId 交给目标 Environment 的正式模型链，鉴权、headers、推理映射和流读取仍由正式执行链完成。`packages/services/src/model-provider/providerSettingsConnectivity.ts:17-42`

```mermaid
flowchart LR
  S["Provider settings write"] --> R["Config file / Registry revision"]
  A["Account session + entitlement"] --> R
  R --> M["Effective model selection"]
  M --> V["V4 switchModelConfig / createSession config"]
  V --> E["CLI ModelFactory"]
  E --> H{"需动态账号材料?"}
  H -->|yes| I["interaction/requestProviderRuntimeHeaders"]
  I --> P["Host 按当前账号和 revision 解析"]
  P --> E
  H -->|no| N["使用 Registry 已装配材料"]
  E --> X["Provider request / stream / usage"]
```

V4 的 `modelExecution` 必须依附本次 `modelSelection`；该约束阻止脱离本次模型单独投递执行材料。`packages/shared/src/zcode-protocol-v4/command.ts:73-85`

## 3. 工作区、会话与受管 Worktree

### 3.1 身份与执行路径

业务隔离键优先取非空 workspaceIdentity，否则 workspacePath；远程任务地址还携带 remoteSessionId，且 schema 要求 remoteSessionId 出现时必须有 workspaceIdentity。`packages/shared/src/zcode-protocol-v4/controller.ts:17-35`

会话创建/恢复、只读历史、关闭、runtime lifecycle 的字段和状态见 [07-protocol-specification.md](07-protocol-specification.md) §9.1。Renderer 草稿/展示状态不成为第二份会话事实。

### 3.2 Worktree 创建控制链

GitWorktreeRepo 只负责真实 Git 与目录；Host 的 managed-worktree service 负责项目、任务、会话命令和终端占用。`packages/services/src/git/managed-worktree/contract.ts:18-50`、`packages/services/src/managed-worktree-tasks/service.ts:1-5`

```mermaid
flowchart TD
  U["新建任务 / fork 到 worktree"] --> C["Host 按 commandId 同步登记创建记录"]
  C --> P["校验 project/primary root/parent cwd + Agent worktreeCwd"]
  P --> G["resolve commit；可选 carryChanges 快照"]
  G --> B["原子占用随机 bucket"]
  B --> A["git worktree add --detach"]
  A --> F["应用 staged/unstaged/untracked；复制 .worktreeinclude 文件"]
  F --> S["预分配 sessionId；发送 createSession 或 forkAssistant"]
  S --> Q{"ACK/对账结果"}
  Q -->|accepted/duplicate| D["settleStarted → 打开真实会话"]
  Q -->|unknown| X["commands/query；确认已执行则打开，未执行才换新 commandId"]
  Q -->|失败| R["保留创建记录与输出；重试/主目录继续/放弃"]
```

Host 在第一次 await 前按 commandId 去重；创建记录是唯一进度源。`packages/services/src/managed-worktree-tasks/service.ts:50-83`、`packages/services/src/managed-worktree-tasks/service.ts:496-615`

Repo 侧创建包括：commit 起点验证、unborn HEAD 的 CAS 初始化、checkout 前改动快照、随机 bucket、detached add、补丁/文件应用和失败回滚。`packages/services/src/git/managed-worktree/gitWorktreeRepo.ts:494-652`

- `git worktree add` 预算 10 分钟，remove 预算 5 分钟；复制不跟随源符号链接，目标父路径遇符号链接拒绝。
- 普通删除拒绝 dirty worktree；force 只由 Host 在用户确认和占用检查后传入。
- 无法确认 Git/目录状态时，不把 unknown 当成可安全删除。

证据：`packages/services/src/git/managed-worktree/gitWorktreeRepo.ts:59-84`、`packages/services/src/git/managed-worktree/gitWorktreeRepo.ts:177-219`、`packages/services/src/git/managed-worktree/gitWorktreeRepo.ts:703-750`。

Worktree 创建/删除还进入 Source 运行任务活动，设备停止、重启或更新前的确认必须能看到这些操作。`packages/zcode-server-cli/src/server-core/core.ts:84-108`

## 4. 插件、命令、技能与扩展宿主

### 4.1 插件发现与启用

插件来源包括项目目录、官方根/缓存和已安装缓存。每次发现观察配置与安装记录，材料发生变化时有界重建；同一插件 id 只接纳一项。`apps/zcode-cli/packages/adapters/src/plugins/index.ts:158-180`、`apps/zcode-cli/packages/adapters/src/plugins/index.ts:306-359`

待信任的项目目录插件强制停用，不加载 Hook、MCP、技能、命令或 Agent；启用后才把解析成功的组件原子合入本次结果，单插件失败不会留下半套组件。`apps/zcode-cli/packages/adapters/src/plugins/index.ts:224-293`

当前实现的通用 `canRunPluginHooks()` 返回 true，即第三方市场插件 Hook 也允许执行；项目目录插件另有 workspace trust 门槛。不能用“所有第三方插件都默认禁止 Hook”描述当前源码。`apps/zcode-cli/packages/adapters/src/plugins/index.ts:234-264`、`apps/zcode-cli/packages/adapters/src/plugins/index.ts:456-460`

插件管理 UI 的 overview/install/uninstall/configure/trust 等方法经 Host/CLI 专用处理器，安装等操作有 operationId/AbortController；字段见 [07-protocol-specification.md](07-protocol-specification.md) §9.5。

### 4.2 自定义命令与技能

自定义命令为 Markdown，默认单文件读取上限 100,000 bytes，名称由根相对路径映射为小写 `a:b` 形式；重名项保留先选中项并发诊断，frontmatter 只识别约定字段。`apps/zcode-cli/packages/adapters/src/commands/index.ts:21-39`、`apps/zcode-cli/packages/adapters/src/commands/index.ts:48-130`、`apps/zcode-cli/packages/adapters/src/commands/index.ts:172-224`

技能发现按 root priority 处理，但以路径为安装项身份，不能只按同名 skill 去重；`loadSkill` 未命中时先 flush watcher，再读一次，避免去抖窗口误报。插件技能读正文前重新跑该根扫描规则，拒绝快照后被替换为外部链接的文件。`apps/zcode-cli/packages/adapters/src/skills/index.ts:57-112`、`apps/zcode-cli/packages/adapters/src/skills/catalog.ts:119-165`

已有会话的插件/技能引用目录按 session 冻结；缺 sessionId 才读取 workspace 当前目录，未知 session 不回退到最新目录。`packages/shared/src/zcode-protocol/index.ts:3242-3333`

### 4.3 Extension Host 与普通插件的区别

普通插件发现提供命令、技能、Hook 和 MCP；Extension Host 则在本机独立扩展进程执行长期扩展代码。扩展的 `process.exit` 被拦截为错误，未捕获异常按 pluginId 归因记录，不直接终止整个宿主。`packages/desktop/src/extension-host/runtime.ts:7-25`、`packages/desktop/src/extension-host/runtime.ts:72-120`

CapabilityClient 对每个能力先查声明并校验 input，再调用 Window Host；无连接时回 host-unavailable。能力订阅按 `[pluginId,capabilityId,input]` 聚合 listener，断线保留监听并重订；显式 error 会终结该订阅且不自动重订。`packages/desktop/src/extension-host/capabilityClient.ts:11-63`、`packages/desktop/src/extension-host/capabilityClient.ts:65-182`

App Control 只向受控工具暴露 12 个封闭意图，不能把扩展能力调用变成任意 service/method。`packages/shared/src/app-control/contract.ts:27-88`

## 5. MCP 与插件 UI

### 5.1 配置、信任与 OAuth

MCP 配置来自 CLI 配置、插件和 Host 显式传入的 runtime MCP 列表；项目声明按 declaration digest 做信任审核。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/mcp.ts:35-103`

```mermaid
flowchart TD
  C["mcp/list(workspace,servers?,mode)"] --> M{"mode"}
  M -->|status| S["读当前 workspace lease/cached status；不接管 OAuth owner"]
  M -->|connect| T["取得 workspace-scoped trust guard"]
  T --> R["省略未信任项目 server；revalidate 连接配置"]
  R --> O{"出现 OAuth authorizationUrl?"}
  O -->|是| W["先回 pending status；连接留后台继续"]
  O -->|否| D["等待 connect 并读最终 status"]
  S --> P["合并 disabled/untrusted/trust review；严格结果校验"]
  W --> P
  D --> P
```

`mode=status` 与显式 connect 分离；workspace 切换先 abort 旧 gate，清理旧连接时若已切换不得断开新 owner。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/mcp.ts:130-195`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/mcp.ts:252-289`

MCP server 配置支持 stdio command/args/env/cwd，或 HTTP/SSE url/headers/OAuth；状态包括 connecting/connected/disabled/disconnected/failed/untrusted，失败有稳定 failureKind。`packages/shared/src/zcode-protocol/index.ts:779-937`

### 5.2 MCP App 实例、资源与页面工具

所有 UI 调用先校 instance、session、serverName 归属；server 必须在该 session 的 MCP server 表中，pluginId 不单独构成授权。每次操作前后都重新验证实例，并把实例 cancel signal 与调用方 signal 合并。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/mcp-ui/sessionAccess.ts:5-76`

页面只能调用 visibility 包含 app 的工具；callId 与 instance token/session 组成幂等/取消身份，取消必须能找到另一个 handler 实例登记的 AbortController。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/mcp-ui/handlers.ts:32-52`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/mcp-ui/handlers.ts:79-161`

UI 读资源限制总大小 8 MiB并执行 MIME 白名单；blob 缺 MIME 拒绝，超限不返回半截内容，结果去掉 `_meta`。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/mcp-ui/handlers.ts:245-319`

资源订阅必须匹配 instance token 与 generation；实例终结时清理调用账本。App-Provided Tools 的调用经 V4 live-only delta 投递给唯一实例，结果再由 `mcp/uiResolveAppToolCall` 回传。`packages/shared/src/zcode-protocol-v4/delta.ts:128-161`

## 6. Browser Use：发现、执行、取消与生命周期

```mermaid
sequenceDiagram
  participant T as Agent Browser tool
  participant B as CLI protocol browser broker
  participant S as Host agent service
  participant M as Main browser executor
  participant G as IAB/extension/CDP backend
  T->>B: browsers.list / execute
  B->>B: require session + derive trusted workspace/client route
  B->>S: interaction/browserList or browserExecute
  S->>M: browserId+generation+scope+command
  M->>G: execute with request correlation
  G-->>M: state/snapshot/image/value/error
  M-->>S: BrowserCommandResult
  S-->>B: validated result
  B-->>T: tool result / model image payload
  T->>B: abort or turnEnded/closeSession
  B->>M: cancelRequest / turnEnded / releaseScope / closeSession
```

CLI broker 按 browser id+generation+workspace identity+remote session+clientMode 记忆连接，避免手机/桌面/远端相互覆盖。子会话先登记父子关系，再决定 tab 是子会话自有还是复用父会话。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/browser-control-broker.ts:70-140`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/browser-control-broker.ts:325-367`

Host 只中继，不把 Browser 命令写成普通 session event；没有 executor 时返回 backend_unavailable。`packages/services/src/zcode-agent/zcodeAgentService.ts:3487-3550`

Main bridge 默认子命令预算 30 秒；重复 requestId 在发送前回 duplicate_request_id；超时时发送 cancelRequest，可能有副作用的命令标 `sideEffect=uncertain`。`packages/desktop/src/host/browserControlMainBridge.ts:56-99`、`packages/desktop/src/host/browserControlMainBridge.ts:193-332`

录制完成且带工作区 outputPath 时，Host 把 Main 临时产物物化到目标 workspace/remote runtime；未指定输出路径时删除临时 artifact 引用。`packages/desktop/src/host/browserControlMainBridge.ts:335-397`

轮尾和会话关闭遍历已知连接；scope 释放必须由 owner 确认，旧关闭回调不能删除后来登记的新资源。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/browser-control-broker.ts:143-198`

## 7. Office、PDF 与预装工具

### 7.1 Office 的实际组成

`@zcode/office-runtime` 是 documents/spreadsheets/presentations/pdf 四个内建插件共用的查看器和 MCP runtime；每个插件在自己的 package.json `office` 字段选择 DocKind。构建必须产出 `dist/server.mjs`、`dist/ui/assets.json`、`dist/ui/panel.html`。`apps/zcode-cli/packages/office-runtime/package.json:1-17`、`apps/zcode-cli/packages/office-runtime/contract.ts:1-30`

```mermaid
flowchart LR
  F["Workspace docx/xlsx/pptx/pdf"] --> W["Workspace file adapter"]
  W --> P["format parser + document owner"]
  P --> M["Plugin stdio MCP server"]
  M --> H["Host MCP/App protocol"]
  H --> U["panel.html + shared viewer"]
  U -->|"get_view / selection / current revision"| M
  M -->|"open/read/search/show_in_viewer"| P
```

server 入口从 `ZCODE_WORKSPACE_ROOT` 或 cwd 建立 workspace adapter，按 kind 选择 parser，并通过 StdioServerTransport 连接 MCP。`apps/zcode-cli/packages/office-runtime/src/adapters/main.ts:10-53`

模型工具包括 open_document、read_document、search_document、show_in_viewer、get_view；面板工具包括 list_documents、load_document、check_document 等。工具以 `_meta.root_session_id` 或 `_meta.session_id` 划分查看器状态；错误统一转成 `isError:true` 和结构化 code/message。`apps/zcode-cli/packages/office-runtime/src/adapters/server.ts:95-171`、`apps/zcode-cli/packages/office-runtime/src/adapters/server.ts:181-347`

用户主动选择的导入文件走 begin_file_import→write_file_import→finish_file_import/cancel_file_import；write 使用 UUID、预期 offset 和 Base64 chunk，不是任意路径写入接口。`apps/zcode-cli/packages/office-runtime/src/adapters/server.ts:349-413`

### 7.2 Read PDF 的两条模型数据路径

```mermaid
flowchart TD
  R["Read(file_path,pages?)"] --> S["stat + file type + model input capability"]
  S --> P{"pages 是否提供?"}
  P -->|否| N["校验大小/页数/%PDF-；读取完整 PDF"]
  N --> O["application/pdf data URL + source metadata"]
  P -->|是| G["解析有界页码范围"]
  G --> E["PdfDocumentPort.renderPages"]
  E --> I["ImageProcessorPort 压缩/缩放/计量"]
  I --> A["按 pageNumber 排序；逐页 image data URL"]
```

无 pages 走原生 PDF，有 pages 走渲染图片；页范围单请求最多 20 页，渲染/图片 port 缺失明确报配置错误，取消保持工具取消语义。`apps/zcode-cli/packages/core/src/tool/handlers/read-pdf.ts:89-175`、`apps/zcode-cli/packages/core/src/tool/handlers/read-pdf.ts:177-294`

### 7.3 预装工具的下载、发布与 PATH 入口

PreinstalledToolsCoordinator 只持有设置、各工具 owner 和串行准备队列；安装事实在各 owner 的安装记录中。`packages/desktop/src/preinstalled-tools/coordinator.ts:25-69`

```mermaid
flowchart TD
  P["prepare(toolId)"] --> Q["全局串行 preparation queue"]
  Q --> D["校验平台/空间并下载 archive"]
  D --> E["私有 staging 解包、校验、路径重写"]
  E --> M["移动到版本目录"]
  M --> C["经私有入口执行 runtimeChecks"]
  C --> A["原子发布 installation.json"]
  A --> B["按安装记录同步共享 bin 入口"]
  B --> S["status=ready + publish snapshot"]
  Q -->|失败/取消| X["清本次 staging；未发布版本按占用安全回收"]
```

原子记录发布前响应取消；进入 publishing 后先结算已准入记录，不再中途撤销。`packages/desktop/src/preinstalled-tools/installation.ts:453-599`

入口只从已保存安装记录派生，Agent 开关先落设置再同步入口；清单未知时不按空 catalog 删除工具。`packages/desktop/src/preinstalled-tools/installation.ts:174-219`、`packages/desktop/src/preinstalled-tools/coordinator.ts:79-180`

## 8. Goal、Workflow、后台任务与通知

普通 goal 的 set/pause/resume、compact、fork/edit/retry 以及 39 种 V4 命令见 [07-protocol-specification.md](07-protocol-specification.md) §7。`/workflow` 的模型提示词展开、CreateWorkflow、编译/因果分析、审批、journal、恢复和修订见 [02-operation-principles.md](02-operation-principles.md) §6 与 [03-workflow.md](03-workflow.md) §5。

工作流观察面分离：

- conversation snapshot 的 `workflowRuns` 提供当前摘要；
- `workflowRunEvents` 按 journal sequence 读事件；
- `workflowRunArtifacts/ArtifactData/ArtifactRead` 读用户产物；
- `workflowRunWorkspace/NodeResult` 读 world-read/world-run transcript；
- amendWorkflowRunSettings 通过 supersede 产生新 run，而不是直接改写历史正文。

证据：`packages/shared/src/zcode-protocol-v4/transport.ts:655-782`、`packages/shared/src/zcode-protocol-v4/workflow-artifacts.ts:181-337`、`packages/shared/src/zcode-protocol-v4/workflow-workspace.ts:88-144`、`packages/shared/src/zcode-protocol-v4/workflow-run-settings-command.ts:10-62`。

后台 Bash/subagent/workflow 的取消按 workId/executionId 等稳定身份；迟到 stop 可带 expectedForegroundExecutionId，防止误停下一轮。`packages/shared/src/zcode-protocol-v4/command.ts:211-220`

## 9. Automation 与 Off-Peak

### 9.1 真实调用方向

`automation/*`、`offPeak/create/list` 出现在旧协议方法词表中，但在当前 `ZCodeProtocolAgentServer.dispatchRequest` 没有同名的 Host→CLI 入站 case；它们的实际路径是 **CLI 工具 → Host `zcodeAgentService` 反向请求 → AutomationService/OffPeakTaskService**。`packages/services/src/zcode-agent/zcodeAgentService.ts:3553-3758`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:657-1043`

Host 用当前会话的 workspace 注入归属，不信任工具自报的另一 workspace；创建后给目标任务写 cronAutomationId 展示标记。`packages/services/src/zcode-agent/zcodeAgentService.ts:3563-3602`

### 9.2 Automation 从创建到派发

```mermaid
sequenceDiagram
  participant T as CronCreate tool
  participant H as Host AutomationService
  participant R as AutomationRepo/tasks-index
  participant S as Scheduler process
  participant L as Local Host/Core
  T->>H: automation/create(prompt,schedule,targetTaskId?)
  H->>H: validate + real-clock anchor + nextRunAt
  H->>R: persist automation + computed schedule
  S->>R: claim due run
  S->>L: CronRun(automationId,runId,prompt,workspace,target)
  L->>L: create/resume session; ordinary command admission
  L-->>S: CronRunResult(ok,error,failureKind)
  S->>R: settle run / retry policy
```

相对延迟由 Host 的真实 `Date.now()` 建立锚点，不信任模型换算的绝对 cron；intervalUnit+interval 归一为权威 scheduleRule，cronExpr 只保留兼容展示。`packages/services/src/session/automationService.ts:79-175`

更新会重新计算 cron/规则/endAt/maxRuns 的生命周期；有限任务的完成数按 scheduled run，而不是把手动 run 也计入上限。`packages/services/src/session/automationService.ts:199-369`

Main 拉起独立 scheduler utility process；无可用本地 Host、窗口退出等情况回 transient，不让 scheduler 把任务误结成功。`packages/desktop/src/main/desktopCronScheduler.ts:61-199`

### 9.3 Off-Peak 创建、换票与取消

```mermaid
flowchart TD
  C["OffPeakCreate"] --> V["Host 校验灰度/套餐/模型白名单/会话绑定"]
  V --> T["服务端 takeTicket(offPeakTaskId)"]
  T -->|失败| F["稳定分类：client_validation/ticket_request 等；不落库"]
  T -->|成功| P["repo.create(ticket identity + model + workspace)"]
  P --> S["scheduler 等待 schedulable；必要时唤醒"]
  S --> E["目标 Agent 创建/恢复执行"]
  E --> X["终态 settle ticket；失败在同步轮捎带补报"]
  E -->|ticket expired| N["停止当前执行并等待用户显式 Continue"]
  N --> U["Continue 查询旧票；失效才重新取号"]
```

创建是“取号成功才落库”；会话已有未终态绑定任务先拒绝，数据库唯一约束再处理并发。`packages/services/src/session/offPeakTaskService.ts:209-326`

取消先落终态再停止 loop，使迟到回写不能覆盖 cancelled；暂停只停本地派发，服务端票仍排队。Continue 遇到状态查询失败按票仍有效处理，不消耗新额度；明确 expired/not_found 才重取。`packages/services/src/session/offPeakTaskService.ts:328-414`

运行期 ticket 更新通过 `v4/conversation/offPeakControl` 的 replace_ticket/cancel，要求 sessionId+executionId，replace 还要求 renewalId/ticketId/requestAuth；只处理驻留 runtime，不借换票恢复冷会话。`packages/shared/src/off-peak-execution.ts:39-64`、`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/server.ts:719-725`

## 10. 分享发布、导入与管理

### 10.1 发布链

分享选择为 all、productTurnIds 或 rowAnchors；发布输入必须带 clientRequestId 和明确 disclosureAcceptedAt。`packages/services/src/conversation-share/conversationShare.ts:25-52`

```mermaid
sequenceDiagram
  participant U as Desktop user
  participant S as ConversationShareService
  participant A as Agent V4 read surface
  participant P as Share HTTP service
  U->>S: preflight(selection) / publish(disclosure confirmation)
  S->>P: capabilities + TTL + allowed artifact types
  S->>A: all rows + file changes + attachment stat/read
  A-->>S: authorized bounded data
  S->>S: sanitize unsupported structures + public projection + artifact hashes
  S->>P: createPreparation(client_request_id,payload_sha256,manifest)
  alt already confirmed
    P-->>S: share record
  else upload needed
    S->>P: upload each artifact
    P-->>S: ACK(id,size,sha256 must match)
    S->>P: confirm public projection until ready
    P-->>S: share record
  end
  S-->>U: progress + shareUrl
```

公开投影不是本地 rows 的直接转发：先移除/降级不支持结构，再生成独立公开 ID、产物 manifest、字节快照和 payload SHA-256。`packages/services/src/conversation-share/conversationShareService.ts:2456-2703`

上传回包的 artifact id、size 和 SHA-256 必须与 manifest 相同；然后 confirm 并返回链接。`packages/services/src/conversation-share/conversationShareService.ts:2731-2791`

预检/发布 issue 跨 RPC 前会按白名单脱敏，路径/URL 和长文本字段被移除；最多保留 5 条并记录省略数。`packages/services/src/conversation-share/conversationShare.ts:249-351`

### 10.2 导入链与提交点

- 先获取 continuation 并校验服务端摘要；导入正文保存 rawRows，避免旧客户端的 Zod 剥离改变 hash 或永久抹掉未知字段。
- 产物逐个检查允许类型、真实大小、SHA-256 和格式魔数，再进入本次 staging；文件名做安全化与去重。
- 目标为 remote 或没有明确本地目标时回退到 conversation workspace，不把远端路径当本机路径写。
- 成功 createSession 后立即解除 importRoot 的删除武装，后续 marker/进度失败不能删除会话正在引用的文件。

证据：`packages/services/src/conversation-share/conversationShareService.ts:1849-2049`、`packages/services/src/conversation-share/conversationShareService.ts:2148-2268`。

导入会话以 `importedHistory.source=sharedContext` 保存 title、Markdown、share/context provenance、摘要和产物相对路径；只读公开 rows 另存 `shared-conversation.json`，离线展示不回源。`packages/services/src/conversation-share/conversationShareService.ts:2174-2234`、`packages/services/src/conversation-share/conversationShareService.ts:2271-2329`

手机 replay attachment 的 preflight/publish/import/continuation 和桌面管理写入都明确拒绝；只保留预览等明确开放项。`packages/services/src/conversation-share/conversationShareConnectionScope.ts:142-163`

## 11. 设置、凭据、同步与记忆

### 11.1 设置与跨窗口广播

设置文件由 Host 的 SettingService 读取；写入采用进程内 FIFO + 跨进程文件锁 + 锁内重新读取/合并 + 原子 rename，避免旧写覆盖新选择。`get()` 会等待已排队写入，防止新会话读取旧开关。`packages/services/src/setting/settingService.ts:216-263`、`packages/services/src/setting/settingService.ts:328-358`、`packages/services/src/setting/settingService.ts:429-450`

数据目录迁移先验证目标、复制数据并在提交指针前登记对应凭据密钥；确认对话框不持有设置写锁或 SQLite 锁。`packages/services/src/setting/settingService.ts:360-426`

广播先 schema 校验，再通知本窗口并经 Main 转发其他窗口；跨窗口 claim 使用 reservation/commit/release 和 token，超时后的迟到 acquired 会主动释放。`packages/services/src/broadcast/broadcastService.ts:56-149`、`packages/services/src/broadcast/broadcastService.ts:152-249`

### 11.2 凭据读写与损坏恢复

凭据经 ICredentialService RPC 到 Host；实际存储使用系统 cipher、异步文件 IO、读取/变更锁和原子写入。`packages/services/src/credential/credential.ts:11-25`、`packages/services/src/credential/credentialService.ts:141-168`

- 损坏 JSON/schema 不会被当成空 store 覆盖；先保留备份并报错。
- 批量更新在锁内比较 expected 明文和当前值，再一次性写入。
- 用户确认恢复时必须提交当前损坏文件的 SHA-256；已变化只回 changed。
- inspect/recover 只在本机 Desktop 明确放行；远程、Web、手机即使能取得普通 load/save/delete，也没有恢复权限。

证据：`packages/services/src/credential/credentialService.ts:70-95`、`packages/services/src/credential/credentialService.ts:187-225`、`packages/services/src/credential/credentialService.ts:301-345`、`packages/services/src/credential/credential.ts:27-49`。

Provider Provisioning target 是 Host-only，不进入普通 IServiceAccessor；Source `/ws` 与手机 replayable 获取到的是拒绝 stub，不能借频道名向远端 Environment 写入账号凭据。`packages/services/src/model-provider/providerProvisioning.ts:5-13`、`packages/zcode-server-cli/src/server-core/http.ts:177-210`

### 11.3 Memory 与管理接口

IMemoryService 提供指定 workspace/agent 的 memory 读取、配置保存、清除、用户目录，以及当前本地 profile 的 Project Memory 列表和文件读取；文件 path 必须经过 MemoryService 的根目录约束。`packages/services/src/memory/memory.ts:10-71`

Memory 开关在 runtime 偏好中由 Host 装配并随会话创建/冷恢复读取；它与 UI 是否展示 Project Memory 文件是不同层面的状态。`packages/shared/src/zcode-protocol/index.ts:2206-2229`

## 12. 终端、语音与 CUA

### 12.1 终端的完整数据流

```mermaid
sequenceDiagram
  participant X as xterm/UI
  participant S as Host TerminalService
  participant P as node-pty shell
  X->>S: create(cols,rows,cwd)
  S->>S: resolve shell/cwd/env/font; lazy import node-pty
  S->>P: spawn(ConPTY on Windows / PTY elsewhere)
  P-->>S: id/output/exit
  S-->>X: id,shell,font,theme,windowsPty
  X->>S: onDynamicData(id) / onDynamicExit(id)
  X->>S: write(id,data) / resize(id,cols,rows)
  S->>P: PTY input / resize
  X->>S: dispose(id)
  S->>P: kill + emitter/registry cleanup
```

node-pty 延迟加载使 Source 服务能先完成握手，只有真正创建终端时才暴露运行时不可用。Windows 优先 pwsh，再 powershell/cmd；优先 ConPTY DLL，特定 DLL 加载错误才回退系统 ConPTY。`packages/services/src/terminal/terminalService.ts:28-44`、`packages/services/src/terminal/terminalService.ts:236-310`

无监听者时输出最多保留 1,048,576 字符并保留尾部；首个监听者到来时按序回放，再转直通。这覆盖远端 RPC 的 create→subscribe 间隔。`packages/services/src/terminal/terminalService.ts:325-373`

Host 退出通过 disposeAll 回收存活 PTY；worktree 删除可按启动 cwd 查占用，shell 内 cd 后目录不被误当作可追踪事实。`packages/services/src/terminal/terminalService.ts:472-509`、`packages/services/src/terminal/terminal.ts:11-28`

### 12.2 本机语音输入

语音只在本机 Desktop base attachment 提供。Host 先 POST `/api/v1/asr/tickets` 获取 realtime ticket/wsPath，再通过共享网络 transport 建 WS；代理/CA 失败不回退到不受控直连。`packages/services/src/voice-input/voiceInputService.ts:73-148`、`packages/services/src/voice-input/voiceInputService.ts:191-225`

WS open 后发送 `{type:"start",audio:{encoding:"pcm_s16le",sample_rate:16000,channels:1},language,options:{punctuation:true,itn:true}}`；started 前的 PCM chunk 按顺序缓存，started 后发送。`packages/services/src/voice-input/voiceInputService.ts:230-247`、`packages/services/src/voice-input/voiceInputService.ts:283-329`

`result.text` 是完整快照，不是需要拼接的 delta；completed 返回最终文本。新 start 取消旧 attempt，旧 socket 回调不能写入新会话。`packages/services/src/voice-input/contract.ts:21-42`、`packages/services/src/voice-input/voiceInputService.ts:80-113`

### 12.3 CUA 当前状态

当前 `@zcode/zcode-cua` manifest 标记 `zcodeCuaPlaceholder:true`；公开类型保留 execute/closeSession/dispose 和 session/workspace/remote/clientMode/trace 上下文，但当前构建的 runtime、Broker、Helper、PiP 与 native loader 都报告 unavailable 并 fail closed。`packages/zcode-cua/package.json:1-10`、`packages/zcode-cua/package.json:62-69`、`packages/zcode-cua/index.d.ts:1-39`、`packages/zcode-cua/README.md:1-9`

因此 Browser Use 的 CDP/浏览器动作、协议中的 CUA observation 字段、系统级 Computer Use 是三件不同的事；不能因前者可用就推断本机桌面控制已可用。

## 13. 会话数据治理与永久删除

永久删除采用 preview→execute 两段式，而不是 UI 直接删目录。

```mermaid
flowchart TD
  P["deletionPreview(sessionId,workspace)"] --> I["存储层扫描 owned tree/forks/artifact references"]
  I --> V["校验 workspace identity 与 worktree 关系"]
  V --> B{"busy/pending/foreign runtime/not archived?"}
  B -->|是| R["blockedReason；不执行删除"]
  B -->|否| H["revision = hash(storage revision,file list,blocked state)"]
  H --> E["deletionExecute(revision,operationId)"]
  E --> C["执行时重新 inspect + revision/runtime 复检"]
  C --> L["beginSessionDeletion：持久屏障拒绝新命令"]
  L --> U["卸载 resident sessions"]
  U --> F["remove files，保留仍被引用的 artifacts"]
  F --> D["completeSessionDeletion + forget projection"]
```

identity、worktree 路径和 busy 判定：`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/session-data/permanent-deletion.ts:50-123`；执行、不变式与异常分类：同文件 `238-305`。

如果 `beginSessionDeletion` 已接纳后失败，返回 incomplete 并保留恢复事实；不能把已部分执行的删除伪装成未开始。批量预检逐项返回错误，并共享引用扫描以避免每个根重复全表扫描。`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/session-data/permanent-deletion.ts:125-209`

项目级 measure/purge 与单个归档会话永久删除是不同接口；前者接收 sessionIds+directories，后者要求单根身份、revision 和 operationId。`packages/shared/src/zcode-protocol-v4/session-data/contract.ts:11-129`

## 14. 日志、遥测与诊断传递

- 会话正文、命令、快照和增量走正式 V4；模型/工具/权限的聚合事实走独立 live-only telemetry，不能把遥测当作会话恢复源。`packages/shared/src/zcode-protocol-v4/telemetry.ts:289-340`
- MCP/CLI/工具资源样本只给受信 Host relay，手机 replayable attachment不能借共享 emitter 订阅这些旁路。`packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:923-1000`
- 手机自己的运行日志走 mobile-log/mobile-log-pull，与会话 raw RPC 分离。`packages/shared/src/web-remote-relay/mobileLog.ts:1-26`
- Browser、OAuth、Share、Source 等外部错误优先保留稳定 code/kind/retryable，原始凭据、token URL、响应正文和完整用户内容不进入普通诊断载荷。各功能的具体映射见本卷对应段落。

## 15. 功能覆盖索引与未展开边界

| 功能                                                     | 详细位置                                                                                             |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 普通对话、模型循环、工具权限、错误恢复                   | [02-operation-principles.md](02-operation-principles.md)、[06-control-flows.md](06-control-flows.md) |
| 全部内建 slash、自定义/插件命令、39 种 V4 命令           | [03-workflow.md](03-workflow.md)、[07-protocol-specification.md](07-protocol-specification.md) §7    |
| 协议 envelope、topic、字段、附件、RPC 编码               | [07-protocol-specification.md](07-protocol-specification.md)                                         |
| 手机配对、Source Server、远程 workspace、断线换代        | [08-remote-devices.md](08-remote-devices.md)                                                         |
| OAuth/Provider、worktree、插件/技能/MCP、Browser、Office | 本卷 §2–§7                                                                                           |
| Goal、Workflow、Automation、OffPeak、Share               | 本卷 §8–§10                                                                                          |
| 设置、凭据、同步、Memory、终端、语音、CUA、删除          | 本卷 §11–§13                                                                                         |

本卷未逐个展开所有第三方 Provider 的私有 HTTP 响应、每个官方插件内部的业务规则、每个设置控件和每个视觉分支；它们不构成“当前源码已完整阅读”的证据。外部 Relay、OAuth 授权站、ASR 服务、分享后端和模型服务的实际响应仍以运行时验证为准，本次未调用这些服务。
