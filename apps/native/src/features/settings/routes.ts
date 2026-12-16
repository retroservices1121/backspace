import type { Href } from 'expo-router';

/**
 * Settings destinations. Every entry must match a route file under `src/app`, so typed routes catch typos.
 * Edit profile (`/settings/profile`) is added when the phase d profiles branch, which owns that route, is merged.
 */
export const SETTINGS_ROUTES = {
  index: '/settings' as Href,
  notifications: '/settings/notifications' as Href,
  security: '/settings/security' as Href,
  wallet: '/settings/wallet' as Href,
  portfolio: '/(tabs)/portfolio' as Href,
  funding: '/market/funding' as Href,
};
