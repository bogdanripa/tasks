import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, TextInput, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { AssigneeChip, matchAssignee, type Assignee } from '@/components/AssigneeFilter';
import { BoardCard } from '@/components/BoardCard';
import { ItemRow } from '@/components/ItemRow';
import { useOptionSheet } from '@/components/OptionSheet';
import { Button, Empty, ErrorNote, Loading, Segmented } from '@/components/ui';
import { api, serverUrl } from '@/lib/api';
import { shortRef } from '@/lib/format';
import { useFetch } from '@/lib/hooks';
import { usePref } from '@/lib/prefs';
import { useKeyboardRoom } from '@/lib/keyboard';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';
import type { Item, Member, Project } from '@/lib/types';

type Filter = 'all' | 'issue' | 'task';

/** The done column shows the latest few, newest first, and more on request, so it doesn't grow forever. */
const DONE_PAGE = 7;
const doneAt = (i: Item) => (i.closedAt ? new Date(i.closedAt).getTime() : Date.now());

export default function Board() {
  const { org, key } = useLocalSearchParams<{ org: string; key: string }>();
  const c = useColors();
  const { me } = useSession();
  const { width } = useWindowDimensions();
  const sheet = useOptionSheet();
  const [busy, setBusy] = useState(false);
  const { data, error, reload, refresh, refreshing, setData } = useFetch<{ project: Project; items: Item[] }>(`/api/projects/${org}/${key}`, { poll: 10_000, paused: busy });
  const members: Member[] = useFetch<any>(`/api/orgs/${org}`).data?.members ?? [];
  const [filter, setFilter] = usePref<Filter>('board:type', 'all');
  const [assignee, setAssignee] = usePref<Assignee>(`board:assignee:${org}/${key}`, 'all');
  const [view, setView] = usePref<'board' | 'list'>(`board:view:${org}/${key}`, 'board');
  const [showDone, setShowDone] = useState(false);
  const [doneShown, setDoneShown] = useState(DONE_PAGE);
  const [opError, setOpError] = useState<string | null>(null);
  const [current, setCurrent] = useState(0);
  const columnsList = useRef<FlatList<string>>(null);
  const outer = useRef<ScrollViewInstance>(null);
  const outerY = useRef(0);
  const opened = useRef(false);
  const keyboardRoom = useKeyboardRoom(outer, outerY);

  const shown = (i: Item) => (filter === 'all' || i.type === filter) && matchAssignee(i, assignee, me?.id ?? '');
  const columns = useMemo(() => {
    const by: Record<string, Item[]> = {};
    for (const col of data?.project.columns ?? []) by[col] = [];
    for (const i of data?.items ?? []) if (shown(i)) (by[i.status] ??= []).push(i);
    const last = data?.project.columns.at(-1);
    if (last && by[last]) by[last].sort((a, b) => doneAt(b) - doneAt(a));
    return by;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, filter, assignee, me?.id]);

  const colWidth = Math.min(340, width - 48);
  const step = colWidth + 12;
  const goTo = (i: number, animated = true) => {
    setCurrent(i);
    columnsList.current?.scrollToOffset({ offset: i * step, animated });
  };
  // Open on the first column with open work, not an empty Backlog.
  const firstBusy = data ? Math.max(0, data.project.columns.findIndex((s, i) => i < data.project.columns.length - 1 && (columns[s]?.length ?? 0) > 0)) : 0;
  useEffect(() => {
    if (!data || opened.current || view !== 'board') return;
    opened.current = true;
    const t = setTimeout(() => goTo(firstBusy, false), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, view]);

  if (error && !data) return <View style={{ padding: 16 }}><ErrorNote error={error} /></View>;
  if (!data) return <Loading />;
  const { project } = data;

  async function move(item: Item, status: string, where: 'top' | 'bottom') {
    if (!data) return;
    const col = (columns[status] ?? []).filter((i) => i.id !== item.id);
    const position = !col.length ? 1 : where === 'top' ? Math.min(...col.map((i) => i.position)) - 1 : Math.max(...col.map((i) => i.position)) + 1;
    if (item.status === status && item.position === position) return;
    setBusy(true);
    setData({ ...data, items: data.items.map((i) => (i.id === item.id ? { ...i, status, position } : i)).sort((a, b) => a.position - b.position) });
    try {
      await api('PATCH', `/api/items/${item.ref}`, { status, position });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setOpError(null);
    } catch (e) {
      setOpError((e as Error).message);
    }
    setBusy(false);
    reload();
  }

  async function moveSheet(item: Item) {
    const others = project.columns.filter((s) => s !== item.status);
    const v = await sheet.open({
      title: `Move ${shortRef(item.ref)}`,
      message: item.title,
      options: [
        ...others.map((s, n) => ({ value: `col:${s}`, label: s, hint: n === others.length - 1 && s === project.columns.at(-1) ? 'Done' : undefined, group: 'Move to' })),
        { value: 'top', label: 'Top of this column', group: `In ${item.status}` },
        { value: 'bottom', label: 'Bottom of this column', group: `In ${item.status}` },
      ],
    });
    if (!v) return;
    if (v.startsWith('col:')) move(item, v.slice(4), 'bottom');
    else move(item, item.status, v as 'top' | 'bottom');
  }

  async function menu() {
    const v = await sheet.open({
      title: project.name,
      options: [
        { value: 'view', label: view === 'board' ? 'Show as list' : 'Show as board' },
        ...(view === 'list' ? [{ value: 'done', label: showDone ? 'Hide done items' : 'Show done items' }] : []),
        { value: 'timeline', label: 'Timeline' },
        { value: 'web', label: 'Open on the web', hint: 'Settings, values, schedules' },
      ],
    });
    if (v === 'view') setView(view === 'board' ? 'list' : 'board');
    if (v === 'done') setShowDone(!showDone);
    if (v === 'timeline') router.push(`/board/${org}/${key}/timeline`);
    if (v === 'web') WebBrowser.openBrowserAsync(`${serverUrl()}/app/${org}/${key}`);
  }

  const header = (
    <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10, gap: 10 }}>
      <Segmented<Filter> value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'issue', label: 'Issues' }, { value: 'task', label: 'Tasks' }]} />
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <AssigneeChip value={assignee} onChange={setAssignee} members={members} sheet={sheet} />
      </View>
      <ErrorNote error={opError} />
    </View>
  );

  const chips = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 6, paddingBottom: 12, alignItems: 'flex-start' }}>
      {project.columns.map((s, i) => {
        const on = i === current;
        return (
          <Pressable
            key={s}
            onPress={() => goTo(i)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: on ? c.text : c.surface2 }}
          >
            <Text style={{ color: on ? c.bg : c.text, fontSize: 13, fontWeight: '600' }}>{s}</Text>
            <Text style={{ color: on ? c.bg : c.muted, fontSize: 13, opacity: on ? 0.75 : 1 }}>{columns[s]?.length ?? 0}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen
        options={{
          title: project.name,
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: 18 }}>
              <Pressable onPress={() => router.push({ pathname: '/new-item', params: { project: `${org}/${key}` } })} hitSlop={10} accessibilityLabel="New issue">
                <Text style={{ color: c.accent, fontSize: 26, lineHeight: 28 }}>+</Text>
              </Pressable>
              <Pressable onPress={menu} hitSlop={10} accessibilityLabel="More">
                <Text style={{ color: c.accent, fontSize: 22, lineHeight: 28 }}>•••</Text>
              </Pressable>
            </View>
          ),
        }}
      />
      {sheet.element}
      {view === 'list' ? (
        <SectionList
          contentInsetAdjustmentBehavior="automatic"
          ListHeaderComponent={header}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
          sections={project.columns
            .filter((s) => showDone || s !== project.columns.at(-1))
            .map((s) => ({ title: s, data: columns[s] ?? [] }))
            .filter((s) => s.data.length)}
          keyExtractor={(i) => i.id}
          stickySectionHeadersEnabled
          renderSectionHeader={({ section }) => (
            <View style={{ backgroundColor: c.bg, paddingHorizontal: 16, paddingVertical: 6, flexDirection: 'row', gap: 8 }}>
              <Text style={{ color: c.text, fontWeight: '700' }}>{section.title}</Text>
              <Text style={{ color: c.muted }}>{section.data.length}</Text>
            </View>
          )}
          renderItem={({ item }) => (
            <ItemRow
              item={item}
              showAssignee
              actions={[
                { name: 'move', label: 'Move', tone: 'accent', onPress: () => moveSheet(item) },
                ...(item.done ? [] : [{ name: 'done', label: 'Done', tone: 'ok' as const, onPress: () => move(item, project.columns.at(-1)!, 'bottom') }]),
              ]}
            />
          )}
          ListEmptyComponent={<Empty title="Nothing here">No open items match these filters.</Empty>}
        />
      ) : (
        <ScrollView
          ref={outer}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingBottom: keyboardRoom }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          scrollEventThrottle={100}
          onScroll={(e) => (outerY.current = e.nativeEvent.contentOffset.y)}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        >
          {header}
          {chips}
          <FlatList
            ref={columnsList}
            horizontal
            keyboardShouldPersistTaps="handled" // else the first tap on "Add issue" only closes the keyboard
            onMomentumScrollEnd={(e) => {
              const i = Math.max(0, Math.min(project.columns.length - 1, Math.round(e.nativeEvent.contentOffset.x / step)));
              // Paging sideways from far down a long column would land mid-way down (or past) the next one: start it at the top.
              if (i !== current && outerY.current > 200) outer.current?.scrollTo({ y: 0, animated: true });
              setCurrent(i);
            }}
            data={project.columns}
            keyExtractor={(s) => s}
            showsHorizontalScrollIndicator={false}
            snapToInterval={step}
            decelerationRate="fast"
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingBottom: 40 }}
            renderItem={({ item: status, index }) => {
              const last = index === project.columns.length - 1;
              const everything = columns[status] ?? [];
              const cards = last ? everything.slice(0, doneShown) : everything;
              const more = everything.length - cards.length;
              return (
                <View style={[styles.column, { width: colWidth, backgroundColor: c.column, borderColor: c.border }]}>
                  <View style={styles.colHead}>
                    <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{status}</Text>
                    <Text style={{ color: c.muted }}>{everything.length}</Text>
                    {last && <Text style={{ color: c.ok, fontWeight: '700' }}>✓</Text>}
                  </View>
                  <View style={{ gap: 8 }}>
                    {cards.map((i) => <BoardCard key={i.id} item={i} onLongPress={() => moveSheet(i)} />)}
                  </View>
                  {last && more > 0 && (
                    <Pressable onPress={() => setDoneShown(doneShown + DONE_PAGE)} style={styles.more}>
                      <Text style={{ color: c.accent }}>Show {Math.min(more, DONE_PAGE)} more <Text style={{ color: c.muted }}>({more} older)</Text></Text>
                    </Pressable>
                  )}
                  {!last && <QuickAdd org={org} projectKey={key} status={status} onOpen={() => goTo(index)} onAdded={reload} />}
                </View>
              );
            }}
          />
        </ScrollView>
      )}
    </View>
  );
}

