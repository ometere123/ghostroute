import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSearchDebouncer, isSearchable } from './searchDebounce';

afterEach(() => vi.useRealTimers());

describe('searchDebounce', () => {
  it('requires 3 characters', () => {
    expect(isSearchable('ab')).toBe(false);
    expect(isSearchable('  ab ')).toBe(false);
    expect(isSearchable('abc')).toBe(true);
  });

  it('fires once, 250 ms after the last keystroke', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const d = createSearchDebouncer(run);
    d.push('mar');
    vi.advanceTimersByTime(200);
    d.push('mark');
    vi.advanceTimersByTime(249);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('mark');
  });

  it('calls the global timer functions unbound (browsers throw "Illegal invocation" otherwise)', async () => {
    const realSet = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(function (this: unknown, fn: () => void, ms?: number) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return realSet(fn, ms);
    } as typeof setTimeout);
    const run = vi.fn();
    const d = createSearchDebouncer(run, 1);
    expect(() => d.push('market')).not.toThrow();
    spy.mockRestore();
    await new Promise((r) => realSet(r, 20));
    expect(run).toHaveBeenCalledWith('market');
  });

  it('short text cancels a pending search', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const d = createSearchDebouncer(run);
    d.push('market');
    d.push('ma');
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
  });
});
