# 持续触摸与超长 prompt 的阅读锚点修复

松手后的惯性到顶、提示过期与分页回弹见 [后续惯性滚动报告](transcript-fling-scroll-2026-12.md)。本文保留上一轮的实现和验收记录。

工作目录：`claudecodeui-codex-adapter`；分支：`refactor/codex-session-adapter`；本轮回退点：`890889b`。用户设备为 Android Chrome。原工程和正在运行的后端未修改。

## 架构与范围

完整消息缓存、分页、流式输出、懒加载和提交链路见 [上一轮审计](transcript-scroll-audit-2026-12.md)。本轮保持这一架构：React 提交前快照和 layout 恢复仍由 `TranscriptScrollBoundary` 桥接；`transcriptScrollController` 是消息容器唯一的滚动写入者；ResizeObserver 处理后续尺寸变化。

新增职责边界：`useTranscriptScrollGestures` 只转发触点和手势生命周期；模块私有的 `transcriptTextAnchor` 把触点转成内容块内的 UTF-16 字符偏移，并在 Markdown 文本节点重新划分后重新解析 DOM Range；控制器保存阅读身份并执行补偿。未引入依赖、触摸拦截、生产定时器或额外滚动写入者。

## 根因与文字证据

### 已复现的锚点粒度不足

旧实现仅定位消息或段落起点，没有段内字符位置。在一个含 100 行的超长用户 prompt 中，保持原生触点按下，先 prepend 历史，再改变段内行高：

```json
{"beforeResize":{"top":3185,"rowOffset":177,"textOffset":122,"y":360},
 "afterResize":{"top":3185,"rowOffset":177,"textOffset":100,"y":360}}
```

scrollTop 和消息起点都未变，手指下的文字已经改变。证据在 `tmp/touch-continuous-baseline.log`。这说明只验证 wrapper 的最终坐标不能验收超长 prompt 的阅读稳定性。

纯 prepend、没有二次段内布局变化的基础持续拖动测试在旧模型下可以通过。因此没有声称已在测试环境原样复现用户手机上每一次纯分页跳动。

### 已复现的事件顺序问题

Chromium 原生 pan 的 scroll 可以先于 coalesced touchmove 到达：scrollTop 已变，JS 最后收到的触点还是前一位置。最初逐次使用该触点重新 capture 的实现，会把已抓取的字符重新选成非文字间隙，丢失 textOffset。运行日志 `tmp/touch-pointer-trace.log` 直接记录了 capture 返回空字符锚点。

旧 `preserveReading()` 在分页开始时无条件重新 capture，也会覆盖已抓取的字符。单元测试在 scroll 先到、触点暂不能解析时确认 textOffset 从 5 变为 undefined，见 `tmp/touch-request-anchor.log`。

本轮对应入口：`transcriptScrollController.ts` 的 `recordScroll`（153 行）、`touchInput`（221 行）、`preserveReading`（251 行）；字符解析在 `transcriptTextAnchor.ts` 的 `captureTranscriptTextAnchor`（33 行）和 `readTranscriptAnchorRect`（52 行）。

最后的跟随策略回归还确认：持续手势返回底部时保留旧锚点，会把旧的 isAtBottom=false 一起保留，尽管实时 following 已变为 true。单元日志 `tmp/touch-follow-policy-baseline.log` 记录保存值 false 与预期 true 的差异；保留字符身份时同步最新 following，保证保存和实时策略一致。

## 修复策略

- 初次触摸或首次原生 pan 建立字符锚点；持续 pan 后保留其身份，用浏览器实际 scrollTop 差值更新视觉偏移，不用滞后的 touchmove 坐标反复选文字。
- 分页开始保留已有手势锚点；提交后和 ResizeObserver 中都对同一字符执行差值补偿。
- 手指到达原生滚动边界时，内容不再随手指移动，此时重新选实际触点下的内容。
- 使用 DOM Range 度量实际字符位置，支持段内行高/字体变化，以及 DOM 文本节点重新分割；不可见换行使用前一个可见字形，无法定位时回退内容块或消息几何。
- touch end、cancel、多指手势和会话切换清除瞬态触点。持久化只存字符身份及相对消息视口的偏移，不存触点坐标。
- 沿用既有条件尾随、会话隔离和绘制前补偿；不延迟历史提交，不隐藏列表，不禁止原生滚动。

