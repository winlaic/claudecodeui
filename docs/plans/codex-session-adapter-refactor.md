# CloudCLI Codex 会话兼容层重构 Plan

状态：**实现及浏览器补验已完成；四项基线断言失败详见验收记录；未合并或启用**。更新：2026-12-11。

先阅读 [用户可见变化与审阅项](./codex-session-user-changes.md)。本文件给出系统边界、证据、契约、模块划分、实施顺序和验收条件。

## 1. 开发基线和目标

| 项目 | 基线 |
| --- | --- |
| 原工作区 | `/star-home/yelingxuan/code/claudecodeui` |
| 原分支 | `fix/codex-history-index-sync` |
| 可回溯基点 | `1bc2b5541f6eb2a97f507e849d66575e24ca10a5` |
| 独立 worktree | `/star-home/yelingxuan/code/claudecodeui-codex-adapter` |
| 新分支 | `refactor/codex-session-adapter` |
| CloudCLI 版本 | `1.37.12` |
| 实际审计的 Codex CLI | `0.172.0` |
| 基线随包 CLI／SDK | `0.166.0`／`^0.166.0` |
| 实现随包 CLI／SDK | `0.172.0`／已移除旧 SDK |

目标是建立可持续升级的 Codex 会话适配框架，并在框架内完整提供主要原生会话操作。保留 CloudCLI 已有的 provider registry、项目组织、稳定应用会话 ID、消息 store、WebSocket 重放及工具展示设计，替换 Codex 内部对原生运行和历史的旧假设。

用户已批准实施，并另行批准独立 worktree 的 npm 依赖安装和 Codex 0.172.0 更新。用户历史迁移、合并部署或重启当前服务仍须按实际执行边界处理；实现与测试均在独立环境进行。

## 2. 事实证据与架构问题

以下源文件相对链接均指向本 worktree 的基线。审计依据是源码和生成协议的文字证据，不依赖界面截图。

| 已核实事实 | 证据 | 设计影响 |
| --- | --- | --- |
| 主聊天已使用双向 app-server RPC | [runtime](../../server/modules/providers/list/codex/codex-runtime.provider.ts)、[client](../../server/modules/providers/list/codex/codex-app-server.client.ts) | 重构已有 app-server 接入；升级 SDK 本身不能补齐产品能力。 |
| `withAppServer` 在结束／abort 时 `child.kill()` | client 中 `withAppServer`、`killOnAbort`、`finally` | 当前连接按调用生命周期使用，无法自然承载跨回合订阅与独立会话操作。 |
| 编辑通过 fork 改线程映射，首轮则 detach | [sessions provider](../../server/modules/providers/list/codex/codex-sessions.provider.ts) 的 `resolveEditAnchor`、`rewindSession` | 区分真正的原地回退与分叉，去除“Codex 线程只能增长”的旧契约假设。 |
| 编辑网关先广播截断，再执行 rewind | [chat gateway](../../server/modules/websocket/services/chat-websocket.service.ts) 的 `handleChatEditSend` | 发布经过确认的历史变更；不能把尚未发生的原生修改广播为既成事实。 |
| 历史先读取／展开 rollout，再投影和 offset 切页 | sessions provider 的 `fetchHistory` 及 history-base 读取逻辑 | 新格式采用原生 turns/items 游标，旧 rollout 读取器单独隔离。 |
| 同线程的旧交互仅靠 thread ID 不足以排除 | [交互 store](../../src/modules/chat/hooks/useCodexInteractions.ts)、[问题 repository](../../server/modules/database/repositories/async-questions.db.ts) | 引入应用历史版本及交互来源，处理同 ID 回退后的晚到事件和旧问题。 |
| 本地首句和人工标题均在 `custom_name`，SQL 优先保留已有名称 | [sessions repository](../../server/modules/database/repositories/sessions.db.ts) | 标题来源建模；禁止猜测并批量覆盖旧标题。 |
| 现有消息、缓存和重放已有明确设计与测试 | [架构说明](../architecture/README.md) | 扩展其身份和版本契约；不另建一套聊天状态系统。 |

