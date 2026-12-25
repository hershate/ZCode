# Web / Server / Source Server / Share

覆盖 `packages/web`、`packages/server`、`packages/zcode-server-cli`、`packages/web-share` 和 `packages/share-ui`。

## 1. Web 客户端

[main.tsx](../../packages/web/src/main.tsx) 负责：

- 浏览器兼容 polyfill、OAuth callback、分享页、普通 Web 工作台和 `/remote/v4` 路由；
- `server-info` 后通过 WebSocket + `RemoteServiceAccess` 连接本机 Server；
- 创建 Web `IPlatformService` 并渲染共享 `Root`；
- Mobile Remote 的配对、设备/workspace bridge、raw RPC adapter、失败与恢复页面。

普通 Web 使用 `web-remote-replayable`，并关闭 Embedded Browser 与新建远程工作区等 Desktop 专属能力。手机远控复用同一 V4 组件，但 shell 另有首页/聊天、设备和连接状态。

Web 还包括独立 `auth`、`web-remote-control`、`share`、`share-manage` 和 `platform` 模块；不要再用旧快照中的“十几文件薄壳”理解当前包。

## 2. Hono Server

[http.ts](../../packages/server/src/http.ts) 提供：

| 路由                                  | 作用                                                        |
| ------------------------------------- | ----------------------------------------------------------- |
| `GET /api/server-info`                | serverId、版本、协议、workspace 和能力                      |
| `POST /api/rpc-host-capability`       | 签发一次性 host capability                                  |
| `GET /ws`                             | terminal-client + `web-remote-replayable`                   |
| `GET /ws/host`                        | capability 校验后 trusted-host-relay + `desktop-continuous` |
| `POST /api/bots/:provider` / `:botId` | Bot callback                                                |
| 静态 `GET *`                          | Web 资产与 SPA fallback，排除 API/WS                        |

旧 `/api/connect-remote` 与 `/ws/remote/:id` 临时 stdio 远程入口已退出当前实现。R3 使用 Source Server Transport + daemon，不应在文档中恢复旧部署模型。

[entry-http.ts](../../packages/server/src/entry-http.ts) 物化 Built-in Provider 配置并创建本地服务；token 可通过 `ZCODE_SERVER_AUTH_TOKEN` 或程序选项启用。`--web` 的 runner 在非 loopback 默认生成 token，并通过环境注入 Agent bundle 路径。[runner](../../scripts/zcode-distribution/runner.mjs)

## 3. Server CLI：Supervisor 与 Core

`@zcode/server-cli` 提供 `serve/status/stop/restart/update/uninstall`，以及 `stage` 和 `stage:remote-assets`。[package.json](../../packages/zcode-server-cli/package.json)

```mermaid
graph TD
    CLI["zcode CLI"] -->|"Unix socket / named pipe JSONL"| SUP["Supervisor"]
    SUP -->|"private child IPC"| CORE["Server Core"]
    CORE -->|"stdio NDJSON"| AGENT["Workspace Agent CLI"]
    CORE -->|"loopback HTTP/WS"| HOST["Desktop Host / Browser"]
```

- Supervisor 拥有单实例锁、Core 生命周期、crash budget、更新/停止/卸载保护和 OS service 注册，不拥有 task/session。
- Core 以 standalone-server authority 创建服务，提供 ingress、Workspace Agent 路由与活动计数。
- Core heartbeat 用于识别事件循环卡死；连续无消息达到预算后 Supervisor 终止并按退避重启。
- 运行中的任务在 Core 崩溃/更新后中断，不自动恢复或重放输入。
- `sourceServerId` 来自安装目录 `install.json.installationId`，保留数据的卸载重装继续复用。

[R2 规格](../../docs/architecture/r2-server-cli-and-daemon.md)、[server-core](../../packages/zcode-server-cli/src/server-core/core.ts)。

## 4. R3 Transport 与远程主链

```mermaid
flowchart LR
    P["ConnectionProfile"] --> Probe["probe"]
    Probe --> Install["installOrUpdate<br/>仅需要时"]
    Install --> Daemon["ensureDaemon"]
    Daemon --> Token["ingress token"]
    Token --> Info["server-info + compatibility"]
    Info --> Cap["one-time capability"]
    Cap --> WS["/ws/host + full services"]
    WS --> Scope["remoteSessionId + scoped workspace"]
```

