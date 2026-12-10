export { sessionSynchronizerService } from './services/session-synchronizer.service.js';
export { providerSkillsService } from './services/skills.service.js';
export { providerMcpService } from './services/mcp.service.js';
export { providerCapabilitiesService } from './services/provider-capabilities.service.js';
export { providerRuntimeService } from './services/provider-runtime.service.js';
export { sessionExecutionService } from '@/modules/providers/services/session-execution.service.js';

// providerModelsService: used by Commands to list models and resolve the active session model.
export { providerModelsService } from './services/provider-models.service.js';

// sessionsService: used by the websocket module's chat gateway to resolve an
// edited message's resume point, which only the providers module can read.
export { sessionsService } from './services/sessions.service.js';

// reapOrphanedOpenCodeServers: used by the server entrypoint at startup to stop
// OpenCode turn servers a killed CloudCLI process left running.
export { reapOrphanedOpenCodeServers } from './list/opencode/opencode-runtime.provider.js';

// resolveCodexCommandLine: used by the websocket module's Shell tab to start
// the same Codex install that chats run.
export { resolveCodexCommandLine } from './list/codex/codex-cli.js';

// Server shutdown releases the native connections held across Codex turns.
export { closeCodexConnections } from '@/modules/providers/list/codex/codex-app-server.client.js';

export { initializeSessionsWatcher } from './services/sessions-watcher.service.js';
export { closeSessionsWatcher } from './services/sessions-watcher.service.js';

// sideQuestionsService: used by the websocket module's `chat.side_question` handler and
// the provider routes' side-question endpoints. State is in memory; a new
// service instance starts empty, as after a CloudCLI restart.
export {
  createSideQuestionsService,
  MAX_CONCURRENT_SIDE_QUESTIONS_PER_SESSION,
  MAX_SIDE_QUESTIONS_PER_SESSION,
  sideQuestionsService,
} from './services/side-questions.service.js';
// WebSocket and provider routes expose persisted asynchronous question state.
export { asyncQuestionsService } from '@/modules/providers/services/async-questions.service.js';

// Provider routes, the chat gateway and startup use durable native history coordination.
export { sessionHistoryOperationsService } from '@/modules/providers/services/session-history-operations.service.js';

// Session lifecycle, native observers and the chat gateway consume metadata and isolated naming.
export { sessionMetadataService } from '@/modules/providers/services/session-metadata.service.js';
export { sessionTitleService } from '@/modules/providers/services/session-title.service.js';
// Startup restores metadata write barriers before accepting application traffic.
export { sessionMetadataOperationsService } from '@/modules/providers/services/session-metadata-operations.service.js';

// Startup and legacy queued-draft migration use native queue coordination and its single advancer.
export { sessionQueueService } from '@/modules/providers/services/session-queue.service.js';
export { sessionQueueRunsService } from '@/modules/providers/services/session-queue-runs.service.js';
export { verifySessionInput } from '@/modules/providers/services/session-input.service.js';

// Startup restores native creation barriers before accepting session writes.
export { sessionForkOperationsService } from '@/modules/providers/services/session-fork-operations.service.js';

// Startup restores unfinished native model commands before opening session admission.
export { sessionNativeRunsService } from '@/modules/providers/services/session-native-runs.service.js';

// Startup restores unfinished official migrations before accepting session writes.
export { sessionMigrationService } from '@/modules/providers/services/session-migration.service.js';

// The server composition root mounts provider routes through the module contract.
export { default as providerRoutes } from '@/modules/providers/provider.routes.js';
