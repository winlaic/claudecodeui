# Codex 会话兼容层：实现与验收记录

实现位于 `/star-home/yelingxuan/code/claudecodeui-codex-adapter`，分支 `refactor/codex-session-adapter`，基点为 `1bc2b5541f6eb2a97f507e849d66575e24ca10a5`。完整范围见 [架构 Plan](./codex-session-adapter-refactor.md)，使用变化与启用步骤见 [使用说明](./codex-session-user-changes.md)。用户已批准实现及本 worktree 的 npm 依赖安装。

## 已实现范围

| 边界 | 实现 |
| --- | --- |
| 原生连接 | 固定 0.172.0 的生成协议，stdio transport、强类型 RPC 和连接管理分别负责帧、调用与生命周期。同一配置账号的消费者共享连接池，租约保护主回合、子代理和后台终端。旧 SDK 依赖已移除。 |
| 回合与实时消息 | 持久 observer 独立于一次性运行调用；只有已确认的 native turn 能占用和结束应用 run。队列自主产生的回合也可重放；输出、token、error、审批和问题按来源 turn 保留历史版本。 |
| 现代历史 | 原生 turns/items 游标，按原生 ID 投影；分页游标绑定会话和应用历史版本。旧 rollout 读取器隔离保留，现代读取不通过 resume 隐式开始工作。 |
| 回退与编辑 | 原地 `thread/revert`，首轮也保持线程 ID。确认范围后取消待执行输入，再回退、发送；各步骤有独立持久回执、附件和草稿恢复。未知结果通过只读核实处理。 |
| 分叉 | 整体或所选轮 inclusive 分叉，预检排除活动工作并固定边界。原生身份先记录，再创建应用行；丢失响应不重发、不猜测，提供明确的原生分叉关联入口。命名失败不会重复创建分叉。 |
| 队列 | 原生 add/update/delete/reorder/start 与面板，稳定 clientId 和操作日志。旧应用队列暂停，由用户转入原生队列；确认接收后以 CAS 删除原草稿，新编辑不被抹掉。尚未提交请求的取消记录可拦截晚到帧。 |
| 元数据与标题 | 原生名称、归档恢复、设置和删除；应用保存镜像及标题来源。新会话标题使用独立临时模型请求、只读权限和结构化输出，可关闭。未知来源的旧本地名字保留，用户可采用原生标题。 |
| 原生运行 | 压缩、Default/Plan、Review（未提交改动、base branch、commit、自定义；当前或独立会话），持久记录真实 turn 和结果。独立 Review 不继承源对话。实时压缩标记进入现有 transcript store。 |
| 子代理与活动 | 根线程及其实际 lineage 的活动查询、单项停止；子代理输出和审批独立订阅，后台命令在回合结束后保留。展开 Task 时按验证过的 spawn 读取子历史；完成、失败、中止状态及复用子线程的来源均有明确处理。 |
| 清空与删除 | 清空上下文保持应用 ID、保存旧段并推进版本，下一次发送创建新原生上下文。永久删除逐一删除当前及旧上下文线程，全部确认后才删除应用会话；保存 ownership tombstone 防止重新索引。 |
| 搜索与导出 | 现代文字搜索使用原生 occurrence/item ID；工具与思考范围受控分页。命中可按确切 turn 加载；导出逐页验证版本、展示进度、支持取消，失败不下载局部缓存。 |
| 旧格式迁移 | 官方 `migrate-rollouts --json --thread` 预检及明确确认后的 `--apply`，保持线程 ID。维护租约在整个账号连接池空闲时执行，忙时拒绝，不终止正在运行的任务。 |

## 真实引擎与竞态证据

真实测试使用随包 Codex **0.172.0**，独立 Home、SQLite Home、项目及应用 DB 均位于本 worktree 的 `tmp/`，Responses 服务只监听本地回环地址。

- 首轮及中间轮回退保持原生 ID，移除的输入不再进入后续模型请求；编辑成功后的有效历史和应用版本一致。
- 冷线程队列恢复、显式启动、中断恢复、顺序和单次接收通过；真实 head 回合活动时，explicit tail 的拒绝不能结束 head。
- Default/Plan、effort、权限保留，原生命名与归档恢复通过。
- 压缩 ACK 没有 turn ID；实际 contextCompaction item 用于认领回合。真实事件产生 running/done 两个同 ID 的 transcript 标记。
- 当前与独立 Review 完成，独立会话不包含源问题；整体分叉保留源的全部有效 turn 身份。
- 分叉依赖拒绝源删除时，应用会话保留；删除叶子依赖后，清空上下文产生的旧段及当前线程可全部永久删除。
- 官方迁移保持 thread ID，现代 search occurrence 可加载准确 item 和 turn。
- 子代理回归证明旧输出、审批及后台命令保持原 epoch；新跟进回合采用新来源，旧 completion 不结束新回合，停止后的异步 hydration 不恢复连接 pin。
- 旧队列转移确认后的 CAS 不删除并发编辑，新附件恢复不能借用另一个应用会话的操作记录。

