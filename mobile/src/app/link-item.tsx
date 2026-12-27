import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ErrorNote, HeaderCancel, Segmented, TypeDot } from '@/components/ui';
import { api, get } from '@/lib/api';
import { shortRef } from '@/lib/format';
import { useKeyboardRoom } from '@/lib/keyboard';
import { radius, useColors } from '@/lib/theme';
import type { Item } from '@/lib/types';

type Kind = 'relates' | 'blocks' | 'blocked_by' | 'triggered';
const VERB: Record<Kind, string> = { relates: 'relates to', blocks: 'blocks', blocked_by: 'is blocked by', triggered: 'triggered' };

/** Link `from` to another item, found by search or typed as a ref. Pick the item, check the sentence, then Link. */
export default function LinkItem() {
  const keyboardRoom = useKeyboardRoom();
  const { from } = useLocalSearchParams<{ from: string }>();
  const c = useColors();
  const [kind, setKind] = useState<Kind>('relates');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ q: string; items: Item[]; error?: string } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const query = q.trim();
  useEffect(() => {
    if (query.length < 2) return;
    const t = setTimeout(
      () =>
        get<Item[]>(`/api/search?q=${encodeURIComponent(query)}`).then(
          (r) => setFound({ q: query, items: r.filter((i) => i.ref !== from) }),
          (e) => setFound({ q: query, items: [], error: (e as Error).message }),
        ),
      250,
    );
    return () => clearTimeout(t);
  }, [query, from]);

  const link = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      // "is blocked by" is a blocks link the other way round.
      await api('POST', '/api/links', kind === 'blocked_by' ? { from: picked, to: from, kind: 'blocks' } : { from, to: picked, kind });
      router.back();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const searching = query.length >= 2 && found?.q !== query;
  const results = query.length >= 2 && found?.q === query ? found.items : [];
  const typedRef = /^([a-z0-9-]+\/)?[A-Z][A-Z0-9]*-\d+$/.test(query) ? query : null;
  const showTyped = typedRef && !results.some((r) => r.ref.endsWith(`/${typedRef}`) || r.ref === typedRef);

  return (
    <>
      <Stack.Screen
        options={{
          title: `Link ${shortRef(from)}`,
          headerLeft: () => <HeaderCancel onPress={() => router.back()} />,
          headerRight: () => (
            <Pressable onPress={link} disabled={!picked || busy} hitSlop={10} accessibilityRole="button" accessibilityState={{ disabled: !picked || busy }}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700', opacity: !picked || busy ? 0.4 : 1 }}>Link</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: keyboardRoom }}
        data={results}
        keyExtractor={(i) => i.ref}
        ListHeaderComponent={
          <View style={{ padding: 16, gap: 12 }}>
            <Segmented<Kind>
              value={kind}
              onChange={setKind}
              options={[
                { value: 'relates', label: 'Relates to' },
                { value: 'blocks', label: 'Blocks' },
                { value: 'blocked_by', label: 'Blocked by' },
                { value: 'triggered', label: 'Triggered' },
              ]}
            />
            <Text style={{ color: c.text, fontSize: 15 }}>
              {shortRef(from)} <Text style={{ fontWeight: '700' }}>{VERB[kind]}</Text> {picked ? shortRef(picked) : '…'}
            </Text>
            {(kind === 'blocks' || kind === 'blocked_by') && (
              <Text style={{ color: c.muted, fontSize: 13 }}>
                The blocked item waits: its assignee isn’t pinged until the blocker is done.
              </Text>
            )}
            {kind === 'triggered' && <Text style={{ color: c.muted, fontSize: 13 }}>Triggered links are permanent.</Text>}
            <TextInput
              autoFocus
              value={q}
              onChangeText={setQ}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              placeholder="Search, or type KEY-12"
              placeholderTextColor={c.muted}
              style={{ backgroundColor: c.surface2, borderRadius: radius, padding: 12, fontSize: 16, color: c.text }}
            />
            {showTyped && (
              <Choice selected={picked === typedRef} onPress={() => setPicked(typedRef)} label={`Use ${typedRef}`} />
            )}
            {searching && <ActivityIndicator style={{ marginTop: 8 }} />}
            {!searching && query.length >= 2 && !results.length && !found?.error && !showTyped && (
              <Text style={{ color: c.muted, textAlign: 'center', marginTop: 8 }}>No matches</Text>
            )}
            <ErrorNote error={error ?? found?.error} />
          </View>
        }
        renderItem={({ item }) => {
          const on = picked === item.ref;
          return (
            <Pressable
              disabled={busy}
              onPress={() => setPicked(item.ref)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${item.type} ${shortRef(item.ref)}, ${item.title}, ${item.status}`}
              style={({ pressed }) => [styles.row, { backgroundColor: on ? c.accentSoft : pressed ? c.surface2 : c.surface, borderBottomColor: c.border, borderBottomWidth: StyleSheet.hairlineWidth }]}
            >
              <TypeDot type={item.type} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text }} numberOfLines={2}>{item.title}</Text>
                <Text style={{ color: c.muted, fontSize: 12 }}>{item.ref} · {item.status}</Text>
              </View>
              {on && <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700' }}>✓</Text>}
            </Pressable>
          );
        }}
      />
    </>
  );
}

function Choice({ selected, onPress, label }: { selected: boolean; onPress: () => void; label: string }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[styles.row, { backgroundColor: selected ? c.accentSoft : c.surface, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius }]}
    >
      <Text style={{ color: c.accent, fontWeight: '600', flex: 1 }}>{label}</Text>
      {selected && <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700' }}>✓</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
});
