import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import type { Locator, Page } from '@playwright/test';

// Compare actual painted pixels outside the row with its halo temporarily hidden.
// Computed box-shadow alone cannot detect white light disappearing on a pale surface.
async function measureExternalHalo(page: Page, row: Locator) {
  const bounds = (await row.boundingBox())!;
  const clip = { x: Math.floor(bounds.x - 6), y: Math.floor(bounds.y - 6),
    width: Math.ceil(bounds.width + 12), height: Math.ceil(bounds.height + 12) };
  const visible = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
  const hidden = await page.addStyleTag({ content:
    '[data-testid="recent-conversation-row"][href$="/session/e2e-main"]::before { visibility: hidden !important; }' });
  const baseline = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
  await hidden.evaluate(element => element.remove());
  let totalDifference = 0;
  let pixelCount = 0;
  for (let y = 0; y < clip.height; y++) for (let x = 0; x < clip.width; x++) {
    if (x + clip.x >= bounds.x && x + clip.x < bounds.x + bounds.width
      && y + clip.y >= bounds.y && y + clip.y < bounds.y + bounds.height) continue;
    const offset = (y * clip.width + x) * 3;
    totalDifference += Math.max(...[0, 1, 2].map(channel => Math.abs(visible[offset + channel] - baseline[offset + channel])));
    pixelCount++;
  }
  return totalDifference / pixelCount;
}

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
test.setTimeout(120_000);
test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
});

for (const theme of ['light', 'dark'] as const) for (const color of ['orange', 'green', 'neutral']) for (const working of [false, true]) {
  test(`${theme} ${color} working=${working} halo is external and agrees in Projects and Conversations`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ colorScheme: theme });
    let sendUnread: () => void = () => {};
    await page.routeWebSocket(/\/ws\?/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => server.send(message));
      server.onMessage(message => socket.send(message));
      sendUnread = () => socket.send(JSON.stringify({ kind: 'text', sessionId: 'e2e-main', content: 'Unseen content for glow status' }));
    });
    await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
      sessions: working ? [{ sessionId: 'e2e-main', provider: 'codex', background: true, startedAt: Date.now() - 30_000 }] : [],
      pendingQuestionSessionIds: color === 'orange' ? ['e2e-main'] : [],
    } } }));
    await page.goto(`${prefix}/session/e2e-search-typed`, { waitUntil: 'domcontentloaded' });
    const sidebar = page.locator('.sidebar-material');
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole('button', { name: 'Projects', exact: true }).click();
    const project = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-glow');
    const newSession = sidebar.getByRole('button', { name: 'New Session', exact: true }).first();
    if (!await newSession.isVisible()) await sidebar.locator('.sidebar-project-surface').first().click();
    await expect(newSession).toBeVisible();
    await expect(project).toBeVisible({ timeout: 90_000 });
    if (color !== 'neutral') sendUnread();
    await expect(project).toHaveAttribute('data-session-glow', color);
    await expect(project).toHaveAttribute('data-session-working', String(working));
    const readGlow = (element: Element) => {
      const row = getComputedStyle(element), halo = getComputedStyle(element, '::before');
      return { color: halo.getPropertyValue('--session-glow-rgb').trim(), shadow: halo.boxShadow,
        animation: halo.animationName, haloBackground: halo.backgroundColor, rowAnimation: row.animationName,
        rowBackground: row.backgroundColor, borderColor: row.borderColor, pointerEvents: halo.pointerEvents,
        visibleDots: element.parentElement!.querySelectorAll('[role="status"]:not(.sr-only)').length,
        spinnerCount: element.querySelectorAll('.animate-spin').length };
    };
    const material = await project.evaluate(readGlow);
    expect(material.color).toBe(color === 'orange' ? '245 158 11' : color === 'green' ? '34 197 94' : '255 255 255');
    expect(material.shadow).not.toBe('none');
    expect(material.shadow).not.toContain('inset');
    expect(material.haloBackground).toBe('rgba(0, 0, 0, 0)');
    expect(material.rowAnimation).toBe('none');
    expect(material.animation).toBe(working ? 'sidebar-session-breath' : 'none');
    expect(material.pointerEvents).toBe('none');
    expect(material.spinnerCount).toBe(0);
    expect(material.visibleDots).toBe(0);
    await sidebar.getByRole('button', { name: 'Conversations', exact: true }).click();
    const conversation = sidebar.locator('[data-testid="recent-conversation-row"][href$="/session/e2e-main"]');
    await expect(conversation).toBeVisible();
    await expect(conversation).toHaveAttribute('data-session-glow', color);
    await expect(conversation).toHaveAttribute('data-session-working', String(working));
    const other = await conversation.evaluate(readGlow);
    expect(other.color).toBe(material.color);
    expect(other.shadow).toBe(material.shadow);
    expect(other.animation).toBe(material.animation);
    await conversation.click();
    await expect(conversation).toHaveClass(/bg-primary\/10/);
    await expect(conversation).toHaveAttribute('data-session-glow', color === 'green' ? 'neutral' : color);
    await expect.poll(() => conversation.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(other.rowBackground);
    const selected = await conversation.evaluate(readGlow);
    expect(selected.rowBackground).not.toBe(other.rowBackground);
    expect(selected.animation).toBe(other.animation);
    console.log(JSON.stringify({ event: 'session-row-glow', theme, color, working, material, selected }));
  });
}

