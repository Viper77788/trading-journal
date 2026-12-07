import React from 'react';
import { useLive } from '../../contexts/LiveThemeContext';
import { GalaxyBackground } from './GalaxyBackground';

interface GalaxyAuroraBgProps {
  /** Tunes aurora blur & star density for full calendars, highlight cards, or slim modal headers */
  variant?: 'calendar' | 'card' | 'header';
  starCount?: number;
  auroraIntensity?: number;
  auroraColor?: string;
  speed?: number;
}

/**
 * Live-theme-gated wrapper around <GalaxyBackground />.
 * - Renders NOTHING when Live Theme is OFF so OFF mode adds zero DOM & matches classic pixel-for-pixel.
 * - When ON, renders the animated Canvas starfield + shooting stars + blurred northern-lights aurora.
 */
export const GalaxyAuroraBg: React.FC<GalaxyAuroraBgProps> = React.memo(
  ({
    variant = 'card',
    starCount = 250,
    auroraIntensity,
    auroraColor = '#00ff9d',
    speed = 1,
  }) => {
    const { isLive, showStillAurora } = useLive();
    if (!isLive && !showStillAurora) return null;

    const resolvedIntensity =
      auroraIntensity !== undefined
        ? auroraIntensity
        : variant === 'calendar'
          ? 0.96
          : variant === 'header'
            ? 0.85
            : 0.88;

    return (
      <GalaxyBackground
        contained
        variant={variant}
        starCount={starCount}
        auroraIntensity={resolvedIntensity}
        auroraColor={auroraColor}
        speed={speed}
      />
    );
  }
);

GalaxyAuroraBg.displayName = 'GalaxyAuroraBg';
