import * as AppleAuthentication from 'expo-apple-authentication';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Wordmark } from '@/components/brand/wordmark';
import { colors } from '@/constants/theme';
import { useSession } from '@/auth/session';

/**
 * Entry screen for signed-out people. There is deliberately no close or back control: every other route
 * is protected, so there is nowhere a signed-out person can go from here. After sign-in the session
 * changes, this route's guard turns off, and the auth gate (src/app/index.tsx) sends the person to
 * onboarding or Communities.
 *
 * Methods: Sign in with Apple (iOS), Google (when configured; on iOS only alongside Apple), and an
 * emailed 6-digit code.
 */
export default function SignInScreen() {
  const session = useSession();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const busy = session.flow === 'sending' || session.flow === 'verifying';
  const showApple = Platform.OS === 'ios' && session.appleAvailable;
  // Offer Google only alongside Sign in with Apple, which is available on iOS only.
  const showGoogle = session.googleAvailable && showApple;

  async function submit() {
    setLocalError(null);
    try {
      if (!sent) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Enter a valid email address.');
        await session.sendEmailCode(email.trim());
        setSent(true);
      } else {
        if (!/^\d{6}$/.test(code.trim())) throw new Error('Enter the 6-digit code from your email.');
        await session.verifyEmailCode(email.trim(), code.trim());
      }
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Sign-in failed.');
    }
  }

  async function resend() {
    setLocalError(null);
    setCode('');
    try { await session.sendEmailCode(email.trim()); } catch (error) { setLocalError(error instanceof Error ? error.message : 'We could not send the code.'); }
  }

  async function social(start: () => Promise<void>) {
    setLocalError(null);
    try { await start(); } catch (error) { setLocalError(error instanceof Error ? error.message : 'Sign-in failed.'); }
  }

  const message = localError || session.error;

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.body}>
      <View style={styles.heading} accessibilityRole="header"><Wordmark width={210} /><Text style={styles.title}>Sign in to Backspace</Text></View>
      {sent ? <Text style={styles.copy}>{`Enter the 6-digit code sent to ${email}. It expires in 10 minutes.`}</Text> : <View style={styles.copySpacer} />}
      {!sent && (showApple || showGoogle) ? <View style={styles.social}>
        {showApple ? <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
          cornerRadius={16}
          style={styles.appleButton}
          onPress={() => { if (!busy) void social(session.signInWithApple); }}
        /> : null}
        {showGoogle ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => social(session.signInWithGoogle)} style={({ pressed }) => [styles.googleButton, pressed && styles.pressed, busy && styles.disabled]}>
          <Text style={styles.googleG}>G</Text><Text style={styles.googleText}>Continue with Google</Text>
        </Pressable> : null}
        <View style={styles.dividerRow}><View style={styles.dividerLine} /><Text style={styles.dividerText}>or</Text><View style={styles.dividerLine} /></View>
      </View> : null}
      <TextInput accessibilityLabel="Email address" autoCapitalize="none" autoComplete="email" autoCorrect={false} editable={!sent && !busy} keyboardType="email-address" onChangeText={setEmail} placeholder="Email address" placeholderTextColor={colors.ink3} style={styles.input} textContentType="emailAddress" value={email} />
      {sent ? <TextInput accessibilityLabel="6-digit code" autoComplete="one-time-code" autoFocus keyboardType="number-pad" maxLength={6} onChangeText={(value) => setCode(value.replace(/\D/g, ''))} placeholder="6-digit code" placeholderTextColor={colors.ink3} style={[styles.input, styles.code]} textContentType="oneTimeCode" value={code} /> : null}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={submit} style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.disabled]}>
        {busy ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.buttonText}>{sent ? 'Verify and continue' : 'Continue with email'}</Text>}
      </Pressable>
      {sent ? <View style={styles.links}>
        <Pressable accessibilityRole="button" hitSlop={8} disabled={busy} onPress={() => { void resend(); }}><Text style={styles.link}>Resend code</Text></Pressable>
        <Pressable accessibilityRole="button" hitSlop={8} disabled={busy} onPress={() => { setSent(false); setCode(''); setLocalError(null); }}><Text style={styles.link}>Use a different email</Text></Pressable>
      </View> : null}
      {message ? <Text style={styles.error}>{message}</Text> : null}
    </View>
    <Text style={styles.legal}>By continuing, you agree to the Backspace Terms and Privacy Policy.</Text>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 24 },
  body: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 40 },
  heading: { alignItems: 'center' },
  title: { color: colors.ink, fontSize: 22, fontWeight: '800', letterSpacing: -0.4, marginTop: 22 },
  copy: { color: colors.ink3, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10, marginBottom: 25, maxWidth: 350 },
  copySpacer: { height: 28 },
  social: { width: '100%' },
  appleButton: { width: '100%', height: 54, marginBottom: 12 },
  googleButton: { width: '100%', height: 54, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.lineStrong, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  googleG: { color: colors.ink, fontSize: 18, fontWeight: '900' },
  googleText: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 18 },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.lineStrong },
  dividerText: { color: colors.ink3, fontSize: 12, fontWeight: '700' },
  input: { width: '100%', height: 56, borderRadius: 16, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, color: colors.ink, fontSize: 16, paddingHorizontal: 16, marginBottom: 12 },
  code: { fontSize: 22, textAlign: 'center', letterSpacing: 5 },
  button: { width: '100%', minHeight: 54, borderRadius: 16, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  buttonText: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  pressed: { opacity: 0.84 },
  disabled: { opacity: 0.6 },
  links: { flexDirection: 'row', gap: 22, marginTop: 18 },
  link: { color: colors.brand2, fontSize: 13, fontWeight: '700' },
  error: { color: colors.pink2, fontSize: 13, textAlign: 'center', marginTop: 16 },
  legal: { color: colors.ink3, fontSize: 10, textAlign: 'center', paddingVertical: 16 },
});