三个主要膨胀点是 2141 行的 `codex-sessions.provider.ts`、2039 行的 `useChatComposerState.ts` 和混合多项职责的 656 行 `codex-app-server.client.ts`。改动不能继续把协议、历史、标题和操作协调塞进这些文件。

原生协议已明确：`thread/revert` 接受 `threadId`、`beforeTurnId`，只修改 paginated 会话历史；所选轮及之后被排除，线程 ID 保持，文件不恢复。返回的 `thread.turns` **总为空**，要用返回游标或 list 接口重新加载。`thread/fork.lastTurnId` 包含所选轮，`beforeTurnId` 排除所选轮，两者不能同时使用。

这些接口并非全部在 0.172 才出现：审计过的 0.166 协议已有 revert、turns/items、queue、compact、review 和 name/set。问题重点是完整接入与契约更新，而非只换版本号。

只读存储审计发现 originator 为 CloudCLI 的会话有 23 个 paginated、2 个 legacy；本工程已检查到的会话为 paginated。这是当前环境样本，不推断其他安装环境没有 legacy。

## 3. 系统边界和状态所有权

```mermaid
flowchart TB
    UI[CloudCLI 会话界面与消息 Store]
    API[CloudCLI HTTP / WebSocket 应用契约]
    APP[应用会话服务与操作协调]
    REG[Provider registry 与能力契约]
    ADAPTER[Codex 运行 / 历史 / 操作 / 元数据适配]
    RPC[连接管理与强类型 JSON-RPC]
    NATIVE[Codex app-server 与原生会话存储]
    DB[(CloudCLI 数据库)]
    UI --> API --> APP --> REG --> ADAPTER --> RPC --> NATIVE
    APP --> DB
    ADAPTER -->|原生事实的投影与通知| APP
```

| 状态 | 权威来源 | CloudCLI 的职责 |
| --- | --- | --- |
| 原生 thread／turn／item、有效历史及 fork 关系 | Codex | 绑定应用 ID、查询、投影、缓存与展示。 |
| 活动回合、原生队列、审批、后台任务 | Codex | 发送命令、记录操作回执、展示恢复状态；不维护第二套 Codex 执行队列。 |
| 原生 name、归档状态、原生会话设置 | Codex | 通过原生接口修改，并维护可重建镜像。 |
| 应用会话 ID、鉴权、项目跨 provider 组织 | CloudCLI | 保持稳定链接及访问边界。 |
| 草稿、固定会话、滚动、展示偏好 | CloudCLI | 独立保留，不写入原生历史。 |
| 定时消息与跨 provider 工作流 | CloudCLI | 在触发时向 provider 提交；记录是否确认接收，避免重复发送。 |
| 操作日志、应用历史版本、迁移状态 | CloudCLI | 协调非原子步骤及恢复，不宣称是 Codex 原生 revision。 |

CloudCLI 项目归档和 Codex 单会话归档是不同层级的动作；项目归档不能自动转成批量原生归档。原生项目／section 分组本次不替换 CloudCLI 项目模型。

现代会话的常规读取和写入均走 app-server。文件 watcher 可以作为外部变更的失效提示；直接读原生数据库／rollout 不再构成第二条现代会话写入路径。

## 4. 模块划分

继续由 `server/modules/providers/` 拥有 Codex 适配器，遵循 [后端规范](../../.agents/skills/backend-module-standards/SKILL.md)。下列名称是责任划分，实施时结合已有消费者确定文件粒度；不为每个 RPC 建一个类。

