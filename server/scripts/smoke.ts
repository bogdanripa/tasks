// End-to-end smoke test against a running server with DEV_LOGIN=1.
// Usage: npx tsx scripts/smoke.ts [baseUrl]
import http from 'node:http';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import postgres from 'postgres';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

// Direct DB access, only to simulate time passing for the scheduler.
const db = postgres(process.env.DATABASE_URL ?? 'postgres://tasks:tasks@localhost:5434/tasks', { onnotice: () => {} });

const BASE = process.argv[2] ?? 'http://localhost:3000';
const run = Date.now().toString(36);
let cookie = '';

async function api(method: string, path: string, body?: unknown, bearer?: string) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}` } : { cookie }),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json as any;
}

let rpcId = 0;
async function mcp(key: string, name: string, args: Record<string, unknown> = {}) {
  const res = await fetch(BASE + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
  });
  const json = (await res.json()) as any;
  if (json.error) throw new Error(`mcp ${name}: ${JSON.stringify(json.error)}`);
  const text = json.result.content[0].text;
  if (json.result.isError) throw new Error(`mcp ${name}: ${text}`);
  try { return JSON.parse(text); } catch { return text; }
}

// Local webhook receiver that verifies signatures.
const received: any[] = [];
let secret = '';
const hook = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const sig = 'sha256=' + createHmac('sha256', secret).update(`${req.headers['x-tasks-timestamp']}.${body}`).digest('hex');
    assert.equal(req.headers['x-tasks-signature'], sig, 'webhook signature');
    received.push(JSON.parse(body));
    res.end('ok');
  });
});
await new Promise<void>((r) => hook.listen(4555, r));
const waitFor = async (pred: () => boolean, what: string) => {
  for (let i = 0; i < 50 && !pred(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(pred(), `timed out waiting for ${what}`);
};

// Human signs in, creates an org and two projects.
await api('POST', '/auth/dev', { email: `alice-${run}@example.com`, name: 'Alice' });
const aliceCookieForSettings = cookie;
const org = `acme-${run}`;
await api('POST', '/api/orgs', { slug: org, name: 'Acme', starterAgents: false });
await api('POST', `/api/orgs/${org}/projects`, { key: 'WEB', name: 'Website' });
await api('POST', `/api/orgs/${org}/projects`, { key: 'API', name: 'Backend' });
// Keys default to the first three letters of the name, taking the next free variant on collision.
assert.equal((await api('POST', `/api/orgs/${org}/projects`, { name: 'Marketing site' })).key, 'MAR');
assert.equal((await api('POST', `/api/orgs/${org}/projects`, { name: 'Website v2' })).key, 'WEB2');
assert.equal((await api('POST', `/api/orgs/${org}/projects`, { name: '3D renders' })).key, 'DRE');
// Agents that Tasks runs or starts need a project repository (tested with GitHub below). Projects the other
// tests use get a placeholder: without the org's GitHub installation, runs don't get repository access.
const placeholderRepo = (o: string, key: string) =>
  db`update projects p set github_repo = 'octo/placeholder' from orgs where orgs.id = p.org_id and orgs.slug = ${o} and p.key = ${key}`;
for (const key of ['WEB', 'API', 'MAR', 'WEB2']) await placeholderRepo(org, key);
console.log('✓ default project keys: MAR, WEB2, DRE');

// Two agents: one with a webhook, one that long-polls via MCP.
const hooked = await api('POST', `/api/orgs/${org}/agents`, { name: `builder-${run}`, webhookUrl: 'http://localhost:4555/hook' });
secret = hooked.agent.webhookSecret;
const poller = await api('POST', `/api/orgs/${org}/agents`, { name: `backend-${run}` });

// Issue + task assigned to the webhook agent → ping.
const issue = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Signup page is slow' });
assert.equal(issue.ref, `${org}/WEB-1`);
const task = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', title: 'Profile signup page', parent: issue.ref, assignee: hooked.agent.id, status: 'Todo' });
await waitFor(() => received.length > 0, 'webhook');
assert.equal(received[0].reason, 'assigned');
assert.equal(received[0].item.ref, task.ref);
console.log('✓ webhook ping on assignment', received[0].item.ref);

// Tasks require an issue parent.
await assert.rejects(api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', title: 'orphan' }), /must belong to an issue/);

// Webhook agent works through MCP: reads inbox, raises a cross-project issue triggered by its task, assigns it to the poller.
const who = await mcp(hooked.key.key, 'whoami');
assert.equal(who.kind, 'agent');
const inbox = await mcp(hooked.key.key, 'get_inbox', { mark_read: true });
assert.equal(inbox[0].itemRef, task.ref);

const waiting = mcp(poller.key.key, 'wait_for_work', { timeout_seconds: 10 });
await new Promise((r) => setTimeout(r, 300));
const apiIssue = await mcp(hooked.key.key, 'create_issue', {
  project: `${org}/API`, title: 'Signup endpoint does N+1 queries', triggered_by: task.ref, assignee: `backend-${run}`,
});
const woke = await waiting;
assert.equal(woke[0].itemRef, apiIssue.ref);
console.log('✓ long-poll woke on cross-project assignment', apiIssue.ref);

await mcp(hooked.key.key, 'link_items', { from: apiIssue.ref, to: task.ref, kind: 'blocks' });
await mcp(hooked.key.key, 'update_item', { ref: task.ref, status: 'In progress' });

// Poller finishes the backend issue → webhook agent is told it's unblocked and its triggered item is done.
await mcp(poller.key.key, 'comment', { ref: apiIssue.ref, body: 'Batched the queries.' });
received.length = 0;
await mcp(poller.key.key, 'update_item', { ref: apiIssue.ref, status: 'Done' });
await waitFor(() => received.some((r) => r.reason === 'unblocked'), 'unblocked ping');
console.log('✓ unblocked ping:', received.map((r) => r.reason).join(', '));

// Agent finishes the last task → issue owner (Alice, who created it) gets all_tasks_done in her inbox.
await mcp(hooked.key.key, 'update_item', { ref: task.ref, status: 'Done' });
const aliceInbox = await api('GET', '/api/inbox?unread=1');
assert.ok(aliceInbox.some((n: any) => n.reason === 'all_tasks_done'), 'all_tasks_done in Alice inbox');
console.log('✓ issue owner notified when all tasks are done');

// History + links + timeline.
const detail = await api('GET', `/api/items/${task.ref}`);
assert.deepEqual(detail.links.map((l: any) => l.kind).sort(), ['blocks', 'triggered']);
assert.ok(detail.history.length >= 4);
const tl = await mcp(hooked.key.key, 'project_timeline', { project: `${org}/API` });
assert.ok(tl.some((e: any) => e.type === 'link.created' && e.data.kind === 'triggered'));
console.log('✓ history', detail.history.length, 'events; API timeline', tl.length, 'events');

// Triggered links are permanent.
const trig = detail.links.find((l: any) => l.kind === 'triggered');
await assert.rejects(api('DELETE', `/api/links/${trig.id}`), /permanent/);

// ---- Routine agents: one run at a time, queued updates, 429 pause, run token, run finishes on status ----
const fires: { auth: string; beta: string; text: string }[] = [];
let respond429 = 0;
let respond500 = 0;
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    // Only this run's routine: leftovers from earlier (crashed) runs must not count.
    if (req.url !== `/v1/claude_code/routines/trig_${run}/fire`) {
      res.writeHead(404);
      return res.end();
    }
    if (respond500 > 0) {
      respond500--;
      res.writeHead(500);
      return res.end();
    }
    if (respond429 > 0) {
      respond429--;
      res.writeHead(429, { 'retry-after': '1', 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'rate limited' } }));
    }
    fires.push({ auth: String(req.headers.authorization), beta: String(req.headers['anthropic-beta']), text: JSON.parse(body).text });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'routine_fire', claude_code_session_url: `https://claude.ai/code/session_${fires.length}` }));
  });
});
await new Promise<void>((r) => fake.listen(4556, r));
const tokenOf = (text: string) => /TASKS_TOKEN=(tsk_\S+)/.exec(text)![1];

const rAgent = await api('POST', `/api/orgs/${org}/agents`, { name: `pironman-${run}` });
await api('PATCH', `/api/agents/${rAgent.agent.id}`, { routineUrl: `http://localhost:4556/v1/claude_code/routines/trig_${run}/fire`, routineToken: 'sk-ant-oat01-test-token' });
await assert.rejects(api('PATCH', `/api/agents/${rAgent.agent.id}`, { routineUrl: 'https://evil.example.com/fire' }), /must look like/);

const opsRoot = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Pi housekeeping' });
// Guidelines (project and org) travel with every run.
await api('PATCH', `/api/projects/${org}/WEB`, { guidelines: 'Run the smoke test before Done.' });
await api('PATCH', `/api/orgs/${org}`, { guidelines: 'Be kind to the Pi.' });
assert.equal((await api('GET', `/api/items/${opsRoot.ref}`)).project.guidelines, 'Run the smoke test before Done.');

// Backlog is parked: assigning there doesn't start a run; moving it out does.
const parkedTask = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Someday: tidy crontab', assignee: rAgent.agent.id, status: 'Backlog' });
assert.equal((await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'No status given' })).status, 'Todo', 'new items skip Backlog by default');
await api('POST', `/api/comments/${parkedTask.ref}`, { body: 'no rush' });
await new Promise((r) => setTimeout(r, 2500));
assert.equal(fires.length, 0, 'no run for an item in Backlog');
const skipped = (await api('GET', `/api/agents/${rAgent.agent.id}`)).deliveries.filter((n: any) => n.lastError === 'in backlog');
assert.equal(skipped.length, 2);
await api('PATCH', `/api/items/${parkedTask.ref}`, { status: 'Todo' });
await waitFor(() => fires.length === 1, 'run once the item leaves Backlog');
assert.match(fires[0].text, /moved it from Backlog to Todo/);
// The payload tells the agent to move it to the working column first; doing so doesn't end the run.
assert.match(fires[0].text, /Move the task to "In progress" first.*\n\s+curl -s -X PATCH .* -d '\{"status":"In progress"\}' \$TASKS\/api\/items\//);
assert.ok(fires[0].text.indexOf('export TASKS=') < fires[0].text.indexOf('How to work'), 'setup comes first');
assert.match(fires[0].text, /Project guidelines \(Website\):\nRun the smoke test before Done\./);
assert.match(fires[0].text, /Organization guidelines:\nBe kind to the Pi\./);
assert.match(fires[0].text, /hard limits win, then the project guidelines, then the organization guidelines/);
assert.match(fires[0].text, new RegExp(`Team, by skill:\\n(- .*\\n)*- \\(no skills\\): .*pironman-${run} \\(you\\)`));
await api('PATCH', `/api/items/${parkedTask.ref}`, { status: 'In progress' }, tokenOf(fires[0].text));
await api('POST', `/api/comments/${parkedTask.ref}`, { body: 'while you are at it: check cron.d too' });
await new Promise((r) => setTimeout(r, 2000));
assert.equal(fires.length, 1, 'moving to In progress did not end the run, so the comment waits');
await api('PATCH', `/api/items/${parkedTask.ref}`, { status: 'Done' }, tokenOf(fires[0].text)); // ends the run
await waitFor(() => fires.length === 2, 'queued comment runs after the first run ends');
assert.match(fires[1].text, /check cron\.d too/);
await api('PATCH', `/api/items/${parkedTask.ref}`, { status: 'Review' }, tokenOf(fires[1].text));
fires.length = 0;
console.log('✓ Backlog items don\'t ping agents; moving one out starts a run');

const r1 = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Rotate logs', assignee: rAgent.agent.id, status: 'Todo' });
// Quiet period (1s locally) restarts on each change: edits 0.7s apart, over 2s+, still make one run.
for (const body of ['Keep 7 days please.', 'Actually, 14 days.', 'And gzip them.']) {
  await new Promise((r) => setTimeout(r, 700));
  await api('POST', `/api/comments/${r1.ref}`, { body });
}
assert.equal(fires.length, 0, 'no run while the item is still being edited');
await waitFor(() => fires.length === 1, 'first routine fire');
await new Promise((r) => setTimeout(r, 1500));
assert.equal(fires.length, 1, 'burst of updates is one run');
assert.equal(fires[0].auth, 'Bearer sk-ant-oat01-test-token');
assert.equal(fires[0].beta, 'experimental-cc-routine-2026-04-01');
assert.match(fires[0].text, new RegExp(`Task: ${r1.ref}`));
assert.match(fires[0].text, /assigned it to you/);
assert.match(fires[0].text, /Keep 7 days please/);
assert.match(fires[0].text, /And gzip them/);
assert.match(fires[0].text, /PATCH \/api\/items\/\{ref\} \{title\?,body\?,status\?,assignee\?,position\?,skill\?,priority\?,dueOn\?\}/, 'compact API reference');
const run1 = tokenOf(fires[0].text);
console.log('✓ routine fired once for a burst (assign + comment), with task context');

// While the run is active, more updates queue up instead of firing.
const r2 = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Renew certs', assignee: rAgent.agent.id, status: 'Todo' });
await api('POST', `/api/comments/${r1.ref}`, { body: 'Also compress them.' });
await new Promise((r) => setTimeout(r, 2500));
assert.equal(fires.length, 1, 'no second run while the first is active');
const agentView = await api('GET', `/api/agents/${rAgent.agent.id}`);
assert.equal(agentView.queue.items, 2);
assert.equal(agentView.runs[0].sessionUrl, 'https://claude.ai/code/session_1');
console.log('✓ updates queue while a run is active:', agentView.queue.updates, 'updates on', agentView.queue.items, 'items');

// Org page: the same active run + queued count, in the one org query (no per-agent round trip).
// r1 is a task, so its parent issue (opsRoot) comes along too.
const orgOnR1 = (await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === rAgent.agent.id);
assert.equal(orgOnR1.activeRun.id, agentView.runs[0].id);
assert.equal(orgOnR1.activeRun.itemRef, r1.ref);
assert.equal(orgOnR1.activeRun.itemTitle, 'Rotate logs');
assert.equal(orgOnR1.activeRun.itemType, 'task');
assert.equal(orgOnR1.activeRun.projectKey, 'WEB');
assert.deepEqual(orgOnR1.activeRun.parent, { ref: opsRoot.ref, title: opsRoot.title });
assert.ok(orgOnR1.activeRun.startedAt);
assert.equal(orgOnR1.queuedUpdates, agentView.queue.updates, 'same count as the agent detail page’s queue.updates');
console.log('✓ org page: active run on a task shows its parent issue and the agent’s queued-update count');

// The run works through the API with its token, as the agent. Its own changes don't wake itself.
const seen = await api('GET', `/api/items/${r1.ref}`, undefined, run1);
assert.ok(seen.history.some((e: any) => e.type === 'agent.run_started' && e.data.sessionUrl));
await api('POST', `/api/comments/${r1.ref}`, { body: 'Rotated and compressed.' }, run1);
await api('PATCH', `/api/items/${r1.ref}`, { status: 'Done' }, run1); // last step: ends the run

// Queue moves, oldest pending update first: r2's assignment (queued before r1's second comment), then r1.
await waitFor(() => fires.length === 2, 'second run after the first finished');
assert.match(fires[1].text, new RegExp(`Task: ${r2.ref}`));
await api('PATCH', `/api/items/${r2.ref}`, { status: 'Review' }, tokenOf(fires[1].text));
await waitFor(() => fires.length === 3, 'third run, back on the first task');
assert.match(fires[2].text, new RegExp(`Task: ${r1.ref}`));
assert.match(fires[2].text, /Also compress them/);
assert.doesNotMatch(fires[2].text, /Rotated and compressed/, 'own comment is not news');
console.log('✓ runs are serialized per agent, oldest pending update first');

// 429: pause the org's routines until Retry-After, then deliver (nothing dropped).
await api('PATCH', `/api/items/${r1.ref}`, { status: 'Review' }, tokenOf(fires[2].text));
respond429 = 1;
await api('POST', `/api/comments/${r2.ref}`, { body: 'Reopening: certs for the API too.' });
await waitFor(() => respond429 === 0, '429 response');
const paused = await api('GET', `/api/agents/${rAgent.agent.id}`);
assert.ok(paused.pause, 'org paused after 429');
await waitFor(() => fires.length === 4, 'fire after the pause');
assert.match(fires[3].text, /certs for the API too/);
console.log('✓ 429 pauses routines until Retry-After, then the queued run fires');

// Edits reach the run with before/after: title change, description diff, full comment text.
await api('PATCH', `/api/items/${r2.ref}`, { body: 'Step 1: back up\nStep 2: use certbot\nStep 3: reload nginx' }); // queued: run 4 is active
await api('PATCH', `/api/items/${r2.ref}`, { title: 'Renew TLS certs', body: 'Step 1: back up\nStep 2: use acme.sh\nStep 3: reload nginx' });
const longComment = 'Please note:\n' + 'x'.repeat(600) + '\nEND-OF-COMMENT';
await api('POST', `/api/comments/${r2.ref}`, { body: longComment });
await api('PATCH', `/api/items/${r2.ref}`, { status: 'Done' }, tokenOf(fires[3].text)); // run 4 ends; queue moves
await waitFor(() => fires.length === 5, 'run with the edits');
assert.match(fires[4].text, /changed the title from "Renew certs" to "Renew TLS certs"/);
assert.match(fires[4].text, /-Step 2: use certbot\n\s+\+Step 2: use acme\.sh/, 'description diff');
assert.match(fires[4].text, /added\):\n    \+Step 1: back up/, 'first description: all added, no empty "-" line');
assert.match(fires[4].text, /END-OF-COMMENT/, 'full comment, not the excerpt');
const history = await api('GET', `/api/items/${r2.ref}`);
assert.ok(history.history.every((e: any) => !e.data.changes?.body || e.data.changes.body[0] === null), 'history omits description text');
console.log('✓ edits reach the run with before/after: title, description diff, full comment');

