import React, { useState, useEffect } from 'react';
import {
  Link2,
  Image as ImageIcon,
  Copy,
  Check,
  AlertCircle,
  RefreshCw,
  Eye,
} from 'lucide-react';
import { TradeChartAttachment, MistakeTag } from '../types/trade';
import { parseTradingViewSnapshotLink } from '../utils/tradingView';
import {
  getCachedSignedUrl,
  getOrRefreshSignedChartUrl,
} from '../utils/chartStorage';
import { isMinorMistake } from '../utils/calculations';
import { detectNearWhiteBorderCrop } from '../utils/chartCompression';

const displayTrimCache = new Map<
  string,
  { url: string | null; w: number; h: number }
>();

/**
 * Safely attempts to trim near-white outer borders (up to 6% per side) from an existing image URL
 * ONLY if the image can be loaded and read safely on a canvas (no CORS error).
 * If CORS blocks canvas read or no near-white border exists, returns null without failing.
 */
async function tryTrimNearWhiteBordersAtDisplayTime(
  imageUrl: string,
  cacheKey: string
): Promise<{ url: string | null; w: number; h: number }> {
  const cached = displayTrimCache.get(cacheKey);
  if (cached) return cached;

  return new Promise((resolve) => {
    try {
      const probe = new Image();
      probe.crossOrigin = 'anonymous';
      probe.referrerPolicy = 'no-referrer';
      probe.onload = () => {
        try {
          const nw = probe.naturalWidth || probe.width || 0;
          const nh = probe.naturalHeight || probe.height || 0;
          if (nw < 80 || nh < 80) {
            const res = { url: null, w: nw, h: nh };
            displayTrimCache.set(cacheKey, res);
            resolve(res);
            return;
          }
          const crop = detectNearWhiteBorderCrop(probe, nw, nh);
          if (!crop.trimmed) {
            const res = { url: null, w: nw, h: nh };
            displayTrimCache.set(cacheKey, res);
            resolve(res);
            return;
          }
          const canvas = document.createElement('canvas');
          canvas.width = crop.sw;
          canvas.height = crop.sh;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            const res = { url: null, w: nw, h: nh };
            displayTrimCache.set(cacheKey, res);
            resolve(res);
            return;
          }
          ctx.drawImage(
            probe,
            crop.sx,
            crop.sy,
            crop.sw,
            crop.sh,
            0,
            0,
            crop.sw,
            crop.sh
          );
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                const res = { url: null, w: nw, h: nh };
                displayTrimCache.set(cacheKey, res);
                resolve(res);
                return;
              }
              const trimmedUrl = URL.createObjectURL(blob);
              const res = { url: trimmedUrl, w: crop.sw, h: crop.sh };
              displayTrimCache.set(cacheKey, res);
              resolve(res);
            },
            'image/webp',
            0.9
          );
        } catch {
          const res = {
            url: null,
            w: probe.naturalWidth || 0,
            h: probe.naturalHeight || 0,
          };
          displayTrimCache.set(cacheKey, res);
          resolve(res);
        }
      };
      probe.onerror = () => {
        const res = { url: null, w: 0, h: 0 };
        displayTrimCache.set(cacheKey, res);
        resolve(res);
      };
      probe.src = imageUrl;
    } catch {
      resolve({ url: null, w: 0, h: 0 });
    }
  });
}

interface ChartImageSurfaceProps {
  chart: TradeChartAttachment;
  variant: 'thumb' | 'viewer';
  alt?: string;
  imgClassName?: string;
  draggable?: boolean;
  onImageDimensions?: (dims: { naturalWidth: number; naturalHeight: number }) => void;
}

