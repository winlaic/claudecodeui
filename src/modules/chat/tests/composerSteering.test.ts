import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { api } from '@/shared/api';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { readDraftText, resetChatDrafts, writeDraftText } from '@/shared/chatDrafts';
import type { PermissionMode, Project, ProjectSession } from '@/shared/types';

/**
 * Steering: while a turn runs, the send menu's Steer row sends the message
 * into that turn (`chat.steer`) instead of queueing it until the turn ends.
 * The composer sends it, shows it as a card until the agent reads it, and
 * reconciles unread inputs across turn changes using their original identity.
 * Only actual delivery errors restore text for review.
 */

type StoredQueued = { content: string; options?: Record<string, unknown>; attachments: unknown[] };

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION: ProjectSession = { id: 'session-1' };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let queued: Map<string, StoredQueued>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

// The upload and queue endpoints, as the server implements them.
const fakeServer = async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const path = String(url);
  const method = init?.method ?? 'GET';
  const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};

  if (path.includes('/api/assets/files')) {
    const form = init?.body instanceof FormData ? init.body : new FormData();
    const files = form.getAll('files') as File[];
    return json({ attachments: files.map((file) => ({ name: file.name, path: `/uploads/${file.name}` })) });
  }
  if (path.endsWith('/api/user/drafts/queued-message') && method === 'POST') {
    const message = body.queuedMessage as StoredQueued;
    const queuedMessage = { content: message.content, options: message.options, attachments: message.attachments ?? [] };
    queued.set(String(body.scope), queuedMessage);
    return json({ success: true, queuedMessage, appended: false });
  }
  if (path.endsWith('/api/user/drafts') && method === 'GET') {
    return json({ success: true, drafts: [] });
  }
  return json([]);
};

type Props = {
  isLoading: boolean;
  supportsSteering: boolean;
  isConnected?: boolean;
  observedUserMessageIds?: string[];
  expectedTurnId?: string | null;
  routeSessionId?: string | null;
  enqueueNative?: Parameters<typeof useChatComposerState>[0]['enqueueNative'];
  submitNativeQueue?: Parameters<typeof useChatComposerState>[0]['submitNativeQueue'];
};

const render = (initialProps: Partial<Props> = {}) => {
  const sent: Array<Record<string, unknown>> = [];
  const followLatest = vi.fn();
  const addMessage = vi.fn();
  const onInputFailure = vi.fn();
  const view = renderHook(
    ({ isLoading, supportsSteering, isConnected, observedUserMessageIds, expectedTurnId, routeSessionId, enqueueNative, submitNativeQueue }: Props) => useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: SESSION,
      currentSessionId: SESSION.id ?? null,
      provider: 'claude',
      permissionMode: 'default',
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'model-1',
      currentProviderEffort: 'medium',
      isLoading,
      isConnected,
      observedUserMessageIds,
      expectedTurnId,
      routeSessionId,
      canAbortSession: true,
      tokenBudget: null,
      sendMessage: (message) => { sent.push(message as Record<string, unknown>); },
      supportsSteering,
      enqueueNative,
      submitNativeQueue,
      scrollToBottom: followLatest,
      addMessage,
      onInputFailure,
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }),
    { initialProps: { isLoading: true, supportsSteering: true, ...initialProps } },
  );
  return { view, sent, followLatest, addMessage, onInputFailure };
};

type View = ReturnType<typeof render>['view'];

/** Types the message and chooses Steer from the send menu. */
const steer = async (view: View, text: string, files: File[] = []) => {
  await act(async () => {
    view.result.current.setInput(text);
    view.result.current.setAttachedFiles(files);
  });
  await act(async () => {
    await view.result.current.handleSendMenuChoice('steer');
  });
};

