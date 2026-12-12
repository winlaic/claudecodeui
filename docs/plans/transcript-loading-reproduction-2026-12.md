# 长 Prompt 分页完成后的文字跳动：复现与修复

用户设备为 Android Chrome、平板竖屏，反馈手指保持按住时正常，松手后惯性到顶、历史加载完成且「正在加载更早的消息」消失时跳动；几百行 Prompt 附近尤为严重。本轮在独立 worktree `claudecodeui-codex-adapter`、分支 `refactor/codex-session-adapter` 完成。修改前回退点 `00cd738`，产品源码基线为 `37d3a10`。原工程和用户后端没有修改。

## 1. 现有架构与滚动控制链路

项目使用 React 18，没有第三方虚拟列表。`ChatInterface` 组装 `useChatSessionState`、`ChatMessagesPane` 和 composer。`.chat-messages-pane` 是实际滚动容器，其样式为 `min-h-0`、`overflow-y-auto`，仅此容器使用 `overflow-anchor:none` 和即时滚动。

消息链路：provider 历史 API → `useSessionStore` 的每会话缓存、串行历史 mutation 与去重 → normalized 展示投影 → 可见窗口与工具分组 → 稳定 `LazyMessageRow` wrapper → `MessageComponent` 和 Markdown。懒挂载通过共享 IntersectionObserver 管理，wrapper 保留稳定消息身份和尺寸。

分页由 `useChatSessionState.loadOlderMessages` 发起，请求锁保持至 DOM 提交后的 layout 阶段。缓存 notify 可以先于请求 Promise 返回，因此提交前快照由 `TranscriptScrollBoundary.getSnapshotBeforeUpdate` 捕获，`componentDidUpdate` 调用控制器恢复。

`transcriptScrollController` 统一负责消息列表的 scrollTop 写入，使用消息／内容块身份及视口 offset 恢复阅读位置；ResizeObserver 在绘制前处理懒挂载、异步内容及容器尺寸变化。用户正在历史位置时 Streaming 不尾随，位于底部时跟随；发送和搜索是显式定位意图。会话阅读状态分别存储，旧请求不能恢复新视图。手指按住时额外保存字符锚点，松手后通常使用消息／内容块锚点。本轮没有改变上述机制。

完整历史审计见 [transcript-scroll-audit-2026-12.md](transcript-scroll-audit-2026-12.md)，此前触摸与惯性修复分别见 [transcript-touch-scroll-2026-12.md](transcript-touch-scroll-2026-12.md)、[transcript-fling-scroll-2026-12.md](transcript-fling-scroll-2026-12.md)。

## 2. 本轮根因

`MessageComponent.tsx:71` 根据前一条消息类型计算 `isGrouped`。`ChatMessagesPane` 在当前可见窗口中逐行传递 `prevMessage`，因此首条已加载用户消息原本没有前一条消息；prepend 较早的用户消息后，分组状态会由 false 变成 true。

基线的 `MessageComponent.tsx:247` 在 grouped 时删除头像 DOM。外层布局包含 32px 的头像和 12px 的水平间距，删除节点使文字区域增宽 44px。已经可见的长 Prompt 随之重新换行，高度大幅缩小。控制器能够保持消息框／段落起点，但同一段内的字符位置发生变化；几百行的硬换行也不能避免每行内部软换行的累计变化。

这解释了两个实测特征：手指按住时字符锚点能够补偿，松手后仅保持消息框起点则会跳；越靠长 Prompt 的后半部分，累计偏移越严重。靠末段时消息高度缩小还会使该行离开视口，被现有懒挂载卸载。

这是本轮已复现的展示布局根因。较早修复的加载提示占位和边界 clamp 是独立问题；当前文字日志没有证明加载提示的宽高补偿仍然错误，也没有发现需要新增滚动写入者的证据。

## 3. 修改前复现证据

使用项目现有 Playwright 与 Chromium、独立的 3088/5188 fixture。无截图判断，没有连接生产会话。HTTP 历史页暂停；原生 CDP 触摸触发分页，松手后测量同一可见字形，通过 DOM Range 的正面积 client rect 记录坐标，返回历史页前启动 30 帧记录，并使用绘制前 ResizeObserver 读数。

### 连续长段落

| CSS 视口 | 输入状态 | 字形 | 文字宽度变化 | 字符 offset | 消息框 offset |
| --- | --- | --- | --- | --- | --- |
| 768×640 | 松手 | f | 302.8→346.8px | 281→257px | 116→116px |
| 1024×740 | 松手 | t | 434→478px | 281→257px | 116→116px |
| 768×640 | 按住 | f | 302.8→346.8px | 281→281px | 116→140px |
| 1024×740 | 按住 | t | 434→478px | 281→281px | 116→140px |

