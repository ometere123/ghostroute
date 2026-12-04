import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_HEADER, DEVICE_STORAGE_KEY, createGeoClient, getDeviceId, geoFailureMessage } from './geoClient';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const candidate = { label: 'Synthetic Market', placeType: 'amenity', lat: 6.5, lng: 3.4 };

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('geoClient 429 handling', () => {
  it('maps body code QUOTA_EXHAUSTED to quota-exhausted', async () => {
    const f = vi.fn().mockResolvedValue(json(429, { error: { code: 'QUOTA_EXHAUSTED', message: 'x' } }));
    const r = await createGeoClient({ fetch: f }).autocomplete({ text: 'market' });
    expect(r.state).toBe('quota-exhausted');
    expect(geoFailureMessage('quota-exhausted')).toBe('Search and routing are unavailable today');
    expect(f).toHaveBeenCalledTimes(1); // no auto-retry
  });

  it('maps body code RATE_LIMITED to the different rate-limited state', async () => {
    const f = vi.fn().mockResolvedValue(json(429, { error: { code: 'RATE_LIMITED', message: 'x' } }));
    expect((await createGeoClient({ fetch: f }).route({ mode: 'walk', waypoints: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }] })).state).toBe('rate-limited');
  });

  it('treats a 429 with no envelope as rate-limited', async () => {
    const f = vi.fn().mockResolvedValue(new Response('slow down', { status: 429 }));
    expect((await createGeoClient({ fetch: f }).status()).state).toBe('rate-limited');
  });
});

describe('geoClient requests', () => {
  it('returns ok data and sends the device header', async () => {
    const f = vi.fn().mockResolvedValue(json(200, { candidates: [candidate], attribution: 'Geoapify' }));
    const r = await createGeoClient({ fetch: f }).autocomplete({ text: 'market', countrycode: 'NG' });
    expect(r.state).toBe('ok');
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/geo/autocomplete');
    expect((init.headers as Record<string, string>)[DEVICE_HEADER]).toBe(localStorage.getItem(DEVICE_STORAGE_KEY));
    expect(JSON.parse(init.body as string)).toEqual({ text: 'market', countrycode: 'ng' });
  });

  it('keeps one device id across calls', () => {
    expect(getDeviceId()).toBe(getDeviceId());
  });

  it('never sends a device position without consent, and marks consented when it does', async () => {
    const f = vi.fn().mockResolvedValue(json(200, { candidates: [], attribution: 'x' }));
    const client = createGeoClient({ fetch: f });
    await client.autocomplete({ text: 'market', bias: { lat: 6, lon: 3, device: true }, consent: false });
    expect(JSON.parse((f.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({ text: 'market' });
    await client.autocomplete({ text: 'market', bias: { lat: 6, lon: 3, device: true }, consent: true });
    expect(JSON.parse((f.mock.calls[1] as [string, RequestInit])[1].body as string)).toEqual({ text: 'market', lat: 6, lon: 3, consented: true });
    expect((await client.reverse({ lat: 6, lon: 3, device: true })).state).toBe('consent-required');
    expect((await client.route({ mode: 'walk', waypoints: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }], includesDevicePosition: true })).state).toBe('consent-required');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('reports NO_KEY bodies as ok data the caller can detect, offline, and error states', async () => {
    const noKey = createGeoClient({ fetch: vi.fn().mockResolvedValue(json(200, { available: false, reason: 'NO_KEY' })) });
    const r = await noKey.reverse({ lat: 1, lon: 1 });
    expect(r.state).toBe('ok');
    const down = createGeoClient({ fetch: vi.fn().mockRejectedValue(new TypeError('x')) });
    expect((await down.status()).state).toBe('offline');
    const bad = createGeoClient({ fetch: vi.fn().mockResolvedValue(json(200, { nope: 1 })) });
    expect((await bad.status()).state).toBe('error');
    const five = createGeoClient({ fetch: vi.fn().mockResolvedValue(json(500, {})) });
    expect((await five.status()).state).toBe('error');
  });

  it('is offline without calling fetch when navigator is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const f = vi.fn();
    expect((await createGeoClient({ fetch: f }).status()).state).toBe('offline');
    expect(f).not.toHaveBeenCalled();
  });
});
