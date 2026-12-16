import * as SecureStore from 'expo-secure-store';
import * as Updates from 'expo-updates';
import { Appearance, DevSettings } from 'react-native';
import { APPEARANCE_STORAGE_KEY, type AppearanceMode, parseAppearance } from './appearance-core';

/**
 * The theme is chosen once, at launch: every screen builds its StyleSheet from the colour tokens at
 * module load, so a change is saved here and applied by restarting the app (see `restartApp`).
 */
function readStoredAppearance(): AppearanceMode {
  try {
    return parseAppearance(SecureStore.getItem(APPEARANCE_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

export const appearanceMode: AppearanceMode = readStoredAppearance();

/** The saved choice, which can differ from the running `appearanceMode` until the app restarts. */
export function savedAppearance(): AppearanceMode {
  return readStoredAppearance();
}

// Alerts, keyboards and other system UI follow the chosen theme.
try {
  Appearance.setColorScheme(appearanceMode);
} catch {
  // Not supported on this platform; system UI keeps the app.json style.
}

export async function saveAppearance(mode: AppearanceMode): Promise<void> {
  await SecureStore.setItemAsync(APPEARANCE_STORAGE_KEY, mode);
}

/** Reloads the JS bundle so the saved theme takes effect. */
export async function restartApp(): Promise<void> {
  try {
    await Updates.reloadAsync();
  } catch (error) {
    if (__DEV__) DevSettings.reload();
    else throw error;
  }
}
