import type { ThemeColors } from '../theme/colors';

// The SCI's data colours, taken from the theme so every look stays itself:
// green is the app's live/match colour (Network), the muted gold its outcome
// colour (Waitlist, Invited), grey the secondary text (Repository, not on
// Ol-ga yet) and the agent's apricot glow marks people who have joined.
export function sciColors(colors: ThemeColors) {
  return {
    network: colors.liveFill,
    networkSoft: colors.positiveSoft,
    networkText: colors.positive,
    waitlist: colors.amber,
    waitlistSoft: colors.amberSoft,
    repository: colors.muted,
    joined: colors.glow,
    invited: colors.amber,
    estimated: colors.muted,
  };
}

export type SciColors = ReturnType<typeof sciColors>;
