# 运行方式与进程传递详卷

**基线**：产品源码 `b10127cf3fd048c11b3bb442ef43864a24ce4da7`；本轮只新增分析文档。  
**用途**：逐一说明 CLI、Desktop、Web、手机、Source Server、远程后端、插件宿主、沙箱和辅助进程的入口、输入、控制通道与退出路径。  
**证据**：所有路径相对于 `F:/Github/repo/ZCode`；未执行启动命令。

## 1. 运行形态总表

| 形态                  | 真实入口与启动方式                                                   | 业务进程所有权                                        | 输入/输出通道                                           | 证据                                                                                                             |
| --------------------- | -------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| CLI 开发态            | `pnpm --dir apps/zcode-cli dev` → `tsx src/main.ts`                  | 当前终端进程内创建 Core                               | stdin/stdout/stderr；app-server 时 stdout 专用于 NDJSON | `apps/zcode-cli/packages/cli/package.json:15-23`                                                                 |
| CLI 普通 bundle       | `zcode` / `zcode-modefied` → `dist/zcode.cjs`                        | 同终端进程                                            | 同上                                                    | `apps/zcode-cli/packages/cli/package.json:6-15`                                                                  |
| CLI headless          | `-p/--prompt` 或 `--target` → `runPrompt`                            | 单进程 App；后台工作在退出前 settle                   | text、json 或 stream-json                               | `apps/zcode-cli/packages/cli/src/run.ts:635-672`；`prompt-command.ts:353-465`                                    |
| CLI TUI               | 无位置参数或 `tui` → `runTuiCommand`                                 | `createTuiSubmitPrompt` 管理 App                      | OpenTUI、stdin/stdout、事件订阅、权限请求               | `apps/zcode-cli/packages/cli/src/tui-command.ts:18-31`、`70-119`                                                 |
| CLI 协议服务          | `app-server` 或 `agent-server` → `runZCodeProtocolCommand`           | 进程级 Registry、SessionResidentPool、多个会话 record | stdin/stdout NDJSON，日志 stderr                        | `apps/zcode-cli/packages/cli/src/run.ts:261-303`、`682-690`                                                      |
| CLI SEA               | Node 可执行文件内嵌 `zcode.cjs` 与资产；DWF 通过隐藏子命令自 re-exec | 单文件 Agent；DWF 另起进程                            | 同 CLI；子进程参数不走常规 parseArgs                    | `apps/zcode-cli/packages/cli/scripts/build-sea.mjs:144-208`；`apps/zcode-cli/packages/cli/src/run.ts:359-363`    |
| Desktop 开发态        | `dev-desktop-env` 准备资产和 Agent → tsup watch + Vite + Electron    | Main、每窗口 Host、辅助进程、Agent                    | Electron IPC、MessagePort、stdio                        | `scripts/dev-desktop-env.mjs:103-125`；`packages/desktop/scripts/dev.mjs:42-67`、`93-122`                        |
| Desktop 打包态        | electron-builder → Main `out/main/index.js`                          | 同开发态；Agent 用 Electron 的 Node 模式运行 bundle   | 同开发态                                                | `packages/desktop/package.json:7`；`zcodeAgentProcessManager.ts:416-439`                                         |
| Desktop 字节码实验    | 构建 Agent bytecode，并设置 `ZCODE_DESKTOP_AGENT_BYTECODE=1`         | Agent 入口切到 `zcode.bytecode.cjs`；存储准备仍走 JS  | 同 app-server                                           | `zcodeAgentProcessManager.ts:357-380`；`scripts/dev-desktop-env.mjs:75-77`                                       |
| Web 开发态            | `pnpm dev:web` 并行 Server 与 Vite Web                               | Server 内服务图 + 按需 Agent                          | 浏览器 WebSocket `/ws`                                  | `package.json:16`；`packages/server/src/http.ts:369-383`                                                         |
| Web 发行态            | 发行 runner `--web` → 子进程 `server/entry-http.js` + 静态 Web       | runner 管理 Server；Server 管 Agent                   | HTTP 静态文件、WS、鉴权 token                           | `scripts/zcode-distribution/runner.mjs:170-209`                                                                  |
| 手机/Web 远控         | `/remote/v4` → 账号/QR/设备选择 → Relay → Desktop Host               | 复用桌面 Host、App 和会话                             | Relay envelope、ACK protocol、replayable V4             | `packages/web/src/web-remote-control/app/webRemoteControlEntry.ts:97-118`；`packages/web/src/main.tsx:1443-1541` |
| Source Server 前台    | `zcode-modefied serve` → 当前 CLI 内 Supervisor → fork Core          | Supervisor 持锁和控制端点，Core 持服务与 Agent        | 本机控制 IPC；Core loopback HTTP/WS；父子 IPC           | `packages/zcode-server-cli/src/cli.ts:488-525`；`server-core/core.ts:88-116`                                     |
| Source Server daemon  | `serve --daemon` → OS service 或 detached Supervisor                 | 已有 ready/starting daemon 优先复用                   | 同上                                                    | `packages/zcode-server-cli/src/cli.ts:302-335`、`366-486`                                                        |
| Source Server 代理    | `proxy-stdio` → 连接 ready daemon 的本机端口                         | 不另建 Core                                           | 原样 pipe 字节，不加 framing                            | `packages/zcode-server-cli/src/server-core/proxyStdio.ts:24-87`                                                  |
| SSH/WSL/Docker 工作区 | 对应 backend → detect → 可选 deploy → exec → hello/ack → RPC         | Window Host 管连接；远端 Host 管 Agent                | 后端流 → ISocket → Channel RPC                          | `packages/server/src/remote/connect.ts:120-169`、`172-236`                                                       |
| 已存在 Source Server  | `kind:"server"` 不走部署 backend；走 Host → `/ws/host`               | 远端 Supervisor/Core 保持所有权                       | ingress token、一次性 capability、WS                    | `packages/server/src/remote/create-backend.ts:6-36`；`packages/zcode-server-cli/src/server-core/http.ts:263-331` |
| 插件宿主              | CLI 入口先识别 plugin-host，跳过整套 Agent 求值                      | 单独插件/MCP 子进程                                   | stdio MCP；父进程端口保活                               | `apps/zcode-cli/packages/cli/src/main.ts:21-28`、`74-79`、`114-119`                                              |
| 动态工作流沙箱        | Node 或 SEA 子命令执行生成的 `.mjs`                                  | 父 Run service + WorkflowEngine 管生命周期            | 子进程 stdin/stdout NDJSON；stderr 有界收集             | `apps/zcode-cli/packages/dynamic-workflow-runtime/src/harness.ts:289-332`                                        |
| Extension Host        | Main 监管器 fork 唯一扩展进程；按需牵到 Window Host                  | ExtensionRegistry 管激活，Host 管声明                 | parentPort 控制；MessagePort 业务                       | `packages/desktop/src/extension-host/index.ts:1-6`、`44-84`                                                      |
| 预装工具进程          | Main fork；初始化后按命令准备/同步/删除工具                          | PreinstalledToolsCoordinator                          | `postMessage` + requestId                               | `packages/desktop/src/preinstalled-tools/process.ts:58-100`、`102-159`                                           |
| 数据/存储 Worker      | Main 包内的独立 Worker 入口                                          | Main 持有服务和 Worker 生命周期                       | Node Worker 消息                                        | 入口清单见 `packages/desktop/tsup.config.ts:255-265`、`355-359`                                                  |

