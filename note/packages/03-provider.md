# Provider 家族与模型辅助包

覆盖 `@zcode/provider`、`@zcode/provider-node`、`@zcode/model-option-map`、`@zcode/formal-proof` 和 `@zcode/zcode-cua`。

## 1. Provider：配置领域与 Registry

### 三层合成

```mermaid
flowchart TD
    B["Built-in providers + templates"] --> A["Account overlay<br/>只作用于已有 builtin"]
    A --> E["effectiveBuiltinProviders"]
    P["Personal providers"] --> E
    E --> R["ModelConfigRules.composeEffective"]
    R --> C["逐 provider/model 校验<br/>enabled / entitled / current / issues"]
    C --> X["resolvedProviders<br/>展示与诊断"]
    C --> G["Registry<br/>仅 executable models"]
```

实现位于[resolver.ts](../../packages/provider/src/resolver.ts)。关键区别：

- provider 可展示与 model 可执行是不同状态。
- Account entitlement、账号 current、provider enabled、model enabled、schema issue 和 visibility 分别计算。
- Personal 配置可以覆盖字段，但不能把 Account access 当成普通 personal 配置写入。
- Registry 是冻结快照；只有合法且可执行的模型进入，设置页仍可使用完整 resolvedProviders 诊断。

### RegistryService

`ProviderRegistryService` 合并 config/account source 的 revision 和刷新原因，使用 requested/completed generation 收敛并发刷新，向调用方提供一致快照。[registry-service.ts](../../packages/provider/src/registry-service.ts)

`facades.ts` 和 `effective-model-selection.ts` 负责设置页与选择视图；Host 将 Registry 镜像同步给 CLI，session 当前模型仍由 CLI runtime 所有。[公开入口](../../packages/provider/src/index.ts)

## 2. Provider Node：文件、缓存与远端同步

| 组件                                                                                                                | 职责                                                                        |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [provider-config-runtime.ts](../../packages/provider-node/src/provider-config-runtime.ts)                           | 组合 Built-in source、Personal repository、ProviderConfigService 和周期检查 |
| [personal-provider-config-repository.ts](../../packages/provider-node/src/personal-provider-config-repository.ts)   | 文件锁内 read-transform-atomicWrite、内容 revision、跨进程轮询与写代际      |
| [zcode-builtin-provider-config-source.ts](../../packages/provider-node/src/zcode-builtin-provider-config-source.ts) | bundled/active 候选、fs.watch、远端 release 应用与 stale/integrity 检查     |
| [endpoint-scoped-zcode-builtin-source.ts](../../packages/provider-node/src/endpoint-scoped-zcode-builtin-source.ts) | 按 Environment/Endpoint 隔离缓存与刷新                                      |
| [zcode-builtin-remote-synchronizer.ts](../../packages/provider-node/src/zcode-builtin-remote-synchronizer.ts)       | 多进程控制文件租约、普通/force single-flight、退避与结果事件                |
| [zcode-builtin-download.ts](../../packages/provider-node/src/zcode-builtin-download.ts)                             | 下载预算、URL/重定向/大小限制、release 校验                                 |

同步器在文件锁内决定 lease，网络请求在锁外执行，完成后重新进入锁写控制记录。强制刷新与普通在途刷新分开排队，避免 force 只复用一个可能跳过下载的普通请求。

Provider 配置的 secret 与 Registry 视图分离；snapshot 不包含 API key/JWT。R3 的 Provider Provisioning 是本机到远端的单向下发，详见[R3 规格](../../docs/architecture/r3-source-server-remote-architecture.md)。

## 3. model-option-map：受限 CEL 到 Merge Patch

```mermaid
flowchart LR
    S["reasoningLevel/maxOutputTokens map"] --> T["tokenizer"]
    T --> P["recursive-descent parser"]
    P --> E["typed evaluator"]
    E --> M["JSON Merge Patch"]
    M --> A["按顺序应用并检测路径冲突"]
```

- 禁止任意成员访问和函数调用，仅开放受限表达式。
- Model 创建时编译一次，每个请求绑定冻结的 option values。
- 两个选项分别产生 patch，再按顺序应用；写路径前缀重叠被视为冲突。
- provider 只负责能力/配置，实际模型 SDK 调用位于 CLI adapters。

实现：[option-maps.ts](../../packages/model-option-map/src/option-maps.ts)、[compiler.ts](../../packages/model-option-map/src/compiler.ts)、[merge-patch.ts](../../packages/model-option-map/src/merge-patch.ts)。

## 4. formal-proof：产品状态空间模型

`formal-proof` 用 `ProductContext` 描述 runPhase、queue、compactMemory、canCompactAgain、goal、selectedTurn 和 forked，输出 allow/reject/enqueue/choice/system/undefined 等裁决及 trace tree。[model.ts](../../packages/formal-proof/src/model.ts)

它用于检查 compact、fork、goal、消息队列和 query 编辑的组合行为，并可用 Vite 在 4176 端口查看。当前行为需与 CLI product projection 和正式 E2E 对照，不能把可视化状态空间等同于运行覆盖证明。[README](../../packages/formal-proof/README.md)、[产品状态空间规格](../../docs/conversation-product-state-space.md)。

## 5. zcode-cua：开源占位实现

当前包标记 `zcodeCuaPlaceholder: true`，提供 runtime、frame/host display、PiP、Broker 和 Helper 等 API 形状，但所有 Computer Use 能力 fail-closed。[package.json](../../packages/zcode-cua/package.json)、[README](../../packages/zcode-cua/README.md)

```ts
createComputerUseRuntime().execute();
// => isError: true, "Computer Use is not available in this build."
```

实现见[index.js](../../packages/zcode-cua/index.js)。根 Vitest 注册 `cua-placeholder` 项目验证占位边界；当前包 manifest 只有 build 脚本。[vitest.config.ts](../../packages/zcode-cua/vitest.config.ts)

Browser Use 是独立的内置浏览器能力，不因为 CUA placeholder 而自动不可用；二者需要分别验证。

## 6. 相关补丁与依赖边界

根 manifest 对 AI SDK、MCP/WDIO、UI 和渲染依赖使用 pnpm patches，包括 Anthropic/OpenAI-compatible 多模态、Vitest、WDIO、文档渲染与 Radix 等。[根 manifest](../../package.json)、[patches 目录](../../patches/)

Provider 本身不直接调用模型 SDK；CLI adapters 负责模型执行、协议兼容、重试和遥测。分析模型问题时需同时阅读 Provider resolution、model-option-map 和 CLI adapter，而不是只检查内置模型清单。
