import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors } from '@/constants/theme';
import { useDebouncedValue } from '@/features/profiles/use-profiles';
import { closingIn, type Market, searchCatalog } from '@/lib/gate';
import { useAnyGateMarket, useGateCatalog } from './use-gate-catalog';

type Props = { value: string | null; onChange: (marketId: string | null) => void; disabled?: boolean };

/**
 * Attach a Gate market to a post (web `CreatePost/MarketPicker.tsx`): "+ Attach market" opens a typeahead
 * over the live catalog (two characters minimum, eight results); a picked market shows as a pill with
 * Remove. An already attached market (editing, or `?market=`) is resolved by id for the pill.
 */
export function MarketPicker({ value, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Market | null>(null);
  const debounced = useDebouncedValue(query, 250);
  const catalog = useGateCatalog('prediction', open || Boolean(value));
  const results = useMemo(() => searchCatalog(catalog.data ?? [], debounced), [catalog.data, debounced]);
  const fromCatalog = value ? catalog.data?.find((market) => market.id === value) ?? null : null;
  const display = value ? (selected?.id === value ? selected : fromCatalog) : null;
  const existing = useAnyGateMarket(value && !display && !catalog.isPending ? value : null);
  const shown = display ?? (existing.data?.id === value ? existing.data : null);

  if (value && shown) {
    const closes = closingIn(shown.closesAt);
    return <View style={styles.pill}>
      {shown.imageUrl ? <Image source={{ uri: shown.imageUrl }} style={styles.thumb} contentFit="cover" /> : null}
      <View style={styles.pillCopy}>
        <Text style={styles.question} numberOfLines={1}>{shown.question}</Text>
        {closes ? <Text style={styles.meta}>{closes === 'closed' ? 'closed' : `closes in ${closes}`}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Remove market" disabled={disabled} hitSlop={6} onPress={() => { setSelected(null); onChange(null); }} style={styles.remove}><Text style={styles.removeText}>Remove</Text></Pressable>
    </View>;
  }
  if (value && (catalog.isPending || existing.isPending)) return <View style={[styles.pill, styles.skeleton]}><ActivityIndicator color={colors.brand2} /></View>;
  if (value) {
    // Could not resolve the attached market (closed or removed): keep it, but let the author drop it.
    return <View style={styles.pill}>
      <View style={styles.pillCopy}><Text style={styles.question}>Attached market</Text><Text style={styles.meta}>This market is no longer live.</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Remove market" disabled={disabled} hitSlop={6} onPress={() => onChange(null)} style={styles.remove}><Text style={styles.removeText}>Remove</Text></Pressable>
    </View>;
  }
  if (!open) {
    return <Pressable accessibilityRole="button" accessibilityLabel="Attach market" disabled={disabled} onPress={() => setOpen(true)} style={({ pressed }) => [styles.attach, pressed && styles.pressed]}>
      <Text style={styles.attachText}>+ Attach market</Text>
    </Pressable>;
  }

  const short = debounced.trim().length < 2;
  return <View style={styles.box}>
    <TextInput
      accessibilityLabel="Search markets"
      autoFocus
      value={query}
      onChangeText={setQuery}
      placeholder="Search markets…"
      placeholderTextColor={colors.ink3}
      autoCorrect={false}
      style={styles.search}
    />
    {short ? null : results.length ? results.map((market) => {
      const closes = closingIn(market.closesAt);
      return <Pressable key={market.id} accessibilityRole="button" accessibilityLabel={`Attach ${market.question}`} onPress={() => { setSelected(market); onChange(market.id); setOpen(false); setQuery(''); }} style={({ pressed }) => [styles.result, pressed && styles.pressed]}>
        {market.imageUrl ? <Image source={{ uri: market.imageUrl }} style={styles.thumb} contentFit="cover" /> : null}
        <View style={styles.pillCopy}>
          <Text style={styles.question} numberOfLines={1}>{market.question}</Text>
          {closes ? <Text style={styles.meta}>{closes === 'closed' ? 'closed' : `closes in ${closes}`}</Text> : null}
        </View>
      </Pressable>;
    }) : <Text style={styles.none}>{catalog.isFetching ? 'Searching…' : catalog.isError ? 'Markets are unavailable right now.' : 'No matches.'}</Text>}
    <Pressable accessibilityRole="button" accessibilityLabel="Cancel market search" hitSlop={6} onPress={() => { setOpen(false); setQuery(''); }}><Text style={styles.cancel}>Cancel</Text></Pressable>
  </View>;
}

const styles = StyleSheet.create({
  pill: { marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 12, paddingVertical: 10 },
  skeleton: { minHeight: 52, justifyContent: 'center' },
  thumb: { width: 32, height: 32, borderRadius: 6, backgroundColor: colors.surfaceRaised },
  pillCopy: { flex: 1, minWidth: 0 },
  question: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  meta: { color: colors.ink3, fontSize: 12, marginTop: 2 },
  remove: { paddingHorizontal: 8, paddingVertical: 4 },
  removeText: { color: colors.ink2, fontSize: 12, fontWeight: '700' },
  attach: { marginTop: 12, alignSelf: 'flex-start', borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 12, paddingVertical: 7 },
  attachText: { color: colors.ink2, fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.7 },
  box: { marginTop: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, padding: 8, gap: 4 },
  search: { minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.canvas, color: colors.ink, fontSize: 14, paddingHorizontal: 12 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 8 },
  none: { color: colors.ink3, fontSize: 13, paddingHorizontal: 6, paddingVertical: 10 },
  cancel: { color: colors.ink3, fontSize: 12, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 6 },
});
