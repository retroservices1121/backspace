// Dynamic layer over app.json (which Expo loads first and passes in as `config`).
//
// Google Sign-In's config plugin needs the reversed iOS client ID as a URL
// scheme. It is only added when EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME is set
// (e.g. com.googleusercontent.apps.1234-abcd); without it the plugin would
// fail the build, and the app hides the Google button anyway.
import type { ConfigContext, ExpoConfig } from 'expo/config';

const GOOGLE_PLUGIN = '@react-native-google-signin/google-signin';

export default ({ config }: ConfigContext): ExpoConfig => {
  const iosUrlScheme = process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME?.trim();
  const plugins = (config.plugins ?? []).filter((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) !== GOOGLE_PLUGIN);
  if (iosUrlScheme) plugins.push([GOOGLE_PLUGIN, { iosUrlScheme }]);
  return { ...config, plugins } as ExpoConfig;
};
