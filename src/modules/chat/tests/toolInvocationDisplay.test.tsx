import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import '@/modules/i18n';
import { ToolRenderer } from '@/modules/chat/tools/ToolRenderer';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import { TranscriptRenderContext } from '@/modules/chat/context/TranscriptRenderContext';
import type { NormalizedMessage } from '@/shared/types';

const input = { title: 'Checking the mobile layout', code: 'await tab.getScreenshot();' };
const base = { sessionId: 'session', provider: 'codex' as const, timestamp: '2026-12-19T08:00:00Z' };
const call: NormalizedMessage = { ...base, id: 'call', kind: 'tool_use', toolId: 'call', toolName: 'mcp__cua_repl__js', toolInput: input };

function messageRows(output?: unknown, isError = false) {
  return normalizedToChatMessages([
    call,
    ...(output === undefined ? [] : [{ ...base, id: 'result', kind: 'tool_result' as const, toolId: 'call', content: JSON.stringify(output), isError }]),
  ]).map(message => <MessageComponent key={String(message.id)} message={message} prevMessage={null} provider="codex" createDiff={() => []} />);
}

describe('generic tool invocation cards', () => {
  it('combines the matched call and return into one title disclosure', () => {
    const { container } = render(<>{messageRows({ content: [{ type: 'text', text: 'Layout is ready' }] })}</>);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    const trigger = screen.getByRole('button', { name: input.title });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.lucide-monitor') !== null).toBe(true);
    expect(screen.queryByText(input.code)).toBeNull();
    expect(screen.queryByText('Output')).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(input.code)).toBeDefined();
    expect(screen.getByText('Layout is ready')).toBeDefined();
    expect(screen.getByText('js (cua_repl)')).toBeDefined();
    fireEvent.click(trigger);
    expect(screen.queryByText(input.code)).toBeNull();
  });

  it('preserves the open card when a pending call receives output', () => {
    const { rerender } = render(<>{messageRows()}</>);
    fireEvent.click(screen.getByRole('button', { name: /Checking the mobile layout/ }));
    expect(screen.getByText('Waiting for output…')).toBeDefined();
    rerender(<>{messageRows('Screenshot captured')}</>);
    expect(screen.getByText('Screenshot captured')).toBeDefined();
    expect(screen.getByRole('button', { name: input.title }).getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps failures inside the same card and marks the collapsed title', () => {
    render(<>{messageRows('Browser connection unavailable', true)}</>);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByText('Error')).toBeDefined();
    expect(screen.queryByText('Browser connection unavailable')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Checking the mobile layout/ }));
    expect(screen.getAllByText('Browser connection unavailable')).toHaveLength(1);
  });

  it('uses payload metadata for other providers and preserves extra parameters', () => {
    const { container } = render(<ToolRenderer toolName="custom_executor" mode="input"
      toolInput={{ title: 'Preparing a report', code: 'buildReport()', timeout: 30 }}
      toolResult={{ content: { rows: 4 }, isError: false }} />);
    expect(container.querySelector('.lucide-monitor') !== null).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Preparing a report' }));
    expect(screen.getByText('buildReport()')).toBeDefined();
    expect(screen.getByRole('region', { name: 'Input' }).textContent).toContain('"timeout": 30');
    expect(screen.getByRole('region', { name: 'Output' }).textContent).toContain('"rows": 4');
  });

  it('uses an operation summary for tools without titles or code', () => {
    const { container } = render(<ToolRenderer toolName="mcp__catalog__search" mode="input"
      toolInput={{ query: 'wireless keyboards' }} toolResult={{ content: 'Found 3 matches' }} />);
    expect(container.querySelector('.lucide-wrench') !== null).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'wireless keyboards' }));
    expect(screen.getByText('Found 3 matches')).toBeDefined();
  });

  it('renders a parameterless call with its tool name', () => {
    render(<ToolRenderer toolName="status_check" mode="input" toolInput={null} toolResult={{ content: '' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'status_check' }));
    expect(screen.getByText('No output')).toBeDefined();
  });

  it('unwraps dynamic/MCP envelopes and mounts images only when expanded', () => {
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
    const { container } = render(<>{messageRows([
      { type: 'inputText', text: JSON.stringify({ content: [{ type: 'text', text: '<script>literal tool output</script>' }, { type: 'image', mimeType: 'image/png', data }] }) },
      { type: 'inputImage', imageUrl: `data:image/png;base64,${data}` },
    ])}</>);
    expect(screen.queryByRole('img', { name: 'Tool output image' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: input.title }));
    expect(screen.getByText('<script>literal tool output</script>')).toBeDefined();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getAllByRole('img', { name: 'Tool output image' })).toHaveLength(2);
  });

  it('includes details in exports without requiring interaction', () => {
    render(<TranscriptRenderContext.Provider value={{ isExporting: true }}>{messageRows('Done')}</TranscriptRenderContext.Provider>);
    expect(screen.getByText(input.code)).toBeDefined();
    expect(screen.getByText('Done')).toBeDefined();
  });

  it('suppresses the separate result renderer', () => {
    const { container } = render(<ToolRenderer toolName="another_tool" toolInput={input} toolResult={{ content: 'Done' }} mode="result" />);
    expect(container.firstChild === null).toBe(true);
  });
});
