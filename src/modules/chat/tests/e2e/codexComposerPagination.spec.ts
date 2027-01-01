import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Locator, Page } from '@playwright/test';

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
}

async function checkToolbarGeometry(button: Locator, state: string, width: number) {
  await expect(button).toBeVisible();
  const geometry = await button.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const toolbar = element.closest('.flex-wrap') ?? element.parentElement!;
    const peers = Array.from(toolbar.querySelectorAll('button')).filter(peer => peer !== element)
      .map(peer => ({ label: peer.getAttribute('aria-label') || peer.textContent?.trim(), height: peer.getBoundingClientRect().height, top: peer.getBoundingClientRect().top }))
      .filter(peer => peer.height > 0);
    return { height: rect.height, top: rect.top, peers };
  });
  console.log(JSON.stringify({ state, width, geometry }));
  expect(geometry.height).toBe(32);
  expect(geometry.peers.length).toBeGreaterThan(0);
  expect(geometry.peers.every(peer => peer.height === 32)).toBe(true);
  // Narrow toolbars may wrap; both halves of the split control still share one row.
  if (await button.getAttribute('aria-haspopup') === 'menu') {
    const aligned = await button.evaluate(element => Array.from(element.parentElement!.querySelectorAll('button'))
      .every(peer => Math.abs(peer.getBoundingClientRect().top - element.getBoundingClientRect().top) < 1));
    expect(aligned).toBe(true);
  }
}

async function sampleActionColors(button: Locator, frameCount = 1) {
  return button.evaluate(async (element, count) => {
    const samples = [];
    for (let frame = 0; frame < count; frame++) {
      const style = getComputedStyle(element);
      samples.push({ color: style.color, background: style.backgroundColor,
        textColor: getComputedStyle(element.querySelector('span')!).color,
        iconColor: getComputedStyle(element.querySelector('svg')!).color,
        dark: document.documentElement.classList.contains('dark'), focused: document.activeElement === element });
      if (frame < count - 1) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    return samples;
  }, frameCount);
}

function assertLightForeground(color: string) {
  const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
  expect(channels.every(channel => channel >= 230)).toBe(true);
}

async function mockComposerTurn(page: Page, beforeAcceptance?: Promise<void>) {
  let running = false;
  const startedAt = Date.now();
  const sent: Record<string, unknown>[] = [];
  let emit!: (frame: Record<string, unknown>) => void;
  await page.route('**/api/providers/sessions/running', route => route.fulfill({ json: { success: true, data: {
    sessions: running ? [{ sessionId: 'e2e-main', startedAt, canInterrupt: true }] : [],
  } } }));
  await page.routeWebSocket(/\/ws\?/, socket => {
    emit = frame => socket.send(JSON.stringify(frame));
    const server = socket.connectToServer();
    socket.onMessage(async message => {
      const frame = JSON.parse(message.toString()) as Record<string, unknown>;
      // Test the real client's submission and UI state without leaving unrelated model questions in later geometry cases.
      if (frame.type === 'chat.send') {
        sent.push(frame); running = true;
        await beforeAcceptance;
        // A subscription is not an input receipt. Release the queue head before testing steering.
        socket.send(JSON.stringify({ kind: 'chat_input_outcome', sessionId: 'e2e-main',
          messageId: (frame.options as { messageId: string }).messageId, outcome: 'accepted' }));
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: true,
          activeTurnId: 'toolbar-test-turn', pendingPermissions: [], asyncQuestions: [] }));
      } else if (frame.type === 'chat.steer') {
        sent.push(frame);
        socket.send(JSON.stringify({ kind: 'chat_steer_accepted', sessionId: 'e2e-main', messageId: frame.messageId }));
      } else if (frame.type === 'chat.abort') {
        sent.push(frame); running = false;
        socket.send(JSON.stringify({ kind: 'complete', sessionId: 'e2e-main', timestamp: new Date().toISOString() }));
      } else if (frame.type === 'chat.subscribe') {
        socket.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: 'e2e-main', isProcessing: running,
          activeTurnId: running ? 'toolbar-test-turn' : null, pendingPermissions: [], asyncQuestions: [] }));
      } else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });
  return { sent, emit: (frame: Record<string, unknown>) => emit(frame) };
}

