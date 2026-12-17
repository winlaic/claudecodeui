import path from 'node:path';

import { projectsDb, sessionsDb } from '@/modules/database/index.js';
import type { NotificationEvent, SessionNotificationNotice } from '@/shared/index.js';

/** Used by the notification orchestrator to resolve stable application IDs before any channel sees the event. */
export function normalizeNotificationSession(event: NotificationEvent): NotificationEvent {
  if (!event.sessionId || event.provider === 'system') return event;
  const row = sessionsDb.getSessionById(event.sessionId) ?? sessionsDb.getSessionByProviderSessionId(event.sessionId);
  return row && row.provider === event.provider ? { ...event, sessionId: row.session_id } : event;
}

/** Used only by notification orchestration; all visual channels share this identity, type and authoritative project/session metadata. */
export function projectSessionNotification(event: NotificationEvent): SessionNotificationNotice | undefined {
  if (!event.sessionId) return;
  let kind: SessionNotificationNotice['event'];
  if (event.kind === 'action_required') kind = 'question';
  else if (event.kind === 'error') kind = 'failed';
  else if (event.kind === 'stop') kind = event.meta.stopReason === 'aborted' ? 'stopped' : 'finished';
  else return;
  const session = sessionsDb.getSessionById(event.sessionId);
  const project = session?.project_path ? projectsDb.getProjectPath(session.project_path) : null;
  const name = session?.custom_name || event.meta.sessionName || sessionsDb.getSessionName(event.sessionId, event.provider) || 'New Session';
  return {
    id: event.id, sessionId: event.sessionId, provider: event.provider, event: kind,
    projectName: project?.custom_project_name || (session?.project_path ? path.basename(session.project_path) : 'CloudCLI'),
    sessionName: String(name).replace(/\s+/g, ' ').trim(),
  };
}
