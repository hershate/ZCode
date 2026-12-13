# packages/session-control — 独立会话控制核心

## 1. 定位

`@zcode/session-control` 将跨会话查询、执行、等待、组织与导航抽成独立端口/用例核心。包仅依赖 zod，公开 `contracts`、`cli`、`app` 和测试专用 `testing` 四个入口。[package.json](../../packages/session-control/package.json)、[CONTRACT.md](../../packages/session-control/src/CONTRACT.md)

CLI 与 App 用例不相互导入；生产身份、权限、owner 和 trace 由适配器注入，模型 JSON 不能自行提供。

## 2. 方法面

| CLI：8 个方法    | App：额外 4 个方法，共 12 个 |
| ---------------- | ---------------------------- |
| ListSessions     | ListProjects                 |
| ReadSession      | OpenSession                  |
| CreateSession    | SetSessionArchived           |
| ForkSession      | SetSessionPinned             |
| SendToSession    | —                            |
| WaitSessions     | —                            |
| InterruptSession | —                            |
| RenameSession    | —                            |

CLI facade 位于[application/cli](../../packages/session-control/src/application/cli/index.ts)，App facade 位于[application/app](../../packages/session-control/src/application/app/index.ts)。App 线格式另有 12 个封闭 `appControl/*` 意图和 cancel。[shared app-control](../../packages/shared/src/app-control/contract.ts)

## 3. 两类调用方与身份

- **会话类 caller**：模型的会话控制工具，带 rootSession；self-wait 必须拒绝。
- **客户端类 caller**：Window Host 为扩展等可信非会话客户端构造，没有 rootSession，不执行 self-wait 判定；只存在 App 范围。

`TrustedContext` 包含 callerId、allowedScopes、可选 discoveryScopes、signal、uiTarget、traceId/turnId/toolCallId。完整 SessionRef 包含 kind、workspacePath/identity、sessionId，App 还可带 project/sourceServerId。[contract/common.ts](../../packages/session-control/src/contract/common.ts)

模型工具只看到裸 `sessionId`，完整引用退回端口和用例层：

```mermaid
flowchart LR
    M["模型输入 sessionId + business fields"] --> R["可信 adapter resolveSession"]
    R --> C["完整 SessionRef + TrustedContext"]
    C --> A["AccessPort.authorize"]
    A --> P["Query / Execution / Organization / Navigation port"]
    P --> V["结果 schema + scope 复验"]
```

ID 解析只在本 Host 或本机 CLI 会话库进行；找不到与越权一样返回 forbidden，避免泄露其他范围的存在性。当前 `sess_` 与历史 `session_` 格式均支持，不能改写前缀查找。

## 4. 授权与 fence

`AccessPort.authorize` 返回 `{scope, fence}`。scope 可为 CLI workspace，或 App 的 host/project/workspace；fence 是 owner 可复核的授权/代际凭据。

- discoveryScopes 只用于 listProjects/listSessions，不能扩大正文、执行、组织或导航权限。
- 显式空 discoveryScopes 不回退 allowedScopes。
- 列表结果必须包含实际 searchScope 和 unavailableSources；空结果只表示成功搜索范围内无匹配。
- 每次 owner 调用前后都要校验连接代际，最终提交不能拿预检当永久许可证。
- AppControlBinding 只能由 Host 的活跃 CLI 连接或进程内可信组件构造；模型参数不能注入 sourceServerId、权限或 bypass。

[AppControl service contract](../../packages/services/src/app-control/contract.ts)

## 5. 请求身份与结果

端口中的写操作使用 `requestId` 作为幂等键；工具层不暴露该字段，而是注入 `retryOf ?? toolCallId`。模型只在重试不确定结果时回传上一次回执的 requestId 为 retryOf。

结果类型：

- `CreateSessionResult` 分开报告 creation、firstInput、delivery，并带 operation；
- `SendToSessionResult` 返回 session、operation、admission、delivery；
- `ForkSessionResult` 返回新 session 与 requestId；
- admission/delivery 组合由 superRefine 校验，accepted 不可能对应 delivery=none。

核心还复验 owner 返回的引用是否仍在原可信范围内，project/source 是否内部一致。核心不保存第二份 ledger 或 queue，也不自行重试 mutation。[contract/results.ts](../../packages/session-control/src/contract/results.ts)

## 6. WaitSessions 观察模型

```mermaid
stateDiagram-v2
    [*] --> accepted
    accepted --> queued
    queued --> running
    running --> completed
    running --> interrupted
    running --> failed
    running --> needs_attention
    accepted --> idle
    queued --> idle
    running --> idle
    completed --> [*]
    interrupted --> [*]
    failed --> [*]
    needs_attention --> [*]
```

- accepted/queued/running/idle 不满足等待；completed/interrupted/failed/needs_attention 满足。
- 每个 OperationFeed 的 initial 与 updates 必须同 epoch、revision 严格递增；断连、换代或缺口必须 invalidated。
- any/all 可多目标；满足一个目标后关闭该 feed，all 继续观察其他目标。
- 默认 30 秒，最大 300 秒；timeoutMs=0 只收齐 initial 后判断，不等待 updates。
- self-wait 和重复 operation 在访问端口前拒绝。取消只停止观察，不取消目标执行。
- feed.close 必须幂等并及时释放，迟到 open 也要关闭。

[contract/observation.ts](../../packages/session-control/src/contract/observation.ts)

## 7. 生产适配位置

| 层                             | 适配职责                                                             |
| ------------------------------ | -------------------------------------------------------------------- |
| CLI core session-control tools | 只在允许的根 runtime 注册工具；子代理/workflow/辅助会话不继承        |
| CLI bootstrap                  | CLI 本机库与活跃 manager 适配；App 侧通过反向 appControl RPC 调 Host |
| services app-control           | Host 授权、项目发现、任务/会话执行、创建回执与幂等、扩展 bindClient  |
| desktop app-control-navigation | 真正执行 openSession；校验通过不等于 UI 已打开                       |
| extension gateway              | 为可信客户端绑定范围，注入 inputSource，按能力授权与审计             |

[core binding](../../apps/zcode-cli/packages/core/src/tool/session-control/contract.ts)、[bootstrap binding](../../apps/zcode-cli/packages/bootstrap/src/session-control/contract.ts)、[AppControl spec](../../docs/architecture/zcode-app-control-design.md)。

## 8. 错误与测试

稳定错误码为 invalid_input、invalid_output、forbidden、self_wait、unavailable、conflict、cancelled、observation_invalid。底层异常文本不直接作为模型协议错误，避免泄露路径、远端地址或 Provider 细节。

包内 Vitest 使用手动 deadline、deferred 和可控 feed，无真实进程、文件、网络或定时器。它证明核心用例，不证明 Host/CLI 的跨进程授权、RPC 原子性或真实导航；这些需要生产适配器集成与 Desktop/Mobile E2E。[测试配置](../../packages/session-control/vitest.config.ts)
