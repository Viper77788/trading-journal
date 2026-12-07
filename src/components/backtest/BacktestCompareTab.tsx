import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Calendar,
  BookOpen,
  Plus,
  Trash2,
  SkipForward,
  AlertCircle,
  RefreshCw,
  Lightbulb,
} from 'lucide-react';
import {
  BacktestRecord,
  isNoTradeAttempt,
  makeBacktestKey,
  normalizeBacktestSymbol,
} from '../../types/backtest';
import { DayRecord } from '../../types/day';
import { AccountSettings } from '../../types/settings';
import { TradeChartSlot } from '../../types/trade';
import {
  CompareDisplayMode,
  ComparePeriodMode,
  CompareSideModel,
  buildCompareSideFromAttempt,
  buildCompareSideFromRealDay,
  buildEmptyCompareSide,
  computeCompareModel,
  computePeriodCompare,
} from '../../utils/compareEngine';
import { formatReadableDate } from '../../utils/formatters';
import { Z_INDEX } from '../Overlay';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';
import { CompareVerdictStrip } from './CompareVerdictStrip';
import { CompareStatsTable } from './CompareStatsTable';
import { CompareTradePairs } from './CompareTradePairs';
import { CompareChartSideBySideModal } from './CompareChartSideBySideModal';
import { ComparePeriodView } from './ComparePeriodView';
import type { DayChartViewerItem } from '../ChartViewerModal';

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const MONTH_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function parseIsoUtc(dateIso: string): Date {
  const [y, m, d] = dateIso.split('-').map((n) => Number(n));
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function toIsoUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftIsoDays(dateIso: string, deltaDays: number): string {
  const dt = parseIsoUtc(dateIso);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return toIsoUtc(dt);
}

function shiftIsoMonths(dateIso: string, deltaMonths: number): string {
  const dt = parseIsoUtc(dateIso);
  const shifted = new Date(
    Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + deltaMonths, 15)
  );
  return toIsoUtc(shifted);
}

function getWeekPeriodRange(dateIso: string): {
  startDate: string;
  endDate: string;
  label: string;
} {
  const dt = parseIsoUtc(dateIso);
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(dt.getTime());
  mon.setUTCDate(mon.getUTCDate() + diffToMon);
  const sun = new Date(mon.getTime());
  sun.setUTCDate(sun.getUTCDate() + 6);

  const startDate = toIsoUtc(mon);
  const endDate = toIsoUtc(sun);
  const label = `${MONTH_SHORT[mon.getUTCMonth()]} ${mon.getUTCDate()} – ${MONTH_SHORT[sun.getUTCMonth()]} ${sun.getUTCDate()}, ${sun.getUTCFullYear()}`;
  return { startDate, endDate, label };
}

function getMonthPeriodRange(dateIso: string): {
  startDate: string;
  endDate: string;
  label: string;
} {
  const dt = parseIsoUtc(dateIso);
  const y = dt.getUTCFullYear();
  const m = dt.getUTCMonth();
  const start = new Date(Date.UTC(y, m, 1));
  const end = new Date(Date.UTC(y, m + 1, 0));
  return {
    startDate: toIsoUtc(start),
    endDate: toIsoUtc(end),
    label: `${MONTH_FULL[m]} ${y}`,
  };
}

