import { useCallback, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { localFile } from './localFile';

/**
 * What this phone remembers for the person: unfinished text, starred projects, recently opened items.
 * It never leaves the phone, and the sign-in screen clears it, so the next person doesn't see it.
 */

export type Recent = { ref: string; type: 'issue' | 'task'; title: string };
type Local = { drafts: Record<string, string>; starred: string[]; recents: Recent[]; lastProject: string | null };

const RECENTS = 15;
const SAVE_AFTER = 400; // ms after the last keystroke
const empty = (): Local => ({ drafts: {}, starred: [], recents: [], lastProject: null });

function load(): Local {
  try {
    return { ...empty(), ...JSON.parse(localFile.read() ?? '{}') };
  } catch (e) {
    console.warn('Could not read what this phone remembers', e);
    return empty();
  }
}

let state = load();
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function flush() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  try {
    localFile.write(JSON.stringify(state));
  } catch (e) {
    console.warn('Could not save on this phone', e);
  }
}
// Leaving the app may be the last thing it hears about.
AppState.addEventListener('change', (s) => s !== 'active' && flush());

function update(patch: Partial<Local>) {
  state = { ...state, ...patch };
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, SAVE_AFTER);
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function clearLocal() {
  if (timer) clearTimeout(timer);
  timer = null;
  state = empty();
  try {
    localFile.remove();
  } catch (e) {
    console.warn('Could not clear what this phone remembers', e);
  }
  listeners.forEach((l) => l());
}

// ---------- drafts ----------

export const getDraft = (key: string) => state.drafts[key] ?? '';

export function setDraft(key: string, text: string) {
  if (getDraft(key) === text) return;
  const drafts = { ...state.drafts };
  if (text.trim()) drafts[key] = text;
  else delete drafts[key];
  update({ drafts });
}

export const commentDraft = (ref: string) => `comment:${ref}`;

/** useState for text the person is writing, kept until it's sent: leaving the screen or losing the app doesn't lose it. */
export function useDraft(key: string): [string, (next: string | ((text: string) => string)) => void] {
  const [text, setText] = useState(() => getDraft(key));
  const set = useCallback(
    (next: string | ((text: string) => string)) => {
      setText((now) => (typeof next === 'function' ? next(now) : next));
      // From the store, not the state: a photo can finish uploading after the screen has closed.
      setDraft(key, typeof next === 'function' ? next(getDraft(key)) : next);
    },
    [key],
  );
  return [text, set];
}

// ---------- starred projects ----------

export const useStarred = () => useSyncExternalStore(subscribe, () => state.starred);

export const toggleStar = (ref: string) =>
  update({ starred: state.starred.includes(ref) ? state.starred.filter((r) => r !== ref) : [...state.starred, ref] });

// ---------- recently opened items ----------

export const useRecents = () => useSyncExternalStore(subscribe, () => state.recents);

export function rememberItem({ ref, type, title }: Recent) {
  const top = state.recents[0];
  if (top?.ref === ref && top.title === title) return;
  update({ recents: [{ ref, type, title }, ...state.recents.filter((r) => r.ref !== ref)].slice(0, RECENTS) });
}

export const forgetItem = (ref: string) => update({ recents: state.recents.filter((r) => r.ref !== ref) });

// ---------- where the last issue went ----------

export const lastProject = () => state.lastProject;
export const rememberProject = (ref: string) => update({ lastProject: ref });