| 层／组件 | 单一职责 | 不承担 |
| --- | --- | --- |
| 协议生成物 `vendor/codex-app-server-protocol/` | 固定版本的请求、响应、通知类型及来源记录 | 应用类型、产品流程、手工改写协议。 |
| `codex-rpc.transport.ts` | stdio 帧、请求关联、超时、反向请求、进程退出 | 会话 DB、fork、标题、UI 事件拼装。 |
| `codex-connection.service.ts` | 初始化、连接租约、重连、订阅与空闲回收 | 读取并投影完整历史、应用业务判断。 |
| `codex-runtime.provider.ts` | turn start／steer／interrupt 和运行事件适配 | 历史迁移、名称策略、DB 事务。 |
| `codex-history.reader.ts` | native turns/items 分页、按 ID 读取与搜索定位 | 修改会话、调度队列。 |
| `codex-item.projector.ts` | 原生 item 到应用消息的一致投影 | RPC、文件读取、DB 写入。 |
| `codex-thread-operations.provider.ts` | fork、revert、compact 等原生历史操作 | WebSocket 发布顺序、应用 ID 创建。 |
| `codex-queue.provider.ts` | 原生队列命令和状态查询 | CloudCLI 定时调度。 |
| `codex-session-metadata.provider.ts` | 原生名称、归档、设置、发现与同步 | 生成标题模型请求、界面状态。 |
| `codex-title.service.ts` | 独立标题任务、取消及写名条件 | 主对话提示词、自动覆盖旧本地名称。 |
| `codex-legacy-history.reader.ts` | 旧格式只读、迁移预检所需信息 | 伪造原地回退、手工覆写原生历史。 |
| providers 的应用会话操作 service | 准入、操作日志、版本、结果核实、发布 | 识别 Codex JSON 字段、运行 shell。 |
| database repositories | 应用镜像、操作日志及交互来源持久化 | 原生会话修改或 provider 调用。 |

现有 `codex-sessions.provider.ts` 收敛为小型 facade，旧 raw event 桥接和 rollout 展开逻辑被对应读者／投影组件替代；不长期保留两套现代主实现。旁路问答等现有能力分配独立职责，避免随 transport 重构丢失。

应用公共契约在 `server/shared/interfaces.ts`、`server/shared/types.ts` 中按职责分组。类实现的边界使用 interface，普通数据使用 type；跨 feature 通过各模块 barrel。模块内不新增 `types.ts`／`utils.ts` 聚合文件。

原生生成类型是第三方协议产物，独立放在后端模块树之外，不将数百个自动生成类型人工塞进 `server/shared/types.ts`。当前后端 `rootDir` 为项目根，允许该目录处于编译根内；阶段 1 仍需验证 NodeNext 导入、type-only 消费、生成闭包、打包与许可证。前端不引用该目录。

## 5. 应用接口契约

保留现有 provider facets，以职责清晰的 operations／queue／metadata 能力扩展它们，更新已经过时的 rewind 注释和消费者。能力通过 provider 的统一快照提供，包含“支持／当前不可用／需迁移”和原因；按钮不依赖分散的 `provider === 'codex'` 判断。

关键应用概念：

| 概念 | 含义 |
| --- | --- |
| `sessionId` | CloudCLI 稳定 ID；原地回退不更换。 |
| `nativeSessionId` | Codex thread ID，仅适配层解释；分叉创建新值。 |
| 回合／item anchor | 指定原生有效回合或消息身份，不能用时间戳猜测。 |
| `historyVersion` | CloudCLI 持久化、单调递增的有效历史版本；不是原生 CAS。 |
| `operationId` | 应用操作身份，供去重、查询与恢复；不等于原生 RPC 请求 ID。 |
| `clientUserMessageId` | 用户提交身份，用于原生回执和队列核实；不能仅靠文本去重。 |
| 不透明 history cursor | 绑定 provider、会话、版本、方向的应用续页标记。 |
| 操作结果 | preparing／执行中／已确认／失败／待核实，并携带分阶段结果。 |

HTTP 负责一次性命令、查询及结果；WebSocket 负责运行事件、交互、操作阶段和版本通知。沿用现有认证、session-upsert 和 seq/replay；`seq` 仅用于传输重放，不能作为历史版本。

前端所有 endpoint 和请求 helper 仍在 `src/shared/api.ts`。公共应用数据放在 shared；会话操作 hooks／modal 属于 chat 模块，分别管理操作、草稿、队列和标题展示。拆分 `useChatComposerState` 的相关编排，保留 `useSessionStore` 为消息权威。遵循 [前端规范](../../.agents/skills/frontend-module-standards/SKILL.md)，不增加第二个会话 store。

其他 provider 在应用边界适配现有 fork／resume-at-anchor 语义；本次不重写其内部运行框架。共享接口变化须保留 Claude、Cursor、OpenCode 的现有行为并跑相关回归。

