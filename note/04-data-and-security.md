# 04 · 数据与安全边界

> 本文件归纳数据落点、迁移、凭据、权限和传输安全。路径中的 `~` 仅表示用户数据基目录的简写；实际解析由运行环境和 `ZCODE_DATA_BASE_DIR` 决定。

## 1. 数据目录与权威

| 数据           | 默认位置或 owner                                                 | 说明                                                                   |
| -------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------- |
| App 配置根     | `~/.zcode/v2/`                                                   | `getAppConfigDir()`；设置、凭据、tasks-index、Source/扩展等 Host 数据  |
| 设置           | `~/.zcode/v2/setting.json`                                       | 读写队列、代际与原子替换；损坏隔离后恢复默认                           |
| 凭据           | `~/.zcode/v2/credentials.json` 或显式分配文件                    | 文件锁覆盖 read-modify-write；支持系统安全存储适配，损坏不静默覆盖     |
| Host 任务索引  | `~/.zcode/v2/tasks-index.sqlite`                                 | 任务/项目组织态、automation/off-peak、Source alias 与 migration ledger |
| CLI 会话库     | 默认 `~/.zcode/cli/db/db.sqlite`                                 | session/message/part、event、input、usage、workflow 等；可由配置覆盖   |
| 官方插件       | `~/.zcode/cli/plugins/`                                          | installed records、marketplaces、versioned cache、持久 data            |
| 扩展授权与审计 | `~/.zcode/v2/extensions/`                                        | grants.json 与 audit；Window Host extensions-service 所有              |
| Gen UI 输出    | 会话专用输出目录                                                 | Agent 生成 HTML 与 widget state；不写项目 workspace                    |
| 预装工具       | `~/.zcode/preinstalled-tools/<发布身份>/`                        | bin、tools/<toolId>/versions、installation.json、staging               |
| 日志与诊断     | `~/.zcode/cli/log`、`~/.zcode/cli/rollout`、feedback/export 目录 | 高频 debug 受运行形态限制；敏感字段脱敏                                |

路径解析集中在[services/paths.ts](../packages/services/src/paths.ts)、[CLI 会话存储路径](../apps/zcode-cli/packages/adapters/src/storage/session-store/paths.ts)和[预装工具规格](../docs/preinstalled-tools/README.md)。`ZCODE_DATA_BASE_DIR` 改变 App 数据根，不一定改变 CLI 对用户 HOME 指令文件的解析，二者不能混用。

## 2. 持久化分层

```mermaid
graph TD
    subgraph Host["Window Host / Source Core"]
        S1["setting.json<br/>UI 与 App 设置"]
        C1["credentials.json<br/>账号与连接凭据"]
        T1["tasks-index.sqlite<br/>项目/任务/来源/调度"]
    end
    subgraph CLI["Agent CLI / Session Store"]
        S2["session + message + part"]
        E2["event store + session_input + command facts"]
        W2["todo / usage / input history / workflow"]
    end
    subgraph Extension["插件与扩展"]
        P1["installed_plugins.json<br/>plugin cache + data"]
        G1["grants + audit"]
        W1["widget/document stores"]
    end
    T1 --> P["V4 活性摘要与列表 join"]
    S2 --> P
    E2 --> P
```

- Host tasks-index 与 CLI session DB 是不同权威，不能用一方覆盖另一方。
- `sessions-index` 只携带活性摘要；pin/archive/group/unread 等组织态仍由 Host 任务索引提供，客户端执行 join。
- `session` 存元信息，`message` 存角色与配置，`part` 存文本/reasoning/tool/file/patch 等内容块；运行中 map 不直接当作持久事实。
- `session_input` 与 command facts 用于幂等、ACK 对账和重启后 discarded 裁决，不构成跨重启自动执行队列。

证据：[Host migrations](../packages/services/src/session/tasksDatabase/migrations.ts)、[CLI session persistence](../apps/zcode-cli/docs/design/v2/session-persistence.md)、[SqliteSessionStore](../apps/zcode-cli/packages/adapters/src/storage/session-store/sqlite-session-store.ts)。

## 3. SQLite 迁移与恢复

