import { expect, test } from '@playwright/test';

for (const width of [390, 820, 1440]) {
  test(`composer truncates the empty hint while allowing user text to grow at ${width}px`, async ({ page, context, request }) => {
    const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
    let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
    if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
    expect(account.success).toBe(true);
    await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
    await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
    await page.setViewportSize({ width, height: 1000 });
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.goto('/session/e2e-main', { waitUntil: 'domcontentloaded' });
    const input = page.locator('[data-slot="composer-text-input"]');
    const hint = page.locator('[data-slot="prompt-input-placeholder"]');
    const body = page.locator('[data-slot="prompt-input-body"]');
    const editorFrame = page.locator('[data-slot="prompt-input-editor"]');
    await expect(input).toBeVisible();
    await expect(hint).toBeVisible();
    const initialHeight = await editorFrame.evaluate(element => element.getBoundingClientRect().height);
    const initialBodyHeight = await body.evaluate(element => element.getBoundingClientRect().height);
    const text = await input.getAttribute('aria-placeholder');
    expect(text).toBe('Work with Codex');
    await expect(hint).toHaveCSS('text-align', 'center');
    await input.press('Tab');
    await expect(input).not.toBeFocused();
    await expect(hint).toHaveText(text!);
    const longHint = '与 Codex 一起工作'.repeat(60);
    // Change only the displayed hint to exercise arbitrary length without changing composer state.
    await hint.evaluate((element, text) => { element.textContent = text; }, longHint);
    const geometry = await hint.evaluate(element => {
      const style = getComputedStyle(element);
      return { height: element.getBoundingClientRect().height, width: element.clientWidth, scrollWidth: element.scrollWidth,
        position: style.position, whiteSpace: style.whiteSpace, textOverflow: style.textOverflow, overflow: style.overflow,
        color: style.color, pointerEvents: style.pointerEvents };
    });
    expect(geometry.position).toBe('absolute');
    expect(geometry.whiteSpace).toBe('nowrap');
    expect(geometry.textOverflow).toBe('ellipsis');
    expect(geometry.overflow).toBe('hidden');
    expect(geometry.pointerEvents).toBe('none');
    expect(geometry.height).toBe(26);
    expect(geometry.scrollWidth).toBeGreaterThan(geometry.width);
    expect(await editorFrame.evaluate(element => element.getBoundingClientRect().height)).toBe(initialHeight);
    expect(await body.evaluate(element => element.getBoundingClientRect().height)).toBe(initialBodyHeight);
    const overflow = await input.evaluate(element => element.scrollHeight - element.clientHeight);
    expect(overflow).toBeLessThanOrEqual(1);
    await input.fill('第一行输入');
    await expect(hint).toHaveCount(0);
    const singleLineHeight = await editorFrame.evaluate(element => element.getBoundingClientRect().height);
    expect(singleLineHeight).toBe(initialHeight);
    await input.fill('第一行输入\n第二行输入');
    expect(await editorFrame.evaluate(element => element.getBoundingClientRect().height)).toBe(initialHeight + geometry.height);
    const userText = Array.from({ length: 8 }, (_, index) => `第 ${index + 1} 行用户输入，应保留内容并撑高输入框。`).join('\n');
    await input.fill(userText);
    await expect(hint).toHaveCount(0);
    await expect(input).toHaveText(userText.split('\n').join(''));
    await expect.poll(() => editorFrame.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(initialHeight);
    expect(await input.evaluate(element => getComputedStyle(element).whiteSpace)).toBe('break-spaces');
    console.log(JSON.stringify({ event: 'composer-placeholder-layout', width, initialHeight, initialBodyHeight, geometry, userHeight: await editorFrame.evaluate(element => element.getBoundingClientRect().height) }));
    await input.fill('');
    await expect(hint).toBeVisible();
    await expect.poll(() => editorFrame.evaluate(element => element.getBoundingClientRect().height)).toBe(initialHeight);
    // The browser controls width changes; the hint must not contribute height as the viewport narrows.
    await page.setViewportSize({ width: 360, height: 1000 });
    await expect(input).toHaveText('');
    expect(await editorFrame.evaluate(element => element.getBoundingClientRect().height)).toBe(initialHeight);
    expect(await hint.evaluate(element => element.getBoundingClientRect().height)).toBe(26);
  });
}
