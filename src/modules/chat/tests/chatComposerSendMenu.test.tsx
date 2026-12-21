import type { ComposerEditorHandle } from '@/shared/types';
import assert from 'node:assert/strict';

import { createRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import ChatComposer from '@/modules/chat/composer/ChatComposer';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { SessionActivity } from '@/shared/types';
import * as useVoiceInputModule from '@/modules/chat/hooks/useVoiceInput';

/**
 * Where the composer draws the send menu: next to the direct send button while a
 * turn is written or only background work runs, never while idle. Stop in the
 * menu is the existing abort.
 *
 * Every prop below is a stub of the composer's current interface; only
 * `isLoading`, `activity`, `input` and `onAbortSession` matter here.
 */

type Props = ComponentProps<typeof ChatComposer>;

const BACKGROUND: SessionActivity = { statusText: null, canInterrupt: false, startedAt: 1, background: true, tasks: [] };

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
  tokenBudget: null,
  onShowTokenUsage: () => undefined,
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
  input: 'hello',
  onEditorChange: () => undefined,
  onEditorCursorChange: () => undefined,
  onEditorKeyDown: () => undefined,
  onEditorPaste: () => undefined,
  onInputExpandedChange: () => undefined,
  placeholder: 'Message',
  isInputExpanded: false,
  ...overrides,
});

const hasMenuTrigger = () => screen.queryByRole('button', { name: 'Send options' }) !== null;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('idle: the plain send button, and no send menu', () => {
  render(<UiPreferencesProvider><ChatComposer {...props({})} /></UiPreferencesProvider>);

  assert.ok(screen.queryByRole('button', { name: 'Send' }) !== null, 'the send button is there');
  assert.ok(!hasMenuTrigger(), 'no menu while nothing runs');
});

test('the slash command trigger closes on a second physical click instead of reopening', () => {
  function Composer() {
    // Mirror ChatInterface's controlled command menu so outside-close and toggle can race.
    const [open, setOpen] = useState(false);
    return <UiPreferencesProvider><ChatComposer {...props({ isCommandMenuOpen: open,
      onToggleCommandMenu: () => setOpen(value => !value), onCloseCommandMenu: () => setOpen(false),
    })} /></UiPreferencesProvider>;
  }
  render(<Composer />);
  const trigger = screen.getByRole('button', { name: 'Show all commands' });
  assert.ok(trigger.querySelector('.lucide-square-slash'));
  for (const expanded of ['true', 'false', 'true']) {
    fireEvent.pointerDown(trigger);
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), expanded);
  }
  fireEvent.mouseDown(document.body);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
});

test('turn running, composer empty: the primary Stop button aborts once without opening the menu', () => {
  const onAbortSession = vi.fn();
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, activity: { statusText: 'Thinking', canInterrupt: true, startedAt: Date.now() }, onAbortSession, input: '', attachedFiles: [] })} /></UiPreferencesProvider>);

  assert.ok(!hasMenuTrigger(), 'an empty running composer shows only Stop');
  const stop = screen.getByRole('button', { name: 'Stop' });
  assert.equal(onAbortSession.mock.calls.length, 0);

  fireEvent.click(stop);

  assert.equal(onAbortSession.mock.calls.length, 1, 'one tap aborts the turn');
});

// CodeRabbit: the menu's Stop row was disabled by `canAbortSession` in the
// previous commit, but the one-tap Stop button shown with an empty composer
// predates it and never got the same check, so it stayed enabled and called
// `onAbortSession` while that turn could not actually be interrupted — a tap
// that reaches the handler and does nothing.
test('turn running, composer empty, cannot be interrupted: the one-tap Stop button is disabled', () => {
  const onAbortSession = vi.fn();
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, onAbortSession, input: '', attachedFiles: [], canAbortSession: false })} /></UiPreferencesProvider>);

  assert.ok(!hasMenuTrigger(), 'an empty running composer shows only Stop');
  const stop = screen.getByRole('button', { name: 'Stop' });
  assert.ok((stop as HTMLButtonElement).disabled, 'disabled like the menu row would be');

  fireEvent.click(stop);

  assert.equal(onAbortSession.mock.calls.length, 0, 'a disabled Stop button does nothing');
});

