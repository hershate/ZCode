# 插件、扩展与文档平台

覆盖 `@zcode-dev/plugin-api`、`@zcode/design-runtime`、`@zcode/office-runtime`、CLI 官方插件和普通插件运行边界。Extension Host 的进程细节另见[Desktop](05-desktop.md)。

## 1. 四种扩展形态

```mermaid
flowchart TD
    P["Plugin package / marketplace"] --> D{"声明的能力"}
    D -->|skills / commands / hooks / MCP| C["CLI plugin runtime"]
    D -->|ui.surfaces / tool UI metadata| U["MCP Apps UI Plugin"]
    D -->|extension + slots| E["App Extension Host"]
    G["Agent 临时生成 HTML"] --> V["Gen UI sandbox"]
    C --> S["versioned plugin cache + data"]
    U --> S
    E --> W["Window Host capability gateway"]
```

| 形态                  | 执行与状态 owner                                  | 主要用途/边界                                          |
| --------------------- | ------------------------------------------------- | ------------------------------------------------------ |
| 普通插件              | CLI 安装记录、cache、data、MCP/hook/skill/command | 文件兼容的插件能力；运行时不直接从 workspace 执行      |
| UI Plugin（MCP Apps） | 插件 MCP 服务管业务，沙箱页面管视图               | 持续编辑器、文件工具、会话面板；Desktop 本地工作区为主 |
| Gen UI                | Agent 生成 HTML，Host 管输出与 widget state       | 一次性交互图表、解释和原型；无通用 MCP/Node 能力       |
| Extension             | 全 App 唯一扩展进程；Host 管静态声明和授权        | 常驻 App 功能、导航/文件/Composer 插槽和会话能力       |

[UI_PLUGIN.md](../../UI_PLUGIN.md)、[Extension Host 规格](../../docs/plugins/extension-host.md)。

## 2. `@zcode-dev/plugin-api`

这是 **types-only** 包，版本 1.4.0，不包含 JavaScript 运行时。公开：

- 根入口：ExtensionContext、Disposable、scope、view、错误码；
- `/manifest`：extension 键、slots、grants；
- `/sessions`：会话 action 输入与结果；
- `/protocol-v4`：conversation rows、context composition、生成速率。

构建只生成声明，并检查导出没有运行时代码。[package.json](../../packages/plugin-api/package.json)、[README](../../packages/plugin-api/README.md)、[类型导出检查](../../packages/plugin-api/scripts/type-only-exports.mjs)。

插件清单的 `extension.engines.zcode` 声明兼容范围；新增能力/可选字段提升 minor，删除能力或改变语义提升 major。

## 3. 普通插件发现、播种与卸载

官方 definitions 声明 name、version、rootCandidates、requiredSeedPaths、defaultEnabled、listing、hostMcpServerNames 和构建身份。[official-plugin-definitions.ts](../../apps/zcode-cli/packages/bootstrap/src/app/official-plugin-definitions.ts)

`createOfficialPluginPreparation`：

1. 从 filesystem 或 SEA manifest 解析完整来源；
2. 计算来源签名和必需文件事实；
3. 在 seed admission/lock 内复制到版本化 cache；
4. 复核来源和落盘事实，变化时重建，缺文件时拒绝残缺 seed；
5. 写官方 marketplace partition，后续由 CLI plugin discovery 接管。

[bundled-plugins.ts](../../apps/zcode-cli/packages/bootstrap/src/app/bundled-plugins.ts)

卸载集中删除安装记录、cache、最终安装的 data、enabled/options 和 secret；更新只替换 cache，保留 data。普通配置、敏感配置与文件删除分别由对应 adapter 执行，bootstrap 负责编排。[插件兼容规格](../../apps/zcode-cli/docs/design/v2/plugin-compat.md)

## 4. 官方插件清单

| 包                               | 当前版本 | 能力                                                   |
| -------------------------------- | -------: | ------------------------------------------------------ |
| `android-emulator-plugin`        |    0.1.3 | Android SDK/ADB、模拟器与设备自动化；macOS/Windows     |
| `browser-use-plugin`             |    0.5.3 | 内置浏览器技能、工作流与 browser client                |
| `design-plugin`                  |    0.8.0 | HTML 设计、重设计、原型、HTML deck、设计系统与审查     |
| `documents-plugin`               |   0.2.10 | DOCX 创建/编辑/审阅与查看面板                          |
| `image-search-plugin`            |    0.1.1 | 官方图像搜索 MCP 与技能                                |
| `ios-simulator-plugin`           |    0.1.0 | iOS Simulator 工作流和自动化                           |
| `pdf-plugin`                     |   0.2.11 | PDF 处理与查看面板                                     |
| `plugin-creator-plugin`          |    0.1.1 | 插件创建与集成测试指导                                 |
| `presentations-plugin`           |   0.2.10 | PPTX 创建/编辑/审阅与查看面板                          |
| `restore-legacy-sessions-plugin` |    0.1.0 | 旧会话恢复技能与命令                                   |
| `skill-creator-plugin`           |    0.1.0 | 技能创建指导                                           |
| `spreadsheets-plugin`            |   0.2.10 | XLSX 创建/编辑/审阅与查看面板                          |
| `superpowers-plugin`             |    5.1.0 | 软件开发方法论技能集合                                 |
| `visualize-plugin`               |    0.1.2 | Gen UI 可视化技能、widget、样式和 Tweak 资源           |
| `zcode-cua-plugin`               |    0.6.6 | Computer Use 技能/客户端资产；开源后端仍为 placeholder |
| `zcode-guide-plugin`             |    0.3.0 | ZCode 配置指南技能                                     |
| `zcode-site-plugin`              |    0.5.1 | Sites 部署技能、命令、MCP server 与管理面板            |

