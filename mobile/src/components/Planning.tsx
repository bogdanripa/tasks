import { useCallback, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayFromNow, dueLabel, dueTone, formatDay, fromDay, PRIORITIES, PRIORITY_LABEL, toDay, type Priority } from '@/lib/planning';
import { useColors } from '@/lib/theme';
import type { Item } from '@/lib/types';
import type { Option } from './OptionSheet';
import { Button, Pill } from './ui';

/** Priority and due date, on cards and rows. A done item keeps its date, without the alarm. */
export function PlanningPills({ item }: { item: Pick<Item, 'priority' | 'dueOn' | 'done'> }) {
  return (
    <>
      {item.priority && !item.done && (
        <Pill tone={item.priority === 'urgent' ? 'danger' : item.priority === 'high' ? 'warn' : undefined}>{PRIORITY_LABEL[item.priority]}</Pill>
      )}
      {item.dueOn && <Pill tone={dueTone(item.dueOn, item.done)}>{item.done ? formatDay(item.dueOn) : `Due ${dueLabel(item.dueOn)}`}</Pill>}
    </>
  );
}

const NONE = '__none';
export const priorityOptions: Option[] = [{ value: NONE, label: 'None' }, ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))];
export const priorityValue = (p?: Priority | null) => p ?? NONE;
export const priorityFrom = (v: string) => (v === NONE ? null : (v as Priority));

/** The weeks of a month as rows of days (null outside it), starting on Monday. */
function weeks(year: number, month: number) {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => toDay(new Date(year, month, i + 1)))];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** Pick a day. `open()` resolves with it, null for no due date, or undefined if the sheet was dismissed. */
export function useDueSheet() {
  const [current, setCurrent] = useState<{ value: string | null } | null>(null);
  const [month, setMonth] = useState(() => new Date());
  const resolver = useRef<((v: string | null | undefined) => void) | null>(null);
  const c = useColors();
  const insets = useSafeAreaInsets();

  const open = useCallback((value: string | null) => {
    setMonth(value ? fromDay(value) : new Date());
    setCurrent({ value });
    return new Promise<string | null | undefined>((resolve) => {
      resolver.current = resolve;
    });
  }, []);
  const finish = (v: string | null | undefined) => {
    resolver.current?.(v);
    resolver.current = null;
    setCurrent(null);
  };

  const [y, m] = [month.getFullYear(), month.getMonth()];
  const today = dayFromNow(0);
  const rows = weeks(y, m);
  const arrow = (label: string, sign: string, by: number) => (
    <Pressable onPress={() => setMonth(new Date(y, m + by, 1))} hitSlop={12} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={{ color: c.accent, fontSize: 26, lineHeight: 30, paddingHorizontal: 10 }}>{sign}</Text>
    </Pressable>
  );

  const element = (
    <Modal visible={!!current} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => finish(undefined)}>
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: Platform.OS === 'android' ? insets.top : 0 }}>
        <View style={[styles.head, { borderBottomColor: c.border }]}>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '600', flex: 1 }}>Due date</Text>
          <Pressable onPress={() => finish(undefined)} hitSlop={12} accessibilityRole="button">
            <Text style={{ color: c.accent, fontSize: 17 }}>Cancel</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 20, gap: 16 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button small title="Today" onPress={() => finish(today)} />
            <Button small title="Tomorrow" onPress={() => finish(dayFromNow(1))} />
            <Button small title="In a week" onPress={() => finish(dayFromNow(7))} />
            {!!current?.value && <Button small title="No due date" kind="danger" onPress={() => finish(null)} />}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {arrow('Previous month', '‹', -1)}
            <Text style={{ flex: 1, textAlign: 'center', color: c.text, fontSize: 17, fontWeight: '600' }}>
              {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </Text>
            {arrow('Next month', '›', 1)}
          </View>
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row' }}>
              {/* January 1, 2024 was a Monday. */}
              {Array.from({ length: 7 }, (_, i) => (
                <Text key={i} style={{ flex: 1, textAlign: 'center', color: c.muted, fontSize: 12, fontWeight: '600' }}>
                  {new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'short' })}
                </Text>
              ))}
            </View>
            {rows.map((week, w) => (
              <View key={w} style={{ flexDirection: 'row' }}>
                {week.map((day, i) => {
                  if (!day) return <View key={i} style={styles.day} />;
                  const on = day === current?.value;
                  return (
                    <Pressable
                      key={i}
                      onPress={() => finish(day)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={fromDay(day).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
                      style={({ pressed }) => [styles.day, { backgroundColor: on ? c.brand : pressed ? c.surface2 : 'transparent' }]}
                    >
                      <Text style={{ fontSize: 17, fontWeight: on || day === today ? '700' : '400', color: on ? c.brandInk : day === today ? c.accent : day < today ? c.muted : c.text }}>
                        {fromDay(day).getDate()}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );

  return { open, element };
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  day: { flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