## 6. 连接、订阅与取消

连接按有效运行身份、Codex Home、凭据／启动配置上下文隔离。同一上下文中的兼容线程可复用长期连接；线程级 cwd／权限通过原生会话参数管理，不假定所有用户都能共享一个进程。

- 初始化校验 binary 版本和应用支持范围，按需显式声明 experimental API。`initialize` 返回身份／平台信息，不是完整服务器方法目录；不能虚构自动发现机制。
- 原生版本兼容逻辑集中在一个边界，结合固定协议与隔离实验确认能力。未支持方法、存储格式限制和运行时拒绝转换成明确应用结果，不散落版本分支或静默兜底。
- 浏览器订阅与原生线程装载分离。活动 turn／后台任务持有连接租约；浏览器关闭不释放正在执行的任务。
- “停止本轮”调用 `turn/interrupt`，等待原生停止事实；只有连接关闭、异常或闲置回收才管理进程退出。
- 进程退出使 pending RPC 进入失败或结果未知状态；重连后读取原生 thread、active turn、queue 和交互再恢复。不能根据旧内存假装任务仍在运行。
- 不承诺服务崩溃之后模型任务无缝继续；显示实际状态，并区分可恢复读取、可继续会话和需要用户重试。
- 优雅 shutdown 分离正在执行的线程、后台任务和临时标题请求；取消标题任务不影响主会话。

## 7. 历史操作与一致性

### 7.1 三个独立操作

| 操作 | 原生动作 | 应用结果 |
| --- | --- | --- |
| fork | `thread/fork`，整段或 inclusive `lastTurnId` | 新 app ID、新 native ID；源不变。记录 fork 来源，打开新会话，不发送。 |
| revert | `thread/revert(beforeTurnId)` | 两个 ID 保持，删除所选轮及之后；恢复起始问题为草稿。 |
| edit-and-send | 已确认 revert 后 `turn/start` | 分别记录历史变更和消息提交；发送失败保留草稿，不假装回退没有发生。 |

首轮 revert 同样调用原生接口保留线程 ID，不再 detach。fork 在可确认的静止边界执行；不复制正在进行的工具执行。原生 Goal 存在时使用已验证的延迟自动继续能力，确保创建分叉不触发额外模型回合。

原生操作按 turn 粒度，不实现“删除一轮中某条插话但保留余下历史”的假能力。`edit-and-send` 针对轮起始输入，预先保存完整输入及已验证的附件引用；附件失效在回退前报告。

### 7.2 操作协调流程

1. 只读预检用户访问权、能力、格式、目标 anchor、historyVersion、原生活动状态及附件，返回影响预览。预览不持有执行锁，不冻结会话；活动回合需用户先停止并核实。
2. 用户确认执行后，按会话串行准入并重新校验预期版本、anchor 和原生活动状态，写入 operationId；禁止冲突的 send／steer／历史操作。存在队列时按确认的范围取消待执行项；暂停本会话的应用队列推进／定时提交，核实 native queue 已清空。取消失败不执行 revert。
3. 保存编辑草稿／原始问题和必要恢复信息；标记操作执行中。冻结旧代交互的提交入口，不提前发布 `history_truncated`。
4. 调用原生修改。明确失败保留原历史；超时／断线进入“待核实”，通过原生读取判断实际结果。操作日志不能让没有幂等保证的 RPC 变成幂等，不盲重发。
5. 确认修改后，在应用 DB 事务中更新镜像、历史版本与交互状态；处理缓存、投影索引和 cursor 失效。记录每一步，允许原生成功但 DB 未完成时重新核实并恢复。
6. 通过既有 session writer／广播机制发布确认的新版本；各标签页按版本更新或重读。之后恢复准入；edit-and-send 继续执行发送阶段并记录其独立结果。

队列取消本身也非原子步骤：已经取消一部分后失败，应显示实际队列，并保留被取消输入供用户重新排队；不会声称整个过程已回滚。定时消息在协调结束后按应用既有规则恢复，历史操作预览提示它们仍存在。

