# 当前真实会话的分页滚动复现与修复

## 1. 数据来源与测试边界

本轮按用户要求读取当前真实会话。通过当前执行环境的 Codex 线程 ID，核对 CloudCLI 数据库里的会话映射，再通过正在运行的 3001 服务的历史 GET 接口读取连续 31 页，每页 20 条，共 620 条真实消息，historyVersion 为 2。

真实长 Prompt 是用户此前发送的「任务：排查并修复 LLM 长对话页面的滚动跳动问题」，实际为 419 行、7113 个字符，出现在本次快照第 29 页（offset=560）的第 8 条消息。该消息前后都是助手消息，不满足上一轮构造的相邻用户消息分组条件。

原始接口响应保存在 worktree 的 `tmp/real-conversation-pages.json`，未加入 Git。长 Prompt 原始 normalized 记录的 SHA-256 为 `9da855d30e4fecede81f29d101892037711a9eef10cf6bbde6b43a1e027bd1b3`。测试回放保留实际消息 ID、正文、顺序、类型、工具输入/结果、时间戳、分页 cursor 和历史版本，只把应用 sessionId 映射到隔离入口的 e2e-main。

浏览器测试使用工程真实前端和缓存/分页/懒挂载/滚动链路，在独立 3088/5188 服务回放这些响应，没有向真实会话发送新消息或执行历史操作。使用隔离用户的默认 UI 设置和中文界面，没有复制用户浏览器的本地设置或展开状态。触摸由 Chromium 的 CDP 输入触发；这不是直接连接用户 Android 平板的实测。

## 2. 架构与本轮根因

`useChatSessionState` 触发历史分页，`useSessionStore` 合并真实 normalized 数据，`ChatMessagesPane` 将连续工具消息分组后交给 `LazyMessageRow`。`TranscriptScrollBoundary` 在 React mutation 前保存快照、layout 阶段恢复；`transcriptScrollController` 统一写 scrollTop 并通过 ResizeObserver 处理二次布局变化。

本轮确认了两个独立的内容锚点问题：

1. 历史页最后的工具消息和已加载窗口最前面的工具消息连成同一组，原单独工具行变成更短的折叠组。控制器保存该工具行/组的起点，无法保持其后真正正在阅读的助手正文。
2. 普通短助手消息变成 grouped 后也会隐藏头部。原控制器只对超过整个视口高度的消息保存段落锚点；短消息仍使用 wrapper 起点，正文因此移动约 40px。

具体位置：`utils/toolGrouping.ts` 的连续工具分组、`ChatMessagesPane.tsx` 的分组/普通行分支、`MessageComponent.tsx` 的 grouped 头部显示，以及 `transcriptScrollController.ts` 的 capture。上一轮的用户头像宽度修复解决了另一个真实缺陷，但不能代替本轮真实会话的验证。

## 3. 修改前的文字证据

基线为 `77e2865`，完整执行 31 页、30 次历史 prepend。每次暂停历史响应，在原生触摸松手并停止后捕获实际可见字形；在 HTTP 返回前启动 40 帧采样，后注册的 ResizeObserver 补记绘制前恢复结果。比较相同消息 ID、段落文本和字符 offset，没有用截图推断。

- 第一次向上分页（第 2 页）字形漂移为 0.5px。
- 第二次向上分页（第 3 页）字形漂移为 60.5px，文字宽度均为 425.59375px。
- 30 次分页中有 20 次超过 2px，最大为 64px。
- 第 29 页加入长 Prompt 时，本次所选的原可见字符漂移为 0.453125px；第 30 页漂移为 40px；第 31 页为 0.03125px。

临时控制器日志记录了第二次分页的具体写入：控制器保存窗口最前的 Bash 行起点 116px，prepend 后为保持这个起点写入 973；提示消失又写入 913；懒行挂载缩小内容后写入 570。但工具行合并后高度缩小，后面的同一助手字形从 228.5px 移至 168px，始终差 60.5px。控制器的写入执行了补偿，只是保存的对象不适合作为阅读锚点。

基线日志为 `tmp/real-conversation-full-baseline.log`，完整结果为 `tmp/real-conversation-baseline-768x1024.json`，早期诊断为 `tmp/real-conversation-controller-trace.log`。所有 30 次分页均记录字形，没有 marker 缺失。临时控制器日志已移除。

两个新增单元回归在修改前均失败：工具行 92.5px→32px 合并时保持后续正文；短消息隐藏 40px 头部时保持原段落。原有控制器 16 项仍通过，故障模型与浏览器文字证据一致。

## 4. 修复设计与文件职责

保留现有唯一滚动控制器，只改锚点选择：

- 消息列表给普通正文行标明 `data-reading-content`，工具行和工具组保持原渲染方式。
- 松手后的阅读状态优先选择视口内已经挂载的正文行，避免把会被合并的工具行作为主要锚点。手指按住时仍选择该触摸点所在的行；没有可见正文时保留原有 mounted fallback。
- 对短消息也选择可见内容块，避免 grouped 头部消失后只保持 wrapper 起点。
- 没有新增滚动写入者、setTimeout、屏幕尺寸特判、依赖或后端接口。内容块 selector 和持久化格式不变，不改变原有 blockIndex 的含义。

文件变更：

