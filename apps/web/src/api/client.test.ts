import { afterEach, describe, expect, it, vi } from 'vitest';
import { compile } from '@ghostroute/core';
import {
  ApiError,
  NetworkError,
  createApiClient,
  isApiError,
  isNetworkError,
  newIdempotencyKey,
  shouldFallBackToLocal,
} from './client';

const TOKEN = 'A'.repeat(43);
const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(response: () => Response | Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(async () => response());
  const client = createApiClient({ baseUrl: 'https://api.example.test/', fetch: fetchMock, timeoutMs: 1000 });
  return { client, fetchMock };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('api client: requests', () => {
  it('posts compile text to the base URL and returns the validated draft', async () => {
    const draft = compile({ text: 'Start at the blue gate. Turn left at the mango tree.' }).draft;
    const { client, fetchMock } = setup(() => json({ draft }));
    const out = await client.compileDirections('Start at the blue gate. Turn left at the mango tree.');
    expect(out.draft.checkpoints.length).toBe(draft.checkpoints.length);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/compile');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ text: 'Start at the blue gate. Turn left at the mango tree.' });
  });

  it('sends the token only in the Authorization header, plus Idempotency-Key and If-Match', async () => {
    const { client, fetchMock } = setup(() => json({ version: 2, token: TOKEN, shareUrl: 'https://x.test/route/a?token=b' }));
    const checkpoint = {
      id: ROUTE_ID,
      instruction: 'Go on',
      landmarkCues: [{ id: ROUTE_ID, description: 'Blue gate' }],
    };
    await client.publishVersion(ROUTE_ID, TOKEN, { checkpoints: [checkpoint, checkpoint] }, 4, 'key-12345678');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe(`https://api.example.test/api/routes/${ROUTE_ID}/versions`);
    expect(url).not.toContain(TOKEN);
    expect(headers['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(headers['If-Match']).toBe('"4"');
    expect(headers['Idempotency-Key']).toBe('key-12345678');
    expect(init.credentials).toBe('omit');
  });

  it('generates idempotency keys the API accepts (8 to 128 safe characters)', () => {
    expect(newIdempotencyKey()).toMatch(/^[A-Za-z0-9._~-]{8,128}$/);
  });
});

describe('api client: error mapping', () => {
  it('maps a 422 envelope to ApiError with per-field messages', async () => {
    const { client } = setup(() =>
      json({ error: { code: 'VALIDATION_ERROR', message: 'Request validation failed.', fields: [{ field: 'text', message: 'Too short' }] } }, 422),
    );
    const err = await client.compileDirections('short').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const api = err as ApiError;
    expect(api.status).toBe(422);
    expect(api.code).toBe('VALIDATION_ERROR');
    expect(api.fields).toEqual([{ field: 'text', message: 'Too short' }]);
  });

  it('maps 403 to FORBIDDEN without echoing the token', async () => {
    const { client } = setup(() => json({ error: { code: 'FORBIDDEN', message: 'This link or token is not valid.' } }, 403));
    const err = (await client.getRoute(ROUTE_ID, TOKEN).catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('FORBIDDEN');
    expect(err.status).toBe(403);
    expect(`${err.message} ${JSON.stringify(err.fields)}`).not.toContain(TOKEN);
  });

  it('maps a bare 429 to RATE_LIMITED', async () => {
    const { client } = setup(() => new Response('slow down', { status: 429 }));
    const err = (await client.compileDirections('x'.repeat(10)).catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
  });

  it('maps a non-envelope 502 page to UNKNOWN', async () => {
    const { client } = setup(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    const err = (await client.compileDirections('x'.repeat(10)).catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(502);
    expect(err.code).toBe('UNKNOWN');
  });

  it('maps a 200 body that fails the schema to INVALID_RESPONSE', async () => {
    const { client } = setup(() => json({ draft: { nope: true } }));
    const err = (await client.compileDirections('x'.repeat(10)).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('INVALID_RESPONSE');
  });

  it('maps a 200 body that is not JSON (for example an SPA fallback page) to INVALID_RESPONSE', async () => {
    const { client } = setup(() => new Response('<!doctype html>', { status: 200 }));
    const err = (await client.compileDirections('x'.repeat(10)).catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('INVALID_RESPONSE');
  });
});

describe('api client: network failures', () => {
  it('reports a rejected fetch as NetworkError "unreachable"', async () => {
    const { client } = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    const err = await client.compileDirections('x'.repeat(10)).catch((e: unknown) => e);
    expect(isNetworkError(err)).toBe(true);
    expect((err as NetworkError).kind).toBe('unreachable');
    expect(isApiError(err)).toBe(false);
  });

  it('reports navigator.onLine === false as NetworkError "offline" without calling fetch', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { client, fetchMock } = setup(() => json({}));
    const err = (await client.compileDirections('x'.repeat(10)).catch((e: unknown) => e)) as NetworkError;
    expect(err.kind).toBe('offline');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aborts after the timeout and reports NetworkError "timeout"', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    const client = createApiClient({ baseUrl: '', fetch: fetchMock, timeoutMs: 500 });
    const pending = client.getRoute(ROUTE_ID, TOKEN).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(501);
    const err = (await pending) as NetworkError;
    expect(err).toBeInstanceOf(NetworkError);
    expect(err.kind).toBe('timeout');
  });
});

describe('shouldFallBackToLocal', () => {
  it('is true for network errors, 5xx, 429 and invalid responses, and false for other API errors', () => {
    expect(shouldFallBackToLocal(new NetworkError('unreachable', 'x'))).toBe(true);
    expect(shouldFallBackToLocal(new ApiError(503, 'INTERNAL_ERROR', 'x'))).toBe(true);
    expect(shouldFallBackToLocal(new ApiError(429, 'RATE_LIMITED', 'x'))).toBe(true);
    expect(shouldFallBackToLocal(new ApiError(200, 'INVALID_RESPONSE', 'x'))).toBe(true);
    expect(shouldFallBackToLocal(new ApiError(422, 'VALIDATION_ERROR', 'x'))).toBe(false);
    expect(shouldFallBackToLocal(new ApiError(403, 'FORBIDDEN', 'x'))).toBe(false);
    expect(shouldFallBackToLocal(new Error('boom'))).toBe(false);
  });
});
