import { afterCommit, mutate, sql, type Db } from './db.js';
import type { Actor } from './auth.js';
import { revokeToken } from './apple.js';
import { decrypt } from './crypto.js';
import { emit, eraseOrg, unassignAll } from './domain.js';
import { badRequest, forbidden } from './errors.js';

/**
 * Deleting your own account, at once and for good. Personal data and access go; what you wrote in
 * organizations that other people still use stays, signed "Deleted user". Organizations where you are the
 * only person are deleted. Where you are the only owner, the longest-standing admin (or else member) takes over.
 */

type Plan = { deletes: { id: string; name: string; slug: string }[]; handsOver: { id: string; name: string; slug: string; heirId: string; heirName: string }[] };

async function plan(db: Db, accountId: string): Promise<Plan> {
  const orgs = await db`
    select o.id, o.name, o.slug, m.role,
           exists (select 1 from memberships x where x.org_id = o.id and x.role = 'owner' and x.account_id <> ${accountId}) as other_owner,
           heir.id as heir_id, heir.name as heir_name
    from memberships m join orgs o on o.id = m.org_id
    left join lateral (
      select a.id, a.name from memberships x join accounts a on a.id = x.account_id
      where x.org_id = o.id and a.kind = 'human' and a.id <> ${accountId}
      order by array_position(array['owner', 'admin', 'member'], x.role), x.created_at limit 1
    ) heir on true
    where m.account_id = ${accountId} order by o.name`;
  const pick = (o: any) => ({ id: o.id as string, name: o.name as string, slug: o.slug as string });
  return {
    deletes: orgs.filter((o) => !o.heirId).map(pick),
    handsOver: orgs.filter((o) => o.heirId && o.role === 'owner' && !o.otherOwner).map((o) => ({ ...pick(o), heirId: o.heirId, heirName: o.heirName })),
  };
}

function requireHuman(actor: Actor) {
  if (actor.kind !== 'human') throw forbidden('Only people can delete their own account; admins delete agents on the organization page');
}

/** What deleting would do, to show before asking. */
export async function deletionPlan(actor: Actor) {
  requireHuman(actor);
  const p = await plan(sql, actor.id);
  return {
    deletes: p.deletes.map(({ name, slug }) => ({ name, slug })),
    handsOver: p.handsOver.map(({ name, slug, heirName }) => ({ name, slug, to: heirName })),
  };
}

export async function deleteAccount(actor: Actor, confirm: string) {
  requireHuman(actor);
  if (confirm !== 'DELETE') throw badRequest('Send confirm: "DELETE" to delete your account');
  await mutate(async (tx) => {
    const [me] = await tx`select id, name, email, apple_refresh_token_enc from accounts where id = ${actor.id} for update`;
    const { deletes, handsOver } = await plan(tx, actor.id);
    for (const o of handsOver) await tx`update memberships set role = 'owner' where org_id = ${o.id} and account_id = ${o.heirId}`;
    for (const o of deletes) await eraseOrg(tx, o.id);

    // Leave the remaining organizations; open work there goes back to be picked up by someone else.
    const left = await tx`delete from memberships where account_id = ${me.id} returning org_id`;
    // Renamed first, so nothing recorded from here on carries the person's name.
    await tx`
      update accounts set name = 'Deleted user', email = null, google_sub = null, apple_sub = null, apple_refresh_token_enc = null,
        avatar_url = null, timezone = null, telegram_bot_token_enc = null, telegram_chat_id = null, terms_accepted_at = null, terms_version = null, deactivated_at = now()
      where id = ${me.id}`;
    const ghost = { ...actor, name: 'Deleted user', email: null };
    for (const { orgId } of left) {
      const unassigned = await unassignAll(tx, ghost, orgId, me.id, 'Deleted user');
      await emit(tx, { orgId, actorId: me.id, type: 'member.left', data: { accountId: me.id, name: 'Deleted user', unassigned } });
    }

    for (const table of ['sessions', 'api_keys', 'push_devices', 'email_prefs', 'email_sends', 'digest_cursors', 'oauth_codes', 'notifications', 'user_blocks'])
      await tx`delete from ${tx(table)} where account_id = ${me.id}`;
    if (me.email) {
      await tx`delete from invites where email = ${me.email.toLowerCase()}`;
      await tx`update events set data = data - 'email' where data->>'email' = ${me.email.toLowerCase()}`;
    }
    await tx`update events set data = jsonb_set(data, '{name}', '"Deleted user"') where data->>'accountId' = ${me.id} and data ? 'name'`;

    // Assignment history names people: the first assignee, then changes as [from, to].
    await tx`
      update events set data = jsonb_set(data, '{assignee}', '"Deleted user"')
      where org_id in (select unnest(${left.map((o) => o.orgId)}::uuid[])) and data->>'assignee' = ${me.name}`;
    for (const i of [0, 1])
      await tx`
        update events set data = jsonb_set(data, ${['changes', 'assignee', String(i)]}, '"Deleted user"')
        where org_id in (select unnest(${left.map((o) => o.orgId)}::uuid[])) and data->'changes'->'assignee'->>${i}::int = ${me.name}`;

    if (me.appleRefreshTokenEnc) {
      const token = decrypt(me.appleRefreshTokenEnc);
      afterCommit(tx, () => revokeToken(token));
    }
  });
  return { ok: true };
}
