import { useLocalSearchParams } from 'expo-router';
import { MembersScreen } from '@/features/communities/members-screen';

export default function CommunityMembersRoute() {
  const { uuid } = useLocalSearchParams<{ uuid: string }>();
  return <MembersScreen uuid={String(uuid ?? '')} />;
}
