import type { Project, ProjectSession, RecentConversationListItem } from '@/shared/types';

function activityTime(value: string | null | undefined): number | null {
  const timestamp = Date.parse(value ?? '');
  return Number.isFinite(timestamp) ? timestamp : null;
}

function compareActivity(left: RecentConversationListItem, right: RecentConversationListItem): number {
  const leftTime = activityTime(left.lastActivity);
  const rightTime = activityTime(right.lastActivity);
  if (leftTime !== rightTime) {
    if (leftTime === null) return 1;
    if (rightTime === null) return -1;
    return rightTime - leftTime;
  }
  // Match the recent-conversations API's timestamp DESC, session_id DESC ordering.
  return left.sessionId === right.sessionId ? 0 : left.sessionId > right.sessionId ? -1 : 1;
}

/** useSidebarController folds live project-session titles and newer activity into loaded recent pages without replacing their membership. */
export function mergeRecentConversationMetadata(conversations: RecentConversationListItem[], projects: Project[]): RecentConversationListItem[] {
  if (conversations.length === 0) return conversations;
  const sessions = new Map<string, ProjectSession>();
  for (const project of projects) for (const session of project.sessions ?? []) sessions.set(session.id, session);

  let changed = false;
  let activityChanged = false;
  const next = conversations.map((conversation) => {
    const session = sessions.get(conversation.sessionId);
    if (!session) return conversation;
    const sessionTitle = session.summary?.trim() || conversation.sessionTitle;
    const incomingTime = activityTime(session.lastActivity);
    const currentTime = activityTime(conversation.lastActivity);
    // An older project snapshot or a late page response must not roll back already confirmed activity.
    const newerActivity = incomingTime !== null && (currentTime === null || incomingTime > currentTime);
    const lastActivity = newerActivity ? session.lastActivity! : conversation.lastActivity;
    if (sessionTitle === conversation.sessionTitle && !newerActivity) return conversation;
    changed = true;
    activityChanged ||= newerActivity;
    return { ...conversation, sessionTitle, lastActivity };
  });
  if (!changed) return conversations;
  return activityChanged ? next.sort(compareActivity) : next;
}
