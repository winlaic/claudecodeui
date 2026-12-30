import { expect, it } from 'vitest';

import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import { groupTurnAgents } from '@/modules/chat/utils/agentGroups';
import type { NormalizedMessage, SubagentInfo } from '@/shared/types';

function agent(id: string, child: string, action: string, status: SubagentInfo['status'], turn = 'first'): NormalizedMessage {
  return {
    id, toolId: id, kind: 'tool_use', provider: 'codex', sessionId: 'chat', timestamp: '2026-12-30T00:00:00Z',
    toolName: 'Task', subagent: {
      id: child, action, status,
      name: action === 'started' ? child : undefined,
      description: action === 'spawnAgent' ? 'Investigate' : undefined,
      nativeHistory: { sourceThreadId: 'parent', sourceTurnId: turn, sourceItemId: id, childThreadId: child },
    },
  };
}

it('deduplicates agent notifications and waits without mutating the cached assignment', () => {
  const launch = agent('a', 'Atlas', 'spawnAgent', 'running');
  const rows = normalizedToChatMessages([
    launch, agent('b', 'Nova', 'started', 'running'),
    agent('started-a', 'Atlas', 'started', 'running'),
    { id: 'output', kind: 'text', sessionId: 'chat', provider: 'codex', timestamp: launch.timestamp, parentToolUseId: 'started-a', role: 'assistant', content: 'result' },
    agent('done-a', 'Atlas', 'completed', 'completed'),
    agent('wait-a', 'Atlas', 'wait', 'running'), agent('wait-b', 'Nova', 'wait', 'failed'),
  ]);
  expect(rows).toHaveLength(2);
  expect(rows[0].subagent).toMatchObject({ name: 'Atlas', description: 'Investigate', status: 'completed', nativeHistory: { sourceItemId: 'a' } });
  expect(rows[0].subagentActivity?.[0]?.content).toBe('result');
  expect(rows[1].subagent?.status).toBe('failed');
  expect(groupTurnAgents(rows).map(row => row.agentGroup?.length)).toEqual([2]);
  expect(normalizedToChatMessages([launch])[0].subagent?.status).toBe('running');
});

it('keeps parent turns separate, reopens explicit follow-ups and leaves unrelated rows intact', () => {
  const rows = normalizedToChatMessages([
    agent('a', 'Atlas', 'completed', 'completed'),
    agent('b', 'Atlas', 'followupTask', 'running'),
    { id: 'note', kind: 'text', sessionId: 'chat', provider: 'codex', timestamp: '2026-12-30T00:00:01Z', role: 'assistant', content: 'note' },
    agent('c', 'Atlas', 'interrupted', 'stopped', 'second'),
  ]);
  const grouped = groupTurnAgents(rows);
  expect(grouped.map(row => row.agentGroup?.[0].subagent?.status)).toEqual(['running', undefined, 'stopped']);
  expect(grouped[1].content).toBe('note');
});
