# 长文本粘贴的行内折叠：调研与接入

## 结论

CloudCLI 的输入框可以把长粘贴文本显示为与文字同行的小标签，发送完整原文。浏览器 `paste` 事件提供明确的粘贴来源，不需要 Codex 或模型识别。当前原生 textarea 无法在文本内部插入这种可交互标签，建议用工程已安装的 CodeMirror 6 管理文档和显示范围。

聊天输入框已接入 CodeMirror 文档编辑器，复用现有依赖。工程规则是一次粘贴超过 512 个 Unicode 字符才折叠，512 本身不折叠；手打文本不折叠。中文标签统计为“字”，包括空白，不统计行数。输入框炫光保留 3 秒一圈。

## Codex 原生机制和 API 边界

核实的是工程随包及协议绑定使用的 Codex 0.172.0。

- 官方 `chat_composer.rs` 的 “Large Paste Placeholders” 说明：CLI 在本地输入缓冲区插入占位元素，将完整文本保存在 `pending_pastes`；标签按字符数命名为 `[Pasted Content N chars]`，同长度粘贴增加编号。源码定义 `LARGE_PASTE_CHAR_THRESHOLD = 1000`。
- 同一文件区分显式终端粘贴与按键连发检测的后备机制；它们属于本地编辑器的输入处理。
- `expand_pending_pastes()` 在提交前把占位元素展开为完整原文，并移除粘贴占位元素；其他文本元素的字节范围重新计算。因此不能把占位标签当作真实 prompt 发给 Codex。
- 当前 app-server 客户端请求协议没有自动识别或折叠粘贴的 RPC。`UserInput.text_elements` 支持 UI 自定义的文本范围与显示标签，`TextElement.byteRange` 使用字节偏移，不能直接使用 JavaScript 的 UTF-16 光标偏移。这些元数据不会替 Web 客户端渲染行内标签。
- CloudCLI 当前 `CodexInputCodec.encode()` 发送完整文本及空 `text_elements`；`codex-item.projector.ts` 将用户输入投影为普通文本。折叠显示本身不要求改此后端链路，但下述原文缩进要求需要修正编码器的空白处理。

官方证据：

- https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/tui/src/bottom_pane/chat_composer.rs#L251
- https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/tui/src/bottom_pane/chat_composer.rs#L2715
- 本地绑定：`vendor/codex-app-server-protocol/v2/UserInput.ts`、`TextElement.ts`、`ByteRange.ts`。

官方文档页面返回 403；GitHub API 下载了源码前 6072 个完整行，以上结论只依赖已取得的完整片段，未宣称下载完整源码或运行原生 TUI。

## 显示与交互

- 文档始终保存完整原文，CodeMirror `Decoration.replace` 只替换可见显示。不会在 prompt 中插入假标签或用字符串替换恢复内容。
- 仅 `Transaction.userEvent = input.paste` 的长文本生成折叠片段，普通输入保留原行为。
- 标签不带方括号，使用文本图标、简洁标题和字数；行内显示，24px 高度与文字行高相同。
- 标签始终保持折叠；点击后在标签附近打开可编辑的玻璃气泡，长文本在气泡内滚动。主输入框不原地展开。
- 气泡使用等宽字体和行号，支持自动换行；修改实时回写完整原文，字数同步更新。关闭按钮、点击外部、再次点击标签或 Esc 均可收起，保留修改。
- 气泡复用输入栏菜单的视口定位，显示在标签上方并限制宽高；窗口和可见视口变化时重新定位。主文档拥有原文和撤销记录，气泡编辑器仅投影当前片段，避免双向同步循环。
- `EditorView.atomicRanges` 让折叠内容作为一个整体处理光标和删除；与 CodeMirror 的 history / invertedEffects 配合，撤销重做恢复原文和折叠片段。
- 跨行替换由 StateField 直接提供 decorations，符合当前 CodeMirror 对影响垂直布局的装饰的要求。

已核对依赖版本：`@codemirror/view` 6.38.1、`@codemirror/state` 6.5.2。上述 API 已存在，不需要安装新库。

## 原型验证记录

隔离原型使用现有依赖构建，文件与日志位于 `tmp/codex-paste-research/`。