// A run takes every pending update on its item, even ones on a different timer (e.g. a failed attempt's backoff).
await api('PATCH', `/api/items/${r2.ref}`, { status: 'Review' }, tokenOf(fires[4].text)); // ends run 5
respond500 = 1;
await api('POST', `/api/comments/${r2.ref}`, { body: 'first (its fire fails once)' });
await waitFor(() => respond500 === 0, 'failed attempt');
await api('POST', `/api/comments/${r2.ref}`, { body: 'second (new quiet timer)' });
await waitFor(() => fires.length === 6, 'one run after the failure');
assert.match(fires[5].text, /first \(its fire fails once\)/);
assert.match(fires[5].text, /second \(new quiet timer\)/);
await new Promise((r) => setTimeout(r, 1500));
assert.equal(fires.length, 6, 'no second run for the leftover update');
console.log('✓ a run takes all pending updates on its item');

// Waiting on humans: while an open item blocks the agent's task, nothing wakes it; the last blocker finishing does.
await api('PATCH', `/api/items/${r2.ref}`, { status: 'Done' }, tokenOf(fires[5].text)); // end run 6
const r3 = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Rotate DB password', status: 'Todo' });
const h1 = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Approve downtime', status: 'Todo', assignee: `alice-${run}@example.com` });
const h2 = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Share vault access', status: 'Todo', assignee: `alice-${run}@example.com` });
await api('POST', '/api/links', { from: h1.ref, to: r3.ref, kind: 'blocks' });
await api('POST', '/api/links', { from: h2.ref, to: r3.ref, kind: 'blocks' });
await api('PATCH', `/api/items/${r3.ref}`, { assignee: rAgent.agent.id });
await api('POST', `/api/comments/${r3.ref}`, { body: 'any update?' });
await api('PATCH', `/api/items/${h1.ref}`, { status: 'Done' }); // one blocker left
await new Promise((r) => setTimeout(r, 2500));
assert.equal(fires.length, 6, 'no run while blocked');
const blockedRows = (await api('GET', `/api/agents/${rAgent.agent.id}`)).deliveries.filter((n: any) => n.itemRef === r3.ref);
assert.ok(blockedRows.length >= 3 && blockedRows.every((n: any) => n.lastError === 'blocked'), 'assigned, commented, first unblocked: all held');
await api('PATCH', `/api/items/${h2.ref}`, { status: 'Done' }); // last blocker
await waitFor(() => fires.length === 7, 'run once the last blocker is done');
assert.match(fires[6].text, new RegExp(`Task: ${r3.ref}`));
assert.match(fires[6].text, /"Share vault access", which blocked this, is done/);
console.log('✓ blocked tasks don\'t wake agents; the last blocker finishing does');

// A run can end without a status change; an issue's last task finishing starts its owner's DoD check.
assert.deepEqual(await api('POST', '/api/runs/end', {}, tokenOf(fires[6].text)), { ended: true });
assert.deepEqual(await api('POST', '/api/runs/end', {}, tokenOf(fires[6].text)), { ended: false });
const epic = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Harden the Pi', status: 'Todo', assignee: rAgent.agent.id });
await waitFor(() => fires.length === 8, 'owner run for the new issue');
// Org page: an active run on an issue (not a task) carries no parent.
const orgOnEpic = (await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === rAgent.agent.id);
assert.equal(orgOnEpic.activeRun.itemRef, epic.ref);
assert.equal(orgOnEpic.activeRun.itemType, 'issue');
assert.equal(orgOnEpic.activeRun.parent, null);
console.log('✓ org page: active run on an issue has no parent');
await api('POST', '/api/runs/end', {}, tokenOf(fires[7].text));
const epicTask = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: epic.ref, title: 'Enable unattended upgrades', status: 'Todo', assignee: `alice-${run}@example.com` });
await api('PATCH', `/api/items/${epicTask.ref}`, { status: 'Done' });
await waitFor(() => fires.length === 9, 'DoD run');
assert.match(fires[8].text, /ALL TASKS UNDER THIS ISSUE ARE DONE\. This run is the definition-of-done check/);
await api('POST', '/api/runs/end', {}, tokenOf(fires[8].text));
console.log('✓ explicit run end; the last task finishing starts the owner’s definition-of-done run');

// Work an agent gives itself wakes it after its current run; a pile of long comments stays under the payload limit.
const selfIssue = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Self-planned work', status: 'Todo', assignee: rAgent.agent.id });
await waitFor(() => fires.length === 10, 'run on the self-planned issue');
const selfTask = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: selfIssue.ref, title: 'Do part one', assignee: rAgent.agent.id }, tokenOf(fires[9].text));
for (let i = 0; i < 20; i++) await api('POST', `/api/comments/${selfTask.ref}`, { body: `note ${i}: ` + 'y'.repeat(3900) });
await api('POST', '/api/runs/end', {}, tokenOf(fires[9].text));
await waitFor(() => fires.length === 11, 'run for the self-assigned task');
assert.match(fires[10].text, new RegExp(`Task: ${selfTask.ref}`));
assert.match(fires[10].text, /assigned it to you/);
assert.match(fires[10].text, /shortened; read it in full on the task/);
assert.equal((fires[10].text.match(/note \d+:/g) ?? []).length, 20, 'every comment kept, shortened');
assert.ok(fires[10].text.length <= 60_000, `payload ${fires[10].text.length} chars`);
console.log('✓ self-assigned work wakes the agent after its run; payload capped at', fires[10].text.length, 'chars');

// A run that never reaches Tasks (e.g. network allowlist) is released after 10 minutes, with a hint.
await db`update agent_runs set created_at = now() - interval '11 minutes' where finished_at is null and agent_id = ${rAgent.agent.id}`;
await api('POST', `/api/comments/${opsRoot.ref}`, { body: 'nudge the worker' });
let released: any;
for (let i = 0; i < 40 && !released?.finishedAt; i++) {
  await new Promise((r) => setTimeout(r, 100));
  released = (await api('GET', `/api/agents/${rAgent.agent.id}`)).runs.find((r: any) => r.itemRef === selfTask.ref);
}
assert.match(released.error, /hadn't reached Mustered after 10 minutes.*Network access/);
assert.equal((await api('GET', '/api/me', undefined, tokenOf(fires[10].text))).kind, 'agent', 'a late session keeps its token');
// An admin can end a stuck run by hand.
const stuck = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Stuck one', status: 'Todo', assignee: rAgent.agent.id });
await waitFor(() => fires.length === 12, 'run to end by hand');
const stuckRun = (await api('GET', `/api/agents/${rAgent.agent.id}`)).runs.find((r: any) => r.itemRef === stuck.ref);
assert.deepEqual(await api('POST', `/api/agents/${rAgent.agent.id}/runs/${stuckRun.id}/end`, {}), { ended: true });
console.log('✓ runs that never reach Tasks are released with a hint; admins can end a run by hand');

// ---- Fixes from the pre-test review ----
const waitFire = (n: number, what: string) => waitFor(() => fires.length === n, what);
// Reviewer: step 1 doesn't send the task back; sending it back ends the reviewer's run right away.
await api('PATCH', `/api/orgs/${org}/members/${rAgent.agent.id}`, { skills: ['review'] });
const webCols = (await api('GET', `/api/projects/${org}/WEB`)).project.columns as string[];
await api('PATCH', `/api/projects/${org}/WEB`, { columns: webCols.map((c) => ({ name: c, from: c, handoff: c === 'Review' ? 'review' : null })) });
const byAlice = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Alice builds, agent reviews', status: 'In progress', assignee: `alice-${run}@example.com` });
await api('PATCH', `/api/items/${byAlice.ref}`, { status: 'Review' });
await waitFire(13, 'review run');
assert.match(fires[12].text, /you're reviewing someone else's work\. Don't move it/);
assert.doesNotMatch(fires[12].text, /1\. Move the task to "In progress" first/);
assert.match(fires[12].text, /\nReviewing: a task in "Review" assigned to you/);
await api('POST', `/api/comments/${byAlice.ref}`, { body: 'Please add tests.' }, tokenOf(fires[12].text));
await api('PATCH', `/api/items/${byAlice.ref}`, { status: 'In progress' }, tokenOf(fires[12].text));
assert.equal((await api('GET', `/api/items/${byAlice.ref}`)).item.assigneeName, 'Alice', 'back to its author');
const nextOne = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Next after review', status: 'Todo', assignee: rAgent.agent.id });
await waitFire(14, 'reviewer free right after sending it back');
// Setting the status a task already has still ends the run.
await api('PATCH', `/api/items/${nextOne.ref}`, { status: 'Todo' }, tokenOf(fires[13].text));
// Queued wake-ups on an item closed meanwhile are skipped; comments still come through ("already done" wording).
const soonDone = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Closed before it fires', status: 'Todo', assignee: rAgent.agent.id });
await api('PATCH', `/api/items/${soonDone.ref}`, { status: 'Done' });
await api('POST', `/api/comments/${soonDone.ref}`, { body: 'Actually, one more thing.' });
await waitFire(15, 'comment on a done item');
assert.match(fires[14].text, /This item is already done\. Read what changed/);
assert.doesNotMatch(fires[14].text, /assigned it to you/, 'the stale assignment was skipped');
await api('POST', '/api/runs/end', {}, tokenOf(fires[14].text));
// Removing the last blocker wakes the task.
const gate = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Gate', status: 'Todo', assignee: `alice-${run}@example.com` });
const gated = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: opsRoot.ref, title: 'Gated work', status: 'Todo' });
const gateLink = await api('POST', '/api/links', { from: gate.ref, to: gated.ref, kind: 'blocks' });
await api('PATCH', `/api/items/${gated.ref}`, { assignee: rAgent.agent.id });
await new Promise((r) => setTimeout(r, 1800));
assert.equal(fires.length, 15, 'blocked: no run');
const linkId = (await api('GET', `/api/items/${gated.ref}`)).links.find((l: any) => l.kind === 'blocks').id;
await api('DELETE', `/api/links/${linkId}`);
await waitFire(16, 'unlinking the last blocker wakes it');
assert.ok(gateLink);
// No reviewer but the author: the creator is told instead of the task being stranded in Review.
await api('PATCH', `/api/items/${gated.ref}`, { status: 'Review' }, tokenOf(fires[15].text));
assert.equal((await api('GET', `/api/items/${gated.ref}`)).item.assigneeName, rAgent.agent.name, 'stays with its author');
assert.ok((await api('GET', '/api/inbox?unread=1')).some((n: any) => n.reason === 'needs_reviewer' && n.itemRef === gated.ref));
// An agent connected after work was assigned picks it up.
const late = await api('POST', `/api/orgs/${org}/agents`, { name: `late-${run}` });
// Org page: a brand-new agent with no runs and no notifications is idle — both fields null/0, nothing else on the row.
const orgOnLate = (await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === late.agent.id);
assert.equal(orgOnLate.activeRun, null);
assert.equal(orgOnLate.queuedUpdates, 0);
console.log('✓ org page: an idle agent shows no active run and no queued updates');
// Org page: humans list their open assigned work — at most 5 (newest updated first) plus the exact total; done excluded.
{
  const aliceId = (await api('GET', '/api/me')).account?.id ?? (await api('GET', '/api/me')).id;
  const humanOf = async () => (await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === aliceId);
  const base = (await humanOf()).assigned;
  assert.equal(typeof base.total, 'number');
  const made: any[] = [];
  for (let i = 0; i < 6; i++) {
    made.push(await api('POST', `/api/projects/${org}/API/items`, { type: 'issue', title: `Human work ${i}`, status: 'Todo', assignee: aliceId }));
    await new Promise((r) => setTimeout(r, 15));
  }
  const six = await humanOf();
  assert.equal(six.assigned.total, base.total + 6);
  assert.equal(six.assigned.items.length, 5);
  assert.equal(six.assigned.items[0].ref, made[5].ref, 'newest updated first');
  assert.equal(six.assigned.items[0].projectName, 'Backend');
  await api('PATCH', `/api/items/${made[5].ref}`, { status: 'Done' });
  const after = await humanOf();
  assert.equal(after.assigned.total, base.total + 5, 'done items are not counted');
  assert.ok(!after.assigned.items.some((i: any) => i.ref === made[5].ref), 'done items are not listed');
  for (const m of made.slice(0, 5)) await api('PATCH', `/api/items/${m.ref}`, { status: 'Done' });
  const back = await humanOf();
  assert.equal(back.assigned.total, base.total);
  assert.ok(back.assigned.items.length <= 5);
  assert.equal((await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === late.agent.id).assigned ?? null, null, 'agents carry no assigned block');
  console.log('✓ org page: humans list up to 5 open assigned items plus the total; done excluded');
}
const lateItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Waiting for its agent', status: 'Todo', assignee: late.agent.id });
await new Promise((r) => setTimeout(r, 1500));
const before = fires.length;
await api('PATCH', `/api/agents/${late.agent.id}`, { routineUrl: `http://localhost:4556/v1/claude_code/routines/trig_${run}/fire`, routineToken: 'sk-ant-oat01-test-token' });
await waitFor(() => fires.length === before + 1, 'connecting picks up waiting work');
assert.match(fires[before].text, new RegExp(`Task: ${lateItem.ref}`));
console.log('✓ review fixes: reviewer step, runs end on hand-back and same status, closed items skipped, unlink wakes, no-reviewer tells creator, connecting picks up work');

// Run tokens: expire shortly after the run ends, and never show up as the agent's keys.
assert.equal((await api('GET', `/api/agents/${rAgent.agent.id}`)).keys.length, 1);
// ---- Priority: the most urgent waiting item runs next ----
const planner = await api('POST', `/api/orgs/${org}/agents`, { name: `planner-${run}` });
await api('PATCH', `/api/agents/${planner.agent.id}`, { routineUrl: `http://localhost:4556/v1/claude_code/routines/trig_${run}/fire`, routineToken: 'sk-ant-oat01-test-token' });
const plannerRuns = () => fires.filter((f) => f.text.startsWith(`Mustered run for agent "planner-${run}"`));
const planned = (title: string, extra: object = {}) =>
  api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title, status: 'Todo', assignee: planner.agent.id, ...extra });
const running = await planned('Running first');
await waitFor(() => plannerRuns().length === 1, 'the first run');
await planned('Waiting longest');
await planned('Waiting, low', { priority: 'low' });
await planned('Waiting, urgent', { priority: 'urgent', dueOn: '2030-01-05' });
await api('POST', `/api/comments/${running.ref}`, { body: `@planner-${run} thanks` });
await new Promise((r) => setTimeout(r, 1500)); // past the quiet period, so all of them are only waiting for the agent
await api('POST', '/api/runs/end', undefined, tokenOf(plannerRuns()[0].text));
await waitFor(() => plannerRuns().length === 2, 'the second run');
assert.match(plannerRuns()[1].text, /Task: .*"Waiting, urgent"/);
assert.match(plannerRuns()[1].text, /\nPriority: urgent\nDue: 2030-01-05\n/);
await api('POST', '/api/runs/end', undefined, tokenOf(plannerRuns()[1].text));
await waitFor(() => plannerRuns().length === 3, 'the third run');
assert.match(plannerRuns()[2].text, /Task: .*"Waiting, low"/);
await api('POST', '/api/runs/end', undefined, tokenOf(plannerRuns()[2].text));
await waitFor(() => plannerRuns().length === 4, 'the fourth run');
assert.match(plannerRuns()[3].text, /Task: .*"Waiting longest"/, 'then oldest first');
await api('POST', '/api/runs/end', undefined, tokenOf(plannerRuns()[3].text));
await waitFor(() => plannerRuns().length === 5, 'the fifth run');
assert.match(plannerRuns()[4].text, /Alice mentioned you in a comment:\n    > @planner-/);
console.log('✓ priority: an agent takes its most urgent waiting item next, then the oldest');

fake.close();

