import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { sql } from './db.js';
import { config } from './config.js';
import { authenticate, mintApiKey, sha256 } from './auth.js';

/**
 * OAuth 2.1 for MCP clients (the MCP authorization spec): a client such as Claude discovers Mustered from the
 * /mcp 401, registers itself, sends the person here to approve, and swaps the code (with PKCE) for a token.
 * The token is a personal API key named after the client, so it shows up, and can be revoked, with the
 * person's other keys. Only people approve: agents use the keys on their own page.
 */

const CODE_MINUTES = 10;
const b64url = (buf: Buffer) => buf.toString('base64url');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Custom URL schemes of Mustered's own mobile app (RFC 8252 private-use schemes): mustered:// in the built app,
 * exp:// / exps:// while it runs in Expo Go during development. PKCE is what keeps an intercepted code useless.
 */
const APP_SCHEMES = ['mustered:', 'exp:', 'exps:'];

/** Where clients may send people back to: https anywhere, http on this machine (desktop and CLI clients), or the mobile app. */
function allowedRedirect(uri: string) {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    return u.protocol === 'https:' || APP_SCHEMES.includes(u.protocol) ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname));
  } catch {
    return false;
  }
}

/** How the consent page names where the person goes next. */
function destination(redirect: string) {
  const u = new URL(redirect);
  return APP_SCHEMES.includes(u.protocol) ? 'the Mustered app' : u.host;
}

function oauthError(reply: FastifyReply, status: number, error: string, description: string) {
  return reply.code(status).header('cache-control', 'no-store').send({ error, error_description: description });
}

export function protectedResourceMetadataUrl() {
  return `${config.publicUrl}/.well-known/oauth-protected-resource`;
}