此外还有不进市场的 `node-repl-host@0.7.2` 官方 seed，为 Browser Use 与 CUA 提供共用 node_repl MCP 宿主。[宿主定义](../../apps/zcode-cli/packages/bootstrap/src/app/official-plugin-definitions.ts)

`bundled-skills` 是不带独立 manifest 的 CLI 内置技能目录，与上述可安装插件分开。[目录](../../apps/zcode-cli/packages/bundled-skills/)

## 5. Office Runtime 与文档插件

`@zcode/office-runtime` 为 documents/pdf/presentations/spreadsheets 提供统一面板契约和构建产物。[contract.ts](../../apps/zcode-cli/packages/office-runtime/contract.ts)

必需产物：

- `dist/server.mjs`：插件 MCP server；
- `dist/ui/assets.json`：面板资产清单；
- `dist/ui/panel.html`：MCP Apps 页面。

官方 seed、SEA、Desktop 和远端资产都把这些文件及 LibreOffice 调用脚本列为必需，缺任一项即拒绝完整能力声明。文档工具的实际程序由预装进程准备，Agent 只继承已发布入口和 PATH。[预装工具规格](../../docs/preinstalled-tools/README.md)

## 6. 设计与可视化

### design-plugin

`design` skill 负责新设计、重设计、颜色任务与视觉审查，输出工作区 HTML 草稿、原型或 deck。资源包含设计骨架、设计系统、craft guides 和检查脚本；design 与 visualize、presentations 的交付边界不同。[README](../../apps/zcode-cli/packages/design-plugin/README.md)

### design-runtime

`@zcode/design-runtime` 是内置浏览器设计模式的页内/宿主运行时：

- 序列化注入 guest 的函数必须自包含；
- 页面事件经固定 bridge、来源/shape/size 校验；
- Host 拥有 CSS 变量预览与 active variant，并在重注入后恢复；
- parse5 只用于 Host 侧本地 HTML 定位与改写；路径或元素不匹配时不写；
- 文件写入使用 expected-content 检查，避免把过期选区写到新文档。

[CONTRACT.md](../../packages/design-runtime/src/CONTRACT.md)、[公开入口](../../packages/design-runtime/src/index.ts)

### visualize / Gen UI

Visualize 提供生成 Gen UI 的技能与资源。页面通过 `window.zcode.widgetState/setWidgetState/sendFollowUpMessage` 和 globals 事件交互；modelContent 才进入后续模型上下文，privateContent 仅留页面。Gen UI 不提供 `callTool`、资源读取、Node 或任意文件访问。[UI Plugin 与 Gen UI 区别](../../UI_PLUGIN.md)

## 7. ZCode Sites 面板

`zcode-site` 使用标准 MCP Apps，不要求宿主增加 Sites 专属协议：

- 页面经 `readServerResource/callServerTool` 调插件 MCP server；
- server 使用宿主授予的官方身份头访问 Sites REST；
- 列表、部署、日志、统计、用量为资源；rename/setBadge/delete 为审批工具；
- 部署本身仍由 Agent + skill + CLI 完成，面板不发起部署；
- 仅 Desktop 本地工作区，草稿和远程工作区不可用。

[面板规格](../../docs/site/sites-panel.md)、[插件契约](../../apps/zcode-cli/packages/zcode-site-plugin/src/contract.ts)

## 8. 权限与数据边界

- 市场 catalog 的 componentTypes 只是展示声明；实际 UI/Extension 能力来自安装后的 manifest。
- Extension 能力必须经过能力表、参数 schema、grants 和审计；扩展进程不获得任意 Service 调用。
- MCP App 资源读取与工具调用是不同权限路径；删除等 destructive 工具需要审批和必要的页面确认。
- 插件文档数据库、widgetState、Host Gen UI state、Extension grants 属于不同 owner，不能相互替代。
- 开源 Computer Use placeholder 与 Browser Use、Android/iOS 自动化、文档查看面板分别验证，不能合并成“原生自动化均可用”的结论。