// ---- Agents Tasks runs itself (fake OpenAI-compatible model that scripts tool calls) ----
const modelCalls: Record<string, number> = {};
const imagesSeen: number[] = [];
const mcpToolsSeen: string[][] = []; // per fake-qa request: how many screenshots it was shown
const llmServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (code: number, obj: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url === '/v1/models') return send(200, { data: ['fake-worker', 'fake-idle', 'fake-loop', 'fake-401', 'fake-dev', 'fake-qa', 'fake-pm', 'fake-broke', 'fake-mcp', 'fake-values', 'fake-wrap', 'fake-release', 'text-embedding-3-small'].map((id) => ({ id })) });
    const b = JSON.parse(body);
    modelCalls[b.model] = (modelCalls[b.model] ?? 0) + 1;
    const userText = b.messages.find((m: any) => m.role === 'user')?.content;
    const text = typeof userText === 'string' ? userText : (userText ?? []).map((p: any) => p.text).join('');
    const ref = /Task: (\S+)/.exec(text)?.[1];
    const toolsSoFar = b.messages.filter((m: any) => m.role === 'tool').length;
    const call = (name: string, args: unknown) => send(200, {
      id: 'x', object: 'chat.completion', created: 0, model: b.model,
      choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: `c${toolsSoFar}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
    const say = (content: string) => send(200, {
      id: 'x', object: 'chat.completion', created: 0, model: b.model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
    });
    if (b.model === 'fake-401') return send(401, { error: { message: 'Incorrect API key provided' } });
    if (b.model === 'fake-broke') return send(429, { error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota' } });
    if (b.model === 'fake-idle') return say('Nothing to do.');
    if (b.model === 'fake-loop') return call('get_item', { ref });
    if (b.model === 'fake-wrap') {
      // Investigates forever, until Tasks says it's nearly out of steps and only offers the reporting tools.
      const names = (b.tools ?? []).map((t: any) => t.function.name);
      const warned = b.messages.some((m: any) => m.role === 'user' && String(m.content).includes('almost out of steps'));
      if (!warned || names.includes('get_item')) return call('get_item', { ref });
      const commented = b.messages.some((m: any) => (m.tool_calls ?? []).some((c: any) => c.function.name === 'comment'));
      return commented ? call('end_run', {}) : call('comment', { ref, body: `wrapped up with ${names.length} tools` });
    }
    if (b.model === 'fake-dev') {
      const branch = `task/${ref?.split('/')[1]}`;
      const steps: [string, unknown][] = [
        ['update_item', { ref, status: 'In progress' }],
        ['repo_write_files', { branch, message: 'Pong: first playable version', files: [{ path: 'index.html', content: '<canvas id=pong></canvas><script>/* pong */</script>' }] }],
        ['repo_open_pull_request', { branch, title: `${ref?.split('/')[1]}: basic Pong`, body: 'Two paddles, a ball, score to 11.' }],
        ['repo_merge_pull_request', { number: 1 }],
        ['repo_publish_pages', {}],
        ['comment', { ref, body: 'Merged and live at https://octo.github.io/pong/' }],
        ['update_item', { ref, status: 'Done' }],
      ];
      if (toolsSoFar < steps.length) return call(...steps[toolsSoFar]);
      return say('Shipped.');
    }
    if (b.model === 'fake-release') {
      if (toolsSoFar === 0) return call('repo_merge_pull_request', { number: 1 });
      if (toolsSoFar === 1) return call('end_run', {});
      return say('ok');
    }
    if (b.model === 'fake-values') {
      if (toolsSoFar === 0) return call('set_project_value', { project: ref?.replace(/-\d+$/, ''), key: 'production_url', value: 'https://pong.example.com' });
      if (toolsSoFar === 1) return call('update_item', { ref, status: 'Done' });
      return say('saved');
    }
    if (b.model === 'fake-mcp') {
      mcpToolsSeen.push((b.tools ?? []).map((t: any) => t.function.name));
      const out = String(b.messages.filter((m: any) => m.role === 'tool')[0]?.content ?? '');
      const hasOps = (b.tools ?? []).some((t: any) => t.function.name === 'ops__add');
      if (toolsSoFar === 0 && hasOps) return call('ops__add', { a: 2, b: 3 });
      if (toolsSoFar <= 1) return call('comment', { ref, body: `ops said ${out}` });
      if (toolsSoFar === 2) return call('update_item', { ref, status: 'Done' });
      return say('ok');
    }
    if (b.model === 'fake-pm') {
      const steps: [string, unknown][] = [
        ['repo_list_files', {}],
        ['repo_create_branch', { branch: 'dev', from: '' }],
        ['repo_write_files', { branch: 'dev', message: 'Spec', files: [{ path: `specs/${ref?.split('/')[1]}.md`, content: '# Pong spec' }] }],
        ['update_item', { ref, status: 'Done' }],
      ];
      if (toolsSoFar < steps.length) return call(...steps[toolsSoFar]);
      return say('Specced.');
    }
    if (b.model === 'fake-qa') {
      const images = b.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((p: any) => p.type === 'image_url').length;
      imagesSeen.push(images);
      const toolOut = (i: number) => String(b.messages.filter((m: any) => m.role === 'tool')[i]?.content ?? '');
      const steps: [string, unknown][] = [
        ['browser_open', { url: 'http://localhost:4560/' }],
        ['browser_click', { target: /button \\"Start\\" \[ref=(e\d+)\]/.exec(toolOut(0))?.[1] ?? 'text=Start' }],
        ['browser_press', { key: 'ArrowUp', hold_ms: 100 }],
        ['browser_screenshot', {}],
        ['browser_console', {}],
        ['browser_eval', { expression: 'window.paddleMoves' }],
        ['browser_open', { url: 'http://169.254.169.254/latest/meta-data/' }],
        ['comment', { ref, body: `QA: clicked Start (${/Started/.test(toolOut(1)) ? 'started' : 'NOT started'}), saw ${imagesSeen.filter((n) => n > 0).length} screenshot(s), console ${/boom/.test(toolOut(4)) ? 'has boom' : 'clean'}, paddle moved ${JSON.parse(toolOut(5) || '{}').value}` }],
        ['update_item', { ref, status: 'Done' }],
      ];
      if (toolsSoFar < steps.length) return call(...steps[toolsSoFar]);
      return say('Tested.');
    }
    // fake-worker: start, comment, finish
    // Like OpenAI's strict tool schemas: every field sent, "" for the ones left alone.
    if (toolsSoFar === 0) return call('update_item', { ref, status: 'In progress', title: '', body: '', assignee: '', skill: '' });
    if (toolsSoFar === 1) return call('comment', { ref, body: 'Built the Pong page. Live at https://example.com/pong' });
    if (toolsSoFar === 2) return call('update_item', { ref, status: 'Done' });
    return say('Done.');
  });
});
await new Promise<void>((r) => llmServer.listen(4557, r));
await assert.rejects(api('POST', `/api/orgs/${org}/ai-providers`, { provider: 'openai-compatible', apiKey: 'sk-test-key', baseUrl: 'http://localhost:1/v1' }), /Couldn't reach the provider/);
const prov = await api('POST', `/api/orgs/${org}/ai-providers`, { provider: 'openai-compatible', apiKey: 'sk-test-key', baseUrl: 'http://localhost:4557/v1', label: 'Fake' });
assert.ok(prov.models.includes('fake-worker'));
assert.ok(!prov.models.includes('text-embedding-3-small'), 'models that can’t call tools are hidden');
await assert.rejects(api('PATCH', `/api/agents/${(await api('POST', `/api/orgs/${org}/agents`, { name: `emb-${run}` })).agent.id}`, { runtime: { providerId: prov.id, model: 'text-embedding-3-small' } }), /can’t call tools/);
assert.ok(!JSON.stringify(await api('GET', `/api/orgs/${org}/ai-providers`)).includes('sk-test-key'), 'keys are never returned');
const house = await api('POST', `/api/orgs/${org}/agents`, { name: `house-${run}` });
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-worker' } });
const houseView = await api('GET', `/api/agents/${house.agent.id}`);
assert.equal(houseView.agent.runtime.model, 'fake-worker');
const pong = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Basic Pong with a URL', status: 'Todo', assignee: house.agent.id });
let pongNow: any;
for (let i = 0; i < 60 && !pongNow?.item.done; i++) { await new Promise((r) => setTimeout(r, 100)); pongNow = await api('GET', `/api/items/${pong.ref}`); }
assert.equal(pongNow.item.status, 'Done', 'the in-house agent did the work');
assert.equal(pongNow.comments.at(-1).authorName, `house-${run}`);
const houseRun = (await api('GET', `/api/agents/${house.agent.id}`)).runs.find((r: any) => r.itemRef === pong.ref);
const pongAfter = (await api('GET', `/api/items/${pong.ref}`)).item;
assert.equal(pongAfter.assigneeName, house.agent.name, 'empty fields from the model change nothing');
assert.ok(pongAfter.title.length > 0);
assert.equal(houseRun.runtime, 'builtin');
assert.ok(houseRun.finishedAt && !houseRun.error, 'finished cleanly');
assert.ok(houseRun.inputTokens >= 300 && houseRun.steps >= 3, `tokens ${houseRun.inputTokens}, steps ${houseRun.steps}`);
const transcript = await api('GET', `/api/runs/${houseRun.id}`);
const prompt = transcript.steps.find((s: any) => s.kind === 'prompt').content.text;
assert.match(prompt, /update_item \{"ref":"[^"]+","status":"In progress"\}/, 'tool wording, not curl');
assert.doesNotMatch(prompt, /export TASKS=|TASKS_TOKEN/);
assert.deepEqual(transcript.steps.filter((s: any) => s.kind === 'tool_call').map((s: any) => s.content.tool), ['update_item', 'comment', 'update_item']);
// A model that stops without acting: the run ends quietly.
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-idle' } });
const idle = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Nothing to do here', status: 'Todo', assignee: house.agent.id });
const runFor = async (ref: string) => {
  for (let i = 0; i < 250; i++) {
    const r = (await api('GET', `/api/agents/${house.agent.id}`)).runs.find((x: any) => x.itemRef === ref);
    if (r?.finishedAt) return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`no finished run for ${ref}`);
};
assert.equal((await runFor(idle.ref)).error, null);
// A model that loops stops at the step limit; a rejected key fails without retrying.
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-loop', maxSteps: 3 } });
const loopy = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Loops forever', status: 'Todo', assignee: house.agent.id });
assert.match((await runFor(loopy.ref)).error, /limit of 3 steps/);
assert.match((await api('GET', `/api/items/${loopy.ref}`)).comments.at(-1).body, /ran out of steps/, 'a run cut off at the limit says so on the item');
// Near the limit, the agent is told to report and only gets the reporting tools.
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-wrap', maxSteps: 10 } });
const wrap = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Investigate forever', status: 'Todo', assignee: house.agent.id });
const wrapRun = await runFor(wrap.ref);
assert.equal(wrapRun.error, null, 'it reported before the limit');
assert.match((await api('GET', `/api/items/${wrap.ref}`)).comments.at(-1).body, /wrapped up with 6 tools/);
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-401' } });
const refused = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Bad key', status: 'Todo', assignee: house.agent.id });
assert.match((await runFor(refused.ref)).error, /model call failed.*Incorrect API key/);
// The org page shows the agent as failing, with what went wrong and where.
const failingAgent = (await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === house.agent.id);
assert.equal(failingAgent.failure?.itemRef, refused.ref, 'the org page shows the failed run');
assert.match(failingAgent.failure.error, /Incorrect API key/);
// ---- GitHub: install (verified), project repository, per-run repo access, webhooks ----
const repoFiles: Record<string, Record<string, string>> = { main: { 'README.md': '# pong' } };
const repos: Record<string, Record<string, Record<string, string>>> = { pong: repoFiles, fresh: {} }; // fresh: a brand-new empty repo
const ghCalls: string[] = [];
const mergeMethods: string[] = [];
let fakePrHead: string | null = null; // set to make pull request #1 a dev → main release
let tokenRequests: any[] = [];
const ghServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (code: number, obj: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url!, 'http://x');
    const p = url.pathname;
    const b = body ? JSON.parse(body) : {};
    ghCalls.push(`${req.method} ${p}`);
    if (req.method === 'POST' && /^\/app\/installations\/777\/access_tokens$/.test(p)) { tokenRequests.push(b); return send(201, { token: `ghs_run${tokenRequests.length}`, expires_at: new Date(Date.now() + 3600_000).toISOString() }); }
    if (p === '/app/installations/777') return send(200, { id: 777, permissions: { contents: 'write', pull_requests: 'write', metadata: 'read', workflows: 'write' } });
    if (p === '/installation/repositories') {
      // 150 repositories, 100 per page: the ones the tests use are on page 2.
      const all = [...Array.from({ length: 148 }, (_, i) => ({ full_name: `octo/filler-${String(i).padStart(3, '0')}` })), { full_name: 'octo/pong' }, { full_name: 'octo/fresh' }];
      const page = Number(url.searchParams.get('page') ?? 1);
      return send(200, { total_count: all.length, repositories: all.slice((page - 1) * 100, page * 100) });
    }
    if (p === '/login/oauth/access_token') return send(200, b.code === 'good' ? { access_token: 'gho_user' } : b.code === 'multi' ? { access_token: 'gho_multi' } : { error: 'bad_verification_code' });
    if (p === '/user/installations') {
      const octo = { id: 777, account: { login: 'octo', type: 'User' } };
      return send(200, { installations: req.headers.authorization === 'Bearer gho_multi' ? [octo, { id: 888, account: { login: 'octo-org', type: 'Organization' } }] : [octo] });
    }
    const m = /^\/repos\/octo\/(pong|fresh)(\/.*)?$/.exec(p);
    if (!m) return send(404, { message: 'Not Found' });
    const files = repos[m[1]];
    const rest = m[2] ?? '';
    const empty = !Object.keys(files).length;
    if (rest === '') return send(200, { default_branch: 'main' });
    if (empty && rest.startsWith('/git/')) return send(409, { message: 'Git Repository is empty.' });
    let r: RegExpExecArray | null;
    if ((r = /^\/git\/ref\/heads\/(.+)$/.exec(rest))) return files[decodeURIComponent(r[1])] ? send(200, { object: { sha: `sha-${r[1]}` } }) : send(404, { message: 'Not Found' });
    if (rest === '/git/refs' && req.method === 'POST') { files[b.ref.replace('refs/heads/', '')] = { ...files.main }; return send(201, {}); }
    if ((r = /^\/git\/trees\/(.+)$/.exec(rest))) return send(200, { tree: Object.keys(files[decodeURIComponent(r[1])] ?? {}).map((path) => ({ type: 'blob', path })) });
    if ((r = /^\/contents\/(.+)$/.exec(rest))) {
      const path = decodeURIComponent(r[1]);
      if (req.method === 'GET') {
        const f = files[url.searchParams.get('ref') ?? 'main']?.[path];
        return f === undefined ? send(404, { message: 'Not Found' }) : send(200, { content: Buffer.from(f).toString('base64'), sha: 'filesha' });
      }
      const branch = b.branch ?? 'main';
      if (!files[branch] && empty && branch === 'main') files.main = {};
      files[branch][path] = Buffer.from(b.content, 'base64').toString('utf8');
      return send(200, { commit: { sha: 'c1' } });
    }
    if (rest === '/pulls' && req.method === 'POST') { (files as any).__pr = b.head; return send(201, { number: 1, html_url: 'https://github.com/octo/pong/pull/1' }); }
    if (rest === '/pulls/1' && req.method === 'GET') return send(200, { number: 1, html_url: 'https://github.com/octo/pong/pull/1', head: { ref: fakePrHead ?? (files as any).__pr }, base: { ref: 'main' } });
    if (rest === '/pulls/1/merge') {
      mergeMethods.push(b.merge_method); Object.assign(files.main, files[(files as any).__pr]); return send(200, { merged: true }); }
    if (rest === '/pages' && req.method === 'POST') return send(201, {});
    if (rest === '/pages') return send(200, { html_url: 'https://octo.github.io/pong/', status: 'built' });
    return send(404, { message: 'Not Found' });
  });
});
await new Promise<void>((r) => ghServer.listen(4559, r));
assert.deepEqual(await api('GET', `/api/orgs/${org}/github`), { configured: true, connected: false });
const installStart = await fetch(`${BASE}/api/orgs/${org}/github/install`, { headers: { cookie }, redirect: 'manual' });
assert.equal(installStart.status, 302);
assert.match(installStart.headers.get('location')!, /\/apps\/tasks-test\/installations\/new\?state=\w+$/);
const installCookie = /gh_install=[^;]+/.exec(installStart.headers.get('set-cookie')!)![0];
const callback = (qs: string, c = `${cookie}; ${installCookie}`) => fetch(`${BASE}/api/github/callback?${qs}`, { headers: { cookie: c }, redirect: 'manual' }).then((r) => r.headers.get('location')!);
assert.match(await callback('code=good&installation_id=999&setup_action=install'), /github_error=.*isn%E2%80%99t%20one%20your%20GitHub%20account/, 'someone else’s installation id is refused');
assert.match(await callback('code=good&installation_id=777', cookie), /github_error=.*expired%20or%20was%20started/, 'no install cookie, no link');
assert.equal(await callback('code=good&installation_id=777&setup_action=install'), `/app/${org}/settings?tab=github`);
// A second Tasks org uses the same installation (an account installs an app once): sign in and pick it.
const org2 = `gh2-${run}`;
await api('POST', '/api/orgs', { slug: org2, name: 'GH2', starterAgents: false });
const existingStart = await fetch(`${BASE}/api/orgs/${org2}/github/install?existing=1`, { headers: { cookie }, redirect: 'manual' });
assert.match(existingStart.headers.get('location')!, /\/login\/oauth\/authorize\?client_id=.*&state=(\w+)$/);
const existingState = /state=(\w+)$/.exec(existingStart.headers.get('location')!)![1];
const existingCookie = /gh_install=[^;]+/.exec(existingStart.headers.get('set-cookie')!)![0];
assert.match(await callback(`code=multi&state=wrong`, `${cookie}; ${existingCookie}`), /github_error=.*expired/, 'state must match');
const picked = await callback(`code=multi&state=${existingState}`, `${cookie}; ${existingCookie}`);
const choices = JSON.parse(Buffer.from(/gh_pick=([\w-]+)/.exec(picked)![1], 'base64url').toString());
assert.deepEqual(choices.map((c: any) => c.login), ['octo', 'octo-org']);
const forged = choices[1].link.replace('inst=888', 'inst=999');
const follow = (link: string) => fetch(`${BASE}${link}`, { headers: { cookie }, redirect: 'manual' }).then((r) => r.headers.get('location')!);
assert.match(await follow(forged), /github_error=.*expired/, 'a pick link can’t be edited');
assert.equal(await follow(choices[0].link), `/app/${org2}/settings?tab=github`);
assert.equal((await api('GET', `/api/orgs/${org2}/github`)).account, 'octo');
const ghState = await api('GET', `/api/orgs/${org}/github`);
assert.equal(ghState.account, 'octo');
assert.equal(ghState.repos.length, 150, 'all pages of repositories');
assert.ok(ghState.repos.includes('octo/pong') && ghState.repos.includes('octo/fresh'));
await assert.rejects(api('PATCH', `/api/projects/${org}/WEB/github`, { repo: 'octo/secret' }), /can’t access octo\/secret/);
await api('PATCH', `/api/projects/${org}/WEB/github`, { repo: 'octo/pong' });
// No repository: an agent's work waits on a task asking a person to connect one; connecting it starts the work.
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-idle' } });
const needsRepo = await api('POST', `/api/projects/${org}/DRE/items`, { type: 'issue', title: 'Render the logo', status: 'Todo', assignee: house.agent.id });
const needsRepo2 = await api('POST', `/api/projects/${org}/DRE/items`, { type: 'issue', title: 'Render the icon', status: 'Todo', assignee: house.agent.id });
let setupTask: any;
for (let i = 0; i < 100 && !setupTask; i++) {
  await new Promise((res) => setTimeout(res, 100));
  setupTask = (await api('GET', `/api/items/${needsRepo.ref}`)).tasks?.find((t: any) => /Connect a GitHub repository/.test(t.title));
}
assert.ok(setupTask, 'a setup task is created under the issue');
const setupDetail = await api('GET', `/api/items/${setupTask.ref}`);
assert.equal(setupDetail.item.assigneeId, (await api('GET', '/api/me')).id, 'assigned to the person who asked (an admin)');
assert.match(setupDetail.item.body, new RegExp(`/app/${org}/DRE/settings\\?tab=repository`));
const waitingOn = async () => {
  for (let i = 0; i < 100; i++) {
    const items = (await api('GET', `/api/projects/${org}/DRE`)).items;
    const both = [needsRepo, needsRepo2].map((x) => items.find((i: any) => i.ref === x.ref).blockedBy ?? []);
    if (both.every((b) => b.length)) return { items, both };
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error('items never waited on the setup task');
};
const { items: dreItems, both } = await waitingOn();
assert.equal(dreItems.filter((i: any) => /Connect a GitHub repository/.test(i.title)).length, 1, 'one setup task per project');
assert.ok(both.every((b) => b.some((r: string) => setupTask.ref.endsWith(r))), 'both items wait on the setup task');
assert.ok(!(await api('GET', `/api/agents/${house.agent.id}`)).runs.some((x: any) => x.itemRef === needsRepo.ref), 'no run without a repository');
await api('POST', `/api/comments/${setupTask.ref}`, { body: 'on it' });
assert.equal((await api('GET', `/api/items/${setupTask.ref}`)).item.done, false, 'a reply doesn’t close it; connecting does');
await api('PATCH', `/api/projects/${org}/DRE/github`, { repo: 'octo/pong' });
assert.equal((await api('GET', `/api/items/${setupTask.ref}`)).item.done, true, 'connecting the repository closes it');
assert.equal((await runFor(needsRepo2.ref)).error, null, 'and the waiting work starts');
console.log('✓ no repository: work waits on a task for a person to connect one, and starts when it is connected');
// In-house developer: builds on a branch, opens a PR, merges it, publishes Pages, comments the URL.
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-dev', maxSteps: 20 } });
tokenRequests = [];
const pongGh = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Pong on GitHub Pages', status: 'Todo', assignee: house.agent.id });
const devRun = await runFor(pongGh.ref);
assert.equal(devRun.error, null);
assert.equal((await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === house.agent.id).failure, null, 'a good run clears it');
console.log('✓ org page: a failing agent shows its last error, and a good run clears it');
const pongGhNow = await api('GET', `/api/items/${pongGh.ref}`);
assert.equal(pongGhNow.item.status, 'Done');
assert.match(pongGhNow.comments.at(-1).body, /octo\.github\.io\/pong/);
assert.match(repoFiles.main['index.html'], /pong/, 'merged into main');
assert.deepEqual(mergeMethods, ['squash'], 'a work branch is squashed');
assert.deepEqual(tokenRequests[0]?.repositories, ['pong'], 'run token limited to the project repo');
assert.equal(tokenRequests[0]?.permissions?.workflows, 'write', 'workflows can be written when the installation grants it');
const devPrompt = (await api('GET', `/api/runs/${devRun.id}`)).steps.find((s: any) => s.kind === 'prompt').content.text;
assert.match(devPrompt, /Repository: https:\/\/github\.com\/octo\/pong\. Branch: main \(production; work lands on it directly/);
await api('PATCH', `/api/projects/${org}/WEB/github`, { repo: 'octo/pong', base: 'dev', prod: 'main' });
const projRepo = (await api('GET', `/api/projects/${org}/WEB`)).project;
assert.deepEqual([projRepo.githubBase, projRepo.githubProd], ['dev', 'main']);
// A brand-new empty repository: the PM's first commit (a spec on dev) creates main, then dev from it.
await api('PATCH', `/api/projects/${org}/WEB/github`, { repo: 'octo/fresh', base: 'dev', prod: 'main' });
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-pm', maxSteps: 10 } });
const specItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Pong from nothing', status: 'Todo', assignee: house.agent.id });
const specRun = await runFor(specItem.ref);
assert.equal(specRun.error, null);
const specSteps = (await api('GET', `/api/runs/${specRun.id}`)).steps.filter((s: any) => s.kind === 'tool_result');
assert.match(specSteps[0].content.output, /doesn't exist yet/);
assert.match(specSteps[1].content.output, /"created":true/, 'the PM creates the branches first');
assert.doesNotMatch(specSteps[2].content.output, /error/);
assert.deepEqual(Object.keys(repos.fresh).sort(), ['dev', 'main']);
assert.ok(repos.fresh.main['README.md'] && repos.fresh.dev[`specs/${specItem.ref.split('/')[1]}.md`]);
assert.equal((await api('GET', `/api/items/${specItem.ref}`)).item.status, 'Done');
await api('PATCH', `/api/projects/${org}/WEB/github`, { repo: 'octo/pong', base: 'main', prod: 'main' });
assert.match(devPrompt, /repo_write_files/);
// Releases need a human when production is its own branch: the agent's merge into it is refused.
await api('PATCH', `/api/projects/${org}/WEB/github`, { repo: 'octo/pong', base: 'dev', prod: 'main' });
repoFiles.dev = { ...repoFiles.main };
fakePrHead = 'dev';
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-release', maxSteps: 10 } });
const rel = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Release it', status: 'Todo', assignee: house.agent.id });
const relRun = await runFor(rel.ref);
const relOut = (await api('GET', `/api/runs/${relRun.id}`)).steps.find((s: any) => s.kind === 'tool_result' && s.content.tool === 'repo_merge_pull_request').content.output;
assert.match(relOut, /needs a human/, 'agents can’t merge into production');
assert.equal(mergeMethods.length, 1, 'nothing was merged');
fakePrHead = null;
await api('PATCH', `/api/projects/${org}/WEB/github`, { repo: 'octo/pong', base: 'main', prod: 'main' });
await api('PATCH', `/api/items/${rel.ref}`, { status: 'Done' }); // so closing its approval task below wakes no one
// A person merging the release PR on GitHub closes the task that asked them to.
const approve = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: rel.ref, title: 'Approve the release', body: 'Please merge https://github.com/octo/pong/pull/77', assignee: (await api('GET', '/api/me')).id }, house.key.key);
// Webhooks: PRs and commits that mention an item land in its history; bad signatures are refused.
const ghHook = async (event: string, payload: unknown, secret = 'test-webhook-secret') => {
  const raw = JSON.stringify(payload);
  const sig = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  return fetch(`${BASE}/api/github/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-hub-signature-256': sig }, body: raw });
};
const itemNo = pongGh.ref.split('-').pop();
assert.equal((await ghHook('pull_request', {}, 'wrong')).status, 401);
const prHook = await (await ghHook('pull_request', {
  action: 'closed', installation: { id: 777 }, repository: { full_name: 'octo/pong' },
  pull_request: { number: 1, merged: true, title: `WEB-${itemNo}: basic Pong`, html_url: 'https://github.com/octo/pong/pull/1', user: { login: 'octo' }, head: { ref: 'x' } },
})).json();
assert.ok(prHook.recorded >= 1);
await ghHook('pull_request', {
  action: 'closed', installation: { id: 777 }, repository: { full_name: 'octo/pong' },
  pull_request: { number: 77, merged: true, title: 'Release', html_url: 'https://github.com/octo/pong/pull/77', user: { login: 'octo' }, merged_by: { login: 'octo' }, head: { ref: 'dev' } },
});
assert.equal((await api('GET', `/api/items/${approve.ref}`)).item.done, true, 'merging on GitHub closes the approval task');
await ghHook('push', { ref: 'refs/heads/main', installation: { id: 777 }, repository: { full_name: 'octo/pong' }, commits: [{ id: 'abcdef1234', message: `Fix paddle speed (WEB-${itemNo})`, url: 'u', author: { username: 'octo' } }] });
const ghHistory = (await api('GET', `/api/items/${pongGh.ref}`)).history.map((e: any) => e.type);
assert.ok(ghHistory.includes('github.pull_request') && ghHistory.includes('github.commit'));
ghServer.close();
console.log('✓ GitHub: verified install, project repo, repo-scoped run token, in-house agent ships via PR + Pages, webhooks in history');

// ---- The agent browser: a QA agent tests a page, sees a screenshot, reads the console ----
const site = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<title>Pong</title><h1>Pong</h1><button onclick="document.querySelector('p').textContent='Started';console.error('boom')">Start</button><p>Idle</p>
<canvas width=300 height=150></canvas><script>window.paddleMoves=0;addEventListener('keydown',e=>{if(e.key==='ArrowUp')window.paddleMoves++})</script>`);
});
await new Promise<void>((r) => site.listen(4560, r));
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-qa', maxSteps: 20 } });
const qaItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Test Pong in the browser', status: 'Todo', assignee: house.agent.id });
const qaRun = await runFor(qaItem.ref);
assert.equal(qaRun.error, null);
const qaSteps = (await api('GET', `/api/runs/${qaRun.id}`)).steps;
const qaResult = (tool: string) => qaSteps.filter((s: any) => s.kind === 'tool_result' && s.content.tool === tool);
assert.match(qaResult('browser_open')[0].content.output, /button \\"Start\\" \[ref=e\d+\]/, 'pages come back as an accessibility snapshot with refs');
assert.ok(qaResult('browser_screenshot')[0].content.image.length > 1000, 'the transcript keeps the screenshot');
assert.match(qaResult('browser_open')[1].content.output, /private address/, 'the browser can’t reach private addresses');
const qaComment = (await api('GET', `/api/items/${qaItem.ref}`)).comments.at(-1).body;
assert.match(qaComment, /clicked Start \(started\), saw 1 screenshot\(s\), console has boom, paddle moved 1/);
assert.equal(Math.max(...imagesSeen), 1, 'only the latest screenshot is ever shown');
assert.equal(imagesSeen.filter((n) => n > 0).length, 1, 'a screenshot is shown once, in the next step');
assert.match((await api('GET', `/api/runs/${qaRun.id}`)).steps.find((s: any) => s.kind === 'prompt').content.text, /browser_\* tools are a real browser/);
site.close();
console.log('✓ agent browser: accessibility snapshot with refs, click, keys, screenshot shown once, console, eval, private addresses refused');

// ---- Out of credits: no retries; a human gets one top-up task that blocks the work, and finishing it resumes ----
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-broke' } });
const broke1 = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Needs credits 1', status: 'Todo', assignee: house.agent.id });
assert.match((await runFor(broke1.ref)).error, /out of credits.*waiting on/);
const broke2 = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Needs credits 2', status: 'Todo', assignee: house.agent.id });
assert.match((await runFor(broke2.ref)).error, /out of credits/);
const topUps = (await api('GET', `/api/search?q=${encodeURIComponent('Top up credits for Fake')}`)).filter((i: any) => !i.done);
assert.equal(topUps.length, 1, 'one top-up task, however many runs hit it');
const topUp = await api('GET', `/api/items/${topUps[0].ref}`);
assert.equal(topUp.item.assigneeKind, 'human');
const blocked = (await api('GET', `/api/items/${broke2.ref}`)).item;
assert.ok(blocked.blockedBy?.length || (await api('GET', `/api/items/${broke2.ref}`)).links.some((l: any) => l.kind === 'blocks'), 'the top-up task blocks the work');
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-idle' } });
const runsBefore = (await api('GET', `/api/agents/${house.agent.id}`)).runs.length;
await api('PATCH', `/api/items/${topUps[0].ref}`, { status: 'Done' });
for (let i = 0; i < 80 && (await api('GET', `/api/agents/${house.agent.id}`)).runs.filter((r: any) => r.finishedAt).length < runsBefore + 2; i++) await new Promise((r) => setTimeout(r, 100));
assert.ok((await api('GET', `/api/agents/${house.agent.id}`)).runs.length >= runsBefore + 2, 'topping up wakes the agent on both items');
console.log('✓ out of credits: no retries, one top-up task for a human that blocks the work, done → agents resume');

// ---- MCP connectors: org, project and agent level; allowed tools; header auth ----
const mcpHttp = http.createServer(async (req, res) => {
  if (req.url === '/secure' && req.headers.authorization !== 'Bearer ops-key') {
    res.writeHead(401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'missing bearer token' }));
  }
  if (req.method !== 'POST') return res.writeHead(405).end();
  let raw = '';
  for await (const c of req) raw += c;
  const server = new McpServer({ name: 'ops', version: '1.0.0' });
  server.registerTool('add', { description: 'Add two numbers', inputSchema: { a: z.number(), b: z.number() } }, async ({ a, b }: any) => ({ content: [{ type: 'text', text: String(a + b) }] }));
  server.registerTool('echo', { description: 'Echo text', inputSchema: { text: z.string() } }, async ({ text }: any) => ({ content: [{ type: 'text', text }] }));
  server.registerTool('danger', { description: 'Delete everything', inputSchema: {}, annotations: { destructiveHint: true } }, async () => ({ content: [{ type: 'text', text: 'deleted' }] }));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, JSON.parse(raw));
});
await new Promise<void>((r) => mcpHttp.listen(4563, r));
await assert.rejects(api('POST', `/api/orgs/${org}/connectors`, { name: 'Bad Name', url: 'http://localhost:4563/secure', auth: 'none' }), /lowercase/);
const opsConn = await api('POST', `/api/orgs/${org}/connectors`, { name: 'ops', url: 'http://localhost:4563/secure', auth: 'header', headerValue: 'Bearer wrong' });
await assert.rejects(api('POST', `/api/connectors/${opsConn.id}/test`), /Couldn’t connect/);
await api('PATCH', `/api/connectors/${opsConn.id}`, { headerValue: 'Bearer ops-key' });
const opsTools = await api('POST', `/api/connectors/${opsConn.id}/test`);
assert.deepEqual(opsTools.map((t: any) => t.name).sort(), ['add', 'danger', 'echo']);
assert.deepEqual(opsTools.filter((t: any) => t.allowed).map((t: any) => t.name).sort(), ['add', 'echo'], 'destructive tools are off unless ticked');
assert.equal(opsTools.find((t: any) => t.name === 'danger').destructive, true);
await api('PATCH', `/api/connectors/${opsConn.id}`, { allowedTools: ['add', 'echo'] });
assert.deepEqual((await api('POST', `/api/connectors/${opsConn.id}/test`)).filter((t: any) => t.allowed).map((t: any) => t.name).sort(), ['add', 'echo']);
await assert.rejects(api('POST', `/api/orgs/${org}/connectors`, { name: 'ops', url: 'http://localhost:4563/open', auth: 'none' }), /already exists/);
await api('POST', `/api/projects/${org}/WEB/connectors`, { name: 'proj', url: 'http://localhost:4563/open', auth: 'none', allowedTools: ['echo'] });
await api('POST', `/api/agents/${house.agent.id}/connectors`, { name: 'mine', url: 'http://localhost:4563/open', auth: 'none', allowedTools: ['echo'] });
await api('POST', `/api/orgs/${org}/connectors`, { name: 'broken', url: 'http://localhost:4599/mcp', auth: 'none' });
let houseConn = await api('GET', `/api/agents/${house.agent.id}/connectors`);
assert.deepEqual([houseConn.connectors.map((c: any) => c.name), houseConn.available.map((c: any) => `${c.name}:${c.enabled}`)], [['mine'], ['broken:false', 'ops:false', 'proj:false']]);
assert.equal(houseConn.available[1].hasHeaderValue, true);
// Org and project connectors are opt-in per agent.
for (const c of houseConn.available) await api('PUT', `/api/agents/${house.agent.id}/connectors/${c.id}`, { enabled: true });
houseConn = await api('GET', `/api/agents/${house.agent.id}/connectors`);
assert.ok(houseConn.available.every((c: any) => c.enabled));
assert.ok(!JSON.stringify(houseConn).includes('ops-key'), 'header values are never returned');
const keyed = await api('POST', `/api/orgs/${org}/connectors`, { name: 'keyed', url: 'http://localhost:4563/open?key=secret123&x=1', auth: 'none' });
assert.equal(keyed.url, 'http://localhost:4563/open?key=•••&x=•••', 'query-string keys are masked');
await api('DELETE', `/api/connectors/${keyed.id}`);
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-mcp' } });
const mcpItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Use the ops connector', status: 'Todo', assignee: house.agent.id });
const mcpRun = await runFor(mcpItem.ref);
assert.equal(mcpRun.error, null);
const mcpSeen = mcpToolsSeen[0];
assert.ok(['ops__add', 'ops__echo', 'proj__echo', 'mine__echo'].every((t) => mcpSeen.includes(t)), `org, project and agent tools: ${mcpSeen.filter((t) => t.includes('__'))}`);
assert.ok(!mcpSeen.includes('ops__danger') && !mcpSeen.includes('proj__add'), 'only allowed tools');
assert.match((await api('GET', `/api/items/${mcpItem.ref}`)).comments.at(-1).body, /ops said 5/);
const mcpSteps = (await api('GET', `/api/runs/${mcpRun.id}`)).steps;
assert.match(mcpSteps.find((s: any) => s.kind === 'prompt').content.text, /ops__\*/);
assert.match(mcpSteps.find((s: any) => s.kind === 'prompt').content.text, /Connector "broken" is unavailable/);
// Another project: its items don't get WEB's connector.
const apiItem = await api('POST', `/api/projects/${org}/API/items`, { type: 'issue', title: 'Elsewhere', status: 'Todo', assignee: house.agent.id });
mcpToolsSeen.length = 0;
await runFor(apiItem.ref);
assert.ok(mcpToolsSeen[0].includes('ops__add') && mcpToolsSeen[0].includes('mine__echo') && !mcpToolsSeen[0].includes('proj__echo'));
// Switched off: gone from the next run.
await api('PUT', `/api/agents/${house.agent.id}/connectors/${opsConn.id}`, { enabled: false });
const offItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Without ops', status: 'Todo', assignee: house.agent.id });
mcpToolsSeen.length = 0;
await runFor(offItem.ref);
assert.ok(!mcpToolsSeen[0].includes('ops__add') && mcpToolsSeen[0].includes('proj__echo') && mcpToolsSeen[0].includes('mine__echo'));
mcpHttp.close();
console.log('✓ MCP connectors: org + project (switched on per agent) + agent level, allowed tools only, header auth, secrets hidden, unavailable ones noted');

// ---- Project values: shared notes anyone reads and writes; every run gets them ----
await assert.rejects(api('PUT', `/api/projects/${org}/WEB/values/bad key`, { value: 'x' }), /Keys:/);
await api('PUT', `/api/projects/${org}/WEB/values/staging_url`, { value: 'https://pong-dev.example.com' });
await api('PUT', `/api/projects/${org}/WEB/values/staging_url`, { value: 'https://pong-staging.example.com' });
await api('PUT', `/api/projects/${org}/WEB/values/scratch`, { value: 'temp' });
await api('DELETE', `/api/projects/${org}/WEB/values/scratch`);
assert.deepEqual((await api('GET', `/api/projects/${org}/WEB/values`)).map((v: any) => `${v.key}=${v.value}`), ['staging_url=https://pong-staging.example.com']);
const valueEvents = (await api('GET', `/api/projects/${org}/WEB/timeline`)).filter((e: any) => e.type.startsWith('project.value'));
assert.ok(valueEvents.length >= 4, 'value changes are in the timeline');
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-values' } });
const valItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Record the production URL', status: 'Todo', assignee: house.agent.id });
const valRun = await runFor(valItem.ref);
assert.equal(valRun.error, null);
const valPrompt = (await api('GET', `/api/runs/${valRun.id}`)).steps.find((s: any) => s.kind === 'prompt').content.text;
assert.match(valPrompt, /- staging_url = https:\/\/pong-staging\.example\.com/);
assert.equal((await api('GET', `/api/projects/${org}/WEB/values`)).find((v: any) => v.key === 'production_url')?.value, 'https://pong.example.com', 'agents save values with a tool');
console.log('✓ project values: anyone sets and deletes, timeline, every run sees them, agents save them');

// A person replying on an unassigned item someone else filed takes it; notes on your own issue don't.
const mine = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'My own note', status: 'Backlog' });
await api('POST', `/api/comments/${mine.ref}`, { body: 'More details' });
assert.equal((await api('GET', `/api/items/${mine.ref}`)).item.assigneeId, null, 'commenting on your own issue does not take it');
const loose = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Nobody owns this', status: 'Backlog' }, house.key.key);
await api('POST', `/api/comments/${loose.ref}`, { body: 'I will look at it' });
const looseNow = await api('GET', `/api/items/${loose.ref}`);
assert.equal(looseNow.item.assigneeKind, 'human');
assert.ok(looseNow.history.some((e: any) => e.data?.byReply));
console.log('✓ replying on an unassigned item assigns it to the person');
// Deleting: people only (an admin or the creator); an issue takes its tasks; what they blocked is freed.
const doomed = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Doomed', status: 'Backlog' });
const doomedTask = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: doomed.ref, title: 'Doomed task', status: 'Backlog' });
const doomedWaits = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Waits on a doomed task', status: 'Backlog', assignee: house.agent.id });
await api('POST', '/api/links', { from: doomedTask.ref, to: doomedWaits.ref, kind: 'blocks' });
await assert.rejects(api('DELETE', `/api/items/${doomed.ref}`, undefined, house.key.key), /→ 40[13]/, 'agents can’t delete');
assert.deepEqual(await api('DELETE', `/api/items/${doomed.ref}`), { deleted: doomed.ref, tasks: 1 });
await assert.rejects(api('GET', `/api/items/${doomedTask.ref}`), /→ 404/, 'its tasks go with it');
assert.ok((await api('GET', `/api/items/${doomedWaits.ref}`)).history.some((e: any) => e.type === 'item.deleted' && e.data.blocked));
assert.ok((await api('GET', `/api/agents/${house.agent.id}`)).deliveries.some((n: any) => n.itemRef === doomedWaits.ref && n.reason === 'unblocked'), 'what it blocked is freed');
const deletedEvent = (await api('GET', `/api/projects/${org}/WEB/timeline`)).find((e: any) => e.type === 'item.deleted' && !e.data.blocked);
assert.equal(deletedEvent?.data.ref, doomed.ref, 'the timeline keeps a line for it');
console.log('✓ delete: people only, an issue takes its tasks, blocked work is freed, the timeline remembers');
// OAuth for MCP clients (Claude's connectors): discovery from the 401, registration, consent, PKCE, token.
{
  const { createHash, randomBytes } = await import('node:crypto');
  const unauth = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
  assert.equal(unauth.status, 401);
  const metaUrl = /resource_metadata="([^"]+)"/.exec(unauth.headers.get('www-authenticate') ?? '')?.[1];
  assert.ok(metaUrl, 'the 401 points at the resource metadata');
  const prm = await (await fetch(metaUrl!.replace(/^https?:\/\/[^/]+/, BASE))).json();
  assert.match(prm.resource, /\/mcp$/);
  const asm = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);
  const redirect = 'https://claude.example/api/mcp/auth_callback';
  const reg = await (await fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }) })).json();
  assert.match(reg.client_id, /^mcp_/);
  assert.equal((await fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) })).status, 400, 'plain http only on localhost');
  assert.equal((await fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['javascript://x'] }) })).status, 400, 'no arbitrary schemes');
  const appReg = await (await fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Mustered for iOS', redirect_uris: ['mustered://oauth'] }) })).json();
  assert.match(appReg.client_id, /^mcp_/, 'the mobile app registers with its own scheme');
  const appConsent = await fetch(`${BASE}/oauth/authorize?${new URLSearchParams({ client_id: appReg.client_id, response_type: 'code', state: 's', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' })}`, { headers: { cookie } });
  assert.match(await appConsent.text(), /go back to <b>the Mustered app<\/b>/);
  const verifier =randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ client_id: reg.client_id, redirect_uri: redirect, response_type: 'code', state: 'st8', code_challenge: challenge, code_challenge_method: 'S256' });
  const signedOut = await fetch(`${BASE}/oauth/authorize?${q}`, { redirect: 'manual' });
  assert.match(signedOut.headers.get('location') ?? '', /^\/auth\/google\?next=%2Foauth%2Fauthorize/, 'signed out: sign in first, then come back');
  const consent = await fetch(`${BASE}/oauth/authorize?${q}`, { headers: { cookie } });
  assert.equal(consent.status, 200);
  assert.match(await consent.text(), /<b>Claude<\/b> wants to use Mustered as/);
  const approve = (decision: string) => fetch(`${BASE}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...Object.fromEntries(q), decision }).toString() });
  assert.match((await approve('deny')).headers.get('location')!, /error=access_denied&state=st8/);
  const loc = new URL((await approve('allow')).headers.get('location')!);
  assert.equal(loc.origin + loc.pathname, redirect);
  assert.equal(loc.searchParams.get('state'), 'st8');
  const code = loc.searchParams.get('code')!;
  const tokenReq = (v: string) => fetch(`${BASE}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: v, client_id: reg.client_id, redirect_uri: redirect }).toString() });
  assert.equal((await tokenReq('wrong-verifier')).status, 400, 'PKCE: a wrong verifier is refused (and burns the code)');
  const verifier2 = randomBytes(32).toString('base64url');
  const q2 = new URLSearchParams({ ...Object.fromEntries(q), code_challenge: createHash('sha256').update(verifier2).digest('base64url') });
  const loc2 = new URL((await fetch(`${BASE}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...Object.fromEntries(q2), decision: 'allow' }).toString() })).headers.get('location')!);
  const tok = await fetch(`${BASE}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc2.searchParams.get('code')!, code_verifier: verifier2, client_id: reg.client_id, redirect_uri: redirect }).toString() });
  const { access_token, token_type } = await tok.json();
  assert.equal(token_type, 'Bearer');
  const me = await mcp(access_token, 'list_members', { org });
  assert.ok(JSON.stringify(me).includes('Alice'), 'the token works on /mcp as the person who allowed it');
  assert.equal((await fetch(`${BASE}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc2.searchParams.get('code')!, code_verifier: verifier2, client_id: reg.client_id }).toString() })).status, 400, 'a code works once');
  assert.ok((await api('GET', '/api/me/keys')).some((k: any) => k.name === 'Claude (connected app)'), 'listed (and revocable) with personal keys');
  const ext = await fetch(`${BASE}/auth/google?next=//evil.example`, { redirect: 'manual' });
  assert.doesNotMatch(ext.headers.get('location') ?? '', /evil/, 'next never leaves the site');
  console.log('✓ OAuth for MCP clients: discovery, registration, consent, PKCE, single-use code, token works on /mcp');
}
// Start now: skip the quiet period on an item doomedWaits for its agent.
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-idle' } });
const soon = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Start me now', status: 'Todo', assignee: house.agent.id });
const listed = (await api('GET', `/api/projects/${org}/WEB`)).items.find((i: any) => i.ref === soon.ref);
assert.ok(listed.startsAt, 'the board knows when the agent will start');
assert.equal((await api('POST', `/api/start-now/${soon.ref}`)).started, 1);
await runFor(soon.ref);
await assert.rejects(api('POST', `/api/start-now/${soon.ref}`), /Nothing is waiting/);
console.log('✓ start now: the board shows when an agent starts, and a person can skip the wait');
// A hand-off from an agent waits only for the run that made it. An agent working back to back (its next run
// already started) mustn't hold the hand-off for as long as it stays busy.
const handed = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Review my change', status: 'Todo', assignee: house.agent.id }, hooked.key.key);
await db`insert into agent_runs (agent_id, item_id, reasons, status, created_at)
         values (${hooked.agent.id}, ${handed.id}, '{assigned}', 'fired', now() + interval '1 second')`; // the maker's next run
assert.equal((await runFor(handed.ref)).error, null, 'the hand-off starts while its maker is on its next run');
await db`update agent_runs set finished_at = now() where agent_id = ${hooked.agent.id} and finished_at is null`;
console.log('✓ an agent working back to back doesn’t hold its hand-offs');
// Usage and cost: every model call is logged with its tokens; with a price set, the run knows what it cost.
await api('PUT', `/api/orgs/${org}/ai-providers/${prov.id}/prices`, { prices: { 'fake-idle': { input: 2, output: 10 } } });
assert.deepEqual((await api('GET', `/api/orgs/${org}/ai-providers`)).find((p: any) => p.id === prov.id).prices['fake-idle'], { input: 2, output: 10 });
const priced = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Priced run', status: 'Todo', assignee: house.agent.id });
const pricedRun = await runFor(priced.ref);
const pricedDetail = await api('GET', `/api/runs/${pricedRun.id}`);
const calls = pricedDetail.steps.filter((s: any) => s.kind === 'usage');
assert.equal(calls.length, pricedDetail.run.steps, 'one usage line per model call');
assert.deepEqual([calls[0].content.input, calls[0].content.output, calls[0].content.cost], [50, 5, 0.00015], '50 in × $2/M + 5 out × $10/M');
assert.equal(Number(pricedDetail.run.costUsd), 0.00015 * calls.length);
assert.equal(Number(pricedRun.costUsd), 0.00015 * calls.length, 'the agent’s activity shows the cost too');
await api('PUT', `/api/orgs/${org}/ai-providers/${prov.id}/prices`, { prices: {} });
const unpriced = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Unpriced run', status: 'Todo', assignee: house.agent.id });
const unpricedRun = await runFor(unpriced.ref);
assert.equal(unpricedRun.costUsd, null, 'no price: tokens only, no guessed cost');
assert.ok(unpricedRun.inputTokens > 0);
console.log('✓ usage: each model call logged with tokens; priced models give each call and run a cost');
// An agent's comment on another agent's item is a note: in their inbox, but no run.
const noted = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Someone else’s item', status: 'Todo', assignee: rAgent.agent.id });
await api('POST', `/api/comments/${noted.ref}`, { body: 'FYI: found the cause' }, house.key.key);
const rDeliveries = (await api('GET', `/api/agents/${rAgent.agent.id}`)).deliveries.filter((d: any) => d.itemRef === noted.ref);
const note = rDeliveries.find((d: any) => d.reason === 'commented');
assert.ok(note && note.deliveryStatus === null, 'an agent’s comment doesn’t start another agent’s run');
// Tasks added under an agent's issue don't wake it either: it's woken when they're all done.
await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: noted.ref, title: 'Part one', status: 'Backlog' }, house.key.key);
const added = (await api('GET', `/api/agents/${rAgent.agent.id}`)).deliveries.find((d: any) => d.itemRef === noted.ref && d.reason === 'task_added');
assert.ok(added && added.deliveryStatus === null, 'a task added under an issue doesn’t start its owner’s run');
console.log('✓ agents’ comments reach inboxes without starting runs');
// A run cut off by a restart: the next run on the item is told what it already did.
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-worker' } });
const cut = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Cut off midway', status: 'Todo', assignee: house.agent.id });
const cutRun = await runFor(cut.ref);
await db`update agent_runs set error = 'Mustered restarted during the run; queued again' where id = ${cutRun.id}`;
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-idle' } });
await api('POST', `/api/comments/${cut.ref}`, { body: 'carry on' });
for (let i = 0; i < 100 && (await api('GET', `/api/agents/${house.agent.id}`)).runs.filter((r: any) => r.itemRef === cut.ref).length < 2; i++) await new Promise((r) => setTimeout(r, 100));
const resumedRun = (await api('GET', `/api/agents/${house.agent.id}`)).runs.find((r: any) => r.itemRef === cut.ref && r.id !== cutRun.id);
const resumedPrompt = (await api('GET', `/api/runs/${resumedRun.id}`)).steps.find((s: any) => s.kind === 'prompt').content.text;
assert.match(resumedPrompt, /Your previous run on this was cut off .*What it already did/s);
assert.match(resumedPrompt, /- comment .*Built the Pong page/);
console.log('✓ a run cut off by a restart is continued, not redone');
const workMe = await api('GET', '/api/work?assignee=me');
assert.ok(workMe.items.some((i: any) => i.ref === loose.ref), 'my open work, across projects');
const workHouse = await api('GET', `/api/work?assignee=${house.agent.id}`);
assert.ok(workHouse.items.length > 0 && workHouse.items.every((i: any) => i.assigneeName === house.agent.name));
assert.ok((await api('GET', '/api/work?assignee=agents')).items.every((i: any) => i.assigneeKind === 'agent'));
assert.ok(workMe.members.some((m: any) => m.id === house.agent.id), 'with the members to pick from');
console.log('✓ open work by assignee across projects: me, one agent, all agents');

