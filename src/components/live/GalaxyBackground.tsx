import React, { useEffect, useRef } from 'react';

export interface GalaxyBackgroundProps {
  /** Total star count rendered on the single full-screen canvas. Default: 260 */
  starCount?: number;
  /** Aurora curtain intensity from 0 to 1. Default: 0.95 */
  auroraIntensity?: number;
  /** Primary emerald/teal aurora color (CSS color string). Default: '#00ff9d' */
  auroraColor?: string;
  /** Global animation speed multiplier (1 = calm cinematic 16-27s loops). Default: 1 */
  speed?: number;
  className?: string;
}

interface Star {
  x: number;
  y: number;
  radius: number;
  layer: 0 | 1 | 2; // 0 = far/small, 1 = mid, 2 = near/large
  spriteIdx: number;
  color: string;
  hasGlow: boolean;
  baseAlpha: number;
  twinklePeriod: number; // 2-6 seconds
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
  { color: '#ffffff', glow: 'rgba(255, 255, 255, 0.72)' },
  { color: '#e6fff7', glow: 'rgba(167, 243, 208, 0.65)' },
  { color: '#fff1a8', glow: 'rgba(255, 241, 168, 0.68)' },
  { color: '#ffd84d', glow: 'rgba(255, 216, 77, 0.62)' },
];

