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
  Info,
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
  CompareDensity,
  CompareDisplayMode,
  ComparePeriodMode,
  CompareSideModel,
  buildCompareSideFromAttempt,
  buildCompareSideFromRealDay,
  buildEmptyCompareSide,
  computeCompareModel,
  computePeriodCompare,
  readStoredCompareDensity,
  resolveCompareDensity,
  writeStoredCompareDensity,
} from '../../utils/compareEngine';
import { formatReadableDate } from '../../utils/formatters';
import { Z_INDEX } from '../Overlay';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';
import { CompareVerdictStrip } from './CompareVerdictStrip';
import { CompareStatsTable } from './CompareStatsTable';
import { CompareTradePairs } from './CompareTradePairs';
import { CompareChartSideBySideModal } from './CompareChartSideBySideModal';
import { ComparePeriodView } from './ComparePeriodView';
import { useLive } from '../../contexts/LiveThemeContext';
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
  const day = dt.getUTCDay();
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

function formatShortMonthDay(dateIso?: string): string {
  if (!dateIso) return '';
  const dt = parseIsoUtc(dateIso);
  return `${MONTH_SHORT[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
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
    const { isLive } = useLive();
    // Collect ALL dates that have either Practice data or Live Journal data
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

    // Default to a date that has BOTH practice & live if available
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

    // Period Mode (DAY | WEEK | MONTH) & Display Mode (R fair default)
    const [periodMode, setPeriodMode] = useState<ComparePeriodMode>('day');
    const [periodAnchorDate, setPeriodAnchorDate] = useState<string>(
      () => selectedDate
    );
    const [periodSymbol, setPeriodSymbol] = useState<string>('ALL');
    const [displayMode, setDisplayMode] = useState<CompareDisplayMode>('r');
    const [userDensity, setUserDensity] = useState<CompareDensity | null>(() =>
      readStoredCompareDensity()
    );
    const [swapNonce, setSwapNonce] = useState<number>(0);

    // Popovers, tooltips, sticky shadow, jump link highlight
    const [isDatePopoverOpen, setIsDatePopoverOpen] = useState<boolean>(false);
    const [isModeTipPinned, setIsModeTipPinned] = useState<boolean>(false);
    const [isModeTipHovered, setIsModeTipHovered] = useState<boolean>(false);
    const [isBarStuck, setIsBarStuck] = useState<boolean>(false);
    const [activeSection, setActiveSection] = useState<'trades' | 'numbers'>(
      'trades'
    );

    const datePopoverRef = useRef<HTMLDivElement | null>(null);
    const modeTipRef = useRef<HTMLDivElement | null>(null);
    const stickySentinelRef = useRef<HTMLDivElement | null>(null);
    const tradesSectionRef = useRef<HTMLDivElement | null>(null);
    const numbersSectionRef = useRef<HTMLDivElement | null>(null);

    const [pendingDeleteSide, setPendingDeleteSide] =
      useState<CompareSideModel | null>(null);
    const [chartComparePairIdx, setChartComparePairIdx] = useState<
      number | null
    >(null);

    // Close date popover on outside click / Esc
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

    // Close mode tooltip on outside click / Esc
    const isModeTipOpen = isModeTipPinned || isModeTipHovered;
    useEffect(() => {
      if (!isModeTipOpen) return;
      const onMouseDown = (e: MouseEvent) => {
        if (
          modeTipRef.current &&
          e.target instanceof Node &&
          !modeTipRef.current.contains(e.target)
        ) {
          setIsModeTipPinned(false);
          setIsModeTipHovered(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setIsModeTipPinned(false);
          setIsModeTipHovered(false);
        }
      };
      document.addEventListener('mousedown', onMouseDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [isModeTipOpen]);

    // Observe sticky sentinel inside .backtest-page-shell scroll container
    useEffect(() => {
      const sentinel = stickySentinelRef.current;
      if (!sentinel || typeof IntersectionObserver === 'undefined') return;
      const scrollRoot = sentinel.closest(
        '[data-testid="backtest-page-root"]'
      ) as Element | null;
      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) {
            setIsBarStuck(!entry.isIntersecting);
          }
        },
        { root: scrollRoot, threshold: 0 }
      );
      observer.observe(sentinel);
      return () => observer.disconnect();
    }, []);

    // Observe Trades & Numbers sections for active jump-link highlight
    useEffect(() => {
      if (periodMode !== 'day') return;
      const tradesEl = tradesSectionRef.current;
      const numbersEl = numbersSectionRef.current;
      if (!tradesEl || !numbersEl || typeof IntersectionObserver === 'undefined')
        return;

      const scrollRoot = tradesEl.closest(
        '[data-testid="backtest-page-root"]'
      ) as Element | null;

      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              if (entry.target === numbersEl) {
                setActiveSection('numbers');
              } else if (entry.target === tradesEl) {
                setActiveSection('trades');
              }
            }
          }
        },
        {
          root: scrollRoot,
          rootMargin: '-80px 0px -55% 0px',
          threshold: 0,
        }
      );
      observer.observe(tradesEl);
      observer.observe(numbersEl);
      return () => observer.disconnect();
    }, [periodMode, selectedDate]);

    const scrollToSection = useCallback((section: 'trades' | 'numbers') => {
      const target =
        section === 'trades'
          ? tradesSectionRef.current
          : numbersSectionRef.current;
      if (!target) return;
      const prefersReduced =
        typeof window !== 'undefined' &&
        Boolean(
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        );
      setActiveSection(section);
      target.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'start',
      });
    }, []);

    // Build available sides for selectedDate + selectedSymbol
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
      () =>
        availableSides.find((s) => s.optionId === sideAId) ||
        availableSides[0] ||
        null,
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

    const effectiveDensity = useMemo<CompareDensity>(
      () => resolveCompareDensity(userDensity, compareModel?.pairs.length ?? 0),
      [userDensity, compareModel?.pairs.length]
    );

    const handleSelectDensity = useCallback((next: CompareDensity) => {
      setUserDensity(next);
      writeStoredCompareDensity(next);
    }, []);

    const allBacktestSymbols = useMemo(() => {
      const s = new Set<string>();
      for (const rec of Object.values(backtestsMap || {})) {
        if (rec.symbol) s.add(rec.symbol);
      }
      return Array.from(s).sort();
    }, [backtestsMap]);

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
          className="compare-root animate-pulse"
        >
          <div className="h-[60px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/40" />
          <div className="h-[104px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/40" />
          <div className="h-[190px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/40" />
          <div className="h-[340px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/40" />
        </div>
      );
    }

    const scaledShortLabel = compareModel?.scaling.canScale
      ? `SCALED (×${compareModel.scaling.multiplier})`
      : 'SCALED';

    return (
      <div data-testid="backtest-compare-tab" className="compare-root">
        {loadError && (
          <div
            role="alert"
            data-testid="bt-compare-error"
            className="px-4 py-2.5 rounded-2xl bg-[#F5B8B0] border-2 border-[#9B2C20] flex flex-wrap items-center justify-between gap-2 text-[16px] font-extrabold text-[#9B2C20]"
          >
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>Could not load - Retry</span>
            </span>
            {onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                aria-label="Retry loading comparison data"
                className="no-scale-active touch-btn h-[40px] px-3.5 rounded-xl bg-[#FFFDF7] border-2 border-[#9B2C20] text-[16px] font-extrabold text-[#9B2C20] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {/* 1px Sentinel right above sticky bar to fade in soft shadow when stuck */}
        <div
          ref={stickySentinelRef}
          aria-hidden="true"
          className="h-[1px] -mb-4 pointer-events-none"
        />

        {/* PHASE 1b: SLIM STICKY BAR (desktop >= 1024px only, 60px tall, solid cream, no blur) */}
        <header
          data-testid="bt-compare-toolbar"
          data-stuck={isBarStuck ? 'true' : 'false'}
          className="compare-sticky-bar px-3 py-2 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5"
        >
          <div className="compare-sticky-shadow" aria-hidden="true" />

          {/* Left group: DAY | WEEK | MONTH + Date / Period Picker */}
          <div className="relative z-10 flex flex-wrap items-center gap-2">
            {/* DAY | WEEK | MONTH */}
            <div
              role="group"
              aria-label="Compare timeframe"
              data-testid="bt-compare-period-control"
              className="p-0.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] inline-flex items-center gap-0.5"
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
                    aria-label={`Compare by ${opt.label.toLowerCase()}`}
                    onClick={() => handlePeriodSwitch(opt.id)}
                    className={`no-scale-active h-[38px] px-3 rounded-lg font-heading text-[16px] font-bold uppercase cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5C3D2E] ${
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
                  className="no-scale-active touch-btn w-[42px] h-[42px] rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div
                  data-testid="bt-compare-period-label"
                  className="h-[42px] px-3.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 tabular-nums"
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
                  className="no-scale-active touch-btn w-[42px] h-[42px] rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>

                {allBacktestSymbols.length > 1 && (
                  <select
                    aria-label="Filter practice pair"
                    value={periodSymbol}
                    onChange={(e) => setPeriodSymbol(e.target.value)}
                    className="touch-input h-[42px] px-3 rounded-xl bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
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
                  className="no-scale-active touch-btn w-[42px] h-[42px] rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer disabled:opacity-40 transition-colors"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>

                <div ref={datePopoverRef} className="relative">
                  <button
                    type="button"
                    data-testid="bt-compare-date-btn"
                    aria-label={`Choose date, currently ${formatReadableDate(selectedDate)}`}
                    aria-expanded={isDatePopoverOpen}
                    aria-haspopup="listbox"
                    onClick={() => setIsDatePopoverOpen((v) => !v)}
                    className="no-scale-active touch-btn h-[42px] px-3.5 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/45 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer tabular-nums transition-colors"
                  >
                    <Calendar className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                    <span>{formatReadableDate(selectedDate)}</span>
                    <span className="inline-flex items-center gap-1">
                      {currentDateEntry?.hasPractice && (
                        <span
                          title="Practice replay exists"
                          className="w-3 h-3 rounded-full bg-[#8B6DB0] border border-[#5C3D2E]"
                        />
                      )}
                      {currentDateEntry?.hasLive && (
                        <span
                          title="Live journal exists"
                          className="w-3 h-3 rounded-full bg-[#D99B43] border border-[#5C3D2E]"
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
                      className="overlay-popover-surface absolute left-0 top-full mt-2 w-[340px] max-w-[calc(100vw-24px)] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[14px] font-extrabold text-[#8B5E3C] px-1">
                        <span>DATES WITH DATA ({availableDates.length})</span>
                        <span className="inline-flex items-center gap-2">
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#8B6DB0]" />
                            Practice
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#D99B43]" />
                            Live
                          </span>
                        </span>
                      </div>

                      <div className="max-h-[280px] overflow-y-auto panel-scroll space-y-1 pr-0.5">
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
                              className={`no-scale-active w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-[16px] font-extrabold tabular-nums cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#E2DCEB] border-[#5C3D2E] text-[#5C3D2E]'
                                  : 'bg-[#FFFDF7] hover:bg-[#FFFBF2] border-[#8B5E3C]/50 text-[#5C3D2E]'
                              }`}
                            >
                              <span>{d.date}</span>
                              <span className="inline-flex items-center gap-1.5 text-[14px]">
                                {d.hasPractice && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E] inline-flex items-center gap-1">
                                    <span className="w-2 h-2 rounded-full bg-[#8B6DB0]" />
                                    Practice
                                  </span>
                                )}
                                {d.hasLive && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#F2D29B] border border-[#8B5E3C] text-[#5C3D2E] inline-flex items-center gap-1">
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
                  className="no-scale-active touch-btn w-[42px] h-[42px] rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/50 border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer disabled:opacity-40 transition-colors"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>

                {symbolsForDate.length > 1 && (
                  <select
                    aria-label="Select trading pair"
                    value={selectedSymbol}
                    onChange={(e) => setSelectedSymbol(e.target.value)}
                    className="touch-input h-[42px] px-3 rounded-xl bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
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

          {/* Right group: Mode Switch + Tooltip (desktop) / Line (tablet-phone) + Jump Links */}
          {periodMode === 'day' ? (
            <div className="relative z-10 flex flex-col lg:flex-row lg:items-center gap-2">
              <div className="flex items-center gap-1.5 w-full lg:w-auto">
                <div
                  role="group"
                  aria-label="Comparison display mode"
                  data-testid="bt-compare-mode-control"
                  className="w-full lg:w-auto p-0.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] grid grid-cols-3 lg:inline-flex items-center gap-0.5"
                >
                  {(
                    [
                      { id: 'r', label: 'R (fair)', shortLabel: 'R fair' },
                      {
                        id: 'dollars',
                        label: '$ own account',
                        shortLabel: '$ own',
                      },
                      {
                        id: 'scaled',
                        label: scaledShortLabel,
                        shortLabel: 'Scaled',
                      },
                    ] as Array<{
                      id: CompareDisplayMode;
                      label: string;
                      shortLabel: string;
                    }>
                  ).map((opt) => {
                    const active = displayMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`bt-compare-mode-${opt.id}`}
                        aria-pressed={active}
                        aria-label={`Display mode ${opt.label}`}
                        onClick={() => setDisplayMode(opt.id)}
                        className={`no-scale-active h-[38px] px-2 sm:px-3.5 rounded-lg text-[16px] font-extrabold cursor-pointer transition-colors whitespace-nowrap focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5C3D2E] ${
                          active
                            ? 'bg-[#E2DCEB] border border-[#5C3D2E] text-[#5C3D2E]'
                            : 'text-[#8B5E3C] hover:text-[#5C3D2E]'
                        }`}
                      >
                        <span className="max-[480px]:hidden">{opt.label}</span>
                        <span className="hidden max-[480px]:inline">
                          {opt.shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Desktop sticky bar mode explanation tooltip */}
                {compareModel && (
                  <div ref={modeTipRef} className="hidden lg:block relative">
                    <button
                      type="button"
                      data-testid="bt-compare-mode-info-btn"
                      aria-label="Explain active display mode"
                      aria-expanded={isModeTipOpen}
                      onClick={() => setIsModeTipPinned((v) => !v)}
                      onMouseEnter={() => setIsModeTipHovered(true)}
                      onMouseLeave={() => setIsModeTipHovered(false)}
                      onFocus={() => setIsModeTipHovered(true)}
                      onBlur={() => setIsModeTipHovered(false)}
                      className="no-scale-active w-[36px] h-[36px] rounded-full bg-[#FFFDF7] hover:bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Info className="w-4 h-4" />
                    </button>
                    {isModeTipOpen && (
                      <div
                        role="tooltip"
                        data-testid="bt-compare-mode-tooltip"
                        style={{ zIndex: Z_INDEX.popover }}
                        className="overlay-popover-surface absolute right-0 top-full mt-2 w-[320px] p-3 text-[16px] font-bold text-[#5C3D2E] leading-snug"
                      >
                        {compareModel.modeDescription}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Non-sticky screens (< 1024px): one-line mode explanation + Density switch under mode switch */}
              {compareModel && (
                <p
                  data-testid="bt-compare-mode-desc"
                  className="lg:hidden text-[16px] font-bold text-[#8B5E3C] m-0 leading-snug"
                >
                  {compareModel.modeDescription}
                </p>
              )}

              {/* Density Switch (44px tall, Comfortable | Compact) — in sticky bar on desktop, under mode switch on tablet/phone */}
              <div
                role="group"
                aria-label="Card density"
                data-testid="bt-compare-density-control"
                className="w-full lg:w-auto h-[44px] p-0.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] grid grid-cols-2 lg:inline-flex items-center gap-0.5 shrink-0"
              >
                {(
                  [
                    { id: 'comfortable', label: 'Comfortable' },
                    { id: 'compact', label: 'Compact' },
                  ] as Array<{ id: CompareDensity; label: string }>
                ).map((opt) => {
                  const active = effectiveDensity === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`bt-compare-density-${opt.id}`}
                      aria-pressed={active}
                      aria-label={`${opt.label} card density`}
                      onClick={() => handleSelectDensity(opt.id)}
                      className={`no-scale-active h-[36px] px-3 rounded-lg text-[16px] font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#F0DED4] border border-[#5C3D2E] text-[#5C3D2E]'
                          : 'text-[#8B5E3C] hover:text-[#5C3D2E]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Desktop jump links: Trades & Numbers */}
              <nav
                aria-label="Jump to compare section"
                data-testid="bt-compare-jump-links"
                className="hidden lg:inline-flex items-center gap-1 pl-2 border-l-2 border-[#8B5E3C]/30"
              >
                <button
                  type="button"
                  data-testid="bt-compare-jump-trades"
                  aria-current={activeSection === 'trades' ? 'true' : undefined}
                  onClick={() => scrollToSection('trades')}
                  className={`no-scale-active h-[38px] px-3 rounded-xl font-heading text-[16px] font-bold uppercase cursor-pointer transition-colors ${
                    activeSection === 'trades'
                      ? 'bg-[#E2DCEB] border-2 border-[#5C3D2E] text-[#5C3D2E]'
                      : 'bg-[#FFFDF7] border border-[#8B5E3C]/60 text-[#8B5E3C] hover:text-[#5C3D2E]'
                  }`}
                >
                  Trades
                </button>
                <button
                  type="button"
                  data-testid="bt-compare-jump-numbers"
                  aria-current={
                    activeSection === 'numbers' ? 'true' : undefined
                  }
                  onClick={() => scrollToSection('numbers')}
                  className={`no-scale-active h-[38px] px-3 rounded-xl font-heading text-[16px] font-bold uppercase cursor-pointer transition-colors ${
                    activeSection === 'numbers'
                      ? 'bg-[#E8E0A9] border-2 border-[#5C3D2E] text-[#5C3D2E]'
                      : 'bg-[#FFFDF7] border border-[#8B5E3C]/60 text-[#8B5E3C] hover:text-[#5C3D2E]'
                  }`}
                >
                  Numbers
                </button>
              </nav>
            </div>
          ) : (
            <span className="relative z-10 px-3.5 py-1.5 rounded-full bg-[#E2DCEB]/70 border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E]">
              Fair R comparison · Matched by calendar date
            </span>
          )}
        </header>

        {/* PHASE 1c + 1f: SIDES CARD (DAY mode only, compact vertical padding 12px) */}
        {periodMode === 'day' && sideA && sideB && (
          <section
            aria-label="Choose sides to compare"
            data-testid="bt-compare-sides-card"
            className="paper-sheet px-3.5 py-2.5"
          >
            <div key={swapNonce} className="compare-swap-enter compare-sides-grid">
              {/* Side A Selector & Account Chip */}
              <div
                data-testid="bt-compare-header-a"
                className="p-2.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-xl border-2 font-heading text-[16px] font-bold uppercase shrink-0 ${kindChipClass(tintA)}`}
                  >
                    A · {sideA.shortRole}
                  </span>
                  <select
                    aria-label="Select Side A"
                    data-testid="bt-compare-select-a"
                    value={sideA.optionId}
                    onChange={(e) => setSideAId(e.target.value)}
                    className="flex-1 min-w-[140px] h-[44px] min-h-[44px] py-0 leading-normal px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] truncate cursor-pointer"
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
                    <span className="px-2.5 py-1 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 shrink-0">
                      <BookOpen className="w-4 h-4" />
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
                        aria-label={`Delete ${sideA.title}`}
                        title="Delete attempt (requires confirmation)"
                        className="no-scale-active h-[38px] px-2.5 rounded-xl bg-[#fee2e2] hover:bg-[#fecaca] border border-[#dc2626] text-[16px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="bt-compare-account-chip-a"
                      className={`px-3 py-0.5 rounded-full border text-[16px] font-extrabold tabular-nums ${kindChipClass(tintA)}`}
                    >
                      {sideA.accountChipText}
                    </span>
                    {sideA.kind === 'attempt' && sideA.marketDate && (
                      <span
                        data-testid="bt-compare-market-day-chip-a"
                        className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E]"
                      >
                        Market day: {formatShortMonthDay(sideA.marketDate)}
                      </span>
                    )}
                  </div>
                  {sideA.noTrade && (
                    <span className="px-2.5 py-1 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5">
                      <SkipForward className="w-4 h-4" />
                      <span>No trade (0R)</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Center Swap Button */}
              <div className="flex items-center justify-center">
                <button
                  type="button"
                  data-testid="bt-compare-swap-btn"
                  onClick={handleSwapSides}
                  aria-label="Swap Side A and Side B"
                  title="Swap Side A and Side B"
                  className="no-scale-active touch-btn w-[48px] h-[48px] rounded-2xl bg-[#FFFDF7] hover:bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ArrowLeftRight
                    className="w-5 h-5 live-swap-icon"
                    style={
                      isLive ? { rotate: `${swapNonce * 180}deg` } : undefined
                    }
                  />
                </button>
              </div>

              {/* Side B Selector & Account Chip */}
              <div
                data-testid="bt-compare-header-b"
                className="p-2.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-xl border-2 font-heading text-[16px] font-bold uppercase shrink-0 ${kindChipClass(tintB)}`}
                  >
                    B · {sideB.shortRole}
                  </span>
                  <select
                    aria-label="Select Side B"
                    data-testid="bt-compare-select-b"
                    value={sideB.optionId}
                    onChange={(e) => setSideBId(e.target.value)}
                    className="flex-1 min-w-[140px] h-[44px] min-h-[44px] py-0 leading-normal px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] truncate cursor-pointer"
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
                    <span className="px-2.5 py-1 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 shrink-0">
                      <BookOpen className="w-4 h-4" />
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
                        aria-label={`Delete ${sideB.title}`}
                        title="Delete attempt (requires confirmation)"
                        className="no-scale-active h-[38px] px-2.5 rounded-xl bg-[#fee2e2] hover:bg-[#fecaca] border border-[#dc2626] text-[16px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="bt-compare-account-chip-b"
                      className={`px-3 py-0.5 rounded-full border text-[16px] font-extrabold tabular-nums ${kindChipClass(tintB)}`}
                    >
                      {sideB.accountChipText}
                    </span>
                    {sideB.kind === 'attempt' && sideB.marketDate && (
                      <span
                        data-testid="bt-compare-market-day-chip-b"
                        className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E]"
                      >
                        Market day: {formatShortMonthDay(sideB.marketDate)}
                      </span>
                    )}
                  </div>
                  {sideB.noTrade && (
                    <span className="px-2.5 py-1 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5">
                      <SkipForward className="w-4 h-4" />
                      <span>No trade (0R)</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* BODY: Period Compare (WEEK | MONTH) OR Day Compare (Verdict Band -> Full-Width Trade Pairs -> Full-Width Numbers) */}
        {periodMode !== 'day' && periodResult ? (
          <ComparePeriodView result={periodResult} />
        ) : !compareModel ? (
          <div
            data-testid="bt-compare-empty"
            className="paper-sheet flex flex-col items-center justify-center text-center p-10 gap-3"
          >
            <div className="font-heading text-[24px] font-bold uppercase text-[#8B5E3C]">
              Nothing to compare on this date yet
            </div>
            <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[460px]">
              Replay a market day in LOG or choose a date with data above.
            </p>
            <button
              type="button"
              data-testid="bt-compare-add-attempt-btn"
              onClick={() => onAddAnotherAttempt(selectedDate, selectedSymbol)}
              className="touch-btn h-[48px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-5 h-5" />
              <span>Start replay on {selectedDate}</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {/* PHASE 1d + 2: VERDICT BAND (60% Left: Headline + 3 Tiles + Per-Trade | 40% Right: WHY THE GAP) */}
            <CompareVerdictStrip
              sentence={compareModel.verdictSentence}
              perTradeLine={compareModel.perTradeLine}
              tiles={compareModel.verdictTiles}
              whyGapBullets={compareModel.whyGapBullets}
              whyGapFootnote={compareModel.whyGapFootnote}
              learnedSince={compareModel.sideB.learnedSince}
              showDayKnownBadge={
                compareModel.sideA.dayKnown || compareModel.sideB.dayKnown
              }
            />

            {/* FULL-WIDTH TRADE PAIRS SECTION (no inner scroll box) */}
            <div
              id="compare-section-trades"
              ref={tradesSectionRef}
              className="scroll-mt-[76px]"
            >
              <CompareTradePairs
                selectedDate={selectedDate}
                selectedSymbol={selectedSymbol}
                sideA={compareModel.sideA}
                sideB={compareModel.sideB}
                tintA={tintA}
                tintB={tintB}
                pairs={compareModel.pairs}
                displayMode={displayMode}
                density={effectiveDensity}
                scaling={compareModel.scaling}
                onCompareChartsPair={(idx) => setChartComparePairIdx(idx)}
                onAddAnotherAttempt={onAddAnotherAttempt}
                onOpenViewerItems={onOpenViewerItems}
              />
            </div>

            {/* FULL-WIDTH NUMBERS SECTION (no inner scroll box) */}
            <div
              id="compare-section-numbers"
              ref={numbersSectionRef}
              className="scroll-mt-[76px]"
            >
              <CompareStatsTable
                sideA={compareModel.sideA}
                sideB={compareModel.sideB}
                rows={compareModel.rows}
                tintA={tintA}
                tintB={tintB}
                density={effectiveDensity}
              />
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
            displayMode={displayMode}
            scaling={compareModel.scaling}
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
