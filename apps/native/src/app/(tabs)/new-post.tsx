import { Redirect } from 'expo-router';

/**
 * Route behind the centre "+" tab. Its tab button opens `/compose` instead of switching here, so this
 * screen is only reached by a direct link; it sends the person back to Home.
 */
export default function NewPostTab() {
  return <Redirect href="/(tabs)/home" />;
}
