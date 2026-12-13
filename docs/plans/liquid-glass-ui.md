# CloudCLI 第一版液态玻璃视觉

## 隔离与基线

- 工作目录：`/star-home/yelingxuan/code/claudecodeui-liquid-glass`
- 分支：`feat/liquid-glass-ui`
- 修改前回退点：`7703384`
- 用户明确选用 rdev，并要求在新的 worktree 做第一版，重点保证美观。

现有工作目录、node_modules、编译产物和 3001 服务均不修改。新目录安装独立依赖；按 rdev 1.1.1 的 peer 要求将 React / React DOM 和类型更新到 19。

## 设计

冷白和淡蓝的分层背景，少量紫色与青色光晕，透明玻璃、细光边和柔和投影。深色主题使用蓝灰玻璃。消息正文与代码区保持稳定、清晰的阅读表面；发送蓝色、停止红色的语义沿用。

三个职责边界：

1. `liquidGlass.css` 集中管理玻璃材质和主题 token。
2. `LiquidGlassAccent` 隔离 rdev 的光学绘制，只提供固定尺寸的装饰层，不处理点击、键盘或拖拽。
3. 业务模块只给原有容器接入材质类，并在固定尺寸的导航/操作控件中加入装饰层。菜单定位、输入、原生按钮语义及滚动控制继续由原模块负责。

rdev 只在挂载和 window resize 时测量尺寸，且强制使用居中位移；装饰层因此使用显式尺寸和标准绝对居中，适配库的公开 API。动态高度的菜单、对话框和输入框使用共享玻璃材质，不通过重新挂载或修改第三方内部 DOM 规避尺寸问题。

## 第一版范围

- 整体背景与主工作区玻璃框架。
- 侧栏、顶栏、标签、快速设置抽屉。
- 输入框、模型等菜单及通用对话框。
- rdev 折射用于移动菜单按钮、侧栏固定尺寸操作及快速设置拖动按钮。
- 独立预览入口提供此 worktree 的前端，通过现有后端 API 使用真实项目；自动测试继续使用隔离 fixture。

## 验收

先验证 React 19 类型和必要的兼容调整，再验证共享装饰层的原生按钮事件、键盘焦点和可访问性。浏览器覆盖浅/深色、手机/平板/桌面、菜单边界、快速设置触摸拖拽及键盘可见区域、发送与分页滚动。完整前端测试、typecheck、lint 和 build 均需执行。

浏览器截图仅作为供用户审阅的视觉产物；实现决策使用源码、DOM 几何、计算样式和实际事件结果。

## 实现与兼容性

- `liquid-glass-react` 固定为 1.1.1，遵循其 React 19 peer 依赖，不使用强制安装或忽略 peer 的参数。
- React 19 类型适配仅包含 DOM ref 的可空类型、显式初始化 `useRef` 和 `ReactElement` 命名空间调整，不改历史分页和滚动算法。
- 认证测试原先把合法的 `/api/auth/refresh` 也当成重复初始化。现在直接断言 `/api/auth/status` 和 `/api/auth/user` 均只请求一次，并保留工作区挂载和 loading 次数检查；认证实现不变。
- 浏览器命中测试发现快速设置展开时，原来的 z=50 按钮被 z=9998 遮罩挡住。按钮层级调整至工作区内 z=10000，确认 `elementFromPoint` 命中按钮，支持再次点击关闭及触摸拖动。
- `appPath` 集中处理已有 router basename 下的 HTTP、WebSocket、logo 和插件资源路径；根路径部署保持原行为。

## 独立预览

预览运行新 worktree 的 `dist`，由 Vite HTTP/WebSocket 代理复用原有 3001 后端。代码、依赖、构建和前端服务独立；手动使用预览时，项目、会话及其修改仍来自原后端数据。原 CloudCLI 服务不重启、不替换。

