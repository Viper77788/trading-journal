import React, { useState, useEffect, useRef } from 'react';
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
import {
  SafeTrimInsets,
  getCachedSafeTrimInsets,
  measureSafeWhiteBorderInsets,
} from '../utils/chartBorderTrim';
import { isMinorMistake } from '../utils/calculations';

interface ChartImageSurfaceProps {
  chart: TradeChartAttachment;
  variant: 'thumb' | 'viewer';
  alt?: string;
  imgClassName?: string;
  draggable?: boolean;
  applySafeTrim?: boolean;
  surfaceBgClass?: string;
  onImageDimensions?: (dims: {
    naturalWidth: number;
    naturalHeight: number;
  }) => void;
}

export const ChartImageSurface: React.FC<ChartImageSurfaceProps> = React.memo(
  ({
    chart,
    variant,
    alt = 'Trade chart',
    imgClassName = 'w-full h-full object-contain',
    draggable = false,
    applySafeTrim = false,
    surfaceBgClass = 'bg-[#F3E7D6]',
    onImageDimensions,
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [containerSize, setContainerSize] = useState<{
      w: number;
      h: number;
    }>({ w: 0, h: 0 });
    const [candidateIdx, setCandidateIdx] = useState(0);
    const [hasFailed, setHasFailed] = useState(false);
    const [isLoaded, setIsLoaded] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);
    const [copiedLink, setCopiedLink] = useState(false);
    const [uploadUrl, setUploadUrl] = useState<string | null>(() =>
      chart.type === 'upload' ? getCachedSignedUrl(chart.imagePath) : null
    );
    const [retriedSignedUrl, setRetriedSignedUrl] = useState(false);
    const [trimInsets, setTrimInsets] = useState<SafeTrimInsets | null>(null);

    // Observe wrapper dimensions only when safe CSS trim is active
    useEffect(() => {
      if (!applySafeTrim || !containerRef.current) return;
      const el = containerRef.current;
      const measure = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        setContainerSize((prev) =>
          prev.w === w && prev.h === h ? prev : { w, h }
        );
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, [applySafeTrim]);

    useEffect(() => {
      setCandidateIdx(0);
      setHasFailed(false);
      setIsLoaded(false);
      setRetriedSignedUrl(false);
      setTrimInsets(null);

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
      setTrimInsets(null);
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

    const triggerSafeTrimMeasurement = (url: string, cacheKey: string) => {
      if (!applySafeTrim || !url) return;
      const cached = getCachedSafeTrimInsets(cacheKey);
      if (cached) {
        setTrimInsets(cached);
        if (cached.hasTrim && cached.naturalWidth > 0 && cached.naturalHeight > 0) {
          const visW = Math.max(
            0.9,
            1 - (cached.leftPct + cached.rightPct) / 100
          );
          const visH = Math.max(
            0.9,
            1 - (cached.topPct + cached.bottomPct) / 100
          );
          onImageDimensions?.({
            naturalWidth: Math.round(cached.naturalWidth * visW),
            naturalHeight: Math.round(cached.naturalHeight * visH),
          });
        }
        return;
      }
      void measureSafeWhiteBorderInsets(url, cacheKey).then((measured) => {
        if (measured) {
          setTrimInsets(measured);
          if (
            measured.hasTrim &&
            measured.naturalWidth > 0 &&
            measured.naturalHeight > 0
          ) {
            const visW = Math.max(
              0.9,
              1 - (measured.leftPct + measured.rightPct) / 100
            );
            const visH = Math.max(
              0.9,
              1 - (measured.topPct + measured.bottomPct) / 100
            );
            onImageDimensions?.({
              naturalWidth: Math.round(measured.naturalWidth * visW),
              naturalHeight: Math.round(measured.naturalHeight * visH),
            });
          }
        }
      });
    };

    const renderMaybeTrimmedImg = (params: {
      imgKey: string;
      src: string;
      isTv: boolean;
      cacheKey: string;
      onError: () => void;
    }) => {
      const canApplyCssTrim =
        applySafeTrim &&
        trimInsets?.hasTrim &&
        trimInsets.naturalWidth > 0 &&
        trimInsets.naturalHeight > 0 &&
        containerSize.w > 0 &&
        containerSize.h > 0;

      if (canApplyCssTrim && trimInsets) {
        const l = trimInsets.leftPct / 100;
        const r = trimInsets.rightPct / 100;
        const t = trimInsets.topPct / 100;
        const b = trimInsets.bottomPct / 100;
        const visW = Math.max(0.92, 1 - l - r);
        const visH = Math.max(0.92, 1 - t - b);
        const croppedW = trimInsets.naturalWidth * visW;
        const croppedH = trimInsets.naturalHeight * visH;
        const fitScale = Math.min(
          containerSize.w / croppedW,
          containerSize.h / croppedH
        );
        const boxW = Math.max(1, Math.floor(croppedW * fitScale));
        const boxH = Math.max(1, Math.floor(croppedH * fitScale));

        return (
          <div
            data-testid="chart-safe-trimmed-frame"
            style={{
              width: `${boxW}px`,
              height: `${boxH}px`,
              position: 'relative',
              overflow: 'hidden',
              flexShrink: 0,
            }}
          >
            <img
              key={params.imgKey}
              src={params.src}
              alt={alt}
              data-live-loaded={isLoaded ? 'true' : 'false'}
              referrerPolicy={params.isTv ? 'no-referrer' : undefined}
              loading={variant === 'thumb' ? 'lazy' : 'eager'}
              decoding="async"
              draggable={draggable}
              style={{
                position: 'absolute',
                width: `${(100 / visW).toFixed(4)}%`,
                height: `${(100 / visH).toFixed(4)}%`,
                left: `${(-(l / visW) * 100).toFixed(4)}%`,
                top: `${(-(t / visH) * 100).toFixed(4)}%`,
                maxWidth: 'none',
                maxHeight: 'none',
                display: 'block',
              }}
              onLoad={() => setIsLoaded(true)}
              onError={params.onError}
            />
          </div>
        );
      }

      return (
        <img
          key={params.imgKey}
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0 && !isLoaded) {
              setIsLoaded(true);
              onImageDimensions?.({
                naturalWidth: el.naturalWidth,
                naturalHeight: el.naturalHeight,
              });
              triggerSafeTrimMeasurement(params.src, params.cacheKey);
            }
          }}
          src={params.src}
          alt={alt}
          data-live-loaded={isLoaded ? 'true' : 'false'}
          referrerPolicy={params.isTv ? 'no-referrer' : undefined}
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
            triggerSafeTrimMeasurement(params.src, params.cacheKey);
          }}
          onError={params.onError}
          className={imgClassName}
        />
      );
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
            className="w-full h-full p-3 bg-[#F3E7D6] flex flex-col items-center justify-center text-center gap-2"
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

      return (
        <div
          ref={containerRef}
          className={`relative w-full h-full flex items-center justify-center overflow-hidden ${surfaceBgClass}`}
        >
          {!isLoaded && (
            <div
              data-testid="chart-image-skeleton"
              className="absolute inset-0 bg-[#F0DED4]/60 animate-pulse flex items-center justify-center text-[13px] font-bold text-[#8B5E3C]"
            >
              Loading chart...
            </div>
          )}
          {renderMaybeTrimmedImg({
            imgKey: `${activeUrl}-${retryNonce}`,
            src: activeUrl,
            isTv: true,
            cacheKey: `tv:${activeUrl}`,
            onError: () => {
              if (candidateIdx + 1 < candidates.length) {
                setCandidateIdx((prev) => prev + 1);
              } else {
                setHasFailed(true);
              }
            },
          })}
        </div>
      );
    }

    // Uploaded image via Supabase Storage signed URL
    if (hasFailed) {
      return (
        <div
          data-testid="chart-image-error-placeholder"
          title={
            chart.imagePath
              ? `Chart file missing or unreachable: ${chart.imagePath}`
              : 'Chart file missing'
          }
          className="w-full h-full p-2.5 bg-[#F3E7D6] flex flex-col items-center justify-center text-center gap-1.5"
        >
          <AlertCircle className="w-5 h-5 text-[#9B2C20] shrink-0" />
          <p className="text-[13.5px] font-extrabold text-[#9B2C20] m-0 leading-snug">
            Chart file missing
          </p>
          <button
            type="button"
            data-testid="chart-image-retry-btn"
            onClick={handleRetry}
            className="px-2.5 py-1 rounded-lg bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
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
          className="w-full h-full bg-[#F0DED4]/60 animate-pulse flex items-center justify-center text-[13px] font-bold text-[#8B5E3C]"
        >
          Loading chart...
        </div>
      );
    }

    return (
      <div
        ref={containerRef}
        className={`relative w-full h-full flex items-center justify-center overflow-hidden ${surfaceBgClass}`}
      >
        {!isLoaded && (
          <div
            data-testid="chart-image-skeleton"
            className="absolute inset-0 bg-[#F0DED4]/60 animate-pulse flex items-center justify-center text-[13px] font-bold text-[#8B5E3C]"
          >
            Loading chart...
          </div>
        )}
        {renderMaybeTrimmedImg({
          imgKey: `${uploadUrl}-${retryNonce}`,
          src: uploadUrl,
          isTv: false,
          cacheKey: `upload:${chart.imagePath || uploadUrl}`,
          onError: () => {
            if (!retriedSignedUrl && chart.imagePath) {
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
          },
        })}
      </div>
    );
  }
);

