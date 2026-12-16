import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AccountSheet } from '@/components/account-sheet';
import { Avatar } from '@/components/avatar';
import { Wordmark } from '@/components/brand/wordmark';
import { colors } from '@/constants/theme';
import { useViewer } from '@/hooks/use-viewer';

/** Home's top app bar (web `NavigationV2/MobileNavigation.tsx`): wordmark + avatar opening the account sheet. */
export function AppTopBar() {
  const viewer = useViewer();
  const [open, setOpen] = useState(false);
  return <View style={styles.root}>
    <Wordmark width={128} />
    <Pressable accessibilityRole="button" accessibilityLabel="Open account menu" hitSlop={8} onPress={() => setOpen(true)} style={styles.avatar}>
      <Avatar media={viewer?.avatar} size={34} />
    </Pressable>
    <AccountSheet visible={open} onClose={() => setOpen(false)} />
  </View>;
}

const styles = StyleSheet.create({
  root: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, backgroundColor: colors.canvas },
  avatar: { borderRadius: 17 },
});
