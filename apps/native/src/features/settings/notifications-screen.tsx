import { SettingsNote, SettingsScreenFrame, SettingsSection } from './settings-ui';

/** Web `pages/settings/notifications.tsx` is a placeholder too: there are no notification settings yet. */
export function NotificationsSettingsScreen() {
  return <SettingsScreenFrame title="Notifications">
    <SettingsSection title="Notifications" description="Per-category notification preferences are coming soon. Email and push delivery currently run at the default frequency." />
    <SettingsNote>When preferences ship, you will be able to choose alerts for replies, follows, market resolutions and community channel mentions here.</SettingsNote>
  </SettingsScreenFrame>;
}
