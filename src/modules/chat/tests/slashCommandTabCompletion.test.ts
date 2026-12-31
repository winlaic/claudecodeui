import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import type { KeyboardEvent, RefObject } from 'react';

import type { ComposerEditorHandle, Project, SlashCommand } from '@/shared/types';

/**
 * Regression guard for keyboard selection in the slash-command palette:
 * Tab/arrows move the highlight, Enter confirms it, and Escape restores normal
 * input without changing the draft.
 */

const jsonResponse = (payload: unknown) => ({
  ok: true,
  json: async () => payload,
});

const listCommands = vi.fn();
const listSkills = vi.fn();

vi.mock('@/shared/api', () => ({
  api: {
    commands: { list: (...args: unknown[]) => listCommands(...args) },
    providers: { skills: (...args: unknown[]) => listSkills(...args) },
  },
}));

const { useSlashCommands } = await import('@/modules/chat/hooks/useSlashCommands');

const project: Project = {
  projectId: 'triage-repo',
  displayName: 'triage-repo',
  fullPath: '/home/triage/work/triage-repo',
};

const FIREWALL_COMMAND = '/firewall-reload';

const keyEvent = (key: string) => {
  let defaultPrevented = false;
  return {
    event: {
      key,
      preventDefault: () => {
        defaultPrevented = true;
      },
    } as unknown as KeyboardEvent<HTMLTextAreaElement>,
    wasPrevented: () => defaultPrevented,
  };
};

const setUp = async (typedInput: string, expectedNames = [FIREWALL_COMMAND]) => {
  const setInputCalls: string[] = [];
  const executedCommands: SlashCommand[] = [];
  const textarea = document.createElement('textarea');
  document.body.appendChild(textarea);
  const editorRef = { current: {
    focus: () => textarea.focus(), isFocused: () => document.activeElement === textarea, getText: () => textarea.value,
    getSelection: () => ({ from: textarea.selectionStart, to: textarea.selectionEnd, head: textarea.selectionEnd }),
    setSelection: (from: number, to = from) => textarea.setSelectionRange(from, to),
    getBounds: () => textarea.getBoundingClientRect(), getCompletionBoundary: () => 0,
  } } as RefObject<ComposerEditorHandle | null>;

  const { result, rerender } = renderHook(
    ({ input }: { input: string }) =>
      useSlashCommands({
        selectedProject: project,
        provider: 'claude',
        input,
        setInput: (value) => {
          setInputCalls.push(value as string);
        },
        editorRef,
        onExecuteCommand: (command) => {
          executedCommands.push(command);
        },
      }),
    { initialProps: { input: '' } },
  );

  await waitFor(() => assert.equal(result.current.slashCommandsCount, 3));

  // Mirror the composer: the textarea reports the typed text, then the hook is
  // told where the caret is so it can open and filter the menu.
  textarea.value = typedInput;
  textarea.setSelectionRange(typedInput.length, typedInput.length);
  rerender({ input: typedInput });
  act(() => {
    result.current.handleCommandInputChange(typedInput, typedInput.length);
  });

  await waitFor(() => {
    assert.equal(result.current.showCommandMenu, true);
    assert.deepEqual(
      result.current.filteredCommands.map((command) => command.name),
      expectedNames,
    );
    assert.equal(result.current.selectedCommandIndex, 0);
  });

  return { result, setInputCalls, executedCommands, textarea };
};

