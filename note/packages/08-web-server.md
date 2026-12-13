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