## 2. CLI 进程入口的精确分派

### 2.1 入口保护先于普通参数解析

```mermaid
flowchart TD
  Argv["process.argv.slice(2)"] --> Name["按角色设置进程名<br/>cli/main.ts:18-28"]
  Name --> Sanitize["清洗 NODE_ENV、代理、证书与敏感透传<br/>main.ts:29-38"]
  Sanitize --> Role{"特殊角色?"}
  Role -->|storage-migrate / prepare-storage| Storage["保留角色，不修改整个 Host 进程名"]
  Role -->|plugin-host| Plugin["runPluginHostCommand，直接返回<br/>main.ts:74-79"]
  Role -->|protocol / TUI| Boundary["安装 stdout/console/error 边界<br/>main.ts:39-61"]
  Role --> SEA["ensureSeaRuntimeTools + provider runtime env<br/>main.ts:64-89"]
  SEA --> Run["动态 import run.js → run(context)<br/>main.ts:91-98"]
  Run --> Internal{"隐藏角色?<br/>run.ts:314-367"}
  Internal -->|storage| Migrate["只迁移存储，输出 storageMigrationReport"]
  Internal -->|internal search| Search["runEmbeddedSearchCli"]
  Internal -->|DWF child| Child["runDwfChildCommand，绕过严格普通参数"]
  Internal -->|hooks| Hooks["runHooksCommand"]
  Internal -->|常规| Parse["parseGlobalArgs → run.ts:369-381"]
```

