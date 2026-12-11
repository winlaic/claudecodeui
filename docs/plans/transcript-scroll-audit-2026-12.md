# 长对话滚动审计与修复

Android Chrome 持续按住拖动及超长单段 prompt 的后续修复见 [触摸阅读锚点报告](transcript-touch-scroll-2026-12.md)。本文保留上一轮的架构审计、结果和当时的限制。

工作分支：`refactor/codex-session-adapter`；修改前回退点：`06af207`。原工程未修改，浏览器测试使用独立的 3088/5188 fixture，不连接生产会话。

## 1. 架构与控制链路

本项目使用 React 18 + StrictMode，未使用第三方虚拟列表。`ChatInterface` 组装 `useChatSessionState`、`ChatMessagesPane` 与 composer。实际滚动容器是 `.chat-messages-pane`（flex 子项，min-height:0，overflow-y:auto）。html/body 自身不滚动，没有应用路由的阅读位置恢复，也没有 history.scrollRestoration 设置。

消息链路：provider history API → `useSessionStore` 的每会话缓存 → `normalizedToChatMessages` 的展示投影 → tail slice 的 visibleMessages → `groupConsecutiveTools` → 稳定 wrapper `LazyMessageRow` → Markdown / tool / thinking 内容。缓存切换只修改 active pointer；隐藏会话缓存仍然保留。

分页链路：滚动到顶部或明确向上输入 → `loadOlderMessages` → `fetchMore` → 每会话历史 mutation queue → cursor/offset 请求 → prepend、重叠去重、版本检查 → recompute → notify → 扩大渲染窗口。notify 在 fetchMore 的 Promise 返回之前执行，不能把 await 返回时的 DOM 当作可靠的提交前快照。

Streaming：WebSocket → useChatRealtimeHandlers 的 100ms 内容缓冲 → updateStreaming → 稳定 synthetic ID → notify / 投影 / 列表更新。数据层的缓冲未变。

LazyMessageRow 使用一个共享 IntersectionObserver（上下 1200px）卸载远离视口的昂贵内容；wrapper 保留。未测量行估计 100px，重新进入时真实 Markdown 替换占位，图片、Mermaid 等还能再次改变高度。

### 原来的滚动写入者

| 来源 | 时机 | 问题 |
| --- | --- | --- |
| transcriptScrollRestorer.restore | 分页后的 layout effect | 单次恢复后清除锚点，保存 DOM 引用而非可重新定位的身份 |
| useTranscriptTailScroll | layout、RAF、ResizeObserver | 仅处理底部跟随，不处理历史阅读的尺寸变化 |
| useChatSessionState 的消息 effect | 消息数变化后 50ms | 又一次到底部写入 |
| externalMessageUpdate effect | HTTP 后 200ms | 后台刷新再次写到底部 |
| tab 激活的 layout effect | 切回 Chat | 恢复旧数值 scrollTop |
| composer 提交 | 发送后 100ms | 没有视图归属的延迟写入 |
| search/reveal | 定时重试、RAF 重试 | scrollIntoView(smooth) 与其它定位/异步尺寸同时工作 |
| 浏览器 | 原生 anchoring(auto) | 可能选中刚 prepend 的部分可见历史行 |

MCP 弹窗、命令菜单、输入高亮、模型选择菜单也有自己的滚动区域，不属于消息列表的分页恢复。

## 2. 根因和证据

### 代码位置

以下旧代码位置以回退提交 06af207 为准：

| 文件/函数 | 行 | 触发与影响 |
| --- | --- | --- |
| utils/transcriptScrollRestorer.ts / restore | 48、50 | 清 pending 后只恢复一次，不处理二次尺寸变化 |
| hooks/useTranscriptTailScroll.ts / update | 23、24、30 | ResizeObserver 只有 following=true 时才写底部，历史阅读没有尺寸策略 |
| hooks/useChatMessages.ts / sharedMetadata | 375 | 大多数投影不保留 normalized id |
| hooks/useChatSessionState.ts / layout、refresh、消息 effect | 605、801、991 | 单次恢复与两个延迟尾随 writer 并存 |
| hooks/useChatComposerState.ts / 发送 | 1512 | 延时写入没有自身会话归属 |
| transcript/Markdown.tsx / p renderer | 272 | 实际是 div，按 p 查询不包含这些段落 |

