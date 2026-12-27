import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { get } from './api';

type State<T> = { path: string | null; data?: T; error: string | null };

/**
 * GET a path and keep it fresh: loads on mount and whenever the path changes, reloads when the screen
 * comes back into focus, and (with poll) on a timer while the screen is focused and the app is active.
 * Agents move cards too, and there's no websocket, so polling is how screens stay current.
 */
export function useFetch<T>(path: string | null, opts: { poll?: number; paused?: boolean } = {}) {
  const [state, setState] = useState<State<T>>({ path, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const pathRef = useRef(path);
  const pausedRef = useRef(opts.paused);
  useLayoutEffect(() => {
    pathRef.current = path;
    pausedRef.current = opts.paused;
  });

  const loadedAt = useRef(0);
  const load = useCallback(async () => {
    const p = pathRef.current;
    if (!p) return;
    loadedAt.current = Date.now();
    try {
      const data = await get<T>(p);
      if (pathRef.current === p) setState({ path: p, data, error: null });
    } catch (e) {
      if (pathRef.current === p) setState((s) => ({ ...s, path: p, data: s.path === p ? s.data : undefined, error: (e as Error).message }));
    }
  }, []);

  useEffect(() => {
    load();
  }, [path, load]);

  useFocusEffect(
    useCallback(() => {
      // Not when the effect above has just loaded. A tab's first focus can come long after that: iOS mounts all tabs at launch.
      if (Date.now() - loadedAt.current > 1000) load();
      if (!opts.poll) return;
      const t = setInterval(() => AppState.currentState === 'active' && !pausedRef.current && load(), opts.poll);
      return () => clearInterval(t);
    }, [load, opts.poll]),
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  /** Change the data in place (optimistic updates); the next load replaces it. */
  const setData = useCallback((next: T | ((d: T | undefined) => T | undefined)) => {
    setState((s) => ({ ...s, data: typeof next === 'function' ? (next as (d: T | undefined) => T | undefined)(s.data) : next }));
  }, []);

  // Data from a previous path is never shown for the new one.
  const current = state.path === path;
  return { data: current ? state.data : undefined, error: current ? state.error : null, reload: load, refresh, refreshing, setData };
}
