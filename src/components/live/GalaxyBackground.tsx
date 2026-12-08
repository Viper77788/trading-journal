import React, { useEffect, useRef } from 'react';

export interface GalaxyBackgroundProps {
  /** Total star count rendered on the single full-screen canvas. Default: 210 */
  starCount?: number;
  /** Aurora curtain intensity from 0 to 1. Default: 1 */
  auroraIntensity?: number;
  /** Primary emerald/teal aurora color (CSS color string). Default: '#00ff9d' */
  auroraColor?: string;
  /** Global animation speed multiplier (1.15 = lively smooth motion). Default: 1.15 */
  speed?: number;
  className?: string;
}

interface Star {
  x: number;
  y: number;
  radius: number;
  size: number;
  layer: 0 | 1 | 2; // 0 = far/small, 1 = mid, 2 = near/large
  spriteIdx: number;
  color: string;
  hasGlow: boolean;
  baseAlpha: number;
  twinkleFreq: number; // precomputed (2 * PI) / period
  twinklePhase: number;
  vx: number;
  vy: number;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  life: number;
  maxLife: number;
  width: number;
}

const STAR_PALETTE = [
  { color: '#ffffff', glow: 'rgba(255, 255, 255, 0.74)' },
  { color: '#e6fff7', glow: 'rgba(167, 243, 208, 0.68)' },
  { color: '#fff1a8', glow: 'rgba(255, 241, 168, 0.7)' },
  { color: '#ffd84d', glow: 'rgba(255, 216, 77, 0.64)' },
];

/** Pre-render tiny 24x24 glow sprites ONCE so per-frame star drawing uses fast GPU drawImage stamps (zero arc() paths!) */
function buildGlowSprites(): HTMLCanvasElement[] {
  const size = 24;
  const half = size / 2;
  return STAR_PALETTE.map(({ color, glow }) => {
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (octx) {
      const grad = octx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, color);
      grad.addColorStop(0.24, glow);
      grad.addColorStop(0.58, 'rgba(255, 255, 255, 0.08)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      octx.fillStyle = grad;
      octx.fillRect(0, 0, size, size);
    }
    return off;
  });
}

function createStars(count: number, width: number, height: number): Star[] {
  const stars: Star[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    const layer: 0 | 1 | 2 = r < 0.5 ? 0 : r < 0.84 ? 1 : 2;

    const pRoll = Math.random();
    const spriteIdx = pRoll < 0.56 ? 0 : pRoll < 0.74 ? 1 : pRoll < 0.89 ? 2 : 3;

    const radius =
      layer === 0
        ? 0.65 + Math.random() * 0.55
        : layer === 1
          ? 1.05 + Math.random() * 0.65
          : 1.55 + Math.random() * 0.9;

    const driftSpeed =
      layer === 0
        ? 9 + Math.random() * 7
        : layer === 1
          ? 22 + Math.random() * 13
          : 42 + Math.random() * 26;

    const angleJitter = (Math.random() - 0.5) * 0.24;
    const baseAngle = -0.96 + angleJitter;
    const twinklePeriod = 1.4 + Math.random() * 2.4;

    stars.push({
      x: Math.random() * width,
      y: Math.random() * height,
      radius,
      size: Math.max(1.2, radius * 1.85),
      layer,
      spriteIdx,
      color: STAR_PALETTE[spriteIdx].color,
      hasGlow: layer === 2 || (layer === 1 && Math.random() < 0.48),
      baseAlpha:
        layer === 0
          ? 0.48 + Math.random() * 0.42
          : layer === 1
            ? 0.7 + Math.random() * 0.28
            : 0.86 + Math.random() * 0.14,
      twinkleFreq: (Math.PI * 2) / twinklePeriod,
      twinklePhase: Math.random() * Math.PI * 2,
      vx: Math.cos(baseAngle) * driftSpeed,
      vy: Math.sin(baseAngle) * driftSpeed,
    });
  }
  return stars;
}

function spawnShootingStar(width: number, height: number): ShootingStar {
  const startX = width * (0.1 + Math.random() * 0.78);
  const startY = height * (0.04 + Math.random() * 0.42);
  const goingRight = Math.random() < 0.72;
  const angle = goingRight
    ? (22 + Math.random() * 24) * (Math.PI / 180)
    : (134 + Math.random() * 24) * (Math.PI / 180);
  const speedPx = Math.max(360, Math.min(680, width * 0.45));
  return {
    x: startX,
    y: startY,
    vx: Math.cos(angle) * speedPx,
    vy: Math.sin(angle) * speedPx,
    length: Math.max(85, Math.min(180, width * 0.12)),
    life: 0,
    maxLife: 0.78 + Math.random() * 0.45,
    width: 1.5 + Math.random() * 0.8,
  };
}

