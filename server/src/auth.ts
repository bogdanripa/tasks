import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { sql } from './db.js';
import { config } from './config.js';
import { HttpError } from './errors.js';
import { exchangeCode, verifyIdentityToken } from './apple.js';
import { encrypt } from './crypto.js';

/** keyId is set when the request used an API key (run keys identify a routine run). */
export type Actor = { id: string; kind: 'human' | 'agent'; name: string; email: string | null; orgId: string | null; keyId?: string };

const SESSION_COOKIE = 'tasks_session';
const SESSION_DAYS = 30;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (bytes = 32) => randomBytes(bytes).toString('base64url');

export async function mintApiKey(accountId: string, name: string, expiresAt: Date | null = null) {
  const key = `tsk_${token(30)}`;
  const [row] = await sql`
    insert into api_keys (account_id, name, prefix, hash, expires_at)
    values (${accountId}, ${name}, ${key.slice(0, 10)}, ${sha256(key)}, ${expiresAt})
    returning id, name, prefix, created_at, expires_at`;
  return { ...(row as { id: string; name: string; prefix: string; createdAt: Date; expiresAt: Date | null }), key };
}

async function actorFromApiKey(key: string): Promise<Actor | null> {
  const [row] = await sql`
    update api_keys k set last_used_at = now()
    from accounts a
    where k.hash = ${sha256(key)} and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())
      and a.id = k.account_id and a.deactivated_at is null
    returning a.id, a.kind, a.name, a.email, a.org_id, k.id as key_id`;
  return (row as Actor) ?? null;
}

async function actorFromSession(tok: string): Promise<Actor | null> {
  const [row] = await sql`
    select a.id, a.kind, a.name, a.email, a.org_id
    from sessions s join accounts a on a.id = s.account_id
    where s.token_hash = ${sha256(tok)} and s.expires_at > now() and a.deactivated_at is null`;
  return (row as Actor) ?? null;
}

export async function authenticate(req: FastifyRequest): Promise<Actor | null> {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return actorFromApiKey(header.slice(7).trim());
  const cookie = req.cookies[SESSION_COOKIE];
  if (cookie) return actorFromSession(cookie);
  return null;
}

export async function requireActor(req: FastifyRequest): Promise<Actor> {
  const actor = await authenticate(req);
  if (!actor) throw new HttpError(401, 'Not signed in');
  return actor;
}

async function startSession(reply: FastifyReply, accountId: string) {
  const tok = token();
  await sql`
    insert into sessions (token_hash, account_id, expires_at)
    values (${sha256(tok)}, ${accountId}, now() + ${SESSION_DAYS + ' days'}::interval)`;
  reply.setCookie(SESSION_COOKIE, tok, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.production,
    maxAge: SESSION_DAYS * 86400,
  });
}

// Upsert a human by Google identity and accept any pending invites for their email.
/**
 * A person by Apple identity: the account already linked to it, else the one with the same verified email
 * (someone who used Google before), else a new one. With "Hide My Email" the address is Apple's relay.
 */
async function upsertAppleHuman(p: { sub: string; email: string | null; name?: string; refreshToken: string | null }) {
  const [linked] = await sql`select id from accounts where apple_sub = ${p.sub}`;
  let id = linked?.id as string | undefined;
  if (!id) {
    if (!p.email) throw new HttpError(403, 'Apple did not share a verified email address');
    id = await upsertHuman({ sub: null, email: p.email, name: p.name || p.email.split('@')[0] });
    await sql`update accounts set apple_sub = ${p.sub} where id = ${id}`;
  }
  if (p.refreshToken) await sql`update accounts set apple_refresh_token_enc = ${encrypt(p.refreshToken)} where id = ${id}`;
  return id;
}

async function upsertHuman(p: { sub: string | null; email: string; name: string; picture?: string }) {
  return sql.begin(async (tx) => {
    const [account] = await tx`
      insert into accounts (kind, name, email, google_sub, avatar_url)
      values ('human', ${p.name}, ${p.email}, ${p.sub}, ${p.picture ?? null})
      on conflict (email) do update set
        google_sub = coalesce(accounts.google_sub, excluded.google_sub),
        avatar_url = coalesce(excluded.avatar_url, accounts.avatar_url)
      returning id`;
    const email = p.email.toLowerCase();
    await tx`
      insert into memberships (org_id, account_id, role)
      select org_id, ${account.id}, role from invites where email = ${email} and accepted_at is null
      on conflict do nothing`;
    await tx`update invites set accepted_at = now() where email = ${email} and accepted_at is null`;
    return account.id as string;
  });
}

