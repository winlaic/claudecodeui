import assert from 'node:assert/strict';

import { createRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import ChatComposer from '@/modules/chat/composer/ChatComposer';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { ComposerEditorHandle, SessionActivity } from '@/shared/types';
import * as useVoiceInputModule from '@/modules/chat/hooks/useVoiceInput';

type Props = ComponentProps<typeof ChatComposer>;
const BACKGROUND: SessionActivity = { statusText: null, canInterrupt: false, startedAt: 1, background: true, tasks: [] };
const props = (overrides: Partial<Props>): Props => ({
  pendingPermissionRequests: [], handlePermissionDecision: () => undefined, handleGrantToolPermission: () => ({ success: true }),
  activity: null, isLoading: false, onAbortSession: () => undefined, permissionMode: 'default', availablePermissionModes: ['default'],
  onSelectPermissionMode: () => undefined, providerLabel: 'Claude', effort: 'medium', availableEffortOptions: [],
  onSelectEffort: () => undefined, model: 'test-model', availableModelOptions: [], onSelectModel: () => undefined,
  modelsLoading: false, tokenBudget: null, onShowTokenUsage: () => undefined, slashCommandsCount: 0,
  onToggleCommandMenu: () => undefined, onSubmit: () => undefined, queuedDraft: null, isEditingSentMessage: false,
  onCancelEditMessage: () => undefined, scheduledMessages: [], onScheduleMessage: () => undefined,
  onCancelScheduledMessage: () => undefined, onEditQueuedDraft: () => undefined, onDeleteQueuedDraft: () => undefined,
  attachedFiles: [], onRemoveAttachment: () => undefined, attachmentRejections: [], onDismissAttachmentRejections: () => {},
  showFileDropdown: false, filteredFiles: [], selectedFileIndex: -1, onSelectFile: () => undefined,
  filteredCommands: [], selectedCommandIndex: -1, onCommandSelect: () => undefined, onCloseCommandMenu: () => undefined,
  isCommandMenuOpen: false, frequentCommands: [], getInputProps: () => ({}), openAttachmentPicker: () => undefined,
  inputElementRef: createRef<HTMLElement>(), editorScope: 'test-composer', mentionPaths: [], editorRef: createRef<ComposerEditorHandle>(),
  input: 'hello', onEditorChange: () => undefined, onEditorCursorChange: () => undefined,
  onEditorKeyDown: () => undefined, onEditorPaste: () => undefined, onInputExpandedChange: () => undefined,
  placeholder: 'Message', isInputExpanded: false, ...overrides,
});

beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }))));
afterEach(() => vi.unstubAllGlobals());

test('the composer puts utility actions above the input and attachment/model/send controls inside it', () => {
  render(<UiPreferencesProvider><ChatComposer {...props({})} /></UiPreferencesProvider>);
  const toolbar = document.querySelector('[data-slot="prompt-input-footer"]')!;
  const surface = document.querySelector('.composer-editor-surface')!;
  assert.ok(toolbar.compareDocumentPosition(surface) & Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(surface.querySelector('[data-slot="composer-attachment-trigger"]'));
  assert.ok(surface.querySelector('[data-slot="composer-input-trailing"] .composer-controls-menu'));
  assert.ok(surface.querySelector('.composer-send-primary'));
  assert.equal(screen.queryByRole('button', { name: 'Send options' }), null);
  assert.ok(screen.getByRole('button', { name: 'Show all commands' }));
});

test('the slash command trigger still closes on a second physical click', () => {
  function Composer() {
    const [open, setOpen] = useState(false);
    return <UiPreferencesProvider><ChatComposer {...props({ isCommandMenuOpen: open,
      onToggleCommandMenu: () => setOpen(value => !value), onCloseCommandMenu: () => setOpen(false),
    })} /></UiPreferencesProvider>;
  }
  render(<Composer />);
  const trigger = screen.getByRole('button', { name: 'Show all commands' });
  for (const expanded of ['true', 'false', 'true']) {
    fireEvent.pointerDown(trigger); fireEvent.mouseDown(trigger); fireEvent.click(trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), expanded);
  }
  fireEvent.pointerDown(document.body);
  fireEvent.pointerUp(document.body); fireEvent.click(document.body);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
});

test('an empty active turn keeps one-tap Stop; a non-interruptible turn disables it', () => {
  const onAbortSession = vi.fn();
  const renderComposer = (canAbortSession = true) => render(<UiPreferencesProvider><ChatComposer {...props({
    isLoading: true, onAbortSession, input: '', attachedFiles: [], canAbortSession,
  })} /></UiPreferencesProvider>);
  const view = renderComposer();
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  assert.equal(onAbortSession.mock.calls.length, 1);
  view.unmount();
  renderComposer(false);
  assert.ok((screen.getByRole('button', { name: 'Stop' }) as HTMLButtonElement).disabled);
  assert.equal(document.querySelector('.lg-context-menu-card'), null);
});

test('clicking the active primary action steers and keeps the context menu on that button', () => {
  const onSubmit = vi.fn();
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, supportsSteering: true,
    supportsSideQuestions: true, onSubmit })} /></UiPreferencesProvider>);
  const primary = screen.getByRole('button', { name: 'Steer' });
  fireEvent.click(primary);
  assert.equal(onSubmit.mock.calls.length, 1);
  assert.equal(document.querySelector('.composer-send-context')?.getAttribute('data-available'), 'true');
});

test('background input sends directly and the same button owns context options', () => {
  const onSubmit = vi.fn();
  render(<UiPreferencesProvider><ChatComposer {...props({ activity: BACKGROUND, supportsSideQuestions: true, onSubmit })} /></UiPreferencesProvider>);
  const primary = screen.getByRole('button', { name: 'Send' });
  fireEvent.submit(primary.closest('form')!);
  assert.equal(onSubmit.mock.calls.length, 1);
  assert.equal(document.querySelector('.composer-send-context')?.getAttribute('data-available'), 'true');
  assert.equal(screen.queryByRole('button', { name: 'Send options' }), null);
});

test('transcription cannot submit or abort the agent', () => {
  const onAbortSession = vi.fn();
  const spy = vi.spyOn(useVoiceInputModule, 'useVoiceInput').mockReturnValue({ state: 'transcribing', toggle: () => undefined, stop: () => undefined });
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, onAbortSession })} /></UiPreferencesProvider>);
  const button = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
  assert.ok(button.disabled);
  fireEvent.click(button);
  assert.equal(onAbortSession.mock.calls.length, 0);
  spy.mockRestore();
});