修复后的入口是 transcriptScrollController 的 capture / restore / reconcile / recordScroll 与 TranscriptScrollBoundary 的 getSnapshotBeforeUpdate / componentDidUpdate。

### 已复现的根本原因

旧 `transcriptScrollRestorer.ts` 在 restore 后立即清 pending；读历史时 `useTranscriptTailScroll` 的 ResizeObserver 不执行任何补偿。旧 lazy row 注释也明确依赖浏览器原生锚定来吸收估计高度变化。

新增 Playwright 场景在 390×900 视口中加载 20+20 条文本消息，分页完成后让原阅读锚点上一条消息的异步内容增高 320px。旧提交 `06af207`：

```json
{"nativeAnchoring":true,"before":148,"maxDrift":320,
 "frames":[{"frame":0,"offset":468},{"frame":11,"offset":468}]}
```

禁用该容器原生 anchoring 后也同样漂移 320px。不是最后一次恢复漏掉几个像素，而是后续高度变化没有阅读位置策略。原始日志保留在本地 `tmp/scroll-baseline.log`。

### 第二个经失败回归确认的问题

最初的新控制器在补偿后重新 capture 最上方可见行，锚点会从原阅读消息 C 换成刚 prepend、部分可见的 A。A 的顶部不动而自身增高时，C 会继续漂移。必须在补偿之后保留 C 的身份和偏移，只有用户滚动或 C 被删除时才换锚点。专门的单元与浏览器回归覆盖了这个条件。

### 其它已确认问题

- 同一程序补偿产生重复原生 scroll event 时，不能再次选择阅读锚点。单元复现两次事件后期望 1468px、实际 1148px；修复后保持原消息。
- 向上移动仅 10px 仍落在 50px 底部阈值内，旧策略会恢复 following；随后尺寸变化从 1990px 拉回 2100px。结合移动方向判断后，上滚退出跟随，向下接近底部才恢复。
- 内容折叠后的浏览器 range clamp 必须保留已有跟随策略。单元复现下一次输出后期望 1100px、实际停在 1000px；当前用高度收缩、旧 top 超出新范围及实际 top 到达新边界的几何条件区分布局行为。
- 隐藏 Chat 时没有 ResizeObserver，却登记了已观察目标；再次激活后实际 observe 列表为空。单元测试直接验证这一状态，修复后恢复观察并正确补偿后续增高。
- Markdown 的段落 renderer 输出 div，而非 p；按 p 定位无法锚定真实段落。已给段落、代码块明确的 data-transcript-block 标记。

### 身份、提交和恢复方面的次要问题

- 展示投影多数分支丢弃 normalized id，React key 回落到 timestamp + 内容前缀；流式前缀变化可能重建 wrapper。
- finalizeStreaming 重新生成随机 ID，导致流结束时行身份再次变化。
- 多个延时到底部 writer、按旧 scrollTop 恢复的 tab writer 使滚动策略分散。
- 分页 finally 在 React DOM 提交和位置恢复之前释放 ref 锁。
- 旧请求/reveal 回调需要视图归属；ResizeObserver 也需要 epoch，不能仅比较 session 字符串（A→B→A 时旧 A 回调仍可能通过比较）。

## 3. 复现证据与验收方法

旧版文字日志显示：分页终态正确仍不代表异步布局稳定，320px 增高造成持续 12 帧的 320px 漂移。修改过程中的失败回归还确认了锚点转移、重复 scroll、隐藏 tab 观察集合以及小幅上滚的独立问题。

真实图片日志显示 decode 后、绘制前会先有几何差，再由应用 ResizeObserver 补偿：

```json
{"source":"anchor-restore","id":"rich-40","currentOffset":348,"savedOffset":52}
{"eventType":"image-loaded","before":52,"after":52,"anchorDrift":0}
```

临时 SCROLL_TRACE 记录了 scope、锚点、following、初始化状态、scrollTop、scrollHeight、observedTop 和每次恢复差值；已从生产源码移除。文字日志仍保存在本地 tmp/scroll-image-trace.log。

浏览器采样区分 rAF 的早期布局读取与 ResizeObserver 的绘制前读取：测试 observer 晚于应用注册，在同一绘制周期更新采样，然后检查所有帧；正常 prepend 采样 24 帧，而非只比较最后的 scrollTop。没有使用截图推断机理。

