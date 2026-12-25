# 内置 Source Server 套件影响简报

> 基线：分支 `docs/codebase-analysis-note`，版本 4.2.0，日期 2026-12-25。主规格见 [R3 Source Server 架构 §5.3](../architecture/r3-source-server-remote-architecture.md)，打包入口见 [桌面打包参数](../electron/desktop-bundle.md)。

## Feature Summary

| 字段     | 内容                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------- |
| 开发意图 | 生产构建的 Desktop 内置 `linux-x64` 的 Source Server 发行包，远端首装、更新与重连不再访问 CDN        |
| 能力     | `capability.remote-environment-compatibility`                                                        |
| 变更层级 | `commit-effect`（release 来源）、`validation`（包内缺少目标时的失败）                                |
| 操作模式 | planning                                                                                             |
| 主要种子 | `resolveSourceServerReleaseAsset`、`resolveRemoteAssetDirs`、`remoteAssetDirsSchema`、`stageRelease` |
| 范围之外 | SSH 表单界面、CDN 默认根、手机远控 Relay、远端 Agent 的模型请求路径、其余三个平台的套件              |

## UI Surface Matrix

| 用户场景               | UI 入口              | 共享实现                                                                             | 展示/草稿 owner                           | 默认/继承来源                   | 校验/gating                            | 提交动作                                                           | 权威 owner / 落点                                            | 模式边界                                              | 必须隔离的部分                |
| ---------------------- | -------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------- | ------------------------------- | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------- | ----------------------------- |
| 首次连接 SSH 远程      | 远程连接对话框       | `RemoteConnectionDialogContent`、`RemoteConnectionFields`、`useRemoteConnectionForm` | 表单草稿由 `useRemoteConnectionForm` 持有 | `assetInstallMode` 取表单保存值 | probe 平台范围；包内是否有目标 archive | `connectSourceServerTarget` → `resolveRelease` → `installOrUpdate` | Host `SourceServerConnectionManager`；远端 `~/.zcode/server` | 仅 Desktop 打包态；未打包与测试构建走 mock-cdn 或 CDN | 手机远控不发起安装            |
| 更新远端               | 设置的设备卡         | 设备管理的更新入口                                                                   | 操作状态由 Host 快照投影                  | 同上                            | running-task guard；降级需用户确认     | `updateSource` → `Manager.updateServer` → `resolveRelease`         | 同上                                                         | 同上                                                  | 本地 workspace 的更新不受影响 |
| 启动重连与断线恢复     | 启动恢复、设备卡重连 | `SourceServerConnectionManager` 的 `connectProfile`                                  | 无界面草稿                                | 静默可得的凭据                  | 同上                                   | `connectProfile` → `resolveRelease`                                | 同上                                                         | 同上                                                  | 不触发配置反向同步            |
| WSL 与 Docker          | 同一对话框           | `SourceServerTransportAdapter`                                                       | 同第一行                                  | `local-download-upload`         | 同上                                   | `installOrUpdate`                                                  | 发行版或容器内的 `~/.zcode/server`                           | 跳过系统服务注册                                      | 同上                          |
| 手机桥接远程 workspace | `/remote`            | shared-host attachment                                                               | 手机页面状态                              | 无                              | 无新增                                 | 无                                                                 | 既有窗口 Host attachment                                     | `web-remote-replayable`                               | 套件来源对手机不可见          |

## Shared And Divergent Behavior

| 关注点               | 各入口共享                                    | 有意保留的差异                                  | 对本次改动的意义                                  |
| -------------------- | --------------------------------------------- | ----------------------------------------------- | ------------------------------------------------- |
| UI/component         | 连接向导、设备卡、错误展示组件                | 不改界面                                        | `assetInstallMode` 选项保留，内置模式下不决定来源 |
| Option source        | 无新增候选                                    | 内置目标由构建常量决定                          | 界面不暴露内置范围，缺失时通过失败原因说明        |
| Default/inheritance  | 包内没有 descriptor 时沿用 CDN 解析           | 包内有 descriptor 时只读包内                    | 测试、E2E 与显式关闭的构建行为不变                |
| Validation           | probe 平台范围、descriptor 版本、SHA-256 校验 | 包内缺目标按 `remote-platform-unsupported` 失败 | 不回退 CDN，不新增公开错误码                      |
| Commit effect        | 首装、更新、重连共用同一 release 解析与安装链 | archive 来源从 CDN 下载改为包内文件             | 安装、回滚、running-task guard 不变               |
| Persistence/recovery | Profile、Source、workspace 历史与恢复状态机   | 无新增持久化                                    | 恢复链路不感知套件来源                            |

