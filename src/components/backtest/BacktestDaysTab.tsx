import React, { useState, useMemo } from 'react';
import {
  List,
  Calendar as CalendarIcon,
  Search,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  BookOpen,
  Play,
} from 'lucide-react';
import { BacktestRecord } from '../../types/backtest';
import { DayRecord } from '../../types/day';
import {
  BacktestDaySummary,
  buildBacktestDaySummaries,
  formatBacktestSignedR,
} from '../../utils/backtestCalculations';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';

interface BacktestDaysTabProps {
  backtestsMap: Record<string, BacktestRecord>;
  daysMap: Record<string, DayRecord>;
  onOpenDayInLog: (
    dateIso: string,
    symbol: string,
    attemptId?: string | null
  ) => void;
  onDeleteDay: (dateIso: string, symbol: string) => void;
  onDeleteAttempt: (dateIso: string, symbol: string, attemptId: string) => void;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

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

export const BacktestDaysTab: React.FC<BacktestDaysTabProps> = ({
  backtestsMap,
  daysMap,
  onOpenDayInLog,
  onDeleteDay,
  onDeleteAttempt,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [pairFilter, setPairFilter] = useState<string>('ALL');
  const [monthFilter, setMonthFilter] = useState<string>('ALL');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'day'; date: string; symbol: string; attemptsCount: number }
    | {
        kind: 'attempt';
        date: string;
        symbol: string;
        attemptId: string;
        attemptNumber: number;
        label: string;
      }
    | null
  >(null);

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

  // Map YYYY-MM-DD -> summaries for calendar cells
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

  const shiftCalMonth = (delta: number) => {
    setCalMonth((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  return (
    <div
      data-testid="backtest-days-tab"
      className="paper-sheet h-full min-h-0 flex flex-col overflow-hidden"
    >
      {/* FIXED 48px HEADER with List | Calendar toggle */}
      <div className="h-[48px] shrink-0 px-3.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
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
            className={`h-[30px] px-3 rounded-lg text-[14px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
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
            className={`h-[30px] px-3 rounded-lg text-[14px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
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
        className="min-h-[52px] shrink-0 px-3.5 py-2 bg-[#FFFBF2] border-b border-[#8B5E3C]/65 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[200px] max-w-[340px]">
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
            className="touch-input h-[38px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] outline-none cursor-pointer"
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
              className="touch-input h-[38px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] outline-none cursor-pointer"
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
              className="touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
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
              className="touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>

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
        <div className="flex-1 min-h-0 panel-scroll p-3 space-y-2 bg-[#FFFDF7]">
          {/* Column Headings (desktop) */}
          <div className="hidden lg:grid grid-cols-12 gap-2 px-3.5 py-1.5 text-[13.5px] font-extrabold uppercase text-[#8B5E3C] border-b border-[#8B5E3C]/40">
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
            filteredSummaries.map((item) => {
              const isExpanded = expandedKey === item.key;
              return (
                <div
                  key={item.key}
                  data-testid={`bt-days-row-${item.date}-${item.symbol}`}
                  className="rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] overflow-hidden"
                >
                  {/* Main clickable ~56px row */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenDayInLog(item.date, item.symbol, null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenDayInLog(item.date, item.symbol, null);
                      }
                    }}
                    className="min-h-[56px] px-3.5 py-2 grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 items-center gap-2 cursor-pointer hover:bg-[#E2DCEB]/45 transition-colors"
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

                    <div
                      className="col-span-2 sm:col-span-6 lg:col-span-2 flex items-center justify-end gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        data-testid={`bt-days-expand-${item.date}-${item.symbol}`}
                        onClick={() =>
                          setExpandedKey((prev) =>
                            prev === item.key ? null : item.key
                          )
                        }
                        aria-label={`Show attempts for ${item.date}`}
                        title="Show attempts"
                        className="trade-icon-btn rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        data-testid={`bt-days-delete-${item.date}-${item.symbol}`}
                        onClick={() =>
                          setPendingDelete({
                            kind: 'day',
                            date: item.date,
                            symbol: item.symbol,
                            attemptsCount: item.attemptsCount,
                          })
                        }
                        aria-label={`Delete all backtest attempts for ${item.date} ${item.symbol}`}
                        title="Delete backtested day"
                        className="trade-icon-btn rounded-lg bg-[#F8D0CC] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded attempts drawer (for opening or deleting an individual attempt) */}
                  {isExpanded && (
                    <div className="px-3.5 py-2.5 bg-[#FFFDF7] border-t border-[#8B5E3C]/50 space-y-1.5">
                      {item.attempts.map(({ attempt, totals }) => (
                        <div
                          key={attempt.id}
                          className="px-3 py-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/70 flex flex-wrap items-center justify-between gap-2"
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
                              {totals.winRate.toFixed(0)}% WR • Done{' '}
                              {attempt.doneOn}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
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
                              onClick={() =>
                                onOpenDayInLog(
                                  item.date,
                                  item.symbol,
                                  attempt.id
                                )
                              }
                              className="h-[34px] px-3 rounded-lg bg-[#E2DCEB] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                            >
                              Open
                            </button>

                            <button
                              type="button"
                              aria-label={`Delete attempt ${attempt.number}`}
                              title={`Delete Attempt ${attempt.number}`}
                              onClick={() =>
                                setPendingDelete({
                                  kind: 'attempt',
                                  date: item.date,
                                  symbol: item.symbol,
                                  attemptId: attempt.id,
                                  attemptNumber: attempt.number,
                                  label: attempt.label,
                                })
                              }
                              className="w-[34px] h-[34px] rounded-lg bg-[#F8D0CC] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* CALENDAR VIEW (same warm paper grid style as HISTORY, lavender dot + R under date) */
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

              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  data-testid={`bt-cal-cell-${cell.dateIso}`}
                  onClick={() =>
                    onOpenDayInLog(
                      cell.dateIso,
                      primary?.symbol ||
                        (pairFilter !== 'ALL' ? pairFilter : 'XAUUSD'),
                      null
                    )
                  }
                  className={`calendar-day-cell p-1.5 rounded-xl border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                    hasBacktest
                      ? 'bg-[#E2DCEB]/55 border-2 border-[#8B5E3C]'
                      : cell.inCurrentMonth
                        ? 'bg-[#FFFBF2] border-[#8B5E3C]/35 hover:bg-[#E2DCEB]/25'
                        : 'bg-[#FFFBF2]/45 border-[#8B5E3C]/20 opacity-55'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[14.5px] font-extrabold text-[#5C3D2E] tabular-nums leading-none">
                      {cell.dayNum}
                    </span>
                    <div className="flex items-center gap-1">
                      {hasBacktest && (
                        <span
                          title="Backtested day"
                          className="w-2.5 h-2.5 rounded-full bg-[#8B5E3C] ring-2 ring-[#E2DCEB]"
                        />
                      )}
                      {hasJournal && (
                        <span
                          title="Real journal day exists"
                          className="w-2 h-2 rounded-full bg-[#2F6B3A]"
                        />
                      )}
                    </div>
                  </div>

                  {hasBacktest && (
                    <div className="space-y-0.5 min-w-0">
                      <div
                        className={`text-[14px] font-extrabold tabular-nums leading-tight ${
                          bestR > 0
                            ? 'text-[#2F6B3A]'
                            : bestR < 0
                              ? 'text-[#9B2C20]'
                              : 'text-[#5C3D2E]'
                        }`}
                      >
                        {formatBacktestSignedR(bestR)}
                      </div>
                      <div className="text-[12px] font-bold text-[#5C3D2E] truncate">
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
              <span className="w-3 h-3 rounded-full bg-[#8B5E3C] ring-2 ring-[#E2DCEB]" />
              <span>Backtested day (shows best R)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#2F6B3A]" />
              <span>Real journal day exists</span>
            </span>
          </div>
        </div>
      )}

      {/* Delete Day / Attempt Confirmation Dialog */}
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
          if (pendingDelete.kind === 'day') {
            onDeleteDay(pendingDelete.date, pendingDelete.symbol);
            onNotify?.(
              `Deleted practice day ${pendingDelete.date} (${pendingDelete.symbol})`,
              'info'
            );
          } else {
            onDeleteAttempt(
              pendingDelete.date,
              pendingDelete.symbol,
              pendingDelete.attemptId
            );
            onNotify?.(
              `Deleted Attempt ${pendingDelete.attemptNumber}`,
              'info'
            );
          }
          setPendingDelete(null);
        }}
      />
    </div>
  );
};
