import { expect, test } from '@playwright/test';

const prefix = process.env.CLOUDCLI_TEST_PREFIX ?? '/cloudcli';

test.beforeEach(async ({ page, request, context }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post(`${prefix}/api/auth/login`, { data:credentials })).json();
  if (!account.success) account = await (await request.post(`${prefix}/api/auth/register`, { data:credentials })).json();
  expect(account.success).toBe(true);
  await request.post(`${prefix}/api/user/complete-onboarding`, { headers: { Authorization:`Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css',body:''}));
});

test('one server scopes SPA assets, API requests and links and survives a deep-route refresh', async ({ page }) => {
  test.setTimeout(120_000);
  const paths: string[] = [];
  const failures: string[] = [];
  const completedPaths: string[] = [];
  const errors: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === 'http://127.0.0.1:5188') paths.push(url.pathname);
  });
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    // Abortable API reads can be cancelled by navigation; deployment checks track asset delivery and completed API responses.
    if (url.origin === 'http://127.0.0.1:5188' && url.pathname.startsWith(`${prefix}/assets/`)) failures.push(request.failure()?.errorText ?? 'failed');
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== 'http://127.0.0.1:5188') return;
    if (response.ok()) completedPaths.push(url.pathname);
    else if (url.pathname.startsWith(`${prefix}/assets/`)) failures.push(`${url.pathname}: HTTP ${response.status()}`);
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${prefix}/session/e2e-main`);
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  await page.locator('.sidebar-material').getByRole('button', {name:'Projects',exact:true}).click();
  const link = page.locator('[data-session-id="e2e-main"] a.sidebar-glass-item');
  await expect(link).toHaveAttribute('href', `${prefix}/session/e2e-main`);
  await page.reload();
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${prefix}/session/e2e-main$`));
  if (prefix) expect(paths.every(path => path.startsWith(`${prefix}/`))).toBe(true);
  expect(paths.some(path => path === `${prefix}/api/projects`)).toBe(true);
  expect(paths.some(path => path === `${prefix}/health`)).toBe(true);
  expect(completedPaths).toContain(`${prefix}/api/projects`);
  expect(completedPaths).toContain(`${prefix}/health`);
  expect(paths.some(path => path.startsWith(`${prefix}/assets/`))).toBe(true);
  expect(await page.evaluate(() => Reflect.get(window,'__PREFIX_PROXY_INSTALLED__'))).toBeUndefined();
  expect(errors).toEqual([]);
  expect(failures).toEqual([]);
  console.log(JSON.stringify({event:'native-prefix-spa',prefix,requests:paths.length,unscopedRequests:prefix?paths.filter(path=>!path.startsWith(`${prefix}/`)):[],pageErrors:errors.length}));
});

test('chat streams through the prefixed websocket and the final answer survives refresh', async ({ page }) => {
  test.setTimeout(90_000);
  const sockets: string[] = [];
  let streamedOutput = false;
  page.on('websocket', socket => {
    sockets.push(new URL(socket.url()).pathname);
    socket.on('framereceived', frame => {
      if (typeof frame.payload === 'string' && frame.payload.includes('Original task is still running')) streamedOutput = true;
    });
  });
  await page.goto(`${prefix}/session/e2e-main`);
  const input = page.locator('[data-slot="composer-text-input"]');
  await expect(input).toBeVisible();
  await input.fill('Controls native prefix smoke');
  await input.press('Enter');
  await expect.poll(() => streamedOutput, {timeout:20_000}).toBe(true);
  await expect(page.getByText('Original task finished; received supplements and question replies.', {exact:true})).toBeVisible({timeout:25_000});
  expect(sockets).toContain(`${prefix}/ws`);
  await page.reload();
  await expect(page.getByText('Original task finished; received supplements and question replies.', {exact:true})).toBeVisible();
  console.log(JSON.stringify({event:'native-prefix-chat',prefix,sockets}));
});

test('PWA manifest, native service worker scope and API documentation stay in the deployment', async ({page,request}) => {
  test.setTimeout(90_000);
  await page.goto(`${prefix}/session/e2e-main`);
  await expect(page.locator('[data-slot="composer-text-input"]')).toBeVisible();
  const registration = await page.evaluate(async () => {
    const worker = await navigator.serviceWorker.ready;
    return { scope:worker.scope, scriptURL:worker.active?.scriptURL };
  });
  expect(registration.scope).toBe(`http://127.0.0.1:5188${prefix}/`);
  expect(registration.scriptURL).toBe(`http://127.0.0.1:5188${prefix}/sw.js`);
  const manifest = await (await request.get(`${prefix}/manifest.json`)).json();
  expect(manifest.start_url).toBe(`${prefix}/`);
  expect(manifest.scope).toBe(`${prefix}/`);
  expect(manifest.icons.every((icon:{src:string})=>icon.src.startsWith(`${prefix}/icons/`))).toBe(true);
  await page.goto(`${prefix}/api-docs.html`);
  const apiUrl = await page.locator('.api-url').first().textContent();
  expect(apiUrl).toBe(`http://127.0.0.1:5188${prefix}`);
  console.log(JSON.stringify({event:'native-prefix-pwa',prefix,registration,manifestScope:manifest.scope,apiUrl}));
});