错误在入口写 stderr 并置退出码 1；`finally` 才执行生命周期收尾（`apps/zcode-cli/packages/cli/src/main.ts:99-121`）。app-server 不能把普通依赖日志写进 stdout，否则 NDJSON 传输损坏（同文件 `44-49`）。

### 2.2 全部已注册全局参数

参数注册统一在 `apps/zcode-cli/packages/cli/src/arguments.ts:3-118`。下表列出定义、实际归一化和使用边界；“已注册”不表示对任意子命令有效。

| 参数                                      | 类型/值                         | 实际语义与约束                                                   | 证据                                                                |
| ----------------------------------------- | ------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| `--help`, `-h`                            | boolean                         | 全局帮助；早于会话创建                                           | `arguments.ts:8-11`；`run.ts:521-524`                               |
| `--json`                                  | boolean                         | 兼容的 JSON 总结开关；显式 `--output-format text` 可覆盖         | `arguments.ts:12-14`；`prompt-command.ts:46-57`                     |
| `--output-format`                         | `text` / `json` / `stream-json` | 非法值直接失败；stream-json 逐事件输出 NDJSON                    | `arguments.ts:15-17`；`run.ts:131-144`；`prompt-command.ts:59-61`   |
| `--no-color`                              | boolean                         | 禁止 CLI 颜色                                                    | `arguments.ts:18-20`；`run.ts:117-128`                              |
| `--no-browser`                            | boolean                         | 登录不自动打开浏览器                                             | `arguments.ts:21-23`；`run.ts:693-700`                              |
| `--browser-use`                           | 仅 `headless`                   | 创建 CLI Browser Runtime；仅 prompt/target/TUI                   | `arguments.ts:24-26`；`run.ts:168-172`、`539-549`                   |
| `--browser-executable`                    | path string                     | 指定浏览器；必须同时 `--browser-use=headless`                    | `arguments.ts:27-29`；`run.ts:421-425`                              |
| `--browser-state`                         | path string                     | 显式浏览器状态文件                                               | `arguments.ts:30-32`；`run.ts:613-632`                              |
| `--no-browser-state`                      | boolean                         | 禁用状态恢复；与显式 path 经校验互斥                             | `arguments.ts:33-35`；`run.ts:426-436`                              |
| `--prompt`, `-p`                          | string                          | headless 正文；空字符串拒绝                                      | `arguments.ts:36-39`；`prompt-command.ts:88-91`                     |
| `--memory-bench`                          | boolean                         | 只与单个 `-p` 搭配；要求 Project Memory 可用                     | `arguments.ts:40-42`；`run.ts:531-537`；`prompt-command.ts:292-294` |
| `--attach`                                | 可重复 string                   | headless 附件；按扩展名推成 image/video/pdf/file                 | `arguments.ts:43-46`；`prompt-command.ts:337-346`、`485-491`        |
| `--cwd`                                   | path string                     | 统一解析本次工作目录                                             | `arguments.ts:47-49`；`run.ts:587-597`                              |
| `--locale`                                | 已支持 UI locale                | 非法 locale 失败，不影响系统区域回退                             | `arguments.ts:50-52`；`run.ts:146-150`、`383-390`                   |
| `--resume`                                | sessionId                       | 指定恢复会话                                                     | `arguments.ts:53-55`；`run.ts:438-445`                              |
| `--continue`, `-c`                        | boolean                         | 恢复当前目录最近根会话                                           | `arguments.ts:62-65`；`run.ts:438-445`                              |
| `--target`                                | 非空目标文本                    | 转换为 `/goal ...` headless 输入                                 | `arguments.ts:56-58`；`run.ts:180-206`、`655-672`                   |
| `--target-replace`                        | boolean                         | 生成 `/goal replace ...`；必须配 `--target`                      | `arguments.ts:59-61`；`run.ts:180-200`                              |
| `--force`, `-f`                           | boolean                         | 插件等破坏性管理操作的显式确认                                   | `arguments.ts:66-69`；`run.ts:117-128`                              |
| `--mode`                                  | build/edit/plan/yolo/guarded    | 非法值失败；headless 缺省 yolo                                   | `arguments.ts:76-78`；`run.ts:152-166`                              |
| `--verbose`                               | boolean                         | 错误附带 cause/stack 或更多诊断                                  | `arguments.ts:79-81`；`prompt-command.ts:466-477`                   |
| `--version`, `-v`                         | boolean                         | 打印 CLI 版本并返回                                              | `arguments.ts:82-85`；`run.ts:526-529`                              |
| `--prepare-storage`                       | boolean                         | 协议入口只准备存储                                               | `arguments.ts:86`；`run.ts:261-303`、`684-690`                      |
| `--stdio`                                 | boolean                         | 协议客户端/启动模式的注册参数；角色由位置命令共同决定            | `arguments.ts:87-89`；`run.ts:682-690`                              |
| `--surface`                               | terminal/desktop                | 仅 prompt/target/app-server/agent-server；转 PresentationSurface | `arguments.ts:90-92`；`run.ts:174-178`、`509-519`                   |
| `--workflow-mode`                         | disabled/onDemand/alwaysOn      | 独立 CLI 缺省 disabled；仅 prompt/target/TUI                     | `arguments.ts:93-95`；`workflow-mode.ts:10-16`、`39-50`             |
| `--toolsearch-mode`                       | auto/native/local/off           | 决定工具搜索暴露；仅 prompt/target/TUI                           | `arguments.ts:70`；`run.ts:465-472`、`566-585`                      |
| `--total-tokens-reminder`                 | on/off                          | 是否启用本轮 token 提醒；非法值失败                              | `arguments.ts:71`；`run.ts:473-482`                                 |
| `--agent-always-background`               | on/off                          | 缺省 on；Agent 子代理默认后台                                    | `arguments.ts:72`；`run.ts:483-493`                                 |
| `--force-mcs`                             | boolean                         | 强制 mid-conversation system 模式；限 prompt/target/TUI          | `arguments.ts:73-75`；`run.ts:566-585`；`prompt-command.ts:265-277` |
| `--all`, `-a`                             | boolean                         | 插件管理旗标，透传 plugins command                               | `arguments.ts:96-101`；`run.ts:74-82`                               |
| `--available`                             | boolean                         | 插件可用项过滤                                                   | `arguments.ts:102-104`；`run.ts:74-82`                              |
| `--keep-data`                             | boolean                         | 卸载保留 per-plugin data                                         | `arguments.ts:105-107`；`run.ts:74-82`                              |
| `--scope`, `-s`                           | string                          | 插件 user/workspace 管理范围                                     | `arguments.ts:108-111`；`run.ts:74-82`                              |
| `--sparse`                                | 可重复 string                   | Marketplace sparse 子目录                                        | `arguments.ts:112-115`；`run.ts:74-82`                              |
| `--disallowedTools`, `--disallowed-tools` | 逗号/空白分隔或等号形式         | 先提取再 parse；去重，兼容 `web_search` → `WebSearch`            | `arguments.ts:137-188`、`234-239`                                   |

