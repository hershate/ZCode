# ZCode-Modefied：工作流与交互命令报告

**分析基线**：`b10127cf3fd048c11b3bb442ef43864a24ce4da7`  
**范围**：用户输入与命令、动态工作流、后台业务流、开发/测试/构建/发布。  
**方法**：静态逐函数分析；命令清单以当前帮助表、解析器和 V4 schema 为准，不以历史文档推断。

## 1. 用户交互全景

```mermaid
flowchart TD
  Start["用户输入或点击"] --> Kind{"交互类型"}
  Kind -->|自然语言 / 附件 / 引用| Prompt["普通 Agent turn"]
  Kind -->|CLI 内建命令| Builtin["CommandCenter 本地或 Core 处理"]
  Kind -->|用户 Markdown 命令| Custom["CustomCommandAdapter → 提示词展开"]
  Kind -->|插件命令| Plugin["插件 roots → 同一 CustomCommandAdapter"]
  Kind -->|技能提及 /skill| Skill["Skill 工具加载指令"]
  Kind -->|模型工具| Tool["Registry → hooks → permission → handler"]
  Kind -->|V4 工具栏与行操作| V4["CommandEnvelope → CommandInbox → 原生 handler"]
  Kind -->|原生窗口/设置/浏览器| Platform["IPlatformService → Preload → Main / Host"]
  Kind -->|远程工作区 / 手机| Remote["WS Host / Relay → 已有 Host attachment"]
  Prompt --> Runtime["Core 会话与事件"]
  Builtin --> Runtime
  Custom --> Runtime
  Plugin --> Runtime
  Skill --> Runtime
  Tool --> Runtime
  V4 --> Runtime
  Platform --> Host["Main / Host 状态"]
  Remote --> Host
  Runtime --> View["V4 snapshot / delta / interaction"]
  Host --> View
```

源码中的交互不只有 prompt：CLI 参数路由见 `apps/zcode-cli/packages/cli/src/run.ts:635-735`；Composer 发送见 `packages/ui/src/v4/ConversationComposer.tsx:1518-1636`；桌面平台桥接见 `packages/desktop/src/renderer/src/desktopPlatform.ts:14-80`；V4 命令分发见 `apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/executor.ts:31-60`。

## 2. 命令解析与优先级

### 2.1 识别规则

1. CLI 解析要求输入首字符为 `/`，命令名转小写，其余文本作为 args（`apps/zcode-cli/packages/cli/src/command-center/slash-commands.ts:40-49`）。
2. CLI 内建名优先；未知名再尝试自定义命令；仍不存在时 TUI/headless 返回 Unknown 和可用命令列表（`apps/zcode-cli/packages/cli/src/command-center/create.ts:64-75`；headless 分流见 `prompt-command.ts:493-525`）。
3. App 目录把内建与自定义命令合并，但排除保留名和 `disableNonInteractive` 项（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol/slash-commands.ts:21-51`）。
4. 所有内建名、别名以及额外的 `compress`、`plan` 都是保留名，插件和用户不能借同名命令替换其语义（`apps/zcode-cli/packages/bootstrap/src/slash-command-surface.ts:15-31`）。
5. 普通文字中出现 `/workflow`，而不是完整命令调用，不会被内建正则识别为命令（`apps/zcode-cli/packages/bootstrap/src/builtin-prompt-command.ts:7`、`68-77`）。
6. `/side`、`/btw` 是独立副会话命令；未启用、带附件、上下文引用或没有正文时不走该分支（`packages/shared/src/zcode-protocol-v4/submission.ts:53-72`）。

### 2.2 决策树

```mermaid
flowchart TD
  Input["文本 + 附件 + 当前客户端"] --> Surface{"TUI/headless 或 V4?"}
  Surface -->|TUI/headless| Parse["parseSlashCommand"]
  Parse -->|非斜杠| Normal["正常模型输入"]
  Parse -->|已知| Known{"本地管理 / Core 维护 / prompt 展开"}
  Parse -->|未知| Custom{"可加载的自定义命令?"}
  Custom -->|是| Expand["服务端展开，进入正常 turn"]
  Custom -->|否| Unknown["Unknown command + help"]
  Surface -->|V4| Local{"Composer 本地恢复或 App 操作?"}
  Local -->|是| LocalRun["不进入模型输入"]
  Local -->|否| Visible{"compact / goal / side?"}
  Visible -->|是| Typed["专用 CommandEnvelope"]
  Visible -->|否| Text["sendText 原文"]
  Known --> Runtime["AgentRuntime"]
  Expand --> Runtime
  Typed --> Runtime
  Text --> Resolve["内建 / 自定义 prompt resolver"]
  Resolve -->|未解析| Runtime
  Resolve -->|展开| Runtime
