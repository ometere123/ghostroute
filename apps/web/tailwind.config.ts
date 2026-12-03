import type { Config } from 'tailwindcss';

// Palette is mandatory (Requirement 17.1). Mirrors src/tokens.ts and src/index.css.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'media',
  theme: {
    extend: {
      colors: {
        leafGreen: '#80A83E',
        tangerine: '#FF9635',
        oceanBlue: '#08C5DF',
        sunshine: '#FFD83D',
        ghostPurple: '#9061D9',
        coral: '#FF6B6B',
        warmCream: '#FFF8E7',
        inkCharcoal: '#263238',
      },
    },
  },
  plugins: [],
} satisfies Config;