`--target` 与 `--prompt` 互斥，`--resume` 与 `--continue` 互斥；对应失败发生在建 App 前（`apps/zcode-cli/packages/cli/src/run.ts:438-445`、`504-507`）。

### 2.3 CLI 位置命令全集

| 命令                          | 进入的实现                                  | 证据                                        |
| ----------------------------- | ------------------------------------------- | ------------------------------------------- |
| 无位置参数                    | `commandName` 缺省为 `tui`                  | `apps/zcode-cli/packages/cli/src/run.ts:84` |
| `help` / `version`            | 本地输出                                    | `run.ts:675-681`                            |
| `doctor`                      | 输出 CLI/runtime/packaging 诊断             | `run.ts:691-692`；实现 `216-258`            |
| `app-server` / `agent-server` | `runZCodeProtocolCommand`                   | `run.ts:682-690`                            |
| `login` / `logout`            | 本地账号流程                                | `run.ts:693-702`                            |
| `commands`                    | 自定义命令发现与详情                        | `run.ts:703-704`                            |
| `plugin` / `plugins`          | 插件市场与安装管理                          | `run.ts:705-713`                            |
| `skills`                      | 技能目录管理                                | `run.ts:714-715`                            |
| `tui`                         | 终端 UI                                     | `run.ts:716-730`                            |
| `hooks`                       | 在常规 parse 前进入 hooks trust 管理        | `run.ts:365-367`                            |
| `storage-migrate`             | 只开启动迁移存储，不启动 Provider/MCP/Agent | `run.ts:314-344`                            |
| `__internal-search`           | 内嵌搜索进程入口                            | `run.ts:346-353`                            |
| 隐藏 DWF child                | 自 re-exec 沙箱入口                         | `run.ts:359-363`                            |
| 隐藏 plugin-host              | 只加载插件宿主依赖                          | `main.ts:74-79`                             |
| 未知位置命令                  | stderr + 帮助 + 1                           | `run.ts:731-735`                            |

## 3. Agent 命令选择与进程所有权

### 3.1 命令解析优先级

