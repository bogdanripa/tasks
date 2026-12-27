import * as Linking from 'expo-linking';
import { reach } from './api';
import { storage } from './storage';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { pkcePair, randomToken } from './pkce';

/**
 * Sign-in reuses the server's OAuth for MCP clients (server/src/oauth.ts): the app registers itself once per
 * server, sends the person to /oauth/authorize in the system's sign-in sheet (Google, then consent), and swaps
 * the code for a token with PKCE. The token is a personal API key named "Mustered for iPhone (connected app)" (or Android), so
 * it can be revoked from Settings → Personal API keys like any other.
 */

export const CLIENT_NAME = Platform.OS === 'android' ? 'Mustered for Android' : 'Mustered for iPhone';

/** mustered://oauth in the built app, exp://…/--/oauth in Expo Go. */
export const redirectUri = () => Linking.createURL('oauth');

async function clientId(server: string, redirect: string) {
  const storeKey = `mustered.client.${randomSafe(server + ' ' + redirect + ' ' + CLIENT_NAME)}`;
  const saved = await storage.get(storeKey);
  if (saved) return saved;
  const res = await reach(`${server}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: CLIENT_NAME, redirect_uris: [redirect] }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.client_id) throw new Error(json.error_description ?? `Couldn’t reach ${server} (${res.status})`);
  await storage.set(storeKey, json.client_id);
  return json.client_id as string;
}

/** SecureStore keys allow only [A-Za-z0-9._-]. */
function randomSafe(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export class SignInCancelled extends Error {}

/** Runs the whole flow and returns an API token for the server. */
export async function signInWithBrowser(server: string): Promise<string> {
  const redirect = redirectUri();
  let id = await clientId(server, redirect);
  const { verifier, challenge } = await pkcePair();
  const state = randomToken(16);
  const authorize = (client: string) =>
    `${server}/oauth/authorize?${new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: 'code',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'mustered',
    })}`;

  const result = await WebBrowser.openAuthSessionAsync(authorize(id), redirect);
  if (result.type !== 'success') throw new SignInCancelled('Sign-in was cancelled');
  const params = new URL(result.url).searchParams;
  if (params.get('error')) {
    if (params.get('error') === 'access_denied') throw new SignInCancelled('You chose not to connect the app');
    throw new Error(params.get('error_description') ?? params.get('error')!);
  }
  if (params.get('state') !== state) throw new Error('The sign-in answer didn’t match this request. Try again.');
  const code = params.get('code');
  if (!code) throw new Error('The server didn’t send a sign-in code');

  const res = await reach(`${server}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: id, redirect_uri: redirect }).toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new Error(json.error_description ?? 'Sign-in failed');
  return json.access_token as string;
}
