# ZCode-Modefied：项目架构报告

**分析时间**：2026-12-14 19:53:43（Asia/Shanghai）  
**分析根目录**：`F:/Github/repo/ZCode`  
**Git 基线**：`b10127cf3fd048c11b3bb442ef43864a24ce4da7`，分支 `docs/codebase-analysis-note`。  
**分析模式**：大型项目代表性采样；全 workspace 归类，核心入口与业务链逐函数追踪。  
**证据规则**：路径均相对上述根目录；冒号后的数字为当前检出版的行号。所有结论来自静态源码、manifest 或 CodeGraph 索引，未把静态追踪写成运行时通过证明。

## 1. 项目画像与边界

`package.json:2-5` 将根包定义为私有、Apache-2.0 的 `zcode-modefied`，版本 4.2.0；`package.json:135-138` 要求 Node 不低于 24，并固定 pnpm 10.33.2；`mise.toml:1-3` 进一步固定 Node 24.14.0。根 workspace 覆盖外层包、CLI、CLI 子包、CLI 工具和文档应用（`pnpm-workspace.yaml:1-6`）。产品归属与分支身份以[现有项目说明](../../../note/index.md)为入口，本报告只解释当前源码。

| 项目事实              | 当前值                                                                                  | 证据与口径                                                                           |
| --------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Git 跟踪文件          | 19,624                                                                                  | 分析时以 `git ls-files` 统计，含源码、文档、清单和资源                               |
| TypeScript 文件与行数 | 8,806 个，约 2,159,632 行                                                               | `.ts/.tsx` 统计含测试与工具，不等于生产代码行数                                      |
| CodeGraph             | 9,592 文件、199,564 节点、626,757 边                                                    | 分析前同步，`codegraph status` 返回 `Index is up to date`                            |
| 外层 workspace        | 21 个包                                                                                 | `packages/*/package.json` 枚举                                                       |
| CLI workspace         | 32 个子包、3 个工具包                                                                   | `apps/zcode-cli/packages/*/package.json`、`apps/zcode-cli/tools/*/package.json` 枚举 |
| 采样范围              | Desktop Main/Host/Preload、共享 UI、V4、CLI、Core、DWF、MCP、插件、Web/Server、构建发布 | 每个核心链追到具体函数；未逐行阅读其余业务模块                                       |
| 排除内容              | `.git`、`node_modules`、`dist`、`build`、`target`、`TEMP`、生成声明和打包依赖           | 生成目录只用于识别构建产物形状，不用于源码结论                                       |

## 2. 技术栈与运行形态

| 层次      | 技术与当前版本                                          | 职责与证据                                                                                                                                                                    |
| --------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 桌面壳    | Electron 44.7.0、electron-builder 26.17.0               | `packages/desktop/package.json:129-130`；桌面入口为 `out/main/index.js`（`packages/desktop/package.json:7`）                                                                  |
| 共享界面  | React 19、Vite 8、Lexical、Zustand 5                    | `packages/ui/package.json:28-40`、`packages/ui/package.json:59-99`；React 版本由根 override 固定 19.2.7（`package.json:140-144`）                                             |
| Agent CLI | TypeScript、OpenTUI 0.2.15、Vitest 4                    | CLI 工具链见 `apps/zcode-cli/package.json:7-35`；TUI 依赖见 `apps/zcode-cli/packages/tui/package.json:23-33`                                                                  |
| 工作流    | TypeScript Compiler API、Node `vm`、Node 子进程         | 虚拟编译宿主见 `apps/zcode-cli/packages/dynamic-workflow/src/compiler/compile.ts:95-168`；沙箱见 `apps/zcode-cli/packages/dynamic-workflow-runtime/src/child-source.ts:14-32` |
| 协议校验  | Zod 4.6.5                                               | V4 输入 schema 见 `packages/shared/src/zcode-protocol-v4/command.ts:89-127`；依赖版本见 `apps/zcode-cli/packages/core/package.json:39-53`                                     |
| Web 服务  | Hono、Node HTTP、WebSocket                              | `packages/server/package.json:20-45`；注册 HTTP/WS 路由见 `packages/server/src/http.ts:344-403`                                                                               |
| RPC       | 自有二进制序列化、Channel、MessagePort、Socket          | 层次导出见 `packages/rpc/src/index.ts:1-28`、`packages/rpc/src/index.ts:44-101`                                                                                               |
| 模型目录  | provider / provider-node 的分层配置、Registry、账号来源 | 公共导出见 `packages/provider/src/index.ts:1-14`；进程装配见 `apps/zcode-cli/packages/bootstrap/src/app/process-provider-registry-runtime.ts:45-63`                           |
| 持久化    | Node 内置 SQLite，两类数据库                            | 会话库默认路径见 `apps/zcode-cli/packages/adapters/src/storage/session-store/paths.ts:1-6`；任务索引路径见 `packages/services/src/paths.ts:258-260`                           |
| 代码治理  | oxlint、oxfmt、TypeScript、Vitest、架构策略             | 根命令见 `package.json:61-95`；模块规则见 `architecture-policy.yaml:1-26`                                                                                                     |

