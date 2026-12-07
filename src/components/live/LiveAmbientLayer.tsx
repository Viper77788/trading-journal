import React, { useEffect, useState } from 'react';
import { useLive } from '../../contexts/LiveThemeContext';

function detectLowTierDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const lowCores =
    typeof navigator !== 'undefined' &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency > 0 &&
    navigator.hardwareConcurrency <= 4;
  const coarseTouch =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none), (pointer: coarse)').matches;
  return lowCores || coarseTouch;
}

/**
 * Fixed full-screen ambient background layer behind the app.
 * - Renders NOTHING when Live Theme is OFF.
 * - Style 'calm': renders the classic 2 soft radial blobs (unchanged).
 * - Style 'aurora': renders 4 overlapping diagonal pastel silk SVG ribbon layers
 *   (2 layers on touch devices or <= 4 CPU cores) with smooth gradient-faded edges
 *   (ZERO blur filter, ZERO mix-blend-mode, translate/rotate/scale GPU-only motion).
 * - Under reduced motion with style 'aurora', renders ONE frozen still wash (no motion).
 * - Hidden in @media print and paused when tab is hidden.
 */
export const LiveAmbientLayer: React.FC = React.memo(() => {
  const { isLive, liveStyle, showStillAurora } = useLive();
  const [useTwoLayers, setUseTwoLayers] = useState<boolean>(detectLowTierDevice);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(hover: none), (pointer: coarse)');
    const update = () => setUseTwoLayers(detectLowTierDevice());
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  if (!isLive && !showStillAurora) return null;

  // Classic CALM style: keep the 2 existing faint blobs untouched
  if (liveStyle === 'calm') {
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
  }

  // AURORA style: sweeping diagonal pastel silk ribbons (lower-left -> upper-right)
  return (
    <div
      data-testid="live-ambient-layer"
      data-live-aurora-layers={useTwoLayers ? '2' : '4'}
      aria-hidden="true"
      className="live-ambient-layer live-aurora-layer"
    >
      {/* Layer 1 (38s): Wide sweeping Blue (#DCEEF2) silk band + soft light edge */}
      <div className="live-aurora-plane live-aurora-plane-1">
        <svg
          viewBox="0 0 1600 1000"
          preserveAspectRatio="xMidYMid slice"
          className="live-aurora-svg"
        >
          <defs>
            <linearGradient
              id="auroraGradBlue"
              x1="0.15"
              y1="0.05"
              x2="0.85"
              y2="0.95"
            >
              <stop offset="0%" stopColor="#DCEEF2" stopOpacity="0" />
              <stop offset="18%" stopColor="#DCEEF2" stopOpacity="0.82" />
              <stop offset="48%" stopColor="#DCEEF2" stopOpacity="1" />
              <stop offset="68%" stopColor="#FFFDF7" stopOpacity="0.55" />
              <stop offset="86%" stopColor="#DCEEF2" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#DCEEF2" stopOpacity="0" />
            </linearGradient>
            <linearGradient
              id="auroraGradCreamEdge"
              x1="0.2"
              y1="0"
              x2="0.8"
              y2="1"
            >
              <stop offset="0%" stopColor="#FFFDF7" stopOpacity="0" />
              <stop offset="48%" stopColor="#FFFDF7" stopOpacity="0.68" />
              <stop offset="100%" stopColor="#FFFDF7" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M -180 790 C 160 660, 420 510, 760 360 C 1100 210, 1380 80, 1780 -120 L 1820 260 C 1420 430, 1140 540, 810 690 C 470 845, 200 970, -140 1120 Z"
            fill="url(#auroraGradBlue)"
          />
          <path
            d="M -120 710 C 240 560, 560 400, 920 245 C 1220 115, 1480 15, 1760 -95 L 1785 -15 C 1500 105, 1235 205, 935 335 C 580 485, 260 645, -100 795 Z"
            fill="url(#auroraGradCreamEdge)"
          />
        </svg>
      </div>

      {/* Slow crossing light band across the lower layer (24s, translate + opacity only) */}
      <div className="live-aurora-lightband" />

      {/* Layer 2 (46s): Wide sweeping Peach (#F2D29B) & Olive (#E8E0A9) silk ribbons */}
      <div className="live-aurora-plane live-aurora-plane-2">
        <svg
          viewBox="0 0 1600 1000"
          preserveAspectRatio="xMidYMid slice"
          className="live-aurora-svg"
        >
          <defs>
            <linearGradient
              id="auroraGradPeach"
              x1="0.1"
              y1="0.1"
              x2="0.9"
              y2="0.9"
            >
              <stop offset="0%" stopColor="#F2D29B" stopOpacity="0" />
              <stop offset="22%" stopColor="#F2D29B" stopOpacity="0.88" />
              <stop offset="52%" stopColor="#F2D29B" stopOpacity="0.98" />
              <stop offset="80%" stopColor="#F0DED4" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#F2D29B" stopOpacity="0" />
            </linearGradient>
            <linearGradient
              id="auroraGradOlive"
              x1="0.2"
              y1="0"
              x2="0.8"
              y2="1"
            >
              <stop offset="0%" stopColor="#E8E0A9" stopOpacity="0" />
              <stop offset="26%" stopColor="#E8E0A9" stopOpacity="0.84" />
              <stop offset="58%" stopColor="#E8E0A9" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#E8E0A9" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M -200 1040 C 180 860, 520 710, 880 545 C 1220 390, 1490 250, 1820 95 L 1860 440 C 1510 580, 1230 710, 900 860 C 540 1020, 210 1150, -160 1260 Z"
            fill="url(#auroraGradPeach)"
          />
          <path
            d="M -160 440 C 190 315, 510 215, 860 95 C 1180 -15, 1460 -105, 1780 -210 L 1810 45 C 1490 155, 1200 245, 885 355 C 535 475, 220 570, -135 695 Z"
            fill="url(#auroraGradOlive)"
          />
        </svg>
      </div>

      {/* Layers 3 & 4 run on desktop machines with > 4 cores (2 layers on touch / <= 4 cores) */}
      {!useTwoLayers && (
        <>
          {/* Layer 3 (54s): Sweeping Lavender (#E2DCEB) & soft Beige (#F0DED4) silk ribbons */}
          <div className="live-aurora-plane live-aurora-plane-3">
            <svg
              viewBox="0 0 1600 1000"
              preserveAspectRatio="xMidYMid slice"
              className="live-aurora-svg"
            >
              <defs>
                <linearGradient
                  id="auroraGradLavender"
                  x1="0.15"
                  y1="0"
                  x2="0.85"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#E2DCEB" stopOpacity="0" />
                  <stop offset="22%" stopColor="#E2DCEB" stopOpacity="0.9" />
                  <stop offset="52%" stopColor="#E2DCEB" stopOpacity="1" />
                  <stop offset="82%" stopColor="#E2DCEB" stopOpacity="0.78" />
                  <stop offset="100%" stopColor="#E2DCEB" stopOpacity="0" />
                </linearGradient>
                <linearGradient
                  id="auroraGradBeige"
                  x1="0.1"
                  y1="0.15"
                  x2="0.9"
                  y2="0.85"
                >
                  <stop offset="0%" stopColor="#F0DED4" stopOpacity="0" />
                  <stop offset="30%" stopColor="#F0DED4" stopOpacity="0.72" />
                  <stop offset="68%" stopColor="#F0DED4" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#F0DED4" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M -180 620 C 180 510, 480 420, 840 270 C 1180 130, 1460 5, 1800 -140 L 1840 165 C 1490 300, 1210 420, 865 565 C 510 715, 200 810, -155 920 Z"
                fill="url(#auroraGradLavender)"
              />
              <path
                d="M 160 1120 C 520 960, 840 830, 1180 685 C 1440 575, 1650 480, 1850 385 L 1880 620 C 1660 715, 1450 810, 1200 920 C 860 1070, 540 1185, 220 1280 Z"
                fill="url(#auroraGradBeige)"
              />
            </svg>
          </div>

          {/* Layer 4 (62s): Thin Pink (#F8D0CC) & Green (#BFE3C0) silk accents (each <= 10% area) */}
          <div className="live-aurora-plane live-aurora-plane-4">
            <svg
              viewBox="0 0 1600 1000"
              preserveAspectRatio="xMidYMid slice"
              className="live-aurora-svg"
            >
              <defs>
                <linearGradient
                  id="auroraAccentPink"
                  x1="0.2"
                  y1="0"
                  x2="0.8"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#F8D0CC" stopOpacity="0" />
                  <stop offset="32%" stopColor="#F8D0CC" stopOpacity="0.78" />
                  <stop offset="68%" stopColor="#F8D0CC" stopOpacity="0.72" />
                  <stop offset="100%" stopColor="#F8D0CC" stopOpacity="0" />
                </linearGradient>
                <linearGradient
                  id="auroraAccentGreen"
                  x1="0.2"
                  y1="0"
                  x2="0.8"
                  y2="1"
                >
                  <stop offset="0%" stopColor="#BFE3C0" stopOpacity="0" />
                  <stop offset="32%" stopColor="#BFE3C0" stopOpacity="0.72" />
                  <stop offset="68%" stopColor="#BFE3C0" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#BFE3C0" stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* Thin Pink accent sweeping upper-mid (~8% area) */}
              <path
                d="M -140 520 C 240 410, 620 295, 1020 150 C 1320 40, 1560 -50, 1790 -135 L 1810 -55 C 1575 30, 1340 120, 1040 230 C 640 375, 255 490, -120 600 Z"
                fill="url(#auroraAccentPink)"
              />
              {/* Thin Green accent sweeping lower-right (~7% area) */}
              <path
                d="M 40 1060 C 420 905, 780 765, 1150 615 C 1420 505, 1620 420, 1820 330 L 1840 405 C 1640 495, 1440 580, 1170 690 C 800 840, 440 980, 60 1135 Z"
                fill="url(#auroraAccentGreen)"
              />
            </svg>
          </div>
        </>
      )}
    </div>
  );
});

LiveAmbientLayer.displayName = 'LiveAmbientLayer';