/** Types the message and presses Enter. */
const submit = async (view: View, text: string) => {
  await act(async () => {
    view.result.current.setInput(text);
  });
  await act(async () => {
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
};

test('confirmed writer recovery resends the original wire message once, with its identity, settings and attachments', async () => {
  const { view, sent, addMessage } = render({ isLoading: false });
  const terminate = vi.spyOn(api.sessionWriterRecovery, 'terminate').mockResolvedValue(json({ success: true, data: { released: true } }));
  const attachment = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  act(() => view.result.current.setAttachedFiles([attachment]));
  await submit(view, 'original prompt');
  const frame = sent.find(message => message.type === 'chat.send')!;
  const options = frame.options as Record<string, unknown>;
  const messageId = String(options.messageId);
  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'refused', 'writer conflict', {
    code: 'CODEX_THREAD_WRITER_CONFLICT', details: { threadId: 'native-thread' },
  }));
  act(() => view.result.current.setInput('newer draft'));
  const pending = view.result.current.pendingInputs[0];
  await act(async () => { await view.result.current.retryWriterConflict(pending, 'confirmation-token'); });
  assert.deepEqual(terminate.mock.calls, [['session-1', 'confirmation-token']]);
  const sends = sent.filter(message => message.type === 'chat.send');
  assert.equal(sends.length, 2);
  assert.deepEqual(sends[1], { ...frame, options: { ...options, expectedThreadId: 'native-thread' } });
  assert.equal(view.result.current.input, 'newer draft');
  assert.equal(view.result.current.pendingInputs[0].status, 'sending');
  assert.equal(addMessage.mock.calls.length, 0);
  await assert.rejects(view.result.current.retryWriterConflict(pending, 'confirmation-token'));
  assert.equal(sends.length, 2);
  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'accepted'));
  assert.equal(addMessage.mock.calls.length, 1);
  assert.equal(view.result.current.pendingInputs.length, 0);
  terminate.mockRestore();
});

test('writer confirmation does not terminate or resend after a disconnect, or lose the input on a failed termination', async () => {
  const { view, sent } = render({ isLoading: false });
  const terminate = vi.spyOn(api.sessionWriterRecovery, 'terminate').mockResolvedValue(json({ success: false, error: 'writer changed' }, 409));
  await submit(view, 'preserve this');
  const frame = sent.find(message => message.type === 'chat.send')!;
  act(() => view.result.current.handleInputOutcome('session-1', String((frame.options as Record<string, unknown>).messageId), 'refused', 'writer conflict', {
    code: 'CODEX_THREAD_WRITER_CONFLICT', details: { threadId: 'native-thread' },
  }));
  const pending = view.result.current.pendingInputs[0];
  await act(async () => { await assert.rejects(view.result.current.retryWriterConflict(pending, 'token'), /writer changed/); });
  assert.equal(view.result.current.pendingInputs[0].status, 'failed');
  view.rerender({ isLoading: false, supportsSteering: true, isConnected: false });
  await assert.rejects(view.result.current.retryWriterConflict(pending, 'token'));
  assert.equal(terminate.mock.calls.length, 1);
  assert.equal(sent.filter(message => message.type === 'chat.send').length, 1);
  terminate.mockRestore();
});

const steerFrames = (sent: Array<Record<string, unknown>>) => sent.filter((frame) => frame.type === 'chat.steer');

test('a follow-up submitted with Enter resumes following the latest conversation content', async () => {
  const { view, sent, followLatest } = render();
  await submit(view, 'Continue with this detail');
  assert.equal(steerFrames(sent).length, 1);
  assert.equal(followLatest.mock.calls.length, 1);
});

test('an explicit native queue submission follows only after acceptance', async () => {
  const enqueueNative = vi.fn(async () => undefined);
  const { view, followLatest } = render({ enqueueNative });
  await act(async () => { view.result.current.setInput('Queue this instruction'); });
  await act(async () => { await view.result.current.handleSendMenuChoice('queue'); });
  assert.equal(enqueueNative.mock.calls.length, 1);
  assert.equal(followLatest.mock.calls.length, 1);
});