export const ChartImageSurface: React.FC<ChartImageSurfaceProps> = React.memo(
  ({
    chart,
    variant,
    alt = 'Trade chart',
    imgClassName = 'w-full h-full object-cover',
    draggable = false,
    onImageDimensions,
  }) => {
    const [candidateIdx, setCandidateIdx] = useState(0);
    const [hasFailed, setHasFailed] = useState(false);
    const [isLoaded, setIsLoaded] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);
    const [copiedLink, setCopiedLink] = useState(false);
    const [uploadUrl, setUploadUrl] = useState<string | null>(() =>
      chart.type === 'upload' ? getCachedSignedUrl(chart.imagePath) : null
    );
    const [retriedSignedUrl, setRetriedSignedUrl] = useState(false);
    const [trimmedOverrideUrl, setTrimmedOverrideUrl] = useState<string | null>(
      null
    );

    useEffect(() => {
      setCandidateIdx(0);
      setHasFailed(false);
      setIsLoaded(false);
      setRetriedSignedUrl(false);
      setTrimmedOverrideUrl(null);

      if (chart.type === 'upload' && chart.imagePath) {
        if (retryNonce === 0) {
          const cached = getCachedSignedUrl(chart.imagePath);
          if (cached) {
            setUploadUrl(cached);
            return;
          }
        }
        let cancelled = false;
        void getOrRefreshSignedChartUrl(
          chart.imagePath,
          retryNonce > 0
        ).then((url) => {
          if (!cancelled) {
            if (url) setUploadUrl(url);
            else setHasFailed(true);
          }
        });
        return () => {
          cancelled = true;
        };
      } else {
        setUploadUrl(null);
      }
    }, [chart.type, chart.imagePath, chart.tvLink, variant, retryNonce]);

    const handleRetry = (e: React.MouseEvent) => {
      e.stopPropagation();
      setCandidateIdx(0);
      setHasFailed(false);
      setIsLoaded(false);
      setRetriedSignedUrl(false);
      setRetryNonce((n) => n + 1);
    };

    const handleCopyOriginal = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!chart.tvLink) return;
      try {
        void navigator.clipboard.writeText(chart.tvLink);
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      } catch {
        // Ignore clipboard errors
      }
    };

    if (chart.type === 'tv') {
      const parsed = parseTradingViewSnapshotLink(chart.tvLink || '');
      const candidates = parsed
        ? variant === 'viewer'
          ? parsed.viewerCandidates
          : parsed.thumbCandidates
        : [];

      if (!parsed || candidates.length === 0 || hasFailed) {
        return (
          <div
            data-testid="chart-image-error-placeholder"
            className="w-full h-full p-3 bg-[#FFFBF2] flex flex-col items-center justify-center text-center gap-2"
          >
            <AlertCircle className="w-5 h-5 text-[#9B2C20] shrink-0" />
            <p className="text-[14px] font-bold text-[#5C3D2E] m-0 leading-snug">
              Chart image could not load.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                data-testid="chart-image-retry-btn"
                onClick={handleRetry}
                className="px-2.5 py-1 rounded-lg bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
              {chart.tvLink && (
                <button
                  type="button"
                  onClick={handleCopyOriginal}
                  className="px-2.5 py-1 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#2F6B3A]" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy link</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        );
      }

      const activeUrl =
        candidates[Math.min(candidateIdx, candidates.length - 1)];
      const displayTvUrl = trimmedOverrideUrl || activeUrl;

      return (
        <div className="relative w-full h-full flex items-center justify-center bg-[#FFFBF2]">
          {!isLoaded && (
            <div
              data-testid="chart-image-skeleton"
              className="absolute inset-0 bg-[#F0DED4]/55 animate-pulse flex items-center justify-center text-[13px] font-bold text-[#8B5E3C]"
            >
              Loading chart...
            </div>
          )}
          <img
            key={`${displayTvUrl}-${retryNonce}`}
            ref={(el) => {
              if (el && el.complete && el.naturalWidth > 0 && !isLoaded) {
                setIsLoaded(true);
                onImageDimensions?.({
                  naturalWidth: el.naturalWidth,
                  naturalHeight: el.naturalHeight,
                });
              }
            }}
            src={displayTvUrl}
            alt={alt}
            referrerPolicy="no-referrer"
            loading={variant === 'thumb' ? 'lazy' : 'eager'}
            decoding="async"
            draggable={draggable}
            onLoad={(e) => {
              const el = e.currentTarget;
              setIsLoaded(true);
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                onImageDimensions?.({
                  naturalWidth: el.naturalWidth,
                  naturalHeight: el.naturalHeight,
                });
              }
              if (variant === 'viewer' && !trimmedOverrideUrl) {
                void tryTrimNearWhiteBordersAtDisplayTime(
                  activeUrl,
                  `tv:${activeUrl}`
                ).then((res) => {
                  if (res.url) {
                    setTrimmedOverrideUrl(res.url);
                    if (res.w > 0 && res.h > 0) {
                      onImageDimensions?.({
                        naturalWidth: res.w,
                        naturalHeight: res.h,
                      });
                    }
                  }
                });
              }
            }}
            onError={() => {
              if (trimmedOverrideUrl) {
                setTrimmedOverrideUrl(null);
              } else if (candidateIdx + 1 < candidates.length) {
                setCandidateIdx((prev) => prev + 1);
              } else {
                setHasFailed(true);
              }
            }}
            className={imgClassName}
          />
        </div>
      );
    }

    // Uploaded image via Supabase Storage signed URL
    if (hasFailed) {
      return (
        <div
          data-testid="chart-image-error-placeholder"
          className="w-full h-full p-3 bg-[#FFFBF2] flex flex-col items-center justify-center text-center gap-2"
        >
          <AlertCircle className="w-5 h-5 text-[#9B2C20] shrink-0" />
          <p className="text-[14px] font-bold text-[#5C3D2E] m-0 leading-snug">
            Screenshot unavailable.
          </p>
          <button
            type="button"
            data-testid="chart-image-retry-btn"
            onClick={handleRetry}
            className="px-2.5 py-1 rounded-lg bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      );
    }

    if (!uploadUrl) {
      return (
        <div
          data-testid="chart-image-skeleton"
          className="w-full h-full bg-[#F0DED4]/55 animate-pulse flex items-center justify-center text-[13px] font-bold text-[#8B5E3C]"
        >
          Loading chart...
        </div>
      );
    }

    const displayUploadUrl = trimmedOverrideUrl || uploadUrl;

    return (
      <div className="relative w-full h-full flex items-center justify-center bg-[#FFFBF2]">
        {!isLoaded && (
          <div
            data-testid="chart-image-skeleton"
            className="absolute inset-0 bg-[#F0DED4]/55 animate-pulse flex items-center justify-center text-[13px] font-bold text-[#8B5E3C]"
          >
            Loading chart...
          </div>
        )}
        <img
          key={`${displayUploadUrl}-${retryNonce}`}
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0 && !isLoaded) {
              setIsLoaded(true);
              onImageDimensions?.({
                naturalWidth: el.naturalWidth,
                naturalHeight: el.naturalHeight,
              });
            }
          }}
          src={displayUploadUrl}
          alt={alt}
          loading={variant === 'thumb' ? 'lazy' : 'eager'}
          decoding="async"
          draggable={draggable}
          onLoad={(e) => {
            const el = e.currentTarget;
            setIsLoaded(true);
            if (el.naturalWidth > 0 && el.naturalHeight > 0) {
              onImageDimensions?.({
                naturalWidth: el.naturalWidth,
                naturalHeight: el.naturalHeight,
              });
            }
            if (
              variant === 'viewer' &&
              !trimmedOverrideUrl &&
              chart.imagePath
            ) {
              void tryTrimNearWhiteBordersAtDisplayTime(
                uploadUrl,
                `upload:${chart.imagePath}`
              ).then((res) => {
                if (res.url) {
                  setTrimmedOverrideUrl(res.url);
                  if (res.w > 0 && res.h > 0) {
                    onImageDimensions?.({
                      naturalWidth: res.w,
                      naturalHeight: res.h,
                    });
                  }
                }
              });
            }
          }}
          onError={() => {
            if (trimmedOverrideUrl) {
              setTrimmedOverrideUrl(null);
            } else if (!retriedSignedUrl && chart.imagePath) {
              setRetriedSignedUrl(true);
              void getOrRefreshSignedChartUrl(chart.imagePath, true).then(
                (fresh) => {
                  if (fresh) setUploadUrl(fresh);
                  else setHasFailed(true);
                }
              );
            } else {
              setHasFailed(true);
            }
          }}
          className={imgClassName}
        />
      </div>
    );
  }
);