```

这里的“未解析文本继续进入 Runtime”描述 V4/普通 InputFacade 的回退（`apps/zcode-cli/packages/bootstrap/src/app/input-facade.ts:118-144`）；独立 TUI 的未知命令在 `CommandCenter` 提前报错，两者不能混写。

## 3. 20 个内建斜杠命令逐项路由

统一帮助与语法来源是 `packages/shared/src/zcode-slash-command-help.ts:9-199`；下表“桌面”指 V4 共享 UI 的协议行为，不把未展示误认为解析器删除。CLI headless 的特殊早退见 `apps/zcode-cli/packages/cli/src/prompt-command.ts:93-133`、`493-525`。

| 命令与别名                | TUI 路径                                                                                  | Desktop/V4 路径                                                                                                        | 参数、结果与失败分支                                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `/help`                   | 本地输出帮助，不创建 App（`cli/src/command-center/create.ts:77-84`）                      | 无默认 App 目录项；手打文本没有独立 V4 help 类型                                                                       | `/help [command]`；未知帮助项报告可用命令（`slash-commands.ts:287-319`）；headless 在建 App 前直接输出（`prompt-command.ts:93-101`） |
| `/login`                  | 打开选择或执行 OAuth/API key 登录（`create.ts:86-180`）                                   | 登录由 Web/设置/Root 流程承担                                                                                          | 无参数显示 provider 选择；不支持的手动登录或非法参数返回 usage；headless 有专用早退（`prompt-command.ts:115-121`）                   |
| `/logout`                 | 删除共享登录凭据（`create.ts:182-201`）                                                   | 由账号 UI 承担                                                                                                         | 带参数报 usage；缺少能力时明确不可用；headless 走本地 logout（`prompt-command.ts:122-128`）                                          |
| `/compact [instructions]` | 原文提交 App，Core 执行手动 compact（`create.ts:203-207`）                                | 解析成 `compact` V4 命令；V4 固定模型且不带 instructions（`shared/.../submission.ts:39-40`；`goal-compact.ts:82-146`） | 忙碌时入 FIFO；已有 compact 拒绝；失败/停止后持有队列（`goal-compact.ts:45-67`、`200-239`）                                          |
| `/init [notes]`           | 交给 App 的内建 prompt resolver（`create.ts:209-216`）                                    | 默认目录项；经 sendText 展开成普通 turn                                                                                | 构造检查并创建/更新工作区 AGENTS.md 的提示（`bootstrap/src/builtin-prompt-command.ts:43-53`、`79-121`）；仍受工具权限约束            |
| `/expert [task]`          | 专用 expert 工作流 facade（`create.ts:231-233`；`handlers/expert.ts:14-104`）             | 无默认 V4 目录项                                                                                                       | status/resume/stop/cancel 与任务启动分支见 `handlers/expert.ts:106-133`；启动/恢复在非 guarded 时切 yolo                             |
| `/effort`，`/variant`     | 列表或调用 `setThoughtLevel`（`create.ts:235-237`；`handlers/effort.ts:8-74`）            | 工具栏调用模型配置命令，不走文本解析                                                                                   | 当前模型不支持时返回不可用；非法 effort 回显可用级别                                                                                 |
| `/dwf`                    | 本地调用 list/cancel/resume run 能力（`create.ts:239-241`；`handlers/dwf.ts:25-57`）      | 工作流面板使用 V4 run 操作                                                                                             | cancel 无 ID 时只在唯一在飞项上自动选择；多个候选列出让用户点名（`handlers/dwf.ts:59-97`）；resume 透传结构化拒绝（`148-165`）       |
| `/fork`                   | 无参数可打开 checkpoint picker；委派 `forkApp` 或 App（`create.ts:256-280`）              | 行级 forkAssistant，支持受管 worktree 目标                                                                             | 无 checkpoint 能力的客户端走运行时命令；失败需要消息/存储/artifact 适配器（`core/.../workspace-fork.ts:83-171`）                     |
| `/locale`，`/language`    | 显示或持久 locale（`create.ts:286-288`；`handlers/locale.ts:7-58`）                       | 设置服务与广播同步                                                                                                     | 支持 auto、en-US、zh-CN；非法输入列出可选值；返回配置路径                                                                            |
| `/mcp`                    | 查询或连接/断开服务器（`create.ts:290-292`；`handlers/mcp.ts:7-83`）                      | 设置页与 MCP 状态服务                                                                                                  | 无参数默认 list；缺 server 名报 usage；状态含 transport、tool count 与首行错误（`mcp.ts:85-103`）                                    |
| `/plugins`，`/plugin`     | 面板、启停和卸载（`create.ts:294-296`；`handlers/plugins.ts:15-75`）                      | 设置/插件管理界面                                                                                                      | 启停作用于新会话；uninstall 要求 `--force` 或 `-f`（`plugins.ts:77-128`）                                                            |
| `/mode`                   | 显示或设置 plan/build/edit/yolo/guarded（`create.ts:282-284`；`handlers/mode.ts:8-40`）   | V4 `switchCollaborationMode`                                                                                           | 非支持值报告可用模式；客户端缺 setter 时明确不可用                                                                                   |
| `/model`                  | 列出或按 provider/model 切换（`create.ts:298-300`；`handlers/model.ts:7-59`）             | V4 `switchModelConfig`                                                                                                 | 目录精确匹配后验证 reasoning；显式选择可持久默认项（`model.ts:61-90`）                                                               |
| `/new`，`/clear`          | 创建新 App、重置 projection（`create.ts:306-331`）                                        | 新会话按钮 / `createSession`                                                                                           | 带参数报 usage；不支持 newApp 时报告不可用                                                                                           |
| `/resume`，`/continue`    | 无参数可显示会话选择；恢复并加载 transcript（`create.ts:346-381`）                        | 打开历史会话触发冷恢复订阅                                                                                             | 不存在/恢复失败分别返回 sessionNotFound/resumeFailed（`cold-session-resume.ts:36-47`）                                               |
| `/rewind`                 | 可打开 checkpoint picker；原文进入 Core rewind（`create.ts:243-254`）                     | 文件恢复/编辑重发对应 V4 命令                                                                                          | status、latest、checkpoint id；支持 workspace 与 message 分支（`core/.../rewind.ts:36-108`）                                         |
| `/skill`                  | 无参数列技能；有名字时构造强制 Skill 调用提示（`create.ts:334-343`）                      | 技能提及/普通文本同样最终走 Skill 工具                                                                                 | 不存在时给相似名称；目录失败仍返回找不到（`core/.../skill.ts:167-203`）                                                              |
| `/goal`，`/target`        | 查询、set、replace、pause、resume、clear（`create.ts:302-304`；`handlers/goal.ts:15-87`） | 解析为 sendGoalCommand/resumeGoal 等（`shared/.../submission.ts:41-50`）                                               | 已有 goal 时替换需确认；Plan 下不自动续跑；V4 Plan + Goal 互斥（`goal-compact.ts:69-80`）                                            |
| `/workflow [task]`        | 功能门通过后交给 App 展开（`create.ts:218-229`）                                          | 默认目录项；sendText → 内建 prompt 展开                                                                                | 禁用时在本地/headless 报 WORKFLOW_DISABLED_NOTICE，不创建模型轮（`prompt-command.ts:102-110`）；执行还需 CreateWorkflow 确认         |

### 3.1 Headless 的特殊性

`zcode -p` 默认 mode 为 yolo，但 CreateWorkflow 仍是特殊确认边界（`apps/zcode-cli/packages/cli/src/run.ts:50-54`；`prompt-command.ts:245-255`）。只有 help/login/logout/无参数 skill 在创建 App 前直接处理，expert/goal 走 Command Center；可解析的自定义命令与 init/workflow 保留原文交给 facade，以便统一展开并等待后台工作（`apps/zcode-cli/packages/cli/src/prompt-command.ts:296-337`）。

普通 headless 完成后仍等待后台 Agent/Bash/workflow 及通知回合稳定，再输出最后一个非空回合的响应（同文件 `353-381`）。`stream-json` 使用常驻单一事件写者，最后输出 result；普通 text 与 JSON 输出共用同一结果选择（同文件 `324-351`、`393-465`）。

## 4. 用户/插件自定义命令

### 4.1 发现与覆盖规则

| 规则           | 当前实现                                                                         | 证据                                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 根来源         | 额外 root、用户目录、项目当前目录至 Git 根、additionalDirectories、插件 root     | `apps/zcode-cli/packages/adapters/src/commands/roots.ts:21-71`                                                                                |
| 同级目录       | `.zcode/commands` 与 `.agents/commands` 同时合并，`.zcode` 先扫描                | `apps/zcode-cli/packages/adapters/src/commands/roots.ts:107-117`                                                                              |
| 文件类型       | 递归扫描 `.md`，子目录形成 `:` 分隔命令名                                        | `apps/zcode-cli/packages/adapters/src/commands/index.ts:234-280`                                                                              |
| 同名冲突       | priority 先到先赢；后到项忽略并写 duplicate warning                              | `apps/zcode-cli/packages/adapters/src/commands/index.ts:61-88`                                                                                |
| 保留名         | 内建/别名/compress/plan 不进入自定义展开                                         | `apps/zcode-cli/packages/bootstrap/src/custom-command-prompt.ts:8-17`                                                                         |
| frontmatter    | description、argument-hint、allowed-tools、model、skills、disable-noninteractive | `apps/zcode-cli/packages/adapters/src/commands/index.ts:26-33`、`184-224`                                                                     |
| 禁用           | 配置的 commandOverrides 路径在发现阶段剔除                                       | `apps/zcode-cli/packages/adapters/src/commands/index.ts:35-46`、`61-70`                                                                       |
| 非交互目录标记 | App 协议目录过滤；`commands` 管理输出显示 interactive only                       | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/slash-commands.ts:40-50`；`apps/zcode-cli/packages/cli/src/commands-command.ts:175-177` |
| 失败隔离       | 缺失目录为空；非法名字/frontmatter/读取错误产生诊断                              | `apps/zcode-cli/packages/adapters/src/commands/index.ts:132-224`                                                                              |

