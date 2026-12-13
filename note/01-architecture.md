# 01 · 全局架构

> 基线与阅读方法见[索引](index.md)。本文件描述当前包依赖、进程拓扑、状态所有权和架构治理。

## 1. 系统分层

ZCode-Modefied 由共享契约、Host 服务、产品壳、Agent 运行时和扩展运行时组成。`@zcode/ui` 只服务 Desktop/Web 等 React 壳；TUI 使用自己的 OpenTUI 组件树，不依赖该包。

```mermaid
graph TD
    SHARED["shared<br/>schema / identity / protocol"]
    SESSION["session-control<br/>独立用例核心"]
    RPC["rpc<br/>Channel / transport / proxy"]
    PROVIDER["provider + provider-node<br/>模型配置与 Registry"]
    SERVICES["services<br/>Host 业务与 Node 装配"]
    CLIENT["client<br/>RemoteServiceAccess"]
    UI["ui<br/>React / stores / V4 projection"]
    DESKTOP["desktop<br/>Electron shell"]
    WEB["web + web-share<br/>浏览器壳"]
    SERVER["server + server-cli<br/>HTTP/WS / daemon"]
    CLI["apps/zcode-cli<br/>contracts / core / adapters / bootstrap"]
    PLUGINS["plugin-api + design-runtime<br/>+ office-runtime + official plugins"]
    AUX["dev-docs / stream-animate<br/>e2e-report / share-ui"]

    SHARED --> SESSION
    RPC --> SHARED
    PROVIDER --> SHARED
    SERVICES --> SHARED
    SERVICES --> RPC
    SERVICES --> PROVIDER
    CLIENT --> SERVICES
    CLIENT --> RPC
    UI --> SERVICES
    DESKTOP --> UI
    DESKTOP --> CLIENT
    DESKTOP --> SERVICES
    DESKTOP --> SERVER
    WEB --> UI
    WEB --> CLIENT
    SERVER --> SERVICES
    CLI --> SHARED
    CLI --> PROVIDER
    PLUGINS --> SHARED
    AUX --> UI
```

精确依赖以各 manifest 为准。`session-control` 自身仅依赖 zod；`shared/app-control` 依赖它的公开契约，因此上图表达运行时协作，不能据此推断所有源码文件都形成循环 import。[session-control manifest](../packages/session-control/package.json)、[shared manifest](../packages/shared/package.json)。

## 2. Desktop 进程拓扑

```mermaid
graph TD
    MAIN["Electron Main<br/>窗口 / native / 调度 / 转发"]
    RENDERER["Renderer<br/>React + local UI state"]
    HOST["Window Host utilityProcess<br/>每主窗一个"]
    SCHEDULER["Cron Scheduler utilityProcess<br/>App 级"]
    EXTENSION["Extension Host utilityProcess<br/>App 级唯一"]
    PREINSTALL["Preinstalled Tools utilityProcess<br/>每个发布身份一个"]
    CHAT["chat CLI<br/>无项目共享或项目独立"]
    LANES["plugin / MCP-status 控制面 CLI"]
    REMOTE["Source Server daemon<br/>Supervisor + Core + remote CLI"]

    MAIN <-- "Electron IPC" --> RENDERER
    MAIN <-- "postMessage control" --> HOST
    RENDERER <-- "MessagePort + @zcode/rpc" --> HOST
    MAIN <-- "postMessage" --> SCHEDULER
    MAIN <-- "postMessage + port pairing" --> EXTENSION
    EXTENSION <-- "MessagePort + @zcode/rpc" --> HOST
    MAIN <-- "postMessage" --> PREINSTALL
    HOST <-- "stdio NDJSON" --> CHAT
    HOST <-- "stdio NDJSON" --> LANES
    HOST <-- "SSH/WSL/Docker + HTTP/WS" --> REMOTE
    SCHEDULER --> HOST
```

| 进程               | 数量与生命周期                       | 唯一职责                                                                             |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------------------------ |
| Main               | 单例；创建窗口和 App 级子进程        | 窗口、原生操作、进程监督、MessagePort 转移、远控 attachment 调度；不拥有会话业务状态 |
| Renderer           | 每个主窗及特殊窗口各自实例           | 路由、草稿、展示投影、滚动/焦点/面板；经 hooks 和 service proxy 访问能力             |
| Window Host        | 每个主窗一个；窗口销毁时有界释放     | `createLocalServices`、本地/远程连接注册表、项目与任务路由、attachment、CLI 选择     |
| Agent CLI          | 按运行归属与 lane 分配               | 会话、turn、工具、权限、事件、V4 projection 和命令裁决                               |
| Cron Scheduler     | App 级单例；首个本地 DB ready 后启动 | 定时/闲时任务认领与派发；执行交给 Window Host                                        |
| Extension Host     | App 级唯一；Main 监管并可重启        | 执行扩展代码、拥有运行状态和插槽动态值；经 Window Host 能力网关访问 App              |
| Preinstalled Tools | 每个发布身份一个                     | 下载/校验/安装文档工具，维护 installation.json 与 Agent 入口                         |
| Source Server      | 每个远端数据环境一个 daemon          | R2 Supervisor/Core 生命周期、远程 Workspace Agent 与 HTTP/WS ingress                 |

