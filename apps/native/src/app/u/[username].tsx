import { Redirect, useLocalSearchParams } from 'expo-router';

/** Legacy profile path (from @mentions and post authors): forwards to the full profile at /user/[username]. */
export default function LegacyUserProfileRedirect() {
  const { username: raw } = useLocalSearchParams<{ username: string }>();
  const username = typeof raw === 'string' ? raw : '';
  if (!username) return <Redirect href="/(tabs)/profile" />;
  return <Redirect href={{ pathname: '/user/[username]', params: { username } }} />;
}
