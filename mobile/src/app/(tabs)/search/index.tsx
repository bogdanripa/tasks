import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, View } from 'react-native';
import { ItemRow } from '@/components/ItemRow';
import { Empty, ErrorNote, SectionHead } from '@/components/ui';
import { get } from '@/lib/api';
import { useRecents } from '@/lib/local';
import type { Item } from '@/lib/types';

export default function Search() {
  const [q, setQ] = useState('');
  const [found, setResults] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Too short to search: show the prompt, not the last results.
  const searching = q.trim().length >= 2;
  const results = searching ? found : null;
  const recents = useRecents();

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await get<Item[]>(`/api/search?q=${encodeURIComponent(query)}`);
        if (live) {
          setResults(r);
          setError(null);
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: 'Titles, descriptions, KEY-12',
            autoCapitalize: 'none',
            hideWhenScrolling: false,
            onChangeText: (e) => setQ(e.nativeEvent.text),
          },
        }}
      />
      <FlatList<Pick<Item, 'ref' | 'type' | 'title'> & Partial<Item>>
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        data={searching ? results ?? [] : recents}
        keyExtractor={(i) => i.ref}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: 16 }}>
            <ErrorNote error={error} />
            {!searching && recents.length > 0 && <SectionHead title="Recently opened" />}
          </View>
        }
        ListEmptyComponent={
          results ? <Empty title={`Nothing matches “${q.trim()}”`} /> : <Empty title="Search every project">Find issues and tasks by title, description or ref.</Empty>
        }
        renderItem={({ item }) => <ItemRow item={item} showAssignee={searching} showOrg />}
      />
    </>
  );
}
