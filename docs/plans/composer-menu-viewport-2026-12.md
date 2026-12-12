# 输入栏菜单的可见视口边界

修改前回退点：`59b5ee3`。改动位于 `claudecodeui-codex-adapter` 的
`refactor/codex-session-adapter` 分支。

## 根因与证据

`useComposerMenuAnchor` 原先将菜单右边缘对齐触发按钮，并按按钮左侧空间限制
宽度，但强制保留至少 200px。菜单外壳另有 192px 最小宽度。当手机模型按钮
靠近左边缘时，两项约束无法同时满足，菜单向屏幕左侧溢出。

Chromium 触控模拟在六组尺寸下均复现：320px 屏幕菜单左边界为 −94.359px，
360px 为 −54.359px，390px 为 −24.359px。原有可见性断言不能检测部分越界。
文字证据见 `tmp/composer-menu-bounds-before.log`。

## 模块边界与修复

- `useComposerMenuAnchor.ts`：继续统一负责输入栏菜单定位。根据
  `visualViewport` 的大小及偏移计算边界，在完整可见视口中分配宽度，测量菜单
  实际宽度后限制水平位置；垂直高度也受可见区域约束。React 布局 Effect 在
  绘制前校正位置，ResizeObserver 处理异步尺寸变化。相同定位结果复用原状态，
  防止测量与渲染形成循环。
- `ComposerMenuPrimitives.tsx`：菜单使用独立于锚点的固有宽度，最大宽度来自
  Hook；最小宽度也不能超过该上限。保留原有表面样式与内部滚动。
- `composerMenuAnchor.test.tsx`：覆盖左边界、自然右对齐、窄视口、可见视口
  变化、内容增宽与反馈循环、模拟键盘缩小可见高度。
- `codexComposerPagination.spec.ts`：补充菜单四边断言，并覆盖展开模型列表与
  菜单打开时改变屏幕宽度。

无需为手机模型菜单单独添加定位规则，也不改变模型目录或选择逻辑。

## 浏览器验证

320/360/390px 宽度 × 900/520px 高度的六组场景中，打开、展开模型列表和
改变宽度后，菜单四边均在可见屏幕内，左边界为 8px。320px 屏幕菜单宽度
自动缩为 304px；360/390px 时为 320px。原有手机工具栏仍不超过两行。

9 项输入栏／分页浏览器测试及 2 项原生控件／后台任务浏览器测试通过。
文字证据见 `tmp/composer-menu-bounds-verified.log`、
`tmp/composer-menu-consumers.log`。

这里使用 Chromium 移动端及触控模拟；可见视口偏移和键盘高度变化通过单测
验证，未在真实 Android 设备上直接打开软键盘。

完整前端测试：203 文件、1479 项通过。类型检查、前端编译以及限制为两个
线程的 lint 均以退出码 0 完成；修改文件没有 lint 诊断。默认线程数的 lint
曾在工具内部 allocator 中崩溃，重试保留全部规则和检查范围。

当前 3001 服务返回 HTTP 200，HTML 与最新 `dist/index.html` 完全一致。
刷新当前新版页面即可使用，无需重启后端。
