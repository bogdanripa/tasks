import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { PushPrompt } from '@/components/PushPrompt';
import { ReplySheet, type ReplyTo } from '@/components/ReplySheet';
import { SwipeRow, swipeA11y, type SwipeAction } from '@/components/SwipeRow';
import { Avatar, Empty, ErrorNote, HeaderAdd, KindBadge, Loading, Segmented, TypeDot } from '@/components/ui';
import { api, itemHref } from '@/lib/api';
import { needsMe, plainText, REASONS, shortRef, timeAgo } from '@/lib/format';
import { useFetch } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';
import type { Notification } from '@/lib/types';

type Show = 'all' | 'needs-me' | 'unread';

export default function Inbox() {
  const c = useColors();
  const { refreshMe } = useSession();
  const { data, error, reload, refresh, refreshing, setData } = useFetch<Notification[]>('/api/inbox?limit=200', { poll: 30_000 });
  const [show, setShow] = useState<Show>('all');
  const [reply, setReply] = useState<(ReplyTo & { id: number; unread: boolean }) | null>(null);

  const read = async (ids: number[] | 'all') => {
    // Optimistic: dim them now, then sync.
    setData((d) => d?.map((n) => (ids === 'all' || ids.includes(Number(n.id)) ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)));
    try {
      await api('POST', '/api/inbox/read', { ids });
    } finally {
      reload();
      refreshMe();
    }
  };

  const actions = (n: Notification): SwipeAction[] => [
    ...(n.itemRef
      ? [{
          name: 'reply',
          label: 'Reply',
          tone: 'accent' as const,
          onPress: () => setReply({
            ref: n.itemRef!, title: n.itemTitle ?? '', from: n.actorName, id: Number(n.id), unread: !n.readAt,
            excerpt: n.eventType === 'comment.created' && n.eventData?.excerpt ? plainText(n.eventData.excerpt, 280) : undefined,
          }),
        }]
      : []),
    ...(n.readAt ? [] : [{ name: 'read', label: 'Read', onPress: () => read([Number(n.id)]) }]),
  ];

  const list = (data ?? []).filter((n) => show === 'all' || (show === 'needs-me' ? needsMe(n) : !n.readAt));
  const anyUnread = data?.some((n) => !n.readAt);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {anyUnread && (
                <Pressable onPress={() => read('all')} hitSlop={10} accessibilityRole="button">
                  <Text style={{ color: c.accent, fontSize: 16 }}>Read all</Text>
                </Pressable>
              )}
              <HeaderAdd label="New issue" onPress={() => router.push('/new-item')} />
            </View>
          ),
        }}
      />
      <ReplySheet
        to={reply}
        onClose={() => setReply(null)}
        onSent={() => {
          if (reply?.unread) read([reply.id]);
          setReply(null);
        }}
      />
      {!data && !error ? (
        <Loading />
      ) : (
        <FlatList
          contentInsetAdjustmentBehavior="automatic"
          data={list}
          keyExtractor={(n) => String(n.id)}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
          ListHeaderComponent={
            <View style={{ padding: 16, paddingBottom: 8, gap: 8 }}>
              <PushPrompt />
              <Segmented<Show>
                value={show}
                onChange={setShow}
                options={[{ value: 'all', label: 'Everything' }, { value: 'needs-me', label: 'Needs me' }, { value: 'unread', label: 'Unread' }]}
              />
              <ErrorNote error={error} />
            </View>
          }
          ListEmptyComponent={
            data?.length ? <Empty title="Nothing matches">Try another filter.</Empty> : <Empty title="All caught up">Assignments, comments and hand-offs show up here.</Empty>
          }
          renderItem={({ item: n }) => (
            <SwipeRow actions={actions(n)}>
              <Pressable
                {...swipeA11y(actions(n))}
                onPress={() => {
                  if (!n.readAt) read([Number(n.id)]);
                  if (n.itemRef) router.push(itemHref(n.itemRef));
                }}
                accessibilityRole="button"
                accessibilityLabel={`${n.readAt ? '' : 'Unread. '}${n.actorName} ${REASONS[n.reason] ?? n.reason}${n.itemRef ? ` on ${shortRef(n.itemRef)}, ${n.itemTitle}` : ''}, ${timeAgo(n.createdAt)}`}
                style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surface2 : n.readAt ? c.bg : c.surface }]}
              >
                <View style={{ width: 8, alignItems: 'center', paddingTop: 10 }}>
                  {!n.readAt && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.brand }} />}
                </View>
                <Avatar name={n.actorName} kind={n.actorKind} size={34} />
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={{ color: c.text, fontWeight: '600', fontSize: 15, flexShrink: 1 }} numberOfLines={1}>{n.actorName}</Text>
                    <KindBadge kind={n.actorKind} />
                    <View style={{ flex: 1 }} />
                    <Text style={{ color: c.muted, fontSize: 13 }}>{timeAgo(n.createdAt)}</Text>
                  </View>
                  {n.itemRef && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {n.itemType && <TypeDot type={n.itemType} size={7} />}
                      <Text style={{ color: c.muted, fontSize: 13, flex: 1 }} numberOfLines={1}>
                        <Text style={{ fontWeight: '600' }}>{shortRef(n.itemRef)}</Text> · {n.itemTitle}
                      </Text>
                    </View>
                  )}
                  <Text style={{ color: n.readAt ? c.muted : c.text, fontSize: 15 }} numberOfLines={2}>
                    {REASONS[n.reason] ?? n.reason}
                    {n.eventType === 'comment.created' && n.eventData?.excerpt ? `: ${plainText(n.eventData.excerpt)}` : ''}
                  </Text>
                </View>
              </Pressable>
            </SwipeRow>
          )}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, paddingRight: 16, paddingLeft: 8, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
});
