import { sql } from './db.js';
import type { Actor } from './auth.js';
import { badRequest } from './errors.js';
import { fetchError } from './errors.js';

/**
 * Push notifications to people's phones. The Mustered mobile app registers an Expo push token per device;
 * notify() stamps a person's notifications with push_at (after the usual quiet period) and the delivery
 * worker calls pushDue() to send whatever is due through Expo's push service, which forwards to Apple (APNs) or Google (FCM).
 * A device can take everything in the inbox, or only what needs its person (the inbox's "Needs me").
 */

// Overridable so tests can use a fake push service.
const EXPO_PUSH_URL = process.env.EXPO_PUSH_URL ?? 'https://exp.host/--/api/v2/push/send';
const EXPO_ACCESS_TOKEN = process.env.EXPO_ACCESS_TOKEN ?? '';
const TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,200}\]$/;
const BATCH = 100; // Expo takes up to 100 messages per request
const MAX_AGE = '1 day'; // don't buzz a phone about something from last week after an outage

export type Scope = 'all' | 'needs_me';

/** Same definition as the inbox's "Needs me" filter. */
export const needsMe = (reason: string, actorKind: string) =>
  reason === 'stalled' || reason === 'needs_reviewer' || reason === 'review_requested' || reason === 'changes_requested' || reason === 'mentioned' ||
  (reason === 'assigned' && actorKind === 'agent');

const REASONS: Record<string, string> = {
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
  mentioned: 'mentioned you',
};

const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '🖼')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export function message(n: { reason: string; actorName: string; itemRef: string | null; itemTitle: string | null; eventType: string; eventData: any }) {
  const d = n.eventData ?? {};
  const title = n.itemRef ? `${n.itemRef.split('/').pop()} · ${n.itemTitle ?? ''}`.trim() : 'Mustered';
  let body: string;
  if (n.reason === 'stalled') body = `Needs you: stuck in ${d.status ?? 'its column'}${d.why ? ` (${d.why})` : ''}`;
  else if (n.reason === 'needs_reviewer') body = 'Needs a reviewer';
  else if (n.eventType === 'comment.created' && d.excerpt) body = `${n.actorName}: ${plain(d.excerpt)}`;
  else body = `${n.actorName} ${REASONS[n.reason] ?? n.reason.replace(/_/g, ' ')}`;
  return { title: title.slice(0, 120), body: body.length > 240 ? body.slice(0, 239) + '…' : body };
}

// ---------- devices ----------

export async function listDevices(actor: Actor) {
  return sql`select id, platform, name, scope, created_at, last_seen_at from push_devices where account_id = ${actor.id} order by created_at`;
}

/** Register (or refresh) this phone. A token moves to whoever signed in on the device last. */
export async function registerDevice(actor: Actor, input: { token: string; platform?: string; name?: string; scope?: Scope }) {
  if (actor.kind !== 'human') throw badRequest('Only people get push notifications; agents get their work delivered.');
  if (!TOKEN.test(input.token)) throw badRequest('That isn’t an Expo push token (ExponentPushToken[…]).');
  const [row] = await sql`
    insert into push_devices (account_id, token, platform, name, scope)
    values (${actor.id}, ${input.token}, ${input.platform ?? 'ios'}, ${input.name ?? null}, ${input.scope ?? 'all'})
    on conflict (token) do update set
      account_id = excluded.account_id, platform = excluded.platform, name = coalesce(excluded.name, push_devices.name),
      scope = ${input.scope ? sql`excluded.scope` : sql`case when push_devices.account_id = excluded.account_id then push_devices.scope else excluded.scope end`},
      last_seen_at = now()
    returning id, platform, name, scope, created_at, last_seen_at`;
  return row;
}

export async function setScope(actor: Actor, token: string, scope: Scope) {
  const [row] = await sql`update push_devices set scope = ${scope} where token = ${token} and account_id = ${actor.id} returning id, platform, name, scope`;
  if (!row) throw badRequest('This device isn’t registered for push notifications.');
  return row;
}

/** Sign-out or "off" on the phone. Removing by id works from any device (the web's Settings). */
export async function removeDevice(actor: Actor, by: { token?: string; id?: string }) {
  if (by.token) await sql`delete from push_devices where token = ${by.token} and account_id = ${actor.id}`;
  else if (by.id) await sql`delete from push_devices where id = ${by.id} and account_id = ${actor.id}`;
  return { ok: true };
}

