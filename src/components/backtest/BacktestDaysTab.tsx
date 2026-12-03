import React, { useState, useMemo, useCallback } from 'react';
import {
  List,
  Calendar as CalendarIcon,
  Search,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  BookOpen,
  Play,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { BacktestRecord } from '../../types/backtest';
import { DayRecord } from '../../types/day';
import {
  BacktestDaySummary,
  buildBacktestDaySummaries,
  formatBacktestSignedR,
} from '../../utils/backtestCalculations';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';

export interface BacktestDaysTabProps {
  backtestsMap: Record<string, BacktestRecord>;
  daysMap: Record<string, DayRecord>;
  expandedKeys: Set<string>;
  onToggleExpandKey: (key: string) => void;
  deletingDayKeys: Set<string>;
  deletingAttemptIds: Set<string>;
  fadingOutDayKeys?: Set<string>;
  fadingOutAttemptIds?: Set<string>;
  onOpenDayInLog: (
    dateIso: string,
    symbol: string,
    attemptId?: string | null
  ) => void;
  onDeleteDay: (
    dateIso: string,
    symbol: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
  onDeleteAttempt: (
    dateIso: string,
    symbol: string,
    attemptId: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

type PendingDeleteTarget =
  | { kind: 'day'; key: string; date: string; symbol: string; attemptsCount: number }
  | {
      kind: 'attempt';
      key: string;
      date: string;
      symbol: string;
      attemptId: string;
      attemptNumber: number;
      label: string;
    };

const MONTH_NAMES = [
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

const WEEKDAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// ============================================================================
// MEMOIZED DAY ROW — NEVER RE-RENDERS FROM UNRELATED STATUS / SYNC / MENU STATE
// ============================================================================
interface BacktestDayRowProps {
  item: BacktestDaySummary;
  isExpanded: boolean;
  isDeletingDay: boolean;
  isFadingOutDay: boolean;
  deletingAttemptIds: Set<string>;
  fadingOutAttemptIds?: Set<string>;
  onToggleExpand: (key: string) => void;
  onOpenDayInLog: (
    dateIso: string,
    symbol: string,
    attemptId?: string | null
  ) => void;
  onRequestDeleteDay: (target: Extract<PendingDeleteTarget, { kind: 'day' }>) => void;
  onRequestDeleteAttempt: (
    target: Extract<PendingDeleteTarget, { kind: 'attempt' }>
  ) => void;
}

const BacktestDayRow: React.FC<BacktestDayRowProps> = React.memo(
  ({
    item,
    isExpanded,
    isDeletingDay,
    isFadingOutDay,
    deletingAttemptIds,
    fadingOutAttemptIds,
    onToggleExpand,
    onOpenDayInLog,
    onRequestDeleteDay,
    onRequestDeleteAttempt,
  }) => {
    const drawerId = `bt-days-drawer-${item.date}-${item.symbol}`;

    const handleRowClick = () => {
      if (isDeletingDay) return;
      onOpenDayInLog(item.date, item.symbol, null);
    };

    const handleRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isDeletingDay) return;
      // Ignore keyboard events originating from nested action buttons
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpenDayInLog(item.date, item.symbol, null);
      }
    };

    const handleArrowClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (isDeletingDay) return;
      onToggleExpand(item.key);
    };

    const handleArrowKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (isDeletingDay) return;
        onToggleExpand(item.key);
      }
    };

    const handleDeleteDayClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (isDeletingDay) return;
      onRequestDeleteDay({
        kind: 'day',
        key: item.key,
        date: item.date,
        symbol: item.symbol,
        attemptsCount: item.attemptsCount,
      });
    };

    const handleDeleteDayKeyDown = (
      e: React.KeyboardEvent<HTMLButtonElement>
    ) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (isDeletingDay) return;
        onRequestDeleteDay({
          kind: 'day',
          key: item.key,
          date: item.date,
          symbol: item.symbol,
          attemptsCount: item.attemptsCount,
        });
      }
    };

    return (
      <div
        data-testid={`bt-days-row-${item.date}-${item.symbol}`}
        data-deleting={isDeletingDay ? 'true' : 'false'}
        className={`bt-row-fade-in rounded-xl border-2 bg-[#FFFBF2] overflow-hidden transition-[background-color,border-color,box-shadow,opacity] duration-150 ease-out ${
          isFadingOutDay
            ? 'bt-row-fade-out border-[#8B5E3C]/60'
            : isDeletingDay
              ? 'opacity-45 pointer-events-none select-none border-[#8B5E3C]/60'
              : 'border-[#8B5E3C] hover:border-[#5C3D2E] hover:shadow-[0_4px_12px_rgba(92,61,46,0.14)]'
        }`}
      >
        {/* Fixed-height collapsed row (~64px): hover changes ONLY bg/border/shadow — ZERO scale/translate/border-width change */}
        <div
          role="button"
          tabIndex={isDeletingDay ? -1 : 0}
          aria-disabled={isDeletingDay || undefined}
          onClick={handleRowClick}
          onKeyDown={handleRowKeyDown}
          className="min-h-[64px] px-3.5 py-2 grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 items-center gap-2 cursor-pointer hover:bg-[#E2DCEB]/45 transition-colors duration-150 ease-out"
        >
          <div className="lg:col-span-2 flex items-center gap-2 min-w-0">
            <span className="font-heading text-[16px] font-bold text-[#5C3D2E] tabular-nums whitespace-nowrap">
              {item.date}
            </span>
          </div>

          <div className="lg:col-span-1 text-[15px] font-extrabold text-[#8B5E3C]">
            {item.weekday}
          </div>

          <div className="lg:col-span-2 flex flex-wrap items-center gap-1.5">
            <span className="px-2.5 py-0.5 rounded-lg bg-[#E2DCEB] border border-[#8B5E3C] font-heading text-[14.5px] font-bold text-[#5C3D2E]">
              {item.symbol}
            </span>
            {item.hasJournalDay && (
              <span
                data-testid={`bt-days-journal-chip-${item.date}`}
                title="A real journal day exists for this same market date"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] whitespace-nowrap"
              >
                <BookOpen className="w-3 h-3 text-[#8B5E3C]" />
                <span>Journal day exists</span>
              </span>
            )}
          </div>

          <div className="lg:col-span-1 text-left lg:text-right text-[16px] font-extrabold text-[#5C3D2E] tabular-nums">
            {item.attemptsCount}{' '}
            <span className="lg:hidden text-[14px] text-[#8B5E3C]">
              {item.attemptsCount === 1 ? 'attempt' : 'attempts'}
            </span>
          </div>

          <div className="lg:col-span-2 text-left lg:text-right tabular-nums">
            <span
              className={`inline-block px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[15px] font-extrabold ${
                item.bestAttemptR > 0
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : item.bestAttemptR < 0
                    ? 'bg-[#F5B8B0] text-[#9B2C20]'
                    : 'bg-[#FFFDF7] text-[#5C3D2E]'
              }`}
            >
              {formatBacktestSignedR(item.bestAttemptR)}
            </span>
          </div>

          <div className="lg:col-span-2 text-left lg:text-right tabular-nums">
            <span
              className={`inline-block px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[15px] font-extrabold ${
                item.latestAttemptR > 0
                  ? 'bg-[#BFE3C0]/80 text-[#2F6B3A]'
                  : item.latestAttemptR < 0
                    ? 'bg-[#F5B8B0]/80 text-[#9B2C20]'
                    : 'bg-[#FFFDF7] text-[#5C3D2E]'
              }`}
            >
              {formatBacktestSignedR(item.latestAttemptR)}
            </span>
          </div>

          {/* 44x44px hit targets (>=48px on tablet via .bt-action-icon-btn) with 10px gap, zero scale-on-active */}
          <div className="col-span-2 sm:col-span-6 lg:col-span-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              data-testid={`bt-days-expand-${item.date}-${item.symbol}`}
              aria-expanded={isExpanded}
              aria-controls={drawerId}
              aria-label={
                isExpanded
                  ? `Hide attempts for ${item.date} ${item.symbol}`
                  : `Show attempts for ${item.date} ${item.symbol}`
              }
              title={isExpanded ? 'Hide attempts' : 'Show attempts'}
              disabled={isDeletingDay}
              onClick={handleArrowClick}
              onKeyDown={handleArrowKeyDown}
              className="no-scale-active bt-action-icon-btn w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB] border border-[#8B5E3C] hover:border-[#5C3D2E] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors duration-150 ease-out"
            >
              <ChevronDown
                className={`bt-chevron-rotate w-5 h-5 transition-transform duration-200 ease-out ${
                  isExpanded ? 'rotate-180' : 'rotate-0'
                }`}
              />
            </button>

            <button
              type="button"
              data-testid={`bt-days-delete-${item.date}-${item.symbol}`}
              aria-label={`Delete all backtest attempts for ${item.date} ${item.symbol}`}
              title="Delete backtested day"
              disabled={isDeletingDay}
              onClick={handleDeleteDayClick}
              onKeyDown={handleDeleteDayKeyDown}
              className="no-scale-active bt-action-icon-btn w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl bg-[#F8D0CC] hover:bg-[#F5B8B0] border border-[#8B5E3C] hover:border-[#9B2C20] text-[#9B2C20] flex items-center justify-center cursor-pointer transition-colors duration-150 ease-out"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Expanded attempts drawer (normal flow, opacity + small translateY animation) */}
        {isExpanded && (
          <div
            id={drawerId}
            data-testid={`bt-days-drawer-${item.date}-${item.symbol}`}
            className="bt-drawer-enter px-3.5 py-2.5 bg-[#FFFDF7] border-t border-[#8B5E3C]/50 space-y-1.5"
          >
            {item.attempts.map(({ attempt, totals }) => {
              const isDeletingAtt = deletingAttemptIds.has(attempt.id);
              const isFadingAtt = Boolean(fadingOutAttemptIds?.has(attempt.id));
              return (
                <div
                  key={attempt.id}
                  data-deleting={isDeletingAtt ? 'true' : 'false'}
                  className={`px-3 py-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/70 flex flex-wrap items-center justify-between gap-2 transition-opacity duration-150 ${
                    isFadingAtt
                      ? 'bt-row-fade-out'
                      : isDeletingAtt
                        ? 'opacity-45 pointer-events-none select-none'
                        : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-heading text-[15px] font-bold text-[#5C3D2E]">
                      Attempt {attempt.number}: {attempt.label}
                    </span>
                    {(attempt.dayKnown || attempt.number >= 2) && (
                      <span className="px-2 py-0.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E]">
                        Day already known
                      </span>
                    )}
                    <span className="text-[14px] font-bold text-[#8B5E3C] tabular-nums">
                      {totals.tradesCount} trades •{' '}
                      {totals.winRate.toFixed(0)}% WR • Done {attempt.doneOn}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-lg border border-[#8B5E3C] text-[14.5px] font-extrabold tabular-nums ${
                        totals.totalR > 0
                          ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                          : totals.totalR < 0
                            ? 'bg-[#F5B8B0] text-[#9B2C20]'
                            : 'bg-[#FFFDF7] text-[#5C3D2E]'
                      }`}
                    >
                      {formatBacktestSignedR(totals.totalR)}
                    </span>

                    <button
                      type="button"
                      disabled={isDeletingAtt}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenDayInLog(item.date, item.symbol, attempt.id);
                      }}
                      className="no-scale-active h-[44px] min-h-[44px] px-3.5 rounded-xl bg-[#E2DCEB] hover:bg-[#D5CCE4] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] cursor-pointer transition-colors duration-150"
                    >
                      Open
                    </button>

                    <button
                      type="button"
                      disabled={isDeletingAtt}
                      aria-label={`Delete attempt ${attempt.number} on ${item.date}`}
                      title={`Delete Attempt ${attempt.number}`}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onRequestDeleteAttempt({
                          kind: 'attempt',
                          key: item.key,
                          date: item.date,
                          symbol: item.symbol,
                          attemptId: attempt.id,
                          attemptNumber: attempt.number,
                          label: attempt.label,
                        });
                      }}
                      className="no-scale-active bt-action-icon-btn w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl bg-[#F8D0CC] hover:bg-[#F5B8B0] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer transition-colors duration-150"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }
);