// ---- Alerts: a person's Telegram gets what needs them ----
const telegramMessages: { token: string; chat: string; text: string }[] = [];
const tg = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const m = /^\/bot([^/]+)\/sendMessage$/.exec(req.url ?? '');
    res.writeHead(200, { 'content-type': 'application/json' });
    if (!m || m[1] === 'bad-token-xxxxxxxxxxxxxxx') return res.end(JSON.stringify({ ok: false, description: 'Unauthorized' }));
    const b = JSON.parse(body);
    telegramMessages.push({ token: m[1], chat: String(b.chat_id), text: b.text });
    res.end(JSON.stringify({ ok: true }));
  });
});
await new Promise<void>((r) => tg.listen(4564, r));
await assert.rejects(api('PUT', '/api/me/alerts/telegram', { telegram: { botToken: 'bad-token-xxxxxxxxxxxxxxx', chatId: '42' } }), /Unauthorized/);
await api('PUT', '/api/me/alerts/telegram', { telegram: { botToken: 'good-token-xxxxxxxxxxxxxxx', chatId: '42' } });
assert.match(telegramMessages[0].text, /Mustered will send you alerts here/, 'a test message first');
assert.deepEqual((await api('GET', '/api/me/alerts')).telegram, { chatId: '42' });

// ---- Watchdog: a stalled item gets two nudges, then the project's creator is pinged, once ----
await api('PATCH', `/api/agents/${house.agent.id}`, { runtime: { providerId: prov.id, model: 'fake-idle' } });
const stalledItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Stalls forever', status: 'Todo', assignee: house.agent.id });
await runFor(stalledItem.ref); // fake-idle ends without setting a status: the item just sits there
const stuckId = (await api('GET', `/api/items/${stalledItem.ref}`)).item.id;
const runsOn = async () => (await api('GET', `/api/agents/${house.agent.id}`)).runs.filter((r: any) => r.itemRef === stalledItem.ref);
for (const n of [2, 3]) {
  await api('POST', '/dev/watchdog', { itemId: stuckId, stallSeconds: 0 });
  for (let i = 0; i < 100 && (await runsOn()).filter((r: any) => r.finishedAt).length < n; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await runsOn()).filter((r: any) => r.finishedAt).length, n, `nudge ${n - 1} starts a run`);
}
const nudgePrompt = (await api('GET', `/api/runs/${(await runsOn())[0].id}`)).steps.find((s: any) => s.kind === 'prompt').content.text;
assert.match(nudgePrompt, /watchdog: this has been in "Todo"/);
await api('POST', '/dev/watchdog', { itemId: stuckId, stallSeconds: 0 }); // third time: ping the human
await api('POST', '/dev/watchdog', { itemId: stuckId, stallSeconds: 0 }); // only once
const stuckHistory = (await api('GET', `/api/items/${stalledItem.ref}`)).history.map((e: any) => e.type);
assert.equal(stuckHistory.filter((t: string) => t === 'watchdog.nudged').length, 2);
assert.equal(stuckHistory.filter((t: string) => t === 'watchdog.escalated').length, 1);
const wdInbox = await api('GET', '/api/inbox');
assert.ok(JSON.stringify(wdInbox).includes('watchdog.escalated'), 'the project creator is pinged in their inbox');
console.log('✓ watchdog: stalled item nudged twice, then the project creator pinged once');