test('a rejected native queue stays in its submitted card', async () => {
  const enqueueNative = vi.fn(async () => { throw new Error('Queue unavailable'); });
  const { view, followLatest } = render({ enqueueNative });
  await act(async () => { view.result.current.setInput('Queue this instruction'); });
  await act(async () => { await view.result.current.handleSendMenuChoice('queue'); });
  assert.equal(followLatest.mock.calls.length, 1);
  assert.equal(view.result.current.pendingInputs[0].status, 'failed');
});

test('a failed queued input retains its native backend when the viewed conversation changes capabilities', async () => {
  const native = vi.fn<(sessionId: string, draft: { clientId?: string }) => Promise<void>>()
    .mockRejectedValueOnce(new Error('writer occupied')).mockResolvedValue(undefined);
  const { view } = render({ enqueueNative: native, submitNativeQueue: native });
  act(() => view.result.current.setInput('queue on Codex'));
  await act(async () => view.result.current.handleSendMenuChoice('queue'));
  const pending = view.result.current.pendingInputs[0];
  assert.equal(pending.status, 'failed');
  assert.equal(pending.queueBackend, 'native');
  view.rerender({ isLoading: false, supportsSteering: true, submitNativeQueue: native });
  await act(async () => view.result.current.retryPendingInput(pending));
  assert.equal(native.mock.calls.length, 2);
  assert.equal(native.mock.calls[0][1].clientId, native.mock.calls[1][1].clientId);
  assert.equal(view.result.current.pendingInputs.length, 0);
});

test.each([false, true])('an upload refusal keeps the draft and reports outside history (running: %s)', async (isLoading) => {
  const { view, sent, addMessage, onInputFailure } = render({ isLoading });
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
    String(url).includes('/api/assets/files') ? json({ error: 'Upload unavailable' }, 503) : fakeServer(url, init)));
  await act(async () => {
    view.result.current.setInput('def main():\n    print("hello")');
    view.result.current.setAttachedFiles([new File(['x'], 'notes.txt', { type: 'text/plain' })]);
  });
  await act(async () => { await view.result.current.handleSubmit({ preventDefault: () => undefined } as never); });
  assert.equal(view.result.current.input, 'def main():\n    print("hello")');
  assert.equal(view.result.current.attachedFiles.length, 1);
  assert.equal(view.result.current.pendingInputs.length, 0);
  assert.equal(sent.length, 0);
  assert.equal(addMessage.mock.calls.length, 0);
  assert.equal(onInputFailure.mock.calls.length, 0);
  const failure = view.result.current.uploadFailure;
  assert.ok(failure?.details instanceof Error);
  assert.match(failure.details.message, /Upload unavailable/);
  assert.equal(typeof failure.retry, 'function');
  act(() => failure.dismiss());
  assert.equal(view.result.current.uploadFailure, null);
});

test('a refused native queue reports outside history and retains its original input', async () => {
  const enqueueNative = vi.fn(async () => { throw new Error('Queue unavailable'); });
  const { view, addMessage, onInputFailure } = render({ enqueueNative });
  await act(async () => { view.result.current.setInput('Queue this instruction'); });
  await act(async () => { await view.result.current.handleSendMenuChoice('queue'); });
  assert.equal(view.result.current.input, '');
  assert.equal(view.result.current.pendingInputs[0].error, 'Queue unavailable');
  assert.equal(addMessage.mock.calls.length, 0);
  assert.deepEqual(onInputFailure.mock.calls, []);
});

beforeEach(async () => {
  queued = new Map();
  resetChatDrafts();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(fakeServer));
  await i18n.changeLanguage('en');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetChatDrafts();
  localStorage.clear();
});