- `src/modules/chat/transcript/ChatMessagesPane.tsx`：将消息性质传给行 wrapper。
- `src/modules/chat/transcript/LazyMessageRow.tsx`：暴露阅读内容标记，保留懒挂载和高度测量职责。
- `src/modules/chat/utils/transcriptScrollController.ts`：优先选择正文并锚定短消息的内容块。
- `src/modules/chat/tests/transcriptScrollController.test.tsx`：新增工具合并和短消息头部收起的几何回归。
- `src/modules/chat/tests/e2e/codexFlingPagination.spec.ts`：明确原生触摸样本的时间戳，避免宿主调度改变测试输入的离手速度；验收断言不变。
- 本报告：说明真实数据来源、失败证据、修改和验证边界。

## 5. 实际验证结果

真实数据的三个平板竖屏尺寸均完成了连续 31 页回放：

| CSS 视口 | 向上分页次数 | ≤2px 的次数 | 最大合格漂移 | 未通过的场景 |
| --- | --- | --- | --- | --- |
| 768×1024 | 30 | 30 | 0.53125px | 无 |
| 800×1280 | 30 | 30 | 0.53125px | 无 |
| 1024×1366 | 30 | 29 | 0.53125px | 仅首次分页，短页的可滚动范围不足 |

1024×1366 的首次分页仍有 106.5px 位移，严格的 2px 断言保留失败。单独重跑的文字数据为：提交前 `scrollHeight=clientHeight=1114`、`scrollTop=0`、字形 offset=129；完成后 `scrollHeight=2014`、`clientHeight=1114`、最大且实际 scrollTop=900、字形 offset=235.5。保持原字形需要 scrollTop=1006.5，比最大值多 106.5px，恰好等于实测位移。当前代码记录 clamp 后实际可达位置；其后 29 页没有再漂移。没有为此添加底部留白或放宽严格测试。日志为 `tmp/real-conversation-clamp.log`。

此外，在暂停第 30 页期间，将阅读点定位到真实长 Prompt 内三个实际章节，再提交同一历史页：

| CSS 视口 | 实际章节 | 字形 offset 前→后 | 漂移 | 字形缺失 |
| --- | --- | --- | --- | --- |
| 768×1024 | 项目背景 | 316.984375→316.984375px | 0px | 无 |
| 800×1280 | 核心计算 | 418.71875→418.71875px | 0px | 无 |
| 1024×1366 | 最终交付 | 445.5625→445.5625px | 0px | 无 |

三个章节的 40 帧采样均包含加载提示消失后的布局，正文宽度/消息高度不变。定点测试最初因定位和回读使用不同的内容块列表而失败；当时在响应提交前就无法读取字形，不算产品复现。统一列表并增加提交前存在性断言后，3 项全部通过。日志为 `tmp/real-conversation-prompt-sections.log`。

真实会话的当前 Chromium 测试没有重现 Prompt 内部数千像素的大幅位移；本轮实证是前后分页的 40～64px 问题。不能把上一轮合成数据的数千像素结果代替真实会话或 Android 真机结果。

仓库前端全量 200 个文件、1455 项通过（包含新增两个回归）；typecheck、lint、build:client 均退出 0。既有 lint/build warning 保留。日志为 `tmp/real-scroll-client-final.log`、`tmp/real-scroll-typecheck.log`、`tmp/real-scroll-lint.log`、`tmp/real-scroll-build.log`。

最后统一测量器后重新执行了三组真实会话完整回放，结果仍为 89/90 次分页合格，剩余项只有上述 106.5px 的短页可滚动范围限制。日志为 `tmp/real-conversation-verified.log`，对应三个 `tmp/real-conversation-result-<宽>x<高>.json`。三个真实 Prompt 定点回归另行通过，合计 93 个实际阅读位置测量中 92 个满足 ≤2px。

既有浏览器回归合计 67 个不同场景覆盖通过。完整批次初次为 66 通过、1 项原生手势准备失败：惯性停在 13px，尚未返回历史响应。独立重跑时停在 37px。调整起点的试验没有稳定触发，已撤回；恢复原 290px 起点后，给四个原生触摸样本明确 16ms 时间间隔，4 项惯性回归全部通过。离手位置 >100px、离手后继续滑动 >10px、原生 scrollend 到顶、每帧漂移 ≤2px 等断言没有放宽。日志为 `tmp/real-scroll-browser-regression.log` 与 `tmp/real-scroll-fling-timed.log`。

`git diff --check` 通过，临时控制器日志已移除。3001 首页文本与新 `dist/index.html` 一致，刷新即可使用，无需重启后端。真实数据和所有测量文件仍留在 tmp/，不加入 Git。

## 6. 残余风险与后续建议

真实消息回放确认了本轮故障，但实际 Android Chrome 的字体、地址栏/键盘、合成器及触摸调度仍有差异。没有可见普通正文、只有工具组的视口继续使用原有 fallback；如果其单独工具内容被折叠组替换，当前模型无法保证已不存在的内容仍保持可见。若该场景需要进一步改善，应讨论工具分组自身的展示稳定性，不应继续追加滚动补偿特判。

真实快照固定于本轮读取时，后续当前会话继续产生的消息没有混入同一轮测试。Prompt 内部阅读点的定位属于测试准备，不把它冒充自然惯性动作。此次没有修改后端或生产历史数据，也没有重新设计虚拟列表或分页 API；目前证据支持修正现有控制器的锚点选择。
