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

      const measure = () => {
        const container = containerRef.current;
        if (!container) return;
        const activeEl = container.querySelector<HTMLElement>(activeSelector);
        if (!activeEl) return;

        // Inset 8px from each side of the pill for a clean underline accent
        const inset = Math.min(10, Math.floor(activeEl.offsetWidth * 0.14));
        const x = activeEl.offsetLeft + inset;
        const width = Math.max(12, activeEl.offsetWidth - inset * 2);

        setRect({ x, width, ready: true });
        if (!hasMeasuredOnceRef.current) {
          requestAnimationFrame(() => {
            hasMeasuredOnceRef.current = true;
          });
        }
      };

      measure();

      const container = containerRef.current;
      if (!container || typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(container);
      return () => ro.disconnect();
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