BacktestDayRow.displayName = 'BacktestDayRow';

export const BacktestDaysTab: React.FC<BacktestDaysTabProps> = React.memo(
  ({
    backtestsMap,
    daysMap,
    expandedKeys,
    onToggleExpandKey,
    deletingDayKeys,
    deletingAttemptIds,
    fadingOutDayKeys,
    fadingOutAttemptIds,
    onOpenDayInLog,
    onDeleteDay,
    onDeleteAttempt,
    onNotify,
  }) => {
    const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [pairFilter, setPairFilter] = useState<string>('ALL');
    const [monthFilter, setMonthFilter] = useState<string>('ALL');
    const [pendingDelete, setPendingDelete] =
      useState<PendingDeleteTarget | null>(null);
    const [deleteFailure, setDeleteFailure] = useState<{
      message: string;
      target: PendingDeleteTarget;
    } | null>(null);

    const allSummaries = useMemo(
      () => buildBacktestDaySummaries(backtestsMap, daysMap),
      [backtestsMap, daysMap]
    );

    const availablePairs = useMemo(() => {
      const s = new Set<string>();
      allSummaries.forEach((d) => s.add(d.symbol));
      return Array.from(s).sort();
    }, [allSummaries]);

    const availableMonths = useMemo(() => {
      const s = new Set<string>();
      allSummaries.forEach((d) => s.add(d.date.slice(0, 7)));
      return Array.from(s).sort((a, b) => b.localeCompare(a));
    }, [allSummaries]);

    const filteredSummaries = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      return allSummaries.filter((item) => {
        if (pairFilter !== 'ALL' && item.symbol !== pairFilter) return false;
        if (monthFilter !== 'ALL' && !item.date.startsWith(monthFilter))
          return false;
        if (q) {
          const hay =
            `${item.date} ${item.weekday} ${item.symbol} ${item.attempts.map((a) => a.attempt.label).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }, [allSummaries, pairFilter, monthFilter, searchQuery]);

    // Calendar month state (defaults to latest backtested day's month or current month)
    const [calMonth, setCalMonth] = useState<{ year: number; month: number }>(
      () => {
        const latest = allSummaries[0]?.date;
        if (latest) {
          const [y, m] = latest.split('-').map(Number);
          if (y && m) return { year: y, month: m - 1 };
        }
        const now = new Date();
        return { year: now.getFullYear(), month: now.getMonth() };
      }
    );

    const summariesByDate = useMemo(() => {
      const map = new Map<string, BacktestDaySummary[]>();
      for (const s of filteredSummaries) {
        const list = map.get(s.date) || [];
        list.push(s);
        map.set(s.date, list);
      }
      return map;
    }, [filteredSummaries]);

    const calendarCells = useMemo(() => {
      const firstOfMonth = new Date(calMonth.year, calMonth.month, 1);
      const startDow = firstOfMonth.getDay();
      const startDate = new Date(calMonth.year, calMonth.month, 1 - startDow);
      const cells: Array<{
        dateIso: string;
        dayNum: number;
        inCurrentMonth: boolean;
      }> = [];
      for (let i = 0; i < 42; i++) {
        const d = new Date(
          startDate.getFullYear(),
          startDate.getMonth(),
          startDate.getDate() + i
        );
        const iso = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
        cells.push({
          dateIso: iso,
          dayNum: d.getDate(),
          inCurrentMonth: d.getMonth() === calMonth.month,
        });
      }
      return cells;
    }, [calMonth]);

    const shiftCalMonth = useCallback((delta: number) => {
      setCalMonth((prev) => {
        const d = new Date(prev.year, prev.month + delta, 1);
        return { year: d.getFullYear(), month: d.getMonth() };
      });
    }, []);

    const handleRequestDeleteDay = useCallback(
      (target: Extract<PendingDeleteTarget, { kind: 'day' }>) => {
        setDeleteFailure(null);
        setPendingDelete(target);
      },
      []
    );

    const handleRequestDeleteAttempt = useCallback(
      (target: Extract<PendingDeleteTarget, { kind: 'attempt' }>) => {
        setDeleteFailure(null);
        setPendingDelete(target);
      },
      []
    );

    const executeConfirmedDelete = useCallback(
      async (target: PendingDeleteTarget) => {
        setDeleteFailure(null);
        setPendingDelete(null);

        if (target.kind === 'day') {
          const res = await onDeleteDay(target.date, target.symbol);
          if (res.ok) {
            onNotify?.(
              `Deleted practice day ${target.date} (${target.symbol})`,
              'info'
            );
          } else {
            setDeleteFailure({
              message:
                res.errorText ||
                `Could not delete ${target.date} (${target.symbol}). Row was kept safe.`,
              target,
            });
          }
        } else {
          const res = await onDeleteAttempt(
            target.date,
            target.symbol,
            target.attemptId
          );
          if (res.ok) {
            onNotify?.(`Deleted Attempt ${target.attemptNumber}`, 'info');
          } else {
            setDeleteFailure({
              message:
                res.errorText ||
                `Could not delete Attempt ${target.attemptNumber}. It was kept safe.`,
              target,
            });
          }
        }
      },
      [onDeleteDay, onDeleteAttempt, onNotify]
    );

    return (
      <div
        data-testid="backtest-days-tab"
        className="paper-sheet h-full min-h-0 flex flex-col overflow-hidden"
      >
        {/* FIXED 48px HEADER with List | Calendar toggle */}
        <div className="h-[48px] min-h-[48px] shrink-0 px-3.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0 whitespace-nowrap">
              REPLAYED MARKET DAYS ({filteredSummaries.length})
            </h2>
          </div>

          <div
            role="group"
            aria-label="Days view mode"
            className="h-[36px] p-0.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] inline-flex items-center gap-0.5 shrink-0"
          >
            <button
              type="button"
              data-testid="bt-days-view-list"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={`no-scale-active h-[30px] px-3 rounded-lg text-[14px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E]'
                  : 'text-[#8B5E3C]'
              }`}
            >
              <List className="w-4 h-4" />
              <span>List</span>
            </button>
            <button
              type="button"
              data-testid="bt-days-view-calendar"
              aria-pressed={viewMode === 'calendar'}
              onClick={() => setViewMode('calendar')}
              className={`no-scale-active h-[30px] px-3 rounded-lg text-[14px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E]'
                  : 'text-[#8B5E3C]'
              }`}
            >
              <CalendarIcon className="w-4 h-4" />
              <span>Calendar</span>
            </button>
          </div>
        </div>

        {/* ONE FIXED FILTER ROW (Search, Pair, Month) */}
        <div
          data-testid="bt-days-filter-row"
          className="h-[56px] min-h-[56px] shrink-0 px-3.5 py-2 bg-[#FFFBF2] border-b border-[#8B5E3C]/65 flex items-center justify-between gap-2 overflow-x-auto"
        >
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <div className="relative flex-1 min-w-[180px] max-w-[340px]">
              <Search className="w-4 h-4 text-[#8B5E3C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search backtested days"
                data-testid="bt-days-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search date, pair, or attempt label..."
                className="touch-input w-full h-[38px] pl-9 pr-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] placeholder-[#8B5E3C]/65 outline-none"
              />
            </div>

            <select
              aria-label="Filter by pair"
              data-testid="bt-days-pair-filter"
              value={pairFilter}
              onChange={(e) => setPairFilter(e.target.value)}
              className="touch-input h-[38px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] outline-none cursor-pointer shrink-0"
            >
              <option value="ALL">All pairs</option>
              {availablePairs.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            {viewMode === 'list' && (
              <select
                aria-label="Filter by month"
                data-testid="bt-days-month-filter"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="touch-input h-[38px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] outline-none cursor-pointer shrink-0"
              >
                <option value="ALL">All months</option>
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {ym}
                  </option>
                ))}
              </select>
            )}
          </div>

          {viewMode === 'calendar' && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => shiftCalMonth(-1)}
                aria-label="Previous month"
                title="Previous month"
                className="no-scale-active touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <span className="font-heading text-[17px] font-bold uppercase text-[#5C3D2E] min-w-[155px] text-center">
                {MONTH_NAMES[calMonth.month]} {calMonth.year}
              </span>
              <button
                type="button"
                onClick={() => shiftCalMonth(1)}
                aria-label="Next month"
                title="Next month"
                className="no-scale-active touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          )}
        </div>

        {/* Red Delete Error Banner with Retry (only shown when server delete fails) */}
        {deleteFailure && (
          <div
            data-testid="bt-days-delete-error"
            className="shrink-0 mx-3 mt-2 px-3.5 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#9B2C20] flex flex-wrap items-center justify-between gap-2 text-[15px] font-extrabold text-[#9B2C20]"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="break-words">{deleteFailure.message}</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="bt-days-delete-retry-btn"
                onClick={() => void executeConfirmedDelete(deleteFailure.target)}
                className="no-scale-active h-[36px] px-3 rounded-lg bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => setDeleteFailure(null)}
                className="no-scale-active h-[36px] px-2.5 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C] text-[13.5px] font-bold text-[#5C3D2E] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* BODY: LIST OR CALENDAR */}
        {allSummaries.length === 0 ? (
          <div
            data-testid="bt-days-empty"
            className="flex-1 flex flex-col items-center justify-center text-center p-8 gap-3 bg-[#FFFDF7]"
          >
            <div className="font-heading text-[22px] font-bold uppercase text-[#8B5E3C]">
              No backtested days yet
            </div>
            <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[400px]">
              Log your first MT5 replay session in LOG and every market date you
              practice will appear here.
            </p>
            <button
              type="button"
              onClick={() =>
                onOpenDayInLog(
                  new Date().toISOString().slice(0, 10),
                  'XAUUSD',
                  null
                )
              }
              className="touch-btn h-[46px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>Start logging in LOG</span>
            </button>
          </div>
        ) : viewMode === 'list' ? (
          <div
            data-testid="bt-days-list-scroll"
            style={{ overflowAnchor: 'none' }}
            className="flex-1 min-h-0 panel-scroll p-3 space-y-2 bg-[#FFFDF7]"
          >
            {/* Fixed-height Column Headings (desktop) */}
            <div className="hidden lg:grid grid-cols-12 gap-2 h-[34px] items-center px-3.5 text-[13.5px] font-extrabold uppercase text-[#8B5E3C] border-b border-[#8B5E3C]/40">
              <span className="col-span-2">Market Date</span>
              <span className="col-span-1">Day</span>
              <span className="col-span-2">Pair</span>
              <span className="col-span-1 text-right">Attempts</span>
              <span className="col-span-2 text-right">Best Attempt R</span>
              <span className="col-span-2 text-right">Latest Attempt R</span>
              <span className="col-span-2 text-right">Actions</span>
            </div>

            {filteredSummaries.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/50 text-[16px] font-bold text-[#5C3D2E]">
                No replayed days match your filter.
              </div>
            ) : (
              filteredSummaries.map((item) => (
                <BacktestDayRow
                  key={item.recordId || item.key}
                  item={item}
                  isExpanded={expandedKeys.has(item.key)}
                  isDeletingDay={deletingDayKeys.has(item.key)}
                  isFadingOutDay={Boolean(fadingOutDayKeys?.has(item.key))}
                  deletingAttemptIds={deletingAttemptIds}
                  fadingOutAttemptIds={fadingOutAttemptIds}
                  onToggleExpand={onToggleExpandKey}
                  onOpenDayInLog={onOpenDayInLog}
                  onRequestDeleteDay={handleRequestDeleteDay}
                  onRequestDeleteAttempt={handleRequestDeleteAttempt}
                />
              ))
            )}
          </div>
        ) : (
          /* CALENDAR VIEW */
          <div
            data-testid="bt-days-calendar-view"
            className="flex-1 min-h-0 p-3 flex flex-col gap-2 bg-[#FFFDF7] overflow-hidden"
          >
            <div className="grid grid-cols-7 gap-1.5 text-center text-[14px] font-extrabold uppercase text-[#8B5E3C] shrink-0">
              {WEEKDAY_HEADERS.map((wd) => (
                <div key={wd} className="py-1">
                  {wd}
                </div>
              ))}
            </div>

            <div className="calendar-6row-grid flex-1 min-h-0">
              {calendarCells.map((cell) => {
                const items = summariesByDate.get(cell.dateIso) || [];
                const hasBacktest = items.length > 0;
                const bestR = hasBacktest
                  ? Math.max(...items.map((x) => x.bestAttemptR))
                  : 0;
                const totalAttempts = items.reduce(
                  (s, x) => s + x.attemptsCount,
                  0
                );
                const primary = items[0];
                const hasJournal = Boolean(
                  daysMap[cell.dateIso]?.trades?.length
                );

                const isWinDay = hasBacktest && bestR > 0;
                const isLossDay = hasBacktest && bestR < 0;
                const isBreakevenDay = hasBacktest && bestR === 0;

                const cellSurfaceClass = isWinDay
                  ? 'bg-[#dcfce7] hover:bg-[#bbf7d0] border-2 border-[#16a34a] hover:border-[#15803d]'
                  : isLossDay
                    ? 'bg-[#fee2e2] hover:bg-[#fecaca] border-2 border-[#dc2626] hover:border-[#b91c1c]'
                    : isBreakevenDay
                      ? 'bg-[#f1ece1] hover:bg-[#e8e0cf] border-2 border-[#8B5E3C]'
                      : cell.inCurrentMonth
                        ? 'bg-[#FFFBF2] hover:bg-[#E2DCEB]/25 border border-[#8B5E3C]/25'
                        : 'bg-[#FFFBF2]/45 border border-[#8B5E3C]/15 opacity-50';

                const dayNumClass = isWinDay
                  ? 'text-[#14532d]'
                  : isLossDay
                    ? 'text-[#7f1d1d]'
                    : isBreakevenDay
                      ? 'text-[#5C3D2E]'
                      : 'text-[#8B5E3C]/85';

                const metaTextClass = isWinDay
                  ? 'text-[#166534]'
                  : isLossDay
                    ? 'text-[#991b1b]'
                    : 'text-[#5C3D2E]';

                return (
                  <button
                    key={cell.dateIso}
                    type="button"
                    data-testid={`bt-cal-cell-${cell.dateIso}`}
                    data-outcome={
                      isWinDay
                        ? 'win'
                        : isLossDay
                          ? 'loss'
                          : isBreakevenDay
                            ? 'breakeven'
                            : 'empty'
                    }
                    onClick={() =>
                      onOpenDayInLog(
                        cell.dateIso,
                        primary?.symbol ||
                          (pairFilter !== 'ALL' ? pairFilter : 'XAUUSD'),
                        null
                      )
                    }
                    className={`no-scale-active calendar-day-cell p-2 rounded-xl text-left flex flex-col justify-between transition-colors duration-150 cursor-pointer ${cellSurfaceClass}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`text-[14.5px] font-extrabold tabular-nums leading-none ${dayNumClass}`}
                      >
                        {cell.dayNum}
                      </span>
                      <div className="flex items-center gap-1">
                        {hasBacktest && (
                          <span
                            title="Backtested day"
                            className={`w-2.5 h-2.5 rounded-full ring-2 ring-[#FFFDF7]/85 ${
                              isWinDay
                                ? 'bg-[#15803d]'
                                : isLossDay
                                  ? 'bg-[#b91c1c]'
                                  : 'bg-[#8B5E3C]'
                            }`}
                          />
                        )}
                        {hasJournal && (
                          <span
                            title="Real journal day exists"
                            className="w-2.5 h-2.5 rounded-full bg-[#5C3D2E] ring-1 ring-[#FFFDF7]"
                          />
                        )}
                      </div>
                    </div>

                    {hasBacktest && (
                      <div className="space-y-0.5 min-w-0">
                        <div
                          data-testid={`bt-cal-r-${cell.dateIso}`}
                          className={`text-[16px] sm:text-[17px] font-extrabold tracking-tight tabular-nums leading-tight ${
                            isWinDay
                              ? 'text-[#14532d]'
                              : isLossDay
                                ? 'text-[#7f1d1d]'
                                : 'text-[#5C3D2E]'
                          }`}
                        >
                          {formatBacktestSignedR(bestR)}
                        </div>
                        <div
                          className={`text-[12.5px] font-bold truncate ${metaTextClass}`}
                        >
                          {primary.symbol} · {totalAttempts}
                          {totalAttempts === 1 ? ' att' : ' atts'}
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="shrink-0 flex flex-wrap items-center gap-4 text-[13.5px] font-bold text-[#5C3D2E] pt-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-[#dcfce7] border-2 border-[#16a34a] inline-block" />
                <span>Profit (+R)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-[#fee2e2] border-2 border-[#dc2626] inline-block" />
                <span>Loss (-R)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-[#f1ece1] border-2 border-[#8B5E3C] inline-block" />
                <span>Breakeven (0R)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#5C3D2E]" />
                <span>Real journal day exists</span>
              </span>
            </div>
          </div>
        )}

        {/* Delete Day / Attempt Confirmation Dialog (focus on Cancel) */}
        <BacktestConfirmDialog
          isOpen={Boolean(pendingDelete)}
          title={
            pendingDelete?.kind === 'day'
              ? 'Delete backtested day?'
              : 'Delete practice attempt?'
          }
          message={
            pendingDelete?.kind === 'day'
              ? `Delete all ${pendingDelete.attemptsCount} practice ${pendingDelete.attemptsCount === 1 ? 'attempt' : 'attempts'} for ${pendingDelete.date} (${pendingDelete.symbol}) and any uploaded charts? This only removes practice data.`
              : pendingDelete?.kind === 'attempt'
                ? `Delete Attempt ${pendingDelete.attemptNumber} ("${pendingDelete.label}") on ${pendingDelete.date} (${pendingDelete.symbol})?`
                : ''
          }
          confirmLabel={
            pendingDelete?.kind === 'day' ? 'Delete day' : 'Delete attempt'
          }
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            if (!pendingDelete) return;
            void executeConfirmedDelete(pendingDelete);
          }}
        />
      </div>
    );
  }
);

BacktestDaysTab.displayName = 'BacktestDaysTab';
export default BacktestDaysTab;