fork 的原生成功与应用新行插入也可能分离。操作日志记录新 native ID，索引同步用 native ID 唯一关联应用行；恢复时不重复 fork，不让 watcher 创建第二个无关会话。

若 fork 响应丢失且没有可验证的原生关联标记，无法仅靠 operationId 查明新线程；保留待核实结果并提供诊断／人工核实入口，不按名称或创建时间猜测归属。阶段 1 必须验证可用关联机制及其限制，不能承诺所有超时都能自动确定结果。

### 7.3 同线程回退后的旧状态

交互、回执和实时消息需要记录来源 turn／item／运行代；补充 async question 的 source turn 和创建历史版本。旧数据无法证明仍有效时保留为历史展示，不能继续提交。

历史版本变化时，保留仍属于有效历史的记录，作废已删除回合的待处理问题、插话状态、旧分页请求与搜索目标。新版本的有效交互按新的快照重新绑定，不能把“版本不同”简单等同于删除所有保留记录。

本连接的事件靠连接代、turn 身份和操作屏障归属；原生通知没有应用版本，不能在接收时给任何晚到事件贴上当前版本就认为有效。无法确定来源的事件触发核实，不直接追加到新历史。

应用锁仅协调 CloudCLI 的调用。外部 Codex CLI 不受这个锁约束；通过原生通知、读取校验和 watcher 提示检测变化，发现冲突时刷新和拒绝过期操作。原生接口没有应用预期 revision 的跨客户端 CAS，因此不承诺与 CLI 同时写入时的全局原子性。

## 8. 历史读取、消息投影与搜索

paginated 会话先加载最新 turns／items，再按 cursor 向前加载；大 item 输出可通过 `thread/items/read` 按需补齐。原生 `excludeTurns`／metadata-only 语义用于 resume／fork 等返回，不能把空 `turns` 当成空会话。

统一 projector 接收 native item 与必要上下文，产出应用 `NormalizedMessage`；实时通知和持久历史走同一套身份及内容转换。保留 item／turn ID、附件、工具输入输出、审批、思考、用量、子代理、旁路问答的已支持信息；未知 item 采用明确的可展示摘要，不伪造其他消息类型。

原生 item 数、turn 数和 UI 行数不同。FetchHistoryResult 逐步采用不透明 cursor、hasMore、可选 total 与 historyVersion；其他 provider 由边界封装旧 offset。禁止为得到 UI 总数每次先拉全历史。

分页追加、流式覆盖与重读按稳定 item 身份合并，改变版本时放弃旧 cursor。现有 DOM 滚动锚点、懒挂载与搜索 wrapper 继续使用；本次不顺带引入虚拟列表。

`thread/searchOccurrences` 可返回 turnId、itemId 和 turn cursor，用于可见用户／助手文本搜索及定点加载。它不等于所有工具输出全文搜索；现有搜索范围需保留，通过同一投影建立可失效的应用搜索索引或按需受控遍历原生 items，不能悄悄缩小范围。导出遍历完整有效历史，保留取消及进度反馈。

legacy 读取器继续服务旧格式和离线只读；只在格式／连接能力确定的边界选用。损坏或错误不能通过切换另一读取器掩盖。

## 9. 队列、标题、元数据与设置

### 9.1 原生队列

接入 `thread/queue/add/list/update/delete/reorder/start`。`queue/changed` 通知只含 threadId，需重新读取，不能假设通知携带完整队列。队列以 native submission ID 和 clientUserMessageId 关联应用输入。

Codex 独占自动队列推进责任：已装载的空闲线程会自动消费队列，Interrupted 线程需显式启动。CloudCLI 只观察队列和提供用户显式 queue/start，不再让旧应用队列同时调用 turn/start。提交日志可保留已发送输入和回执用于核实，不能作为第二个自动调度器。

旧应用队列受控迁移，确认原生接收才清理旧项。断线后先 list 核实，再决定后续；不能看到超时就重新 add。原生跨进程重启的队列恢复和启动时机在阶段 1 做实验，产品行为由结果确定；若无法证明已接收输入的执行状态，则保留可恢复输入并等待明确结果，不冒险自动重复执行。

### 9.2 标题