/** Only paths on this site: never another host (open redirect) or a protocol-relative //host. */
function safeNext(next: string | undefined) {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : undefined;
}

const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export function authRoutes(app: FastifyInstance) {
  const redirectUri = `${config.publicUrl}/auth/google/callback`;

  app.get('/auth/config', async () => ({ google: !!config.googleClientId, dev: config.devLogin }));

  // ?next=/path returns there after signing in (the OAuth consent page uses it). It rides inside the state,
  // so this response still sets a single cookie.
  // ?hint=email preselects that Google account (the invite page passes the invited address).
  app.get<{ Querystring: { next?: string; hint?: string } }>('/auth/google', async (req, reply) => {
    if (!config.googleClientId) throw new HttpError(500, 'Google sign-in is not configured');
    const next = safeNext(req.query.next);
    const state = next ? `${token(16)}.${Buffer.from(next).toString('base64url')}` : token(16);
    reply.setCookie('oauth_state', state, { path: '/auth', httpOnly: true, sameSite: 'lax', secure: config.production, maxAge: 600 });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
      ...(req.query.hint && /^[^\s@]{1,200}@[^\s@]{1,200}$/.test(req.query.hint) ? { login_hint: req.query.hint } : {}),
    }).toString();
    return reply.redirect(url.toString());
  });

  app.get<{ Querystring: { code?: string; state?: string } }>('/auth/google/callback', async (req, reply) => {
    const { code, state } = req.query;
    if (!code || !state || state !== req.cookies.oauth_state) throw new HttpError(400, 'Invalid OAuth state');
    // The state cookie isn't cleared here: it expires in 10 minutes anyway, and a second Set-Cookie on this
    // response is merged into the session cookie by proxies that fold repeated headers (Pironman's static
    // host did), which signs nobody in. One cookie per response.
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!res.ok) throw new HttpError(502, 'Google token exchange failed');
    const { id_token } = (await res.json()) as { id_token: string };
    const { payload } = await jwtVerify(id_token, googleJwks, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: config.googleClientId,
    });
    if (!payload.email || payload.email_verified !== true) throw new HttpError(403, 'Google email not verified');
    const id = await upsertHuman({
      sub: payload.sub!,
      email: String(payload.email).toLowerCase(),
      name: String(payload.name ?? payload.email),
      picture: payload.picture as string | undefined,
    });
    await startSession(reply, id);
    const next = safeNext(state.includes('.') ? Buffer.from(state.split('.')[1], 'base64url').toString() : undefined);
    return reply.redirect(next ?? '/app/');
  });

  // The iPhone app: iOS shows Apple's sheet, and the app swaps the result for its key, like /oauth/token does.
  app.post<{ Body: { identityToken?: string; authorizationCode?: string; nonce?: string; name?: string } }>('/auth/apple', async (req, reply) => {
    const { identityToken, authorizationCode, nonce, name } = req.body ?? {};
    if (typeof identityToken !== 'string' || typeof nonce !== 'string') throw new HttpError(400, 'identityToken and nonce are required');
    const who = await verifyIdentityToken(identityToken, nonce);
    const refreshToken = typeof authorizationCode === 'string' ? await exchangeCode(authorizationCode) : null;
    const id = await upsertAppleHuman({ ...who, name: typeof name === 'string' ? name.trim().slice(0, 80) : undefined, refreshToken });
    const key = await mintApiKey(id, 'Mustered for iPhone (connected app)');
    return reply.header('cache-control', 'no-store').send({ access_token: key.key, token_type: 'Bearer' });
  });

  if (config.devLogin) {
    app.post<{ Body: { email: string; name?: string } }>('/auth/dev', async (req, reply) => {
      const email = req.body.email.trim().toLowerCase();
      const id = await upsertHuman({ sub: null, email, name: req.body.name || email.split('@')[0] });
      await startSession(reply, id);
      return { ok: true };
    });
  }

  app.post('/auth/logout', async (req, reply) => {
    const tok = req.cookies[SESSION_COOKIE];
    if (tok) await sql`delete from sessions where token_hash = ${sha256(tok)}`;
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
}