`disable-noninteractive` 是目录元数据，不应被描述为工具权限。当前通用展开函数只负责正文、技能前言与参数，不把权限决策放在文本展开层（`apps/zcode-cli/packages/contracts/src/commands/index.ts:150-168`、`262-288`）。

### 4.2 插件命令来源

插件发现只在 enabled 且 workspace 信任门通过时解析组件，聚合 commandRoots 与 skillRoots（`apps/zcode-cli/packages/adapters/src/plugins/index.ts:225-303`）。manifest 中的命令可由默认目录或对象声明提供；inline content/source 会先物化为插件 data 目录中的 Markdown，再复用普通自定义命令 loader（`apps/zcode-cli/packages/adapters/src/plugins/plugin-components.ts:343-438`）。

对象命令要求 `source` 与 `content` 二选一，source 不能越出插件根；非法名字、缺失文件和路径逃逸都有诊断（同文件 `354-416`）。生成动作不写业务会话，也不执行 shell。

### 4.3 参数、技能与 shell 块

```mermaid
flowchart TD
  File["Markdown 正文 + frontmatter"] --> Read["读取与 frontmatter 剥离<br/>adapters/commands/index.ts:92-130"]
  Read --> Shell["先识别 ! 行内块和 fenced 块<br/>contracts/commands/index.ts:150-216"]
  Shell --> Vars{"插件/skill 变量能否解析?"}
  Vars -->|否| Notice["写入未执行说明，不生成 shell 调用"]
  Vars -->|是| Handoff["生成‘用 Bash 工具执行’的模型指令"]
  Notice --> Args
  Handoff --> Args["$ARGUMENTS 与 $1 位置替换<br/>contracts/commands/index.ts:237-259"]
  Args -->|有参数但无占位符| Append["追加 User arguments"]
  Args --> Skills["添加 Required skills 前言<br/>contracts/commands/index.ts:262-288"]
  Append --> Skills
  Skills --> Agent["提交普通 Agent turn"]
  Agent --> Actual["Skill / Bash 仍走标准工具生命周期与权限"]
```

