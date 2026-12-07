import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  readLiveThemeMirror,
  writeLiveThemeMirror,
} from '../utils/liveThemeStorage';

export interface LiveThemeContextValue {
  /** True only when user enabled Live Theme AND prefers-reduced-motion is NOT reduce */
  isLive: boolean;
  /** Stored user preference (may be true even when paused by reduced motion) */
  livePreference: boolean;
  /** Whether the user's device currently requests prefers-reduced-motion: reduce */
  prefersReducedMotion: boolean;
  /** Whether the browser tab is currently hidden (pauses CSS loops) */
  isTabHidden: boolean;
}

const DEFAULT_CONTEXT: LiveThemeContextValue = {
  isLive: false,
  livePreference: false,
  prefersReducedMotion: false,
  isTabHidden: false,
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
  const [mirrorPref] = useState<boolean>(() => readLiveThemeMirror());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    getInitialReducedMotion
  );
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );

  // Server value always wins once loaded; before load, use first-paint localStorage mirror
  const livePreference = hasLoadedFromServer ? Boolean(serverEnabled) : mirrorPref;
  const isLive = livePreference && !prefersReducedMotion;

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

  // Pause loops whenever the browser tab is hidden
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

  // Set data-live="on" | "off" and data-live-paused on <html> synchronously before paint
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.live = isLive ? 'on' : 'off';
    if (isLive && isTabHidden) {
      root.dataset.livePaused = 'true';
    } else {
      delete root.dataset.livePaused;
    }
  }, [isLive, isTabHidden]);

  // Assign subtle heading-bar shine slots (max 3-4 pastel heading bars at a time, never on pills/numbers)
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const clearShineSlots = () => {
      document
        .querySelectorAll<HTMLElement>('[data-live-shine-slot]')
        .forEach((el) => {
          delete el.dataset.liveShineSlot;
        });
    };

    if (!isLive) {
      clearShineSlots();
      return;
    }

    const PASTEL_BAR_SELECTOR = [
      '.paper-sheet > div[class*="bg-[#DCEEF2]"]',
      '.paper-sheet > div[class*="bg-[#F2D29B]"]',
      '.paper-sheet > div[class*="bg-[#E2DCEB]"]',
      '.paper-sheet > div[class*="bg-[#E8E0A9]"]',
      '.paper-sheet > div[class*="bg-[#F8D0CC]"]',
      '.paper-sheet > div[class*="bg-[#F0DED4]"]',
      '.paper-sheet > header[class*="bg-[#"]',
      '[data-live-shine-candidate="true"]',
    ].join(', ');

    let rafId: number | null = null;
    const assignSlots = () => {
      rafId = null;
      const allCandidates = Array.from(
        document.querySelectorAll<HTMLElement>(PASTEL_BAR_SELECTOR)
      ).filter((el) => {
        if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') {
          return false;
        }
        if (el.classList.contains('rounded-full')) return false;
        if (el.closest('[data-live-no-shine="true"]')) return false;
        const box = el.getBoundingClientRect();
        // Panel heading bars are wide header strips, not tall cards or tiny pills
        return box.width >= 200 && box.height >= 26 && box.height <= 64;
      });

      // Keep total concurrent loops on screen strictly <= 8:
      // 2 ambient + 1 synced dot + (optional ring/flame/empty) + up to 3-4 shine bars
      const extraLoopCount = document.querySelectorAll(
        '.live-today-ring, .live-streak-flame, .live-empty-float'
      ).length;
      const maxShineBars = Math.max(1, Math.min(4, 5 - extraLoopCount));

      // Keep already-assigned visible candidates stable so animations never jump
      const chosen = new Set<HTMLElement>();
      for (const el of allCandidates) {
        if (el.dataset.liveShineSlot && chosen.size < maxShineBars) {
          chosen.add(el);
        }
      }
      for (const el of allCandidates) {
        if (chosen.size >= maxShineBars) break;
        chosen.add(el);
      }

      document
        .querySelectorAll<HTMLElement>('[data-live-shine-slot]')
        .forEach((el) => {
          if (!chosen.has(el)) {
            delete el.dataset.liveShineSlot;
          }
        });

      const usedSlots = new Set<string>();
      for (const el of chosen) {
        if (el.dataset.liveShineSlot) {
          usedSlots.add(el.dataset.liveShineSlot);
        }
      }
      let nextSlot = 1;
      for (const el of chosen) {
        if (!el.dataset.liveShineSlot) {
          while (usedSlots.has(String(nextSlot)) && nextSlot <= 4) {
            nextSlot += 1;
          }
          const slotStr = String(((nextSlot - 1) % 4) + 1);
          el.dataset.liveShineSlot = slotStr;
          usedSlots.add(slotStr);
          nextSlot += 1;
        }
      }
    };

    const scheduleAssign = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(assignSlots);
    };

    scheduleAssign();
    const observer = new MutationObserver(scheduleAssign);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', scheduleAssign);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', scheduleAssign);
      clearShineSlots();
    };
  }, [isLive]);

  const value = useMemo<LiveThemeContextValue>(
    () => ({
      isLive,
      livePreference,
      prefersReducedMotion,
      isTabHidden,
    }),
    [isLive, livePreference, prefersReducedMotion, isTabHidden]
  );

  // No extra DOM nodes when OFF (and none added here even when ON)
  return (
    <LiveThemeContext.Provider value={value}>
      {children}
    </LiveThemeContext.Provider>
  );
};

export function useLive(): LiveThemeContextValue {
  return useContext(LiveThemeContext);
}
