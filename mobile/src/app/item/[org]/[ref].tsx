import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EventRow } from '@/components/EventRow';
import { memberOptions } from '@/components/ItemRow';
import { Markdown } from '@/components/Markdown';
import { mentionable, mentionNames, useMentions } from '@/components/Mentions';
import { priorityFrom, priorityOptions, priorityValue, PlanningPills, useDueSheet } from '@/components/Planning';
import { useOptionSheet } from '@/components/OptionSheet';
import { Avatar, Button, Card, ErrorNote, FieldRow, KindBadge, Loading, Pill, SectionHead, TypeBadge, TypeDot } from '@/components/ui';
import { api, itemHref, serverUrl, boardHref } from '@/lib/api';
import { linkVerb, shortRef, timeAgo } from '@/lib/format';
import { useFetch } from '@/lib/hooks';
import { attachImage } from '@/lib/images';
import { commentDraft, forgetItem, getDraft, rememberItem, setDraft as saveDraft, useDraft } from '@/lib/local';
import { revealField, useKeyboardRoom } from '@/lib/keyboard';
import { moderate, moderationOptions } from '@/lib/moderation';
import { dueLabel, dueTone, PRIORITY_LABEL } from '@/lib/planning';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';
import type { Comment, Item, ItemDetail, Link, Member } from '@/lib/types';

const HISTORY_PAGE = 8;

