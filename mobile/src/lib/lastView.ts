import { storage } from './storage';

/**
 * The last main view the person had open: a tab, a board or a project's timeline. The app opens there next time.
 * Items and forms aren't remembered, so closing the app on an issue reopens the view it was opened from.
 */

const KEY = 'mustered.lastView';
const TABS = ['/inbox', '/work', '/projects', '/settings', '/search'];
const BOARD = /^(\/board\/[^/]+\/[^/]+)(\/timeline)?$/;

let last: string | null = null;

/** Read once at launch, so the first screen doesn't have to wait for storage. */
export async function loadLastView() {
  last = await storage.get(KEY).catch(() => null);
}

export function rememberView(path: string) {
  if (path === last || !(TABS.includes(path) || BOARD.test(path))) return;
  last = path;
  storage.set(KEY, path).catch(() => {});
}

export async function forgetView() {
  last = null;
  await storage.remove(KEY).catch(() => {});
}

/** The screens to open at launch, first to last, so Back works as if the person had walked there. */
export function launchPath(): string[] {
  const board = last?.match(BOARD);
  if (board) return ['/projects', board[1], ...(board[2] ? [last!] : [])];
  return [last && TABS.includes(last) ? last : '/inbox'];
}