```mermaid
flowchart TD
  Target["Workspace target"] --> Env{"ZCODE_AGENT_SERVER_COMMAND 存在?<br/>zcodeAgentProcessManager.ts:442-455"}
  Env -->|是| Explicit["显式 command + JSON args + cwd override"]
  Env -->|否| Repo{"找到 monorepo dist 或 src+tsx?<br/>:357-393"}
  Repo -->|是| Dev["当前源码或 dist；Electron 需要 ELECTRON_RUN_AS_NODE=1"]
  Repo -->|否| Electron{"Electron runtime 且有 Node bundle?<br/>:416-439"}
  Electron -->|是| Packaged["Electron executable + bundled zcode.cjs"]
  Electron -->|否| Native["已部署 native binary<br/>:395-414"]
  Explicit --> Surface["桌面时规范化 --surface 参数<br/>:470-499"]
  Dev --> Surface
  Packaged --> Surface
  Native --> Surface
```

`resolveDefaultZCodeAgentCommand` 的完整优先级为显式环境、repo dist/src、Electron 打包 Node bundle、已部署 native（`packages/services/src/zcode-agent/zcodeAgentProcessManager.ts:442-467`）。字节码被显式选择但文件缺失时直接报错，不回退成 JS（同文件 `357-380`）。

### 3.2 进程映射与单飞启动

`ZCodeAgentProcessManager` 分离 workspace key、真实 processKey、binding flight、启动单飞和 runtime generation（`packages/services/src/zcode-agent/zcodeAgentProcessManager.ts:542-560`）。同一 workspace 的 pending binding 复用；本地共享会话可以绑定 `SHARED_TASK_RUNTIME_KEY`，带远程 identity 的目标不进入此判断（同文件 `612-661`）。每次可用 runtime 带独立 identity；generation 大于 1 时发 restart，让订阅方清旧状态（同文件 `675-694`）。

空闲回收在 RPC 归零后重新计时；启动中的 storage 等待或 pending operation 也阻止回收（同文件 `719-761`）。这类进程回收与 CLI 内 SessionResidentPool 是两层，不应把进程空闲误当成会话删除。

## 4. Desktop 启动与渲染传递

### 4.1 开发启动的就绪屏障

`dev-desktop-env.mjs` 先运行 Desktop pre-dev，再构建 Agent，可选构建 bytecode，最后运行 `dev:runtime`（`scripts/dev-desktop-env.mjs:103-125`）。`dev.mjs` 必须等 main、host、preload、extension-host 四个 marker 和主 bundle 全齐，再探测 Vite 的 localhost/IPv4/IPv6 地址（`packages/desktop/scripts/dev.mjs:12-19`、`42-91`）。

Windows 下 Electron 直接 kill；其他平台先向独立进程组发 SIGTERM，超时强杀进程树，避免开发包装进程退出后 Electron 残留（`packages/desktop/scripts/dev.mjs:129-180`）。

### 4.2 Main → Preload → Renderer 的真实端口转移

```mermaid
sequenceDiagram
  participant Main as Electron Main
  participant Host as Window Host UtilityProcess
  participant Preload as Preload isolated world
  participant Renderer as React Root
  Main->>Host: utilityProcess.fork + InitLocal
  Main->>Preload: MessageChannel / port 转移
  Preload->>Renderer: window.postMessage + transfer MessagePort
  Renderer->>Renderer: handleServicePortMessage 校验消息类型<br/>renderer/main.tsx:293-340
  Renderer->>Host: connectViaMessagePort → ChannelClient
  Host-->>Renderer: Initialize → service proxy 可用
  Renderer->>Renderer: Root 注入 services + IPlatformService<br/>renderer/main.tsx:342-398
```

MessagePort 不经 contextBridge 传原生方法，而用 `window.postMessage` 转移（`packages/desktop/src/renderer/src/main.tsx:159-168`）。重复初始化通过 `appInitialized` 防 HMR/reload 重挂 root（同文件 `166-171`）。远端 service port 可先缓存，等本地 base services 就绪后再注册；release 只释放同一次 attachment（同文件 `229-275`、`311-326`）。

Renderer 的服务解析优先 remoteSessionId 对应 session；远端未就绪返回明确的 disconnected 代理，而不是错误回落到本机 Host（`packages/ui/src/hooks/useWorkspaceServices.tsx:23-74`）。跨 workspace 查询的本地分片继续使用注册的 base services，避免当前远端 tab 污染本地数据（同文件 `129-147`）。

### 4.3 平台能力传递

