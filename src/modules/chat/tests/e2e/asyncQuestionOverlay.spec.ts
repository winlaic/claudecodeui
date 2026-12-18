import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import type { AsyncQuestionMessage } from '@/shared/types';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';
test.setTimeout(180_000);
test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
});

async function installQuestions(page: Page, questions: AsyncQuestionMessage[], holdInputs = false) {
  let reportAnswered: (id: string) => void = () => {};
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (holdInputs && (frame.type === 'chat.send' || frame.type === 'chat.steer')) return;
      server.send(message);
    });
    server.onMessage(message => {
      const frame = JSON.parse(message.toString());
      socket.send(frame.kind === 'chat_subscribed' && frame.sessionId === 'e2e-main'
        ? JSON.stringify({ ...frame, asyncQuestions: questions }) : message);
    });
    reportAnswered = id => socket.send(JSON.stringify({ kind: 'async_question', sessionId: 'e2e-main',
      questionMessage: { ...questions.find(question => question.messageId === id), status: 'answered' } }));
  });
  return (id: string) => reportAnswered(id);
}

for (const width of [1440, 390]) test(`questions overlay preserves the composer reading boundary at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1100 });
  const { threadId } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const questions = ['older', 'latest'].map((id, index): AsyncQuestionMessage => ({ sessionId: 'e2e-main', threadId, messageId: id,
    createdAt: `2026-12-16T00:00:0${index}Z`, status: 'pending',
    questions: [{ id: `${id}-item`, question: `${id} question`, options: ['Recommended', 'Alternative'] }] }));
  const reportAnswered = await installQuestions(page, questions);
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: Array.from({ length: 20 }, (_, index) => ({ id: `question-overlay-${index}`, sessionId: 'e2e-main', provider: 'codex',
      kind: 'text', role: 'assistant', content: `Question overlay history ${index}\n\n${'A paragraph of context.\n\n'.repeat(4)}`,
      timestamp: new Date(Date.UTC(2026, 11, 16, 0, 0, index)).toISOString() })), hasMore: false, historyVersion: 0,
  } } }));
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const latest = page.locator('[data-question-id="latest"]');
  const pane = page.locator('.chat-messages-pane');
  const frame = page.locator('.composer-input-frame');
  await expect(latest.getByRole('textbox')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText('Question overlay history 19', { exact: true })).toBeVisible();
  await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  const geometry = await latest.evaluate(card => {
    const rect = card.getBoundingClientRect();
    const column = (card.closest('.composer-transcript-overlay') ?? card.parentElement!).getBoundingClientRect();
    const pane = document.querySelector('.chat-messages-pane')!;
    const footer = pane.closest('.scroll-overlay-layout')!.querySelector('[data-scroll-overlay-footer]')!;
    const composer = document.querySelector('.chat-composer-shell')!;
    const frame = document.querySelector('.composer-input-frame')!;
    const last = pane.querySelector('[data-message-ids]:last-child') ?? Array.from(pane.querySelectorAll('[data-message-ids]')).at(-1)!;
    const x = rect.left - 12; const y = rect.top + Math.min(40, rect.height / 2);
    const target = document.elementFromPoint(x, y);
    return { width: rect.width, columnWidth: column.width, cardBottom: rect.bottom, inputTop: frame.getBoundingClientRect().top,
      lastBottom: last.getBoundingClientRect().bottom, footerHeight: footer.getBoundingClientRect().height,
      composerHeight: composer.getBoundingClientRect().height, bottomInset: Number.parseFloat(getComputedStyle(pane).scrollPaddingBottom),
      gapHitsTranscript: Boolean(target?.closest('.chat-messages-pane')),
      hitClass: target?.className, gapPoint: { x, y } };
  });
  console.log(JSON.stringify({ event: 'async-question-overlay-boundary', viewportWidth: width, ...geometry }));
  expect(geometry.width / geometry.columnWidth).toBeCloseTo(width < 768 ? 1 : 2 / 3, 2);
  expect(Math.abs(geometry.footerHeight - geometry.composerHeight)).toBeLessThan(1);
  expect(Math.abs(geometry.bottomInset - geometry.composerHeight)).toBeLessThan(1);
  if (width >= 768) {
    expect(geometry.gapHitsTranscript).toBe(true);
    const before = await pane.evaluate(element => element.scrollTop);
    await page.mouse.move(geometry.gapPoint.x, geometry.gapPoint.y);
    await page.mouse.wheel(0, -180);
    await expect.poll(() => pane.evaluate(element => element.scrollTop)).toBeLessThan(before - 20);
    const cardRect = await latest.boundingBox();
    await page.mouse.move(cardRect!.x + cardRect!.width + 12, cardRect!.y + 40);
    const afterLeft = await pane.evaluate(element => element.scrollTop);
    await page.mouse.wheel(0, -180);
    await expect.poll(() => pane.evaluate(element => element.scrollTop)).toBeLessThan(afterLeft - 20);
  } else {
    await pane.evaluate(element => { element.scrollTop -= 180; });
  }
  const jump = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
  const hide = page.getByRole('button', { name: 'Hide unanswered questions (2)', exact: true });
  await expect(jump).toBeVisible();
  await expect(hide).toBeVisible();
  const jumpRect = await jump.boundingBox(); const hideRect = await hide.boundingBox(); const inputRect = await frame.boundingBox();
  expect(Math.abs(jumpRect!.y + jumpRect!.height / 2 - hideRect!.y - hideRect!.height / 2)).toBeLessThan(1);
  expect(Math.abs(jumpRect!.x + jumpRect!.width / 2 - inputRect!.x - inputRect!.width / 2)).toBeLessThan(1);
  expect(Math.abs(hideRect!.x + hideRect!.width - inputRect!.x - inputRect!.width)).toBeLessThan(1);
  expect(geometry.cardBottom).toBeLessThan(hideRect!.y - 8);
  await latest.getByRole('button', { name: 'Collapse', exact: true }).click();
  await latest.getByRole('button', { name: 'Expand', exact: true }).click();
  await latest.getByRole('textbox').fill('Keep my answer');
  const beforeToggle = await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight,
    viewport: element.clientHeight, bottomInset: getComputedStyle(element).scrollPaddingBottom }));
  await hide.click();
  await expect(latest).toBeHidden();
  const show = page.getByRole('button', { name: 'Show unanswered questions (2)', exact: true });
  await expect(show).toBeVisible();
  await show.click();
  await expect(latest.getByRole('textbox')).toHaveValue('Keep my answer');
  await expect(latest).toHaveAttribute('data-expansion-mode', 'expanded');
  const afterToggle = await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight,
    viewport: element.clientHeight, bottomInset: getComputedStyle(element).scrollPaddingBottom }));
  expect(afterToggle).toEqual(beforeToggle);
  await jump.click();
  await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  await expect(jump).toHaveCount(0);
  reportAnswered('latest');
  await expect(page.getByRole('button', { name: 'Hide unanswered questions (1)', exact: true })).toBeVisible();
  reportAnswered('older');
  await expect(page.getByRole('button', { name: /unanswered questions/ })).toHaveCount(0);
});

test('transcript controls stay above existing pending input cards awaiting delivery', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const { threadId } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const question: AsyncQuestionMessage = { sessionId: 'e2e-main', threadId, messageId: 'pending-input-question', status: 'pending',
    createdAt: '2026-12-16T00:00:00Z', questions: [{ id: 'pending-input-question-item', question: 'A pending question', options: [] }] };
  await installQuestions(page, [question], true);
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const hide = page.getByRole('button', { name: 'Hide unanswered questions (1)', exact: true });
  const input = page.locator('[data-slot="composer-text-input"]');
  await expect(hide).toBeVisible({ timeout: 90_000 });
  await input.fill('An input awaiting delivery');
  await input.press('Enter');
  const pending = page.locator('.composer-pending-card').filter({ hasText: 'An input awaiting delivery' });
  await expect(pending).toBeVisible();
  await pending.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
  const buttonRect = await hide.boundingBox(); const pendingRect = await pending.boundingBox();
  console.log(JSON.stringify({ event: 'question-controls-pending-input', buttonBottom: buttonRect!.y + buttonRect!.height,
    pendingTop: pendingRect!.y, pendingBottom: pendingRect!.y + pendingRect!.height }));
  expect(buttonRect!.y + buttonRect!.height).toBeLessThanOrEqual(pendingRect!.y - 8);
  await hide.click();
  await expect(pending).toBeVisible();
  const afterHide = await pending.boundingBox();
  expect(afterHide).toEqual(pendingRect);
});

test('a full-height question list exposes the newest header and submit action without moving the transcript', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const { threadId } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const questions = Array.from({ length: 16 }, (_, index): AsyncQuestionMessage => ({
    sessionId: 'e2e-main', threadId, messageId: `many-${index}`, status: 'pending',
    createdAt: new Date(Date.UTC(2026, 11, 16, 0, 0, index)).toISOString(),
    questions: [{ id: `many-${index}-item`, question: index === 15 ? 'A detailed question. '.repeat(70) : `Question ${index}`, options: [] }],
  }));
  await installQuestions(page, questions);
  await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
    messages: [{ id: 'many-question-history', sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
      content: 'Context behind questions', timestamp: '2026-12-16T00:00:00Z' }], hasMore: false, historyVersion: 0,
  } } }));
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const latest = page.locator('[data-question-id="many-15"]');
  const hide = page.getByRole('button', { name: 'Hide unanswered questions (16)', exact: true });
  await expect(hide).toBeVisible({ timeout: 90_000 });
  await expect(latest.getByRole('button', { name: 'Collapse', exact: true })).toBeInViewport();
  const pane = page.locator('.chat-messages-pane');
  await expect(page.getByText('Context behind questions', { exact: true })).toBeVisible();
  await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  const before = await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight }));
  const list = page.locator('.composer-question-stack .async-question-cards');
  const dimensions = await list.evaluate(element => ({ height: element.clientHeight, total: element.scrollHeight }));
  expect(dimensions.total).toBeGreaterThan(dimensions.height);
  expect(await latest.locator('.async-question-card-body').evaluate(element => getComputedStyle(element).overflowY)).toBe('visible');
  await latest.getByRole('textbox').fill('An answer in a short viewport');
  await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(latest.getByRole('button', { name: 'Submit', exact: true })).toBeInViewport();
  await expect(hide).toBeInViewport();
  await hide.click();
  await page.getByRole('button', { name: 'Show unanswered questions (16)', exact: true }).click();
  await expect(latest.getByRole('textbox')).toHaveValue('An answer in a short viewport');
  expect(await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight }))).toEqual(before);
  console.log(JSON.stringify({ event: 'async-question-single-scroll-viewport', viewportWidth: 390, viewportHeight: 600, dimensions, transcript: before }));
});

for (const [width, height] of [[1440, 1000], [820, 900], [390, 600]]) test(`question viewport spans the page with readable edge reserves at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  const { threadId } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const questions = Array.from({ length: 16 }, (_, index): AsyncQuestionMessage => ({
    sessionId: 'e2e-main', threadId, messageId: `edge-${index}`, status: 'pending',
    createdAt: new Date(Date.UTC(2026, 11, 16, 0, 0, index)).toISOString(),
    questions: [{ id: `edge-${index}-item`, question: `Question ${index}`, options: [] }],
  }));
  await installQuestions(page, questions);
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const toggle = page.getByRole('button', { name: 'Hide unanswered questions (16)', exact: true });
  await expect(toggle).toBeVisible({ timeout: 90_000 });
  const list = page.locator('.composer-question-stack .async-question-cards');
  const geometry = await list.evaluate(element => {
    const pane = document.querySelector('.chat-messages-pane')!;
    const workspace = pane.closest('.scroll-overlay-layout')!.parentElement!.closest('.scroll-overlay-layout')!;
    const header = workspace.querySelector('[data-scroll-overlay-header]')!;
    const footer = pane.closest('.scroll-overlay-layout')!.querySelector('[data-scroll-overlay-footer]')!;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { top: rect.top, bottom: rect.bottom, pageTop: pane.getBoundingClientRect().top, pageBottom: pane.getBoundingClientRect().bottom,
      headerBottom: header.getBoundingClientRect().bottom, footerTop: footer.getBoundingClientRect().top,
      paddingTop: Number.parseFloat(style.paddingTop), paddingBottom: Number.parseFloat(style.paddingBottom),
      scrollPaddingTop: Number.parseFloat(style.scrollPaddingTop), scrollPaddingBottom: Number.parseFloat(style.scrollPaddingBottom),
      scrollbar: style.scrollbarWidth, total: element.scrollHeight, height: element.clientHeight };
  });
  console.log(JSON.stringify({ event: 'question-full-page-boundaries', viewportWidth: width, viewportHeight: height, ...geometry }));
  expect(Math.abs(geometry.top - geometry.pageTop)).toBeLessThan(1);
  expect(Math.abs(geometry.bottom - geometry.pageBottom)).toBeLessThan(1);
  expect(geometry.scrollbar).toBe('none');
  await list.evaluate(element => { element.scrollTop = 0; });
  const first = page.locator('[data-question-id="edge-0"]');
  const firstRect = (await first.boundingBox())!;
  expect(Math.abs(firstRect.y - geometry.headerBottom - 12)).toBeLessThan(1);
  await page.mouse.move(firstRect.x + firstRect.width / 2, firstRect.y + 24);
  await page.mouse.wheel(0, 250);
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(100);
  await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const last = page.locator('[data-question-id="edge-15"]');
  const lastRect = (await last.boundingBox())!;
  const toggleRect = (await toggle.boundingBox())!;
  expect(lastRect.y + lastRect.height).toBeLessThanOrEqual(toggleRect.y - 8);
  expect(Math.abs(lastRect.y + lastRect.height - toggleRect.y + 20)).toBeLessThan(1);
  // Programmatic scrollTop changes precede native scroll delivery; inspect the mask after that event updates its paint offset.
  await expect.poll(() => list.evaluate(element => Math.abs(element.scrollTop - Number.parseFloat(
    (element.closest('.composer-question-stack') as HTMLElement).style.getPropertyValue('--question-scroll-offset'))))).toBeLessThan(1);
  const materials = await toggle.evaluate(element => {
    const style = getComputedStyle(element);
    const visuals = document.querySelector('.composer-question-visuals')!;
    const stack = document.querySelector('.composer-question-stack')!;
    const viewport = stack.querySelector('.async-question-cards')!;
    const cards = Array.from(stack.querySelectorAll<HTMLElement>('[data-question-id]'));
    const composer = document.querySelector('.composer-input-frame')!.getBoundingClientRect();
    const header = document.querySelector('[data-scroll-overlay-header]')!.getBoundingClientRect();
    return { shadow: style.boxShadow, background: style.backgroundColor,
      // The composer animates its height; compare masks with the clear edge from this same layout snapshot.
      clearBottom: viewport.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(viewport).scrollPaddingBottom),
      cardFilter: getComputedStyle(visuals).filter, stackBackdrop: getComputedStyle(stack).backdropFilter,
      cardBackdrops: cards.map(card => getComputedStyle(card).backdropFilter),
      masks: cards.map(card => getComputedStyle(card).maskImage), filterCount: stack.querySelectorAll('filter').length,
      fadeBoundaries: cards.map(card => card.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(card).maskImage.match(/-?[\d.]+px/)![0])),
      filtersExcludeActions: !visuals.contains(element), filtersExcludeTranscript: !visuals.contains(document.querySelector('.chat-messages-pane')),
      transcriptFilter: getComputedStyle(document.querySelector('.chat-messages-pane')!).filter,
      inputHit: Boolean(document.elementFromPoint(composer.x + composer.width / 2, composer.y + 12)?.closest('.composer-input-frame')),
      headerHit: Boolean(document.elementFromPoint(header.x + header.width / 2, header.y + header.height / 2)?.closest('[data-scroll-overlay-header]')) };
  });
  console.log(JSON.stringify({ event: 'question-edge-materials', width, ...materials, masks: materials.masks.length,
    cardBackdrops: [...new Set(materials.cardBackdrops)], fadeBoundaries: [...new Set(materials.fadeBoundaries)] }));
  expect(materials.shadow).toContain('0px 0px');
  expect(materials.cardFilter).toBe('none');
  expect(materials.filterCount).toBe(0);
  expect(materials.cardBackdrops.every(backdrop => backdrop.includes('blur(12px)'))).toBe(true);
  expect(materials.masks).toHaveLength(16);
  expect(materials.masks.every(mask => mask.includes('linear-gradient'))).toBe(true);
  for (const boundary of materials.fadeBoundaries) expect(Math.abs(boundary - materials.clearBottom)).toBeLessThan(1);
  expect(materials.stackBackdrop).toBe('none');
  expect(materials.transcriptFilter).toBe('none');
  expect(materials.filtersExcludeActions).toBe(true);
  expect(materials.filtersExcludeTranscript).toBe(true);
  expect(materials.inputHit).toBe(true);
  expect(materials.headerHit).toBe(true);
  await toggle.click();
  await expect.poll(() => page.getByRole('button', { name: 'Show unanswered questions (16)', exact: true })
    .evaluate(element => getComputedStyle(element).boxShadow)).not.toBe(materials.shadow);
});

