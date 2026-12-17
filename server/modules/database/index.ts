export { initializeDatabase } from '@/modules/database/init-db.js';
export { closeConnection, getConnection, getDatabasePath } from '@/modules/database/connection.js';
export { apiKeysDb } from '@/modules/database/repositories/api-keys.js';
export { appConfigDb } from '@/modules/database/repositories/app-config.js';
export { credentialsDb } from '@/modules/database/repositories/credentials.js';
export { githubTokensDb } from '@/modules/database/repositories/github-tokens.js';
export { notificationChannelEndpointsDb } from '@/modules/database/repositories/notification-channel-endpoints.js';
export { notificationPreferencesDb } from '@/modules/database/repositories/notification-preferences.js';
// providerModelsDb: used by Providers to persist user-managed custom model rows.
export { providerModelsDb } from '@/modules/database/repositories/provider-models.js';
// projectsDb: used by Projects, Worktrees, Git, WebSocket, and notification modules to persist and resolve project records.
export { projectsDb } from '@/modules/database/repositories/projects.db.js';
export { pushSubscriptionsDb } from '@/modules/database/repositories/push-subscriptions.js';
export { scanStateDb } from '@/modules/database/repositories/scan-state.db.js';
// sessionDraftsDb: used by User for drafts and Scheduled Messages for server-owned queued turns.
export { sessionDraftsDb } from '@/modules/database/repositories/session-drafts.db.js';
export type {
  QueuedSessionMessageRecord,
  SessionDraftRecord,
} from '@/modules/database/repositories/session-drafts.db.js';
export { sessionsDb } from '@/modules/database/repositories/sessions.db.js';
// Providers use durable question groups for refresh recovery and atomic answer submission.
export { asyncQuestionsDb } from '@/modules/database/repositories/async-questions.db.js';
export { sessionPinsDb } from '@/modules/database/repositories/session-pins.db.js';
export { userDb } from '@/modules/database/repositories/users.js';
// userPreferencesDb: used by the User module to persist the settings that used to live in browser localStorage.
export { userPreferencesDb } from '@/modules/database/repositories/user-preferences.db.js';
export { vapidKeysDb } from '@/modules/database/repositories/vapid-keys.js';
export { scheduledMessagesDb } from './repositories/scheduled-messages.db.js';
export { sessionStateDb } from '@/modules/database/repositories/session-state.db.js';
export { sessionHistoryOperationsDb } from '@/modules/database/repositories/session-history-operations.db.js';
export type { ScheduledMessageRow, ScheduledMessageStatus } from './repositories/scheduled-messages.db.js';

// Provider queue services recover native commands through private receipts.
export { sessionQueueOperationsDb } from '@/modules/database/repositories/session-queue-operations.db.js';
// Providers coordinate native metadata outcomes using this private operation journal.
export { sessionMetadataOperationsDb } from '@/modules/database/repositories/session-metadata-operations.db.js';

// Provider creation coordination restores confirmed forks without replaying native writes.
export { sessionForkOperationsDb } from '@/modules/database/repositories/session-fork-operations.db.js';

// Provider model-operation coordination restores native acceptance and completion outcomes.
export { sessionNativeRunOperationsDb } from '@/modules/database/repositories/session-native-run-operations.db.js';

// Providers retain explicit official format migration results.
export { sessionMigrationOperationsDb } from '@/modules/database/repositories/session-migration-operations.db.js';

// Notifications stores durable user-scoped history and cleared occurrence receipts.
export { sessionNotificationsDb } from '@/modules/database/repositories/session-notifications.db.js';