同版本源码和实际运行纠正了两项旧假设：

1. 原生队列在 loaded idle 时自动消费，中断后需显式启动。CloudCLI 只观察原生队列，不建立自己的自动推进器。
2. 同账号 app-server 与迁移 CLI 同时访问 JuiceFS SQLite 会复现 `locking protocol`（code 15）。维护操作先拒绝新连接，检查全部租约及未决 mutation，安全关闭空闲池再执行官方 CLI。

## 验收状态

实现与当前环境可执行的验收已完成，未合并或启用。测试日志位于本 worktree `tmp/`，不会进入提交。

| 检查 | 最终记录 |
| --- | --- |
| 前端全量 | 最新一轮 190 个文件、1384 项通过；随后新增的原生控制事件分流回归与插话专项 31 项通过。设置专项验证未知占位项不会写入原生设置。 |
| 后端全量 | 初次完整运行 1195 项：1155 通过、7 失败、25 超时取消、8 跳过。后续逐项核实并修正 26 项超时 fixture 与 2 项停止问题，相关专项全部通过；仍保留下面四项原基线也失败的断言。没有把该全量运行记成全绿。 |
| 后端最终专项 | 旁路 HTTP 7 项、WebSocket 18 项及跨会话拒绝 1 项通过；停止/运行注册 14 项通过；元数据、队列、附件及上下文协调 4 项通过。 |
| 真实 Codex | 8 类隔离真实引擎场景通过。最后的队列/模型运行回归再次通过，包括压缩 running/done 标记、完整 fork 边界、Plan/权限保留和停止关联。 |
| 类型与构建 | 完整 typecheck、前后端 build 通过；后端最后改动再次编译通过。 |
| lint 与结构 | 完整 lint 及最后改动专项无 error；保留已有 warning。Git diff 已审阅并通过 whitespace 检查，临时脚本、DB、模型服务日志未进入提交。 |
| 浏览器 fixture | HTTP API 冒烟通过；真实浏览器经隔离 RPC fixture 驱动的 5 项 Playwright 测试全部通过，覆盖两标签页问答/插话、队列/审批/停止、分页切换、回退展示、原生搜索定位、实时文件差异及刷新恢复。原生存储语义另由真实 Codex 测试验证。 |

四项基线断言失败已用原工程基点代码和独立测试 DB 复现：

- 文件树测试要求自定义 TMPDIR 不可建工作区，但原验证仅禁止固定系统路径。
- 通知测试要求同步返回小于 50ms，在当前网络文件系统环境未满足。
- Codex 与 OpenCode 技能测试把 fixture 放在 TMPDIR 下，实际“最外层 Git 根”会包含承载 fixture 的 CloudCLI worktree，导致预期的技能来源范围不同。

此次没有修改这四项所属功能，也没有修改断言来把失败变成通过。

测试 fixture 的修正与产品修正分别核实：旁路路由/WebSocket 测试的 5 秒预算低于约 6–8 秒的 SQLite 初始化成本，调整为 30 秒后原断言通过；OpenCode 停止 fixture 补齐已登录用户行，避免权限通知外键错误。连续停止还暴露了真实的执行租约交接竞态，通用 run 的停止确认回调现在在宣布停止完成前释放该次执行准入，未知操作日志继续独立阻塞；晚到停止不能释放下一回合。

浏览器下载与补验已完成：首次官方源下载遇到 TLS EOF，Playwright 安装器在官方源和国内镜像下均出现锁 mtime 校验失败；独立时间戳探测未复现不一致，因此不把根因直接归于 JuiceFS。改用 npmmirror 的 Chrome for Testing 国内镜像，按 HTTP Range 获取同版本 Chrome Headless Shell 159.0.8154.6，完整包 131851262 字节，MD5 为 `0492434a84607cbadea5e027be5e1b4c`，与官方源响应一致。

