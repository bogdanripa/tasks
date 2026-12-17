import { useState } from 'react';

/** Filter choices remembered while the app runs (per screen, per project), like the web's localStorage. */
const store = new Map<string, string>();

export function usePref<T extends string>(key: string, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => (store.get(key) as T | undefined) ?? fallback);
  return [
    value,
    (v: T) => {
      store.set(key, v);
      setValue(v);
    },
  ];
}
