import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { itemHref } from '@/lib/api';
import { itemLabel, shortRef } from '@/lib/format';
import { useColors } from '@/lib/theme';
import type { Item, Member } from '@/lib/types';
import type { Option } from './OptionSheet';
import { PlanningPills } from './Planning';
import { SwipeRow, swipeA11y, type SwipeAction } from './SwipeRow';
import { Avatar, Pill, TypeDot } from './ui';

/** The rest is optional: the recently opened list only knows these. */
type RowItem = Pick<Item, 'ref' | 'type' | 'title'> & Partial<Item>;

/** One item in a list (work, search, a board's list view). Swipe it left for its actions. */
export function ItemRow({ item, showAssignee, showOrg, actions = [] }: { item: RowItem; showAssignee?: boolean; showOrg?: boolean; actions?: SwipeAction[] }) {
  const c = useColors();
  return (
    <SwipeRow actions={actions}>
      <Pressable
        {...swipeA11y(actions)}
        onPress={() => router.push(itemHref(item.ref))}
        accessibilityRole="button"
        accessibilityLabel={itemLabel(item)}
        style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.surface2 : c.surface, borderBottomColor: c.border }]}
      >
        <View style={{ paddingTop: 6 }}><TypeDot type={item.type} /></View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: c.text, fontSize: 16, textDecorationLine: item.done ? 'line-through' : 'none', opacity: item.done ? 0.6 : 1 }} numberOfLines={2}>
            {item.title}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ color: c.muted, fontSize: 13, fontVariant: ['tabular-nums'] }}>{showOrg ? item.ref : shortRef(item.ref)}</Text>
            {item.status && <Text style={{ color: c.muted, fontSize: 13 }}>· {item.status}</Text>}
            <PlanningPills item={{ priority: item.priority, dueOn: item.dueOn, done: !!item.done }} />
            {item.working && <Pill tone="agent">working</Pill>}
            {!item.working && !!item.blockedBy?.length && !item.done && <Pill>⏸ blocked</Pill>}
          </View>
        </View>
        {showAssignee && (
          <View style={{ alignItems: 'center', gap: 2, maxWidth: 80 }}>
            <Avatar name={item.assigneeName} kind={item.assigneeKind} size={24} />
            {item.assigneeName && <Text style={{ color: c.muted, fontSize: 11 }} numberOfLines={1}>{item.assigneeName}</Text>}
          </View>
        )}
      </Pressable>
    </SwipeRow>
  );
}

/** Members as picker options: people first, then agents, with their skills as hints. */
export function memberOptions(members: Member[], extra: Option[] = []): Option[] {
  const opt = (m: Member, group: string): Option => ({
    value: m.id,
    label: m.name,
    hint: m.skills?.length ? m.skills.join(', ') : undefined,
    group,
    icon: <Avatar name={m.name} kind={m.kind} size={26} />,
  });
  return [
    ...extra,
    ...members.filter((m) => m.kind === 'human').map((m) => opt(m, 'People')),
    ...members.filter((m) => m.kind === 'agent').map((m) => opt(m, 'Agents')),
  ];
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start' },
});
