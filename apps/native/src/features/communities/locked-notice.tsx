import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/constants/theme';
import { LockIcon } from './icons';

/**
 * Static notice for rooms the caller cannot read (web `NoChannelAccess`). Deliberately has no subscribe or
 * purchase button and no external payment link: paid access is not sold in the app (App Store 3.1.1).
 */
export function LockedNotice({ title, message }: { title: string; message: string }) {
  return <View style={styles.root} accessibilityRole="summary">
    <View style={styles.icon}><LockIcon color={colors.brand2} /></View>
    <Text style={styles.title}>{title}</Text>
    <Text style={styles.message}>{message}</Text>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  icon: { width: 56, height: 56, borderRadius: 18, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  title: { color: colors.ink, fontSize: 19, fontWeight: '800', textAlign: 'center' },
  message: { color: colors.ink3, fontSize: 14, lineHeight: 21, textAlign: 'center', maxWidth: 320 },
});
