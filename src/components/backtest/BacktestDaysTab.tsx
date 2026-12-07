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
  Check,
  X,
  Camera,
  ExternalLink,
  SkipForward,
  RotateCcw,
} from 'lucide-react';
import {
  BacktestRecord,
  getTradeManagementTags,
  isNoManagementTag,
  isNoTradeAttempt,
} from '../../types/backtest';
import { DayRecord } from '../../types/day';
import {
  BACKTEST_BREAKEVEN_THRESHOLD_R,
  BacktestDaySummary,
  buildBacktestDaySummaries,
  countBacktestDaySummaries,
  formatBacktestSignedR,
  formatBacktestWLB,
  round2,
} from '../../utils/backtestCalculations';
import { formatReadableDate, getTodayDateISO } from '../../utils/formatters';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';
import { NoTradePopover } from './NoTradePopover';
import { GalaxyAuroraBg } from '../live/GalaxyAuroraBg';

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
  onMarkNoTrade?: (
    dateIso: string,
    symbol: string,
    attemptId: string | null,
    payload: { reason?: string; note?: string }
  ) => { ok: boolean; attemptId: string };
  onUnmarkNoTrade?: (
    dateIso: string,
    symbol: string,
    attemptId: string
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
            {item.isNoTradeDay ? (
              <span
                data-testid={`bt-days-row-notrade-${item.date}`}
                title={
                  [item.noTradeReason, item.noTradeNote]
                    .filter(Boolean)
                    .join(' — ') || 'No trade (0R)'
                }
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border border-[#7c748a] bg-[#ece9f2] text-[#5C3D2E] text-[14.5px] font-extrabold"
              >
                <SkipForward className="w-3.5 h-3.5 shrink-0" />
                <span>No trade</span>
              </span>
            ) : (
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
            )}
          </div>

          <div className="lg:col-span-2 text-left lg:text-right tabular-nums">
            {item.isNoTradeDay ? (
              <span className="inline-block px-2.5 py-0.5 rounded-lg border border-[#7c748a]/75 bg-[#ece9f2]/75 text-[#5C3D2E] text-[14px] font-extrabold">
                0.00R
              </span>
            ) : (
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
            )}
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
              const attNoTrade = isNoTradeAttempt(attempt);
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
                    {attNoTrade ? (
                      <span className="text-[14px] font-bold text-[#5C3D2E]">
                        {[attempt.noTradeReason, attempt.noTradeNote]
                          .filter(Boolean)
                          .join(' — ') || 'Marked as No trade (0R)'}
                      </span>
                    ) : (
                      <span
                        title={`Break-even trades (within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R) are not counted as wins.`}
                        className="text-[14px] font-bold text-[#8B5E3C] tabular-nums"
                      >
                        {totals.tradesCount} trades •{' '}
                        {formatBacktestWLB(
                          totals.wins,
                          totals.losses,
                          totals.breakeven
                        )}{' '}
                        • {totals.winRate.toFixed(0)}% WR • Done {attempt.doneOn}
                      </span>
                    )}
                    {!attNoTrade &&
                      (() => {
                        const mgmtSet = new Set<string>();
                        for (const tr of attempt.trades || []) {
                          for (const t of getTradeManagementTags(tr)) {
                            if (!isNoManagementTag(t)) mgmtSet.add(t);
                          }
                        }
                        const tags = Array.from(mgmtSet);
                        if (tags.length === 0) return null;
                        return tags.map((t) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] whitespace-nowrap"
                          >
                            {t}
                          </span>
                        ));
                      })()}
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    {attNoTrade ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[#7c748a] bg-[#ece9f2] text-[#5C3D2E] text-[14px] font-extrabold">
                        <SkipForward className="w-3.5 h-3.5" />
                        <span>No trade</span>
                      </span>
                    ) : (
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
                    )}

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
    onMarkNoTrade,
    onUnmarkNoTrade,
    onDeleteDay,
    onDeleteAttempt,
    onNotify,
  }) => {
    const [viewMode, setViewMode] = useState<'list' | 'calendar'>('calendar');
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
    const todayIso = getTodayDateISO();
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
    const [selectedCalDate, setSelectedCalDate] = useState<string>(
      () => allSummaries[0]?.date || todayIso
    );
    const [isDaysNoTradePopoverOpen, setIsDaysNoTradePopoverOpen] =
      useState<boolean>(false);

    const summariesByDate = useMemo(() => {
      const map = new Map<string, BacktestDaySummary[]>();
      for (const s of filteredSummaries) {
        const list = map.get(s.date) || [];
        list.push(s);
        map.set(s.date, list);
      }
      return map;
    }, [filteredSummaries]);

    // Always render 6 fixed rows (42 slots) with clean blank leading/trailing slots — matching History calendar
    const calendarGrid = useMemo(() => {
      const firstDayOfWeek = new Date(
        Date.UTC(calMonth.year, calMonth.month, 1)
      ).getUTCDay();
      const daysInMonth = new Date(
        Date.UTC(calMonth.year, calMonth.month + 1, 0)
      ).getUTCDate();
      const leadingBlanks = Array.from({ length: firstDayOfWeek }, (_, i) => i);
      const trailingBlanks = Array.from(
        { length: Math.max(0, 42 - (firstDayOfWeek + daysInMonth)) },
        (_, i) => i
      );
      const mm = pad2(calMonth.month + 1);
      const days = Array.from({ length: daysInMonth }, (_, idx) => {
        const dayNum = idx + 1;
        const dateIso = `${calMonth.year}-${mm}-${pad2(dayNum)}`;
        return { dateIso, dayNum };
      });
      return { leadingBlanks, days, trailingBlanks };
    }, [calMonth]);

    const currentCalMonthPrefix = `${calMonth.year}-${pad2(calMonth.month + 1)}`;

    const filteredDayCounts = useMemo(
      () => countBacktestDaySummaries(filteredSummaries),
      [filteredSummaries]
    );

    const monthStats = useMemo(() => {
      const inMonth = filteredSummaries.filter((s) =>
        s.date.startsWith(currentCalMonthPrefix)
      );
      const { replayedTradingDaysCount, noTradeDaysCount } =
        countBacktestDaySummaries(inMonth);
      let winDays = 0;
      let lossDays = 0;
      let totalBestR = 0;
      let totalTrades = 0;
      for (const item of inMonth) {
        if (item.isNoTradeDay) continue;
        if (item.bestAttemptR > 0) winDays += 1;
        else if (item.bestAttemptR < 0) lossDays += 1;
        totalBestR = round2(totalBestR + item.bestAttemptR);
        for (const a of item.attempts) {
          totalTrades += a.totals.tradesCount;
        }
      }
      return {
        items: inMonth,
        daysCount: replayedTradingDaysCount,
        noTradeDaysCount,
        winDays,
        lossDays,
        totalBestR,
        totalTrades,
      };
    }, [filteredSummaries, currentCalMonthPrefix]);

    const selectedDayItems = useMemo(
      () => summariesByDate.get(selectedCalDate) || [],
      [summariesByDate, selectedCalDate]
    );

    const selectedDayHasJournal = Boolean(
      daysMap[selectedCalDate]?.trades?.length
    );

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
            <h2
              data-testid="bt-days-header-title"
              className="font-heading text-[18px] font-bold text-[#5C3D2E] m-0 truncate"
            >
              Replayed market days ({filteredDayCounts.replayedTradingDaysCount})
              {filteredDayCounts.noTradeDaysCount > 0
                ? ` + ${filteredDayCounts.noTradeDaysCount} no-trade ${
                    filteredDayCounts.noTradeDaysCount === 1 ? 'day' : 'days'
                  }`
                : ''}
            </h2>
          </div>

          <div
            role="group"
            aria-label="Days view mode"
            className="h-[36px] p-0.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] inline-flex items-center gap-0.5 shrink-0"
          >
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
          /* HISTORY-STYLE CALENDAR VIEW (2-col split: crisp square monthly grid left + Month Summary & Selected Day right) */
          <div
            data-testid="bt-days-calendar-view"
            className="flex-1 min-h-0 p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 bg-[#FFFDF7] overflow-y-auto lg:overflow-hidden"
          >
            {/* LEFT (~42%): Framed History-Style Monthly Calendar */}
            <div className="shared-cal-wrapper live-galaxy-card live-galaxy-calendar bt-days-cal-panel lg:col-span-5 flex flex-col min-h-[480px] lg:min-h-0 h-full gap-1.5">
              <GalaxyAuroraBg variant="calendar" />
              {/* Month Title Bar with Prev / Next Month Buttons */}
              <div className="shared-cal-header h-[52px] min-h-[52px] px-3 py-1 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => shiftCalMonth(-1)}
                  aria-label="Previous month"
                  title="Previous month"
                  className="no-scale-active touch-btn w-10 h-10 rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border-2 border-[#8B5E3C] flex items-center justify-center text-[#5C3D2E] cursor-pointer transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <h3 className="font-heading text-[20px] sm:text-[22px] font-bold uppercase text-[#5C3D2E] m-0 text-center">
                  {MONTH_NAMES[calMonth.month]} {calMonth.year}
                </h3>

                <button
                  type="button"
                  onClick={() => shiftCalMonth(1)}
                  aria-label="Next month"
                  title="Next month"
                  className="no-scale-active touch-btn w-10 h-10 rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border-2 border-[#8B5E3C] flex items-center justify-center text-[#5C3D2E] cursor-pointer transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Calendar Grid Card (6 fixed rows, square-proportioned tiles matching History) */}
              <div className="shared-cal-box flex-1 flex flex-col min-h-0 p-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] gap-1 overflow-hidden">
                <div className="grid grid-cols-7 gap-1.5 text-center pb-0.5 border-b border-dotted border-[#8B5E3C]/40 shrink-0">
                  {WEEKDAY_HEADERS.map((wd) => (
                    <div
                      key={wd}
                      className="font-heading text-[13px] sm:text-[14px] font-bold text-[#8B5E3C]"
                    >
                      {wd}
                    </div>
                  ))}
                </div>

                <div className="calendar-6row-grid shared-cal-grid flex-1 min-h-0">
                  {calendarGrid.leadingBlanks.map((b) => (
                    <div key={`bt-lead-${b}`} className="rounded-lg bg-transparent" />
                  ))}

                  {calendarGrid.days.map((cell) => {
                    const items = summariesByDate.get(cell.dateIso) || [];
                    const hasBacktest = items.length > 0;
                    const tradingItems = items.filter((x) => !x.isNoTradeDay);
                    const hasTrades = tradingItems.length > 0;
                    const isNoTradeDay = hasBacktest && !hasTrades;
                    const bestR = hasTrades
                      ? Math.max(...tradingItems.map((x) => x.bestAttemptR))
                      : 0;
                    const primary = items[0];
                    const noTradeTooltip = isNoTradeDay
                      ? [primary?.noTradeReason, primary?.noTradeNote]
                          .filter(Boolean)
                          .join(' — ') || 'No trade (0R)'
                      : '';
                    const chartsCount = items.reduce(
                      (sum, it) =>
                        sum +
                        it.attempts.reduce(
                          (aSum, a) =>
                            aSum +
                            (a.attempt.trades || []).reduce(
                              (tSum, t) => tSum + (t.charts?.length || 0),
                              0
                            ),
                          0
                        ),
                      0
                    );
                    const hasJournal = Boolean(
                      daysMap[cell.dateIso]?.trades?.length
                    );
                    const isSelected = cell.dateIso === selectedCalDate;
                    const isToday = cell.dateIso === todayIso;
                    const isWinDay = hasTrades && bestR > 0;
                    const isLossDay = hasTrades && bestR < 0;
                    const isBreakevenDay = hasTrades && bestR === 0;

                    const cellSurfaceClass = isNoTradeDay
                      ? `bg-[#ece9f2] hover:bg-[#e1dce9] border-2 border-[#7c748a] ${
                          isSelected
                            ? 'ring-2 ring-[#5C3D2E] ring-offset-1'
                            : isToday
                              ? 'ring-2 ring-[#7c748a]/70'
                              : ''
                        }`
                      : isWinDay
                        ? `bg-[#dcfce7] hover:bg-[#bbf7d0] border-2 border-[#16a34a] hover:border-[#15803d] ${
                            isSelected
                              ? 'ring-2 ring-[#5C3D2E] ring-offset-1'
                              : isToday
                                ? 'ring-2 ring-[#15803d]/60'
                                : ''
                          }`
                        : isLossDay
                          ? `bg-[#fee2e2] hover:bg-[#fecaca] border-2 border-[#dc2626] hover:border-[#b91c1c] ${
                              isSelected
                                ? 'ring-2 ring-[#5C3D2E] ring-offset-1'
                                : isToday
                                  ? 'ring-2 ring-[#b91c1c]/60'
                                  : ''
                            }`
                          : isBreakevenDay
                            ? `bg-[#f1ece1] hover:bg-[#e8e0cf] border-2 border-[#8B5E3C] ${
                                isSelected
                                  ? 'ring-2 ring-[#5C3D2E] ring-offset-1'
                                  : isToday
                                    ? 'ring-2 ring-[#8B5E3C]/60'
                                    : ''
                              }`
                            : isSelected
                              ? 'bg-[#E2DCEB]/75 border-2 border-[#5C3D2E] ring-1 ring-[#5C3D2E]'
                              : isToday
                                ? 'bg-[#E2DCEB]/45 border-2 border-[#8B5E3C]'
                                : 'bg-[#FFFDF7] hover:bg-[#FFFBF2] border border-[#8B5E3C]/25';

                    const dayNumClass = isWinDay
                      ? 'font-extrabold text-[#14532d]'
                      : isLossDay
                        ? 'font-extrabold text-[#7f1d1d]'
                        : isNoTradeDay || isBreakevenDay || isToday || isSelected
                          ? 'font-extrabold text-[#5C3D2E]'
                          : 'font-bold text-[#8B5E3C]/80';

                    return (
                      <button
                        key={cell.dateIso}
                        type="button"
                        data-testid={`bt-cal-cell-${cell.dateIso}`}
                        data-day-tone={
                          isWinDay
                            ? 'win'
                            : isLossDay
                              ? 'loss'
                              : isNoTradeDay || isBreakevenDay
                                ? 'flat'
                                : 'empty'
                        }
                        data-day-selected={isSelected ? 'true' : undefined}
                        data-outcome={
                          isNoTradeDay
                            ? 'no-trade'
                            : isWinDay
                              ? 'win'
                              : isLossDay
                                ? 'loss'
                                : isBreakevenDay
                                  ? 'breakeven'
                                  : 'empty'
                        }
                        onClick={() => {
                          setSelectedCalDate(cell.dateIso);
                          setIsDaysNoTradePopoverOpen(false);
                        }}
                        onDoubleClick={() =>
                          onOpenDayInLog(
                            cell.dateIso,
                            primary?.symbol ||
                              (pairFilter !== 'ALL' ? pairFilter : 'XAUUSD'),
                            null
                          )
                        }
                        title={
                          isNoTradeDay
                            ? `${cell.dateIso}: No trade — ${noTradeTooltip}`
                            : hasTrades
                              ? `${cell.dateIso}: ${formatBacktestSignedR(bestR)} (${primary.symbol}) — click to inspect, double-click to open`
                              : `Select ${cell.dateIso} (double-click to start replaying)`
                        }
                        className={`no-scale-active calendar-day-cell live-galaxy-day-cell relative px-1 py-0.5 rounded-lg flex flex-col items-center justify-between overflow-hidden transition-colors duration-150 cursor-pointer ${cellSurfaceClass}`}
                      >
                        {/* Real journal dot top-left */}
                        {hasJournal && (
                          <span
                            title="Real journal day exists"
                            className="absolute top-1 left-1 w-2 h-2 rounded-full bg-[#5C3D2E] ring-1 ring-[#FFFDF7] pointer-events-none"
                          />
                        )}

                        {/* Backtest charts count badge top-right (matching History) */}
                        {chartsCount > 0 && (
                          <span
                            title={`${chartsCount} practice ${chartsCount === 1 ? 'chart' : 'charts'}`}
                            className="absolute top-0.5 right-0.5 px-1 py-0.2 rounded-full bg-[#FFFDF7] border border-[#5C3D2E]/80 text-[9px] font-extrabold text-[#5C3D2E] leading-none inline-flex items-center gap-0.5 pointer-events-none"
                          >
                            <Camera className="w-2.5 h-2.5 text-[#5C3D2E]" />
                            <span>{chartsCount}</span>
                          </span>
                        )}

                        {/* Top: Centered Day Number */}
                        <span
                          className={`text-[12.5px] sm:text-[13.5px] tabular-nums leading-none ${dayNumClass}`}
                        >
                          {cell.dayNum}
                        </span>

                        {/* Middle: Crisp Outcome Circle (identical rhythm to History) */}
                        <div
                          className={`w-5 h-5 sm:w-[22px] sm:h-[22px] rounded-full border-[1.5px] flex items-center justify-center shrink-0 ${
                            isNoTradeDay
                              ? 'bg-[#ddd7e8] border-[#6b6278] text-[#5C3D2E]'
                              : isWinDay
                                ? 'bg-[#bbf7d0] border-[#15803d] text-[#14532d]'
                                : isLossDay
                                  ? 'bg-[#fecaca] border-[#b91c1c] text-[#7f1d1d]'
                                  : isBreakevenDay
                                    ? 'bg-[#F7E2A0] border-[#8B5E3C] text-[#5C3D2E]'
                                    : 'bg-[#FFFDF7]/90 border-[#8B5E3C]/35'
                          }`}
                        >
                          {isNoTradeDay && (
                            <SkipForward className="w-3 h-3 stroke-[2.6]" />
                          )}
                          {isWinDay && <Check className="w-3 h-3 stroke-[3]" />}
                          {isBreakevenDay && (
                            <span className="text-[13px] font-extrabold leading-none">
                              ~
                            </span>
                          )}
                          {isLossDay && <X className="w-3 h-3 stroke-[3]" />}
                        </div>

                        {/* Bottom: Bold Centered Tabular R Label or "No trade" */}
                        {isNoTradeDay ? (
                          <span
                            data-testid={`bt-cal-r-${cell.dateIso}`}
                            className="text-[11.5px] sm:text-[12.5px] font-extrabold tracking-tight text-[#5C3D2E] leading-none max-w-full overflow-hidden text-ellipsis whitespace-nowrap"
                          >
                            No trade
                          </span>
                        ) : hasTrades ? (
                          <span
                            data-testid={`bt-cal-r-${cell.dateIso}`}
                            className={`text-[12.5px] sm:text-[13.5px] font-extrabold tracking-tight tabular-nums leading-none max-w-full overflow-hidden text-ellipsis whitespace-nowrap ${
                              isWinDay
                                ? 'text-[#14532d]'
                                : isLossDay
                                  ? 'text-[#7f1d1d]'
                                  : 'text-[#5C3D2E]'
                            }`}
                          >
                            {formatBacktestSignedR(bestR)}
                          </span>
                        ) : (
                          <span className="h-[13px]" />
                        )}
                      </button>
                    );
                  })}

                  {calendarGrid.trailingBlanks.map((b) => (
                    <div key={`bt-trail-${b}`} className="rounded-lg bg-transparent" />
                  ))}
                </div>
              </div>

              {/* Single-line Selected-Day Strip underneath (matching History, never wraps) */}
              <div
                data-testid="bt-calendar-selected-strip"
                className="shared-cal-strip h-[44px] min-h-[44px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-nowrap items-center justify-between gap-2 shrink-0 overflow-hidden"
              >
                <div className="flex-1 min-w-0 text-[13px] xl:text-[13.5px] font-bold text-[#5C3D2E] truncate tabular-nums">
                  <strong>{formatReadableDate(selectedCalDate)}:</strong>{' '}
                  {selectedDayItems.length === 0 ? (
                    <span className="text-[#8B5E3C]">No replay logged</span>
                  ) : selectedDayItems.every((x) => x.isNoTradeDay) ? (
                    <span className="text-[#5C3D2E] font-extrabold">
                      No trade (0R)
                      {selectedDayItems[0]?.noTradeReason
                        ? ` · ${selectedDayItems[0].noTradeReason}`
                        : ''}
                    </span>
                  ) : (
                    (() => {
                      const bestR = Math.max(
                        ...selectedDayItems.map((x) => x.bestAttemptR)
                      );
                      const attCount = selectedDayItems.reduce(
                        (s, x) => s + x.attemptsCount,
                        0
                      );
                      const trCount = selectedDayItems.reduce(
                        (s, x) =>
                          s +
                          x.attempts.reduce(
                            (aSum, a) => aSum + a.totals.tradesCount,
                            0
                          ),
                        0
                      );
                      return (
                        <>
                          <span
                            className={
                              bestR > 0
                                ? 'text-[#14532d] font-extrabold'
                                : bestR < 0
                                  ? 'text-[#7f1d1d] font-extrabold'
                                  : 'text-[#5C3D2E] font-extrabold'
                            }
                          >
                            {formatBacktestSignedR(bestR)}
                          </span>{' '}
                          • {attCount} {attCount === 1 ? 'att' : 'atts'} •{' '}
                          {trCount} {trCount === 1 ? 'trade' : 'trades'}
                        </>
                      );
                    })()
                  )}
                </div>

                <button
                  type="button"
                  data-testid="bt-calendar-open-day-btn"
                  onClick={() =>
                    onOpenDayInLog(
                      selectedCalDate,
                      selectedDayItems[0]?.symbol ||
                        (pairFilter !== 'ALL' ? pairFilter : 'XAUUSD'),
                      null
                    )
                  }
                  className="no-scale-active h-[30px] px-2.5 rounded-lg bg-[#E2DCEB] hover:bg-[#d5cce4] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <span>
                    {selectedDayItems.length > 0 ? 'Open day' : 'Replay day'}
                  </span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </button>
              </div>

              {/* Clean Legend Underneath */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[13px] font-bold text-[#5C3D2E] shrink-0">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full bg-[#bbf7d0] border-2 border-[#15803d] inline-block" />
                  <span>Profit (+R)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full bg-[#fecaca] border-2 border-[#b91c1c] inline-block" />
                  <span>Loss (-R)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full bg-[#ddd7e8] border-2 border-[#6b6278] inline-block" />
                  <span>No trade</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full bg-[#FFFDF7] border-2 border-[#8B5E3C]/50 inline-block" />
                  <span>No replay</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#5C3D2E] inline-block" />
                  <span>Journal</span>
                </span>
              </div>
            </div>

            {/* RIGHT (~58%): Month Summary Cards + Selected Day Attempts + Month Quick List */}
            <div className="lg:col-span-7 flex flex-col min-h-0 gap-3">
              {/* 5 Pastel Month Stat Tiles (Replayed trading days + No-trade days + W/L + Net R + Trades) */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 shrink-0">
                <div
                  data-testid="bt-month-replayed-days"
                  className="p-2.5 rounded-xl bg-[#E2DCEB]/70 border-2 border-[#8B5E3C] flex flex-col justify-between"
                >
                  <span className="text-[12px] font-extrabold uppercase text-[#5C3D2E]">
                    Replayed Days
                  </span>
                  <div className="font-heading text-[21px] font-bold text-[#5C3D2E] tabular-nums leading-tight">
                    {monthStats.daysCount}
                  </div>
                </div>

                <div
                  data-testid="bt-month-no-trade-days"
                  title="Days marked as No trade (0R; not counted as wins or losses)"
                  className="p-2.5 rounded-xl bg-[#ece9f2] border-2 border-[#7c748a] flex flex-col justify-between"
                >
                  <span className="text-[12px] font-extrabold uppercase text-[#5C3D2E]">
                    No-trade Days
                  </span>
                  <div className="font-heading text-[21px] font-bold text-[#5C3D2E] tabular-nums leading-tight">
                    {monthStats.noTradeDaysCount}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-[#dcfce7] border-2 border-[#16a34a] flex flex-col justify-between">
                  <span className="text-[12px] font-extrabold uppercase text-[#166534]">
                    Win / Loss Days
                  </span>
                  <div className="font-heading text-[20px] font-bold tabular-nums leading-tight">
                    <span className="text-[#14532d]">{monthStats.winDays}W</span>
                    <span className="text-[#8B5E3C]"> / </span>
                    <span className="text-[#7f1d1d]">{monthStats.lossDays}L</span>
                  </div>
                </div>

                <div
                  data-testid="bt-month-net-r"
                  className={`p-2.5 rounded-xl border-2 flex flex-col justify-between ${
                    monthStats.totalBestR > 0
                      ? 'bg-[#dcfce7] border-[#16a34a]'
                      : monthStats.totalBestR < 0
                        ? 'bg-[#fee2e2] border-[#dc2626]'
                        : 'bg-[#FFFBF2] border-[#8B5E3C]'
                  }`}
                >
                  <span className="text-[12px] font-extrabold uppercase text-[#5C3D2E]">
                    Month Net R
                  </span>
                  <div
                    className={`font-heading text-[21px] font-bold tabular-nums leading-tight ${
                      monthStats.totalBestR > 0
                        ? 'text-[#14532d]'
                        : monthStats.totalBestR < 0
                          ? 'text-[#7f1d1d]'
                          : 'text-[#5C3D2E]'
                    }`}
                  >
                    {formatBacktestSignedR(monthStats.totalBestR)}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-[#DCEEF2]/80 border-2 border-[#8B5E3C] flex flex-col justify-between">
                  <span className="text-[12px] font-extrabold uppercase text-[#5C3D2E]">
                    Practice Trades
                  </span>
                  <div className="font-heading text-[21px] font-bold text-[#5C3D2E] tabular-nums leading-tight">
                    {monthStats.totalTrades}
                  </div>
                </div>
              </div>

              {/* Selected Day Inspector Card (overflow-visible so NoTradePopover floats cleanly) */}
              <div className="live-galaxy-card rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] overflow-visible shrink-0 relative">
                <div className="live-galaxy-bg-clip">
                  <GalaxyAuroraBg variant="card" />
                </div>
                <div className="px-3.5 py-2 rounded-t-[10px] bg-[#E2DCEB]/85 border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E]">
                      {formatReadableDate(selectedCalDate)}
                    </span>
                    {selectedDayHasJournal && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]">
                        <BookOpen className="w-3 h-3 text-[#8B5E3C]" />
                        <span>Journal day exists</span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {selectedDayItems.length === 0 && onMarkNoTrade && (
                      <div className="relative">
                        <button
                          type="button"
                          data-testid="bt-days-mark-no-trade-btn"
                          aria-expanded={isDaysNoTradePopoverOpen}
                          onClick={() =>
                            setIsDaysNoTradePopoverOpen((prev) => !prev)
                          }
                          className="no-scale-active h-[34px] px-3 rounded-lg bg-[#ece9f2] hover:bg-[#e1dce9] border border-[#7c748a] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <SkipForward className="w-3.5 h-3.5 shrink-0" />
                          <span>Mark no-trade day</span>
                        </button>

                        <NoTradePopover
                          isOpen={isDaysNoTradePopoverOpen}
                          dateLabel={`${formatReadableDate(selectedCalDate)} (${pairFilter !== 'ALL' ? pairFilter : 'XAUUSD'})`}
                          align="right"
                          onClose={() => setIsDaysNoTradePopoverOpen(false)}
                          onSave={({ reason, note }) => {
                            const targetSym =
                              pairFilter !== 'ALL' ? pairFilter : 'XAUUSD';
                            const res = onMarkNoTrade(
                              selectedCalDate,
                              targetSym,
                              null,
                              { reason, note }
                            );
                            if (res.ok) {
                              onNotify?.(
                                `Marked ${selectedCalDate} as no-trade day (0R)`,
                                'info'
                              );
                            }
                          }}
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onOpenDayInLog(
                          selectedCalDate,
                          selectedDayItems[0]?.symbol ||
                            (pairFilter !== 'ALL' ? pairFilter : 'XAUUSD'),
                          null
                        )
                      }
                      className="no-scale-active h-[34px] px-3 rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {selectedDayItems.length > 0
                          ? 'Open in LOG'
                          : 'Replay in LOG'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-b-[10px] space-y-2 max-h-[210px] overflow-y-auto panel-scroll">
                  {selectedDayItems.length === 0 ? (
                    <div className="py-3 text-center text-[15px] font-bold text-[#8B5E3C]">
                      No practice replay logged for {selectedCalDate}. Click{' '}
                      <strong>Replay in LOG</strong> or{' '}
                      <strong>Mark no-trade day</strong>.
                    </div>
                  ) : (
                    selectedDayItems.flatMap((item) =>
                      item.attempts.map(({ attempt, totals }) => {
                        const isDeletingAtt = deletingAttemptIds.has(attempt.id);
                        const attNoTrade = isNoTradeAttempt(attempt);
                        return (
                          <div
                            key={`${item.key}-${attempt.id}`}
                            className={`px-3 py-2 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/70 flex flex-wrap items-center justify-between gap-2 ${
                              isDeletingAtt ? 'opacity-45 pointer-events-none' : ''
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 rounded-md bg-[#E2DCEB] border border-[#8B5E3C] font-heading text-[13px] font-bold text-[#5C3D2E]">
                                {item.symbol}
                              </span>
                              <span className="font-heading text-[15px] font-bold text-[#5C3D2E]">
                                Attempt {attempt.number}: {attempt.label}
                              </span>
                              {attNoTrade ? (
                                <span className="text-[13.5px] font-bold text-[#5C3D2E]">
                                  {[attempt.noTradeReason, attempt.noTradeNote]
                                    .filter(Boolean)
                                    .join(' — ') || 'Skipped (0R)'}
                                </span>
                              ) : (
                                <span
                                  title={`Break-even trades (within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R) are not counted as wins.`}
                                  className="text-[13.5px] font-bold text-[#8B5E3C] tabular-nums"
                                >
                                  {totals.tradesCount}{' '}
                                  {totals.tradesCount === 1 ? 'trade' : 'trades'} •{' '}
                                  {formatBacktestWLB(
                                    totals.wins,
                                    totals.losses,
                                    totals.breakeven
                                  )}{' '}
                                  • {totals.winRate.toFixed(0)}% WR
                                </span>
                              )}
                              {!attNoTrade &&
                                (() => {
                                  const mgmtSet = new Set<string>();
                                  for (const tr of attempt.trades || []) {
                                    for (const t of getTradeManagementTags(tr)) {
                                      if (!isNoManagementTag(t)) mgmtSet.add(t);
                                    }
                                  }
                                  const tags = Array.from(mgmtSet);
                                  if (tags.length === 0) return null;
                                  return tags.map((t) => (
                                    <span
                                      key={t}
                                      className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] whitespace-nowrap"
                                    >
                                      {t}
                                    </span>
                                  ));
                                })()}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {attNoTrade ? (
                                <>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[#7c748a] bg-[#ece9f2] text-[#5C3D2E] text-[13.5px] font-extrabold">
                                    <SkipForward className="w-3.5 h-3.5" />
                                    <span>No trade</span>
                                  </span>
                                  {onUnmarkNoTrade && (
                                    <button
                                      type="button"
                                      data-testid="bt-days-undo-no-trade-btn"
                                      onClick={() => {
                                        onUnmarkNoTrade(
                                          item.date,
                                          item.symbol,
                                          attempt.id
                                        );
                                        onNotify?.(
                                          'No-trade mark removed',
                                          'info'
                                        );
                                      }}
                                      className="no-scale-active h-[34px] px-2.5 rounded-lg bg-[#FFFBF2] hover:bg-[#ece9f2] border border-[#7c748a] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer transition-colors"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>Undo</span>
                                    </button>
                                  )}
                                </>
                              ) : (
                                <span
                                  className={`px-2 py-0.5 rounded-lg border text-[14px] font-extrabold tabular-nums ${
                                    totals.totalR > 0
                                      ? 'bg-[#dcfce7] border-[#16a34a] text-[#14532d]'
                                      : totals.totalR < 0
                                        ? 'bg-[#fee2e2] border-[#dc2626] text-[#7f1d1d]'
                                        : 'bg-[#FFFBF2] border-[#8B5E3C] text-[#5C3D2E]'
                                  }`}
                                >
                                  {formatBacktestSignedR(totals.totalR)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenDayInLog(
                                    item.date,
                                    item.symbol,
                                    attempt.id
                                  )
                                }
                                className="no-scale-active h-[34px] px-3 rounded-lg bg-[#E2DCEB] hover:bg-[#d5cce4] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] cursor-pointer transition-colors"
                              >
                                Open
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete attempt ${attempt.number} on ${item.date}`}
                                onClick={() =>
                                  handleRequestDeleteAttempt({
                                    kind: 'attempt',
                                    key: item.key,
                                    date: item.date,
                                    symbol: item.symbol,
                                    attemptId: attempt.id,
                                    attemptNumber: attempt.number,
                                    label: attempt.label,
                                  })
                                }
                                className="no-scale-active w-[34px] h-[34px] rounded-lg bg-[#F8D0CC] hover:bg-[#F5B8B0] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )
                  )}
                </div>
              </div>

              {/* Replayed Days in This Month Quick List */}
              <div className="flex-1 min-h-[160px] rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] flex flex-col overflow-hidden">
                <div className="px-3.5 py-2 bg-[#FFFDF7] border-b border-[#8B5E3C]/60 flex items-center justify-between gap-2 shrink-0">
                  <span
                    data-testid="bt-days-month-list-title"
                    className="font-heading text-[15px] font-bold text-[#8B5E3C] truncate"
                  >
                    {MONTH_NAMES[calMonth.month]} replays ({monthStats.daysCount})
                    {monthStats.noTradeDaysCount > 0
                      ? ` + ${monthStats.noTradeDaysCount} no-trade ${
                          monthStats.noTradeDaysCount === 1 ? 'day' : 'days'
                        }`
                      : ''}
                  </span>
                  <span className="text-[13px] font-bold text-[#8B5E3C]">
                    Click a day to inspect
                  </span>
                </div>

                <div
                  style={{ overflowAnchor: 'none' }}
                  className="flex-1 min-h-0 panel-scroll p-2.5 space-y-1.5 bg-[#FFFDF7]"
                >
                  {monthStats.items.length === 0 ? (
                    <div className="py-6 text-center text-[15px] font-bold text-[#8B5E3C]">
                      No replayed days in {MONTH_NAMES[calMonth.month]}{' '}
                      {calMonth.year}.
                    </div>
                  ) : (
                    monthStats.items.map((item) => {
                      const isRowSelected = item.date === selectedCalDate;
                      const isWin = item.bestAttemptR > 0;
                      const isLoss = item.bestAttemptR < 0;
                      return (
                        <div
                          key={item.recordId || item.key}
                          role="button"
                          tabIndex={0}
                          onClick={() => setSelectedCalDate(item.date)}
                          onDoubleClick={() =>
                            onOpenDayInLog(item.date, item.symbol, null)
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedCalDate(item.date);
                            }
                          }}
                          className={`px-3 py-2 rounded-xl border-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            isRowSelected
                              ? 'bg-[#E2DCEB]/55 border-[#5C3D2E]'
                              : 'bg-[#FFFBF2] hover:bg-[#E2DCEB]/30 border-[#8B5E3C]/65'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-heading text-[15px] font-bold text-[#5C3D2E] tabular-nums whitespace-nowrap">
                              {item.date}
                            </span>
                            <span className="text-[13.5px] font-extrabold text-[#8B5E3C]">
                              {item.weekday}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-[#E2DCEB] border border-[#8B5E3C] font-heading text-[13px] font-bold text-[#5C3D2E]">
                              {item.symbol}
                            </span>
                            <span className="text-[13.5px] font-bold text-[#8B5E3C] tabular-nums whitespace-nowrap">
                              {item.attemptsCount}{' '}
                              {item.attemptsCount === 1 ? 'att' : 'atts'}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {item.isNoTradeDay ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border border-[#7c748a] bg-[#ece9f2] text-[#5C3D2E] text-[14px] font-extrabold">
                                <SkipForward className="w-3.5 h-3.5" />
                                <span>No trade</span>
                              </span>
                            ) : (
                              <span
                                className={`px-2.5 py-0.5 rounded-lg border text-[14.5px] font-extrabold tabular-nums ${
                                  isWin
                                    ? 'bg-[#dcfce7] border-[#16a34a] text-[#14532d]'
                                    : isLoss
                                      ? 'bg-[#fee2e2] border-[#dc2626] text-[#7f1d1d]'
                                      : 'bg-[#FFFDF7] border-[#8B5E3C] text-[#5C3D2E]'
                                }`}
                              >
                                {formatBacktestSignedR(item.bestAttemptR)}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenDayInLog(item.date, item.symbol, null);
                              }}
                              className="no-scale-active h-[32px] px-2.5 rounded-lg bg-[#FFFDF7] hover:bg-[#E2DCEB] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] cursor-pointer transition-colors"
                            >
                              Open
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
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
