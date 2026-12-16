import { type ProfileMedia, type ProfileMediaType, updateProfile, uploadProfileMedia } from '@backspace/api-client';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { type ImagePickerAsset, launchImageLibraryAsync } from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { currentSession } from '@/auth/token-store';
import { LoadingState } from '@/components/screen-state';
import { chrome, colors } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { isAssetTooLarge, toAvatarUpload } from '@/lib/media/avatar-upload';
import { CameraIcon } from './icons';
import { profileMediaUrl } from './media';
import { ProfileAvatar } from './profile-avatar';
import { MAX_BIO_LENGTH, MAX_NAME_LENGTH, type ProfileDraft, profileChanges, selfUuidOf, validateProfileDraft } from './profile-core';
import { ProfileTopBar } from './profile-top-bar';
import { profileKeys } from './query-keys';
import { useProfile } from './use-profiles';

const ASPECT: Record<ProfileMediaType, [number, number]> = { AVATAR: [1, 1], BANNER: [3, 1] };

/**
 * Name, bio and photos appear in more than the profile header: the /user/self row, follow lists and
 * replies (under `profile`), every cached post's author (under `posts`: profile tabs, threads, feeds) and
 * user search results. Refetch them all so no screen keeps the old identity.
 */
function invalidateOwnIdentity(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.me }),
    queryClient.invalidateQueries({ queryKey: profileKeys.all }),
    queryClient.invalidateQueries({ queryKey: profileKeys.posts }),
    queryClient.invalidateQueries({ queryKey: profileKeys.searchAll }),
  ]);
}

/**
 * Edit the signed-in user's display name, bio, avatar and banner (web `settings/account`). Photos go
 * through the same presigned R2 upload as onboarding, then PUT /media replaces the Media row.
 */
export function EditProfileScreen() {
  const insets = useSafeAreaInsets();
  const me = useMe();
  const username = me.data?.username ?? '';
  const profile = useProfile(username);

  if (!me.data || profile.isPending) {
    return <View style={[styles.screen, { paddingTop: insets.top }]}><ProfileTopBar title="Edit profile" /><LoadingState label="Loading your profile" /></View>;
  }
  // Seeded once from the profile header (it carries the bio), else the cached /user/self row.
  const initial = { name: profile.data?.name ?? me.data.name ?? '', bio: profile.data?.bio ?? me.data.bio ?? '' };
  return <EditProfileForm initial={initial} uuid={me.data.uuid} username={username} avatarMedia={profile.data?.avatar ?? null} bannerMedia={profile.data?.banner ?? null} />;
}

type FormProps = { initial: ProfileDraft; uuid: string; username: string; avatarMedia: ProfileMedia | null; bannerMedia: ProfileMedia | null };

