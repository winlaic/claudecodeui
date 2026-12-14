import { expect, test } from '@playwright/test';

test('a persistent preview task does not block ordinary message submission', async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: { sessions: [{
    sessionId: 'e2e-main', canInterrupt: false, startedAt: Date.now(), background: true,
    tasks: [{ taskId: 'preview-server', toolUseId: 'preview-tool', taskType: 'local_bash', description: 'Preview server', startedAt: Date.now() }],
  }] } } }));
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: [{ id: 'preview-prompt', sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'user', content: 'Start the preview', timestamp: new Date().toISOString() }],
    total: 1, hasMore: false, historyVersion: 0,
  } } }));
  const frames: Array<Record<string, unknown>> = [];
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString()) as Record<string, unknown>;
      if (frame.type === 'chat.send') {
        frames.push(frame);
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: true,
          activeTurnId: 'preview-followup', pendingPermissions: [], asyncQuestions: [] }));
      } else if (frame.type === 'chat.abort') frames.push(frame);
      else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });
  await page.goto('/session/e2e-main');
  await expect(page.getByRole('button', { name: 'Send options', exact: true })).toBeVisible();
  const composer = page.locator('[data-slot="composer-text-input"]');
  await composer.fill('Continue working while the preview is running');
  await composer.press('Enter');
  try {
    await expect.poll(() => frames.filter(frame => frame.type === 'chat.send').length).toBe(1);
  } finally {
    console.log(JSON.stringify({ event: 'background-default-send', frames, dialogs: await page.getByRole('dialog').allTextContents(), draft: await composer.inputValue() }));
  }
  expect(frames.map(frame => frame.type)).toEqual(['chat.send']);
  expect(frames[0].content).toBe('Continue working while the preview is running');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(composer).toHaveText('');
});

test('native background tasks use only the composer icon before and after metadata loads', async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: { sessions: [{
    sessionId: 'e2e-main', canInterrupt: false, startedAt: Date.now(), background: true,
    tasks: [{ taskId: 'legacy-task', toolUseId: 'legacy-tool', taskType: 'local_agent', description: 'Legacy fallback task', startedAt: Date.now() }],
  }] } } }));
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: [{ id: 'background-prompt', sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'user', content: 'Run a background task', timestamp: new Date().toISOString() }],
    total: 1, hasMore: false, historyVersion: 0,
  } } }));
  let releaseMetadata!: () => void;
  const metadataReady = new Promise<void>(resolve => { releaseMetadata = resolve; });
  await page.route('**/api/providers/sessions/e2e-main/metadata', async route => {
    const response = await route.fetch();
    await metadataReady;
    await route.fulfill({ response });
  });
  let activities = [
    { id: 'native-agent', kind: 'agent', label: 'Native background agent', status: 'running' },
    { id: 'native-command', kind: 'terminal', label: 'Native background command', status: 'running' },
  ];
  await page.route('**/api/providers/sessions/e2e-main/activities', route => route.fulfill({ json: { success: true, data: activities } }));
  await page.route('**/api/providers/sessions/e2e-main/activities/stop', route => {
    const { activityId } = route.request().postDataJSON();
    activities = activities.filter(activity => activity.id !== activityId);
    return route.fulfill({ json: { success: true, data: { stopped: true } } });
  });
  try {
    await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Send options', exact: true })).toBeVisible();
    console.log(JSON.stringify({ event: 'background-presentation-before-metadata',
      foregroundTabs: await page.locator('.chat-activity-tab').allTextContents(),
      legacyStrips: await page.getByRole('status', { name: 'Background tasks', exact: true }).allTextContents() }));
    await expect(page.locator('.chat-activity-tab')).toHaveCount(0);
    await expect(page.locator('.composer-run-glow')).toHaveAttribute('data-active', 'false');
    await expect(page.getByRole('status', { name: 'Background tasks', exact: true })).toHaveCount(0);
    expect(await page.locator('.liquid-input').evaluate(element => getComputedStyle(element).borderTopLeftRadius)).toBe('24px');
    releaseMetadata();
    const trigger = page.getByRole('button', { name: 'Background activity', exact: true });
    await expect(trigger).toHaveText('2');
    await trigger.click();
    await expect(page.getByRole('dialog', { name: 'Background activity' })).toBeVisible();
    await page.getByRole('button', { name: 'End task: Native background agent', exact: true }).click();
    await expect(trigger).toHaveText('1');
    await expect(page.getByText('Native background agent', { exact: true })).toHaveCount(0);
    await trigger.click();
    await expect(page.getByRole('dialog', { name: 'Background activity' })).toHaveCount(0);
    await expect(page.locator('.chat-activity-tab')).toHaveCount(0);
    await expect(page.getByRole('status', { name: 'Background tasks', exact: true })).toHaveCount(0);
  } finally { releaseMetadata(); }
});