## Feature Relationships

| Rank           | From                                       | Semantic edge | To                                  | Condition                 | Why inspect it                                                            | Evidence                                                                                         |
| -------------- | ------------------------------------------ | ------------- | ----------------------------------- | ------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| must-inspect   | 首装、更新、重连                           | commits-to    | `resolveSourceServerReleaseAsset`   | 打包态且包内有 descriptor | release 来源的唯一入口                                                    | code：`packages/desktop/src/host/index.ts:2151`、`4581`                                          |
| must-inspect   | Main `resolveRemoteAssetDirs`              | projects-to   | Host `WindowRemoteAssetDirs`        | 始终                      | zod 默认剥离未知键，新字段必须进入 `remoteAssetDirsSchema`                | code：`packages/shared/src/validation.ts:712`、`packages/desktop/src/main/index.ts:1129`、`2487` |
| must-inspect   | `bundle.mjs`、`electron-builder.config.js` | produces      | `resources/source-server/<version>` | 生产构建                  | electron-builder 跳过缺失的 `extraResources` 源，`afterPack` 是唯一失败点 | code：`electron-builder.config.js:853`、`759`                                                    |
| should-inspect | `installRelease`                           | branches-on   | `release.localArchivePath`          | SSH `remote-download`     | 本机路径存在时不触发远端直下                                              | code：`transportAdapter.ts:293-317`                                                              |
| should-inspect | `stageRemoteAssetsCli.ts`                  | produces      | `mock-cdn/releases/<version>`       | 显式 `--target`           | descriptor 只列本轮目标                                                   | code：`stageRemoteAssetsCli.ts`                                                                  |
| invariant-only | 连接与恢复状态机                           | consumes      | release asset                       | 全部                      | 版本兼容、running-task guard、不可变 release 不变                         | doc：R3 §5.3、§6.3                                                                               |
| invariant-only | 手机 attachment                            | delivers      | `web-remote-replayable`             | 全部                      | 与桌面 continuous 的交付语义隔离                                          | doc：`docs/web-remote-control/web-remote-control-architecture.md`                                |
| evidence-only  | `sourceServerReleaseFaults.test.ts` 等     | covers        | E2E 夹具                            | 无                        | 只证明夹具，不证明解析器                                                  | test                                                                                             |

## State Owners And Commit Sinks

| 状态/事实                     | 草稿/展示 owner           | 权威 owner                                         | 提交命令/服务                               | 持久化/缓存                                | 证据                                                       |
| ----------------------------- | ------------------------- | -------------------------------------------------- | ------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------- |
| 包内发行目录                  | 无                        | Desktop 安装包 `resources/source-server/<version>` | 构建期 `extraResources` 与 `afterPack` 校验 | 安装包文件                                 | `packages/desktop/scripts/bundled-source-server.mjs`       |
| 解析出的 release asset        | 无                        | `resolveSourceServerReleaseAsset`                  | 首装、`updateServer`、`connectProfile`      | 不写缓存                                   | `packages/desktop/src/host/sourceServerReleaseResolver.ts` |
| Profile 的 `assetInstallMode` | `useRemoteConnectionForm` | Host `SourceServerDirectory`                       | 保存 Profile                                | 连接线路的设置键                           | `packages/ui/src/hooks/useRemoteConnectionForm.ts`         |
| 远端已安装 release            | 无                        | 远端 Server CLI                                    | `zcode update --from-archive`               | `~/.zcode/server/releases`、`current.json` | `packages/zcode-server-cli/src/runtime/releaseManager.ts`  |

## Must-Preserve Invariants

