import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { api } from './api';
import { storage } from './storage';

/**
 * Push notifications through Expo's push service (which forwards to APNs or FCM). The server sends a push when
 * something lands in your inbox, after the same quiet period as its other deliveries; the app registers
 * this phone's Expo push token with POST /api/me/push-devices.
 */

export type PushScope = 'all' | 'needs_me';
type Stored = { token: string; scope: PushScope };
const KEY = 'mustered.push';

// Banners while the app is open too: the inbox polls, but a hand-off deserves a nudge.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: true }),
});

const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;

/** Why this build can't do push, or null if it can. */
export function pushUnavailable(): string | null {
  if (!Device.isDevice) return 'Push notifications need a real phone, not a simulator.';
  if (!projectId()) return 'This build has no EAS project id: run `eas init` and rebuild to turn on push notifications.';
  return null;
}

async function stored(): Promise<Stored | null> {
  const raw = await storage.get(KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Stored;
  } catch {
    return null;
  }
}

export async function pushState(): Promise<{ on: boolean; scope: PushScope; denied: boolean }> {
  const [s, perm] = await Promise.all([stored(), Notifications.getPermissionsAsync()]);
  return { on: !!s && perm.granted, scope: s?.scope ?? 'all', denied: !perm.granted && !perm.canAskAgain };
}

/** Android shows notifications only in a channel, and asks for permission only once one exists. Same id as Expo's default. */
async function ensureChannel() {
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('default', { name: 'Your work', importance: AndroidImportance.HIGH });
}

/** Ask for permission (the first time), then register this phone. Returns false if the person said no. */
export async function enablePush(scope: PushScope = 'all'): Promise<boolean> {
  const why = pushUnavailable();
  if (why) throw new Error(why);
  await ensureChannel();
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return false;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
  await api('POST', '/api/me/push-devices', { token, scope, platform: Platform.OS === 'android' ? 'android' : 'ios', name: Device.deviceName ?? undefined });
  await storage.set(KEY, JSON.stringify({ token, scope } satisfies Stored));
  return true;
}

export async function setPushScope(scope: PushScope) {
  const s = await stored();
  if (!s) return enablePush(scope);
  await api('PATCH', '/api/me/push-devices', { token: s.token, scope });
  await storage.set(KEY, JSON.stringify({ ...s, scope }));
  return true;
}

/** Turn push off for this phone. Also called on sign-out, while the token still works. */
export async function disablePush() {
  const s = await stored();
  await storage.remove(KEY);
  await Notifications.setBadgeCountAsync(0).catch(() => {});
  if (s) await api('DELETE', '/api/me/push-devices', { token: s.token }).catch(() => {});
}

/** On launch: re-register (tokens can change, and the server forgets devices Apple says are gone). */
export async function refreshPush() {
  const s = await stored();
  if (!s || pushUnavailable()) return;
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
  if (token !== s.token) await api('DELETE', '/api/me/push-devices', { token: s.token }).catch(() => {});
  await api('POST', '/api/me/push-devices', { token, scope: s.scope, platform: Platform.OS === 'android' ? 'android' : 'ios', name: Device.deviceName ?? undefined });
  if (token !== s.token) await storage.set(KEY, JSON.stringify({ ...s, token }));
}

export const setBadge = (n: number) => Notifications.setBadgeCountAsync(n).catch(() => false);

/** The last notification the person tapped: the item it's about, its inbox id, and a key to handle each tap once. */
export function useTapped(): { key: string; ref: string | null; notificationId: string | null } | null {
  const r = Notifications.useLastNotificationResponse();
  if (!r || r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
  const d = r.notification.request.content.data as { ref?: string; notificationId?: string } | undefined;
  return { key: r.notification.request.identifier, ref: d?.ref ?? null, notificationId: d?.notificationId ?? null };
}

export const clearTapped = () => Notifications.clearLastNotificationResponse();