源码证据：[Host 创建](../packages/desktop/src/main/desktopHostProcess.ts)、[本地服务装配](../packages/services/src/node.ts)、[扩展监管](../packages/desktop/src/main/extensionHostSupervisor.ts)、[预装工具规格](../docs/preinstalled-tools/README.md)、[R2 Server 规格](../docs/architecture/r2-server-cli-and-daemon.md)。

## 3. CLI 运行归属：共享不等于身份合并

`ZCodeAgentProcessManager` 先固定业务 `workspaceKey`，再计算物理 `processKey`。本地无项目 workspace 可使用 `shared-local-tasks`；项目、远端、插件管理和 MCP 状态探测使用各自归属或 lane。

```mermaid
flowchart LR
    A["warmup / createSession / sendText"] --> B{"已有 RuntimeBinding?"}
    B -- 是 --> C["复用原 processKey 与 client"]
    B -- 否 --> D["读取项目关联与 lane"]
    D -->|本地无项目| E["shared-local-tasks"]
    D -->|项目或远端| F["workspaceKey 独立 CLI"]
    D -->|管理/状态探测| G["独立控制面 lane"]
    E --> H["逻辑 workspace 独立<br/>cwd / config / session / queue"]
    F --> H
    G --> I["控制面隔离"]
```

关键规则：

- 活跃归属在物理进程存活期间固定；移动项目、关闭 pane、停止 session 不触发热迁移。
- 一个物理 client 只有一个请求 ID 空间和一组监听；session/workspace/topic 必须显式登记路由，不能回落到首次目录。
- 共享启动由同一 Promise 合并；释放逻辑 workspace 不取消其他 workspace 的启动，也不回收共享进程。
- 旧进程树未确认退出前不建立下一代；故障使全部绑定 workspace 的旧订阅和 pending 失效，不自动重放输入。
- Windows 使用创建时归入 Job Object 的原生宿主；macOS/Linux 使用进程组与登记成员边界。

实现与规格：[ProcessManager](../packages/services/src/zcode-agent/zcodeAgentProcessManager.ts)、[共享 CLI](../docs/shared-task-cli.md)、[运行时边界](../docs/agents/runtime-boundaries.md)。

## 4. 通信协议栈

| 链路                                       | 内容                                    | 信封/协议                                      | 通道                                       |
| ------------------------------------------ | --------------------------------------- | ---------------------------------------------- | ------------------------------------------ |
| Renderer ↔ Window Host                     | Service API、V4 command/query/subscribe | 自有二进制 `@zcode/rpc`                        | MessagePort                                |
| Renderer ↔ Main                            | 平台与窗口操作                          | Electron channel + schema                      | Electron IPC                               |
| Main ↔ Host/Scheduler/Extension/Preinstall | 生命周期、配对、调度                    | typed `{type,...}`                             | `postMessage`，必要时转移 MessagePort      |
| Host ↔ Agent CLI                           | V4 与少量 legacy 操作                   | ZCode Protocol JSON                            | stdio NDJSON                               |
| Host ↔ Source Server                       | Service API、V4 载荷                    | `@zcode/rpc` + HTTP capability                 | SSH/WSL/Docker 字节通道 + loopback HTTP/WS |
| Mobile ↔ Relay ↔ Main                      | 配对、app payload、RPC fragments        | Relay V2 + acknowledged `rpc-frame`            | WebSocket                                  |
| Extension ↔ Window Host                    | 清单/贡献表、受限能力调用               | `extension-host` / `extension-window` channels | MessagePort                                |

[RPC 分层源码](../packages/rpc/src/index.ts)、[通信分层说明](../docs/architecture/communication-protocol-layers.md)、[V4 协议说明](../docs/zcode-protocol.md)。

### 两套协议不可混用

- `@zcode/rpc` 解决任意服务调用与事件订阅，使用类型标签、VQL、13 字节流式帧头以及 Channel request/event。
- ZCode Protocol 解决 Agent 语义，stdio 上是一行一个 JSON；V4 在逻辑上定义 command、snapshot、delta、topic 和恢复水位。
- V4 wire 还提供自己的 physical fragment、CRC32、assembly 与限额；手机 Relay V2 另有一层 raw RPC fragment/ACK。两层分片服务于不同传输，不能互相替代。

## 5. CLI 内部分层

