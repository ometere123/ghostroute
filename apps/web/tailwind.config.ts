import type { Config } from 'tailwindcss';

// Palette is mandatory (Requirement 17.1). Mirrors src/tokens.ts and src/styles/tokens.css.
// Components reference these names, never raw hex.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'media',
  theme: {
    extend: {
      colors: {
        leafGreen: { DEFAULT: '#80A83E', ink: 'var(--color-leaf-green-ink)', tint: 'var(--color-leaf-green-tint)' },
        tangerine: { DEFAULT: '#FF9635', ink: 'var(--color-tangerine-ink)', tint: 'var(--color-tangerine-tint)' },
        oceanBlue: { DEFAULT: '#08C5DF', ink: 'var(--color-ocean-blue-ink)', tint: 'var(--color-ocean-blue-tint)' },
        sunshine: { DEFAULT: '#FFD83D', tint: 'var(--color-sunshine-tint)' },
        ghostPurple: { DEFAULT: '#9061D9', ink: 'var(--color-ghost-purple-ink)', tint: 'var(--color-ghost-purple-tint)' },
        coral: { DEFAULT: '#FF6B6B', ink: 'var(--color-coral-ink)', tint: 'var(--color-coral-tint)' },
        warmCream: '#FFF8E7',
        inkCharcoal: { DEFAULT: '#263238', muted: 'var(--color-ink-muted)' },
        paper: 'var(--color-white)',
      },
      fontFamily: {
        display: 'var(--font-display)',
        body: 'var(--font-body)',
      },
      fontSize: {
        sm: 'var(--text-sm)',
        base: 'var(--text-base)',
        lg: 'var(--text-lg)',
        xl: 'var(--text-xl)',
        '2xl': 'var(--text-2xl)',
        '3xl': 'var(--text-3xl)',
        journey: 'var(--text-journey)',
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        pill: 'var(--radius-pill)',
      },
      boxShadow: {
        'sticker-sm': 'var(--shadow-sticker-sm)',
        sticker: 'var(--shadow-sticker)',
        'sticker-lg': 'var(--shadow-sticker-lg)',
        focus: 'var(--focus-ring)',
      },
      minHeight: { touch: 'var(--touch-target)' },
      minWidth: { touch: 'var(--touch-target)' },
      zIndex: {
        raised: 'var(--z-raised)',
        nav: 'var(--z-nav)',
        overlay: 'var(--z-overlay)',
        dialog: 'var(--z-dialog)',
        toast: 'var(--z-toast)',
      },
      transitionDuration: {
        fast: 'var(--duration-fast)',
        base: 'var(--duration-base)',
        slow: 'var(--duration-slow)',
      },
      animation: {
        spin: 'gr-spin 0.8s linear infinite',
        pulse: 'gr-pulse 1.6s ease-in-out infinite',
        pop: 'gr-pop var(--duration-base) var(--ease-out)',
      },
    },
  },
  plugins: [],
} satisfies Config;