桌面 `createDesktopPlatform` 将 `IPlatformService` 方法映射到受限的 `window.zcode`（`packages/desktop/src/renderer/src/desktopPlatform.ts:14-34`）。Web 的同名能力按浏览器能力实现或明确拒绝；例如手机创建临时文本附件通过平台代理回桌面，而不是在浏览器里伪造本机路径（`packages/web/src/platform/index.ts:20-39`）。Web 远控页面也不能反过来发起新的远程连接（同文件 `43-70`）。

## 5. Web 发行 runner 的参数与进程传递

`runner.mjs` 对非 `--web` 调用改写 `process.argv[1]` 后导入真实 Agent，保留 TTY 和原参数；只有 `--web` 才启动 Server 子进程（`scripts/zcode-distribution/runner.mjs:252-270`）。

| Web 参数               | 解析与控制                                             | 证据                                     |
| ---------------------- | ------------------------------------------------------ | ---------------------------------------- |
| `--host`               | 缺省 127.0.0.1；非 loopback 默认启用 token             | `runner.mjs:34-43`、`55-59`、`101-110`   |
| `--port`               | 0–65535 整数；0/未指定时自动选择空闲端口               | `runner.mjs:61-68`、`113-129`、`170-175` |
| `--workspace`          | 解析为绝对路径，同时作为 Server cwd 和默认 workspace   | `runner.mjs:70-74`、`178-190`            |
| `--open` / `--no-open` | 缺省仅 loopback 自动打开；按平台调用 open/cmd/xdg-open | `runner.mjs:76-83`、`151-159`、`222-224` |
| `--token`              | 使用调用者给定 token 并强制鉴权                        | `runner.mjs:84-90`、`170-190`            |
| `--no-token`           | 显式清空继承的 `ZCODE_SERVER_AUTH_TOKEN`               | `runner.mjs:91-94`、`188-190`            |

Server 子进程收到 `PORT`、静态 Web 根、workspace、Agent entry/args 和 token；runner 将 stdout/stderr 转发给终端，并在退出或信号时回收（`scripts/zcode-distribution/runner.mjs:178-209`、`226-249`）。

## 6. Source Server 全运行方式

### 6.1 Server CLI 路由

| 命令                                 | 行为与副作用                                         | 证据                                                |
| ------------------------------------ | ---------------------------------------------------- | --------------------------------------------------- |
| `version` / `--version`              | 直接输出 Server 版本，不委托 Agent                   | `packages/zcode-server-cli/src/cli.ts:125-132`      |
| `serve`                              | 前台 Supervisor；`--daemon` 走 daemon 复用/注册/拉起 | `cli.ts:186-189`、`295-335`                         |
| `serve --supervisor`                 | 当前进程成为 Supervisor，不再次注册 daemon           | `cli.ts:302-304`、`488-510`                         |
| `stop`                               | 控制端点 stop；`--wait` 必须等真正退出               | `cli.ts:189-194`                                    |
| `restart`                            | 生命周期锁内停止并重启整棵进程树                     | `cli.ts:194-206`                                    |
| `status` / `running-tasks`           | 控制端点只读查询                                     | `cli.ts:207-209`                                    |
| `update`                             | 生命周期锁内准备/应用候选 release；支持 archive      | `cli.ts:210-238`                                    |
| `uninstall`                          | 生命周期锁内守卫、确认和卸载                         | `cli.ts:240-249`                                    |
| `migrate retry --path`               | 必须绝对路径，重试 workspace identity 迁移           | `cli.ts:175-184`                                    |
| `proxy-stdio` / `server proxy-stdio` | 连接 ready daemon 并纯字节转发                       | `cli.ts:133-173`；`server-core/proxyStdio.ts:24-87` |
| 无命令或未知命令                     | 委托现有 Agent CLI，不吞掉 Agent 参数                | `cli.ts:136-138`、`251-253`                         |

生命周期命令先规范化物理 server root，避免同一目录的 symlink 别名派生第二份 control endpoint（`packages/zcode-server-cli/src/cli.ts:139-146`）。`--server-root` 只允许一次且必须绝对路径（同文件 `274-292`）。

### 6.2 daemon 的服务与 fallback

`serve --daemon` 先探测已有 Supervisor；ready/starting 一律复用，starting 必须等 ready（`packages/zcode-server-cli/src/cli.ts:320-335`）。服务管理器不可用或装载失败时可进入 detached fallback；fallback fork `serve --supervisor --server-root ...`， detached、stdio ignore、unref 并断开 CLI IPC（同文件 `366-435`）。