## 变更文件

| 文件 | 职责 |
| --- | --- |
| `utils/transcriptTextAnchor.ts` | 字符捕获、DOM Range 解析与几何回退 |
| `utils/transcriptScrollController.ts` | 持续手势的身份保持、实际 pan 位移及分页补偿 |
| `hooks/useTranscriptScrollGestures.ts` | 在分页输入之前转发触点，并清理手势生命周期 |
| `transcript/ChatMessagesPane.tsx` | 连接手势和现有控制器 |
| `shared/types.ts` | 可选字符身份、瞬态触点及手势输入协议 |
| `tests/transcriptTextAnchor.test.ts` | DOM 文本节点重建、不可见换行回退 |
| `tests/transcriptScrollController.test.tsx` | scroll/touchmove 顺序及分页开始保持身份 |
| `tests/transcriptScrollGestures.test.tsx` | 转发顺序、结束、取消和多指清理 |
| `tests/e2e/codexTouchPagination.spec.ts` | CDP 原生持续触摸、超长 prompt、二次布局和刷新恢复 |

## 验收与限制

浏览器使用现有 Chromium 的 CDP `Input.dispatchTouchEvent`，390×900、hasTouch/isMobile。手指在分页和后续移动期间始终保持按下；不是派发合成 touch 事件后用脚本设置 scrollTop 来代替拖动。测试分别覆盖长旧 prompt、长当前 prompt，并包含真正由触摸触发分页的路径。提交期间连续移动并逐次采样消息身份、偏移和触点文字；段内行高改变后继续拖动，字符偏移保持 361 或 120 不变。稳定 prepend 的位置误差不超过 2 CSS px。

额外刷新验证暴露了已加载范围限制：保存字符偏移 370px，刷新后仅最新页，该字符的最大可实现偏移为 304px，浏览器将负 scrollTop 钳制为 0。日志 `tmp/touch-refresh-geometry.log` 记录保存状态、字符 rect 和视口 rect。原有恢复仅在目标消息缺失时补读历史，不会为了给已存在的字符增加上方空间而额外加载一页；本轮保留该行为。自动化刷新用同一持续手势反向移动到可恢复范围内，再比较持久化字符相对视口偏移，避免把固定屏幕坐标和消息视口坐标混用。

受控行高变化验证了段内布局问题，不代表真实网页字体、数学/Mermaid 等所有异步内容组合均已实测。纯触摸测试通过也不等于已直接在用户的 Android 手机上验收；当前环境控制的是 Chromium 原生输入。横向重排、内容被编辑删除、段落结构重排、滚动边界钳制仍存在几何/语义限制。

后续若确认刷新时需要精确恢复上述边界位置，可以在现有恢复流程中评估补读一页的范围策略，无需改造后端 API；目前没有必要替换消息列表或增加大型依赖。

## 实际测试结果

- 前端全量：200 文件、1450 项通过；最后新增底部策略回归后，相关 3 文件、20 项定向单元测试全部通过，未重复运行全量。
- Chromium 浏览器回归：33 项通过，其中 3 项为新增的 CDP 原生触摸场景。底部策略的最后一次同步修改后复跑触摸和 Streaming，4 项全部通过。
- build:client、前后端 typecheck、lint 成功；lint 保留已有仓库警告，新增代码未通过禁用规则绕过检查。
- 生产临时 TOUCH_TRACE、touchTrace 和 __touchDebug 已移除。测试日志保留诊断数据；临时日志和浏览器产物位于未跟踪的 worktree tmp/。
- 3001 服务首页与 worktree 的 dist/index.html 文本一致，刷新可使用新前端，无需重启后端。

日志：`tmp/touch-client-verified.log`、`tmp/touch-browser-final.log`、`tmp/touch-unit-final.log`、`tmp/touch-browser-policy-final.log`、`tmp/touch-build-final.log`、`tmp/touch-typecheck-final.log`、`tmp/touch-lint-final.log`。本轮后端源码未修改，未运行后端全量测试。
