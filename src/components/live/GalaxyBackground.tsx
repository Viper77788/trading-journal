import React, { useEffect, useRef } from 'react';

export interface GalaxyBackgroundProps {
  /** Total star count for full-size / calendar canvas (auto-scaled gently for compact headers). Default: 250 */
  starCount?: number;
  /** Aurora curtain intensity from 0 to 1. Default: 0.95 */
  auroraIntensity?: number;
  /** Primary emerald/teal aurora color (CSS color string). Default: '#00ff9d' */
  auroraColor?: string;
  /** Global animation speed multiplier (1 = calm cinematic 15-25s loops). Default: 1 */
  speed?: number;
  /**
   * When false (default), renders full-screen fixed behind the viewport (fixed inset-0 z-index -1).
   * When true, renders contained inside a dark glass card, calendar, or modal header (absolute inset-0 z-0).
   */
  contained?: boolean;
  /** Visual density preset when used inside cards, calendars, or slim modal headers */
  variant?: 'calendar' | 'card' | 'header';
  className?: string;
}

interface Star {
  x: number;
  y: number;
  radius: number;
  layer: 0 | 1 | 2; // 0 = far/small, 1 = mid, 2 = near/large
  color: string;
  glowColor: string;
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
  { color: '#ffffff', glow: 'rgba(255, 255, 255, 0.55)' },
  { color: '#ffffff', glow: 'rgba(220, 252, 240, 0.50)' },
  { color: '#fff1a8', glow: 'rgba(255, 241, 168, 0.55)' },
  { color: '#ffd84d', glow: 'rgba(255, 216, 77, 0.50)' },
];

function createStars(count: number, width: number, height: number): Star[] {
  const stars: Star[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    const layer: 0 | 1 | 2 = r < 0.52 ? 0 : r < 0.85 ? 1 : 2;

    const palettePick =
      Math.random() < 0.66
        ? STAR_PALETTE[0]
        : Math.random() < 0.45
          ? STAR_PALETTE[1]
          : Math.random() < 0.65
            ? STAR_PALETTE[2]
            : STAR_PALETTE[3];

    const radius =
      layer === 0
        ? 0.5 + Math.random() * 0.55
        : layer === 1
          ? 0.95 + Math.random() * 0.65
          : 1.55 + Math.random() * 0.95;

    const driftSpeed =
      layer === 0
        ? 1.6 + Math.random() * 1.4
        : layer === 1
          ? 3.8 + Math.random() * 2.4
          : 7.2 + Math.random() * 3.8;

    stars.push({
      x: Math.random() * width,
      y: Math.random() * height,
      radius,
      layer,
      color: palettePick.color,
      glowColor: palettePick.glow,
      hasGlow: layer === 2 || (layer === 1 && Math.random() < 0.28),
      baseAlpha:
        layer === 0
          ? 0.35 + Math.random() * 0.42
          : layer === 1
            ? 0.55 + Math.random() * 0.38
            : 0.72 + Math.random() * 0.28,
      twinklePeriod: 2 + Math.random() * 4, // 2-6s
      twinklePhase: Math.random() * Math.PI * 2,
      // Gentle anti-gravity floating upward-right drift
      vx: driftSpeed * 0.45,
      vy: -driftSpeed * 0.85,
    });
  }
  return stars;
}

function spawnShootingStar(width: number, height: number): ShootingStar {
  const startX = width * (0.12 + Math.random() * 0.72);
  const startY = height * (0.04 + Math.random() * 0.42);
  // Diagonal angle downward-right or downward-left
  const goingRight = Math.random() < 0.7;
  const angle = goingRight
    ? (22 + Math.random() * 24) * (Math.PI / 180)
    : (134 + Math.random() * 24) * (Math.PI / 180);
  const speedPx = Math.max(260, Math.min(540, width * 0.55));
  return {
    x: startX,
    y: startY,
    vx: Math.cos(angle) * speedPx,
    vy: Math.sin(angle) * speedPx,
    length: Math.max(55, Math.min(130, width * 0.16)),
    life: 0,
    maxLife: 0.75 + Math.random() * 0.45,
    width: 1.3 + Math.random() * 0.8,
  };
}