test('short question groups rest above the actions and have no native scroll range', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { threadId } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const question: AsyncQuestionMessage = { sessionId: 'e2e-main', threadId, messageId: 'short-edge', status: 'pending',
    createdAt: '2026-12-16T00:00:00Z', questions: [{ id: 'short-edge-item', question: 'A short question', options: [] }] };
  await installQuestions(page, [question]);
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const toggle = page.getByRole('button', { name: 'Hide unanswered questions (1)', exact: true });
  await expect(toggle).toBeVisible({ timeout: 90_000 });
  const list = page.locator('.composer-question-stack .async-question-cards');
  const card = page.locator('[data-question-id="short-edge"]');
  const cardRect = (await card.boundingBox())!;
  const toggleRect = (await toggle.boundingBox())!;
  expect(Math.abs(cardRect.y + cardRect.height - toggleRect.y + 20)).toBeLessThan(1);
  const before = await list.evaluate(element => ({ top: element.scrollTop, range: element.scrollHeight - element.clientHeight }));
  expect(before).toEqual({ top: 0, range: 0 });
  await page.mouse.move(cardRect.x + 40, cardRect.y + 20);
  await page.mouse.wheel(0, -600);
  await page.mouse.wheel(0, 600);
  expect(await list.evaluate(element => element.scrollTop)).toBe(0);
  const exposed = await page.evaluate(() => {
    const input = document.querySelector('.composer-input-frame')!.getBoundingClientRect();
    const toggle = document.querySelector('.composer-question-toggle')!.getBoundingClientRect();
    const x = input.x + input.width / 2 - 80, y = toggle.y + toggle.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, transcript: Boolean(hit?.closest('.chat-messages-pane')) };
  });
  expect(exposed.transcript).toBe(true);
  console.log(JSON.stringify({ event: 'short-question-resting-boundary', before, cardBottom: cardRect.y + cardRect.height, toggleTop: toggleRect.y, exposed }));
});
