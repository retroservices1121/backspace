import { isApiError, getProfile, updatePrivate, updateUser, type User } from '@backspace/api-client';
import { REJECTION_COPY, USERNAME_MAX_LENGTH, validateUsernameFormat } from '@backspace/usernames';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/auth/session';
import { currentSession } from '@/auth/token-store';
import { DateOfBirthField } from '@/components/onboarding/date-of-birth-field';
import { LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { selfUuidOf } from '@/features/profiles/profile-core';
import { profileKeys } from '@/features/profiles/query-keys';
import { useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { type AccountDraft, accountUpdates, hasAccountUpdates, PERSONAL_NAME_MAX, privateNames, validateAccountDraft } from './account-core';
import { SettingsHeader } from './settings-ui';

const USERNAME_TAKEN = 'That username isn’t available. Try another.';

/** A new username shows up on every cached post, profile and search row: refetch them all. */
function invalidateIdentity(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.me }),
    queryClient.invalidateQueries({ queryKey: profileKeys.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.posts }),
    queryClient.invalidateQueries({ queryKey: profileKeys.searchAll }),
  ]);
}

/**
 * Account details (web `settings/account` "Profile" username + "Personal Information"): username, first
 * and last name and date of birth. Private details are saved first (PATCH /private), then the username
 * (PATCH /user), like web, so a rejected date of birth writes nothing. Email is read-only.
 */
export function AccountSettingsScreen() {
  const insets = useSafeAreaInsets();
  const me = useMe();
  if (!me.data) {
    return <View style={[styles.screen, { paddingTop: insets.top }]}><SettingsHeader title="Account" /><LoadingState label="Loading your account" /></View>;
  }
  return <AccountForm key={me.data.uuid} user={me.data} />;
}

