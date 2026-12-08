import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { LiveThemeStrength, LiveThemeStyle } from '../types/settings';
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
  /** Whether the browser tab is currently hidden (pauses CSS loops) */
  isTabHidden: boolean;
}

const DEFAULT_CONTEXT: LiveThemeContextValue = {
  isLive: false,
  livePreference: false,
  showStillAurora: false,
  prefersReducedMotion: false,
  isTabHidden: false,
};

const LiveThemeContext = createContext<LiveThemeContextValue>(DEFAULT_CONTEXT);

interface LiveThemeProviderProps {
  serverEnabled: boolean;
  serverStyle?: LiveThemeStyle;
  serverStrength?: LiveThemeStrength;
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
  const [mirrorInit] = useState(() => readAllLiveMirrorState());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    getInitialReducedMotion
  );
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );

  // Server value ALWAYS wins once loaded; before load, use first-paint localStorage mirror
  const livePreference = hasLoadedFromServer
    ? Boolean(serverEnabled)
    : mirrorInit.enabled;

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

  // Pause CSS animations whenever the browser tab is hidden
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      setIsTabHidden(document.visibilityState === 'hidden');
    };
    onVisibilityChange();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Reconcile localStorage mirror once server value is loaded
  useEffect(() => {
    if (!hasLoadedFromServer) return;
    writeLiveThemeMirror(Boolean(serverEnabled));
  }, [hasLoadedFromServer, serverEnabled]);

  // Set data-live, data-live-paused & data-live-reduced on <html> (zero DOM observer thrashing!)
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

    if (isLive && isTabHidden) {
      root.dataset.livePaused = 'true';
    } else {
      delete root.dataset.livePaused;
    }
  }, [isLive, showStillAurora, isTabHidden]);

  const value = useMemo<LiveThemeContextValue>(
    () => ({
      isLive,
      livePreference,
      showStillAurora,
      prefersReducedMotion,
      isTabHidden,
    }),
    [isLive, livePreference, showStillAurora, prefersReducedMotion, isTabHidden]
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