export function oauthRoutes(app: FastifyInstance) {
  const base = config.publicUrl;

  // Form posts (the token endpoint, the consent form) arrive url-encoded: parsed by the shared parser in index.ts.
  // RFC 9728: what protects /mcp and who issues tokens for it. Some clients append the resource path.
  const resource = async () => ({
    resource: `${base}/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
    resource_name: 'Mustered',
    resource_documentation: `${base}/docs/#api`,
  });
  app.get('/.well-known/oauth-protected-resource', resource);
  app.get('/.well-known/oauth-protected-resource/mcp', resource);

  // RFC 8414: the authorization server's endpoints.
  const server = async () => ({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['mustered'],
  });
  app.get('/.well-known/oauth-authorization-server', server);
  app.get('/.well-known/oauth-authorization-server/mcp', server);

  // RFC 7591: dynamic client registration. Public clients only (PKCE, no secret).
  app.post<{ Body: { client_name?: string; redirect_uris?: string[] } }>('/oauth/register', async (req, reply) => {
    const uris = Array.isArray(req.body?.redirect_uris) ? req.body.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 10 || !uris.every(allowedRedirect)) {
      return oauthError(reply, 400, 'invalid_redirect_uri', 'redirect_uris must be https URLs (or http on localhost, or the Mustered app)');
    }
    const name = String(req.body?.client_name ?? 'An MCP client').slice(0, 80).trim() || 'An MCP client';
    const id = `mcp_${b64url(randomBytes(18))}`;
    await sql`insert into oauth_clients (id, name, redirect_uris) values (${id}, ${name}, ${uris})`;
    return reply.code(201).send({
      client_id: id,
      client_name: name,
      redirect_uris: uris,
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  });

  type AuthorizeQuery = {
    client_id?: string; redirect_uri?: string; response_type?: string; state?: string;
    code_challenge?: string; code_challenge_method?: string; scope?: string; resource?: string;
  };

  /** Checks a request before anyone is asked anything; errors here can't safely go back to the client. */
  async function checkRequest(q: AuthorizeQuery) {
    if (!q.client_id) return { error: 'Missing client_id.' };
    const [client] = await sql`select id, name, redirect_uris from oauth_clients where id = ${q.client_id}`;
    if (!client) return { error: 'This app isn’t registered with Mustered. Try connecting it again.' };
    const redirect = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirect || !client.redirectUris.includes(redirect)) return { error: 'The app asked to return to an address it didn’t register.' };
    return { client, redirect };
  }

  function back(redirect: string, params: Record<string, string | undefined>) {
    const u = new URL(redirect);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
    return u.toString();
  }

  app.get<{ Querystring: AuthorizeQuery }>('/oauth/authorize', async (req, reply) => {
    const q = req.query;
    const checked = await checkRequest(q);
    if ('error' in checked) return page(reply, 400, 'Can’t connect', `<p>${esc(checked.error!)}</p>`);
    const { client, redirect } = checked;
    if (q.response_type !== 'code') return reply.redirect(back(redirect, { error: 'unsupported_response_type', state: q.state }));
    if (!q.code_challenge || q.code_challenge_method !== 'S256') {
      return reply.redirect(back(redirect, { error: 'invalid_request', error_description: 'PKCE with S256 is required', state: q.state }));
    }

    const actor = await authenticate(req);
    if (!actor || actor.kind !== 'human') {
      // Sign in first (Google), then come straight back here.
      return reply.redirect(`/auth/google?next=${encodeURIComponent(req.url)}`);
    }

    const host = destination(redirect);
    const hidden = Object.entries({ ...q, redirect_uri: redirect })
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(String(v))}">`)
      .join('');
    return page(reply, 200, `Connect ${client.name}`, `
      <p><b>${esc(client.name)}</b> wants to use Mustered as <b>${esc(actor.name)}</b>${actor.email ? ` (${esc(actor.email)})` : ''}.</p>
      <p class="muted">It will be able to read and change everything you can: issues, tasks, comments and projects in your organizations. You can disconnect it any time by revoking its key in Settings → Personal API keys.</p>
      <p class="muted small">After you choose, you’ll go back to <b>${esc(host)}</b>.</p>
      <form method="post" action="/oauth/authorize">${hidden}
        <div class="actions">
          <button class="primary" name="decision" value="allow">Allow</button>
          <button name="decision" value="deny">Cancel</button>
        </div>
      </form>`);
  });

  app.post<{ Body: AuthorizeQuery & { decision?: string } }>('/oauth/authorize', async (req, reply) => {
    const b = req.body ?? {};
    const checked = await checkRequest(b);
    if ('error' in checked) return page(reply, 400, 'Can’t connect', `<p>${esc(checked.error!)}</p>`);
    const { client, redirect } = checked;
    // The session cookie is SameSite=Lax, so it only comes with this POST from Mustered's own consent page.
    const actor = await authenticate(req);
    if (!actor || actor.kind !== 'human') return page(reply, 401, 'Sign in first', '<p>Your session ended. Start connecting again from the app.</p>');
    if (b.decision !== 'allow') return reply.redirect(back(redirect, { error: 'access_denied', state: b.state }));
    if (!b.code_challenge) return reply.redirect(back(redirect, { error: 'invalid_request', state: b.state }));

    const code = b64url(randomBytes(32));
    await sql`
      insert into oauth_codes (code_hash, client_id, account_id, redirect_uri, code_challenge, expires_at)
      values (${sha256(code)}, ${client.id}, ${actor.id}, ${redirect}, ${b.code_challenge},
              now() + ${CODE_MINUTES + ' minutes'}::interval)`;
    return reply.redirect(back(redirect, { code, state: b.state, iss: base }));
  });

  app.post<{ Body: Record<string, string> }>('/oauth/token', async (req, reply) => {
    const b = req.body ?? {};
    if (b.grant_type !== 'authorization_code') return oauthError(reply, 400, 'unsupported_grant_type', 'Only authorization_code is supported');
    if (!b.code || !b.code_verifier || !b.client_id) return oauthError(reply, 400, 'invalid_request', 'code, code_verifier and client_id are required');
    // Single use: the update only succeeds once, and only for a live code.
    const [row] = await sql`
      update oauth_codes set used_at = now()
      where code_hash = ${sha256(b.code)} and used_at is null and expires_at > now()
      returning client_id, account_id, redirect_uri, code_challenge`;
    if (!row) return oauthError(reply, 400, 'invalid_grant', 'The code is invalid, expired or already used');
    const challenge = b64url(createHash('sha256').update(b.code_verifier).digest());
    if (row.clientId !== b.client_id || challenge !== row.codeChallenge || (b.redirect_uri && b.redirect_uri !== row.redirectUri)) {
      return oauthError(reply, 400, 'invalid_grant', 'The code doesn’t match this client, verifier or redirect URI');
    }
    const [client] = await sql`select name from oauth_clients where id = ${row.clientId}`;
    const key = await mintApiKey(row.accountId, `${client?.name ?? 'MCP client'} (connected app)`);
    return reply.header('cache-control', 'no-store').send({ access_token: key.key, token_type: 'Bearer', scope: 'mustered' });
  });
}

/** A small page in Mustered's look for the consent screen and its errors. */
function page(reply: FastifyReply, status: number, title: string, body: string) {
  return reply.code(status).type('text/html; charset=utf-8').header('cache-control', 'no-store').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Mustered</title><meta name="robots" content="noindex">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{--bg:#fcf8ee;--surface:#fff;--border:#e6dbbd;--text:#231b0e;--muted:#6f6450;--brand:#f5b301;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#14110a;--surface:#1e1a10;--border:#3b331e;--text:#f4ecd8;--muted:#b3a88c;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--text);font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}
.card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:28px;width:min(440px,100%)}
h1{font-size:22px;margin:0 0 14px;display:flex;align-items:center;gap:10px}h1 img{width:32px;height:32px;border-radius:8px}
p{margin:0 0 12px}.muted{color:var(--muted)}.small{font-size:13px}
.actions{display:flex;gap:10px;margin-top:18px}button{font:inherit;font-weight:600;padding:9px 18px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text);cursor:pointer}
button.primary{background:var(--brand);border-color:var(--brand);color:#231b0e}
</style></head><body><main class="card"><h1><img src="/favicon.svg" alt="">${esc(title)}</h1>${body}</main></body></html>`);
}

/** For the MCP 401: where a client finds out how to get a token. */
export function mcpAuthChallenge() {
  return `Bearer resource_metadata="${protectedResourceMetadataUrl()}"`;
}