ChartImageSurface.displayName = 'ChartImageSurface';

// ============================================================================
// TODAY CARD THUMBNAIL (kept intact for TODAY page)
// ============================================================================
interface ChartThumbnailCardProps {
  chart: TradeChartAttachment;
  onClick: () => void;
  compact?: boolean;
  testId?: string;
}

export const ChartThumbnailCard: React.FC<ChartThumbnailCardProps> = React.memo(
  ({ chart, onClick, compact = false, testId }) => {
    const slotTitle =
      chart.slot === 'entry'
        ? 'Entry'
        : chart.slot === 'result'
          ? 'Result'
          : 'Extra';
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
        className={`group live-thumb-card relative rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] overflow-hidden flex flex-col text-left cursor-pointer p-0 transition-transform ${
          compact ? 'w-[128px] sm:w-[144px]' : 'w-full'
        }`}
      >
        <div className="relative w-full aspect-video bg-[#FFFBF2] overflow-hidden flex items-center justify-center">
          <ChartImageSurface
            chart={chart}
            variant="thumb"
            alt={displayLabel}
            surfaceBgClass="bg-[#FFFBF2]"
            imgClassName="w-full h-full object-contain bg-[#FFFBF2]"
          />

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

// ============================================================================
// SHARED ChartThumb COMPONENT (Phase C §6: DAY REVIEW, MISTAKES, Contact Sheet)
// - 16:9 box, object-fit: contain, beige background (#F3E7D6), whole chart visible (no cropping!)
// - Uses the same safe non-destructive white-border trim as the viewer
// - No label bar under it. Only a small ENTRY or RESULT pill in the top-left corner (16px text)
//   and a "View" hint on hover only.
// ============================================================================
export interface ChartThumbProps {
  chart: TradeChartAttachment;
  alt?: string;
  title?: string;
  onClick?: () => void;
  interactive?: boolean;
  showSlotPill?: boolean;
  testId?: string;
  className?: string;
}

export const ChartThumb: React.FC<ChartThumbProps> = React.memo(
  ({
    chart,
    alt,
    title,
    onClick,
    interactive = true,
    showSlotPill = false,
    testId,
    className = '',
  }) => {
    const slotUpper =
      chart.slot === 'entry'
        ? 'ENTRY'
        : chart.slot === 'result'
          ? 'RESULT'
          : 'EXTRA';

    const content = (
      <>
        <ChartImageSurface
          chart={chart}
          variant="thumb"
          alt={alt || `${slotUpper} chart`}
          applySafeTrim={true}
          surfaceBgClass="bg-[#F3E7D6]"
          imgClassName="w-full h-full object-contain bg-[#F3E7D6]"
        />

        {/* Small compact solid-cream ENTRY or RESULT pill in top-left corner — shown only when needed (2-chart trade or contact sheet) */}
        {showSlotPill && (
          <span
            data-testid="chart-thumb-slot-pill"
            className="pointer-events-none absolute top-1 left-1 px-1.5 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] font-heading text-[11px] font-bold uppercase tracking-wide text-[#5C3D2E] leading-none"
          >
            {slotUpper}
          </span>
        )}

        {/* "View" hint on hover/focus only (transform & opacity only, no blur) */}
        <span
          data-testid="week-thumb-view-hint"
          className="week-thumb-view-pill pointer-events-none absolute top-1 right-1 px-2 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1"
        >
          <Eye className="w-3 h-3 text-[#8B5E3C]" />
          <span>View</span>
        </span>
      </>
    );

    if (!interactive) {
      return (
        <div
          data-testid={testId || `chart-thumb-box-${chart.slot}`}
          className={`relative w-full aspect-video rounded-xl border border-[#8B5E3C] bg-[#F3E7D6] overflow-hidden flex items-center justify-center ${className}`}
        >
          {content}
        </div>
      );
    }

    return (
      <div
        role="button"
        tabIndex={0}
        data-testid={testId || `week-thumb-${chart.slot}`}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick?.();
          }
        }}
        title={title || `View ${slotUpper} chart`}
        className={`week-thumb-card group relative w-full aspect-video rounded-xl border border-[#8B5E3C] bg-[#F3E7D6] overflow-hidden flex items-center justify-center cursor-pointer outline-none ${className}`}
      >
        {content}
      </div>
    );
  }
);

