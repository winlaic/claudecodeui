import assert from 'node:assert/strict';

import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { test } from 'vitest';

import '@/modules/i18n';
import ActivityIndicator from '@/modules/chat/composer/ActivityIndicator';
import type { BackgroundTaskSummary, SessionActivity } from '@/shared/types';

/**
 * Background work is presented by the composer icon. The informational
 * status tab is reserved for a foreground response, including its exit animation.
 */

const task = (overrides: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary => ({
  taskId: 'wxkj4kcvd',
  toolUseId: 'toolu_workflow_1',
  taskType: 'local_workflow',
  description: 'Audit the frontend',
  workflowName: 'frontend-architecture-audit',
  startedAt: Date.now() - 65_000,
  ...overrides,
});

const backgroundActivity = (tasks: BackgroundTaskSummary[]): SessionActivity => ({
  statusText: null,
  canInterrupt: false,
  startedAt: Math.min(...tasks.map((entry) => entry.startedAt)),
  background: true,
  tasks,
});

test('a background-only workflow does not create another status tab', () => {
  const { container } = render(<ActivityIndicator activity={backgroundActivity([task()])} />);

  assert.equal(container.textContent, '');
  assert.equal(screen.queryByRole('button', { name: 'Stop' }) === null, true);
  assert.equal(container.querySelector('.chat-activity-tab') === null, true);
});

test('agents, commands and nested background work do not create status tabs', () => {
  const agent = render(
    <ActivityIndicator activity={backgroundActivity([task({ taskType: 'local_agent', description: 'Survey the repo', workflowName: undefined })])} />,
  );
  assert.equal(agent.container.textContent, '');
  agent.unmount();

  const command = render(
    <ActivityIndicator activity={backgroundActivity([task({ taskType: 'local_bash', description: 'npm test', workflowName: undefined })])} />,
  );
  assert.equal(command.container.textContent, '');
  command.unmount();

  const several = render(
    <ActivityIndicator activity={backgroundActivity([task(), task({ taskId: 'b5xsbzu5k', toolUseId: 'toolu_bash_1', taskType: 'local_bash' })])} />,
  );
  assert.equal(several.container.textContent, '');
  several.unmount();

  // A workflow agent's own backgrounded command is listed (it can be stopped)
  // but it is the agent's business, not a second task of the session's.
  const nested = render(
    <ActivityIndicator activity={backgroundActivity([task(), task({ taskId: 'b5xsbzu5k', toolUseId: 'toolu_bash_1', taskType: 'local_bash', nested: true })])} />,
  );
  assert.equal(nested.container.textContent, '');
});

test('a response in flight shows status and the primary dot without a duplicate Stop button', () => {
  const { container } = render(
    <ActivityIndicator
      activity={{ statusText: 'Thinking', canInterrupt: true, startedAt: Date.now() }}
    />,
  );

  assert.equal(screen.queryByRole('button', { name: 'Stop' }) === null, true);
  assert.match(container.textContent ?? '', /Thinking…/);
  assert.ok(container.querySelector('.bg-primary'));
  assert.equal(container.querySelector('.bg-purple-500') === null, true);
});

test('finishing a foreground response into background work dismisses the status tab', async () => {
  const foreground: SessionActivity = { statusText: 'Thinking', canInterrupt: true, startedAt: Date.now() };
  const { container, rerender } = render(<ActivityIndicator activity={foreground} />);
  rerender(<ActivityIndicator activity={{ ...foreground, background: true, canInterrupt: false }} />);
  assert.equal(container.querySelector('.bg-purple-500') === null, true);
  // Poll a boolean so an expected intermediate failure never inspects React's DOM/fiber graph.
  await waitFor(() => assert.equal(container.querySelector('.chat-activity-tab') === null, true));
});
