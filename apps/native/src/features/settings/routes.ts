import type { Href } from 'expo-router';

/** Settings destinations. Every entry must match a route file under `src/app`, so typed routes catch typos. */
export const SETTINGS_ROUTES = {
  index: '/settings' as Href,
  editProfile: '/settings/profile' as Href,
  account: '/settings/account' as Href,
  notifications: '/settings/notifications' as Href,
  appearance: '/settings/appearance' as Href,
  security: '/settings/security' as Href,
  wallet: '/settings/wallet' as Href,
  portfolio: '/(tabs)/portfolio' as Href,
  funding: '/market/funding' as Href,
};
