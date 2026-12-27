import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useOptionSheet } from '@/components/OptionSheet';
import { Card, ErrorNote, FieldRow, Txt } from '@/components/ui';
import { api, boardHref } from '@/lib/api';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';
import type { Project } from '@/lib/types';

const NEW = '';
/** "Acme Robotics" → "acme-robotics"; the suffix keeps common names from colliding. */
const slugify = (name: string, suffix = '') =>
  (name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'team') + suffix;

/** Create a project, and the organization it belongs to when you don't have one yet. */
export default function NewProject() {
  const c = useColors();
  const { me, refreshMe } = useSession();
  const sheet = useOptionSheet();
  const mine = (me?.orgs ?? []).filter((o) => o.role !== 'member'); // members can't add projects
  const [org, setOrg] = useState(mine[0]?.slug ?? NEW);
  const [orgName, setOrgName] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const off = busy || !name.trim() || (org === NEW && !orgName.trim());

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      let slug = org;
      if (org === NEW) {
        const body = { name: orgName.trim(), starterAgents: false };
        const made = await api<{ slug: string }>('POST', '/api/orgs', { ...body, slug: slugify(orgName) }).catch((e: Error) => {
          if (!/taken/.test(e.message)) throw e;
          return api<{ slug: string }>('POST', '/api/orgs', { ...body, slug: slugify(orgName, `-${Math.random().toString(36).slice(2, 7)}`) });
        });
        slug = made.slug;
        setOrg(slug); // if the project fails, trying again doesn't create a second organization
        await refreshMe();
      }
      const p = await api<Project>('POST', `/api/orgs/${slug}/projects`, { name: name.trim() });
      router.replace(boardHref(slug, p.key));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const input = [styles.input, { color: c.text, backgroundColor: c.surface, borderColor: c.border }];
  return (
    <>
      <Stack.Screen
        options={{
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button">
              <Text style={{ color: c.accent, fontSize: 17 }}>Cancel</Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable onPress={create} disabled={off} hitSlop={10} accessibilityRole="button" accessibilityState={{ disabled: off }}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700', opacity: off ? 0.4 : 1 }}>Create</Text>
            </Pressable>
          ),
        }}
      />
      {sheet.element}
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {mine.length > 0 && (
          <Card>
            <FieldRow
              last
              label="Organization"
              value={mine.find((o) => o.slug === org)?.name ?? 'New organization'}
              onPress={async () => {
                const v = await sheet.open({
                  title: 'Organization',
                  selected: org,
                  options: [...mine.map((o) => ({ value: o.slug, label: o.name, hint: o.slug })), { value: NEW, label: 'New organization…' }],
                });
                if (v !== undefined) setOrg(v);
              }}
            />
          </Card>
        )}
        {org === NEW && (
          <TextInput autoFocus value={orgName} onChangeText={setOrgName} maxLength={80} placeholder="Organization name, e.g. your team" placeholderTextColor={c.muted} style={input} />
        )}
        <TextInput autoFocus={org !== NEW} value={name} onChangeText={setName} maxLength={80} placeholder="Project name" placeholderTextColor={c.muted} style={input} />
        <ErrorNote error={error} />
        <Txt small muted>The board starts with Backlog, Todo, In progress, Review and Done. You can change the columns, invite people and add agents on the web.</Txt>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17 },
});
