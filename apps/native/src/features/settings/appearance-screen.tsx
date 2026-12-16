import { useState } from 'react';
import { Alert, Text } from 'react-native';
import { appearanceMode } from '@/constants/theme';
import type { AppearanceMode } from '@/lib/appearance-core';
import { restartApp, saveAppearance, savedAppearance } from '@/lib/appearance';
import { CheckIcon, MoonIcon, SunIcon } from './icons';
import { SettingsNote, SettingsRow, SettingsScreenFrame, SettingsSection, settingsStyles } from './settings-ui';

const OPTIONS: { mode: AppearanceMode; label: string; detail: string }[] = [
  { mode: 'dark', label: 'Dark', detail: 'The default Backspace theme' },
  { mode: 'light', label: 'Light', detail: 'Light backgrounds with dark text' },
];

/**
 * Web `pages/settings/appearance.tsx`: Dark (default) or Light. The choice is stored on the device and
 * applied when the app restarts, because screen styles are built from the theme at launch.
 */
export function AppearanceSettingsScreen() {
  const [selected, setSelected] = useState<AppearanceMode>(savedAppearance);
  const [error, setError] = useState<string | null>(null);

  async function choose(mode: AppearanceMode) {
    if (mode === selected) return;
    setError(null);
    try {
      await saveAppearance(mode);
      setSelected(mode);
    } catch {
      setError('Could not save your theme. Try again.');
      return;
    }
    // Choosing the running theme cancels a pending switch; nothing to restart.
    if (mode === appearanceMode) return;
    Alert.alert('Restart to apply', `Backspace will use the ${mode} theme after it restarts.`, [
      { text: 'Later', style: 'cancel' },
      { text: 'Restart now', onPress: () => { restartApp().catch(() => setError('Close and reopen Backspace to apply the theme.')); } },
    ]);
  }

  return <SettingsScreenFrame title="Appearance">
    <SettingsSection title="Backspace theme" description="Backspace is designed for dark mode. Light mode is available as an alternative.">
      {OPTIONS.map((option, index) => {
        const checked = option.mode === selected;
        return <SettingsRow
          key={option.mode}
          first={index === 0}
          label={option.label}
          detail={option.detail}
          accessibilityRole="radio"
          accessibilityState={{ checked }}
          icon={(c) => (option.mode === 'dark' ? <MoonIcon color={c} /> : <SunIcon color={c} />)}
          trailing={checked ? (c) => <CheckIcon color={c} /> : undefined}
          onPress={() => { void choose(option.mode); }}
        />;
      })}
    </SettingsSection>
    {error ? <Text accessibilityRole="alert" style={settingsStyles.inlineError}>{error}</Text> : null}
    {selected !== appearanceMode ? <SettingsNote>Restart Backspace to switch to the {selected} theme.</SettingsNote> : null}
  </SettingsScreenFrame>;
}