/**
 * Reusable Animated Galaxy & Northern Lights Background
 * - Pure black space base (#02040a -> #050810), no external images, no purple/pink.
 * - 4 blurred emerald/teal/cyan aurora curtains (mix-blend-mode: screen, 15-25s loops).
 * - High-DPI <canvas> starfield (3 depth layers, white + warm yellow stars, soft glow,
 *   2-6s random twinkle, anti-gravity parallax, subtle mouse parallax, occasional shooting stars).
 * - Pauses when tab is hidden or offscreen; freezes cleanly under prefers-reduced-motion.
 */
export const GalaxyBackground: React.FC<GalaxyBackgroundProps> = React.memo(
  ({
    starCount = 250,
    auroraIntensity = 0.95,
    auroraColor = '#00ff9d',
    speed = 1,
    contained = false,
    variant = 'calendar',
    className = '',
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const clampedIntensity = Math.max(0, Math.min(1, auroraIntensity));
    const safeSpeed = Math.max(0.1, Math.min(3, speed));

    useEffect(() => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;

      const ctx = canvas.getContext('2d', { alpha: true });
      if (!ctx) return;

      const reducedMotionQuery =
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-reduced-motion: reduce)')
          : null;
      let prefersReduced = Boolean(reducedMotionQuery?.matches);

      let width = Math.max(1, container.clientWidth);
      let height = Math.max(1, container.clientHeight);
      let dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Scale star count gracefully for compact containers while keeping full 250 on calendars/fullscreen
      const computeTargetStars = (w: number, h: number) => {
        if (!contained || variant === 'calendar') return starCount;
        const areaRatio = Math.sqrt((w * h) / (760 * 580));
        const minStars = variant === 'header' ? 38 : 65;
        return Math.max(
          minStars,
          Math.min(starCount, Math.round(starCount * Math.max(0.32, areaRatio)))
        );
      };

      let stars: Star[] = createStars(computeTargetStars(width, height), width, height);
      let shootingStar: ShootingStar | null = null;
      // First shooting star after 4-10s, then every 8-15s
      let nextShootIn = 4 + Math.random() * 6;

      // Subtle mouse parallax (5-10px opposite cursor)
      let targetMouseX = 0;
      let targetMouseY = 0;
      let curMouseX = 0;
      let curMouseY = 0;

      const resizeCanvas = () => {
        const nextW = Math.max(1, container.clientWidth);
        const nextH = Math.max(1, container.clientHeight);
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (nextW === width && nextH === height && canvas.width === Math.round(nextW * dpr)) {
          return;
        }
        const scaleX = nextW / Math.max(1, width);
        const scaleY = nextH / Math.max(1, height);
        width = nextW;
        height = nextH;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const targetCount = computeTargetStars(width, height);
        if (Math.abs(stars.length - targetCount) > 25) {
          stars = createStars(targetCount, width, height);
        } else {
          for (const s of stars) {
            s.x = (s.x * scaleX + width) % width;
            s.y = (s.y * scaleY + height) % height;
          }
        }
      };

      // Initial size sync
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      let isVisible = true;
      let isTabHidden = document.visibilityState === 'hidden';
      let rafId: number | null = null;
      let lastTs = 0;
      let elapsed = 0;

      const drawFrame = (dt: number, animate: boolean) => {
        ctx.clearRect(0, 0, width, height);

        if (animate) {
          elapsed += dt * safeSpeed;
          // Smoothly ease mouse parallax
          const lerp = Math.min(1, dt * 4.5);
          curMouseX += (targetMouseX - curMouseX) * lerp;
          curMouseY += (targetMouseY - curMouseY) * lerp;
        }

        // Parallax amplitudes per depth layer (far 3px, mid 6px, near 9.5px)
        const parallaxScales = [3, 6, 9.5];

        for (let i = 0; i < stars.length; i++) {
          const s = stars[i];
          if (animate) {
            s.x += s.vx * dt * safeSpeed;
            s.y += s.vy * dt * safeSpeed;
            if (s.x > width + 4) s.x = -4;
            else if (s.x < -4) s.x = width + 4;
            if (s.y < -4) s.y = height + 4;
            else if (s.y > height + 4) s.y = -4;
          }

          const pScale = prefersReduced ? 0 : parallaxScales[s.layer];
          const drawX = s.x - curMouseX * pScale;
          const drawY = s.y - curMouseY * pScale;

          const twinkle = animate
            ? 0.55 + 0.45 * Math.sin((elapsed * Math.PI * 2) / s.twinklePeriod + s.twinklePhase)
            : 0.85;
          const alpha = Math.min(1, s.baseAlpha * twinkle);

          // Soft halo glow on brighter stars
          if (s.hasGlow) {
            const glowR = s.radius * 4.2;
            const grad = ctx.createRadialGradient(
              drawX,
              drawY,
              0,
              drawX,
              drawY,
              glowR
            );
            grad.addColorStop(0, s.glowColor);
            grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.12)');
            grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.globalAlpha = alpha * 0.85;
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(drawX, drawY, glowR, 0, Math.PI * 2);
            ctx.fill();
          }

          // Crisp star core
          ctx.globalAlpha = alpha;
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(drawX, drawY, s.radius, 0, Math.PI * 2);
          ctx.fill();
        }

        // Occasional shooting star (white-yellow streak with fading tail every 8-15s)
        if (animate && !prefersReduced && height >= 48) {
          nextShootIn -= dt * safeSpeed;
          if (!shootingStar && nextShootIn <= 0) {
            shootingStar = spawnShootingStar(width, height);
            nextShootIn = 8 + Math.random() * 7; // 8-15 seconds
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

              // Bright shooting star tip
              ctx.globalAlpha = fade;
              ctx.fillStyle = '#fffef2';
              ctx.beginPath();
              ctx.arc(shootingStar.x, shootingStar.y, shootingStar.width * 1.15, 0, Math.PI * 2);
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
        if (isTabHidden || !isVisible || prefersReduced) {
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
        if (isTabHidden || !isVisible || rafId !== null) return;
        lastTs = 0;
        rafId = window.requestAnimationFrame(tick);
      };

      // Draw immediate first frame so there's zero blank flash
      drawFrame(0, false);
      startLoop();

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
        targetMouseX = (e.clientX / w - 0.5) * 2; // -1..1
        targetMouseY = (e.clientY / h - 0.5) * 2;
      };

      const ro =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              resizeCanvas();
              if (prefersReduced) drawFrame(0, false);
            })
          : null;
      ro?.observe(container);

      const io =
        typeof IntersectionObserver !== 'undefined'
          ? new IntersectionObserver(
              (entries) => {
                isVisible = entries.some((entry) => entry.isIntersecting);
                if (isVisible) startLoop();
                else stopLoop();
              },
              { threshold: 0.01 }
            )
          : null;
      io?.observe(container);

      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      reducedMotionQuery?.addEventListener?.('change', onReducedChange);

      return () => {
        stopLoop();
        ro?.disconnect();
        io?.disconnect();
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pointermove', onPointerMove);
        reducedMotionQuery?.removeEventListener?.('change', onReducedChange);
      };
    }, [starCount, safeSpeed, contained, variant]);

    const cssVars = {
      '--gb-aurora-intensity': String(clampedIntensity),
      '--gb-aurora-color': auroraColor,
      '--gb-speed': String(safeSpeed),
    } as React.CSSProperties;

    return (
      <div
        ref={containerRef}
        aria-hidden="true"
        data-testid="live-galaxy-bg"
        data-galaxy-variant={variant}
        style={cssVars}
        className={`galaxy-bg-root ${
          contained ? 'galaxy-bg-contained' : 'galaxy-bg-fullscreen'
        } galaxy-bg-variant-${variant} ${className}`}
      >
        {/* 4 Blurred Flowing Northern Lights Aurora Curtains (emerald #00ff9d, teal #14b8a6, cyan #22d3ee) */}
        <div className="galaxy-aurora-stage">
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-1" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-2" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-3" />
          <div className="galaxy-aurora-curtain galaxy-aurora-curtain-4" />
        </div>

        {/* High-DPI Starfield & Shooting Stars Canvas */}
        <canvas ref={canvasRef} className="galaxy-stars-canvas" />

        {/* Deep pure-black edge vignette so borders stay dark & cinema-grade */}
        <div className="galaxy-edge-vignette" />
      </div>
    );
  }
);

GalaxyBackground.displayName = 'GalaxyBackground';
export default GalaxyBackground;