浏览器文件位于 `tmp/browser-retry/chromium/chrome-headless-shell-linux64/chrome-headless-shell`。服务器缺少 NSS/NSPR，使用清华 Ubuntu 镜像获取当前 Ubuntu 22.04 的 `libnss3`、`libnspr4` 包并核对本机 APT 索引中的 SHA256，仅解压到 `tmp/browser-retry/runtime-libs`。测试进程通过 `CHROMIUM_EXECUTABLE` 和 `LD_LIBRARY_PATH` 使用这些文件，系统和 Python venv 未改动。

浏览器补验实际发现并修复了前端边界问题：自动标题开关同时由聊天与设置消费，移动到共享 UI 后解除聊天对整个 Settings 模块的初始化依赖；原生队列和操作回执由各自 hooks 处理，不进入正文 store；不同工具面板有独立的 React key。E2E 对压缩验证结构化 phase 和实际显示文案，发送后等待原生回执再继续插话，避免把未接收的输入直接覆盖。最终 `tmp/browser-retry/e2e-third.log` 记录 5 项全部通过。

## 使用限制

- 回退改变对话历史，不恢复文件、Git 状态或外部副作用。
- 浏览器断线不主动取消任务；服务或原生进程崩溃后，不承诺模型任务继续运行。持久回执用于核实，不能作为重发授权。
- 旧格式可读，修改队列前需要官方迁移；若旧线程已有原生 pending 输入，先在 Codex CLI 消费或清理，再迁移。
- 迁移与同一配置账号的其他连接互斥；忙时会拒绝，不停止其他会话。
- 没有 client operation ID 的原生 fork 丢失结果时，不能根据标题或时间猜测；用户明确关联已验证的 fork。
- 自动标题使用官方只读权限。0.172.0 的公开配置无法单独移除按模型能力注册的 `apply_patch`；真实测试验证了文件写入被拒绝，不声称标题请求完全没有工具。
- 冷历史能显示已知模型及 effort，未观察到的原生设置显示未知，不伪造实际值。

当前工程仍运行原目录的版本；本 worktree 未合并、未部署，现用 CloudCLI 与 Nginx 未重启。

## 输入栏整合（2026-12-11）

按用户反馈撤销 NativeSessionTools 和 SessionSettingsModal，将压缩放入原工具区，将审批策略与服务档位并入 ComposerModelMenu，新增独立 ComposerConversationModeMenu。自动标题开关移入 settings 模块，不再由共享 UI 或 chat 消费。移除额外单会话搜索、Review 弹窗与简陋原生后台面板；相关后端能力保留，迁移预览改由历史操作确认流程打开。

重复设置的原因是前次实现同时保留了原 ComposerModelMenu／ComposerPermissionMenu 和新增 SessionSettingsModal：两套控件均通过同一原生设置协调服务写入。此次删除第二套设置 UI；模型与推理强度仍使用原有选择 hook，新增原生设置 hook 只负责审批、服务档位、对话模式和压缩，单字段写入与回执错误均在原输入栏展示。新会话设置通过首条消息传入真实 CLI，恢复已有线程不重复应用启动设置。

原紫色 BackgroundTasksStrip 使用对话任务事件和运行轮询的摘要，Codex 原生后台活动使用 loaded 子线程关系和 background terminals API，任务 ID 可以重合，但覆盖范围和时间不同。按用户进一步要求，Codex 直接弃用旧紫色条；BackgroundActivityMenu 只使用原生查询，显示蓝色运行数角标、受限高度的滚动列表、任务状态和单项结束操作。其他 provider 仍沿用原先的摘要显示。

新增实现按控件、原生读写 hook、后台列表拆分，无新的大组件或第二份会话存储。验证日志位于 tmp/composer-*，浏览器布局文字证据为 tmp/composer-control-geometry.json 与 tmp/background-popover-geometry.json。

最终验证：

- 前端全量 191 个文件、1396 项全部通过（tmp/composer-client-final.log，限制 4 个 worker）。
- Codex 运行层 20 项与真实 CLI 的首轮设置、原生压缩／审阅集成 2 项，共 22 项通过（tmp/composer-final-native.log）。
- 浏览器 7 项全部通过（tmp/composer-browser-tests.log）：原有 5 项回归，加输入栏设置／压缩以及 60 项后台活动的气泡展示、结束与计数更新。390px 下气泡高 385.5px、宽 223px、左边距 8px，输入框高度不变；1280／390／360px 输入栏按钮均无重叠。
- npm run build、npm run typecheck、npm run lint -- --threads=2 通过，保留既有 lint 和大 chunk 提示；新 hook 未引入额外 lint 警告。
- 原目录工作区保持 clean。新 worktree 构建产物已更新；本轮不自动中断用户正在使用的服务，重启当前 worktree 的入口并刷新页面即可完整启用。
