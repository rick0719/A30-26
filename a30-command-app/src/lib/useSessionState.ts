import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * Persists NON-SENSITIVE UI state (tabs, chat history, code buffers, browser workspaces)
 * across page reloads AND browser restarts via localStorage, seamlessly migrating any
 * existing sessionStorage entries on first read.
 * Never pass secrets or auth tokens to this hook.
 */
export function useSessionPersistedState<T>(
  storageKey: string,
  initialValue: T,
  serializeTransform?: (val: T) => T
): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    if (typeof window === 'undefined') return initialValue;
    try {
      const localRaw = window.localStorage.getItem(storageKey);
      if (localRaw !== null) {
        return JSON.parse(localRaw) as T;
      }
      const legacySessionRaw = window.sessionStorage.getItem(storageKey);
      if (legacySessionRaw !== null) {
        const parsed = JSON.parse(legacySessionRaw) as T;
        window.localStorage.setItem(storageKey, legacySessionRaw);
        return parsed;
      }
    } catch {
      // ignore storage read error
    }
    return initialValue;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const toSave = serializeTransform ? serializeTransform(state) : state;
      window.localStorage.setItem(storageKey, JSON.stringify(toSave));
    } catch {
      // ignore quota/private mode errors
    }
  }, [storageKey, state, serializeTransform]);

  return [state, setState];
}
