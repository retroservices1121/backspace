import { type Channel, type Community, type CommunityChanges, saveCommunityRoom, updateCommunity, uploadCommunityMedia } from '@backspace/api-client';
import { Image } from 'expo-image';
import { type ImagePickerAsset, launchImageLibraryAsync } from 'expo-image-picker';
import { router, useNavigation } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { apiClient } from '@/lib/api/client';
import { isAssetTooLarge, toAvatarUpload } from '@/lib/media/avatar-upload';
import { adminRole, assignableRoomPermissions, canEditRoom, permissionLabel, sortChannels } from './community-core';
import { StackHeader } from './stack-header';
import { useAdminWrite } from './use-admin-write';
import { resolveMedia, useCommunity } from './use-communities';

export function CommunitySettingsScreen({ uuid, room }: { uuid: string; room?: string }) {
  const insets = useSafeAreaInsets();
  const state = useCommunity(uuid, true);
  const { community, me } = state;
  const role = community && adminRole(community, me);
  const channel = community?.channels?.find(item => item.uuid === room);
  const allowed = community && (channel
    ? canEditRoom(state.role, channel)
    : room ? room === 'new' && role === 'OWNER' : Boolean(role));
  // A failed background access refresh keeps the cached community, so keep the form (and its unsaved
  // draft) mounted but lock writes until access is verified again. A confirmed loss of access unmounts it.
  const unverified = state.isError;
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top }]}>
    <StackHeader title={room ? channel ? 'Edit room' : 'Add room' : 'Community settings'} />
    {state.isLoading ? <LoadingState label="Loading settings" /> : !community || !allowed ?
      <EmptyState title="Settings unavailable" message="Could not verify access to these settings." onRetry={() => void state.refetch()} /> :
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 30 }]}>
        {unverified && <View accessibilityRole="alert" style={styles.notice}>
          <Text style={styles.error}>Could not verify your access. Saving is paused until it is confirmed.</Text>
          <Action label={state.isRefetching ? 'Checking…' : 'Retry'} disabled={state.isRefetching} onPress={() => void state.refetch()} />
        </View>}
        {room ? <RoomForm key={room} community={community} channel={channel} role={state.role} locked={unverified} /> :
          <InfoForm community={community} role={state.role} locked={unverified} />}
      </ScrollView>}
  </KeyboardAvoidingView>;
}

function Action({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityLabel={label} accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, (disabled || pressed) && { opacity: 0.5 }]}>
    <Text style={styles.accent}>{label}</Text>
  </Pressable>;
}

function Fields({ name, description, setName, setDescription, room = false }: {
  name: string; description: string; setName: (value: string) => void; setDescription: (value: string) => void; room?: boolean;
}) {
  return <>
    <Text style={styles.label}>Name</Text>
    <TextInput accessibilityLabel="Name" value={name} onChangeText={setName} maxLength={room ? 50 : 250} style={styles.field} />
    <Text style={styles.label}>Description</Text>
    <TextInput accessibilityLabel="Description" value={description} onChangeText={setDescription} multiline maxLength={room ? 500 : undefined}
      style={[styles.field, { minHeight: 90, textAlignVertical: 'top' }]} />
  </>;
}

