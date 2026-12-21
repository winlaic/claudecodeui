import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';

import { i18n } from '@/modules/i18n';
import { PluginsProvider, usePlugins } from '@/modules/plugins/context/PluginsContext';
import PluginSettingsTab from '@/modules/plugins/PluginSettingsTab';
import type { Plugin } from '@/shared/types';

type StubbedReply = { status: number; body: unknown };

// Every plugin route hands its failures to the global error middleware, which
// answers with the structured AppError envelope.
const envelope = (code: string, message: string, details: unknown = { gitCommand: 'git clone', exitCode: 128, gitOutput: 'fatal: …' }) => ({
  success: false,
  error: { code, message, details },
});

const AUTH_MESSAGE = 'Could not install the plugin: git could not authenticate to the repository\'s host, '
  + 'so the repository is private or does not exist.';
const UPDATE_MESSAGE = 'Could not update the plugin: the repository was not found. Check the URL.';

const installedPlugin: Plugin = {
  name: 'private-demo',
  displayName: 'Private Demo',
  version: '1.0.0',
  description: '',
  author: '',
  icon: '',
  type: 'module',
  slot: 'tab',
  entry: 'index.js',
  server: null,
  permissions: [],
  enabled: true,
  serverRunning: false,
  dirName: 'private-demo',
  repoUrl: 'https://git.example.test/acme/private-demo',
};

// `api.plugins.*` calls the global fetch, so stubbing it drives the real
// PluginsProvider and settings tab without module mocks.
function stubPluginsApi(replies: Record<string, StubbedReply>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const reply = replies[url] ?? { status: 404, body: { error: 'Not found' } };
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
}

function renderPluginSettings() {
  render(
    <PluginsProvider>
      <PluginSettingsTab />
    </PluginsProvider>,
  );
}

