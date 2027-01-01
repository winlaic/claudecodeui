import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { api } from '@/shared/api';
import GitPanel from '@/modules/git-panel/GitPanel';

const project = { projectId: 'p1', displayName: 'repo', fullPath: '/repo', path: '/repo' };
afterEach(() => { vi.restoreAllMocks(); });

test('a gateway failure offers reload, never repository creation, and preserves the explicit no-repo state on retry', async () => {
  vi.spyOn(api.git, 'branches').mockImplementation(async () => Response.json({ branches: [] }));
  vi.spyOn(api.git, 'remoteStatus').mockImplementation(async () => Response.json({ hasRemote: false }));
  const status = vi.spyOn(api.git, 'status')
    .mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }))
    .mockResolvedValueOnce(Response.json({ error: 'not a repository', notGitRepository: true }, { status: 400 }));
  render(<GitPanel selectedProject={project} />);
  await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
  const retry = await screen.findByText('git:errorState.retry');
  expect(screen.queryByText('git:errorState.runGitInit')).toBeNull();
  expect(screen.queryByText(/SyntaxError|Bad gateway/)).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('git:errorState.statusFailed');
  expect(screen.getByText('HTTP 502').closest('details')?.open).toBe(false);
  fireEvent.click(retry);
  expect(await screen.findByText('git:errorState.runGitInit')).toBeTruthy();
  expect(status).toHaveBeenCalledTimes(2);
});
