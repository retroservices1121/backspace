import { useLocalSearchParams } from 'expo-router';
import { ThreadScreen } from '@/features/messages/thread-screen';

export default function ConversationRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Remount per conversation so drafts and edit state never carry over between threads.
  return <ThreadScreen key={id} conversationId={String(id)} />;
}
