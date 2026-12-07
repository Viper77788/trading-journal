import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Columns2,
  Image as ImageIcon,
  Plus,
  SkipForward,
  Quote,
  Search,
  MinusCircle,
  ChevronDown,
} from 'lucide-react';
import {
  CompareDensity,
  CompareDisplayMode,
  CompareScalingInfo,
  CompareSideModel,
  CompareTradeCardModel,
  CompareTradePair,
  computePairUsdDiffForMode,
  formatPairNavigatorChipText,
} from '../../utils/compareEngine';
import {
  formatManagementTagDisplayLabel,
  isNoManagementTag,
} from '../../types/backtest';
import { TradeChartAttachment, TradeChartSlot } from '../../types/trade';
import { isMinorMistake } from '../../utils/calculations';
import {
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
} from '../../utils/backtestCalculations';
import { ChartImageSurface } from '../ChartThumbnail';
import type { DayChartViewerItem } from '../ChartViewerModal';

interface CompareTradePairsProps {
  selectedDate: string;
  selectedSymbol: string;
  sideA: CompareSideModel;
  sideB: CompareSideModel;
  tintA: 'lavender' | 'peach' | 'blue';
  tintB: 'lavender' | 'peach' | 'blue';
  pairs: CompareTradePair[];
  displayMode: CompareDisplayMode;
  density: CompareDensity;
  scaling: CompareScalingInfo;
  onCompareChartsPair: (pairIndex0Based: number) => void;
  onAddAnotherAttempt: (dateIso: string, symbol: string) => void;
  onOpenViewerItems: (params: {
    dateIso: string;
    symbol: string;
    attemptId: string;
    items: DayChartViewerItem[];
    initialTradeId: string;
    initialSlot: TradeChartSlot;
    isReadOnlyJournal: boolean;
  }) => void;
}

const INITIAL_VISIBLE_PAIRS = 6;

const headerTintBg = (tint: 'lavender' | 'peach' | 'blue'): string => {
  if (tint === 'peach') return 'bg-[#F2D29B]';
  if (tint === 'blue') return 'bg-[#DCEEF2]';
  return 'bg-[#E2DCEB]';
};

const formatTradeResultForMode = (params: {
  trade: CompareTradeCardModel;
  sideLetter: 'A' | 'B';
  displayMode: CompareDisplayMode;
  scaling: CompareScalingInfo;
}): { primary: string; secondary: string } => {
  const { trade, sideLetter, displayMode, scaling } = params;
  const rText = formatBacktestSignedR(trade.rResult);
  const usdText = formatBacktestSignedWholeDollar(trade.usdResult);

  if (displayMode === 'r') {
    return { primary: rText, secondary: usdText };
  }
  if (displayMode === 'dollars') {
    return { primary: usdText, secondary: rText };
  }
  const isScaled = scaling.canScale && scaling.scaledSide === sideLetter;
  if (isScaled) {
    const scaledUsd = Math.round(trade.usdResult * scaling.multiplier);
    return {
      primary: formatBacktestSignedWholeDollar(scaledUsd),
      secondary: `${rText} × ${scaling.multiplier}`,
    };
  }
  return { primary: usdText, secondary: rText };
};

interface TradeSlotCardProps {
  trade: CompareTradeCardModel | null;
  pairIndex: number;
  side: CompareSideModel;
  otherSide: CompareSideModel;
  sideLetter: 'A' | 'B';
  tint: 'lavender' | 'peach' | 'blue';
  displayMode: CompareDisplayMode;
  density: CompareDensity;
  scaling: CompareScalingInfo;
  onOpenChart: (
    side: CompareSideModel,
    trade: CompareTradeCardModel,
    chart: TradeChartAttachment
  ) => void;
}

