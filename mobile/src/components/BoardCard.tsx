import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { itemHref } from '@/lib/api';
import { itemLabel, shortRef } from '@/lib/format';
import { radius, useColors } from '@/lib/theme';
import type { Item } from '@/lib/types';
import { PlanningPills } from './Planning';
import { Avatar, Pill, TypeDot } from './ui';

export function startsLabel(at: string) {
  const s = Math.round((new Date(at).getTime() - Date.now()) / 1000);
  if (s <= 0) return 'queued';
  return `starts in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function BoardCard({ item, onLongPress }: { item: Item; onLongPress: () => void }) {
  const c = useColors();
  const pills = (!!item.priority && !item.done) || !!item.dueOn || !!item.tasksTotal || !!item.linkCount || item.working || (item.startsAt && !item.done) || (item.skill && !item.assigneeName && !item.done) || (!!item.blockedBy?.length && !item.done);
  return (
    <Pressable
      onPress={() => router.push(itemHref(item.ref))}
      onLongPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onLongPress();
      }}
      delayLongPress={300}
      accessibilityRole="button"
      accessibilityLabel={itemLabel(item)}
      accessibilityHint="Opens the item. Long press to move it."
      accessibilityActions={[{ name: 'activate' }, { name: 'longpress', label: 'Move' }]}
      onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'longpress' ? onLongPress() : router.push(itemHref(item.ref)))}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: c.surface, borderColor: c.border, opacity: item.done ? 0.7 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
      ]}
    >
      <View style={styles.top}>
        <TypeDot type={item.type} />
        <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{shortRef(item.ref)}</Text>
        {item.parentRef && <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>↳ {shortRef(item.parentRef)}</Text>}
        <View style={{ flex: 1 }} />
        {item.assigneeName && (
          <>
            <Text style={{ color: c.muted, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>{item.assigneeName}</Text>
            <Avatar name={item.assigneeName} kind={item.assigneeKind} size={22} />
          </>
        )}
      </View>
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 20 }} numberOfLines={4}>{item.title}</Text>
      {pills && <View style={styles.meta}>
        <PlanningPills item={item} />
        {!!item.tasksTotal && <Pill tone={item.tasksDone === item.tasksTotal ? 'ok' : undefined}>{item.tasksDone}/{item.tasksTotal} tasks</Pill>}
        {!!item.linkCount && <Pill>{item.linkCount} {item.linkCount === 1 ? 'link' : 'links'}</Pill>}
        {item.working && <Pill tone="agent">● working</Pill>}
        {!item.working && item.startsAt && !item.blockedBy?.length && !item.done && <Pill tone="agent">{startsLabel(item.startsAt)}</Pill>}
        {item.skill && !item.assigneeName && !item.done && <Pill tone="warn">needs {item.skill}</Pill>}
        {!item.working && !!item.blockedBy?.length && !item.done && <Pill tone="danger">blocked</Pill>}
      </View>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 8, shadowColor: '#231b0e', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
});
