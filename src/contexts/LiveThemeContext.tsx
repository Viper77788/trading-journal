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
  writeLiveStrengthMirror,
  writeLiveStyleMirror,
  writeLiveThemeMirror,
} from '../utils/liveThemeStorage';

export interface LiveThemeContextValue {
  /** True only when user enabled Live Theme AND prefers-reduced-motion is NOT reduce */
  isLive: boolean;
  /** Stored user preference (may be true even when paused by reduced motion) */
  livePreference: boolean;
  /** Active style: 'calm' (classic live) | 'aurora' (flowing pastel silk ribbons + see-through paper) */
  liveStyle: LiveThemeStyle;
  /** Active Aurora strength: 'soft' | 'medium' | 'rich' */
  liveStrength: LiveThemeStrength;
  /** True when user enabled Live Theme + Aurora under prefers-reduced-motion (renders 1 frozen still wash) */
  showStillAurora: boolean;
  /** Whether the user's device currently requests prefers-reduced-motion: reduce */
  prefersReducedMotion: boolean;
  /** Whether the browser tab is currently hidden (pauses CSS loops) */
  isTabHidden: boolean;
}

const DEFAULT_CONTEXT: LiveThemeContextValue = {
  isLive: false,
  livePreference: false,
  liveStyle: 'aurora',
  liveStrength: 'medium',
  showStillAurora: false,
  prefersReducedMotion: false,
  isTabHidden: false,
};

const LiveThemeContext = createContext<LiveThemeContextValue>(DEFAULT_CONTEXT);

interface LiveThemeProviderProps {
  serverEnabled: boolean;
  serverStyle: LiveThemeStyle;
  serverStrength: LiveThemeStrength;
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
  serverStyle,
  serverStrength,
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

  // Server values ALWAYS win once loaded; before load, use first-paint localStorage mirror
  const livePreference = hasLoadedFromServer
    ? Boolean(serverEnabled)
    : mirrorInit.enabled;
  const liveStyle: LiveThemeStyle = hasLoadedFromServer
    ? serverStyle
    : mirrorInit.style;
  const liveStrength: LiveThemeStrength = hasLoadedFromServer
    ? serverStrength
    : mirrorInit.strength;

  const isLive = livePreference && !prefersReducedMotion;
  const showStillAurora =
    livePreference && liveStyle === 'aurora' && prefersReducedMotion;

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
    writeLiveStyleMirror(serverStyle);
    writeLiveStrengthMirror(serverStrength);
  }, [hasLoadedFromServer, serverEnabled, serverStyle, serverStrength]);

  // Set data-live, data-live-style, data-live-strength, data-live-paused & data-live-reduced on <html>
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.live = isLive || showStillAurora ? 'on' : 'off';
    root.dataset.liveStyle = liveStyle;
    root.dataset.liveStrength = liveStrength;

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
  }, [isLive, showStillAurora, liveStyle, liveStrength, isTabHidden]);

  // Assign subtle heading-bar shine slots (max 3-4 pastel heading bars at a time, never on pills/numbers)
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const clearShineSlots = () => {
      document
        .querySelectorAll<HTMLElement>('[data-live-shine-slot]')
        .forEach((el) => {
          delete el.dataset.liveShineSlot;
        });
      document
        .querySelectorAll<HTMLElement>('[data-live-panel-sheen]')
        .forEach((el) => {
          delete el.dataset.livePanelSheen;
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
        return box.width >= 200 && box.height >= 26 && box.height <= 64;
      });

      // Keep total concurrent loops strictly within cap:
      // CALM: <= 8 loops (2 ambient + 1 synced + extra + shine)
      // AURORA: <= 10 loops (4 ribbons + 1 lightband + 1 synced + <= 2 panel sheens + extra + shine)
      const extraLoopCount = document.querySelectorAll(
        '.live-today-ring, .live-streak-flame, .live-empty-float'
      ).length;

      // Assign up to 2 Tier-1 .paper-sheet panel sheens in AURORA mode (never on overflow-visible or dialogs)
      let assignedPanelSheens = 0;
      if (liveStyle === 'aurora') {
        const panelCandidates = Array.from(
          document.querySelectorAll<HTMLElement>('.paper-sheet')
        ).filter((el) => {
          if (el.closest('[role="dialog"]')) return false;
          if (el.classList.contains('overflow-visible')) return false;
          const box = el.getBoundingClientRect();
          return box.width >= 320 && box.height >= 160;
        });
        const maxPanelSheens = extraLoopCount >= 2 ? 1 : 2;
        const chosenPanels = new Set<HTMLElement>();
        for (const el of panelCandidates) {
          if (el.dataset.livePanelSheen && chosenPanels.size < maxPanelSheens) {
            chosenPanels.add(el);
          }
        }
        for (const el of panelCandidates) {
          if (chosenPanels.size >= maxPanelSheens) break;
          chosenPanels.add(el);
        }
        document
          .querySelectorAll<HTMLElement>('[data-live-panel-sheen]')
          .forEach((el) => {
            if (!chosenPanels.has(el)) delete el.dataset.livePanelSheen;
          });
        let pSlot = 1;
        for (const el of chosenPanels) {
          if (!el.dataset.livePanelSheen) {
            el.dataset.livePanelSheen = String(pSlot);
          }
          pSlot += 1;
        }
        assignedPanelSheens = chosenPanels.size;
      } else {
        document
          .querySelectorAll<HTMLElement>('[data-live-panel-sheen]')
          .forEach((el) => {
            delete el.dataset.livePanelSheen;
          });
      }

      const auroraRibbonLoops =
        document
          .querySelector('[data-live-aurora-layers]')
          ?.getAttribute('data-live-aurora-layers') === '2'
          ? 3
          : 5;
      const maxShineBars =
        liveStyle === 'aurora'
          ? Math.max(
              0,
              Math.min(
                2,
                10 - auroraRibbonLoops - 1 - assignedPanelSheens - extraLoopCount
              )
            )
          : Math.max(1, Math.min(4, 5 - extraLoopCount));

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
  }, [isLive, liveStyle]);

  const value = useMemo<LiveThemeContextValue>(
    () => ({
      isLive,
      livePreference,
      liveStyle,
      liveStrength,
      showStillAurora,
      prefersReducedMotion,
      isTabHidden,
    }),
    [
      isLive,
      livePreference,
      liveStyle,
      liveStrength,
      showStillAurora,
      prefersReducedMotion,
      isTabHidden,
    ]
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
