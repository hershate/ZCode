# packages/desktop — Electron 桌面壳与进程监管

## 1. 目录与职责

| 目录                                                                                     | 职责                                                           |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [src/main](../../packages/desktop/src/main/index.ts)                                     | 窗口、原生操作、进程监督、更新、远控、浏览器、资源管理         |
| [src/host](../../packages/desktop/src/host/index.ts)                                     | 每窗口 Window Host、服务装配、连接注册表、attachment、任务派发 |
| [src/renderer](../../packages/desktop/src/renderer/src/main.tsx)                         | React 入口、service port admission、Desktop platform、错误边界 |
| [src/preload](../../packages/desktop/src/preload/index.ts)                               | contextBridge、受控 IPC、MessagePort 转发                      |
| [src/scheduler](../../packages/desktop/src/scheduler/index.ts)                           | cron/off-peak 认领与调度状态                                   |
| [src/extension-host](../../packages/desktop/src/extension-host/index.ts)                 | App 级扩展进程入口与扩展运行时                                 |
| [src/preinstalled-tools](../../packages/desktop/src/preinstalled-tools/index.ts)         | 文档工具下载、安装、入口与状态                                 |
| [src/app-control-navigation](../../packages/desktop/src/app-control-navigation/index.ts) | App 会话导航的 Host/Main/Renderer 适配                         |

构建包含 main、host、preload、scheduler、extension-host、preinstalled-tools 和 Renderer bundle，具体入口以[tsup.config.ts](../../packages/desktop/tsup.config.ts)和[package.json](../../packages/desktop/package.json)为准。

## 2. 启动与窗口生命周期

1. Main 初始化设置、单实例/deep link、浏览器与平台 IPC、网络与遥测。
2. 创建 BrowserWindow，启用 contextIsolation、禁用 nodeIntegration，并注入 preload。
3. Renderer dom-ready 后 Main fork Window Host，发送 InitLocal 与端口。
4. Host 准备 tasks-index 和 CLI session storage，再初始化本地服务与 base attachment。
5. Renderer 在数据库 ready 和 port admission 后连接服务并渲染 Root。
6. 首个窗口服务就绪后，Main 配对 Extension Host；首个本地 DB ready 后启动 Scheduler。

[启动调用](../../packages/desktop/src/main/index.ts)、[Host fork](../../packages/desktop/src/main/desktopHostProcess.ts)、[DB startup](../../packages/desktop/src/host/database-startup/hostDatabaseStartup.ts)。

退出按真实窗口关闭、App quit 或 update install 进入屏障：先停止接受新工作，再释放 attachment、远端 registry、Agent/Scheduler/Extension/预装进程。最小化托盘或手机 attachment 断开不触发完整 Host shutdown。

## 3. Window Host：scope 与连接

```mermaid
flowchart TD
    A["AttachServicePort"] --> R["WindowHostAttachmentRegistry"]
    R --> L{"scope.kind"}
    L -->|local| LS["activeServices"]
    L -->|remote| RR["RemoteConnectionRegistry<br/>remoteSessionId + generation"]
    L -->|source-settings| SS["在线 Source settings services"]
    RR --> V{"path + identity 匹配?"}
    V -- 否 --> X["关闭端口，禁止回落本地"]
    V -- 是 --> E["expose scoped services"]
    LS --> E
    SS --> E
```

- attachment 同 ID 替换会先解析 scope，再 dispose 旧端口；解析失败不影响旧连接。
- remoteSessionId 是窗口内路由句柄，不是全局 workspace 身份；重连换代后旧附件被释放。
- Source Server 连接由同一 Host 管理，R3 远程 daemon 不随 Desktop attachment 断开而停止。
- owner/lease、跨 Host command 和 stale run 由 Main 的 TaskRealtimeBus 协调，Host 不复制 accepted queue。

[attachment registry](../../packages/desktop/src/host/windowHostAttachmentRegistry.ts)、[remote registry](../../packages/desktop/src/host/windowRemoteConnectionRegistry.ts)、[TaskRealtimeBus](../../packages/desktop/src/main/taskRealtimeBus.ts)。

## 4. Agent 进程与 Windows 边界

