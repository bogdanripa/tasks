import { FlatList, RefreshControl, View } from 'react-native';
import { AssigneeChip, type Assignee } from '@/components/AssigneeFilter';
import { ItemRow } from '@/components/ItemRow';
import { useOptionSheet } from '@/components/OptionSheet';
import { Empty, ErrorNote, Loading } from '@/components/ui';
import { useFetch } from '@/lib/hooks';
import { usePref } from '@/lib/prefs';
import type { Item, Member } from '@/lib/types';

export default function Work() {
  const [assignee, setAssignee] = usePref<Assignee>('work:assignee', 'me');
  const sheet = useOptionSheet();
  const { data, error, refresh, refreshing } = useFetch<{ items: Item[]; members: Member[] }>(
    `/api/work?assignee=${encodeURIComponent(assignee)}`,
    { poll: 30_000 },
  );
  return (
    <>
      {sheet.element}
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        data={data?.items ?? []}
        keyExtractor={(i) => i.ref}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: 16, paddingVertical: 10, alignItems: 'flex-start' }}>
            <AssigneeChip value={assignee} onChange={setAssignee} members={data?.members ?? []} sheet={sheet} />
            <ErrorNote error={error} />
          </View>
        }
        ListEmptyComponent={data ? <Empty title="Nothing open">{assignee === 'me' ? 'Nothing is assigned to you right now.' : 'No open work matches.'}</Empty> : <Loading />}
        renderItem={({ item }) => <ItemRow item={item} showAssignee={assignee !== 'me'} showOrg />}
      />
    </>
  );
}