/**
 * Single Global 60fps+ Full-Screen Black Galaxy Aurora Background
 * - Mounted ONCE behind the entire app on its own isolated GPU compositor layer.
 * - 1x CSS-pixel canvas backing store (cuts GPU texture upload bandwidth by 75% on HiDPI)
 *   + pre-rendered 24x24 glow sprites & fast fillRect micro-stars (ZERO per-frame arc() paths!).
 * - 3 pre-softened GPU-composited radial aurora curtains (ZERO filter: blur(), ZERO mix-blend-mode).
 * - Animation state lives strictly outside React (zero re-renders on tabs, charts, or modals).
 * - Automatically pauses when tab is hidden; freezes to a still cosmos under prefers-reduced-motion.
 */
export const GalaxyBackground: React.FC<GalaxyBackgroundProps> = React.memo(
  ({
    starCount = 210,
    auroraIntensity = 1,
    auroraColor = '#00ff9d',
    speed = 1.15,
    className = '',
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const clampedIntensity = Math.max(0, Math.min(1, auroraIntensity));
    const safeSpeed = Math.max(0.1, Math.min(3, speed));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const ctx = canvas.getContext('2d', {
        alpha: true,
        desynchronized: true,
      });
      if (!ctx) return;

      const glowSprites = buildGlowSprites();
      const reducedMotionQuery =
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-reduced-motion: reduce)')
          : null;
      let prefersReduced = Boolean(reducedMotionQuery?.matches);

      const getViewportSize = () => ({
        w: Math.max(1, window.innerWidth),
        h: Math.max(1, window.innerHeight),
      });

      let { w: width, h: height } = getViewportSize();

      // Scale star density cleanly on phones for locked 60fps
      const resolvedCount =
        width <= 640 ? Math.min(starCount, 110) : starCount;

      const stars: Star[] = createStars(resolvedCount, width, height);
      let shootingStar: ShootingStar | null = null;
      let nextShootIn = 1.8 + Math.random() * 2.2;

      let targetMouseX = 0;
      let targetMouseY = 0;
      let curMouseX = 0;
      let curMouseY = 0;

      // 1x CSS-pixel backing store keeps soft glowing stars crisp with 4x lower GPU upload cost
      const syncSize = () => {
        const next = getViewportSize();
        const scaleX = next.w / Math.max(1, width);
        const scaleY = next.h / Math.max(1, height);
        width = next.w;
        height = next.h;
        canvas.width = width;
        canvas.height = height;
        for (let i = 0; i < stars.length; i++) {
          stars[i].x = (stars[i].x * scaleX + width) % width;
          stars[i].y = (stars[i].y * scaleY + height) % height;
        }
      };

      canvas.width = width;
      canvas.height = height;

      let isTabHidden = document.visibilityState === 'hidden';
      let rafId: number | null = null;
      let lastTs = 0;
      let elapsed = 0;
      const parallaxScales = [5, 11, 18];

      const drawFrame = (dt: number, animate: boolean) => {
        ctx.clearRect(0, 0, width, height);

        const step = dt * safeSpeed;
        if (animate) {
          elapsed += step;
          if (
            Math.abs(targetMouseX - curMouseX) > 0.0005 ||
            Math.abs(targetMouseY - curMouseY) > 0.0005
          ) {
            const lerp = Math.min(1, dt * 5.2);
            curMouseX += (targetMouseX - curMouseX) * lerp;
            curMouseY += (targetMouseY - curMouseY) * lerp;
          }
        }

        let lastFill = '';
        for (let i = 0; i < stars.length; i++) {
          const s = stars[i];
          if (animate) {
            s.x += s.vx * step;
            s.y += s.vy * step;
            if (s.x > width + 8) s.x = -8;
            else if (s.x < -8) s.x = width + 8;
            if (s.y < -8) s.y = height + 8;
            else if (s.y > height + 8) s.y = -8;
          }

          const pScale = prefersReduced ? 0 : parallaxScales[s.layer];
          const drawX = s.x - curMouseX * pScale;
          const drawY = s.y - curMouseY * pScale;

          const twinkle = animate
            ? 0.44 + 0.56 * Math.sin(elapsed * s.twinkleFreq + s.twinklePhase)
            : 0.9;
          const alpha = s.baseAlpha * twinkle;

          if (s.hasGlow) {
            const stampR = s.radius * 4.8;
            ctx.globalAlpha = alpha > 1 ? 0.96 : alpha * 0.96;
            ctx.drawImage(
              glowSprites[s.spriteIdx],
              drawX - stampR,
              drawY - stampR,
              stampR * 2,
              stampR * 2
            );
          } else {
            ctx.globalAlpha = alpha > 1 ? 1 : alpha;
            if (lastFill !== s.color) {
              ctx.fillStyle = s.color;
              lastFill = s.color;
            }
            const half = s.size * 0.5;
            ctx.fillRect(drawX - half, drawY - half, s.size, s.size);
          }
        }

        // Lively shooting stars every 4.5-9.5s
        if (animate && !prefersReduced) {
          nextShootIn -= step;
          if (!shootingStar && nextShootIn <= 0) {
            shootingStar = spawnShootingStar(width, height);
            nextShootIn = 4.5 + Math.random() * 5;
          }

          if (shootingStar) {
            shootingStar.life += step;
            shootingStar.x += shootingStar.vx * step;
            shootingStar.y += shootingStar.vy * step;

            const progress = shootingStar.life / shootingStar.maxLife;
            if (progress >= 1) {
              shootingStar = null;
            } else {
              const fade =
                progress < 0.18
                  ? progress / 0.18
                  : Math.max(0, 1 - (progress - 0.18) / 0.82);
              const speedMag = Math.hypot(shootingStar.vx, shootingStar.vy) || 1;
              const tailX =
                shootingStar.x - (shootingStar.vx / speedMag) * shootingStar.length;
              const tailY =
                shootingStar.y - (shootingStar.vy / speedMag) * shootingStar.length;

              const streakGrad = ctx.createLinearGradient(
                shootingStar.x,
                shootingStar.y,
                tailX,
                tailY
              );
              streakGrad.addColorStop(0, `rgba(255, 253, 232, ${0.95 * fade})`);
              streakGrad.addColorStop(0.28, `rgba(255, 216, 77, ${0.65 * fade})`);
              streakGrad.addColorStop(1, 'rgba(255, 216, 77, 0)');

              ctx.globalAlpha = 1;
              ctx.strokeStyle = streakGrad;
              ctx.lineWidth = shootingStar.width;
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(shootingStar.x, shootingStar.y);
              ctx.lineTo(tailX, tailY);
              ctx.stroke();

              ctx.globalAlpha = fade;
              ctx.drawImage(
                glowSprites[2],
                shootingStar.x - 7,
                shootingStar.y - 7,
                14,
                14
              );
            }
          }
        }

        ctx.globalAlpha = 1;
      };

      const stopLoop = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };

      const tick = (ts: number) => {
        if (isTabHidden || prefersReduced) {
          rafId = null;
          return;
        }
        const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
        lastTs = ts;
        drawFrame(dt, true);
        rafId = window.requestAnimationFrame(tick);
      };

      const startLoop = () => {
        if (prefersReduced) {
          stopLoop();
          drawFrame(0, false);
          return;
        }
        if (isTabHidden || rafId !== null) return;
        lastTs = 0;
        rafId = window.requestAnimationFrame(tick);
      };

      drawFrame(0, false);
      startLoop();

      let resizeTimer: number | null = null;
      const onResize = () => {
        if (resizeTimer !== null) window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
          syncSize();
          if (prefersReduced) drawFrame(0, false);
        }, 140);
      };

      const onVisibilityChange = () => {
        isTabHidden = document.visibilityState === 'hidden';
        if (isTabHidden) stopLoop();
        else startLoop();
      };

      const onReducedChange = () => {
        prefersReduced = Boolean(reducedMotionQuery?.matches);
        if (prefersReduced) {
          stopLoop();
          drawFrame(0, false);
        } else {
          startLoop();
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (e.pointerType === 'touch' || prefersReduced) return;
        targetMouseX = (e.clientX / (width || 1) - 0.5) * 2;
        targetMouseY = (e.clientY / (height || 1) - 0.5) * 2;
      };

      window.addEventListener('resize', onResize, { passive: true });
      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      reducedMotionQuery?.addEventListener?.('change', onReducedChange);

      return () => {
        stopLoop();
        if (resizeTimer !== null) window.clearTimeout(resizeTimer);
        window.removeEventListener('resize', onResize);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pointermove', onPointerMove);
        reducedMotionQuery?.removeEventListener?.('change', onReducedChange);
      };
    }, [starCount, safeSpeed]);

    const cssVars = {
      '--gb-aurora-intensity': String(clampedIntensity),
      '--gb-aurora-color': auroraColor,
      '--gb-speed': String(safeSpeed),
    } as React.CSSProperties;

    return (
      <div
        aria-hidden="true"
        data-testid="live-galaxy-bg"
        style={cssVars}
        className={`galaxy-bg-root galaxy-bg-fullscreen ${className}`}
      >
        {/* 3 GPU-composited radial aurora curtains (zero filter: blur(), zero mix-blend-mode) */}
        <div className="galaxy-aurora-stage">
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-1" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-2" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-3" />
        </div>

        {/* Single 1x-DPR Sprite-Cached Starfield & Shooting Stars Canvas */}
        <canvas ref={canvasRef} className="galaxy-stars-canvas" />
      </div>
    );
  }
);

GalaxyBackground.displayName = 'GalaxyBackground';
export default GalaxyBackground;
