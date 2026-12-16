import { createPost, createPostMedia, getPost, type Post, type PostTarget, updatePost } from '@backspace/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { type ImagePickerAsset, launchImageLibraryAsync } from 'expo-image-picker';
import { router, Stack, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/avatar';
import { CloseIcon, ImageIcon } from '@/components/icons';
import { LoadingState } from '@/components/screen-state';
import { canReadPost } from '@/features/posts/feed-core';
import { chrome, colors } from '@/constants/theme';
import { updatePostInCaches } from '@/features/posts/post-cache';
import { canSubmitPost, type ChannelTarget, POST_COUNTER_THRESHOLD, POST_MAX_LENGTH, postableTargets } from '@/features/posts/post-targets-core';
import { postTextDraft, postTextEdit } from '@/features/posts/rich-text-core';
import { useViewer } from '@/hooks/use-viewer';
import { cacheSession, isCacheSession } from '@/lib/api/cache-session';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { isPostAssetTooLarge, toPostMediaUpload } from '@/lib/media/post-media-upload';

type Audience = { kind: 'profile' } | ({ kind: 'channel' } & ChannelTarget);

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/(tabs)/home');
}

/**
 * Composer modal (web `CreatePost/Composer.tsx`): text up to 12,000 characters, one image, audience
 * (your timeline or a community channel you can write to) and a replies toggle. `?edit=<uuid>` edits
 * your own post's text and replies setting, like web's edit flow.
 */
export default function ComposeScreen() {
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const editUuid = typeof edit === 'string' && edit ? edit : null;
  const existing = useQuery({
    queryKey: queryKeys.editPost(editUuid ?? ''),
    queryFn: () => getPost(apiClient, { uuid: editUuid ?? '' }),
    enabled: Boolean(editUuid),
    // Fetch a fresh draft on entry and keep it isolated from engagement cache updates.
    gcTime: 0,
    staleTime: Infinity,
  });

  if (editUuid && (!existing.data || !canReadPost(existing.data))) {
    return <Frame title="Edit post">{existing.isPending ? <LoadingState label="Loading post" /> : <Text style={styles.notice}>This post can’t be edited.</Text>}</Frame>;
  }
  return <ComposerForm key={existing.data?.id ?? 'new'} editing={existing.data ?? null} />;
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View style={[styles.screen, { paddingTop: Platform.OS === 'ios' ? 8 : insets.top }]}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={8} onPress={close}><Text style={styles.cancel}>Cancel</Text></Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
      <View style={styles.headerSpacer} />
    </View>
    {children}
  </View>;
}