test('Steer from the send menu sends the message into the running turn', async () => {
  const { view, sent } = render();

  await steer(view, 'use the other file', [new File(['x'], 'notes.txt', { type: 'text/plain' })]);

  const frames = steerFrames(sent);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].sessionId, 'session-1');
  assert.equal(frames[0].content, 'use the other file');
  assert.match(String(frames[0].messageId), UUID_PATTERN, 'the id becomes its transcript uuid');
  assert.deepEqual((frames[0].options as Record<string, unknown>).attachments, [{ name: 'notes.txt', path: '/uploads/notes.txt' }]);

  assert.equal(view.result.current.input, '', 'it leaves the composer like a sent message');
  assert.equal(view.result.current.attachedFiles.length, 0);
  assert.equal(queued.size, 0, 'nothing is queued');
  assert.equal(view.result.current.queuedDraft, null);
  assert.deepEqual(view.result.current.pendingInputs.map((steer) => [steer.content, steer.status]), [['use the other file', 'sending']]);
});

test('the card follows the message: accepted, then gone once the agent reads it', async () => {
  const { view, sent } = render();
  await steer(view, 'change course');
  const messageId = String(steerFrames(sent)[0].messageId);

  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'accepted'));
  assert.equal(view.result.current.pendingInputs[0]?.status, 'accepted');

  // Another user message (some other id) is not this one.
  act(() => view.result.current.handleInputOutcome('session-1', 'some-other-id', 'delivered'));
  assert.equal(view.result.current.pendingInputs.length, 1);

  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'delivered'));
  assert.deepEqual(view.result.current.pendingInputs, []);
});

test('a message with images is recognised by the parts its echo is split into', async () => {
  const { view, sent } = render();
  await steer(view, 'look at this');
  const messageId = String(steerFrames(sent)[0].messageId);

  act(() => view.result.current.handleInputOutcome('session-1', `${messageId}_text_0`, 'delivered'));
  assert.deepEqual(view.result.current.pendingInputs, []);
});

test('a refused steer stays failed until withdrawal appends it after the newer draft', async () => {
  const { view, sent } = render();
  await steer(view, 'one more thing');
  const messageId = String(steerFrames(sent)[0].messageId);
  await act(async () => { view.result.current.setInput('half-typed'); });

  await act(async () => {
    view.result.current.handleInputOutcome('session-1', messageId, 'refused');
  });
  assert.equal(view.result.current.pendingInputs[0].status, 'failed');
  assert.equal(view.result.current.input, 'half-typed');
  await act(async () => view.result.current.restorePendingInput(view.result.current.pendingInputs[0]));
  assert.deepEqual(view.result.current.pendingInputs, []);
  assert.equal(view.result.current.queuedDraft, null);
  assert.equal(view.result.current.input, 'half-typed\n\none more thing');
  assert.equal(sent.filter((frame) => frame.type === 'chat.send').length, 0);
});

test('an unread accepted message is reconciled after turn end without changing the newer draft', async () => {
  const { view, sent } = render();
  await steer(view, 'stop after this file');
  const messageId = String(steerFrames(sent)[0].messageId);
  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'accepted'));
  await act(async () => { view.result.current.setInput('typed since'); });

  // The user pressed stop before the agent reached a tool call.
  view.rerender({ isLoading: false, supportsSteering: true });

  assert.equal(view.result.current.pendingInputs[0]?.status, 'sending');
  assert.equal(view.result.current.input, 'typed since');
  assert.equal(steerFrames(sent).length, 2);
  assert.equal(steerFrames(sent)[1].messageId, messageId);
  assert.equal(steerFrames(sent)[1].reconcile, true);
  assert.equal(queued.size, 0);
});

test('a message the agent read before the run ended is not restored', async () => {
  const { view, sent } = render();
  await steer(view, 'noted');
  const messageId = String(steerFrames(sent)[0].messageId);
  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'accepted'));
  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'delivered'));

  view.rerender({ isLoading: false, supportsSteering: true });

  assert.equal(view.result.current.input, '');
});

