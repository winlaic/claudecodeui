import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
const command = "/usr/bin/zsh -lc 'ssh -o BatchMode=yes -o ConnectTimeout=10 t18 hostname'";
for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`permission cards share the glass channel and take priority at ${width}px in ${theme}`, async ({ page, request, context }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
    if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
    await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    const decisions: Record<string, unknown>[] = [];
    const { threadId } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
    const approvals = ['older-permission', 'latest-permission'].map(requestId => ({ requestId, sessionId: 'e2e-main', toolName: 'Bash',
      context: { rememberable: false }, input: { command, reason: `Approval reason for ${requestId}`, cwd: '/star-home/yelingxuan/code',
        availableDecisions: ['accept', 'cancel'], threadId, turnId: 'fixture-turn' } }));
    const question = { sessionId: 'e2e-main', threadId, messageId: 'permission-question', status: 'pending',
      createdAt: '2026-12-18T00:00:00Z', questions: [{ id: 'permission-question-item', question: 'Which target should we inspect?', options: [] }] };
    // These approval requests are UI fixtures. Intercept every response; the SSH command is never executed.
    await page.routeWebSocket(/\/ws\?/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => {
        const frame = JSON.parse(message.toString());
        if (frame.type === 'chat.permission-response') { decisions.push(frame); return; }
        if (frame.type === 'chat.answer-question') return;
        server.send(message);
      });
      server.onMessage(message => {
        const frame = JSON.parse(message.toString());
        socket.send(frame.kind === 'chat_subscribed' && frame.sessionId === 'e2e-main'
          ? JSON.stringify({ ...frame, pendingPermissions: approvals, asyncQuestions: [question] }) : message);
      });
    });
    await page.setViewportSize({ width, height: 1100 }); await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${prefix}/session/e2e-main`);
    const input = page.locator('[data-slot="composer-text-input"]'); await expect(input).toBeVisible();
    await input.fill('Keep the composer draft');
    const latest = page.locator('[data-permission-id="latest-permission"]');
    const older = page.locator('[data-permission-id="older-permission"]');
    const answer = page.locator('[data-question-id="permission-question"]');
    await expect(latest.getByRole('button', { name: 'Allow once', exact: true })).toBeVisible();
    await expect(older.getByRole('button', { name: 'Allow once', exact: true })).toBeHidden();
    await expect(answer).toHaveCount(1);
    await expect(answer.getByRole('textbox')).toBeHidden();
    await expect(page.locator('.chat-composer-shell [data-permission-id]')).toHaveCount(0);
    await expect(page.locator('.composer-question-stack .async-question-cards')).toHaveCount(1);
    const geometry = await latest.evaluate(card => {
      const style = getComputedStyle(card); const rect = card.getBoundingClientRect();
      const column = card.closest('.composer-transcript-overlay')!.getBoundingClientRect();
      const stack = card.closest('.async-question-cards')!;
      const lastCard = stack.querySelector('[data-question-id]')!;
      const pane = document.querySelector('.chat-messages-pane')!;
      const shell = document.querySelector('.chat-composer-shell')!;
      const footer = pane.closest('.scroll-overlay-layout')!.querySelector('[data-scroll-overlay-footer]')!;
      const button = document.querySelector('.composer-question-toggle')!.getBoundingClientRect();
      const roots = [];
      for (let ancestor = card.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const computed = getComputedStyle(ancestor);
        if (computed.filter !== 'none' || computed.maskImage !== 'none' || Number(computed.opacity) < 1) roots.push(ancestor.className);
      }
      return { background: style.backgroundColor, blur: style.backdropFilter, width: rect.width, columnWidth: column.width,
        corners: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius],
        order: [...stack.querySelectorAll('[data-permission-id], [data-question-id]')].map(node => node.getAttribute('data-permission-id') ?? node.getAttribute('data-question-id')),
        footerHeight: footer.getBoundingClientRect().height, shellHeight: shell.getBoundingClientRect().height,
        bottomInset: Number.parseFloat(getComputedStyle(pane).scrollPaddingBottom),
        lastBottom: lastCard.getBoundingClientRect().bottom, toggleTop: button.top, roots };
    });
    expect(Number(geometry.background.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
    expect(geometry.blur).toContain('blur(12px)'); expect(geometry.roots).toEqual([]);
    expect(geometry.width / geometry.columnWidth).toBeCloseTo(width < 768 ? 1 : 2 / 3, 2);
    expect(geometry.corners).toEqual(['18px', '18px', '18px', '18px']);
    expect(geometry.order).toEqual(['latest-permission', 'older-permission', 'permission-question']);
    expect(Math.abs(geometry.footerHeight - geometry.shellHeight)).toBeLessThan(1);
    expect(Math.abs(geometry.bottomInset - geometry.shellHeight)).toBeLessThan(1);
    expect(geometry.lastBottom).toBeLessThan(geometry.toggleTop - 8);
    await expect(latest).toContainText('Approval reason for latest-permission');
    await expect(latest.locator('.permission-request-command')).toHaveText(command);
    expect(await latest.locator('details').evaluate(node => node.hasAttribute('open'))).toBe(false);
    await latest.getByRole('button', { name: 'Collapse', exact: true }).click();
    await expect(older.getByRole('button', { name: 'Allow once', exact: true })).toBeHidden();
    await latest.getByRole('button', { name: 'Expand', exact: true }).click();
    await answer.getByRole('button', { name: 'Expand', exact: true }).click();
    await answer.getByRole('textbox').fill('Keep the question answer');
    const pane = page.locator('.chat-messages-pane');
    const metrics = () => pane.evaluate(node => ({ top: node.scrollTop, height: node.scrollHeight, viewport: node.clientHeight, inset: getComputedStyle(node).scrollPaddingBottom }));
    const before = await metrics();
    await page.getByRole('button', { name: 'Hide pending requests (3)', exact: true }).click();
    await expect(latest).toBeHidden();
    await page.getByRole('button', { name: 'Show pending requests (3)', exact: true }).click();
    await expect(answer.getByRole('textbox')).toHaveValue('Keep the question answer');
    expect(await metrics()).toEqual(before);
    await latest.getByRole('button', { name: 'Allow once', exact: true }).click();
    await expect(latest).toHaveCount(0);
    await expect(older.getByRole('button', { name: 'Allow once', exact: true })).toBeVisible();
    await older.getByRole('button', { name: 'Deny', exact: true }).click();
    await expect(older).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Hide unanswered questions (1)', exact: true })).toBeVisible();
    await expect(input).toHaveText('Keep the composer draft');
    await expect.poll(() => decisions.length).toBe(2);
    expect(decisions.map(frame => ({ id: frame.requestId, allow: frame.allow }))).toEqual([
      { id: 'latest-permission', allow: true }, { id: 'older-permission', allow: false },
    ]);
    console.log(JSON.stringify({ event: 'permission-card-glass-priority', width, theme, geometry, decisions, readingBefore: before, readingAfter: await metrics() }));
  });
}
