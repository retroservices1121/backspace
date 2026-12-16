import { Alert, Pressable, StyleSheet, Text } from 'react-native';
import { colors } from '@/constants/theme';
import { useFollowingIds, useFollowMutation } from './use-profiles';

/**
 * Follow / Following pill (web `NewProfileScreen`). State comes from the viewer's cached `following` rows
 * and flips immediately; a failed request rolls back and explains why.
 */
export function FollowButton({ accountId, username, compact = false }: { accountId: string; username: string; compact?: boolean }) {
  const following = useFollowingIds().has(accountId);
  const mutation = useFollowMutation();
  function toggle() {
    const follow = !following;
    mutation.mutate({ accountId, follow, username }, {
      onError: (error) => Alert.alert(follow ? 'Could not follow' : 'Could not unfollow', error.message || 'Try again.'),
    });
  }
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={following ? `Unfollow @${username}` : `Follow @${username}`}
    accessibilityState={{ selected: following, busy: mutation.isPending }}
    disabled={mutation.isPending}
    onPress={toggle}
    hitSlop={4}
    style={({ pressed }) => [styles.base, compact && styles.compact, following ? styles.following : styles.follow, pressed && styles.pressed]}
  >
    <Text style={[styles.label, following ? styles.followingLabel : styles.followLabel]}>{following ? 'Following' : 'Follow'}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  base: { minHeight: 36, minWidth: 96, paddingHorizontal: 16, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  compact: { minHeight: 32, minWidth: 84, paddingHorizontal: 12 },
  follow: { backgroundColor: colors.ink },
  following: { borderWidth: 1, borderColor: colors.lineStrong },
  pressed: { opacity: 0.75 },
  label: { fontSize: 14, fontWeight: '700' },
  followLabel: { color: colors.canvas },
  followingLabel: { color: colors.ink },
});