test('ending a turn reconciles unread supplements and uploaded files in their original order', async () => {
  const { view, sent } = render();
  const firstFile = new File(['first'], 'first.txt', { type: 'text/plain' });
  const secondFile = new File(['second'], 'second.txt', { type: 'text/plain' });
  await steer(view, 'first supplement', [firstFile]);
  act(() => view.result.current.handleInputOutcome('session-1', String(steerFrames(sent)[0].messageId), 'accepted'));
  await steer(view, 'second supplement', [secondFile]);
  for (const frame of steerFrames(sent)) {
    act(() => view.result.current.handleInputOutcome('session-1', String(frame.messageId), 'accepted'));
  }
  await act(async () => { view.result.current.setInput('new draft'); });
  await act(async () => { view.rerender({ isLoading: false, supportsSteering: true }); });
  assert.equal(view.result.current.input, 'new draft');
  assert.deepEqual(view.result.current.attachedFiles, []);
  const recovered = steerFrames(sent).slice(2);
  assert.deepEqual(recovered.map(frame => frame.content), ['first supplement', 'second supplement']);
  assert.deepEqual(recovered.map(frame => frame.messageId), steerFrames(sent).slice(0, 2).map(frame => frame.messageId));
  assert.deepEqual(recovered.map(frame => (frame.options as Record<string, unknown>).attachments), [
    [{ name: 'first.txt', path: '/uploads/first.txt' }], [{ name: 'second.txt', path: '/uploads/second.txt' }],
  ]);
  assert.ok(recovered.every(frame => frame.reconcile === true));
});

test('Enter during a turn steers by default without creating a queued submission', async () => {
  const { view, sent } = render();
  await submit(view, 'after this');

  assert.equal(steerFrames(sent).length, 1);
  assert.equal(steerFrames(sent)[0].content, 'after this');
  assert.equal(queued.size, 0);
});

test('Queue remains an explicit send-menu choice while the provider supports steering', async () => {
  const { view, sent } = render();
  await act(async () => { view.result.current.setInput('after this'); });
  await act(async () => { await view.result.current.handleSendMenuChoice('queue'); });
  assert.equal(steerFrames(sent).length, 0);
  assert.equal(queued.get('session-1')?.content, 'after this');
});

test('a provider that cannot steer queues even when Steer is asked for', async () => {
  const { view, sent } = render({ supportsSteering: false });
  await steer(view, 'after this');

  assert.equal(steerFrames(sent).length, 0);
  assert.equal(queued.get('session-1')?.content, 'after this');
});

test('a slash command is a turn of its own, so Steer queues it', async () => {
  const { view, sent } = render();
  await steer(view, '/compact');

  assert.equal(steerFrames(sent).length, 0);
  assert.equal(queued.get('session-1')?.content, '/compact');
});

test('Steer chosen just as the turn ended starts an ordinary send', async () => {
  const { view, sent } = render({ isLoading: false });
  await steer(view, 'hello');

  assert.equal(steerFrames(sent).length, 0);
  assert.equal(sent.filter((frame) => frame.type === 'chat.send').length, 1);
  assert.equal(view.result.current.input, '');
});

test('disconnected steering retains a failed queue card and never emits a frame', async () => {
  const { view, sent } = render({ isConnected: false });
  await steer(view, 'preserve this supplement');
  assert.equal(view.result.current.input, '');
  assert.equal(view.result.current.pendingInputs[0].content, 'preserve this supplement');
  assert.equal(view.result.current.pendingInputs[0].status, 'failed');
  assert.equal(steerFrames(sent).length, 0);
  assert.equal(queued.size, 0);
});

