import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useNavigation } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { MAX_BIO_LENGTH, MAX_NAME_LENGTH, type ProfileDraft, profileChanges, validateProfileDraft } from './settings-core';
import { SettingsHeader } from './settings-ui';

/**
 * Edit the signed-in user's display name and bio (web `settings/account`). PATCH /user identifies the user
 * from the session token on the server, so no user id is sent.
 */
export function EditProfileScreen() {
  const insets = useSafeAreaInsets();
  const me = useMe();
  const user = me.data;

  let body;
  if (user) body = <EditProfileForm initial={{ name: user.name ?? '', bio: user.bio ?? '' }} />;
  else if (me.isPending) body = <LoadingState label="Loading your profile" />;
  else body = <EmptyState title="Could not load your profile" message={me.error instanceof Error ? me.error.message : 'Something went wrong.'} onRetry={() => { void me.refetch(); }} />;

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <SettingsHeader title="Edit profile" />
    {body}
  </View>;
}

function EditProfileForm({ initial }: { initial: ProfileDraft }) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const navigation = useNavigation();
  // Compare against the same snapshot that seeded the draft, even after a refetch.
  const [baseline] = useState(initial);
  const [draft, setDraft] = useState(baseline);
  const [touched, setTouched] = useState(false);
  const errors = validateProfileDraft(draft);
  const changes = profileChanges(baseline, draft);
  const hasChanges = Object.keys(changes).length > 0;
  const valid = !errors.name && !errors.bio;

  const save = useMutation({
    mutationFn: (body: Partial<ProfileDraft>) => apiClient.request<unknown>('/user', { method: 'PATCH', body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
      if (!navigation.isFocused()) return;
      if (router.canGoBack()) router.back();
      else router.replace('/settings');
    },
  });

  function submit() {
    setTouched(true);
    if (!valid || !hasChanges || save.isPending) return;
    save.mutate(changes);
  }

  // Invalid input keeps Save pressable so submit() can reveal the validation messages.
  const disabled = !hasChanges || save.isPending;
  return <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView style={styles.flex} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 32 }]}>
      <Field
        label="Display name"
        value={draft.name}
        max={MAX_NAME_LENGTH}
        error={touched ? errors.name : undefined}
        onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
        autoComplete="name"
        returnKeyType="next"
      />
      <Field
        label="Bio"
        value={draft.bio}
        max={MAX_BIO_LENGTH}
        error={touched ? errors.bio : undefined}
        onChangeText={(bio) => setDraft((d) => ({ ...d, bio }))}
        multiline
      />
      {save.isError ? <Text accessibilityRole="alert" style={styles.error}>{save.error instanceof Error ? save.error.message : 'Your profile could not be saved. Try again.'}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Save profile"
        accessibilityState={{ disabled, busy: save.isPending }}
        disabled={disabled}
        onPress={submit}
        style={({ pressed }) => [styles.button, disabled && styles.disabled, pressed && styles.pressed]}
      >
        {save.isPending ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.buttonText}>Save</Text>}
      </Pressable>
    </ScrollView>
  </KeyboardAvoidingView>;
}

type FieldProps = {
  label: string;
  value: string;
  max: number;
  error?: string;
  onChangeText: (text: string) => void;
  multiline?: boolean;
  autoComplete?: 'name';
  returnKeyType?: 'next';
};

function Field({ label, value, max, error, onChangeText, multiline, autoComplete, returnKeyType }: FieldProps) {
  return <View style={styles.field}>
    <View style={styles.labelRow}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.count, value.trim().length > max && styles.countOver]}>{value.trim().length}/{max}</Text>
    </View>
    <TextInput
      accessibilityLabel={label}
      value={value}
      onChangeText={onChangeText}
      multiline={multiline}
      autoComplete={autoComplete}
      returnKeyType={returnKeyType}
      placeholderTextColor={colors.ink3}
      selectionColor={colors.brand2}
      style={[styles.input, multiline && styles.multiline, error ? styles.inputError : null]}
    />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  body: { padding: 16, gap: 18 },
  field: { gap: 8 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  label: { color: colors.ink3, fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  count: { color: colors.ink3, fontSize: 12 },
  countOver: { color: colors.pink2 },
  input: { minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, color: colors.ink, fontSize: 16, paddingHorizontal: 14, paddingVertical: 12 },
  multiline: { minHeight: 120, textAlignVertical: 'top' },
  inputError: { borderColor: colors.pink2 },
  error: { color: colors.pink2, fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  button: { minHeight: 52, borderRadius: 14, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  buttonText: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
});