test('mobile selected project row retains its blue tint and orange background-work halo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
    sessions: [{ sessionId: 'e2e-main', provider: 'codex', background: true, startedAt: Date.now() - 30_000 }], pendingQuestionSessionIds: ['e2e-main'],
  } } }));
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const sidebar = page.locator('.sidebar-material');
  const row = sidebar.locator('[data-session-id="e2e-main"] .sidebar-session-glow');
  const title = sidebar.locator('.sidebar-project-surface').first();
  // The selected project may already be expanded even while its controls are still appearing.
  if (await title.locator('.lucide-chevron-right').count() > 0) await title.click();
  await expect(row).toBeVisible({ timeout: 90_000 });
  await expect(row).toHaveClass(/bg-primary\/5/);
  await expect(row).toHaveAttribute('data-session-glow', 'orange');
  await expect(row).toHaveAttribute('data-session-working', 'true');
  expect(await row.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('sidebar-session-breath');
});

for (const theme of ['light', 'dark'] as const) for (const working of [false, true]) {
  test(`${theme} selected read row has visible white light even at the breathing minimum, working=${working}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ colorScheme: theme });
    await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
      sessions: working ? [{ sessionId: 'e2e-main', provider: 'codex', background: true, startedAt: Date.now() - 30_000 }] : [],
      pendingQuestionSessionIds: [],
    } } }));
    await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
    const sidebar = page.locator('.sidebar-material');
    await sidebar.getByRole('button', { name: 'Conversations', exact: true }).click();
    const row = sidebar.locator('[data-testid="recent-conversation-row"][href$="/session/e2e-main"]');
    await expect(row).toBeVisible();
    await expect(row).toHaveClass(/bg-primary\/10/);
    await expect(row).toHaveAttribute('data-session-glow', 'neutral');
    await expect(row).toHaveAttribute('data-session-working', String(working));
    await page.mouse.move(1200, 500);
    // Freeze the existing animation at its dimmest frame; do not strengthen it for the test.
    await row.evaluate(element => {
      for (const animation of element.getAnimations({ subtree: true })) {
        if (animation instanceof CSSAnimation && animation.animationName === 'sidebar-session-breath') {
          animation.pause();
          animation.currentTime = 0;
        }
      }
    });
    const contrast = await measureExternalHalo(page, row);
    console.log(JSON.stringify({ event: 'selected-white-halo-contrast', theme, working, contrast }));
    expect(contrast).toBeGreaterThan(working ? 2 : 5);
  });
}
