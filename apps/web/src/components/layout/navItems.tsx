import type { ReactNode } from 'react';

export interface NavItem {
  to: string;
  label: string;
  /** Matches only the exact path (needed for Home). */
  end: boolean;
  icon: ReactNode;
}

const common = {
  viewBox: '0 0 24 24',
  width: 24,
  height: 24,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: 'false',
} as const;

export const NAV_ITEMS: readonly NavItem[] = [
  {
    to: '/',
    label: 'Home',
    end: true,
    icon: (
      <svg {...common}>
        <path d="M3 11 L12 3 L21 11 V20 H3 Z M9.5 20 V14 H14.5 V20" />
      </svg>
    ),
  },
  {
    to: '/create',
    label: 'Create',
    end: false,
    icon: (
      <svg {...common}>
        <path d="M12 4 V20 M4 12 H20" />
      </svg>
    ),
  },
  {
    to: '/saved',
    label: 'Saved',
    end: false,
    icon: (
      <svg {...common}>
        <path d="M6 3 H18 V21 L12 16.5 L6 21 Z" />
      </svg>
    ),
  },
];
