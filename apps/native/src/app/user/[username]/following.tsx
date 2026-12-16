import { useLocalSearchParams } from 'expo-router';
import { usernameFromParam } from '@/features/profiles/profile-core';
import { FollowListScreen } from '@/features/profiles/follow-list-screen';

export default function FollowingRoute() {
  const username = usernameFromParam(useLocalSearchParams<{ username: string }>().username);
  return <FollowListScreen username={username} list="following" />;
}