ChartImageSurface.displayName = 'ChartImageSurface';

interface ChartThumbnailCardProps {
  chart: TradeChartAttachment;
  onClick: () => void;
  compact?: boolean;
  testId?: string;
}

export const ChartThumbnailCard: React.FC<ChartThumbnailCardProps> = React.memo(
  ({ chart, onClick, compact = false, testId }) => {
    const slotTitle = chart.slot === 'entry' ? 'Entry' : 'Result';
    const trimmedLabel = chart.label?.trim() || '';
    const displayLabel = trimmedLabel
      ? `${slotTitle} • ${trimmedLabel}`
      : `${slotTitle} chart`;

    return (
      <div
        role="button"
        tabIndex={0}
        data-testid={testId || `chart-thumb-${chart.slot}`}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick();
          }
        }}
        title={`View ${displayLabel}`}
        className={`group relative rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] overflow-hidden flex flex-col text-left cursor-pointer p-0 transition-transform ${
          compact ? 'w-[128px] sm:w-[144px]' : 'w-full'
        }`}
      >
        {/* Fixed 16:9 aspect-ratio thumbnail box on a cream background with object-fit: contain so charts are never cropped (§2) */}
        <div className="relative w-full aspect-video bg-[#FFFBF2] overflow-hidden flex items-center justify-center">
          <ChartImageSurface
            chart={chart}
            variant="thumb"
            alt={displayLabel}
            imgClassName="w-full h-full object-contain bg-[#FFFBF2]"
          />

          {/* Tiny Corner Type Icon (Link icon for TradingView, Image icon for upload — §4) */}
          <span
            title={
              chart.type === 'tv'
                ? 'TradingView snapshot'
                : 'Uploaded screenshot'
            }
            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-lg bg-[#FFFDF7]/95 border border-[#8B5E3C] flex items-center justify-center text-[#5C3D2E] shadow-xs"
          >
            {chart.type === 'tv' ? (
              <Link2 className="w-3.5 h-3.5 text-[#8B5E3C]" />
            ) : (
              <ImageIcon className="w-3.5 h-3.5 text-[#2F6B3A]" />
            )}
          </span>
        </div>

        {/* Bottom Label Strip: Entry / Result tag + label under the image on one line with ellipsis and full label as tooltip (§3) */}
        <div
          title={displayLabel}
          className="w-full px-2 py-1 bg-[#FFFDF7] border-t border-[#8B5E3C]/50 flex items-center justify-between gap-1.5"
        >
          <span
            className={`px-1.5 py-0.5 rounded-md border border-[#8B5E3C] text-[11px] font-extrabold shrink-0 ${
              chart.slot === 'entry'
                ? 'bg-[#DCEEF2] text-[#5C3D2E]'
                : 'bg-[#F2D29B] text-[#5C3D2E]'
            }`}
          >
            {slotTitle}
          </span>
          <span
            title={trimmedLabel || `${slotTitle} chart`}
            className="text-[12px] sm:text-[13px] font-extrabold text-[#5C3D2E] truncate flex-1 text-right"
          >
            {trimmedLabel || `${slotTitle} chart`}
          </span>
        </div>
      </div>
    );
  }
);

