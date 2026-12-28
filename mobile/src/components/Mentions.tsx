import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, type TextInputProps } from 'react-native';
import { useColors } from '@/lib/theme';
import type { Kind, Member } from '@/lib/types';
import { Avatar } from './ui';

type Mentionable = { id: string; name: string; kind: Kind };

/** Agents work on what's assigned to them, so a mention only gets an answer from the one on the item. */
export const mentionable = (members: Member[], meId?: string, assigneeId?: string | null): Mentionable[] =>
  members.filter((m) => m.id !== meId && (m.kind === 'human' || m.id === assigneeId));

/** What the server takes as a mention: full names, and first names only one member has. */
export function mentionNames(members: { name: string }[]) {
  const full = members.map((m) => m.name.trim());
  const firsts = full.map((n) => n.split(/\s+/)[0]);
  return [...full, ...firsts.filter((f) => firsts.filter((x) => x.toLowerCase() === f.toLowerCase()).length === 1)];
}

/**
 * Suggest people while "@na" is being typed. Spread `inputProps` on the TextInput and put `bar` next to it.
 * The server finds the names in the text and notifies them.
 */
export function useMentions(text: string, setText: (t: string) => void, people: Mentionable[]) {
  const c = useColors();
  const [cursor, setCursor] = useState(text.length);
  const inputProps: Pick<TextInputProps, 'onSelectionChange'> = { onSelectionChange: (e) => setCursor(e.nativeEvent.selection.end) };

  // Names can hold spaces, so it may span a few words.
  const typed = /(?:^|[\s(*])@([^\n@]{0,40})$/.exec(text.slice(0, cursor))?.[1];
  const query = typed?.toLowerCase();
  const options =
    query === undefined
      ? []
      : people
          .filter((p) => {
            const name = p.name.toLowerCase();
            return name !== query.trim() && (name.startsWith(query) || name.split(/\s+/).some((w) => w.startsWith(query)));
          })
          .slice(0, 8);

  const pick = (p: Mentionable) => {
    const before = `${text.slice(0, cursor - typed!.length)}${p.name} `;
    setText(before + text.slice(cursor).replace(/^ /, ''));
    setCursor(before.length);
  };

  const bar = options.length > 0 && (
    <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
      {options.map((p) => (
        <Pressable
          key={p.id}
          onPress={() => pick(p)}
          accessibilityRole="button"
          accessibilityLabel={`Mention ${p.name}`}
          style={({ pressed }) => [styles.chip, { backgroundColor: pressed ? c.surface2 : c.surface, borderColor: c.border }]}
        >
          <Avatar name={p.name} kind={p.kind} size={22} />
          <Text style={{ color: c.text, fontSize: 15 }}>{p.name}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
  return { bar, inputProps };
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: StyleSheet.hairlineWidth, borderRadius: 999, paddingLeft: 6, paddingRight: 12, minHeight: 38 },
});
