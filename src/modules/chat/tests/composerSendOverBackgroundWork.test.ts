import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { clearQueuedMessage, readQueuedMessage } from '@/shared/chatDrafts';
import type * as ChatDrafts from '@/shared/chatDrafts';
import type { PermissionMode, Project, ProjectSession, LLMProvider } from '@/shared/types';

const { appendQueuedMessage } = vi.hoisted(() => ({ appendQueuedMessage: vi.fn() }));

vi.mock('@/shared/chatDrafts', async (importOriginal) => {
  const actual = await importOriginal<typeof ChatDrafts>();
  return {
    ...actual,
    appendQueuedMessage: (...args: Parameters<typeof actual.appendQueuedMessage>) => {
      appendQueuedMessage(...args);
      return actual.appendQueuedMessage(...args);
    },
  };
});

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION: ProjectSession = { id: 'session-1' };
const UPLOADED = { name: 'notes.txt', path: '/uploads/notes.txt', mimeType: 'text/plain', size: 5 };

const uploads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/api/assets/files'));

const render = (provider: LLMProvider = 'claude') => {
  const sent: Array<{ type: string; content?: string }> = [];
  const view = renderHook(() =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: SESSION,
      currentSessionId: SESSION.id,
      provider,
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'test-model',
      currentProviderEffort: 'medium',
      isLoading: false,
      canAbortSession: false,
      tokenBudget: null,
      sendMessage: (message) => { sent.push(message as { type: string }); },
      scrollToBottom: () => undefined,
      addMessage: () => undefined,
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }),
  );
  const sends = () => sent.filter((message) => message.type === 'chat.send');
  return { view, sends };
};

type View = ReturnType<typeof render>['view'];

const startSubmit = (view: View) => {
  let pending!: Promise<void>;
  act(() => {
    pending = view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
  return pending;
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).includes('/api/assets/files')) {
      return new Response(JSON.stringify({ attachments: [UPLOADED] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).includes('/api/user/drafts/queued-message') && init?.method === 'POST') {
      // Nothing else is queued: the server queues the message on its own.
      const { queuedMessage } = JSON.parse(String(init.body)) as { queuedMessage: unknown };
      return new Response(JSON.stringify({ success: true, queuedMessage, appended: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  // The drafts store is module state; a message queued by one test must not
  // be restored into the next one's composer.
  clearQueuedMessage(SESSION.id);
  appendQueuedMessage.mockReset();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

for (const provider of ['claude', 'codex'] as const) {
  test(`ordinary ${provider} submission sends directly without a foreground turn`, async () => {
    const { view, sends } = render(provider);
    await act(async () => { view.result.current.setInput('hello'); });
    await act(async () => { await view.result.current.handleSubmit({ preventDefault: () => undefined } as never); });
    assert.equal(sends().length, 1);
    assert.equal(sends()[0]?.content, 'hello');
    assert.equal(appendQueuedMessage.mock.calls.length, 0);
    assert.equal(view.result.current.input, '');
  });

  test(`explicit ${provider} queue intent persists uploaded files without a foreground turn`, async () => {
    const { view, sends } = render(provider);
    await act(async () => {
      view.result.current.setInput('hello');
      view.result.current.setAttachedFiles([new File(['notes'], 'notes.txt', { type: 'text/plain' })]);
    });
    await act(async () => { await view.result.current.handleSendMenuChoice('queue'); });
    assert.equal(sends().length, 0);
    assert.equal(uploads().length, 1);
    assert.equal(appendQueuedMessage.mock.calls.length, 1);
    assert.equal(appendQueuedMessage.mock.calls[0]?.[0], 'session-1');
    const stored = readQueuedMessage('session-1');
    assert.equal(stored?.content, 'hello');
    assert.deepEqual(stored?.attachments, [UPLOADED]);
    assert.equal(stored?.options?.model, 'test-model');
    assert.equal(view.result.current.queuedDraft?.content, 'hello');
    assert.equal(view.result.current.input, '');
    assert.equal(view.result.current.attachedFiles.length, 0);
  });
}

test('explicit Send remains a direct delivery choice', async () => {
  const { view, sends } = render();
  await act(async () => { view.result.current.setInput('hello'); });
  await act(async () => { await view.result.current.handleSendMenuChoice('send'); });
  assert.equal(sends().length, 1);
  assert.equal(appendQueuedMessage.mock.calls.length, 0);
});

test('a repeated submit during upload sends once and uploads once', async () => {
  let finishUpload!: () => void;
  vi.stubGlobal('fetch', vi.fn((url: RequestInfo | URL) => String(url).includes('/api/assets/files')
    ? new Promise<Response>(resolve => { finishUpload = () => resolve(new Response(JSON.stringify({ attachments: [UPLOADED] }), { status: 200, headers: { 'Content-Type': 'application/json' } })); })
    : Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }))));
  const { view, sends } = render();
  await act(async () => {
    view.result.current.setInput('hello');
    view.result.current.setAttachedFiles([new File(['notes'], 'notes.txt')]);
  });
  const first = startSubmit(view);
  await waitFor(() => assert.equal(uploads().length, 1));
  await act(async () => { await view.result.current.handleSubmit({ preventDefault: () => undefined } as never); });
  assert.equal(sends().length, 0);
  await act(async () => { finishUpload(); await first; });
  assert.equal(uploads().length, 1);
  assert.equal(sends().length, 1);
  assert.equal(view.result.current.input, '');
});
