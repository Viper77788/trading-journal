import React from 'react';
import { Columns2, Image as ImageIcon, Plus, SkipForward } from 'lucide-react';
import {
  CompareDisplayMode,
  CompareScalingInfo,
  CompareSideModel,
  CompareTradeCardModel,
  CompareTradePair,
} from '../../utils/compareEngine';
import {
  NO_MANAGEMENT_DISPLAY_LABEL,
  isNoManagementTag,
} from '../../types/backtest';
import { TradeChartAttachment, TradeChartSlot } from '../../types/trade';
import { isMinorMistake } from '../../utils/calculations';
import {
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
} from '../../utils/backtestCalculations';
import { ChartThumb } from '../ChartThumbnail';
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

const sideBadgeTint = (tint: 'lavender' | 'peach' | 'blue'): string => {
  if (tint === 'peach') return 'bg-[#F2D29B] border-[#8B5E3C] text-[#5C3D2E]';
  if (tint === 'blue') return 'bg-[#DCEEF2] border-[#8B5E3C] text-[#5C3D2E]';
  return 'bg-[#E2DCEB] border-[#8B5E3C] text-[#5C3D2E]';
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
  // scaled mode
  const isScaled = scaling.canScale && scaling.scaledSide === sideLetter;
  if (isScaled) {
    const scaledUsd = Math.round(trade.usdResult * scaling.multiplier);
    return {
      primary: formatBacktestSignedWholeDollar(scaledUsd),
      secondary: `${rText} · ×${scaling.multiplier}`,
    };
  }
  return { primary: usdText, secondary: rText };
};

