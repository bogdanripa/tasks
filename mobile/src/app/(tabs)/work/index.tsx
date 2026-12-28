import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { AssigneeChip, type Assignee } from '@/components/AssigneeFilter';
import { ItemRow } from '@/components/ItemRow';
import { useOptionSheet } from '@/components/OptionSheet';
import type { SwipeAction } from '@/components/SwipeRow';
import { Empty, ErrorNote, HeaderAdd, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { shortRef } from '@/lib/format';
import { useFetch } from '@/lib/hooks';
import { usePref } from '@/lib/prefs';
import type { Item, Member, Project } from '@/lib/types';

export default function Work() {
  const [assignee, setAssignee] = usePref<Assignee>('work:assignee', 'me');
  const sheet = useOptionSheet();
  const { data, error, reload, refresh, refreshing, setData } = useFetch<{ items: Item[]; members: Member[] }>(
    `/api/work?assignee=${encodeURIComponent(assignee)}`,
    { poll: 30_000 },
  );
  const projects = useFetch<Project[]>('/api/projects').data;
  const [opError, setOpError] = useState<string | null>(null);

  const move = async (item: Item, status: string, done: boolean) => {
    // Optimistic: a finished item leaves this list, which only has open work.
    setData((d) => d && { ...d, items: done ? d.items.filter((i) => i.ref !== item.ref) : d.items.map((i) => (i.ref === item.ref ? { ...i, status } : i)) });
    try {
      await api('PATCH', `/api/items/${item.ref}`, { status });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setOpError(null);
    } catch (e) {
      setOpError((e as Error).message);
    }
    reload();
  };

  const actions = (item: Item): SwipeAction[] => {
    const columns = projects?.find((p) => p.ref === item.ref.replace(/-\d+$/, ''))?.columns;
    const last = columns?.at(-1);
    if (!columns || !last) return [];
    return [
      {
        name: 'move',
        label: 'Move',
        tone: 'accent',
        onPress: async () => {
          const v = await sheet.open({
            title: `Move ${shortRef(item.ref)}`,
            message: item.title,
            selected: item.status,
            options: columns.map((s) => ({ value: s, label: s, hint: s === last && s !== 'Done' ? 'Done' : undefined })),
          });
          if (v && v !== item.status) move(item, v, v === last);
        },
      },
      { name: 'done', label: 'Done', tone: 'ok', onPress: () => move(item, last, true) },
    ];
  };
  return (
    <>
      <Stack.Screen options={{ headerRight: () => <HeaderAdd label="New issue" onPress={() => router.push('/new-item')} /> }} />
      {sheet.element}
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        data={data?.items ?? []}
        keyExtractor={(i) => i.ref}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-start' }}>
            <AssigneeChip value={assignee} onChange={setAssignee} members={data?.members ?? []} sheet={sheet} />
            <ErrorNote error={opError ?? error} />
          </View>
        }
        ListEmptyComponent={data ? <Empty title="Nothing open">{assignee === 'me' ? 'Nothing is assigned to you right now.' : 'No open work matches.'}</Empty> : <Loading />}
        renderItem={({ item }) => <ItemRow item={item} showAssignee={assignee !== 'me'} showOrg actions={actions(item)} />}
      />
    </>
  );
}
