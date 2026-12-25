# ZCode-Modefied 第三方开源分支与产品身份

## Feature Summary

| Field            | Value                                                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Developer intent | 将产品命名为 `ZCode-Modefied`，明确其为第三方开源分支，保留完整上游归属和许可。`Modefied` 是既定名称的准确拼写。                                                                       |
| Capability       | 产品品牌、发行身份、用户可见文案和 Agent 身份提示词。                                                                                                                                  |
| Change layer     | presentation；发布元数据。业务命令、会话、持久化和恢复语义不变。                                                                                                                       |
| Operating mode   | implementation-handoff                                                                                                                                                                 |
| Primary seeds    | `packages/desktop/scripts/desktop-product-identity.mjs`、`packages/ui/src/i18n/locales/`、`apps/zcode-cli/packages/core/src/context/sections/cli-prefix.ts`、`scripts/build-zcode.mjs` |
| Out of scope     | 协议/schema 重命名、上游服务重命名、数据库迁移、Linux/macOS 发行验证、法律不侵权保证。                                                                                                 |

## 分支声明

上游项目为 [ZCode（zai-org/ZCode）](https://github.com/zai-org/ZCode)。

中文固定声明：

> ZCode-Modefied 是 ZCode（zai-org/ZCode）的第三方开源分支，不是 Z.ai 官方产品。基于 Apache License 2.0 修改，保留原版权及第三方声明；上游不对本分支提供背书或担保。

英文固定声明：

> ZCode-Modefied is a third-party open-source fork of ZCode (zai-org/ZCode), not an official Z.ai product. It is modified under the Apache License 2.0 and retains the original copyright and third-party notices. The upstream project does not endorse or warrant this fork.

上游链接固定为 <https://github.com/zai-org/ZCode>。`LICENSE`、`NOTICE.md` 和 `THIRD-PARTY-NOTICES.md` 继续随源码及发行包提供；`NOTICE.md` 使用“本分支新增/修改代码”，不将上游原始成果表述为本分支原创。上游图标没有产品文字，可以继续使用，但不得据此暗示官方背书。

## 身份及所有权

```mermaid
flowchart LR
    Identity["desktop-product-identity.mjs<br/>安装身份唯一配置"] --> Package["Electron Main / NSIS / 桌面数据目录"]
    Locales["现有 i18n 与界面文案"] --> UI["Desktop / Web / 分享 / 远控"]
    Prompt["cli-prefix.ts 与子代理提示词"] --> Agent["新会话及快照重建后的 Agent"]
    Bin["CLI bin 与发行安装器"] --> CLI["zcode-modefied + zcode 兼容命令"]
    Notice["README / NOTICE / LICENSE / 第三方声明"] --> Attribution["上游归属与 Apache-2.0"]
```

| 事实           | 所有者                                          | 规则                                                                                                                                                            |
| -------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 产品名         | `desktop-product-identity.mjs` 与各现有界面文案 | 正式版 `ZCode-Modefied`；Preview `ZCode-Modefied Preview`；开发版 `ZCode-Modefied Dev`。                                                                        |
| 桌面安装身份   | 同上                                            | production `dev.zcode-modefied.app`；preview `dev.zcode-modefied.app.preview`；开发 AUMID `cn.aminer.zcode-modefied`。                                          |
| Linux 发行名称 | 同上                                            | `zcode-modefied` / `zcode-modefied-preview`。实现跨平台名称，当前只验收 Windows。                                                                               |
| Web/TUI/提示词 | 各现有入口                                      | 当前产品使用 `ZCode-Modefied`；子代理使用 `ZCode-Modefied Explore` 和 `ZCode-Modefied CLI`。主提示词前缀精确为 `You are ZCode-Modefied, an interactive agent`。 |
| 上游声明       | README、NOTICE、桌面“关于”及随包许可            | 完整保留上游链接、Apache-2.0 和第三方声明。                                                                                                                     |
| 运行与持久化   | 现有 Main、Host、CLI、stores                    | 不新增品牌状态、运行时写入路径或业务数据迁移。Electron 产品数据目录由新产品名产生；CLI `~/.zcode` 继续使用。                                                    |

## 兼容边界

- 保留 `@zcode/*` 包名、`ZCODE_` 环境变量、`zcodeProtocol*`、ZCode Protocol、`X-ZCode-*` 请求头、插件 ID、`remote:server` 身份和内部服务名。
- 保留模型请求的来源标识 `User-Agent: ZCode/<version>`（`apps/zcode-cli/docs/design/v2/model/provider-endpoint-routing.md`）、OpenRouter 归因标题 `X-OpenRouter-Title: ZCode`（`docs/superpowers/specs/2026-06-25-openrouter-attribution-headers.md`）与 LibreOffice Basic 模块文件名 `scripts/libreoffice-profile/user/basic/Standard/ZCode.xba`。前两者是对上游服务的兼容事实，后者是随包工具的内部契约，均不随品牌改名。
- 保留 `zcode://` deep link、已有上游 `.desktop` 文件的归属标记和旧用户数据迁移读取路径。它们属于协议或兼容事实。
- CLI 和 Source Server 的 bin 同时提供 `zcode-modefied`、`zcode`，两者进入同一实现；`ZCODE_DIST_*` 变量不改名。
- `ZCode Sites`、Z.ai/Coding Plan 等明确指上游服务的名称继续保留；文档和界面不得将这些上游服务描述为本分支官方服务。
- 上游发行 URL、历史版本名、历史规格和版权文本保持原样。工程测试中的虚拟路径、fixture 和历史样本不构成当前产品品牌。
- 当前会话已记录的 prompt snapshot 继续遵循既有保留规则；不主动重写持久化提示词或会话数据库。
- 本次触及的上游存量未受管文件使用 `architecture-policy.yaml` 中限定任务 ID 的精确路径例外，理由仅为同步品牌文案；不登记新模块、不改变状态所有权、协议或依赖边界，也不放宽其他新增文件检查。

## UI Surface Matrix

| 场景                           | 入口与显示所有者                     | 默认/校验                | 提交与持久化                       | 边界                                         |
| ------------------------------ | ------------------------------------ | ------------------------ | ---------------------------------- | -------------------------------------------- |
| 安装、启动、关于、托盘、菜单   | Desktop identity、Main、菜单与“关于” | 构建 flavor 决定身份     | 现有 Electron 配置；无业务状态写入 | Preview 与正式版独立 AppId；保留 deep link。 |
| 工作台、设置、反馈、欢迎页     | UI locales 与现有组件                | 现有 locale 和状态门控   | 无新增提交                         | 桌面和手机 Web 使用相同产品名。              |
| 登录、分享、分享管理、远程连接 | Web/Web Share locales 与页面标题     | 现有路由、认证和连接门控 | 无新增提交                         | 保留上游账号和远端协议。                     |
| TUI、子代理、模型探测          | CLI i18n、TUI、CLI prefix            | 新会话与既有快照重建规则 | 不重写已有快照                     | 内部 agent ID `zcode-agent` 不变。           |
| CLI 安装与启动                 | CLI/Server bin、发行安装器           | 两个命令名解析同一入口   | `~/.zcode` 与现有凭据不变          | 旧脚本可继续使用 `zcode`。                   |

## Shared And Divergent Behavior

| Concern                             | 共同规则                                                                             | 有意保留的差异                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| UI/component                        | 新品牌覆盖当前产品文案、alt/aria-label、标题和消息。                                 | 上游服务名、协议名及历史归属不改写。                                                            |
| Option source / validation / commit | 不新增候选、校验或提交行为。                                                         | 各现有 owner 继续独立工作。                                                                     |
| Default/inheritance                 | 构建 flavor 沿用现有 production/preview 规则。                                       | `_TEST` 继续表示后端环境。                                                                      |
| Persistence/recovery                | 沿用现有会话和配置。                                                                 | 新 Electron 身份具有独立应用数据目录；CLI 数据路径不变。                                        |
| 远程套件来源                        | 首装、更新与重连共用同一 release 解析入口；包内没有 descriptor 时保持上游 CDN 行为。 | 生产安装包内置 linux-x64 Source Server，离线上传；`ZCODE_BUNDLE_SOURCE_SERVER=0` 恢复上游行为。 |

## Feature Relationships

| Rank           | From                                                                  | To                                                      | 原因与证据                                                 |
| -------------- | --------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| must-inspect   | Desktop identity                                                      | Electron builder、runtimeApplicationName、Windows AUMID | 同一产品身份必须贯穿源码和安装包。                         |
| must-inspect   | CLI prefix 与提示词规格                                               | Core 测试、runtime trace、子代理                        | 防止实现和既定 provider-visible 前缀不一致。               |
| should-inspect | Web/UI/TUI 文案                                                       | 对应测试及构建                                          | 验证各用户入口使用新品牌。                                 |
| invariant-only | 协议、环境变量、数据目录                                              | 兼容测试与静态检查                                      | 防止品牌修改改变互操作和持久化事实。                       |
| evidence-only  | CodeGraph `resolveDesktopProductIdentity`、prompt seeds、直接文本扫描 | 本地索引与源码                                          | 当前索引状态已确认；未索引配置和文案使用精确文本扫描补充。 |

## State Owners And Commit Sinks

| State/fact   | Authority                   | Commit/persistence        | Evidence                             |
| ------------ | --------------------------- | ------------------------- | ------------------------------------ |
| 安装产品身份 | Desktop identity 配置       | Electron builder 输出     | identity 工程测试与 Windows 安装包。 |
| 界面品牌     | 各现有 UI/i18n 入口         | 仅静态展示                | 构建、文本检查与运行界面。           |
| Agent 品牌   | CLI prefix 和子代理定义     | 既有 prompt snapshot 规则 | Core/adapter 测试。                  |
| 上游许可     | LICENSE/NOTICE/第三方生成器 | 发行阶段随包复制          | 包内文件与来源链接。                 |

## Must-Preserve Invariants

| Invariant                                                | Proof                                      |
| -------------------------------------------------------- | ------------------------------------------ |
| 协议、schema、环境变量、插件 ID 与 `~/.zcode` 保持兼容。 | 类型检查、CLI 测试、定向文本检查。         |
| 新 AppId 与 Windows AUMID 一致；Preview 可独立安装。     | Desktop identity 工程测试、NSIS 配置。     |
| `zcode` 与 `zcode-modefied` 指向同一实现。               | manifest 断言及 CLI `--version` 运行。     |
| 上游许可与归属完整。                                     | README/NOTICE/关于窗口及安装包内许可检查。 |

## Graph Delta

| Status    | Node/edge                                 | Reason                                                                 | Action                                                    |
| --------- | ----------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------- |
| confirmed | `capability.third-party-product-identity` | 用户已确定名称和第三方分支要求；图中新增品牌语义，不增加业务状态关系。 | 更新 feature graph，关联本规格与现有 identity/CLI seeds。 |

Graph drift candidates：品牌能力未在原图中登记，已按本规格补充；未发现需要改变业务语义的调用方。

Unresolved questions：无。产品名准确拼写、上游链接、第三方分支定位均由用户要求或当前源码确定。

## Clarification Log

| Round | Decision                                            | Boundary fixed                                           | Follow-up |
| ----- | --------------------------------------------------- | -------------------------------------------------------- | --------- |
| 1     | 用户使用 `ZCode-Modefied`，要求第三方开源分支说明。 | 拼写、归属、README/NOTICE/关于窗口。                     | 无        |
| 2     | 当前任务限定 Windows；本机高版本工具链优先。        | Windows x64 构建与启动验收；Linux/macOS 仅维护源码一致。 | 无        |

## Accepted Cases

| Case ID  | Setup                          | Action                            | Assertions                                                                            | Evidence                 |
| -------- | ------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------- | ------------------------ |
| BRAND-01 | production/preview/test flavor | 解析 desktop identity 与 AUMID    | 新名称、AppId、Linux 名和后端后缀符合规格                                             | 工程测试。               |
| BRAND-02 | 当前 UI、Web、分享和 TUI 源码  | 构建并检查当前产品文案            | 品牌一致；协议和上游来源标识未被机械替换                                              | 类型检查、构建与运行。   |
| BRAND-03 | 新 CLI 会话及子代理            | 组装 provider-visible system      | 使用新前缀与子代理品牌；快照规则不变                                                  | Core/adapter 测试。      |
| BRAND-04 | CLI 与发行安装器               | 解析两个 bin，生成安装脚本        | 两命令同入口；安装脚本创建两个别名                                                    | manifest/安装脚本断言。  |
| BRAND-05 | Windows x64 当前源码           | 生成 Preview `_TEST` 安装包并启动 | `ZCode-Modefied Preview` 安装身份、构建 commit、x64 helper、上游许可及 Main/Host 就绪 | 安装包、哈希、运行日志。 |

## Pruning Decisions

| Decision | Pruned combinations                                    | 理由                                           |
| -------- | ------------------------------------------------------ | ---------------------------------------------- |
| P-01     | 全仓库替换 `ZCode`、包名和协议名                       | 会破坏协议兼容、上游归属或历史证据。           |
| P-02     | 迁移会话数据库、重写 prompt snapshot、修改远端业务状态 | 本任务不拥有这些状态，也不需要数据迁移。       |
| P-03     | 下载或重写第三方许可、删除上游图标                     | 现有上游声明和素材来源必须保留。               |
| P-04     | Linux/macOS 实际打包                                   | 用户明确只要求 Windows；保留跨平台配置正确性。 |

## Verification And Handoff

- Spec update：本文件。
- Case catalog / coverage matrix：BRAND-01～05，当前无跨域状态组合。
- Decision backlog：无。
- E2E handoff：桌面 Windows 启动验收使用当前打包脚本与临时运行数据目录；不创建 provider 或远程会话 fixture。
- 必跑：相关工程/CLI 测试、根与 CLI typecheck/lint、`pnpm architecture:check --changed`。
- 发行验收：重新生成 build metadata，构建 Desktop，打包 Windows x64，检查 SHA-256、包内 commit、上游声明和 x64 native helper，并启动至 Window Host/Local services ready。