390 / 820 / 1440px 浅色、820px 深色，以及 390×360px 短屏均通过：真实 paste 事件通路、300 行内容折叠、继续手打、连续粘贴两段、浮动编辑与自动回写、气泡内撤销重做、行数更新、各种收起方式、完整原文读取、整体删除及撤销重做。标签高度与文字行高均为 24px，打开和编辑气泡前后主编辑器均保持 32px。气泡使用 18px 圆角及 28px 背景模糊，边界保持在视口内；短屏气泡自动缩小，360px 视口重定位也通过验证。

以上是隔离原型的验证范围；正式聊天集成的验证记录见下文。Android 实体触控和不同系统中文输入法仍需设备实测。

## 原文缩进要求

用户要求保留 Python 缩进，不能仅验证可见标签。新增 4850 字符的缩进样本，包括首行 4 个空格、嵌套空格、两个 Tab、空行、行尾空格；以上五组屏幕/主题下，粘贴、打开气泡、收起、完整文本读取均逐字符等于原文。最终记录在 `tmp/codex-paste-research/popover-browser-final.log`。

正式接入同时修正 `CodexInputCodec.encode()`：判空用 trim，投递用原文。附件载体解析也只删除编码器插入的分隔符，不吞掉 prompt 的首尾空白。编码、恢复及文件附件往返测试覆盖首行缩进、Tab、空行、行尾空格，不做 Python 特判或添加代码围栏补偿。

原型使用 CodeMirror 的默认行分隔策略；上述逐字符验证覆盖 LF 文本。CRLF 可被编辑器归一化为 LF，不影响空格和 Tab 的缩进，但不能将当前原型描述为保留所有换行格式的字节级副本。

## 正式接入的模块边界

1. `composer/editor/ComposerInputEditor.tsx` 管理 CodeMirror 实例、光标、受控内容同步与尺寸；`pasteField.ts` 管理片段范围和原生行内标签；`PasteEditorPopover.tsx` 投影单个片段进行编辑。
2. 菜单、键盘及文本替换功能通过 `ComposerEditorHandle` 操作输入框；真实 contenteditable DOM 单独提供给 Escape 焦点归属检查。删除 textarea 高亮覆盖层和手工高度同步，`useChatComposerState` 只保留业务操作。
3. 草稿完整文本仍使用已有服务端与浏览器镜像。`pasteDrafts.ts` 按会话在当前浏览器保存片段来源，只有完整文本一致才恢复；关闭编辑气泡不丢修改。发送、插话、排队、重新编辑继续使用完整文档文本。
4. 图片和文件粘贴沿用现有附件通路，与文本折叠分别处理。
5. 跨设备同步完整文本，当前不同步折叠来源；历史恢复和队列编辑没有粘贴来源时展示原文。后续若要求保留这些标记，单独评估 `text_elements` 或应用侧元数据持久化。

这是一次有明确边界的前端输入编辑器改造，需要接入和回归工作，不需要大规模重构 Codex 后端兼容层。

## 正式集成验证

- `pasteField.test.ts` 覆盖 Unicode 512/513 边界、手打不折叠、缩进、范围随输入映射、气泡替换保持身份以及会话草稿隔离。
- `codexPastedText.spec.ts` 在 390、820、1440px 验证真实 paste 事件、服务端草稿、F5 折叠恢复、气泡边界与背景模糊、编辑后逐字符一致的 `turn/start` 输入；增加触控与深色主题模拟，验证气泡的 Enter/Esc 不投递或停止回合，完整原文通过 `turn/steer` 仅投递一次。四项均通过，日志为 `tmp/paste-integration-browser-touch-final.log`。
- 分页与发送后跟随、输入框尺寸与辉光、刷新时插话状态、插话竞态等 28 项浏览器回归通过，日志为 `tmp/paste-integration-browser-regression.log`。
- Codex 输入/恢复、原生历史操作、历史缓存、OpenCode 历史/运行及共享附件回归：60 项通过、1 项跳过，日志为 `tmp/paste-integration-provider-regression.log`。
- 完整前端测试 1499/1500 通过；未修改的文件夹测试有请求计数失败，单独加入临时请求日志后 3 项均通过，临时日志代码已移除。保留这一非稳定测试记录，不声称完整测试全部通过。见 `tmp/paste-integration-client-final.log` 与 `tmp/paste-integration-folder-inspection.log`。
- 类型检查、前端构建和后端构建通过。lint 完成且无错误，工程仍有已有警告。