产品同时存在五种运行形态：Electron 桌面、终端 CLI/TUI、Hono Web/Server、Source Server 远程工作区、手机浏览器远控。桌面装配由 `packages/desktop/src/main/index.ts:2347-2500` 展开；CLI 入口是 `apps/zcode-cli/packages/cli/src/main.ts:16-18`；HTTP 入口是 `packages/server/src/entry-http.ts:12-40`；手机入口的状态裁决见 `packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:97-118`。

## 3. 目录与模块职责

### 3.1 外层 21 个包

下表是 `packages/*/package.json` 的完整名称归类；职责同时按实际源码入口核对，不表示每个包都是独立进程。

| 包                 | 架构角色                                                                           | 源码证据                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `client`           | Renderer/浏览器与 MessagePort、WebSocket、远控 Relay 的连接适配                    | `packages/client/src/remoteServiceAccess.ts`、`packages/client/src/webRemoteControlAcknowledgedRelayProtocol.ts`；Web 调用入口见 `packages/web/src/main.tsx:38-41`             |
| `desktop`          | Electron Main、每窗口 Host、Preload、Renderer、Scheduler、Extension Host、预装工具 | `packages/desktop/src/main/index.ts:2347-2500`；目录结构由其构建配置 `packages/desktop/package.json:12-29` 组织                                                                |
| `e2e-report`       | E2E 报告与产物处理                                                                 | 桌面测试前的报告构建依赖见 `packages/desktop/package.json:42-50`                                                                                                               |
| `formal-proof`     | 形式化约束/证明辅助库                                                              | 根 workspace 包，非桌面进程入口；模块登记见 `architecture-policy.yaml:168-170`                                                                                                 |
| `model-option-map` | 模型选项映射与受限表达式解析                                                       | `packages/model-option-map/src/parser.ts:46-51` 构造解析器；禁止成员访问和函数调用见同文件 `61-75`                                                                             |
| `plugin-api`       | 插件公开 API 与兼容契约                                                            | 根类型检查入口包含该包（`package.json:61`），与 CLI 插件实现分离                                                                                                               |
| `provider`         | 平台无关的 Provider 配置、选择、Registry 领域接口                                  | 导出见 `packages/provider/src/index.ts:1-14`                                                                                                                                   |
| `provider-node`    | Node 文件、账号、凭据、内置 Provider 运行时                                        | 由 `startProcessProviderRegistryRuntime` 创建 `NodeProviderRegistryRuntime`（`apps/zcode-cli/packages/bootstrap/src/app/process-provider-registry-runtime.ts:13-23`、`62-88`） |
| `rpc`              | 二进制 RPC 与持久连接基础设施                                                      | `packages/rpc/src/index.ts:44-136`                                                                                                                                             |
| `server`           | HTTP/WS、stdio、SSH/WSL/Docker、Source Server 接入                                 | 公开出口见 `packages/server/package.json:5-12`；远程实现位于 `packages/server/src/remote/`                                                                                     |
| `services`         | 会话、项目、工作区、自动化、插件、分享、扩展等业务服务                             | 会话服务装配见 `packages/services/src/zcode-session/zcodeSessionService.ts:47-54`；任务库登记见 `architecture-policy.yaml:130-140`                                             |
| `session-control`  | 独立会话控制契约、领域与应用用例                                                   | 公共入口与层次见 `architecture-policy.yaml:17-26`                                                                                                                              |
| `share-ui`         | 分享页共享界面                                                                     | 独立 Web Share 构建命令见 `package.json:48`；UI 导出分享只读时间线见 `packages/ui/package.json:13`                                                                             |
| `shared`           | 类型、协议、身份、国际化、Zod 校验、平台端口                                       | `IPlatformService` 始于 `packages/shared/src/platform.ts:847`；V4 schema 见 `packages/shared/src/zcode-protocol-v4/command.ts:439-489`                                         |
| `stream-animate`   | 流式动画辅助                                                                       | 根类型检查与架构登记的辅助库（`architecture-policy.yaml:171-172`）                                                                                                             |
| `ui`               | 跨 Desktop/Web/手机的 React 组件、hooks、store、V4 投影                            | 导出面见 `packages/ui/package.json:5-22`；平台与 store 约束见 `packages/ui/AGENTS.md:5-17`                                                                                     |
| `web`              | Vite 浏览器客户端、OAuth、分享、远控入口                                           | `packages/web/package.json:8-20`；主入口为 `packages/web/src/main.tsx:229-236`                                                                                                 |
| `web-share`        | 独立分享网站构建                                                                   | `package.json:47-48`                                                                                                                                                           |
| `zcode-cua`        | Computer Use 契约与宿主辅助                                                        | Desktop/CLI 连接该包（`packages/desktop/package.json:82-91`、`apps/zcode-cli/packages/core/package.json:39-45`）                                                               |
| `zcode-server-cli` | Server Core/守护进程的发行与远程资产                                               | 根命令中的远程资产准备见 `package.json:67-68`；模块登记见 `architecture-policy.yaml:156-158`                                                                                   |

### 3.2 CLI 核心与 32 个子包

