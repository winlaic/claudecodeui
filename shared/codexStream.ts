/** The gateway replay log and browser store must fold exactly the same wire fragments. */
export function foldCodexDelta<T extends {
  id: string; sessionId: string; threadId?: string; turnId?: string; historyVersion?: number;
  kind: string; timestamp: string; content?: string; itemDelta?: boolean; toolInput?: unknown;
}>(previous: T | undefined, frame: T): T {
  if (!frame.itemDelta) return frame;
  const base = previous && previous.sessionId === frame.sessionId && previous.threadId === frame.threadId
    && previous.turnId === frame.turnId && previous.historyVersion === frame.historyVersion
    && previous.id === frame.id && previous.kind === frame.kind ? previous : undefined;
  const plan = frame.kind === 'tool_use';
  const prefix = plan ? (base?.toolInput as { plan?: string } | undefined)?.plan : base?.content;
  const text = (prefix ?? '') + (frame.content ?? '');
  return { ...base, ...frame, timestamp: base?.timestamp ?? frame.timestamp, itemDelta: undefined,
    ...(plan ? { toolInput: { plan: text }, content: undefined } : { content: text }) };
}
