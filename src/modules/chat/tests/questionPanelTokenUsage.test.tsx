import assert from 'node:assert/strict';

import { createRef } from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import type { ComposerEditorHandle } from '@/shared/types';
import '@/modules/i18n';
import ChatComposer from '@/modules/chat/composer/ChatComposer';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';

/**
 * A question from the agent replaces the input box, which is where the token
 * usage normally sits. The answer often depends on how much context is left,
 * so the usage button must stay on screen, and still open its details, while
 * the question panel is up.
 *
 * Every prop below is a stub of the composer's current interface; only
 * `pendingPermissionRequests` and `tokenBudget` matter here.
 */

type Props = ComponentProps<typeof ChatComposer>;

const QUESTION_REQUEST = {
  requestId: 'question-1',
  toolName: 'AskUserQuestion',
  input: {
    questions: [
      {
        question: 'Which way should we go?',
        header: 'Approach',
        multiSelect: false,
        options: [
          { label: 'Left', description: 'Go left' },
          { label: 'Right', description: 'Go right' },
        ],
      },
    ],
  },
} as Props['pendingPermissionRequests'][number];

const props = (overrides: Partial<Props>): Props => ({
  pendingPermissionRequests: [],
  handlePermissionDecision: () => undefined,
  handleGrantToolPermission: () => ({ success: true }),
  activity: null,
  isLoading: false,
  onAbortSession: () => undefined,
  permissionMode: 'default',
  availablePermissionModes: ['default'],
  onSelectPermissionMode: () => undefined,
  providerLabel: 'Claude',
  effort: 'medium',
  availableEffortOptions: [],
  onSelectEffort: () => undefined,
  model: 'test-model',
  availableModelOptions: [],
  onSelectModel: () => undefined,
  modelsLoading: false,
  tokenBudget: { used: 42_000, total: 200_000 },
  slashCommandsCount: 0,
  onToggleCommandMenu: () => undefined,
  onSubmit: () => undefined,
  queuedDraft: null,
  isEditingSentMessage: false,
  onCancelEditMessage: () => undefined,
  scheduledMessages: [],
  onScheduleMessage: () => undefined,
  onCancelScheduledMessage: () => undefined,
  onEditQueuedDraft: () => undefined,
  onDeleteQueuedDraft: () => undefined,
  attachedFiles: [],
  onRemoveAttachment: () => undefined,
  attachmentRejections: [],
  onDismissAttachmentRejections: () => {},
  showFileDropdown: false,
  isFileDropdownLoading: false,
  filteredFiles: [],
  selectedFileIndex: -1,
  onSelectFile: () => undefined,
  filteredCommands: [],
  selectedCommandIndex: -1,
  onCommandSelect: () => undefined,
  onCloseCommandMenu: () => undefined,
  isCommandMenuOpen: false,
  frequentCommands: [],
  getInputProps: () => ({}),
  openAttachmentPicker: () => undefined,
  inputElementRef: createRef<HTMLElement>(),
  editorScope: 'test-composer',
  mentionPaths: [],
  editorRef: createRef<ComposerEditorHandle>(),
  input: '',
  onEditorChange: () => undefined,
  onEditorCursorChange: () => undefined,
  onEditorKeyDown: () => undefined,
  onEditorPaste: () => undefined,
  onInputExpandedChange: () => undefined,
  placeholder: 'Message',
  isInputExpanded: false,
  ...overrides,
});

const tokenUsageButtons = () => screen.queryAllByRole('button', { name: /Context usage/ });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('no question pending: the token usage sits in the input box, once', () => {
  render(<UiPreferencesProvider><ChatComposer {...props({})} /></UiPreferencesProvider>);

  assert.ok(document.querySelector('[data-slot="prompt-input-editor"]') !== null, 'the input is there');
  assert.equal(tokenUsageButtons().length, 1);
});

test('question pending: the input is gone but the token usage stays and opens the breakdown', async () => {
  render(
    <UiPreferencesProvider>
      <ChatComposer {...props({ pendingPermissionRequests: [QUESTION_REQUEST] })} />
    </UiPreferencesProvider>,
  );

  assert.ok(screen.queryByText('Which way should we go?') !== null, 'the question panel is shown');
  assert.equal(document.querySelector('[data-slot="prompt-input-textarea"]'), null, 'the input is replaced by the question');
  const buttons = tokenUsageButtons();
  assert.equal(buttons.length, 1, 'token usage is still on screen, once');
  assert.ok(buttons[0].textContent?.includes('42k / 200k'), 'it preserves the context counts');

  fireEvent.click(buttons[0]);

  assert.ok(await screen.findByRole('progressbar'), 'clicking it opens the context details');
  assert.ok(screen.getByRole('dialog').textContent?.includes('42k'), 'the breakdown still shows used tokens');
});
