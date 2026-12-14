import { expect, test } from '@playwright/test';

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
