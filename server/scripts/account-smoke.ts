// Sign in with Apple and account deletion, against a running server with DEV_LOGIN=1 and
// APPLE_API_BASE=http://localhost:4566 (this script's fake Apple). Wait 30 s between runs: the server caches Apple's keys. Usage: npx tsx scripts/account-smoke.ts [baseUrl]
import http from 'node:http';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import postgres from 'postgres';

const db = postgres(process.env.DATABASE_URL ?? 'postgres://tasks:tasks@localhost:5434/tasks', { onnotice: () => {} });
const BASE = process.argv[2] ?? 'http://localhost:3000';
const run = Date.now().toString(36);

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: `k-${run}`, alg: 'RS256', use: 'sig' };
const apple = http.createServer((_req, res) => res.setHeader('content-type', 'application/json').end(JSON.stringify({ keys: [jwk] })));
await new Promise<void>((r) => apple.listen(4566, r));

const call = async (method: string, path: string, auth: { key?: string; cookie?: string }, body?: unknown) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(auth.key ? { authorization: `Bearer ${auth.key}` } : {}), ...(auth.cookie ? { cookie: auth.cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] };
};
const ok = async (...a: Parameters<typeof call>) => {
  const r = await call(...a);
  assert.equal(r.status, 200, `${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};
const devLogin = async (name: string) => ({ cookie: (await call('POST', '/auth/dev', {}, { email: `${name.toLowerCase()}-${run}@example.com`, name })).cookie! });

const token = (claims: Record<string, unknown>, o: { aud?: string; iss?: string; exp?: string } = {}) =>
  new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: `k-${run}` }).setIssuer(o.iss ?? 'https://appleid.apple.com').setAudience(o.aud ?? 'dev.mustered.app').setIssuedAt().setExpirationTime(o.exp ?? '5m').sign(privateKey);
const hashed = createHash('sha256').update('n1').digest('hex');
const signIn = async (claims: Record<string, unknown>, o = {}, extra = {}) => call('POST', '/auth/apple', {}, { identityToken: await token({ nonce: hashed, ...claims }, o), nonce: 'n1', ...extra });

// ---- Sign in with Apple ----
const relay = `x${run}@privaterelay.appleid.com`;
const first = await signIn({ sub: `a1-${run}`, email: relay, email_verified: true }, {}, { name: 'Ann Apple' });
assert.equal(first.status, 200, JSON.stringify(first.json));
const ann = { key: first.json.access_token as string };
const annMe = await ok('GET', '/api/me', ann);
assert.equal(annMe.name, 'Ann Apple');
assert.equal(annMe.email, relay);
// Later sign-ins may carry no email; Apple's id is enough.
assert.equal((await ok('GET', '/api/me', { key: (await signIn({ sub: `a1-${run}` })).json.access_token })).id, annMe.id);
// Same verified email as an existing account: the same person. Unverified: refused.
const gina = await devLogin('Gina');
const ginaId = (await ok('GET', '/api/me', gina)).id;
assert.equal((await signIn({ sub: `a2-${run}`, email: `gina-${run}@example.com`, email_verified: false })).status, 403);
assert.equal((await ok('GET', '/api/me', { key: (await signIn({ sub: `a2-${run}`, email: `gina-${run}@example.com`, email_verified: 'true' })).json.access_token })).id, ginaId);
for (const [why, claims, o] of [
  ['another app', {}, { aud: 'com.evil.app' }], ['another issuer', {}, { iss: 'https://evil.example' }], ['expired', {}, { exp: '-1m' }], ['wrong nonce', { nonce: 'other' }, {}],
] as const) assert.equal((await signIn({ sub: `a1-${run}`, email: relay, email_verified: true, ...claims }, o)).status, 401, why);

// ---- account deletion ----
const mark = await devLogin('Mark');
const markId = (await ok('GET', '/api/me', mark)).id;
const [solo, shared] = [`solo-${run}`, `shared-${run}`];
for (const slug of [solo, shared]) {
  await ok('POST', '/api/orgs', ann, { slug, name: slug, starterAgents: slug === solo });
  await ok('POST', `/api/orgs/${slug}/projects`, ann, { name: 'Web', key: 'WEB' });
}
await call('POST', `/api/orgs/${shared}/invites`, ann, { email: `mark-${run}@example.com`, role: 'member' });
const mine = await ok('POST', `/api/projects/${shared}/WEB/items`, ann, { type: 'issue', title: 'Assigned to Ann', assignee: annMe.id });
await ok('POST', `/api/projects/${solo}/WEB/items`, ann, { type: 'issue', title: 'Solo' });
await ok('POST', `/api/comments/${mine.ref}`, ann, { body: 'A comment that stays' });
for (const assignee of [null, annMe.id]) await ok('PATCH', `/api/items/${mine.ref}`, ann, { assignee });
await ok('POST', '/api/me/push-devices', ann, { token: `ExponentPushToken[${run}aaaaaaaa]` });

assert.deepEqual(await ok('GET', '/api/me/deletion', ann), { deletes: [{ name: solo, slug: solo }], handsOver: [{ name: shared, slug: shared, to: 'Mark' }] });
assert.equal((await call('DELETE', '/api/me', ann, { confirm: 'yes' })).status, 400);
await ok('DELETE', '/api/me', ann, { confirm: 'DELETE' });

assert.equal((await call('GET', '/api/me', ann)).status, 401, 'the key stops working');
assert.equal((await db`select 1 from orgs where slug = ${solo}`).length, 0, 'an organization with nobody else goes too');
const org = await ok('GET', `/api/orgs/${shared}`, mark);
assert.equal(org.members.find((m: any) => m.id === markId).role, 'owner', 'the heir owns it');
assert.ok(!org.members.some((m: any) => m.id === annMe.id));
const item = await ok('GET', `/api/items/${mine.ref}`, mark);
assert.equal(item.assigneeId ?? null, null, 'open work is unassigned');
const text = JSON.stringify([item, await ok('GET', `/api/projects/${shared}/WEB/timeline`, mark)]);
assert.ok(text.includes('A comment that stays') && text.includes('Deleted user'));
const [acct] = await db`select * from accounts where id = ${annMe.id}`;
assert.ok(!acct.email && !acct.apple_sub && acct.name === 'Deleted user');
const leftovers = await db`select (select count(*) from push_devices where account_id = ${annMe.id})::int + (select count(*) from api_keys where account_id = ${annMe.id})::int as n`;
assert.equal(leftovers[0].n, 0);
assert.equal((await db`select 1 from events where data::text like ${'%Ann Apple%'} and created_at > now() - interval '5 minutes' and org_id = ${org.id ?? org.org?.id}`).length, 0, 'no name left in history');
// The same Apple ID starts over with a new account.
const again = await signIn({ sub: `a1-${run}`, email: relay, email_verified: true });
assert.notEqual((await ok('GET', '/api/me', { key: again.json.access_token })).id, annMe.id);

console.log('account smoke: ok');
await db.end();
apple.close();
process.exit(0);
