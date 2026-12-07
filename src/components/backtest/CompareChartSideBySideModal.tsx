import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Image as ImageIcon,
} from 'lucide-react';
import {
  CompareDisplayMode,
  CompareScalingInfo,
  CompareSideModel,
  CompareTradeCardModel,
  CompareTradePair,
} from '../../utils/compareEngine';
import { formatBacktestSignedR } from '../../utils/backtestCalculations';
import { TradeChartSlot } from '../../types/trade';
import { ChartImageSurface } from '../ChartThumbnail';
import { Overlay, OverlayHeader } from '../Overlay';

interface CompareChartSideBySideModalProps {
  isOpen: boolean;
  onClose: () => void;
  pairs: CompareTradePair[];
  initialPairIndex: number; // 0-based index into pairs
  sideA: CompareSideModel;
  sideB: CompareSideModel;
  tintA: 'lavender' | 'peach' | 'blue';
  tintB: 'lavender' | 'peach' | 'blue';
  dateIso: string;
  displayMode?: CompareDisplayMode;
  scaling?: CompareScalingInfo;
}

interface ZoomableChartPaneProps {
  side: CompareSideModel;
  sideLetter: 'A' | 'B';
  tint: 'lavender' | 'peach' | 'blue';
  trade: CompareTradeCardModel | null;
  slot: 'entry' | 'result';
  zoom: number;
  onZoomChange: (next: number) => void;
  resetSignal: number;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

const headerBgForTint = (tint: 'lavender' | 'peach' | 'blue'): string => {
  if (tint === 'peach') return 'bg-[#F2D29B]';
  if (tint === 'blue') return 'bg-[#DCEEF2]';
  return 'bg-[#E2DCEB]';
};

const ZoomableChartPane: React.FC<ZoomableChartPaneProps> = ({
  side,
  sideLetter,
  tint,
  trade,
  slot,
  zoom,
  onZoomChange,
  resetSignal,
}) => {
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    setPan({ x: 0, y: 0 });
  }, [resetSignal, slot, trade?.id]);

  useEffect(() => {
    if (zoom <= 1) {
      setPan({ x: 0, y: 0 });
    }
  }, [zoom]);

  const chart =
    slot === 'entry' ? trade?.entryChart || null : trade?.resultChart || null;

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!chart) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((zoom + delta).toFixed(2))));
    onZoomChange(next);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!chart || zoom <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: pan.x,
      originY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.pointerX;
    const dy = e.clientY - dragStartRef.current.pointerY;
    setPan({
      x: dragStartRef.current.originX + dx,
      y: dragStartRef.current.originY + dy,
    });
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
      className="flex flex-col min-h-0 rounded-2xl border-2 border-[#8B5E3C] bg-[#FFFDF7] overflow-hidden"
    >
      {/* Pane Header */}
      <div
        className={`px-3 py-2 border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-1.5 shrink-0 ${headerBgForTint(tint)}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] font-heading text-[12.5px] font-bold uppercase text-[#5C3D2E] shrink-0">
            {sideLetter} · {side.shortRole}
          </span>
          <span className="font-heading text-[15px] font-bold text-[#5C3D2E] truncate">
            {side.title}
          </span>
        </div>

        {trade ? (
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[13px] font-extrabold text-[#5C3D2E] tabular-nums">
              #{trade.orderNumber} {trade.symbol}
            </span>
            <span
              className={`px-2 py-0.5 rounded-md border border-[#8B5E3C] text-[13px] font-extrabold tabular-nums ${
                trade.outcome === 'win'
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : trade.outcome === 'loss'
                    ? 'bg-[#F5B8B0] text-[#9B2C20]'
                    : 'bg-[#F7E2A0] text-[#5C3D2E]'
              }`}
            >
              {formatBacktestSignedR(trade.rResult)}
            </span>
          </div>
        ) : (
          <span className="text-[13px] font-bold text-[#8B5E3C]">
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
          chart && zoom > 1
            ? isDragging
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : ''
        }`}
      >
        {chart ? (
          <div
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: 'center center',
            }}
            className="w-full h-full flex items-center justify-center transition-transform duration-100 ease-out"
          >
            <ChartImageSurface
              chart={chart}
              variant="viewer"
              alt={`${side.title} trade #${trade?.orderNumber ?? ''} ${slot} chart`}
              imgClassName="w-full h-full object-contain pointer-events-none"
              surfaceBgClass="bg-[#F3E7D6]"
            />
          </div>
        ) : (
          <div className="p-6 text-center max-w-[300px] space-y-2">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FFFDF7] border-2 border-dashed border-[#8B5E3C]/60 flex items-center justify-center text-[#8B5E3C]">
              <ImageIcon className="w-6 h-6" />
            </div>
            <div className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E]">
              No {slot} chart
            </div>
            <p className="text-[14px] font-bold text-[#8B5E3C] m-0">
              {!trade
                ? `${side.title} has no trade in this pair.`
                : `${side.title} trade #${trade.orderNumber} has no ${slot} chart attached.`}
            </p>
          </div>
        )}

        {chart && (
          <span className="pointer-events-none absolute left-2.5 top-2.5 px-2 py-0.5 rounded-md bg-[#5C3D2E] text-[#FFFBF2] font-heading text-[11.5px] font-bold uppercase">
            {slot}
          </span>
        )}
      </div>

      {/* Trade Note Footer (if present) */}
      {trade && (trade.note || trade.tags.length > 0) && (
        <div className="px-3 py-1.5 bg-[#FFFBF2] border-t border-[#8B5E3C]/35 flex flex-wrap items-center justify-between gap-2 text-[13px] font-bold text-[#5C3D2E] shrink-0">
          <span className="truncate">
            {trade.note ? trade.note : 'Clean execution'}
          </span>
          {trade.tags.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-[#F8D0CC] border border-[#8B5E3C] text-[11.5px] font-extrabold text-[#9B2C20] shrink-0">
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
}) => {
  const [pairIdx, setPairIdx] = useState<number>(initialPairIndex);
  const [slot, setSlot] = useState<'entry' | 'result'>('entry');
  const [zoom, setZoom] = useState<number>(1);
  const [resetSignal, setResetSignal] = useState<number>(0);

  useEffect(() => {
    if (!isOpen) return;
    const clamped = Math.max(0, Math.min(pairs.length - 1, initialPairIndex));
    setPairIdx(clamped);
    setZoom(1);
    setResetSignal((n) => n + 1);

    const p = pairs[clamped];
    const hasEntry = Boolean(p?.tradeA?.entryChart || p?.tradeB?.entryChart);
    const hasResult = Boolean(p?.tradeA?.resultChart || p?.tradeB?.resultChart);
    if (!hasEntry && hasResult) {
      setSlot('result');
    } else {
      setSlot('entry');
    }
  }, [isOpen, initialPairIndex, pairs]);

  const currentPair = pairs[pairIdx] || null;

  const goPrev = useCallback(() => {
    setPairIdx((i) => Math.max(0, i - 1));
    setZoom(1);
    setResetSignal((n) => n + 1);
  }, []);

  const goNext = useCallback(() => {
    setPairIdx((i) => Math.min(pairs.length - 1, i + 1));
    setZoom(1);
    setResetSignal((n) => n + 1);
  }, [pairs.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(MAX_ZOOM, Number((z + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(MIN_ZOOM, Number((z - 0.25).toFixed(2))));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
        setResetSignal((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, goPrev, goNext]);

  const handleResetView = () => {
    setZoom(1);
    setResetSignal((n) => n + 1);
  };

  const slotOptions: Array<{ id: Extract<TradeChartSlot, 'entry' | 'result'>; label: string }> = [
    { id: 'entry', label: 'ENTRY' },
    { id: 'result', label: 'RESULT' },
  ];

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
          <div className="flex items-center gap-1.5">
            {/* Slot switcher */}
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
                    setZoom(1);
                    setResetSignal((n) => n + 1);
                  }}
                  className={`no-scale-active h-[30px] px-2.5 rounded-lg font-heading text-[12px] font-bold uppercase cursor-pointer transition-colors ${
                    slot === opt.id
                      ? 'bg-[#FFFBF2] text-[#5C3D2E]'
                      : 'text-[#FFFBF2] hover:bg-[#FFFBF2]/15'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Zoom controls */}
            <div className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xl bg-[#FFFBF2]/15 border border-[#FFFBF2]/45">
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom out (-)"
                disabled={zoom <= MIN_ZOOM}
                onClick={() =>
                  setZoom((z) =>
                    Math.max(MIN_ZOOM, Number((z - 0.25).toFixed(2)))
                  )
                }
                className="no-scale-active w-[28px] h-[28px] rounded-lg hover:bg-[#FFFBF2]/20 text-[#FFFBF2] flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-[12.5px] font-extrabold text-[#FFFBF2] tabular-nums min-w-[44px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom in (+)"
                disabled={zoom >= MAX_ZOOM}
                onClick={() =>
                  setZoom((z) =>
                    Math.min(MAX_ZOOM, Number((z + 0.25).toFixed(2)))
                  )
                }
                className="no-scale-active w-[28px] h-[28px] rounded-lg hover:bg-[#FFFBF2]/20 text-[#FFFBF2] flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Reset zoom and pan"
                title="Reset view (0)"
                onClick={handleResetView}
                className="no-scale-active w-[28px] h-[28px] rounded-lg hover:bg-[#FFFBF2]/20 text-[#FFFBF2] flex items-center justify-center cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        }
      />

      {/* Side-by-side panes */}
      <div className="flex-1 min-h-0 p-3 grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto md:overflow-hidden bg-[#FAF6EE]">
        <ZoomableChartPane
          side={sideA}
          sideLetter="A"
          tint={tintA}
          trade={currentPair?.tradeA || null}
          slot={slot}
          zoom={zoom}
          onZoomChange={setZoom}
          resetSignal={resetSignal}
        />
        <ZoomableChartPane
          side={sideB}
          sideLetter="B"
          tint={tintB}
          trade={currentPair?.tradeB || null}
          slot={slot}
          zoom={zoom}
          onZoomChange={setZoom}
          resetSignal={resetSignal}
        />
      </div>

      {/* Footer: Pair navigation & keyboard hints */}
      <footer className="shrink-0 px-4 py-2.5 bg-[#FFFBF2] border-t-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="bt-compare-charts-prev"
            disabled={pairIdx <= 0}
            onClick={goPrev}
            className="no-scale-active touch-btn h-[40px] px-3 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Prev pair</span>
          </button>
          <span className="text-[14px] font-extrabold text-[#5C3D2E] tabular-nums px-1">
            Pair {pairIdx + 1} of {Math.max(1, pairs.length)}
          </span>
          <button
            type="button"
            data-testid="bt-compare-charts-next"
            disabled={pairIdx >= pairs.length - 1}
            onClick={goNext}
            className="no-scale-active touch-btn h-[40px] px-3 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <span>Next pair</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="text-[13px] font-bold text-[#8B5E3C] flex flex-wrap items-center gap-3">
          {currentPair && (
            <span className="font-extrabold text-[#5C3D2E] tabular-nums">
              Pair R diff: {currentPair.rDiffLabel}
            </span>
          )}
          <span className="hidden md:inline">
            Scroll to zoom · Drag to pan · ←/→ switch pairs · Esc close
          </span>
        </div>
      </footer>
    </Overlay>
  );
};