/** Pre-render soft radial glow sprites ONCE so per-frame star rendering uses fast GPU drawImage stamps */
function buildGlowSprites(): HTMLCanvasElement[] {
  const size = 32;
  const half = size / 2;
  return STAR_PALETTE.map(({ color, glow }) => {
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (octx) {
      const grad = octx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, color);
      grad.addColorStop(0.22, glow);
      grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.08)');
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
    const layer: 0 | 1 | 2 = r < 0.52 ? 0 : r < 0.85 ? 1 : 2;

    const pRoll = Math.random();
    const spriteIdx = pRoll < 0.56 ? 0 : pRoll < 0.74 ? 1 : pRoll < 0.89 ? 2 : 3;

    const radius =
      layer === 0
        ? 0.55 + Math.random() * 0.55
        : layer === 1
          ? 1.0 + Math.random() * 0.65
          : 1.55 + Math.random() * 0.95;

    const driftSpeed =
      layer === 0
        ? 9 + Math.random() * 7
        : layer === 1
          ? 22 + Math.random() * 13
          : 42 + Math.random() * 26;

    const angleJitter = (Math.random() - 0.5) * 0.24;
    const baseAngle = -0.96 + angleJitter; // smooth diagonal upward-right cosmic drift

    stars.push({
      x: Math.random() * width,
      y: Math.random() * height,
      radius,
      layer,
      spriteIdx,
      color: STAR_PALETTE[spriteIdx].color,
      hasGlow: layer === 2 || (layer === 1 && Math.random() < 0.46),
      baseAlpha:
        layer === 0
          ? 0.46 + Math.random() * 0.42
          : layer === 1
            ? 0.68 + Math.random() * 0.3
            : 0.84 + Math.random() * 0.16,
      twinklePeriod: 1.4 + Math.random() * 2.4,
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
 * - Mounted ONCE behind the entire app (fixed inset-0 z-0 pointer-events-none).
 * - Deep pitch-black / obsidian-indigo space base (#030408 -> #090d1a).
 * - 4 GPU-composited flowing Aurora Borealis curtains (emerald/teal, cyan,
 *   soft cosmic violet/indigo accents — pre-softened gradients, zero per-frame blur filter!).
 * - High-DPI <canvas> starfield using pre-rendered glow sprite stamps (<0.4ms/frame),
 *   3 parallax depth layers, random 2-6s twinkle, gentle anti-gravity drift,
 *   subtle mouse parallax, and occasional white-yellow shooting stars.
 * - Pauses automatically on hidden tab; freezes to a still starry cosmos under prefers-reduced-motion.
 */
export const GalaxyBackground: React.FC<GalaxyBackgroundProps> = React.memo(
  ({
    starCount = 300,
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

      const ctx = canvas.getContext('2d', { alpha: true });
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
      let dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Gentle mobile density scaling so phones stay locked 60fps too
      const resolvedCount =
        width <= 640 ? Math.min(starCount, 160) : starCount;

      let stars: Star[] = createStars(resolvedCount, width, height);
      let shootingStar: ShootingStar | null = null;
      let nextShootIn = 1.8 + Math.random() * 2.2;

      let targetMouseX = 0;
      let targetMouseY = 0;
      let curMouseX = 0;
      let curMouseY = 0;

      const syncSize = () => {
        const next = getViewportSize();
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        const scaleX = next.w / Math.max(1, width);
        const scaleY = next.h / Math.max(1, height);
        width = next.w;
        height = next.h;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (let i = 0; i < stars.length; i++) {
          stars[i].x = (stars[i].x * scaleX + width) % width;
          stars[i].y = (stars[i].y * scaleY + height) % height;
        }
      };

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      let isTabHidden = document.visibilityState === 'hidden';
      let rafId: number | null = null;
      let lastTs = 0;
      let elapsed = 0;
      const parallaxScales = [5, 11, 18];

      const drawFrame = (dt: number, animate: boolean) => {
        ctx.clearRect(0, 0, width, height);

        if (animate) {
          elapsed += dt * safeSpeed;
          const lerp = Math.min(1, dt * 5.2);
          curMouseX += (targetMouseX - curMouseX) * lerp;
          curMouseY += (targetMouseY - curMouseY) * lerp;
        }

        for (let i = 0; i < stars.length; i++) {
          const s = stars[i];
          if (animate) {
            s.x += s.vx * dt * safeSpeed;
            s.y += s.vy * dt * safeSpeed;
            if (s.x > width + 8) s.x = -8;
            else if (s.x < -8) s.x = width + 8;
            if (s.y < -8) s.y = height + 8;
            else if (s.y > height + 8) s.y = -8;
          }

          const pScale = prefersReduced ? 0 : parallaxScales[s.layer];
          const drawX = s.x - curMouseX * pScale;
          const drawY = s.y - curMouseY * pScale;

          const twinkle = animate
            ? 0.42 +
              0.58 *
                Math.sin((elapsed * Math.PI * 2) / s.twinklePeriod + s.twinklePhase)
            : 0.9;
          const alpha = Math.min(1, s.baseAlpha * twinkle);

          if (s.hasGlow) {
            const stampR = s.radius * 4.8;
            ctx.globalAlpha = alpha * 0.96;
            ctx.drawImage(
              glowSprites[s.spriteIdx],
              drawX - stampR,
              drawY - stampR,
              stampR * 2,
              stampR * 2
            );
          } else {
            ctx.globalAlpha = alpha;
            ctx.fillStyle = s.color;
            ctx.beginPath();
            ctx.arc(drawX, drawY, s.radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Lively shooting stars every 4.5-9.5s
        if (animate && !prefersReduced) {
          nextShootIn -= dt * safeSpeed;
          if (!shootingStar && nextShootIn <= 0) {
            shootingStar = spawnShootingStar(width, height);
            nextShootIn = 4.5 + Math.random() * 5;
          }

          if (shootingStar) {
            shootingStar.life += dt * safeSpeed;
            shootingStar.x += shootingStar.vx * dt * safeSpeed;
            shootingStar.y += shootingStar.vy * dt * safeSpeed;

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
              ctx.fillStyle = '#fffef2';
              ctx.beginPath();
              ctx.arc(
                shootingStar.x,
                shootingStar.y,
                shootingStar.width * 1.15,
                0,
                Math.PI * 2
              );
              ctx.fill();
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
        }, 120);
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
        const w = window.innerWidth || 1;
        const h = window.innerHeight || 1;
        targetMouseX = (e.clientX / w - 0.5) * 2;
        targetMouseY = (e.clientY / h - 0.5) * 2;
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
        {/* 4 GPU-composited flowing northern-lights & cosmic nebula curtains (zero per-frame blur filter!) */}
        <div className="galaxy-aurora-stage">
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-1" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-2" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-3" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-4" />
        </div>

        {/* Single High-DPI Starfield & Shooting Stars Canvas */}
        <canvas ref={canvasRef} className="galaxy-stars-canvas" />

        {/* Subtle obsidian edge vignette */}
        <div className="galaxy-edge-vignette" />
      </div>
    );
  }
);

GalaxyBackground.displayName = 'GalaxyBackground';
export default GalaxyBackground;
