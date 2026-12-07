export const LIVE_THEME_MIRROR_KEY = 'apexflow_live_theme_v1';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Reads the UI-only first-paint mirror for Live Theme.
 * Never stores trading data; defaults cleanly to false when storage is empty or unavailable.
 */
export function readLiveThemeMirror(storage?: StorageLike | null): boolean {
  try {
    const store = resolveStorage(storage);
    if (!store) return false;
    return store.getItem(LIVE_THEME_MIRROR_KEY) === 'on';
  } catch {
    return false;
  }
}

export function writeLiveThemeMirror(
  enabled: boolean,
  storage?: StorageLike | null
): void {
  try {
    const store = resolveStorage(storage);
    if (!store) return;
    store.setItem(LIVE_THEME_MIRROR_KEY, enabled ? 'on' : 'off');
  } catch {
    // Ignore storage errors (private browsing, quota, SSR)
  }
}
