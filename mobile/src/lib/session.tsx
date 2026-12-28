import { storage } from './storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { configureApi, api, ApiError, reach } from './api';
import { signInWithApple } from './apple';
import { signInWithBrowser } from './auth';
import { forgetView, loadLastView } from './lastView';
import { disablePush, refreshPush, setBadge } from './push';
import type { Me } from './types';

export const DEFAULT_SERVER = 'https://mustered.dev';
const TOKEN = 'mustered.token';
const SERVER = 'mustered.server';

type Session = {
  ready: boolean;
  server: string;
  me: Me | null;
  signedIn: boolean;
  /** `method`: Google in the browser, Apple's sheet, or an API key the person pasted. */
  signIn: (server: string, method?: 'google' | 'apple' | { key: string }) => Promise<void>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
};

const Ctx = createContext<Session | null>(null);

export const normalizeServer = (s: string) => {
  const t = s.trim().replace(/\/+$/, '');
  return /^https?:\/\//.test(t) ? t : `https://${t}`;
};

/** A pasted key is stored only if the server accepts it. */
async function checkKey(server: string, key: string) {
  const res = await reach(`${server}/api/me`, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' } });
  if (res.status === 401) throw new Error('That key isn’t valid, or it was revoked.');
  if (!res.ok) throw new Error(`Sign-in failed (${res.status})`);
  return key;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const tokenRef = useRef<string | null>(null);

  const signOut = useCallback(async () => {
    if (tokenRef.current) await disablePush(); // while the token still works, so this phone stops getting pushes
    tokenRef.current = null;
    setToken(null);
    setMe(null);
    await Promise.all([storage.remove(TOKEN), forgetView()]); // the next person may not have the same boards
  }, []);

  const refreshMe = useCallback(async () => {
    if (!tokenRef.current) return;
    try {
      setMe(await api<Me>('GET', '/api/me'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) await signOut();
    }
  }, [signOut]);

  // Load what's stored, then who we are.
  useEffect(() => {
    (async () => {
      // If the phone's secure storage can't be read, show sign-in rather than stay on the splash screen.
      const [t, s] = await Promise.all([storage.get(TOKEN), storage.get(SERVER), loadLastView()]).catch((e) => {
        console.warn('Could not read the saved session', e);
        return [null, null];
      });
      const srv = s ?? DEFAULT_SERVER;
      setServer(srv);
      configureApi(srv, () => tokenRef.current, () => void signOut());
      if (t) {
        tokenRef.current = t;
        setToken(t);
        try {
          setMe(await api<Me>('GET', '/api/me'));
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) await signOut();
          // Offline: stay signed in; screens show their own errors and retry.
        }
      }
      setReady(true);
    })();
  }, [signOut]);

  // The app icon's badge follows the unread count; on launch, re-register for pushes if they're on.
  useEffect(() => {
    if (me) setBadge(me.unread);
  }, [me]);
  const signedIn = !!token;
  useEffect(() => {
    if (signedIn) refreshPush().catch(() => {});
  }, [signedIn]);

  // The unread badge: refresh when the app comes back and every minute while it's open.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refreshMe());
    const t = setInterval(() => AppState.currentState === 'active' && refreshMe(), 60_000);
    return () => {
      sub.remove();
      clearInterval(t);
    };
  }, [refreshMe]);

  const signIn = useCallback(async (raw: string, method: 'google' | 'apple' | { key: string } = 'google') => {
    const srv = normalizeServer(raw);
    const t = method === 'google' ? await signInWithBrowser(srv) : method === 'apple' ? await signInWithApple(srv) : await checkKey(srv, method.key.trim());
    await storage.set(SERVER, srv);
    await storage.set(TOKEN, t);
    setServer(srv);
    tokenRef.current = t;
    configureApi(srv, () => tokenRef.current, () => void signOut());
    setMe(await api<Me>('GET', '/api/me'));
    setToken(t);
  }, [signOut]);

  const value = useMemo<Session>(
    () => ({ ready, server, me, signedIn: !!token, signIn, signOut, refreshMe }),
    [ready, server, me, token, signIn, signOut, refreshMe],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}
