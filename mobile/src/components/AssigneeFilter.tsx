import { Pressable, Text } from 'react-native';
import { useColors } from '@/lib/theme';
import type { Member } from '@/lib/types';
import { memberOptions } from './ItemRow';
import type { useOptionSheet } from './OptionSheet';

/** Who work is assigned to: me, all agents, all people, nobody, everyone, or one member (by id). */
export type Assignee = 'all' | 'me' | 'agents' | 'humans' | 'unassigned' | string;

const FIXED: Record<string, string> = { all: 'Anyone', me: 'Me', unassigned: 'Unassigned', agents: 'All agents', humans: 'All people' };

export function matchAssignee(i: { assigneeId: string | null; assigneeKind: string | null }, f: Assignee, meId: string) {
  switch (f) {
    case 'all': return true;
    case 'me': return i.assigneeId === meId;
    case 'agents': return i.assigneeKind === 'agent';
    case 'humans': return i.assigneeKind === 'human';
    case 'unassigned': return !i.assigneeId;
    default: return i.assigneeId === f;
  }
}

export const assigneeLabel = (v: Assignee, members: Member[]) => FIXED[v] ?? members.find((m) => m.id === v)?.name ?? 'Someone';

/** A chip that opens the assignee sheet. */
export function AssigneeChip({ value, onChange, members, sheet, prefix = 'Assigned to' }: {
  value: Assignee; onChange: (v: Assignee) => void; members: Member[]; sheet: ReturnType<typeof useOptionSheet>; prefix?: string;
}) {
  const c = useColors();
  const active = value !== 'all';
  return (
    <Pressable
      onPress={async () => {
        const v = await sheet.open({
          title: prefix,
          selected: value,
          search: members.length > 8,
          options: memberOptions(members, Object.entries(FIXED).map(([v, label]) => ({ value: v, label }))),
        });
        if (v) onChange(v);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${prefix} ${assigneeLabel(value, members)}`}
      hitSlop={{ top: 6, bottom: 6 }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, minHeight: 34, borderRadius: 999, backgroundColor: active ? c.accentSoft : c.surface2 }}
    >
      <Text style={{ color: c.muted, fontSize: 13 }}>{prefix}</Text>
      <Text style={{ color: active ? c.accent : c.text, fontSize: 13, fontWeight: '600' }}>{assigneeLabel(value, members)}</Text>
      <Text style={{ color: c.muted, fontSize: 11 }}>▾</Text>
    </Pressable>
  );
}
