import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { GhostShape } from '../illustrated/GhostCheckpoint';
import { MobileNav } from './MobileNav';
import { Navigation } from './Navigation';

export interface AppShellProps {
  children: ReactNode;
  /** Slot for a connectivity indicator (online/offline, last synced). */
  statusSlot?: ReactNode;
}

function Logo() {
  return (
    <svg viewBox="0 0 64 64" width={40} height={40} aria-hidden="true" focusable="false" className="shrink-0">
      <circle cx={32} cy={32} r={29} className="fill-oceanBlue stroke-inkCharcoal" strokeWidth={3} />
      <path d="M6 44 Q22 34 32 42 T58 38" fill="none" className="stroke-sunshine" strokeWidth={5} strokeLinecap="round" strokeDasharray="1 9" />
      <g transform="translate(12 10) scale(0.62)">
        <GhostShape variant="stale" animate={false} />
      </g>
    </svg>
  );
}

/** Page frame: skip link, header with wordmark, one main landmark, nav, status slot. */
export function AppShell({ children, statusSlot }: AppShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-warmCream text-inkCharcoal">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:border-2 focus:border-inkCharcoal focus:bg-sunshine focus:px-4 focus:py-3 focus:font-bold"
      >
        Skip to main content
      </a>
      <header className="border-b-[3px] border-inkCharcoal bg-warmCream">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2">
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg font-extrabold text-inkCharcoal no-underline"
          >
            <Logo />
            <span className="text-xl tracking-tight">
              Ghost<span className="text-inkCharcoal underline decoration-tangerine decoration-4 underline-offset-4">Route</span>
            </span>
          </Link>
          <div className="flex min-w-0 max-w-full items-center gap-3">
            {statusSlot ? <div data-slot="connectivity" className="min-w-0">{statusSlot}</div> : null}
            <Navigation />
          </div>
        </div>
        <div aria-hidden="true" className="h-2 border-t-[3px] border-inkCharcoal bg-leafGreen" />
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1 pb-24 md:pb-0">
        {children}
      </main>
      <MobileNav />
    </div>
  );
}