```powershell
pwsh -File scripts/preview-liquid-glass.ps1 `
  -Port 8813 -BackendPort 3001 `
  -BasePath /k2-train-0-8813 `
  -PublicHost 3076921-d-20261023161433-nioi7-jupyter.ak-cloudml-prod-cloudml.mioffice.cn
```

已有当前构建时可以增加 `-SkipBuild`。脚本退出时恢复调用者环境和目录。

入口：<https://3076921-d-20261023161433-nioi7-jupyter.ak-cloudml-prod-cloudml.mioffice.cn/k2-train-0-8813/>

HTML 显式限定资源前缀并注入已有 router basename，不使用 `<base>`，保证 rdev 的 SVG 片段引用仍指向当前文档；预览不注册 service worker，避免影响同域旧服务。`PublicHost` 通过 Vite 的公开 allowedHosts 配置支持映射域名。

隔离回显测试曾复现带前缀的 WebSocket 握手超时：Upgrade 绕过 HTTP 中间件，原来的前缀处理没有生效。最终由 Vite proxy 同时匹配并 rewrite 带前缀与网关已剥离前缀的 HTTP/WebSocket 请求；静态资源前缀由 HTML 中间件处理。

## 实际验证结果

- 完整前端：206 个文件、1495 项测试通过。
- `npm run typecheck`、`npm run lint`、`npm run build:client -- --base=./` 通过；lint 和构建保留原有警告。
- 浏览器：手机 360、平板 820、桌面 1440 宽度 × 浅/深色共 6 项，加快速设置键盘和触摸交互 10 项，合计 16 项通过。
- 会话切换、分页、长 prompt 惯性滚动及发送/插话后跟随：13 项通过；分页锚点偏移为 0 CSS px。
- 预览脚本：3 项 Node 测试通过，覆盖资源路径、service worker 隔离，以及两种路径入口的 HTTP 与 `/ws`、`/shell` WebSocket 回显。
- 编译产物首次打开：logo 加载成功，11 个同源请求前缀正确，无 pageerror 或 requestfailed；检查仅使用 GET，不登录或写入原后端。
- 外部映射入口和原 3001 服务均返回 HTTP 200。
- `git diff --check` 通过。

测试日志和 6 张审阅截图在此 worktree 的 `tmp/liquid-glass-*` 下，不纳入提交。

浏览器验证使用 Chromium 与触摸/视口模拟，没有直接验证实体 Android Chrome 的 GPU 绘制性能。第一版刻意限制折射层数量；如真实设备负载偏高，应先测量滤镜和 backdrop 的实际开销，再调整材质参数。无需更换消息列表或引入新的滚动依赖。

## 用户审阅后的输入区调整

上一版输入框复用了浮层的强背景，视觉变化偏小。平板浅色主题的实际计算样式为 `rgba(255,255,255,0.92)` 和 `blur(4px)`；新的透明度断言先在这个版本失败，确认问题出在输入框材质本身，textarea 和按钮行均没有不透明底色。

输入区改用独立的 `--glass-input` token：浅色 42%、深色 50% 不透明度，24px 背景模糊。底层输入区域放置淡蓝和紫色光晕，表面增加细光边与轻微反光；不使用整个表面的 `opacity`，保持文字、图标与按钮清晰。圆角由 `PromptInput` 管理，保留活动指示器连接时的顶部圆角规则。

仍不改动输入、发送、分页或键盘逻辑。浏览器断言同时覆盖输入框透明度、背景模糊、文字层不透明度，以及 textarea 和按钮行的透明背景；系统要求降低透明度时，输入框恢复实色表面。

本轮完整前端 1495 项、类型检查、lint 和构建通过。16 项浏览器检查首轮 12 项通过，4 项在页面等待、page 初始化或输入框尚未加载的阶段失败；不放宽断言，只重跑这 4 项，全部通过。手机、平板、桌面的实际样式均确认浅色 0.42 / 深色 0.5 的背景 alpha 和 24px 背景模糊。新编译产物预览与外部映射入口也验证通过。