interface BacktestCompareTabProps {
  backtestsMap: Record<string, BacktestRecord>;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  initialDate: string;
  initialSymbol: string;
  deletingAttemptIds?: Set<string>;
  isLoading?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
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

interface CompareDateEntry {
  date: string;
  symbols: string[];
  hasPractice: boolean;
  hasLive: boolean;
}

export const BacktestCompareTab: React.FC<BacktestCompareTabProps> = React.memo(
  ({
    backtestsMap,
    daysMap,
    settings,
    initialDate,
    initialSymbol,
    deletingAttemptIds,
    isLoading = false,
    loadError = null,
    onRetryLoad,
    onDeleteAttempt,
    onAddAnotherAttempt,
    onOpenViewerItems,
    onNotify,
  }) => {
    // Collect ALL dates that have either Practice data or Live Journal data (for date picker dots & prev/next)
    const availableDates = useMemo<CompareDateEntry[]>(() => {
      const map = new Map<string, CompareDateEntry>();

      for (const rec of Object.values(backtestsMap || {})) {
        const hasMeaningful = (rec.data?.attempts || []).some(
          (a) => (a.trades?.length || 0) > 0 || isNoTradeAttempt(a)
        );
        if (!hasMeaningful) continue;
        const cur = map.get(rec.date) || {
          date: rec.date,
          symbols: [],
          hasPractice: false,
          hasLive: false,
        };
        if (!cur.symbols.includes(rec.symbol)) cur.symbols.push(rec.symbol);
        cur.hasPractice = true;
        map.set(rec.date, cur);
      }

      for (const [dateIso, day] of Object.entries(daysMap || {})) {
        if ((day.trades?.length || 0) === 0) continue;
        const cur = map.get(dateIso) || {
          date: dateIso,
          symbols: [],
          hasPractice: false,
          hasLive: false,
        };
        cur.hasLive = true;
        map.set(dateIso, cur);
      }

      return Array.from(map.values())
        .map((e) => ({ ...e, symbols: e.symbols.sort() }))
        .sort((a, b) => b.date.localeCompare(a.date));
    }, [backtestsMap, daysMap]);

    // Default to a date that has BOTH practice & live if available, else initialDate or newest available
    const [selectedDate, setSelectedDate] = useState<string>(() => {
      const both = availableDates.find((d) => d.hasPractice && d.hasLive);
      if (both) return both.date;
      if (availableDates.some((d) => d.date === initialDate)) {
        return initialDate;
      }
      return availableDates[0]?.date || initialDate;
    });

    const symbolsForDate = useMemo(() => {
      const found = availableDates.find((d) => d.date === selectedDate);
      if (found && found.symbols.length > 0) return found.symbols;
      return [normalizeBacktestSymbol(initialSymbol)];
    }, [availableDates, selectedDate, initialSymbol]);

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

    // Period Mode (DAY default | WEEK | MONTH) & Display Mode (R fair default)
    const [periodMode, setPeriodMode] = useState<ComparePeriodMode>('day');
    const [periodAnchorDate, setPeriodAnchorDate] = useState<string>(
      () => selectedDate
    );
    const [periodSymbol, setPeriodSymbol] = useState<string>('ALL');
    const [displayMode, setDisplayMode] = useState<CompareDisplayMode>('r');
    const [swapNonce, setSwapNonce] = useState<number>(0);
    const [isDatePopoverOpen, setIsDatePopoverOpen] = useState<boolean>(false);
    const datePopoverRef = useRef<HTMLDivElement | null>(null);
    const [pendingDeleteSide, setPendingDeleteSide] =
      useState<CompareSideModel | null>(null);
    const [chartComparePairIdx, setChartComparePairIdx] = useState<
      number | null
    >(null);

    useEffect(() => {
      if (!isDatePopoverOpen) return;
      const onMouseDown = (e: MouseEvent) => {
        if (
          datePopoverRef.current &&
          e.target instanceof Node &&
          !datePopoverRef.current.contains(e.target)
        ) {
          setIsDatePopoverOpen(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setIsDatePopoverOpen(false);
        }
      };
      document.addEventListener('mousedown', onMouseDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [isDatePopoverOpen]);

    // Build available sides for selectedDate + selectedSymbol (always include an empty counterpart so single-sided dates show clean empty state)
    const availableSides = useMemo<CompareSideModel[]>(() => {
      const key = makeBacktestKey(selectedDate, selectedSymbol);
      const rec = backtestsMap[key];
      const sides: CompareSideModel[] = [];

      const attempts = (rec?.data?.attempts || [])
        .slice()
        .sort((a, b) => a.number - b.number);

      for (const att of attempts) {
        sides.push(
          buildCompareSideFromAttempt({
            date: selectedDate,
            symbol: selectedSymbol,
            attempt: att,
            settings,
          })
        );
      }

      const journalDay = daysMap[selectedDate];
      if (journalDay && (journalDay.trades?.length || 0) > 0) {
        sides.push(
          buildCompareSideFromRealDay({ day: journalDay, settings })
        );
      } else {
        sides.push(
          buildEmptyCompareSide({
            kind: 'real',
            date: selectedDate,
            symbol: selectedSymbol,
            settings,
          })
        );
      }

      if (attempts.length === 0) {
        sides.unshift(
          buildEmptyCompareSide({
            kind: 'attempt',
            date: selectedDate,
            symbol: selectedSymbol,
            settings,
          })
        );
      }

      return sides;
    }, [backtestsMap, daysMap, selectedDate, selectedSymbol, settings]);

    const [sideAId, setSideAId] = useState<string>('');
    const [sideBId, setSideBId] = useState<string>('');

    // Auto-select valid A and B whenever the date/options change
    useEffect(() => {
      if (availableSides.length === 0) {
        setSideAId('');
        setSideBId('');
        return;
      }
      const validIds = new Set(availableSides.map((s) => s.optionId));
      let nextA = validIds.has(sideAId) ? sideAId : availableSides[0].optionId;
      let nextB =
        validIds.has(sideBId) && sideBId !== nextA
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
      () => availableSides.find((s) => s.optionId === sideAId) || availableSides[0] || null,
      [availableSides, sideAId]
    );
    const sideB = useMemo(
      () =>
        availableSides.find((s) => s.optionId === sideBId) ||
        availableSides.find((s) => s.optionId !== sideA?.optionId) ||
        null,
      [availableSides, sideBId, sideA]
    );

    const handleSwapSides = useCallback(() => {
      if (!sideA || !sideB) return;
      setSideAId(sideB.optionId);
      setSideBId(sideA.optionId);
      setSwapNonce((n) => n + 1);
    }, [sideA, sideB]);

    // Prev / Next date navigation across dates with data (older <-> newer)
    const currentDateIdx = useMemo(
      () => availableDates.findIndex((d) => d.date === selectedDate),
      [availableDates, selectedDate]
    );

    const handlePrevDate = useCallback(() => {
      if (availableDates.length === 0) return;
      if (currentDateIdx === -1) {
        setSelectedDate(availableDates[0].date);
      } else if (currentDateIdx < availableDates.length - 1) {
        setSelectedDate(availableDates[currentDateIdx + 1].date);
      }
    }, [availableDates, currentDateIdx]);

    const handleNextDate = useCallback(() => {
      if (availableDates.length === 0) return;
      if (currentDateIdx > 0) {
        setSelectedDate(availableDates[currentDateIdx - 1].date);
      }
    }, [availableDates, currentDateIdx]);

    const compareModel = useMemo(() => {
      if (!sideA || !sideB) return null;
      return computeCompareModel(sideA, sideB, displayMode);
    }, [sideA, sideB, displayMode]);

    // All distinct symbols across backtests (for optional Period Compare pair filter)
    const allBacktestSymbols = useMemo(() => {
      const s = new Set<string>();
      for (const rec of Object.values(backtestsMap || {})) {
        if (rec.symbol) s.add(rec.symbol);
      }
      return Array.from(s).sort();
    }, [backtestsMap]);

    // Period Compare calculation (WEEK | MONTH)
    const periodRange = useMemo(() => {
      if (periodMode === 'week') return getWeekPeriodRange(periodAnchorDate);
      return getMonthPeriodRange(periodAnchorDate);
    }, [periodMode, periodAnchorDate]);

    const periodResult = useMemo(() => {
      if (periodMode === 'day') return null;
      return computePeriodCompare({
        period: periodMode,
        startDate: periodRange.startDate,
        endDate: periodRange.endDate,
        label: periodRange.label,
        symbol: periodSymbol,
        backtestsMap,
        daysMap,
        settings,
      });
    }, [
      periodMode,
      periodRange,
      periodSymbol,
      backtestsMap,
      daysMap,
      settings,
    ]);

    const handlePeriodSwitch = useCallback(
      (nextMode: ComparePeriodMode) => {
        if (nextMode !== 'day' && periodMode === 'day') {
          setPeriodAnchorDate(selectedDate);
        }
        setPeriodMode(nextMode);
      },
      [periodMode, selectedDate]
    );

    const handlePrevPeriod = useCallback(() => {
      if (periodMode === 'week') {
        setPeriodAnchorDate((d) => shiftIsoDays(d, -7));
      } else if (periodMode === 'month') {
        setPeriodAnchorDate((d) => shiftIsoMonths(d, -1));
      }
    }, [periodMode]);

    const handleNextPeriod = useCallback(() => {
      if (periodMode === 'week') {
        setPeriodAnchorDate((d) => shiftIsoDays(d, 7));
      } else if (periodMode === 'month') {
        setPeriodAnchorDate((d) => shiftIsoMonths(d, 1));
      }
    }, [periodMode]);

    // Kind color tints: Practice=lavender, Live=peach, Practice vs Practice=lavender & blue
    const isPracticeVsPractice =
      sideA?.kind === 'attempt' && sideB?.kind === 'attempt';
    const tintA: 'lavender' | 'peach' | 'blue' =
      sideA?.kind === 'real' ? 'peach' : 'lavender';
    const tintB: 'lavender' | 'peach' | 'blue' =
      sideB?.kind === 'real'
        ? 'peach'
        : isPracticeVsPractice
          ? 'blue'
          : 'lavender';

    const kindChipClass = (tint: 'lavender' | 'peach' | 'blue'): string => {
      if (tint === 'peach') return 'bg-[#F2D29B] border-[#8B5E3C] text-[#5C3D2E]';
      if (tint === 'blue') return 'bg-[#DCEEF2] border-[#8B5E3C] text-[#5C3D2E]';
      return 'bg-[#E2DCEB] border-[#8B5E3C] text-[#5C3D2E]';
    };

    const currentDateEntry = availableDates.find(
      (d) => d.date === selectedDate
    );

    if (isLoading) {
      return (
        <div
          data-testid="bt-compare-loading"
          className="h-full min-h-0 flex flex-col gap-3 animate-pulse"
        >
          <div className="h-[112px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/40" />
          <div className="h-[130px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/40" />
          <div className="flex-1 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/40" />
        </div>
      );
    }

    return (
      <div
        data-testid="backtest-compare-tab"
        className="compare-root"
      >
        {loadError && (
          <div
            role="alert"
            data-testid="bt-compare-error"
            className="shrink-0 px-3.5 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#9B2C20] flex items-center justify-between gap-2 text-[15px] font-extrabold text-[#9B2C20]"
          >
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Could not load - Retry</span>
            </span>
            {onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                className="no-scale-active touch-btn h-[36px] px-3 rounded-lg bg-[#FFFDF7] border border-[#9B2C20] text-[14px] font-extrabold text-[#9B2C20] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {/* PHASE 2c & 4 HEADER: Period switch (DAY|WEEK|MONTH) + Date/Period picker + Display Mode + A/B selectors */}
        <header
          data-testid="bt-compare-toolbar"
          style={{ contain: 'none' }}
          className="paper-sheet relative z-30 shrink-0 p-2.5 space-y-2 overflow-visible"
        >
          {/* Row 1: Period Switch + Date/Period Picker + Display Mode (in DAY mode) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left cluster: DAY | WEEK | MONTH + Date / Period Picker */}
            <div className="flex flex-wrap items-center gap-2">
              {/* DAY | WEEK | MONTH Segmented Switch */}
              <div
                role="group"
                aria-label="Compare timeframe"
                data-testid="bt-compare-period-control"
                className="p-0.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] inline-flex items-center gap-0.5"
              >
                {(
                  [
                    { id: 'day', label: 'DAY' },
                    { id: 'week', label: 'WEEK' },
                    { id: 'month', label: 'MONTH' },
                  ] as Array<{ id: ComparePeriodMode; label: string }>
                ).map((opt) => {
                  const active = periodMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`bt-compare-period-${opt.id}`}
                      aria-pressed={active}
                      onClick={() => handlePeriodSwitch(opt.id)}
                      className={`no-scale-active h-[34px] px-2.5 rounded-lg font-heading text-[13px] font-bold uppercase cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#E2DCEB] border border-[#5C3D2E] text-[#5C3D2E]'
                          : 'text-[#8B5E3C] hover:text-[#5C3D2E]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {periodMode !== 'day' ? (
                /* Period Prev / Next + Range Label + Optional Pair Filter */
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="bt-compare-prev-period"
                    onClick={handlePrevPeriod}
                    aria-label={
                      periodMode === 'week' ? 'Previous week' : 'Previous month'
                    }
                    className="no-scale-active touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <div
                    data-testid="bt-compare-period-label"
                    className="h-[38px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 tabular-nums"
                  >
                    <Calendar className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                    <span>{periodRange.label}</span>
                  </div>
                  <button
                    type="button"
                    data-testid="bt-compare-next-period"
                    onClick={handleNextPeriod}
                    aria-label={
                      periodMode === 'week' ? 'Next week' : 'Next month'
                    }
                    className="no-scale-active touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>

                  {allBacktestSymbols.length > 1 && (
                    <select
                      aria-label="Filter practice pair"
                      value={periodSymbol}
                      onChange={(e) => setPeriodSymbol(e.target.value)}
                      className="touch-input h-[38px] px-2.5 rounded-xl bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                    >
                      <option value="ALL">All pairs</option>
                      {allBacktestSymbols.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                /* Date Picker with Prev / Next & Data Dots */
                <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="bt-compare-prev-date"
                onClick={handlePrevDate}
                disabled={
                  currentDateIdx === -1 ||
                  currentDateIdx >= availableDates.length - 1
                }
                aria-label="Previous date with data"
                title="Previous date with data"
                className="no-scale-active touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer disabled:opacity-40 transition-colors"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <div ref={datePopoverRef} className="relative">
                <button
                  type="button"
                  data-testid="bt-compare-date-btn"
                  aria-expanded={isDatePopoverOpen}
                  aria-haspopup="listbox"
                  onClick={() => setIsDatePopoverOpen((v) => !v)}
                  className="no-scale-active touch-btn h-[38px] px-3 rounded-xl bg-[#FFFBF2] hover:bg-[#E2DCEB]/45 border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer tabular-nums transition-colors"
                >
                  <Calendar className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                  <span>{formatReadableDate(selectedDate)}</span>
                  <span className="inline-flex items-center gap-1">
                    {currentDateEntry?.hasPractice && (
                      <span
                        title="Practice replay exists"
                        className="w-2.5 h-2.5 rounded-full bg-[#8B6DB0] border border-[#5C3D2E]"
                      />
                    )}
                    {currentDateEntry?.hasLive && (
                      <span
                        title="Live journal exists"
                        className="w-2.5 h-2.5 rounded-full bg-[#D99B43] border border-[#5C3D2E]"
                      />
                    )}
                  </span>
                </button>

                {isDatePopoverOpen && (
                  <div
                    role="listbox"
                    aria-label="Dates with practice or live data"
                    data-testid="bt-compare-date-popover"
                    style={{ zIndex: Z_INDEX.popover }}
                    className="overlay-popover-surface absolute left-0 top-full mt-2 w-[310px] max-w-[calc(100vw-24px)] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between text-[12px] font-extrabold text-[#8B5E3C] px-1">
                      <span>DATES WITH DATA ({availableDates.length})</span>
                      <span className="inline-flex items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-[#8B6DB0]" />
                          Practice
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-[#D99B43]" />
                          Live
                        </span>
                      </span>
                    </div>

                    <div className="max-h-[240px] overflow-y-auto panel-scroll space-y-1 pr-0.5">
                      {availableDates.map((d) => {
                        const active = d.date === selectedDate;
                        return (
                          <button
                            key={d.date}
                            type="button"
                            role="option"
                            aria-selected={active}
                            data-testid={`bt-compare-date-opt-${d.date}`}
                            onClick={() => {
                              setSelectedDate(d.date);
                              setIsDatePopoverOpen(false);
                            }}
                            className={`no-scale-active w-full px-2.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-[14px] font-extrabold tabular-nums cursor-pointer transition-colors ${
                              active
                                ? 'bg-[#E2DCEB] border-[#5C3D2E] text-[#5C3D2E]'
                                : 'bg-[#FFFDF7] hover:bg-[#FFFBF2] border-[#8B5E3C]/50 text-[#5C3D2E]'
                            }`}
                          >
                            <span>{d.date}</span>
                            <span className="inline-flex items-center gap-1.5 text-[12px]">
                              {d.hasPractice && (
                                <span className="px-1.5 py-0.5 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E] inline-flex items-center gap-1">
                                  <span className="w-2 h-2 rounded-full bg-[#8B6DB0]" />
                                  Practice
                                </span>
                              )}
                              {d.hasLive && (
                                <span className="px-1.5 py-0.5 rounded-full bg-[#F2D29B] border border-[#8B5E3C] text-[#5C3D2E] inline-flex items-center gap-1">
                                  <span className="w-2 h-2 rounded-full bg-[#D99B43]" />
                                  Live
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                data-testid="bt-compare-next-date"
                onClick={handleNextDate}
                disabled={currentDateIdx <= 0}
                aria-label="Next date with data"
                title="Next date with data"
                className="no-scale-active touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer disabled:opacity-40 transition-colors"
              >
                <ChevronRight className="w-5 h-5" />
              </button>

              {symbolsForDate.length > 1 && (
                <select
                  aria-label="Pair"
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="touch-input h-[38px] px-2.5 rounded-xl bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
                >
                  {symbolsForDate.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}
            </div>
              )}
            </div>

            {/* 3-Mode Segmented Control in DAY mode, or Period R-fair hint in WEEK/MONTH mode */}
            {periodMode === 'day' ? (
            <div className="flex flex-col items-start lg:items-end gap-0.5">
              <div
                role="group"
                aria-label="Comparison display mode"
                data-testid="bt-compare-mode-control"
                className="p-0.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] inline-flex items-center gap-0.5"
              >
                {(
                  [
                    { id: 'r', label: 'R (fair)' },
                    { id: 'dollars', label: '$ own account' },
                    {
                      id: 'scaled',
                      label: compareModel?.scaling.canScale
                        ? `SCALED (${compareModel.scaling.formulaText})`
                        : 'SCALED',
                    },
                  ] as Array<{ id: CompareDisplayMode; label: string }>
                ).map((opt) => {
                  const active = displayMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`bt-compare-mode-${opt.id}`}
                      aria-pressed={active}
                      onClick={() => setDisplayMode(opt.id)}
                      className={`no-scale-active h-[34px] px-2.5 sm:px-3 rounded-lg text-[13.5px] font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#E2DCEB] border border-[#5C3D2E] text-[#5C3D2E]'
                          : 'text-[#8B5E3C] hover:text-[#5C3D2E]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {compareModel && (
                <span
                  data-testid="bt-compare-mode-desc"
                  className="text-[12.5px] font-bold text-[#8B5E3C]"
                >
                  {compareModel.modeDescription}
                </span>
              )}
            </div>
            ) : (
              <span className="px-3 py-1 rounded-full bg-[#E2DCEB]/70 border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]">
                Fair R comparison · Matched by calendar date
              </span>
            )}
          </div>

          {/* Row 2 (DAY mode only): Side A selector + Swap + Side B selector, with Kind Chips & Account Chips */}
          {periodMode === 'day' && sideA && sideB && (
            <div
              key={swapNonce}
              className="compare-swap-enter grid grid-cols-1 lg:grid-cols-11 gap-2 items-center"
            >
              {/* Side A Selector & Account Chip */}
              <div
                data-testid="bt-compare-header-a"
                className="lg:col-span-5 p-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-lg border font-heading text-[13px] font-bold uppercase shrink-0 ${kindChipClass(tintA)}`}
                  >
                    A · {sideA.shortRole}
                  </span>
                  <select
                    aria-label="Select Side A"
                    data-testid="bt-compare-select-a"
                    value={sideA.optionId}
                    onChange={(e) => setSideAId(e.target.value)}
                    className="touch-input flex-1 min-w-0 h-[36px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] truncate cursor-pointer"
                  >
                    {availableSides.map((s) => (
                      <option
                        key={s.optionId}
                        value={s.optionId}
                        disabled={s.optionId === sideB.optionId}
                      >
                        {s.title}
                      </option>
                    ))}
                  </select>
                  {sideA.kind === 'real' && (
                    <span className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 shrink-0">
                      <BookOpen className="w-3 h-3" />
                      <span>Read-only</span>
                    </span>
                  )}
                  {sideA.kind === 'attempt' &&
                    sideA.isEmptyAttempt &&
                    sideA.optionId !== 'attempt-empty' &&
                    onDeleteAttempt && (
                      <button
                        type="button"
                        data-testid="bt-compare-delete-empty-a"
                        disabled={Boolean(
                          deletingAttemptIds?.has(sideA.optionId)
                        )}
                        onClick={() => setPendingDeleteSide(sideA)}
                        title="Delete attempt (requires confirmation)"
                        className="no-scale-active h-[30px] px-2 rounded-lg bg-[#fee2e2] hover:bg-[#fecaca] border border-[#dc2626] text-[12px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span
                    data-testid="bt-compare-account-chip-a"
                    className={`px-2 py-0.5 rounded-full border text-[12.5px] font-extrabold tabular-nums ${kindChipClass(tintA)}`}
                  >
                    {sideA.accountChipText}
                  </span>
                  {sideA.noTrade && (
                    <span className="px-2 py-0.5 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1">
                      <SkipForward className="w-3 h-3" />
                      <span>No trade (0R)</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Center Swap Button */}
              <div className="lg:col-span-1 flex items-center justify-center">
                <button
                  type="button"
                  data-testid="bt-compare-swap-btn"
                  onClick={handleSwapSides}
                  aria-label="Swap Side A and Side B"
                  title="Swap Side A and Side B"
                  className="no-scale-active touch-btn w-[44px] h-[44px] rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ArrowLeftRight className="w-5 h-5" />
                </button>
              </div>

              {/* Side B Selector & Account Chip */}
              <div
                data-testid="bt-compare-header-b"
                className="lg:col-span-5 p-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-lg border font-heading text-[13px] font-bold uppercase shrink-0 ${kindChipClass(tintB)}`}
                  >
                    B · {sideB.shortRole}
                  </span>
                  <select
                    aria-label="Select Side B"
                    data-testid="bt-compare-select-b"
                    value={sideB.optionId}
                    onChange={(e) => setSideBId(e.target.value)}
                    className="touch-input flex-1 min-w-0 h-[36px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] truncate cursor-pointer"
                  >
                    {availableSides.map((s) => (
                      <option
                        key={s.optionId}
                        value={s.optionId}
                        disabled={s.optionId === sideA.optionId}
                      >
                        {s.title}
                      </option>
                    ))}
                  </select>
                  {sideB.kind === 'real' && (
                    <span className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 shrink-0">
                      <BookOpen className="w-3 h-3" />
                      <span>Read-only</span>
                    </span>
                  )}
                  {sideB.kind === 'attempt' &&
                    sideB.isEmptyAttempt &&
                    sideB.optionId !== 'attempt-empty' &&
                    onDeleteAttempt && (
                      <button
                        type="button"
                        data-testid="bt-compare-delete-empty-b"
                        disabled={Boolean(
                          deletingAttemptIds?.has(sideB.optionId)
                        )}
                        onClick={() => setPendingDeleteSide(sideB)}
                        title="Delete attempt (requires confirmation)"
                        className="no-scale-active h-[30px] px-2 rounded-lg bg-[#fee2e2] hover:bg-[#fecaca] border border-[#dc2626] text-[12px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span
                    data-testid="bt-compare-account-chip-b"
                    className={`px-2 py-0.5 rounded-full border text-[12.5px] font-extrabold tabular-nums ${kindChipClass(tintB)}`}
                  >
                    {sideB.accountChipText}
                  </span>
                  {sideB.noTrade && (
                    <span className="px-2 py-0.5 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1">
                      <SkipForward className="w-3 h-3" />
                      <span>No trade (0R)</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </header>

        {/* BODY: Period Compare (WEEK | MONTH) OR Day Compare (Verdict + 62/38 Split) */}
        {periodMode !== 'day' && periodResult ? (
          <ComparePeriodView result={periodResult} />
        ) : !compareModel ? (
          <div
            data-testid="bt-compare-empty"
            className="paper-sheet flex-1 flex flex-col items-center justify-center text-center p-8 gap-3"
          >
            <div className="font-heading text-[22px] font-bold uppercase text-[#8B5E3C]">
              Nothing to compare on this date yet
            </div>
            <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[440px]">
              Replay a market day in LOG or choose a date with data above.
            </p>
            <button
              type="button"
              data-testid="bt-compare-add-attempt-btn"
              onClick={() => onAddAnotherAttempt(selectedDate, selectedSymbol)}
              className="touch-btn h-[46px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Start replay on {selectedDate}</span>
            </button>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
            {/* PHASE 2d: VERDICT STRIP */}
            <CompareVerdictStrip
              sentence={compareModel.verdictSentence}
              tiles={compareModel.verdictTiles}
              learnedSince={compareModel.sideB.learnedSince}
              showDayKnownBadge={
                compareModel.sideA.dayKnown || compareModel.sideB.dayKnown
              }
            />

            {/* PHASE 3: 62% / 38% SPLIT — Left: Matched Trade Pairs | Right: Why the Gap + Stats Table */}
            <div className="compare-split-grid">
              {/* Left 62%: Matched Trade Pairs (internal scroll on desktop) */}
              <CompareTradePairs
                selectedDate={selectedDate}
                selectedSymbol={selectedSymbol}
                sideA={compareModel.sideA}
                sideB={compareModel.sideB}
                tintA={tintA}
                tintB={tintB}
                pairs={compareModel.pairs}
                displayMode={displayMode}
                scaling={compareModel.scaling}
                onCompareChartsPair={(idx) => setChartComparePairIdx(idx)}
                onAddAnotherAttempt={onAddAnotherAttempt}
                onOpenViewerItems={onOpenViewerItems}
              />

              {/* Right 38%: Why the Gap card + Aligned Stats Table (internal scroll on desktop) */}
              <aside
                aria-label="Comparison analysis and stats"
                className="compare-right-rail pr-0.5"
              >
                {/* WHY THE GAP card (up to 4 auto-written data-driven bullets) */}
                {compareModel.whyGapBullets.length > 0 && (
                  <section
                    data-testid="bt-compare-why-gap"
                    className="paper-sheet shrink-0 overflow-hidden"
                  >
                    <div className="px-3.5 py-2 bg-[#E8E0A9] border-b-2 border-[#8B5E3C] flex items-center gap-2">
                      <Lightbulb className="w-4 h-4 text-[#5C3D2E] shrink-0" />
                      <h3 className="font-heading text-[15.5px] font-bold uppercase text-[#5C3D2E] m-0">
                        WHY THE GAP
                      </h3>
                    </div>
                    <ul className="p-3 m-0 space-y-2 list-none">
                      {compareModel.whyGapBullets.slice(0, 4).map((bullet, i) => (
                        <li
                          key={i}
                          style={{ animationDelay: `${i * 45}ms` }}
                          className="compare-stagger-in flex items-start gap-2 text-[15.5px] font-bold text-[#5C3D2E] leading-snug"
                        >
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full bg-[#8B5E3C] mt-2 shrink-0"
                          />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Aligned Stats Table */}
                <CompareStatsTable
                  sideA={compareModel.sideA}
                  sideB={compareModel.sideB}
                  rows={compareModel.rows}
                  tintA={tintA}
                  tintB={tintB}
                />
              </aside>
            </div>
          </div>
        )}

        {compareModel && (
          <CompareChartSideBySideModal
            isOpen={chartComparePairIdx !== null}
            onClose={() => setChartComparePairIdx(null)}
            pairs={compareModel.pairs}
            initialPairIndex={chartComparePairIdx ?? 0}
            sideA={compareModel.sideA}
            sideB={compareModel.sideB}
            tintA={tintA}
            tintB={tintB}
            dateIso={selectedDate}
          />
        )}

        <BacktestConfirmDialog
          isOpen={Boolean(pendingDeleteSide)}
          title="Delete attempt?"
          message={
            pendingDeleteSide
              ? `Delete ${pendingDeleteSide.title} on ${selectedDate} (${selectedSymbol})?`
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
                  onNotify?.(`Deleted ${target.title}`, 'info');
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
  }
);

BacktestCompareTab.displayName = 'BacktestCompareTab';