[transportAdapter.ts](../../packages/server/src/source-server/transportAdapter.ts) 统一 SSH/WSL/Docker：

- SSH 使用 ssh2 通道到远端 loopback；WSL/Docker 使用 stdio bridge。
- 安装使用 immutable release archive；daemon 按能力选择 OS user service 或明确的 detached fallback。
- WSL/Docker 的 daemon 启动显式跳过不适用的服务注册，不能把权限/系统错误伪装成 fallback。
- `ensureDaemon` 复用已 ready 的端口，但每次读取 ingress token。
- Source 连接断开不停止远端任务；身份和 canonical key 由 Source Server identity seam 映射。

[R3 规格](../../docs/architecture/r3-source-server-remote-architecture.md)、[Desktop 连接](../../packages/desktop/src/host/serverRemoteConnection.ts)。

## 5. Host capability 与认证边界

普通 `/ws` 强制 terminal-client；旧 mode header 不可信。`/ws/host` 使用 TTL 30 秒的一次性 capability，consume 先删除再判断，阻止重放提权。[hostCapability.ts](../../packages/server/src/hostCapability.ts)

普通 Web 可用 Lite token/cookie 保护 API 与 WS；R3 额外使用远端 ingress token。token、JWT、Profile secret 与 Provider secret 不进入 snapshot 或日志。

## 6. `zcode --web` 发行链

发行 runner 校验 Server/Web/Agent 文件，选择空闲端口和 token 策略，启动 Server 并打印 Local/Network URL。无参数发行 `zcode` 进入 TUI；只有第一个参数 `--web` 走 Web runner，其余参数交给 Agent CLI。[runner.mjs](../../scripts/zcode-distribution/runner.mjs)

这与 Server CLI daemon 是两种不同交付：前者随命令生命周期在本机运行，后者是独立安装、常驻并可远程连接的 Supervisor/Core。

## 7. web-share 与 share-ui

`web-share` 是独立浏览器入口，处理 OAuth callback、`/share/manage` 和分享码页面；管理路由先于分享码解析，避免把 manage 当作分享码。[main.tsx](../../packages/web-share/src/main.tsx)

`share-ui` 只暴露 `ConversationShareReadonlyTimeline`、对应 props 和 Theme 类型，形成比完整 `@zcode/ui` 更窄的公开边界。[share-ui/index.ts](../../packages/share-ui/src/index.ts)

分享预览/管理与完整 Web 复用部分实现，但独立初始化主题、OAuth、endpoint 和 mock client，不能假设 App Root 已存在。

## 8. 验证入口

- Web/Server 的普通行为以 Desktop/Web E2E、浏览器验收和 R3 远程用例验证。
- R2 需要独立进程生命周期、崩溃、更新、卸载与 OS service 场景。
- 手机路径需要 raw fragment/ACK、bridge 终结、重连和 replayable 恢复，不能只测 WebSocket 连通。
- 分享需要覆盖公开只读、登录后管理、OAuth 回跳、附件权限和独立入口样式。

[R3 E2E 规划](../../docs/testing/r3-remote-automation-plan.md)、[UI_PLUGIN.md](../../UI_PLUGIN.md)、[pre-push 说明](../../docs/testing/pre-push-hook.md)。

## 9. Source Server 套件：源码范围、分发链与分支现状

"远程控制套件"指 Source Server 发行包 `zcode-server-<target>.tar.gz`。上游支持 `linux-x64`、`linux-arm64`、`darwin-x64`、`darwin-arm64`；本分支的生产安装包内置 `linux-x64`。手机远控使用的外部 Relay 见 9.6。

### 9.1 分发与安装链

```mermaid
flowchart LR
  B["prepare:remote-assets --target linux-x64<br/>构建 archive 与 descriptor"] --> P["桌面打包<br/>extraResources 写入 source-server"]
  P --> A["afterPack 校验<br/>缺失或不符即构建失败"]
  A --> R["Desktop release resolver<br/>只读包内 archive"]
  R --> U["上传到远端<br/>update --from-archive"]
  U --> H["握手<br/>server-info、capability、/ws/host"]
```