interface TradeSlotCardProps {
  trade: CompareTradeCardModel | null;
  pairIndex: number;
  side: CompareSideModel;
  sideLetter: 'A' | 'B';
  tint: 'lavender' | 'peach' | 'blue';
  displayMode: CompareDisplayMode;
  scaling: CompareScalingInfo;
  selectedDate: string;
  selectedSymbol: string;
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
    sideLetter,
    tint,
    displayMode,
    scaling,
    onOpenChart,
  }) => {
    if (!trade) {
      const emptyMessage = side.noTrade
        ? `${side.title}: No trade marked (0R)`
        : side.tradesCount === 0
          ? side.kind === 'real'
            ? 'No live trades on this day'
            : 'No practice trades on this day'
          : `No trade #${pairIndex} on ${side.title}`;

      return (
        <div
          data-testid={`bt-compare-empty-slot-${sideLetter.toLowerCase()}-${pairIndex}`}
          className="h-full min-h-[168px] p-4 rounded-xl border-2 border-dashed border-[#8B5E3C]/50 bg-[#FFFBF2]/75 flex flex-col items-center justify-center text-center gap-1.5"
        >
          <span
            className={`px-2 py-0.5 rounded-md border font-heading text-[11.5px] font-bold uppercase ${sideBadgeTint(tint)}`}
          >
            {sideLetter} · {side.title}
          </span>
          {side.noTrade && (
            <span className="inline-flex items-center gap-1 text-[13px] font-extrabold text-[#5C3D2E]">
              <SkipForward className="w-3.5 h-3.5" />
              <span>Sat on hands</span>
            </span>
          )}
          <span className="text-[15px] font-extrabold text-[#8B5E3C]">
            {emptyMessage}
          </span>
          {side.noTrade && side.noTradeReason && (
            <span className="text-[13px] font-bold text-[#8B5E3C]">
              Reason: {side.noTradeReason}
            </span>
          )}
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
        className="compare-card-lift h-full p-2.5 rounded-xl border-2 border-[#8B5E3C] bg-[#FFFDF7] flex flex-col justify-between gap-2"
      >
        <div className="space-y-1.5">
          {/* Header row: side tag + trade # + direction + symbol + session + result pill */}
          <div className="flex items-start justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1 min-w-0">
              <span
                className={`px-1.5 py-0.5 rounded-md border font-heading text-[11.5px] font-bold uppercase shrink-0 ${sideBadgeTint(tint)}`}
              >
                {sideLetter}
              </span>
              <span className="font-heading text-[15.5px] font-bold text-[#5C3D2E] tabular-nums">
                #{trade.orderNumber}
              </span>
              {trade.direction && (
                <span
                  className={`px-1.5 py-0.5 rounded-md border border-[#8B5E3C] text-[11.5px] font-extrabold uppercase ${
                    trade.direction === 'long'
                      ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                      : 'bg-[#F5B8B0] text-[#9B2C20]'
                  }`}
                >
                  {trade.direction}
                </span>
              )}
              <span className="font-heading text-[14.5px] font-bold text-[#5C3D2E]">
                {trade.symbol}
              </span>
              {trade.sessionLabel && trade.sessionLabel !== '-' && (
                <span className="px-2 py-0.5 rounded-full bg-[#E2DCEB]/70 border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]">
                  {trade.sessionLabel}
                </span>
              )}
            </div>

            <div
              className={`px-2 py-0.5 rounded-lg border border-[#8B5E3C] text-right shrink-0 tabular-nums ${
                isWin
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : isLoss
                    ? 'bg-[#F5B8B0] text-[#9B2C20]'
                    : 'bg-[#F7E2A0]/80 text-[#5C3D2E]'
              }`}
            >
              <div className="text-[14.5px] font-extrabold leading-tight">
                {resultText.primary}
                {isBE ? ' (BE)' : ''}
              </div>
              <div className="text-[11.5px] font-bold opacity-85 leading-tight">
                {resultText.secondary}
              </div>
            </div>
          </div>

          {/* Tags row: management + discipline/mistakes */}
          <div className="flex flex-wrap items-center gap-1">
            {trade.management.map((mTag) => (
              <span
                key={mTag}
                className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12px] font-extrabold ${
                  isNoManagementTag(mTag)
                    ? 'bg-[#ece9f2] text-[#5C3D2E]'
                    : 'bg-[#DCEEF2] text-[#5C3D2E]'
                }`}
              >
                {isNoManagementTag(mTag) ? NO_MANAGEMENT_DISPLAY_LABEL : mTag}
              </span>
            ))}
            {trade.tags.length === 0 ? (
              <span className="px-2 py-0.5 rounded-full bg-[#BFE3C0]/75 border border-[#8B5E3C] text-[12px] font-extrabold text-[#2F6B3A]">
                Clean trade
              </span>
            ) : (
              trade.tags.map((tag) => (
                <span
                  key={tag}
                  className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12px] font-extrabold ${
                    isMinorMistake(tag)
                      ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                      : 'bg-[#F8D0CC] text-[#9B2C20]'
                  }`}
                >
                  {tag}
                </span>
              ))
            )}
          </div>

          {trade.note && (
            <p className="text-[14px] font-semibold text-[#5C3D2E] m-0 break-words leading-snug">
              {trade.note}
            </p>
          )}
        </div>

        {/* Always 2 uniform labelled chart slots: ENTRY + RESULT */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          {chartSlots.map(({ slot, label, chart }) => {
            if (chart) {
              return (
                <div key={slot} className="w-full min-w-0">
                  <ChartThumb
                    chart={chart}
                    showSlotPill={true}
                    onClick={() => onOpenChart(side, trade, chart)}
                  />
                </div>
              );
            }
            return (
              <div
                key={slot}
                data-testid={`bt-compare-no-chart-${sideLetter.toLowerCase()}-${pairIndex}-${slot}`}
                className="relative aspect-[16/10] w-full rounded-xl border-2 border-dashed border-[#8B5E3C]/40 bg-[#FFFBF2] flex flex-col items-center justify-center gap-0.5 text-[#8B5E3C]"
              >
                <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-[#E2DCEB]/70 border border-[#8B5E3C]/50 font-heading text-[10px] font-bold uppercase text-[#5C3D2E]">
                  {label}
                </span>
                <ImageIcon className="w-4 h-4 opacity-60 mt-2" />
                <span className="text-[12px] font-bold">No chart</span>
              </div>
            );
          })}
        </div>
      </article>
    );
  }
);

