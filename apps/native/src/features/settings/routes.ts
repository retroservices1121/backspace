import type { Href } from 'expo-router';

/**
 * Settings destinations. `EDIT_PROFILE` is the phase d edit-profile route (`app/settings/profile.tsx`, on
 * the profiles branch). It is typed loosely so this module compiles before that route is merged.
 */
export const SETTINGS_ROUTES = {
  index: '/settings' as Href,
  editProfile: '/settings/profile' as string as Href,
  notifications: '/settings/notifications' as Href,
  security: '/settings/security' as Href,
  wallet: '/settings/wallet' as Href,
  portfolio: '/(tabs)/portfolio' as Href,
  funding: '/market/funding' as Href,
};
