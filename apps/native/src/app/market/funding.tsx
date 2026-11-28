import { useQuery } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  gateAttemptKey, registerGateWallet, reviewGateDeposit, sendGateDeposit, signGateWithdrawal, withdrawalDetails,
  type GateFundingOptions, type GateTradingAccount, type PreparedDeposit, type WithdrawConfirmation,
} from '@backspace/markets';
import { useSession } from '@/auth/session';
import { colors } from '@/constants/theme';
import { gateCdpProjectId, nativeGateApi, openNativeGateWallet } from '@/lib/gate-wallet';

export default function FundingScreen() {
  const session = useSession();
  const insets = useSafeAreaInsets();
  return <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }]}>
    <Stack.Screen options={{ headerShown: true, title: 'Trading wallet' }} />
    {session.user
      ? <FundingControls key={session.user.id} authId={session.user.id} />
      : <Action label="Sign in to continue" onPress={() => router.push('/sign-in')} />}
  </ScrollView>;
}

function FundingControls({ authId }: { authId: string }) {
  const { getAccessToken } = useSession();
  const api = nativeGateApi(getAccessToken);
  const account = useQuery({ queryKey: ['gate-account', authId], queryFn: () => api<GateTradingAccount>('/account'), retry: false });
  const funding = useQuery({
    queryKey: ['gate-funding', authId], queryFn: () => api<GateFundingOptions>('/funding'),
    enabled: Boolean(account.data?.configured && account.data.registered), retry: false,
  });
  const [amount, setAmount] = useState('');
  const [confirmation, setConfirmation] = useState<WithdrawConfirmation | null>(null);
  const [deposit, setDeposit] = useState<ReturnType<typeof reviewGateDeposit> | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const signed = useRef<{ input: Awaited<ReturnType<typeof signGateWithdrawal>>; key: string } | null>(null);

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
  const error = account.error || funding.error;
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
    {gateCdpProjectId && (instructions?.walletBroadcastSupported || withdraw?.network) && <>
      <TextInput accessibilityLabel="Amount" placeholder="Amount" placeholderTextColor={colors.ink3}
        keyboardType="decimal-pad" style={styles.input} value={amount} onChangeText={setAmount}
        editable={!busy && !deposit && !confirmation} />
      {!deposit && !confirmation && <>
        {instructions?.walletBroadcastSupported && <Action label="Review deposit" disabled={busy || !amount} onPress={() => run(async () => {
          const details = await api<PreparedDeposit>('/funding/deposit/sign_data', { network: instructions.network, amount });
          setDeposit(reviewGateDeposit(details));
        })} />}
        {withdraw?.network && <Action label="Review withdrawal" disabled={busy || !amount} onPress={() => run(async () => {
          setConfirmation(await api<WithdrawConfirmation>('/funding/withdraw/preview', { network: withdraw.network?.network, amount }));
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
    {confirmation && <>
      {withdrawalDetails(confirmation).map(([label, value]) => <Text selectable key={label} style={styles.text}>{label} · {value}</Text>)}
      <Action label="Confirm withdrawal" disabled={busy} onPress={() => run(async () => {
        signed.current ??= { input: await signGateWithdrawal(api, await openNativeGateWallet(), confirmation), key: gateAttemptKey() };
        const result = await api<{ event_id: string; success: boolean }>('/funding/withdraw/submit', signed.current.input, signed.current.key);
        if (!result.success) throw new Error('Gate did not confirm acceptance. Retry this withdrawal to check its result.');
        signed.current = null;
        setConfirmation(null);
        setAmount('');
        setMessage(`Withdrawal accepted. Event ${result.event_id}`);
      })} />
    </>}
    {(deposit || confirmation) && <Action label="Close review" disabled={busy} onPress={() => {
      signed.current = null; setConfirmation(null); setDeposit(null);
    }} />}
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