test('background work, composer empty: the submit button is disabled', () => {
  render(<UiPreferencesProvider><ChatComposer {...props({ activity: BACKGROUND, input: '', attachedFiles: [] })} /></UiPreferencesProvider>);

  assert.ok(!hasMenuTrigger(), 'background work with no input shows no menu');
  const submit = screen.getByRole('button', { name: 'Send' });
  assert.ok((submit as HTMLButtonElement).disabled, 'disabled with nothing to send');
});

test('turn running, transcribing: the plain submit button is disabled, so a tap cannot abort the turn', () => {
  // Transcribing draws the same spinner as a running turn, but it is not a
  // turn: a tap on the spinner must not reach `onAbortSession`, which the
  // `isLoading` branch below would otherwise wire up.
  const onAbortSession = vi.fn();
  const spy = vi.spyOn(useVoiceInputModule, 'useVoiceInput').mockReturnValue({
    state: 'transcribing',
    toggle: () => undefined,
    stop: () => undefined,
  });

  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, onAbortSession })} /></UiPreferencesProvider>);

  assert.ok(!hasMenuTrigger(), 'transcribing keeps the plain button, not the menu');
  const submit = screen.getByRole('button', { name: 'Send' });
  assert.ok((submit as HTMLButtonElement).disabled, 'disabled while transcribing, even though a turn is running');

  fireEvent.click(submit);
  assert.equal(onAbortSession.mock.calls.length, 0, 'a tap on the disabled spinner cannot end the turn');

  spy.mockRestore();
});

test('while a turn is written the send button has a separate menu, and its Stop is the existing abort', () => {
  const onAbortSession = vi.fn();
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, onAbortSession })} /></UiPreferencesProvider>);

  const trigger = screen.queryByRole('button', { name: 'Send options' });
  assert.ok(trigger !== null, 'the menu accompanies the direct send button');
  assert.equal(onAbortSession.mock.calls.length, 0);

  fireEvent.click(trigger);
  const stop = Array.from(screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    .find((row) => (row.textContent ?? '').startsWith('Stop'));
  assert.ok(stop, 'the menu has a Stop row');
  fireEvent.click(stop);

  assert.equal(onAbortSession.mock.calls.length, 1, 'Stop calls the existing abort once');
});

// CodeRabbit comment 4478109479: the menu's Stop row stayed enabled even
// when the session could not be interrupted, because `ChatComposer` never
// received `canAbortSession` to forward to the menu. Clicking it looked
// actionable but did nothing, since `handleAbortSession` already no-ops in
// that case.
test('turn running, cannot be interrupted: the menu Stop row is disabled', () => {
  const onAbortSession = vi.fn();
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, onAbortSession, canAbortSession: false })} /></UiPreferencesProvider>);

  const trigger = screen.getByRole('button', { name: 'Send options' });
  fireEvent.click(trigger);
  const stop = Array.from(screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    .find((row) => (row.textContent ?? '').startsWith('Stop'));
  assert.ok(stop, 'the menu has a Stop row');
  assert.ok((stop as HTMLButtonElement).disabled || stop?.getAttribute('aria-disabled') === 'true', 'Stop is disabled');

  fireEvent.click(stop as HTMLElement);
  assert.equal(onAbortSession.mock.calls.length, 0, 'a disabled Stop row does nothing');
});

