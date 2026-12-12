# 松手后惯性滚动的字符锚点交接

工作区：`claudecodeui-codex-adapter`；分支：`refactor/codex-session-adapter`；修改前回退点：`6833a92`。原工程、后端和依赖未修改。

## 现有链路与本轮证据

`useTranscriptScrollGestures` 将真实触摸生命周期交给 `transcriptScrollController`，`useChatSessionState` 在原生 scroll/向上手势时发起分页。缓存更新经 `TranscriptScrollBoundary` 的提交前快照和 layout 生命周期恢复阅读位置，ResizeObserver 处理随后发生的动态尺寸变化。控制器继续是唯一修改消息视口 scrollTop 的模块。

悬浮加载提示已经不占据正文高度。用户新增线索是手指持续按住时稳定，松手后的惯性分页仍然跳动。本轮发现此前的惯性测试都等待滚动停止后才释放历史响应，没有验证仍在惯性阶段的提交。

旧控制器只在活跃触摸点存在时捕获字符。`touchInput(end)` 清除触摸点，下一次 `recordScroll` 则调用 `capture`，把还在视口内的字符退化成消息或段落起点。

文字证据：

- 新增单元回归在旧代码下失败：同一字符的 `textOffset` 在触摸结束后的原生滚动中从 5 变成 undefined。原有 18 项控制器测试仍通过。日志：`tmp/inertia-release-unit-baseline-final.log`。
- 新的原生 CDP 触控测试采用立即返回的历史响应，没有等待惯性结束。390×900、768×1024 两组旧代码均记录 `released: true`、`ended: false`，分页请求时已无 textOffset，两个新断言均失败。日志：`tmp/inertia-live-commit-baseline.log`。
- 修复后相同输入仍满足释放后、scrollend 前的请求和 DOM 提交，保留同一字符，程序补偿后的字形漂移为 0px。

这些证据确认了应用的锚点交接缺陷，不等于直接复现用户 Android 设备的合成器绘制。早期字体压力测试及未产生离手后运动的触控准备试验没有作为真实惯性验收，相关试验文件已从产品测试目录撤除。

## 修复模型与职责

真实 touchend 仍结束手指所有权。只要原字符完整或部分可见，原生滚动就按实际 scrollTop 差值携带该字符身份和视口偏移，不重新选择段落起点。字符滚出视口或节点失去内容后，再从当前可见内容选择新的阅读字符；无法解析文本时保留原有消息/块回退。

没有活跃手指的历史阅读也使用可见字符。选择点来自可见内容块与视口的交集、当前行高；不使用设备名单、延时、假的触摸状态或惯性计时器。底部跟随无需额外字符测量。分页、Streaming、懒挂载及现有提交/ResizeObserver 补偿框架保持原样。

- `utils/transcriptScrollController.ts`：可见字符的捕获、跨松手/原生滚动的身份保留及失效后重新选择；复用消息身份解析。
- `utils/transcriptTextAnchor.ts`、`shared/types.ts`：更新字符锚点的使用说明，接口和持久化结构未改变。
- `tests/transcriptScrollController.test.tsx`：松手、原生运动、块内增高、部分可见和离开视口的回归。
- `tests/e2e/codexInertialCommit.spec.ts`：真正发生在释放后而 scrollend 前的历史提交；检查请求顺序与程序补偿的同一字符坐标。

## 验证范围

聚焦控制器、文本锚点、滚动所有权与手势测试共 30 项通过。类型检查、限制线程数的 lint 及前端构建已通过，保留仓库既有警告。

浏览器回归 53 项全部通过，包含新惯性提交、原惯性到顶、300／600 行 Prompt、连续分页、动态尺寸、延迟图片、Streaming、会话切换、F5 和放大中文提示。全量前端测试 201 个文件、1462 项全部通过。日志分别为 `tmp/inertia-reader-browser-final.log`、`tmp/inertia-reader-client-final.log`。

真实会话另使用此前保存的 620 条实际 normalized 消息和分页响应，在 768×1024 回放 31 页。30 次历史 prepend 均满足 2px 标准，最大字形漂移 0.53125px，无字形丢失；长 Prompt 附近第 29／30／31 页分别为 0.453125／0／0.03125px。没有向真实会话发送消息，也没有执行历史操作。日志为 `tmp/inertia-real-history-final.log`，测量为 `tmp/inertia-real-conversation-result-768x1024.json`。

3001 返回的首页与当前构建产物完全一致，刷新即可使用，无需重启后端。

所有浏览器测试运行于服务器 Chromium，尚未直接连接用户的 Android Chrome。原生滚动期间 JS 几何与 Android 合成器绘制的设备差异仍是验证边界；本轮不能据此保证真机上所有跳动都已消失。