function AccountForm({ user }: { user: User }) {
  const insets = useSafeAreaInsets();
  const session = useSession();
  const queryClient = useQueryClient();
  const [initial] = useState(() => ({ username: user.username, ...privateNames(user.private) }));
  const [draft, setDraft] = useState<AccountDraft>({ ...initial, dateOfBirth: null });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Legacy handles that predate the current rules stay valid until the person edits them.
  const usernameEdited = draft.username !== initial.username;
  const usernameCheck = validateUsernameFormat(draft.username);
  const usernameProblem = usernameCheck.ok ? usernameError : REJECTION_COPY[usernameCheck.reason];
  const errors = validateAccountDraft(draft);
  const updates = accountUpdates(initial, draft, usernameEdited && usernameCheck.ok ? usernameCheck.normalized : null);
  const valid = Object.keys(errors).length === 0 && (!usernameEdited || usernameCheck.ok);
  const canSave = valid && hasAccountUpdates(updates) && !saving;

  async function save() {
    if (!canSave) return;
    const principal = currentSession()?.principal.id ?? null;
    const abandoned = () => principal === null || currentSession()?.principal.id !== principal || selfUuidOf(queryClient.getQueryData(queryKeys.me)) !== user.uuid;
    setSaving(true); setError(null); setUsernameError(null);
    let wrote = false;
    try {
      const nextUsername = updates.user.username;
      if (nextUsername) {
        // PATCH /user answers null on a clash, so check first to say why.
        const holder = await getProfile(apiClient, nextUsername).catch(() => null);
        if (holder && holder.id !== user.id && holder.uuid !== user.uuid) { if (mounted.current) setUsernameError(USERNAME_TAKEN); return; }
      }
      if (abandoned()) return;
      if (Object.keys(updates.private).length > 0) {
        await updatePrivate(apiClient, updates.private);
        wrote = true;
      }
      if (nextUsername) {
        if (abandoned()) return;
        try {
          await updateUser(apiClient, { username: nextUsername });
          wrote = true;
        } catch (cause) {
          if (isApiError(cause) && (cause.status === 409 || cause.code === 'username_taken' || cause.code === 'username_unavailable')) {
            if (mounted.current && !abandoned()) {
              setUsernameError(USERNAME_TAKEN);
              if (wrote) {
                setError('Your other changes were saved.');
                void invalidateIdentity(queryClient);
              }
            }
            return;
          }
          throw new Error('Your username could not be saved. Try again.');
        }
      }
      if (abandoned()) return;
      await invalidateIdentity(queryClient);
      if (!mounted.current || abandoned()) return;
      if (router.canGoBack()) router.back(); else router.replace('/settings');
    } catch (cause) {
      if (abandoned() || !mounted.current) return;
      const message = cause instanceof Error && cause.message ? cause.message : 'Your changes could not be saved. Try again.';
      setError(wrote ? `Some changes were saved. ${message}` : message);
      if (wrote) void invalidateIdentity(queryClient);
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const set = (patch: Partial<AccountDraft>) => { setError(null); setDraft((d) => ({ ...d, ...patch })); };

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top }]}>
    <SettingsHeader title="Account" />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 32 }]}>
      <Text accessibilityRole="header" style={styles.section}>Profile</Text>
      <Field label="Username" value={draft.username} prefix="@" max={USERNAME_MAX_LENGTH} error={usernameEdited ? usernameProblem : null} editable={!saving} onChangeText={(username) => { setUsernameError(null); set({ username }); }} placeholder="username" />

      <Text accessibilityRole="header" style={styles.section}>Personal information</Text>
      <Text style={styles.note}>This information is not shown publicly.</Text>
      <Field label="First name" value={draft.firstName} max={PERSONAL_NAME_MAX} error={errors.firstName} editable={!saving} onChangeText={(firstName) => set({ firstName })} placeholder="First name" autoCapitalize="words" />
      <Field label="Last name" value={draft.lastName} max={PERSONAL_NAME_MAX} error={errors.lastName} editable={!saving} onChangeText={(lastName) => set({ lastName })} placeholder="Last name" autoCapitalize="words" />
      <Field label="Email" value={session.user?.email ?? ''} editable={false} placeholder="Linked to your sign-in" />
      <DateOfBirthField value={draft.dateOfBirth} onChange={(dateOfBirth) => set({ dateOfBirth })} disabled={saving} error={errors.dateOfBirth} hint={user.hasDateOfBirth ? 'Saved. Pick a date only to change it.' : 'Optional.'} />

      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Save changes" accessibilityState={{ disabled: !canSave, busy: saving }} disabled={!canSave} onPress={save} style={[styles.save, !canSave && styles.disabled]}>
        {saving ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.saveText}>Save changes</Text>}
      </Pressable>
    </ScrollView>
  </KeyboardAvoidingView>;
}

type FieldProps = {
  label: string;
  value: string;
  onChangeText?: (text: string) => void;
  placeholder: string;
  editable: boolean;
  max?: number;
  error?: string | null;
  prefix?: string;
  autoCapitalize?: 'none' | 'words';
};

function Field({ label, value, onChangeText, placeholder, editable, max, error, prefix, autoCapitalize = 'none' }: FieldProps) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <View style={[styles.inputRow, !editable && styles.readOnly, error ? styles.invalid : null]}>
      {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        editable={editable && Boolean(onChangeText)}
        placeholder={placeholder}
        placeholderTextColor={colors.ink3}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        maxLength={max}
        selectionColor={colors.brand2}
        style={styles.input}
      />
    </View>
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  body: { padding: 16, gap: 12 },
  section: { color: colors.ink3, fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', marginTop: 8 },
  note: { color: colors.ink3, fontSize: 13, lineHeight: 19 },
  field: { gap: 6 },
  label: { color: colors.ink2, fontSize: 13, fontWeight: '700' },
  inputRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderRadius: 14, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, paddingHorizontal: 14 },
  readOnly: { opacity: 0.6 },
  invalid: { borderColor: colors.pink2 },
  prefix: { color: colors.ink3, fontSize: 15, marginRight: 2 },
  input: { flex: 1, color: colors.ink, fontSize: 15, paddingVertical: 12 },
  error: { color: colors.pink2, fontSize: 13 },
  save: { marginTop: 12, minHeight: 48, borderRadius: 999, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.45 },
});
