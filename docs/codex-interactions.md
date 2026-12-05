# Codex 插话与异步问答

本分支基于 CloudCLI 1.37.11、提交 `64d2c97`，实现主聊天双向交互。工作分支为 `feat/codex-interactive-chat`。仅本地修改、测试和构建，未推送或部署。

## 运行路径和协议依据

`codex-cli.ts` 每次启动重新解析 CLI，不缓存版本。优先选择服务器 PATH 上的用户 Codex；只有它不低于随包版本时才使用。扫描会跳过 npm 注入的 `node_modules/.bin`，避免把随包版本误当成用户版本。用户版本较旧或不可用时使用随包版本。

本次实际环境为 Node 24.13.1：

| 安装 | 版本 | 启动入口 |
| --- | --- | --- |
| 用户安装，实际选中 | 0.172.0 | `/star-home/yelingxuan/.nvm/versions/node/v24.13.1/lib/node_modules/@openai/codex/bin/codex.js` |
| 项目随包 | 0.166.0 | `node_modules/@openai/codex/bin/codex.js` |

用户安装的原生二进制为 `/star-home/yelingxuan/.nvm/versions/node/v24.13.1/lib/node_modules/@openai/codex/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex`；随包原生二进制为 `node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex`。

两版实际 CLI 均生成并核对了 app-server TypeScript 协议，产物位于 `tmp/codex-protocol` 和 `tmp/codex-bundled-protocol`；0.166.0 生成类型需要 `--experimental`。主连接通过 initialize 的 `experimentalApi: true` 启用交互协议。

已核对 `turn/steer` 的 `threadId`、`expectedTurnId`、`clientUserMessageId`，`agentMessage.delivery/questions`，用户消息的 `clientId`，以及原 RPC 请求和 `serverRequest/resolved` 通知。官方源码通过 SSH 获取到 `tmp/codex-reference`，参考 `rust-v0.172.0` 的终端实现。该版本题目 ID 和回答标签与题述 0.174.0 的约定一致：

```ts
JSON.stringify(['request_user_input_async', messageId, index])
```

答案将 `answer`、`question`、`questionItemId` 的 JSON 数组放入 `<send_user_message_question_reply>`，标签内首尾换行，问题文本按 UTF-8 边界截到 512 字节并将换行替换为空格。网页历史将该标签转换为可读问答。

## 模块分工与状态约束

- `codex-runtime.provider.ts` 管理主回合连接、恢复、模型/effort、沙箱、停止和插话。主聊天从 SDK `runStreamed()`/`codex exec` 切换到 app-server，同一回合的插话始终使用同一连接。
- `codex-main-events.ts` 将原生消息、流式文本、工具输出、计划和 token usage 转为现有消息模型。
- `codex-main-permissions.ts` 单独处理审批、MCP elicitation 和阻塞式 `item/tool/requestUserInput`。回答按原 RPC ID 返回；主连接不会自动批准请求。旁路问答仍保持独立只读连接并拒绝交互请求。
- 数据库仓库和 `async-questions.service.ts` 保存问题组、顺序、选项及提交状态；`async-question-answer.service.ts` 管理回答的发送路径和回合竞态。
- `useCodexInteractions` 管理各会话的原生回合和问题状态；`AsyncQuestionCards` 复用现有问题面板，并独立保存自填草稿。

插话校验服务端会话映射及客户端看到的回合 ID，只调用 `turn/steer`，不会 interrupt 或另起回合。已提交卡片与已进入对话的消息分开处理，原生消息 ID 用于消除重复；实时存储用同一 ID 更新消息快照。回合变化或明确拒绝时恢复草稿并提示。

异步题按线程和原生消息 ID 持久化。提交使用 SQLite 事务把整组题从 pending 预留为 submitting，确认受理后才改为 answered。双击、多标签页和重连不能并行提交同一组题。活动回合使用 steer；空闲时在原线程 start。发生不明确的超时或断连时先读取原生线程核对用户消息 ID，保留预留和答案，不自动重发。无法确认时卡片保持“正在核对”，刷新会再次核对。

同一会话的后续回合继承仍连接着的订阅，使排队回合和空闲回答的输出、审批继续送到网页；其他会话和断开的连接不会继承。原有排队入口保留，问题面板不会抢聊天焦点或覆盖聊天草稿。

## 浏览器复验

完成构建后，手动重启你平时使用的 CloudCLI 服务，让它加载本分支构建产物，再从原来的浏览器入口访问。此任务没有自动重启或发布服务。

