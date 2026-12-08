import React from 'react';
import { useLive } from '../../contexts/LiveThemeContext';
import { GalaxyBackground } from './GalaxyBackground';

/**
 * Single Global Full-App Galaxy Layer.
 * - Renders NOTHING when LIVE THEME is OFF (zero extra DOM, zero canvas, zero timers).
 * - When ON, mounts ONE single 60fps+ full-screen <GalaxyBackground /> behind the entire app.
 */
export const LiveAmbientLayer: React.FC = React.memo(() => {
  const { isLive, showStillAurora } = useLive();
  if (!isLive && !showStillAurora) return null;
  return <GalaxyBackground starCount={260} auroraIntensity={0.95} speed={1} />;
});

LiveAmbientLayer.displayName = 'LiveAmbientLayer';
