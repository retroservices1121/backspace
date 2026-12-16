import { useLocalSearchParams } from 'expo-router';
import { CommunitySettingsScreen } from '@/features/communities/community-settings-screen';

export default function SettingsRoute() {
  const { uuid, room } = useLocalSearchParams<{ uuid: string; room?: string }>();
  return <CommunitySettingsScreen uuid={uuid} room={room} />;
}