Codex TUI 自动命名由客户端编排，local app-server 不会自行启动同样的标题任务。官方同版本实现以首条用户请求做独立结构化任务，再写 `thread/name/set`，并检查原名／取消状态。见附录源码。

CloudCLI 标题 service 采用相同边界：优先原生 name；无 name 的新会话首句兜底；临时 ephemeral thread、只读且禁用工具／MCP／插件／hooks／记忆等副作用、结构化 title 输出、有限超时和取消。按账号与模型实际能力选择标题模型，第三方供应商不强制使用不可用的 OpenAI 模型。失败保留兜底，不影响主回合。

生成结果写名前重读 name、校验任务对应历史仍有效，并与应用人工改名共用写入 gate。外部 CLI 的同时改名仍受原生缺少 CAS 的限制，不能宣称绝无竞态。

应用镜像分别记录 native name、旧本地覆盖、标题来源和兜底。来源未知的旧 custom_name 保留；用户明确“采用 Codex 标题”后撤销旧覆盖。人工改名取消本应用自动任务。自动标题开关及默认值需按用户审阅结果确定，独立记录首次提交用量之外的后台请求。

### 9.3 归档、删除、发现

单会话 archive／unarchive／delete 走 native API，成功后更新应用镜像。旧本地归档记录不在启动时自动写回；提供明确同步操作。

永久删除不手工 unlink rollout／history-base。必须隔离验证普通 fork、继承历史及 attached thread 的删除依赖；例如原生协议明确 attached threads 可阻止删除 source。原生拒绝时保留应用行并解释原因，不绕过依赖检查。

同步器优先用原生列表／元数据读取；外部 CLI 修改通过重读核实后广播。保留既有 app/native ID 绑定与 superseded 历史记录，不批量改映射，不自动复活过去隐藏的旧线程。

### 9.4 压缩、模式、审查和后台活动

compact 使用原生接口及完成事件；完成后重新读取使用量与历史投影，不能自行删除 UI 行模拟压缩。

会话设置从原生有效配置读取，提交区分后续回合生效与当前 turn 的参数。支持模型、推理强度、service tier、审批／沙箱和 Plan／Default；modelProvider 的切换不能假定 `thread/settings/update` 支持任意字段，应遵循 start／resume 的原生边界并在 UI 说明。

Review 使用 `review/start`；同版本协议只在传入线程内运行。独立审查需先创建线程再传 ID，不假定 `delivery` 会自动 fork。子代理与后台终端由独立活动适配器读取、展示、停止，复用应用 background-task 契约。

## 10. 兼容、迁移和依赖

- 以 0.172.0 的已核实协议为首个实现基线；固定随包 CLI 到相同版本并记录版本政策。对系统外部 CLI 做启动校验，旧版缺能力给明确诊断，不散落降级特判。
- `@openai/codex-sdk` 的已查引用包含模型测试；先审计完整消费链，改用原生模型查询与测试后，确认无消费者才移除。不要仅因主聊天没用 SDK 就直接删包。
- 依赖／lockfile 改动在实施阶段提出精确清单；遵守环境安装审批，本轮不安装。
- 应用 DB 做向前兼容的增量迁移：historyVersion、操作日志、标题来源、交互 source turn 等。首次读取进行镜像填充，旧值保持可读。
- 原生 legacy 迁移使用官方 `codex migrate-rollouts` 预检，用户确认后才对选中 thread 应用。不要手工生成新格式、全量启动迁移或自动回退为 fork。
- DB schema 回滚与原生历史恢复是两种问题：程序回退需要验证旧程序能读取新镜像和修改后的原生历史，不兼容时使用部署前备份；已经执行的原生 revert 不能通过切回旧程序撤销。部署前备份策略与真实恢复步骤单独交接。
- 开发期分阶段替换内部入口，最终删除被替代的现代路径和旧错误注释；不增加永久“双引擎”产品开关来维持两套实现。

## 11. 实施阶段和验收

阶段按依赖顺序推进。**阶段 2～5 均为本次目标，不能完成基础重构就宣称整个任务完成。** 阶段 1 是协议与风险验证，结果若改变用户语义，先更新 Plan 交用户审阅。

