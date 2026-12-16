import { useLocalSearchParams } from 'expo-router';
import { ChannelScreen } from '@/features/communities/channel-screen';

/** Channel (room) chat. Locked rooms show a neutral "not available in the app" notice. */
export default function ChannelRoute() {
  const { uuid, channelUuid } = useLocalSearchParams<{ uuid: string; channelUuid: string }>();
  return <ChannelScreen uuid={String(uuid ?? '')} channelUuid={String(channelUuid ?? '')} />;
}