f/t 均只有一个非零字形矩形，排除了软换行边界 Range 的跨行包围盒歧义。6 个场景中 4 通过、2 失败，失败漂移均为 24px。日志：`tmp/loading-glyph-rects-confirmed.log`。

### 300／600 行、平板竖屏

消息 20 为长 Prompt，历史页最后一条消息 19 为 user，其他消息为 assistant，以复现窗口边界的分组变化。每行有稳定语义 marker 和不同长度正文，硬换行 300／600 行。

| CSS 视口 | Prompt 行数 | 阅读行 | 修改前最大漂移 | marker 缺失帧 |
| --- | --- | --- | --- | --- |
| 768×1024 | 300 | 0 | 0px | 0 |
| 768×1024 | 300 | 150 | 1800px | 0 |
| 768×1024 | 300 | 280 | 3360px | 0 |
| 800×1280 | 600 | 0 | 0px | 0 |
| 800×1280 | 600 | 300 | 3600px | 0 |
| 800×1280 | 600 | 580 | 5637px | 27 |
| 1024×1366 | 300 | 150 | 1176px | 0 |
| 1024×1366 | 600 | 560 | 6120px | 27 |

768×1024 的 300 行消息高度从 37874px 变为 34274px；800×1280 的 600 行消息从 64874px 变为 57674px。宽度均增加 44px。开头字符保持不动，中后段累计偏移，靠末段还会被懒卸载。日志：`tmp/long-prompt-tablet-baseline.log`，8 项中 6 失败、2 通过。

中段／末段位置通过暂停请求期间直接定位阅读点准备，不把这种定位冒充原生惯性。最终回归额外等待原生滚动连续 4 帧稳定，采样明确验证包含 40 行的历史提交，以及加载提示已消失。

连续分页测试准备期间曾有 3 项没有触发目标请求，未作为跳动证据。日志 `tmp/loading-repeated-setup-trace.log` 显示：直接定位到 scrollTop=600 时，新补入的长 Prompt 仍是 100px 懒占位；挂载成 64874px 后，控制器保持当时可见的旧内容，实际 scrollTop 变为 61560，因此随后手势无法到达列表顶部。另一次准备仅发送单个 touchMove，实际只从 600 移至 579。最终测试先等待首行真实挂载，再设置实际手势起点，并统一使用多次带时间戳的原生 touchMove。这些都是测试准备修正，业务滚动和懒挂载逻辑未据此修改。

### 加载提示宽高矩阵

宽 280/320/390/430 × 高 640/740/900，共 12 项。加载提示字体压力条件为 48px，提示实际高度为 80px／136px，包含换行；全部为 0px 漂移。日志：`tmp/loading-size-matrix-verified.log`。这只能说明该 fixture 下提示几何恢复正常，不能推断所有 Android 设备和消息顺序均正常。

## 4. 修复方案与代码清单

只修复展示层的布局不变量：用户头像列始终保留原有宽高和间距，grouped 时使用 `visibility:hidden` 隐藏重复头像。首条消息补入前驱、分组状态改变时，可见文字宽度保持不变，从源头避免重新换行和高度缩小。

原有响应式断点保留，窄屏头像列仍不显示。没有新增依赖、尺寸白名单、延时补偿、额外滚动控制器或隐藏消息列表。

- `src/modules/chat/transcript/MessageComponent.tsx:247`：保留头像占位，分组只影响可见性。
- `src/modules/chat/tests/e2e/codexLongPromptPagination.spec.ts`：新增 12 个平板竖屏、300／600 行、开头／中段／末段字形回归，其中 4 个在第二／第三次分页才到达目标长 Prompt；验证所有采样帧漂移 ≤2px、无 marker 丢失、文字宽度不变、采样包含分页提交、请求顺序正确和消息无重复。
- `src/modules/chat/tests/e2e/codexLoadingTextGeometry.spec.ts`：将此前明确失败的宽屏字形复现保留为正式回归。
- 本报告：记录架构、失败证据、修复及验证边界。当时保留的手动诊断脚本 `scripts/debug/collect-transcript-scroll.js` 没有在用户设备运行；最终复盘已移除该脚本，因为它只识别旧的正文内加载行，不能识别新的悬浮提示。当前诊断依据为控制器和原生触控回归测试。

## 5. 最终测试结果

已完成的检查：