Shell 内容不会在命令发现阶段自动运行；未解析变量、风险判断与用户审批统一落到工具执行边界（`apps/zcode-cli/packages/contracts/src/commands/index.ts:171-216`）。Windows 插件路径会转为正斜杠供 shell 使用（同文件 `219-234`）。

## 5. `/workflow` 端到端业务工作流

### 5.1 阶段、所有者与持久化

| 阶段           | 执行者/函数                                  | 输入 → 输出                                     | 持久化与失败                                  | 证据                                                                           |
| -------------- | -------------------------------------------- | ----------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------ |
| 1. 命令展示    | App 目录或 CLI 帮助                          | 功能门、保留名、用户参数                        | 禁用时隐藏或本地拒绝                          | `apps/zcode-cli/packages/bootstrap/src/zcode-protocol/slash-commands.ts:21-51` |
| 2. 内建展开    | `resolveZCodeBuiltinPromptCommandInvocation` | `/workflow args` → 带 `$ARGUMENTS` 的提示词     | 不直接创建 run                                | `apps/zcode-cli/packages/bootstrap/src/builtin-prompt-command.ts:34-66`        |
| 3. 工具激活    | `activateDynamicWorkflowTools`               | on-demand session → 本轮暴露工作流工具          | 记录 WorkflowCmd feature                      | `apps/zcode-cli/packages/bootstrap/src/app/create-app.ts:1131-1146`            |
| 4. 技能加载    | 主 Agent → `Skill`                           | dynamic-workflows → 技能正文                    | 未找到则返回未知技能；不自动激活子会话工具    | `apps/zcode-cli/packages/core/src/tool/handlers/skill.ts:92-154`               |
| 5. 生成与归一  | `CreateWorkflow.resolveInput`                | inline/path/saved → 同一脚本与执行参数          | 读取、schema、模型绑定或技能门失败可重试      | `apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:384-414`    |
| 6. 静态分析    | `analyzeScript` / TS Program                 | 脚本 → diagnostics、因果图、草稿                | 内联草稿落盘；编译失败不建 run                | `create-workflow.ts:86-151`；`dynamic-workflow/compiler/compile.ts:95-132`     |
| 7. 用户确认    | `prepareApproval` + PermissionService        | 分析图、脚本、并发/模型设置 → allow/deny/modify | 无效脚本跳过弹窗；拒绝不启动                  | `create-workflow.ts:341-365`、`420-441`                                        |
| 8. 创建运行    | Run service `submit`                         | scriptText/cwd/args/trace → runId               | compileOnce；注册 AbortController；引擎写 run | `bootstrap/.../dynamic-workflow-run-submit.ts:80-105`、`278-290`               |
| 9. 降阶与启动  | `launchDynamicWorkflowRun` / harness         | TS → lowered JS → 沙箱入口文件                  | 启动失败由引擎写 stopped(interrupted)         | `dynamic-workflow-runtime/harness.ts:221-332`                                  |
| 10. actor 调度 | `WorkflowEngine` + `AskScheduler`            | site calls → ordinal、actorSeq、inputHash       | 每 actor FIFO；journal 记录 running/settled   | `dynamic-workflow/engine/scheduler.ts:127-240`                                 |
| 11. 事件投影   | sequence capture → run progress → V4         | journal event → bounded payload/frame           | 观察者失败不改变 run；支持回放                | `bootstrap/.../dynamic-workflow-run-launch.ts:225-270`                         |
| 12. 终态       | `settleCompleted/Stopped/Failed`             | 正常 return/abort/error → 对应终态              | journal + result 一笔结算；后台通知主 Agent   | `dynamic-workflow/engine/engine-settlement.ts:22-90`                           |
| 13. 恢复/修订  | `/dwf resume` / AmendWorkflow                | 原 run journal → 重放或新 run                   | 校验 script hash；不接收临时 args/model       | `bootstrap/.../dynamic-workflow-run-submit.ts:426-586`                         |

### 5.2 完成、失败、取消和恢复分支

```mermaid
flowchart TD
  Submit["用户批准的脚本"] --> Run["running run + sandbox"]
  Run --> Result{"执行出口"}
  Result -->|return| Complete["completed：取消遗留 ask，写 result"]
  Result -->|脚本错误| Error["errored：记录 failure，可修订"]
  Result -->|用户/模型停止| Stop["stopped(user/model)：保留 journal"]
  Result -->|宿主中断/沙箱故障| Interrupt["stopped(interrupted)：可 resume"]
  Result -->|修订前驱| Superseded["stopped(superseded)：指向新 run"]
  Stop --> Resume{"resume 校验"}
  Interrupt --> Resume
  Resume -->|不存在| NotFound["not_found"]
  Resume -->|在飞| Already["already_running"]
  Resume -->|已被替代| Super["superseded"]
  Resume -->|编译失败| Compile["compile_failed → 修订"]
  Resume -->|hash 变化| Hash["script_mismatch → 不启动"]
  Resume -->|通过| Replay["同 script/args/caps 重放<br/>已结算 ask 走 journal 短路"]
  Replay --> Run
  Error --> Amend["AmendWorkflow：新 run + 导入缓存"]
  Superseded --> Amend
```