test.describe('running composer appearance', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('the send button keeps its transition during a touch press and settles between actions', async ({ page, context, request }) => {
    await signIn(request, context);
    await mockComposerTurn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/session/e2e-main');
    const editor = page.locator('[data-slot="composer-text-input"]');
    const button = page.locator('.composer-send-primary');
    const events = await button.evaluateHandle(el => {
      const log: string[] = [];
      // Mobile Chrome can retain :active until after the action has changed.
      el.addEventListener('click', () => {
        if (getComputedStyle(el).transitionDuration === '0s') log.push('instant');
      });
      el.addEventListener('transitionend', event => {
        const target = event.target as HTMLElement;
        if ((event as TransitionEvent).propertyName === 'transform' && target.matches('[data-active="true"][data-action]')) {
          log.push(target.dataset.action!);
        }
      });
      return log;
    });
    await editor.fill('First message');
    await button.tap();
    await expect.poll(() => events.jsonValue()).toEqual(['stop']);
    await editor.fill('Follow-up');
    await expect.poll(() => events.jsonValue()).toEqual(['stop', 'steer']);
    await editor.clear();
    await expect.poll(() => events.jsonValue()).toEqual(['stop', 'steer', 'stop']);
    await button.tap();
    await expect.poll(() => events.jsonValue()).toEqual(['stop', 'steer', 'stop', 'send']);
    await expect(button).toBeDisabled();
    await expect.poll(() => button.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(button).toHaveCSS('transition-property', 'none');
    await expect(button.locator('.composer-send-icons > [data-active="true"]')).toHaveCSS('transition-property', 'none');
  });

  test('the glass rim reflects new activity once and stays still while text streams', async ({ page, context, request }) => {
    await signIn(request, context);
    const { emit } = await mockComposerTurn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: {} } }));
    await page.goto('/session/e2e-main');
    const editor = page.locator('[data-slot="composer-text-input"]');
    const light = page.locator('[data-composer-glass] .composer-run-light');
    const glint = light.locator('span');
    await editor.fill('Check the glass rim');
    await expect(light).toBeHidden();
    const transitions = await light.evaluateHandle(el => {
      const events: string[] = [];
      el.addEventListener('transitionend', event => {
        if (event.target === el) events.push(el.dataset.active + ':' + (event as TransitionEvent).propertyName);
      });
      return events;
    });
    await page.getByRole('button', { name: 'Send', exact: true }).tap();
    await expect(light).toBeVisible();
    await expect(light).toHaveCSS('pointer-events', 'none');
    await expect(glint).toHaveCSS('animation-name', 'composer-run-glint');
    await expect(glint).toHaveCSS('animation-iteration-count', '1');
    const checkPosition = async () => {
      // Sample both rectangles in one frame, including during composer expansion.
      const offset = await light.evaluate(el => {
        const surface = el.closest('.composer-editor-surface')!.getBoundingClientRect();
        const rim = el.getBoundingClientRect();
        return { x: (rim.left + rim.right - surface.left - surface.right) / 2, y: rim.top + rim.height / 2 - surface.top };
      });
      expect(Math.abs(offset.x)).toBeLessThan(1);
      expect(Math.abs(offset.y)).toBeLessThanOrEqual(1);
    };
    await checkPosition();
    const initial = await glint.elementHandle();
    const delta = { kind: 'stream_delta', provider: 'codex', sessionId: 'e2e-main' };
    emit({ ...delta, content: 'Start of the reply' });
    await expect(page.locator('.chat-messages-pane')).toContainText('Start of the reply');
    expect(await glint.evaluate((el, previous) => el === previous, initial)).toBe(false);
    const first = await glint.elementHandle();
    await expect.poll(() => light.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    emit({ ...delta, content: ' and another word' });
    await expect(page.locator('.chat-messages-pane')).toContainText('another word');
    await editor.fill('Keep the rim in place\non multiple lines');
    await expect(page.locator('.composer-input-layout')).toHaveAttribute('data-expanded', 'true');
    expect(await glint.evaluate((el, previous) => el === previous, first)).toBe(true);
    await checkPosition();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(light).toBeVisible();
    await expect(light).toHaveCSS('transition-property', 'none');
    await expect(glint).toHaveCSS('animation-name', 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await editor.fill('');
    await page.getByRole('button', { name: 'Stop', exact: true }).tap();
    await expect(light).toBeHidden();
    await expect(glint).toHaveCount(0);
    await expect.poll(() => transitions.jsonValue()).toEqual(expect.arrayContaining([
      'true:opacity', 'true:transform', 'false:opacity', 'false:transform',
    ]));
  });

  test('the default composer skips the glow and only visible sidebar indicators animate', async ({ page, context, request }) => {
    await signIn(request, context);
    await mockComposerTurn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: {} } }));
    await page.goto('/session/e2e-main');
    await page.locator('[data-slot="composer-text-input"]').fill('Check hidden animations');
    await page.getByRole('button', { name: 'Send', exact: true }).tap();
    const glow = page.locator('.composer-run-glow');
    await expect(glow).toHaveAttribute('data-active', 'true');
    await expect(glow).toBeHidden();
    await expect(glow.locator('span')).toHaveCount(0);
    const spoke = page.locator('.sidebar-session-spinner > span').first();
    await expect(spoke).toHaveCSS('animation-play-state', 'paused');
    await page.getByRole('button', { name: 'Open menu', exact: true }).tap();
    await expect(spoke).toHaveCSS('animation-play-state', 'running');
    await page.getByRole('button', { name: 'Close sidebar', exact: true }).tap({ position: { x: 380, y: 200 } });
    await expect(spoke).toHaveCSS('animation-play-state', 'paused');
  });

  for (const viewport of [{ width: 360, height: 780 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    for (const theme of ['light', 'dark'] as const) test(`running composer keeps its silhouette at ${viewport.width}px in ${theme}`, async ({ page, context, request }) => {
      await signIn(request, context);
      await mockComposerTurn(page);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme });
      await page.route('**/api/user/preferences', route => route.fulfill({
        json: { preferences: { theme, uiPreferences: { composerRunGlow: true } } },
      }));
      await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
      await page.goto('/session/e2e-main');
      const composer = page.locator('[data-slot="composer-text-input"]');
      const form = page.locator('.composer-editor-surface');
      await expect(composer).toBeVisible();
      await composer.fill('Keep the composer shape while the agent works');
      await page.getByRole('button', { name: 'Send', exact: true }).tap();
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
      const appearance = await form.evaluate(element => {
        const style = getComputedStyle(element);
        return { corners: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius],
          oldStatusTabs: Array.from(document.querySelectorAll('.chat-activity-tab')).map(tab => tab.textContent),
          bounds: element.getBoundingClientRect().toJSON() };
      });
      console.log(JSON.stringify({ event: 'running-composer-appearance', viewport, theme, appearance }));
      expect(appearance.corners).toEqual(['28px', '28px', '28px', '28px']);
      await expect(page.locator('.chat-activity-tab')).toHaveCount(0);
      const glow = page.locator('.composer-run-glow');
      await expect(glow).toHaveAttribute('data-active', 'true');
      await expect(form.locator('.composer-run-light')).toBeHidden();
      await expect.poll(() => glow.evaluate(element => Number(getComputedStyle(element).opacity))).toBeGreaterThanOrEqual(0.99);
      const canvas = await glow.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const form = element.parentElement!.getBoundingClientRect();
        return { expansion: [form.left - rect.left, form.top - rect.top, rect.right - form.right, rect.bottom - form.bottom],
          padding: getComputedStyle(element).padding, mask: getComputedStyle(element).maskComposite };
      });
      console.log(JSON.stringify({ event: 'running-composer-canvas', viewport, theme, canvas }));
      expect(canvas.expansion.every(side => side >= 32)).toBe(true);
      // Chromium serializes the composite separately for each mask image.
      expect(canvas.mask.split(',').every(composite => composite.trim() === 'exclude')).toBe(true);
      expect(canvas.expansion.every(side => side === Number.parseFloat(canvas.padding))).toBe(true);
      const material = await glow.evaluate(async element => {
        const initial = getComputedStyle(element).getPropertyValue('--composer-glow-angle');
        for (let frame = 0; frame < 12; frame++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const style = getComputedStyle(element);
        const edge = getComputedStyle(element.querySelector('.composer-run-glow__edge')!);
        const near = getComputedStyle(element.querySelector('.composer-run-glow__near')!);
        const far = getComputedStyle(element.querySelector('.composer-run-glow__far')!);
        return { events: style.pointerEvents, angleBefore: initial, angleAfter: style.getPropertyValue('--composer-glow-angle'),
          gradient: edge.backgroundImage, animation: style.animationPlayState,
          edgeOpacity: Number(edge.opacity), haloOpacity: Number(far.opacity), nearFilter: near.filter, farFilter: far.filter };
      });
      console.log(JSON.stringify({ event: 'running-composer-material', viewport, theme, material }));
      expect(material.events).toBe('none');
      expect(material.gradient).toContain('conic-gradient');
      expect(material.edgeOpacity).toBeGreaterThanOrEqual(0.9);
      expect(material.haloOpacity).toBeGreaterThanOrEqual(0.6);
      expect(material.nearFilter).toContain('blur(6px)');
      expect(material.farFilter).toContain('blur(10px)');
      expect(material.animation).toBe('running');
      expect(material.angleAfter).not.toBe(material.angleBefore);
      await composer.focus();
      expect(await form.evaluate(element => getComputedStyle(element).borderTopRightRadius)).toBe('28px');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      expect(await glow.evaluate(element => getComputedStyle(element).animationName)).toBe('none');
      await page.getByRole('button', { name: 'Stop', exact: true }).tap();
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
      await expect(glow).toHaveAttribute('data-active', 'false');
      expect(await form.evaluate(element => getComputedStyle(element).borderTopRightRadius)).toBe('28px');
    });
  }
});