| 阶段 | 改动 | 验收与完成条件 |
| --- | --- | --- |
| 0：规划 | 边界、用户变化、证据、worktree | 本 Plan 获用户审阅；当前阶段到此结束。 |
| 1：原生契约验证 | 固定协议、隔离实验、消费链盘点 | 证明 revert 首轮／中间轮、fork 边界、队列启停恢复、delete 依赖、标题临时线程、busy／断线结果；确定版本和打包方案。 |
| 2：连接与读取基础 | transport／连接／订阅、native history、统一 projector、应用 cursor | 新格式常规历史不再全读 rollout；跨回合连接、现有收发／审批／旁路问答／工具视图保持；其他 provider 回归通过。 |
| 3：操作协调与核心 UI | operation journal、historyVersion、fork／revert／edit-and-send、交互失效 | 同 ID 回退正确；各标签页一致；未知结果不重复提交；分叉与首轮编辑通过真实引擎测试。 |
| 4：队列与元数据 | native queue、标题来源／自动任务、archive／unarchive／delete、旧状态迁移入口 | 队列单一执行权威；旧输入不双发；人工标题不被应用自动任务覆盖；旧会话行为明确。 |
| 5：其余会话工具和收尾 | compact、设置、Plan／Review、后台任务、搜索／导出完善、legacy 流程 | 主要操作矩阵通过；旧现代代码删除；架构文档、启动诊断、用户说明和交接步骤齐备。 |

P0：阶段 2 和 3 的基础及核心操作。P1：阶段 4 和 5 的会话工具与完整兼容，同属本次交付。P2：Goal UI、独立 memory 管理、原生 section 整合，需另行产品设计；此次保留扩展边界及现有状态展示，不新增管理界面。

实时音频、远程控制、账号治理、把 Codex Git worktree 功能完整搬进网页等不属于这次会话兼容层目标。

## 12. 测试与隔离

所有验证写入新 worktree 的 `./tmp`。独立 CloudCLI DB、Codex Home、原生 SQLite Home、项目 fixture、日志和测试端口；明确设置测试运行环境与临时目录。禁止测试默认继承当前用户原生 Home、凭据写入位置或运行服务的 DB。

优先复用现有测试和本地 mock Responses，让真实 Codex app-server 驱动隔离 fixture；真实联网模型 smoke test 仅在需要且环境允许时执行。mock 不能替代原生历史和队列语义验证。依赖已按用户授权安装在独立 worktree，隔离测试服务只监听回环端口。

必要验证矩阵：

| 范围 | 关键用例 |
| --- | --- |
| transport／生命周期 | 初始化、反向请求、超时、退出、重连、空闲回收；中止一个 turn 不杀其他会话。 |
| 历史／身份 | 首轮和中间轮 revert、fork inclusive 边界、继承历史、大单轮分页、过期 cursor、外部变更。 |
| 非原子操作 | 原生成功但 DB／WS 失败、回退成功发送失败、未知结果、重复 operationId、重启恢复。 |
| UI 和交互 | 多标签、切换会话、浏览器断线、晚到事件、旧问题不可答、有效问题保留、草稿附件恢复。 |
| 队列 | add/update/delete/reorder/start、原生接收后断线、迁移中断、部分取消失败、定时提交冲突。 |
| 标题／元数据 | 原生名称、旧未知来源、人工改名取消任务、失败兜底、归档恢复、删除 fork source／attached 依赖。 |
| 完整性 | 现有附件、审批、旁路问答、思考、工具、子代理、background tasks；搜索范围、完整导出、滚动锚点。 |
| 兼容 | legacy 只读、预检／迁移、系统旧 binary 明确诊断、其他 provider 的契约回归。 |

每阶段运行相关窄测试；行为稳定后执行 `npm run test`、`npm run test:client`、`npm run build`、`npm run typecheck`、`npm run lint` 及受影响 Playwright 用例。构建输出仅新 worktree；避免 E2E 配置隐式指向现用服务。

提交前先 `git diff` 复核，删除调试日志和中间产物，检查架构规则和 `git diff --check`。原目录 HEAD、工作区及当前服务进程保持原样；不自动合并、部署或重启。