// ---------- sending ----------

type Due = {
  id: string; accountId: string; reason: string; actorKind: string; actorName: string;
  itemRef: string | null; itemTitle: string | null; eventType: string; eventData: any;
};

async function send(messages: unknown[]): Promise<{ tickets: { status: string; details?: { error?: string } }[] } | { error: string }> {
  try {
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: any[]; errors?: { message: string }[] };
    if (!res.ok || !Array.isArray(json.data)) return { error: json.errors?.[0]?.message ?? `HTTP ${res.status}` };
    return { tickets: json.data };
  } catch (e) {
    return { error: fetchError(e) };
  }
}

/** Send the pushes that are due. Runs inside the delivery worker (one process at a time). Returns how many it looked at. */
export async function pushDue(): Promise<number> {
  const due = (await sql`
    select n.id, n.account_id, n.reason, actor.kind as actor_kind, actor.name as actor_name,
           v.ref as item_ref, v.title as item_title, e.type as event_type, e.data as event_data
    from notifications n
    join events e on e.id = n.event_id
    join accounts actor on actor.id = e.actor_id
    left join item_view v on v.id = n.item_id
    where n.push_at <= now() and n.pushed_at is null
    order by n.id limit 200`) as unknown as Due[];
  if (!due.length) return 0;

  const ids = due.map((n) => n.id);
  // Read already (on the web or in the app), or too old: mark handled without buzzing anyone.
  const [devices, unread, stale] = await Promise.all([
    sql`select token, account_id, scope from push_devices where account_id in ${sql([...new Set(due.map((n) => n.accountId))])}`,
    sql`select account_id, count(*)::int as n from notifications where read_at is null and account_id in ${sql([...new Set(due.map((n) => n.accountId))])} group by account_id`,
    sql`select id from notifications where id in ${sql(ids)} and (read_at is not null or created_at < now() - ${MAX_AGE}::interval)`,
  ]);
  const skip = new Set(stale.map((r) => String(r.id)));
  const badge = new Map(unread.map((r) => [r.accountId as string, r.n as number]));

  // Several notifications about one item for one person (a burst of edits) become one push: the latest.
  const latest = new Map<string, Due>();
  for (const n of due) {
    if (skip.has(String(n.id))) continue;
    latest.set(`${n.accountId}:${n.itemRef ?? n.id}`, n);
  }

  const out: { token: string; msg: Record<string, unknown> }[] = [];
  for (const n of latest.values()) {
    const urgent = needsMe(n.reason, n.actorKind);
    const { title, body } = message(n);
    for (const dev of devices) {
      if (dev.accountId !== n.accountId) continue;
      if (dev.scope === 'needs_me' && !urgent) continue;
      out.push({
        token: dev.token,
        msg: {
          to: dev.token,
          title,
          body,
          sound: 'default',
          badge: badge.get(n.accountId) ?? 0,
          priority: urgent ? 'high' : 'default',
          ...(n.itemRef ? { threadId: n.itemRef } : {}),
          data: { ref: n.itemRef, notificationId: String(n.id), reason: n.reason },
        },
      });
    }
  }

  const gone: string[] = [];
  for (let i = 0; i < out.length; i += BATCH) {
    const chunk = out.slice(i, i + BATCH);
    const r = await send(chunk.map((c) => c.msg));
    if ('error' in r) {
      console.error('push:', r.error);
      continue; // not retried: a late "you were assigned" is worse than none, and the inbox has it
    }
    r.tickets.forEach((t, j) => {
      if (t.status === 'error' && t.details?.error === 'DeviceNotRegistered') gone.push(chunk[j].token);
    });
  }
  if (gone.length) await sql`delete from push_devices where token in ${sql(gone)}`;
  await sql`update notifications set pushed_at = now() where id in ${sql(ids)}`;
  return due.length;
}

/** When the next push is due, so the worker can sleep until then. */
export async function nextPushAt(): Promise<Date | null> {
  const [{ next }] = await sql`select min(push_at) as next from notifications where push_at is not null and pushed_at is null`;
  return next ? new Date(next) : null;
}