正常完成也会中止未被 await 的在飞 ask，避免继续消耗 token（`apps/zcode-cli/packages/dynamic-workflow/src/engine/engine-settlement.ts:14-33`）。终态更新、run-settled 与 driver dispose 位于同一结算路径（同文件 `74-90`）。

Resume 重跑相同脚本，用 journal 的站点序号和 hash 防止误配；已结束 ask 不再次调用模型，running ask 按记录恢复（`apps/zcode-cli/packages/dynamic-workflow/src/engine/scheduler.ts:127-181`）。Amend 则先等前驱结算，再构建缓存和新 run（`apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-submit.ts:107-239`）。

### 5.3 控制、取消与后台通知

- 创建成功返回 `status:"backgrounded"` 和 `backgroundTaskId=runId`，主 Agent 不应默认轮询（`apps/zcode-cli/packages/core/src/tool/handlers/create-workflow.ts:221-246`）。
- `/dwf list` 读服务端可恢复性，不在客户端用 status 自行推断；`/dwf cancel` 与后台任务共用 runId/taskId 身份（`apps/zcode-cli/packages/cli/src/command-center/handlers/dwf.ts:59-128`）。
- Run service 在启动的同一同步片登记 residency blocking work，结算后更新条目、计数和通知（`apps/zcode-cli/packages/bootstrap/src/app/dynamic-workflow-run-lifecycle.ts:113-167`）。
- App 关闭以 interrupted 停止自己拥有的 run，等待结算和清理，不让 journal 永久停在 running（同文件 `170-210`）。
- 工作流工具族不仅包含 CreateWorkflow，还含 AmendWorkflow、GetWorkflowRun、ListWorkflowRuns、ResumeWorkflowRun、SaveWorkflow、ListSavedWorkflows、FillWorkflowHole、EvalWorkflowSnippet、ResolveWorkflowQuestion；对应入口在 `apps/zcode-cli/packages/core/src/tool/handlers/` 的同名文件中，分别负责修订、观察、恢复、保存、留白补全、片段验证和升级问答。

## 6. V4 用户操作全集

`commandPayloadSchemas` 是命令类型的权威清单（`packages/shared/src/zcode-protocol-v4/command.ts:88-389`）。下表按对象声明顺序完整归类 39 个类型；重复行表示同一 UI 领域的不同业务操作。通用 schema 会按 type 二次校验 payload（同文件 `461-489`）。

| 类型                              | 用户动作与路由                                                           | 证据                                                                          |
| --------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `createSession`                   | 创建草稿或带 firstInput 的会话；支持 workspace、cwd、MCP、动态工作流开关 | `command.ts:91-127`；handler 为 `commands/handlers/session-mgmt.ts:35-156`    |
| `createSelectionSideSession`      | 从父会话创建选择副屏/副会话，可立即提交首条输入                          | `command.ts:128-138`                                                          |
| `sendText`                        | 普通正文、附件、引用、共享上下文、来源、模型/模式与交付方式              | `command.ts:142-201`；handler 为 `session-flow.ts:48-290`                     |
| `sendGoalCommand`                 | 设置/替换 goal，并可指定本次 Selection 和队列处置                        | `command.ts:202-210`                                                          |
| `stop`                            | 停止前台执行；可校验 expectedForegroundExecutionId 防止误杀后轮          | `command.ts:211-214`                                                          |
| `stopSubagent`                    | 按 taskId + executionId 停止指定子代理                                   | `command.ts:215-220`                                                          |
| `compact`                         | 手动上下文压缩，忙碌时入队                                               | `command.ts:221-223`                                                          |
| `forkAssistant`                   | 从稳定 assistant 行 fork；可进入受管 worktree                            | `command.ts:224-232`                                                          |
| `applyFileRewind`                 | 仅恢复工作区文件，不截断聊天历史                                         | `command.ts:233`；文件 rewind handler 组见 `commands/handlers/index.ts:24-27` |
| `editUserQuery`                   | 编辑并重发；保留工作区或 rewind；支持新的附件、模型和 Plan               | `command.ts:234-256`                                                          |
| `retryTurn`                       | 以行目标重试                                                             | `command.ts:257`                                                              |
| `setAssistantFeedback`            | 设置/清除 like/dislike                                                   | `command.ts:260-263`                                                          |
| `setHighspeedMetrics`             | 记录一轮的加速性能对比                                                   | `command.ts:264-274`                                                          |
| `sendQueuedNow`                   | 立即提升一个 queued 输入；临时执行材料不进入普通队列                     | `command.ts:275-283`                                                          |
| `lockQueueItemEdit`               | 以 editorId 冻结排队项编辑                                               | `command.ts:284-287`                                                          |
| `releaseQueueItemEdit`            | 释放排队项编辑锁                                                         | `command.ts:288`                                                              |
| `editQueueItem`                   | 原地修改 queued 项正文/附件/模型/模式                                    | `command.ts:289-298`                                                          |
| `applyQueueItemsConfig`           | 批量应用 Selection 或 mode；至少一项非空                                 | `command.ts:300-309`                                                          |
| `reorderQueueItem`                | 移到指定项前，null 表示队尾                                              | `command.ts:310-314`                                                          |
| `deleteQueueItem`                 | 删除指定排队项                                                           | `command.ts:315`                                                              |
| `setAutoDrain`                    | 开启/暂停队列自动排空                                                    | `command.ts:316`                                                              |
| `resolveInteraction`              | 处理权限、问答、plan approval 等交互                                     | `command.ts:317-330`                                                          |
| `respondWorkspaceHookReview`      | 提交 workspace hook 审核决定                                             | `command.ts:331-333`                                                          |
| `toggleWorkspaceHookReviewItem`   | 切换审核项启用态                                                         | `command.ts:334-337`                                                          |
| `revokeWorkspaceHookTrust`        | 撤销指定项目或 hook 的信任                                               | `command.ts:338-343`                                                          |
| `requestWorkspaceHookReview`      | 主动打开审核流                                                           | `command.ts:344-345`                                                          |
| `snoozeInteractionAutoResolution` | 用户首次操作后暂停自动结束                                               | `command.ts:346-349`                                                          |
| `switchModelConfig`               | 切换 provider/model/thought                                              | `command.ts:350-354`                                                          |
| `switchCollaborationMode`         | 切换 build/edit/plan/yolo/guarded                                        | `command.ts:355-359`                                                          |
| `setFollowupMode`                 | 设置后续输入 queue 或 guide                                              | `command.ts:360`                                                              |
| `pauseGoal`                       | 暂停当前目标                                                             | `command.ts:361`                                                              |
| `resumeGoal`                      | 恢复当前目标                                                             | `command.ts:362`                                                              |
| `cancelBackgroundWork`            | 按 workId 取消后台工作                                                   | `command.ts:363`                                                              |
| `resumeWorkflowRun`               | 恢复中断的 DWF run；结构化拒绝原因上抛                                   | `command.ts:364-370`                                                          |
| `startSavedWorkflow`              | 启动已保存工作流，支持 scope 和 args                                     | `command.ts:371-382`                                                          |
| `amendWorkflowRunSettings`        | 通过 agent 以新设置修订 run                                              | `command.ts:383-385`                                                          |
| `renameSession`                   | 设置自定义会话标题                                                       | `command.ts:386`；`session-mgmt.ts:167-179`                                   |
| `deleteSession`                   | 软删除并关闭会话                                                         | `command.ts:387`；`session-mgmt.ts:181-193`                                   |
| `discardSharedContext`            | 丢弃待使用的共享上下文                                                   | `command.ts:388`；`session-mgmt.ts:195-211`                                   |

