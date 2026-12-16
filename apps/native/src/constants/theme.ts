/**
 * Brand tokens live in the shared workspace package so web and native stay in sync.
 * This module re-exports them so existing `@/constants/theme` imports keep working.
 * `colors` is the dark palette unless the user picked Light in Settings > Appearance (applied at launch).
 */
import { appearanceMode } from '@/lib/appearance';
import { type Chrome, chromeFor, type Palette, paletteFor } from '@/lib/appearance-core';

export { radii, spacing } from '@backspace/shared';
export type { ColorToken, RadiusToken, SpacingToken } from '@backspace/shared';
export { appearanceMode };

export const colors: Palette = paletteFor(appearanceMode);
/** Tab bar / header backgrounds and media scrim for the active appearance. */
export const chrome: Chrome = chromeFor(appearanceMode);