| 包/目录                          | 职责                                                                   | 关键证据                                                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli`                            | 进程入口、参数校验、登录、TUI/headless、协议进程和隐藏子命令路由       | `apps/zcode-cli/packages/cli/src/main.ts:18-123`、`apps/zcode-cli/packages/cli/src/run.ts:314-363`、`675-735`                                                                               |
| `shared-types`                   | CLI 跨包公共类型                                                       | `run.ts` 的 `RunContext`、`GlobalOptions` 来源于此（`apps/zcode-cli/packages/cli/src/run.ts:10-11`）                                                                                        |
| `i18n`                           | CLI/TUI 文案与 locale                                                  | `run.ts` 引入 `getZCodeCopy`、`isUiLocale`（`apps/zcode-cli/packages/cli/src/run.ts:10`）                                                                                                   |
| `contracts`                      | Core、adapter、插件、存储、追踪的端口及运行时 schema                   | 自定义命令端口见 `apps/zcode-cli/packages/contracts/src/commands/index.ts:91-100`                                                                                                           |
| `core`                           | Agent loop、上下文、工具、权限、会话、目标、MCP 领域逻辑               | 包导出与依赖见 `apps/zcode-cli/packages/core/package.json:5-28`；turn 入口见 `apps/zcode-cli/packages/core/src/runtime/methods/turn.ts:109-147`                                             |
| `adapters`                       | 配置、执行、认证、文件、SQLite、MCP、插件和命令实现                    | 自定义命令实现见 `apps/zcode-cli/packages/adapters/src/commands/index.ts:41-130`；SQLite 实现见 `apps/zcode-cli/packages/adapters/src/storage/session-store/sqlite-session-store.ts:96-109` |
| `bootstrap`                      | 将端口装配为 App、协议 server、Provider Registry、插件与工作流运行服务 | `apps/zcode-cli/packages/bootstrap/src/app/create-app.ts:1055-1108`、`1120-1165`                                                                                                            |
| `tui`                            | 终端 UI 与输入展示                                                     | 包入口和 OpenTUI 依赖见 `apps/zcode-cli/packages/tui/package.json:5-33`                                                                                                                     |
| `dynamic-workflow`               | DWF 编译、静态分析、降阶、引擎、journal 领域接口                       | `apps/zcode-cli/packages/dynamic-workflow/src/compiler/compile.ts:95-132`；引擎见 `apps/zcode-cli/packages/dynamic-workflow/src/engine/engine.ts:80-96`                                     |
| `dynamic-workflow-runtime`       | DWF 沙箱、NDJSON 父子进程协议                                          | `apps/zcode-cli/packages/dynamic-workflow-runtime/src/harness.ts:1-7`、`221-267`                                                                                                            |
| `node-repl-host`                 | JavaScript REPL、Browser/CUA broker 的 MCP 宿主                        | `apps/zcode-cli/packages/node-repl-host/src/server.ts:192-250`                                                                                                                              |
| `debug`                          | 调试支持                                                               | CLI 中保持独立包，运行数据不作为业务事实源                                                                                                                                                  |
| `telemetry`                      | Agent/模型/工具观测                                                    | `runPrompt` 创建与关闭 telemetry 的顺序见 `apps/zcode-cli/packages/cli/src/prompt-command.ts:209-219`、`478-482`                                                                            |
| `swift-bridge`                   | macOS Swift 原生能力适配                                               | CLI 跨平台原生辅助包，不是 Windows 启动主链                                                                                                                                                 |
| `office-runtime`                 | 文档、PDF、演示、表格共享运行时                                        | 各 Office 插件共享的包；桌面预装工具进程与其协作                                                                                                                                            |
| `design-plugin`                  | 设计模式插件                                                           | 与 `packages/design-runtime` 的浏览器设计能力分离                                                                                                                                           |
| `browser-use-plugin`             | Browser Use 工具和浏览器会话插件                                       | 主进程执行边界见 `packages/desktop/src/main/index.ts:618-715`                                                                                                                               |
| `zcode-cua-plugin`               | Computer Use 插件                                                      | MCP 宿主接入见 `apps/zcode-cli/packages/node-repl-host/src/server.ts:200-216`                                                                                                               |
| `documents-plugin`               | 文档能力、技能与 UI                                                    | 与 `office-runtime` 同属 Office 插件族                                                                                                                                                      |
| `pdf-plugin`                     | PDF 能力与技能                                                         | 与预装 PDF 工具链协作                                                                                                                                                                       |
| `presentations-plugin`           | 演示文稿能力与技能                                                     | 与预装 Office 工具链协作                                                                                                                                                                    |
| `spreadsheets-plugin`            | 表格能力与技能                                                         | 与预装 Office 工具链协作                                                                                                                                                                    |
| `visualize-plugin`               | 可视化能力与技能                                                       | 插件化提供，不改变 Core 会话所有权                                                                                                                                                          |
| `zcode-guide-plugin`             | 使用指导与示例命令                                                     | `/workflow` 已迁入内建代码，不再依赖该插件提供（`apps/zcode-cli/packages/bootstrap/src/builtin-workflow-command.ts:5-15`）                                                                  |
| `zcode-site-plugin`              | ZCode 站点相关插件能力                                                 | 独立插件包                                                                                                                                                                                  |
| `plugin-creator-plugin`          | 插件创建辅助                                                           | 插件化作者工具                                                                                                                                                                              |
| `skill-creator-plugin`           | 技能创建辅助                                                           | 插件化作者工具                                                                                                                                                                              |
| `superpowers-plugin`             | 扩展工作方法与技能集合                                                 | 由插件发现层装载                                                                                                                                                                            |
| `restore-legacy-sessions-plugin` | 旧会话恢复                                                             | 由插件发现层装载                                                                                                                                                                            |
| `ios-simulator-plugin`           | iOS 模拟器插件                                                         | 非 Windows 主链                                                                                                                                                                             |
| `android-emulator-plugin`        | Android 模拟器插件                                                     | 独立设备插件                                                                                                                                                                                |

其中 `debug`、`telemetry` 及作者/插件/设备包的存在性和目录归类来自本次完整 `packages/*/package.json` 枚举；未逐函数展开的非核心插件标记为“插件包”，不推断其内部实现。CLI 工具包完整枚举为 `provider-regression`、`prompt-trajectory`、`typescript`；对应回归/轨迹命令见 `apps/zcode-cli/package.json:22-25`，共享 TS 配置不属于应用进程。

### 3.3 顶层支撑目录

| 目录                        | 角色                                       | 证据                                                                      |
| --------------------------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| `apps/dev-docs`             | 开发者文档与能力图应用                     | 根 `dev:docs`、`build:docs`（`package.json:17`、`46`）                    |
| `config`                    | Provider/默认配置来源                      | 构建期内置 Provider 配置由 `packages/server/src/entry-http.ts:12-16` 物化 |
| `scripts`                   | 开发、构建、原生依赖、架构、发布和验证工具 | 根脚本聚合见 `package.json:15-95`                                         |
| `patches`                   | pnpm 对上游依赖的受控补丁                  | 登记见 `package.json:146-156`                                             |
| `third-party`               | 内嵌/复制组件及上游资产清单                | 发行包会附带第三方通知（`scripts/build-zcode.mjs:189-195`）               |
| `docs`                      | 现行设计规格与架构契约                     | 模块职责的辅助来源；行为以源码复核                                        |
| `note`                      | 项目理解与构建验证记录                     | [既有索引](../../../note/index.md)                                        |
| `public`                    | 公共品牌与图像资源                         | 桌面应用图标的构建资源目录                                                |
| `harness/remote`            | 远程测试/承载辅助                          | 非产品业务状态所有者                                                      |
| `codebase-analyzer/reports` | 本次静态分析交付                           | [报告索引](index.md)                                                      |

## 4. 总体进程与依赖拓扑

```mermaid
flowchart TB
  subgraph HostOS["用户机器 / 远程主机"]
    subgraph Desktop["Electron Desktop"]
      Main["Main<br/>窗口、原生 IPC、进程监督<br/>packages/desktop/src/main/index.ts:2630"]
      Preload["Preload contextBridge<br/>packages/desktop/src/preload/index.ts:24-46"]
      Renderer["共享 React UI<br/>草稿、投影、临时状态<br/>packages/ui/src/Root.tsx:147-153"]
      Host["每窗口 Window Host<br/>服务、连接、attachment<br/>packages/desktop/src/host/index.ts:9-20"]
      Ext["Extension Host<br/>受控第三方扩展<br/>packages/desktop/src/main/extensionHostSupervisor.ts:142-167"]
      Scheduler["Scheduler<br/>定时与闲时调度<br/>packages/desktop/src/scheduler/index.ts:1-10"]
      Tools["Preinstalled Tools<br/>工具清单和准备<br/>packages/desktop/src/preinstalled-tools/mainBridge.ts:16-27"]
      Main --> Preload --> Renderer
      Main --> Host
      Main --> Ext
      Main --> Scheduler
      Main --> Tools
      Renderer <-- "MessagePort Channel RPC<br/>host/index.ts:2824-2865" --> Host
      Main <-- "postMessage<br/>desktopHostProcess.ts:179-199" --> Host
    end
    subgraph Agent["Agent 进程 / CLI Runtime"]
      Protocol["ZCode Protocol / V4<br/>stdio NDJSON、命令与主题"]
      Core["Core AgentRuntime<br/>会话正文、FIFO、工具、权限"]
      Store["CLI SQLite<br/>session/message/part/dwf_*"]
      Protocol --> Core --> Store
    end
    Host <-- "CLI app-server stdio<br/>zcodeAgentService.ts:7299-7303" --> Protocol
    subgraph Browser["Web / Mobile"]
      Web["共享 Root + Web Platform"]
    end
    Relay["外部 Relay<br/>鉴权、配对、转发"]
    Browser <-- Relay --> Main
    Main <-- "shared-host attachment" --> Host
    Browser <-- "普通 WebSocket /ws<br/>http.ts:369-383" --> Server["Hono Server"]
    Host <-- "/ws/host capability<br/>http.ts:385-403" --> Server
  end
  Core --> Model["Provider / 模型服务"]
  Core --> MCP["MCP / 插件工具"]
  Core --> DWF["DWF 沙箱与 actor 会话"]
```

**读图约束**：

- Main 的 `spawnHostProcess` 以 `utilityProcess.fork` 建 Host（`packages/desktop/src/main/desktopHostProcess.ts:179-199`、`289-311`），窗口创建时注入 Host 和各类回调（`packages/desktop/src/main/index.ts:2379-2457`）。
- Host 的 MessagePort 服务会包装成 `MessagePortProtocol → ChannelServer → Logging/NetworkTelemetryChannelServer`，然后给 Agent 服务加 attachment scope（`packages/desktop/src/host/index.ts:2824-2865`）。
- Core 的事实经协议事件进入 UI，而不是 Main 存第二份会话。V4 gateway 明确把命令副作用委托宿主 executor、把帧交给宿主出口（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/v4-gateway.ts:13-21`、`253-259`）。
- Scheduler 只读写任务索引，不拥有 Agent runtime；执行请求通过 Main 转给 Host（`packages/desktop/src/scheduler/index.ts:1-10`、`packages/desktop/src/main/desktopCronScheduler.ts:107-157`）。

## 5. 核心依赖方向

```mermaid
flowchart LR
  UI["ui / web"] --> Shared["shared"]
  UI --> Services["services 公开接口"]
  UI --> Client["client"]
  Desktop["desktop"] --> Services
  Desktop --> Client
  Desktop --> RPC["rpc"]
  Server["server"] --> Services
  Server --> RPC
  Services --> Shared
  Services --> Provider["provider"]
  ProviderNode["provider-node"] --> Provider
  Bootstrap["cli/bootstrap"] --> Core["cli/core"]
  Bootstrap --> Contracts["cli/contracts"]
  Bootstrap --> Adapters["cli/adapters"]
  Bootstrap --> Dynamic["dynamic-workflow"]
  Core --> Contracts
  Core --> SessionControl["session-control"]
  Core --> Dynamic
  Adapters --> Contracts
  DynamicRuntime["dynamic-workflow-runtime"] --> Dynamic
  TUI["cli/tui"] --> Contracts
  Plugins["官方与第三方插件"] -. "受控命令/技能/MCP/扩展" .-> Adapters
```

依赖通过端口和 schema 越界：例如 `JournalStorePort` 在 DWF 领域包定义，SQLite adapter 仅类型导入（`apps/zcode-cli/packages/adapters/src/storage/session-store/repositories/dwf-journal.ts:1-10`）；`ToolRegistry` 把工具转成模型可见 contract，隐藏内部 `execute`（`apps/zcode-cli/packages/core/src/tool/registry.ts:104-128`）；平台能力由 `IPlatformService` 注入，桌面实现收口到 `createDesktopPlatform`（`packages/desktop/src/renderer/src/desktopPlatform.ts:14-34`）。

`architecture-policy.yaml` 是模块分层和基线检查依据。以 session-control 为例，contract、domain、application 与公开入口被显式列出（`architecture-policy.yaml:17-26`）；`packages/services/src/session` 的公开 Repo 与迁移入口也单列（`architecture-policy.yaml:130-140`）。检查入口由 `scripts/architecture/architecture-check.mjs:15-26` 分派 context/adopt，常规检查在 `82-104` 输出违规状态。

## 6. 状态所有者与数据归属

| 状态/事实                  | 权威所有者                                      | 其他层持有的内容                             | 证据                                                                                                                                                                             |
| -------------------------- | ----------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 会话、消息、工具 part      | Core + CLI SessionStore                         | UI 的只读展示投影、短暂提交 overlay          | 消息/part 表见 `apps/zcode-cli/packages/adapters/src/storage/session-store/migrations.ts:50-71`；turn 结算见 `apps/zcode-cli/packages/core/src/runtime/methods/turn.ts:936-1004` |
| 输入接纳与执行顺序         | CLI `CommandInbox` 与 Core 队列                 | Renderer 只追踪未决 command                  | `command-inbox.ts:182-281`；`runtime-command-queue.ts:57-101`                                                                                                                    |
| 项目/窗口/连接归属         | Window Host                                     | Main 的进程映射；Renderer 的展示缓存         | Host 聚合从各 source 重建投影（`packages/desktop/src/host/windowHostControllerService.ts:142-176`）                                                                              |
| 原生窗口、进程和系统能力   | Electron Main                                   | Preload 暴露的受限方法                       | `packages/desktop/src/preload/index.ts:24-46`                                                                                                                                    |
| 草稿、选择、主题等局部交互 | UI store / Composer                             | 需要共享的设置经服务广播                     | `packages/ui/AGENTS.md:11-17`；草稿提交事务见 `packages/ui/src/v4/ConversationComposer.tsx:1612-1618`                                                                            |
| 工作流执行                 | `WorkflowEngine`                                | Run service 的内存注册表、journal 的持久事实 | 引擎状态见 `apps/zcode-cli/packages/dynamic-workflow/src/engine/engine.ts:80-177`；服务边界见 `apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-service.ts:9-38`   |
| 调度承诺                   | Scheduler + tasks-index SQLite                  | Main 的路由消息；Host 的执行结果             | `packages/desktop/src/scheduler/index.ts:87-118`                                                                                                                                 |
| 插件启用与市场安装         | 配置与插件存储；Host/CLI 解析                   | 已启用组件进入运行时目录                     | `apps/zcode-cli/packages/bootstrap/src/plugins.ts:561-595`、`731-890`                                                                                                            |
| Provider 目录              | `NodeProviderRegistryRuntime` / RegistryService | Session 固定一次提交的模型选择               | `apps/zcode-cli/packages/bootstrap/src/app/process-provider-registry-runtime.ts:143-188`                                                                                         |

### 6.1 双 SQLite 与文件存储

| 存储                  | 位置与主要事实                                                                                                 | 证据                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| CLI 会话库            | 默认 `~/.zcode/cli/db/db.sqlite`；session、message、part、todo、session_entry、permission、input_history 等    | `apps/zcode-cli/packages/adapters/src/storage/session-store/paths.ts:4-6`；`migrations.ts:23-119`                                   |
| DWF journal           | 同属 CLI 会话库，`dwf_run`、`dwf_actor`、`dwf_node`、`dwf_event`                                               | `apps/zcode-cli/packages/adapters/src/storage/session-store/migrations.ts:865-933`；仓储实现见 `repositories/dwf-journal.ts:86-138` |
| 桌面任务索引          | `{dataBaseDir}/.zcode/v2/tasks-index.sqlite`；tasks、task groups、automations、automation_runs、off_peak_tasks | `packages/services/src/paths.ts:258-260`；`packages/services/src/session/tasksDatabase/schema-v1.ts:3-148`                          |
| 设置与凭据            | `{dataBaseDir}/.zcode/v2`；凭据路径优先使用已分配的专用文件                                                    | `packages/services/src/paths.ts:89-110`                                                                                             |
| 旧任务快照            | `{appConfigDir}/sessions/{workspaceHash}/{taskId}.json`，另有 deleted 标记文件                                 | `packages/services/src/paths.ts:268-296`                                                                                            |
| CLI 插件与 agent 输出 | `{storageRoot}/cli/plugins` 与 `{cliStorageRoot}/agents`                                                       | `apps/zcode-cli/packages/bootstrap/src/app/paths.ts:5-20`                                                                           |
| 附件与大工具输出      | ArtifactStore 外部化，模型输入只保留引用                                                                       | `apps/zcode-cli/packages/bootstrap/src/app/input-facade.ts:103-144`                                                                 |

`dataBaseDir` 的优先级是 `setDataBaseDir()`、启动时捕获的 `ZCODE_DATA_BASE_DIR`、默认 home（`packages/services/src/paths.ts:56-87`）。Windows 安装目录被禁止作为数据根（`packages/services/src/paths.ts:210-231`）。

### 6.2 Workspace 身份

统一业务键是 `workspaceIdentity?.trim() || workspacePath`。任务库 hash 使用该键的 SHA-256 前 12 位（`packages/services/src/paths.ts:263-278`）；Host 的 source key 和 task key明确拼接该键（`packages/desktop/src/host/windowHostControllerService.ts:48-54`）。插件发现 additionally 把 `remoteSessionId` 纳入 scope（`apps/zcode-cli/packages/adapters/src/plugins/index.ts:158-170`），防止相同路径但不同远端会话共用材料。

## 7. 协议层次：四种通道不能混称

| 通道                    | 用途               | 序列化/边界                                                     | 证据                                                                                                                     |
| ----------------------- | ------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Renderer ↔ Host         | UI 服务 RPC        | MessagePort + 自有 Channel/VSBuffer；附件握手决定 client mode   | `packages/desktop/src/host/index.ts:2824-2865`                                                                           |
| Host ↔ Agent            | 会话与工具控制     | CLI app-server 的 stdout 为协议通道，普通 console 重定向 stderr | `apps/zcode-cli/packages/cli/src/main.ts:39-61`；V4 gateway 出口见 `v4-gateway.ts:253-259`                               |
| Desktop ↔ Source Server | 远程主机服务与转发 | `/ws/host` 使用一次性 capability，角色为 trusted-host-relay     | `packages/server/src/http.ts:385-403`；scope 见 `packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts:264-305` |
| Mobile ↔ Relay ↔ Host   | 远程配对和共享会话 | 外部 Relay 带 ACK 的转发；Host 建 replayable attachment         | `packages/web/src/main.tsx:1443-1521`；`packages/desktop/src/host/index.ts:2878-2957`                                    |

V4 的物理分片/重组位于独立传输边界；UI 的 `TopicWireFrameAssembler` 在帧交给监听器前完成解码（`packages/ui/src/v4/agentConversationTransport.ts:146-167`）。恢复/回放复用浏览器可运行的纯归约器，而不是重新实例化业务服务（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/replay.ts:1-12`）。

## 8. 架构模式与关键函数调用链

### 8.1 端口适配器与依赖注入

`createZCodeApp` 集中注入 storage、execution、filesystem、HTTP、model、permission、MCP、workflow、trace 等端口（`apps/zcode-cli/packages/bootstrap/src/app/create-app.ts:1055-1108`）。例如 DWF 引擎只依赖窄 `JournalStorePort`，SQLite 是替换实现；运行时不反向依赖 adapter（`apps/zcode-cli/packages/adapters/src/storage/session-store/repositories/dwf-journal.ts:1-10`）。

### 8.2 事件驱动与单一写入者

Core 的 `appendEvent` 驱动持久化和下游投影，终态先结算 goal/usage，再写 TurnComplete（`apps/zcode-cli/packages/core/src/runtime/methods/turn.ts:936-990`）。Headless 输出在常驻订阅与单轮回调之间二选一，防止一条事件写两次 NDJSON（`apps/zcode-cli/packages/cli/src/prompt-command.ts:324-351`）。

### 8.3 三层核心调用链：普通模型与工具

```mermaid
flowchart TD
  Input["用户文本 / 附件"] --> Facade["createInputFacade.sendInput<br/>input-facade.ts:197-250"]
  Facade --> Normalize["normalizePromptInput + externalizePromptAttachments<br/>input-facade.ts:197-221"]
  Normalize --> Admit["AgentRuntime.admitPrompt<br/>prompt-admission.ts:21-162"]
  Admit --> Queue["enqueueCancellableRuntimeCommand<br/>prompt-admission.ts:130-162"]
  Queue --> Turn["executeTurnCommand<br/>turn.ts:149-210"]
  Turn --> Loop["runRegularTurnLoop<br/>turn-loop.ts:68-284"]
  Loop --> Prepare["prepareRuntimeProviderRequest<br/>turn-loop.ts:211-249"]
  Prepare --> Step["runModelBackedTurnStep<br/>turn-model-step.ts:113-157"]
  Step --> Model["runModelTextRequest<br/>turn-model-step.ts:261-299"]
  Step --> Batch["executeToolCallsForModelStep<br/>turn-tools.ts:47-81"]
  Batch --> Schedule["scheduleTools<br/>runtime/methods/tools.ts:36-59"]
  Schedule --> Exec["ToolExecutor.executeSchedule<br/>executor/impl.ts:203-215"]
  Exec --> Permission["resolveToolPermission<br/>permission-flow.ts:132-215"]
  Permission --> Handler["工具 handler / 外部 adapter"]
  Handler --> Settle["settleToolResults<br/>turn-tools.ts:265-299"]
  Settle --> Loop
```

关键函数签名与异步边界：

| 函数                                                                           | 输入 → 输出                                         | 所有权/异步点                                                                                                                           |
| ------------------------------------------------------------------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `createInputFacade(deps): InputFacade`                                         | 显式依赖 → 会话输入门面                             | 先准备用户执行边界，再展开命令（`apps/zcode-cli/packages/bootstrap/src/app/input-facade.ts:60-63`、`197-226`）                          |
| `admitPrompt(input, attachments?, options?): Promise<PromptAdmissionReceipt>`  | 正文与固定执行参数 → started/queued/rejected        | reservation 与 FIFO 在 Core 内原子衔接（`apps/zcode-cli/packages/core/src/runtime/methods/prompt-admission.ts:21-26`、`107-162`）       |
| `runRegularTurnLoop(state): Promise<void>`                                     | 可变的本轮状态 → 多轮模型/工具步骤                  | 每次迭代可 drain 后台命令、刷新 MCP、compact、请求模型（`apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts:68-127`）        |
| `runModelBackedTurnStep(state, options): Promise<ModelStepResult>`             | 消息和工具契约 → continue/output_continuation/break | 用 telemetry span 包住单个模型步骤（`apps/zcode-cli/packages/core/src/runtime/methods/turn-model-step.ts:111-157`）                     |
| `executeToolCallsForModelStep(state, options): Promise<"continue" \| "break">` | 按 blockIndex 规范的工具调用 → 结算结果             | 先持久 pending part，再调度执行和写结果（`apps/zcode-cli/packages/core/src/runtime/methods/turn-tools.ts:47-86`、`121-184`、`265-299`） |

### 8.4 三层核心调用链：动态工作流

```mermaid
flowchart TD
  Command["/workflow 参数"] --> Builtin["resolveZCodeBuiltinPromptCommandInvocation<br/>builtin-prompt-command.ts:34-66"]
  Builtin --> Expand["expandBuiltinWorkflowCommandPrompt<br/>builtin-workflow-command.ts:32-65"]
  Expand --> Agent["正常 Agent turn + Skill<br/>create-app.ts:1120-1158"]
  Agent --> Tool["CreateWorkflow resolveInput / prepareApproval<br/>create-workflow.ts:351-441"]
  Tool --> Analyze["analyzeScript + 模型绑定 + 草稿<br/>create-workflow.ts:86-151"]
  Analyze --> Submit["dynamicWorkflowRunPort.submit<br/>create-workflow.ts:154-219"]
  Submit --> Compile["startNewRun + compileOnce<br/>dynamic-workflow-run-submit.ts:80-105、278-290"]
  Compile --> Launch["launchDynamicWorkflowRun<br/>dynamic-workflow-run-launch.ts:165-216"]
  Launch --> Harness["runWorkflowScript<br/>dynamic-workflow-runtime/harness.ts:221-267"]
  Harness --> Lower["createWorkflowProgram + lowerWorkflow<br/>dynamic-workflow/lowering/lower.ts:116-146"]
  Lower --> Sandbox["隔离 vm + NDJSON<br/>dynamic-workflow-runtime/child-source.ts:97-153"]
  Harness --> Engine["WorkflowEngine + AskScheduler<br/>dynamic-workflow/engine.ts:179-265"]
  Sandbox -->|"ask / world-read"| Scheduler["站点序号 + inputHash + actor FIFO<br/>engine/scheduler.ts:127-181"]
  Scheduler --> Journal["SQLite dwf_run/node/event<br/>adapters/.../dwf-journal.ts:86-138"]
```

这条链经过用户确认才启动运行。`CreateWorkflow` 的 `alwaysAsk` 适用于所有模式，允许选择仅限会话内的后续豁免（`apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:420-441`）。完整用户过程见[运行原理报告](02-operation-principles.md)和[工作流报告](03-workflow.md)。

## 9. 扩展、浏览器与后台进程的边界

### 9.1 插件能力不是单一执行环境

- 普通插件发现可同时产生 `commandRoots`、`skillRoots`、hooks 和 MCP servers（`apps/zcode-cli/packages/adapters/src/plugins/index.ts:185-203`、`251-303`）。待信任 workspace 插件不会解析这些可执行组件（同文件 `225-264`）。
- 命令来自 `.zcode/commands`、`.agents/commands` 和插件 roots，按 priority 升序先到先赢（`apps/zcode-cli/packages/adapters/src/commands/roots.ts:21-71`、`107-117`；`commands/index.ts:61-88`）。
- 插件技能的扫描禁止跟随符号链接，用户技能支持 symlink；隔离规则见 `apps/zcode-cli/packages/adapters/src/skills/scan.ts:20-27`、`58-99`。
- Extension Host 是单独 UtilityProcess，有环境变量白名单、代际、崩溃退避和存活探测（`packages/desktop/src/main/extensionHostSupervisor.ts:25-61`、`142-167`）。
- 插件 UI 沙箱由 Main 安装专用 scheme、preload 与注册表（`packages/desktop/src/main/index.ts:2630-2654`），不与普通 Agent 工具进程共享权限。
- `node-repl-host` 用 MCP `tools/list` 和 `tools/call` 暴露 REPL，按 session key 串行执行并建立调用账本（`apps/zcode-cli/packages/node-repl-host/src/server.ts:192-250`）。

### 9.2 Browser Use

Agent 的请求经 Host 到 Main 的 `runBrowserCommandOnView`。Chrome 扩展浏览器走专用 bridge；内嵌浏览器走 `BrowserGuestManager.execute`，同时维护窗口、workspace、session、tab 和 browser generation（`packages/desktop/src/main/index.ts:618-715`）。Guest 状态包含 `detached/attached/detaching/destroyed`、CDP 挂接、代际、请求和 tab 生命周期（`packages/desktop/src/main/browserView/browserGuestManager.ts:131-203`）。已经派发到浏览器后取消会标记副作用不确定，而不是宣称无副作用（`packages/desktop/src/main/browserView/browserGuestManager.ts:3140-3150`）。

### 9.3 Scheduler 与预装工具

Scheduler 的 `tick()` 防重入，分别认领 cron、manual 和 off-peak 到期项，再经 Main 路由 Host（`packages/desktop/src/scheduler/index.ts:87-118`）。预装工具进程先收 `initialize`，初始化完成前的请求暂存；启动前退出会停止重拉并结束等待，已初始化后的退出则不再自动 prepare（`packages/desktop/src/preinstalled-tools/mainBridge.ts:48-114`）。

## 10. 静态边界核对与限制

### 10.1 已核对的不变量

1. V4 命令按类型做 Zod payload 校验；需要 CAS 的命令必须携带 revision，行定向命令还要求 `baseLogEpoch`（`packages/shared/src/zcode-protocol-v4/command.ts:461-489`）。
2. `CommandInbox` 分离 key 级 gate 和 session 级 admission gate；在途命令不会被 settled LRU 提前淘汰（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/command-inbox.ts:197-281`）。
3. 工具输入经过 schema、工具专属校验、resolveInput、PreToolUse、权限和 handler，权限与 handler 共享归一化后的执行输入（`apps/zcode-cli/packages/core/src/tool/executor/call-runner.ts:320-375`、`377-506`）。
4. 工作流的新 run 和 resume 都只有引擎写 `dwf_run` 生命状态；service 不预先插行（`apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-service.ts:9-38`）。
5. 普通 `/ws` 固定 `web-remote-replayable`，可信 Host 走 `/ws/host` 的一次性能力门（`packages/server/src/http.ts:369-403`）。
6. 桌面 Preview 构建不自动连接正式版更新源；更新由构建 flavor 和 auto-update 开关共同决定（`packages/desktop/src/main/index.ts:2811-2841`）。

### 10.2 限制与未验证范围

- 本报告是源码静态分析，未启动 Electron、TUI、真实 Provider、MCP 服务器、SSH/WSL/Docker、手机浏览器，也未执行模型调用。
- 2,151 个 `packages/ui/src` 文件、854 个 Desktop E2E 文件及全部插件文件没有逐文件阅读；报告覆盖其分类、公共边界和代表链路。`manual-review/pending` 的 E2E 不计为已通过用例。
- 非核心插件的内部实现、每种模型供应商的错误恢复、每个设置页的按钮行为不在逐函数样本内；对应权威入口应由后续针对该功能的源码追踪补齐。
- `packages/desktop/src/main/index.ts`（3,280 行）、Host `index.ts`（4,782 行）和 `BrowserGuestManager`（4,883 行）是编排聚合文件；本次深读入口、消息路由和状态段，不声称已逐行覆盖所有浏览器/更新/平台分支。
- 本报告未生成 AI 替代方案或 Skill Blueprint，未修改产品源码。
