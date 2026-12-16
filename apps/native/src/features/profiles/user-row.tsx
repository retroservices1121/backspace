import type { PublicUser } from '@backspace/api-client';
import { router } from 'expo-router';
import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/constants/theme';
import { VerifiedBadge } from './icons';
import { ProfileAvatar } from './profile-avatar';
import { profileHref } from './profile-core';

/** One person in search results and follower/following lists; tapping opens their profile. */
export const UserRow = memo(function UserRow({ user, trailing, showBio = true }: { user: PublicUser; trailing?: ReactNode; showBio?: boolean }) {
  const name = user.name || user.username;
  return <Pressable accessibilityRole="button" accessibilityLabel={`${name}, @${user.username}`} accessibilityHint="Opens their profile" onPress={() => router.push(profileHref(user.username))} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
    <ProfileAvatar media={user.avatar} size={44} square={user.accountType === 'ORG'} />
    <View style={styles.copy}>
      <View style={styles.nameLine}>
        <Text style={styles.name} numberOfLines={1}>{name}</Text>
        {user.verified ? <VerifiedBadge color={user.accountType === 'ORG' ? colors.ink : colors.brand2} size={15} /> : null}
      </View>
      <Text style={styles.handle} numberOfLines={1}>@{user.username}</Text>
      {showBio && user.bio ? <Text style={styles.bio} numberOfLines={2}>{user.bio}</Text> : null}
    </View>
    {trailing}
  </Pressable>;
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  pressed: { backgroundColor: colors.surface },
  copy: { flex: 1, minWidth: 0 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { color: colors.ink, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  handle: { color: colors.ink3, fontSize: 13, marginTop: 1 },
  bio: { color: colors.ink2, fontSize: 13, lineHeight: 18, marginTop: 4 },
});
