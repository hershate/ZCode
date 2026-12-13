# packages/rpc + packages/client — Channel RPC 与客户端装配

## 1. RPC 分层

`@zcode/rpc` 是 VS Code 风格的自有二进制 RPC 框架，承载 Service API，不是 Host/Agent 的 ZCode Protocol JSON envelope。[统一导出](../../packages/rpc/src/index.ts)

| 层           | 关键实现                                                                                                                                                                                                        | 职责                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 基础设施     | [foundation.ts](../../packages/rpc/src/foundation.ts)、[buffer.ts](../../packages/rpc/src/buffer.ts)                                                                                                            | Event/Emitter/Disposable/CancellationToken、VSBuffer   |
| 序列化       | [serialization.ts](../../packages/rpc/src/serialization.ts)                                                                                                                                                     | 类型标签、VQL 变长整数、JSON fallback、嵌套 Uint8Array |
| 传输         | [protocol.ts](../../packages/rpc/src/protocol.ts)、[persistent-protocol.ts](../../packages/rpc/src/persistent-protocol.ts)                                                                                      | Socket 分帧、MessagePort、内存队列、ACK/重放           |
| Channel      | [channelClient.ts](../../packages/rpc/src/channelClient.ts)、[channelServer.ts](../../packages/rpc/src/channelServer.ts)                                                                                        | request/response、事件懒订阅、初始化与取消             |
| 连接管理     | [ipc.ts](../../packages/rpc/src/ipc.ts)                                                                                                                                                                         | IPCServer/IPCClient、路由与多播                        |
| 服务代理     | [proxy-channel.ts](../../packages/rpc/src/proxy-channel.ts)                                                                                                                                                     | `fromService` / `toService` 自动代理                   |
| 远程与中间件 | [remote.ts](../../packages/rpc/src/remote.ts)、[logging-middleware.ts](../../packages/rpc/src/logging-middleware.ts)、[network-telemetry-middleware.ts](../../packages/rpc/src/network-telemetry-middleware.ts) | 重连、日志和网络遥测                                   |

## 2. 帧与调用关联

流式 Socket 使用 13 字节头：`type(1) + id(4) + ack(4) + length(4)`。`SocketProtocol` 只分帧，ACK/重放由 `PersistentProtocol` 负责；MessagePort 本身有消息边界，不需要该帧头。[protocol.ts](../../packages/rpc/src/protocol.ts)

一次服务调用：

```mermaid
sequenceDiagram
    autonumber
    participant S as Service caller
    participant P as ProxyChannel
    participant C as ChannelClient
    participant T as Transport
    participant V as ChannelServer

    S->>P: service.method(args)
    P->>C: call(channel, method, args)
    C->>C: requestId++ + handler registration
    C->>T: serialize request + send
    T->>V: decode + onPromise
    V->>V: channel.call(ctx, method, args)
    V-->>C: PromiseSuccess / PromiseError(Obj)
    C->>S: resolve / reconstructed reject
```

- Request/response 通过递增 requestId 匹配。
- 首个事件订阅者发送 EventListen，最后一个离开时发送 EventDispose。
- `ChannelClient.dispose` 会 reject 所有 pending，防止连接结束后 Promise 永久占用资源。
- 函数、AbortSignal 和类实例不能按普通 JSON RPC 数据跨进程；需要取消的能力应提供显式 cancel 方法。

## 3. MessagePort 与背压

`MessagePortProtocol` 只接受真实 `Uint8Array` 作为 RPC binary；`connection-flow-v1` control object 在 Channel parser 前分流为 drained/saturated/closed，不得进入业务反序列化。[protocol.ts](../../packages/rpc/src/protocol.ts)

该 sideband 被 V4 connection flow 复用：一个手机 subscription 饱和只暂停该 connection 的 reserve/flush，不影响桌面 sibling。[Host connection scope](../../packages/services/src/zcode-agent/zcodeAgentConnectionScope.ts)

## 4. PersistentProtocol 与重连

- outgoing unacknowledged 消息保留到对端 ACK；替换 socket 后重放。
- 超出缓冲或最老消息期限时放弃 session，语义层通过 snapshot/subscribe 恢复，而不是无限续传。
- `RemoteAgentConnection` 管理 reconnect；Web/Client 的普通 WebSocket 入口本身不复制一套重连状态。
- 手机 Relay V2 的 acknowledged adapter 是另一层 raw RPC transport：physical fragment + cumulative ACK + 32 MiB/45s replay，不能等同于 PersistentProtocol 或 command ACK。

[persistent-protocol.ts](../../packages/rpc/src/persistent-protocol.ts)、[remote.ts](../../packages/rpc/src/remote.ts)、[Relay 架构](../../docs/web-remote-control/web-remote-control-architecture.md)。

## 5. packages/client

`RemoteServiceAccess` 将 Host 的 ServiceDescriptor 映射为类型安全代理，覆盖文件、Git、终端、设置、任务、Agent、项目、Provider、插件、扩展、数据同步、语音和窗口目录等服务。[remoteServiceAccess.ts](../../packages/client/src/remoteServiceAccess.ts)

主要入口：

| 入口                                                       | 用途                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------- |
| [messageport.ts](../../packages/client/src/messageport.ts) | Desktop Renderer 连接 Host；同时管理 ChannelClient 与 port 生命周期 |
| [websocket.ts](../../packages/client/src/websocket.ts)     | 普通 Web 与 Server 的二进制 RPC                                     |
| `connectViaProtocol`                                       | 注入已有 transport，供远控或自定义链路使用                          |
| acknowledged Relay adapter                                 | Mobile Web 与 Desktop Main 之间的 raw RPC 分片/ACK                  |

能力差异通过构造选项显式开启：source server management、device sync、extensions、managed worktree、window project directory 等。`providerProvisioningTargetService` 不属于普通 `IServiceAccessor`，避免向 Renderer 暴露 secret 写入接口。

## 6. 错误与生命周期

| 场景                 | 行为                                                                 |
| -------------------- | -------------------------------------------------------------------- |
| 对端抛 Error         | ChannelServer 序列化错误字段，Client 重建并 reject                   |
| 非 Error 值          | 使用 PromiseErrorObj 原样拒绝                                        |
| 客户端取消           | 发送 PromiseCancel 并本地拒绝；跨进程能力仍需显式 cancel 设计        |
| port/connection 终结 | pending 全部 fail-closed reject，旧代际迟到回包不得完成请求          |
| scoped remote 替换   | 同时 dispose ChannelClient 与底层 port，避免旧 attachment 残留       |
| Relay terminal fault | 先撤销 bridge RPC client，再进入 bridge recovery；不自动重发 command |

## 7. 阅读入口

理解 UI 服务调用先读 `RemoteServiceAccess`，再读 ProxyChannel 和 ChannelClient；理解远程恢复则继续读 PersistentProtocol、Server stdio/WebSocket adapter 和 V4 topic。不要把 V4 command 的幂等与 RPC requestId 混为同一层。