共享 `@zcode/shared/sqlite-migrations` 定义迁移输入、备份、单事务应用、checksum 和恢复接口。[契约](../packages/shared/src/sqlite-migrations/contract.ts)

```mermaid
flowchart TD
    A["串行 admission"] --> B["读取 migration ledger"]
    B --> C{"已应用且 checksum 一致?"}
    C -- 是 --> D["跳过或继续后续 migration"]
    C -- 否/不一致 --> E["按 touched tables 备份"]
    E --> F["单事务执行 apply"]
    F --> G["记录 migration + checksum"]
    G --> H["提交并返回 backup/result"]
    F -- 失败 --> I["回滚并抛出原始错误"]
    E -- 空间不足且允许 --> F
```

约束：

- 已发布 SQL/checksum 输入不可修改；TS 迁移不能使用 `function.toString()` 作为哈希输入，避免 Electron/SEA 改变函数字节。
- Host 使用 `tasks_schema_migration`，并区分 base、controller-remote、source-server scope，避免给另一端创建无关表。
- 备份按 touched tables 计算；恢复属于停用业务写者后的工程操作，不在正常请求中隐式执行。
- 新索引或数据回填需要独立 migration ID，不能修改已冻结迁移。
- Host DB 启动与 CLI session DB 准备分阶段上报，启动失败不能伪装为 ready。

## 4. Provider 配置与 Secret

Provider 由 Built-in、Account、Personal 和 Model rules 合成，最终只把可执行模型发布到 Registry。[resolver](../packages/provider/src/resolver.ts)

- Built-in release 有 bundled/active 候选、endpoint 隔离缓存和远端同步租约；网络请求期间不持有控制文件锁。
- Personal repository 使用文件锁、原子写、内容 revision 和跨进程变更检测。
- Account entitlement、账号 current、provider enabled、model enabled、schema issue 分别参与 executable 判定；可展示不等于可执行。
- Host 将 revision 化 Registry 同步给 CLI；session 当前模型和运行态仍由 CLI 持有。
- API key、JWT、连接密码、secret option 不进入 conversation snapshot、普通日志或扩展贡献表。
- R3 Provider Provisioning 是本机到远端的单向下发；设置页始终绑定本地 Environment，远端不是第二份可编辑配置权威。

证据：[Provider Node runtime](../packages/provider-node/src/provider-config-runtime.ts)、[远端同步](../packages/provider-node/src/zcode-builtin-remote-synchronizer.ts)、[R3 Provider 决策](../docs/architecture/r3-source-server-remote-architecture.md)。

## 5. 连接与协议安全

### Host capability 与 ingress

- 普通 `/ws` 固定为 terminal-client；旧 client-mode header 不能提升权限。
- `/ws/host` 先验证短期、一次性 host capability，再提供 trusted-host-relay。capability 默认 TTL 30 秒，消费无论成功、过期或重放都先删除。[hostCapability.ts](../packages/server/src/hostCapability.ts)
- R3 ingress 还要求远端 `run/ingress-token`；它由 Transport 读取并用于 HTTP/WS，不进入控制端日志。
- server-info、compatibility、membership commit 均在返回服务前完成；失败必须关闭尚未转移所有权的 socket。

### V4 与 Relay 限额

| 边界                      | 当前限制                                                      |
| ------------------------- | ------------------------------------------------------------- |
| V4 physical frame         | 1 MiB，包含 envelope                                          |
| V4 logical assembly       | 16 MiB / 1,024 片；32 并发、32 MiB staging、30 秒             |
| Subscriber buffer         | 500 ops / 1 MiB，超限 snapshot                                |
| Relay raw logical message | 16 MiB / 64 片                                                |
| Relay outer JSON          | 每片不超过 1 MiB；解析前检查未压缩 UTF-8                      |
| Relay replay              | 每 bridge/direction 32 MiB / 45 秒                            |
| commands/query            | 每批最多 64 个 key                                            |
| pending-command registry  | 24 小时；普通输入可保存重发材料，敏感 interaction 只存 digest |

V4 限额见[core.ts](../packages/shared/src/zcode-protocol-v4/core.ts)，Relay 限额与 ACK 语义见[远控架构](../docs/web-remote-control/web-remote-control-architecture.md)。