| 环节       | 事实                                                                                                                                                                                                                        | 位置                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 构建       | `prepare:remote-assets` 构建 server-cli bundle，按 target 调用 `stageCli.ts`，把 archive 与 `source-server-release.json` 汇总到 `packages/desktop/mock-cdn/releases/<version>/`；`--target <target>` 可重复，只构建指定目标 | [stageRemoteAssetsCli.ts](../../packages/zcode-server-cli/src/packaging/stageRemoteAssetsCli.ts) |
| 套件内容   | `bin/zcode`、`bin/zcode-modefied`、`runtime/node`（22.16.0）、`runtime/server-cli.js`、`runtime/server-core.js`、`runtime/zcode.cjs`、`runtime/node_modules`、`runtime/tools`、`runtime/packages`、`manifest.json`          | [stage.ts](../../packages/zcode-server-cli/src/packaging/stage.ts)                               |
| 打包       | `bundle.mjs` 在本地 runtime 资源之前执行 staging；`electron-builder.config.js` 把 descriptor 与 archive 写入 `resources/source-server/<version>/`；`afterPack` 校验缺失、大小与 SHA-256                                     | [bundled-source-server.mjs](../../packages/desktop/scripts/bundled-source-server.mjs)            |
| 解析       | 包内有 descriptor 时只读包内 archive；否则读取 `<CDN 根>/<版本>/source-server-release.json`，版本必须等于 `ZCODE_VERSION`                                                                                                   | [sourceServerReleaseResolver.ts](../../packages/desktop/src/host/sourceServerReleaseResolver.ts) |
| CDN 默认根 | `https://cdn.codegeex.cn/zcode/electron/releases` 与 `https://cdn-zcode.z.ai/zcode/electron/releases`；`ZCODE_REMOTE_ASSET_CDN_BASE_URL` 可覆盖，包内有 descriptor 时不参与                                                 | [remoteCdn.ts](../../packages/desktop/src/main/remoteCdn.ts)                                     |
| 安装       | 上传到 `~/.zcode/server/.bootstrap-<id>`，执行 `bin/zcode update --from-archive`；SSH 的 `remote-download` 只在 release 没有本机路径时生效                                                                                  | [transportAdapter.ts](../../packages/server/src/source-server/transportAdapter.ts)               |
| 握手       | `run/ingress-token`、`/api/server-info`、`/api/rpc-host-capability`、`/ws/host`                                                                                                                                             | [http.ts](../../packages/zcode-server-cli/src/server-core/http.ts)                               |

### 9.2 服务端已实现功能

| 能力         | 说明                                                                                                                                               | 位置（`packages/zcode-server-cli/src/`）                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| CLI 命令     | `version`、`serve`、`stop --wait`、`restart`、`status`、`running-tasks`、`update`、`uninstall`、`proxy-stdio`、`migrate retry`；其余委托 Agent CLI | `cli.ts` 的 `runServerCli`                                                                                        |
| Supervisor   | 生命周期状态机、Core 心跳活性（10 s 周期、6 个周期无消息判卡死）、崩溃预算（退避 1–16 s，窗口 5 分钟）、control JSONL                              | `supervisor/supervisor.ts`、`ipc/controlServer.ts`、`contracts.ts`                                                |
| Release 管理 | archive 校验、不可变 release、current/pending 指针、失败回滚、daemon handoff、旧版本回收                                                           | `runtime/releaseInstaller.ts`、`immutableRelease.ts`、`releaseManager.ts`、`updateHandoff.ts`、`updateCommand.ts` |
| 系统服务     | launchd、systemd --user、任务计划程序；`ZCODE_SERVER_SKIP_SERVICE_REGISTRATION=1` 跳过                                                             | `platform/serviceManager.ts`、`cli.ts`                                                                            |
| HTTP 与 WS   | 只监听 loopback；ingress token；一次性 host capability；`/ws` 为 replayable，`/ws/host` 为 desktop-continuous                                      | `server-core/http.ts`、`hostCapability.ts`、`ingressToken.ts`                                                     |
| 远端服务集合 | 以 standalone-server 身份创建本地服务集合，含 Provider Provisioning 目标与 workspace 别名映射                                                      | `server-core/core.ts`、[node.ts](../../packages/services/src/node.ts) 的 `createServerHostServices`               |
| 运行任务清单 | 任务与 worktree 活动经心跳上报，作为更新、停止、重启的守卫                                                                                         | `server-core/taskActivityTracker.ts`                                                                              |

