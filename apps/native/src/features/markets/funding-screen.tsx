import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  discardGateWithdrawal, gateWithdrawalActions, registerGateWallet, reviewGateDeposit, sendGateDeposit, signGateWithdrawal,
  withdrawalDetails, reconcileGateWithdrawal, submitGateWithdrawal, pendingWithdrawalMessage,
  type GateFundingOptions, type GateTradingAccount, type PreparedDeposit, type GateWithdrawPreview,
} from '@backspace/markets';
import { useSession } from '@/auth/session';
import { LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { nativeGateApi as api } from './api';
import { gateCdpProjectId, openNativeGateWallet } from './gate-wallet';

export function FundingScreen() {
  const session = useSession();
  const insets = useSafeAreaInsets();
  // Rendered only behind the auth gate (signed in with a profile), so there is no signed-out path.
  return <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
    <Stack.Screen options={{ headerShown: true, title: 'Trading wallet' }} />
    {session.user ? <FundingControls key={session.user.id} authId={session.user.id} /> : <LoadingState label="Restoring your account" />}
  </ScrollView>;
}

function FundingControls({ authId }: { authId: string }) {
  const account = useQuery({ queryKey: ['gate-account', authId], queryFn: () => api<GateTradingAccount>('/account'), retry: false });
  const funding = useQuery({
    queryKey: ['gate-funding', authId], queryFn: () => api<GateFundingOptions>('/funding'),
    enabled: Boolean(account.data?.brokerConfigured && account.data.registered), retry: false,
  });
  const [amount, setAmount] = useState('');
  const [confirmation, setConfirmation] = useState<GateWithdrawPreview | null>(null);
  const [deposit, setDeposit] = useState<ReturnType<typeof reviewGateDeposit> | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const storageKey = `gate-withdrawal:${authId}:${account.data?.address}`;
  const storage = {
    get: async () => AsyncStorage.getItem(storageKey),
    set: async (value: string) => { await AsyncStorage.setItem(storageKey, value); },
    remove: async () => { await AsyncStorage.removeItem(storageKey); },
  };
  const loadWithdrawal = () => reconcileGateWithdrawal(api, storage);
  const trackKey = ['gate-withdrawal', storageKey];
  const trackOptions = {
    enabled: Boolean(account.data?.brokerConfigured && account.data.registered && account.data.address),
    retry: false as const,
  };
  const activity = useQuery({ queryKey: trackKey, queryFn: loadWithdrawal, ...trackOptions,
    refetchInterval: ({ state }) => (state.data?.pending || state.data?.server?.submitted ? 5000 : false),
  });
  const pending = activity.data?.pending;
  const server = activity.data?.server;
  const actions = gateWithdrawalActions(activity.data, Boolean(confirmation));
  const reviewed = confirmation?.confirmation ?? server?.confirmation;

  async function confirmWithdrawal() {
    const current = await loadWithdrawal();
    if (!confirmation || current.server?.attemptId !== confirmation.attemptId || current.server.state !== 'previewed' || current.pending) {
      setConfirmation(null);
      setMessage(current.pending ? pendingWithdrawalMessage(current.pending) : 'This review is no longer active. Review the withdrawal again.');
      await activity.refetch();
      return;
    }
    try {
      const signed = await signGateWithdrawal(api, await openNativeGateWallet(), confirmation);
      setConfirmation(null);
      const eventId = await submitGateWithdrawal(api, storage, signed);
      setAmount('');
      setMessage(`Withdrawal accepted. Event ${eventId}`);
    } finally {
      await activity.refetch();
    }
  }

  async function retryWithdrawal() {
    const current = await loadWithdrawal();
    try {
      if (!current.attempt || !current.server?.replayable) return;
      const eventId = await submitGateWithdrawal(api, storage, current.attempt);
      setMessage(`Withdrawal accepted. Event ${eventId}`);
    } finally {
      await activity.refetch();
    }
  }

  async function discardWithdrawal() {
    const attemptId = confirmation?.attemptId ?? server?.attemptId;
    if (attemptId) await discardGateWithdrawal(api, storage, attemptId);
    setConfirmation(null);
    await activity.refetch();
  }

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Trading wallet request failed.'); }
    finally { lock.current = false; setBusy(false); }
  }

  const instructions = funding.data?.instructions;
  const withdraw = funding.data?.recommendedWithdrawal;
  const error = account.error || funding.error || activity.error;
  return <>
    {!gateCdpProjectId || account.data?.configured === false ? <Text style={styles.text}>Trading wallet setup is currently unavailable.</Text> : null}
    {account.data?.configured && gateCdpProjectId && !account.data.registered && <Action label="Enable trading" disabled={busy} onPress={() => run(async () => {
      await registerGateWallet(api, await openNativeGateWallet());
      await account.refetch();
    })} />}
    {instructions && <>
      <Text style={styles.title}>Deposit {instructions.asset} on {instructions.network}</Text>
      {funding.data?.recommended.fallback && <Text style={styles.text}>Base deposits are unavailable.</Text>}
      <Text selectable style={styles.text}>Trading wallet {instructions.walletAddress}</Text>
      <Text style={styles.text}>Minimum {instructions.minDeposit ?? 'unavailable'} · Fee {instructions.depositFee ?? 'unavailable'}</Text>
      {instructions.warnings.map((warning) => <Text key={warning} style={styles.text}>{warning}</Text>)}
    </>}
    {withdraw?.fallback && <Text style={styles.text}>Base withdrawals are unavailable. {withdraw.network && `Withdrawal network: ${withdraw.network.network}.`}</Text>}
    {funding.data && !instructions && <Text style={styles.text}>Gate has no enabled EVM deposit network.</Text>}
    {account.data?.configured && gateCdpProjectId && (instructions?.walletBroadcastSupported || withdraw?.network) && <>
      <TextInput accessibilityLabel="Amount" placeholder="Amount" placeholderTextColor={colors.ink3}
        keyboardType="decimal-pad" style={styles.input} value={amount} onChangeText={setAmount}
        editable={!busy && !deposit && !confirmation} />
      {!deposit && !confirmation && <>
        {instructions?.walletBroadcastSupported && <Action label="Review deposit" disabled={busy || !amount} onPress={() => run(async () => {
          const details = await api<PreparedDeposit>('/funding/deposit/sign_data', { network: instructions.network, amount });
          setDeposit(reviewGateDeposit(details));
        })} />}
        {withdraw?.network && actions.canReview && <Action label="Review withdrawal" disabled={busy || !amount} onPress={() => run(async () => {
          const current = await loadWithdrawal();
          if (current.pending || current.server) {
            await activity.refetch();
            return;
          }
          setConfirmation(await api<GateWithdrawPreview>('/funding/withdraw/preview', { network: withdraw.network?.network, amount }));
        })} />}
      </>}
    </>}
    {deposit && <>
      <Text style={styles.title}>Deposit {deposit.details.amount} {deposit.details.asset} on {deposit.details.network}</Text>
      <Text style={styles.text}>Gate fee {deposit.details.fees.depositFee ?? 'unavailable'} · Native fee {deposit.details.fees.nativeFeeWei} wei, plus network gas.</Text>
      <Action label="Approve and send deposit" disabled={busy} onPress={() => run(async () => {
        const hash = await sendGateDeposit(await openNativeGateWallet(), deposit);
        setDeposit(null);
        setAmount('');
        setMessage(`Deposit broadcast. Transaction ${hash}`);
      })} />
    </>}
    {pending && <Text selectable style={styles.text}>{pendingWithdrawalMessage(pending)}</Text>}
    {reviewed && !deposit && (confirmation || server) && <>
      {withdrawalDetails(reviewed).map(([label, value]) => <Text selectable key={label} style={styles.text}>{label} · {value}</Text>)}
      {actions.elsewhere && <Text style={styles.text}>A withdrawal review is open on another device or tab. Discard it here to start a new review.</Text>}
      {server?.submitted && !server.eventId && server.replayable && !actions.canRetry && (
        <Text style={styles.text}>A signed withdrawal from another device is waiting for Gate to confirm it.</Text>
      )}
      {actions.canRetry && <Text style={styles.text}>Gate has not confirmed this withdrawal yet. Retrying sends the same signed withdrawal; it cannot create a second one.</Text>}
      {actions.stuck && !actions.canDiscard && <Text style={styles.text}>Gate has not confirmed this withdrawal. Backspace is checking Gate&apos;s history before a new one can start.</Text>}
      {actions.stuck && actions.canDiscard && (
        <Text style={styles.text}>Gate shows nothing pending and no matching withdrawal for this attempt. Discard it to start a new review.</Text>
      )}
      {actions.canConfirm && <Action label="Confirm withdrawal" disabled={busy || !account.data?.configured} onPress={() => run(confirmWithdrawal)} />}
      {actions.canRetry && <Action label="Retry signed withdrawal" disabled={busy || !account.data?.configured} onPress={() => run(retryWithdrawal)} />}
      {actions.canDiscard && !confirmation && <Action label="Discard and start a new review" disabled={busy} onPress={() => run(discardWithdrawal)} />}
    </>}
    {(deposit || confirmation) && <Action label="Close review" disabled={busy} onPress={() => run(async () => {
      setDeposit(null);
      if (confirmation) await discardWithdrawal();
    })} />}
    {(message || error) && <Text selectable accessibilityLiveRegion="polite" style={styles.text}>{message || error?.message}</Text>}
  </>;
}

function Action({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}>
    <Text style={styles.buttonText}>{label}</Text>
  </Pressable>;
}
const styles = StyleSheet.create({
  content: { padding: 18, gap: 14 },
  title: { color: colors.ink, fontSize: 19, fontWeight: '800' },
  text: { color: colors.ink2, lineHeight: 22 },
  input: { color: colors.ink, backgroundColor: colors.surface, borderRadius: 12, padding: 12 },
  button: { backgroundColor: colors.brand, borderRadius: 14, alignItems: 'center', padding: 14 },
  disabled: { opacity: 0.5 },
  buttonText: { color: colors.ink, fontWeight: '800' },
});