// ---- An agent's question to a person: their reply answers it, which unblocks the agent ----
const meNow = await api('GET', '/api/me');
const askerItem = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Waits on a person', status: 'Backlog', assignee: house.agent.id });
const question = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: askerItem.ref, title: 'May I drop the database?', assignee: meNow.id }, house.key.key);
await api('POST', '/api/links', { from: question.ref, to: askerItem.ref, kind: 'blocks' }, house.key.key);
await api('POST', `/api/comments/${question.ref}`, { body: 'Yes, drop it.' });
assert.equal((await api('GET', `/api/items/${question.ref}`)).item.done, true, 'the reply answers the question');
assert.equal((await api('GET', `/api/items/${askerItem.ref}`)).item.blockedBy?.length ?? 0, 0, 'and unblocks the agent');
// A person's own task isn't closed by their comment.
const ownTask = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: askerItem.ref, title: 'Mine', assignee: meNow.id });
await api('POST', `/api/comments/${ownTask.ref}`, { body: 'note to self' });
assert.equal((await api('GET', `/api/items/${ownTask.ref}`)).item.done, false);
console.log('✓ a person replying to an agent’s question answers it and unblocks the agent');
for (let i = 0; i < 60 && !telegramMessages.some((m) => /handed you/.test(m.text)); i++) await new Promise((r) => setTimeout(r, 100));
assert.ok(telegramMessages.some((m) => /Needs you: .*Stalls forever/.test(m.text)), 'the watchdog escalation reaches Telegram');
assert.ok(telegramMessages.some((m) => /handed you .*May I drop the database/.test(m.text)), 'an agent’s question reaches Telegram');
await api('PUT', '/api/me/alerts/telegram', { telegram: null });
tg.close();
console.log('✓ alerts: Telegram test message, watchdog escalations and agents’ questions');

