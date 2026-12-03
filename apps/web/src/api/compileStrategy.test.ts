// Task 58: which compiler produced the draft, and why. **Validates: Requirements 25.2, 25.3, 25.4**
import { compile } from '@ghostroute/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetAiStatusForTests, AI_STATUS_TTL_MS, getAiAvailability } from './aiStatus';
import { compileWithFallback } from './compileStrategy';

const TEXT = 'Start at the blue gate. Turn left at the mango tree. Stop at the yellow kiosk.';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __resetAiStatusForTests();
});

describe('compileWithFallback source', () => {
  const draft = compile({ text: TEXT }).draft;

  it("maps compiler 'ai' to source ai", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ draft, compiler: 'ai' })));
    expect(await compileWithFallback(TEXT)).toMatchObject({ source: 'ai' });
  });

  it("maps compiler 'rules' to source server and keeps the AI fallback reason", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ draft, compiler: 'rules', fallbackReason: 'BUDGET' })));
    expect(await compileWithFallback(TEXT)).toMatchObject({ source: 'server', fallbackReason: 'BUDGET' });
  });

  it('treats an older server answer without a compiler field as server rules', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ draft })));
    const r = await compileWithFallback(TEXT);
    expect(r.source).toBe('server');
    expect(r.fallbackReason).toBeUndefined();
  });

  it('sends preferLocal only when the AI switch is off', async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => json({ draft, compiler: 'rules', fallbackReason: 'USER_PREFERS_LOCAL' }));
    vi.stubGlobal('fetch', f);
    await compileWithFallback(TEXT, { preferLocal: true });
    await compileWithFallback(TEXT);
    expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({ text: TEXT, preferLocal: true });
    expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({ text: TEXT });
  });

  it('compiles on this device when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await compileWithFallback(TEXT)).toMatchObject({ source: 'local', fallbackReason: 'network' });
  });
});

describe('getAiAvailability', () => {
  it('asks once, caches for 5 minutes, then asks again', async () => {
    let t = 1_000;
    let calls = 0;
    const fetchStatus = async () => {
      calls += 1;
      return { available: calls === 1 };
    };
    expect(await getAiAvailability({ now: () => t, fetchStatus })).toBe('available');
    t += AI_STATUS_TTL_MS - 1;
    expect(await getAiAvailability({ now: () => t, fetchStatus })).toBe('available');
    expect(calls).toBe(1);
    t += 2;
    expect(await getAiAvailability({ now: () => t, fetchStatus })).toBe('unavailable');
    expect(calls).toBe(2);
  });

  it('reports unknown when the server cannot be reached', async () => {
    const v = await getAiAvailability({ fetchStatus: async () => { throw new Error('x'); } });
    expect(v).toBe('unknown');
  });
});