export default function ItemScreen() {
  const { org, ref } = useLocalSearchParams<{ org: string; ref: string }>();
  const fullRef = `${org}/${ref}`;
  const c = useColors();
  const { me } = useSession();
  const sheet = useOptionSheet();
  const dueSheet = useDueSheet();
  const [editing, setEditing] = useState<'title' | 'body' | null>(null);
  const { data, error, reload, refresh, refreshing } = useFetch<ItemDetail>(`/api/items/${fullRef}`, { poll: 15_000, paused: !!editing });
  const orgData = useFetch<{ members: Member[]; skills?: string[] }>(`/api/orgs/${org}`).data;
  const [opError, setOpError] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [historyAll, setHistoryAll] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  const keyboardRoom = useKeyboardRoom(scroll, scrollY);
  const [unfolded, setUnfolded] = useState<string[]>([]); // comments from blocked people, opened anyway

  const seen = data?.item;
  useEffect(() => {
    if (seen) rememberItem(seen);
  }, [seen]);

  if (error && !data) return <View style={{ padding: 16 }}><ErrorNote error={error} /></View>;
  if (!data) return <Loading />;
  const { item, project, parent, tasks, links, comments, history } = data;
  const members = orgData?.members ?? [];
  const names = mentionNames(members);
  const people = mentionable(members, me?.id, item.assigneeId);
  const admin = me?.orgs.find((o) => o.slug === org)?.role !== 'member';

  const patch = async (body: Record<string, unknown>) => {
    try {
      await api('PATCH', `/api/items/${fullRef}`, body);
      setOpError(null);
    } catch (e) {
      setOpError((e as Error).message);
    }
    reload();
  };

  // The checkbox moves a task to the last column, or back to the one before it.
  const toggleTask = async (t: Item) => {
    const cols = project.columns;
    const to = t.done ? cols[Math.max(0, cols.length - 2)] : cols[cols.length - 1];
    Haptics.selectionAsync();
    try {
      await api('PATCH', `/api/items/${t.ref}`, { status: to });
      setOpError(null);
    } catch (e) {
      setOpError((e as Error).message);
    }
    reload();
  };

  const pickStatus = async () => {
    const v = await sheet.open({
      title: 'Status',
      selected: item.status,
      options: project.columns.map((s, i) => ({ value: s, label: s, hint: i === project.columns.length - 1 && s !== 'Done' ? 'Done' : undefined })),
    });
    if (v && v !== item.status) patch({ status: v });
  };
  const pickAssignee = async () => {
    const v = await sheet.open({
      title: 'Assignee',
      selected: item.assigneeId ?? '__none',
      search: members.length > 8,
      options: memberOptions(members, [{ value: '__none', label: 'Unassigned', hint: item.skill ? `Goes to the least busy member with ${item.skill}` : undefined }]),
    });
    if (v && v !== (item.assigneeId ?? '__none')) patch({ assignee: v === '__none' ? null : v });
  };
  const pickSkill = async () => {
    const v = await sheet.open({
      title: 'Needs skill',
      message: 'When unassigned, it goes to the least busy member with this skill.',
      selected: item.skill ?? '__none',
      custom: { placeholder: 'Type a skill, e.g. backend' },
      options: [{ value: '__none', label: 'None' }, ...(orgData?.skills ?? []).map((s) => ({ value: s, label: s }))],
    });
    if (v !== undefined && v !== (item.skill ?? '__none')) patch({ skill: v === '__none' ? null : v });
  };

  const pickPriority = async () => {
    const v = await sheet.open({ title: 'Priority', selected: priorityValue(item.priority), options: priorityOptions });
    if (v && v !== priorityValue(item.priority)) patch({ priority: priorityFrom(v) });
  };
  const pickDue = async () => {
    const v = await dueSheet.open(item.dueOn ?? null);
    if (v !== undefined && v !== item.dueOn) patch({ dueOn: v });
  };

  const share = () => {
    const url = `${serverUrl()}/app/i/${fullRef}`;
    Share.share(Platform.OS === 'ios' ? { url } : { message: url }, { dialogTitle: `Share ${shortRef(item.ref)}` }).catch(() => {});
  };

  const menu = async () => {
    const canDelete = item.createdBy === me?.id || admin;
    const content = { label: item.type, body: { kind: 'item' as const, ref: fullRef } };
    const author = item.createdBy && item.createdBy !== me?.id && item.creatorName ? { id: item.createdBy, name: item.creatorName } : null;
    const v = await sheet.open({
      title: shortRef(item.ref),
      options: [
        ...(item.startsAt && !item.working && !item.done ? [{ value: 'start', label: 'Start now', hint: `Send waiting updates to ${item.assigneeName ?? 'the agent'} without waiting` }] : []),
        ...(item.workingRun ? [{ value: 'run', label: 'Watch the run', hint: 'Opens the live transcript on the web' }] : []),
        { value: 'web', label: 'Open on the web' },
        ...(author ? moderationOptions(content, author, item.creatorBlocked) : []),
        ...(canDelete ? [{ value: 'delete', label: `Delete ${item.type}`, destructive: true }] : []),
      ],
    });
    if (author) await moderate(v, sheet, content, author, reload);
    if (v === 'start') {
      try {
        await api('POST', `/api/start-now/${fullRef}`);
      } catch (e) {
        setOpError((e as Error).message);
      }
      reload();
    }
    if (v === 'run') WebBrowser.openBrowserAsync(`${serverUrl()}/app/runs/${item.workingRun}`);
    if (v === 'web') WebBrowser.openBrowserAsync(`${serverUrl()}/app/i/${fullRef}`);
    if (v === 'delete') {
      const extra = tasks.length ? ` and its ${tasks.length} task${tasks.length === 1 ? '' : 's'}` : '';
      Alert.alert(`Delete ${shortRef(item.ref)}${extra}?`, 'Comments, links and history go too. This can’t be undone.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api('DELETE', `/api/items/${fullRef}`);
              forgetItem(fullRef);
              router.back();
            } catch (e) {
              setOpError((e as Error).message);
            }
          },
        },
      ]);
    }
  };

  const commentMenu = async (cm: Comment) => {
    const content = { label: 'comment', body: { kind: 'comment' as const, commentId: cm.id } };
    const author = { id: cm.authorId, name: cm.authorName };
    moderate(await sheet.open({ title: `Comment by ${cm.authorName}`, options: moderationOptions(content, author, cm.authorBlocked) }), sheet, content, author, reload);
  };

  const removeLink = (l: Link) =>
    Alert.alert('Remove link?', `${linkVerb(l.kind, l.outgoing)} ${shortRef(l.ref)}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await api('DELETE', `/api/links/${l.id}`);
          } catch (e) {
            setOpError((e as Error).message);
          }
          reload();
        },
      },
    ]);

  const openBlockers = links.filter((l) => !l.outgoing && l.kind === 'blocks' && !l.done);
  const agentHint =
    item.assigneeKind !== 'agent' || item.done ? null
    : item.status.toLowerCase() === 'backlog' ? `In Backlog, so ${item.assigneeName} isn’t pinged. Move it out of Backlog to start the agent.`
    : openBlockers.length ? `Waiting on ${openBlockers.map((l) => shortRef(l.ref)).join(', ')}, so ${item.assigneeName} isn’t pinged until ${openBlockers.length > 1 ? 'they’re' : 'it’s'} done.`
    : `${item.assigneeName} is pinged once this item has been left alone for a couple of minutes after a change.`;
  // Comments are shown above, and a new task's own "created" row says the same as "added task".
  const changes = history.filter((e) => e.type !== 'comment.created' && e.type !== 'task.added');
  const shownHistory = historyAll ? changes : changes.slice(0, HISTORY_PAGE);

  return (
    <>
      <Stack.Screen
        options={{
          title: shortRef(item.ref),
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
              <Pressable onPress={share} hitSlop={10} accessibilityRole="button" accessibilityLabel="Share a link">
                <Text style={{ color: c.accent, fontSize: 16 }}>Share</Text>
              </Pressable>
              <Pressable onPress={menu} hitSlop={10} accessibilityLabel="More">
                <Text style={{ color: c.accent, fontSize: 22, lineHeight: 28 }}>•••</Text>
              </Pressable>
            </View>
          ),
        }}
      />
      {sheet.element}
      {dueSheet.element}
      <ScrollView
        ref={scroll}
        scrollEventThrottle={100}
        onScroll={(e) => (scrollY.current = e.nativeEvent.contentOffset.y)}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        contentContainerStyle={{ padding: 16, paddingBottom: 48 + keyboardRoom }}
      >
        <View style={styles.crumbs}>
          <Pressable onPress={() => router.push(boardHref(org, project.key))} hitSlop={6}>
            <Text style={{ color: c.accent, fontSize: 14 }}>{project.name}</Text>
          </Pressable>
          {parent && (
            <>
              <Text style={{ color: c.muted }}>›</Text>
              <Pressable onPress={() => router.push(itemHref(parent.ref))} hitSlop={6} style={{ flexShrink: 1 }}>
                <Text style={{ color: c.accent, fontSize: 14 }} numberOfLines={1}>{shortRef(parent.ref)} {parent.title}</Text>
              </Pressable>
            </>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}>
          <TypeBadge type={item.type} />
          <Text style={{ color: c.muted, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{shortRef(item.ref)}</Text>
          {item.done && <Pill tone="ok">done</Pill>}
        </View>

        {editing === 'title' ? (
          <TextInput
            autoFocus
            multiline
            submitBehavior="blurAndSubmit"
            value={titleDraft}
            onChangeText={setTitleDraft}
            onBlur={() => {
              setEditing(null);
              if (titleDraft.trim() && titleDraft.trim() !== item.title) patch({ title: titleDraft.trim() });
            }}
            style={[styles.title, { color: c.text, borderBottomWidth: 2, borderBottomColor: c.brand }]}
          />
        ) : (
          <Pressable onPress={() => { setTitleDraft(item.title); setEditing('title'); }} accessibilityHint="Tap to edit the title">
            {/* On Android selectable text takes the tap, and the title couldn't be edited. */}
            <Text selectable={Platform.OS === 'ios'} style={[styles.title, { color: c.text }]}>{item.title}</Text>
          </Pressable>
        )}
        <ErrorNote error={opError} />

        {item.working && (
          <Pressable
            onPress={() => item.workingRun && WebBrowser.openBrowserAsync(`${serverUrl()}/app/runs/${item.workingRun}`)}
            style={[styles.banner, { backgroundColor: c.agentSoft }]}
          >
            <Text style={{ color: c.agent, fontWeight: '600' }}>● {item.assigneeName ?? 'An agent'} is working on this</Text>
            {item.workingRun && <Text style={{ color: c.agent }}>Watch ›</Text>}
          </Pressable>
        )}

        <Card style={{ marginTop: 14 }}>
          <FieldRow label="Status" value={item.status} onPress={pickStatus} />
          <FieldRow
            label="Assignee"
            onPress={pickAssignee}
            value={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
                <Avatar name={item.assigneeName} kind={item.assigneeKind} size={22} />
                <Text style={{ color: item.assigneeName ? c.text : c.muted, fontSize: 15 }} numberOfLines={1}>{item.assigneeName ?? 'Unassigned'}</Text>
              </View>
            }
          />
          {item.dueOn !== undefined && (
            <>
              <FieldRow label="Priority" value={item.priority ? PRIORITY_LABEL[item.priority] : 'None'} onPress={pickPriority} />
              <FieldRow
                label="Due"
                onPress={pickDue}
                value={
                  <Text style={{ fontSize: 15, color: item.dueOn && dueTone(item.dueOn, item.done) === 'danger' ? c.danger : c.text }}>
                    {!item.dueOn ? 'None' : dueTone(item.dueOn, item.done) === 'danger' ? `${dueLabel(item.dueOn)}, overdue` : dueLabel(item.dueOn)}
                  </Text>
                }
              />
            </>
          )}
          <FieldRow label="Needs skill" value={item.skill ?? 'None'} onPress={pickSkill} last />
        </Card>
        {!item.assigneeId && item.skill && !item.done && (
          <Text style={[styles.hint, { color: c.accent }]}>Nobody in this organization has the skill “{item.skill}”, so it’s waiting. Give it to someone in the organization’s settings.</Text>
        )}
        {agentHint && <Text style={[styles.hint, { color: c.muted }]}>{agentHint}</Text>}

        <SectionHead title="Description" right={<SmallLink title="Edit" onPress={() => setEditing('body')} />} />
        <Pressable onPress={() => !item.body && setEditing('body')}>
          {item.body ? <Markdown names={names}>{item.body}</Markdown> : <Text style={{ color: c.muted }}>Add a description…</Text>}
        </Pressable>

        {item.type === 'issue' && (
          <>
            <SectionHead
              title="Tasks"
              count={`${tasks.filter((t) => t.done).length}/${tasks.length}`}
              right={<SmallLink title="Add task" onPress={() => router.push({ pathname: '/new-item', params: { project: `${org}/${project.key}`, parent: fullRef } })} />}
            />
            {tasks.length === 0 ? (
              <Text style={{ color: c.muted }}>Break this issue into tasks and assign them to people or agents.</Text>
            ) : (
              <Card>{inWorkOrder(tasks).map((t, i, all) => <TaskRow key={t.ref} t={t} last={i === all.length - 1} onToggle={() => toggleTask(t)} />)}</Card>
            )}
          </>
        )}

        <SectionHead title="Links" />
        {links.length > 0 && (
          <Card>
            {[...links.filter((l) => !l.outgoing), ...links.filter((l) => l.outgoing)].map((l, i) => (
              <Pressable
                key={l.id}
                onPress={() => router.push(itemHref(l.ref))}
                onLongPress={() => l.kind !== 'triggered' && removeLink(l)}
                style={({ pressed }) => [styles.linkRow, { borderBottomColor: c.border, borderBottomWidth: i === links.length - 1 ? 0 : StyleSheet.hairlineWidth, backgroundColor: pressed ? c.surface2 : 'transparent' }]}
              >
                <Text style={{ color: l.kind === 'blocks' ? c.issue : l.kind === 'triggered' ? c.accent : c.muted, fontSize: 12, fontWeight: '700', width: 82 }}>{linkVerb(l.kind, l.outgoing)}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, textDecorationLine: l.done ? 'line-through' : 'none' }} numberOfLines={2}>{l.title}</Text>
                  <Text style={{ color: c.muted, fontSize: 12 }}>{l.ref.split('/')[0] !== org ? l.ref : shortRef(l.ref)} · {l.status}</Text>
                </View>
                {l.kind !== 'triggered' && (
                  <Pressable onPress={() => removeLink(l)} hitSlop={10} accessibilityLabel="Remove link">
                    <Text style={{ color: c.muted, fontSize: 20 }}>×</Text>
                  </Pressable>
                )}
              </Pressable>
            ))}
          </Card>
        )}
        {links.length === 0 && <Text style={{ color: c.muted }}>No links. Issues this one causes, in any project, show up here and stay linked.</Text>}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <Button small title="Raise triggered issue" onPress={() => router.push({ pathname: '/new-item', params: { triggeredBy: fullRef } })} style={{ flex: 1 }} />
          <Button small title="Link existing" kind="ghost" onPress={() => router.push({ pathname: '/link-item', params: { from: fullRef } })} />
        </View>

        <SectionHead title="Comments" count={comments.length || undefined} />
        <View style={{ gap: 16 }}>
          {comments.map((cm) => (
            <View key={cm.id} style={{ flexDirection: 'row', gap: 10 }}>
              <Avatar name={cm.authorName} kind={cm.authorKind} size={30} />
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ color: c.text, fontWeight: '600' }}>{cm.authorName}</Text>
                  <KindBadge kind={cm.authorKind} />
                  <Text style={{ color: c.muted, fontSize: 13 }}>· {timeAgo(cm.createdAt)}</Text>
                  <View style={{ flex: 1 }} />
                  {cm.authorId !== me?.id && (
                    <Pressable onPress={() => commentMenu(cm)} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Report or block, comment by ${cm.authorName}`}>
                      <Text style={{ color: c.muted, fontSize: 15 }}>•••</Text>
                    </Pressable>
                  )}
                </View>
                {cm.authorBlocked && !unfolded.includes(cm.id) ? (
                  <Pressable onPress={() => setUnfolded([...unfolded, cm.id])} hitSlop={6} accessibilityRole="button">
                    <Text style={{ color: c.muted, fontSize: 14 }}>You blocked {cm.authorName}. <Text style={{ color: c.accent }}>Show the comment</Text></Text>
                  </Pressable>
                ) : (
                  <Markdown size={15} names={names}>{cm.body}</Markdown>
                )}
              </View>
            </View>
          ))}
        </View>
        <CommentBox org={org} fullRef={fullRef} people={people} onPosted={reload} onFocus={() => setEditing(null)} onGrow={() => revealField(scroll, scrollY)} />

        <SectionHead title="History" />
        {shownHistory.map((e) => <EventRow key={e.id} e={e} showItem={e.itemId !== item.id} compact />)}
        {changes.length > HISTORY_PAGE && (
          <SmallLink title={historyAll ? 'Show less' : `Show all ${changes.length}`} onPress={() => setHistoryAll(!historyAll)} />
        )}
        <Text style={{ color: c.muted, fontSize: 12, marginTop: 16 }}>
          Created {item.createdAt ? timeAgo(item.createdAt) : ''} · Updated {item.updatedAt ? timeAgo(item.updatedAt) : ''}
        </Text>
      </ScrollView>

      <DescriptionEditor
        visible={editing === 'body'}
        draftKey={`description:${fullRef}`}
        initial={item.body ?? ''}
        org={org}
        people={people}
        onClose={() => setEditing(null)}
        onSave={async (body) => {
          await api('PATCH', `/api/items/${fullRef}`, { body });
          setEditing(null);
          reload();
        }}
      />
    </>
  );
}

