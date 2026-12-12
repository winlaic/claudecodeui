# 惯性滚动到顶后的分页跳动修复

工作目录：`claudecodeui-codex-adapter`；分支：`refactor/codex-session-adapter`；修改前回退点：`293b880`。用户设备为 Android Chrome。沿用现有 worktree，原工程和后端源码未修改。

## 架构与调用链

消息缓存、分页、Streaming 和懒加载的完整链路见 [滚动审计](transcript-scroll-audit-2026-12.md)，持续按住触摸的字符锚点见 [上一轮报告](transcript-touch-scroll-2026-12.md)。

本轮仍由 `transcriptScrollController` 独占消息容器 scrollTop 写入。原生 scroll → `useChatSessionState.handleScroll` → `loadOlderMessages` / `preserveReading` → 会话缓存请求和 prepend → `TranscriptScrollBoundary` 的提交前快照及 layout 恢复。ResizeObserver 处理后续动态尺寸变化。顶部提示属于展示组件，其出现和消失不应额外改变消息流高度。

## 两个已复现的问题

### 锚点保留了无法达到的旧位置

旧 `transcriptScrollController.restore`（103 行）找到节点后只返回成功，`writeTop` 虽然记录浏览器实际 scrollTop，却没有修正阅读锚点 offset。`reconcile`（130 行）继续保留原快照。

Chromium 原生触摸先以正的 scrollTop 松手，惯性继续运动并在顶部产生 scrollend。此时「加载全部」提示仍在消息流内。提示过期后，原内容的 offset 从 148px 变为 108px，补偿请求 scrollTop=-40，被浏览器钳制为 0；锚点却仍为 148px。历史页返回后有足够滚动范围，控制器再次恢复 148px，造成 40px 回弹。

`tmp/fling-boundary-baseline.log` 中四组真实原生输入的结果：

| 历史内容 | 返回时提示状态 | 原生已停在顶部 | 加载完成后漂移 |
| --- | --- | --- | --- |
| 旧页含超长 prompt | 仍显示 | 是 | 0px |
| 旧页含超长 prompt | 已过期 | 是 | 40px |
| 当前首条含超长 prompt | 仍显示 | 是 | 0px |
| 当前首条含超长 prompt | 已过期 | 是 | 40px |

更早一组惯性自然停在 2px / 15px，再由提示移除使其到达 0 的测试，分别回弹 38px / 25px，见 `tmp/fling-top-baseline.log`。改用真正原生停在 0 的手势后，稳定复现上述 40px。

单元测试也确认了相同模型错误：顶部受限后实际 offset=160，旧状态仍为 185；底部受限后实际 offset=0，旧状态仍为 -50，见 `tmp/fling-bounds-unit-baseline.log`。

### 浮动提示自身占据消息空间

`LoadAllMessagesOverlay` 虽然使用 sticky，但原来仍是 `.chat-content-width` 的普通子节点，按钮及 sibling 间距合计占据 40px。到顶后移除它，要保持原内容只能请求负的 scrollTop，因此提示消失自身也会造成一次位移。

只修正锚点后，历史页返回的漂移已为 0，但提示消失仍从 148px 移至 108px。额外回归直接记录并断言这一瞬间，两个场景均失败 40px，见 `tmp/fling-affordance-baseline.log`。因此最终同时修复展示层的高度职责和控制器的边界状态。

## 最终方案

- `restore` 返回实际达到的阅读偏移；计算为 `achievedOffset = requestedOffset + requestedScrollTop - actualScrollTop`。`reconcile` 保留同一消息/字符身份，并更新该偏移，使之后的历史页或尺寸变化不会重放一个不可达到的位置。上下边界和刷新恢复共享此规则；缺失节点用 null 表示，0px 是有效位置。
- 将现有「加载全部」提示移入已存在的顶部 sticky 按钮区，与 32px 导出按钮共享行高。出现、过期、加载中和完成状态都不再向消息列表插入额外空间。长文案在窄屏内截断，避免新增换行高度。
- 持续按住触点、字符锚点、条件尾随和原有分页锁保持现有职责。没有新增滚动写入者、生产定时器、触摸拦截、依赖或后端接口。

## 文件职责

| 文件 | 修改 |
| --- | --- |
| `utils/transcriptScrollController.ts` | 补偿后记录实际偏移，正确处理 0 和缺失节点 |
| `transcript/ChatMessagesPane.tsx` | 提示移入顶部已有按钮区 |
| `transcript/LoadAllMessagesOverlay.tsx` | 由顶部容器负责 sticky 布局，提示内容在窄屏内保持单行 |
| `tests/transcriptScrollController.test.tsx` | 顶部、底部受限后扩大范围的两项回归 |
| `tests/e2e/codexFlingPagination.spec.ts` | 原生松手惯性、顶部 scrollend、提示过期及分页的四项回归 |

## 验收方式与结果

浏览器回归从 scrollTop=290 发出真实 CDP 触摸采样，再 touchEnd；先确认松手后继续位移，再确认原生 scrollend 的 scrollTop=0，然后才返回暂停的历史请求。不是在分页期间用脚本设置 scrollTop 来代替惯性。正常与超长 prompt 各覆盖快、慢返回；慢返回同时检查提示移除时的位置。

历史提交前开始逐帧记录 30 帧，并在应用之后注册 ResizeObserver，以包含同一绘制周期的补偿。还验证请求 offset 仅为 [0,20]，40 条消息身份唯一。

最终四组测试中，提示移除前后均保持 108px；分页提交的所有采样漂移均为 0px。完整入口回归还覆盖持续按住、图片/Markdown 尺寸变化、Streaming 阅读和尾随、刷新、会话切换、原地回退、错误条、搜索与发送工具栏。

最终完整检查全部通过：前端 200 个文件、1453 项测试；Chromium 浏览器 37 项；build:client、前后端 typecheck、lint 均退出 0。定向控制器、手势、字符和滚动归属测试 27 项通过。lint 保留仓库已有 warning，没有通过禁用规则掩盖新增问题。后端源码未修改，未运行后端全量测试。

日志位于 worktree 的 `tmp/fling-client-final.log`、`tmp/fling-browser-final.log`、`tmp/fling-build-final.log`、`tmp/fling-typecheck-final.log`、`tmp/fling-lint-final.log`。生产源码没有临时调试日志；记录原生事件和绘制帧的代码仅在浏览器测试中注入。git diff --check 通过。3001 服务首页与最终 dist/index.html 文本一致，刷新当前页面即可使用，无需重启后端。

## 限制与后续

运行环境控制的是 Chromium 原生输入，尚未直接操控用户的 Android 手机。任意业务内容被删除、滚动范围不足或消息身份消失时，精确还原仍受几何和语义限制；本轮确保控制器不会再次恢复未达到的旧位置。真实 iOS / Safari 和所有后台活动组合未逐项实测。

目前无需引入新的虚拟列表或分页接口。后续重点是实际手机验收，以及继续让临时展示元素与消息高度职责分离。
