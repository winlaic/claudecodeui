import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import '@/modules/i18n';
import { ToolRenderer } from '@/modules/chat/tools/ToolRenderer';
import { calculateDiff } from '@/modules/chat/utils/messageTransforms';
import ToolGroupContainer from '@/modules/chat/transcript/ToolGroupContainer';
import { groupConsecutiveTools, isToolGroupItem } from '@/modules/chat/utils/toolGrouping';
import { TranscriptRenderContext } from '@/modules/chat/context/TranscriptRenderContext';
import type { ChatMessage } from '@/shared/types';

describe('unified tool disclosures retain their interactions', () => {
  it('opens a shell command before output arrives and retains the choice when output arrives', () => {
    const props = { toolName: 'Bash', toolInput: { command: 'npm test', description: 'Run project tests' }, mode: 'input' as const };
    const { rerender } = render(<ToolRenderer {...props} toolStatus="in_progress" />);
    const header = screen.getByRole('button', { name: /Run project tests/ });
    expect(screen.queryByText('npm test')).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('npm test')).toBeDefined();
    expect(screen.getByText('Waiting for output…')).toBeDefined();
    rerender(<ToolRenderer {...props} toolResult={{ content: 'All tests passed' }} toolStatus="completed" />);
    expect(screen.getByText('All tests passed')).toBeDefined();
    expect(header.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(header);
    expect(screen.queryByText('All tests passed')).toBeNull();
  });

  it('preserves the file action separately from the diff disclosure', () => {
    const onFileOpen = vi.fn();
    render(<ToolRenderer toolName="Edit" toolInput={{ file_path: '/repo/app.ts', old_string: 'one', new_string: 'two' }}
      createDiff={calculateDiff} onFileOpen={onFileOpen} mode="input" toolResult={{ content: 'ok' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'app.ts' }));
    expect(onFileOpen).toHaveBeenCalledWith('/repo/app.ts', expect.objectContaining({ old_string: 'one', new_string: 'two' }));
    const disclosure = screen.getByRole('button', { name: /View edit diff for app.ts/ });
    expect(disclosure.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(disclosure);
    expect(disclosure.getAttribute('aria-expanded')).toBe('true');
    expect(onFileOpen).toHaveBeenCalledTimes(1);
  });

  it('reveals each command inside a consecutive tool group', () => {
    const messages: ChatMessage[] = ['one', 'two'].map((description, index) => ({
      id: String(index), type: 'assistant', isToolUse: true, toolName: 'Bash',
      toolInput: { command: `echo ${description}`, description }, toolResult: { content: description },
      timestamp: '2026-12-19T08:00:00Z',
    }));
    const [group] = groupConsecutiveTools(messages);
    if (!isToolGroupItem(group)) throw Error('Expected consecutive commands to form a group');
    const { container } = render(<ToolGroupContainer group={group} prevMessage={null} provider="codex"
      createDiff={calculateDiff} getMessageKey={message => String(message.id)} />);
    const header = container.querySelector('.chat-message.tool > button')!;
    expect(container.querySelector('.group\\/cmd')).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelectorAll('.group\\/cmd')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /one.*1 line/ }));
    expect(screen.getByText('echo one')).toBeDefined();
  });

  it.each([
    ['mcp__cua_repl__js', 'Computer interaction'],
    ['mcp__cua_repl__js_reset', 'Computer interaction'],
    ['mcp__node_repl__js', 'Run code'],
    ['mcp__example__run', 'Run code'],
  ])('groups %s calls while retaining individual code and output disclosures', (toolName, label) => {
    const messages: ChatMessage[] = ['First task', 'Second task'].map((title, index) => ({
      id: String(index), type: 'assistant', isToolUse: true, toolName,
      toolInput: JSON.stringify({ title, code: `run(${index})` }),
      toolResult: { content: `Result ${index}` }, timestamp: '2026-12-19T08:00:00Z',
    }));
    const [group] = groupConsecutiveTools(messages);
    if (!isToolGroupItem(group)) throw Error('Expected consecutive invocations to form a group');
    const { container, rerender } = render(<ToolGroupContainer group={group} prevMessage={null} provider="codex"
      createDiff={calculateDiff} getMessageKey={message => String(message.id)} />);
    const header = container.querySelector('.chat-message.tool > button')!;
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(header.querySelector('.lucide-monitor')).not.toBeNull();
    expect(header.textContent).toContain(label);
    expect(header.textContent).not.toContain(toolName);
    expect(header.textContent).toContain('x2');
    expect(header.textContent).toContain('First task, Second task');
    expect(container.querySelector('.group\\/invocation')).toBeNull();

    fireEvent.click(header);
    expect(container.querySelectorAll('.group\\/invocation')).toHaveLength(2);
    expect(screen.queryByText('Codex')).toBeNull();
    expect(screen.queryByText('run(0)')).toBeNull();
    expect(screen.queryByText('Result 0')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'First task' }));
    expect(screen.getByText('run(0)')).toBeDefined();
    expect(screen.getByText('Result 0')).toBeDefined();
    expect(screen.queryByText('run(1)')).toBeNull();
    expect(screen.queryByText('Result 1')).toBeNull();

    // A new result projection must update the matching invocation inside the group.
    const [updated] = groupConsecutiveTools([messages[0], { ...messages[1], toolResult: { content: 'Updated result' } }]);
    if (!isToolGroupItem(updated)) throw Error('Expected the group to survive a result update');
    rerender(<ToolGroupContainer group={updated} prevMessage={null} provider="codex"
      createDiff={calculateDiff} getMessageKey={message => String(message.id)} />);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('run(0)')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Second task' }));
    expect(screen.getByText('run(1)')).toBeDefined();
    expect(screen.getByText('Updated result')).toBeDefined();

    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('run(0)')).toBeNull();
  });

  it('gives other generic tool groups a readable label while retaining their identity', () => {
    const messages: ChatMessage[] = ['one', 'two'].map((query, index) => ({
      id: String(index), type: 'assistant', isToolUse: true, toolName: 'mcp__catalog__search',
      toolInput: { query }, timestamp: '2026-12-19T08:00:00Z',
    }));
    const [group] = groupConsecutiveTools(messages);
    if (!isToolGroupItem(group)) throw Error('Expected a tool group');
    const { container } = render(<ToolGroupContainer group={group} prevMessage={null} provider="codex"
      createDiff={calculateDiff} getMessageKey={message => String(message.id)} />);
    const header = container.querySelector('.chat-message.tool > button')!;
    expect(header.textContent).toContain('Tool calls');
    expect(header.getAttribute('title')).toBe('search (catalog)');
    expect(header.querySelector('.lucide-wrench')).not.toBeNull();
  });

  it('exports code and output from every grouped invocation', () => {
    const messages: ChatMessage[] = [0, 1].map(index => ({
      id: String(index), type: 'assistant', isToolUse: true, toolName: 'mcp__example__run',
      toolInput: { title: `Task ${index}`, code: `run(${index})` },
      toolResult: { content: `Result ${index}` }, timestamp: '2026-12-19T08:00:00Z',
    }));
    const [group] = groupConsecutiveTools(messages);
    if (!isToolGroupItem(group)) throw Error('Expected consecutive invocations to form a group');
    render(<TranscriptRenderContext.Provider value={{ isExporting: true }}>
      <ToolGroupContainer group={group} prevMessage={null} provider="codex"
        createDiff={calculateDiff} getMessageKey={message => String(message.id)} />
    </TranscriptRenderContext.Provider>);
    for (const index of [0, 1]) {
      expect(screen.getByText(`run(${index})`)).toBeDefined();
      expect(screen.getByText(`Result ${index}`)).toBeDefined();
    }
  });

  it('exports full shell output without a viewport height cap', () => {
    const { container } = render(<TranscriptRenderContext.Provider value={{ isExporting: true }}>
      <ToolRenderer toolName="Bash" toolInput={{ command: 'npm test', description: 'Run tests' }}
        toolResult={{ content: 'Result' }} mode="input" />
    </TranscriptRenderContext.Provider>);
    expect(screen.getByText('npm test')).toBeDefined();
    expect(screen.getByText('Result')).toBeDefined();
    expect(container.querySelector('pre.max-h-80')).toBeNull();
  });
});