function SmallLink({ title, onPress }: { title: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} hitSlop={8}>
      <Text style={{ color: c.accent, fontSize: 15, fontWeight: '500' }}>{title}</Text>
    </Pressable>
  );
}

/** Where a task stands in the plan: done, being worked on, waiting on blockers, or ready to start. */
function TaskRow({ t, last, onToggle }: { t: Item; last: boolean; onToggle: () => void }) {
  const c = useColors();
  const state = t.done ? t.status
    : t.working ? 'working'
    : t.blockedBy?.length ? `waiting on ${t.blockedBy.map(shortRef).join(', ')}`
    : t.status === 'Backlog' ? 'in Backlog' : 'ready';
  return (
    <Pressable
      onPress={() => router.push(itemHref(t.ref))}
      accessibilityRole="link"
      accessibilityLabel={`Task ${shortRef(t.ref)}, ${t.title}, ${state}${t.priority && !t.done ? `, ${t.priority} priority` : ''}${t.dueOn ? `, due ${dueLabel(t.dueOn)}` : ''}${t.assigneeName ? `, ${t.assigneeName}` : ''}`}
      style={({ pressed }) => [styles.taskRow, { borderBottomColor: c.border, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, backgroundColor: pressed ? c.surface2 : 'transparent' }]}
    >
      <Pressable
        onPress={onToggle}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: !!t.done }}
        accessibilityLabel={t.done ? `Reopen ${shortRef(t.ref)}` : `Mark ${shortRef(t.ref)} done`}
        hitSlop={12}
        style={({ pressed }) => [styles.check, { borderColor: t.done ? c.ok : c.muted, backgroundColor: t.done ? c.ok : 'transparent', opacity: pressed ? 0.5 : 1 }]}
      >
        {t.done && <Text style={{ color: '#fff', fontSize: 13, fontWeight: '800' }}>✓</Text>}
      </Pressable>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 15, textDecorationLine: t.done ? 'line-through' : 'none', opacity: t.done ? 0.6 : 1 }} numberOfLines={2}>{t.title}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <TypeDot type="task" size={6} />
          <Text style={{ color: t.working ? c.agent : c.muted, fontSize: 12 }} numberOfLines={1}>
            {shortRef(t.ref)} · {state}{t.skill && !t.assigneeName && !t.done ? ` · needs ${t.skill}` : ''}
          </Text>
          <PlanningPills item={t} />
        </View>
      </View>
      <Avatar name={t.assigneeName} kind={t.assigneeKind} size={24} />
    </Pressable>
  );
}

