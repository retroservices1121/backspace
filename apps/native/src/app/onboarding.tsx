import { completeOnboarding, runOnboardingFollowUps, type OnboardingFollowUp, type OnboardingFollowUpInput, type OnboardingFollowUpResult, type SelfResponse, type SimpleDate, type User } from '@backspace/api-client';
import { REJECTION_COPY, USERNAME_MAX_LENGTH, validateUsernameFormat } from '@backspace/usernames';
import { useQueryClient } from '@tanstack/react-query';
import type { ImagePickerAsset } from 'expo-image-picker';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthGate } from '@/auth/auth-gate';
import { linkEmail } from '@/auth/token-store';
import { useSession } from '@/auth/session';
import { Wordmark } from '@/components/brand/wordmark';
import { AvatarPicker } from '@/components/onboarding/avatar-picker';
import { DateOfBirthField } from '@/components/onboarding/date-of-birth-field';
import { colors } from '@/constants/theme';
import { loadMe, useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { toAvatarUpload } from '@/lib/media/avatar-upload';
import { createFailureMayHaveCommitted, createProfileErrorMessage, isOnboardingComplete, onboardingStepsFor, planAfterCreateFailure, planOnboardingRetry, validateDateOfBirth } from '@/lib/onboarding-core';

const DISPLAY_NAME_MAX_LENGTH = 50;

/** An existing User row whose required writes (avatar, username/name, private details with date of birth, onboarded flag) have not all succeeded. */
interface PendingProfile {
  user: User;
  /** The identity and name of the User row; reused on retry (the name is replaced when `profile` is outstanding). */
  base: Pick<OnboardingFollowUpInput, 'authId' | 'uuid' | 'displayName' | 'email'>;
  /** Outstanding writes, media first, as last known. Retries reload the profile first and run only what it still lacks. */
  followUps: OnboardingFollowUp[];
}

/** Inline error for the first required write that failed. */
function followUpFailureMessage(user: User, failed: readonly OnboardingFollowUp[], photoPicked: boolean): string {
  if (failed.includes('media')) return `@${user.username} was created, but we couldn’t attach ${photoPicked ? 'your photo or a default avatar' : 'a default avatar'}. Check your connection and try again.`;
  if (failed.includes('profile')) return 'We couldn’t save your username and display name. The username may be taken; change it or try again.';
  if (failed.includes('private') || failed.includes('dateOfBirth')) return 'We couldn’t save your date of birth. Check your connection and try again.';
  return 'We couldn’t finish setting up your account. Check your connection and try again.';
}

/** Shown when GET /user/self could not be reloaded, so it is unknown which writes already committed. */
const RELOAD_ERROR = 'We couldn’t check which of your details were saved. Check your connection and try again.';

/** Shown while it is unknown whether POST /user created the profile (it failed ambiguously and the reload failed too). */
const CREATE_UNRESOLVED_ERROR = 'We couldn’t confirm whether your profile was created. Check your connection and try again.';

/** Shows a one-button notice and resolves once it is dismissed (immediately on web, where Alert is a no-op). */
function notice(title: string, message: string): Promise<void> {
  if (Platform.OS === 'web') return Promise.resolve();
  return new Promise((resolve) => Alert.alert(title, message, [{ text: 'OK', onPress: () => resolve() }], { cancelable: true, onDismiss: () => resolve() }));
}

/**
 * First-run profile setup, based on apps/web/src/pages/auth/onboarding.tsx: profile photo (optional; a
 * default avatar is used otherwise), username, display name and date of birth (all required), then the
 * onboarded flag (UserState), which must also be saved before leaving. Only
 * reachable when the auth gate says `needs-onboarding`; it has no tab bar and no back control, and there is
 * no way to leave it until every required detail is saved.
 *
 * If GET /user/self already returns an incomplete User row (a previous attempt stopped part-way, then the
 * app restarted or the person signed back in), the screen resumes it: saved details are locked and only
 * the missing writes run (see `onboardingStepsFor`).
 */
export default function OnboardingScreen() {
  const insets = useSafeAreaInsets(); const session = useSession(); const gate = useAuthGate(); const queryClient = useQueryClient(); const me = useMe();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [photo, setPhoto] = useState<ImagePickerAsset | null>(null);
  const [dateOfBirth, setDateOfBirth] = useState<SimpleDate | null>(null);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [dobError, setDobError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** Set once POST /user has succeeded here but required follow-ups are outstanding. */
  const [pending, setPending] = useState<PendingProfile | null>(null);
  /**
   * POST /user failed in a way that may have committed and the profile could not be reloaded to check.
   * Every submit reloads GET /user/self first anyway; this keeps the copy honest until a reload resolves it.
   */
  const [createUnresolved, setCreateUnresolved] = useState(false);
  /** A User row that already exists but is incomplete: resume it instead of creating another one. */
  const resumed = useMemo<PendingProfile | null>(() => {
    const existing = me.data;
    if (!existing || isOnboardingComplete(existing) || !session.user) return null;
    return { user: existing, base: { authId: session.user.id, uuid: existing.uuid, displayName: existing.name, email: session.user.email }, followUps: onboardingStepsFor(existing) };
  }, [me.data, session.user]);
  /** The User row this screen is finishing, if POST /user already succeeded (here or earlier). */
  const active = pending ?? resumed;
  const busy = submitting || leaving;
  const mediaPending = !active || active.followUps.includes('media');
  /** Username and display name are editable for a new account, or when the existing row is missing one. */
  const profilePending = !active || active.followUps.includes('profile');
  const dobPending = !active || active.followUps.includes('private') || active.followUps.includes('dateOfBirth');

  // A resumed row missing its username or display name: prefill the editable fields with what it has,
  // once per row (not on every refetch).
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  if (resumed && resumed.followUps.includes('profile') && prefilledFor !== resumed.user.uuid) {
    setPrefilledFor(resumed.user.uuid); setUsername(resumed.user.username); setDisplayName(resumed.user.name);
  }

  /** Client-side rules from @backspace/usernames (format, length, reserved and trademarked handles). */
  function localUsernameError(value: string): string | null {
    const result = validateUsernameFormat(value);
    return result.ok ? null : REJECTION_COPY[result.reason];
  }

  /** Reloads the profile and resolves any legacy claim. `undefined` when either remains unresolved. */
  async function reloadSelf(): Promise<SelfResponse | undefined> {
    try { return await queryClient.fetchQuery({ queryKey: queryKeys.me, queryFn: loadMe, staleTime: 0 }); }
    catch { return undefined; }
  }

  /**
   * Acts on a freshly reloaded profile (see `planOnboardingRetry`): leaves onboarding once it is complete,
   * otherwise keeps the person here with exactly the writes it still lacks. If it could not be loaded, the
   * last known state is kept and nothing is written. Returns the writes to run now, or null.
   */
  function adopt(self: SelfResponse | undefined, known: PendingProfile): OnboardingFollowUp[] | null {
    const plan = planOnboardingRetry(self);
    if (plan.action === 'done') { router.replace('/(tabs)/communities'); return null; }
    if (plan.action === 'write' && self) { setPending({ user: self, base: known.base, followUps: plan.steps }); return plan.steps; }
    if (plan.action === 'create') { setPending(null); setSubmitError('Your profile wasn’t found. Try again.'); return null; }
    setPending(known); setSubmitError(RELOAD_ERROR); return null;
  }

  /**
   * After a round of writes: the reloaded profile, not the write responses, decides what is still missing
   * (a write can commit even though its response was lost). Communities only opens once it is complete.
   */
  async function settle(known: PendingProfile, { photoUploadFailed, failedFollowUps }: OnboardingFollowUpResult) {
    // photoUploadFailed is only set once the default avatar row has actually been written.
    if (photoUploadFailed) await notice('Photo not uploaded', 'We couldn’t upload your photo, so your profile has a default avatar for now.');
    const self = await reloadSelf();
    const missing = adopt(self, { ...known, followUps: failedFollowUps });
    if (missing && self) setSubmitError(followUpFailureMessage(self, missing, Boolean(photo)));
  }

  /**
   * Finishes an existing User row from a freshly reloaded `self`: runs only the writes it still lacks
   * (never POST /user), or leaves onboarding when nothing required is missing.
   */
  async function finish(self: User, form: { handle: string; name: string; avatar: OnboardingFollowUpInput['avatar']; dateOfBirth: SimpleDate | null }) {
    if (!session.user) return;
    const needsProfile = onboardingStepsFor(self).includes('profile');
    const base = { authId: session.user.id, uuid: self.uuid, displayName: needsProfile ? form.name : self.name, email: session.user.email, userStateExists: self.state != null };
    const steps = adopt(self, { user: self, base, followUps: onboardingStepsFor(self) });
    if (!steps) return;
    const result = await runOnboardingFollowUps(apiClient, { ...base, username: needsProfile ? form.handle : self.username, avatar: form.avatar, dateOfBirth: form.dateOfBirth }, steps);
    await settle({ user: self, base, followUps: steps }, result);
  }

  async function submit() {
    setSubmitError(null);
    const handle = username.trim();
    const name = displayName.trim().replace(/\s+/g, ' ');
    const handleProblem = profilePending ? localUsernameError(handle) : null;
    const nameProblem = !profilePending ? null : !name ? 'Add a display name.' : name.length > DISPLAY_NAME_MAX_LENGTH ? `At most ${DISPLAY_NAME_MAX_LENGTH} characters.` : null;
    const dobProblem = dobPending ? validateDateOfBirth(dateOfBirth) : null;
    setUsernameError(handleProblem); setNameError(nameProblem); setDobError(dobProblem);
    if (handleProblem || nameProblem || dobProblem || !session.user) return;
    const avatar = photo ? toAvatarUpload(photo) : null;

    const form = { handle, name, avatar, dateOfBirth };

    setSubmitting(true);
    try {
      // Every attempt starts from the server's state: an earlier attempt (here, or before the app
      // restarted) may have created the User row even though its response was lost. POST /user is only
      // sent once the legacy claim check and a fresh reload confirm there is no row.
      const self = await reloadSelf();
      const plan = planOnboardingRetry(self);
      if (plan.action === 'reload') { setSubmitError(createUnresolved ? CREATE_UNRESOLVED_ERROR : RELOAD_ERROR); return; }
      setCreateUnresolved(false);
      if (self) { await finish(self, form); return; }

      setPending(null);
      if (!dateOfBirth) return; // Validated above.
      // POST /user, then the avatar Media row (picked photo, or a default one), then private details with
      // the date of birth and the onboarded flag (see completeOnboarding).
      const base = { authId: session.user.id, displayName: name, email: session.user.email };
      let created: Awaited<ReturnType<typeof completeOnboarding>>;
      try {
        created = await completeOnboarding(apiClient, { ...base, username: handle, avatar, dateOfBirth });
      } catch (error) {
        // POST /user may have created the row even though it failed here (lost response, 5xx, or a 409 for
        // this account's own row): reload, and carry on with the writes it lacks if it exists.
        const reloaded = createFailureMayHaveCommitted(error) ? await reloadSelf() : undefined;
        const outcome = planAfterCreateFailure(error, reloaded);
        if (outcome.action === 'reload') { setCreateUnresolved(true); setSubmitError(CREATE_UNRESOLVED_ERROR); return; }
        // POST /user refusals (403 access, 409 held handle) get neutral copy; see createProfileErrorMessage.
        if (outcome.action === 'failed' || !reloaded) { setSubmitError(createProfileErrorMessage(error)); return; }
        await finish(reloaded, form);
        return;
      }
      const { user, ...result } = created;
      await settle({ user, base: { ...base, uuid: user.uuid }, followUps: [] }, result);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Something went wrong. Try again.');
    } finally { setSubmitting(false); }
  }

  async function switchAccount() {
    setLeaving(true); setSubmitError(null);
    try { await gate.signOut(); router.replace('/sign-in'); }
    catch (error) { setSubmitError(error instanceof Error ? error.message : 'Could not sign out.'); }
    finally { setLeaving(false); }
  }

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.screen}>
    <ScrollView contentContainerStyle={[styles.body, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
      <Wordmark width={150} />
      <Text style={styles.title} accessibilityRole="header">Finish setting up</Text>
      {!session.user?.email ? <LinkEmailForm /> : <>
      <Text style={styles.copy}>{resumed && !pending && resumed.user.username ? `@${resumed.user.username} is yours. Add the missing details below to finish.` : 'Claim your handle and a few basics. You can refine the rest from settings later.'}</Text>

      <AvatarPicker disabled={busy || !mediaPending} onChange={setPhoto} value={photo} />

      <Text style={styles.label} nativeID="onboarding-username-label">Username</Text>
      <View style={[styles.field, usernameError && styles.fieldInvalid]}>
        <Text style={styles.at}>@</Text>
        <TextInput accessibilityLabelledBy="onboarding-username-label" accessibilityLabel="Username" autoCapitalize="none" autoComplete="username-new" autoCorrect={false} editable={!busy && profilePending} maxLength={USERNAME_MAX_LENGTH + 10} onChangeText={(value) => { setUsername(value); setUsernameError(null); }} placeholder="yourname" placeholderTextColor={colors.ink3} returnKeyType="next" style={styles.fieldInput} textContentType="username" value={active && !profilePending ? active.user.username : username} />
      </View>
      <Text style={usernameError ? styles.fieldError : styles.hint} accessibilityLiveRegion="polite">{usernameError ?? '3–20 characters. Letters, numbers and single underscores; start with a letter.'}</Text>

      <Text style={styles.label} nativeID="onboarding-name-label">Display name</Text>
      <TextInput accessibilityLabelledBy="onboarding-name-label" accessibilityLabel="Display name" autoCapitalize="words" autoComplete="name" editable={!busy && profilePending} maxLength={DISPLAY_NAME_MAX_LENGTH + 10} onChangeText={(value) => { setDisplayName(value); setNameError(null); }} onSubmitEditing={submit} placeholder="Your name" placeholderTextColor={colors.ink3} returnKeyType="done" style={[styles.input, nameError && styles.fieldInvalid]} textContentType="name" value={active && !profilePending ? active.base.displayName : displayName} />
      {nameError ? <Text style={styles.fieldError} accessibilityLiveRegion="polite">{nameError}</Text> : <Text style={styles.hint}>How your name appears to others.</Text>}

      <DateOfBirthField disabled={busy || !dobPending} error={dobError} locked={!dobPending} onChange={(value) => { setDateOfBirth(value); setDobError(null); }} value={dateOfBirth} />

      <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.disabled]}>{submitting ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.buttonText}>{pending || createUnresolved ? 'Try again' : resumed ? 'Finish setup' : 'Create profile'}</Text>}</Pressable>
      {submitError ? <Text style={styles.error} accessibilityRole="alert">{submitError}</Text> : null}

      </>}
      <View style={styles.escape}>
        {session.user?.email ? <Text style={styles.signedInAs}>Signed in as {session.user.email}</Text> : null}
        <Pressable accessibilityRole="button" disabled={busy} onPress={switchAccount}>{leaving ? <ActivityIndicator color={colors.ink2} /> : <Text style={styles.link}>Use a different account</Text>}</Pressable>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function LinkEmailForm() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await linkEmail(email.trim(), sent ? code : undefined);
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Text style={styles.copy}>{sent ? `Enter the six-digit code sent to ${email}.` : 'Verify an email address to finish your profile.'}</Text>
    {sent ? <TextInput accessibilityLabel="Verification code" style={styles.input} keyboardType="number-pad" textContentType="oneTimeCode" maxLength={6} value={code} onChangeText={setCode} editable={!busy} />
      : <TextInput accessibilityLabel="Email address" style={styles.input} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} editable={!busy} />}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <Pressable accessibilityRole="button" style={styles.button} disabled={busy || (sent ? !/^\d{6}$/.test(code) : !email.trim())} onPress={submit}>
      <Text style={styles.buttonText}>{busy ? 'Please wait…' : sent ? 'Verify email' : 'Send code'}</Text>
    </Pressable>
    {sent && <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setSent(false); setCode(''); setError(''); }}>
      <Text style={styles.link}>Change email or request another code</Text>
    </Pressable>}
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  body: { flexGrow: 1, paddingHorizontal: 24, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { color: colors.ink, fontSize: 26, fontWeight: '900', letterSpacing: -0.6, marginTop: 28 },
  copy: { color: colors.ink3, fontSize: 15, lineHeight: 22, marginTop: 8, marginBottom: 22 },
  label: { color: colors.ink2, fontSize: 13, fontWeight: '700', marginBottom: 8, marginTop: 6 },
  field: { flexDirection: 'row', alignItems: 'center', height: 56, borderRadius: 16, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, paddingHorizontal: 16 },
  at: { color: colors.ink3, fontSize: 16, marginRight: 2 },
  fieldInput: { flex: 1, height: '100%', color: colors.ink, fontSize: 16 },
  input: { height: 56, borderRadius: 16, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, color: colors.ink, fontSize: 16, paddingHorizontal: 16 },
  fieldInvalid: { borderColor: colors.pink2 },
  hint: { color: colors.ink3, fontSize: 12, lineHeight: 17, marginTop: 7, marginBottom: 12 },
  fieldError: { color: colors.pink2, fontSize: 12, lineHeight: 17, marginTop: 7, marginBottom: 12 },
  button: { minHeight: 54, borderRadius: 16, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  buttonText: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  pressed: { opacity: 0.84 },
  disabled: { opacity: 0.6 },
  error: { color: colors.pink2, fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 16 },
  escape: { alignItems: 'center', marginTop: 28, paddingTop: 20, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  signedInAs: { color: colors.ink3, fontSize: 12, marginBottom: 10, textAlign: 'center' },
  link: { color: colors.ink2, fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },
});