test('while only background work runs the send button has a menu ending in Send', () => {
  render(<UiPreferencesProvider><ChatComposer {...props({ activity: BACKGROUND })} /></UiPreferencesProvider>);

  const trigger = screen.queryByRole('button', { name: 'Send options' });
  assert.ok(trigger !== null, 'the menu accompanies the direct send button');
  fireEvent.click(trigger);

  const labels = Array.from(screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    .map((row) => row.textContent ?? '');
  assert.ok(labels.at(-1)?.startsWith('Send'), `Send is last, got: ${labels.join(' | ')}`);
});

test('turn running, input present: the menu offers Queue, Side question, Stop in that order', () => {
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, supportsSideQuestions: true })} /></UiPreferencesProvider>);

  const trigger = screen.getByRole('button', { name: 'Send options' });
  fireEvent.click(trigger);

  const labels = Array.from(screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    .map((row) => row.textContent ?? '');
  assert.equal(labels.length, 3, `Queue, Side question, Stop, got: ${labels.join(' | ')}`);
  assert.ok(labels[0]?.startsWith('Queue'), `first row is Queue, got: ${labels.join(' | ')}`);
  assert.ok(labels[1]?.startsWith('Side question'), `second row is Side question, got: ${labels.join(' | ')}`);
  assert.ok(labels[2]?.startsWith('Stop'), `third row is Stop, got: ${labels.join(' | ')}`);
});

test('the side-question shortcut hint shows for a fine pointer with hover, not by screen width', () => {
  // A landscape phone is wide enough for `sm:`, but has neither hover nor a
  // fine pointer, so the hint must gate on `(hover: hover) and (pointer: fine)`
  // rather than a breakpoint.
  render(<UiPreferencesProvider><ChatComposer {...props({ isLoading: true, supportsSideQuestions: true })} /></UiPreferencesProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Send options' }));

  const hint = screen.getByText(/⌥↵|Alt\+↵/);
  assert.ok(
    hint.className.includes('[@media(hover:hover)_and_(pointer:fine)]:inline-block'),
    `expected the hover/fine-pointer gate, got: ${hint.className}`,
  );
  assert.ok(!hint.className.includes('sm:inline-block'), `expected no width-based gate, got: ${hint.className}`);
});

test('background work, input present: the menu offers Queue, Side question, Send in that order', () => {
  render(<UiPreferencesProvider><ChatComposer {...props({ activity: BACKGROUND, supportsSideQuestions: true })} /></UiPreferencesProvider>);

  const trigger = screen.getByRole('button', { name: 'Send options' });
  fireEvent.click(trigger);

  const labels = Array.from(screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    .map((row) => row.textContent ?? '');
  assert.equal(labels.length, 3, `Queue, Side question, Send, got: ${labels.join(' | ')}`);
  assert.ok(labels[0]?.startsWith('Queue'), `first row is Queue, got: ${labels.join(' | ')}`);
  assert.ok(labels[1]?.startsWith('Side question'), `second row is Side question, got: ${labels.join(' | ')}`);
  assert.ok(labels[2]?.startsWith('Send'), `third row is Send, got: ${labels.join(' | ')}`);
});

// The capability gate has to travel: every component defaults
// `supportsSideQuestions` to false, so a composer that never hands the flag on
// would silently drop side questions for every provider. These pin that
// `ChatComposer` passes it to its send menu and its background-send dialog.

const menuLabels = () => Array.from(screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]'))
  .map((row) => row.textContent ?? '');

for (const [state, overrides] of [
  ['while a turn is written', { isLoading: true }],
  ['while only background work runs', { activity: BACKGROUND }],
] as const) {
  test(`${state}, supportsSideQuestions true reaches the menu as a side-question row`, () => {
    render(<UiPreferencesProvider><ChatComposer {...props({ ...overrides, supportsSideQuestions: true })} /></UiPreferencesProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Send options' }));

    assert.ok(menuLabels().some((label) => label.startsWith('Side question')), `got: ${menuLabels().join(' | ')}`);
  });

  test(`${state}, supportsSideQuestions false leaves the side-question row out of the menu`, () => {
    render(<UiPreferencesProvider><ChatComposer {...props({ ...overrides, supportsSideQuestions: false })} /></UiPreferencesProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Send options' }));

    assert.equal(menuLabels().length, 2, `only the two session choices, got: ${menuLabels().join(' | ')}`);
    assert.ok(!menuLabels().some((label) => label.startsWith('Side question')));
  });
}
