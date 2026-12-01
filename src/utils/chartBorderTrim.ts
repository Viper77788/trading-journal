export interface SafeTrimInsets {
  topPct: number;
  rightPct: number;
  bottomPct: number;
  leftPct: number;
  naturalWidth: number;
  naturalHeight: number;
  hasTrim: boolean;
}

const trimInsetsCache = new Map<string, SafeTrimInsets>();
const inflightMeasurements = new Map<string, Promise<SafeTrimInsets | null>>();

export function getCachedSafeTrimInsets(
  cacheKey: string
): SafeTrimInsets | null {
  return trimInsetsCache.get(cacheKey) || null;
}

/**
 * Non-destructive white-border measurement at display time with strict safety rules:
 * - Only removes a border row or column if it is almost 100% near-white across its WHOLE length
 *   (no sub-sampling — checks every single pixel along the entire row or column).
 * - Immediately stops if ANY pixel in the row/column looks like text, logo, axis line, or chart content.
 * - Maximum trim: 4% per side.
 * - Uses crossOrigin='anonymous'. If CORS blocks canvas read or anything looks unusual, returns 0% insets
 *   so the original image renders completely untouched. Never modifies or re-uploads stored files.
 */
export async function measureSafeWhiteBorderInsets(
  imageUrl: string,
  cacheKey: string
): Promise<SafeTrimInsets | null> {
  if (!imageUrl || typeof document === 'undefined') return null;

  const cached = trimInsetsCache.get(cacheKey);
  if (cached) return cached;

  const inflight = inflightMeasurements.get(cacheKey);
  if (inflight) return inflight;

  const promise = new Promise<SafeTrimInsets | null>((resolve) => {
    try {
      const probe = new Image();
      probe.crossOrigin = 'anonymous';
      probe.referrerPolicy = 'no-referrer';

      probe.onload = () => {
        const nw = probe.naturalWidth || probe.width || 0;
        const nh = probe.naturalHeight || probe.height || 0;
        const untouched: SafeTrimInsets = {
          topPct: 0,
          rightPct: 0,
          bottomPct: 0,
          leftPct: 0,
          naturalWidth: nw,
          naturalHeight: nh,
          hasTrim: false,
        };

        if (nw < 80 || nh < 80) {
          trimInsetsCache.set(cacheKey, untouched);
          resolve(untouched);
          return;
        }

        try {
          // Draw at full native resolution (cap at 1800px only for gigantic images to stay fast)
          const scale = Math.min(1, 1800 / Math.max(nw, nh));
          const w = Math.max(1, Math.round(nw * scale));
          const h = Math.max(1, Math.round(nh * scale));

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            trimInsetsCache.set(cacheKey, untouched);
            resolve(untouched);
            return;
          }

          ctx.drawImage(probe, 0, 0, w, h);
          const { data } = ctx.getImageData(0, 0, w, h);

          // Near-white: R,G,B >= 244 (pure white / near-white TradingView margin; excludes chart beige #F3E7D6 where B=214)
          // Content pixel: any non-transparent pixel with R, G, or B < 228 (immediately protects logo, text, axis ticks)
          const maxTop = Math.floor(h * 0.04);
          const maxBottom = Math.floor(h * 0.04);
          const maxLeft = Math.floor(w * 0.04);
          const maxRight = Math.floor(w * 0.04);

          const isRowSafeNearWhite = (y: number): boolean => {
            let nearWhiteCount = 0;
            const rowOffset = y * w * 4;
            for (let x = 0; x < w; x++) {
              const idx = rowOffset + x * 4;
              const a = data[idx + 3];
              if (a < 16) {
                nearWhiteCount += 1;
                continue;
              }
              const r = data[idx];
              const g = data[idx + 1];
              const b = data[idx + 2];
              if (r < 228 || g < 228 || b < 228) {
                // Any dark/colored pixel (text, logo, axis, beige canvas) immediately halts trim
                return false;
              }
              if (r >= 244 && g >= 244 && b >= 244) {
                nearWhiteCount += 1;
              }
            }
            return nearWhiteCount / w >= 0.996;
          };

          const isColSafeNearWhite = (x: number): boolean => {
            let nearWhiteCount = 0;
            for (let y = 0; y < h; y++) {
              const idx = (y * w + x) * 4;
              const a = data[idx + 3];
              if (a < 16) {
                nearWhiteCount += 1;
                continue;
              }
              const r = data[idx];
              const g = data[idx + 1];
              const b = data[idx + 2];
              if (r < 228 || g < 228 || b < 228) {
                return false;
              }
              if (r >= 244 && g >= 244 && b >= 244) {
                nearWhiteCount += 1;
              }
            }
            return nearWhiteCount / h >= 0.996;
          };

          let top = 0;
          while (top < maxTop && isRowSafeNearWhite(top)) {
            top += 1;
          }

          let bottom = 0;
          while (bottom < maxBottom && isRowSafeNearWhite(h - 1 - bottom)) {
            bottom += 1;
          }

          let left = 0;
          while (left < maxLeft && isColSafeNearWhite(left)) {
            left += 1;
          }

          let right = 0;
          while (right < maxRight && isColSafeNearWhite(w - 1 - right)) {
            right += 1;
          }

          const topPct = Math.min(4, Math.round((top / h) * 10000) / 100);
          const bottomPct = Math.min(4, Math.round((bottom / h) * 10000) / 100);
          const leftPct = Math.min(4, Math.round((left / w) * 10000) / 100);
          const rightPct = Math.min(4, Math.round((right / w) * 10000) / 100);

          const hasTrim =
            topPct > 0.1 ||
            bottomPct > 0.1 ||
            leftPct > 0.1 ||
            rightPct > 0.1;

          const result: SafeTrimInsets = {
            topPct,
            rightPct,
            bottomPct,
            leftPct,
            naturalWidth: nw,
            naturalHeight: nh,
            hasTrim,
          };

          trimInsetsCache.set(cacheKey, result);
          resolve(result);
        } catch {
          // CORS tainted canvas or read error — safely skip trim without breaking image
          trimInsetsCache.set(cacheKey, untouched);
          resolve(untouched);
        }
      };

      probe.onerror = () => {
        // Cross-origin load rejected — skip trim safely
        const fallback: SafeTrimInsets = {
          topPct: 0,
          rightPct: 0,
          bottomPct: 0,
          leftPct: 0,
          naturalWidth: 0,
          naturalHeight: 0,
          hasTrim: false,
        };
        trimInsetsCache.set(cacheKey, fallback);
        resolve(fallback);
      };

      probe.src = imageUrl;
    } catch {
      resolve(null);
    }
  }).finally(() => {
    inflightMeasurements.delete(cacheKey);
  });

  inflightMeasurements.set(cacheKey, promise);
  return promise;
}
