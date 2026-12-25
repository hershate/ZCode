# 03 · 开发与构建工作流

> 命令以当前根 [package.json](../package.json)、CLI [package.json](../apps/zcode-cli/package.json)和各包 manifest 为准。Node/pnpm 版本以 [mise.toml](../mise.toml) 为准：Node 26.15.1、pnpm 12.30.1；迁移记录见[第 10 节](#10-工具链迁移到-node-26-与-pnpm-12)。

## 1. 初始化与依赖

```mermaid
flowchart TD
    A["克隆仓库"] --> B["pnpm bootstrap"]
    B --> C["git submodule 幂等兼容命令<br/>当前 apps/zcode-cli 为普通目录"]
    C --> D["清理需要重建的 hoisted patched dependencies"]
    D --> E["pnpm install"]
    E --> F["prepare:desktop-runtime"]
    F --> G{"--with-remote?"}
    G -- 默认否 --> H["build:bootstrap"]
    G -- 是 --> I["串行构建指定包<br/>跳过 Desktop bundle"]
    I --> J["@zcode/server-cli stage:remote-assets"]
```

- `pnpm install --frozen-lockfile` 用于按锁文件同步依赖；上游更新后必须先同步，再执行类型与测试命令。
- `pnpm bootstrap` 默认跳过远程 Source Server archive；需要 R3/远程资源时使用 `pnpm bootstrap:with-remote`。
- `prepare:remote-assets` 的当前入口是 `@zcode/server-cli stage:remote-assets`，不再沿用旧的散文件部署模型。
- `prepare` 会执行 Husky 和 `@zcode/zcode-cua build`；Desktop 的 `postinstall` 按平台选择 node-pty rebuild 或已有 prebuild。

实现：[bootstrap.mjs](../scripts/bootstrap.mjs)、[远程资源命令](../packages/zcode-server-cli/package.json)。

## 2. 日常开发入口

| 目标               | 命令                                                  | 说明                                                     |
| ------------------ | ----------------------------------------------------- | -------------------------------------------------------- |
| Desktop 生产配置   | `pnpm dev:desktop`                                    | 准备本地资源、构建 Agent，再启动 Electron 与源码监听     |
| Desktop 测试配置   | `pnpm dev:desktop:test`                               | 使用 test 产品环境                                       |
| Agent 字节码试验   | `pnpm dev:desktop:bytecode`                           | 与 Electron Node/V8 绑定的 A/B 入口；不改变 stdio 协议   |
| Web + Server       | `pnpm dev:web`                                        | 默认 Vite 5173、Server 3030；`/ws` 和 `/api` 代理        |
| 手机远控 + Desktop | `pnpm dev:web-remote-control`                         | 先构建 Desktop Agent，再并行 Web 与 Desktop              |
| 分享页             | `pnpm dev:web-share:test` / `pnpm dev:web-share:mock` | 独立分享入口的 test/mock 环境                            |
| 开发文档站         | `pnpm dev:docs`                                       | 协议、结构、stdio、能力和功能边界可视化                  |
| E2E 报告           | `pnpm dev:e2e-report`                                 | 报告查看器默认 4173                                      |
| CLI 源码           | `pnpm --filter @zcode/cli dev`                        | 直接执行 Agent CLI；无参数进入 TUI                       |
| 发行包 Web         | `zcode-modefied --web`（`zcode --web` 为兼容别名）    | 由发行 runner 启动 Server 并注入 Agent 路径与 token 策略 |
| 官方 MCP 开发      | `pnpm dev:official-mcp`                               | 独立官方 MCP server 开发入口                             |

Desktop 构建与字节码边界见[desktop-bundle.md](../docs/electron/desktop-bundle.md)，CLI 参数见[使用指南](../apps/zcode-cli/docs/usage/README.md)，远控静态发布见[web-remote-control-architecture.md](../docs/web-remote-control/web-remote-control-architecture.md)。

## 3. 测试体系

### 按归属选择入口

| 范围            | 当前入口                                                  | 边界                                                               |
| --------------- | --------------------------------------------------------- | ------------------------------------------------------------------ |
| 工程 Vitest     | `pnpm test:engineering <文件>`                            | 只运行 `scripts/engineering-test-files.json` 显式登记的工程测试    |
| 工程增量        | `pnpm test:engineering:affected --scope push`             | 使用真实 Git/push 基线与 Vitest 依赖图；零选择或全量跳过不写成通过 |
| 架构与推送工具  | `pnpm test:architecture`                                  | 架构、upstream admission、pre-push、source size 等 Node 测试       |
| 工程执行工具    | `pnpm test:engineering-tools`                             | affected 选择器、worktree、remote targets 等                       |
| SQLite schema   | `pnpm db:schema:check`                                    | Node 工程测试 + CLI schema 检查；更新走显式 `db:schema:update`     |
| CLI             | `pnpm --dir apps/zcode-cli test`                          | Turbo 调度各包 Vitest；目标包优先按自身 scripts 精确选择           |
| CLI 类型/Lint   | `pnpm --dir apps/zcode-cli typecheck`、`... lint`         | CLI 公共配置或无法可靠确定影响范围时使用完整套件                   |
| session-control | `pnpm --filter @zcode/session-control test`               | 独立 Vitest；可控端口、deadline 与 feed，无真实进程/网络           |
| CUA             | `pnpm exec vitest run --project cua-placeholder`          | 开源导出为 fail-closed 占位；当前包 manifest 只有 build 脚本       |
| Desktop E2E     | `pnpm test:e2e`、`test:e2e:all:coverage`、定向 WDIO       | 真实 Electron/浏览器；正式与 pending 由覆盖矩阵和 artifact 区分    |
| 浏览器/插件验收 | 对应包 scripts 与 `UI_PLUGIN.md`                          | 页面 SDK、沙箱、真实插件和桌面宿主的证据层级不同                   |
| 原生与发行      | `test:native-search:e2e`、`test:sea-runtime-tools:e2e` 等 | 需要目标二进制、平台和运行资源                                     |

[App 单测退役规格](../docs/testing/unit-test-quality.md)明确：不新增或恢复 App 业务 test/spec；保留 CLI、CUA、E2E、浏览器验收和工程测试。历史覆盖矩阵记录运行证据，不能用历史数字代替本次结果。

### E2E 生命周期

- `manual-review/pending` 是候选状态，不是默认全量通过证明。
- 正式化需要独立夹具与默认回放的实际产物；失败、环境阻塞、零收集、平台 skip 均不计通过。
- 当前覆盖矩阵和 case catalog 是状态入口：[conversation-session coverage](../docs/testing/conversation-session-e2e-coverage-matrix.md)、[E2E 开发规则](../.agents/skills/e2e-case-lifecycle/SKILL.md)。
- 生产 UI 与手机 replayable、Desktop continuous 需要各自验证；真实 SSH、实体手机、生产 Relay 和模型上游不能用普通 fixture 结果替代。

## 4. Pre-push 与静态检查

```mermaid
flowchart LR
    A["check-push-worktree"] --> B["check:e2e-remote-targets"]
    B --> C["oxlint + session-control boundary<br/>document python/libreoffice checks"]
    C --> D["docs:stale-phrases:check"]
    D --> E["db:schema:check"]
    E --> F["test:architecture"]
    F --> G["architecture:check --changed"]
    G --> H["test:engineering:affected --scope push"]
```

`pnpm verify:pre-push` 串联上述门禁；已暂存、未暂存和未跟踪修改都会阻止 push。架构与工程测试使用真实 ref/SHA 和 merge-base，不允许无效基线静默降级。[pre-push 说明](../docs/testing/pre-push-hook.md)。

日常必须执行：

```bash
pnpm typecheck
pnpm lint
pnpm fmt:check
```

根 `typecheck` 覆盖 shared、RPC、Provider、services、client、server、UI、Web、dev-docs、e2e-report、Desktop 多个 tsconfig、session-control、plugin-api 和 CUA。`lint` 除 Oxlint 外，还检查 session-control 边界及文档 Python/LibreOffice 规则。

## 5. 架构治理工作流

1. 修改代码前运行 `pnpm architecture:check --changed`，再按模块读取 `pnpm architecture:context <module-id>`。
2. 先明确 spec、状态 owner、公开 contract、依赖方向、事件顺序、幂等和 Desktop/Mobile delivery 边界。
3. 新源码必须属于 managed 模块；需要新模块时执行 `pnpm architecture:adopt <id> --root <dir>`。
4. 补齐 `module.ts`、`contract.ts`、`contract.example.ts`、`CONTRACT.md`；不要生成已退役的 App `contract.test.ts`。
5. 修改后重新运行架构检查。baseline 只能吸收已登记旧违规，不能用来接受新违规。

当前默认源文件上限 800 行。CLI 对已确认存量超限文件采用精确告警登记，不为满足行数机械拆分职责。[治理技能](../.agents/skills/architecture-governance/SKILL.md)、[架构策略](../architecture-policy.yaml)。

## 6. 构建、发行与许可

| 目标         | 入口                                                                   | 关键产物/约束                                                           |
| ------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------ | ------- | ------------------------------------------------------------------ |
| 全 workspace | `pnpm build`                                                           | 递归执行包构建；包含各包资源准备                                        |
| Desktop      | `pnpm bundle:desktop -- --os <mac                                      | win                                                                     | linux> --arch <x64 | arm64>` | Electron builder、运行依赖闭包、原生资源、sourcemap 清理和产物校验 |
| 统一命令行包 | `pnpm build:zcode --base-url <url>`                                    | TUI/Web/Server/Agent + install.sh + latest.json + tar.gz + SHA-256      |
| SEA          | `pnpm build:sea`                                                       | esbuild bundle + Node SEA blob + postject；插件、原生工具和许可资产     |
| 第三方声明   | `node scripts/licenses.mjs notices && node scripts/licenses.mjs check` | 从冻结依赖图和材料清单生成并检查                                        |
| 严格许可检查 | `node scripts/licenses.mjs check --strict`                             | 当前仍有 reviewRequired；未接入所有发布路径，不能用基础检查冒充材料闭环 |

生产 Desktop 需要清理旧 out、压缩 main/host/preload、关闭 sourcemap，并在 afterPack 再次清理 map 和 sourceMappingURL。[Desktop 打包](../docs/electron/desktop-bundle.md)

[third-party/README.md](../third-party/README.md) 是当前材料边界：基础新鲜度检查与严格材料完整性不同；最终安装包仍需实际核对，类型检查不构成许可义务证明。

## 7. 配置与临时资源

- `.env.example` 提供服务地址与构建变量示例；实际凭据不进入文档、日志或提交。
- `ZCODE_DATA_BASE_DIR` 隔离 App 数据；`ZCODE_SERVER_WORKSPACE` 指定 Web workspace；`ZCODE_BUILTIN_PROVIDER_CONFIG_FILE` 覆盖内置 Provider 配置。Desktop 打包产物的隔离启动还需要覆盖 `HOME`、`USERPROFILE` 并传入 `--user-data-dir`，条件与原因见[第 10 节](#10-工具链迁移到-node-26-与-pnpm-12)。
- `ZCODE_ENV` 只表示 test/production 产品环境，不能代替 Node 开发/生产构建判据。
- `ZCODE_PREINSTALLED_TOOLS_CDN_BASE_URL` 与远程资源 CDN 相互独立；非法显式配置不能静默回退到官方地址。
- 验证产生的临时脚本、报告、E2E profile 和缓存按项目临时目录约定管理；复用缓存与一次性输出分开清理。

## 8. 本次文档任务验证

基线动作：

- 已将 `upstream/main@82a618d4` 合并到当前文档分支，合并提交为 `9bd4116d`；`HEAD..upstream/main` 为 0。
- `check-workspace-freshness.mjs --no-fetch` 通过。完整检查在 fetch fork `origin` 时遇到网络连接重置，upstream fetch 已成功，未把完整检查记为通过。
- CodeGraph 初始化成功：9,591 个文件、199,551 个节点、626,724 条边；索引保存在 Git 忽略目录。
- `pnpm install --frozen-lockfile` 完成，耗时约 4 分 53 秒。当前命令宿主为 Node 24.22.1，CLI manifest 对精确 24.14.0 给出 engine warning。
- 可选原生依赖 `cpu-features` 与 `ssh2` 的 crypto binding 因本机 Visual Studio 检测失败未构建；pnpm 将 ssh2 binding 作为可选组件继续，根 prepare 与 CUA build 成功。

全部文档写完后的实际结果：

| 检查                        | 结果                                                                                    |
| --------------------------- | --------------------------------------------------------------------------------------- |
| Markdown 相对链接与源码锚点 | 通过；全部 `note/**/*.md` 的本地目标均存在，0 个失效链接                                |
| Mermaid 语法解析            | 通过；28 个代码块由仓库锁定的 Mermaid 版本解析，0 个失败                                |
| `git diff --check`          | 通过；无空白错误                                                                        |
| `pnpm typecheck`            | 通过；CLI workspace 另报告当前 Node 24.22.1 与精确 24.14.0 要求不一致的 engine warning  |
| `pnpm lint`                 | 通过；0 errors、525 warnings，另有 session-control 与文档启动器检查通过                 |
| `pnpm fmt:check`            | 失败；上游既有 9,910 个文件存在格式差异。`pnpm exec oxfmt --check note` 单独通过        |
| 工作区与临时产物检查        | 通过；`note` 外无本次自行修改的产品代码，未创建临时验证脚本，CodeGraph 缓存位于忽略目录 |

## 9. ZCode-Modefied 分支与 Windows x64 验收

### 分支与兼容边界

- 当前产品名为 `ZCode-Modefied`，Preview 为 `ZCode-Modefied Preview`；上游项目为 [zai-org/ZCode](https://github.com/zai-org/ZCode)，第三方分支声明及归属见[品牌规格](../docs/branding/zcode-modefied-third-party-branch.md)。
- 桌面 AppId 为 `dev.zcode-modefied.app` / `dev.zcode-modefied.app.preview`；开发态 Windows AUMID 为 `cn.aminer.zcode-modefied`。
- `zcode-modefied` 为 CLI、统一发行包及 Source Server 的新命令别名，`zcode` 继续指向同一入口。CLI 默认 `~/.zcode` 数据约定、`zcode://` 协议、`@zcode/*` 包名和 `ZCODE_` 环境变量保持兼容。
- 上游 `ZCode Sites`、Z.ai/Coding Plan、协议名、历史发行 URL 和版权文本按来源保留；不得将本分支表述为 Z.ai 官方产品。
- 对本次涉及的上游存量未受管文件采用 `third-party-brand-existing-files-edit` 精确路径例外，不新增模块所有者或改变业务依赖。

### 工具链

| 组件             | 实际使用版本                                             |
| ---------------- | -------------------------------------------------------- |
| Node.js          | 24.22.1；CLI manifest 的精确 24.14.0 产生 engine warning |
| pnpm             | 10.33.2                                                  |
| Visual Studio    | 2026，MSBuild 18.12.3                                    |
| MSVC             | 19.52.37029.0                                            |
| CMake            | 4.3.1-msvc1，使用 `Visual Studio 18 2026` 生成器         |
| electron-builder | 26.17.0，Electron 44.7.0                                 |

从根工作区完成依赖同步，使用项目 `node_modules` 内已有 Turbo、tsx 和工具链链接；未安装全局工具。CLI 子工作区缺少根 workspace 包，不能独立安装，因此以根安装和项目内链接为准。

以上工具链表与本段记录 2026-12-14 验收时的环境；2026-12-24 起的钉定版本、mise 工具链与对应验证见[第 10 节](#10-工具链迁移到-node-26-与-pnpm-12)。

### 静态检查与定向测试

| 检查                                  | 实际结果                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm typecheck`                      | 通过                                                                      |
| `pnpm lint`                           | 0 errors、525 warnings；session-control 与文档检查通过                    |
| `pnpm --dir apps/zcode-cli typecheck` | 34 个 Turbo 任务通过                                                      |
| `pnpm --dir apps/zcode-cli lint`      | 0 errors、89 warnings；调试台存量行数在根 `.oxlintrc.json` 精确登记为告警 |
| `pnpm architecture:check --changed`   | 0 violations / baseline / new                                             |
| 桌面身份与上游归属                    | 12 项通过                                                                 |
| Source Server 打包                    | 36 项通过，1 项按平台跳过                                                 |
| CLI 提示词与自定义子代理              | 111 项通过；11 个 Memory 用例未纳入该定向过滤                             |
| 后台停止品牌文案                      | 2 项通过                                                                  |
| TUI                                   | 43 项通过                                                                 |
| CLI 品牌相关用例                      | 5 项通过                                                                  |
| contracts / bootstrap / adapters      | 分别为 7、6、6 项通过                                                     |
| 浏览器插件本地边界                    | 2 项通过                                                                  |
| 安装器双命令别名                      | 1 项通过，两个命令均执行同一 fixture 入口                                 |
| NSIS 安装器与文件保留                 | 两个真实编译/安装夹具通过                                                 |

### Windows 发行产物

- 安装包：`dist/ZCode-Modefied Preview-4.2.0-win-x64_TEST.exe`。
- 大小：204,057,115 字节，约 194.6 MiB；SHA-256：`def739972d82e825cdcb80c29f63cbfadd599932cc58cfd8e5356de0fe0aef3c`。
- 包内 `buildCommitId=9d73a35a`，版本为 4.2.0；可执行文件的产品名和公司名均为 `ZCode-Modefied Preview` / `ZCode-Modefied`。
- `LICENSE`、`NOTICE.md`、`THIRD-PARTY-NOTICES.md` 与仓库当前字节一致，并包含完整上游链接。
- 校验了 12 个应用及原生 PE 文件，机器类型均为 x64；随包 Agent 提示词、浏览器桥接文档和配置指南使用新品牌。
- 实际启动解包应用，页面标题为 `ZCode-Modefied`，输入区显示新品牌，Host 日志出现 `local services ready, all channels registered`。截图仅作为临时验收证据，验收后删除。
- 发行压缩包位于 `dist/releases/4.2.0/zcode-modefied-4.2.0.tar.gz`，SHA-256 为 `90b3c777ee03615d70c96dcc54ac1cb8c9ab348cb6477a973b8e7cd10466a973`；`dist/latest.json` 与 `dist/install.sh` 位于同一根产物目录。解压执行后，`--version` 返回 4.2.0，`--web --help` 使用 `zcode-modefied`。
- 烟测产生的右键菜单与 `zcode://` 注册项按实际可执行文件路径清理；项目 `TEMP` 在验收完成后清理。

### 验证边界

- 本次只生成和验证 Windows x64；没有生成或验收 Linux、macOS 发行包。
- `pnpm fmt:check` 仍有上游既有格式差异，当前全量报告为 9,772 个文件；本次变更文件按所属工作区单独处理，没有用全量格式化改写基线。
- 全量 CLI 套件未声明通过。过程中观察到与品牌无关的 Memory 夹具 CRLF、POSIX 路径/信号和 Windows ESM URL 断言失败；这些失败未计入通过项，也没有借本次改名改写其业务逻辑。
- 烟测环境调整过程中曾出现既有项目记录，因此不把这些运行环境当作完整的数据隔离证明。本文不记录真实项目内容；运行验收结论只覆盖新品牌、窗口和 Host 启动链路。

CodeGraph 在分支源码修改完成后执行同步；中断造成的引用待解析状态已消除，最终状态以清理临时验收脚本后的索引检查为准。

## 10. 工具链迁移到 Node 26 与 pnpm 12

迁移日期为 2026-12-24。源码基线 [`zai-org/ZCode@82a618d4`](https://github.com/zai-org/ZCode/commit/82a618d43999f50b22115cfba5d602ec2c6b9e8b) 已是 `upstream/main` 的祖先，同步没有新增上游提交，根版本保持 4.2.0。验证环境为 Windows x64。迁移提交为 `eb0c896f` 至 `ef3110eb` 共 9 个；2026-12-25 追加 OpenTUI 后端补丁 `d0cab4d3`，并从该提交重新生成发行产物；同日自包含远程套件的 `9ebc3815` 再次生成 Windows 安装包，见[Web/Server 第 9 节](packages/08-web-server.md)；分支通过稳定性门禁后快进合并到 `main` 并发布 `v4.2.0`，安装包从 `df2cfe23` 生成，见[发布说明](release/4.2.0.md)。

### 工具链

| 组件             | 迁移前  | 迁移后                                                |
| ---------------- | ------- | ----------------------------------------------------- |
| Node.js          | 24.14.0 | 26.15.1，由 mise 安装在 `F:\Tools\mise\data\installs` |
| pnpm             | 10.33.2 | 12.30.1，由 mise 以独立 `pnpm.exe` 提供               |
| mise             | 未使用  | v2026.12.16，位于 `F:\Tools\mise\bin`                 |
| electron-builder | 26.17.0 | 未变，Electron 44.7.0                                 |
| Visual Studio    | 2026    | 未变，CMake 生成器为 `Visual Studio 18 2026`          |

Node 与 pnpm 版本统一由 [mise.toml](../mise.toml) 钉定，根目录与 `apps/zcode-cli` 下的 `.nvmrc`、`.node-version` 与之一致。`mise run <任务>` 经 `scripts/mise-run.mjs` 调用 pnpm。

### 提交清单

| 提交       | 内容                                                  |
| ---------- | ----------------------------------------------------- |
| `eb0c896f` | mise 托管的 pnpm 在 Windows 上按命令名解析            |
| `d3809b83` | 版本钉定与 pnpm 设置迁移到 Node 26.15.1、pnpm 12.30.1 |
| `14ae8a1e` | 第三方声明工具适配 pnpm 12                            |
| `39a88cb0` | Windows 检出下依赖补丁保持 LF                         |
| `a90e3dca` | CLI schema 检查与 lint 工具改由根 workspace 解析      |
| `e9d13937` | Linux E2E 镜像同步到 Node 26 与 pnpm 12               |
| `8a27e2c4` | 文档声明 Node 26 与 pnpm 12 工具链要求                |
| `cbfebcd7` | 刷新工具链输入对应的第三方声明清单                    |
| `ef3110eb` | 每次 pnpm install 都校验 `node_modules`               |
| `d0cab4d3` | OpenTUI 在 Node 26 下保持 koffi 后端，TUI 可以启动    |

### pnpm 12 行为差异与处理

| pnpm 12 行为                                                                         | 影响                                                                                                                               | 处理                                                                                                                    |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 不再读取 `.npmrc` 的 `node-linker` 与 `package.json#pnpm`                            | 布局、overrides 与补丁配置失效                                                                                                     | 三项设置迁入 [pnpm-workspace.yaml](../pnpm-workspace.yaml)；`readWorkspacePatchedDependencies` 是补丁配置的唯一读取入口 |
| 默认 `strictDepBuilds`                                                               | `core-js` 的 `postinstall` 开始执行                                                                                                | `allowBuilds.core-js: false`，与 pnpm 10 下被忽略的行为一致                                                             |
| 默认在 run/exec 前校验依赖                                                           | `apps/zcode-cli` 子工作区触发嵌套 install                                                                                          | 根与子工作区均设 `verifyDepsBeforeRun: false`                                                                           |
| 默认 `optimisticRepeatInstall`，重复 install 只比较 manifest、lockfile 与 patch 内容 | bootstrap 清理 hoisted 补丁目标后的 install 被跳过，补丁包保持缺失，`@zcode/adapters` 构建找不到 `chokidar` 与 `@ai-sdk/anthropic` | 设为 `false`；实测被清理的补丁包全部由 side-effects cache 恢复                                                          |
| 清理子工作区 `.bin` 中悬空的 `tsx` shim                                              | `pnpm --dir apps/zcode-cli exec tsx` 失败                                                                                          | `db:schema:check`、`db:schema:update` 改用 `pnpm --filter zcode-modefied-cli exec`                                      |
| 按 patch 文件的工作区字节应用补丁                                                    | autocrlf 检出为 CRLF 时，补丁结果与目标 blob 不一致                                                                                | `.gitattributes` 固定 `patches/*.patch text eol=lf`                                                                     |
| lockfile 前置 `packageManagerDependencies` 引导文档                                  | 声明工具解析锁文件文档的位置变化                                                                                                   | `scripts/third-party-npm.mjs` 按项目文档解析，补丁 hash 与 `pnpm list` 结果归一后比较                                   |
| `pnpm list --prod` 的结果变化，且不读取 `npm_config_*`                               | 生产依赖图与迁移前不一致                                                                                                           | 改用 `--lockfile-only`，并与锁文件 dependencies/optionalDependencies 闭包取并集；1200 个声明包与迁移前一致              |
| 内置 `stage` 命令遮蔽同名 package script                                             | `pnpm --filter @zcode/server-cli stage` 报 `ERR_PNPM_STAGE_SUBCOMMAND_REQUIRED`，不执行本地组装                                    | 文档命令改为 `run stage`；脚本名不变                                                                                    |

### 启动链路

```mermaid
flowchart TD
    A["mise run bootstrap"] --> B["install 任务<br/>pnpm install"]
    B --> C["bootstrap.mjs<br/>清理 hoisted 补丁目标"]
    C --> D["pnpm install<br/>校验 node_modules"]
    D --> E["从 side-effects cache<br/>恢复补丁包"]
    E --> F["prepare:desktop-runtime<br/>agent bundle、runtime host、<br/>native search、entry shim"]
    F --> G["build:bootstrap"]
    G --> H["bundle:desktop<br/>Windows x64 安装包"]
    G --> I["build:zcode<br/>命令行发行包"]
```

### 验证记录

| 检查                                                                                                                                                                | 结果                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `node scripts/check-workspace-freshness.mjs`                                                                                                                        | 通过，`upstream/main` 无新增提交                                             |
| `pnpm install --frozen-lockfile`                                                                                                                                    | 通过，lockfile 仅新增引导文档                                                |
| `node --test scripts/test/third-party-npm-platform.test.mjs scripts/test/bootstrap-patched-dependencies.test.mjs scripts/test/arms-patch-install-contract.test.mjs` | 10 项通过                                                                    |
| `node --test scripts/test/sqlite-schema-contract.test.mjs`                                                                                                          | 8 项通过                                                                     |
| `pnpm test:engineering packages/desktop/test/miseToolchainEnv.test.ts`                                                                                              | 2 项通过                                                                     |
| `pnpm typecheck`、`pnpm --filter zcode-modefied-cli typecheck`                                                                                                      | 通过；CLI 34 个 Turbo 任务通过                                               |
| `pnpm lint`、`pnpm --filter zcode-modefied-cli lint`                                                                                                                | 均为 0 errors；warning 分别为 525 与 89，数量与迁移前相同                    |
| `pnpm db:schema:check`、`pnpm architecture:check --changed`                                                                                                         | 通过，0 violations                                                           |
| `node scripts/licenses.mjs check`                                                                                                                                   | 通过；迁移提交没有改变 `THIRD-PARTY-NOTICES.md`，`d0cab4d3` 增加一行补丁登记 |
| `mise run install`                                                                                                                                                  | 通过                                                                         |
| `ZCODE_ENV=production mise run bootstrap`                                                                                                                           | 通过，耗时 169 s                                                             |
| `pnpm bundle:desktop -- --os win --arch x64`                                                                                                                        | 退出码 0，耗时 516 s                                                         |
| `pnpm build:zcode --base-url https://downloads.example.com/zcode/ --out-dir dist`                                                                                   | 退出码 0，耗时 158 s                                                         |
| 登记补丁后的 `pnpm install --frozen-lockfile`                                                                                                                       | 通过，pnpm 没有改写 lockfile                                                 |
| 补丁后的 `node --test`（上述三个脚本测试）与 `pnpm test:engineering packages/desktop/test/miseToolchainEnv.test.ts`                                                 | 分别为 10 项与 2 项通过                                                      |
| 从 `d0cab4d3` 重新构建 `pnpm bundle:desktop -- --os win --arch x64`                                                                                                 | 退出码 0，耗时 476 s                                                         |
| 从 `d0cab4d3` 重新构建 `pnpm build:zcode`                                                                                                                           | 退出码 0，耗时 145 s                                                         |

本次改动文件中，`packages/desktop/test/e2eElectronServiceLifecycle.test.ts` 与 `scripts/test/arms-patch-install-contract.test.mjs` 存在既有的格式差异，位于未改动的行；其余改动文件通过格式检查。

### 发行产物

| 产物                                              | 结果                                                                                                                                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dist/ZCode-Modefied-4.2.0-win-x64.exe`           | 304,294,587 字节；SHA-256 `2c397514a4a34b51ee34f540a4720137c1101461605a551774dd2f2cdc1a3660`；内置 linux-x64 的 Source Server 发行包，由 `df2cfe23` 生成                                                        |
| 安装包身份                                        | `ProductName` 与 `CompanyName` 为 `ZCode-Modefied`，`FileVersion` 为 4.2.0；`app.asar` 内 `buildCommitId=df2cfe23`、`zcodeProductFlavor=production`                                                             |
| 包内 Source Server                                | `resources/source-server/4.2.0/` 含 descriptor 与 `zcode-server-linux-x64.tar.gz`（101,393,991 字节）；解析规则与验证记录见[Web/Server 第 9 节](packages/08-web-server.md)                                      |
| 包内文件                                          | `LICENSE`、`NOTICE.md`、`THIRD-PARTY-NOTICES.md` 与仓库字节一致；主程序、`zcode-runtime-host.exe`、`zcode-preinstalled-entry-shim.exe`、`zcode-installer-process-helper.exe` 与 `rg.exe` 的 PE 机器类型均为 x64 |
| `dist/releases/4.2.0/zcode-modefied-4.2.0.tar.gz` | 89,005,130 字节；SHA-256 `11d2876de0c9a33be8b42abea37a1af29104ed00dbf1c17559d9d5a027491546`，与 `sha256.txt`、`dist/latest.json` 一致；由 `df2cfe23` 生成                                                       |
| 命令行包运行                                      | Node 26.15.1 下 `--version` 返回 4.2.0，`--help` 与 `--web --help` 使用 `zcode-modefied`；`--web` 在 `127.0.0.1:3039` 返回 200，`/api/server-info` 的 workspace 为隔离目录；TUI 结果见下节                      |

### 命令行 TUI 启动结果

对解压后的发行包执行真实 PTY 首屏检查：以 node-pty 启动 `bin/zcode.mjs`，等待可见文本同时出现 `ZCode-Modefied` 与登录提示，再发送 Ctrl+C 退出。数据目录与 `HOME`、`USERPROFILE` 均指向隔离目录。

| 运行时 Node               | `ef3110eb` 构建的发行包                                                                                                | `d0cab4d3` 构建的发行包       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| 24.22.1（系统安装）       | 首屏渲染成功，Ctrl+C 退出码 0                                                                                          | 首屏渲染成功，Ctrl+C 退出码 0 |
| 26.15.1（mise，默认参数） | 启动失败，退出码 1：`Failed to initialize OpenTUI render library: Node FFI backend does not support usize until (yet)` | 首屏渲染成功，Ctrl+C 退出码 0 |

Node 26.15.1 默认可以加载 `node:ffi`，Node 24.22.1 不能。`@mbears/opentui-core@0.2.15` 的 `loadBackend()` 在 `node:ffi` 可加载时优先选择该后端，而该后端不支持 OpenTUI 符号表中的 `usize` 参数类型。只导入 `@zcode/tui` 不会加载原生库，不能作为 TUI 可用的证据。npm 镜像上 `@mbears/opentui-core` 的最新发布版本为 0.2.15。

`d0cab4d3` 以 `patches/@mbears__opentui-core@0.2.15.patch` 让 `loadBackend()` 在 Node 上一律使用发行包内的 koffi 2.15.6，说明见 [TUI 渲染器规格](../apps/zcode-cli/docs/design/v2/ink-tui-renderer.md)。打补丁之前，`NODE_OPTIONS=--no-experimental-ffi` 也能让 Node 26.15.1 正常启动，该配置在打补丁后没有重复测试。

仓库自带的 `scripts/zcode-distribution-smoke.mjs` 在 Node 26.15.1 下通过了 TUI 导入、首屏渲染、键盘退出，以及 `--web` 的页面、`server-info`、workspace 和 WebSocket 检查；最后一步的 `SIGTERM` 退出码断言在 Windows 上不成立。该脚本的 `finally` 清理在 Windows 上会因 `conpty.node` 被占用抛出 `EPERM`，掩盖真实结果。

### 桌面隔离启动

以 `dist/win-unpacked/ZCode-Modefied.exe` 启动，隔离变量为 `HOME`、`USERPROFILE`、`ZCODE_DATA_BASE_DIR`、`ZCODE_DESKTOP_HOME_DIR`、`ZCODE_DESKTOP_USER_DATA_DIR` 与 `ZCODE_DESKTOP_SESSION_DATA_DIR`，并传入指向已存在目录的 `--user-data-dir`。

- 主进程日志依次出现 `[arms] electron initialized env=prod version=4.2.0`、创建主窗口与 `local services ready, all channels registered`，启动后约 6 s Host 就绪；Windows runtime host 随后拉起，主进程没有 error 级日志。
- 与打补丁前的构建相比，`app.asar` 的 32,034 个条目中有 13 个不同，均位于 `out/` 下。其中 5 个构建就绪标记与 `build-meta.json` 含构建时间；另外 7 个是入口脚本与 `renderer` 下的条目，两次构建之间桌面端源码没有变化，但内容不同的原因没有核实。`node_modules` 下的条目与 `app.asar.unpacked` 全部一致。
- 窗口标题为 `ZCode-Modefied`，页面显示 `欢迎来到 ZCode-Modefied` 登录页。
- 隔离启动期间，真实数据目录的日志中没有本次进程的记录，`%APPDATA%\ZCode-Modefied` 下没有文件。
- 启动会改写 `HKCU\Software\Classes\zcode`、`HKCU\Software\Classes\Directory\shell\ZCode.OpenInZCode` 与 `HKCU\Software\Classes\Drive\shell\ZCode.OpenInZCode`，使其指向解包目录的可执行文件；退出后按启动前的导出恢复，恢复结果与启动前快照逐字节一致。

隔离条件有两点原因：

- `applyEarlyDataBaseDirBootstrap()` 读取 `homedir()` 下 `.zcode/v2/setting.json` 的 `dataBaseDir`，其优先级高于 `ZCODE_DATA_BASE_DIR`。只设置 `ZCODE_DATA_BASE_DIR` 不能保证隔离；本次验证同时覆盖了 `HOME` 与 `USERPROFILE`。
- Electron 44 在 `HOME` 与 `USERPROFILE` 被覆盖时，`app.setPath` 之前的 `app.getPath("userData")` 抛出 `Failed to get 'userData' path`。`appARMSBootstrap.ts` 在模块求值阶段调用该接口，`armsInitPromise` 拒绝后，启动链在 `await armsInitPromise` 处中断，主窗口不再创建。传入 `--user-data-dir` 后不再出现该错误。不覆盖 `HOME` 与 `USERPROFILE` 的常规启动不受该现象影响。

### 已知限制

- `@mbears/opentui-core@0.2.15` 经仓库补丁固定使用 koffi 后端。只有在更新的 `@mbears/opentui-core` 不打补丁也能处理 `usize` 时，才应移除该补丁。
- pnpm 12 的非冻结 install 会重新解析依赖图。执行 `pnpm patch-commit` 时 lockfile 有 1,224 行变化，安装结果为 +192 −27：`react-grab` 由 0.2.0 变为 0.1.37，`@noble/hashes@2.2.0`、`@vitest/coverage-v8@4.1.4` 与 `agent-install@0.0.6` 被移除，大量快照键增加了 peer 后缀。本次没有采用该结果：还原 lockfile 后只手工登记新补丁的 4 处条目，并以 `pnpm install --frozen-lockfile` 验证。此后新增依赖或补丁时需要先确认这一行为。
- `scripts/zcode-distribution-smoke.mjs` 在 Windows 上不能直接给出结论：`finally` 中的 `rm` 会因 `conpty.node` 被占用抛出 `EPERM`，最后的 `SIGTERM` 退出码断言只适用于 POSIX。
- `cpu-features` 的构建脚本在本机失败（node-gyp 11.5.0 不识别 VS 2026），pnpm 12 会移除构建失败的可选依赖。本次安装均通过 `pnpm_config_allow_builds` 环境变量把 `cpu-features` 设为 `false`，使其保持已安装但不编译绑定；`ssh2` 的 crypto binding 同样未构建。该环境变量处理没有写入仓库配置。
- `pnpm --dir apps/zcode-cli typecheck`、`lint`、`test`、`build:sea`、`release` 在当前检出上因缺少 `turbo`、`tsx` 而失败，需要改用 `pnpm --filter zcode-modefied-cli <命令>`。`.vscode/tsup-watch.mjs`、`.vscode/vite-dev.mjs`、`packages/desktop/scripts/run-all-e2e-coverage.mjs`、`packages/desktop/scripts/run-e2e-session-lifecycle-stress.mjs` 与 `scripts/dev-desktop-remote-prod.mjs` 仍写死 `pnpm.cmd`，在只有 `pnpm.exe` 的环境下不能直接使用。
- 以下位置未随本次迁移更新：`apps/zcode-cli/e2e/compact-microcompact/Dockerfile`、`scripts/native-search-tools-unix.mjs` 的 Node 24 校验、SEA 相关代码与文档。SEA 基座内嵌的 Node 版本未验证。
- Linux E2E 镜像没有在本机构建，`node:26.15.1-bookworm` 与 `node:26.15.1-bookworm-slim` 标签在当前网络下未能核对。
- 只生成并验证了 Windows x64 的安装包与命令行包；没有生成 Linux、macOS 发行包，没有运行 E2E 与浏览器验收。
- CLI 测试会把数据写入 `HOME` 下的 `.zcode` 与 Windows 凭据管理器，运行时必须同时覆盖 `HOME`、`USERPROFILE` 与 `ZCODE_DATA_BASE_DIR` 并去掉 `NODE_OPTIONS`，详见[发布说明](release/4.2.0.md)。推送附注标签时，pre-push 的受影响工程测试以 `origin/staging` 为基线；fork 没有该分支，需要用 `ZCODE_PRE_PUSH_BASE` 指定基线。
- `package.json`、`apps/zcode-cli/package.json`、`pnpm-lock.yaml` 或 `pnpm-workspace.yaml` 变化后，需要重新执行 `node scripts/licenses.mjs notices`。
- `docs/` 中的历史验证记录保留当时的 Node 24 版本号，没有改写。
