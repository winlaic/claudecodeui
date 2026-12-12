# 历史分页加载提示改为悬浮状态

工作区：`claudecodeui-codex-adapter`；分支：`refactor/codex-session-adapter`；回退点：`8d3311b`。原工程和后端未修改。

## 证据与设计边界

`ChatMessagesPane` 原先把「正在加载更早的消息」插在 `.chat-content-width` 的消息列表头部。浏览器暂停历史响应后实测，390px 宽度下提示出现使 `scrollHeight` 从 3832px 增加到 3888px，正文高度从 3768px 增加到 3824px，即新增 56px。新断言在修改前失败，日志为 `tmp/history-status-baseline.log`。

这证明提示会改变布局；它不能单独证明真实 Android 设备上的所有跳动都由提示引起。此前消息分组宽度、懒挂载和阅读锚点的修复继续保留。

本次只调整展示层：消息视口具有一个稳定的 flex 外层，实际滚动容器及其 ref、事件、滚动控制器保持原样。加载提示作为滚动容器的兄弟元素绝对定位，独立于正文的流和滚动内容尺寸。分页请求、缓存、锁、Streaming 和阅读恢复逻辑不变。

## 用户可见行为

- 加载时在消息视口顶部、现有工具按钮下方出现圆角半透明提示，包含小型旋转图标、轻阴影与背景模糊，适配深浅色主题。
- 提示固定于视口，正文从其下方滚动；提示不拦截手指、鼠标或滚动操作。
- 加载结束直接移除浮层，不再插入或删除正文占位。现有全文加载操作继续使用自己的反馈。
- 使用礼貌的辅助技术状态通知，尊重系统减少动画设置。没有新增依赖、计时器或滚动补偿机制。

## 代码职责

- `transcript/HistoryLoadingStatus.tsx`：独立的分页状态浮层。
- `transcript/ChatMessagesPane.tsx`：稳定的消息视口外层，移除列表内的加载行，装配浮层。
- `hooks/useChatSessionState.ts`：只更新描述提示可见性的注释，业务逻辑不变。
- `tests/e2e/codexPaginationLoadingAnchor.spec.ts`：验证提示出现时正文和 scrollHeight 不变、浮层位于滚动容器外、具有状态语义且不接收触摸；保留分页提交与提示消失时的逐帧锚点检查。
- `tests/e2e/codexLoadingGeometry.spec.ts`：把放大中文提示字体的测试选择器迁移到浮层，保留尺寸压力测试。

## 验证与限制

修复后，390px 和 1280px 场景下提示增加的 scrollHeight 与正文高度均为 0px。300／600 行 Prompt 在平板竖屏及第二／第三次分页的 12 个场景中，逐帧字形漂移为 0px，无字形丢失。

浏览器检查覆盖 51 个场景：首次定位、会话切换、分页中继续滚动、连续分页、Streaming、动态高度、延迟图片、F5、原生触摸及惯性、放大中文提示与长 Prompt。首轮 50 项通过，1 项延迟图片测试在历史页尚未触发时超时，未到漂移断言；单独重跑通过，图片加载前后锚点漂移 0px。日志：`tmp/history-status-browser-verified.log`、`tmp/history-status-image-recheck.log`。

`typecheck`、`lint -- --threads=2`、`build:client` 已通过，保留既有 lint 和构建警告。最初并行检查遇到进程停顿和 lint allocator 异常，随后重新执行验证；该轮中断不计为通过。

前端全量测试以 `npm run test:client -- --maxWorkers=2` 执行，201 个文件、1461 项全部通过；日志：`tmp/history-status-client-verified.log`。

3001 首页返回 200，与新 `dist/index.html` 完全一致；刷新即可，无需重启后端。测试使用 Chromium 原生触控输入及本地历史 fixture，尚未直接操作用户的真实 Android Chrome 设备。