TradeSlotCard.displayName = 'TradeSlotCard';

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

    return (
      <section
        aria-label="Matched trade pairs"
        data-testid="bt-compare-pairs-panel"
        className="paper-sheet flex flex-col min-h-0 overflow-hidden"
      >
        {/* Header Bar */}
        <div className="px-3.5 py-2 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] m-0">
              TRADE PAIRS ({pairs.length})
            </h3>
            <span className="text-[13px] font-bold text-[#8B5E3C] hidden sm:inline">
              Matched #1 vs #1 on {selectedDate}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {anyChartAcrossPairs && (
              <button
                type="button"
                data-testid="bt-compare-charts-header-btn"
                onClick={() =>
                  onCompareChartsPair(
                    firstPairWithChartIdx >= 0 ? firstPairWithChartIdx : 0
                  )
                }
                className="no-scale-active touch-btn h-[34px] px-3 rounded-lg bg-[#E2DCEB] hover:bg-[#d6cde5] border border-[#5C3D2E] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>Compare charts</span>
              </button>
            )}
            {sideA.kind === 'attempt' && sideB.tradesCount === 0 && (
              <button
                type="button"
                onClick={() => onAddAnotherAttempt(selectedDate, selectedSymbol)}
                className="no-scale-active touch-btn h-[34px] px-2.5 rounded-lg bg-[#FFFDF7] hover:bg-[#E2DCEB]/60 border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add attempt</span>
              </button>
            )}
          </div>
        </div>

        {/* Pairs Scroll Area */}
        <div className="flex-1 min-h-0 panel-scroll p-3 space-y-3">
          {pairs.length === 0 ? (
            <div
              data-testid="bt-compare-no-trades-both"
              className="p-8 rounded-xl border-2 border-dashed border-[#8B5E3C]/50 bg-[#FFFBF2] text-center space-y-2"
            >
              <div className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E]">
                No trades on either side
              </div>
              <p className="text-[15.5px] font-bold text-[#8B5E3C] m-0">
                {sideA.noTrade || sideB.noTrade
                  ? 'Marked as a no-trade day (0R). Pick another date above to compare trades.'
                  : `No trades were logged for ${selectedDate}.`}
              </p>
            </div>
          ) : (
            pairs.map((pair, idx) => {
              const pairHasChart =
                Boolean(pair.tradeA?.entryChart || pair.tradeA?.resultChart) ||
                Boolean(pair.tradeB?.entryChart || pair.tradeB?.resultChart);

              const pillStyle =
                pair.tone === 'good'
                  ? 'bg-[#BFE3C0] border-[#2F6B3A] text-[#2F6B3A]'
                  : pair.tone === 'bad'
                    ? 'bg-[#F5B8B0] border-[#9B2C20] text-[#9B2C20]'
                    : 'bg-[#FFFBF2] border-[#8B5E3C] text-[#5C3D2E]';

              const diffArrow =
                pair.rDiffBMinusA === null
                  ? '·'
                  : pair.rDiffBMinusA > 0
                    ? '↑'
                    : pair.rDiffBMinusA < 0
                      ? '↓'
                      : '=';

              return (
                <div
                  key={pair.index}
                  data-testid={`bt-compare-pair-row-${pair.index}`}
                  style={{ animationDelay: `${Math.min(idx, 5) * 40}ms` }}
                  className="compare-stagger-in grid grid-cols-1 xl:grid-cols-11 gap-2 items-stretch"
                >
                  {/* Side A Card */}
                  <div className="xl:col-span-5 flex flex-col">
                    <TradeSlotCard
                      trade={pair.tradeA}
                      pairIndex={pair.index}
                      side={sideA}
                      sideLetter="A"
                      tint={tintA}
                      displayMode={displayMode}
                      scaling={scaling}
                      selectedDate={selectedDate}
                      selectedSymbol={selectedSymbol}
                      onOpenChart={handleOpenChart}
                    />
                  </div>

                  {/* Center Connector: Pair #, R-diff pill, Compare charts trigger */}
                  <div className="xl:col-span-1 flex xl:flex-col items-center justify-center gap-1.5 py-1 xl:py-0">
                    <span className="px-2 py-0.5 rounded-full bg-[#F0DED4] border border-[#8B5E3C] font-heading text-[12px] font-bold text-[#5C3D2E] tabular-nums">
                      #{pair.index}
                    </span>

                    <span
                      title={`B minus A: ${pair.rDiffLabel}`}
                      className={`px-2 py-0.5 rounded-lg border text-[12px] font-extrabold tabular-nums text-center whitespace-nowrap ${pillStyle}`}
                    >
                      {diffArrow} {pair.rDiffLabel}
                    </span>

                    {pairHasChart && (
                      <button
                        type="button"
                        data-testid={`bt-compare-charts-pair-${pair.index}`}
                        onClick={() => onCompareChartsPair(idx)}
                        title={`Compare Pair #${pair.index} charts side by side`}
                        aria-label={`Compare Pair #${pair.index} charts side by side`}
                        className="no-scale-active touch-btn h-[32px] xl:h-auto xl:py-1.5 px-2 rounded-lg bg-[#E2DCEB] hover:bg-[#d5cce4] border border-[#5C3D2E] text-[11.5px] font-extrabold text-[#5C3D2E] inline-flex xl:flex-col items-center justify-center gap-1 cursor-pointer"
                      >
                        <Columns2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="leading-none">Charts</span>
                      </button>
                    )}
                  </div>

                  {/* Side B Card */}
                  <div className="xl:col-span-5 flex flex-col">
                    <TradeSlotCard
                      trade={pair.tradeB}
                      pairIndex={pair.index}
                      side={sideB}
                      sideLetter="B"
                      tint={tintB}
                      displayMode={displayMode}
                      scaling={scaling}
                      selectedDate={selectedDate}
                      selectedSymbol={selectedSymbol}
                      onOpenChart={handleOpenChart}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    );
  }
);

CompareTradePairs.displayName = 'CompareTradePairs';