test.describe('mobile input delivery', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('queued previews fold older messages, expand wrapped text and keep the draft untouched', async ({ page, context, request }) => {
    await signIn(request, context);
    await mockComposerTurn(page);
    const prompt = 'Long queued message with automatic wrapping. '.repeat(16);
    const queuedInputs = ['Earlier A', 'Earlier B', 'Next', prompt, 'Last'].map((content, i) => ({
      id: `queued-${i}`, clientId: `client-${i}`, input: { content },
    }));
    await page.route('**/api/providers/sessions/e2e-main/queue', route => route.fulfill({
      json: { success: true, data: { queuedInputs, operations: [] } },
    }));
    await page.goto('/session/e2e-main');
    const editor = page.locator('[data-slot="composer-text-input"]');
    await editor.fill('Keep this draft');
    const cards = page.locator('.composer-pending-card');
    const toggle = page.locator('.submission-queue-toggle');
    const long = cards.locator('[data-queued]').filter({ hasText: 'automatic wrapping' });
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toHaveText(/Next/);
    await expect(toggle).toHaveAccessibleName('Show 2 more');
    await expect(page.locator('.submission-queue-list')).toHaveCSS('row-gap', '5px');
    await expect(long).toHaveAttribute('aria-expanded', 'false');
    const preview = long.locator(':scope > [dir]');
    await expect(preview).not.toHaveCSS('mask-image', 'none');
    expect(await preview.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el.firstElementChild!).lineHeight))).toBeCloseTo(3);
    await long.tap();
    await expect(long).toHaveAttribute('aria-expanded', 'true');
    await expect(long).toHaveCSS('zoom', '1');
    expect(await preview.evaluate(el => el.clientHeight >= el.scrollHeight - 1)).toBe(true);
    await long.press('Enter');
    await expect(long).toHaveAttribute('aria-expanded', 'false');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await toggle.tap();
    await expect(cards).toHaveCount(5);
    await expect(cards.first()).toHaveText(/Earlier A/);
    expect(await cards.first().evaluate(el => el.parentElement!.getAnimations().length)).toBe(0);
    await toggle.tap();
    await expect(cards).toHaveCount(3);
    await expect(editor).toHaveText('Keep this draft');
  });

  test('child errors and stale heartbeats cannot freeze the next send, steer or reply', async ({ page, context, request }) => {
    await signIn(request, context);
    let accept!: () => void;
    const { sent, emit } = await mockComposerTurn(page, new Promise<void>(resolve => { accept = resolve; }));
    const sessionId = 'e2e-main';
    const row = { sessionId, kind: 'text', provider: 'codex', role: 'assistant' };
    const errors: string[] = [];
    page.on('console', event => {
      if (event.text().includes('WebSocket listener error')) errors.push(event.text());
    });
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: {
      success: true, data: { messages: [{ ...row, id: 'old', content: 'Previous answer', timestamp: '2025-12-01T00:00:00Z' }],
        total: 1, hasMore: false, historyVersion: 0 },
    } }));
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    const editor = page.locator('[data-slot="composer-text-input"]');
    const cards = page.locator('.composer-pending-card');
    await expect(pane).toContainText('Previous answer');
    emit({ kind: 'websocket_pong', nonce: -1 });
    emit({ kind: 'error', sessionId, parentToolUseId: 'spawn', threadId: 'child', turnId: 'child-turn',
      content: 'Child failed', seq: 8, historyVersion: 0 });
    await editor.fill('First prompt');
    await page.getByRole('button', { name: 'Send', exact: true }).tap();
    await expect(cards).toContainText('First prompt');
    accept();
    await expect(cards).toHaveCount(0);
    await expect(pane).toContainText('First prompt');
    const native = { ...row, timestamp: new Date().toISOString(), threadId: 'main', turnId: 'toolbar-test-turn' };
    emit({ ...native, id: (sent[0].options as { messageId: string }).messageId,
      role: 'user', nativeItemId: 'native-input', content: 'First prompt' });
    emit({ ...native, id: 'answer', content: 'Live response' });
    await expect(pane).toContainText('Live response');
    await editor.fill('Extra instruction');
    await page.getByRole('button', { name: 'Steer', exact: true }).tap();
    await expect.poll(() => sent.length).toBe(2);
    emit({ ...native, id: sent[1].messageId, role: 'user', content: 'Extra instruction' });
    emit({ ...native, id: 'next', content: 'Continued response' });
    await expect(cards).toHaveCount(0);
    await expect(pane).toContainText('Extra instruction');
    await expect(pane).toContainText('Continued response');
    await expect(pane.locator('.transcript-user-bubble')).toHaveCount(2);
    expect(errors).toEqual([]);
  });
});

