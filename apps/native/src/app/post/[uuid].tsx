import { useLocalSearchParams } from 'expo-router';
import { PostThreadScreen } from '@/features/profiles/post-thread-screen';

/** A post thread (web `/post/[uuid]`), opened from profile post rows. */
export default function PostThreadRoute() {
  const params = useLocalSearchParams<{ uuid: string; reply?: string }>();
  const uuid = Array.isArray(params.uuid) ? params.uuid[0] ?? '' : params.uuid ?? '';
  return <PostThreadScreen uuid={uuid} focusReply={params.reply === '1'} />;
}
