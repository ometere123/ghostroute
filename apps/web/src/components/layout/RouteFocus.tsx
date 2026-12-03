import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const GIVE_UP_MS = 2000;

/**
 * After a client-side route change, moves focus to the page's main heading so keyboard and screen reader users
 * land at the top of the new screen. Screens that load data show their heading a moment later, so this waits for it.
 * It does nothing on first load, when the path did not change, or when focus is already inside a dialog.
 */
export function RouteFocus(): null {
  const { pathname } = useLocation();
  const previous = useRef(pathname);

  useEffect(() => {
    if (previous.current === pathname) return undefined;
    previous.current = pathname;

    const main = document.getElementById('main-content');
    if (!main) return undefined;
    let done = false;

    const focusHeading = (): boolean => {
      if (document.activeElement?.closest('[role="dialog"]')) return true;
      const heading = main.querySelector<HTMLElement>('h1');
      if (!heading) return false;
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: false });
      window.scrollTo?.(0, 0);
      return true;
    };

    if (focusHeading()) return undefined;
    const observer = new MutationObserver(() => {
      if (!done && focusHeading()) {
        done = true;
        observer.disconnect();
      }
    });
    observer.observe(main, { childList: true, subtree: true });
    const timer = window.setTimeout(() => {
      done = true;
      observer.disconnect();
      if (!main.querySelector('h1')) main.focus();
    }, GIVE_UP_MS);
    return () => {
      done = true;
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [pathname]);

  return null;
}