| 不变量                                                                             | 入口/模式           | 所需证明                              | 证据                          |
| ---------------------------------------------------------------------------------- | ------------------- | ------------------------------------- | ----------------------------- |
| `workspaceKey = workspaceIdentity?.trim() \|\| workspacePath`                      | 全部远程入口        | 本次不触及                            | 无改动                        |
| 更新只由 `updateSource → Manager.updateServer` 执行，连接流程不执行 archive update | 首装、升级、重连    | 解析器只替换来源，不改变调用时机      | R3 §5.3                       |
| running-task guard 与降级确认                                                      | 更新                | 本次不触及                            | 无改动                        |
| 桌面 continuous 与手机 replayable 的交付语义                                       | 全部                | 本次不触及                            | 无改动                        |
| 包内没有 descriptor 的构建保持 CDN 行为                                            | 测试、E2E、显式关闭 | `shouldBundleSourceServer` 的工程测试 | `bundledSourceServer.test.ts` |
| 包内缺目标或校验不符时不回退 CDN                                                   | 内置构建            | 解析器一次性运行验证                  | 运行记录见 `note/`            |

## Codegraph Evidence

| 种子                              | 查询 | 直接调用方/关键路径                                                                                      | 深度 | 解释                         |
| --------------------------------- | ---- | -------------------------------------------------------------------------------------------------------- | ---- | ---------------------------- |
| `resolveSourceServerReleaseAsset` | node | `createWindowRemoteConnectionHandle`（`index.ts:2151`）、`resolveSourceServerRelease`（`index.ts:4581`） | 1    | 首装、更新、重连共用一个入口 |
| `resolveRemoteAssetDirs`          | node | 定义于 `desktopRuntimeEnv.ts:334`；调用点 `main/index.ts:1129`、`2487`，`desktopRemoteSessions.ts:1234`  | 1    | Main 是唯一的目录装配点      |

## Graph Drift Candidates

| 候选                                                                  | 实时代码证据   | 缺失/过期的图谱关系                                                   | 后续处理 |
| --------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------- | -------- |
| `capability.remote-environment-compatibility` 未声明 release 解析入口 | 调用方证据见上 | 缺少 `resolveSourceServerReleaseAsset`、`resolveRemoteAssetDirs` 种子 | 本次更新 |

## Graph Delta

| 状态      | 节点/边                                                                   | 语义原因                       | 证据           | 动作       |
| --------- | ------------------------------------------------------------------------- | ------------------------------ | -------------- | ---------- |
| confirmed | `capability.remote-environment-compatibility` 的 aliases、docs、codeSeeds | 内置发行包属于远端环境兼容能力 | 用户决定与代码 | 更新功能图 |

## Unresolved Questions

| 问题 | 候选答案 | 范围差异 | 决定方 |
| ---- | -------- | -------- | ------ |
| 无   | 无       | 无       | 无     |

## Planning Handoff

| 条目     | 去向                                                                      | 状态                                |
| -------- | ------------------------------------------------------------------------- | ----------------------------------- |
| 规格更新 | R3 §5.3、品牌规格、`docs/electron/desktop-bundle.md`、`docs/bootstrap.md` | complete                            |
| 用例目录 | 不新增目录条目，用例登记在远程矩阵                                        | complete                            |
| 覆盖矩阵 | `docs/testing/r3-remote-automation-case-matrix.md` 的 R3A-BLD-13、14、15  | planned（NOT_RUN，需真实 SSH 目标） |
| 决策待办 | 无新增                                                                    | complete                            |
| E2E 交接 | 现有 SSH E2E 依赖真实目标，本机没有 SSH 目标、WSL 发行版与 Docker         | planned                             |

## Clarification Log

| 轮次 | 问题             | 回答                                                                 | 固定的边界                                            | 是否需要跟进 |
| ---- | ---------------- | -------------------------------------------------------------------- | ----------------------------------------------------- | ------------ |
| 1    | 下一步执行范围   | 文档与构建验证；不使用下载源，自构建后直接自包含，以便在内网环境使用 | 套件随安装包内置，运行时不访问 CDN                    | 否           |
| 2    | 内置哪些平台     | 只带 Linux x64                                                       | 其余平台在内置构建下连接失败，不回退 CDN              | 否           |
| 2    | 默认是否内置     | 生产构建默认内置                                                     | `ZCODE_ENV=production` 生效，`=0` 关闭，`=1` 强制开启 | 否           |
| 2    | 资源下载方式选项 | 不改界面                                                             | `assetInstallMode` 保留，内置模式下不决定来源         | 否           |

## Boundary Decisions

