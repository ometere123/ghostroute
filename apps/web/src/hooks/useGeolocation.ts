// React hook over the geolocation service. Nothing starts until `start()` or `capture()` is called from a
// user action. Watching stops on `stop()`, on unmount and while the page is hidden (it resumes when the page
// is visible again, only if the user had started it). Coordinates are never sent anywhere.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getCurrentFix,
  readPermission,
  stateForFix,
  watchFix,
  type GeoFailure,
  type GeoFix,
  type GeoState,
} from '../geo/geolocationService';

export interface UseGeolocation {
  state: GeoState;
  fix: GeoFix | null;
  /** Start watching (user action). */
  start(): void;
  /** Stop watching. */
  stop(): void;
  /** One reading, e.g. for "Use my current location". Resolves null on failure (state is updated). */
  capture(): Promise<GeoFix | null>;
}

export function useGeolocation(): UseGeolocation {
  const [state, setState] = useState<GeoState>('idle');
  const [fix, setFix] = useState<GeoFix | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const wanted = useRef(false);
  const mounted = useRef(true);

  const halt = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
  }, []);

  const onFailure = useCallback((f: GeoFailure) => {
    if (mounted.current) setState(f);
  }, []);

  const begin = useCallback(() => {
    if (stopRef.current) return;
    stopRef.current = watchFix((next) => {
      if (!mounted.current) return;
      setFix(next);
      setState(stateForFix(next));
    }, onFailure);
  }, [onFailure]);

  const start = useCallback(() => {
    wanted.current = true;
    setState('prompting');
    void readPermission().then((p) => {
      if (!mounted.current || !wanted.current) return;
      if (p === 'denied') {
        setState('denied');
        return;
      }
      begin();
    });
  }, [begin]);

  const stop = useCallback(() => {
    wanted.current = false;
    halt();
    setState('idle');
    setFix(null);
  }, [halt]);

  const capture = useCallback(async (): Promise<GeoFix | null> => {
    setState('prompting');
    try {
      const next = await getCurrentFix();
      if (mounted.current) {
        setFix(next);
        setState(stateForFix(next));
      }
      return next;
    } catch (e) {
      onFailure(e === 'denied' || e === 'unavailable' ? e : 'error');
      return null;
    }
  }, [onFailure]);

  useEffect(() => {
    mounted.current = true;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') halt();
      else if (wanted.current) begin();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mounted.current = false;
      wanted.current = false;
      document.removeEventListener('visibilitychange', onVisibility);
      halt();
    };
  }, [begin, halt]);

  return { state, fix, start, stop, capture };
}