等待 ready 超时时，CLI 自己 fork 的 fallback 会被强杀并 reap；OS service 由系统 owner 管理，不越权停止（同文件 `456-486`）。失败诊断合并已有 Supervisor、本次启动记录与 service 状态，而不是只返回超时（同文件 `437-475`）。

### 6.3 Supervisor → Core

Supervisor 启动先 `releaseManager.ensure`、取 data-root lock、执行未完成更新恢复、读取 current release、建 control server，再 launch Core（`packages/zcode-server-cli/src/supervisor/supervisor.ts:137-167`）。启动失败按 Core/control 的实际残留情况停止、关端点、持久状态后再释放锁（同文件 `168-215`）。

Core 初始化服务、活动追踪、ingress token 和 loopback HTTP，再向 Supervisor 发 ready；随后用心跳和 task-activity 上报执行事实（`packages/zcode-server-cli/src/server-core/core.ts:88-173`）。Supervisor 的 control 请求全集为 ping、status、running-tasks、stop、runtime-identity、prepare-update、apply-update、prepare-uninstall、confirm-uninstall（`packages/zcode-server-cli/src/contracts.ts:118-130`）。

状态枚举为 starting、ready、stopping、stop-failed、stopped、crashed、crash-loop-stopped、updating、uninstalling、uninstalled（`packages/zcode-server-cli/src/contracts.ts:31-42`）。Core 消息全集为 ready、heartbeat、task-activity、shutdown-ack、fatal、exit（同文件 `153-176`）。

### 6.4 Core HTTP/WS 与 stdio 的区别

Core 默认 loopback，拒绝未鉴权的非 loopback 监听（`packages/zcode-server-cli/src/server-core/http.ts:220-241`）。ingress token 使用固定时间比较，未认证仅返回最小 server-info（同文件 `263-295`）。`/ws/host` 另需一次性 capability；普通 `/ws` 为 replayable（同文件 `296-331`）。

旧 stdio 模式则先发送一行 `zcode-hello`，在 10 秒内等 hello-ack，完成 schema 校验后把同一缓冲中剩余的 RPC 字节重新 unshift 给流，再建服务（`packages/server/src/entry-stdio.ts:47-60`、`114-152`）。这不是 Supervisor 控制 IPC，也不是 V4 hello/clientHello，三者在详卷中分别处理。

## 7. 远程工作区传递链

```mermaid
sequenceDiagram
  participant UI as Desktop Renderer
  participant Host as Window Host
  participant Backend as SSH / WSL / Docker Backend
  participant Server as Remote stdio Server
  participant Agent as Remote app-server
  UI->>Host: RemoteTarget + workspace identity
  Host->>Backend: createRemoteBackend(target)
  Backend->>Backend: detect + 平台/架构校验<br/>remote/connect.ts:181-187
  Host->>Backend: 可选 deployServer + exec<br/>connect.ts:194-205
  Backend->>Server: 启动远程服务
  Server-->>Host: stdout zcode-hello + 版本/平台/arch/pid
  Host->>Server: stdin zcode-hello-ack<br/>remote/handshake.ts:65-89
  Host->>Server: SocketProtocol → ChannelClient RPC
  Server->>Agent: 按 workspace 拉起 app-server
  Agent-->>UI: Core 事件经 Server/Host 到 UI
```

`createRemoteBackend` 对 SSH 动态加载 SSHBackend 并读取指定私钥，WSL/Docker 各自动态加载；`server` 类型明确没有部署 backend（`packages/server/src/remote/create-backend.ts:6-36`）。远程环境变量只挑选白名单中的产品环境、OAuth 和灰度字段（`packages/server/src/remote/connect.ts:59-93`）。

连接取消会释放尚未发布的 backend；如果连接恰在取消时成功，也立即 dispose（`packages/server/src/remote/connect.ts:120-169`）。后端 disconnect 与流 close 汇合到同一个关闭通知，关闭时同步结束 stdin、释放 client/protocol/reverse server（同文件 `237-280`）。

## 8. 辅助进程与 Worker 入口

