export interface CompressedChartImageResult {
  blob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
  contentHash: string;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const MAX_RAW_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_LONG_SIDE_PX = 1600;
const TARGET_MAX_BYTES = 300 * 1024; // 300 KB

export interface AutoTrimCropBox {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  trimmed: boolean;
}

/**
 * Detects near-white outer borders (common on TradingView snapshots) and returns a safe crop box.
 * - Maximum trim: 6% per side.
 * - Skips trimming if the image is too small, if the canvas cannot be read (CORS), or if the crop looks unusual.
 */
export function detectNearWhiteBorderCrop(
  source: ImageBitmap | HTMLImageElement,
  srcW: number,
  srcH: number
): AutoTrimCropBox {
  const defaultBox: AutoTrimCropBox = {
    sx: 0,
    sy: 0,
    sw: srcW,
    sh: srcH,
    trimmed: false,
  };

  if (srcW < 80 || srcH < 80 || typeof document === 'undefined') {
    return defaultBox;
  }

  try {
    const sampleScale = Math.min(1, 480 / Math.max(srcW, srcH));
    const sw = Math.max(40, Math.round(srcW * sampleScale));
    const sh = Math.max(40, Math.round(srcH * sampleScale));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return defaultBox;

    ctx.drawImage(source, 0, 0, sw, sh);
    const imgData = ctx.getImageData(0, 0, sw, sh);
    const data = imgData.data;

    // A pixel is considered near-white border if R, G, B >= 242 (or transparent)
    const isNearWhitePixel = (x: number, y: number): boolean => {
      const idx = (y * sw + x) * 4;
      const a = data[idx + 3];
      if (a < 16) return true;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      return r >= 242 && g >= 242 && b >= 242;
    };

    const maxTop = Math.floor(sh * 0.06);
    const maxBottom = Math.floor(sh * 0.06);
    const maxLeft = Math.floor(sw * 0.06);
    const maxRight = Math.floor(sw * 0.06);

    const rowIsNearWhite = (y: number): boolean => {
      let whiteCount = 0;
      const step = Math.max(1, Math.floor(sw / 80));
      let total = 0;
      for (let x = 0; x < sw; x += step) {
        total += 1;
        if (isNearWhitePixel(x, y)) whiteCount += 1;
      }
      return total > 0 && whiteCount / total >= 0.96;
    };

    const colIsNearWhite = (x: number): boolean => {
      let whiteCount = 0;
      const step = Math.max(1, Math.floor(sh / 80));
      let total = 0;
      for (let y = 0; y < sh; y += step) {
        total += 1;
        if (isNearWhitePixel(x, y)) whiteCount += 1;
      }
      return total > 0 && whiteCount / total >= 0.96;
    };

    let top = 0;
    while (top < maxTop && rowIsNearWhite(top)) {
      top += 1;
    }

    let bottom = 0;
    while (bottom < maxBottom && rowIsNearWhite(sh - 1 - bottom)) {
      bottom += 1;
    }

    let left = 0;
    while (left < maxLeft && colIsNearWhite(left)) {
      left += 1;
    }

    let right = 0;
    while (right < maxRight && colIsNearWhite(sw - 1 - right)) {
      right += 1;
    }

    if (top === 0 && bottom === 0 && left === 0 && right === 0) {
      return defaultBox;
    }

    const sx = Math.min(
      Math.floor(srcW * 0.06),
      Math.max(0, Math.round(left / sampleScale))
    );
    const sy = Math.min(
      Math.floor(srcH * 0.06),
      Math.max(0, Math.round(top / sampleScale))
    );
    const rightPx = Math.min(
      Math.floor(srcW * 0.06),
      Math.max(0, Math.round(right / sampleScale))
    );
    const bottomPx = Math.min(
      Math.floor(srcH * 0.06),
      Math.max(0, Math.round(bottom / sampleScale))
    );

    const croppedW = srcW - sx - rightPx;
    const croppedH = srcH - sy - bottomPx;

    // Sanity check: skip trim if result looks unusual
    if (croppedW < srcW * 0.86 || croppedH < srcH * 0.86) {
      return defaultBox;
    }

    return {
      sx,
      sy,
      sw: croppedW,
      sh: croppedH,
      trimmed: sx > 0 || sy > 0 || rightPx > 0 || bottomPx > 0,
    };
  } catch {
    return defaultBox;
  }
}

async function computeFileHash(file: Blob): Promise<string> {
  try {
    const buffer = await file.arrayBuffer();
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      const bytes = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < Math.min(16, bytes.length); i++) {
        hex += bytes[i].toString(16).padStart(2, '0');
      }
      return `${hex}-${file.size}`;
    }
  } catch {
    // Fallback below
  }
  return `size-${file.size}-${file.type}`;
}