ChartThumb.displayName = 'ChartThumb';

// Legacy re-export compatibility if needed elsewhere
export interface WeekChartThumbnailProps {
  chart: TradeChartAttachment;
  pair: string;
  tradeNumber?: number;
  outcome: number;
  mistakeTags?: MistakeTag[];
  compactHeight?: boolean;
  onClick: () => void;
  testId?: string;
}

export const WeekChartThumbnail: React.FC<WeekChartThumbnailProps> = React.memo(
  ({ chart, pair, tradeNumber, onClick, testId }) => {
    const slotUpper =
      chart.slot === 'entry'
        ? 'ENTRY'
        : chart.slot === 'result'
          ? 'RESULT'
          : 'EXTRA';
    return (
      <ChartThumb
        chart={chart}
        alt={`${tradeNumber ? `#${tradeNumber} ` : ''}${pair} ${slotUpper} chart`}
        title={
          chart.label
            ? `${slotUpper} - ${tradeNumber ? `#${tradeNumber} ` : ''}${pair} — ${chart.label}`
            : `${slotUpper} - ${tradeNumber ? `#${tradeNumber} ` : ''}${pair}`
        }
        onClick={onClick}
        testId={testId}
      />
    );
  }
);

WeekChartThumbnail.displayName = 'WeekChartThumbnail';

export { isMinorMistake };
