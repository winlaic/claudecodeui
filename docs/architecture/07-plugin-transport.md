# 插件的请求地址边界

CloudCLI 可以部署在根路径或 `--prefix` 子路径下。插件不应从站点根路径自行拼接服务地址。

宿主传给 `mount(container, api)` 的传输能力如下：

- `api.rpc(method, path, body?)`：请求插件后台，由宿主处理部署前缀和认证。
- `api.websocketUrl()`：返回插件 WebSocket 代理的完整 `ws:` / `wss:` 地址，包括部署前缀和适用的当前认证令牌。插件在每次连接或重连时调用，不要长期缓存结果。

`websocketUrl` 是新增的可选宿主能力。需要兼容旧宿主的插件可以检测该函数是否存在，沿用自身的旧连接方式作为回退；旧方式的子路径支持取决于插件本身。

CloudCLI 内部的 `authenticatedFetch` 接受逻辑地址，并负责添加一次部署前缀。`api.plugins.asset` 使用这一请求边界；`api.plugins.assetUrl` 和 `api.uploadFilesUrl` 则直接返回公开地址，供浏览器缓存键、链接或 XMLHttpRequest 使用。公开地址不应再次传入 `authenticatedFetch` 添加前缀。

`appPath` 保持逻辑地址的契约：即使前缀也叫 `/api`，逻辑 `/api/plugins/...` 仍应生成 `/api/api/plugins/...`。不要通过字符串前缀检查让它隐式接受两种地址。