## 6. 插件、扩展与页面权限

### 普通插件与官方插件

- CLI 负责安装记录、官方 seed、能力发现和 MCP/hook/skill/command 执行；官方包从 workspace 或 SEA asset 播种到版本化 cache，运行时不直接从 workspace 执行。
- 每个 definition 声明必需文件、版本、默认启用和 host MCP 归属；缺必需文件时拒绝生成残缺缓存。
- 卸载集中清理安装记录、cache、最终安装的 data、普通配置和 secret；更新保留 data，最终卸载删除。
- workspace hook trust、MCP trust 与插件启用是不同判定；官方来源或市场声明不自动授予任意能力。

[官方定义](../apps/zcode-cli/packages/bootstrap/src/app/official-plugin-definitions.ts)、[seed 实现](../apps/zcode-cli/packages/bootstrap/src/app/bundled-plugins.ts)、[插件兼容规格](../apps/zcode-cli/docs/design/v2/plugin-compat.md)。

### MCP Apps / Gen UI / Extension

| 形态               | 执行位置与能力                          | 主要边界                                                                    |
| ------------------ | --------------------------------------- | --------------------------------------------------------------------------- |
| MCP Apps UI Plugin | 插件 MCP 服务 + 沙箱页面                | Desktop 本地工作区；页面经受审 API 调服务，业务数据归插件                   |
| Gen UI             | Agent 生成 HTML，宿主沙箱展示           | 仅 widget state、追问和 Tweak；无 Node、任意文件或通用 MCP 调用             |
| Extension Host     | App 级唯一扩展进程                      | 只经 Window Host 能力网关；不直连 Renderer/CLI，不支持远程 workspace        |
| design-runtime     | 内置浏览器 guest 注入 + Host 源文件适配 | 页面事件全部限额校验；源文件只在路径/元素匹配与 expected-content 通过后改写 |

Extension 能力经过清单声明、用户授权、输入 schema、审计四道边界。Renderer 与 Window Host 只保存最近贡献快照，不获得扩展进程任意执行能力。[扩展规格](../docs/plugins/extension-host.md)、[design-runtime 契约](../packages/design-runtime/src/CONTRACT.md)。

## 7. Computer Use 与文档工具

- 开源 `@zcode/zcode-cua` 是 API-compatible placeholder。运行时、broker RPC、Helper install/launch/verify、PiP 和原生 addon 均 fail-closed；不能据此宣称具备桌面控制能力。[占位实现](../packages/zcode-cua/index.js)
- Browser Use 通过内置浏览器、node_repl 和受控桥接提供独立能力，需要可用浏览器资源。
- 预装工具只由专用进程写 installation.json 与 bin。资源经大小、SHA-256、路径/链接、展开字节和运行检查；下载中断或校验失败不发布。
- Python/qpdf/Pandoc/Poppler/LibreOffice 的入口由“安装记录 + Agent 开关”推导；Host 在 Agent spawn 时一次性注入 PATH，之后不随界面状态暗中改变。
- office-runtime 的 MCP server 和 panel 是官方插件资产；查看面板不替代文档库或预装资源的事实源。

## 8. 日志与诊断

- UI 使用[logger.ts](../packages/ui/src/logger.ts)；Agent/session/runtime 服务使用[serviceLogger.ts](../packages/services/src/logger/serviceLogger.ts)。
- 高频协议帧、part delta、stream chunk 使用 debug；生产生命周期使用 info；可恢复异常使用 warn；崩溃、握手和鉴权失败使用 error。
- stdio 的 stdout 只承载协议；普通 console 与依赖日志在进程入口改道 stderr，避免破坏 NDJSON 或二进制帧。
- Relay/Main 不记录原始 payload；扩展日志缓冲最多 2,000 条，单条 message 最多 4 KiB；secret、完整用户正文和不必要路径不进入日志。
- 排障记录应包含 commit、版本、workspace identity、remoteSessionId、connection/generation、commandId 和 traceId，但不包含凭据。

[CLI 入口日志边界](../apps/zcode-cli/packages/cli/src/main.ts)、[扩展日志契约](../packages/shared/src/extension-host/logs.ts)、[第三方材料与许可边界](../third-party/README.md)。
