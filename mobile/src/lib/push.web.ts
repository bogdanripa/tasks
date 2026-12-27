// The web preview has no push notifications; the app uses push.ts.
export type PushScope = 'all' | 'needs_me';
export const pushUnavailable = (): string | null => 'Push notifications are only in the phone app.';
export const pushState = async () => ({ on: false, scope: 'all' as PushScope, denied: false });
export const enablePush = async (_scope: PushScope = 'all') => false;
export const setPushScope = async (_scope: PushScope) => false;
export const disablePush = async () => {};
export const refreshPush = async () => {};
export const setBadge = async (_n: number) => false;
export const useTapped = (): { key: string; ref: string | null; notificationId: string | null } | null => null;
export const clearTapped = () => {};