async function renderToWebpBlob(
  source: ImageBitmap | HTMLImageElement,
  crop: AutoTrimCropBox,
  targetW: number,
  targetH: number,
  quality: number
): Promise<Blob> {
  if (
    typeof OffscreenCanvas !== 'undefined' &&
    typeof OffscreenCanvas.prototype.convertToBlob === 'function'
  ) {
    const offscreen = new OffscreenCanvas(targetW, targetH);
    const ctx = offscreen.getContext('2d');
    if (ctx) {
      ctx.drawImage(
        source,
        crop.sx,
        crop.sy,
        crop.sw,
        crop.sh,
        0,
        0,
        targetW,
        targetH
      );
      return await offscreen.convertToBlob({
        type: 'image/webp',
        quality,
      });
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image canvas.');
  }
  ctx.drawImage(
    source,
    crop.sx,
    crop.sy,
    crop.sw,
    crop.sh,
    0,
    0,
    targetW,
    targetH
  );

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Could not encode image to WEBP.'));
      },
      'image/webp',
      quality
    );
  });
}

async function decodeImageSource(
  file: Blob
): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export async function validateAndCompressChartImage(
  file: File | Blob,
  onProgress?: (pct: number) => void
): Promise<CompressedChartImageResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error("You're offline. Reconnect to upload.");
  }

  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new Error('Please use a PNG, JPG, or WEBP image.');
  }

  if (file.size > MAX_RAW_BYTES) {
    throw new Error('Image is over 10MB. Please choose an image under 10MB.');
  }

  onProgress?.(15);
  const contentHash = await computeFileHash(file);
  onProgress?.(30);

  const decoded = await decodeImageSource(file);
  try {
    const rawW = Math.max(1, decoded.width);
    const rawH = Math.max(1, decoded.height);
    const crop = detectNearWhiteBorderCrop(decoded.source, rawW, rawH);
    const srcW = Math.max(1, crop.sw);
    const srcH = Math.max(1, crop.sh);
    const longSide = Math.max(srcW, srcH);
    const scale =
      longSide > MAX_LONG_SIDE_PX ? MAX_LONG_SIDE_PX / longSide : 1;

    let targetW = Math.max(1, Math.round(srcW * scale));
    let targetH = Math.max(1, Math.round(srcH * scale));

    onProgress?.(55);
    let blob = await renderToWebpBlob(
      decoded.source,
      crop,
      targetW,
      targetH,
      0.8
    );

    // If over 300KB target, step down quality / dimensions slightly to stay under 300KB
    if (blob.size > TARGET_MAX_BYTES) {
      onProgress?.(70);
      blob = await renderToWebpBlob(
        decoded.source,
        crop,
        targetW,
        targetH,
        0.66
      );
    }
    if (blob.size > TARGET_MAX_BYTES && Math.max(targetW, targetH) > 1280) {
      const secondScale = 1280 / Math.max(targetW, targetH);
      targetW = Math.max(1, Math.round(targetW * secondScale));
      targetH = Math.max(1, Math.round(targetH * secondScale));
      blob = await renderToWebpBlob(
        decoded.source,
        crop,
        targetW,
        targetH,
        0.62
      );
    }

    onProgress?.(85);
    return {
      blob,
      width: targetW,
      height: targetH,
      sizeBytes: blob.size,
      contentHash,
    };
  } finally {
    decoded.cleanup();
  }
}
