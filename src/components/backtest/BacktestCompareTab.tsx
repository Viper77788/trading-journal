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
import { formatBacktestResultPair } from '../../utils/backtestCalculations';
import {
  CompareDisplayMode,
  CompareSideModel,
  buildCompareSideFromAttempt,
  buildCompareSideFromRealDay,
  buildEmptyCompareSide,
  computeCompareModel,
} from '../../utils/compareEngine';
import { formatReadableDate } from '../../utils/formatters';
import { ChartThumb } from '../ChartThumbnail';
import { Z_INDEX } from '../Overlay';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';
import { CompareVerdictStrip } from './CompareVerdictStrip';
import { CompareStatsTable } from './CompareStatsTable';
import type { DayChartViewerItem } from '../ChartViewerModal';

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

    // Display Mode (R fair is default)
    const [displayMode, setDisplayMode] = useState<CompareDisplayMode>('r');
    const [swapNonce, setSwapNonce] = useState<number>(0);
    const [isDatePopoverOpen, setIsDatePopoverOpen] = useState<boolean>(false);
    const datePopoverRef = useRef<HTMLDivElement | null>(null);
    const [pendingDeleteSide, setPendingDeleteSide] =
      useState<CompareSideModel | null>(null);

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
        className="h-full min-h-0 flex flex-col gap-2.5 overflow-hidden"
      >
        {loadError && (
          <div
            data-testid="bt-compare-error"
            className="shrink-0 px-3.5 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#9B2C20] flex items-center justify-between gap-2 text-[15px] font-extrabold text-[#9B2C20]"
          >
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Could not load comparison data</span>
            </span>
            {onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                className="no-scale-active h-[34px] px-3 rounded-lg bg-[#FFFDF7] border border-[#9B2C20] text-[14px] font-extrabold text-[#9B2C20] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {/* PHASE 2c HEADER: Date picker with Prev/Next & data dots + A/B selectors with kind & account chips + Display Mode */}
        <header
          data-testid="bt-compare-toolbar"
          className="paper-sheet shrink-0 p-2.5 space-y-2 overflow-visible"
        >
          {/* Row 1: Date Picker (Prev/Next + Dots Popover) + Display Mode Segmented Control */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Date Picker with Prev / Next & Data Dots */}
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

            {/* 3-Mode Segmented Control: R (fair) | $ own account | SCALED */}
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
          </div>

          {/* Row 2: Side A selector + Swap + Side B selector, with Kind Chips & Account Chips */}
          {sideA && sideB && (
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

        {/* BODY: Verdict Strip + Stats Table + Trade Summary */}
        {!compareModel ? (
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

            {/* PHASE 2e: ALIGNED STATS TABLE + TRADES PREVIEW */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2.5 overflow-y-auto lg:overflow-hidden">
              {/* Left 7/12: Trades List (upgraded to matched Trade Pairs + Why the Gap in Phase 3) */}
              <div className="lg:col-span-7 paper-sheet flex flex-col min-h-0 overflow-hidden">
                <div className="px-3.5 py-2 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2 shrink-0">
                  <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E]">
                    TRADES ON {selectedDate}
                  </span>
                  {compareModel.sideA.kind === 'attempt' &&
                    compareModel.sideB.tradesCount === 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onAddAnotherAttempt(selectedDate, selectedSymbol)
                        }
                        className="no-scale-active h-[32px] px-2.5 rounded-lg bg-[#E2DCEB] hover:bg-[#d5cce4] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add another attempt</span>
                      </button>
                    )}
                </div>

                <div className="flex-1 min-h-0 panel-scroll p-3 space-y-2.5">
                  {compareModel.pairs.length === 0 ? (
                    <div
                      data-testid="bt-compare-no-trades-both"
                      className="p-8 rounded-xl border-2 border-dashed border-[#8B5E3C]/50 bg-[#FFFBF2] text-center text-[16px] font-bold text-[#8B5E3C]"
                    >
                      No trades logged on either side for {selectedDate}.
                    </div>
                  ) : (
                    compareModel.pairs.map((pair) => (
                      <div
                        key={pair.index}
                        className="grid grid-cols-1 md:grid-cols-2 gap-2"
                      >
                        {[
                          { trade: pair.tradeA, side: compareModel.sideA },
                          { trade: pair.tradeB, side: compareModel.sideB },
                        ].map(({ trade, side }, sIdx) => {
                          if (!trade) {
                            return (
                              <div
                                key={`${pair.index}-${sIdx}`}
                                className="p-3 rounded-xl border-2 border-dashed border-[#8B5E3C]/45 bg-[#FFFBF2]/65 flex items-center justify-center text-[14.5px] font-bold text-[#8B5E3C] text-center"
                              >
                                {side.noTrade
                                  ? `${side.title}: No trade (0R)`
                                  : side.tradesCount === 0
                                    ? `No ${side.shortRole.toLowerCase()} trades on this day`
                                    : `No trade #${pair.index} on ${side.title}`}
                              </div>
                            );
                          }
                          const isWin = trade.outcome === 'win';
                          const isLoss = trade.outcome === 'loss';
                          const isBE = trade.outcome === 'breakeven';
                          return (
                            <article
                              key={trade.id}
                              className="p-2.5 rounded-xl border-2 border-[#8B5E3C] bg-[#FFFDF7] space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1 min-w-0">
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
                                  <span className="px-2 py-0.5 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E]">
                                    {trade.sessionLabel}
                                  </span>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded-lg border border-[#8B5E3C] text-[14px] font-extrabold tabular-nums shrink-0 ${
                                    isWin
                                      ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                                      : isLoss
                                        ? 'bg-[#F5B8B0] text-[#9B2C20]'
                                        : 'bg-[#F7E2A0]/70 text-[#5C3D2E]'
                                  }`}
                                >
                                  {formatBacktestResultPair(
                                    trade.usdResult,
                                    trade.rResult
                                  )}
                                  {isBE ? ' (BE)' : ''}
                                </span>
                              </div>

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
                                    {isNoManagementTag(mTag)
                                      ? NO_MANAGEMENT_DISPLAY_LABEL
                                      : mTag}
                                  </span>
                                ))}
                                {trade.tags.length === 0 ? (
                                  <span className="px-2 py-0.5 rounded-full bg-[#BFE3C0]/70 border border-[#8B5E3C] text-[12px] font-extrabold text-[#2F6B3A]">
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
                                <p className="text-[14px] font-semibold text-[#5C3D2E] m-0 break-words">
                                  {trade.note}
                                </p>
                              )}

                              {trade.allCharts.length > 0 && (
                                <div className="flex items-center gap-1.5 pt-0.5">
                                  {trade.allCharts.slice(0, 2).map((ch) => (
                                    <div
                                      key={ch.slot}
                                      className="w-[120px] shrink-0"
                                    >
                                      <ChartThumb
                                        chart={ch}
                                        showSlotPill={true}
                                        onClick={() =>
                                          onOpenViewerItems({
                                            dateIso: selectedDate,
                                            symbol: selectedSymbol,
                                            attemptId:
                                              side.kind === 'attempt'
                                                ? side.optionId
                                                : '',
                                            items: side.viewerItems,
                                            initialTradeId:
                                              trade.viewerTrade.id,
                                            initialSlot: ch.slot,
                                            isReadOnlyJournal:
                                              side.kind === 'real',
                                          })
                                        }
                                      />
                                    </div>
                                  ))}
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Right 5/12: Aligned Stats Table */}
              <div className="lg:col-span-5 min-h-0 panel-scroll pr-0.5">
                <CompareStatsTable
                  sideA={compareModel.sideA}
                  sideB={compareModel.sideB}
                  rows={compareModel.rows}
                  tintA={tintA}
                  tintB={tintB}
                />
              </div>
            </div>
          </div>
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
