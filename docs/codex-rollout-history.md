# Codex 回退历史加载修复

部分 Codex 会话在 CLI 中可以恢复，CloudCLI 却显示空历史。实际复现会话由 Codex 0.170.0 生成，索引指向同一线程的回退 rollout 文件；用当前 0.172.0 原生 app-server 读取时可得到 15 个回合、407 个原生条目。

原因是将 `history_base.thread_id` 误当作稳定会话 ID。官方协议中该字段实际上是物理 rollout 文件 ID：普通文件用线程 ID，回退文件在文件名中追加独立 ID，但 `session_meta.id` 仍保持线程 ID。以线程 ID 查询 CloudCLI 的索引会取回当前回退文件，造成历史源链循环，并触发 `CODEX_HISTORY_SOURCE_INVALID`。

修复将物理文件定位和快照展开提取到 `codex-rollout-storage.ts`，会话 Provider 继续负责消息转换。索引路径只有在物理 ID 匹配时才能用于源文件；否则先查同目录，再查活动和归档存储。快照按记录的字节边界读取，支持同线程回退、连续回退和对回退历史的分叉。循环、缺失文件和非法边界仍会明确失败。

实际会话修复后可读取 240 条可显示记录。原始会话文件与用户数据库没有修改，诊断使用工程 `tmp/codex-history-diagnosis` 下的隔离数据库。原生条目和网页记录会经过不同的过滤与合并，数量不应直接比较。

验证包括原始会话读取对比、9 项冻结历史测试，以及真正网页入口中的历史加载和刷新恢复。网页测试使用最小原生文件格式夹具，复现“当前索引与物理历史源 ID 不同”的情况；原始会话读取验证使用真实历史文件。

重新构建后需要手动重启正在运行的 CloudCLI，才能加载新后端模块。然后在 `vae-rebuild` 中打开“总结当前改动并提交 git”，即可复验历史加载。只刷新浏览器不会替换旧服务已经加载的代码。

本地诊断日志：`before.log`、`after.log`、`regression-before.log`、`regression-after.log`、`codex-regression.log`、`browser.log`、`build.log`、`typecheck-final.log`、`lint-final.log`，均位于 `tmp/codex-history-diagnosis`。

本次验证结果：Codex 相关回归 31 项通过、1 项因原有真实分叉夹具缺失而跳过；其中冻结历史测试 9 项全部通过。网页历史加载与刷新恢复通过。`npm run build`、`npm run typecheck`、`npm run lint -- --threads=2` 通过，lint 保留既有警告。测试服务使用本机 3088/5188，结束后已关闭。
