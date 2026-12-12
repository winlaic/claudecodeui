# 输入栏停止入口与动作配色

修改前回退点：`a41e9c0`。工作区：`claudecodeui-codex-adapter`；分支：
`refactor/codex-session-adapter`。

## 原因与证据

`ActivityIndicator` 和 `ComposerSendControls` 原来都能调用同一个
`onAbortSession`。为既有输入栏测试提供真实的运行活动后，日志显示两个停止按钮：
一个属于 `chat-activity-tab`，另一个是主发送控件，唯一停止入口的查询失败。

主停止按钮原来沿用 `default` 蓝色样式。新增断言确认实际 DOM 具有 `bg-primary`，
而非危险操作的 `bg-destructive`。

深色主题的蓝色主色保持不变，但 `--primary-foreground` 在旧主题调整中被设为
`0 0% 8%`。浏览器执行“点击插话、输入清空、按钮变为停止”后，文字和图标的
计算颜色都是 `rgb(20, 20, 20)`，与该变量一致。桌面浏览器重新聚焦输入框时
仍为近黑色，没有复现用户 Android 键盘弹起后视觉上恢复白色的行为。

本地文字证据：`tmp/composer-duplicate-stop-before.log`、
`tmp/composer-stop-color-before.log`、`tmp/composer-action-colors-before.log`。

## 模块边界与修改

- `ActivityIndicator` 只展示状态和耗时，删除停止按钮及 `onAbort` 参数。
- `ChatComposer` 继续把中止回调交给发送控件。
- `ComposerSendControls` 的空输入停止使用原生 `destructive` 样式；发送、插话
  保留 `default` 样式。组合容器负责布局与阴影，主按钮负责自己的背景颜色。
- `PromptInputSubmit` 透传共享 `Button` 的原生属性和变体，类型从该组件推导。
- `src/index.css` 将深色主题的主色前景修正为与浅色主题相同的浅色，统一所有
  使用这组语义颜色的按钮、文字和图标。
- 既有测试补充运行活动、检查唯一停止入口，并验证停止、插话的不同样式。
- 浏览器测试通过真实前端的 send、steer、abort 帧运行交互，覆盖浅色与深色主题，
  1280/768/390px 的控件布局，以及聚焦输入栏、缩小视口后的颜色。

颜色测试逐帧检查文字和图标，所有 RGB 通道均需达到 230，检查主停止背景为红色、
插话背景为蓝色。帧采样用于观测渲染，不参与产品的滚动或绘制逻辑。

修复后，浅色主题停止文字和图标为 `rgb(248, 250, 252)`，深色主题为
`rgb(239, 238, 236)`；两种主题的采样中最小前景通道分别为 248 和 236，
近黑色前景帧为 0。计算样式结果保存在 `tmp/composer-action-colors-after.log`。

## 验证与使用

针对性测试：5 文件、55 项通过。浏览器检查：3 项通过，包括两种主题的颜色
和交互，以及原有短会话的连续分页检查。

全量前端测试：202 文件、1472 项通过。`typecheck`、`lint` 和 `build:client`
均以退出码 0 完成；lint 保留工程既有警告。`git diff --check` 通过。

当前 3001 服务返回 HTTP 200，HTML 与最新 `dist/index.html` 完全一致。
刷新当前新版页面即可使用已完成的改动，无需重启后端。

Android 原生 IME 及其合成器绘制仍需设备复测；桌面浏览器通过焦点变化和视口
收缩验证应用侧行为，未声称直接在用户设备上验证键盘。

用户随后确认异常发生在浅色主题，且没有开启 Chrome 强制网页深色。因此上述
深色主题颜色修正是独立问题，不作为浅色 Android 异常的根因结论。桌面浅色
路径的文字与图标保持浅色，尚未复现该异常；按用户要求暂缓继续排查。
