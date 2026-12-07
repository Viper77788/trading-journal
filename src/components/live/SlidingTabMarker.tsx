import React, { useLayoutEffect, useRef, useState } from 'react';
import { useLive } from '../../contexts/LiveThemeContext';

interface SlidingTabMarkerProps {
  containerRef: React.RefObject<HTMLElement | null>;
  activeSelector: string;
  activeKey: string;
}

interface MarkerRect {
  x: number;
  width: number;
  ready: boolean;
}

/**
 * Calm sliding active tab marker powered strictly by GPU transform (translate3d + scaleX).
 * - Renders NOTHING when Live Theme is OFF (zero DOM impact).
 * - Never animates width or left — uses fixed 100px base width scaled via scaleX.
 * - Re-measures cleanly on ResizeObserver, window resize, and webfont load.
 */
export const SlidingTabMarker: React.FC<SlidingTabMarkerProps> = React.memo(
  ({ containerRef, activeSelector, activeKey }) => {
    const { isLive } = useLive();
    const [rect, setRect] = useState<MarkerRect>({
      x: 0,
      width: 0,
      ready: false,
    });
    const hasMeasuredOnceRef = useRef(false);

    useLayoutEffect(() => {
      if (!isLive) {
        hasMeasuredOnceRef.current = false;
        setRect({ x: 0, width: 0, ready: false });
        return;
      }

      let cancelled = false;
      let ro: ResizeObserver | null = null;

      const measure = () => {
        if (cancelled) return;
        const container = containerRef.current;
        if (!container) return;
        const activeEl = container.querySelector<HTMLElement>(activeSelector);
        if (!activeEl) return;

        const containerBox = container.getBoundingClientRect();
        const activeBox = activeEl.getBoundingClientRect();
        if (activeBox.width <= 0) return;

        // Inset smoothly inside the active pill for a crisp underline accent
        const inset = Math.min(10, Math.floor(activeBox.width * 0.14));
        const x =
          activeBox.left - containerBox.left + container.scrollLeft + inset;
        const width = Math.max(12, activeBox.width - inset * 2);

        setRect((prev) =>
          Math.abs(prev.x - x) < 0.5 &&
          Math.abs(prev.width - width) < 0.5 &&
          prev.ready
            ? prev
            : { x, width, ready: true }
        );

        if (!hasMeasuredOnceRef.current) {
          window.requestAnimationFrame(() => {
            if (!cancelled) {
              hasMeasuredOnceRef.current = true;
            }
          });
        }
      };

      measure();
      const rafId = window.requestAnimationFrame(measure);
      const settleTimer = window.setTimeout(measure, 180);

      const container = containerRef.current;
      const activeEl = container?.querySelector<HTMLElement>(activeSelector);
      if (container && typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(measure);
        ro.observe(container);
        if (activeEl) ro.observe(activeEl);
      }

      window.addEventListener('resize', measure);
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        void document.fonts.ready.then(measure);
      }

      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(settleTimer);
        window.removeEventListener('resize', measure);
        ro?.disconnect();
      };
    }, [isLive, containerRef, activeSelector, activeKey]);

    if (!isLive || !rect.ready || rect.width <= 0) return null;

    const scaleX = rect.width / 100;

    return (
      <span
        aria-hidden="true"
        data-testid="live-nav-marker"
        className={`live-nav-marker ${
          hasMeasuredOnceRef.current ? 'live-nav-marker-animated' : ''
        }`}
        style={{
          transform: `translate3d(${rect.x}px, 0, 0) scaleX(${scaleX})`,
        }}
      />
    );
  }
);

SlidingTabMarker.displayName = 'SlidingTabMarker';