test.describe('explicit submission follows the transcript tail', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

  for (const mode of ['send', 'long-send', 'steer'] as const) test(`sending from history resumes tail following: ${mode}`, async ({ page, context, request }) => {
    await signIn(request, context);
    const { sent, emit } = await mockComposerTurn(page);
    await page.route('**/api/providers/sessions/e2e-main/messages*', route => route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 40 }, (_, index) => ({ id: `following-${index}`, sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Following row ${index}\n\n${'Historical Markdown paragraph with enough content to occupy real space.\n\n'.repeat(6)}`,
        timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, index)).toISOString() })), hasMore: false, total: 40,
    } } }));
    await page.goto('/session/e2e-main');
    const pane = page.locator('.chat-messages-pane');
    const composer = page.locator('[data-slot="composer-text-input"]');
    const metrics = () => pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight,
      bottom: element.scrollHeight - element.scrollTop - element.clientHeight }));
    await expect(page.getByText('Following row 39', { exact: true })).toBeVisible();
    await expect.poll(async () => (await metrics()).bottom).toBeLessThanOrEqual(2);
    if (mode === 'steer') {
      await composer.fill('Start a running turn');
      await page.getByRole('button', { name: 'Send', exact: true }).tap();
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    }
    await pane.evaluate(element => { element.scrollTop = element.scrollHeight - element.clientHeight - 1200; });
    await expect.poll(async () => (await metrics()).bottom).toBeGreaterThan(1000);
    const content = mode === 'long-send' ? Array.from({ length: 300 }, (_, index) => `Prompt line ${index}: a long user instruction.`).join('\n') : 'Follow this new instruction';
    await composer.fill(content);
    const before = await metrics();
    await page.getByRole('button', { name: mode === 'steer' ? 'Steer' : 'Send', exact: true }).tap();
    await expect.poll(() => sent.filter(frame => frame.type === (mode === 'steer' ? 'chat.steer' : 'chat.send')).length).toBe(1);
    console.log(JSON.stringify({ event: 'explicit-submission-follow', mode, before, after: await metrics() }));
    await expect.poll(async () => (await metrics()).bottom).toBeLessThanOrEqual(2);
    for (let index = 0; index < 3; index++) {
      emit({ kind: 'stream_delta', provider: 'codex', sessionId: 'e2e-main', content: `Following stream ${index}\n\n${'New paragraph.\n\n'.repeat(12)}` });
      await expect(page.getByText(`Following stream ${index}`, { exact: true })).toBeAttached();
      await expect.poll(async () => (await metrics()).bottom).toBeLessThanOrEqual(2);
    }
    // Following remains interruptible by normal reading gestures; a successful send is not a persistent lock.
    await pane.evaluate(element => { element.scrollTop -= 700; });
    await expect.poll(async () => (await metrics()).bottom).toBeGreaterThan(600);
    const readingTop = (await metrics()).top;
    emit({ kind: 'stream_delta', provider: 'codex', sessionId: 'e2e-main', content: 'Continue while the reader examines history.\n\n'.repeat(10) });
    await expect(page.getByText('Continue while the reader examines history.', { exact: true }).first()).toBeAttached();
    await expect.poll(async () => Math.abs((await metrics()).top - readingTop)).toBeLessThanOrEqual(2);
  });
});

for (const theme of ['light', 'dark'] as const) test(`wide send, split steering and red stop retain light labels in ${theme} mode`, async ({ page, context, request }) => {
  await signIn(request, context);
  await page.emulateMedia({ colorScheme: theme });
  const { sent } = await mockComposerTurn(page);
  await page.goto('/session/e2e-main');
  const composer = page.locator('[data-slot="composer-text-input"]');
  await expect(composer).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
  await composer.fill('Original long task');
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await checkToolbarGeometry(page.getByRole('button', { name: 'Send', exact: true }), 'send', width);
    expect((await page.getByRole('button', { name: 'Send', exact: true }).boundingBox())!.width).toBeGreaterThanOrEqual(80);
  }
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => sent.filter(frame => frame.type === 'chat.send').length).toBe(1);
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(1);
  await composer.fill('A follow-up draft');
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const primary = page.getByRole('button', { name: 'Steer', exact: true });
    await expect(primary).toBeVisible();
    await checkToolbarGeometry(primary, 'steering action', width);
    expect((await primary.boundingBox())!.width).toBe(40);
  }
  const steerColors = (await sampleActionColors(page.getByRole('button', { name: 'Steer', exact: true })))[0];
  assertLightForeground(steerColors.textColor);
  assertLightForeground(steerColors.iconColor);
  const steerBackground = steerColors.background.match(/[\d.]+/g)!.slice(0, 3).map(Number);
  expect(steerBackground[2]).toBeGreaterThan(steerBackground[0]);
  await page.getByRole('button', { name: 'Steer', exact: true }).click();
  await expect.poll(() => sent.filter(frame => frame.type === 'chat.steer').length).toBe(1);
  expect(sent.find(frame => frame.type === 'chat.steer')).toMatchObject({ content: 'A follow-up draft', sessionId: 'e2e-main' });
  const pendingCard = page.getByText('A follow-up draft', { exact: true }).locator('xpath=ancestor::div[contains(@class,"chat-content-width")][1]');
  await expect(pendingCard).toBeVisible();
  expect(await pendingCard.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius];
  })).toEqual(['12px', '12px', '12px', '12px']);
  const pendingMaterial = await pendingCard.evaluate(element => ({ background: getComputedStyle(element).backgroundColor, blur: getComputedStyle(element).backdropFilter }));
  expect(Number(pendingMaterial.background.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)).toBeLessThanOrEqual(0.25);
  expect(pendingMaterial.blur).toContain('blur(12px)');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(composer).toHaveText('');
  const stoppedAfterSteer = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stoppedAfterSteer).toHaveCount(1);
  // Sample the label replacement and ensuing paint frames, not only a settled final color.
  const stopFrames = await sampleActionColors(stoppedAfterSteer, 16);
  for (const frame of stopFrames) {
    assertLightForeground(frame.textColor); assertLightForeground(frame.iconColor);
    expect(frame.dark).toBe(theme === 'dark');
  }
  for (const width of [768, 390]) {
    await composer.focus();
    // Desktop CDP cannot open Android IME; resizing exercises its layout/focus interaction.
    await page.setViewportSize({ width, height: 540 });
    const focusedFrames = await sampleActionColors(stoppedAfterSteer, 16);
    for (const frame of focusedFrames) { assertLightForeground(frame.textColor); assertLightForeground(frame.iconColor); }
    console.log(JSON.stringify({ event: 'composer-action-colors', theme, width, steerColors, stopFrames, focusedFrames }));
  }
  const stopBackground = (await sampleActionColors(stoppedAfterSteer))[0].background.match(/[\d.]+/g)!.slice(0, 3).map(Number);
  expect(stopBackground[0]).toBeGreaterThan(stopBackground[1]);
  expect(stopBackground[0]).toBeGreaterThan(stopBackground[2]);
  await page.getByRole('button', { name: 'Steer', exact: true }).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Send options', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await composer.clear();
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await checkToolbarGeometry(stoppedAfterSteer, 'stop', width);
  }
  await stoppedAfterSteer.click();
  await expect.poll(() => sent.filter(frame => frame.type === 'chat.abort').length).toBe(1);
  await expect(page.getByRole('group', { name: 'Send', exact: true })).toHaveAttribute('data-action', 'stop');
});

test.describe('phone composer layout', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const width of [320, 360, 390]) for (const height of [900, 520]) {
    test(`phone toolbar stays within two rows at ${width}x${height}`, async ({ page, context, request }) => {
      await signIn(request, context);
      await mockComposerTurn(page);
      await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
      await page.setViewportSize({ width, height });
      await page.goto('/session/e2e-main');
      const composer = page.locator('[data-slot="composer-text-input"]');
      const model = page.getByRole('button', { name: /^Select model/ });
      await expect(model).toHaveText(/test-model/);
      const checkRows = async (state: string) => {
        const geometry = await page.locator('[data-slot="prompt-input-footer"]').evaluate(footer => {
          const buttons = Array.from(footer.querySelectorAll('button')).map(button => ({
            label: button.getAttribute('aria-label') ?? button.textContent,
            top: button.getBoundingClientRect().top, width: button.getBoundingClientRect().width,
            height: button.getBoundingClientRect().height,
          })).filter(button => button.width > 0 && button.height > 0);
          const rowTops = [...new Set(buttons.map(button => Math.round(button.top)))];
          return { rows: rowTops.length, rowTops, buttons,
            paneHeight: document.querySelector('.chat-messages-pane')!.clientHeight };
        });
        console.log(JSON.stringify({ width, height, state, geometry }));
        expect(geometry.rows).toBeLessThanOrEqual(2);
        expect(geometry.paneHeight).toBeGreaterThan(0);
      };
      await composer.fill('A task');
      await checkRows('send');
      await page.getByRole('button', { name: 'Send', exact: true }).tap();
      await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
      await checkRows('stop');
      await composer.fill('A steering draft');
      await checkRows('steer');
      await model.tap();
      const menu = page.getByRole('menu', { name: /^Select model/ });
      await expect(menu).toBeVisible();
      const checkMenuBounds = async (phase: string) => {
        const bounds = await menu.evaluate(element => ({
          menu: element.getBoundingClientRect().toJSON(),
          viewport: { left: visualViewport?.offsetLeft ?? 0, top: visualViewport?.offsetTop ?? 0,
            width: visualViewport?.width ?? innerWidth, height: visualViewport?.height ?? innerHeight },
          minWidth: getComputedStyle(element).minWidth, maxWidth: getComputedStyle(element).maxWidth,
        }));
        console.log(JSON.stringify({ event: 'model-menu-bounds', width, height, phase, bounds }));
        expect(bounds.menu.left).toBeGreaterThanOrEqual(bounds.viewport.left + 7.5);
        expect(bounds.menu.right).toBeLessThanOrEqual(bounds.viewport.left + bounds.viewport.width - 7.5);
        expect(bounds.menu.top).toBeGreaterThanOrEqual(bounds.viewport.top + 7.5);
        expect(bounds.menu.bottom).toBeLessThanOrEqual(bounds.viewport.top + bounds.viewport.height - 7.5);
      };
      await checkMenuBounds('opened');
      const collapsedOptions = await menu.getByRole('menuitemradio').count();
      await menu.getByRole('menuitem', { name: 'test-model', exact: true }).tap();
      await expect(menu.getByText('Model', { exact: true })).toBeVisible();
      await expect.poll(() => menu.getByRole('menuitemradio').count()).toBeGreaterThan(collapsedOptions);
      await checkMenuBounds('models-expanded');
      await page.setViewportSize({ width: width === 320 ? 360 : 320, height });
      await expect.poll(() => menu.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return rect.left >= 7.5 && rect.right <= innerWidth - 7.5;
      })).toBe(true);
      await checkMenuBounds('viewport-resized');
      await page.keyboard.press('Escape');
      await expect(composer).toHaveText('A steering draft');
    });
  }
});

test('initial buffering fills a short switched conversation before upward gestures without the loaded-count banner', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.setViewportSize({ width: 1280, height: 6000 });
  let olderReads = 0;
  await page.route('**/api/providers/sessions/e2e-main/messages*', (route) => route.fulfill({ json: { success: true, data: {
    messages: [{ id: 'initial-conversation', sessionId: 'e2e-main', provider: 'codex', kind: 'text', role: 'assistant', content: 'Initial conversation', timestamp: '2026-12-11T00:00:00.000Z' }],
    total: 1, hasMore: false,
  } } }));
  await page.route('**/api/providers/sessions/e2e-reverted/messages*', (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    const start = cursor === 'before-40' ? 20 : cursor === 'before-20' ? 0 : 40;
    if (cursor) olderReads++;
    return route.fulfill({ json: { success: true, data: {
      messages: Array.from({ length: 20 }, (_, index) => ({ id: `short-conversation-${start + index}`, sessionId: 'e2e-reverted', provider: 'codex', kind: 'text', role: 'assistant',
        content: `Short conversation row ${start + index}`, timestamp: new Date(Date.UTC(2026, 11, 11, 0, 0, start + index)).toISOString() })),
      total: 60, totalKnown: false, hasMore: start > 0, cursor: start > 0 ? `before-${start}` : null,
    } } });
  });
  await page.goto('/session/e2e-main');
  await expect(page.getByText('Initial conversation', { exact: true })).toBeVisible();
  await page.locator('a[href="/session/e2e-reverted"]').click();
  await expect(page.getByText('Short conversation row 59', { exact: true })).toBeVisible();
  const pane = page.locator('.chat-messages-pane');
  // The existing two-screen buffer fills this tall viewport before it needs a gesture.
  await expect(pane.locator('[data-message-ids]')).toHaveCount(60);
  expect(olderReads).toBe(2);
  console.log(JSON.stringify({ beforeFirstUpwardGesture: await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight })) }));
  await pane.hover();
  await page.mouse.wheel(0, -80);
  const afterFirstPage = await pane.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight,
    hasHint: /Loaded \d+ messages|Scroll up to load more/.test(element.textContent ?? '') }));
  expect(olderReads).toBe(2);
  await page.mouse.wheel(0, -80);
  await page.waitForTimeout(200);
  console.log(JSON.stringify({ afterFirstPage, olderReadsAfterNextUpwardGesture: olderReads }));
  await expect.poll(() => olderReads).toBe(2);
  await expect(pane.locator('[data-message-ids]')).toHaveCount(60);
  expect(afterFirstPage.top).toBe(0);
  expect(afterFirstPage.height).toBeLessThanOrEqual(afterFirstPage.viewport);
  expect(afterFirstPage.hasHint).toBe(false);
  await page.mouse.wheel(0, -80);
  await page.waitForTimeout(100);
  expect(olderReads).toBe(2);
});
