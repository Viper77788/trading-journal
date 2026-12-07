import React, { useId } from 'react';
import { useLive } from '../../contexts/LiveThemeContext';

interface GalaxyAuroraBgProps {
  /** Compact variant uses fewer stars & softer aurora intensity for smaller highlight bars/headers */
  variant?: 'calendar' | 'card' | 'header';
}

/**
 * Living Black Galaxy + Aurora Borealis cosmic background layer.
 * - Renders NOTHING when Live Theme is OFF.
 * - Deep midnight space gradient + multi-layer twinkling pinpoint stars +
 *   flowing emerald (#34D399), teal (#2DD4BF), cyan (#38BDF8), and violet (#A78BFA)
 *   aurora silk curtains powered strictly by GPU transform & opacity (zero blur filter).
 * - Pauses automatically when tab is hidden and freezes to a calm still cosmic sky
 *   under prefers-reduced-motion: reduce. Hidden in @media print.
 */
export const GalaxyAuroraBg: React.FC<GalaxyAuroraBgProps> = React.memo(
  ({ variant = 'card' }) => {
    const { isLive, showStillAurora } = useLive();
    const rawId = useId();
    if (!isLive && !showStillAurora) return null;

    const uid = `gal-${variant}-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

    return (
      <div
        aria-hidden="true"
        data-testid="live-galaxy-bg"
        data-galaxy-variant={variant}
        className={`live-galaxy-bg live-galaxy-bg-${variant}`}
      >
        {/* Subtle cosmic nebula depth layer */}
        <div className="live-galaxy-nebula" />

        {/* Flowing Aurora Curtain 1 (Emerald + Teal vertical/diagonal waves) */}
        <div className="live-galaxy-curtain live-galaxy-curtain-1">
          <svg
            viewBox="0 0 1000 700"
            preserveAspectRatio="xMidYMid slice"
            className="live-galaxy-svg"
          >
            <defs>
              <linearGradient
                id={`${uid}-em`}
                x1="0.2"
                y1="0"
                x2="0.8"
                y2="1"
              >
                <stop offset="0%" stopColor="#34D399" stopOpacity="0" />
                <stop offset="22%" stopColor="#34D399" stopOpacity="0.62" />
                <stop offset="50%" stopColor="#2DD4BF" stopOpacity="0.72" />
                <stop offset="78%" stopColor="#38BDF8" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#090D16" stopOpacity="0" />
              </linearGradient>
              <linearGradient
                id={`${uid}-em2`}
                x1="0.1"
                y1="0.1"
                x2="0.9"
                y2="0.9"
              >
                <stop offset="0%" stopColor="#10B981" stopOpacity="0" />
                <stop offset="35%" stopColor="#34D399" stopOpacity="0.52" />
                <stop offset="68%" stopColor="#6EE7B7" stopOpacity="0.38" />
                <stop offset="100%" stopColor="#090D16" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M -80 560 C 120 440, 260 220, 480 180 C 660 145, 800 310, 1080 120 L 1100 380 C 860 510, 680 390, 490 430 C 280 475, 130 620, -60 720 Z"
              fill={`url(#${uid}-em)`}
            />
            <path
              d="M 180 -60 C 310 120, 420 260, 560 440 C 650 555, 760 630, 940 740 L 760 760 C 590 640, 470 520, 370 380 C 260 230, 160 110, 40 -40 Z"
              fill={`url(#${uid}-em2)`}
            />
          </svg>
        </div>

        {/* Flowing Aurora Curtain 2 (Cosmic Violet + Soft Lavender + Teal highlight) */}
        <div className="live-galaxy-curtain live-galaxy-curtain-2">
          <svg
            viewBox="0 0 1000 700"
            preserveAspectRatio="xMidYMid slice"
            className="live-galaxy-svg"
          >
            <defs>
              <linearGradient
                id={`${uid}-vi`}
                x1="0.8"
                y1="0"
                x2="0.2"
                y2="1"
              >
                <stop offset="0%" stopColor="#A78BFA" stopOpacity="0" />
                <stop offset="28%" stopColor="#A78BFA" stopOpacity="0.52" />
                <stop offset="56%" stopColor="#C084FC" stopOpacity="0.44" />
                <stop offset="82%" stopColor="#2DD4BF" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#090D16" stopOpacity="0" />
              </linearGradient>
              <linearGradient
                id={`${uid}-cy`}
                x1="0"
                y1="0.2"
                x2="1"
                y2="0.8"
              >
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
                <stop offset="45%" stopColor="#5EEAD4" stopOpacity="0.46" />
                <stop offset="100%" stopColor="#A78BFA" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M -60 220 C 160 80, 390 120, 590 250 C 760 360, 890 220, 1080 60 L 1100 320 C 900 470, 740 540, 540 430 C 350 325, 160 340, -60 440 Z"
              fill={`url(#${uid}-vi)`}
            />
            <path
              d="M 420 -80 C 490 130, 540 310, 620 510 C 660 610, 720 680, 820 760 L 660 760 C 570 650, 510 530, 460 370 C 410 210, 360 80, 290 -70 Z"
              fill={`url(#${uid}-cy)`}
            />
          </svg>
        </div>

        {/* Twinkling Starfield Layer A (bright pinpoint stars) */}
        <svg
          viewBox="0 0 800 500"
          preserveAspectRatio="xMidYMid slice"
          className="live-galaxy-stars live-galaxy-stars-a"
        >
          <circle cx="52" cy="44" r="1.4" fill="#FFFFFF" opacity="0.92" />
          <circle cx="148" cy="86" r="1.1" fill="#E0F2FE" opacity="0.8" />
          <circle cx="242" cy="36" r="1.6" fill="#FFFFFF" opacity="0.95" />
          <circle cx="338" cy="112" r="1.2" fill="#D1FAE5" opacity="0.82" />
          <circle cx="442" cy="58" r="1.5" fill="#FFFFFF" opacity="0.9" />
          <circle cx="548" cy="96" r="1.1" fill="#EDE9FE" opacity="0.85" />
          <circle cx="642" cy="42" r="1.7" fill="#FFFFFF" opacity="0.95" />
          <circle cx="744" cy="88" r="1.2" fill="#FEF3C7" opacity="0.85" />
          <circle cx="88" cy="184" r="1.2" fill="#FFFFFF" opacity="0.82" />
          <circle cx="196" cy="224" r="1.5" fill="#E0F2FE" opacity="0.9" />
          <circle cx="312" cy="196" r="1.1" fill="#FFFFFF" opacity="0.78" />
          <circle cx="468" cy="176" r="1.4" fill="#D1FAE5" opacity="0.88" />
          <circle cx="586" cy="218" r="1.6" fill="#FFFFFF" opacity="0.92" />
          <circle cx="712" cy="186" r="1.1" fill="#EDE9FE" opacity="0.8" />
          {variant !== 'header' && (
            <>
              <circle cx="64" cy="312" r="1.5" fill="#FFFFFF" opacity="0.88" />
              <circle cx="174" cy="364" r="1.1" fill="#D1FAE5" opacity="0.78" />
              <circle cx="286" cy="322" r="1.6" fill="#FFFFFF" opacity="0.92" />
              <circle cx="394" cy="388" r="1.2" fill="#E0F2FE" opacity="0.85" />
              <circle cx="512" cy="336" r="1.4" fill="#FFFFFF" opacity="0.9" />
              <circle cx="634" cy="378" r="1.5" fill="#FEF3C7" opacity="0.86" />
              <circle cx="748" cy="326" r="1.2" fill="#FFFFFF" opacity="0.84" />
              <circle cx="118" cy="448" r="1.3" fill="#EDE9FE" opacity="0.85" />
              <circle cx="326" cy="462" r="1.5" fill="#FFFFFF" opacity="0.9" />
              <circle cx="546" cy="454" r="1.2" fill="#D1FAE5" opacity="0.82" />
              <circle cx="696" cy="468" r="1.6" fill="#FFFFFF" opacity="0.92" />
            </>
          )}
        </svg>

        {/* Twinkling Starfield Layer B (staggered phase subtle sparkle) */}
        <svg
          viewBox="0 0 800 500"
          preserveAspectRatio="xMidYMid slice"
          className="live-galaxy-stars live-galaxy-stars-b"
        >
          <circle cx="102" cy="62" r="1.1" fill="#FFFFFF" opacity="0.75" />
          <circle cx="204" cy="128" r="1.4" fill="#FEF3C7" opacity="0.82" />
          <circle cx="294" cy="72" r="1.0" fill="#FFFFFF" opacity="0.72" />
          <circle cx="388" cy="46" r="1.5" fill="#E0F2FE" opacity="0.88" />
          <circle cx="496" cy="134" r="1.2" fill="#FFFFFF" opacity="0.8" />
          <circle cx="604" cy="76" r="1.4" fill="#D1FAE5" opacity="0.85" />
          <circle cx="698" cy="132" r="1.1" fill="#FFFFFF" opacity="0.78" />
          <circle cx="136" cy="264" r="1.4" fill="#FFFFFF" opacity="0.84" />
          <circle cx="256" cy="286" r="1.1" fill="#EDE9FE" opacity="0.78" />
          <circle cx="424" cy="258" r="1.5" fill="#FFFFFF" opacity="0.88" />
          <circle cx="654" cy="272" r="1.2" fill="#E0F2FE" opacity="0.82" />
          {variant !== 'header' && (
            <>
              <circle cx="222" cy="418" r="1.3" fill="#FFFFFF" opacity="0.82" />
              <circle cx="458" cy="426" r="1.5" fill="#D1FAE5" opacity="0.86" />
              <circle cx="598" cy="414" r="1.1" fill="#FFFFFF" opacity="0.78" />
              <circle cx="764" cy="436" r="1.4" fill="#EDE9FE" opacity="0.84" />
            </>
          )}
        </svg>
      </div>
    );
  }
);

GalaxyAuroraBg.displayName = 'GalaxyAuroraBg';
