import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });

for (const theme of ['light', 'dark'] as const) test(`question navigation preserves answers and fits narrow cards in ${theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.emulateMedia({ colorScheme: theme });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const { id: threadId } = JSON.parse(fs.readFileSync(path.join(root, 'thread.json'), 'utf8'));
  const message = {
    sessionId: 'e2e-main', threadId, messageId: 'navigation', createdAt: '2026-12-28T00:00:00Z', status: 'pending',
    questions: ['Which approach should we use?', 'What constraints should we follow?', 'How should we verify the result?'].map((question, index) => ({
      id: `question-${index}`, question, options: ['Recommended', 'Alternative'],
    })),
  };
  let publish: ((question: typeof message) => void) | undefined;
  const submissions: unknown[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    publish = questionMessage => socket.send(JSON.stringify({ kind: 'async_question', sessionId: 'e2e-main', questionMessage }));
    socket.onMessage(data => {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'chat.subscribe') socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main',
        isProcessing: false, activeTurnId: null, pendingPermissions: [], asyncQuestions: [message] }));
      else if (frame.type === 'chat.answer-question') submissions.push(frame);
      else server.send(data);
    });
    server.onMessage(data => socket.send(data));
  });
  await page.goto('/session/e2e-main');
  const card = page.locator('[data-question-id="navigation"]');
  const navigation = card.getByRole('navigation', { name: 'Questions' });
  const steps = navigation.getByRole('button');
  await expect(steps).toHaveCount(3);
  await card.getByRole('radio', { name: 'Recommended' }).click();
  await expect(steps.nth(0)).toHaveAttribute('data-answered', 'true');
  await steps.nth(2).click();
  await card.getByRole('textbox').fill('Check the browser and unit tests');
  await expect(card.getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
  await expect(card.locator('header button button, header .lg-glass')).toHaveCount(0);
  for (const width of [360, 390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(350);
    await expect(steps.nth(2)).toBeInViewport({ ratio: 1 });
    expect(await navigation.evaluate(element => {
      const footer = element.closest('.async-question-footer')!;
      const rect = element.getBoundingClientRect();
      const back = footer.querySelector('.async-question-secondary')!.getBoundingClientRect();
      const bounds = footer.getBoundingClientRect();
      return Math.abs(rect.left - bounds.left - Number.parseFloat(getComputedStyle(footer).paddingLeft)) < 1
        && rect.right <= back.left && Math.abs((rect.top + rect.bottom - back.top - back.bottom) / 2) < 1;
    })).toBe(true);
    expect(await card.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `tmp/question-navigation-${theme}-${width}.png` });
  }
  await steps.nth(0).click();
  await expect(card.getByRole('textbox')).toHaveValue('Recommended');
  await card.getByRole('textbox').fill('   ');
  await expect(steps.nth(0)).toHaveAttribute('data-answered', 'false');
  await card.getByRole('button', { name: 'Collapse', exact: true }).click();
  await expect(card.getByRole('textbox')).toBeHidden();
  await expect(navigation).toBeHidden();
  await card.getByRole('button', { name: 'Expand', exact: true }).click();
  await steps.nth(2).click();
  await expect(card.getByRole('textbox')).toHaveValue('Check the browser and unit tests');
  const many = { ...message, questions: Array.from({ length: 12 }, (_, index) => ({ id: `question-${index}`, question: `Question ${index + 1}`, options: [] })) };
  publish!(many);
  await expect(steps).toHaveCount(12);
  await steps.last().click();
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(steps.last()).toHaveAttribute('aria-current', 'step');
  await expect(steps.last()).toBeInViewport({ ratio: 1 });
  expect(await card.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `tmp/question-navigation-${theme}-many.png` });
  expect(submissions).toEqual([]);
  expect(errors).toEqual([]);
});
