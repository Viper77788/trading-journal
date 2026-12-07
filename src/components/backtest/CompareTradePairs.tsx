import React, { useState, useEffect } from 'react';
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
  CompareDisplayMode,
  CompareScalingInfo,
  CompareSideModel,
  CompareTradeCardModel,
  CompareTradePair,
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
  // SCALED mode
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

function computePairUsdDiffText(
  pair: CompareTradePair,
  displayMode: CompareDisplayMode,
  scaling: CompareScalingInfo
): string | null {
  if (displayMode === 'r' || !pair.tradeA || !pair.tradeB) return null;
  let usdA = pair.tradeA.usdResult;
  let usdB = pair.tradeB.usdResult;
  if (displayMode === 'scaled' && scaling.canScale) {
    if (scaling.scaledSide === 'A') {
      usdA = Math.round(usdA * scaling.multiplier);
    } else if (scaling.scaledSide === 'B') {
      usdB = Math.round(usdB * scaling.multiplier);
    }
  }
  const diff = Math.round(usdB - usdA);
  if (diff === 0) return '$0';
  return formatBacktestSignedWholeDollar(diff);
}

interface TradeSlotCardProps {
  trade: CompareTradeCardModel | null;
  pairIndex: number;
  side: CompareSideModel;
  otherSide: CompareSideModel;
  sideLetter: 'A' | 'B';
  tint: 'lavender' | 'peach' | 'blue';
  displayMode: CompareDisplayMode;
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
    scaling,
    onOpenChart,
  }) => {
    const [noteExpanded, setNoteExpanded] = useState(false);

    if (!trade) {
      const headline = side.noTrade
        ? `${side.shortRole} marked No trade (0R)`
        : side.tradesCount === 0 && side.kind === 'real' && pairIndex === 1
          ? 'No live trades on this day'
          : `${side.shortRole} took no trade #${pairIndex}`;

      const countLine = `${otherSide.shortRole} took ${otherSide.tradesCount}, ${side.shortRole} took ${side.tradesCount}`;

      return (
        <div
          data-testid={`bt-compare-empty-slot-${sideLetter.toLowerCase()}-${pairIndex}`}
          className="h-full min-h-[240px] rounded-2xl border-2 border-dashed border-[#8B5E3C]/55 bg-[#FFFBF2] flex flex-col overflow-hidden"
        >
          <div
            className={`px-5 py-2.5 border-b-2 border-dashed border-[#8B5E3C]/45 flex items-center justify-between gap-2 ${headerTintBg(tint)}/55`}
          >
            <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E]">
              {sideLetter} · {side.shortRole}
            </span>
            <span className="text-[16px] font-bold text-[#8B5E3C]">
              #{pairIndex}
            </span>
          </div>

          <div className="flex-1 p-6 flex flex-col items-center justify-center text-center gap-2">
            <div className="w-12 h-12 rounded-2xl bg-[#FFFDF7] border-2 border-dashed border-[#8B5E3C]/55 flex items-center justify-center text-[#8B5E3C]">
              {side.noTrade ? (
                <SkipForward className="w-6 h-6" />
              ) : (
                <MinusCircle className="w-6 h-6" />
              )}
            </div>
            <div className="text-[18px] font-extrabold text-[#5C3D2E]">
              {headline}
            </div>
            <div className="text-[16px] font-bold text-[#8B5E3C]">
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
    const isLongNote =
      trimmedNote.length > 140 || trimmedNote.split('\n').length > 3;

    const chartSlots: Array<{
      slot: 'entry' | 'result';
      label: string;
      chart: TradeChartAttachment | null;
    }> = [
      { slot: 'entry', label: 'ENTRY', chart: trade.entryChart },
      { slot: 'result', label: 'RESULT', chart: trade.resultChart },
    ];

    return (
      <article
        data-testid={`bt-compare-trade-${sideLetter.toLowerCase()}-${pairIndex}`}
        className="h-full rounded-2xl border-2 border-[#8B5E3C] bg-[#FFFDF7] flex flex-col overflow-hidden"
      >
        {/* Tinted Card Header Band (lavender / peach / blue) */}
        <div
          className={`px-5 py-3.5 border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3 shrink-0 ${headerTintBg(tint)}`}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="px-2.5 py-1 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] shrink-0">
              {sideLetter} · {side.shortRole}
            </span>
            <span className="font-heading text-[20px] font-bold text-[#5C3D2E] tabular-nums">
              #{trade.orderNumber}
            </span>
            {trade.direction ? (
              <span
                className={`px-2.5 py-0.5 rounded-xl border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase ${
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
                className="px-2.5 py-0.5 rounded-xl border border-[#8B5E3C]/65 bg-[#F0DED4]/85 font-heading text-[16px] font-bold text-[#8B5E3C] whitespace-nowrap"
              >
                Direction not tracked
              </span>
            )}
            <span className="font-heading text-[18px] font-bold text-[#5C3D2E]">
              {trade.symbol}
            </span>
            {trade.sessionLabel && trade.sessionLabel !== '-' && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E]">
                {trade.sessionLabel}
              </span>
            )}
          </div>

          {/* Big Result Block: 32px bold primary + 18px secondary */}
          <div
            data-testid={`bt-compare-trade-result-${sideLetter.toLowerCase()}-${pairIndex}`}
            className={`px-3.5 py-2 rounded-2xl border-2 border-[#8B5E3C] text-right shrink-0 tabular-nums ${
              isWin
                ? 'bg-[#BFE3C0] text-[#14532d]'
                : isLoss
                  ? 'bg-[#F5B8B0] text-[#7f1d1d]'
                  : 'bg-[#F7E2A0] text-[#5C3D2E]'
            }`}
          >
            <div className="font-heading text-[32px] font-bold leading-none">
              {resultText.primary}
              {isBE ? ' (BE)' : ''}
            </div>
            <div className="text-[18px] font-extrabold opacity-90 leading-tight mt-0.5">
              {resultText.secondary}
            </div>
          </div>
        </div>

        {/* Card Body (20px padding): Tags -> Note -> Two 16:9 Chart Slots */}
        <div className="p-5 flex-1 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            {/* Tags row: 32px tall chips, 16px text, wrap cleanly (no truncation) */}
            <div className="flex flex-wrap items-center gap-2">
              {trade.management.map((mTag) => (
                <span
                  key={mTag}
                  className={`min-h-[32px] px-3 py-1 rounded-full border border-[#8B5E3C] text-[16px] font-extrabold inline-flex items-center leading-tight ${
                    isNoManagementTag(mTag)
                      ? 'bg-[#ece9f2] text-[#5C3D2E]'
                      : 'bg-[#DCEEF2] text-[#5C3D2E]'
                  }`}
                >
                  {formatManagementTagDisplayLabel(mTag)}
                </span>
              ))}
              {trade.tags.length === 0 ? (
                <span className="min-h-[32px] px-3 py-1 rounded-full bg-[#BFE3C0]/80 border border-[#2F6B3A] text-[16px] font-extrabold text-[#14532d] inline-flex items-center leading-tight">
                  Clean trade
                </span>
              ) : (
                trade.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`min-h-[32px] px-3 py-1 rounded-full border text-[16px] font-extrabold inline-flex items-center leading-tight ${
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

            {/* Note: 16px, line-height 1.5, 3-line clamp + More toggle, quote icon; omitted if empty */}
            {trimmedNote.length > 0 && (
              <div className="flex items-start gap-2.5 text-[#5C3D2E]">
                <Quote
                  aria-hidden="true"
                  className="w-4 h-4 text-[#8B5E3C] mt-1.5 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <p
                    className={`text-[16px] font-semibold leading-[1.5] m-0 break-words ${
                      noteExpanded ? '' : 'line-clamp-3'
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

          {/* Two 16:9 Chart Slots side-by-side (2 cols tablet/desktop, 1 col <= 480px) */}
          <div className="grid grid-cols-1 min-[481px]:grid-cols-2 gap-3 pt-1">
            {chartSlots.map(({ slot, label, chart }) => {
              if (chart) {
                return (
                  <button
                    key={slot}
                    type="button"
                    data-testid={`bt-compare-chart-slot-${sideLetter.toLowerCase()}-${pairIndex}-${slot}`}
                    aria-label={`Open ${side.title} trade #${trade.orderNumber} ${label.toLowerCase()} chart`}
                    onClick={() => onOpenChart(side, trade, chart)}
                    className="no-scale-active compare-chart-slot group relative w-full 2xl:min-w-[260px] aspect-[16/9] rounded-[12px] border-2 border-[#8B5E3C] bg-[#F0DED4] overflow-hidden p-0 text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5C3D2E]"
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
                  className="relative w-full 2xl:min-w-[260px] aspect-[16/9] rounded-[12px] border-2 border-dashed border-[#8B5E3C]/55 bg-[#FFFBF2] flex flex-col items-center justify-center gap-1.5 text-[#8B5E3C]"
                >
                  <span className="absolute top-2 left-2 px-2.5 py-0.5 rounded-lg bg-[#5C3D2E]/85 text-[#FFFBF2] font-heading text-[16px] font-bold uppercase leading-tight">
                    {label}
                  </span>
                  <ImageIcon className="w-6 h-6 opacity-65 mt-4" />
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
    scaling,
    onCompareChartsPair,
    onOpenChart,
  }) => {
    const pairHasChart =
      Boolean(pair.tradeA?.entryChart || pair.tradeA?.resultChart) ||
      Boolean(pair.tradeB?.entryChart || pair.tradeB?.resultChart);

    const isPaired = Boolean(pair.tradeA && pair.tradeB);
    const usdDiffText = computePairUsdDiffText(pair, displayMode, scaling);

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
        data-testid={`bt-compare-pair-row-${pair.index}`}
        style={{ animationDelay: `${Math.min(pairIdx0, 5) * 40}ms` }}
        className="compare-stagger-in compare-pair-row-grid"
      >
        {/* Side A Card */}
        <div className="flex flex-col">
          <TradeSlotCard
            trade={pair.tradeA}
            pairIndex={pair.index}
            side={sideA}
            otherSide={sideB}
            sideLetter="A"
            tint={tintA}
            displayMode={displayMode}
            scaling={scaling}
            onOpenChart={onOpenChart}
          />
        </div>

        {/* Center Connector Column (132px vertical on desktop, horizontal strip on tablet/phone) */}
        <div className="relative flex lg:flex-col items-center justify-between lg:justify-center gap-2.5 px-3 py-2.5 lg:px-1 lg:py-3 rounded-2xl lg:rounded-none bg-[#FFFBF2] lg:bg-transparent border-2 lg:border-0 border-dashed border-[#8B5E3C]/50">
          {/* Vertical dashed line behind desktop badges */}
          <div
            aria-hidden="true"
            className="hidden lg:block absolute inset-y-2 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-[#8B5E3C]/45 pointer-events-none"
          />

          <span className="relative z-10 px-3 py-1 rounded-full bg-[#F0DED4] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] tabular-nums shrink-0">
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
              className="relative z-10 no-scale-active touch-btn min-h-[48px] lg:min-h-[44px] px-3 py-1.5 rounded-xl bg-[#E2DCEB] hover:bg-[#d5cce4] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <Columns2 className="w-4 h-4 shrink-0" />
              <span>Charts</span>
            </button>
          )}
        </div>

        {/* Side B Card */}
        <div className="flex flex-col">
          <TradeSlotCard
            trade={pair.tradeB}
            pairIndex={pair.index}
            side={sideB}
            otherSide={sideA}
            sideLetter="B"
            tint={tintB}
            displayMode={displayMode}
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
    scaling,
    onCompareChartsPair,
    onAddAnotherAttempt,
    onOpenViewerItems,
  }) => {
    const [showAllPairs, setShowAllPairs] = useState(false);

    useEffect(() => {
      setShowAllPairs(false);
    }, [selectedDate, sideA.optionId, sideB.optionId]);

    const handleOpenChart = (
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
    };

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

    return (
      <section
        aria-label="Matched trade pairs"
        data-testid="bt-compare-pairs-panel"
        className="paper-sheet overflow-hidden"
      >
        {/* Section Header Bar */}
        <div className="px-5 py-3.5 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
            <h3 className="font-heading text-[20px] font-bold uppercase text-[#5C3D2E] m-0">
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
                className="no-scale-active touch-btn min-h-[44px] px-4 rounded-xl bg-[#E2DCEB] hover:bg-[#d6cde5] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer transition-colors"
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
                className="no-scale-active touch-btn min-h-[44px] px-4 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add attempt</span>
              </button>
            )}
          </div>
        </div>

        {/* Pairs List (NO inner scroll box — normal page flow, 20px row gap) */}
        <div className="p-4 sm:p-5 space-y-5">
          {pairs.length === 0 ? (
            <div
              data-testid="bt-compare-no-trades-both"
              className="p-10 rounded-2xl border-2 border-dashed border-[#8B5E3C]/50 bg-[#FFFBF2] text-center space-y-2"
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