```mermaid
graph BT
    CONTRACTS["contracts<br/>ports / events / errors / tool schema"]
    CORE["core<br/>session / turn / permission / runtime"]
    ADAPTERS["adapters<br/>fs / exec / http / sqlite / model / MCP"]
    BOOTSTRAP["bootstrap<br/>composition / app-server / V4 gateway"]
    CLI["cli + tui<br/>入口与终端呈现"]
    PLUGINS["official plugins + office-runtime<br/>能力包"]
    CONTRACTS --> CORE
    CONTRACTS --> ADAPTERS
    CORE --> BOOTSTRAP
    ADAPTERS --> BOOTSTRAP
    BOOTSTRAP --> CLI
    BOOTSTRAP --> PLUGINS
```

- `contracts` 提供跨边界类型与 schema；CLI contracts 使用 zod 3，外层 shared 使用 zod 4，schema 在 provider 边界转换为 JSON Schema。
- `core` 表达领域状态机和副作用意图；具体文件、网络、进程、SQLite 与模型 SDK 由 `adapters` 执行。
- `bootstrap` 是 composition root，负责运行时创建、协议服务、插件播种和 V4 gateway。
- `cli` 负责参数与进程边界；`tui` 负责终端呈现。Desktop/Web 复用同一 core，但 UI 技术栈不同。

[CLI 架构规格](../apps/zcode-cli/docs/design/v2/architecture.md)、[CLI 入口](../apps/zcode-cli/packages/cli/src/main.ts)、[zod 边界](../apps/zcode-cli/packages/cli/scripts/build.mjs)。

## 6. 状态所有权

| 状态                                               | 权威 owner                                  | 其他层的合法持有                               |
| -------------------------------------------------- | ------------------------------------------- | ---------------------------------------------- | -------------- | ------------------------------ |
| conversation rows、phase、queue、interaction、goal | CLI runtime / ProductProjection             | UI 只读投影与短期 optimistic overlay           |
| 已接受输入顺序                                     | CLI `CommandInbox` + runtime queue          | Host 只路由；Renderer 只保留 pending 对账      |
| workspace 业务身份                                 | `workspaceIdentity?.trim()                  |                                                | workspacePath` | 物理 processKey 是独立分配结果 |
| 项目、任务 membership、组织态                      | Window Host Controller + tasks-index        | CLI 提供活性摘要；UI join 两类事实             |
| 本地/远程连接与 remoteSessionId                    | Window Host registry                        | Main 只转发控制与端口；不保存连接池            |
| Source Server 与 Profile                           | Host 持久目录 + 远端 install.json           | Renderer 只读快照和写意图                      |
| Provider Registry                                  | Provider runtime / RegistryService          | CLI 接收 revision 化镜像；secret 不进 snapshot |
| Extension 静态声明                                 | Window Host extensions-service              | Renderer/Extension Host 接收 revision 化快照   |
| Extension 运行状态与动态插槽值                     | Extension Host                              | Host/Renderer 保存最近快照，不另建权威副本     |
| 预装工具安装状态                                   | Preinstalled Tools 进程及 installation.json | Main/UI 只读完整状态投影                       |
| 手机选中态、浏览器导航                             | Mobile Web shell                            | Desktop/Main 不把它当作任务事实                |

## 7. Workspace 与 Source 身份

```mermaid
flowchart TD
    PATH["workspacePath<br/>文件 / cwd / Git / 展示"] --> IO["实际 IO"]
    ID["workspaceIdentity"] --> KEY["workspaceKey<br/>identity.trim() || workspacePath"]
    PATH --> KEY
    KEY --> BINDING["session / cache / queue / DB / request"]
    SOURCE["sourceServerId<br/>远端 install.json"] --> REMOTEID["remote:server:<id>:<path>"]
    REMOTEID --> KEY
    REMOTEID --> SEAM["Source Server identity seam"]
    SEAM --> CANON["远端 canonical storage key<br/>迁移兼容"]
```

统一构造函数在[remote-workspace-identity.ts](../packages/shared/src/remote-workspace-identity.ts)，统一 key 规则在[task-realtime-core.ts](../packages/shared/src/task-realtime-core.ts)。R3 的控制端身份不含线路；远端 canonical key 只服务历史兼容，不下沉为 Desktop 的第二身份。[R3 身份与映射](../docs/architecture/r3-source-server-remote-architecture.md)。

## 8. 架构治理

当前策略登记 **154 个模块**：138 个 managed、16 个 legacy。全局默认源文件上限 800 行、契约上限 300 行、公开方法上限 12 个，并检查依赖方向、深导入、循环、domain IO 和未纳管新文件。

managed 模块的标准文件为 `module.ts`、`contract.ts`、`contract.example.ts`、`CONTRACT.md`。`architecture:adopt` 登记模块并生成骨架；App 业务单测退役后不再生成 `contract.test.ts`。检查只覆盖已登记规则，legacy 模块和运行时事件语义仍需规格、E2E 或目标包测试证明。

证据：[架构策略](../architecture-policy.yaml)、[治理技能](../.agents/skills/architecture-governance/SKILL.md)、[App 测试规格](../docs/testing/unit-test-quality.md)。