Host 通过 services 的 ProcessManager 选择共享 chat CLI、项目 CLI 或独立控制面 lane。Desktop 不直接拼接 Agent 命令；命令解析、环境过滤、Gen UI 输出目录和 preinstalled PATH 由服务装配统一处理。

Windows 物理 CLI 在启动前进入独立 Job Object，原生宿主负责控制通道和整组终止。清理不能以根 PID exit 或超时推断整棵树已退出；只有 Job 为空才释放归属。[共享 CLI 规格](../../docs/shared-task-cli.md)、[Windows runtime host](../../packages/services/src/windows-runtime-host/index.ts)。

## 5. Scheduler 与后台任务

Scheduler 在数据库就绪后按周期认领 cron/off-peak 工作，经 Main 转给窗口 Host 创建/恢复会话并发送输入，随后按终态结算：

- transient failure 退避；
- permanent failure 标记失败；
- misfire 按宽限和 one-shot 规则处理；
- 无可用 Host、DB 未 ready 或退出中不直接执行；
- 释放时撤销 claim 并关闭数据库。

远端 automation 不随 R3 自动迁移到 Source daemon；当前调度 owner 仍是本地窗口 Host/Scheduler。[scheduler](../../packages/desktop/src/scheduler/index.ts)、[R3 边界](../../docs/architecture/r3-source-server-remote-architecture.md)。

## 6. Extension Host

Main 的[extensionHostSupervisor.ts](../../packages/desktop/src/main/extensionHostSupervisor.ts) 负责：

- 全 App 唯一扩展进程、gen、Window Host pairing；
- 网络白名单和每次启动前读取代理/CA 设置；
- ready/probe、崩溃预算、计划重载和有界 dispose；
- 最近 2,000 条扩展日志及向 Window Host 推送。

扩展与 Host 的业务数据走两个 Channel：`extension-host` 和 `extension-window`。Renderer 不直连扩展进程，扩展也不直连 CLI；Main 不解析贡献表或会话业务数据。[扩展规格](../../docs/plugins/extension-host.md)。

## 7. 预装工具进程

预装进程管理 Python、qpdf、Pandoc、Poppler、LibreOffice：

1. Main 注入按平台装配的 catalog 与下载基址；
2. 进程串行下载、校验、解压、改写/重签、运行检查；
3. 以 installation.json 为唯一发布点；
4. 按安装记录与 Agent 开关重建 bin；
5. Host 在 Agent spawn 时一次性注入 bin PATH。

发布前失败保留旧版本，发布后入口失败只标 `entryOutOfSync`。Main/UI 不保存第二份安装状态。[预装规格](../../docs/preinstalled-tools/README.md)、[进程实现](../../packages/desktop/src/preinstalled-tools/process.ts)。

## 8. 浏览器、插件沙箱与设计模式

- 内置浏览器使用受控 webview/guest、CDP、导航策略、截图和录制边界。
- MCP Apps/Gen UI/扩展视图使用插件沙箱；HTML 经 Host 校验后由 Main 注册，资源 URI 与会话/扩展种类匹配。
- Chrome Extension bridge 只接受受控本机握手；E2E 默认不监听，避免本机扩展改变测试结果。
- design-runtime 在 guest 中只维护选区投影；Host 负责 CSS 变量预览、变体重放和本地 HTML expected-content 改写。

[BrowserWindow 安全](../../packages/desktop/src/main/desktopWindowChrome.ts)、[插件沙箱协议](../../packages/shared/src/mcp-apps/contract.ts)、[design-runtime](../../packages/design-runtime/src/CONTRACT.md)。

## 9. 更新与平台差异

- 自动更新通过当前 endpoint 的 manifest provider；生产不使用可配置 generic feed 覆盖。
- Windows 更新安装前处理安装目录占用和进程树；退出清理遵循同一 Host/Job 边界。
- macOS 处理签名、公证、原生 Helper 和 Mach-O 资源；Linux 处理窗口形状与桌面集成。
- Desktop E2E 由 WDIO、独立脚本和报告查看器组成；候选 pending 与正式覆盖分开，不能把构建成功当作交互通过。

[打包规格](../../docs/electron/desktop-bundle.md)、[Desktop package scripts](../../packages/desktop/package.json)、[覆盖矩阵](../../docs/testing/conversation-session-e2e-coverage-matrix.md)。
