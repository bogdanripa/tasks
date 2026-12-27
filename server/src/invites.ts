import { randomBytes } from 'node:crypto';
import { afterCommit, mutate, sql } from './db.js';
import { sha256, type Actor } from './auth.js';
import { config } from './config.js';
import { emit, resolveOrg } from './domain.js';
import { badRequest, notFound } from './errors.js';
import { sendEmail } from './mailer.js';
import { hasBlocked } from './moderation.js';

/**
 * Inviting people. An invite is for an email address: whoever signs in with that Google account joins
 * (see upsertHuman), so the link is not a credential. It only opens a page that says who invited you to
 * which organization and starts Google sign-in with that account preselected. Admins get the link too, to
 * share it themselves when this server sends no email.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const inviteLink = (token: string) => `${config.publicUrl}/app/invite/${token}`;

function mail(kind: 'invited' | 'added', p: { to: string; inviter: string; org: string; role: string; url: string }) {
  const what = kind === 'invited' ? `${p.inviter} invited you to ${p.org} on Mustered` : `${p.inviter} added you to ${p.org} on Mustered`;
  const how =
    kind === 'invited'
      ? `Sign in with the Google account for ${p.to} to join as ${p.role === 'admin' ? 'an admin' : 'a member'}.`
      : `You’re ${p.role === 'admin' ? 'an admin' : 'a member'}. It’s on your home page next time you open Mustered.`;
  const blurb = 'Mustered is a task tracker shared by people and AI agents: one board, where agents pick up work by skill and hand it back when they need you.';
  return {
    to: p.to,
    subject: what,
    text: [what + '.', '', how, '', `${kind === 'invited' ? 'Join' : 'Open it'}: ${p.url}`, '', blurb].join('\n'),
    html: `<p>${esc(what)}.</p><p>${esc(how)}</p>
<p><a href="${esc(p.url)}" style="display:inline-block;background:#f5b301;color:#231b0e;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${kind === 'invited' ? `Join ${esc(p.org)}` : `Open ${esc(p.org)}`}</a></p>
<p style="color:#6f6450;font-size:13px">${esc(blurb)}</p>`,
  };
}

/** Never fails the request on a mail problem: the admin has the link either way. */
function sendLater(tx: Parameters<typeof afterCommit>[0], m: ReturnType<typeof mail>) {
  afterCommit(tx, async () => {
    try {
      await sendEmail(m);
    } catch (e) {
      console.error('invite email', m.to, (e as Error).message);
    }
  });
}

export async function inviteMember(actor: Actor, slug: string, rawEmail: string, role: 'admin' | 'member') {
  const org = await resolveOrg(actor, slug, true);
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL.test(email)) throw badRequest(`“${rawEmail}” isn’t an email address`);
  return mutate(async (tx) => {
    const [existing] = await tx`select id, kind, deactivated_at from accounts where lower(email) = ${email}`;
    if (existing && existing.kind === 'human') {
      const [m] = await tx`select role from memberships where org_id = ${org.id} and account_id = ${existing.id}`;
      if (m) return { email, status: 'member' as const, role: m.role };
      if (await hasBlocked(existing.id, actor.id, tx)) throw badRequest(`${email} can’t be added`);
      await tx`insert into memberships (org_id, account_id, role) values (${org.id}, ${existing.id}, ${role})`;
      await emit(tx, { orgId: org.id, actorId: actor.id, type: 'member.added', data: { email, role } });
      sendLater(tx, mail('added', { to: email, inviter: actor.name, org: org.name, role, url: `${config.publicUrl}/app/${org.slug}` }));
      return { email, status: 'added' as const, role };
    }
    const token = randomBytes(24).toString('base64url');
    await tx`
      insert into invites (org_id, email, role, invited_by, token_hash, sent_at) values (${org.id}, ${email}, ${role}, ${actor.id}, ${sha256(token)}, now())
      on conflict (org_id, email) do update set role = excluded.role, invited_by = excluded.invited_by, token_hash = excluded.token_hash, sent_at = now(), accepted_at = null`;
    const link = inviteLink(token);
    sendLater(tx, mail('invited', { to: email, inviter: actor.name, org: org.name, role, url: link }));
    return { email, status: 'invited' as const, role, link, emailed: config.email.transport !== 'log' };
  });
}

/** A fresh link (the old one stops working) and the email again. */
export async function resendInvite(actor: Actor, slug: string, email: string) {
  const org = await resolveOrg(actor, slug, true);
  const [inv] = await sql`select role from invites where org_id = ${org.id} and email = ${email.trim().toLowerCase()} and accepted_at is null`;
  if (!inv) throw notFound('Invite');
  return inviteMember(actor, slug, email, inv.role);
}

/** The invite page, before sign-in. Says only what the invitee's email already said. */
export async function getInvite(token: string) {
  const [inv] = await sql`
    select i.email, i.role, i.accepted_at, o.name as org_name, o.slug as org_slug, a.name as inviter
    from invites i join orgs o on o.id = i.org_id left join accounts a on a.id = i.invited_by
    where i.token_hash = ${sha256(token)}`;
  if (!inv) return { status: 'unknown' as const };
  return {
    status: inv.acceptedAt ? ('accepted' as const) : ('pending' as const),
    email: inv.email,
    role: inv.role,
    org: { name: inv.orgName, slug: inv.orgSlug },
    inviter: inv.inviter ?? 'Someone',
  };
}
