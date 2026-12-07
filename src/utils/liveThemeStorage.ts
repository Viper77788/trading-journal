import { LiveThemeStrength, LiveThemeStyle } from '../types/settings';

export const LIVE_THEME_MIRROR_KEY = 'apexflow_live_theme_v1';
export const LIVE_STYLE_MIRROR_KEY = 'apexflow_live_style_v1';
export const LIVE_STRENGTH_MIRROR_KEY = 'apexflow_live_strength_v1';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LiveThemeMirrorState {
  enabled: boolean;
  style: LiveThemeStyle;
  strength: LiveThemeStrength;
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
 * Never stores trading data; defaults cleanly to false / aurora / medium when storage is empty or unavailable.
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

export function readLiveStyleMirror(
  storage?: StorageLike | null
): LiveThemeStyle {
  try {
    const store = resolveStorage(storage);
    if (!store) return 'aurora';
    return store.getItem(LIVE_STYLE_MIRROR_KEY) === 'calm' ? 'calm' : 'aurora';
  } catch {
    return 'aurora';
  }
}

export function readLiveStrengthMirror(
  storage?: StorageLike | null
): LiveThemeStrength {
  try {
    const store = resolveStorage(storage);
    if (!store) return 'medium';
    const raw = store.getItem(LIVE_STRENGTH_MIRROR_KEY);
    if (raw === 'soft' || raw === 'rich' || raw === 'medium') return raw;
    return 'medium';
  } catch {
    return 'medium';
  }
}

export function readAllLiveMirrorState(
  storage?: StorageLike | null
): LiveThemeMirrorState {
  return {
    enabled: readLiveThemeMirror(storage),
    style: readLiveStyleMirror(storage),
    strength: readLiveStrengthMirror(storage),
  };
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

export function writeLiveStyleMirror(
  style: LiveThemeStyle,
  storage?: StorageLike | null
): void {
  try {
    const store = resolveStorage(storage);
    if (!store) return;
    store.setItem(LIVE_STYLE_MIRROR_KEY, style);
  } catch {
    // Ignore storage errors
  }
}

export function writeLiveStrengthMirror(
  strength: LiveThemeStrength,
  storage?: StorageLike | null
): void {
  try {
    const store = resolveStorage(storage);
    if (!store) return;
    store.setItem(LIVE_STRENGTH_MIRROR_KEY, strength);
  } catch {
    // Ignore storage errors
  }
}
