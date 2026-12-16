// Pure appearance helpers (no React Native imports) so `node --test` can cover them.
import { colors as darkColors, type ColorToken } from '@backspace/shared';

/** Web `Themes` (apps/web/src/styles/theme.ts): Dark is the default, Light is the legacy option. */
export type AppearanceMode = 'dark' | 'light';
export type Palette = Record<ColorToken, string>;

export const APPEARANCE_STORAGE_KEY = 'backspace.appearance';

/** Anything other than a stored "light" means the default dark theme. */
export function parseAppearance(value: unknown): AppearanceMode {
  return value === 'light' ? 'light' : 'dark';
}

/**
 * Light palette from the web light theme (white/grey surfaces, #181C1E ink), keeping the purple brand.
 * `brand` is a lighter purple because buttons draw `ink` text on it; `brand2` (accent text, tints) is
 * the full brand purple, which reads well on white. Semantic colours are darkened for contrast on white.
 */
export const lightColors: Palette = {
  canvas: '#F6F6F6',
  canvasRaised: '#FAFAFA',
  surface: '#FFFFFF',
  surfaceRaised: '#F0F0F0',
  ink: '#181C1E',
  ink2: '#46535A',
  ink3: '#66737A',
  line: 'rgba(24,28,30,0.10)',
  lineStrong: 'rgba(24,28,30,0.18)',
  brand: '#B49CFF',
  brand2: '#5822FB',
  brandSoft: 'rgba(88,34,251,0.10)',
  green: '#0EAD69',
  green2: '#0A8A53',
  pink: '#F44464',
  pink2: '#C92A48',
  gold: '#B87500',
};

export function paletteFor(mode: AppearanceMode): Palette {
  return mode === 'light' ? lightColors : darkColors;
}

/**
 * Translucent navigation chrome (tab bar, back header) tinted from each palette's canvas, plus the
 * media scrim (play / remove / camera badges over images) and the icon colour drawn on it. The scrim
 * stays dark in both modes because it sits on photos, so its icon is always white.
 */
export type Chrome = { bar: string; header: string; scrim: string; onScrim: string };

const darkChrome: Chrome = { bar: 'rgba(8,7,13,0.98)', header: 'rgba(8,7,13,0.96)', scrim: 'rgba(8,7,13,0.6)', onScrim: '#FFFFFF' };
const lightChrome: Chrome = { bar: 'rgba(250,250,250,0.98)', header: 'rgba(246,246,246,0.96)', scrim: 'rgba(8,7,13,0.6)', onScrim: '#FFFFFF' };

export function chromeFor(mode: AppearanceMode): Chrome {
  return mode === 'light' ? lightChrome : darkChrome;
}
