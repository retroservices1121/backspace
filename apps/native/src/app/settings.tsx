import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthGate } from '@/auth/auth-gate';
import { useSession } from '@/auth/session';
import { BackHeader } from '@/components/back-header';
import { colors } from '@/constants/theme';

/** Placeholder until the settings phase: shows the signed-in account and offers sign out. */
export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const session = useSession();
  const gate = useAuthGate();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    setSigningOut(true); setError(null);
    try {
      await gate.signOut();
      router.replace('/sign-in');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign out.');
    } finally { setSigningOut(false); }
  }

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <BackHeader title="Settings" />
    <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]}>
      <View style={styles.card}>
        <Text style={styles.label}>Signed in as</Text>
        <Text style={styles.value}>{session.user?.email ?? 'Backspace member'}</Text>
      </View>
      <Text style={styles.note}>Account, notification and wallet settings are coming to the app soon.</Text>
      <Pressable accessibilityRole="button" disabled={signingOut} onPress={signOut} style={[styles.signOut, signingOut && styles.disabled]}>
        {signingOut ? <ActivityIndicator color={colors.pink2} /> : <Text style={styles.signOutText}>Sign out</Text>}
      </Pressable>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  body: { padding: 16, gap: 14 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 16 },
  label: { color: colors.ink3, fontSize: 12, fontWeight: '600' },
  value: { color: colors.ink, fontSize: 15, fontWeight: '700', marginTop: 4 },
  note: { color: colors.ink3, fontSize: 14, lineHeight: 20 },
  signOut: { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
  signOutText: { color: colors.pink2, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.6 },
  error: { color: colors.pink2, fontSize: 13, textAlign: 'center' },
});
