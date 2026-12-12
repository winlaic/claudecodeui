# 会话设置与手机输入栏

修改前回退点：`6559d50`。改动位于 `claudecodeui-codex-adapter` 的
`refactor/codex-session-adapter` 分支。

## 用户可见的变化

- 自动生成 Codex 标题移到顶层“设置 → 会话 → Codex”。原代码将它直接插入
  `selectedCategory === 'permissions'` 的 Codex 分支；它只读写会话偏好，与权限数据
  无关。新页面沿用既有 `codexAutoTitles` 值与默认行为，使用现有卡片和开关。
- 发送控件两部分共享一个原生按钮变体：停止时均为红色，发送或插话时均为蓝色。
- 小于 `sm` 断点的模型按钮显示“大脑电路”图标，宽度从 80px 压缩为 32px。
  较宽屏幕保留模型文字，标题提示和弹出菜单仍可查看模型信息与设置。

## 模块边界

`SessionSettingsTab` 负责会话页面布局，`CodexAutomaticTitlesSetting` 通过既有
共享偏好存储读写开关。权限面板继续负责原有权限控件。标题文案迁入 settings
命名空间，旧 chat 文案移除。共享设置入口表同时提供命令面板入口和导航校验。

`ComposerSendControls` 决定整组动作配色，`ComposerSendMenu` 接收原生变体。
`ComposerModelMenu` 通过响应式样式压缩触发按钮，保留原有菜单与交互逻辑。

## 复现与验证

修改前，320px 屏幕的发送状态、360px 屏幕的插话状态均复现三行按钮；模型按钮
实测为 80px。修改后，同样场景为两行，模型按钮为 32px，对话区域增加 38px 高度。
320/360/390px 宽度、900/520px 高度下的发送、停止、插话三种状态均不超过两行。
这里使用 Chromium 触控模拟及缩小视口，并未直接打开 Android IME。

桌面和移动端设置测试验证了关闭的开关在新页中保持关闭、开启后写回服务器、
重新打开仍为开启；权限页中不再包含标题设置，并保留三个原有权限选项。
移动端测试最初重复点击已打开侧栏背后的菜单按钮，日志确认后修正了测试流程。

11 项浏览器检查通过，包括两种主题的整组按钮配色、六组手机布局、两组设置
入口及原有短会话分页。文字证据见 `tmp/composer-split-color-before.log`、
`tmp/phone-composer-rows-before.log` 和 `tmp/session-tab-phone-toolbar-browser-final.log`。

完整前端测试：202 文件、1473 项通过；最新类型检查、lint、前端编译均以退出码
0 完成，lint 保留工程既有警告。`git diff --check` 通过。

当前 3001 服务返回 HTTP 200，HTML 与最新 `dist/index.html` 完全一致。
刷新当前新版页面即可使用，无需重启后端。
