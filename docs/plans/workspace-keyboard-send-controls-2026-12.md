# 键盘手势边界与分段发送按钮

修改前回退点：`53baac0`。工作区为 `claudecodeui-codex-adapter`，分支为
`refactor/codex-session-adapter`。

## 键盘打开时的整页上推

工作区由 `ProjectWorkspaceShell` 根据可见视口高度避让键盘；侧栏底部操作区
并不是滚动容器。触控手势原来可以在较大的布局视口内平移可见视口。

修改前的原生 Chromium 触控对照中，768×1024 的布局视口对应 666px 的可见高度。
从报告问题、加入社区、设置分别开始滑动，三次均测得：

```text
scrollY = 0
document.scrollingElement.scrollTop = 0
visualViewport.offsetTop = 357.71484375
布局高度 - 可见高度 = 358
```

这一结果解释了用户观察到的有限上推距离：可见视口有有限的移动范围。它不等于侧栏列表
滚动，也不是文档 scrollTop 变化。

修复将手势责任放在布局边界：根工作区非滚动区域使用 `touch-action: none`；
消息滚动容器显式允许纵向平移并限制纵向 overscroll。已有侧栏列表保留原生
滚动。移动抽屉及遮罩改为在工作区内绝对定位，跟随键盘避让后的边界。

修复后，三组尺寸的两种视口收缩方式下，三个按钮的视口偏移均为 0；内部
侧栏和消息列表的原生手势仍能使 scrollTop 从 200 增至 303，外层偏移为 0。

测试使用真实 Chromium 触控与原生视口平移。桌面 CDP 无法打开 Android IME，
所以可见视口模式以原生 page scale 制造相同高度差，布局视口模式缩小窗口。
仅测试初始 HTML 放开缩放约束；产品 viewport meta 未改。这不等于已在用户
Android 设备上直接验证键盘行为。

## 发送控件的模块边界

`ComposerSendControls` 负责主按钮与右侧选项按钮的布局、状态显示和点击分派；
`ComposerSendMenu` 保留现有菜单选项；`ChatComposer` 提供会话状态和原有提交回调。

主按钮最小宽度为 80px，高度保持 32px，并显示图标及文字。空闲时只有发送按钮；
会话运行时右侧出现独立选项按钮。支持插话的普通输入直接使用原有提交路径插话，
菜单仍可选择排队等操作。运行中输入为空保留一键停止，录音与转写沿用原有行为。

## 回归中发现的滚动范围问题

加宽按钮使工具栏在异步加载期间临时换行。运行日志显示消息视口高度经历
`504 → 468 → 504px`；内容高度保持 5196px，浏览器将 scrollTop 从 4728
限位至 4692。原控制器的 `recordScroll` 仅把内容变短造成的限位识别为布局变化，因而错误退出
底部跟随；之后增加 320px 内容时停在原位。

新增单测复现同一问题：预期跟随到 2220，实际停在 1900。控制器现改为判断
上一位置是否超出新滚动范围、当前是否被限位到新底部，同时覆盖内容缩小和
视口扩大。保留既有历史阅读策略，显式向上输入仍然退出底部跟随。

## 文件职责

- `ProjectWorkspaceShell.tsx`：非滚动区域的手势边界。
- `ProjectSidebarRegion.tsx`：移动抽屉跟随工作区边界。
- `useVisualViewportKeyboardOffset.ts`：更新适用范围的注释。
- `ChatMessagesPane.tsx`：原生纵向滚动与 overscroll 边界。
- `ComposerSendControls.tsx`、`ChatComposer.tsx`、`ComposerSendMenu.tsx`：分段发送控件。
- `transcriptScrollController.ts`：识别滚动范围缩小造成的浏览器限位。
- 所属模块测试：键盘手势、分段发送、滚动限位及既有触控分页回归。
- `docs/architecture/05-scrolling.md`：记录手势边界与限位策略。

发送浏览器用例通过 WebSocket 模拟运行状态，验证真实客户端发出的 send、steer、
abort 帧，避免无关假模型任务留下待回答问题并污染后续几何测试。顶端尚未开始
原生平移的触控用例验证手指下字符身份；已经开始平移的用例继续验证 ≤2px
位置偏差，避免把浏览器手势识别阈值误当作内容位移。

## 验证与使用

| 检查 | 实际结果 |
| --- | --- |
| 滚动限位与发送控件的针对性单测 | 29 项通过；新增限位测试修改前失败、修改后通过。 |
| `npm run test:client` | 202 文件、1472 项全部通过。 |
| 完整浏览器回归 | 11 个 spec、77 项全部通过，包括三组键盘尺寸、内部原生滚动、分段发送、快速设置、惯性与按住分页、长提示词、动态高度、流式输出、F5 和会话切换。 |
| `npm run typecheck` | 退出码 0。 |
| `npm run lint -- --threads=2` | 退出码 0；保留工程既有警告。 |
| `npm run build:client` | 退出码 0。 |
| `git diff --check` | 通过。 |
| 当前 3001 服务 | HTTP 200，返回的 HTML 与最新 `dist/index.html` 完全一致。 |

机器阶段性高负载使一次浏览器验证在服务启动的 120 秒期限内超时，尚未进入
测试断言。最终运行使用 `tmp/` 中的临时配置，将服务启动等待放宽至 600 秒；
功能断言、单项测试期限和产品逻辑保持原值。该配置和全部临时调试日志未入库。

本地文字证据保存在 `tmp/workspace-keyboard-foot-target-baseline.log`、
`tmp/workspace-send-delayed-trace.log`、`tmp/workspace-viewport-clamp-before.log`、
`tmp/workspace-viewport-clamp-after.log`、`tmp/workspace-send-client-verified-final.log`
及 `tmp/workspace-send-browser-final.log`。

前端已经编译，刷新当前新版页面即可使用，无需重启后端。真实 Android IME 的
系统行为和合成器绘制仍需用户设备复测。当前证据支持现有列表与控制器的修复，
不需要引入新虚拟列表依赖或修改分页 API。
