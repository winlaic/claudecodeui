import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true });
test.setTimeout(180_000);
const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '';

for (const theme of ['light', 'dark'] as const) test(`pending questions use one glass card and automatic expansion in ${theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data: credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.emulateMedia({ colorScheme: theme });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  // Use the native fixture identity so history and realtime refer to the same thread.
  const { root } = JSON.parse(fs.readFileSync(path.resolve('tmp/codex-e2e/current.json'), 'utf8'));
  const { id: threadId } = JSON.parse(fs.readFileSync(path.join(root, 'thread.json'), 'utf8'));
  const questions = ['older', 'latest'].map((id, index) => ({
    sessionId: 'e2e-main', threadId, messageId: id,
    createdAt: `2026-12-14T00:00:0${index}Z`, status: 'pending',
    questions: [{ id: `${id}-item`, question: `${id} question with a long description that should wrap inside the narrower glass panel`, options: ['Recommended', 'Alternative', 'Another approach'] }],
  }));
  const submissions: Record<string, unknown>[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'chat.subscribe') {
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: false,
          activeTurnId: null, pendingPermissions: [], asyncQuestions: questions }));
      } else if (frame.type === 'chat.answer-question') {
        submissions.push(frame);
        const question = questions.find(item => item.messageId === frame.questionMessageId)!;
        socket.send(JSON.stringify({ kind: 'async_question', sessionId: 'e2e-main', questionMessage: { ...question, status: 'answered' } }));
      } else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });
  await page.goto(`${prefix}/session/e2e-main`, { waitUntil: 'domcontentloaded' });
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible({ timeout: 90_000 });
  await composer.fill('Keep my composer draft');
  const latest = page.locator('[data-question-id="latest"]');
  const older = page.locator('[data-question-id="older"]');
  await expect(latest.getByRole('textbox')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const answers = latest.locator('.async-question-options').locator('..');
  const answerSize = await answers.evaluate(element => ({ height: element.clientHeight, contentHeight: element.scrollHeight }));
  console.log(JSON.stringify({ event: 'question-answer-height', theme, ...answerSize }));
  await page.screenshot({ path: `tmp/async-question-height-${theme}.png` });
  expect(answerSize.contentHeight).toBeLessThanOrEqual(answerSize.height + 1);
  // The disclosure belongs to the card's single glass surface, rather than another glass button.
  const header = latest.locator('header button');
  await expect(header).not.toHaveClass(/lg-button|lg-glass/);
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(header).toHaveCSS('backdrop-filter', 'none');
  const materials = [];
  for (const width of [360, 767, 768, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const material = await latest.evaluate(element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const column = element.closest('.composer-transcript-overlay')!.getBoundingClientRect();
      const inner = element.querySelector('fieldset > div > div')!;
      const innerStyle = getComputedStyle(inner);
      return { viewportWidth: window.innerWidth, background: style.backgroundColor, blur: style.backdropFilter, width: rect.width,
        columnWidth: column.width, left: rect.left, right: rect.right,
        scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, corners: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius],
        innerBackground: innerStyle.backgroundColor, innerBorder: innerStyle.borderTopWidth,
        expandedInputs: document.querySelectorAll('[data-question-id] div:not([hidden]) > fieldset input').length };
    });
    materials.push(material);
  }
  for (const material of materials) {
    expect(Number(material.background.match(/^rgba\(.+,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
    expect(material.blur).toContain('blur(');
    expect(material.width / material.columnWidth).toBeCloseTo(material.viewportWidth < 768 ? 1 : 2 / 3, 2);
    expect(material.innerBackground).toBe('rgba(0, 0, 0, 0)');
    expect(material.innerBorder).toBe('0px');
    expect(material.scrollWidth).toBeLessThanOrEqual(material.clientWidth + 1);
    expect(material.corners).toEqual(['18px', '18px', '18px', '18px']);
  }
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // Let the glass lens and responsive layout settle before visual inspection.
    await page.waitForTimeout(350);
    await page.screenshot({ path: `tmp/async-question-glisse-${theme}-${width}.png` });
  }
  for (const [width, height] of [[1440, 900], [820, 900], [390, 844], [390, 568], [740, 360], [390, 400]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(350);
    const layout = await latest.evaluate(element => {
      const list = element.querySelector<HTMLElement>('.async-question-answer-area')!;
      const footer = element.querySelector('.async-question-footer')!.getBoundingClientRect();
      const card = element.getBoundingClientRect();
      return { height: card.height, available: Number.parseFloat(getComputedStyle(element).getPropertyValue('--question-fade-content-origin')),
        listHeight: list.clientHeight, listContentHeight: list.scrollHeight, footerBottom: footer.bottom - card.top };
    });
    console.log(JSON.stringify({ event: 'question-height-layout', theme, width, viewportHeight: height, ...layout }));
    expect(layout.height).toBeLessThanOrEqual(Math.max(188, layout.available) + 1);
    expect(layout.footerBottom).toBeLessThanOrEqual(layout.height + 1);
    expect(layout.listHeight).toBeGreaterThan(0);
    if (height >= 800) expect(layout.listContentHeight).toBeLessThanOrEqual(layout.listHeight + 1);
    await latest.locator('.async-question-footer').evaluate(element => {
      const scroller = element.closest('.async-question-cards')!;
      const bottom = scroller.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(scroller).scrollPaddingBottom);
      scroller.scrollTop += element.getBoundingClientRect().bottom - bottom;
    });
    const visibleFooter = await latest.locator('.async-question-footer').evaluate(element => {
      const scroller = element.closest('.async-question-cards')!;
      const rect = element.getBoundingClientRect();
      const bounds = scroller.getBoundingClientRect();
      const style = getComputedStyle(scroller);
      return rect.top >= bounds.top + Number.parseFloat(style.scrollPaddingTop) - 1
        && rect.bottom <= bounds.bottom - Number.parseFloat(style.scrollPaddingBottom) + 1;
    });
    expect(visibleFooter).toBe(true);
    await page.screenshot({ path: `tmp/async-question-fit-${theme}-${width}x${height}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await latest.getByRole('textbox').focus();
  await expect.poll(() => latest.evaluate(element => Number.parseFloat(getComputedStyle(element).getPropertyValue('--question-fade-content-origin')))).toBeGreaterThan(400);
  const beforeKeyboard = await latest.evaluate(element => Number.parseFloat(getComputedStyle(element).getPropertyValue('--question-fade-content-origin')));
  // Headless Chrome has no IME: shrink the visual viewport without changing the layout viewport.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: innerHeight - 320 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => latest.evaluate(element => Number.parseFloat(getComputedStyle(element).getPropertyValue('--question-fade-content-origin')))).toBeLessThan(beforeKeyboard - 250);
  await page.waitForTimeout(350);
  await expect(latest.getByRole('textbox')).toBeFocused();
  await expect(latest.getByRole('textbox')).toBeInViewport({ ratio: 0.9 });
  const keyboardLayout = await latest.evaluate(element => {
    const card = element.getBoundingClientRect();
    const footer = element.querySelector('.async-question-footer')!.getBoundingClientRect();
    const scroller = element.closest('.async-question-cards')!;
    const bottom = scroller.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(scroller).scrollPaddingBottom);
    return { height: card.height, footerBottom: footer.bottom - card.top, footerVisible: footer.bottom <= bottom + 1,
      available: Number.parseFloat(getComputedStyle(element).getPropertyValue('--question-fade-content-origin')) };
  });
  expect(keyboardLayout.height).toBeLessThanOrEqual(Math.max(188, keyboardLayout.available) + 1);
  expect(keyboardLayout.footerBottom).toBeLessThanOrEqual(keyboardLayout.height + 1);
  expect(keyboardLayout.footerVisible).toBe(true);
  await page.screenshot({ path: `tmp/async-question-keyboard-${theme}.png` });
  await page.evaluate(() => {
    Reflect.deleteProperty(visualViewport!, 'height');
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(350);
  const backdropRoots = await latest.evaluate(element => {
    const roots = [];
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (style.filter !== 'none' || style.maskImage !== 'none' || Number(style.opacity) < 1) {
        roots.push({ className: ancestor.className, filter: style.filter, mask: style.maskImage, opacity: style.opacity });
      }
    }
    return roots;
  });
  console.log(JSON.stringify({ event: 'question-glass-backdrop-roots', theme, backdropRoots }));
  expect(backdropRoots).toEqual([]);
  await expect(older.getByRole('textbox')).toBeHidden();
  const expandedHeight = await latest.evaluate(element => element.getBoundingClientRect().height);
  const collapseHeights = await latest.evaluate(async element => {
    element.querySelector<HTMLButtonElement>('header button')!.click();
    const heights: number[] = [];
    const started = performance.now();
    while (performance.now() - started < 350) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      heights.push(element.getBoundingClientRect().height);
    }
    return heights;
  });
  await expect(latest.getByRole('textbox')).toBeHidden();
  await expect.poll(() => latest.evaluate(element => element.getBoundingClientRect().height)).toBeLessThan(expandedHeight);
  const collapsedHeight = await latest.evaluate(element => element.getBoundingClientRect().height);
  expect(collapseHeights.some(height => height > collapsedHeight + 1 && height < expandedHeight - 1)).toBe(true);
  await expect(older.getByRole('textbox')).toBeHidden();
  await latest.getByRole('button', { name: 'Expand', exact: true }).click();
  await latest.getByRole('textbox').fill('My answer');
  await expect(latest.getByRole('button', { name: /Answer later|Close/ })).toHaveCount(0);
  await latest.getByRole('button', { name: 'Collapse', exact: true }).click();
  await expect(latest.getByRole('textbox')).toBeHidden();
  await expect(older.getByRole('textbox')).toBeHidden();
  await latest.getByRole('button', { name: 'Expand', exact: true }).click();
  await expect(latest.getByRole('textbox')).toHaveValue('My answer');
  await latest.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({ sessionId: 'e2e-main', questionMessageId: 'latest', answers: ['My answer'] });
  await expect(latest).toHaveCount(0);
  await expect(older.getByRole('textbox')).toBeVisible();
  await expect(composer).toHaveText('Keep my composer draft');
  await expect(older.locator('header button')).toHaveCount(1);
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setEmulatedMedia', { features: [
    { name: 'color-scheme', value: theme }, { name: 'prefers-reduced-transparency', value: 'reduce' },
  ] });
  await expect.poll(() => older.evaluate(element => getComputedStyle(element).backgroundColor)).toMatch(/^rgb\(/);
  const reduced = await older.evaluate(element => ({ background: getComputedStyle(element).backgroundColor, blur: getComputedStyle(element).backdropFilter }));
  expect(reduced.background).toMatch(/^rgb\(/);
  expect(reduced.blur).toBe('none');
  await client.detach();
  expect(errors).toEqual([]);
});