部分中间 E2E 失败来自验收模型：mouse.wheel 返回时合成器尚未移动视口，导致恰好 700px 的人为漂移；屏幕外 stream 正文按设计被懒卸载；定位到未挂载占位行后也不能立即宣称正在阅读该行。测试改为等待实际位移、检查 stream wrapper、在真实内容已挂载后保存阅读位置。

## 4. 修复方案

一个模块私有控制器 `transcriptScrollController.ts` 拥有消息列表的 scrollTop 写入权限：

- 用稳定 messageId / rowKey + offset（可为负）保存阅读锚点。长消息选择可见 Markdown 内容块。
- `TranscriptScrollBoundary` 只桥接 getSnapshotBeforeUpdate / componentDidUpdate，在 React mutation 前保留最新阅读状态，在 layout 阶段补偿，正常 prepend 不隐藏列表。
- ResizeObserver 观察 viewport、flow 容器和每行 wrapper，在绘制前补偿 lazy mount、图片、展开、宽度变化。它不修改节点尺寸，只在差值超过半像素时写 scrollTop，因此不会因写 scrollTop 自身产生尺寸反馈循环。
- 保留原锚点，不能在程序补偿后重新选择刚插入的行。
- 记录实际 clamp 后的 top；位置未改变的重复 scroll event 不再解释成新输入或触发分页。向上移动即退出尾随，即使仍在底部 50px 范围内。
- 用户上滚退出底部跟随；向下返回底部附近恢复跟随；Streaming 和后台刷新共享同一策略。
- 每个 project/session 独立 sessionStorage 保存 messageId、内容块、offset、isAtBottom；pagehide 和会话切换保存。恢复时用已有分页接口寻找缺失消息，暂停自动尾随和自动分页；缓存中存在的旧消息只扩大窗口。
- 缺失/已删除锚点、无进展分页或请求失败结束自动恢复，避免无限重试；不修改后端 API。
- 只在消息列表容器设置 overflow-anchor:none，让应用独占补偿；没有全局关闭浏览器锚定。测试也单独开启该容器 auto，验证不依赖 Chromium 原生锚定。
- search/reveal 通过控制器即时定位；保留已有目标解析重试，但增加 reveal 的视图归属检查。

## 5. 代码变更清单

- `utils/transcriptScrollController.ts`：阅读身份、尺寸补偿、条件尾随、会话隔离和位置存储。
- `transcript/TranscriptScrollBoundary.tsx`：React 提交前快照与绘制前恢复。
- `hooks/useChatSessionState.ts`：保留加载与分页职责，调用控制器，锁持有至提交完成，按现有接口恢复缺失页；删除重复 scroll effects。
- `ChatInterface.tsx` / `transcript/ChatMessagesPane.tsx`：传递控制器、视图归属，并限定原生 anchoring 范围。
- `transcript/LazyMessageRow.tsx`：保留懒卸载，wrapper 暴露稳定 row key。
- `hooks/useChatMessages.ts`：保留 normalized ID 与客户端 renderId。
- `hooks/useSessionStore.ts`：每轮 stream 一次性建立 renderId，finalize 保留它，同时保留原来分配完成消息协议 ID 的行为，下一轮不会覆盖上一轮回复。
- `utils/messageKeys.ts`：优先使用跨 stream/finalize 稳定的 renderId。
- `transcript/Markdown.tsx`：标记实际渲染的段落 div 和代码块，支持超长消息的内容块锚点。
- `hooks/useChatComposerState.ts`：发送是明确的用户定位意图，直接请求跟随，由随后提交的控制器定位，取消延迟 timer。
- `shared/types.ts`：展示组件和状态模块共享的滚动协议。
- 删除 `transcriptScrollRestorer.ts`、`useTranscriptTailScroll.ts` 及其已被新控制器测试替代的测试；更新请求归属、reveal 和渲染性能测试。
- 新增控制器单元测试及真实入口浏览器回归，临时生产调试日志不进入代码。

## 6. 测试结果

最终检查全部成功：