### 9.3 源码完整性与缺口

- 套件源码、打包脚本与构建输入齐备：Node 22.16.0 默认取自 `https://cdn.npmmirror.com/binaries/node`；原生搜索工具归档在 `apps/zcode-cli/dependencies/native-search/`；Node 许可在 `third-party/runtime/node-22.16.0-LICENSE.txt`；`@lydell/node-pty-linux-*` 与 darwin prebuild 已安装。
- 不在仓库：上游的发布流水线与 release validator（`.gitlab-ci.yml`、`.gitlab/ci/*.yml`）；手机远控的 Relay 服务端（只有客户端、消息 schema 与 `packages/shared/test/fixtures/fake-relay-v2.ts`，默认地址 `wss://zcode.z.ai/api/v1/remote/ws2`）。
- 2026-12-25 实测：官方 CDN 的 `4.2.0/source-server-release.json` 返回 200，linux-x64 archive 为 97,711,572 字节；`cdn.codegeex.cn` 同路径两次请求未建立连接。未内置的构建仍从该 CDN 解析。
- 版本耦合：descriptor 版本必须等于 `ZCODE_VERSION`。
- 远端目录与官方桌面共用 `~/.zcode/server`；版本不同时设备状态为"有可用更新"。
- 远端只支持 Linux 与 macOS 的 x64、arm64，安装脚本为 POSIX shell。
- `packaging/nodeDistMirror.ts` 的注释引用 `.gitlab/ci/00-workflow.yml`、`scripts/prepare-prebuilds.mjs`、`scripts/cua-helper-sea-base.mjs`，三者均不在仓库，无运行影响。
- 上游台账未关闭条目：R3-ISSUE-001、014、017、018、019、020、024、029–033，见[问题台账](../../docs/architecture/r3-source-server-remote-open-issues.md)。
- pnpm 12 把 `stage` 作为内置命令，`pnpm --filter @zcode/server-cli stage` 不再执行同名脚本，须写成 `run stage`；R2 文档中的命令已更正。

### 9.4 分支的自包含实现

| 项           | 决定                                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| 内置范围     | 只内置 `linux-x64`；目标不在包内时连接失败，公开码 `remote-platform-unsupported`，不回退 CDN                                   |
| 启用条件     | `ZCODE_ENV=production` 的桌面构建默认内置；`ZCODE_BUNDLE_SOURCE_SERVER=0` 关闭，`=1` 强制开启，其他值报错                      |
| 包内位置     | `resources/source-server/<ZCODE_VERSION>/source-server-release.json` 与 `zcode-server-linux-x64.tar.gz`                        |
| 运行时规则   | 包内存在 descriptor 时，首装、更新、启动重连只解析包内 archive；`assetInstallMode` 与 `ZCODE_REMOTE_ASSET_CDN_BASE_URL` 不参与 |
| 界面         | SSH 表单"资源下载方式"选项不改                                                                                                 |
| 未内置的构建 | 包内没有 descriptor 的构建（测试、E2E、显式关闭）保持 CDN 行为                                                                 |

实现落点：

- [bundled-source-server.mjs](../../packages/desktop/scripts/bundled-source-server.mjs) 是开关判定、目录计算、`extraResources` 映射与包内校验的唯一来源；Main 进程用同名函数计算目录，保证与打包写入位置一致。
- [desktopRuntimeEnv.ts](../../packages/desktop/src/main/desktopRuntimeEnv.ts) 的 `resolveBundledSourceServerReleaseDir` 在打包态发现包内目录，`resolveRemoteAssetDirs` 把它交给 Host；[validation.ts](../../packages/shared/src/validation.ts) 的 `remoteAssetDirsSchema` 声明该字段，否则 zod 会剥离未知键。
- [sourceServerReleaseResolver.ts](../../packages/desktop/src/host/sourceServerReleaseResolver.ts) 的 `resolveBundledRelease` 只读包内；首装、更新与重连共用这一个入口。
- 规格见 [R3 §5.3](../../docs/architecture/r3-source-server-remote-architecture.md)、[影响简报](../../docs/remote/source-server-bundled-release-impact-brief.md) 与[桌面打包参数](../../docs/electron/desktop-bundle.md)。

### 9.5 构建与运行验证（2026-12-25）

