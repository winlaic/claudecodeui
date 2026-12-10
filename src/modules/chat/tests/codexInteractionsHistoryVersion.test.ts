import { describe, expect, it } from 'vitest';

import { codexInteractionsStore as store } from '@/modules/chat/hooks/useCodexInteractions';
import type { AsyncQuestionMessage } from '@/shared/types';

const question = (sessionId: string, version: number, status: AsyncQuestionMessage['status']): AsyncQuestionMessage => ({
  sessionId, threadId: 'same-native-thread', messageId: 'same-message', historyVersion: version,
  createdAt: '2026-12-10T00:00:00Z', status, questions: [{ id: 'q1', question: 'Choose?', options: [] }],
});

describe('same-thread history revisions', () => {
  it('a newer revision restores pending after an earlier answer was reverted', () => {
    const sid = 'question-revert-version';
    store.upsert(question(sid, 0, 'answered'));
    store.upsert(question(sid, 1, 'pending'));
    expect(store.snapshot(sid).questions[0].status).toBe('pending');
    store.upsert(question(sid, 0, 'answered'));
    expect(store.snapshot(sid).questions[0].status).toBe('pending');
  });

  it('late question events and history pages cannot restore a revoked source', () => {
    const sid = 'question-revoked-source';
    store.upsert(question(sid, 0, 'pending'));
    store.setHistoryVersion(sid, 1);
    store.upsert(question(sid, 0, 'pending'));
    store.replaceQuestions(sid, [question(sid, 0, 'answered')]);
    expect(store.snapshot(sid).questions).toEqual([]);
  });
});