- 前端全量：199 个测试文件，1446 项通过。
- Chromium 真实入口：30 项通过（移动/桌面、分页与 Streaming、恢复、搜索、原地回退、编辑/错误 UI）。
- build:client、前后端 typecheck、lint 均退出 0。lint 保留仓库既有 warning，新增恢复行 layout effect 的 warning 与同步外部 observer 的必要性有关；没有用禁用规则掩盖错误。
- git diff --check 通过；临时 SCROLL_TRACE 已移除。后端源码未修改，本轮未运行后端全量单元测试。

完整日志在 tmp/scroll-client-verified.log、tmp/scroll-browser-verified.log、tmp/scroll-typecheck.log、tmp/scroll-build.log、tmp/scroll-lint.log。

| 场景 | 实际验证方式 |
| --- | --- |
| 初次进入、未加载过的会话 | 浏览器：尾部定位，不误触发历史页 |
| prepend 与加载提示出现/消失 | 390/1280px，24 帧及绘制前 observer 采样；0px 漂移 |
| 提示先过期，再提交历史页 | 浏览器：阅读锚点 0px 漂移 |
| 异步历史高度变化 | 浏览器：增高 320px；auto/none 原生 anchoring 均为 0px 漂移 |
| 慢请求期间继续滚动 | 浏览器：保存返回时的实际阅读位置；0px 漂移 |
| 页面刷新和切换恢复 | 真实入口：目标消息 rich-30 恢复到 40px；scope 分离 |
| Streaming 历史阅读/尾随 | 真实 WebSocket 事件；上滚不拉回，回底后跟随，DOM 身份保持 |
| 连续全页 + Streaming 并发 | 浏览器：请求 offset 0/20/40，60 条唯一历史消息 + 1 条 stream |
| 图片 decode | 真实 img 解码 data fixture、ResizeObserver 绘制前读数；0px 漂移 |
| 长 Markdown、宽度改变 | 30 段超长消息，定位第 18 段，prepend 后及 390→640px 保持位置 |
| 后台 refetch、代码块增高 | 真实 history_refresh_required 事件，锚点漂移小于 2px |
| 旧页请求完成时已切换会话 | 浏览器 + 单元：旧视图不能恢复新视图 |
| 重复 scroll、Chat tab 再激活 | 单元：锚点不转移、观察目标重新建立 |
| 小幅上滚、取消深历史恢复 | 单元：10px 上滚也退出跟随，主动输入中止恢复 |
| 原地回退、编辑确认及错误条 | 真实原生 fixture/入口浏览器回归 |
| 搜索、live diff、发送/停止工具栏 | 真实入口浏览器回归 |
| Streaming 渲染成本 | 已有 rerender 测试：未变化的 tool group 不重渲染 |

临时日志与浏览器产物位于 worktree 的 tmp/，不进入 commit。正常编译的 dist/index.html 与正在运行的 3001 首页文本一致，刷新页面即可加载前端，不需要重启后端。

## 7. 残余风险与技术限制

原生 Safari/iOS 弹性滚动与 macOS 触控板惯性尚未在真实设备测试；当前浏览器环境只有 Chromium。初次刷新恢复很旧的消息需要逐页读，延迟取决于历史长度与 API；本次没有引入随机访问接口。内容块按 Markdown DOM 次序定位，编辑重排同一长消息内部结构时无法保证语义级段落身份。内容被删除或滚动范围不足时只能采用几何回退或定位最新处。

现有初始加载路径每次进入会话会读取最新页，深阅读恢复因此可能再次读取旧页。实测三次进入的请求为 [0,20,0,20,0,20]，每次各一页，没有同次进入的重复请求；本轮保持该缓存/API 行为不变。

在临时 stream 收敛为服务端 canonical 消息时，若没有可关联的 native ID，仍可能使用几何回退。

尚未逐项实测真实触摸惯性、字体加载、数学/Mermaid 完成渲染、所有思考/工具展开组合及数万行性能。ResizeObserver 机制覆盖尺寸变化，但不能把机制推断写成这些场景已全部实测通过。超长单个段落/代码块没有行级语义锚点；DOM 内容块重排或净尺寸不变的内部布局变化也有精度限制。页面刷新时尚未入库的客户端临时 stream 身份无法保证匹配后端历史。

## 8. 后续建议

没有必要立即替换现有列表库。若后续在数万行 wrapper 场景测到布局/观察成本，再评估成熟虚拟列表；若深历史刷新耗时明显，优先考虑按消息 ID/cursor 查询历史区间。
