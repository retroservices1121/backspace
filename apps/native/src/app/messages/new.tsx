import { useLocalSearchParams } from 'expo-router';
import { NewMessageScreen } from '@/features/messages/new-message-screen';

/** New conversation, or "Add people" to an existing one when `conversationId` is set. */
export default function NewMessageRoute() {
  const { conversationId } = useLocalSearchParams<{ conversationId?: string }>();
  return <NewMessageScreen conversationId={typeof conversationId === 'string' && conversationId ? conversationId : undefined} />;
}