describe('Settings > Plugins shows why a git install or update failed', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the message of a failed install and keeps the settings view', async () => {
    stubPluginsApi({
      '/api/plugins': { status: 200, body: { plugins: [] } },
      '/api/plugins/install': { status: 422, body: envelope('PLUGIN_GIT_AUTH_REQUIRED', AUTH_MESSAGE) },
    });
    renderPluginSettings();

    const input = await screen.findByLabelText('Plugin git repository URL');
    fireEvent.change(input, { target: { value: 'https://github.com/acme/private-plugin' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByText(AUTH_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText('Plugin git repository URL')).toBeTruthy();
  });

  it('installs the recommended Terminal from the fixed host-transport branch', async () => {
    stubPluginsApi({
      '/api/plugins': { status: 200, body: { plugins: [] } },
      '/api/plugins/install': { status: 422, body: envelope('PLUGIN_GIT_FAILED', 'test install') },
    });
    renderPluginSettings();
    const source = { url: 'https://github.com/winlaic/cloudcli-plugin-terminal', branch: 'fix/host-transport-terminal-rendering' };
    const link = await screen.findByRole('link', { name: 'winlaic/cloudcli-plugin-terminal · fix/host-transport-terminal-rendering' });
    expect(link).toHaveProperty('href', source.url);
    fireEvent.click(within(link.closest('.relative') as HTMLElement).getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/plugins/install', expect.objectContaining({ body: JSON.stringify(source) })));
  });

  it('saves a repository and branch, restores them after remount, and uses them to install', async () => {
    const source = { url: 'https://github.com/example/fork', branch: 'fix/custom' };
    let stored = {};
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/plugins/web-terminal/source') {
        stored = { 'web-terminal': JSON.parse(String(init?.body)) };
        return Response.json({ success: true, source });
      }
      if (url === '/api/plugins/install') return Response.json({ success: true });
      return Response.json({ plugins: [], sources: stored });
    });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<PluginsProvider><PluginSettingsTab /></PluginsProvider>);
    const link = await screen.findByRole('link', { name: /winlaic\/cloudcli-plugin-terminal/ });
    fireEvent.click(within(link.closest('.relative') as HTMLElement).getByRole('button', { name: 'Configure repository' }));
    fireEvent.change(screen.getByLabelText('Repository URL'), { target: { value: source.url } });
    fireEvent.change(screen.getByLabelText('Branch'), { target: { value: source.branch } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    view.unmount();
    renderPluginSettings();
    const restored = await screen.findByRole('link', { name: 'example/fork · fix/custom' });
    fireEvent.click(within(restored.closest('.relative') as HTMLElement).getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/plugins/install', expect.objectContaining({ body: JSON.stringify(source) })));
  });

  it('keeps failed source edits open and allows cancellation without changing the saved source', async () => {
    stubPluginsApi({
      '/api/plugins': { status: 200, body: { plugins: [] } },
      '/api/plugins/web-terminal/source': { status: 400, body: envelope('INVALID_PLUGIN_BRANCH', 'Invalid branch name') },
    });
    renderPluginSettings();
    const link = await screen.findByRole('link', { name: /winlaic\/cloudcli-plugin-terminal/ });
    fireEvent.click(within(link.closest('.relative') as HTMLElement).getByRole('button', { name: 'Configure repository' }));
    fireEvent.change(screen.getByLabelText('Branch'), { target: { value: 'invalid branch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Invalid branch name');
    expect(screen.getByLabelText('Branch')).toHaveProperty('value', 'invalid branch');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(link.textContent).toContain('fix/host-transport-terminal-rendering');
  });

  it('shows the message of a failed update on the plugin card', async () => {
    stubPluginsApi({
      '/api/plugins': { status: 200, body: { plugins: [installedPlugin] } },
      '/api/plugins/private-demo/update': {
        status: 422,
        body: envelope('PLUGIN_GIT_REPO_NOT_FOUND', UPDATE_MESSAGE),
      },
    });
    renderPluginSettings();

    fireEvent.click(await screen.findByRole('button', { name: 'Pull latest from git' }));

    expect(await screen.findByText(UPDATE_MESSAGE)).toBeTruthy();
    expect(screen.getByText('Private Demo')).toBeTruthy();
  });
});

describe('PluginsContext reads the structured error envelope of every plugin call', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the message of a failed uninstall', async () => {
    const message = 'Plugin directory is busy';
    stubPluginsApi({
      '/api/plugins': { status: 200, body: { plugins: [installedPlugin] } },
      '/api/plugins/private-demo': { status: 409, body: envelope('PLUGIN_BUSY', message, { path: 'private-demo' }) },
    });
    renderPluginSettings();

    // The first click asks for confirmation, the banner's Remove button confirms.
    fireEvent.click(await screen.findByRole('button', { name: 'Uninstall plugin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByText('Private Demo')).toBeTruthy();
  });

  it('shows the message of a failed enable/disable toggle', async () => {
    const message = 'Plugin server could not be stopped';
    stubPluginsApi({
      '/api/plugins': { status: 200, body: { plugins: [installedPlugin] } },
      '/api/plugins/private-demo/enable': { status: 500, body: envelope('PLUGIN_STOP_FAILED', message, { pid: 42 }) },
    });
    renderPluginSettings();

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Disable Private Demo' }));

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('exposes the message of a failed plugin list as pluginsError', async () => {
    const message = 'Plugins directory is not readable';
    stubPluginsApi({
      '/api/plugins': { status: 500, body: envelope('PLUGINS_UNREADABLE', message, { path: '~/.claude-code-ui/plugins' }) },
    });

    const { result } = renderHook(() => usePlugins(), { wrapper: PluginsProvider });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.pluginsError).toBe(message);
  });
});

it('localizes installed and recommended plugin cards in Korean', async () => {
  const previous = i18n.language;
  await i18n.changeLanguage('ko');
  stubPluginsApi({
    '/api/plugins': {
      status: 200,
      body: {
        plugins: [
          installedPlugin,
          { ...installedPlugin, name: 'web-terminal', displayName: 'Integrated Terminal', description: 'Terminal manifest text' },
          { ...installedPlugin, name: 'codex-usage', displayName: 'Codex Usage', description: 'Codex manifest text' },
        ],
      },
    },
  });

  try {
    renderPluginSettings();
    expect(await screen.findByRole('checkbox', { name: '비활성화 터미널' })).toBeTruthy();
    expect(screen.getByText('CloudCLI에서 셸을 사용할 수 있는 통합 웹 터미널입니다.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: '비활성화 Codex 사용량' })).toBeTruthy();
    expect(screen.getByText('Claude 사용량')).toBeTruthy();
    expect(screen.getByText('Private Demo')).toBeTruthy();
    expect(screen.queryByText('tab')).toBeNull();

    await act(() => i18n.changeLanguage('en'));
    expect(screen.getByRole('checkbox', { name: 'Disable Integrated Terminal' })).toBeTruthy();
    expect(screen.getByText('Terminal manifest text')).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
    await act(() => i18n.changeLanguage(previous));
  }
});