function QuickAdd({ org, projectKey, status, onOpen, onAdded }: { org: string; projectKey: string; status: string; onOpen: () => void; onAdded: () => void }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!open) {
    return (
      <Pressable onPress={() => { setOpen(true); onOpen(); }} style={styles.more} accessibilityRole="button" accessibilityLabel={`Add issue to ${status}`}>
        <Text style={{ color: c.muted, fontSize: 15 }}>+ Add issue</Text>
      </Pressable>
    );
  }
  const close = () => {
    setTitle('');
    setError(null);
    setOpen(false);
  };
  const submit = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      await api('POST', `/api/projects/${org}/${projectKey}/items`, { type: 'issue', title: title.trim(), status });
      setTitle('');
      setError(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onAdded(); // the field stays open for the next one
    } catch (e) {
      setError((e as Error).message);
    }
    setSaving(false);
  };
  return (
    <View style={{ gap: 6, marginTop: 8 }}>
      <TextInput
        autoFocus
        multiline
        submitBehavior="submit"
        returnKeyType="done"
        placeholder="What’s needed?"
        placeholderTextColor={c.muted}
        value={title}
        onChangeText={setTitle}
        onSubmitEditing={submit}
        onBlur={() => !title.trim() && setOpen(false)}
        style={{ backgroundColor: c.surface, borderRadius: radius, borderWidth: 1, borderColor: c.brand, padding: 10, fontSize: 15, color: c.text, minHeight: 60 }}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title="Add issue" kind="primary" small onPress={submit} disabled={!title.trim()} busy={saving} style={{ flex: 1 }} />
        <Button title="Cancel" kind="ghost" small onPress={close} />
      </View>
      <ErrorNote error={error} />
    </View>
  );
}

const styles = StyleSheet.create({
  column: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 10, alignSelf: 'flex-start' },
  colHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingBottom: 10 },
  more: { paddingVertical: 10, paddingHorizontal: 4, marginTop: 4 },
});
