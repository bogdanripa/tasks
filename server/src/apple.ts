import { createHash } from 'node:crypto';
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';
import { config } from './config.js';
import { HttpError, fetchError } from './errors.js';

/**
 * Sign in with Apple, for the iPhone app. The app gets an identity token from iOS and sends it here; it is
 * signed by Apple for the app's bundle id. With an Apple key configured, the authorization code is also
 * exchanged for a refresh token, which is only used to revoke access when the person deletes their account.
 */

const ISSUER = 'https://appleid.apple.com';
const jwks = createRemoteJWKSet(new URL(`${config.apple.apiBase}/auth/keys`));

export const appleKeyConfigured = () => !!(config.apple.teamId && config.apple.keyId && config.apple.privateKey);

export async function verifyIdentityToken(identityToken: string, nonce: string) {
  let payload;
  try {
    ({ payload } = await jwtVerify(identityToken, jwks, { issuer: ISSUER, audience: config.apple.bundleId }));
  } catch {
    throw new HttpError(401, 'Apple sign-in could not be verified. Try again.');
  }
  // The app hands iOS the hash and sends us the original, so a token seen elsewhere can't be replayed here.
  if (payload.nonce !== createHash('sha256').update(nonce).digest('hex')) throw new HttpError(401, 'Apple sign-in could not be verified. Try again.');
  const verified = payload.email_verified === true || payload.email_verified === 'true';
  return { sub: payload.sub!, email: verified && payload.email ? String(payload.email).toLowerCase() : null };
}

async function clientSecret() {
  const key = await importPKCS8(config.apple.privateKey, 'ES256');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: config.apple.keyId })
    .setIssuer(config.apple.teamId)
    .setSubject(config.apple.bundleId)
    .setAudience(ISSUER)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
}

async function post(path: string, params: Record<string, string>) {
  const res = await fetch(`${config.apple.apiBase}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.apple.bundleId, client_secret: await clientSecret(), ...params }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Apple answered ${res.status}`);
  return res;
}

/** The refresh token for a fresh sign-in, or null if there's no Apple key or Apple says no: sign-in works either way. */
export async function exchangeCode(code: string): Promise<string | null> {
  if (!appleKeyConfigured()) return null;
  try {
    const json = (await (await post('/auth/token', { grant_type: 'authorization_code', code })).json()) as { refresh_token?: string };
    return json.refresh_token ?? null;
  } catch (e) {
    console.error('apple: code exchange', fetchError(e));
    return null;
  }
}

export async function revokeToken(refreshToken: string) {
  if (!appleKeyConfigured()) return;
  try {
    await post('/auth/revoke', { token: refreshToken, token_type_hint: 'refresh_token' });
  } catch (e) {
    console.error('apple: revoke', fetchError(e));
  }
}
