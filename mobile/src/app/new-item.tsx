import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { memberOptions } from '@/components/ItemRow';
import { mentionable, useMentions } from '@/components/Mentions';
import { priorityFrom, priorityOptions, priorityValue, useDueSheet } from '@/components/Planning';
import { useOptionSheet } from '@/components/OptionSheet';
import { Avatar, Card, ErrorNote, FieldRow, HeaderCancel } from '@/components/ui';
import { api, itemHref } from '@/lib/api';
import { shortRef } from '@/lib/format';
import { useFetch } from '@/lib/hooks';
import { lastProject, rememberProject, setDraft, useDraft, useStarred } from '@/lib/local';
import { useKeyboardRoom } from '@/lib/keyboard';
import { dueLabel, PRIORITY_LABEL, type Priority } from '@/lib/planning';
import { useSession } from '@/lib/session';
import { useColors, radius } from '@/lib/theme';
import type { Item, Member, Project } from '@/lib/types';

/**
 * Create an issue or a task.
 * - project: "org/KEY" (omit to choose, starting with the last one used; a triggered issue can go in any project)
 * - parent: an issue's ref, which makes this a task under it
 * - triggeredBy: the item that caused this issue (a permanent link)
 * - status: the column to add it to
 */
/** Where the server puts a new item when no column is picked: the first one that isn't Backlog. */
const startColumn = (columns: string[]) => (columns[0].toLowerCase() === 'backlog' && columns.length > 2 ? columns[1] : columns[0]);

