// Mentions, priorities and due dates, against a running server with DEV_LOGIN=1.
// Usage: npx tsx scripts/planning-smoke.ts [baseUrl]
import assert from 'node:assert/strict';
import postgres from 'postgres';

const db = postgres(process.env.DATABASE_URL ?? 'postgres://tasks:tasks@localhost:5434/tasks', { onnotice: () => {} });
const BASE = process.argv[2] ?? 'http://localhost:3000';
const run = Date.now().toString(36);

type Auth = { cookie?: string; authorization?: string };
const call = async (method: string, path: string, auth: Auth, body?: unknown) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(auth as Record<string, string>) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] };
};
const ok = async (...a: Parameters<typeof call>) => {
  const r = await call(...a);
  assert.equal(r.status, 200, `${a[0]} ${a[1]} → ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};
const email = (name: string) => `${name.toLowerCase().replace(/\W/g, '')}-${run}@example.com`;
const login = async (name: string) => {
  const auth = { cookie: (await call('POST', '/auth/dev', {}, { email: email(name), name })).cookie! };
  return { auth, id: (await ok('GET', '/api/me', auth)).id as string };
};
/** What's unread in someone's inbox, oldest first, then marked read. */
const news = async (auth: Auth) => {
  const rows = await ok('GET', '/api/inbox?limit=50', auth);
  await ok('POST', '/api/inbox/read', auth, { ids: 'all' });
  return rows.filter((n: any) => !n.readAt).reverse().map((n: any) => `${n.reason} ${n.itemRef.split('-').pop()}`);
};

const [ann, bob, cat, out] = [await login('Ann Lee'), await login('Bob'), await login('Cat'), await login('Outsider')];
const slug = `plan-${run}`;
await ok('POST', '/api/orgs', ann.auth, { slug, name: 'Plan', starterAgents: false });
await ok('POST', `/api/orgs/${slug}/projects`, ann.auth, { name: 'Web', key: 'WEB' });
for (const n of ['Bob', 'Cat']) await ok('POST', `/api/orgs/${slug}/invites`, ann.auth, { email: email(n), role: 'member' });
const agent = await ok('POST', `/api/orgs/${slug}/agents`, ann.auth, { name: `bot-${run}`, webhookUrl: 'http://localhost:9/none' });
const bot = { authorization: `Bearer ${agent.key.key}` };
const create = (body: object) => ok('POST', `/api/projects/${slug}/WEB/items`, ann.auth, { type: 'issue', ...body });
const deliveries = (ref: string) => db`
  select n.reason, n.delivery_status from notifications n join item_view v on v.id = n.item_id
  where v.ref = ${ref} and n.account_id = ${agent.agent.id} order by n.id`.then((r) => r.map((x) => `${x.reason}:${x.delivery_status ?? '-'}`));

// ---- mentions ----
const { ref } = await create({ title: 'First', body: 'Ask @bob about it', assignee: bob.id });
assert.deepEqual(await news(bob.auth), ['assigned 1'], 'one notification: the assignment says more than the mention');
await ok('POST', `/api/comments/${ref}`, bob.auth, { body: '@Cat and @Outsider, look? `@Ann Lee`' });
assert.deepEqual(await news(cat.auth), ['mentioned 1'], 'neither the assignee nor the creator');
assert.deepEqual(await news(ann.auth), ['commented 1'], 'a mention in code is not one');
assert.deepEqual(await news(out.auth), [], 'not a member');
await ok('POST', `/api/comments/${ref}`, bob.auth, { body: 'Thanks @ann, @Bob' });
assert.deepEqual(await news(ann.auth), ['mentioned 1'], 'mentioned wins over commented');
assert.deepEqual(await news(bob.auth), [], 'mentioning yourself is silent');
await ok('PATCH', `/api/items/${ref}`, ann.auth, { body: 'Ask @bob or @cat about it' });
assert.deepEqual(await news(cat.auth), ['mentioned 1'], 'newly added to the description');
await ok('PATCH', `/api/items/${ref}`, ann.auth, { body: 'Ask @bob or @cat about all of it' });
assert.deepEqual(await news(cat.auth), [], 'already mentioned before the edit');
assert.deepEqual(await news(bob.auth), ['updated 1', 'updated 1']);
await ok('PUT', `/api/me/blocks/${ann.id}`, cat.auth);
await ok('POST', `/api/comments/${ref}`, ann.auth, { body: '@cat!' });
assert.deepEqual(await news(cat.auth), [], 'blocked');
console.log('✓ mentions: comments and descriptions, members only, once per person, not in code, not from someone blocked');

const forBot = await create({ title: 'For the bot' });
await ok('POST', `/api/comments/${forBot.ref}`, bot, { body: `@Ann Lee which one?` });
assert.deepEqual(await news(ann.auth), ['mentioned 2']);
await ok('POST', `/api/comments/${forBot.ref}`, ann.auth, { body: `@bot-${run} the blue one` });
assert.equal((await deliveries(forBot.ref))[0], 'mentioned:pending', 'a person mentioning an agent reaches its webhook');
const other = await ok('POST', `/api/orgs/${slug}/agents`, ann.auth, { name: `other-${run}` });
await ok('POST', `/api/comments/${forBot.ref}`, { authorization: `Bearer ${other.key.key}` }, { body: `@bot-${run} noted` });
assert.deepEqual(await deliveries(forBot.ref), ['mentioned:pending', 'mentioned:-'], 'agents don’t wake each other with mentions');
console.log('✓ mentions and agents');

// ---- priority and due dates ----
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const dated = await create({ title: 'Dated', priority: 'high', dueOn: '2030-02-28' });
let item = (await ok('GET', `/api/items/${dated.ref}`, ann.auth)).item;
assert.deepEqual([item.priority, item.dueOn], ['high', '2030-02-28'], 'the day comes back as written');
await ok('PATCH', `/api/items/${dated.ref}`, ann.auth, { title: 'Still dated' });
await ok('PATCH', `/api/items/${dated.ref}`, ann.auth, { dueOn: '2030-03-01' });
let detail = await ok('GET', `/api/items/${dated.ref}`, ann.auth);
assert.deepEqual([detail.item.priority, detail.item.dueOn], ['high', '2030-03-01']);
assert.deepEqual(detail.history[0].data.changes, { dueOn: ['2030-02-28', '2030-03-01'] });
await ok('PATCH', `/api/items/${dated.ref}`, ann.auth, { priority: null, dueOn: null });
item = (await ok('GET', `/api/items/${dated.ref}`, ann.auth)).item;
assert.deepEqual([item.priority, item.dueOn], [null, null], 'cleared');
for (const bad of [{ priority: 'asap' }, { dueOn: '2030-02-30' }, { dueOn: 'tomorrow' }]) {
  assert.equal((await call('PATCH', `/api/items/${dated.ref}`, ann.auth, bad)).status, 400, JSON.stringify(bad));
}

const mine = async () => (await ok('GET', '/api/work?assignee=me', cat.auth)).items.map((i: any) => i.title);
await create({ title: 'later', assignee: cat.id, dueOn: day(60) });
await create({ title: 'urgent', assignee: cat.id, priority: 'urgent' });
await create({ title: 'soon', assignee: cat.id, dueOn: day(2), priority: 'low' });
await create({ title: 'overdue', assignee: cat.id, dueOn: day(-3) });
await create({ title: 'low', assignee: cat.id, priority: 'low' });
await create({ title: 'plain', assignee: cat.id });
assert.deepEqual(await mine(), ['overdue', 'soon', 'urgent', 'low', 'plain', 'later'], 'due soon, then priority, then latest');

const planned = await create({ title: 'Agent work', assignee: agent.agent.id });
await ok('PATCH', `/api/items/${planned.ref}`, ann.auth, { priority: 'urgent', dueOn: day(1) });
await ok('PATCH', `/api/items/${planned.ref}`, ann.auth, { title: 'Agent work, renamed', priority: 'low' });
assert.deepEqual(await deliveries(planned.ref), ['assigned:pending', 'updated:-', 'updated:pending'], 'planning alone doesn’t start an agent');

const rpc = async (name: string, args: object) => {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...bot },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const { result } = (await res.json()) as any;
  return result.isError ? result.content[0].text : JSON.parse(result.content[0].text);
};
let made = await rpc('create_issue', { project: `${slug}/WEB`, title: 'From MCP', priority: 'Urgent', due_on: '2030-01-05' });
assert.deepEqual([made.priority, made.dueOn], ['urgent', '2030-01-05']);
made = await rpc('update_item', { ref: made.ref, title: 'From MCP, still' });
assert.deepEqual([made.priority, made.dueOn], ['urgent', '2030-01-05'], 'left alone');
made = await rpc('update_item', { ref: made.ref, priority: '', due_on: '' });
assert.deepEqual([made.priority, made.dueOn], [null, null]);
assert.match(await rpc('update_item', { ref: made.ref, priority: 'asap' }), /Unknown priority/);
console.log('✓ priority and due date: set, change, clear, invalid, order of work, agents left alone, MCP');

await db.end();
console.log('\nall planning checks passed');