function InfoForm({ community, role, locked }: { community: Community; role: string; locked: boolean }) {
  // Compare against the form's starting values so a background refresh cannot
  // turn another admin's edits into local changes.
  const [initial] = useState(community);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(community.description ?? '');
  const [allowJoin, setAllowJoin] = useState(community.allowJoin ?? false);
  const [images, setImages] = useState<Partial<Record<'avatar' | 'banner', ImagePickerAsset>>>({});
  const write = useAdminWrite(community.uuid);
  const navigation = useNavigation();
  const changes: CommunityChanges = {};
  if (name.trim() !== initial.name) changes.name = name.trim();
  if (description !== (initial.description ?? '')) changes.description = description;
  if (allowJoin !== initial.allowJoin && initial.allowJoin !== undefined) changes.allowJoin = allowJoin;
  const dirty = Object.keys(changes).length > 0 || images.avatar || images.banner;

  async function pick(kind: 'avatar' | 'banner') {
    try {
      const result = await launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: kind === 'avatar' ? [1, 1] : [3, 1], quality: 0.85 });
      const asset = result.assets?.[0];
      if (!asset) return;
      if (isAssetTooLarge(asset)) return Alert.alert('Choose a photo smaller than 10 MB.');
      setImages(previous => ({ ...previous, [kind]: asset }));
    } catch {
      Alert.alert('Could not open your photos. Try again.');
    }
  }

  function save() {
    write.mutate(async check => {
      for (const kind of ['avatar', 'banner'] as const) {
        const asset = images[kind];
        if (!asset) continue;
        check();
        await uploadCommunityMedia(apiClient, community.id, kind === 'avatar' ? 'COMMUNITY_AVATAR' : 'COMMUNITY_BANNER', toAvatarUpload(asset), check);
      }
      check();
      if (Object.keys(changes).length) await updateCommunity(apiClient, community.id, changes);
    }, { onSuccess: () => { if (navigation.isFocused()) router.back(); } });
  }

  const editRoom = (room: string) => router.push({ pathname: '/community/[uuid]/settings', params: { uuid: community.uuid, room } });
  return <>
    {(['banner', 'avatar'] as const).map(kind => {
      const uri = images[kind]?.uri ?? resolveMedia(community[kind]);
      return <Pressable key={kind} disabled={write.isPending} accessibilityRole="button" accessibilityLabel={`Change ${kind}`} onPress={() => void pick(kind)} style={styles.photo}>
        <Image source={uri} style={kind === 'banner' ? styles.banner : styles.avatar} />
        <Text style={styles.accent}>Change {kind}</Text>
      </Pressable>;
    })}
    <Fields {...{ name, description, setName, setDescription }} />
    {community.allowJoin !== undefined && <View style={styles.row}>
      <Text style={styles.label}>Allow people to join</Text>
      <Switch accessibilityLabel="Allow people to join" value={allowJoin} onValueChange={setAllowJoin} trackColor={{ true: colors.brand }} />
    </View>}
    {write.isError && <Text accessibilityRole="alert" style={styles.error}>Some changes may have been saved. Check your connection and try again.</Text>}
    <Action label={write.isPending ? 'Saving…' : 'Save changes'} disabled={locked || !dirty || !name.trim() || write.isPending} onPress={save} />
    <Action label="Members and roles" disabled={write.isPending} onPress={() => router.push({ pathname: '/community/[uuid]/members', params: { uuid: community.uuid } })} />
    <Text style={styles.label}>Rooms</Text>
    {role === 'OWNER' && <Action label="Add room" disabled={write.isPending} onPress={() => editRoom('new')} />}
    {sortChannels(community.channels, community.channelOrder, role).filter(item => canEditRoom(role, item)).map(item =>
      <Action key={item.uuid} label={`Edit #${item.name}`} disabled={write.isPending} onPress={() => editRoom(item.uuid)} />)}
  </>;
}

function Choices({ title, options, value, select }: { title: string; options: readonly string[]; value: string; select: (v: string) => void }) {
  return <>
    <Text style={styles.label}>{title}</Text>
    <View style={styles.choices}>{options.map(option =>
      <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: value === option }} accessibilityLabel={`${title} ${permissionLabel(option)}`}
        style={[styles.choice, value === option && styles.selected]} onPress={() => select(option)}>
        <Text style={value === option ? styles.accent : styles.label}>{permissionLabel(option)}</Text>
      </Pressable>)}</View>
  </>;
}

function RoomForm({ community, channel, role, locked }: { community: Community; channel?: Channel; role: string; locked: boolean }) {
  const [name, setName] = useState(channel?.name ?? '');
  const [description, setDescription] = useState(channel?.description ?? '');
  const [type, setType] = useState(channel?.type ?? 'CHAT');
  const [readPermission, setRead] = useState(channel?.readPermission ?? 'EVERYONE');
  const [writePermission, setWrite] = useState(channel?.writePermission ?? 'MEMBER');
  const write = useAdminWrite(community.uuid);
  const navigation = useNavigation();
  function save() {
    write.mutate(() => saveCommunityRoom(apiClient, community.id, {
      // Edits keep the room's type (the server leaves it unchanged when omitted).
      name: name.trim(), description, readPermission, writePermission, ...(channel ? channel.type && { type: channel.type } : { type }),
    }, channel?.id), { onSuccess: () => { if (navigation.isFocused()) router.back(); } });
  }
  const permissions = assignableRoomPermissions(role);
  return <>
    <Fields room {...{ name, description, setName, setDescription }} />
    {!channel && <Choices title="Room type" options={['CHAT', 'POST', 'DISCUSSION', 'LIBRARY']} value={type} select={setType} />}
    <Choices title="Minimum role to view" options={permissions} value={readPermission} select={setRead} />
    <Choices title="Minimum role to post" options={permissions} value={writePermission} select={setWrite} />
    {write.isError && <Text accessibilityRole="alert" style={styles.error}>Could not save the room. Try again.</Text>}
    <Action label={write.isPending ? 'Saving…' : channel ? 'Save changes' : 'Create room'} disabled={locked || !name.trim() || write.isPending} onPress={save} />
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: 18, gap: 14 },
  label: { color: colors.ink, fontWeight: '600', fontSize: 15 },
  accent: { color: colors.brand2, fontWeight: '700', fontSize: 15 },
  action: { padding: 14, backgroundColor: colors.brandSoft, borderRadius: 14, alignItems: 'center' },
  field: { padding: 12, minHeight: 46, backgroundColor: colors.surface, borderRadius: 12, color: colors.ink, borderWidth: 1, borderColor: colors.lineStrong },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  photo: { alignItems: 'center', gap: 8 },
  banner: { width: '100%', aspectRatio: 3, borderRadius: 14, backgroundColor: colors.surface },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.surface },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { padding: 12, borderRadius: 22, borderWidth: 1, borderColor: colors.lineStrong },
  selected: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  error: { color: colors.pink2 },
  notice: { gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.pink2 },
});
