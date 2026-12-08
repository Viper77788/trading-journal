import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  readAllLiveMirrorState,
  writeLiveThemeMirror,
} from '../utils/liveThemeStorage';

export interface LiveThemeContextValue {
  /** True only when user enabled Live Theme AND prefers-reduced-motion is NOT reduce */
  isLive: boolean;
  /** Stored user preference (may be true even when paused by reduced motion) */
  livePreference: boolean;
  /** True when user enabled Live Theme under prefers-reduced-motion (renders frozen still cosmos) */
  showStillAurora: boolean;
  /** Whether the user's device currently requests prefers-reduced-motion: reduce */
  prefersReducedMotion: boolean;
}

const DEFAULT_CONTEXT: LiveThemeContextValue = {
  isLive: false,
  livePreference: false,
  showStillAurora: false,
  prefersReducedMotion: false,
};

const LiveThemeContext = createContext<LiveThemeContextValue>(DEFAULT_CONTEXT);

interface LiveThemeProviderProps {
  serverEnabled: boolean;
  hasLoadedFromServer: boolean;
  children: React.ReactNode;
}

function getInitialReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const LiveThemeProvider: React.FC<LiveThemeProviderProps> = ({
  serverEnabled,
  hasLoadedFromServer,
  children,
}) => {
  const [mirrorEnabled, setMirrorEnabled] = useState<boolean>(
    () => readAllLiveMirrorState().enabled
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    getInitialReducedMotion
  );

  // Server value ALWAYS wins once loaded; before load or on signed-out Login screen, use persisted mirror
  const livePreference = hasLoadedFromServer
    ? Boolean(serverEnabled)
    : mirrorEnabled;

  const isLive = livePreference && !prefersReducedMotion;
  const showStillAurora = livePreference && prefersReducedMotion;

  // Listen to prefers-reduced-motion changes live
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setPrefersReducedMotion(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  // Pause CSS animations directly on <html> when tab is hidden — ZERO React re-renders!
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncPausedAttr = () => {
      const root = document.documentElement;
      if (isLive && document.visibilityState === 'hidden') {
        root.dataset.livePaused = 'true';
      } else {
        delete root.dataset.livePaused;
      }
    };
    syncPausedAttr();
    document.addEventListener('visibilitychange', syncPausedAttr);
    return () =>
      document.removeEventListener('visibilitychange', syncPausedAttr);
  }, [isLive]);

  // Reconcile localStorage mirror + in-memory fallback whenever server value is loaded/updated
  useEffect(() => {
    if (!hasLoadedFromServer) return;
    const enabled = Boolean(serverEnabled);
    setMirrorEnabled(enabled);
    writeLiveThemeMirror(enabled);
  }, [hasLoadedFromServer, serverEnabled]);

  // Set data-live & data-live-reduced on <html>
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.live = isLive || showStillAurora ? 'on' : 'off';
    delete root.dataset.liveStyle;
    delete root.dataset.liveStrength;

    if (showStillAurora) {
      root.dataset.liveReduced = 'true';
    } else {
      delete root.dataset.liveReduced;
    }
  }, [isLive, showStillAurora]);

  const value = useMemo<LiveThemeContextValue>(
    () => ({
      isLive,
      livePreference,
      showStillAurora,
      prefersReducedMotion,
    }),
    [isLive, livePreference, showStillAurora, prefersReducedMotion]
  );

  return (
    <LiveThemeContext.Provider value={value}>
      {children}
    </LiveThemeContext.Provider>
  );
};

export function useLive(): LiveThemeContextValue {
  return useContext(LiveThemeContext);
}
