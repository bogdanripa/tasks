import { router, Stack } from 'expo-router';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { Button, Empty, ErrorNote, Loading } from '@/components/ui';
import { boardHref } from '@/lib/api';
import { useFetch } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';
import type { Project } from '@/lib/types';

export default function Projects() {
  const c = useColors();
  const { me } = useSession();
  const { data, error, refresh, refreshing } = useFetch<Project[]>('/api/projects');

  const sections = (me?.orgs ?? [])
    .map((o) => ({ title: o.name, slug: o.slug, role: o.role, data: (data ?? []).filter((p) => p.orgSlug === o.slug) }))
    .filter((s) => s.data.length || !data);

  const canCreate = !me?.orgs.length || me.orgs.some((o) => o.role !== 'member');

  if (!data && !error) return <Loading />;
  return (
    <>
    <Stack.Screen
      options={{
        headerRight: canCreate ? () => (
          <Pressable onPress={() => router.push('/new-project')} hitSlop={10} accessibilityRole="button" accessibilityLabel="New project">
            <Text style={{ color: c.accent, fontSize: 28, lineHeight: 32, paddingHorizontal: 8 }}>+</Text>
          </Pressable>
        ) : undefined,
      }}
    />
    <SectionList
      contentInsetAdjustmentBehavior="automatic"
      sections={sections}
      keyExtractor={(p) => p.ref ?? p.key}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={<View style={{ paddingHorizontal: 16 }}><ErrorNote error={error} /></View>}
      ListEmptyComponent={
        <View style={{ paddingHorizontal: 16 }}>
          <Empty title="No projects yet">
            {canCreate ? `Create your first project, or ask a teammate to invite ${me?.email ?? 'your email'}.` : 'An admin of your organization can create one, and it shows up here.'}
          </Empty>
          {canCreate && <Button title="Create a project" kind="primary" onPress={() => router.push('/new-project')} />}
        </View>
      }
      renderSectionHeader={({ section }) => (
        <View style={{ paddingHorizontal: 20, paddingTop: 22, paddingBottom: 6, flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: c.muted, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>{section.title}</Text>
          <Text style={{ color: c.muted, fontSize: 12 }}>{section.slug} · {section.role}</Text>
        </View>
      )}
      renderItem={({ item: p, index, section }) => (
        <Pressable
          onPress={() => router.push(boardHref(p.orgSlug!, p.key))}
          style={({ pressed }) => [
            styles.row,
            {
              backgroundColor: pressed ? c.surface2 : c.surface, borderColor: c.border,
              borderTopLeftRadius: index === 0 ? 12 : 0, borderTopRightRadius: index === 0 ? 12 : 0,
              borderBottomLeftRadius: index === section.data.length - 1 ? 12 : 0, borderBottomRightRadius: index === section.data.length - 1 ? 12 : 0,
              borderBottomWidth: index === section.data.length - 1 ? StyleSheet.hairlineWidth : 0,
            },
          ]}
        >
          <View style={[styles.key, { backgroundColor: c.accentSoft }]}>
            <Text style={{ color: c.accent, fontWeight: '800', fontSize: 12 }}>{p.key}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{p.name}</Text>
            {!!p.description && <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={2}>{p.description}</Text>}
            <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>{p.columns.join(' → ')}</Text>
          </View>
          <Text style={{ color: c.muted, fontSize: 18 }}>›</Text>
        </Pressable>
      )}
    />
    </>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderTopWidth: StyleSheet.hairlineWidth, borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth },
  key: { minWidth: 44, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
});