const TradeSlotCard: React.FC<TradeSlotCardProps> = React.memo(
  ({
    trade,
    pairIndex,
    side,
    otherSide,
    sideLetter,
    tint,
    displayMode,
    density,
    scaling,
    onOpenChart,
  }) => {
    const [noteExpanded, setNoteExpanded] = useState(false);
    const isCompact = density === 'compact';

    if (!trade) {
      const headline = side.noTrade
        ? `${side.shortRole} marked No trade (0R)`
        : side.tradesCount === 0 && side.kind === 'real' && pairIndex === 1
          ? 'No live trades on this day'
          : `${side.shortRole} took no trade #${pairIndex}`;

      const countLine = `${otherSide.shortRole} took ${otherSide.tradesCount}, ${side.shortRole} took ${side.tradesCount}`;

      // PHASE 1e: SLIM EMPTY CARD (~132px tall, NEVER stretches to filled card height)
      return (
        <div
          data-testid={`bt-compare-empty-slot-${sideLetter.toLowerCase()}-${pairIndex}`}
          className="w-full min-h-[124px] rounded-2xl border-2 border-dashed border-[#8B5E3C]/60 bg-[#FFFBF2] px-5 py-4 flex items-center justify-center gap-3.5 text-left"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#FFFDF7] border-2 border-dashed border-[#8B5E3C]/55 flex items-center justify-center text-[#8B5E3C] shrink-0">
            {side.noTrade ? (
              <SkipForward className="w-5 h-5" />
            ) : (
              <MinusCircle className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C]">
                {sideLetter} · {side.shortRole} #{pairIndex}
              </span>
            </div>
            <div className="text-[18px] font-extrabold text-[#5C3D2E] leading-snug">
              {headline}
            </div>
            <div className="text-[16px] font-bold text-[#8B5E3C] leading-snug">
              {side.noTrade && side.noTradeReason
                ? `Reason: ${side.noTradeReason}`
                : countLine}
            </div>
          </div>
        </div>
      );
    }

    const isWin = trade.outcome === 'win';
    const isLoss = trade.outcome === 'loss';
    const isBE = trade.outcome === 'breakeven';
    const resultText = formatTradeResultForMode({
      trade,
      sideLetter,
      displayMode,
      scaling,
    });

    const trimmedNote = (trade.note || '').trim();
    const isLongNote = isCompact
      ? trimmedNote.length > 100 || trimmedNote.split('\n').length > 2
      : trimmedNote.length > 140 || trimmedNote.split('\n').length > 3;

    const chartSlots: Array<{
      slot: 'entry' | 'result';
      label: string;
      chart: TradeChartAttachment | null;
    }> = [
      { slot: 'entry', label: 'ENTRY', chart: trade.entryChart },
      { slot: 'result', label: 'RESULT', chart: trade.resultChart },
    ];

    const resultPillToneClass = isWin
      ? 'bg-[#BFE3C0] text-[#14532d]'
      : isLoss
        ? 'bg-[#F5B8B0] text-[#7f1d1d]'
        : 'bg-[#F7E2A0] text-[#5C3D2E]';

    return (
      <article
        data-testid={`bt-compare-trade-${sideLetter.toLowerCase()}-${pairIndex}`}
        data-density={density}
        className="h-full rounded-2xl border-2 border-[#8B5E3C] bg-[#FFFDF7] flex flex-col overflow-hidden"
      >
        {/* Tinted Card Header Band */}
        <div
          className={`${isCompact ? 'px-3 py-2' : 'px-4 py-2.5'} border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0 ${headerTintBg(tint)}`}
        >
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="px-2 py-0.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] shrink-0">
              {sideLetter} · {side.shortRole}
            </span>
            <span className="font-heading text-[18px] font-bold text-[#5C3D2E] tabular-nums">
              #{trade.orderNumber}
            </span>
            {trade.direction ? (
              <span
                className={`px-2 py-0.5 rounded-xl border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase ${
                  trade.direction === 'long'
                    ? 'bg-[#BFE3C0] text-[#14532d]'
                    : 'bg-[#F5B8B0] text-[#7f1d1d]'
                }`}
              >
                {trade.direction}
              </span>
            ) : (
              <span
                data-testid={`bt-compare-direction-untracked-${sideLetter.toLowerCase()}-${pairIndex}`}
                className="px-2 py-0.5 rounded-xl border border-[#8B5E3C]/65 bg-[#F0DED4]/85 font-heading text-[16px] font-bold text-[#8B5E3C] whitespace-nowrap"
              >
                Direction not tracked
              </span>
            )}
            <span className="font-heading text-[17px] font-bold text-[#5C3D2E]">
              {trade.symbol}
            </span>
            {trade.sessionLabel && trade.sessionLabel !== '-' && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E]">
                {trade.sessionLabel}
              </span>
            )}
          </div>

          {/* Result Block: Compact = 28px R + 16px $ BESIDE it; Comfortable = 32px primary + 18px below */}
          {isCompact ? (
            <div
              data-testid={`bt-compare-trade-result-${sideLetter.toLowerCase()}-${pairIndex}`}
              className={`px-3 py-1 rounded-xl border-2 border-[#8B5E3C] inline-flex items-baseline gap-2 shrink-0 tabular-nums ${resultPillToneClass}`}
            >
              <span className="font-heading text-[28px] font-bold leading-none">
                {resultText.primary}
                {isBE ? ' (BE)' : ''}
              </span>
              <span className="text-[16px] font-extrabold opacity-90 leading-none">
                {resultText.secondary}
              </span>
            </div>
          ) : (
            <div
              data-testid={`bt-compare-trade-result-${sideLetter.toLowerCase()}-${pairIndex}`}
              className={`px-3 py-1.5 rounded-2xl border-2 border-[#8B5E3C] text-right shrink-0 tabular-nums ${resultPillToneClass}`}
            >
              <div className="font-heading text-[32px] font-bold leading-none">
                {resultText.primary}
                {isBE ? ' (BE)' : ''}
              </div>
              <div className="text-[18px] font-extrabold opacity-90 leading-tight mt-0.5">
                {resultText.secondary}
              </div>
            </div>
          )}
        </div>

        {/* Card Body: Comfortable = 16px pad, Compact = 12px pad */}
        <div
          className={`${isCompact ? 'p-3 gap-2.5' : 'p-4 gap-3'} flex-1 flex flex-col justify-between`}
        >
          <div className={isCompact ? 'space-y-1.5' : 'space-y-2.5'}>
            {/* Tags row: Compact = 28px chips, Comfortable = 32px chips (both 16px text!) */}
            <div className="flex flex-wrap items-center gap-1.5">
              {trade.management.map((mTag) => {
                const label = formatManagementTagDisplayLabel(mTag);
                return (
                  <span
                    key={mTag}
                    className={`${isCompact ? 'min-h-[28px] px-2.5 py-0.5' : 'min-h-[32px] px-3 py-1'} rounded-full border border-[#8B5E3C] text-[16px] font-extrabold inline-flex items-center leading-tight ${
                      isNoManagementTag(mTag)
                        ? 'bg-[#ece9f2] text-[#5C3D2E]'
                        : 'bg-[#DCEEF2] text-[#5C3D2E]'
                    }`}
                  >
                    {label}
                  </span>
                );
              })}
              {trade.tags.length === 0 ? (
                <span
                  className={`${isCompact ? 'min-h-[28px] px-2.5 py-0.5' : 'min-h-[32px] px-3 py-1'} rounded-full bg-[#BFE3C0]/80 border border-[#2F6B3A] text-[16px] font-extrabold text-[#14532d] inline-flex items-center leading-tight`}
                >
                  Clean trade
                </span>
              ) : (
                trade.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`${isCompact ? 'min-h-[28px] px-2.5 py-0.5' : 'min-h-[32px] px-3 py-1'} rounded-full border text-[16px] font-extrabold inline-flex items-center leading-tight ${
                      isMinorMistake(tag)
                        ? 'bg-[#F7E2A0] border-[#8B5E3C] text-[#5C3D2E]'
                        : 'bg-[#F8D0CC] border-[#9B2C20] text-[#7f1d1d]'
                    }`}
                  >
                    {tag}
                  </span>
                ))
              )}
            </div>

            {/* Note: 16px, line-height 1.5; Compact 2-line clamp, Comfortable 3-line clamp */}
            {trimmedNote.length > 0 && (
              <div className="flex items-start gap-2 text-[#5C3D2E]">
                <Quote
                  aria-hidden="true"
                  className="w-4 h-4 text-[#8B5E3C] mt-1 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p
                    className={`text-[16px] font-semibold leading-[1.45] m-0 break-words ${
                      noteExpanded
                        ? ''
                        : isCompact
                          ? 'line-clamp-2'
                          : 'line-clamp-3'
                    }`}
                  >
                    {trimmedNote}
                  </p>
                  {isLongNote && (
                    <button
                      type="button"
                      onClick={() => setNoteExpanded((v) => !v)}
                      aria-expanded={noteExpanded}
                      className="no-scale-active text-[16px] font-extrabold text-[#8B5E3C] hover:text-[#5C3D2E] underline cursor-pointer p-0 bg-transparent border-0"
                    >
                      {noteExpanded ? 'Less' : 'More'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Two 16:9 Chart Slots side-by-side (Compact caps each at max-w-[330px] so row <= 340px!) */}
          <div
            className={`grid grid-cols-1 min-[481px]:grid-cols-2 ${isCompact ? 'gap-2.5 max-w-[680px]' : 'gap-3'} pt-0.5`}
          >
            {chartSlots.map(({ slot, label, chart }) => {
              if (chart) {
                return (
                  <button
                    key={slot}
                    type="button"
                    data-testid={`bt-compare-chart-slot-${sideLetter.toLowerCase()}-${pairIndex}-${slot}`}
                    aria-label={`Open ${side.title} trade #${trade.orderNumber} ${label.toLowerCase()} chart`}
                    onClick={() => onOpenChart(side, trade, chart)}
                    className={`no-scale-active compare-chart-slot group relative w-full ${isCompact ? 'max-w-[330px]' : '2xl:min-w-[260px]'} aspect-[16/9] rounded-[12px] border-2 border-[#8B5E3C] bg-[#F0DED4] overflow-hidden p-0 text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5C3D2E]`}
                  >
                    <ChartImageSurface
                      chart={chart}
                      variant="thumb"
                      alt={`${side.title} trade #${trade.orderNumber} ${slot} chart`}
                      surfaceBgClass="bg-[#F0DED4]"
                      imgClassName="w-full h-full object-contain"
                    />
                    <span className="pointer-events-none absolute top-2 left-2 px-2.5 py-0.5 rounded-lg bg-[#5C3D2E] text-[#FFFBF2] font-heading text-[16px] font-bold uppercase leading-tight">
                      {label}
                    </span>
                    <span
                      aria-hidden="true"
                      className="compare-chart-magnifier pointer-events-none absolute bottom-2 right-2 px-2.5 py-1 rounded-xl bg-[#5C3D2E] text-[#FFFBF2] text-[16px] font-extrabold inline-flex items-center gap-1.5"
                    >
                      <Search className="w-4 h-4" />
                      <span>View</span>
                    </span>
                  </button>
                );
              }
              return (
                <div
                  key={slot}
                  data-testid={`bt-compare-no-chart-${sideLetter.toLowerCase()}-${pairIndex}-${slot}`}
                  className={`relative w-full ${isCompact ? 'max-w-[330px]' : '2xl:min-w-[260px]'} aspect-[16/9] rounded-[12px] border-2 border-dashed border-[#8B5E3C]/55 bg-[#FFFBF2] flex flex-col items-center justify-center gap-1 text-[#8B5E3C]`}
                >
                  <span className="absolute top-2 left-2 px-2.5 py-0.5 rounded-lg bg-[#5C3D2E]/85 text-[#FFFBF2] font-heading text-[16px] font-bold uppercase leading-tight">
                    {label}
                  </span>
                  <ImageIcon className="w-5 h-5 opacity-65 mt-4" />
                  <span className="text-[16px] font-extrabold">No chart</span>
                </div>
              );
            })}
          </div>
        </div>
      </article>
    );
  }
);

TradeSlotCard.displayName = 'TradeSlotCard';

interface PairRowProps {
  pair: CompareTradePair;
  pairIdx0: number;
  sideA: CompareSideModel;
  sideB: CompareSideModel;
  tintA: 'lavender' | 'peach' | 'blue';
  tintB: 'lavender' | 'peach' | 'blue';
  displayMode: CompareDisplayMode;
  density: CompareDensity;
  scaling: CompareScalingInfo;
  onCompareChartsPair: (pairIndex0Based: number) => void;
  onOpenChart: (
    side: CompareSideModel,
    trade: CompareTradeCardModel,
    chart: TradeChartAttachment
  ) => void;
}

const ComparePairRow: React.FC<PairRowProps> = React.memo(
  ({
    pair,
    pairIdx0,
    sideA,
    sideB,
    tintA,
    tintB,
    displayMode,
    density,
    scaling,
    onCompareChartsPair,
    onOpenChart,
  }) => {
    const pairHasChart =
      Boolean(pair.tradeA?.entryChart || pair.tradeA?.resultChart) ||
      Boolean(pair.tradeB?.entryChart || pair.tradeB?.resultChart);

    const isPaired = Boolean(pair.tradeA && pair.tradeB);
    const usdDiffText = computePairUsdDiffForMode(pair, displayMode, scaling);

    let pillBgClass = 'bg-[#F0DED4] border-[#8B5E3C] text-[#5C3D2E]';
    let pillPrimary = 'Unpaired';
    if (isPaired && pair.rDiffBMinusA !== null) {
      if (Math.abs(pair.rDiffBMinusA) < 0.01) {
        pillPrimary = '= Same';
      } else if (pair.rDiffBMinusA > 0) {
        pillBgClass = 'bg-[#BFE3C0] border-[#2F6B3A] text-[#14532d]';
        pillPrimary = `↑ ${Math.abs(pair.rDiffBMinusA).toFixed(2)}R better`;
      } else {
        pillBgClass = 'bg-[#F5B8B0] border-[#9B2C20] text-[#7f1d1d]';
        pillPrimary = `↓ ${Math.abs(pair.rDiffBMinusA).toFixed(2)}R worse`;
      }
    }

    return (
      <div
        id={`compare-pair-${pair.index}`}
        data-pair-index={pair.index}
        data-unpaired={isPaired ? 'false' : 'true'}
        data-testid={`bt-compare-pair-row-${pair.index}`}
        style={{ animationDelay: `${Math.min(pairIdx0, 5) * 35}ms` }}
        className="compare-stagger-in compare-pair-row-grid scroll-mt-[76px]"
      >
        {/* Side A Card */}
        <div className={isPaired ? 'flex flex-col' : 'flex flex-col justify-center'}>
          <TradeSlotCard
            trade={pair.tradeA}
            pairIndex={pair.index}
            side={sideA}
            otherSide={sideB}
            sideLetter="A"
            tint={tintA}
            displayMode={displayMode}
            density={density}
            scaling={scaling}
            onOpenChart={onOpenChart}
          />
        </div>

        {/* Center Connector Column (168px wide desktop, horizontal strip on tablet/phone) */}
        <div className="relative flex lg:flex-col items-center justify-between lg:justify-center gap-2 px-3 py-2 lg:px-1 lg:py-2 rounded-2xl lg:rounded-none bg-[#FFFBF2] lg:bg-transparent border-2 lg:border-0 border-dashed border-[#8B5E3C]/50 self-stretch">
          <div
            aria-hidden="true"
            className="hidden lg:block absolute inset-y-2 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-[#8B5E3C]/45 pointer-events-none"
          />

          <span className="relative z-10 px-3 py-0.5 rounded-full bg-[#F0DED4] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] tabular-nums shrink-0">
            #{pair.index}
          </span>

          <div
            data-testid={`bt-compare-pair-diff-${pair.index}`}
            className={`relative z-10 px-3 py-1.5 rounded-xl border-2 text-center font-extrabold text-[16px] leading-tight tabular-nums whitespace-nowrap ${pillBgClass}`}
          >
            <div className="whitespace-nowrap">{pillPrimary}</div>
            {usdDiffText && (
              <div className="text-[16px] font-bold opacity-90 mt-0.5 whitespace-nowrap">
                {usdDiffText}
              </div>
            )}
          </div>

          {pairHasChart && (
            <button
              type="button"
              data-testid={`bt-compare-charts-pair-${pair.index}`}
              onClick={() => onCompareChartsPair(pairIdx0)}
              aria-label={`Compare Pair #${pair.index} charts side by side`}
              className="relative z-10 no-scale-active touch-btn min-h-[48px] lg:min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[#E2DCEB] hover:bg-[#d5cce4] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <Columns2 className="w-4 h-4 shrink-0" />
              <span>Charts</span>
            </button>
          )}
        </div>

        {/* Side B Card */}
        <div className={isPaired ? 'flex flex-col' : 'flex flex-col justify-center'}>
          <TradeSlotCard
            trade={pair.tradeB}
            pairIndex={pair.index}
            side={sideB}
            otherSide={sideA}
            sideLetter="B"
            tint={tintB}
            displayMode={displayMode}
            density={density}
            scaling={scaling}
            onOpenChart={onOpenChart}
          />
        </div>
      </div>
    );
  }
);

ComparePairRow.displayName = 'ComparePairRow';

export const CompareTradePairs: React.FC<CompareTradePairsProps> = React.memo(
  ({
    selectedDate,
    selectedSymbol,
    sideA,
    sideB,
    tintA,
    tintB,
    pairs,
    displayMode,
    density,
    scaling,
    onCompareChartsPair,
    onAddAnotherAttempt,
    onOpenViewerItems,
  }) => {
    const [showAllPairs, setShowAllPairs] = useState(false);
    const [activePairNumber, setActivePairNumber] = useState<number>(1);
    const pairsContainerRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      setShowAllPairs(false);
      setActivePairNumber(pairs[0]?.index ?? 1);
    }, [selectedDate, sideA.optionId, sideB.optionId, pairs]);

    // Highlight active pair chip in Pair Navigator as user scrolls
    useEffect(() => {
      const container = pairsContainerRef.current;
      if (!container || pairs.length === 0 || typeof IntersectionObserver === 'undefined') {
        return;
      }
      const scrollRoot = container.closest(
        '[data-testid="backtest-page-root"]'
      ) as Element | null;
      const rowNodes = Array.from(
        container.querySelectorAll<HTMLElement>('[data-pair-index]')
      );
      if (rowNodes.length === 0) return;

      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              const idx = Number(
                (entry.target as HTMLElement).getAttribute('data-pair-index')
              );
              if (Number.isFinite(idx) && idx > 0) {
                setActivePairNumber(idx);
              }
            }
          }
        },
        {
          root: scrollRoot,
          rootMargin: '-90px 0px -60% 0px',
          threshold: 0,
        }
      );

      for (const el of rowNodes) observer.observe(el);
      return () => observer.disconnect();
    }, [pairs, showAllPairs, density]);

    const handleJumpToPair = useCallback((pairIndex1Based: number) => {
      if (pairIndex1Based > INITIAL_VISIBLE_PAIRS) {
        setShowAllPairs(true);
      }
      setActivePairNumber(pairIndex1Based);
      const prefersReduced =
        typeof window !== 'undefined' &&
        Boolean(
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        );
      window.requestAnimationFrame(() => {
        const el = document.getElementById(`compare-pair-${pairIndex1Based}`);
        el?.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'start',
        });
      });
    }, []);

    const handleOpenChart = useCallback(
      (
        side: CompareSideModel,
        trade: CompareTradeCardModel,
        chart: TradeChartAttachment
      ) => {
        onOpenViewerItems({
          dateIso: selectedDate,
          symbol: selectedSymbol,
          attemptId: side.kind === 'attempt' ? side.optionId : '',
          items: side.viewerItems,
          initialTradeId: trade.viewerTrade.id,
          initialSlot: chart.slot,
          isReadOnlyJournal: side.kind === 'real',
        });
      },
      [onOpenViewerItems, selectedDate, selectedSymbol]
    );

    const anyChartAcrossPairs = pairs.some(
      (p) =>
        Boolean(p.tradeA?.entryChart || p.tradeA?.resultChart) ||
        Boolean(p.tradeB?.entryChart || p.tradeB?.resultChart)
    );

    const firstPairWithChartIdx = pairs.findIndex(
      (p) =>
        Boolean(p.tradeA?.entryChart || p.tradeA?.resultChart) ||
        Boolean(p.tradeB?.entryChart || p.tradeB?.resultChart)
    );

    const visiblePairs = showAllPairs
      ? pairs
      : pairs.slice(0, INITIAL_VISIBLE_PAIRS);
    const hiddenCount = Math.max(0, pairs.length - visiblePairs.length);
    const isCompact = density === 'compact';

    return (
      <section
        aria-label="Matched trade pairs"
        data-testid="bt-compare-pairs-panel"
        className="paper-sheet overflow-hidden"
      >
        {/* 48px Section Header Bar */}
        <div className="min-h-[48px] px-4 py-2 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
            <h3 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
              TRADE PAIRS ({pairs.length})
            </h3>
            <span className="text-[16px] font-bold text-[#8B5E3C]">
              Trade #1 on each side, compared.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {anyChartAcrossPairs && (
              <button
                type="button"
                data-testid="bt-compare-charts-header-btn"
                onClick={() =>
                  onCompareChartsPair(
                    firstPairWithChartIdx >= 0 ? firstPairWithChartIdx : 0
                  )
                }
                aria-label="Compare charts side by side"
                className="no-scale-active touch-btn min-h-[40px] px-3.5 rounded-xl bg-[#E2DCEB] hover:bg-[#d6cde5] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Columns2 className="w-4 h-4" />
                <span>Compare charts</span>
              </button>
            )}
            {sideA.kind === 'attempt' && sideB.tradesCount === 0 && (
              <button
                type="button"
                onClick={() => onAddAnotherAttempt(selectedDate, selectedSymbol)}
                aria-label="Add another practice attempt"
                className="no-scale-active touch-btn min-h-[40px] px-3.5 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add attempt</span>
              </button>
            )}
          </div>
        </div>

        {/* PHASE 1d: PAIR NAVIGATOR CHIPS (44px tall, wrapping, arrow + words, highlights active pair) */}
        {pairs.length > 0 && (
          <nav
            aria-label="Jump to trade pair"
            data-testid="bt-compare-pair-navigator"
            className="px-4 py-2 bg-[#FAF4E8] border-b-2 border-[#8B5E3C]/35 flex flex-wrap items-center gap-2"
          >
            {pairs.map((pair) => {
              const isActive = activePairNumber === pair.index;
              const chipText = formatPairNavigatorChipText(
                pair,
                displayMode,
                scaling
              );
              const isPaired = Boolean(pair.tradeA && pair.tradeB);
              const toneClass = !isPaired
                ? 'bg-[#F0DED4] text-[#5C3D2E]'
                : pair.tone === 'good'
                  ? 'bg-[#BFE3C0]/75 text-[#14532d]'
                  : pair.tone === 'bad'
                    ? 'bg-[#F5B8B0]/75 text-[#7f1d1d]'
                    : 'bg-[#F0DED4] text-[#5C3D2E]';
              return (
                <button
                  key={pair.index}
                  type="button"
                  data-testid={`bt-compare-nav-pair-${pair.index}`}
                  aria-current={isActive ? 'true' : undefined}
                  aria-label={`Jump to pair ${pair.index}: ${chipText}`}
                  onClick={() => handleJumpToPair(pair.index)}
                  className={`no-scale-active min-h-[44px] px-3.5 py-1.5 rounded-xl text-[16px] font-extrabold tabular-nums whitespace-nowrap cursor-pointer transition-colors ${toneClass} ${
                    isActive
                      ? 'border-2 border-[#5C3D2E] ring-2 ring-[#5C3D2E]/30'
                      : 'border border-[#8B5E3C] opacity-85 hover:opacity-100'
                  }`}
                >
                  {chipText}
                </button>
              );
            })}
          </nav>
        )}

        {/* Pairs List (opacity-only transition on density change, NO inner scroll box) */}
        <div
          key={density}
          ref={pairsContainerRef}
          className={`compare-density-fade ${isCompact ? 'p-3 space-y-3' : 'p-4 space-y-4'}`}
        >
          {pairs.length === 0 ? (
            <div
              data-testid="bt-compare-no-trades-both"
              className="p-8 rounded-2xl border-2 border-dashed border-[#8B5E3C]/50 bg-[#FFFBF2] text-center space-y-2"
            >
              <div className="font-heading text-[20px] font-bold uppercase text-[#5C3D2E]">
                No trades on either side
              </div>
              <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                {sideA.noTrade || sideB.noTrade
                  ? 'Marked as a no-trade day (0R). Pick another date above to compare trades.'
                  : `No trades were logged for ${selectedDate}.`}
              </p>
            </div>
          ) : (
            <>
              {visiblePairs.map((pair, idx) => (
                <ComparePairRow
                  key={`${sideA.optionId}-${sideB.optionId}-pair-${pair.index}`}
                  pair={pair}
                  pairIdx0={idx}
                  sideA={sideA}
                  sideB={sideB}
                  tintA={tintA}
                  tintB={tintB}
                  displayMode={displayMode}
                  density={density}
                  scaling={scaling}
                  onCompareChartsPair={onCompareChartsPair}
                  onOpenChart={handleOpenChart}
                />
              ))}

              {hiddenCount > 0 && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    data-testid="bt-compare-show-more-pairs"
                    onClick={() => setShowAllPairs(true)}
                    className="no-scale-active touch-btn min-h-[48px] px-6 rounded-xl bg-[#FFFBF2] hover:bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <ChevronDown className="w-5 h-5" />
                    <span>
                      Show {hiddenCount} more{' '}
                      {hiddenCount === 1 ? 'pair' : 'pairs'}
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    );
  }
);

CompareTradePairs.displayName = 'CompareTradePairs';
