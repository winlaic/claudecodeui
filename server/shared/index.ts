export { appendFilesInputTag, buildCodexInputItems, normalizeImageDescriptors } from './image-attachments.js';
export { createCompleteMessage, createNormalizedMessage } from './utils.js';
export type { AnyRecord, ProviderRuntimeContext, ProviderRuntimeWriter } from './types.js';

// Database and Providers share the persisted session-pin summary contract.
export type { SessionPinRecord } from './types.js';
// Providers uses these shared request payloads, validators and response helpers.
export type { CustomProviderModelEffort, CustomProviderModelInput, LLMProvider, McpScope, McpTransport, ProviderSkillCreateFile, ProviderSkillCreateInput, UpsertProviderMcpServerInput } from './types.js';
export { AppError, asyncHandler, createApiSuccessResponse, SIDE_QUESTION_ID_PATTERN } from './utils.js';

// Providers uses the shared history and runtime summary contracts through this barrel.
export type { BackgroundTaskSummary, ClearedContextSegment, FetchHistoryOptions, FetchHistoryResult, NormalizedMessage, WorkflowAgentActivity } from './types.js';
export { sliceTailPage } from './utils.js';

// Session persistence uses canonical path normalization and fork/history metadata.
export { normalizeProjectPath } from './utils.js';
export type { SessionForkAncestor } from './types.js';

// Providers shares canonical Codex conversation and file-diff projection across history, live events and search.
export type { CodexConversationMessage } from './types.js';
export { extractCodexTextContent, isVisibleCodexResponseItem, readCodexConversationMessage, readCodexMemoryCitations, readCodexProposedPlan, unifiedDiffToTexts, createCodexFileChangeInput } from './utils.js';
// Providers uses these transcript readers and formatters when projecting searchable and displayed content.
export { generateMessageId, formatQuestionReply, readObjectRecord, truncateSubagentActivity, isClaudeNonTurnMessageRow, stripAnsiSequences } from './utils.js';
export { parseFilesInputTag } from './image-attachments.js';

// Providers consumes the shared session contract and transcript attachment/unification helpers.
export type { SubagentActivity, SubagentInfo } from './types.js';
export type { IProviderSessions } from './interfaces.js';
export { toImageAttachments } from './image-attachments.js';
export { prepareTranscriptMessages } from './message-unification.js';
