import { ALREADY_OWNS_COMMUNITY, COMMUNITY_DESCRIPTION_MAX, COMMUNITY_NAME_MAX, COMMUNITY_NAME_MIN, type Community, createCommunity, getMyCommunities, isApiError } from '@backspace/api-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '@/constants/theme';
import { apiClient } from '@/lib/api/client';
import { communityKeys, queryKeys } from '@/lib/api/query-keys';
import { findOwnedCommunity, validateCommunityForm } from './community-core';
import { CloseIcon } from './icons';
import { useMyIdentity } from './use-communities';

const LIMITS = { nameMin: COMMUNITY_NAME_MIN, nameMax: COMMUNITY_NAME_MAX, descriptionMax: COMMUNITY_DESCRIPTION_MAX };

/** Modal form for POST /community (web `CreateCommunityModal`). One community per account. */
export function CreateCommunityScreen() {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const me = useMyIdentity();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const openCommunity = (uuid: string) => router.replace({ pathname: '/community/[uuid]', params: { uuid } });

  const create = useMutation({
    mutationFn: () => createCommunity(apiClient, { name, description }),
    onSuccess: async (created) => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: communityKeys.mine }), queryClient.invalidateQueries({ queryKey: queryKeys.me })]);
      openCommunity(created.uuid);
    },
    onError: async (failure) => {
      if (isApiError(failure) && failure.status === 409 && failure.code === ALREADY_OWNS_COMMUNITY) {
        // The 409 body names the existing community, but errors carry no body: find it in the memberships.
        const mine = await queryClient.fetchQuery({ queryKey: communityKeys.mine, queryFn: () => getMyCommunities(apiClient), staleTime: 0 }).catch((): Community[] => []);
        const owned = findOwnedCommunity(mine, me);
        Alert.alert('You already own a community', owned ? 'Opening it now.' : 'Open it from your communities.');
        if (owned) openCommunity(owned.uuid); else router.back();
        return;
      }
      setError(failure instanceof Error ? failure.message : 'Failed to create community.');
    },
  });

  const validation = validateCommunityForm(name, description, LIMITS);
  const canSubmit = !validation && !create.isPending;
  const submit = () => { if (!canSubmit) return; setError(null); create.mutate(); };
  const nameLeft = COMMUNITY_NAME_MAX - name.length;
  const descriptionLeft = COMMUNITY_DESCRIPTION_MAX - description.length;

  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={[styles.header, { paddingTop: Platform.OS === 'ios' ? 12 : insets.top + 8 }]}>
      <Pressable onPress={() => router.back()} disabled={create.isPending} hitSlop={10} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
        <CloseIcon color={colors.ink} />
      </Pressable>
      <Text style={styles.headerTitle} accessibilityRole="header">Create your community</Text>
      <View style={styles.close} />
    </View>
    <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
      <Text style={styles.lead}>Spin up a space to organize takes, run channels, and host your own conversation. You can own one community per account.</Text>
      <Text style={styles.label}>NAME</Text>
      <TextInput value={name} onChangeText={setName} maxLength={COMMUNITY_NAME_MAX} placeholder="Macro Heads" placeholderTextColor={colors.ink3} style={styles.input} autoFocus returnKeyType="next" accessibilityLabel="Community name" editable={!create.isPending} />
      {name.length > 0 && nameLeft < 20 ? <Text style={styles.counter}>{nameLeft} left</Text> : null}
      <Text style={[styles.label, styles.labelGap]}>DESCRIPTION <Text style={styles.optional}>(optional)</Text></Text>
      <TextInput value={description} onChangeText={setDescription} maxLength={COMMUNITY_DESCRIPTION_MAX} placeholder="What's this community about?" placeholderTextColor={colors.ink3} style={[styles.input, styles.multiline]} multiline textAlignVertical="top" accessibilityLabel="Community description" editable={!create.isPending} />
      {description.length > 0 && descriptionLeft < 100 ? <Text style={styles.counter}>{descriptionLeft} left</Text> : null}
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
      <Pressable onPress={submit} disabled={!canSubmit} style={[styles.submit, !canSubmit && styles.disabled]} accessibilityRole="button" accessibilityLabel="Create community" accessibilityState={{ disabled: !canSubmit, busy: create.isPending }}>
        {create.isPending ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.submitText}>Create community</Text>}
      </Pressable>
    </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  close: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: 17, fontWeight: '800' },
  body: { padding: 20 },
  lead: { color: colors.ink2, fontSize: 14, lineHeight: 20, marginBottom: 22 },
  label: { color: colors.ink3, fontSize: 10, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 },
  labelGap: { marginTop: 18 },
  optional: { color: colors.ink3, fontWeight: '400', letterSpacing: 0 },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: colors.ink, fontSize: 15, backgroundColor: colors.surface },
  multiline: { minHeight: 110 },
  counter: { color: colors.ink3, fontSize: 11, marginTop: 5 },
  error: { color: colors.pink2, fontSize: 13, marginTop: 16 },
  submit: { marginTop: 26, height: 48, borderRadius: 999, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.5 },
});