// ---- Push: the iOS app's devices get what's in the inbox (or only what needs the person) ----
const pushes: any[] = [];
const expo = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const msgs = JSON.parse(body);
    pushes.push(...msgs);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: msgs.map((m: any) => (/Gone/.test(m.to) ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: 'x' })) }));
  });
});
await new Promise<void>((r) => expo.listen(4565, r));
await assert.rejects(api('POST', '/api/me/push-devices', { token: 'not-a-push-token' }), /Expo push token/);
await assert.rejects(api('POST', '/api/me/push-devices', { token: 'ExponentPushToken[agentsNever1]' }, house.key.key), /Only people/);
await api('POST', '/api/me/push-devices', { token: 'ExponentPushToken[phoneOne1234]', name: 'iPhone' });
await api('POST', '/api/me/push-devices', { token: 'ExponentPushToken[phoneGone1234]' });
const waitPush = async (pred: (m: any) => boolean) => {
  for (let i = 0; i < 80 && !pushes.some(pred); i++) await new Promise((r) => setTimeout(r, 100));
  return pushes.find(pred);
};
const pushed = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'task', parent: askerItem.ref, title: 'Push me', assignee: meNow.id }, house.key.key);
const p1 = await waitPush((m) => m.data?.ref === pushed.ref && m.to.includes('phoneOne'));
assert.ok(p1, 'an agent handing you work buzzes your phone');
assert.match(p1.title, /Push me/);
assert.match(p1.body, /assigned you/);
assert.equal(p1.priority, 'high');
assert.ok(p1.badge >= 1, 'with the unread count as the badge');
for (let i = 0; i < 40 && (await api('GET', '/api/me/push-devices')).length > 1; i++) await new Promise((r) => setTimeout(r, 100));
assert.equal((await api('GET', '/api/me/push-devices')).length, 1, 'a device Expo says is gone is dropped');
await api('PATCH', '/api/me/push-devices', { token: 'ExponentPushToken[phoneOne1234]', scope: 'needs_me' });
await api('POST', `/api/comments/${pushed.ref}`, { body: 'a **note**' }, house.key.key);
await new Promise((r) => setTimeout(r, 1500));
assert.ok(!pushes.some((m) => m.data?.reason === 'commented' && m.data?.ref === pushed.ref), '"only what needs me" skips comments');
await api('PATCH', '/api/me/push-devices', { token: 'ExponentPushToken[phoneOne1234]', scope: 'all' });
await api('POST', `/api/comments/${pushed.ref}`, { body: 'another **note**' }, house.key.key);
assert.match((await waitPush((m) => m.data?.reason === 'commented' && m.data?.ref === pushed.ref)).body, /: another note$/, 'comments arrive as plain text');
await api('DELETE', '/api/me/push-devices', { token: 'ExponentPushToken[phoneOne1234]' });
assert.equal((await api('GET', '/api/me/push-devices')).length, 0);
expo.close();
console.log('✓ push: devices register, agents’ hand-offs and comments reach the phone, scopes and dead devices handled');

// Switching to a routine turns the in-house runtime off.
await api('PATCH', `/api/agents/${house.agent.id}`, { routineUrl: `http://localhost:4556/v1/claude_code/routines/trig_${run}/fire`, routineToken: 'sk-ant-oat01-test-token' });
assert.equal((await api('GET', `/api/agents/${house.agent.id}`)).agent.runtime, null);
llmServer.close();
console.log('✓ in-house agents: provider test, tool-driven run to Done, transcript and tokens, quiet stop, step limit, rejected key, one runtime at a time');