beforeEach(() => {
  localStorage.clear();
  listCommands.mockReset();
  listSkills.mockReset();
  listCommands.mockResolvedValue(
    jsonResponse({
      builtIn: [{ name: '/help', description: 'Show help', namespace: 'builtin' }],
      custom: [
        {
          name: FIREWALL_COMMAND,
          description: 'Reload the firewall on a host',
          namespace: 'project',
          path: '.claude/commands/firewall-reload.md',
        },
      ],
    }),
  );
  listSkills.mockResolvedValue(jsonResponse({
    success: true,
    data: {
      skills: [{
        name: 'skill-creator',
        command: '$skill-creator',
        description: 'Create or update a Codex skill',
        scope: 'system',
        sourcePath: '/Users/lxye/.codex/skills/.system/skill-creator/SKILL.md',
      }],
    },
  }));
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('slash command menu keyboard selection', () => {
  it('moves the selection on Tab without executing it', async () => {
    const { result, setInputCalls, executedCommands } = await setUp('/firewall-re');

    const tab = keyEvent('Tab');
    let handled = false;
    act(() => {
      handled = result.current.handleCommandMenuKeyDown(tab.event);
    });

    assert.equal(handled, true);
    assert.equal(tab.wasPrevented(), true);
    assert.equal(result.current.selectedCommandIndex, 0);
    assert.deepEqual(setInputCalls, []);
    assert.deepEqual(executedCommands, []);
    assert.equal(result.current.showCommandMenu, true);
  });

  it('still executes the highlighted command on Enter', async () => {
    const { result, setInputCalls, executedCommands } = await setUp('/firewall-re');

    const enter = keyEvent('Enter');
    let handled = false;
    act(() => {
      handled = result.current.handleCommandMenuKeyDown(enter.event);
    });

    assert.equal(handled, true);
    assert.equal(enter.wasPrevented(), true);
    assert.deepEqual(
      executedCommands.map((command) => command.name),
      [FIREWALL_COMMAND],
    );
    assert.deepEqual(setInputCalls, []);
  });

  it('fuzzy-matches a mistyped slash command name', async () => {
    const { result } = await setUp('/firewal-re');
    assert.deepEqual(result.current.filteredCommands.map(command => command.name), [FIREWALL_COMMAND]);
  });

  it('ignores command prefixes while searching and restores the matched prefix on selection', async () => {
    const { result, setInputCalls, executedCommands } = await setUp('/skc', ['$skill-creator']);

    const tab = keyEvent('Tab');
    act(() => {
      result.current.handleCommandMenuKeyDown(tab.event);
    });
    const enter = keyEvent('Enter');
    act(() => {
      result.current.handleCommandMenuKeyDown(enter.event);
    });

    assert.deepEqual(setInputCalls, ['$skill-creator ']);
    assert.deepEqual(executedCommands, []);
    assert.equal(result.current.showCommandMenu, false);
  });

  it('opens the same command search when the Codex prefix is typed directly', async () => {
    const { result } = await setUp('$skc', ['$skill-creator']);
    assert.deepEqual(result.current.filteredCommands.map(command => command.name), ['$skill-creator']);
  });

  it.each(['¥', '￥'])('accepts %s after whitespace and inserts the provider skill syntax', async prefix => {
    const { result, setInputCalls } = await setUp(`请使用 ${prefix}skc`, ['$skill-creator']);
    act(() => { result.current.handleCommandMenuKeyDown(keyEvent('Enter').event); });
    assert.deepEqual(setInputCalls, ['请使用 $skill-creator ']);
  });

  it('keeps a literal yuan amount when the menu is dismissed', async () => {
    const { result, setInputCalls } = await setUp('¥skc', ['$skill-creator']);
    act(() => { result.current.handleCommandInputChange('¥100', 4); });
    act(() => { result.current.handleCommandMenuKeyDown(keyEvent('Escape').event); });
    assert.equal(result.current.showCommandMenu, false);
    assert.deepEqual(setInputCalls, []);
  });

  it('closes the palette on Escape and leaves the draft unchanged', async () => {
    const { result, setInputCalls } = await setUp('/firewall-re');
    const escape = keyEvent('Escape');

    let handled = false;
    act(() => {
      handled = result.current.handleCommandMenuKeyDown(escape.event);
    });

    assert.equal(handled, true);
    assert.equal(escape.wasPrevented(), true);
    assert.equal(result.current.showCommandMenu, false);
    assert.deepEqual(setInputCalls, []);
  });
});
