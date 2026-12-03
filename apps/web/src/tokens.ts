/** Design tokens (Requirement 17.1). Components reference tokens, never raw hex. */
export const tokens = {
  color: {
    leafGreen: '#80A83E',
    tangerine: '#FF9635',
    oceanBlue: '#08C5DF',
    sunshine: '#FFD83D',
    ghostPurple: '#9061D9',
    coral: '#FF6B6B',
    warmCream: '#FFF8E7',
    inkCharcoal: '#263238',
  },
} as const;

export type ColorToken = keyof typeof tokens.color;
