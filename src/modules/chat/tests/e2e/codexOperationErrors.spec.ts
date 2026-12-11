import { expect, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

async function signIn(request: APIRequestContext, context: BrowserContext) {
  const credentials = { username: 'codex-e2e', password: 'local-browser-fixture-password' };
  let account = await (await request.post('http://127.0.0.1:3088/api/auth/login', { data: credentials })).json();
  if (!account.success) account = await (await request.post('http://127.0.0.1:3088/api/auth/register', { data: credentials })).json();
  expect(account.success).toBe(true);
  await request.post('http://127.0.0.1:3088/api/user/complete-onboarding', { headers: { Authorization: `Bearer ${account.token}` } });
  await context.addInitScript((token) => localStorage.setItem('auth-token', token), account.token);
}

const history = { operationId: 'history-result', sessionId: 'e2e-reverted', kind: 'edit-send', targetTurnId: 'retained-turn', historyVersion: 1,
  status: 'applied', sendStatus: 'accepted', replacementInput: { content: 'Recovered replacement input' } };

test('completed session operations have no status panel or draft-restore button, including after reload', async ({ page, context, request }) => {
  await signIn(request, context);
  const receipts: Record<string, object> = {
    'history/operations': history,
    'fork/operations': { operationId: 'fork-result', sessionId: 'e2e-reverted', status: 'applied', title: 'Fork', forkSessionId: 'e2e-main' },
    migration: { operationId: 'migration-result', sessionId: 'e2e-reverted', status: 'applied', historyVersion: 1 },
    'native-runs': { operationId: 'run-result', sessionId: 'e2e-reverted', status: 'completed', historyVersion: 1, request: { kind: 'compact' } },
    'metadata/operations': { operationId: 'metadata-result', sessionId: 'e2e-reverted', status: 'applied', kind: 'settings', historyVersion: 1 },
  };
  const reads = new Set<string>();
  for (const [suffix, data] of Object.entries(receipts)) await page.route(`**/api/providers/sessions/e2e-reverted/${suffix}`, async (route) => {
    reads.add(suffix); await route.fulfill({ json: { success: true, data } });
  });
  await page.goto('/session/e2e-reverted');
  await expect(page.getByText('Replacement answer after revert', { exact: true })).toBeVisible();
  await expect.poll(() => reads.size).toBe(5);
  await expect(page.getByRole('button', { name: 'Restore draft', exact: true })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /Revert:|Send:|Compact context:/ })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  reads.clear(); await page.reload();
  await expect(page.getByText('Replacement answer after revert', { exact: true })).toBeVisible();
  await expect.poll(() => reads.size).toBe(5);
  await expect(page.getByRole('button', { name: 'Restore draft', exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a failed replacement uses the native error notice and restores input without exposing receipt states', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.route('**/api/providers/sessions/e2e-reverted/history/operations', (route) => route.fulfill({ json: { success: true,
    data: { ...history, sendStatus: 'failed', error: 'Replacement could not be accepted' } } }));
  await page.goto('/session/e2e-reverted');
  const error = page.getByRole('alert').filter({ hasText: 'Replacement could not be accepted' });
  await expect(error).toBeVisible();
  await expect(error).toContainText('History was reverted, but the new message was not sent');
  await expect(page.getByRole('status').filter({ hasText: /Revert:|Send:/ })).toHaveCount(0);
  await error.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(page.locator('textarea').last()).toHaveValue('Recovered replacement input');
  await error.getByRole('button', { name: 'Dismiss error', exact: true }).click();
  await expect(error).toHaveCount(0);
});

test('an uncertain send can be reconciled from the error notice and then disappears', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.route('**/api/providers/sessions/e2e-reverted/history/operations', (route) => route.fulfill({ json: { success: true,
    data: { ...history, sendStatus: 'unknown', needsReconciliation: true, error: 'Submission receipt is unavailable' } } }));
  let reconciles = 0;
  await page.route('**/api/providers/sessions/e2e-reverted/history/operations/history-result/reconcile', async (route) => {
    reconciles++; await route.fulfill({ json: { success: true, data: history } });
  });
  await page.goto('/session/e2e-reverted');
  const error = page.getByRole('alert').filter({ hasText: 'Submission receipt is unavailable' });
  await expect(error).toBeVisible();
  await error.getByRole('button', { name: 'Check execution result', exact: true }).click();
  await expect.poll(() => reconciles).toBe(1);
  await expect(error).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Restore draft', exact: true })).toHaveCount(0);
});

test('a failed revert HTTP request without a durable receipt uses the same native error bar', async ({ page, context, request }) => {
  await signIn(request, context);
  await page.route('**/api/providers/sessions/e2e-reverted/history/preview', (route) => route.fulfill({ json: { success: true, data: {
    sessionId: 'e2e-reverted', targetTurnId: 'retained-turn', historyVersion: 0, removedTurns: 1, queuedInputs: [], canRevert: true,
  } } }));
  await page.route('**/api/providers/sessions/e2e-reverted/history/revert', (route) => route.fulfill({ status: 503,
    json: { success: false, error: { message: 'Revert service is unavailable' } } }));
  await page.goto('/session/e2e-reverted');
  await expect(page.getByText('Replacement answer after revert', { exact: true })).toBeVisible();
  const composer = page.locator('textarea').last();
  await composer.fill('Keep my current draft');
  await page.getByRole('button', { name: 'Revert before this turn', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  const error = page.getByRole('alert').filter({ hasText: 'Revert service is unavailable' });
  await expect(error).toBeVisible();
  await expect(page.getByText('Revert service is unavailable', { exact: true })).toHaveCount(1);
  await expect(composer).toHaveValue('Keep my current draft');
  await error.getByRole('button', { name: 'Dismiss error', exact: true }).click();
  await expect(error).toHaveCount(0);
});