1. 选择 Codex，在已有会话中发送一个足够长的任务，例如要求执行一个等待 20 秒的只读命令，再汇报结果。运行时输入“继续原任务，并在最后包含 INSERT_CONFIRMED”，打开发送菜单选择“插话”。确认任务继续、最终回答收到补充内容；普通 Enter 或“排队到下一轮”仍可用。
2. 请模型“用 request_user_input_async 提出一个含两个建议选项的问题，以及一个没有选项的纯文本问题；提问后继续执行，不等待回答”。模型是否触发该工具取决于能力与配置。
3. 点击任一建议选项，确认它填入旁边的自填框；改写文字后明确点击提交。多题组使用下一题/返回检查所有答案。纯文本题只显示输入框。
4. 在任务运行时回答一组题，确认答案进入当前回合。另一组先收起，等任务结束后展开并提交，确认在同一线程继续。
5. 提交前刷新，确认问题和自填答案恢复；同时打开第二标签页提交同组问题，确认只发送一次。已答题在两页刷新后均不再出现，历史显示可读问答。
6. 发送时遇到结束、会话切换或错误，确认草稿/答案仍保留。不明确的超时应先核对状态，避免手动重复发送。验证排队后出现的权限请求仍需显式回答，并验证“停止”。

## 确定性网页测试

Playwright 使用真正的 CloudCLI 后端、WebSocket、Vite 网页入口、登录和聊天控件，只替换 Codex stdio 进程。模拟器覆盖长任务、原生用户消息、异步选项/纯文本/多题、审批及回合结束。隔离数据库、Codex 历史和 Git 配置位于 `tmp/codex-e2e`，不会修改用户全局 Git 配置。

测试监听本机 3088/5188，启动前须确保这两个端口空闲；结束后自动关闭测试服务。这里的 localhost 仅供自动化，不是办公网访问入口。`CHROMIUM_EXECUTABLE` 可指向已安装的 Chromium；本次使用工程内下载的 Chrome 159.0.8154.6。缺少的 NSS/NSPR 仅下载解包到工程临时目录，没有安装系统包。

当前环境可运行：

```bash
LD_LIBRARY_PATH="$PWD/tmp/chromium-libs/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
TMPDIR="$PWD/tmp" \
CHROMIUM_EXECUTABLE="$PWD/tmp/chromium/chrome-linux64/chrome" \
npm run test:browser
```

Node 依赖从 `https://registry.npmmirror.com` 安装；GitHub 下载只使用 SSH。所有测试临时文件使用工程 `tmp`，没有创建 Python 环境或改动 Python 依赖。

## 验证记录

真实 0.172.0 app-server 使用配置中的 `azure_openai/gpt-6.1-sol`：实际触发两组异步题，包含两个建议选项和无建议选项的题；长任务中插话、活动回合回答均由 steer 受理，原 turn ID 未变，模型返回 `STEERING_CONFIRMED_617`。结束后在原线程 start 回答纯文本题，模型确认自定义内容。日志为 `tmp/real-protocol.log`。

真实 0.166.0 完成 initialize、只读 ephemeral thread/start 和空闲 steer 的原生预条件拒绝检查，无模型调用；日志为 `tmp/bundled-protocol-smoke.log`。本次没有声称该版本的真实模型触发了异步提问。

网页验收使用确定性的模拟 Codex 事件；真实模型验证使用本项目 app-server 客户端直接验证协议。这两层证据分别记录，不把模拟数据当作模型输出。

首次后端全量执行为 1119 项：1112 通过、6 失败、1 跳过。6 项失败均在原始 `64d2c97`、同一依赖和环境下复现：临时目录只读检查两项、通知耗时断言、会话搜索排序、Codex/OpenCode skills scope 两项。未修改这些无关逻辑来改变测试结果。日志为 `tmp/server-all.log` 和 `tmp/baseline-failures.log`。

最终验证：

| 检查 | 结果 | 日志 |
| --- | --- | --- |
| 前端全量 | 176 文件、1317 项通过 | `tmp/client-all-verified.log` |
| 插话/问题卡/消息存储专项 | 28 项通过 | `tmp/client-focused-final.log` |
| 审批面板追加回归，包含一次性 Codex 审批和 Claude/OpenCode 原行为 | 8 项通过 | `tmp/permission-banner-regression.log` |
| 后端运行时、历史、旁路问答、去重、订阅和竞态回归 | 70 项通过 | `tmp/server-final-regression.log` |
| Codex 最终运行时检查 | 16 项通过 | `tmp/codex-runtime-final.log` |
| 包含其他 provider 中断通知的后端回归 | 54 项通过 | `tmp/server-focused-final.log` |
| 完整网页入口 | 1 项流程通过，覆盖上面的交互、刷新、双标签页、排队、审批和停止 | `tmp/browser-tests-final.log` |
| 构建、类型检查、lint | 通过；lint 无错误，保留既有警告 | `tmp/build-final.log`、`tmp/typecheck-final.log`、`tmp/lint-final.log` |

断网保护、明确拒绝、未知超时、原生线程变化、原 RPC 收尾和收到回执先于提交确认的情况由专项测试覆盖。断网时问题卡片提示答案已保存，插话保留聊天草稿；恢复连接后先核对状态，不自动补发。Codex 审批只提供一次允许或拒绝，不写入 Claude 的记忆规则。

所有表中测试组存在重叠，数量不应相加。网页测试模拟 Codex 事件，真实模型仅用于上文明确记录的协议验证。测试用的本机 3088/5188 服务已经关闭。
