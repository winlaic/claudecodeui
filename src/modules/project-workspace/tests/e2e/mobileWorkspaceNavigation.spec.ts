import { expect, test } from '@playwright/test';

test.use({ hasTouch: true });

for (const theme of ['light', 'dark'] as const) test(`non-desktop view navigation uses two expanded tiers and the elastic fallback in ${theme}`, async ({ page, context, request }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => {
    localStorage.setItem('auth-token', token);
    const nativeMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(pointer: coarse)' || query === '(hover: none)'
      ? { matches: true, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
      : query === '(hover: hover)'
        ? { matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
        : nativeMatchMedia(query);
  }, account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/api/user/preferences', route => route.fulfill({ json: { preferences: { theme } } }));
  await page.route('**/api/plugins', route => route.fulfill({ json: { plugins: ['Notes'].map(name => ({ name: name.toLowerCase(), displayName: name, enabled: true })) } }));
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/session/e2e-main');
  const header = page.locator('header.workspace-header');
  const root = header.locator('.workspace-view-disclosure');
  const picker = header.getByRole('radiogroup', { name: 'Workspace views' });
  await expect(root).toHaveAttribute('data-layout', 'collapsed');
  const seen = new Set<string>();
  let activeLabel = 'Chat';
  for (const width of [320, 360, 390, 640, 767, 820, 1024, 1280, 1600, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(header.locator('[data-workspace-top-controls]')).toHaveCount(1);
    // Crossing the sidebar breakpoint changes the actual allocation while its native spring settles.
    await root.evaluate(async node => {
      let previous = '';
      let stable = 0;
      while (stable < 12) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const main = node.closest('.liquid-main')!.getBoundingClientRect();
        const nav = node.closest<HTMLElement>('[data-workspace-navigation], [data-workspace-top-controls]')!;
        const current = `${main.x.toFixed(2)}:${main.width.toFixed(2)}:${nav.clientWidth}`;
        stable = current === previous ? stable + 1 : 0;
        previous = current;
      }
    });
    const trigger = header.getByRole('button', { name: `Workspace views: ${activeLabel}`, exact: true });
    await expect(root).toHaveAttribute('data-layout', /full|icons|collapsed/);
    expect(await root.getAttribute('data-layout')).toBe('collapsed');
    seen.add('collapsed');
    await expect(trigger).toHaveClass('lg-toolbar-item');
    const triggerBox = await root.locator('.workspace-view-trigger-motion').evaluate(node => node.getBoundingClientRect().toJSON());
    expect(triggerBox.width).toBe(40);
    const leftButton = header.getByRole('button', { name: 'Open menu', exact: true });
    const menuBox = (await header.locator('[data-workspace-top-controls] > button').boundingBox())!;
    const capsuleBox = (await root.locator('.workspace-navigation-capsule > .lg-toolbar-group').boundingBox())!;
    const capsuleGroup = root.locator('.workspace-navigation-capsule > .lg-toolbar-group');
    const item = root.locator('.workspace-navigation-capsule .lg-toolbar-item:last-child');
    expect(await capsuleGroup.evaluate(node => (node as HTMLElement).offsetHeight)).toBe(menuBox.height);
    expect(capsuleBox.y).toBeCloseTo(menuBox.y, 0);
    expect(await item.evaluate(node => (node as HTMLElement).offsetHeight)).toBe(32);
    const material = (node: Element) => {
      const style = getComputedStyle(node);
      return style.getPropertyValue('--lg-field-glass');
    };
    expect(await root.locator('.workspace-navigation-capsule > .lg-toolbar-group').evaluate(material)).toEqual(await leftButton.evaluate(material));
    const originalButton = await trigger.elementHandle();
    await trigger.tap();
    await expect(picker).toBeVisible();
    if (width === 320 && activeLabel === 'Chat') {
      for (const time of [0, 60, 220, 340]) {
        await root.evaluate((node, time) => {
          node.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().duration === 380).forEach(animation => {
            animation.pause();
            animation.currentTime = time;
          });
        }, time);
        const frame = await root.evaluate(node => {
          const button = node.querySelector('.workspace-view-trigger')!.getBoundingClientRect();
          const thumb = node.querySelector('.lg-segmented-thumb')!.getBoundingClientRect();
          const faces = [...node.querySelectorAll('.lg-tab-face')];
          const action = node.closest('.workspace-navigation-actions')!;
          const capsule = node.querySelector<HTMLElement>('.workspace-navigation-capsule');
          return { buttonX: button.x, thumbX: thumb.x, visibleLabels: faces.some(face => Number(getComputedStyle(face).opacity) > 0.01),
            capsule: capsule ? { transform: getComputedStyle(capsule).transform, opacity: getComputedStyle(capsule).opacity,
              scale: getComputedStyle(capsule).transform === 'none' ? 1 : new DOMMatrixReadOnly(getComputedStyle(capsule).transform).a } : null,
            controls: [...action.querySelectorAll<HTMLElement>('.workspace-notifications-action,.workspace-navigation-capsule .lg-toolbar-item')].map(item => ({
              label: item.getAttribute('aria-label'), visibility: getComputedStyle(item).visibility, opacity: getComputedStyle(item).opacity,
              x: item.getBoundingClientRect().x, width: item.getBoundingClientRect().width,
            })) };
        });
        expect(Math.abs(frame.buttonX - frame.thumbX)).toBeLessThan(0.5);
        expect(await root.locator('.workspace-navigation-capsule > .lg-toolbar-group').evaluate(node => (node as HTMLElement).offsetHeight)).toBe(40);
        if (time === 220) expect(frame.capsule?.scale ?? 1).toBeLessThan(.9);
        if (time <= 60) expect(frame.visibleLabels).toBe(false);
        await page.screenshot({ path: `tmp/workspace-morph-${theme}-${time}.png` });
      }
      await root.evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().duration === 380).forEach(animation => animation.play()));
    }
    await expect(picker.getByRole('radio')).toHaveCount(4);
    expect(await picker.getByRole('radio').evaluateAll(nodes => nodes.map(node => node.querySelectorAll('svg').length))).toEqual([1, 1, 1, 1]);
    await expect(root).not.toHaveAttribute('data-picker-transition');
    if (width === 320 && activeLabel === 'Chat') {
      expect(await root.locator('.workspace-navigation-capsule').evaluate(node => Number(getComputedStyle(node).opacity)), 'the hidden capsule must stay transparent after opening').toBeLessThan(.01);
      await page.keyboard.press('Escape');
      for (const time of [60, 160, 300, 379]) {
        await root.evaluate((node, time) => node.closest('.workspace-navigation-actions')!.getAnimations({ subtree: true })
          .filter(animation => animation.effect?.getTiming().duration === 380).forEach(animation => { animation.pause(); animation.currentTime = time; }), time);
        const opacity = await root.locator('.workspace-view-trigger-motion').evaluate(node => Number(getComputedStyle(node).opacity));
        if (time === 60) { expect(opacity).toBeGreaterThan(0); expect(opacity).toBeLessThan(1); }
        if (time >= 300) expect(opacity, 'the travelling button must fade before the closing geometry settles').toBeLessThan(.01);
        await page.screenshot({ path: `tmp/workspace-close-${theme}-${time}.png` });
      }
      await root.evaluate(node => node.closest('.workspace-navigation-actions')!.getAnimations({ subtree: true }).forEach(animation => animation.play()));
      await expect(root).not.toHaveAttribute('data-picker-transition');
      await expect(root.locator('.workspace-view-trigger-motion')).toHaveCSS('opacity', '0');
      await page.screenshot({ path: `tmp/workspace-close-${theme}-settled.png` });
      await header.getByRole('button', { name: 'Workspace views: Chat', exact: true }).tap();
      await expect(root).not.toHaveAttribute('data-picker-transition');
    }
    expect(await originalButton!.evaluate(node => node.isConnected)).toBe(true);
    expect(await picker.locator('.lg-tab-bar-glass,.lg-segmented-thumb,.lg-tab-face,.lg-tab-copy').evaluateAll(nodes =>
      nodes.every(node => !['width', 'right', 'opacity', 'translate'].some(property => (node as HTMLElement).style.getPropertyValue(property))))).toBe(true);
    await expect(picker.locator('.lg-tab-face').first()).toHaveCSS('display', 'contents');
    const bounds = (await picker.boundingBox())!;
    const thumbBox = (await picker.locator(':scope > .lg-segmented-thumb').boundingBox())!;
    expect(thumbBox.height).toBe(triggerBox.height);
    expect(thumbBox.y + thumbBox.height / 2).toBe(triggerBox.y + triggerBox.height / 2);
    expect(bounds.x).toBeGreaterThanOrEqual(64);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
    expect(bounds.height).toBe(thumbBox.height + 4);
    const compact = await picker.evaluate(node => node.hasAttribute('data-compact'));
    if (compact) {
      expect(thumbBox.width).toBe(thumbBox.height);
      const sizes = await picker.getByRole('radio').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
      expect(sizes.every(size => size === bounds.height)).toBe(true);
      seen.add('icons');
    } else seen.add('full');
    await page.screenshot({ path: `tmp/workspace-tiers-${width}-${theme}.png` });
    await picker.getByRole('radio', { name: 'Files', exact: true }).tap();
    await expect(picker).toHaveCount(0);
    await header.getByRole('button', { name: 'Workspace views: Files', exact: true }).tap();
    await expect(root).not.toHaveAttribute('data-picker-transition');
    await expect(picker.getByRole('radio', { name: 'Files', exact: true })).toHaveAttribute('aria-checked', 'true');
    activeLabel = 'Files';
  }
  expect(seen.has('collapsed')).toBe(true);
  expect(seen.has('full') || seen.has('icons')).toBe(true);
  await expect(picker.getByRole('radio', { name: 'Files', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await header.getByRole('button', { name: 'Workspace views: Files', exact: true }).tap();
  await page.touchscreen.tap(20, 200);
  await expect(picker).toHaveCount(0);
  await expect(root).not.toHaveAttribute('data-picker-transition');
  const collapsedPosition = (await root.locator('.workspace-view-trigger-motion').boundingBox())!.x;
  await header.getByRole('button', { name: 'Workspace views: Files', exact: true }).tap();
  const beforeReverse = await root.evaluate(node => {
    node.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().duration === 380).forEach(animation => {
      animation.pause();
      animation.currentTime = 100;
    });
    return node.querySelector('.workspace-view-trigger')!.getBoundingClientRect().x;
  });
  await page.keyboard.press('Escape');
  const afterReverse = await root.evaluate(node => {
    node.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().duration === 380).forEach(animation => {
      animation.pause();
      animation.currentTime = 0;
    });
    return node.querySelector('.workspace-view-trigger')!.getBoundingClientRect().x;
  });
  expect(Math.abs(afterReverse - beforeReverse)).toBeLessThan(0.5);
  await root.evaluate(node => node.getAnimations({ subtree: true }).forEach(animation => animation.play()));
  await expect(root).not.toHaveAttribute('data-picker-transition');
  const restored = header.getByRole('button', { name: 'Workspace views: Files', exact: true });
  await expect(restored).toBeFocused();
  expect((await root.locator('.workspace-view-trigger-motion').boundingBox())!.x).toBe(collapsedPosition);
  await restored.tap();
  await expect(root).not.toHaveAttribute('data-picker-transition');
  const selected = (await picker.getByRole('radio', { name: 'Files', exact: true }).boundingBox())!;
  await page.mouse.move(selected.x + selected.width / 2, selected.y + selected.height / 2);
  await page.mouse.down();
  await expect(picker).toHaveAttribute('data-lifted');
  await page.mouse.up();
  await expect(picker).toHaveCount(0);
});
