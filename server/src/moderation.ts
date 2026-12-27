import { afterCommit, mutate, sql, type Db } from './db.js';
import type { Actor } from './auth.js';
import { telegram } from './alerts.js';
import { config } from './config.js';
import { resolveItem } from './domain.js';
import { badRequest, HttpError, notFound } from './errors.js';
import { sendEmail } from './mailer.js';

/**
 * Terms of use, reports and blocks. Reports go to whoever runs this server (REPORTS_EMAIL, or their
 * Telegram chat), not to the organization's admins, who may be the ones being reported.
 */

/** Change it together with the date on /terms/ when the terms change enough to ask people again. */
export const TERMS_VERSION = '2026-12-27';
const MAX_REPORTS_PER_DAY = 50;

export const REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'illegal', 'ai', 'other'] as const;

export async function acceptTerms(actor: Actor) {
  if (actor.kind !== 'human') throw badRequest('Only people accept the terms');
  await sql`update accounts set terms_accepted_at = now(), terms_version = ${TERMS_VERSION} where id = ${actor.id}`;
  return { ok: true };
}

/** Someone the actor shares an organization with, or whose work they can see in one. */
async function visibleAccount(actor: Actor, accountId: string) {
  const [who] = await sql`
    select a.id, a.name from accounts a
    where a.id = ${accountId} and (
      exists (select 1 from memberships mine join memberships theirs on theirs.org_id = mine.org_id
              where mine.account_id = ${actor.id} and theirs.account_id = a.id)
      or exists (select 1 from events e join memberships m on m.org_id = e.org_id
                 where m.account_id = ${actor.id} and e.actor_id = a.id))`;
  if (!who) throw notFound('Person');
  return who as { id: string; name: string };
}

// ---------- blocks ----------

export async function listBlocks(actor: Actor) {
  return sql`
    select a.id, a.name, a.kind, b.created_at from user_blocks b join accounts a on a.id = b.blocked_id
    where b.account_id = ${actor.id} order by a.name`;
}

export async function block(actor: Actor, accountId: string) {
  if (accountId === actor.id) throw badRequest('You can’t block yourself');
  const who = await visibleAccount(actor, accountId);
  await sql`insert into user_blocks (account_id, blocked_id) values (${actor.id}, ${who.id}) on conflict do nothing`;
  // Their notifications no longer show in the inbox, so they mustn't count as unread or still go out.
  await sql`
    update notifications n set read_at = now() from events e
    where e.id = n.event_id and n.account_id = ${actor.id} and e.actor_id = ${who.id} and n.read_at is null`;
  return { id: who.id, name: who.name, blocked: true };
}

export async function unblock(actor: Actor, accountId: string) {
  await sql`delete from user_blocks where account_id = ${actor.id} and blocked_id = ${accountId}`;
  return { id: accountId, blocked: false };
}

export async function hasBlocked(accountId: string, otherId: string, db: Db = sql) {
  const [row] = await db`select 1 from user_blocks where account_id = ${accountId} and blocked_id = ${otherId}`;
  return !!row;
}

// ---------- reports ----------

export type ReportInput = {
  kind: 'item' | 'comment' | 'person';
  ref?: string;
  commentId?: string;
  accountId?: string;
  reason: (typeof REASONS)[number];
  details?: string;
};

async function subject(actor: Actor, r: ReportInput) {
  if (r.kind === 'item') {
    if (!r.ref) throw badRequest('Give the item’s ref');
    const item = await resolveItem(actor, r.ref);
    return { orgId: item.orgId, itemId: item.id, commentId: null, reportedId: item.createdBy, where: item.ref, excerpt: `${item.title}\n\n${item.body ?? ''}` };
  }
  if (r.kind === 'comment') {
    if (!r.commentId) throw badRequest('Give the comment’s id');
    const [c] = await sql`
      select c.id, c.body, c.author_id, v.id as item_id, v.ref, v.org_id
      from comments c join item_view v on v.id = c.item_id
      join memberships m on m.org_id = v.org_id and m.account_id = ${actor.id}
      where c.id = ${r.commentId}`;
    if (!c) throw notFound('Comment');
    return { orgId: c.orgId, itemId: c.itemId, commentId: c.id, reportedId: c.authorId, where: c.ref, excerpt: c.body };
  }
  if (!r.accountId) throw badRequest('Give the person’s id');
  const who = await visibleAccount(actor, r.accountId);
  return { orgId: null, itemId: null, commentId: null, reportedId: who.id, where: who.name, excerpt: '' };
}

export async function report(actor: Actor, r: ReportInput) {
  const s = await subject(actor, r);
  const details = (r.details ?? '').trim();
  const excerpt = String(s.excerpt).slice(0, 2000);
  return mutate(async (tx) => {
    const [{ n }] = await tx`select count(*)::int as n from reports where reporter_id = ${actor.id} and created_at > now() - interval '1 day'`;
    if (n >= MAX_REPORTS_PER_DAY) throw new HttpError(429, 'That’s a lot of reports for one day. We’ll go through the ones you sent.');
    const [row] = await tx`
      insert into reports (reporter_id, kind, reason, details, org_id, item_id, comment_id, reported_id, excerpt)
      values (${actor.id}, ${r.kind}, ${r.reason}, ${details}, ${s.orgId}, ${s.itemId}, ${s.commentId}, ${s.reportedId}, ${excerpt})
      returning id`;
    const title = `Mustered report: ${r.kind}, ${r.reason}`;
    const text = [
      `Report ${row.id}`,
      `What: ${r.kind} (${s.where})`,
      `Reason: ${r.reason}`,
      `Reported account: ${s.reportedId}`,
      `Reported by: ${actor.id}`,
      ...(details ? ['', 'What they said:', details] : []),
      ...(excerpt ? ['', 'The content:', excerpt] : []),
    ].join('\n');
    afterCommit(tx, () => sendReport(row.id, title, text));
    return { id: row.id as string };
  });
}

/** Tell whoever runs the server. The report is already saved, so a failure is only logged. */
async function sendReport(id: string, title: string, text: string) {
  const { reportsEmail: to, reportsTelegram: tg } = config;
  if (!to && !tg) return console.warn('report', id, 'saved, but neither REPORTS_EMAIL nor Telegram is set, so nobody was told');
  const sent = await Promise.allSettled([
    to ? sendEmail({ to, subject: title, text }) : null,
    // Telegram refuses messages over 4096 characters.
    tg ? telegram(tg.botToken, 'sendMessage', { chat_id: tg.chatId, text: `🚩 ${title}\n\n${text}`.slice(0, 4000), disable_web_page_preview: true }) : null,
  ]);
  for (const s of sent) if (s.status === 'rejected') console.error('report', id, (s.reason as Error).message);
}
