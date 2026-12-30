import { describe, expect, it } from 'vitest';

import { codexInteractionsStore as store } from '@/modules/chat/hooks/useCodexInteractions';
import type { AsyncQuestionMessage } from '@/shared/types';

const question = (sessionId: string, version: number, status: AsyncQuestionMessage['status']): AsyncQuestionMessage => ({
  sessionId, threadId: 'same-native-thread', messageId: 'same-message', historyVersion: version,
  createdAt: '2026-12-10T00:00:00Z', status, questions: [{ id: 'q1', question: 'Choose?', options: [] }],
});

describe('same-thread history revisions', () => {
  it('initial history metadata preserves the running turn restored before the HTTP response', () => {
    const sid = 'refresh-ack-before-history';
    store.setTurn(sid, 'running-native-turn', 'same-native-thread');
    store.setHistoryVersion(sid, 0);
    expect(store.snapshot(sid).turnId).toBe('running-native-turn');
    // A real history revision still invalidates the old native precondition.
    store.setHistoryVersion(sid, 1);
    expect(store.snapshot(sid).turnId).toBeNull();
  });

  it('history arriving first and a replacement turn arriving first both retain the current native target', () => {
    const sid = 'refresh-history-before-turn';
    store.setHistoryVersion(sid, 0);
    store.setTurn(sid, 'first-turn', 'same-native-thread', 0);
    store.setHistoryVersion(sid, 0);
    expect(store.snapshot(sid).turnId).toBe('first-turn');
    store.setTurn(sid, 'replacement-turn', 'same-native-thread', 1);
    store.setHistoryVersion(sid, 1);
    expect(store.snapshot(sid).turnId).toBe('replacement-turn');
    store.setTurn(sid, 'stale-turn', 'same-native-thread', 0);
    expect(store.snapshot(sid).turnId).toBe('replacement-turn');
  });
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

it('replay and stale HTTP snapshots cannot undo a claim, but a newer refusal allows retry', () => {
  const sid = 'claim-replay';
  store.replaceQuestions(sid, [{ ...question(sid, 1, 'submitting'), revision: 1, answers: ['A'] }]);
  store.upsert(question(sid, 1, 'pending'));
  store.replaceQuestions(sid, [question(sid, 1, 'pending')]);
  expect(store.snapshot(sid).questions[0]).toMatchObject({ status: 'submitting', answers: ['A'] });
  store.upsert({ ...question(sid, 1, 'pending'), revision: 2, error: 'retry' });
  store.upsert({ ...question(sid, 1, 'submitting'), revision: 1 });
  expect(store.snapshot(sid).questions[0].status).toBe('pending');
});

it('does not reopen a dismissed card on late events, history pages or reply errors', () => {
  const sid = 'dismissed';
  store.upsert({ ...question(sid, 0, 'dismissed'), revision: 1 });
  store.upsert({ ...question(sid, 0, 'pending'), revision: 1, error: 'late error' });
  store.replaceQuestions(sid, [question(sid, 0, 'pending')]);
  expect(store.snapshot(sid).questions[0].status).toBe('dismissed');
});