所有原生 handler 在 `NATIVE_HANDLERS` 合并，executor 按命令类型查表并注入 admission/execution context（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/handlers/index.ts:16-28`；`commands/executor.ts:31-60`）。副会话对 goal、编辑、重试、fork 等危险操作有额外限制（`commands/executor.ts:10-26`）。

### 6.1 ACK、幂等与 UI 恢复

`CommandAck` 的状态为 accepted、rejected、stale、duplicate、noop、failed（`packages/shared/src/zcode-protocol-v4/command.ts:564-578`）。客户端用 commandId 保持同一请求身份；传输失败不能自动等同于未执行。pending replay 对普通输入保存结构化 payload，对权限/Hook 审核只保存摘要（`packages/ui/src/v4/pendingCommandReplay.ts:20-55`、`72-80`）。

UI 的 projection store 只由订阅写事实：snapshot 整体替换，delta 必须严格连续，断档重新订阅， optimistic overlay 不代表权威会话事实（`packages/ui/src/v4/conversationProjectionStore.ts:4-9`）。已接受输入等待权威投影的超时只恢复订阅，不重放命令（同文件 `67-79`）。

## 7. 其他用户业务工作流

### 7.1 登录、模型和模式

登录由 CLI login 或 Root/Auth 流程完成，Provider Registry 再发布可选模型（`apps/zcode-cli/packages/bootstrap/src/app/process-provider-registry-runtime.ts:45-63`、`143-188`）。提交时 Selection、mode 和 Plan 固定进 canonical intent；旧客户端缺少这些字段时在 CLI 接收边界从 Session 冻结当前值（`apps/zcode-cli/packages/bootstrap/src/zcode-protocol-v4/commands/input-admission.ts:132-181`）。不可用模型在接纳前返回 modelUnavailable，避免后台失败被误认为已接受（`prompt-turn.ts:61-69`）。

### 7.2 定时、闲时和 Bot

```mermaid
flowchart LR
  User["用户/模型创建任务"] --> Validate["AutomationService / OffPeakTaskService 校验"]
  Validate --> DB["tasks-index SQLite"]
  DB --> Tick["Scheduler tick / 手动 wake"]
  Tick --> Main["Main 选择可用 Host"]
  Main --> Host["Window Host 执行路由"]
  Host --> Runtime["CLI 会话与输入队列"]
  Runtime --> Result["运行结果与通知"]
  Result --> DB
  Result --> Bot["Bot / 手机 / UI 回推"]
```

Cron 的领域规则由 `AutomationService` 负责，存储由 Repo 负责，调度由独立进程负责（`packages/services/src/session/automationService.ts:66-77`；`packages/desktop/src/scheduler/index.ts:1-10`）。闲时 ticket 创建、轮询、执行与释放由 OffPeakTaskService 协调（`packages/services/src/session/offPeakTaskService.ts:1-10`、`209-220`）。Bot HTTP callback 对不支持 provider、鉴权失败和可重试业务失败返回不同 HTTP 状态（`packages/server/src/http.ts:405-450`）。

### 7.3 分享、导入、导出

分享链路为：选择会话/轮次 → preflight → 构造公开投影与允许 artifact → publish/import → 进度事件 → 本地只读副本或分享 URL。`IConversationShareService` 同时定义 preview、publish、import、管理、revoke/restore/delete 等操作（`packages/services/src/conversation-share/conversationShare.ts:493-523`）。导入目标必须由当前 Renderer 上下文确定，deep link 自身不携带可信 workspace 身份（同文件 `451-490`）。本轮未执行真实上传或导入。

### 7.4 插件与扩展操作

```mermaid
flowchart TD
  UI["插件管理页 / /plugins"] --> Install["安装、启停、卸载"]
  Install --> Discover["重新发现：配置 + 官方 roots + workspace trust"]
  Discover --> Components{"组件类型"}
  Components --> Commands["命令 roots → 普通 prompt 展开"]
  Components --> Skills["技能 roots → Skill 工具"]
  Components --> Hooks["Hook → 工具生命周期拦截"]
  Components --> MCP["MCP server → 连接池与工具目录"]
  Components --> Extension["Extension Host → App 级扩展"]
  Components --> Page["MCP App / Gen UI → 桌面沙箱页面"]
