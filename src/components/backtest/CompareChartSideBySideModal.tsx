import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Image as ImageIcon,
  Link2,
  Unlink2,
} from 'lucide-react';
import {
  CompareDisplayMode,
  CompareScalingInfo,
  CompareSideModel,
  CompareTradeCardModel,
  CompareTradePair,
} from '../../utils/compareEngine';
import {
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
} from '../../utils/backtestCalculations';
import { TradeChartSlot } from '../../types/trade';
import { ChartImageSurface } from '../ChartThumbnail';
import { Overlay, OverlayHeader } from '../Overlay';
import { GalaxyAuroraBg } from '../live/GalaxyAuroraBg';

interface CompareChartSideBySideModalProps {
  isOpen: boolean;
  onClose: () => void;
  pairs: CompareTradePair[];
  initialPairIndex: number;
  sideA: CompareSideModel;
  sideB: CompareSideModel;
  tintA: 'lavender' | 'peach' | 'blue';
  tintB: 'lavender' | 'peach' | 'blue';
  dateIso: string;
  displayMode?: CompareDisplayMode;
  scaling?: CompareScalingInfo;
}

interface PaneTransform {
  zoom: number;
  x: number;
  y: number;
}

interface ZoomableChartPaneProps {
  side: CompareSideModel;
  sideLetter: 'A' | 'B';
  tint: 'lavender' | 'peach' | 'blue';
  trade: CompareTradeCardModel | null;
  slot: 'entry' | 'result';
  displayMode: CompareDisplayMode;
  scaling?: CompareScalingInfo;
  transform: PaneTransform;
  onTransformChange: (updater: (prev: PaneTransform) => PaneTransform) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

const headerBgForTint = (tint: 'lavender' | 'peach' | 'blue'): string => {
  if (tint === 'peach') return 'bg-[#F2D29B]';
  if (tint === 'blue') return 'bg-[#DCEEF2]';
  return 'bg-[#E2DCEB]';
};

function formatPaneResultBadge(params: {
  trade: CompareTradeCardModel;
  sideLetter: 'A' | 'B';
  displayMode: CompareDisplayMode;
  scaling?: CompareScalingInfo;
}): string {
  const { trade, sideLetter, displayMode, scaling } = params;
  const rText = formatBacktestSignedR(trade.rResult);
  const usdText = formatBacktestSignedWholeDollar(trade.usdResult);

  if (displayMode === 'dollars') {
    return `${usdText} (${rText})`;
  }
  if (
    displayMode === 'scaled' &&
    scaling?.canScale &&
    scaling.scaledSide === sideLetter
  ) {
    const scaledUsd = Math.round(trade.usdResult * scaling.multiplier);
    return `${formatBacktestSignedWholeDollar(scaledUsd)} (${rText} × ${scaling.multiplier})`;
  }
  return `${rText} (${usdText})`;
}

const ZoomableChartPane: React.FC<ZoomableChartPaneProps> = ({
  side,
  sideLetter,
  tint,
  trade,
  slot,
  displayMode,
  scaling,
  transform,
  onTransformChange,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const chart =
    slot === 'entry' ? trade?.entryChart || null : trade?.resultChart || null;
  const slotTitle = slot === 'entry' ? 'Entry' : 'Result';

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!chart) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    onTransformChange((prev) => {
      const nextZoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, Number((prev.zoom + delta).toFixed(2)))
      );
      return nextZoom <= 1
        ? { zoom: 1, x: 0, y: 0 }
        : { ...prev, zoom: nextZoom };
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!chart || transform.zoom <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: transform.x,
      originY: transform.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.pointerX;
    const dy = e.clientY - dragStartRef.current.pointerY;
    const nextX = dragStartRef.current.originX + dx;
    const nextY = dragStartRef.current.originY + dy;
    onTransformChange((prev) => ({ ...prev, x: nextX, y: nextY }));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }
    setIsDragging(false);
    dragStartRef.current = null;
  };

  return (
    <section
      data-testid={`bt-chart-compare-pane-${sideLetter.toLowerCase()}`}
      className="flex flex-col min-h-[280px] lg:min-h-0 rounded-2xl border-2 border-[#8B5E3C] bg-[#FFFDF7] overflow-hidden"
    >
      {/* Pane Header: Side role + Trade # + Active Mode R & $ */}
      <div
        className={`live-galaxy-card live-galaxy-header px-3.5 py-2.5 border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0 ${headerBgForTint(tint)}`}
      >
        <GalaxyAuroraBg variant="header" />
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2.5 py-0.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] shrink-0">
            {sideLetter} · {side.shortRole}
          </span>
          <span className="font-heading text-[16px] font-bold text-[#5C3D2E] truncate">
            {side.title}
          </span>
        </div>

        {trade ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="text-[16px] font-extrabold text-[#5C3D2E] tabular-nums">
              #{trade.orderNumber} {trade.symbol}
            </span>
            <span
              data-testid={`bt-chart-compare-result-${sideLetter.toLowerCase()}`}
              className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[16px] font-extrabold tabular-nums ${
                trade.outcome === 'win'
                  ? 'bg-[#BFE3C0] text-[#14532d]'
                  : trade.outcome === 'loss'
                    ? 'bg-[#F5B8B0] text-[#7f1d1d]'
                    : 'bg-[#F7E2A0] text-[#5C3D2E]'
              }`}
            >
              {formatPaneResultBadge({
                trade,
                sideLetter,
                displayMode,
                scaling,
              })}
            </span>
          </div>
        ) : (
          <span className="text-[16px] font-bold text-[#8B5E3C]">
            No matching trade
          </span>
        )}
      </div>

      {/* Chart Canvas */}
      <div
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative flex-1 min-h-[240px] bg-[#F3E7D6] overflow-hidden flex items-center justify-center select-none ${
          chart && transform.zoom > 1
            ? isDragging
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : ''
        }`}
      >
        {chart ? (
          <div
            style={{
              transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.zoom})`,
              transformOrigin: 'center center',
            }}
            className="w-full h-full flex items-center justify-center transition-transform duration-100 ease-out"
          >
            <ChartImageSurface
              chart={chart}
              variant="viewer"
              alt={`${side.title} trade #${trade?.orderNumber ?? ''} ${slot} chart`}
              applySafeTrim={true}
              imgClassName="w-full h-full object-contain bg-[#F3E7D6] pointer-events-none"
              surfaceBgClass="bg-[#F3E7D6]"
            />
          </div>
        ) : (
          <div className="p-6 text-center max-w-[340px] space-y-2">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FFFDF7] border-2 border-dashed border-[#8B5E3C]/60 flex items-center justify-center text-[#8B5E3C]">
              <ImageIcon className="w-6 h-6" />
            </div>
            <div className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E]">
              No {slotTitle} chart on {side.shortRole}
            </div>
            <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
              {!trade
                ? `${side.shortRole} took no trade in this pair.`
                : `${side.title} trade #${trade.orderNumber} has no ${slotTitle.toLowerCase()} chart attached.`}
            </p>
          </div>
        )}

        {chart && (
          <span className="pointer-events-none absolute left-2.5 top-2.5 px-2.5 py-0.5 rounded-lg bg-[#5C3D2E] text-[#FFFBF2] font-heading text-[16px] font-bold uppercase">
            {slot}
          </span>
        )}
      </div>

      {/* Trade Note Footer (if present) */}
      {trade && (trade.note || trade.tags.length > 0) && (
        <div className="px-3.5 py-2 bg-[#FFFBF2] border-t border-[#8B5E3C]/35 flex flex-wrap items-center justify-between gap-2 text-[16px] font-bold text-[#5C3D2E] shrink-0">
          <span className="truncate">
            {trade.note ? trade.note : 'Clean execution'}
          </span>
          {trade.tags.length > 0 && (
            <span className="px-2.5 py-0.5 rounded-full bg-[#F8D0CC] border border-[#9B2C20] text-[16px] font-extrabold text-[#7f1d1d] shrink-0">
              {trade.tags.join(', ')}
            </span>
          )}
        </div>
      )}
    </section>
  );
};