function ComposerForm({ editing }: { editing: Post | null }) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const viewer = useViewer();
  const targets = useMemo(() => postableTargets(viewer?.memberships ?? [], viewer?.id), [viewer?.memberships, viewer?.id]);
  const [text, setText] = useState(() => (editing ? postTextDraft(editing.text) : ''));
  const [commentsEnabled, setCommentsEnabled] = useState(editing ? editing.enableComments !== false : true);
  const [asset, setAsset] = useState<ImagePickerAsset | null>(null);
  const [audience, setAudience] = useState<Audience>({ kind: 'profile' });
  const [picking, setPicking] = useState(false);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);

  // The composer closes itself after a successful post, but only while it is still the screen on top:
  // if something else was opened meanwhile (e.g. a notification deep link), it closes when it regains
  // focus instead of dismissing whatever the user is looking at. Unmounted composers never navigate.
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  useEffect(() => { focusedRef.current = focused; }, [focused]);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const closePending = useRef(false);
  useFocusEffect(useCallback(() => {
    if (closePending.current) { closePending.current = false; close(); }
  }, []));

  const submit = useMutation({
    mutationFn: async (trimmed: string) => {
      const session = cacheSession();
      if (editing) {
        return { session, post: await updatePost(apiClient, { id: editing.id, text: trimmed, commentsEnabled, marketId: editing.gateMarketId ?? null }) };
      }
      if (!viewer) throw new Error('Your profile is still loading. Try again.');
      const mediaId = asset ? await createPostMedia(apiClient, viewer.uuid, toPostMediaUpload(asset)) : undefined;
      const target: PostTarget = audience.kind === 'profile' ? { kind: 'profile' } : { kind: 'channel', communityId: audience.communityId, channelId: audience.channelId };
      return { session, post: await createPost(apiClient, { text: trimmed, commentsEnabled, target, mediaId }) };
    },
    onSuccess: ({ session, post }) => {
      // Signed out while posting: the cache and this screen belong to the previous session.
      if (!isCacheSession(session)) return;
      if (editing) updatePostInCaches(queryClient, post.id, () => post);
      else queryClient.invalidateQueries({ queryKey: queryKeys.feeds });
      if (!mountedRef.current) return;
      if (focusedRef.current) close();
      else closePending.current = true;
    },
  });

  // No swipe-down or Android back while posting: the draft and upload stay with this screen.
  useEffect(() => {
    if (!submit.isPending) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [submit.isPending]);

  function save() {
    const edit = editing ? postTextEdit(editing.text, text) : null;
    if (edit?.losesFormatting) {
      Alert.alert('Save as plain text?', 'Changing the text removes formatting and converts embedded links and mentions to plain text.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Save as plain text', onPress: () => submit.mutate(edit.text) },
      ]);
      return;
    }
    submit.mutate(edit?.text ?? text.trim());
  }

  async function pickImage() {
    setPickError(null); setPicking(true);
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
      const picked = result.canceled ? null : result.assets[0];
      if (!picked) return;
      if (isPostAssetTooLarge(picked)) { setPickError('That image is larger than 10 MB. Choose a smaller one.'); return; }
      setAsset(picked);
    } catch {
      setPickError('Could not open your photos. Try again.');
    } finally { setPicking(false); }
  }

  const remaining = POST_MAX_LENGTH - text.length;
  const canSubmit = canSubmitPost(text, Boolean(asset || editing?.media.length)) && !submit.isPending && (Boolean(editing) || Boolean(viewer));
  const audienceLabel = audience.kind === 'profile' ? 'Timeline' : `${audience.communityName} · ${audience.channelName}`;
  const title = editing ? 'Edit post' : 'New post';

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: Platform.OS === 'ios' ? 8 : insets.top }]}>
    <Stack.Screen options={{ gestureEnabled: !submit.isPending }} />
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={8} disabled={submit.isPending} onPress={close}><Text style={styles.cancel}>Cancel</Text></Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={editing ? 'Update post' : 'Post'} accessibilityState={{ disabled: !canSubmit }} disabled={!canSubmit} onPress={save} style={[styles.post, !canSubmit && styles.disabled]}>
        {submit.isPending ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.postText}>{editing ? 'Update' : 'Post'}</Text>}
      </Pressable>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      <View style={styles.row}>
        <Avatar media={viewer?.avatar} size={42} />
        <View style={styles.main}>
          {editing ? null : <Pressable accessibilityRole="button" accessibilityLabel={`Audience: ${audienceLabel}. Change audience`} accessibilityState={{ disabled: submit.isPending }} disabled={submit.isPending} onPress={() => setAudienceOpen(true)} style={styles.audience}>
            <Text numberOfLines={1} style={styles.audienceText}>{audienceLabel} ▾</Text>
          </Pressable>}
          <TextInput
            accessibilityLabel="Post text"
            autoFocus
            multiline
            value={text}
            onChangeText={setText}
            // Locked while posting: the request already carries this text, so later edits would be lost.
            editable={!submit.isPending}
            maxLength={POST_MAX_LENGTH}
            placeholder={editing ? 'Edit your post' : 'What’s the take?'}
            placeholderTextColor={colors.ink3}
            keyboardAppearance="dark"
            style={styles.input}
          />
          {asset ? <View style={[styles.preview, { aspectRatio: asset.width && asset.height ? Math.min(1.9, Math.max(0.6, asset.width / asset.height)) : 4 / 3 }]}>
            <Image accessibilityIgnoresInvertColors source={{ uri: asset.uri }} contentFit="cover" style={StyleSheet.absoluteFill} />
            <Pressable accessibilityRole="button" accessibilityLabel="Remove image" disabled={submit.isPending} onPress={() => setAsset(null)} style={styles.remove}>
              <CloseIcon color={chrome.onScrim} width={16} height={16} />
            </Pressable>
          </View> : null}
          {pickError ? <Text accessibilityRole="alert" style={styles.error}>{pickError}</Text> : null}
          {submit.isError ? <Text accessibilityRole="alert" style={styles.error}>{submit.error instanceof Error ? submit.error.message : 'Could not post. Try again.'}</Text> : null}
        </View>
      </View>
    </ScrollView>
    <View style={[styles.toolbar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      {editing ? <View /> : <Pressable accessibilityRole="button" accessibilityLabel="Add image" disabled={picking || submit.isPending} onPress={pickImage} style={styles.tool}>
        {picking ? <ActivityIndicator color={colors.brand2} /> : <ImageIcon color={colors.brand2} width={22} height={22} />}
      </Pressable>}
      <View style={styles.toolbarRight}>
        {text.length > 0 && remaining < POST_COUNTER_THRESHOLD ? <Text style={[styles.counter, remaining < 0 && styles.counterOver]}>{remaining}</Text> : null}
        <Text style={styles.switchLabel}>Replies</Text>
        <Switch accessibilityLabel="Allow replies" disabled={submit.isPending} value={commentsEnabled} onValueChange={setCommentsEnabled} trackColor={{ true: colors.brand, false: colors.surfaceRaised }} thumbColor={colors.ink} />
      </View>
    </View>
    <AudiencePicker visible={audienceOpen} targets={targets} value={audience} onClose={() => setAudienceOpen(false)} onChange={(next) => { setAudience(next); setAudienceOpen(false); }} />
  </KeyboardAvoidingView>;
}

function AudiencePicker({ visible, targets, value, onChange, onClose }: { visible: boolean; targets: ChannelTarget[]; value: Audience; onChange: (audience: Audience) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable accessibilityRole="button" accessibilityLabel="Close audience picker" onPress={onClose} style={styles.backdrop} />
    <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]} accessibilityViewIsModal>
      <ScrollView>
        <Text style={styles.sheetLabel}>Timeline</Text>
        <AudienceRow active={value.kind === 'profile'} label="Your timeline" sub="Posts to your followers’ feed" onPress={() => onChange({ kind: 'profile' })} />
        <Text style={styles.sheetLabel}>Community</Text>
        {targets.length > 0 ? targets.map((target) => <AudienceRow
          key={`${target.communityId}-${target.channelId}`}
          active={value.kind === 'channel' && value.channelId === target.channelId}
          label={`${target.communityName} · ${target.channelName}`}
          sub={`Posts to ${target.channelName} in ${target.communityName}`}
          onPress={() => onChange({ kind: 'channel', ...target })}
        />) : <AudienceRow active={false} label="Join a community to post here" sub="Browse communities →" onPress={() => { onClose(); router.navigate('/(tabs)/communities'); }} />}
      </ScrollView>
    </View>
  </Modal>;
}

