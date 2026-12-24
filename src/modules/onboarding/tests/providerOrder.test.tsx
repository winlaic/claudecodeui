import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import '@/modules/i18n';
import AgentConnectionsStep from '@/modules/onboarding/AgentConnectionsStep';
import type { ProviderAuthStatusMap } from '@/shared/types';

test('onboarding follows the provider order and keeps login callbacks paired with their cards', () => {
  const status = { authenticated: false, email: null, method: null, error: null, loading: false };
  const providerStatuses: ProviderAuthStatusMap = { claude: status, cursor: status, codex: status, opencode: status };
  const login = vi.fn();
  const { container } = render(<AgentConnectionsStep providerStatuses={providerStatuses} onOpenProviderLogin={login} />);
  const labels = ['OpenAI Codex', 'OpenCode', 'Cursor', 'Claude Code'];
  expect([...container.querySelectorAll('.font-medium.text-foreground')].map(node => node.textContent)).toEqual(labels);
  for (const button of screen.getAllByRole('button', { name: 'Login' })) fireEvent.click(button);
  expect(login.mock.calls.map(([provider]) => provider)).toEqual(['codex', 'opencode', 'cursor', 'claude']);
});
