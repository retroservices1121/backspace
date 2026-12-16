import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { View } from 'react-native';
import { colors } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { sameUsername, usernameFromParam } from '@/features/profiles/profile-core';
import { ProfileScreen } from '@/features/profiles/profile-screen';
import { SearchButton } from '@/features/profiles/profile-top-bar';

/** Any user's profile, reached from author taps, @mentions, follow lists and search (web `/[username]`). */
export default function UserProfileRoute() {
  const insets = useSafeAreaInsets();
  const me = useMe();
  const username = usernameFromParam(useLocalSearchParams<{ username: string }>().username);
  return <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.canvas }}>
    <ProfileScreen username={username} isSelf={sameUsername(username, me.data?.username)} bottomInset={insets.bottom} topBarRight={<SearchButton />} />
  </View>;
}