| 边界         | 决定                                                | 包含                                    | 排除/剪枝                                         | 来源     |
| ------------ | --------------------------------------------------- | --------------------------------------- | ------------------------------------------------- | -------- |
| 套件来源     | 包内有 descriptor 时只读包内                        | SSH、WSL、Docker 的首装、更新、启动重连 | 任何 CDN 请求与 `ZCODE_REMOTE_ASSET_CDN_BASE_URL` | 用户决定 |
| 内置范围     | `linux-x64`                                         | Linux x64 远端、WSL、Docker             | `linux-arm64`、`darwin-x64`、`darwin-arm64`       | 用户决定 |
| 缺失目标     | 按 `remote-platform-unsupported` 失败并提示内置范围 | 未列出或文件不存在                      | 回退 CDN；新增公开错误码                          | 用户决定 |
| 界面         | 不改 SSH 表单                                       | 现有选项与文案                          | 隐藏选项、修改 E2E                                | 用户决定 |
| 未内置的构建 | 保持 CDN 行为                                       | 测试、E2E、显式关闭的构建               | 改变 CDN 默认根                                   | 代码     |

## Domain Scope

| 领域                  | 是否纳入 | 能改变行为的原因           | 主要来源                                                |
| --------------------- | -------- | -------------------------- | ------------------------------------------------------- |
| Source Server release | 是       | 决定 archive 的来源        | `sourceServerReleaseResolver.ts`、`transportAdapter.ts` |
| Desktop 打包          | 是       | 决定包内是否有发行目录     | `bundle.mjs`、`electron-builder.config.js`              |
| Server CLI staging    | 是       | 决定 descriptor 列出的目标 | `stageRemoteAssetsCli.ts`                               |
| 连接向导界面          | 否       | 不改界面                   | `capability.remote-connection-flow`                     |
| Provider Provisioning | 否       | 不触及                     | `docs/remote/provider-provisioning.md`                  |

## High-Risk Cross-Products

| 交叉项                             | 候选风险                             | 初始处理                                          |
| ---------------------------------- | ------------------------------------ | ------------------------------------------------- |
| SSH `remote-download` × 包内发行包 | 界面选项与实际来源不一致             | 保留选项，上传包内 archive                        |
| 包内缺目标 × 断网环境              | 失败原因被归为下载失败               | 使用 `remote-platform-unsupported` 并列出内置目标 |
| 测试构建 × 默认内置                | E2E 构建变慢并改变 CDN 夹具行为      | 只在 `ZCODE_ENV=production` 启用                  |
| `--skip-prepare` × 包内发行包      | 缺源文件被 electron-builder 静默跳过 | `afterPack` 校验使构建失败                        |

## Concept Map

| 概念                            | 重要性                          | 来源                                           |
| ------------------------------- | ------------------------------- | ---------------------------------------------- |
| `source-server-release.json`    | 包内目标与 SHA-256 的事实源     | `packages/shared/src/source-server/release.ts` |
| `bundledSourceServerReleaseDir` | Main 向 Host 传递的包内发行目录 | `desktopRuntimeEnv.ts`、`validation.ts`        |
| `ZCODE_BUNDLE_SOURCE_SERVER`    | 构建期开关                      | `bundled-source-server.mjs`                    |

## State Owners

| 状态/事实          | 权威                              | 镜像/缓存              | 证据                             |
| ------------------ | --------------------------------- | ---------------------- | -------------------------------- |
| 包内发行目录       | 安装包文件                        | 无                     | `bundled-source-server.mjs`      |
| 解析出的 release   | `resolveSourceServerReleaseAsset` | 无                     | `sourceServerReleaseResolver.ts` |
| 远端已安装 release | 远端 Server CLI                   | `run/status.json` 快照 | `releaseManager.ts`              |

## Dimensions

| 维度               | 取值/等价类                                | 来源 | 是否纳入 | 原因                      |
| ------------------ | ------------------------------------------ | ---- | -------- | ------------------------- |
| 运行形态           | 打包态；未打包开发态                       | 代码 | 是       | 只有打包态有包内目录      |
| 包内 descriptor    | 存在；不存在                               | 代码 | 是       | 决定是否启用包内解析      |
| 包内目标           | 有目标；未列出；文件缺失；校验不符         | 代码 | 是       | 决定成功或失败原因        |
| Transport          | SSH；WSL；Docker                           | 代码 | 否       | 三者共用同一解析入口      |
| `assetInstallMode` | `local-download-upload`；`remote-download` | 代码 | 否       | 包内路径存在时不生效      |
| 入口               | 首装；更新；启动重连                       | 代码 | 否       | 共用同一 `resolveRelease` |