ChartThumbnailCard.displayName = 'ChartThumbnailCard';

function formatWholeDollarThumb(val: number): string {
  const rounded = Math.round(val);
  if (rounded > 0) return `+$${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  return '$0';
}

export interface WeekChartThumbnailProps {
  chart: TradeChartAttachment;
  pair: string;
  tradeNumber?: number;
  outcome: number;
  mistakeTags?: MistakeTag[];
  onClick: () => void;
  testId?: string;
}

/**
 * Large 16:10 thumbnail for the WEEK page (DAY REVIEW, MISTAKES, Contact Sheet):
 * - 16:10 ratio, object-fit: cover, brown border (#8B5E3C), rounded corners
 * - Hover/focus gentle scale (transform only) + "View" hint pill
 * - Bottom label bar (never overlaps image, text >= 16px): "ENTRY" or "RESULT", pair, win/loss result,
 *   and mistake tags shown only as small colored dots / short chip.
 */
export const WeekChartThumbnail: React.FC<WeekChartThumbnailProps> = React.memo(
  ({
    chart,
    pair,
    tradeNumber,
    outcome,
    mistakeTags = [],
    onClick,
    testId,
  }) => {
    const slotUpper = chart.slot === 'entry' ? 'ENTRY' : 'RESULT';
    const isWin = outcome >= 0;
    const cleanTags = mistakeTags.filter((t) => Boolean(t) && t !== 'None');

    return (
      <div
        role="button"
        tabIndex={0}
        data-testid={testId || `week-thumb-${chart.slot}`}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick();
          }
        }}
        title={
          chart.label
            ? `${slotUpper} • ${pair} (${formatWholeDollarThumb(outcome)}) — ${chart.label}`
            : `${slotUpper} • ${pair} (${formatWholeDollarThumb(outcome)})`
        }
        className="week-thumb-card group relative w-full rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] overflow-hidden flex flex-col text-left cursor-pointer p-0 outline-none"
      >
        {/* 16:10 Image Box with object-fit: cover and hover "View" hint */}
        <div className="relative w-full aspect-[16/10] bg-[#FFFBF2] overflow-hidden flex items-center justify-center">
          <ChartImageSurface
            chart={chart}
            variant="thumb"
            alt={`${pair} ${slotUpper} chart`}
            imgClassName="w-full h-full object-cover bg-[#FFFBF2]"
          />

          {/* Hover / Focus "View" hint pill (transform/opacity only, no blur) */}
          <span
            data-testid="week-thumb-view-hint"
            className="week-thumb-view-pill pointer-events-none absolute top-2 right-2 px-2.5 py-0.5 rounded-lg bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1"
          >
            <Eye className="w-3.5 h-3.5 text-[#8B5E3C]" />
            <span>View</span>
          </span>
        </div>

        {/* Bottom Label Bar (text >= 16px, never overlaps image content) */}
        <div className="w-full px-2.5 py-1.5 bg-[#FFFDF7] border-t-2 border-[#8B5E3C] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`px-2 py-0.5 rounded-md border border-[#8B5E3C] font-heading text-[14px] font-bold uppercase shrink-0 ${
                chart.slot === 'entry'
                  ? 'bg-[#DCEEF2] text-[#5C3D2E]'
                  : 'bg-[#F2D29B] text-[#5C3D2E]'
              }`}
            >
              {slotUpper}
            </span>

            <span className="text-[16px] font-extrabold text-[#5C3D2E] truncate">
              {tradeNumber ? `#${tradeNumber} ` : ''}
              {pair}
            </span>

            {/* Mistake tags shown only as small colored dots */}
            {cleanTags.length > 0 && (
              <span
                title={cleanTags.join(', ')}
                data-testid="week-thumb-mistake-dots"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#FFFBF2] border border-[#8B5E3C]/65 shrink-0"
              >
                {cleanTags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className={`w-2.5 h-2.5 rounded-full border border-[#8B5E3C] ${
                      isMinorMistake(tag) ? 'bg-[#F7E2A0]' : 'bg-[#F5B8B0]'
                    }`}
                  />
                ))}
                {cleanTags.length > 3 && (
                  <span className="text-[12px] font-extrabold text-[#5C3D2E] leading-none">
                    +{cleanTags.length - 3}
                  </span>
                )}
              </span>
            )}
          </div>

          <span
            className={`text-[16px] font-extrabold shrink-0 ${
              isWin ? 'text-[#2F6B3A]' : 'text-[#9B2C20]'
            }`}
          >
            {formatWholeDollarThumb(outcome)}
          </span>
        </div>
      </div>
    );
  }
);

WeekChartThumbnail.displayName = 'WeekChartThumbnail';