- 前端全量 200 个文件、1453 项通过，日志 `tmp/loading-reflow-client.log`。
- 第一轮 26 个几何／文字浏览器场景全部通过；8 个平板长 Prompt 场景的字形漂移和缺失帧均为 0，文字宽度及消息高度保持不变，日志 `tmp/loading-reflow-fixed.log`。
- 完整浏览器回归初次执行为 62 通过、1 失败。失败位于原生手势准备阶段：`codexFlingPagination.spec.ts:66` 要求惯性到顶为 0，实际停止在 17px，尚未释放历史响应、未进入漂移断言。没有据此修改业务代码或放宽测试，另行重跑该文件。日志 `tmp/loading-reflow-browser.log`。
- `typecheck`、`lint`、`build:client` 均退出 0；lint 保留仓库既有 warning。日志分别为 `tmp/loading-reflow-typecheck.log`、`tmp/loading-reflow-lint.log`、`tmp/loading-reflow-build.log`。
- `git diff --check` 通过，生产源码没有新增临时调试日志。3001 首页文本与 `dist/index.html` 一致，刷新即可使用，无需重启后端。

第二／第三页及原生手势复查结果：

- 最终长 Prompt 文件 12 项全部通过，包括第二／第三次分页的 4 项：768×1024 的 300 行 Prompt 第 150／280 行、800×1280 的 600 行 Prompt 第 300／580 行，全部 0px 漂移、0 缺失帧。60／80 行的提交纳入采样，请求为 `[0,20,40]` 或 `[0,20,40,60]`，没有重复消息。日志 `tmp/loading-reflow-long-final.log`。
- 原生惯性文件重跑 4 项全部通过，包括初次在 17px 处停止的准备场景，断言没有放宽。日志 `tmp/loading-reflow-repeated-browser.log`；该次同时运行了连续分页的早期准备版本，其 3 次请求未触发失败的原因及后续修正如第 3 节所述。
- 合计覆盖 67 个不同浏览器场景并通过；不是一次执行全部通过，初次失败及测试准备修正已明确记录。

最终第二／第三页的同一组测试对照 `00cd738` 基线：旧组件 4 项均失败，修复组件 4 项均通过。测试期间仅临时替换 fixture 所读的组件源码并在 finally 恢复，3001 服务的已编译 dist 不变。基线日志 `tmp/loading-reflow-repeated-baseline.log`，包含恢复完成标记。

| CSS 视口 | Prompt 行数／阅读行 | 第几次分页 | 基线字形漂移 | 修复字形漂移 |
| --- | --- | --- | --- | --- |
| 768×1024 | 300／150 | 2 | 1800px | 0px |
| 768×1024 | 300／280 | 3 | 3360px | 0px |
| 800×1280 | 600／300 | 2 | 3600px | 0px |
| 800×1280 | 600／580 | 3 | 6960px，26 帧 marker 缺失 | 0px，无缺失 |

基线文字区域均增加 44px，修复后不变。该对照证明问题也会在后续分页才到达长 Prompt 时发生，并非仅首次载入的边界问题。

完整回归实际覆盖：初次进入与切换、慢请求期间反向滚动、连续分页与并发 Streaming、历史阅读／底部尾随、加载提示出现／消失、图片延迟 decode、超长 Markdown 内容块与宽度改变、后台 refetch、F5 独立恢复、触摸按住继续拖动、松手惯性到顶、原地回退、编辑／错误条、搜索与 diff。思考／工具折叠等组件行为由现有前端测试覆盖；真实 Android 浏览器及大规模历史的长期性能未在本轮单独量化。后端没有修改，未重复执行后端全量单元测试。

## 6. 残余风险与后续建议

本轮复现并修复了真实的布局缺陷，但浏览器测试运行于服务器 Chromium 的移动触摸模拟，没有直接操作用户 Android 平板。Android 地址栏、软键盘、真实合成器惯性，以及 iOS Safari 弹性滚动仍需设备验证。

本轮长 Prompt 是英文硬换行和变化长度正文；真实中文、字体变化、复杂 Markdown／图片可能具有不同排版。现有内容块锚点在窗口宽度主动变化或同一超长段落内部重排时，仍无法保证每个字符的位置不变；本轮消除了分页分组引发的横向重排，不声称覆盖所有动态布局变化。

当前证据不支持替换虚拟列表或改造分页 API。优先在真实平板刷新后复测；如果还有跳动，使用独立诊断脚本记录文字布局、实际 CSS 视口和每次滚动写入，区分新的根因，再决定是否扩展松手后的细粒度阅读锚点。刷新深历史恢复仍使用现有顺序分页，延迟受历史长度影响。