export default function NewItem() {
  const scroll = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  const keyboardRoom = useKeyboardRoom(scroll, scrollY);
  const params = useLocalSearchParams<{ project?: string; parent?: string; triggeredBy?: string; status?: string }>();
  const c = useColors();
  const sheet = useOptionSheet();
  const dueSheet = useDueSheet();
  const { me } = useSession();
  const isTask = !!params.parent;
  // A triggered issue starts in the trigger's project (it can go anywhere).
  const [chosen, setProjectRef] = useState(params.project ?? (params.triggeredBy ? params.triggeredBy.replace(/-\d+$/, '') : lastProject() ?? ''));
  const loaded = useFetch<Project[]>('/api/projects').data;
  const projects = loaded ?? [];
  // The last project used may be gone, or no longer yours.
  const projectRef = !loaded || projects.some((p) => p.ref === chosen) ? chosen : '';
  const starred = useStarred();
  const [org, key] = projectRef ? projectRef.split('/') : [null, null];
  const project = projects.find((p) => p.ref === projectRef);
  const orgData = useFetch<{ members: Member[]; skills?: string[] }>(org ? `/api/orgs/${org}` : null).data;
  const members = orgData?.members ?? [];

  // Kept while you type, per place you add from, so an interrupted issue is still here when you come back.
  const draftKey = `new:${params.parent ?? params.triggeredBy ?? params.project ?? ''}`;
  const [title, setTitle] = useDraft(`${draftKey}:title`);
  const [body, setBody] = useDraft(`${draftKey}:body`);
  const dropDraft = () => {
    setDraft(`${draftKey}:title`, '');
    setDraft(`${draftKey}:body`, '');
  };
  const [priority, setPriority] = useState<Priority | null>(null);
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [skill, setSkill] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(params.status ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mentions = useMentions(body, setBody, mentionable(members, me?.id, assignee));
  const what = isTask ? 'task' : 'issue';
  const heading = isTask ? `New task in ${shortRef(params.parent!)}` : params.triggeredBy ? `Triggered by ${shortRef(params.triggeredBy)}` : 'New issue';
  const assigneeMember = members.find((m) => m.id === assignee);

  const dirty = !!(title.trim() || body.trim());
  const cancel = () => {
    if (!dirty) return router.back();
    Alert.alert(`Keep this ${what} as a draft?`, 'A draft stays on this phone.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { dropDraft(); router.back(); } },
      { text: 'Keep draft', onPress: () => router.back() },
    ]);
  };

  const create = async () => {
    if (!title.trim() || !org || !key) return;
    setBusy(true);
    try {
      const created = await api<Item>('POST', `/api/projects/${org}/${key}/items`, {
        type: what,
        title: title.trim(),
        body: body.trim() || undefined,
        parent: params.parent,
        triggeredBy: params.triggeredBy,
        assignee,
        skill,
        priority,
        dueOn,
        status: status ?? undefined,
      });
      dropDraft();
      if (!isTask) rememberProject(projectRef);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // Added from a board or an issue, it shows up right there. From anywhere else, open it.
      if (!params.project) router.replace(itemHref(created.ref));
      else router.back();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: heading,
          gestureEnabled: !dirty, // no swipe-away while there's something typed
          headerLeft: () => <HeaderCancel onPress={cancel} />,
          headerRight: () => (
            <Pressable onPress={create} disabled={!title.trim() || !projectRef || busy} hitSlop={10} accessibilityRole="button" accessibilityState={{ disabled: !title.trim() || !projectRef || busy }}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700', opacity: !title.trim() || !projectRef || busy ? 0.4 : 1 }}>Create</Text>
            </Pressable>
          ),
        }}
      />
      {sheet.element}
      {dueSheet.element}
      <ScrollView ref={scroll} scrollEventThrottle={100} onScroll={(e) => (scrollY.current = e.nativeEvent.contentOffset.y)} contentContainerStyle={{ padding: 16, paddingBottom: 16 + keyboardRoom, gap: 14 }} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
        <TextInput
          autoFocus
          multiline
          submitBehavior="blurAndSubmit"
          value={title}
          onChangeText={setTitle}
          placeholder={isTask ? 'What needs doing?' : 'What’s needed?'}
          placeholderTextColor={c.muted}
          style={[styles.input, { fontSize: 20, fontWeight: title ? '600' : '400', color: c.text, backgroundColor: c.surface, borderColor: c.border }]}
        />
        <TextInput
          multiline
          value={body}
          onChangeText={setBody}
          {...mentions.inputProps}
          placeholder="Details (optional, Markdown)"
          placeholderTextColor={c.muted}
          style={[styles.input, { minHeight: 120, fontSize: 16, color: c.text, backgroundColor: c.surface, borderColor: c.border, textAlignVertical: 'top' }]}
        />
        {mentions.bar}
        <Card>
          {!params.project && (
            <FieldRow
              label="Project"
              value={project ? `${project.ref} · ${project.name}` : <Text style={{ color: c.danger, fontSize: 15 }}>Required: choose…</Text>}
              onPress={async () => {
                const v = await sheet.open({
                  title: 'In project',
                  selected: projectRef,
                  search: projects.length > 8,
                  options: [...projects.filter((p) => starred.includes(p.ref!)), ...projects.filter((p) => !starred.includes(p.ref!))].map((p) => ({
                    value: p.ref!, label: p.name, hint: p.ref, group: starred.includes(p.ref!) ? 'Starred' : p.orgSlug,
                  })),
                });
                if (v && v !== projectRef) {
                  setProjectRef(v);
                  setAssignee(null);
                  setStatus(null);
                }
              }}
            />
          )}
          {!isTask && project && (
            <FieldRow
              label="Column"
              value={status ?? startColumn(project.columns)}
              onPress={async () => {
                const v = await sheet.open({ title: 'Column', selected: status ?? startColumn(project.columns), options: project.columns.slice(0, -1).map((s) => ({ value: s, label: s })) });
                if (v) setStatus(v);
              }}
            />
          )}
          <FieldRow
            label="Priority"
            value={priority ? PRIORITY_LABEL[priority] : 'None'}
            onPress={async () => {
              const v = await sheet.open({ title: 'Priority', selected: priorityValue(priority), options: priorityOptions });
              if (v) setPriority(priorityFrom(v));
            }}
          />
          <FieldRow
            label="Due"
            value={dueOn ? dueLabel(dueOn) : 'None'}
            onPress={async () => {
              const v = await dueSheet.open(dueOn);
              if (v !== undefined) setDueOn(v);
            }}
          />
          <FieldRow
            label="Needs skill"
            value={skill ?? 'None'}
            onPress={async () => {
              const v = await sheet.open({
                title: 'Needs skill',
                message: 'With no assignee, it goes to the least busy member with this skill.',
                selected: skill ?? '__none',
                custom: { placeholder: 'Type a skill, e.g. backend' },
                options: [{ value: '__none', label: 'None' }, ...(orgData?.skills ?? []).map((s) => ({ value: s, label: s }))],
              });
              if (v !== undefined) setSkill(v === '__none' ? null : v);
            }}
          />
          <FieldRow
            label="Assign to"
            last
            onPress={
              org
                ? async () => {
                    const v = await sheet.open({
                      title: 'Assign to',
                      selected: assignee ?? '__none',
                      search: members.length > 8,
                      options: memberOptions(members, [{ value: '__none', label: skill ? 'By skill' : 'Unassigned' }]),
                    });
                    if (v !== undefined) setAssignee(v === '__none' ? null : v);
                  }
                : undefined
            }
            value={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {assigneeMember && <Avatar name={assigneeMember.name} kind={assigneeMember.kind} size={22} />}
                <Text style={{ color: assigneeMember ? c.text : c.muted, fontSize: 15 }}>{assigneeMember?.name ?? (!org ? 'Choose a project first' : skill ? 'By skill' : 'Unassigned')}</Text>
              </View>
            }
          />
        </Card>
        {params.triggeredBy && <Text style={{ color: c.muted, fontSize: 13 }}>The “triggered” link is permanent, so the chain stays traceable.</Text>}
        <ErrorNote error={error} />
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  input: { borderRadius: radius, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
});
