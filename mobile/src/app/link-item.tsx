import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ErrorNote, Segmented, TypeDot } from '@/components/ui';
import { api, get } from '@/lib/api';
import { shortRef } from '@/lib/format';
import { radius, useColors } from '@/lib/theme';
import type { Item } from '@/lib/types';

type Kind = 'blocks' | 'triggered' | 'relates';

/** Link `from` to another item, found by search or typed as a ref. */
export default function LinkItem() {
  const { from } = useLocalSearchParams<{ from: string }>();
  const c = useColors();
  const [kind, setKind] = useState<Kind>('blocks');
  const [q, setQ] = useState('');
  const [found, setResults] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    const t = setTimeout(() => get<Item[]>(`/api/search?q=${encodeURIComponent(query)}`).then((r) => setResults(r.filter((i) => i.ref !== from))).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [q, from]);

  const link = async (to: string) => {
    setBusy(true);
    try {
      await api('POST', '/api/links', { from, to, kind });
      router.back();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const results = q.trim().length >= 2 ? found : [];
  const typedRef = /^([a-z0-9-]+\/)?[A-Z][A-Z0-9]*-\d+$/.test(q.trim()) ? q.trim() : null;

  return (
    <>
      <Stack.Screen
        options={{
          title: `Link ${shortRef(from)}`,
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={10}>
              <Text style={{ color: c.accent, fontSize: 17 }}>Cancel</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        keyboardShouldPersistTaps="handled"
        data={results}
        keyExtractor={(i) => i.ref}
        ListHeaderComponent={
          <View style={{ padding: 16, gap: 12 }}>
            <Text style={{ color: c.muted }}>This item…</Text>
            <Segmented<Kind> value={kind} onChange={setKind} options={[{ value: 'blocks', label: 'blocks' }, { value: 'triggered', label: 'triggered' }, { value: 'relates', label: 'relates to' }]} />
            {kind === 'triggered' && <Text style={{ color: c.muted, fontSize: 13 }}>Triggered links are permanent.</Text>}
            <TextInput
              autoFocus
              value={q}
              onChangeText={setQ}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Search, or type KEY-12"
              placeholderTextColor={c.muted}
              style={{ backgroundColor: c.surface2, borderRadius: radius, padding: 12, fontSize: 16, color: c.text }}
            />
            {typedRef && !results.some((r) => r.ref.endsWith(`/${typedRef}`) || r.ref === typedRef) && (
              <Pressable onPress={() => link(typedRef)} disabled={busy} style={[styles.row, { backgroundColor: c.surface, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius }]}>
                <Text style={{ color: c.accent, fontWeight: '600' }}>Link {typedRef}</Text>
              </Pressable>
            )}
            <ErrorNote error={error} />
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            disabled={busy}
            onPress={() => link(item.ref)}
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.surface2 : c.surface, borderBottomColor: c.border, borderBottomWidth: StyleSheet.hairlineWidth }]}
          >
            <TypeDot type={item.type} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text }} numberOfLines={2}>{item.title}</Text>
              <Text style={{ color: c.muted, fontSize: 12 }}>{item.ref} · {item.status}</Text>
            </View>
          </Pressable>
        )}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
});