export const CompareChartSideBySideModal: React.FC<
  CompareChartSideBySideModalProps
> = ({
  isOpen,
  onClose,
  pairs,
  initialPairIndex,
  sideA,
  sideB,
  tintA,
  tintB,
  dateIso,
  displayMode = 'r',
  scaling,
}) => {
  const [pairIdx, setPairIdx] = useState<number>(initialPairIndex);
  const [slot, setSlot] = useState<'entry' | 'result'>('entry');
  const [linked, setLinked] = useState<boolean>(true);
  const [transformA, setTransformA] = useState<PaneTransform>({
    zoom: 1,
    x: 0,
    y: 0,
  });
  const [transformB, setTransformB] = useState<PaneTransform>({
    zoom: 1,
    x: 0,
    y: 0,
  });

  const resetTransforms = useCallback(() => {
    setTransformA({ zoom: 1, x: 0, y: 0 });
    setTransformB({ zoom: 1, x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const clamped = Math.max(0, Math.min(pairs.length - 1, initialPairIndex));
    setPairIdx(clamped);
    setLinked(true);
    resetTransforms();

    const p = pairs[clamped];
    const hasEntry = Boolean(p?.tradeA?.entryChart || p?.tradeB?.entryChart);
    const hasResult = Boolean(p?.tradeA?.resultChart || p?.tradeB?.resultChart);
    if (!hasEntry && hasResult) {
      setSlot('result');
    } else {
      setSlot('entry');
    }
  }, [isOpen, initialPairIndex, pairs, resetTransforms]);

  const currentPair = pairs[pairIdx] || null;

  const updatePaneA = useCallback(
    (updater: (prev: PaneTransform) => PaneTransform) => {
      if (linked) {
        setTransformA((prev) => {
          const next = updater(prev);
          setTransformB(next);
          return next;
        });
      } else {
        setTransformA(updater);
      }
    },
    [linked]
  );

  const updatePaneB = useCallback(
    (updater: (prev: PaneTransform) => PaneTransform) => {
      if (linked) {
        setTransformB((prev) => {
          const next = updater(prev);
          setTransformA(next);
          return next;
        });
      } else {
        setTransformB(updater);
      }
    },
    [linked]
  );

  const stepZoom = useCallback((delta: number) => {
    const apply = (prev: PaneTransform): PaneTransform => {
      const nextZoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, Number((prev.zoom + delta).toFixed(2)))
      );
      return nextZoom <= 1
        ? { zoom: 1, x: 0, y: 0 }
        : { ...prev, zoom: nextZoom };
    };
    setTransformA(apply);
    setTransformB(apply);
  }, []);

  const goPrev = useCallback(() => {
    setPairIdx((i) => Math.max(0, i - 1));
    resetTransforms();
  }, [resetTransforms]);

  const goNext = useCallback(() => {
    setPairIdx((i) => Math.min(pairs.length - 1, i + 1));
    resetTransforms();
  }, [pairs.length, resetTransforms]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        setSlot('entry');
        resetTransforms();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        setSlot('result');
        resetTransforms();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepZoom(0.25);
      } else if (e.key === '-') {
        e.preventDefault();
        stepZoom(-0.25);
      } else if (e.key === '0') {
        e.preventDefault();
        resetTransforms();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, goPrev, goNext, resetTransforms, stepZoom]);

  const slotOptions: Array<{
    id: Extract<TradeChartSlot, 'entry' | 'result'>;
    label: string;
  }> = [
    { id: 'entry', label: 'ENTRY' },
    { id: 'result', label: 'RESULT' },
  ];

  const displayZoom = Math.round(Math.max(transformA.zoom, transformB.zoom) * 100);

  return (
    <Overlay
      isOpen={isOpen}
      onClose={onClose}
      variant="viewer"
      layer="modal"
      closeOnScrimClick={false}
      closeOnEscape={true}
      ariaLabel="Compare trade charts side by side"
      testId="bt-compare-charts-overlay"
      surfaceTestId="bt-compare-charts-modal"
    >
      <OverlayHeader
        title={`COMPARE CHARTS · PAIR #${currentPair?.index ?? 1}`}
        subtitle={`${dateIso} · ${sideA.title} vs ${sideB.title}`}
        icon={<Columns2 className="w-5 h-5" />}
        practiceStripe={true}
        onClose={onClose}
        closeLabel="Close chart comparison"
        closeTestId="bt-compare-charts-close"
        rightContent={
          <div className="flex items-center gap-2">
            {/* Linked zoom & pan toggle (default ON) */}
            <button
              type="button"
              data-testid="bt-compare-charts-linked-toggle"
              aria-pressed={linked}
              aria-label="Link zoom and pan between both charts"
              onClick={() => {
                setLinked((prev) => {
                  const next = !prev;
                  if (next) {
                    setTransformB(transformA);
                  }
                  return next;
                });
              }}
              className={`no-scale-active h-[34px] px-3 rounded-xl border text-[16px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                linked
                  ? 'bg-[#E2DCEB] border-[#FFFBF2] text-[#5C3D2E]'
                  : 'bg-[#FFFBF2]/15 border-[#FFFBF2]/45 text-[#FFFBF2] hover:bg-[#FFFBF2]/25'
              }`}
            >
              {linked ? (
                <Link2 className="w-4 h-4 shrink-0" />
              ) : (
                <Unlink2 className="w-4 h-4 shrink-0" />
              )}
              <span className="hidden sm:inline">Linked</span>
            </button>

            {/* Slot switcher (E = Entry, R = Result) */}
            <div
              role="group"
              aria-label="Chart slot"
              className="p-0.5 rounded-xl bg-[#FFFBF2]/15 border border-[#FFFBF2]/45 inline-flex items-center gap-0.5"
            >
              {slotOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`bt-compare-charts-slot-${opt.id}`}
                  aria-pressed={slot === opt.id}
                  onClick={() => {
                    setSlot(opt.id);
                    resetTransforms();
                  }}
                  className={`no-scale-active h-[32px] px-2.5 rounded-lg font-heading text-[16px] font-bold uppercase cursor-pointer transition-colors ${
                    slot === opt.id
                      ? 'bg-[#FFFBF2] text-[#5C3D2E]'
                      : 'text-[#FFFBF2] hover:bg-[#FFFBF2]/15'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Zoom + Fit controls */}
            <div className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xl bg-[#FFFBF2]/15 border border-[#FFFBF2]/45">
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom out (-)"
                disabled={displayZoom <= 100}
                onClick={() => stepZoom(-0.25)}
                className="no-scale-active w-[30px] h-[30px] rounded-lg hover:bg-[#FFFBF2]/20 text-[#FFFBF2] flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span
                data-testid="bt-compare-charts-zoom-pct"
                className="text-[16px] font-extrabold text-[#FFFBF2] tabular-nums min-w-[52px] text-center"
              >
                {displayZoom}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom in (+)"
                disabled={displayZoom >= 300}
                onClick={() => stepZoom(0.25)}
                className="no-scale-active w-[30px] h-[30px] rounded-lg hover:bg-[#FFFBF2]/20 text-[#FFFBF2] flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                data-testid="bt-compare-charts-fit"
                aria-label="Fit charts to frame"
                title="Fit (0)"
                onClick={resetTransforms}
                className="no-scale-active h-[30px] px-2 rounded-lg hover:bg-[#FFFBF2]/20 text-[#FFFBF2] text-[16px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Fit</span>
              </button>
            </div>
          </div>
        }
      />

      {/* Side-by-side on desktop (>= 1024px), stacked A above B on tablet portrait & phone */}
      <div className="flex-1 min-h-0 p-3 grid grid-cols-1 lg:grid-cols-2 gap-3 overflow-y-auto lg:overflow-hidden bg-[#FAF6EE]">
        <ZoomableChartPane
          side={sideA}
          sideLetter="A"
          tint={tintA}
          trade={currentPair?.tradeA || null}
          slot={slot}
          displayMode={displayMode}
          scaling={scaling}
          transform={transformA}
          onTransformChange={updatePaneA}
        />
        <ZoomableChartPane
          side={sideB}
          sideLetter="B"
          tint={tintB}
          trade={currentPair?.tradeB || null}
          slot={slot}
          displayMode={displayMode}
          scaling={scaling}
          transform={transformB}
          onTransformChange={updatePaneB}
        />
      </div>

      {/* Footer: Pair navigation & keyboard shortcuts */}
      <footer className="live-galaxy-card live-galaxy-header shrink-0 px-4 py-2.5 bg-[#FFFBF2] border-t-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
        <GalaxyAuroraBg variant="header" />
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="bt-compare-charts-prev"
            aria-label="Previous trade pair"
            disabled={pairIdx <= 0}
            onClick={goPrev}
            className="no-scale-active touch-btn h-[44px] px-3.5 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
            <span>Prev pair</span>
          </button>
          <span className="text-[16px] font-extrabold text-[#5C3D2E] tabular-nums px-1">
            Pair {pairIdx + 1} of {Math.max(1, pairs.length)}
          </span>
          <button
            type="button"
            data-testid="bt-compare-charts-next"
            aria-label="Next trade pair"
            disabled={pairIdx >= pairs.length - 1}
            onClick={goNext}
            className="no-scale-active touch-btn h-[44px] px-3.5 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <span>Next pair</span>
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="text-[16px] font-bold text-[#8B5E3C] flex flex-wrap items-center gap-3">
          {currentPair && (
            <span className="font-extrabold text-[#5C3D2E] tabular-nums">
              Pair R diff: {currentPair.rDiffLabel}
            </span>
          )}
          <span className="hidden xl:inline">
            ←/→ pairs · E Entry · R Result · Scroll zoom · Drag pan · Esc close
          </span>
        </div>
      </footer>
    </Overlay>
  );
};
