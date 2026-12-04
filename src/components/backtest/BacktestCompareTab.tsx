import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ArrowLeftRight,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Plus,
  BookOpen,
  AlertTriangle,
  Trash2,
  SkipForward,
} from 'lucide-react';
import {
  BacktestRecord,
  NO_MANAGEMENT_DISPLAY_LABEL,
  isNoManagementTag,
  isNoTradeAttempt,
  makeBacktestKey,
  normalizeBacktestSymbol,
} from '../../types/backtest';
import { DayRecord } from '../../types/day';
import { AccountSettings } from '../../types/settings';
import { TradeChartSlot } from '../../types/trade';
import { isMinorMistake } from '../../utils/calculations';
import {
  BACKTEST_BREAKEVEN_THRESHOLD_R,
  ComparisonSideData,
  buildAttemptComparisonSide,
  buildJournalComparisonSide,
  buildWhatChangedSummary,
  classifyBacktestTradeOutcome,
  formatBacktestResultPair,
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
  round2,
} from '../../utils/backtestCalculations';
import { ChartThumb } from '../ChartThumbnail';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';
import type { DayChartViewerItem } from '../ChartViewerModal';

interface BacktestCompareTabProps {
  backtestsMap: Record<string, BacktestRecord>;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  initialDate: string;
  initialSymbol: string;
  deletingAttemptIds?: Set<string>;
  onDeleteAttempt?: (
    dateIso: string,
    symbol: string,
    attemptId: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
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
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

function renderDeltaChip(
  diff: number,
  unit: string,
  higherIsBetter: boolean
): React.ReactNode {
  const clean = round2(diff);
  if (Math.abs(clean) < 0.01) {
    return (
      <span className="px-2 py-0.5 rounded-full bg-[#FFFBF2] border border-[#8B5E3C]/60 text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-0.5 tabular-nums whitespace-nowrap">
        <Minus className="w-3 h-3" />
        <span>0</span>
      </span>
    );
  }
  const isBetter = higherIsBetter ? clean > 0 : clean < 0;
  const sign = clean > 0 ? '+' : '-';
  const formatted =
    unit === '$'
      ? `${sign}$${Math.abs(Math.round(clean)).toLocaleString('en-US')}`
      : unit === 'R'
        ? `${sign}${Math.abs(clean).toFixed(2)}R`
        : unit === '%'
          ? `${sign}${Math.abs(clean).toFixed(1)}%`
          : `${sign}${Math.abs(Math.round(clean))}`;

  return (
    <span
      className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[13px] font-extrabold inline-flex items-center gap-0.5 tabular-nums whitespace-nowrap ${
        isBetter
          ? 'bg-[#BFE3C0] text-[#2F6B3A]'
          : 'bg-[#F5B8B0] text-[#9B2C20]'
      }`}
    >
      {clean > 0 ? (
        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
      )}
      <span>{formatted}</span>
    </span>
  );
}

export const BacktestCompareTab: React.FC<BacktestCompareTabProps> = React.memo(({
  backtestsMap,
  daysMap,
  settings,
  initialDate,
  initialSymbol,
  deletingAttemptIds,
  onDeleteAttempt,
  onAddAnotherAttempt,
  onOpenViewerItems,
  onNotify,
}) => {
  // All market dates that have at least 1 meaningful backtest attempt (trades or marked no-trade)
  const backtestedDates = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const rec of Object.values(backtestsMap || {})) {
      const hasMeaningful = (rec.data?.attempts || []).some(
        (a) => (a.trades?.length || 0) > 0 || isNoTradeAttempt(a)
      );
      if (!hasMeaningful) continue;
      const list = map.get(rec.date) || [];
      if (!list.includes(rec.symbol)) list.push(rec.symbol);
      map.set(rec.date, list);
    }
    return Array.from(map.entries())
      .map(([date, symbols]) => ({
        date,
        symbols: symbols.sort(),
        hasJournal: Boolean(daysMap[date]?.trades?.length),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [backtestsMap, daysMap]);

  const [selectedDate, setSelectedDate] = useState<string>(() => {
    if (backtestedDates.some((d) => d.date === initialDate)) {
      return initialDate;
    }
    return backtestedDates[0]?.date || initialDate;
  });

  const symbolsForDate = useMemo(() => {
    const found = backtestedDates.find((d) => d.date === selectedDate);
    if (found && found.symbols.length > 0) return found.symbols;
    return [normalizeBacktestSymbol(initialSymbol)];
  }, [backtestedDates, selectedDate, initialSymbol]);

  const [selectedSymbol, setSelectedSymbol] = useState<string>(() =>
    symbolsForDate.includes(normalizeBacktestSymbol(initialSymbol))
      ? normalizeBacktestSymbol(initialSymbol)
      : symbolsForDate[0]
  );

  useEffect(() => {
    if (!symbolsForDate.includes(selectedSymbol)) {
      setSelectedSymbol(symbolsForDate[0]);
    }
  }, [symbolsForDate, selectedSymbol]);

  // Build comparison options for the selected date + symbol
  const availableSides = useMemo<ComparisonSideData[]>(() => {
    const key = makeBacktestKey(selectedDate, selectedSymbol);
    const rec = backtestsMap[key];
    const sides: ComparisonSideData[] = [];

    const attempts = (rec?.data?.attempts || [])
      .slice()
      .sort((a, b) => a.number - b.number);

    for (const att of attempts) {
      sides.push(buildAttemptComparisonSide(selectedDate, selectedSymbol, att));
    }

    const journalDay = daysMap[selectedDate];
    if (journalDay && (journalDay.trades?.length || 0) > 0) {
      sides.push(buildJournalComparisonSide(journalDay, settings));
    }

    return sides;
  }, [backtestsMap, daysMap, selectedDate, selectedSymbol, settings]);

  const [sideAId, setSideAId] = useState<string>('');
  const [sideBId, setSideBId] = useState<string>('');
  const [tabletFocusSide, setTabletFocusSide] = useState<'A' | 'B'>('A');
  const [pendingDeleteSide, setPendingDeleteSide] =
    useState<ComparisonSideData | null>(null);

  // Auto-select valid A and B whenever the date/options change
  useEffect(() => {
    if (availableSides.length === 0) {
      setSideAId('');
      setSideBId('');
      return;
    }
    const validIds = new Set(availableSides.map((s) => s.optionId));
    let nextA = validIds.has(sideAId) ? sideAId : availableSides[0].optionId;
    let nextB = validIds.has(sideBId) && sideBId !== nextA
      ? sideBId
      : availableSides.find((s) => s.optionId !== nextA)?.optionId || '';

    if (!nextB && availableSides.length >= 2) {
      nextA = availableSides[0].optionId;
      nextB = availableSides[1].optionId;
    }
    setSideAId(nextA);
    setSideBId(nextB);
  }, [availableSides, sideAId, sideBId]);

  const sideA = useMemo(
    () => availableSides.find((s) => s.optionId === sideAId) || null,
    [availableSides, sideAId]
  );
  const sideB = useMemo(
    () => availableSides.find((s) => s.optionId === sideBId) || null,
    [availableSides, sideBId]
  );

  const handleSwapSides = () => {
    if (!sideA || !sideB) return;
    setSideAId(sideB.optionId);
    setSideBId(sideA.optionId);
  };

  // Synced vertical scroll between Side A and Side B trade columns
  const scrollARef = useRef<HTMLDivElement | null>(null);
  const scrollBRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef<'A' | 'B' | null>(null);

  const handleSyncScroll = (source: 'A' | 'B') => {
    if (syncingScrollRef.current && syncingScrollRef.current !== source) return;
    const fromEl = source === 'A' ? scrollARef.current : scrollBRef.current;
    const toEl = source === 'A' ? scrollBRef.current : scrollARef.current;
    if (!fromEl || !toEl) return;
    syncingScrollRef.current = source;
    toEl.scrollTop = fromEl.scrollTop;
    window.requestAnimationFrame(() => {
      syncingScrollRef.current = null;
    });
  };

  const maxRows = Math.max(sideA?.rows.length || 0, sideB?.rows.length || 0);
  const showDisciplineMetric =
    sideA?.kind === 'journal' || sideB?.kind === 'journal';

  const whatChangedSentence = useMemo(() => {
    if (!sideA || !sideB) return '';
    return buildWhatChangedSummary(sideA, sideB);
  }, [sideA, sideB]);

  const renderTradeCard = (
    side: ComparisonSideData,
    rowIdx: number,
    testPrefix: string
  ) => {
    const row = side.rows[rowIdx];
    if (!row) {
      if (side.noTrade && rowIdx === 0) {
        return (
          <div
            key={`notrade-${side.optionId}`}
            data-testid={`${testPrefix}-no-trade-card`}
            className="min-h-[104px] p-3.5 rounded-xl border-2 border-[#7c748a] bg-[#ece9f2]/85 flex flex-col items-center justify-center text-center gap-1"
          >
            <span className="inline-flex items-center gap-1.5 font-heading text-[16px] font-bold text-[#5C3D2E]">
              <SkipForward className="w-4 h-4" />
              <span>No trade (0R)</span>
            </span>
            {(side.noTradeReason || side.noTradeNote) && (
              <span className="text-[14px] font-bold text-[#5C3D2E]">
                {[side.noTradeReason, side.noTradeNote]
                  .filter(Boolean)
                  .join(' — ')}
              </span>
            )}
          </div>
        );
      }
      return (
        <div
          key={`empty-${side.optionId}-${rowIdx}`}
          className="min-h-[104px] p-3 rounded-xl border-2 border-dashed border-[#8B5E3C]/40 bg-[#FFFBF2]/60 flex items-center justify-center text-[15px] font-bold text-[#8B5E3C]"
        >
          No trade #{rowIdx + 1} on this side
        </div>
      );
    }

    const outcome = classifyBacktestTradeOutcome(row.rResult);
    const isWin = outcome === 'win';
    const isLoss = outcome === 'loss';
    const isBE = outcome === 'breakeven';
    const showSlotPill = row.charts.length >= 2;
    const mgmtTags = row.management || [];

    return (
      <article
        key={row.id}
        data-testid={`${testPrefix}-trade-${rowIdx + 1}`}
        className="min-h-[104px] p-2.5 rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] flex items-center justify-between gap-2.5"
      >
        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="font-heading text-[16px] font-bold text-[#5C3D2E] tabular-nums">
                #{row.orderNumber}
              </span>
              {row.direction && (
                <span
                  className={`px-1.5 py-0.5 rounded-md border border-[#8B5E3C] text-[12px] font-extrabold uppercase ${
                    row.direction === 'long'
                      ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                      : 'bg-[#F5B8B0] text-[#9B2C20]'
                  }`}
                >
                  {row.direction}
                </span>
              )}
              <span className="font-heading text-[15px] font-bold text-[#5C3D2E]">
                {row.pair}
              </span>
              <span
                data-testid={`${testPrefix}-session-${rowIdx + 1}`}
                className="px-2 py-0.5 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]"
              >
                {row.sessionLabel || '-'}
              </span>
              {mgmtTags.map((mTag) => {
                const isNoMgmt = isNoManagementTag(mTag);
                return (
                  <span
                    key={mTag}
                    data-testid={`${testPrefix}-mgmt-${rowIdx + 1}`}
                    className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12.5px] font-extrabold whitespace-nowrap ${
                      isNoMgmt
                        ? 'bg-[#ece9f2] text-[#5C3D2E]'
                        : 'bg-[#DCEEF2] text-[#5C3D2E]'
                    }`}
                  >
                    {isNoMgmt ? NO_MANAGEMENT_DISPLAY_LABEL : mTag}
                  </span>
                );
              })}
            </div>

            <span
              title={
                isBE
                  ? `Break-even (within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R)`
                  : undefined
              }
              className={`px-2 py-0.5 rounded-lg border border-[#8B5E3C] text-[15px] font-extrabold tabular-nums text-right shrink-0 ${
                isWin
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : isLoss
                    ? 'bg-[#F5B8B0] text-[#9B2C20]'
                    : 'bg-[#F7E2A0]/70 text-[#5C3D2E]'
              }`}
            >
              {formatBacktestResultPair(row.usdResult, row.rResult)}
              {isBE ? ' (BE)' : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {row.tags.length === 0 ? (
              <span className="px-2 py-0.5 rounded-full bg-[#BFE3C0]/70 border border-[#8B5E3C] text-[13px] font-extrabold text-[#2F6B3A]">
                Clean trade
              </span>
            ) : (
              row.tags.map((tag) => {
                const minor = isMinorMistake(tag);
                return (
                  <span
                    key={tag}
                    className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[13px] font-extrabold ${
                      minor
                        ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                        : 'bg-[#F8D0CC] text-[#9B2C20]'
                    }`}
                  >
                    {tag}
                  </span>
                );
              })
            )}
          </div>

          {row.note && (
            <p className="text-[14.5px] font-semibold text-[#5C3D2E] m-0 leading-snug break-words">
              {row.note}
            </p>
          )}
        </div>

        {row.charts.length > 0 && (
          <div className="flex items-center gap-1 shrink-0">
            {row.charts.slice(0, 2).map((ch) => (
              <div key={ch.slot} className="w-[104px] xl:w-[122px] shrink-0">
                <ChartThumb
                  chart={ch}
                  showSlotPill={showSlotPill}
                  onClick={() =>
                    onOpenViewerItems({
                      dateIso: selectedDate,
                      symbol: selectedSymbol,
                      attemptId: side.kind === 'attempt' ? side.optionId : '',
                      items: side.viewerItems,
                      initialTradeId: row.viewerTrade.id,
                      initialSlot: ch.slot,
                      isReadOnlyJournal: side.kind === 'journal',
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
      </article>
    );
  };

  return (
    <div
      data-testid="backtest-compare-tab"
      className="h-full min-h-0 flex flex-col gap-2.5 overflow-hidden"
    >
      {/* FIXED TOP ROW: Market Date picker, Side A (Lavender), Swap, Side B (Peach) */}
      <div
        data-testid="bt-compare-toolbar"
        className="min-h-[56px] lg:h-[56px] shrink-0 px-3 py-1.5 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-wrap lg:flex-nowrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2">
          {backtestedDates.length > 0 ? (
            <select
              aria-label="Choose replayed market date"
              data-testid="bt-compare-date-select"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="touch-input h-[38px] px-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] tabular-nums outline-none cursor-pointer"
            >
              {backtestedDates.map((d) => (
                <option key={d.date} value={d.date}>
                  {d.date}
                  {d.hasJournal ? ' ★ Journal' : ''}
                </option>
              ))}
              {!backtestedDates.some((d) => d.date === selectedDate) && (
                <option value={selectedDate}>{selectedDate}</option>
              )}
            </select>
          ) : (
            <input
              type="date"
              aria-label="Market date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="touch-input h-[38px] px-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] tabular-nums"
            />
          )}

          {symbolsForDate.length > 1 && (
            <select
              aria-label="Pair"
              value={selectedSymbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
              className="touch-input h-[38px] px-2.5 rounded-xl bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] cursor-pointer"
            >
              {symbolsForDate.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Selectors A (Lavender) <-> Swap <-> B (Peach) */}
        {availableSides.length >= 2 && (
          <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 flex-1 justify-end min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="px-2 py-0.5 rounded-lg bg-[#E2DCEB] border border-[#8B5E3C] font-heading text-[14px] font-bold text-[#5C3D2E] shrink-0">
                A
              </span>
              <select
                aria-label="Select Side A"
                data-testid="bt-compare-select-a"
                title={sideA?.title || ''}
                value={sideAId}
                onChange={(e) => setSideAId(e.target.value)}
                className="touch-input h-[38px] w-[195px] xl:w-[240px] px-2.5 rounded-xl bg-[#E2DCEB]/55 border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] truncate cursor-pointer"
              >
                {availableSides.map((s) => (
                  <option
                    key={s.optionId}
                    value={s.optionId}
                    disabled={s.optionId === sideBId}
                  >
                    {s.title}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              data-testid="bt-compare-swap-btn"
              onClick={handleSwapSides}
              aria-label="Swap A and B"
              title="Swap A and B"
              className="touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 min-w-0">
              <span className="px-2 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] font-heading text-[14px] font-bold text-[#5C3D2E] shrink-0">
                B
              </span>
              <select
                aria-label="Select Side B"
                data-testid="bt-compare-select-b"
                title={sideB?.title || ''}
                value={sideBId}
                onChange={(e) => setSideBId(e.target.value)}
                className="touch-input h-[38px] w-[180px] sm:w-[195px] xl:w-[240px] max-w-full px-2.5 rounded-xl bg-[#F2D29B]/65 border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] truncate cursor-pointer"
              >
                {availableSides.map((s) => (
                  <option
                    key={s.optionId}
                    value={s.optionId}
                    disabled={s.optionId === sideAId}
                  >
                    {s.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* EMPTY STATE when fewer than 2 comparable sides exist */}
      {availableSides.length < 2 || !sideA || !sideB ? (
        <div
          data-testid="bt-compare-empty"
          className="paper-sheet flex-1 flex flex-col items-center justify-center text-center p-8 gap-3"
        >
          <div className="font-heading text-[22px] font-bold uppercase text-[#8B5E3C]">
            {availableSides.length === 1
              ? 'Add another attempt to compare'
              : 'No attempts to compare on this date'}
          </div>
          <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[440px]">
            {availableSides.length === 1
              ? `${selectedDate} (${selectedSymbol}) currently has only 1 attempt and no real journal day. Replay it a second time to compare what changed.`
              : `Log at least two attempts on ${selectedDate} (or pick a date that has a real journal day) to compare side by side.`}
          </p>
          <button
            type="button"
            data-testid="bt-compare-add-attempt-btn"
            onClick={() => onAddAnotherAttempt(selectedDate, selectedSymbol)}
            className="touch-btn h-[46px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add another attempt</span>
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          {/* MIDDLE: SUMMARY COMPARISON CARDS WITH DELTA CHIPS BETWEEN THEM */}
          <div
            data-testid="bt-compare-summary-section"
            className="paper-sheet shrink-0 p-3 space-y-2"
          >
            {/* Tablet A/B Focus Switcher (< 1000px) */}
            <div className="flex lg:hidden items-center justify-between gap-2 pb-1 border-b border-[#8B5E3C]/40">
              <span className="text-[14px] font-extrabold text-[#8B5E3C]">
                Viewing trades:
              </span>
              <div className="inline-flex rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] p-0.5 gap-1">
                <button
                  type="button"
                  data-testid="bt-compare-tablet-switch-a"
                  onClick={() => setTabletFocusSide('A')}
                  className={`h-[40px] px-4 rounded-lg text-[15px] font-extrabold cursor-pointer ${
                    tabletFocusSide === 'A'
                      ? 'bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E]'
                      : 'text-[#8B5E3C]'
                  }`}
                >
                  Side A
                </button>
                <button
                  type="button"
                  data-testid="bt-compare-tablet-switch-b"
                  onClick={() => setTabletFocusSide('B')}
                  className={`h-[40px] px-4 rounded-lg text-[15px] font-extrabold cursor-pointer ${
                    tabletFocusSide === 'B'
                      ? 'bg-[#F2D29B] border border-[#8B5E3C] text-[#5C3D2E]'
                      : 'text-[#8B5E3C]'
                  }`}
                >
                  Side B
                </button>
              </div>
            </div>

            {/* Metric Comparison Table / Grid: Side A | Delta | Side B */}
            <div className="grid grid-cols-1 lg:grid-cols-11 gap-2 items-stretch">
              {/* Side A Summary Box (Lavender Header) */}
              <div
                data-testid="bt-compare-card-a"
                className="lg:col-span-5 rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] overflow-hidden flex flex-col"
              >
                <div className="min-h-[40px] px-3 py-1.5 bg-[#E2DCEB] border-b border-[#8B5E3C] flex items-center justify-between gap-2">
                  <span className="font-heading text-[16px] font-bold text-[#5C3D2E] truncate">
                    A · {sideA.title}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {sideA.kind === 'journal' && (
                      <span className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1">
                        <BookOpen className="w-3 h-3" />
                        <span>Read-only</span>
                      </span>
                    )}
                    {sideA.noTrade && (
                      <span
                        data-testid="bt-compare-a-no-trade-chip"
                        className="px-2 py-0.5 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1"
                      >
                        <SkipForward className="w-3 h-3" />
                        <span>No trade (0R)</span>
                      </span>
                    )}
                    {sideA.dayKnown && (
                      <span className="px-2 py-0.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]">
                        Day known
                      </span>
                    )}
                    {sideA.kind === 'attempt' &&
                      sideA.tradesCount === 0 &&
                      onDeleteAttempt && (
                        <button
                          type="button"
                          data-testid="bt-compare-delete-empty-a"
                          disabled={Boolean(
                            deletingAttemptIds?.has(sideA.optionId)
                          )}
                          onClick={() => setPendingDeleteSide(sideA)}
                          title="Delete empty attempt (no trades logged)"
                          className="no-scale-active h-[28px] px-2 rounded-lg bg-[#fee2e2] hover:bg-[#fecaca] border border-[#dc2626] text-[12px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Delete</span>
                        </button>
                      )}
                  </div>
                </div>

                <div
                  className={`p-2.5 grid gap-1.5 text-center tabular-nums ${
                    showDisciplineMetric
                      ? 'grid-cols-4 sm:grid-cols-8'
                      : 'grid-cols-4 sm:grid-cols-7'
                  }`}
                >
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Trades
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideA.tradesCount}
                    </div>
                  </div>
                  <div
                    title={`Break-even trades (within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R) are not counted as wins.`}
                  >
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Win %
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideA.winRate.toFixed(0)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Total R
                    </div>
                    <div
                      className={`font-heading text-[17px] font-bold ${
                        sideA.totalR > 0
                          ? 'text-[#2F6B3A]'
                          : sideA.totalR < 0
                            ? 'text-[#9B2C20]'
                            : 'text-[#5C3D2E]'
                      }`}
                    >
                      {formatBacktestSignedR(sideA.totalR)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Total $
                    </div>
                    <div
                      className={`font-heading text-[16px] font-bold ${
                        sideA.totalUsd > 0
                          ? 'text-[#2F6B3A]'
                          : sideA.totalUsd < 0
                            ? 'text-[#9B2C20]'
                            : 'text-[#5C3D2E]'
                      }`}
                    >
                      {formatBacktestSignedWholeDollar(sideA.totalUsd)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Mistakes
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#9B2C20]">
                      {sideA.mistakesCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Plan %
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideA.followedPlanPct ?? 0}%
                    </div>
                  </div>
                  <div data-testid="bt-compare-a-managed">
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Managed
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideA.kind === 'attempt' ? sideA.managedTradesCount : '—'}
                    </div>
                  </div>
                  {showDisciplineMetric && (
                    <div>
                      <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                        Score
                      </div>
                      <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                        {sideA.disciplineScore !== null
                          ? `${sideA.disciplineScore}`
                          : '—'}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Center Delta Chips (B vs A: green if B is better) */}
              <div
                data-testid="bt-compare-deltas"
                className="lg:col-span-1 flex flex-row lg:flex-col items-center justify-center flex-wrap gap-1.5 px-1"
              >
                <div title="Total R change (B minus A)">
                  {renderDeltaChip(sideB.totalR - sideA.totalR, 'R', true)}
                </div>
                <div title="Win rate change (B minus A)">
                  {renderDeltaChip(sideB.winRate - sideA.winRate, '%', true)}
                </div>
                <div title="Mistakes change (fewer is better)">
                  {renderDeltaChip(
                    sideB.mistakesCount - sideA.mistakesCount,
                    '',
                    false
                  )}
                </div>
              </div>

              {/* Side B Summary Box (Peach Header) */}
              <div
                data-testid="bt-compare-card-b"
                className="lg:col-span-5 rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] overflow-hidden flex flex-col"
              >
                <div className="min-h-[40px] px-3 py-1.5 bg-[#F2D29B] border-b border-[#8B5E3C] flex items-center justify-between gap-2">
                  <span className="font-heading text-[16px] font-bold text-[#5C3D2E] truncate">
                    B · {sideB.title}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {sideB.kind === 'journal' && (
                      <span className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1">
                        <BookOpen className="w-3 h-3" />
                        <span>Read-only</span>
                      </span>
                    )}
                    {sideB.noTrade && (
                      <span
                        data-testid="bt-compare-b-no-trade-chip"
                        className="px-2 py-0.5 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1"
                      >
                        <SkipForward className="w-3 h-3" />
                        <span>No trade (0R)</span>
                      </span>
                    )}
                    {sideB.dayKnown && (
                      <span className="px-2 py-0.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]">
                        Day known
                      </span>
                    )}
                    {sideB.kind === 'attempt' &&
                      sideB.tradesCount === 0 &&
                      onDeleteAttempt && (
                        <button
                          type="button"
                          data-testid="bt-compare-delete-empty-b"
                          disabled={Boolean(
                            deletingAttemptIds?.has(sideB.optionId)
                          )}
                          onClick={() => setPendingDeleteSide(sideB)}
                          title="Delete empty attempt (no trades logged)"
                          className="no-scale-active h-[28px] px-2 rounded-lg bg-[#fee2e2] hover:bg-[#fecaca] border border-[#dc2626] text-[12px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Delete</span>
                        </button>
                      )}
                  </div>
                </div>

                <div
                  className={`p-2.5 grid gap-1.5 text-center tabular-nums ${
                    showDisciplineMetric
                      ? 'grid-cols-4 sm:grid-cols-8'
                      : 'grid-cols-4 sm:grid-cols-7'
                  }`}
                >
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Trades
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideB.tradesCount}
                    </div>
                  </div>
                  <div
                    title={`Break-even trades (within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R) are not counted as wins.`}
                  >
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Win %
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideB.winRate.toFixed(0)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Total R
                    </div>
                    <div
                      className={`font-heading text-[17px] font-bold ${
                        sideB.totalR > 0
                          ? 'text-[#2F6B3A]'
                          : sideB.totalR < 0
                            ? 'text-[#9B2C20]'
                            : 'text-[#5C3D2E]'
                      }`}
                    >
                      {formatBacktestSignedR(sideB.totalR)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Total $
                    </div>
                    <div
                      className={`font-heading text-[16px] font-bold ${
                        sideB.totalUsd > 0
                          ? 'text-[#2F6B3A]'
                          : sideB.totalUsd < 0
                            ? 'text-[#9B2C20]'
                            : 'text-[#5C3D2E]'
                      }`}
                    >
                      {formatBacktestSignedWholeDollar(sideB.totalUsd)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Mistakes
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#9B2C20]">
                      {sideB.mistakesCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Plan %
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideB.followedPlanPct ?? 0}%
                    </div>
                  </div>
                  <div data-testid="bt-compare-b-managed">
                    <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                      Managed
                    </div>
                    <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                      {sideB.kind === 'attempt' ? sideB.managedTradesCount : '—'}
                    </div>
                  </div>
                  {showDisciplineMetric && (
                    <div>
                      <div className="text-[12px] font-extrabold text-[#8B5E3C]">
                        Score
                      </div>
                      <div className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                        {sideB.disciplineScore !== null
                          ? `${sideB.disciplineScore}`
                          : '—'}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* LOWER AREA: "WHAT CHANGED" BOX + SYNCED SIDE-BY-SIDE TRADES */}
          <div className="paper-sheet flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* "What changed" box */}
            <div
              data-testid="bt-compare-what-changed"
              className="shrink-0 px-3.5 py-2.5 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="text-[16px] font-extrabold text-[#5C3D2E] break-words">
                  What changed: {whatChangedSentence}
                </div>
                {sideB.learnedSince && (
                  <div className="text-[15px] font-semibold text-[#5C3D2E] break-words">
                    <span className="font-extrabold text-[#8B5E3C]">
                      Learned since:{' '}
                    </span>
                    {sideB.learnedSince}
                  </div>
                )}
              </div>

              {(sideA.dayKnown || sideB.dayKnown) && (
                <span
                  data-testid="bt-compare-honesty-chip"
                  className="px-2.5 py-1 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 shrink-0"
                >
                  <AlertTriangle className="w-4 h-4 text-[#8B5E3C]" />
                  <span>Day already known</span>
                </span>
              )}
            </div>

            {/* Side-by-Side Synced Trade Columns (Desktop: 2 equal columns; Tablet: active side shown) */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#8B5E3C]/50 overflow-hidden">
              {/* Side A Trades */}
              <div
                ref={scrollARef}
                onScroll={() => handleSyncScroll('A')}
                data-testid="bt-compare-trades-a"
                className={`panel-scroll p-3 space-y-2 ${
                  tabletFocusSide === 'A' ? 'block' : 'hidden lg:block'
                }`}
              >
                {maxRows === 0 ? (
                  <div className="p-6 text-center text-[15px] font-bold text-[#8B5E3C]">
                    No trades logged on either side.
                  </div>
                ) : (
                  Array.from({ length: maxRows }).map((_, idx) =>
                    renderTradeCard(sideA, idx, 'bt-compare-a')
                  )
                )}
              </div>

              {/* Side B Trades */}
              <div
                ref={scrollBRef}
                onScroll={() => handleSyncScroll('B')}
                data-testid="bt-compare-trades-b"
                className={`panel-scroll p-3 space-y-2 ${
                  tabletFocusSide === 'B' ? 'block' : 'hidden lg:block'
                }`}
              >
                {maxRows === 0 ? (
                  <div className="p-6 text-center text-[15px] font-bold text-[#8B5E3C]">
                    No trades logged on either side.
                  </div>
                ) : (
                  Array.from({ length: maxRows }).map((_, idx) =>
                    renderTradeCard(sideB, idx, 'bt-compare-b')
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      <BacktestConfirmDialog
        isOpen={Boolean(pendingDeleteSide)}
        title="Delete empty attempt?"
        message={
          pendingDeleteSide
            ? `Delete ${pendingDeleteSide.title} on ${selectedDate} (${selectedSymbol})? It has no trades logged.`
            : ''
        }
        confirmLabel="Delete attempt"
        onCancel={() => setPendingDeleteSide(null)}
        onConfirm={() => {
          const target = pendingDeleteSide;
          setPendingDeleteSide(null);
          if (target && target.kind === 'attempt' && onDeleteAttempt) {
            void onDeleteAttempt(
              selectedDate,
              selectedSymbol,
              target.optionId
            ).then((res) => {
              if (res.ok) {
                onNotify?.(`Deleted empty ${target.title}`, 'info');
              } else {
                onNotify?.(
                  res.errorText ||
                    'Could not delete attempt on server. Kept safe.',
                  'error'
                );
              }
            });
          }
        }}
      />
    </div>
  );
});

BacktestCompareTab.displayName = 'BacktestCompareTab';
