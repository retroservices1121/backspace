import { completeOnboarding, runOnboardingFollowUps, type OnboardingFollowUp, type OnboardingFollowUpInput, type OnboardingFollowUpResult, type SelfResponse, type SimpleDate, type User } from '@backspace/api-client';
import { REJECTION_COPY, USERNAME_MAX_LENGTH, validateUsernameFormat } from '@backspace/usernames';
import { useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import type { ImagePickerAsset } from 'expo-image-picker';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthGate } from '@/auth/auth-gate';
import { useSession } from '@/auth/session';
import { Wordmark } from '@/components/brand/wordmark';
import { AvatarPicker } from '@/components/onboarding/avatar-picker';
import { DateOfBirthField } from '@/components/onboarding/date-of-birth-field';
import { colors } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { toAvatarUpload } from '@/lib/media/avatar-upload';
import { createProfileErrorMessage, hasRequiredStep, isOnboardingComplete, onboardingStepsFor, validateDateOfBirth } from '@/lib/onboarding-core';

const DISPLAY_NAME_MAX_LENGTH = 50;

/** An existing User row whose required writes (avatar, username/name, private details with date of birth) have not all succeeded. */
interface PendingProfile {
  user: User;
  /** The identity and name of the User row; reused on retry (the name is replaced when `profile` is outstanding). */
  base: Pick<OnboardingFollowUpInput, 'authId' | 'uuid' | 'displayName' | 'email'>;
  /** Outstanding writes, media first. Empty when they all succeeded but the profile could not be reloaded. */
  followUps: OnboardingFollowUp[];
}

/** Inline error for the first required write that failed. */
function followUpFailureMessage(user: User, failed: readonly OnboardingFollowUp[], photoPicked: boolean): string {
  if (failed.includes('media')) return `@${user.username} was created, but we couldn’t attach ${photoPicked ? 'your photo or a default avatar' : 'a default avatar'}. Check your connection and try again.`;
  if (failed.includes('profile')) return 'We couldn’t save your username and display name. The username may be taken; change it or try again.';
  return 'We couldn’t save your date of birth. Check your connection and try again.';
}

/** Shows a one-button notice and resolves once it is dismissed (immediately on web, where Alert is a no-op). */
function notice(title: string, message: string): Promise<void> {
  if (Platform.OS === 'web') return Promise.resolve();
  return new Promise((resolve) => Alert.alert(title, message, [{ text: 'OK', onPress: () => resolve() }], { cancelable: true, onDismiss: () => resolve() }));
}

/**
 * First-run profile setup, based on apps/web/src/pages/auth/onboarding.tsx: profile photo (optional; a
 * default avatar is used otherwise), username, display name and date of birth (all required). Only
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

  /**
   * Leaves onboarding once every required write has succeeded. `['me']` is refetched rather than seeded
   * (the POST /user payload has no avatar or date of birth, so the gate would send the person straight back
   * here), and Communities only opens once the refetched profile is complete. If it is still incomplete,
   * the missing writes become outstanding again; if it could not be loaded, the person stays here with
   * nothing outstanding and "Try again" just reloads it.
   */
  async function finish(profile: PendingProfile) {
    await queryClient.refetchQueries({ queryKey: queryKeys.me });
    const self = queryClient.getQueryData<SelfResponse>(queryKeys.me);
    if (self && isOnboardingComplete(self)) { router.replace('/(tabs)/communities'); return; }
    if (self && queryClient.getQueryState(queryKeys.me)?.status === 'success') {
      setPending({ user: self, base: profile.base, followUps: onboardingStepsFor(self) });
      setSubmitError('Some of your details didn’t save. Check them and try again.');
      return;
    }
    setPending({ ...profile, followUps: [] });
    setSubmitError('Your profile is saved, but we couldn’t load it. Check your connection and try again.');
  }

  /**
   * Handles the outcome of the writes after POST /user. Any failed required write (avatar, username/name,
   * private details with date of birth) keeps the person here with the created user and the outstanding
   * writes, so "Try again" retries only those. A failed onboarded flag alone stays best effort.
   */
  async function settle(user: User, base: PendingProfile['base'], { photoUploadFailed, failedFollowUps }: OnboardingFollowUpResult) {
    // photoUploadFailed is only set once the default avatar row has actually been written.
    if (photoUploadFailed) await notice('Photo not uploaded', 'We couldn’t upload your photo, so your profile has a default avatar for now.');
    if (hasRequiredStep(failedFollowUps)) {
      setPending({ user, base, followUps: failedFollowUps });
      setSubmitError(followUpFailureMessage(user, failedFollowUps, Boolean(photo)));
      return;
    }
    await finish({ user, base, followUps: [] });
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

    setSubmitting(true);
    try {
      if (active) {
        // The User row already exists (created here, or by an earlier attempt): never repeat POST /user
        // (the username is taken). Run only the outstanding writes, media first.
        const base = { ...active.base, displayName: profilePending ? name : active.base.displayName };
        const result = await runOnboardingFollowUps(apiClient, { ...base, username: profilePending ? handle : active.user.username, avatar, dateOfBirth }, active.followUps);
        await settle(active.user, base, result);
        return;
      }
      if (!dateOfBirth) return; // Validated above.
      // POST /user, then the avatar Media row (picked photo, or a default one), then private details with
      // the date of birth and the onboarded flag (see completeOnboarding).
      const base = { authId: session.user.id, uuid: randomUUID(), displayName: name, email: session.user.email };
      try {
        const { user, ...result } = await completeOnboarding(apiClient, { ...base, username: handle, avatar, dateOfBirth });
        await settle(user, base, result);
      } catch (error) {
        // POST /user refusals (403 access, 409 held handle) get neutral copy; see createProfileErrorMessage.
        setSubmitError(createProfileErrorMessage(error));
      }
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

      <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.disabled]}>{submitting ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.buttonText}>{pending ? 'Try again' : resumed ? 'Finish setup' : 'Create profile'}</Text>}</Pressable>
      {submitError ? <Text style={styles.error} accessibilityRole="alert">{submitError}</Text> : null}

      <View style={styles.escape}>
        {session.user?.email ? <Text style={styles.signedInAs}>Signed in as {session.user.email}</Text> : null}
        <Pressable accessibilityRole="button" disabled={busy} onPress={switchAccount}>{leaving ? <ActivityIndicator color={colors.ink2} /> : <Text style={styles.link}>Use a different account</Text>}</Pressable>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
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
