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
  /** Derived shades. Mirror src/styles/tokens.css; contrast.test.ts checks both agree. */
  derived: {
    leafGreenInk: '#4B6620',
    tangerineInk: '#9A4A00',
    oceanBlueInk: '#04687A',
    ghostPurpleInk: '#6A3CB5',
    coralInk: '#B3262E',
    leafGreenTint: '#E6EFD2',
    tangerineTint: '#FFE6CC',
    oceanBlueTint: '#CDF3F9',
    sunshineTint: '#FFF1B3',
    ghostPurpleTint: '#E9DEFA',
    coralTint: '#FFDCDC',
    white: '#FFFFFF',
    inkMuted: '#4A5A62',
  },
} as const;

export type ColorToken = keyof typeof tokens.color;
