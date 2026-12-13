# 辅助应用、评测工具与仓库支撑

覆盖 dev-docs、stream-animate、e2e-report、prompt-trajectory、provider-regression、共享 TypeScript 配置，以及顶层脚本、配置和材料目录。

## 1. `apps/dev-docs`

`@zcode/dev-docs` 是 React + Vite 的开发者文档应用，提供：

- stdio 流量与 mock/real 记录查看；
- 协议 surface、概念、结构和字段索引；
- 能力地图与功能边界图；
- 搜索、筛选、高亮和可视化导航。

入口命令为 `pnpm dev:docs`，构建为 `pnpm build:docs`。[package.json](../../apps/dev-docs/package.json)、[App.tsx](../../apps/dev-docs/src/App.tsx)、[protocolDocs 数据](../../apps/dev-docs/src/data/protocolDocs.ts)

它是开发辅助应用，不是线上产品文档的权威生成器；当前事实仍应回到源码和现行 spec。

## 2. `packages/stream-animate`

`@zcode/stream-animate` 是独立的流式输出动画实验与样本运行包：

- `src/server` 提供开发 HTTP 服务和样本执行；
- `run:sample` 可调用指定 OpenAI-compatible endpoint 并保存原始流、正文、摘要和指标；
- React/Vite 页面用于展示动画。

[server 入口](../../packages/stream-animate/src/server/index.ts)、[sample CLI](../../packages/stream-animate/src/server/cli.ts)、[package.json](../../packages/stream-animate/package.json)

默认端口为 5187，可用 `STREAM_ANIMATE_PORT` 覆盖。它包含真实模型调用示例，运行时需要自己的凭据与网络配置，不属于主会话 runtime 的模型执行链。

## 3. `packages/e2e-report`

`@zcode/e2e-report` 将 E2E summary JSON 转为可视化报告 URL，并提供 Chart.js 查看器：

- Node 构建输出 `dist-node`；
- Vite 构建查看器；
- 默认地址 `http://127.0.0.1:4173/`，可用 `ZCODE_E2E_REPORT_VIEWER_BASE_URL` 覆盖；
- Windows 路径统一转为 Vite `/@fs` 形式。

[node/index.ts](../../packages/e2e-report/src/node/index.ts)、[package.json](../../packages/e2e-report/package.json)

Desktop 的 E2E pretest 会先构建其 Node 部分，确保报告读取的是当前 schema。

## 4. `tools/prompt-trajectory`

`@zcode/prompt-trajectory` 用于记录、派生和分析模型轨迹：

- `record` / `record:prompt`：记录运行与提示材料；
- `derive`：从既有轨迹派生分析数据；
- `model-io`：提取模型输入/输出；
- `run:testcases`：运行可复现任务集。

[package.json](../../apps/zcode-cli/tools/prompt-trajectory/package.json)、[README](../../apps/zcode-cli/tools/prompt-trajectory/README.md)

该工具用于比较 prompt、tool schema、模型上下文和响应差异。轨迹包含模型材料时仍需按凭据和用户内容边界处理，不能直接作为公开日志。

## 5. `tools/provider-regression`

`@zcode/provider-regression` 提供配置驱动的 Provider/Model 回归：

- providers 文件与 case list 均有 configHash/listHash；
- provider、model、case 三级并行；
- 每行记录 reasoning level、repetition、执行路径、请求参数、首字/总耗时、finish reason 和判定；
- 支持 pending/running/passed/failed/skipped/untested/cancelled/review；
- dryRun 只验证配置与请求构造，输出脱敏快照。

[contract.ts](../../apps/zcode-cli/tools/provider-regression/contract.ts)、[package.json](../../apps/zcode-cli/tools/provider-regression/package.json)

根命令为 `pnpm provider:regression`；报告生成入口为 `pnpm provider:regression:report`。真实回归需要对应 Provider 凭据与网络，不能用 dryRun 代替模型行为通过证明。

## 6. `tools/typescript`

`@zcode/typescript` 只导出共享 `tsconfig.json`，构建脚本无需编译。[package.json](../../apps/zcode-cli/tools/typescript/package.json)

它用于统一 CLI 各包的 TypeScript 配置，不是另一份 TypeScript 编译器实现。

## 7. `bundled-skills`

`apps/zcode-cli/packages/bundled-skills/` 提供 CLI 内置技能内容，例如动态工作流相关技能。它没有独立 package manifest，不应计入 32 个 CLI workspace 包，但属于发行资产和模型能力来源。[目录](../../apps/zcode-cli/packages/bundled-skills/)

内置技能与官方可安装插件、项目 `.agents/skills`、用户技能和仓库开发技能是不同来源；优先级与发现规则以 CLI adapters 的 catalog/discovery 为准。

## 8. 顶层支撑目录

| 目录                                                                        | 作用                                                                                |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [scripts](../../scripts/)                                                   | bootstrap、构建、桌面/SEA/发行、远程资源、架构、依赖、许可、E2E 和工程检查          |
| [config](../../config/)                                                     | 默认客户端配置与 Built-in Provider release 输入                                     |
| [patches](../../patches/)                                                   | pnpm 对 AI SDK、Electron/WDIO、UI、渲染等依赖的固定补丁                             |
| [third-party](../../third-party/)                                           | 第三方清单、许可原文、原生工具来源、复制组件与材料维护规则                          |
| [public](../../public/)                                                     | 应用图标与公开静态资源                                                              |
| [.agents/skills](../../.agents/skills/)                                     | 面向仓库开发任务的技能与检查流程，不等同于运行时安装插件                            |
| [docs](../../docs/) 与 [CLI v2 specs](../../apps/zcode-cli/docs/design/v2/) | 当前产品/运行/测试规格；历史 plan、working-memory 和 pending 状态需按日期与源码复核 |
| [note](../../note/)                                                         | 本项目的结构化代码与架构理解文档                                                    |

## 9. 工程阅读建议

- 修改构建先读根 scripts 与目标包 scripts，避免只修改 package.json 中的命令文本。
- 修改 Provider 行为先使用小配置做 provider-regression，再结合实际 CLI adapter 证据。
- 修改 E2E 工具先运行工程测试和报告构建，再执行目标 E2E；报告页面不是覆盖证明本身。
- 修改第三方输入后运行许可基础检查，材料缺口按 `inventory.json.reviewRequired` 和 strict 规则处理。[材料维护](../../third-party/README.md)
