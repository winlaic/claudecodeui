import { describe, expect, it } from 'vitest';

import { ApiRequestError, readApiJson } from '@/shared/api';

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const failure = <T>(promise: Promise<T>): Promise<unknown> =>
  promise.then(
    () => {
      throw new Error('expected readApiJson to reject');
    },
    (error: unknown) => error,
  );

describe('readApiJson', () => {
  it('resolves the payload for successful envelopes', async () => {
    const data = await readApiJson<{ data: { ok: boolean } }>(
      jsonResponse({ success: true, data: { ok: true } }),
    );
    expect(data.data.ok).toBe(true);
  });

  it('throws an ApiRequestError carrying code/details/status for the structured AppError envelope', async () => {
    const error = await failure(
      readApiJson(
        jsonResponse(
          {
            success: false,
            error: { code: 'BROWSER_USE_SESSION_STOP_FAILED', message: 'Failed to stop.', details: 'inner detail' },
          },
          400,
        ),
      ),
    );
    expect(error).toBeInstanceOf(ApiRequestError);
    const apiError = error as ApiRequestError;
    expect(apiError.message).toBe('Failed to stop.');
    expect(apiError.code).toBe('BROWSER_USE_SESSION_STOP_FAILED');
    expect(apiError.details).toBe('inner detail');
    expect(apiError.status).toBe(400);
  });

  it('preserves top-level details on legacy string envelopes', async () => {
    const error = await failure(
      readApiJson(jsonResponse({ success: false, error: 'boom', details: 'legacy detail' }, 500)),
    );
    expect(error).toBeInstanceOf(ApiRequestError);
    const apiError = error as ApiRequestError;
    expect(apiError.message).toBe('boom');
    expect(apiError.details).toBe('legacy detail');
    expect(apiError.code).toBeUndefined();
    expect(apiError.status).toBe(500);
  });

  it('uses the HTTP status text when the envelope has neither error nor details', async () => {
    const error = await failure(readApiJson(jsonResponse({ success: false }, 502)));
    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as ApiRequestError).message).toBe('Request failed (502)');
    expect((error as ApiRequestError).code).toBeUndefined();
  });
});

describe('unexpected HTTP responses', () => {
  it('keeps gateway status without exposing the HTML response or a parser exception', async () => {
    const result = await failure(readApiJson(new Response('<html>private gateway page</html>', { status: 502 })));
    expect(result).toMatchObject({ status: 502, message: 'HTTP 502' });
    expect(result).toBeInstanceOf(ApiRequestError);
  });

  it('preserves the legacy cursor code and distinguishes an invalid success body', async () => {
    await expect(readApiJson(jsonResponse({ details: { code: 'HISTORY_CURSOR_STALE' } }, 409)))
      .rejects.toMatchObject({ code: 'HISTORY_CURSOR_STALE' });
    await expect(readApiJson(new Response(''))).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('does not convert an intentional cancellation into a visible server error', async () => {
    const aborted = new DOMException('cancelled', 'AbortError');
    const response = new Response();
    response.json = () => Promise.reject(aborted);
    await expect(readApiJson(response)).rejects.toBe(aborted);
  });
});
