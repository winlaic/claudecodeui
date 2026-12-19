import { expect, test } from '@playwright/test';

for (const scenario of [
  { width: 1280, theme: 'light' },
  { width: 1280, theme: 'dark' },
  { width: 390, theme: 'light' },
] as const) test(`whole-chat file drop keeps editor text and previews at ${scenario.width}px in ${scenario.theme}`, async ({ page, context, request }) => {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript(token => localStorage.setItem('auth-token', token), account.token);
  await page.setViewportSize({ width: scenario.width, height: 900 });
  await page.emulateMedia({ colorScheme: scenario.theme });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  const sent: Array<{ content: string; options: { attachments: Array<{ name: string; mimeType: string }> } }> = [];
  await page.routeWebSocket(/\/ws\?/, socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'chat.send') sent.push(frame);
      else server.send(message);
    });
    server.onMessage(message => socket.send(message));
  });
  await page.goto('/session/e2e-main');
  const editor = page.locator('[data-slot="composer-text-input"]');
  await expect(editor).toBeVisible();
  await editor.fill('Keep this draft');
  const region = page.getByTestId('chat-attachment-dropzone');
  const overlay = page.getByTestId('chat-attachment-drop-overlay');
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#9ca3af"/></svg>';
    data.items.add(new File([svg], 'preview.svg', { type: 'image/svg+xml' }));
    data.items.add(new File(['Do not insert these bytes into the editor'], 'notes.txt', { type: 'text/plain' }));
    return data;
  });
  await region.dispatchEvent('dragenter', { dataTransfer: transfer });
  await expect(overlay).toBeVisible();
  await editor.dispatchEvent('dragenter', { dataTransfer: transfer });
  await region.dispatchEvent('dragleave', { dataTransfer: transfer });
  await expect(overlay).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('drop-overlay.png') });
  await editor.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(overlay).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'preview.svg', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove notes.txt', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Remove preview.svg', exact: true })).toHaveCount(1);
  await expect(editor).toHaveText('Keep this draft');
  expect(sent).toHaveLength(0);
  const textOnly = await page.evaluateHandle(() => { const data = new DataTransfer(); data.setData('text/plain', 'text drag'); return data; });
  await region.dispatchEvent('dragenter', { dataTransfer: textOnly });
  await expect(overlay).toHaveCount(0);
  await region.dispatchEvent('dragleave', { dataTransfer: textOnly });
  await region.dispatchEvent('dragenter', { dataTransfer: transfer });
  await expect(overlay).toBeVisible();
  await region.dispatchEvent('dragleave', { dataTransfer: transfer });
  await expect(overlay).toHaveCount(0);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].options.attachments.map(file => file.name)).toEqual(['preview.svg', 'notes.txt']);
  expect(sent[0].options.attachments.map(file => file.mimeType)).toEqual(['image/svg+xml', 'text/plain']);
  expect(sent[0].content).toBe('Keep this draft');
});