## 13. 新框架的优势与代价

| 当前限制 | 新框架收益 |
| --- | --- |
| fork 同时承担分叉和回退 | 明确的独立语义，原地回退保持 CLI 互操作和会话身份。 |
| 一次调用绑定一个进程 | 连接与 turn 解耦，支持跨回合状态、队列、后台任务与重新订阅。 |
| 原生状态、应用镜像、UI 乐观截断混用 | 明确权威来源，确认后发布；失败和未知结果可恢复并可解释。 |
| 完整 rollout 展开后才切页 | 原生游标按需读取，长会话成本随加载范围变化。 |
| 历史与实时各自丢字段／生成身份 | 一套 item 投影与稳定身份，减少重复、丢失和搜索错位。 |
| 首句／人工标题无法区分 | 来源建模，安全采用原生名称，独立自动标题任务。 |
| 大文件持续承接新需求 | 按 transport、读取、操作、元数据拆分，未来协议升级集中在边界。 |

代价是增加操作协调、恢复日志和版本契约，且涉及少量公共接口及 DB 迁移。它们分别解决原生 RPC 与应用持久化无法原子提交、同线程历史重写和外部客户端并发这些实际问题，职责有明确边界；不建设一个包揽所有逻辑的“总会话管理器”。

这是一项 Codex 适配域的系统性重构，包含必要的应用契约和 chat 交互调整；没有证据要求重写整个 CloudCLI。最大的风险在操作一致性和原生存储语义，优先用隔离实验验证，再在新框架里实现用户能力。

## 附录：原生协议与标题机制证据

本地审计使用生成的 0.172.0 app-server 协议，官方同版本源码提交为 `3d86e43b075adeba2193ec5c22ac92f55afd82e6`（`rust-v0.172.0`）。本地临时审计文件不作为正式文档依赖。

关键协议文字：

- ThreadRevertParams：`Replace a paginated thread's durable history with the prefix before one turn.`；`It does not revert local file changes.`
- ThreadRevertResponse：`turns is always empty; hydrate retained history through thread/turns/list.`
- ThreadForkParams：`lastTurnId` inclusive；`beforeTurnId` excludes that turn and all later turns；`excludeTurns` 对现代历史 hydration 的用途明确。
- ThreadQueueChangedNotification：仅 `{ threadId }`，需重新 list。
- ThreadSearchOccurrence：带 `turnId`、`itemId`、`turnCursor`；文字搜索限可见用户及助手消息。
- ReviewStartParams：`Reviews run inline on the supplied thread`；独立审查先 start 新 thread。
- InitializeCapabilities：客户端声明 experimental 能力；InitializeResponse 未返回完整方法清单。

官方标题实现：

- [thread_routing.rs](https://github.com/openai/codex/blob/3d86e43b075adeba2193ec5c22ac92f55afd82e6/codex-rs/tui/src/app/thread_routing.rs#L2278)：无 name 的 UserMessage completed 触发客户端生成任务。
- [thread_title.rs](https://github.com/openai/codex/blob/3d86e43b075adeba2193ec5c22ac92f55afd82e6/codex-rs/tui/src/app/thread_title.rs)：首条请求、结构化输出、模型选择、最多 36 字符和兜底；人工请求名称建议可用近期消息。
- [temporary_structured_request.rs](https://github.com/openai/codex/blob/3d86e43b075adeba2193ec5c22ac92f55afd82e6/codex-rs/tui/src/temporary_structured_request.rs)：临时线程、隔离副作用、有限超时及取消。
- [app_server_session.rs](https://github.com/openai/codex/blob/3d86e43b075adeba2193ec5c22ac92f55afd82e6/codex-rs/tui/src/app_server_session.rs#L445)：写名前读取并比较 expected_name，经 gate 后调用 name/set。

运行证据及实际实现见 [验收记录](./codex-session-adapter-progress.md)。队列消费、原地回退、fork 删除依赖和跨回合订阅由真实引擎及竞态测试验证；浏览器五项用例已补验通过；四项原基线断言失败单独记录，不因 schema 有字段就标记已验证。
