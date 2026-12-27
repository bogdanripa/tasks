import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, SectionList, Text, View } from 'react-native';
import { EventRow } from '@/components/EventRow';
import { Button, Empty, ErrorNote, Segmented } from '@/components/ui';
import { get } from '@/lib/api';
import { dayLabel } from '@/lib/format';
import { useColors } from '@/lib/theme';
import type { Event } from '@/lib/types';

export default function Timeline() {
  const { org, key } = useLocalSearchParams<{ org: string; key: string }>();
  const c = useColors();
  const base = `/api/projects/${org}/${key}/timeline`;
  const [events, setEvents] = useState<Event[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [who, setWho] = useState<'all' | 'human' | 'agent'>('all');

  const load = useCallback(async (before?: string) => {
    try {
      const rows = await get<Event[]>(before ? `${base}?before=${before}` : base);
      setEvents((prev) => (before ? [...(prev ?? []), ...rows] : rows));
      setMore(rows.length === 50);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [base]);
  const older = async (before: string) => {
    setLoading(true);
    await load(before);
    setLoading(false);
  };
  useEffect(() => {
    // load() sets state only once the request has answered, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const sections: { title: string; data: Event[] }[] = [];
  for (const e of (events ?? []).filter((e) => who === 'all' || e.actorKind === who)) {
    const label = dayLabel(e.createdAt);
    if (sections.at(-1)?.title === label) sections.at(-1)!.data.push(e);
    else sections.push({ title: label, data: [e] });
  }

  return (
    <SectionList
      contentInsetAdjustmentBehavior="automatic"
      sections={sections}
      keyExtractor={(e) => e.id}
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => load()} />}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
      ListHeaderComponent={
        <View style={{ paddingVertical: 10 }}>
          <Segmented value={who} onChange={setWho} options={[{ value: 'all', label: 'Everyone' }, { value: 'human', label: 'People' }, { value: 'agent', label: 'Agents' }]} />
          <ErrorNote error={error} />
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text style={{ color: c.muted, fontWeight: '700', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5, paddingTop: 16, paddingBottom: 4, backgroundColor: c.bg }}>
          {section.title}
        </Text>
      )}
      renderItem={({ item }) => <EventRow e={item} showItem />}
      ListEmptyComponent={events ? <Empty title="Nothing has happened yet" /> : <ActivityIndicator style={{ marginTop: 40 }} />}
      ListFooterComponent={
        more && events?.length ? <Button title="Load older" small busy={loading} onPress={() => older(events.at(-1)!.id)} style={{ marginTop: 16 }} /> : undefined
      }
    />
  );
}