function CommentBox({ org, fullRef, people, onPosted, onFocus, onGrow }: { org: string; fullRef: string; people: ReturnType<typeof mentionable>; onPosted: () => void; onFocus: () => void; onGrow: () => void }) {
  const c = useColors();
  const [body, setBody] = useDraft(commentDraft(fullRef));
  const mentions = useMentions(body, setBody, people);
  const [busy, setBusy] = useState<'post' | 'image' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const post = async () => {
    if (!body.trim() || busy) return;
    setBusy('post');
    try {
      await api('POST', `/api/comments/${fullRef}`, { body });
      setBody('');
      setError(null);
      onPosted();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  };
  const image = async () => {
    setBusy('image');
    try {
      const md = await attachImage(org);
      if (md) setBody((b) => (b.trim() ? `${b.trimEnd()}\n\n${md}\n` : `${md}\n`));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  };
  return (
    // Longer text and the @ suggestions push the Comment button down, behind the keyboard.
    <View style={{ marginTop: 16, gap: 8 }} onLayout={onGrow}>
      {mentions.bar}
      <TextInput
        multiline
        value={body}
        onChangeText={setBody}
        {...mentions.inputProps}
        onFocus={onFocus}
        placeholder="Write a comment… @ to mention someone"
        placeholderTextColor={c.muted}
        style={{ backgroundColor: c.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, borderRadius: radius, padding: 12, minHeight: 80, fontSize: 15, color: c.text, textAlignVertical: 'top' }}
      />
      <ErrorNote error={error} />
      <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
        <Button small title="Photo" onPress={image} busy={busy === 'image'} disabled={!!busy} />
        <Button small title="Comment" kind="primary" onPress={post} busy={busy === 'post'} disabled={!body.trim() || !!busy} />
      </View>
    </View>
  );
}

/** An unsaved edit, with the text it started from: if someone has changed the description since, the old edit would undo that, so it's dropped. */
function unsaved(key: string, initial: string): string | null {
  try {
    const d = JSON.parse(getDraft(key)) as { from: string; text: string };
    return d.from === initial ? d.text : null;
  } catch {
    return null;
  }
}

function DescriptionEditor({ visible, draftKey, initial, org, people, onClose, onSave }: {
  visible: boolean; draftKey: string; initial: string; org: string; people: ReturnType<typeof mentionable>; onClose: () => void; onSave: (body: string) => Promise<void>;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [draft, setText] = useState(initial);
  const latest = useRef(initial); // a photo is added to what's there when it has uploaded, not when it was picked
  const show = (text: string) => {
    latest.current = text;
    setText(text);
  };
  const setDraft = (text: string) => {
    show(text);
    saveDraft(draftKey, text === initial ? '' : JSON.stringify({ from: initial, text }));
  };
  const mentions = useMentions(draft, setDraft, people);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = () => {
    if (draft === initial) return onClose();
    Alert.alert('Discard your changes?', undefined, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { saveDraft(draftKey, ''); onClose(); } },
    ]);
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onShow={() => { show(unsaved(draftKey, initial) ?? initial); setError(null); }} onRequestClose={cancel}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg, paddingTop: Platform.OS === 'android' ? insets.top : 0 }}>
        <View style={[styles.sheetHead, { borderBottomColor: c.border }]}>
          <Pressable onPress={cancel} hitSlop={10} accessibilityRole="button"><Text style={{ color: c.accent, fontSize: 17 }}>Cancel</Text></Pressable>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>Description</Text>
          <Pressable
            disabled={busy}
            hitSlop={10}
            onPress={async () => {
              setBusy(true);
              try {
                await onSave(draft);
                saveDraft(draftKey, '');
              } catch (e) {
                setError((e as Error).message);
              }
              setBusy(false);
            }}
          >
            <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700', opacity: busy ? 0.4 : 1 }}>Save</Text>
          </Pressable>
        </View>
        <ErrorNote error={error} />
        {mentions.bar && <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>{mentions.bar}</View>}
        <TextInput
          autoFocus
          multiline
          value={draft}
          onChangeText={setDraft}
          {...mentions.inputProps}
          placeholder="Describe the need or the work. Markdown is supported."
          placeholderTextColor={c.muted}
          style={{ flex: 1, padding: 16, fontSize: 16, color: c.text, textAlignVertical: 'top' }}
        />
        <View style={{ flexDirection: 'row', padding: 12, paddingBottom: insets.bottom + 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }}>
          <Button
            small
            title="Add photo"
            onPress={async () => {
              try {
                const md = await attachImage(org);
                const now = latest.current;
                if (md) setDraft(now.trim() ? `${now.trimEnd()}\n\n${md}\n` : `${md}\n`);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Tasks in the order work happens: finished first, then open ones so a blocker comes before what it blocks. */
function inWorkOrder(tasks: Item[]): Item[] {
  const done = tasks.filter((t) => t.done);
  const open = tasks.filter((t) => !t.done);
  const refs = new Set(open.map((t) => t.ref));
  const waitsOn = new Map(open.map((t) => [t.ref, (t.blockedBy ?? []).filter((b) => refs.has(b))]));
  const out: Item[] = [];
  const placed = new Set<string>();
  while (out.length < open.length) {
    const next = open.find((t) => !placed.has(t.ref) && waitsOn.get(t.ref)!.every((b) => placed.has(b))) ?? open.find((t) => !placed.has(t.ref))!;
    out.push(next);
    placed.add(next.ref);
  }
  return [...done, ...out];
}

const styles = StyleSheet.create({
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 24, fontWeight: '700', lineHeight: 30, marginTop: 6, paddingVertical: 2 },
  banner: { marginTop: 12, borderRadius: radius, padding: 12, flexDirection: 'row', justifyContent: 'space-between' },
  hint: { fontSize: 13, lineHeight: 18, marginTop: 8, paddingHorizontal: 4 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 11 },
  check: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: StyleSheet.hairlineWidth },
});