```

插件安装和启停写配置，组件能力改变对新会话生效（`apps/zcode-cli/packages/cli/src/command-center/handlers/plugins.ts:197-205`）。MCP/命令/技能/Hook 与 Extension Host 是不同边界，不能假设同一权限或进程（插件聚合见 `apps/zcode-cli/packages/adapters/src/plugins/index.ts:185-203`、`251-303`；扩展环境隔离见 `packages/desktop/src/main/extensionHostSupervisor.ts:38-61`）。

## 8. 开发工作流

### 8.1 环境与启动

Node/pnpm 以 `mise.toml:1-3` 为固定版本；`mise.toml:9-40` 将 install、bootstrap、dev、typecheck、lint 包为任务。根 package 的入口如下（`package.json:15-95`）：

| 目标         | 命令                                    | 实际执行                                                                                              |
| ------------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 桌面开发     | `pnpm dev:desktop` / `dev:desktop:test` | 进入 `dev-desktop-env.mjs`；desktop 包准备运行资产并清理 out（`packages/desktop/package.json:12-29`） |
| Web 开发     | `pnpm dev:web`                          | 并行启动 `@zcode/server` 和 `@zcode/web`（`package.json:16`）                                         |
| 文档         | `pnpm dev:docs`                         | 启动 `@zcode/dev-docs`（`package.json:17`）                                                           |
| 手机远控开发 | `pnpm dev:web-remote-control`           | 构建 Agent CLI 后并行 Web 与 Desktop（`package.json:24`）                                             |
| CLI 开发     | `pnpm --dir apps/zcode-cli dev`         | 转到 `@zcode/cli` dev（`apps/zcode-cli/package.json:7-16`）                                           |
| 初始化       | `pnpm bootstrap`                        | `scripts/bootstrap.mjs`；带远程资产另有 `bootstrap:with-remote`（`package.json:74-75`）               |

### 8.2 变更与提交前门禁

```mermaid
flowchart TD
  Start["开始任务"] --> Fresh["check-workspace-freshness<br/>检查跟踪分支与 main 距离"]
  Fresh --> Spec["先明确规格、接口、状态和验收场景"]
  Spec --> Change["实现与针对性测试"]
  Change --> Type["pnpm typecheck"]
  Change --> Lint["pnpm lint"]
  Type --> Test["目标包测试 / 工程受影响测试 / E2E"]
  Lint --> Test
  Test --> Diff["检查 diff、产物与工作区"]
  Diff --> Push["pnpm verify:pre-push"]
  Push --> Commit["提交当前已审查 HEAD"]
