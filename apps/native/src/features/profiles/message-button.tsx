import type { Profile } from '@backspace/api-client';
import { router } from 'expo-router';
import { ActivityIndicator, Alert, Pressable, StyleSheet } from 'react-native';
import { MessagesIcon } from '@/components/icons';
import { colors } from '@/constants/theme';
import { AddMembersError, useStartConversation } from '@/features/messages/use-messages';

/**
 * "Message" on someone else's profile (web `NewProfileScreen` IconCircle): reopens your 1:1 conversation
 * with them, or starts one, and opens the thread.
 */
export function MessageButton({ profile }: { profile: Pick<Profile, 'id' | 'username' | 'name'> }) {
  const start = useStartConversation();
  function open() {
    if (start.isPending) return;
    start.mutate([{ id: profile.id, username: profile.username, name: profile.name ?? null, avatar: null }], {
      onSuccess: (id) => router.push({ pathname: '/messages/[id]', params: { id } }),
      onError: (failure) => {
        if (failure instanceof AddMembersError && failure.conversationId) {
          router.push({ pathname: '/messages/[id]', params: { id: failure.conversationId } });
          return;
        }
        Alert.alert('Could not open messages', failure.message || 'Try again.');
      },
    });
  }
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={`Message @${profile.username}`}
    accessibilityState={{ busy: start.isPending, disabled: start.isPending }}
    disabled={start.isPending}
    hitSlop={4}
    onPress={open}
    style={({ pressed }) => [styles.circle, pressed && styles.pressed]}
  >
    {start.isPending ? <ActivityIndicator color={colors.ink} size="small" /> : <MessagesIcon color={colors.ink} width={18} height={18} />}
  </Pressable>;
}

const styles = StyleSheet.create({
  circle: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
});