function AudienceRow({ active, label, sub, onPress }: { active: boolean; label: string; sub: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[styles.audienceRow, active && styles.audienceRowActive]}>
    <View style={styles.main}>
      <Text numberOfLines={1} style={[styles.rowLabel, active && styles.rowLabelActive]}>{label}</Text>
      <Text numberOfLines={1} style={styles.rowSub}>{sub}</Text>
    </View>
    {active ? <Text style={styles.check}>✓</Text> : null}
  </Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  cancel: { color: colors.ink2, fontSize: 16 },
  headerTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  headerSpacer: { width: 52 },
  post: { minWidth: 76, height: 36, borderRadius: 18, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  postText: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  body: { padding: 16, flexGrow: 1 },
  row: { flexDirection: 'row', gap: 12 },
  main: { flex: 1, minWidth: 0 },
  audience: { alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, borderColor: 'rgba(123,76,255,0.4)', paddingHorizontal: 12, paddingVertical: 5, maxWidth: '100%' },
  audienceText: { color: colors.brand2, fontSize: 12.5, fontWeight: '700' },
  input: { color: colors.ink, fontSize: 18, lineHeight: 24, minHeight: 120, marginTop: 10, textAlignVertical: 'top' },
  preview: { marginTop: 12, width: '100%', borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  remove: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, borderRadius: 16, backgroundColor: chrome.scrim, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  error: { color: colors.pink2, fontSize: 13, marginTop: 10 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  tool: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  toolbarRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  counter: { color: colors.ink3, fontSize: 12, fontVariant: ['tabular-nums'], marginRight: 6 },
  counterOver: { color: colors.pink },
  switchLabel: { color: colors.ink2, fontSize: 13, fontWeight: '600' },
  notice: { color: colors.ink3, fontSize: 15, textAlign: 'center', padding: 32 },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '70%', backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 12 },
  sheetLabel: { color: colors.ink3, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', paddingHorizontal: 10, marginTop: 10, marginBottom: 4 },
  audienceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 10 },
  audienceRowActive: { backgroundColor: colors.brandSoft },
  rowLabel: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  rowLabelActive: { color: colors.brand2 },
  rowSub: { color: colors.ink3, fontSize: 12, marginTop: 2 },
  check: { color: colors.brand2, fontSize: 16, fontWeight: '800' },
});
