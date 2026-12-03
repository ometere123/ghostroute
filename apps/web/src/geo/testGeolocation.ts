// Test helper: a controllable navigator.geolocation / navigator.permissions (a stand-in for the browser API,
// which jsdom does not provide). Used only by tests.
import { vi } from 'vitest';

export interface FakePosition {
  lat: number;
  lng: number;
  accuracy: number;
}

export interface FakeGeo {
  watchPosition: ReturnType<typeof vi.fn>;
  getCurrentPosition: ReturnType<typeof vi.fn>;
  clearWatch: ReturnType<typeof vi.fn>;
  /** Deliver a position to every active watcher. */
  emit(p: FakePosition): void;
  /** Fail every active watcher with a GeolocationPositionError-like code (1 denied, 2 unavailable, 3 timeout). */
  fail(code: number): void;
  /** What the next getCurrentPosition call does. */
  nextCurrent: { position: FakePosition } | { code: number };
  activeWatchers(): number;
  restore(): void;
}

const toPosition = (p: FakePosition) => ({
  coords: { latitude: p.lat, longitude: p.lng, accuracy: p.accuracy },
  timestamp: Date.now(),
});

export function installFakeGeolocation(permission?: 'granted' | 'denied' | 'prompt'): FakeGeo {
  const watchers = new Map<number, { ok: (p: unknown) => void; err: (e: unknown) => void }>();
  let nextId = 1;
  const fake: FakeGeo = {
    nextCurrent: { position: { lat: 6.5, lng: 3.35, accuracy: 10 } },
    watchPosition: vi.fn((ok: (p: unknown) => void, err: (e: unknown) => void) => {
      const id = nextId++;
      watchers.set(id, { ok, err });
      return id;
    }),
    clearWatch: vi.fn((id: number) => {
      watchers.delete(id);
    }),
    getCurrentPosition: vi.fn((ok: (p: unknown) => void, err: (e: unknown) => void) => {
      if ('position' in fake.nextCurrent) ok(toPosition(fake.nextCurrent.position));
      else err({ code: fake.nextCurrent.code });
    }),
    emit: (p) => watchers.forEach((w) => w.ok(toPosition(p))),
    fail: (code) => watchers.forEach((w) => w.err({ code })),
    activeWatchers: () => watchers.size,
    restore: () => {
      delete (navigator as unknown as Record<string, unknown>)['geolocation'];
      delete (navigator as unknown as Record<string, unknown>)['permissions'];
    },
  };
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: fake });
  if (permission) {
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: vi.fn(async () => ({ state: permission })) },
    });
  }
  return fake;
}

export function removeGeolocation(): void {
  delete (navigator as unknown as Record<string, unknown>)['geolocation'];
  delete (navigator as unknown as Record<string, unknown>)['permissions'];
}
