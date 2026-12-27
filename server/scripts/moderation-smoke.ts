// Terms of use, reports and blocks, against a running server with DEV_LOGIN=1.
// Usage: npx tsx scripts/moderation-smoke.ts [baseUrl]
// Give both this and the server TELEGRAM_BOT_TOKEN=test TELEGRAM_CHAT_ID=42, and the server
// TELEGRAM_API_BASE=http://localhost:4564, to also check that reports reach Telegram.
import assert from 'node:assert/strict';
import http from 'node:http';
import postgres from 'postgres';

const db = postgres(process.env.DATABASE_URL ?? 'postgres://tasks:tasks@localhost:5434/tasks', { onnotice: () => {} });
const BASE = process.argv[2] ?? 'http://localhost:3000';
const run = Date.now().toString(36);

type Auth = { cookie: string };
const call = async (method: string, path: string, auth?: Auth, body?: unknown) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(auth ? { cookie: auth.cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] };
};
const ok = async (...a: Parameters<typeof call>) => {
  const r = await call(...a);
  assert.equal(r.status, 200, `${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};
const email = (name: string) => `${name.toLowerCase()}-${run}@example.com`;
const login = async (name: string) => {
  const auth = { cookie: (await call('POST', '/auth/dev', undefined, { email: email(name), name })).cookie! };
  return { ...auth, id: (await ok('GET', '/api/me', auth)).id as string };
};

const [ann, bob, eve] = [await login('Ann'), await login('Bob'), await login('Eve')];

// ---- terms ----
assert.equal((await ok('GET', '/api/me', ann)).termsAccepted, false);
await ok('POST', '/api/me/terms', ann);
assert.equal((await ok('GET', '/api/me', ann)).termsAccepted, true);
assert.equal((await ok('GET', '/api/me', bob)).termsAccepted, false, 'only for the person who accepted');

// ---- blocking ----
const slug = `mod-${run}`;
await ok('POST', '/api/orgs', ann, { slug, name: 'Mod', starterAgents: false });
await ok('POST', `/api/orgs/${slug}/projects`, ann, { name: 'Web', key: 'WEB' });
await ok('POST', `/api/orgs/${slug}/invites`, ann, { email: email('Bob'), role: 'member' });
const { ref } = await ok('POST', `/api/projects/${slug}/WEB/items`, ann, { type: 'issue', title: 'Ann’s issue', assignee: ann.id });
const c1 = await ok('POST', `/api/comments/${ref}`, bob, { body: 'First from Bob' });
assert.equal((await ok('GET', '/api/me', ann)).unread, 1);

assert.equal((await call('PUT', `/api/me/blocks/${eve.id}`, ann)).status, 404, 'strangers’ accounts aren’t revealed');
assert.equal((await call('PUT', `/api/me/blocks/${ann.id}`, ann)).status, 400);
await ok('PUT', `/api/me/blocks/${bob.id}`, ann);
await ok('PUT', `/api/me/blocks/${bob.id}`, ann);
assert.deepEqual((await ok('GET', '/api/me/blocks', ann)).map((b: any) => b.id), [bob.id]);
await ok('POST', `/api/comments/${ref}`, bob, { body: 'Second from Bob' });
assert.equal((await ok('GET', '/api/me', ann)).unread, 0, 'nothing from Bob waits, old or new');
assert.ok(!(await ok('GET', '/api/inbox', ann)).some((n: any) => n.actorId === bob.id));
const seen = (await ok('GET', `/api/items/${ref}`, ann)).comments;
assert.ok(seen.length === 2 && seen.every((c: any) => c.authorBlocked));
assert.ok((await ok('GET', `/api/items/${ref}`, bob)).comments.every((c: any) => !c.authorBlocked), 'Bob isn’t told');
const bobs = `bob-${run}`;
await ok('POST', '/api/orgs', bob, { slug: bobs, name: 'Bob’s', starterAgents: false });
assert.equal((await call('POST', `/api/orgs/${bobs}/invites`, bob, { email: email('Ann'), role: 'member' })).status, 400, 'a blocked person can’t add you');
await ok('DELETE', `/api/me/blocks/${bob.id}`, ann);
await ok('POST', `/api/comments/${ref}`, bob, { body: 'Third from Bob' });
assert.equal((await ok('GET', '/api/me', ann)).unread, 1, 'back after unblocking');

// ---- reports ----
const messages: { chat_id: string; text: string }[] = [];
const telegram = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    messages.push(JSON.parse(body));
    res.end(JSON.stringify({ ok: true }));
  });
});
if (process.env.TELEGRAM_BOT_TOKEN) await new Promise<void>((r) => telegram.listen(4564, r));
const rep = await ok('POST', '/api/reports', ann, { kind: 'comment', commentId: c1.id, reason: 'harassment', details: 'Please look' });
const [row] = await db`select * from reports where id = ${rep.id}`;
assert.equal(row.reported_id, bob.id);
if (telegram.listening) {
  for (let i = 0; i < 50 && !messages.length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(messages[0]?.chat_id, '42');
  assert.match(messages[0].text, /comment, harassment[\s\S]*Please look[\s\S]*First from Bob/);
}
assert.equal(row.excerpt, 'First from Bob');
await ok('POST', '/api/reports', bob, { kind: 'item', ref, reason: 'spam' });
await ok('POST', '/api/reports', ann, { kind: 'person', accountId: bob.id, reason: 'other' });
assert.equal((await call('POST', '/api/reports', eve, { kind: 'comment', commentId: c1.id, reason: 'spam' })).status, 404, 'only what you can see');
assert.equal((await call('POST', '/api/reports', eve, { kind: 'item', ref, reason: 'spam' })).status, 404);
assert.equal((await call('POST', '/api/reports', eve, { kind: 'person', accountId: ann.id, reason: 'spam' })).status, 404);
assert.equal((await call('POST', '/api/reports', ann, { kind: 'item', ref, reason: 'nope' })).status, 400);
assert.equal((await call('POST', '/api/reports', undefined, { kind: 'item', ref, reason: 'spam' })).status, 401);

// Deleting the organization keeps the report and its copy of the content.
await ok('DELETE', `/api/orgs/${slug}`, ann, { confirm: slug });
assert.equal((await db`select 1 from reports where id = ${rep.id} and comment_id is null and excerpt = 'First from Bob'`).length, 1);
// A suspended account is locked out, also after signing in again.
await db`update accounts set deactivated_at = now() where id = ${eve.id}`;
assert.equal((await call('GET', '/api/me', eve)).status, 401);
// Deleting your account removes your blocks.
await ok('DELETE', '/api/me', ann, { confirm: 'DELETE' });
assert.equal((await db`select 1 from user_blocks where account_id = ${ann.id}`).length, 0);

console.log('moderation smoke: ok');
telegram.close();
await db.end();