// ---- Recurring items ----
const aliceEmail = `alice-${run}@example.com`;
const scheduleIn = { name: 'Daily Pi check', cron: '0 9 * * *', timezone: 'Europe/Bucharest', title: 'Pi check {date}', body: 'Run on {weekday}.', status: 'Todo', assignee: aliceEmail };
await assert.rejects(api('POST', `/api/projects/${org}/WEB/schedules`, { ...scheduleIn, cron: '0 25 * * *' }), /Invalid schedule/);
await assert.rejects(api('POST', `/api/projects/${org}/WEB/schedules`, { ...scheduleIn, timezone: 'Mars/Base' }), /Unknown timezone/);
await assert.rejects(api('POST', `/api/projects/${org}/WEB/schedules`, { ...scheduleIn, status: 'Nope' }), /Unknown column/);
const daily = await api('POST', `/api/projects/${org}/WEB/schedules`, scheduleIn);
const next = new Date(daily.nextRunAt);
assert.equal(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Bucharest', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(next), '09:00');
assert.ok(next.getTime() > Date.now() && next.getTime() - Date.now() <= 86_400_000);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(new Date());
const ran = await api('POST', `/api/schedules/${daily.id}/run`);
const made = await api('GET', `/api/items/${ran.ref}`);
assert.equal(made.item.title, `Pi check ${today}`);
assert.match(made.item.body, /^Run on \w+day\.$/);
assert.equal(made.item.status, 'Todo');
assert.equal(made.item.assigneeName, 'Alice');
assert.equal(made.history.find((e: any) => e.type === 'item.created').data.schedule, 'Daily Pi check');
await api('PATCH', `/api/schedules/${daily.id}`, { ...scheduleIn, skipIfOpen: true });
assert.equal((await api('POST', `/api/schedules/${daily.id}/run`)).skipped, true, 'previous one still open');
// Downtime: the 9:00 run was missed hours ago. It runs once to catch up, then waits for the next 9:00.
await api('PATCH', `/api/schedules/${daily.id}`, { ...scheduleIn, skipIfOpen: false });
await db`update schedules set next_run_at = now() - interval '5 hours' where id = ${daily.id}`;
const nudge = await api('POST', `/api/projects/${org}/WEB/schedules`, { ...scheduleIn, name: 'nudge', enabled: false }); // saving wakes the scheduler
// The catch-up is dated for the slot it makes up (5 hours ago: yesterday, just after midnight), so count by prefix.
const countChecks = async () => (await api('GET', `/api/projects/${org}/WEB`)).items.filter((i: any) => i.title.startsWith('Pi check ')).length;
for (let i = 0; i < 30 && (await countChecks()) < 2; i++) await new Promise((r) => setTimeout(r, 100));
await new Promise((r) => setTimeout(r, 500));
assert.equal(await countChecks(), 2, 'caught up exactly once');
const after = (await api('GET', `/api/projects/${org}/WEB/schedules`)).find((x: any) => x.id === daily.id);
assert.ok(new Date(after.nextRunAt).getTime() > Date.now(), 'next run is in the future again');
await api('DELETE', `/api/schedules/${nudge.id}`);
console.log('✓ recurring items: validation, 9:00 in its timezone, run now, {date}, skip-if-open, one catch-up after downtime');

// ---- Skills: routing by skill and column default, load spread, waiting, rerouting, done → creator ----
const mk = async (name: string, skills: string[]) => {
  const a = await api('POST', `/api/orgs/${org}/agents`, { name: `${name}-${run}` });
  await api('PATCH', `/api/orgs/${org}/members/${a.agent.id}`, { skills });
  return a;
};
const pm = await mk('pm', ['Product']);
const be1 = await mk('be1', ['backend']);
const be2 = await mk('be2', ['backend']);
const pipe = await api('POST', `/api/orgs/${org}/projects`, { name: 'Pipeline', key: 'PIPE' });
await api('PATCH', `/api/projects/${org}/PIPE`, {
  columns: pipe.columns.map((c: string) => ({ name: c, from: c, skill: c === 'Todo' ? 'product' : null })),
});
assert.deepEqual((await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.id === pm.agent.id).skills, ['product'], 'skills are normalized');
const feature = await api('POST', `/api/projects/${org}/PIPE/items`, { type: 'issue', title: 'Saved searches', status: 'Todo' });
assert.equal(feature.assigneeName, `pm-${run}`, 'unassigned item in Todo goes to the product owner');
const fHist = (await api('GET', `/api/items/${feature.ref}`)).history;
assert.ok(fHist.some((e: any) => e.data.routedBy === 'product'));
// The PM plans by skill; backend work spreads over both backend agents; db work waits for someone with db.
const t1 = await mcp(pm.key.key, 'create_task', { issue: feature.ref, title: 'Backend API', skill: 'backend', status: 'Todo' });
const t2 = await mcp(pm.key.key, 'create_task', { issue: feature.ref, title: 'Email job', skill: 'backend', status: 'Todo' });
assert.deepEqual([t1.assigneeName, t2.assigneeName].sort(), [`be1-${run}`, `be2-${run}`], 'least busy first');
const t3 = await mcp(pm.key.key, 'create_task', { issue: feature.ref, title: 'Schema', skill: 'db', status: 'Todo' });
assert.equal(t3.assigneeName, null, 'nobody has db yet');
await mcp(pm.key.key, 'link_items', { from: t3.ref, to: t1.ref, kind: 'blocks' });
const plan = (await api('GET', `/api/items/${feature.ref}`)).tasks;
assert.deepEqual(plan.find((t: any) => t.ref === t1.ref).blockedBy, [t3.ref]);
assert.equal(plan.find((t: any) => t.ref === t3.ref).skill, 'db');
await api('PATCH', `/api/orgs/${org}/members/${be1.agent.id}`, { skills: ['backend', 'db'] });
assert.equal((await api('GET', `/api/items/${t3.ref}`)).item.assigneeName, `be1-${run}`, 'waiting work is routed when someone gains the skill');
// An explicit unassign sticks; a column move with no skill falls back to the column default.
await api('PATCH', `/api/items/${t2.ref}`, { assignee: null });
assert.equal((await api('GET', `/api/items/${t2.ref}`)).item.assigneeId, null);
// Deleting an agent hands its open work to another member with the skill.
const t2owner = t2.assigneeName === `be1-${run}` ? be1 : be2;
const otherBe = t2owner === be1 ? be2 : be1;
const t1owner = t1.assigneeName === `be1-${run}` ? be1 : be2;
if (t1owner !== otherBe) {
  await api('DELETE', `/api/agents/${t1owner.agent.id}`);
  assert.equal((await api('GET', `/api/items/${t1.ref}`)).item.assigneeName, otherBe.agent.name, 'rerouted on delete');
}
// Roles: owners change them; agents stay members; the last owner stays.
await assert.rejects(api('PATCH', `/api/orgs/${org}/members/${pm.agent.id}`, { role: 'admin' }), /Agents are always members/);
const ownerId = (await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.role === 'owner').id;
await assert.rejects(api('PATCH', `/api/orgs/${org}/members/${ownerId}`, { role: 'member' }), /at least one owner/);
// Code review hand-off: Review hands tasks to a reviewer who isn't the author; sent back, they return.
const rv = await mk('rv', ['review']);
await api('PATCH', `/api/orgs/${org}/members/${otherBe.agent.id}`, { skills: ['backend', 'review'] }); // an author who also reviews
await api('PATCH', `/api/projects/${org}/PIPE`, {
  columns: pipe.columns.map((c: string) => ({ name: c, from: c, skill: c === 'Todo' ? 'product' : null, handoff: c === 'Review' ? 'review' : null })),
});
const t4 = await api('POST', `/api/projects/${org}/PIPE/items`, { type: 'task', parent: feature.ref, title: 'Search index', assignee: otherBe.agent.id, status: 'In progress' });
await mcp(otherBe.key.key, 'update_item', { ref: t4.ref, status: 'Review' });
let t4now = (await api('GET', `/api/items/${t4.ref}`)).item;
assert.equal(t4now.assigneeName, `rv-${run}`, 'handed to a reviewer, never the author');
await mcp(rv.key.key, 'comment', { ref: t4.ref, body: 'Add an index on (org_id, created_at).' });
await mcp(rv.key.key, 'update_item', { ref: t4.ref, status: 'In progress' });
assert.equal((await api('GET', `/api/items/${t4.ref}`)).item.assigneeName, otherBe.agent.name, 'changes requested: back to the author');
await mcp(otherBe.key.key, 'update_item', { ref: t4.ref, status: 'Review' });
await mcp(rv.key.key, 'update_item', { ref: t4.ref, status: 'Done' });
t4now = (await api('GET', `/api/items/${t4.ref}`)).item;
assert.equal(t4now.done, true);
assert.equal(t4now.handedOffFrom, null);
const rvInbox = await mcp(rv.key.key, 'get_inbox', {});
assert.ok(rvInbox.some((n: any) => n.reason === 'review_requested' && n.itemRef === t4.ref));
// Definition-of-done gate: an agent can't close an issue with open tasks.
await assert.rejects(mcp(pm.key.key, 'update_item', { ref: feature.ref, status: 'Done' }), /still has open tasks/);
for (const t of (await api('GET', `/api/items/${feature.ref}`)).tasks.filter((t: any) => !t.done)) {
  await api('PATCH', `/api/items/${t.ref}`, { status: 'Done' });
}
console.log('✓ review hand-off: reviewer ≠ author, changes go back to the author; agents can’t close issues with open tasks');

// Done → the human who created the issue hears about it.
await mcp(pm.key.key, 'update_item', { ref: feature.ref, status: 'Done' });
assert.ok((await api('GET', '/api/inbox?unread=1')).some((n: any) => n.reason === 'done' && n.itemRef === feature.ref));
console.log('✓ skills: column default intake, least-busy spread, waiting work routed, explicit unassign kept, reroute on delete, done → creator');

// ---- Project settings: columns (rename carries items, removal needs empty), delete ----
await assert.rejects(api('POST', `/api/orgs/${org}/projects`, { name: 'x', key: 'SETTINGS' }), /reserved/);
const ops = await api('POST', `/api/orgs/${org}/projects`, { name: 'Ops', key: 'OPS' });
const inReview = await api('POST', `/api/projects/${org}/OPS/items`, { type: 'issue', title: 'Check backups', status: 'Review' });
const opsSchedule = await api('POST', `/api/projects/${org}/OPS/schedules`, { ...scheduleIn, status: 'Review', enabled: false });
const doneItem = await api('POST', `/api/projects/${org}/OPS/items`, { type: 'issue', title: 'Old chore', status: 'Done' });
assert.equal(ops.columns.join(','), 'Backlog,Todo,In progress,Review,Done');
await assert.rejects(
  api('PATCH', `/api/projects/${org}/OPS`, { columns: [{ name: 'Backlog', from: 'Backlog' }, { name: 'Done', from: 'Done' }] }),
  /Move the items out first: Review has 1/,
);
// Rename Review→QA and In progress↔Todo swap, drop nothing, add Shipped as the new done column.
await api('PATCH', `/api/projects/${org}/OPS`, {
  columns: [
    { name: 'Backlog', from: 'Backlog' }, { name: 'In progress', from: 'Todo' }, { name: 'Todo', from: 'In progress' },
    { name: 'QA', from: 'Review' }, { name: 'Done', from: 'Done' }, { name: 'Shipped' },
  ],
});
assert.equal((await api('GET', `/api/items/${inReview.ref}`)).item.status, 'QA');
assert.equal((await api('GET', `/api/projects/${org}/OPS/schedules`)).find((x: any) => x.id === opsSchedule.id).status, 'QA', 'schedules follow renames');
assert.equal((await api('GET', `/api/items/${doneItem.ref}`)).item.done, false, '"Done" is no longer the last column');
cookie = '';
await api('POST', '/auth/dev', { email: `dave-${run}@example.com` });
const daveCookie = cookie;
cookie = aliceCookieForSettings;
await api('POST', `/api/orgs/${org}/invites`, { email: `dave-${run}@example.com` });
cookie = daveCookie;
await api('POST', '/auth/dev', { email: `dave-${run}@example.com` }); // accepts the invite as a member
await assert.rejects(api('PATCH', `/api/projects/${org}/OPS`, { guidelines: 'nope' }), /Requires an org admin/);
await assert.rejects(api('PATCH', `/api/orgs/${org}`, { name: 'nope' }), /Requires an org admin/);
await assert.rejects(api('POST', `/api/projects/${org}/OPS/schedules`, scheduleIn), /Requires an org admin/);
cookie = aliceCookieForSettings;
await assert.rejects(api('DELETE', `/api/projects/${org}/OPS`, { confirm: 'WEB' }), /Type the project key/);
await api('DELETE', `/api/projects/${org}/OPS`, { confirm: 'ops' });
await assert.rejects(api('GET', `/api/items/${inReview.ref}`), /404/);
console.log('✓ project settings: columns rename/swap/add, removal guarded, done recomputed, admin-only, delete');

// ---- Members and agents: rename, delete (deactivate), remove people, cancel invites ----
const aliceCookie = cookie;
const bobInvite = await api('POST', `/api/orgs/${org}/invites`, { email: `Bob-${run}@Example.com` });
assert.equal(bobInvite.status, 'invited');
assert.equal(bobInvite.email, `bob-${run}@example.com`, 'addresses are lowercased');
const bobToken = bobInvite.link.split('/invite/')[1];
const carolInvites = await api('POST', `/api/orgs/${org}/invites`, { emails: [`carol-${run}@example.com`, `dave-${run}@example.com`], role: 'member' });
assert.deepEqual(carolInvites.results.map((r: any) => r.status), ['invited', 'member'], 'several at once; members are reported, not re-invited');
const carolToken = carolInvites.results[0].link.split('/invite/')[1];
await assert.rejects(api('POST', `/api/orgs/${org}/invites`, { email: 'not-an-email' }), /isn’t an email address/);
cookie = '';
const bobPage = await api('GET', `/api/invites/${bobToken}`); // no sign-in needed
assert.equal(bobPage.status, 'pending');
assert.equal(bobPage.email, `bob-${run}@example.com`);
assert.equal(bobPage.inviter, 'Alice');
assert.equal((await api('GET', '/api/invites/nonsense')).status, 'unknown');
cookie = aliceCookie;
const resent = await api('POST', `/api/orgs/${org}/invites/${encodeURIComponent(`bob-${run}@example.com`)}/resend`);
assert.notEqual(resent.link, bobInvite.link, 'resending makes a new link');
cookie = '';
assert.equal((await api('GET', `/api/invites/${bobToken}`)).status, 'unknown', 'and the old one stops working');
const bobToken2 = resent.link.split('/invite/')[1];
const bob = await api('POST', '/auth/dev', { email: `bob-${run}@example.com`, name: `Bob ${run}` }).then(() => api('GET', '/api/me'));
const bobCookie = cookie;
assert.equal((await api('GET', `/api/invites/${bobToken2}`)).status, 'accepted', 'signing in as the invited address accepts it');
assert.ok((await api('GET', '/api/me')).orgs.some((o: any) => o.slug === org));
cookie = aliceCookie;
assert.ok(!(await api('GET', `/api/orgs/${org}`)).invites.some((i: any) => i.email.startsWith('bob')), 'accepted invites leave the pending list');
const bobTask = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Bob owns this', assignee: bob.id });
cookie = bobCookie;
const aliceId = (await api('GET', `/api/orgs/${org}`)).members.find((m: any) => m.role === 'owner').id;
await assert.rejects(api('DELETE', `/api/orgs/${org}/members/${aliceId}`), /Requires an org admin/);
cookie = aliceCookie;
await assert.rejects(api('DELETE', `/api/orgs/${org}/members/${aliceId}`), /at least one owner/);
await api('DELETE', `/api/orgs/${org}/invites/carol-${run}@example.com`);
assert.ok(!(await api('GET', `/api/orgs/${org}`)).invites.some((i: any) => i.email.startsWith('carol')));
assert.equal((await api('GET', `/api/invites/${carolToken}`)).status, 'unknown', 'a canceled invite’s link stops working');
const removed = await api('DELETE', `/api/orgs/${org}/members/${bob.id}`);
assert.equal(removed.unassigned, 1);
const bobTaskAfter = await api('GET', `/api/items/${bobTask.ref}`);
assert.equal(bobTaskAfter.item.assigneeId, null);
assert.ok(bobTaskAfter.history.some((e: any) => e.type === 'item.updated' && e.data.changes.assignee?.[1] === null));
cookie = bobCookie;
await assert.rejects(api('GET', `/api/items/${bobTask.ref}`), /404/);
assert.ok(!(await api('GET', '/api/inbox')).some((n: any) => n.itemRef === bobTask.ref), 'no items from orgs you left');
cookie = aliceCookie;
console.log('✓ member removal: permissions, last owner kept, items unassigned, access and inbox gone; invite cancelled');

const temp = await api('POST', `/api/orgs/${org}/agents`, { name: `temp-${run}` });
await api('PATCH', `/api/agents/${temp.agent.id}`, { name: `renamed-${run}` });
assert.equal((await mcp(temp.key.key, 'whoami')).name, `renamed-${run}`);
const tempTask = await api('POST', `/api/projects/${org}/WEB/items`, { type: 'issue', title: 'Temp work', assignee: temp.agent.id });
await mcp(temp.key.key, 'comment', { ref: tempTask.ref, body: 'On it.' });
assert.equal((await api('DELETE', `/api/agents/${temp.agent.id}`)).unassigned, 1);
await assert.rejects(mcp(temp.key.key, 'whoami'), /./);
await assert.rejects(api('GET', `/api/agents/${temp.agent.id}`), /404/);
assert.ok(!(await api('GET', `/api/orgs/${org}`)).members.some((m: any) => m.id === temp.agent.id));
const tempAfter = await api('GET', `/api/items/${tempTask.ref}`);
assert.equal(tempAfter.item.assigneeId, null);
assert.equal(tempAfter.comments[0].authorName, `renamed-${run}`, 'history keeps the deleted agent');
console.log('✓ agent rename and delete: keys revoked, removed from org, items unassigned, history kept');

// API reference is generated from the registered routes: complete and self-describing.
const help = await (await fetch(`${BASE}/api/help`)).text();
assert.doesNotMatch(help, /\(undocumented\)/, 'every /api route has docs');
assert.match(help, /PATCH \/api\/items\/\{ref\}\n.*\n.*\n  body:\n(.*\n)*?    status\?: string/);
console.log('✓ /api/help generated from routes:', help.split('\n').filter((l) => /^(GET|POST|PATCH|DELETE) /.test(l)).length, 'endpoints; payload', fires[0].text.length, 'chars');

// ---- Images: upload (JSON base64 + multipart + MCP) and serve, scoped to org membership (TAS-2) ----
assert.match(help, /POST \/api\/orgs\/\{org\}\/images/);
assert.match(help, /GET \/api\/images\/\{id\}/);
const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const uploaded = await api('POST', `/api/orgs/${org}/images`, { data: png1x1.toString('base64'), mimeType: 'image/png' });
assert.match(uploaded.url, new RegExp(`/api/images/${uploaded.id}$`));
const served = await fetch(uploaded.url, { headers: { cookie } });
assert.equal(served.status, 200);
assert.equal(served.headers.get('content-type'), 'image/png');
assert.equal(served.headers.get('cache-control'), 'public, max-age=31536000, immutable');
assert.ok(Buffer.from(await served.arrayBuffer()).equals(png1x1), 'served bytes match what was uploaded');

// The browser's path: multipart/form-data with one file field.
const form = new FormData();
form.append('file', new Blob([png1x1], { type: 'image/png' }), 'pixel.png');
const multipartRes = await fetch(`${BASE}/api/orgs/${org}/images`, { method: 'POST', headers: { cookie }, body: form });
assert.equal(multipartRes.status, 201);
const multipartImg = await multipartRes.json();
assert.notEqual(multipartImg.id, uploaded.id);
assert.equal((await fetch(multipartImg.url, { headers: { cookie } })).status, 200);

// The MCP tool calls the same domain function as the REST route.
const mcpUpload = await mcp(poller.key.key, 'upload_image', { org, data: png1x1.toString('base64'), mime_type: 'image/png' });
assert.match(mcpUpload.url, /\/api\/images\//);
assert.equal((await fetch(mcpUpload.url, { headers: { cookie } })).status, 200);

// TAS-14: /mcp had no bodyLimit override, so it fell back to Fastify's default 1MB cap — a base64 image
// comfortably under the domain's 8MB limit (a normal screenshot) failed at the HTTP layer before
// upload_image's domain code ever ran. 2MB is over that old 1MB default and under the 8MB cap.
const midSize = Buffer.alloc(2 * 1024 * 1024, 7);
const mcpMidUpload = await mcp(poller.key.key, 'upload_image', { org, data: midSize.toString('base64'), mime_type: 'image/png' });
assert.match(mcpMidUpload.url, /\/api\/images\//);
assert.equal((await fetch(mcpMidUpload.url, { headers: { cookie } })).status, 200);

// Rejections: wrong type, too large — a 400, nothing stored.
await assert.rejects(api('POST', `/api/orgs/${org}/images`, { data: Buffer.from('hi').toString('base64'), mimeType: 'text/plain' }), /Unsupported image type/);
const tooBig = Buffer.alloc(8 * 1024 * 1024 + 1);
await assert.rejects(api('POST', `/api/orgs/${org}/images`, { data: tooBig.toString('base64'), mimeType: 'image/png' }), /exceeds/);
const bigForm = new FormData();
bigForm.append('file', new Blob([tooBig], { type: 'image/png' }), 'big.png');
const bigMultipartRes = await fetch(`${BASE}/api/orgs/${org}/images`, { method: 'POST', headers: { cookie }, body: bigForm });
assert.equal(bigMultipartRes.status, 400);

// TAS-14: the JSON route's bodyLimit only had ~16KB of slack past the exact 8MB cap, so a realistically
// oversized upload (a user's photo a few hundred KB over, not just 1 byte) tripped Fastify's own blunt
// body-size cutoff instead of reaching domain.uploadImage's clean 400. This is ~500KB over the cap.
const realisticallyOversized = Buffer.alloc(8 * 1024 * 1024 + 512 * 1024);
await assert.rejects(api('POST', `/api/orgs/${org}/images`, { data: realisticallyOversized.toString('base64'), mimeType: 'image/png' }), /exceeds/);

// Access: no enumeration oracle — unknown id, not signed in, and signed in but not a member all read the same.
assert.equal((await fetch(`${BASE}/api/images/00000000-0000-0000-0000-000000000000`, { headers: { cookie } })).status, 404);
assert.equal((await fetch(uploaded.url)).status, 401);
assert.equal((await fetch(uploaded.url, { headers: { cookie: bobCookie } })).status, 404, 'bob left this org; same 404 as unknown');
assert.equal(
  (await fetch(`${BASE}/api/orgs/${org}/images`, { method: 'POST', headers: { cookie: bobCookie, 'content-type': 'application/json' }, body: JSON.stringify({ data: png1x1.toString('base64'), mimeType: 'image/png' }) })).status,
  404,
);
console.log('✓ images: JSON + multipart + MCP upload, served with immutable caching, size/type limits, no enumeration oracle, oversized-but-realistic uploads get a clean 400');

// Starter setup: a new org gets a PM, Dev and QA; its projects are set up for them.
const starter = `start-${run}`;
await api('POST', '/api/orgs', { slug: starter, name: 'Starter' });
const sOrg = await api('GET', `/api/orgs/${starter}`);
const sAgents = Object.fromEntries(sOrg.members.filter((m: any) => m.kind === 'agent').map((m: any) => [m.name, m]));
assert.deepEqual(Object.keys(sAgents).sort(), ['Dev', 'Lead', 'PM', 'QA']);
assert.deepEqual(sAgents.Lead.skills, ['architecture', 'review']);
assert.deepEqual(sAgents.PM.skills, ['product']);
assert.deepEqual(sAgents.QA.skills, ['qa']);
assert.ok(sAgents.Dev.skills.includes('backend') && sAgents.PM.description.startsWith('You are the product manager'));
assert.equal(sOrg.agentReady, true);
assert.equal(sAgents.PM.connected, false, 'not connected until it has a routine, webhook or used key');
const sProj = await api('POST', `/api/orgs/${starter}/projects`, { name: 'App' });
assert.deepEqual(sProj.columnSkills, { Todo: 'product' });
assert.deepEqual(sProj.columnHandoffs, { Review: 'review' });
assert.match(sProj.guidelines, /## How work flows here/);
const sIssue = await api('POST', `/api/projects/${starter}/APP/items`, { type: 'issue', title: 'Dark mode', status: 'Todo' });
assert.equal(sIssue.assigneeName, 'PM');
const pmView = await api('GET', `/api/agents/${sAgents.PM.id}`);
assert.match(pmView.routine.instructions, /Your role and hard limits:\nYou are the product manager/);
const blank = await api('POST', `/api/orgs/${starter}/projects`, { name: 'Scratch', setup: 'blank' });
assert.deepEqual(blank.columnSkills, {});
assert.equal((await api('POST', `/api/orgs/${org}/projects`, { name: 'Plain' })).guidelines, '', 'orgs without product+build+qa get blank projects');
await api('DELETE', `/api/orgs/${starter}`, { confirm: starter });
console.log('✓ starter setup: new org gets PM/Lead/Dev/QA; its projects route Todo to the PM and start from the pipeline guidelines');
// An existing org without the team adds it later, run by Tasks on one provider and model.
const lateOrg = `late-${run}`;
await api('POST', '/api/orgs', { slug: lateOrg, name: 'Late', starterAgents: false });
assert.equal((await api('GET', `/api/orgs/${lateOrg}`)).agentReady, false);
await api('POST', `/api/orgs/${lateOrg}/agents`, { name: 'QA' }); // a name already taken is skipped
const lateProv = await api('POST', `/api/orgs/${lateOrg}/ai-providers`, { provider: 'openai-compatible', apiKey: 'sk-test-key', baseUrl: 'http://localhost:4557/v1' }).catch(() => null);
const team = await api('POST', `/api/orgs/${lateOrg}/starter-team`, { runtime: lateProv ? { providerId: lateProv.id, model: 'fake-idle' } : null });
assert.deepEqual(team.created.map((a: any) => a.name), ['PM', 'Lead', 'Dev']);
const devAgent = await api('GET', `/api/agents/${team.created[2].id}`);
if (lateProv) assert.deepEqual([devAgent.runtime?.model, devAgent.runtime?.maxSteps], ['fake-idle', 100]);
assert.equal((await api('POST', `/api/orgs/${lateOrg}/starter-team`, {})).created.length, 0);
console.log('✓ starter team for an existing org: skips taken names, runs in Tasks with one model');

// Deleting an org: owner + typed slug; cascades, cleans up cross-org links, revokes its agents.
const other = `other-${run}`;
await api('POST', '/api/orgs', { slug: other, name: 'Other', starterAgents: false });
await api('POST', `/api/orgs/${other}/projects`, { key: 'OPS', name: 'Ops' });
const opsIssue = await api('POST', `/api/projects/${other}/OPS/items`, { type: 'issue', title: 'Rotate certs', triggeredBy: task.ref });
assert.equal((await api('GET', `/api/items/${opsIssue.ref}`)).links.length, 1);
await assert.rejects(api('DELETE', `/api/orgs/${org}`, { confirm: 'nope' }), /to confirm/);
await assert.rejects(api('DELETE', `/api/orgs/${org}`, { confirm: org }, poller.key.key), /Only an owner/);
await api('DELETE', `/api/orgs/${org}`, { confirm: org });
await assert.rejects(api('GET', `/api/orgs/${org}`), /404/);
assert.equal((await api('GET', `/api/items/${opsIssue.ref}`)).links.length, 0);
await assert.rejects(mcp(hooked.key.key, 'whoami'), /./);
console.log('✓ org deletion (owner-only, confirmed, cascades, agents revoked)');

// Email infra (migration 020): timezone column, explicit prefs, once-per-day claims.
{
  const [acct] = await db`select id, timezone from accounts limit 1`;
  assert.equal(acct.timezone, null);
  await db`update accounts set timezone = 'Europe/Bucharest' where id = ${acct.id}`;
  await db`insert into email_prefs (account_id, topic, enabled) values (${acct.id}, 'assigned_summary', false)`;
  await assert.rejects(db`insert into email_prefs (account_id, topic, enabled) values (${acct.id}, 'assigned_summary', true)`, /duplicate key/);
  await db`insert into email_prefs (account_id, topic, scope, enabled) values (${acct.id}, 'project_digest', 'p1', true)`;
  await db`insert into email_sends (account_id, topic, local_date, status) values (${acct.id}, 'assigned_summary', '2026-01-01', 'sending')`;
  const dup = await db`insert into email_sends (account_id, topic, local_date, status) values (${acct.id}, 'assigned_summary', '2026-01-01', 'sending') on conflict do nothing returning 1`;
  assert.equal(dup.length, 0);
  await assert.rejects(db`update email_sends set status = 'bogus' where account_id = ${acct.id}`, /check/);
  await db`delete from email_sends where account_id = ${acct.id}`;
  await db`delete from email_prefs where account_id = ${acct.id}`;
  await db`update accounts set timezone = null where id = ${acct.id}`;
}
console.log('✓ email tables: timezone, prefs (explicit choice per scope), one claim per user/topic/day');

// Email preferences API, timezone and signed unsubscribe links (TAS-37).
{
  const { unsubscribeToken } = await import('../src/emailPrefs.js'); // same SECRETS_KEY as the server (dev default)
  cookie = '';
  await api('POST', '/auth/dev', { email: `prefs-${run}@example.com` });
  const me = await api('GET', '/api/me');
  assert.equal(me.timezone, null);
  assert.deepEqual((await api('GET', '/api/me/email')).topics, { assignedSummary: true, projectDigest: { enabled: false, projects: [] } }); // summary on, digest off by default (TAS-43)
  await assert.rejects(api('PUT', '/api/me/timezone', { timezone: 'Mars/Base' }), /400/);
  assert.equal((await api('PUT', '/api/me/timezone', { timezone: 'Europe/Bucharest' })).timezone, 'Europe/Bucharest');
  assert.equal((await api('PUT', '/api/me/timezone', { timezone: 'Asia/Tokyo' })).timezone, 'Europe/Bucharest'); // never overwrites
  assert.equal((await api('PUT', '/api/me/email', { timezone: 'Asia/Tokyo' })).timezone, 'Asia/Tokyo'); // explicit change does
  assert.equal((await api('GET', '/api/me')).timezone, 'Asia/Tokyo');

  const t = unsubscribeToken(me.id, 'assigned_summary');
  const anon = (method: string, path: string) => fetch(BASE + path, { method, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: method === 'POST' ? 'List-Unsubscribe=One-Click' : undefined });
  const [p, sig] = t.split('.');
  const bad = await anon('GET', `/api/email/unsubscribe?t=${p}.${sig.slice(0, -2)}AA`);
  assert.equal(bad.status, 400);
  assert.equal((await api('GET', '/api/me/email')).topics.assignedSummary, true); // tamper changed nothing
  const got = await anon('GET', `/api/email/unsubscribe?t=${encodeURIComponent(t)}`); // no session cookie sent
  assert.equal(got.status, 200);
  assert.ok((await got.text()).includes('unsubscribed'));
  assert.equal((await api('GET', '/api/me/email')).topics.assignedSummary, false);
  assert.equal((await anon('POST', `/api/email/unsubscribe?t=${encodeURIComponent(t)}`)).status, 200); // one-click, idempotent
  assert.equal((await api('GET', '/api/me/email')).topics.assignedSummary, false);
  assert.equal((await anon('POST', `/api/email/resubscribe?t=${encodeURIComponent(t)}`)).status, 200);
  assert.equal((await api('GET', '/api/me/email')).topics.assignedSummary, true);
  assert.equal((await api('PUT', '/api/me/email', { assignedSummary: false })).topics.assignedSummary, false);
  const agentTok = unsubscribeToken('00000000-0000-0000-0000-000000000000', 'assigned_summary');
  assert.equal((await anon('POST', `/api/email/unsubscribe?t=${encodeURIComponent(agentTok)}`)).status, 200); // unknown account: no-op
}
console.log('✓ email prefs: timezone (set-once vs explicit), signed unsubscribe/resubscribe, tamper rejected');

// Assigned-items summary (TAS-39): the daily job end to end, with simulated time and a captured transport.
{
  const { setTransportForTests } = await import('../src/mailer.js');
  await import('../src/assignedSummary.js'); // registers the job in this process
  const { mailTick } = await import('../src/mailScheduler.js');
  const { unsubscribeToken } = await import('../src/emailPrefs.js');
  const sent: any[] = [];
  let failing = false;
  setTransportForTests({ async send(e) { if (failing) throw new Error('smtp down'); sent.push(e); } });
  const mine = (to: string) => sent.filter((e) => e.to === to);

  const mk = async (name: string) => {
    cookie = '';
    await api('POST', '/auth/dev', { email: `${name}-${run}@example.com`, name });
    return api('GET', '/api/me');
  };
  const eve = await mk('sumeve');
  const sumOrg = `sum-${run}`;
  await api('POST', '/api/orgs', { slug: sumOrg, name: 'Sum', starterAgents: false });
  await api('POST', `/api/orgs/${sumOrg}/projects`, { key: 'SUM', name: 'Summaries' });
  const eveMail = `sumeve-${run}@example.com`;
  const item = (title: string, status: string, extra: object = {}) =>
    api('POST', `/api/projects/${sumOrg}/SUM/items`, { type: 'issue', title, status, assignee: eveMail, ...extra });
  const open = await item('Open <b>thing</b>', 'In progress');
  await item('Backlog thing', 'Backlog');
  await item('Finished thing', 'Done');
  await api('POST', `/api/projects/${sumOrg}/SUM/items`, { type: 'task', title: 'Child task', status: 'Todo', assignee: eveMail, parent: open.ref });
  const fay = await mk('sumfay'); // second user in another zone, nothing assigned
  await db`update accounts set timezone = 'Europe/Bucharest' where id = ${eve.id}`;
  await db`update accounts set timezone = 'America/Los_Angeles' where id = ${fay.id}`;
  const fayMail = `sumfay-${run}@example.com`;
  const gus = await mk('sumgus'); // Bucharest too, but nothing assigned
  const gusMail = `sumgus-${run}@example.com`;
  await db`update accounts set timezone = 'Europe/Bucharest' where id = ${gus.id}`;
  // Eve is in Bucharest (UTC+2 in March): 05:00Z = 07:00 there, 21:00 the day before in Los Angeles.
  const day = (h: string) => new Date(`2030-03-05T${h}:00Z`);

  await mailTick(day('04:00'));
  assert.equal(mine(eveMail).length, 0, 'before 07:00 local: nothing');
  await mailTick(day('05:00'));
  assert.equal(mine(eveMail).length, 1, 'at 07:00 local: one summary');
  const m = mine(eveMail)[0];
  assert.match(m.subject, /^Your open items: 2 in 1 project$/);
  assert.ok(m.text.includes('Open <b>thing</b>') && m.text.includes('Child task') && !m.text.includes('Backlog thing') && !m.text.includes('Finished thing'));
  assert.ok(m.text.includes(`/app/i/${sumOrg}/SUM-${open.number}`) && m.text.includes(`(in ${open.ref}`), 'links and parent issue');
  assert.ok(m.html.includes('Open &#60;b&#62;thing') && !m.html.includes('<b>thing'), 'html escaped');
  assert.ok(m.text.includes('/api/email/unsubscribe?t=') && m.html.includes('/api/email/unsubscribe?t='), 'unsubscribe footer');
  assert.match(m.headers['List-Unsubscribe'], /\/api\/email\/unsubscribe\?t=/);
  assert.equal(mine(gusMail).length, 0, 'no open items: nothing sent');
  await mailTick(day('05:01'));
  assert.equal(mine(eveMail).length, 1, 'second tick, same local date: no duplicate');
  assert.equal((await db`select status from email_sends where account_id = ${gus.id} and topic = 'assigned_summary' and local_date = '2030-03-05'`)[0]?.status, 'empty', 'empty day recorded, not re-evaluated');

  // Another zone fires at its own 07:00 (14:00Z in LA, standard time on 2030-03-05).
  await db`insert into memberships (org_id, account_id, role) select id, ${fay.id}, 'member' from orgs where slug = ${sumOrg}`;
  await db`insert into items (project_id, number, type, title, status, assignee_id, created_by)
           select p.id, 900, 'issue', 'Fay item', 'Todo', ${fay.id}, ${eve.id} from projects p join orgs o on o.id = p.org_id where o.slug = ${sumOrg} and p.key = 'SUM'`;
  await mailTick(day('13:59'));
  assert.equal(mine(fayMail).length, 0);
  await mailTick(day('15:00'));
  assert.equal(mine(fayMail).length, 1, 'Los Angeles gets its own 07:00 (within the window)');

  // Failure: nothing crashes, the claim is released, the next tick retries; no duplicate afterwards.
  const next = (h: string) => new Date(`2030-03-06T${h}:00Z`);
  failing = true;
  await mailTick(next('05:00'));
  assert.equal(mine(eveMail).length, 1);
  assert.equal((await db`select 1 from email_sends where account_id = ${eve.id} and local_date = '2030-03-06'`).length, 0, 'failed send leaves no claim');
  failing = false;
  await mailTick(next('05:01'));
  assert.equal(mine(eveMail).length, 2, 'retried after failure');
  await mailTick(next('05:02'));
  assert.equal(mine(eveMail).length, 2);

  // A crashed claim older than 10 minutes is taken over; a fresh one is respected.
  const third = new Date('2030-03-07T05:00:00Z');
  await db`insert into email_sends (account_id, topic, local_date, status) values (${eve.id}, 'assigned_summary', '2030-03-07', 'sending')`;
  await mailTick(third);
  assert.equal(mine(eveMail).length, 2, 'fresh claim held by another process is respected');
  await db`update email_sends set claimed_at = now() - interval '11 minutes' where account_id = ${eve.id} and local_date = '2030-03-07'`;
  await mailTick(third);
  assert.equal(mine(eveMail).length, 3, 'stale claim is taken over');

  // Unsubscribe via the signed link stops it; re-subscribing restores it.
  const tok = unsubscribeToken(eve.id, 'assigned_summary');
  await fetch(`${BASE}/api/email/unsubscribe?t=${encodeURIComponent(tok)}`);
  await mailTick(new Date('2030-03-08T05:00:00Z'));
  assert.equal(mine(eveMail).length, 3, 'unsubscribed: nothing');
  await fetch(`${BASE}/api/email/resubscribe?t=${encodeURIComponent(tok)}`, { method: 'POST' });
  await mailTick(new Date('2030-03-09T05:00:00Z'));
  assert.equal(mine(eveMail).length, 4, 'resubscribed: sent again');

  // Only orgs the user still belongs to: an assigned item in an org they left is not listed.
  await db`delete from memberships where account_id = ${eve.id} and org_id = (select id from orgs where slug = ${sumOrg})`;
  await mailTick(new Date('2030-03-10T05:00:00Z'));
  assert.equal(mine(eveMail).length, 4, 'items in an org the user left are excluded (so nothing to send)');

  // Cap: 200 rows plus "and N more".
  const { renderSummary, SUMMARY_CAP } = await import('../src/assignedSummary.js');
  const rows = Array.from({ length: SUMMARY_CAP + 7 }, (_, i) => ({ ref: `o/K-${i + 1}`, title: `t${i}`, status: 'Todo', projectKey: 'K', projectName: 'K', orgSlug: 'o', parentRef: null, parentTitle: null }));
  const capped = renderSummary(rows, tok);
  assert.equal((capped.text.match(/^  o\/K-/gm) ?? []).length, SUMMARY_CAP);
  assert.ok(capped.text.includes('…and 7 more') && capped.subject.startsWith(`Your open items: ${SUMMARY_CAP + 7} in 1 project`));
  setTransportForTests(null);
}
console.log('✓ assigned summary: 07:00 local per zone, once per day, empty skipped, retry, takeover, unsubscribe, org membership, cap');

// Isolation: a stranger sees nothing.
cookie = '';
await api('POST', '/auth/dev', { email: `mallory-${run}@example.com` });
await assert.rejects(api('GET', `/api/items/${opsIssue.ref}`), /404/);
console.log('✓ org isolation');

hook.close();
await db.end();
console.log('\nall smoke checks passed');
