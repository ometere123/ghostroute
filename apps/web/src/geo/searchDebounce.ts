// Debounce for search-as-you-type: 250 ms after the last keystroke, and only for 3 or more characters.
// Timers are injectable so tests don't need real time. Pure helper, no network.
export const SEARCH_DEBOUNCE_MS = 250;
export const SEARCH_MIN_CHARS = 3;

/** True when the trimmed text is long enough to search. */
export function isSearchable(text: string): boolean {
  return text.trim().length >= SEARCH_MIN_CHARS;
}

export interface SearchDebouncer {
  /** Schedule a search for `text`. Cancels any earlier pending one. Text under 3 characters just cancels. */
  push(text: string): void;
  cancel(): void;
}

export function createSearchDebouncer(
  run: (text: string) => void,
  delayMs = SEARCH_DEBOUNCE_MS,
  // Wrapped so the browser's setTimeout is never called with `this` set to this object ("Illegal invocation").
  timers: { set: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>; clear: (h: ReturnType<typeof setTimeout>) => void } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h),
  },
): SearchDebouncer {
  let handle: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
  };
  return {
    push(text) {
      cancel();
      const trimmed = text.trim();
      if (!isSearchable(trimmed)) return;
      handle = timers.set(() => {
        handle = null;
        run(trimmed);
      }, delayMs);
    },
    cancel,
  };
}