function EditProfileForm({ initial, uuid, username, avatarMedia, bannerMedia }: FormProps) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ProfileDraft>(initial);
  const [avatar, setAvatar] = useState<ImagePickerAsset | null>(null);
  const [banner, setBanner] = useState<ImagePickerAsset | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const errors = validateProfileDraft(draft);
  const changes = profileChanges(initial, draft);
  const dirty = Object.keys(changes).length > 0 || Boolean(avatar) || Boolean(banner);
  const canSave = dirty && !saving && Object.keys(errors).length === 0;

  async function pick(type: ProfileMediaType) {
    setError(null);
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: ASPECT[type], quality: 0.85 });
      const asset = result.canceled ? null : result.assets[0];
      if (!asset) return;
      if (isAssetTooLarge(asset)) { setError('That photo is larger than 10 MB. Choose a smaller one.'); return; }
      if (type === 'AVATAR') setAvatar(asset); else setBanner(asset);
    } catch {
      setError('Could not open your photos. Try again.');
    }
  }

  async function save() {
    if (!canSave) return;
    // Every request sends whatever token is current, so a save that outlives a sign-out / account switch
    // must stop before its next write instead of applying this account's edits to the new one.
    const principal = currentSession()?.principal.id ?? null;
    const abandoned = () => principal === null || currentSession()?.principal.id !== principal || selfUuidOf(queryClient.getQueryData(queryKeys.me)) !== uuid;
    const sameSession = () => !abandoned();
    setSaving(true); setError(null);
    let photosChanged = false;
    try {
      if (avatar) {
        if (abandoned()) return;
        await uploadProfileMedia(apiClient, 'AVATAR', uuid, toAvatarUpload(avatar), sameSession);
        photosChanged = true; setAvatar(null);
      }
      if (banner) {
        if (abandoned()) return;
        const upload = toAvatarUpload(banner);
        await uploadProfileMedia(apiClient, 'BANNER', uuid, { ...upload, fileName: `banner.${upload.fileExtension}` }, sameSession);
        photosChanged = true; setBanner(null);
      }
      if (Object.keys(changes).length > 0) {
        if (abandoned()) return;
        await updateProfile(apiClient, changes);
      }
      if (abandoned()) return;
      if (photosChanged) {
        // Re-uploads keep the same storage path (avatars/user/<uuid>.<ext>), so drop cached copies.
        await Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()]).catch(() => undefined);
      }
      await invalidateOwnIdentity(queryClient);
      // Left the screen (or the account) while saving: do not navigate from somewhere else.
      if (!mounted.current || abandoned()) return;
      if (router.canGoBack()) router.back(); else router.replace('/(tabs)/profile');
    } catch (cause) {
      if (abandoned()) return;
      setError(cause instanceof Error ? cause.message : 'Your profile could not be saved. Try again.');
      if (photosChanged) void invalidateOwnIdentity(queryClient);
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const saveButton = <Pressable accessibilityRole="button" accessibilityLabel="Save profile" accessibilityState={{ disabled: !canSave, busy: saving }} disabled={!canSave} onPress={save} style={[styles.save, !canSave && styles.disabled]}>
    {saving ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.saveText}>Save</Text>}
  </Pressable>;

  const bannerUri = banner?.uri ?? profileMediaUrl(bannerMedia);
  const avatarUri = avatar?.uri ?? profileMediaUrl(avatarMedia);
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top }]}>
    <ProfileTopBar title="Edit profile" right={saveButton} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Change banner" disabled={saving} onPress={() => pick('BANNER')} style={styles.banner}>
        {bannerUri ? <Image accessibilityIgnoresInvertColors source={{ uri: bannerUri }} contentFit="cover" style={StyleSheet.absoluteFill} /> : null}
        <View style={styles.photoBadge}><CameraIcon color={chrome.onScrim} /></View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Change profile photo" disabled={saving} onPress={() => pick('AVATAR')} style={styles.avatarWrap}>
        <ProfileAvatar uri={avatarUri} size={88} />
        <View style={[styles.photoBadge, styles.avatarBadge]}><CameraIcon color={chrome.onScrim} /></View>
      </Pressable>
      <View style={styles.form}>
        <Field label="Display name" value={draft.name} onChangeText={(name) => setDraft((d) => ({ ...d, name }))} max={MAX_NAME_LENGTH} error={errors.name} editable={!saving} />
        <Field label="Bio" value={draft.bio} onChangeText={(bio) => setDraft((d) => ({ ...d, bio }))} max={MAX_BIO_LENGTH} error={errors.bio} editable={!saving} multiline />
        <Text style={styles.hint}>Your username is @{username}.</Text>
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function Field({ label, value, onChangeText, max, error, editable, multiline = false }: { label: string; value: string; onChangeText: (text: string) => void; max: number; error?: string; editable: boolean; multiline?: boolean }) {
  return <View style={styles.field}>
    <View style={styles.labelRow}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.counter, value.trim().length > max && styles.counterOver]}>{value.trim().length}/{max}</Text>
    </View>
    <TextInput
      value={value}
      onChangeText={onChangeText}
      editable={editable}
      multiline={multiline}
      accessibilityLabel={label}
      placeholder={multiline ? 'Tell people about yourself' : 'Your name'}
      placeholderTextColor={colors.ink3}
      selectionColor={colors.brand2}
      style={[styles.input, multiline && styles.multiline]}
    />
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  save: { minWidth: 72, minHeight: 36, borderRadius: 999, backgroundColor: colors.brand, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  saveText: { color: colors.ink, fontWeight: '800', fontSize: 14 },
  disabled: { opacity: 0.45 },
  banner: { height: 128, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photoBadge: { width: 40, height: 40, borderRadius: 20, backgroundColor: chrome.scrim, alignItems: 'center', justifyContent: 'center' },
  avatarWrap: { marginTop: -44, marginLeft: 16, alignSelf: 'flex-start', borderRadius: 48, borderWidth: 4, borderColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
  avatarBadge: { position: 'absolute' },
  form: { padding: 16, gap: 18 },
  field: { gap: 8 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: colors.ink2, fontSize: 13, fontWeight: '700' },
  counter: { color: colors.ink3, fontSize: 12 },
  counterOver: { color: colors.pink2 },
  input: { minHeight: 46, borderRadius: 14, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, color: colors.ink, fontSize: 15, paddingHorizontal: 14, paddingVertical: 12 },
  multiline: { minHeight: 110, textAlignVertical: 'top' },
  hint: { color: colors.ink3, fontSize: 12 },
  error: { color: colors.pink2, fontSize: 13 },
});
