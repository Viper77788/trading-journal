import React from 'react';
import { useLive } from '../../contexts/LiveThemeContext';

/**
 * Fixed full-screen ambient background layer behind the app.
 * - Renders NOTHING when Live Theme is OFF (or paused by reduced motion).
 * - Uses two soft radial-gradient blobs (peach #F2D29B & blue #DCEEF2) with
 *   translate-only drift (no filter: blur).
 * - On touch / tablet layouts, CSS hides the second blob so only 1 ambient loop runs.
 * - Hidden on @media print and paused when tab is hidden.
 */
export const LiveAmbientLayer: React.FC = React.memo(() => {
  const { isLive } = useLive();
  if (!isLive) return null;

  return (
    <div
      data-testid="live-ambient-layer"
      aria-hidden="true"
      className="live-ambient-layer"
    >
      <div className="live-ambient-blob live-ambient-blob-peach" />
      <div className="live-ambient-blob live-ambient-blob-blue" />
    </div>
  );
});

LiveAmbientLayer.displayName = 'LiveAmbientLayer';
