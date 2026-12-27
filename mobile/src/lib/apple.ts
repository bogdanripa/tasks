import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { reach } from './api';
import { SignInCancelled } from './auth';
import { randomToken } from './pkce';

/** iOS's own Apple sheet, then the server swaps Apple's signed answer for this app's key (POST /auth/apple). */
export async function signInWithApple(server: string): Promise<string> {
  const nonce = randomToken(24);
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce: await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce),
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') throw new SignInCancelled('Sign-in was cancelled');
    throw e;
  }
  // Apple gives the name only the first time someone signs in to this app.
  const name = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(' ');
  const res = await reach(`${server}/auth/apple`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identityToken: credential.identityToken, authorizationCode: credential.authorizationCode, nonce, name: name || undefined }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new Error(json.error ?? 'Sign-in failed');
  return json.access_token as string;
}
