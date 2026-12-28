import { dueLabel, formatDay, PRIORITY_LABEL, type Priority } from './planning';
import type { Event, Notification } from './types';

export function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function dayLabel(iso: string) {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return 'Today';
  if (d.toDateString() === new Date(Date.now() - 86400000).toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

export const shortRef = (ref: string) => ref.split('/')[1] ?? ref;

export const REASONS: Record<string, string> = {
  assigned: 'assigned you',
  commented: 'commented',
  status_changed: 'moved your item',
  unblocked: 'unblocked your item',
  triggered_item_done: 'finished an issue yours triggered',
  all_tasks_done: 'finished the last task on your issue',
  task_added: 'added a task to your issue',
  done: 'finished an item you created',
  review_requested: 'asked you to review',
  changes_requested: 'requested changes on your work',
  updated: 'changed an item assigned to you',
  linked: 'linked an item assigned to you',
  stalled: 'is stuck and needs you (watchdog)',
  needs_reviewer: 'needs a reviewer',
  mentioned: 'mentioned you',
};

/** What needs you, as opposed to keeping you informed (server/src/push.ts has the same list). */
export const needsMe = (n: Notification) =>
  n.reason === 'stalled' || n.reason === 'needs_reviewer' || n.reason === 'review_requested' || n.reason === 'changes_requested' || n.reason === 'mentioned' ||
  (n.reason === 'assigned' && n.actorKind === 'agent');

export function linkVerb(kind: string, outgoing: boolean) {
  if (kind === 'blocks') return outgoing ? 'blocks' : 'blocked by';
  if (kind === 'triggered') return outgoing ? 'triggered' : 'triggered by';
  return 'relates to';
}

/** What VoiceOver reads for a card or row: one sentence instead of its dots, refs, pills and avatar. */
export function itemLabel(i: { type: string; ref: string; title: string; status?: string; assigneeName?: string | null; blockedBy?: string[] | null; working?: boolean | null; done?: boolean; priority?: Priority | null; dueOn?: string | null }) {
  const parts = [`${i.type === 'task' ? 'Task' : 'Issue'} ${shortRef(i.ref)}`, i.title];
  if (i.status) parts.push(i.status);
  if (i.assigneeName !== undefined) parts.push(i.assigneeName ? `assigned to ${i.assigneeName}` : 'unassigned');
  if (i.priority && !i.done) parts.push(`${PRIORITY_LABEL[i.priority].toLowerCase()} priority`);
  if (i.dueOn) parts.push(`due ${dueLabel(i.dueOn)}`);
  if (i.working) parts.push('being worked on');
  if (i.blockedBy?.length) parts.push(`blocked by ${i.blockedBy.map(shortRef).join(', ')}`);
  return parts.join(', ');
}

/** Markdown as one line of plain text, for previews. */
export function plainText(md: string, max = 140) {
  const t = md
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '🖼')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*|^>\s*|^[-*+]\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/** One line for an event, as the web's history and timeline say it (web/src/ui.tsx describe()). */
export function describeEvent(e: Event, showItem: boolean): string {
  const d = e.data ?? {};
  const item = showItem && e.itemRef ? shortRef(e.itemRef) : '';
  const it = item || 'it';
  switch (e.type) {
    case 'item.created': {
      let s = `created ${d.type ?? 'item'}${item ? ` ${item}` : ''}${showItem && d.title ? ` “${d.title}”` : ''}`;
      if (d.triggeredBy) s += ` — triggered by ${shortRef(d.triggeredBy)}`;
      if (d.assignee) s += ` and assigned it to ${d.assignee}`;
      if (d.schedule) s += ` (from schedule “${d.schedule}”)`;
      return s;
    }
    case 'item.updated': {
      const c = d.changes ?? {};
      const parts: string[] = [];
      if (c.status) parts.push(`moved ${it} from ${c.status[0]} to ${c.status[1]}`);
      if (c.assignee && d.handoff) parts.push(`handed ${it} to ${c.assignee[1]} for ${d.handoff}`);
      else if (c.assignee && d.returned) parts.push(`sent ${it} back to ${c.assignee[1]} with changes requested`);
      else if (c.assignee && d.byReply) parts.push(`took ${it} by replying`);
      else if (c.assignee) parts.push(c.assignee[1] ? `assigned ${it} to ${c.assignee[1]}` : `unassigned ${it}`);
      if (c.title) parts.push(`renamed ${it} to “${c.title[1]}”`);
      if (c.priority) parts.push(c.priority[1] ? `set the priority${item ? ` of ${item}` : ''} to ${c.priority[1]}` : `cleared the priority${item ? ` of ${item}` : ''}`);
      if (c.dueOn) parts.push(c.dueOn[1] ? `set the due date${item ? ` of ${item}` : ''} to ${formatDay(c.dueOn[1])}` : `cleared the due date${item ? ` of ${item}` : ''}`);
      if (c.body) parts.push(`edited the description${item ? ` of ${item}` : ''}`);
      if (c.skill) parts.push(c.skill[1] ? `set ${it} to need ${c.skill[1]}` : `cleared the skill on ${it}`);
      return parts.join(', ') || `updated ${it}`;
    }
    case 'item.deleted':
      return d.blocked
        ? `deleted ${shortRef(d.ref)} “${d.title}”, which blocked ${item || 'this'}`
        : `deleted ${d.type} ${shortRef(d.ref)} “${d.title}”${d.tasks ? ` and its ${d.tasks} task${d.tasks === 1 ? '' : 's'}` : ''}`;
    case 'task.added':
      return `added task ${shortRef(d.ref)} “${d.title}”${item ? ` to ${item}` : ''}`;
    case 'comment.created':
      return `commented${item ? ` on ${item}` : ''}: ${plainText(d.excerpt ?? '')}`;
    case 'link.created':
    case 'link.removed':
      return `${e.type === 'link.removed' ? 'removed link: ' : 'linked '}${shortRef(d.from)} ${linkVerb(d.kind, true)} ${shortRef(d.to)}`;
    case 'agent.run_started':
      return `started a run${item ? ` for ${item}` : ''}`;
    case 'agent.run_failed':
      return `couldn’t start a run${item ? ` for ${item}` : ''}: ${d.error ?? ''}`;
    case 'agent.run_retried':
      return `run released after being idle; re-queued${item ? ` for ${item}` : ''}`;
    case 'agent.run_retry_capped':
      return `hit its daily limit of idle-run retries${item ? ` on ${item}` : ' on this item'}; needs a human`;
    case 'agent.run_throttled':
      return `hit its limit of ${d.limit} runs an hour${item ? ` on ${item}` : ''}; updates are queued`;
    case 'project.created':
      return 'created the project';
    case 'project.updated':
      return d.changes && 'repository' in d.changes
        ? d.changes.repository ? `linked the project to ${d.changes.repository} on GitHub` : 'unlinked the project’s GitHub repository'
        : 'updated the project settings';
    case 'project.value_set':
      return `${d.before === null ? 'set' : 'changed'} ${d.key} to ${d.value}`;
    case 'project.value_deleted':
      return `deleted the value ${d.key}`;
    case 'watchdog.nudged':
      return `was nudged by the watchdog${item ? ` on ${item}` : ''}: stalled in ${d.status} for ${d.idleMinutes} min (nudge ${d.nudge})`;
    case 'watchdog.escalated':
      return `needs a human${item ? ` on ${item}` : ''}, says the watchdog: stalled in ${d.status} for ${d.idleMinutes} min, ${d.why}`;
    case 'github.connected':
      return `connected GitHub (${d.account})`;
    case 'github.pull_request':
      return `(via GitHub) pull request #${d.number} ${d.title} ${d.action}${d.author ? ` by ${d.author}` : ''}${item ? ` · ${item}` : ''}`;
    case 'github.commit':
      return `(via GitHub) commit ${d.sha} on ${d.branch}: ${d.message}${item ? ` · ${item}` : ''}`;
    default:
      return e.type.replace(/[._]/g, ' ') + (item ? ` · ${item}` : '');
  }
}
