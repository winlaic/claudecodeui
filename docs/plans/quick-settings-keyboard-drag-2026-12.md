# 快速设置键盘避让与触摸拖动修复

工作区：`claudecodeui-codex-adapter`；分支：`refactor/codex-session-adapter`；修改前回退点：`bc7dbb4`。原工程未修改。

## 架构与根因

`ProjectWorkspaceShell` 已根据 `--keyboard-height` 缩小工作区；`QuickSettingsPanelView` 渲染按钮、抽屉与遮罩，`useQuickSettingsDrag` 管理拖动、位置存储和结束收尾。

1. 快速设置原先独立使用 `position: fixed`，移动端按钮位置还在 `useMemo` 中从 `window.innerHeight` 换算成像素。键盘缩小工作区后，该按钮仍沿用旧位置，抽屉也未遵循工作区边界。
2. `QuickSettingsHandle` 在进入拖动时把 Chevron SVG 替换为 Grip SVG。触摸起点如果落在 SVG 上，起始节点会被删除，后续触摸事件无法继续冒泡到 document，导致按钮只移动一次，蓝色拖动状态无法结束。从按钮空白边缘开始则正常，解释了用户观察到的间歇性。
3. 原拖动 hook 未处理 `touchcancel`，触摸中断可能留下拖动状态和页面滚动锁。

## 运行证据

在 Chromium 浏览器以实际 DOM 测量及 CDP 原生触控事件复现，未用截图推断：

- 390×900、键盘遮挡 436px 时，工作区高度为 464px。修复前按钮中心仍为 431px，与发送按钮交叠，发送按钮中心的 `elementFromPoint` 命中快速设置按钮；修复后中心为 213px，发送命中正确，无交叠。
- 修复前从图标开始移动 60px：按钮 y 从 194 变为 214，`startTarget: "svg"`、`connected: false`、`moves: 1`。
- 修复前从按钮边缘开始移动 60px：按钮 y 从 194 变为 254，`startTarget: "BUTTON"`、`connected: true`、`moves: 3`。
- 修复后从图标和按钮边缘开始均保持 BUTTON 目标，移动 60px，按钮移动 60px；正常松手与原生 `touchCancel` 后都恢复图标并释放滚动锁。
- 补充的取消触摸单元测试在修改前失败，修改后通过。

## 实现边界与文件职责

- `QuickSettingsHandle.tsx`：使用 absolute 定位，沿用共享 Button 的 SVG `pointer-events: none` 规则，让触摸起点始终是稳定的 button。
- `QuickSettingsPanelView.tsx`：抽屉和遮罩统一采用 absolute 定位，抽屉高度使用工作区的 100%。
- `hooks/useQuickSettingsDrag.ts`：百分比位置及拖动距离统一依照实际 containing block 高度；补齐取消触摸收尾，取消后不吞掉下一次点击。
- `tests/quickSettingsDrag.test.tsx`：容器高度、方向、连续拖动、点击阈值、松手与取消的 6 项单元测试。
- `tests/e2e/quickSettingsKeyboard.spec.ts`：键盘边界、命中、原生触摸、抽屉开闭及真实前端发送 frame 的 10 项浏览器测试。
- `playwright.config.ts`：按模块发现 `tests/e2e/*.spec.ts`，保留原有 chat 测试的运行能力。

没有新增键盘监听器、拖动框架、设备特判或依赖；保持既有位置存储、固定面板和开闭业务逻辑。

## 验证结果与限制

- 浏览器：20 项通过，包含本功能 10 项、composer pagination 2 项、operation errors 8 项。
- 本功能尺寸：390×900、600×960、768×1024、1024×1366，各覆盖 visual viewport 缩小和 layout viewport 缩小；另有 390×900 按钮边缘触摸对照。
- 前端：201 个文件、1461 项测试通过。
- `typecheck`、`lint`、`build:client` 退出码均为 0。lint 保留已有警告，构建保留已有大 chunk 提示。
- `http://127.0.0.1:3001/` 返回 200，文本与当前 `dist/index.html` 完全一致，刷新即可使用，无需重启后端。

键盘行为采用视口模拟，触控采用 Chromium 原生 CDP 输入；尚未直接操作用户的 Android Chrome 设备。发送测试验证真实前端生成的 `chat.send` frame 与输入框清空，不执行无关模型任务。