## Candidate Combinations

| 候选 ID | 状态                                  | 事件       | 目标/入口              | 预期守卫/效果                             | 初始状态 | 备注             |
| ------- | ------------------------------------- | ---------- | ---------------------- | ----------------------------------------- | -------- | ---------------- |
| C1      | 打包态，包内有目标                    | 首次连接   | SSH，`remote-download` | 上传包内 archive，不访问 CDN              | accepted | R3A-BLD-13       |
| C2      | 打包态，包内无目标                    | 连接       | `linux-arm64`、darwin  | `remote-platform-unsupported`，不回退 CDN | accepted | R3A-BLD-14       |
| C3      | 打包态，包内无 descriptor             | 连接       | 任意                   | 与现状一致，请求 CDN descriptor           | accepted | R3A-BLD-15       |
| C4      | 打包态，archive 校验不符              | 连接       | 任意                   | 失败，不回退 CDN                          | accepted | 解析器运行验证   |
| C5      | 打包态，包内有目标                    | 更新、重连 | 任意                   | 同 C1                                     | accepted | 共用同一解析入口 |
| C6      | 未打包开发态                          | 连接       | 任意                   | 不启用包内解析                            | pruned   | 包内目录不存在   |
| C7      | `ZCODE_BUNDLE_SOURCE_SERVER` 为非法值 | 构建       | 无                     | 构建失败                                  | accepted | 工程测试         |

## Pruning Decisions

| 决定 ID | 剪枝的组合                                | 守卫/不变量                           | 产品原因                       | 代表性覆盖 |
| ------- | ----------------------------------------- | ------------------------------------- | ------------------------------ | ---------- |
| P1      | 未打包开发态 × 包内解析                   | 包内目录只存在于安装包                | 开发态继续使用 mock-cdn 或 CDN | 无需覆盖   |
| P2      | Transport × `assetInstallMode` 的其余组合 | `release.localArchivePath` 存在即上传 | 三种 Transport 共用同一入口    | R3A-BLD-13 |
| P3      | 包内缺目标 × 回退 CDN                     | 不访问 CDN                            | 用户要求不使用下载源           | R3A-BLD-14 |

## Questions For User

| 问题 ID | 候选 | 需要决定 | 选项 | 影响 |
| ------- | ---- | -------- | ---- | ---- |
| 无      | 无   | 无       | 无   | 无   |

## Accepted Cases

| 用例 ID    | Setup                                                                                                                           | Action                | Assertions                                                              | 证据层               | E2E 状态           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------- | -------------------- | ------------------ |
| R3A-BLD-13 | 生产构建，包内含 `resources/source-server/<version>`；未安装的 linux-x64 SSH 用户；Profile 选 `remote-download`；Desktop 无外网 | UI 确认安装并打开目录 | 日志只有 `Uploading Source Server`；设备 online；远端资产代理请求数为 0 | UI、进程、日志、网络 | planned（NOT_RUN） |
| R3A-BLD-14 | 同一构建；目标为 `linux-arm64` 或 darwin                                                                                        | 发起连接              | 失败原因为 `remote-platform-unsupported` 并列出内置目标；无网络请求     | UI、进程、日志、网络 | planned（NOT_RUN） |
| R3A-BLD-15 | `ZCODE_BUNDLE_SOURCE_SERVER=0` 构建                                                                                             | 发起连接              | 先请求 CDN descriptor，再按 `assetInstallMode` 下载或上传               | 网络                 | planned（NOT_RUN） |

## Matrix Backfill

| 文件     | 改动                                                    |
| -------- | ------------------------------------------------------- |
| 用例目录 | 无新增；远程矩阵承载 R3A-BLD-13、14、15                 |
| 覆盖矩阵 | `docs/testing/r3-remote-automation-case-matrix.md` A 节 |
| 决策待办 | 无新增                                                  |

## E2E Handoff Notes

- Provider fixture：使用隔离的本地模型配置，与现有 SSH P0 相同。
- File-system fixture：生产构建的安装包，包内含 `resources/source-server/<version>`。
- Timing strategy：沿用 SSH P0 的连接超时与日志等待。
- Docker preset：不适用；需要可安装的 linux-x64 SSH 用户。
- Review risks：本机没有 SSH 目标、WSL 发行版与 Docker，三条用例均未执行。