| 进程/Worker          | 消息与控制                                                | 异常与退出                                                                   | 证据                                                                                          |
| -------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Extension Host       | Main 控制 init/attach/probe/dispose；业务只走牵线端口     | 5 分钟最多 3 次自动重启；1s/2s/4s；dispose 内 deactivate                     | `packages/desktop/src/extension-host/index.ts:44-84`；`main/extensionHostSupervisor.ts:25-36` |
| 预装工具             | initialize/get-state/command/dispose；按 requestId 回状态 | 初始化失败退出；Main 初始化前失败不无限重启；已初始化后可不自动 prepare 重启 | `packages/desktop/src/preinstalled-tools/process.ts:102-159`；`mainBridge.ts:97-114`          |
| Scheduler            | Main 与 Scheduler 的 dispatch/result/wake/dispose         | 20s tick 防重入；无 Host 为 transient                                        | `packages/desktop/src/scheduler/index.ts:87-118`；`main/desktopCronScheduler.ts:107-199`      |
| Main 存储扫描 Worker | `storageScanWorker`、`zcodeDataSizeWorker` 为独立构建入口 | 归 Main 生命周期管理                                                         | `packages/desktop/tsup.config.ts:255-265`                                                     |
| 数据库准备 Worker    | `host/tasksStorageWorker` 与 Host 分开打包                | 在 Host 数据库启动边界内交接                                                 | `packages/desktop/tsup.config.ts:355-359`；`packages/desktop/src/host/index.ts:4164-4204`     |
| DWF 沙箱             | lowered payload 写入文件，stdio NDJSON 调 `__host`        | 启动失败由引擎 stopped(interrupted)；结算后 first-wins 清理子进程            | `apps/zcode-cli/packages/dynamic-workflow-runtime/src/harness.ts:289-332`、`360-448`          |
| REPL/插件 MCP        | tools/list、tools/call；按 session key 串行               | abort + timeout + disposed 检查                                              | `apps/zcode-cli/packages/node-repl-host/src/server.ts:217-290`                                |

## 9. SEA 与打包形态的执行差异

SEA 构建把 TUI 资产、官方插件、内建技能、运行工具和 Playwright/Provider 配置写进资产清单，再由 Node `--experimental-sea-config` 生成 blob（`apps/zcode-cli/packages/cli/scripts/build-sea.mjs:144-208`）。Node 可执行文件必须存在 SEA fuse 标记；postject 从当前包向上定位，适配 pnpm hoisting（同文件 `70-87`、`111-123`）。

Windows 注入前处理原 Authenticode 签名；Mac 按目标决定签名处理；host target 用隔离 storage root 做 `--version` smoke（同文件 `211-259`）。这些属于构建脚本的实现，不是本轮新执行的验证。

普通 Node DWF 子进程可接收 `--max-old-space-size`；SEA 主程序不解释 Node CLI 旗标，因此改为隐藏子命令导入入口文件（`apps/zcode-cli/packages/dynamic-workflow-runtime/src/harness.ts:130-146`）。两种形态共享 childMain 与 NDJSON 协议（`dynamic-workflow-runtime/src/child-source.ts:1-9`）。

## 10. 关闭与退出传递总图

```mermaid
flowchart TD
  Signal["用户停止 / 关窗 / Ctrl+C / 断连 / 更新"] --> Layer{"所属层"}
  Layer -->|单 Turn| Stop["V4 stop → Core foreground execution<br/>校验 executionId，暂停 active goal"]
  Layer -->|CLI App| AppClose["关事件订阅 → App close → Browser → telemetry → Registry"]
  Layer -->|Window| Window["Main 关窗策略 → Host disposal → Agent EOF/进程树"]
  Layer -->|Remote| Remote["client/protocol/reverse server dispose → stdin EOF → 远端服务收尾"]
  Layer -->|Desktop App| Desktop["prepareAppQuit → Host/Scheduler/Extension/Preinstalled → 退出"]
  Layer -->|Source Server| Core["Core 清 HTTP/WS/服务 → shutdown-ack/exit → Supervisor 释放锁与 control"]
  Stop --> Events["终态事件与队列门更新"]
  AppClose --> Events
  Window --> Events
  Remote --> Events
  Desktop --> Events
  Core --> Status["Supervisor 状态与 status.json"]
```

V4 stop 会先校验目标执行代际，不匹配时 noop；停止后 active goal 进入 paused，队列保持 held（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/session-flow.ts:305-371`）。CLI 关闭顺序见 `apps/zcode-cli/packages/cli/src/prompt-command.ts:157-169`、`478-482`。Core 关闭顺序见 `packages/zcode-server-cli/src/server-core/core.ts:174-207`。

## 11. 入口覆盖边界

本卷枚举了当前源码中的产品入口、CLI 全局参数与位置命令、Source Server CLI/control 命令、Agent 命令选择、各跨进程传输和退出方式。每个第三方插件自己的 CLI/设备命令不在 Agent 主入口表内，其组件进入插件/MCP/扩展边界。各函数内部的全部局部变量转换见[数据流详卷](05-data-flows.md)，每项状态裁决见[控制流详卷](06-control-flows.md)。