| 检查           | 结果                                                                                                                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 桌面构建       | `pnpm bundle:desktop -- --os win --arch x64`，提交 `9ebc3815`，退出码 0，耗时 654 s；日志含 `[bundle] sourceServer=on` 与 `[source-server-release]`，`afterPack:assertPackagedSourceServer` 执行                                                                                                                                                  |
| 安装包         | `dist/ZCode-Modefied-4.2.0-win-x64.exe`，304,304,783 字节（290.2 MiB），SHA-256 `08ae1298f60f4031683e5008ac002302cfb2b71daa26d6b19b44831410d771fb`；体积审计上限 500 MiB                                                                                                                                                                          |
| 包内发行目录   | `resources/source-server/4.2.0/`：`source-server-release.json`（364 字节，只列 linux-x64）与 `zcode-server-linux-x64.tar.gz`（101,383,022 字节），SHA-256 `bdda8bbddb941b5ef7df1d49d10e15a5b85e8cabeb2a31041f31d16950b8b37e`，与 descriptor 一致                                                                                                  |
| archive 结构   | 13,056 个条目；`bin/zcode`、`bin/zcode-modefied`、`runtime/node` 的权限为 `rwxr-xr-x`；`manifest.json` 为 `zcode-server`、`linux-x64`、4.2.0、Node 22.16.0，组件为 node-runtime、server-runtime、agent-runtime、official-plugins、native-search-tools；`zcode.cjs` 含分支品牌字符串，OpenTUI 补丁标记存在                                         |
| 解析器运行验证 | 临时脚本经 tsx 调用真实解析器：包内有目标时，SSH（`remote-download`）、WSL 与仅元数据预览都返回本机路径，`fetch` 调用 0 次；缺 `darwin-arm64` 时拒绝并返回 `remote-platform-unsupported`；SHA 不符时拒绝；不传包内目录时走 CDN，`fetch` 调用 2 次。tsx 环境不注入版本常量，`ZCODE_VERSION` 回退为 `0.0.0-dev`，夹具目录与 descriptor 使用同一常量 |
| 套件运行冒烟   | win32 目标的 staging 产物用内嵌 Node v22.16.0 运行：`version` 返回 4.2.0，`serve --daemon` 4 s 后 `ready`（`serviceRegistered=false`），`stop --wait` 退出码 0，状态 `stopped`，锁已释放；未注册任务计划程序，未写凭据管理器。三个 JS bundle 与 linux-x64 archive 内的对应文件 SHA-256 一致                                                       |
| 打包应用启动   | 隔离启动新包，约 4 s 后日志出现 `Source Server bundled release enabled: …\resources\source-server\4.2.0`；启动改写的三个注册表项已还原                                                                                                                                                                                                            |
| 工程测试       | `bundledSourceServer.test.ts`、`stageRemoteAssetsCli.test.ts`、`bundleMirrorFallback.test.ts`、`electronBuilderSecurity.test.ts` 共 46 例通过                                                                                                                                                                                                     |
| 静态检查       | typecheck 通过；lint 525 warnings / 0 errors，与基线一致；architecture 0 violations                                                                                                                                                                                                                                                               |

上表是 `9ebc3815` 构建的验证记录。发布版 `v4.2.0` 的安装包从 `df2cfe23` 生成，产物校验值见[发布说明](../release/4.2.0.md)。

### 9.6 未验证项与边界

- 真实 SSH 安装未执行：本机没有 SSH 目标、WSL 发行版与 Docker。远程矩阵的 R3A-BLD-13、14、15 为 NOT_RUN。手动步骤：安装新包，断开外网，添加 linux-x64 的 SSH 远程，连接日志应只有 `Uploading Source Server 4.2.0`。
- 自包含只覆盖套件获取。远端 Agent 在远端主机运行，模型请求由远端主机发出，远端仍需能访问模型服务或内网网关；登录与插件市场同理。
- `linux-arm64`、`darwin-x64`、`darwin-arm64` 的套件在本分支未构建；这三种远端在内置构建下无法连接。
- 套件内嵌的运行时 Node 仍为 22.16.0，与本地 Node 26.15.1 工具链不同；linux-x64 archive 本身没有在 Linux 主机上运行过，运行证据来自字节一致的 JS bundle 在 Windows 目标上的冒烟。
