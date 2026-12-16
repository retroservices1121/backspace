import { useLocalSearchParams } from 'expo-router';
import { CommunityScreen } from '@/features/communities/community-screen';

/** Community page by uuid: header, join/leave, rooms, members link. */
export default function CommunityRoute() {
  const { uuid } = useLocalSearchParams<{ uuid: string }>();
  return <CommunityScreen uuid={String(uuid ?? '')} />;
}