test('an uncertain submission survives reload and waits for explicit receipt reconciliation', async () => {
  const first = render();
  await steer(first.view, 'supplement with uncertain receipt');
  const messageId = String(steerFrames(first.sent)[0].messageId);
  act(() => first.view.result.current.handleInputOutcome('session-1', messageId, 'unknown'));
  first.view.unmount();
  const restored = render();
  assert.equal(restored.view.result.current.pendingInputs[0]?.status, 'unknown');
  assert.equal(restored.view.result.current.pendingInputs[0]?.content, 'supplement with uncertain receipt');
  assert.equal(restored.sent.length, 0);
  act(() => restored.view.result.current.retryPendingInput(restored.view.result.current.pendingInputs[0]));
  assert.deepEqual(restored.sent[0], { type: 'chat.reconcile-input', sessionId: 'session-1', options: { messageId } });
  restored.view.rerender({ isLoading: true, supportsSteering: true, observedUserMessageIds: [messageId] });
  assert.deepEqual(restored.view.result.current.pendingInputs, []);
  assert.equal(steerFrames(restored.sent).length, 0);
});

test('native receipt preceding acknowledgement does not recreate its pending card', async () => {
  const { view, sent } = render();
  await steer(view, 'early native receipt');
  const messageId = String(steerFrames(sent)[0].messageId);
  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'delivered'));
  act(() => view.result.current.handleInputOutcome('session-1', messageId, 'accepted'));
  assert.deepEqual(view.result.current.pendingInputs, []);
});

test('steering follows the latest observed native turn after a rerender', async () => {
  const { view, sent } = render({ expectedTurnId: 'native-turn-1' });
  await steer(view, 'first supplement');
  act(() => view.result.current.handleInputOutcome('session-1', String(steerFrames(sent)[0].messageId), 'accepted'));
  view.rerender({ isLoading: true, supportsSteering: true, expectedTurnId: 'native-turn-2' });
  await steer(view, 'second supplement');
  assert.deepEqual(steerFrames(sent).map((frame) => frame.expectedTurnId), ['native-turn-1', 'native-turn-2']);
});

test('steering refuses an unresolved route before uploading and preserves the draft and files', async () => {
  const { view, sent } = render({ routeSessionId: 'session-b' });
  const file = new File(['x'], 'notes.txt', { type: 'text/plain' });
  await steer(view, 'supplement for B', [file]);
  assert.deepEqual(steerFrames(sent), []);
  assert.equal(view.result.current.input, 'supplement for B');
  assert.deepEqual(view.result.current.attachedFiles, [file]);
  assert.ok(!(fetch as ReturnType<typeof vi.fn>).mock.calls.some(([url]) => String(url).includes('/api/assets/files')));
});

for (const outcome of ['refused', 'turn-end'] as const) {
  test(`a ${outcome} restores A's supplement without changing B's draft while A remains bound`, async () => {
    const { view, sent } = render({ routeSessionId: 'session-1' });
    await steer(view, 'restore supplement for A');
    const messageId = String(steerFrames(sent)[0].messageId);
    act(() => view.result.current.handleInputOutcome('session-1', messageId, 'accepted'));
    writeDraftText('session-b', 'draft for B');
    await act(async () => {
      view.rerender({ isLoading: true, supportsSteering: true, routeSessionId: 'session-b' });
    });
    await act(async () => {
      if (outcome === 'refused') view.result.current.handleInputOutcome('session-1', messageId, 'refused');
      else view.rerender({ isLoading: false, supportsSteering: true, routeSessionId: 'session-b' });
    });
    assert.equal(view.result.current.input, 'draft for B');
    assert.equal(readDraftText('session-b'), 'draft for B');
    assert.equal(readDraftText('session-1'), '');
    await act(async () => {
      view.rerender({ isLoading: false, supportsSteering: true, routeSessionId: 'session-1' });
    });
    assert.equal(view.result.current.input, '');
    if (outcome === 'refused') {
      assert.equal(view.result.current.pendingInputs[0].status, 'failed');
      await act(async () => view.result.current.restorePendingInput(view.result.current.pendingInputs[0]));
      assert.equal(view.result.current.input, 'restore supplement for A');
    }
    else {
      assert.equal(steerFrames(sent).at(-1)?.messageId, messageId);
      assert.equal(steerFrames(sent).at(-1)?.reconcile, true);
      assert.equal(view.result.current.pendingInputs[0]?.sessionKey, 'session-1');
    }
  });
}
