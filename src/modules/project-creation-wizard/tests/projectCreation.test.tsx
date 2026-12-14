import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import ProjectCreationWizard from '@/modules/project-creation-wizard/ProjectCreationWizard';
import FolderBrowserModal from '@/modules/project-creation-wizard/FolderBrowserModal';

const project = { projectId: 'new-project', displayName: 'New project', fullPath: '/workspace/new' };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
beforeEach(async () => { localStorage.clear(); await i18n.changeLanguage('en'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('configuration submits directly, validates the path and returns the confirmed project once', async () => {
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url);
    return url.endsWith('/create-project') ? json({ success: true, project }) : json({ path: '/workspace', suggestions: [] });
  }));
  const onClose = vi.fn();
  const onProjectCreated = vi.fn();
  render(<ProjectCreationWizard onClose={onClose} onProjectCreated={onProjectCreated} />);
  expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));
  expect(await screen.findByText('Please provide a workspace path')).toBeTruthy();
  expect(requests.some(url => url.endsWith('/create-project'))).toBe(false);
  fireEvent.change(screen.getByPlaceholderText('/path/to/project/workspace'), { target: { value: ' /workspace/new ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));
  await waitFor(() => expect(onProjectCreated).toHaveBeenCalledWith(project, 'created'));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(requests.filter(url => url.endsWith('/create-project'))).toHaveLength(1);
});

test('the folder browser filters locally, includes hidden folders on demand and clears search on navigation', async () => {
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url);
    const nested = url.includes(encodeURIComponent('/workspace/Alpha'));
    return json({ path: nested ? '/workspace/Alpha' : '/workspace', suggestions: nested
      ? [{ name: 'child', path: '/workspace/Alpha/child' }]
      : [{ name: 'Alpha', path: '/workspace/Alpha' }, { name: 'Beta', path: '/workspace/Beta' }, { name: '.hidden', path: '/workspace/.hidden' }] });
  }));
  const onFolderSelected = vi.fn();
  render(<FolderBrowserModal isOpen onClose={() => {}} onFolderSelected={onFolderSelected} />);
  await screen.findByRole('button', { name: 'Alpha' });
  const filter = screen.getByRole('searchbox');
  fireEvent.change(filter, { target: { value: '  aLP  ' } });
  expect(screen.queryByRole('button', { name: 'Beta' })).toBeNull();
  expect(requests).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Select Alpha' }));
  expect(onFolderSelected).toHaveBeenCalledWith('/workspace/Alpha');
  fireEvent.change(filter, { target: { value: 'hidden' } });
  expect(screen.getByText('No matching folders')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show hidden folders' }));
  expect(screen.getByRole('button', { name: '.hidden' })).toBeTruthy();
  fireEvent.change(filter, { target: { value: 'alp' } });
  fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
  await screen.findByRole('button', { name: 'child' });
  expect((filter as HTMLInputElement).value).toBe('');
  expect(requests).toHaveLength(2);
});

test('clone progress stays on the configuration form and token choices do not submit it', async () => {
  const streams: Array<{ onmessage: ((event: { data: string }) => void) | null; close(): void }> = [];
  vi.stubGlobal('EventSource', class {
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    close() {}
    constructor() { streams.push(this); }
  });
  const cloneRequests: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/clone')) { cloneRequests.push(init?.body); return json({ cloneId: 'clone' }); }
    return json({ credentials: [{ id: 1, credential_name: 'Fixture credential', is_active: true }], path: '/workspace', suggestions: [] });
  }));
  const created = vi.fn();
  render(<ProjectCreationWizard onClose={() => {}} onProjectCreated={created} />);
  fireEvent.change(screen.getByPlaceholderText('/path/to/project/workspace'), { target: { value: '/workspace/new' } });
  fireEvent.change(screen.getByPlaceholderText('https://github.com/username/repository'), { target: { value: 'https://github.com/example/repo' } });
  await screen.findByText('GitHub Authentication (Optional)');
  fireEvent.click(await screen.findByRole('button', { name: 'New Token' }));
  expect(cloneRequests).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Create Project' }));
  await waitFor(() => expect(streams).toHaveLength(1));
  act(() => streams[0].onmessage!({ data: JSON.stringify({ type: 'progress', message: 'Receiving objects: 50%' }) }));
  expect(screen.getByText('Receiving objects: 50%')).toBeTruthy();
  expect((screen.getByPlaceholderText('/path/to/project/workspace') as HTMLInputElement).disabled).toBe(true);
  act(() => streams[0].onmessage!({ data: JSON.stringify({ type: 'complete', project }) }));
  await waitFor(() => expect(created).toHaveBeenCalledWith(project, 'created'));
  expect(cloneRequests).toHaveLength(1);
});
