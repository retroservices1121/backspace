import { SettingsScreenFrame, SettingsSection } from './settings-ui';

/** Web `pages/settings/notifications.tsx`: per-category preferences are not built yet on either side. */
export function NotificationSettingsScreen() {
  return <SettingsScreenFrame title="Notifications">
    <SettingsSection
      title="Notifications"
      description="Per-category notification preferences are coming soon. Email and push delivery currently run at the default frequency."
    />
  </SettingsScreenFrame>;
}
