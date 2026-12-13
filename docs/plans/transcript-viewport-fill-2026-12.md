# 首次进入对话时自动补齐短页面

## 问题与复现

Android 平板刷新后首次进入对话，有更早历史但当前内容不足一屏，必须手动向上滑动才继续分页。

修改前的 Chromium 触控模拟（768×1024）记录：

```json
{
  "reads": [0],
  "scrollTop": 0,
  "scrollHeight": 752,
  "clientHeight": 752,
  "contentHeight": 87,
  "distanceFromBottom": 0,
  "messageCount": 1
}
```

等待后仍只有首批请求，要求自动补页的浏览器断言失败。证据见工作区 `tmp/viewport-fill-before.log`。

## 原因与职责

`useSessionHistoryLoader` 请求首批消息，`useSessionStore` 管理缓存、cursor 和串行历史请求，`useChatSessionState` 管理分页触发和请求锁。`ChatMessagesPane` 渲染消息，`TranscriptScrollBoundary` 将 React 提交交给唯一的 `transcriptScrollController`，负责阅读位置与底部跟随。

原来的分页入口只有原生 scroll 事件和明确的向上手势。短页面没有可滚动范围，首批定位不会产生有效 scroll 事件；`handleScroll` 还会排除位于底部的布局滚动，防止首屏定位被误认为历史导航。这个保护没有覆盖“内容不足一屏但还有历史”的自动补页需求。

浏览器的 `scrollHeight` 至少等于 `clientHeight`，所以不能用 `scrollHeight < clientHeight` 判断内容不足一屏。

## 修改

- 新增模块内的 `useTranscriptViewportFill`，只测量可滚动范围并通知已有加载器。首次 DOM 提交后检查；ResizeObserver 监听容器及直接内容子节点，处理可见高度、宽度和异步内容尺寸变化。
- 当消息区域没有可滚动范围、首批加载已完成、还有历史且没有分页请求进行时，加载一页。新历史提交后重新检查，直到可以滚动或历史耗尽。
- 同一会话、首条消息身份、消息数量和视口尺寸只发起一次自动尝试，避免重复布局通知、无进展响应或请求失败导致自动重试循环。
- 复用 `loadOlderMessages` 的缓存、串行请求锁和会话范围校验。用明确的加载原因区分自动填充与用户阅读：自动填充保留现有跟随策略，用户历史导航继续保留阅读锚点。
- 搜索和持久化位置恢复继续使用原来的历史加载流程。没有新增滚动位置写入、定时器、UI 或依赖。

已有首屏测试曾把页面调整为完全不可滚动却要求“不请求历史”。现将该保护测试调整为仍有 48px 可滚动范围、尾部位于 100px 顶部阈值内，验证首屏定位不会误触发普通分页；完全不可滚动的情况由新测试覆盖自动填充。

## 验证范围

- Hook 测试：立即补页、可滚动页面不补页、逐页提交、无进展响应、布局通知去重、尺寸变化、加载/禁用/隐藏状态、会话隔离。
- 会话状态测试：短首屏无需手势即可请求，而且不切换为历史阅读状态；清理测试间的 sessionStorage，避免持久化阅读状态污染。
- 浏览器测试：768×1024、820×1180、1024×1366，首次进入及刷新；还有更多历史时在可滚动后停止；真正很短的历史耗尽后停止；增大视口恢复补页。
- 原有浏览器回归：会话切换、延迟旧请求、分页期间继续滚动、释放触控后的惯性分页及超长 prompt 锚定。

这些浏览器验证使用真实 Chromium 布局与触控模拟，未直接操作物理 Android 设备。服务提供最新前端编译产物后，用户刷新新版页面即可使用。

实际结果：204 个前端测试文件、1487 项测试通过；最终会话/首屏浏览器回归 11 项通过，另有 4 项惯性分页回归通过，锚点偏移为 0。`typecheck`、`lint -- --threads=2`、`build:client` 和 `git diff --check` 通过。3001 服务 HTTP 200，其 HTML 与最新 `dist/index.html` 完全一致。

日志位于工作区 `tmp/viewport-fill-client-regression.log`、`tmp/viewport-fill-browser-verified.log`、`tmp/viewport-fill-browser-after.log`、`tmp/viewport-fill-typecheck-verified.log`、`tmp/viewport-fill-lint.log` 和 `tmp/viewport-fill-build.log`。早期浏览器运行中只有旧的“零滚动范围也不补页”断言失败，调整上述保护测试后最终运行全部通过。
