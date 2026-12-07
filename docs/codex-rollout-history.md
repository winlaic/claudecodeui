# Codex 回退历史加载修复

部分 Codex 会话在 CLI 中可以恢复，CloudCLI 却显示空历史。实际复现会话由 Codex 0.170.0 生成，索引指向同一线程的回退 rollout 文件；用当前 0.172.0 原生 app-server 读取时可得到 15 个回合、407 个原生条目。

原因是将 `history_base.thread_id` 误当作稳定会话 ID。官方协议中该字段实际上是物理 rollout 文件 ID：普通文件用线程 ID，回退文件在文件名中追加独立 ID，但 `session_meta.id` 仍保持线程 ID。以线程 ID 查询 CloudCLI 的索引会取回当前回退文件，造成历史源链循环，并触发 `CODEX_HISTORY_SOURCE_INVALID`。

修复将物理文件定位和快照展开提取到 `codex-rollout-storage.ts`，会话 Provider 继续负责消息转换。索引路径只有在物理 ID 匹配时才能用于源文件；否则先查同目录，再查活动和归档存储。快照按记录的字节边界读取，支持同线程回退、连续回退和对回退历史的分叉。循环、缺失文件和非法边界仍会明确失败。

实际会话修复后可读取 240 条可显示记录。原始会话文件与用户数据库没有修改，诊断使用工程 `tmp/codex-history-diagnosis` 下的隔离数据库。原生条目和网页记录会经过不同的过滤与合并，数量不应直接比较。

验证包括原始会话读取对比、9 项冻结历史测试，以及真正网页入口中的历史加载和刷新恢复。网页测试使用最小原生文件格式夹具，复现“当前索引与物理历史源 ID 不同”的情况；原始会话读取验证使用真实历史文件。

重新构建后需要手动重启正在运行的 CloudCLI，才能加载新后端模块。然后在 `vae-rebuild` 中打开“总结当前改动并提交 git”，即可复验历史加载。只刷新浏览器不会替换旧服务已经加载的代码。

## 当前历史文件的索引同步

同一 Codex 线程可以有多个 rollout。文件监听事件只是该线程发生变化的信号，不能直接将事件文件认作当前历史。Codex 的扫描与监听现在共用按线程排序、合并的索引协调器：paginated 线程通过实际启动的 app-server 执行 `thread/read`（`includeTurns: false`），确认当前路径后才更新索引。多个线程的查询复用一次只读连接，不恢复线程或启动回合。

旧格式单文件历史仍可离线发现；路径改变或存在多个候选文件时必须取得原生确认。查询失败保留原索引，并让扫描报告失败以保留重试游标。查询期间若会话已经 fork、清空上下文或改变 provider 映射，不再写回旧线程。标题、项目和文件更新时间来自确认后的文件，而非晚到的旧文件。

路径改变时同时失效历史缓存。共享缓存只合并同一文件快照的加载；已失效或被替代的加载可以完成原请求，但不能覆盖新缓存或删除新的待加载记录。该行为也覆盖 Claude 根据运行状态主动失效缓存的情况。

复验可在 Codex CLI 中回退同一线程，再于 CloudCLI 中打开并刷新该会话，检查历史与 CLI 一致；继续对话后再次刷新，检查新内容仍在。对运行中的安装做修复时，应在独立 worktree 构建，避免覆盖当前服务读取的 `dist` 和 `dist-server`。

本地诊断日志：`before.log`、`after.log`、`regression-before.log`、`regression-after.log`、`codex-regression.log`、`browser.log`、`build.log`、`typecheck-final.log`、`lint-final.log`，均位于 `tmp/codex-history-diagnosis`。

本次验证结果：Codex 相关回归 31 项通过、1 项因原有真实分叉夹具缺失而跳过；其中冻结历史测试 9 项全部通过。网页历史加载与刷新恢复通过。`npm run build`、`npm run typecheck`、`npm run lint -- --threads=2` 通过，lint 保留既有警告。测试服务使用本机 3088/5188，结束后已关闭。