```

新鲜度检查对落后远端直接失败；有本地领先提交的特性分支落后 main 超阈值时警告，而不是自动 rebase（`scripts/check-workspace-freshness.mjs:9-15`、`50-79`）。

`verify:pre-push` 的真实顺序是：工作区检查 → E2E 远端目标检查 → lint → 旧文档短语 → DB schema → 架构测试 → changed 架构检查 → 受影响工程测试（`package.json:43`）。工作区不干净或推送目标不是当前 HEAD 时失败；不会自动 stash 或改 index（`scripts/check-push-worktree.mjs:8-27`）。

`run-cli-lint.mjs` 逐包读取 manifest 的 lint 命令，使用各包当前 oxlint 配置，以 JSON 汇总 errors/warnings，并识别接纳的上游存量行数诊断（`scripts/run-cli-lint.mjs:15-76`）。架构检查支持 context、adopt、report 和 changed，根据策略生成或检查模块闭包（`scripts/architecture/architecture-check.mjs:27-104`）。

### 8.3 测试策略与真实边界

| 测试面               | 入口                                                    | 范围与当前证据                                                                                                                       |
| -------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| CLI/Core             | `pnpm --dir apps/zcode-cli test` / `typecheck` / `lint` | Turbo 聚合（`apps/zcode-cli/package.json:7-35`）；Core 的 Vitest 目录是 `tests`（`apps/zcode-cli/packages/core/package.json:30-37`） |
| TUI                  | 包内 `test`                                             | `tsx --test tests/*.test.ts`（`apps/zcode-cli/packages/tui/package.json:14-21`）                                                     |
| 工程门禁             | `pnpm test:engineering` / `test:engineering:affected`   | Vitest engineering project（`package.json:92-94`）                                                                                   |
| Desktop E2E          | `pnpm test:e2e`、Windows sharded、serial                | WDIO/Electron 入口见 `packages/desktop/package.json:42-62`                                                                           |
| 原生/安装/更新 smoke | Desktop 包独立脚本                                      | 如 NSIS、自动更新、浏览器录制（`packages/desktop/package.json:30-41`）                                                               |
| 架构与 schema        | 根 `test:architecture`、`db:schema:check`               | `package.json:83-87`                                                                                                                 |
| 构建验证             | `pnpm typecheck`、`pnpm lint`、目标包 build             | 根命令 `package.json:61-73`                                                                                                          |

本次盘点到 `packages/desktop/test/e2e/` 有 854 个 `.test.ts` 文件，其中 126 个在 `manual-review/pending`；这是文件数量，不是通过用例数量。工程测试选择器从 Git base/files 求 relevant specifications；无选中时成功，脚本错误为 2，测试失败为 1（`scripts/run-affected-engineering-tests.mjs:31-41`、`68-110`）。当选择结果恰好等于全套工程测试时，当前实现会跳过并明确打印“未执行测试”（同文件 `92-105`），报告结果时必须保留这一事实。

本次分析没有执行应用、模型、E2E、构建或发布命令，因此上述测试表描述可用入口，不新增通过结论。

## 9. 构建与打包工作流

### 9.1 Desktop Windows

```mermaid
flowchart TD
  Bundle["pnpm --filter @zcode/desktop bundle<br/>packages/desktop/scripts/bundle.mjs:744-796"] --> Args["解析 os / arch / skipPrepare / skipBuild / dryRun"]
  Args --> Env["分离构建环境与 Builder 镜像环境<br/>bundle.mjs:216-234"]
  Env --> Prepare["prepare:runtime-assets"]
  Prepare --> Build["desktop build"]
  Build --> Electron["electron-builder + 重试"]
  Electron --> Manifest["更新 manifest 处理"]
  Manifest --> Verify["asar 运行依赖闭包校验"]
  Verify --> Find["按 OS / 架构寻找产物"]
  Find --> Audit["audit-bundle-size"]
```

Builder 的 artifact 扩展和架构提示按目标映射（`packages/desktop/scripts/bundle.mjs:49-87`）。输出根由 `ZCODE_DESKTOP_DIST_DIR` 或默认 `dist` 决定（同文件 `43-47`）。`dryRun` 只打印命令；正常路径才会准备、构建和打包（同文件 `744-796`）。

`requiredRuntimeModules` 包含 OTLP exporter、node-forge、pkijs、ssh2 关键链、Electron updater 等，用于防止生成安装包但运行时缺依赖（`packages/desktop/scripts/bundle.mjs:89-126`）。打包有重试、心跳和镜像回退，不会把某次网络失败写成工具链缺失（同文件 `127-135`、`617-639`）。

### 9.2 Web/Server/CLI 发行包

`build-zcode.mjs` 默认输出根 `dist/zcode-modefied`（`scripts/build-zcode.mjs:15-24`）。完整链路为：

1. 除 `--skip-build` 外，依次构建 CLI 依赖闭包、Server、Web（`scripts/build-zcode.mjs:142-155`）。
2. 校验 Web/Server 目录、HTTP entry、Agent bundle 和 Provider 配置（同文件 `157-167`）。
3. 重建临时 staging，复制 Web、Server、Agent、许可/NOTICE、TUI runtime、Node 依赖和 runner（同文件 `169-220`）。
4. 打 tar.gz、写 SHA-256、latest.json 与 install.sh，再删除 work 目录（同文件 `250-300`）。

构建必须提供 `ZCODE_DIST_BASE_URL` 或 `--base-url`，help 除外（`scripts/build-zcode.mjs:235-248`）。这些是发行脚本的静态路径；本次没有运行它们。

### 9.3 发布配置

根 `release-it` 配置会创建提交和 `v${version}` tag，并允许 git push；GitHub/GitLab release 与 npm publish 均配置为 false（`.release-it.mjs:7-22`）。changelog 使用 conventional commits 插件写入 `CHANGELOG.md`（同文件 `23-33`）。因此“打包产物生成”和“托管平台 Release 已发布”是两个不同状态，不能仅由 `pnpm release` 推断远端发布结果。

## 10. CI/CD 与证据结论

当前检出版本中，对 `.github/workflows/*`、根 `.gitlab-ci.yml` 和 `.gitlab/` 的配置检索未发现 CI 管线文件。可验证的自动化门禁集中在 `package.json:43-95` 与 `scripts/`；本报告不推断远端平台是否另有配置。

```mermaid
flowchart LR
  Code["源码变更"] --> Gates["本地类型、Lint、测试、架构、DB 与文档检查"]
  Gates --> Build["目标构建与 E2E"]
  Build --> Package["Desktop 安装包 / Web+Server+CLI 发行包"]
  Package --> Verify["依赖、架构、大小、SHA-256 校验"]
  Verify --> Release["release-it commit / tag / push"]
  Release --> Hosted["托管 Release：由仓库外流程或显式操作决定"]
```

## 11. 覆盖索引与限制

- 架构与进程：见[项目架构报告](01-architecture.md)。
- 每条核心运行流程、错误传播与恢复：见[运行原理报告](02-operation-principles.md)。
- 本报告逐项覆盖 20 个内建斜杠命令及别名、39 个 V4 命令类型、用户/插件命令、技能、后台业务流和开发交付流程。
- 静态分析未覆盖每个模型供应商的真实网络响应、每个第三方插件的内部代码、每个 UI 控件的所有视觉状态。非核心文件按目录归类，未把采样写成逐文件阅读。
- 未执行真实模型、MCP OAuth、远程 SSH/WSL/Docker、手机连接、安装更新或发布操作；没有新增测试通过结论。
- 按用户要求，本次不生成 AI 替代建议、AI 工作流替代报告或 Skill Blueprint。
