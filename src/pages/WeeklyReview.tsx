import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  Suspense,
} from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
  LabelList,
  LineChart,
  Line,
  ReferenceLine,
} from 'recharts';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  CalendarRange,
  Check,
  X,
  Camera,
  ExternalLink,
  Copy,
  AlertTriangle,
  Flame,
  Trophy,
  Scale,
  ListChecks,
  Repeat,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  LayoutList,
  Grid,
  FileText,
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { AccountSettings, WeeklyReflectionEntry } from '../types/settings';
import { TradeEntry } from '../types/trade';
import {
  WeekAnalytics,
  WeekMistakeRow,
  WeekTradeInstance,
  WeekChartReviewGroup,
  WeekLessonNoteItem,
  DayDisciplineStatus,
  computeWeekAnalytics,
  getLatestWeekWithTradesISO,
  getWeekDatesFromMonday,
  isMinorMistake,
  WEEKDAY_SHORT_NAMES,
} from '../utils/calculations';
import {
  formatCurrency,
  formatRMultiple,
  formatReadableDate,
  formatShortMonthDay,
  formatWeekRangeLabel,
  getTodayDateISO,
  getWeekStartMondayISO,
  shiftDateISO,
} from '../utils/formatters';
import {
  prefetchDaySignedUrls,
  prefetchWeekSignedUrls,
  getOrRefreshSignedChartUrl,
} from '../utils/chartStorage';
import { parseTradingViewSnapshotLink } from '../utils/tradingView';
import { EffectiveLayout } from '../hooks/useLayoutMode';
import {
  ChartThumbnailCard,
  ChartImageSurface,
} from '../components/ChartThumbnail';
import { DayChartViewerItem } from '../components/ChartViewerModal';
import { createEmptyDay } from '../hooks/useTrades';

const LazyChartViewerModal = React.lazy(
  () => import('../components/ChartViewerModal')
);

const LAST_VIEWED_WEEK_STORAGE_KEY = 'apexflow_last_viewed_week_v1';
const CHARTS_VIEW_MODE_STORAGE_KEY = 'apexflow_week_charts_view_mode_v1';

// Module-level scroll position cache so left column and right panel restore scroll position
// when going to the viewer, to TODAY via "Open day", and back (§6)
const savedScrollPositions: Record<
  string,
  { leftTop: number; rightTop: number }
> = {};

function getInitialWeekStartMonday(): string {
  const currentWeekMon = getWeekStartMondayISO(getTodayDateISO());
  if (typeof window === 'undefined') return currentWeekMon;
  try {
    const saved = window.localStorage.getItem(LAST_VIEWED_WEEK_STORAGE_KEY);
    if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) {
      return getWeekStartMondayISO(saved);
    }
  } catch {
    // Ignore storage error
  }
  return currentWeekMon;
}

function getInitialChartsViewMode(): 'by-trade' | 'contact-sheet' {
  if (typeof window === 'undefined') return 'by-trade';
  try {
    const saved = window.localStorage.getItem(CHARTS_VIEW_MODE_STORAGE_KEY);
    if (saved === 'contact-sheet' || saved === 'by-trade') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'by-trade';
}

function formatWholeDollarsSigned(val: number): string {
  const rounded = Math.round(val);
  if (rounded > 0) return `+$${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  return '$0';
}

/**
 * §6: Hook that mounts heavy chart content when within 300px of the viewport
 * (or immediately if IntersectionObserver is unavailable), showing an exact-height skeleton before that.
 */
function useNearViewportMount(rootMargin = '300px'): [
  React.RefObject<HTMLDivElement>,
  boolean,
] {
  const ref = useRef<HTMLDivElement>(null);
  const [isMounted, setIsMounted] = useState<boolean>(false);

  useEffect(() => {
    if (isMounted) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsMounted(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsMounted(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isMounted, rootMargin]);

  return [ref, isMounted];
}

export interface WeeklyReviewProps {
  effectiveLayout?: EffectiveLayout;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  onSelectDayToEdit: (dateIso: string) => void;
  onNavigateToHistory: () => void;
  onUpdateTradeForDate: (
    dateIso: string,
    tradeId: string,
    patch: Partial<TradeEntry>
  ) => void;
  onUpdateWeeklyReview: (
    weekStartIso: string,
    patch: Partial<Omit<WeeklyReflectionEntry, 'updatedAt'>>
  ) => void;
  onEnsureDateRangeLoaded?: (
    startDateIso: string,
    endDateIso: string
  ) => Promise<void>;
  onNotify: (
    title: string,
    type?: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

// ============================================================================
// SUB-COMPONENT: "vs last week" Comparison Pill (§4)
// ============================================================================
interface VsLastWeekPillProps {
  hasPrevData: boolean;
  direction: 'better' | 'worse' | 'equal';
  label: string;
  testId?: string;
}

const VsLastWeekPill: React.FC<VsLastWeekPillProps> = React.memo(
  ({ hasPrevData, direction, label, testId }) => {
    if (!hasPrevData || direction === 'equal') {
      return (
        <span
          data-testid={testId}
          data-trend="equal"
          className="inline-flex items-center gap-0.5 text-[12px] font-bold text-[#8B5E3C]"
        >
          <Minus className="w-3 h-3 shrink-0" />
          <span>{hasPrevData ? `${label} vs last wk` : 'No data last wk'}</span>
        </span>
      );
    }

    const isBetter = direction === 'better';
    return (
      <span
        data-testid={testId}
        data-trend={isBetter ? 'better' : 'worse'}
        className={`inline-flex items-center gap-0.5 text-[12px] font-extrabold ${
          isBetter ? 'text-[#2F6B3A]' : 'text-[#9B2C20]'
        }`}
      >
        {isBetter ? (
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0 stroke-[2.6]" />
        ) : (
          <ArrowDownRight className="w-3.5 h-3.5 shrink-0 stroke-[2.6]" />
        )}
        <span>{label} vs last wk</span>
      </span>
    );
  }
);
VsLastWeekPill.displayName = 'VsLastWeekPill';

// ============================================================================
// SUB-COMPONENT: 8 Week Summary Cards (2 columns x 4 rows — §4)
// ============================================================================
interface WeekSummaryCardsSectionProps {
  analytics: WeekAnalytics;
}

const WeekSummaryCardsSection: React.FC<WeekSummaryCardsSectionProps> =
  React.memo(({ analytics }) => {
    const { summary, prevSummary, hasPrevWeekData } = analytics;

    const pnlDiff =
      Math.round((summary.netPnl - prevSummary.netPnl) * 100) / 100;
    const pnlTrend: 'better' | 'worse' | 'equal' =
      pnlDiff > 0.01 ? 'better' : pnlDiff < -0.01 ? 'worse' : 'equal';

    const tradesDiff = summary.tradesCount - prevSummary.tradesCount;
    const tradesTrend: 'better' | 'worse' | 'equal' =
      summary.overTradesCount < prevSummary.overTradesCount
        ? 'better'
        : summary.overTradesCount > prevSummary.overTradesCount
          ? 'worse'
          : 'equal';

    const wrDiff =
      Math.round((summary.winRate - prevSummary.winRate) * 10) / 10;
    const wrTrend: 'better' | 'worse' | 'equal' =
      wrDiff > 0.05 ? 'better' : wrDiff < -0.05 ? 'worse' : 'equal';

    const scoreDiff =
      summary.avgDisciplineScore - prevSummary.avgDisciplineScore;
    const scoreTrend: 'better' | 'worse' | 'equal' =
      scoreDiff > 0 ? 'better' : scoreDiff < 0 ? 'worse' : 'equal';

    const cleanNet =
      summary.cleanDaysCount -
      summary.ruleBrokenDaysCount -
      (prevSummary.cleanDaysCount - prevSummary.ruleBrokenDaysCount);
    const cleanDaysTrend: 'better' | 'worse' | 'equal' =
      cleanNet > 0 ? 'better' : cleanNet < 0 ? 'worse' : 'equal';

    const overDiff = summary.overTradesCount - prevSummary.overTradesCount;
    const overTrend: 'better' | 'worse' | 'equal' =
      overDiff < 0 ? 'better' : overDiff > 0 ? 'worse' : 'equal';

    const rbDiff =
      summary.ruleBreaksViolationsCount - prevSummary.ruleBreaksViolationsCount;
    const rbTrend: 'better' | 'worse' | 'equal' =
      rbDiff < 0 ? 'better' : rbDiff > 0 ? 'worse' : 'equal';

    const checksDiff =
      summary.tradesWithoutFullChecksCount -
      prevSummary.tradesWithoutFullChecksCount;
    const checksTrend: 'better' | 'worse' | 'equal' =
      checksDiff < 0 ? 'better' : checksDiff > 0 ? 'worse' : 'equal';

    return (
      <div
        data-testid="week-summary-cards-grid"
        className="week-summary-cards-grid"
      >
        {/* 1. Net P&L ($) and total R */}
        <div
          data-testid="week-card-net-pnl"
          className={`px-3 py-2 rounded-xl border-2 border-[#8B5E3C] flex flex-col justify-between ${
            summary.netPnl > 0
              ? 'bg-[#BFE3C0]/75'
              : summary.netPnl < 0
                ? 'bg-[#F5B8B0]/70'
                : 'bg-[#FFFBF2]'
          }`}
        >
          <span className="text-[13.5px] font-bold text-[#8B5E3C]">
            Net P&amp;L &amp; Total R
          </span>
          <div
            data-testid="week-card-net-pnl-value"
            className={`text-[19px] font-extrabold leading-tight mt-0.5 ${
              summary.netPnl > 0
                ? 'text-[#2F6B3A]'
                : summary.netPnl < 0
                  ? 'text-[#9B2C20]'
                  : 'text-[#5C3D2E]'
            }`}
          >
            {formatCurrency(summary.netPnl, true)}{' '}
            <span className="text-[14px]">
              ({formatRMultiple(summary.totalR)})
            </span>
          </div>
          <VsLastWeekPill
            testId="week-card-net-pnl-trend"
            hasPrevData={hasPrevWeekData}
            direction={pnlTrend}
            label={formatWholeDollarsSigned(pnlDiff)}
          />
        </div>

        {/* 2. Trades taken & daily limit */}
        <div
          data-testid="week-card-trades"
          className="px-3 py-2 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-col justify-between"
        >
          <span className="text-[13.5px] font-bold text-[#8B5E3C]">
            Trades Taken
          </span>
          <div
            data-testid="week-card-trades-value"
            className="text-[17px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5"
          >
            {summary.tradesCount}{' '}
            {summary.tradesCount === 1 ? 'trade' : 'trades'}{' '}
            <span className="text-[13px] font-bold text-[#8B5E3C]">
              / {summary.dailyMaxLimit} per day max
            </span>
          </div>
          <VsLastWeekPill
            testId="week-card-trades-trend"
            hasPrevData={hasPrevWeekData}
            direction={tradesTrend}
            label={
              tradesDiff > 0
                ? `+${tradesDiff} trades`
                : tradesDiff < 0
                  ? `${tradesDiff} trades`
                  : 'Same count'
            }
          />
        </div>

        {/* 3. Win rate */}
        <div
          data-testid="week-card-winrate"
          className="px-3 py-2 rounded-xl bg-[#F2D29B]/75 border-2 border-[#8B5E3C] flex flex-col justify-between"
        >
          <span className="text-[13.5px] font-bold text-[#8B5E3C]">
            Win Rate
          </span>
          <div
            data-testid="week-card-winrate-value"
            className="text-[19px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5"
          >
            {summary.winRate.toFixed(0)}%{' '}
            <span className="text-[13px] font-bold text-[#8B5E3C]">
              ({summary.wins}W / {summary.losses}L)
            </span>
          </div>
          <VsLastWeekPill
            testId="week-card-winrate-trend"
            hasPrevData={hasPrevWeekData}
            direction={wrTrend}
            label={`${wrDiff > 0 ? '+' : ''}${wrDiff.toFixed(0)}%`}
          />
        </div>

        {/* 4. Average Discipline Score */}
        <div
          data-testid="week-card-discipline"
          className="px-3 py-2 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] flex flex-col justify-between"
        >
          <span className="text-[13.5px] font-bold text-[#2F6B3A]">
            Avg Discipline Score
          </span>
          <div
            data-testid="week-card-discipline-value"
            className="text-[19px] font-extrabold text-[#2F6B3A] leading-tight mt-0.5"
          >
            {summary.activeDaysCount > 0
              ? `${summary.avgDisciplineScore} / 100`
              : '— / 100'}
          </div>
          <VsLastWeekPill
            testId="week-card-discipline-trend"
            hasPrevData={hasPrevWeekData}
            direction={scoreTrend}
            label={`${scoreDiff > 0 ? '+' : ''}${scoreDiff} pts`}
          />
        </div>

        {/* 5. Clean days / Rule-broken days */}
        <div
          data-testid="week-card-clean-broken-days"
          className="px-3 py-2 rounded-xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex flex-col justify-between"
        >
          <span className="text-[13.5px] font-bold text-[#8B5E3C]">
            Clean / Broken Days
          </span>
          <div
            data-testid="week-card-clean-broken-days-value"
            className="text-[17px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5"
          >
            <span className="text-[#2F6B3A]">
              {summary.cleanDaysCount} clean
            </span>{' '}
            /{' '}
            <span className="text-[#9B2C20]">
              {summary.ruleBrokenDaysCount} broken
            </span>
          </div>
          <VsLastWeekPill
            testId="week-card-clean-broken-days-trend"
            hasPrevData={hasPrevWeekData}
            direction={cleanDaysTrend}
            label={
              cleanNet > 0
                ? `+${cleanNet} net clean`
                : cleanNet < 0
                  ? `${cleanNet} net clean`
                  : 'Same balance'
            }
          />
        </div>

        {/* 6. Over-trades */}
        <div
          data-testid="week-card-over-trades"
          className="px-3 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] flex flex-col justify-between"
        >
          <span className="text-[13.5px] font-bold text-[#9B2C20]">
            Over-trades
          </span>
          <div
            data-testid="week-card-over-trades-value"
            className="text-[19px] font-extrabold text-[#9B2C20] leading-tight mt-0.5"
          >
            {summary.overTradesCount}{' '}
            <span className="text-[13px] font-bold">
              extra {summary.overTradesCount === 1 ? 'trade' : 'trades'}
            </span>
          </div>
          <VsLastWeekPill
            testId="week-card-over-trades-trend"
            hasPrevData={hasPrevWeekData}
            direction={overTrend}
            label={`${overDiff > 0 ? '+' : ''}${overDiff}`}
          />
        </div>

        {/* 7. Rule breaks (violations count) and small mistakes */}
        <div
          data-testid="week-card-rule-breaks"
          className="px-3 py-2 rounded-xl bg-[#F8D0CC] border-2 border-[#8B5E3C] flex flex-col justify-between"
        >
          <span className="text-[13.5px] font-bold text-[#9B2C20]">
            Rule Breaks &amp; Small
          </span>
          <div
            data-testid="week-card-rule-breaks-value"
            className="text-[17px] font-extrabold text-[#9B2C20] leading-tight mt-0.5"
          >
            {summary.ruleBreaksViolationsCount}{' '}
            {summary.ruleBreaksViolationsCount === 1 ? 'break' : 'breaks'}{' '}
            <span className="text-[13px] font-bold text-[#5C3D2E]">
              • {summary.smallMistakesCount} small
            </span>
          </div>
          <VsLastWeekPill
            testId="week-card-rule-breaks-trend"
            hasPrevData={hasPrevWeekData}
            direction={rbTrend}
            label={`${rbDiff > 0 ? '+' : ''}${rbDiff} breaks`}
          />
        </div>

        {/* 8. Trades without full checks */}
        <div
          data-testid="week-card-missing-checks"
          className="px-3 py-2 rounded-xl bg-[#E8E0A9] border-2 border-[#8B5E3C] flex flex-col justify-between"
        >
          <span className="text-[13px] font-bold text-[#8B5E3C] leading-tight">
            Trades without full checks
          </span>
          <div
            data-testid="week-card-missing-checks-value"
            className="text-[19px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5"
          >
            {summary.tradesWithoutFullChecksCount}
          </div>
          <VsLastWeekPill
            testId="week-card-missing-checks-trend"
            hasPrevData={hasPrevWeekData}
            direction={checksTrend}
            label={`${checksDiff > 0 ? '+' : ''}${checksDiff}`}
          />
        </div>
      </div>
    );
  });
WeekSummaryCardsSection.displayName = 'WeekSummaryCardsSection';

// ============================================================================
// SUB-COMPONENT: Section 5 — WEEK DAYS STRIP (Mon to Sun)
// ============================================================================
interface WeekDaysStripSectionProps {
  analytics: WeekAnalytics;
  onSelectDate: (dateIso: string) => void;
}

const WeekDaysStripSection: React.FC<WeekDaysStripSectionProps> = React.memo(
  ({ analytics, onSelectDate }) => {
    return (
      <section
        aria-label="Week days strip"
        data-testid="week-days-strip-card"
        className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
      >
        <div className="px-3 py-1.5 bg-[#DCEEF2] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
          <h2 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
            WEEK DAYS (MON – SUN)
          </h2>
          <span className="text-[12.5px] font-bold text-[#5C3D2E]">
            Tap a day to open on TODAY
          </span>
        </div>

        <div className="p-2 space-y-1.5">
          {analytics.daysStrip.map((dayItem) => {
            const isGreen = dayItem.status === 'green';
            const isYellow = dayItem.status === 'yellow';
            const isRed = dayItem.status === 'red';

            return (
              <button
                key={dayItem.dateIso}
                type="button"
                data-testid={`week-strip-day-${dayItem.dateIso}`}
                data-status={dayItem.status}
                onClick={() => onSelectDate(dayItem.dateIso)}
                className="touch-btn w-full px-2.5 py-2 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/70 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-full border-2 border-[#8B5E3C] flex items-center justify-center shrink-0 ${
                      isGreen
                        ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                        : isYellow
                          ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                          : isRed
                            ? 'bg-[#F5B8B0] text-[#9B2C20]'
                            : 'bg-[#FFFBF2] text-[#8B5E3C]'
                    }`}
                  >
                    {isGreen && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    {isYellow && (
                      <span className="text-[14px] font-extrabold leading-none">
                        ~
                      </span>
                    )}
                    {isRed && <X className="w-3.5 h-3.5 stroke-[3]" />}
                    {dayItem.status === 'empty' && (
                      <span className="text-[12px] font-bold">
                        {dayItem.dayNum}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-heading text-[15px] font-bold text-[#5C3D2E]">
                        {dayItem.weekdayShort}{' '}
                        {formatShortMonthDay(dayItem.dateIso)}
                      </span>

                      {dayItem.isBestDay && (
                        <span
                          data-testid={`week-strip-best-${dayItem.dateIso}`}
                          className="px-1.5 py-0.2 rounded-full bg-[#BFE3C0] border border-[#8B5E3C] text-[11px] font-extrabold text-[#2F6B3A]"
                        >
                          Best day
                        </span>
                      )}

                      {dayItem.isWorstDay && (
                        <span
                          data-testid={`week-strip-worst-${dayItem.dateIso}`}
                          className="px-1.5 py-0.2 rounded-full bg-[#F5B8B0] border border-[#8B5E3C] text-[11px] font-extrabold text-[#9B2C20]"
                        >
                          Worst day
                        </span>
                      )}

                      {dayItem.chartsCount > 0 && (
                        <span
                          data-testid={`week-strip-charts-${dayItem.dateIso}`}
                          className="px-1.5 py-0.2 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[11px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-0.5"
                        >
                          <Camera className="w-3 h-3 text-[#8B5E3C]" />
                          <span>{dayItem.chartsCount}</span>
                        </span>
                      )}
                    </div>

                    {dayItem.topMistakes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 mt-0.5">
                        {dayItem.topMistakes.slice(0, 3).map((m) => (
                          <span
                            key={m.tag}
                            className={`px-1.5 py-0.2 rounded-md border border-[#8B5E3C]/65 text-[11px] font-extrabold ${
                              m.isMinor
                                ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                : 'bg-[#F8D0CC] text-[#9B2C20]'
                            }`}
                          >
                            {m.tag}
                            {m.count > 1 ? ` ×${m.count}` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-right">
                  {dayItem.hasTrades ? (
                    <>
                      <div className="text-[13px] font-bold text-[#5C3D2E]">
                        <div>
                          {dayItem.tradesCount}{' '}
                          {dayItem.tradesCount === 1 ? 'trade' : 'trades'}
                        </div>
                        <div className="text-[11.5px] text-[#8B5E3C]">
                          Score {dayItem.disciplineScore}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-lg border border-[#8B5E3C] text-[14px] font-extrabold ${
                          dayItem.pnl >= 0
                            ? 'bg-[#BFE3C0]/70 text-[#2F6B3A]'
                            : 'bg-[#F5B8B0]/70 text-[#9B2C20]'
                        }`}
                      >
                        {formatCurrency(dayItem.pnl, true)}
                      </span>
                    </>
                  ) : (
                    <span className="text-[13px] font-bold text-[#8B5E3C]">
                      No trades
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    );
  }
);
WeekDaysStripSection.displayName = 'WeekDaysStripSection';

// ============================================================================
// SUB-COMPONENT: Section 3 — "MISTAKES THIS WEEK": COLLAPSED, ACCORDION & COMPACT
// ============================================================================
interface RepeatedMistakesSectionProps {
  analytics: WeekAnalytics;
  daysMap: Record<string, DayRecord>;
  onSelectDate: (dateIso: string) => void;
  onOpenViewerWithItems: (
    items: DayChartViewerItem[],
    initialTradeId?: string,
    initialSlot?: 'entry' | 'result'
  ) => void;
}

const RepeatedMistakesSection: React.FC<RepeatedMistakesSectionProps> =
  React.memo(
    ({ analytics, daysMap, onSelectDate, onOpenViewerWithItems }) => {
      // §3: All rows collapsed by default. Accordion behaviour: one row open at a time.
      const [expandedTag, setExpandedTag] = useState<string | null>(null);

      useEffect(() => {
        setExpandedTag(null);
      }, [analytics.weekStartIso]);

      const buildViewerItemsForTrades = useCallback(
        (tradesList: WeekTradeInstance[]): DayChartViewerItem[] => {
          const items: DayChartViewerItem[] = [];
          for (const inst of tradesList) {
            const dayRecord = daysMap[inst.date];
            for (const chart of inst.trade.charts || []) {
              items.push({
                date: inst.date,
                trade: inst.trade,
                tradeIndex: inst.tradeIndex,
                chart,
                day: dayRecord,
              });
            }
          }
          return items;
        },
        [daysMap]
      );

      const handleOpenMistakeCharts = (
        row: WeekMistakeRow,
        initialTradeId?: string,
        initialSlot?: 'entry' | 'result'
      ) => {
        const items = buildViewerItemsForTrades(row.trades);
        if (items.length === 0) return;
        for (const inst of row.trades) {
          if (daysMap[inst.date]) {
            void prefetchDaySignedUrls(daysMap[inst.date]);
          }
        }
        onOpenViewerWithItems(items, initialTradeId, initialSlot);
      };

      return (
        <section
          id="week-sec-mistakes"
          aria-label="Mistakes this week"
          data-testid="week-mistakes-card"
          className="week-section-anchor rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
        >
          <div className="px-3.5 py-2 bg-[#F8D0CC] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#9B2C20] m-0">
              MISTAKES THIS WEEK
            </h2>
            <span className="text-[13px] font-extrabold text-[#5C3D2E]">
              Tap any mistake row to expand its compact trade lines &amp; charts
            </span>
          </div>

          <div className="p-3 space-y-2">
            {!analytics.hasAnyTrades ? (
              <div
                data-testid="week-mistakes-empty-no-trades"
                className="py-5 text-center text-[16px] font-bold text-[#8B5E3C]"
              >
                No trades logged for this week yet.
              </div>
            ) : analytics.mistakeRows.length === 0 ? (
              <div
                data-testid="week-mistakes-empty-clean"
                className="p-4 rounded-xl bg-[#BFE3C0]/65 border-2 border-[#8B5E3C] text-center text-[16px] font-extrabold text-[#2F6B3A]"
              >
                No mistakes tagged this week. Great discipline!
              </div>
            ) : (
              analytics.mistakeRows.map((row) => {
                const isExpanded = expandedTag === row.tag;
                const delta = row.deltaVsLastWeek;

                return (
                  <div
                    key={row.tag}
                    data-testid={`week-mistake-row-${row.tag}`}
                    className="rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] overflow-hidden"
                  >
                    {/* Clickable Mistake Summary Row */}
                    <div
                      role="button"
                      tabIndex={0}
                      data-testid={`week-mistake-header-${row.tag}`}
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedTag((prev) =>
                          prev === row.tag ? null : row.tag
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedTag((prev) =>
                            prev === row.tag ? null : row.tag
                          );
                        }
                      }}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
                    >
                      {/* Left: Tag chip + Badges */}
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span
                          className={`px-3 py-0.5 rounded-full border-2 border-[#8B5E3C] text-[15px] font-extrabold ${
                            row.isMinor
                              ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                              : 'bg-[#F5B8B0] text-[#9B2C20]'
                          }`}
                        >
                          {row.tag}
                        </span>

                        <span
                          data-testid={`week-mistake-count-${row.tag}`}
                          className="px-2.5 py-0.5 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E]"
                        >
                          {row.tradesCount}{' '}
                          {row.tradesCount === 1 ? 'trade' : 'trades'}
                        </span>

                        {row.isRepeated && (
                          <span
                            data-testid={`week-mistake-badge-repeated-${row.tag}`}
                            className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border-2 border-[#9B2C20] text-[11px] font-extrabold uppercase text-[#9B2C20]"
                          >
                            REPEATED
                          </span>
                        )}

                        {row.isDailyHabit && (
                          <span
                            data-testid={`week-mistake-badge-daily-habit-${row.tag}`}
                            className="px-2 py-0.5 rounded-full bg-[#F5B8B0] border-2 border-[#9B2C20] text-[11px] font-extrabold uppercase text-[#9B2C20]"
                          >
                            DAILY HABIT
                          </span>
                        )}

                        {row.isMostRepeated && (
                          <span
                            data-testid={`week-mistake-highlight-most-repeated-${row.tag}`}
                            className="px-2 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[11.5px] font-extrabold text-[#5C3D2E]"
                          >
                            Most repeated mistake
                          </span>
                        )}

                        {row.isMostCostly && (
                          <span
                            data-testid={`week-mistake-highlight-most-costly-${row.tag}`}
                            className="px-2 py-0.5 rounded-lg bg-[#F8D0CC] border border-[#9B2C20] text-[11.5px] font-extrabold text-[#9B2C20]"
                          >
                            Most costly mistake
                          </span>
                        )}
                      </div>

                      {/* Right: Days occurred dots + Total P&L + Change vs last week + Chevron */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div
                          title={`Happened on: ${row.daysOccurred.join(', ')}`}
                          className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]/60"
                        >
                          <div className="flex items-center gap-0.5">
                            {WEEKDAY_SHORT_NAMES.map((wd, idx) => {
                              const active = row.dayIndices.includes(idx);
                              return (
                                <span
                                  key={wd}
                                  className={`w-2.5 h-2.5 rounded-full border border-[#8B5E3C] ${
                                    active
                                      ? row.isMinor
                                        ? 'bg-[#F2D29B]'
                                        : 'bg-[#9B2C20]'
                                      : 'bg-transparent opacity-35'
                                  }`}
                                />
                              );
                            })}
                          </div>
                          <span className="text-[12px] font-extrabold text-[#5C3D2E] ml-1">
                            {row.daysOccurred.join(', ')}
                          </span>
                        </div>

                        <span
                          data-testid={`week-mistake-pnl-${row.tag}`}
                          className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[14.5px] font-extrabold ${
                            row.totalPnl >= 0
                              ? 'bg-[#BFE3C0]/70 text-[#2F6B3A]'
                              : 'bg-[#F5B8B0]/70 text-[#9B2C20]'
                          }`}
                        >
                          {formatCurrency(row.totalPnl, true)}
                        </span>

                        <span
                          data-testid={`week-mistake-vs-last-${row.tag}`}
                          className={`text-[12px] font-extrabold inline-flex items-center gap-0.5 ${
                            !analytics.hasPrevWeekData || delta === 0
                              ? 'text-[#8B5E3C]'
                              : delta < 0
                                ? 'text-[#2F6B3A]'
                                : 'text-[#9B2C20]'
                          }`}
                        >
                          {!analytics.hasPrevWeekData ? (
                            <span>— vs last wk</span>
                          ) : delta > 0 ? (
                            <>
                              <ArrowUpRight className="w-3.5 h-3.5" />
                              <span>+{delta} vs last wk</span>
                            </>
                          ) : delta < 0 ? (
                            <>
                              <ArrowDownRight className="w-3.5 h-3.5" />
                              <span>{delta} vs last wk</span>
                            </>
                          ) : (
                            <span>Same vs last wk</span>
                          )}
                        </span>

                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-[#8B5E3C]" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-[#8B5E3C]" />
                        )}
                      </div>
                    </div>

                    {/* §3: Animated 180ms grid-template-rows 0fr -> 1fr Accordion Body */}
                    <div
                      data-testid={`week-mistake-accordion-wrapper-${row.tag}`}
                      data-expanded={isExpanded ? 'true' : 'false'}
                      className="collapsible-grid-wrapper"
                    >
                      <div className="collapsible-grid-inner">
                        {isExpanded && (
                          <div
                            data-testid={`week-mistake-expanded-${row.tag}`}
                            className="px-3 pb-2.5 pt-2 bg-[#FFFBF2] border-t-2 border-[#8B5E3C] space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[12.5px] font-extrabold text-[#8B5E3C] uppercase">
                                Trades tagged with {row.tag} ({row.trades.length}
                                )
                              </span>

                              {row.chartsCount > 0 && (
                                <button
                                  type="button"
                                  data-testid={`week-mistake-view-charts-${row.tag}`}
                                  onClick={() => handleOpenMistakeCharts(row)}
                                  className="touch-btn px-2.5 py-1 rounded-lg bg-[#DCEEF2] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Camera className="w-3.5 h-3.5 text-[#8B5E3C]" />
                                  <span>View charts ({row.chartsCount})</span>
                                </button>
                              )}
                            </div>

                            {/* §3: One compact line per trade with small 120px thumbnails on the same line */}
                            <div className="space-y-1.5">
                              {row.trades.map((inst) => {
                                const isWin = inst.trade.outcome >= 0;
                                const charts = inst.trade.charts || [];
                                const noteStr =
                                  (inst.trade.notes || '').trim() ||
                                  (inst.trade.reviewNote || '').trim();

                                return (
                                  <div
                                    key={`${inst.date}-${inst.trade.id}`}
                                    data-testid={`week-mistake-trade-${row.tag}-${inst.date}-${inst.tradeIndex + 1}`}
                                    className="px-2.5 py-1.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/80 flex flex-wrap items-center justify-between gap-2"
                                  >
                                    {/* Left: Date chip + Trade chip + Result + Note with 1-line ellipsis */}
                                    <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                                      <span className="px-2 py-0.5 rounded-md bg-[#F0DED4] border border-[#8B5E3C]/70 text-[12.5px] font-extrabold text-[#5C3D2E] shrink-0">
                                        {inst.weekdayShort}{' '}
                                        {formatShortMonthDay(inst.date)}
                                      </span>
                                      <span className="px-2 py-0.5 rounded-md bg-[#DCEEF2] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] shrink-0">
                                        #{inst.tradeIndex + 1}{' '}
                                        {inst.trade.asset} ({inst.trade.session})
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded-md border border-[#8B5E3C] text-[13px] font-extrabold shrink-0 ${
                                          isWin
                                            ? 'bg-[#BFE3C0]/70 text-[#2F6B3A]'
                                            : 'bg-[#F5B8B0]/70 text-[#9B2C20]'
                                        }`}
                                      >
                                        {formatCurrency(
                                          inst.trade.outcome,
                                          true
                                        )}{' '}
                                        ({formatRMultiple(inst.rMultiple)})
                                      </span>

                                      {noteStr && (
                                        <span
                                          title={noteStr}
                                          className="text-[13px] font-bold text-[#5C3D2E] truncate max-w-[260px] sm:max-w-[340px]"
                                        >
                                          “{noteStr}”
                                        </span>
                                      )}
                                    </div>

                                    {/* Right: Small 120px thumbnails on the same line + Open day button */}
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {charts.map((chart) => (
                                        <button
                                          key={`${inst.trade.id}-${chart.slot}`}
                                          type="button"
                                          data-testid={`week-mistake-thumb-${inst.trade.id}-${chart.slot}`}
                                          onClick={() =>
                                            handleOpenMistakeCharts(
                                              row,
                                              inst.trade.id,
                                              chart.slot
                                            )
                                          }
                                          title={`View ${chart.slot} chart${chart.label ? `: ${chart.label}` : ''}`}
                                          className="w-[120px] rounded-lg border border-[#8B5E3C] bg-[#FFFBF2] overflow-hidden flex flex-col cursor-pointer p-0 shrink-0"
                                        >
                                          <div className="w-full aspect-video bg-[#FFFBF2] overflow-hidden flex items-center justify-center">
                                            <ChartImageSurface
                                              chart={chart}
                                              variant="thumb"
                                              alt={`${inst.trade.asset} ${chart.slot}`}
                                              imgClassName="w-full h-full object-contain bg-[#FFFBF2]"
                                            />
                                          </div>
                                          <div className="px-1.5 py-0.5 bg-[#FFFDF7] border-t border-[#8B5E3C]/40 flex items-center justify-between text-[10.5px] font-extrabold text-[#5C3D2E] w-full">
                                            <span>
                                              {chart.slot === 'entry'
                                                ? 'Entry'
                                                : 'Result'}
                                            </span>
                                            <span className="truncate max-w-[65px]">
                                              {chart.label || ''}
                                            </span>
                                          </div>
                                        </button>
                                      ))}

                                      <button
                                        type="button"
                                        onClick={() => onSelectDate(inst.date)}
                                        className="px-2 py-1 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
                                      >
                                        <span>Open day</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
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
RepeatedMistakesSection.displayName = 'RepeatedMistakesSection';

// ============================================================================
// SUB-COMPONENT: Section 1 & 5 — UNIFIED MISTAKE COUNTS & HORIZONTAL DIVERGING COST OF MISTAKES
// + MISTAKES BY DAY & ENRICHED MISTAKES BY SESSION
// ============================================================================
interface WeekMistakeChartsSectionProps {
  analytics: WeekAnalytics;
}

const WeekMistakeChartsSection: React.FC<WeekMistakeChartsSectionProps> =
  React.memo(({ analytics }) => {
    const [mountRef, isNearViewport] = useNearViewportMount('300px');
    const alignedRows = analytics.mistakeCostChartData;
    const byDayData = analytics.mistakesByDayChartData;
    const sessionData = analytics.sessionBreakdown;

    // §1: Row height fixed at 40px, chart height = rows x 40 + 48px padding
    const rowsCount = alignedRows.length;
    const alignedChartHeight = Math.max(160, rowsCount * 40 + 48);

    // §1: Compute XAxis domain padded by at least 12% on both sides (plus room for end value labels)
    // so no label or bar is ever clipped, with $0 always inside the domain.
    const costDomain = useMemo<[number, number]>(() => {
      if (alignedRows.length === 0) return [-100, 100];
      let minVal = 0;
      let maxVal = 0;
      for (const r of alignedRows) {
        if (r.wholeDollarPnl < minVal) minVal = r.wholeDollarPnl;
        if (r.wholeDollarPnl > maxVal) maxVal = r.wholeDollarPnl;
      }
      const maxAbs = Math.max(100, Math.abs(minVal), Math.abs(maxVal));
      // Pad by 24% on the active side(s) and at least 14% on the opposite side of $0
      // so the $0 reference line and all bar-end labels ("-$920", "-$18", "+$30") never clip.
      const paddedMin =
        minVal < 0
          ? Math.floor(minVal * 1.24)
          : -Math.ceil(maxAbs * 0.14);
      const paddedMax =
        maxVal > 0
          ? Math.ceil(maxVal * 1.24)
          : Math.ceil(maxAbs * 0.14);
      return [paddedMin, paddedMax];
    }, [alignedRows]);

    const maxSessionAbsPnl = useMemo(() => {
      return Math.max(
        1,
        ...sessionData.map((s) => Math.abs(s.totalPnl))
      );
    }, [sessionData]);

    return (
      <div
        ref={mountRef}
        data-testid="week-mistake-charts-grid"
        className="space-y-3 shrink-0"
      >
        {/* §1: Unified Card Row — Left = Mistake Counts, Right = Horizontal Diverging Cost of Mistakes, Same Row Order & 40px Row Height, Shared Legend */}
        <section
          data-testid="week-mistake-charts-unified-card"
          className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden"
        >
          <div className="px-3.5 py-2 bg-[#F2D29B] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-heading text-[17px] sm:text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
              MISTAKE COUNTS &amp; COST OF MISTAKES (TOTAL P&amp;L)
            </h3>

            {/* Shared Legend */}
            <div
              data-testid="week-mistake-charts-shared-legend"
              className="flex flex-wrap items-center gap-2.5 text-[12.5px] font-extrabold text-[#5C3D2E]"
            >
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded-sm bg-[#F5B8B0] border border-[#8B5E3C]" />
                Major / Loss (-$)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded-sm bg-[#F7E2A0] border border-[#8B5E3C]" />
                Small mistake
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded-sm bg-[#BFE3C0] border border-[#8B5E3C]" />
                Profit (+$)
              </span>
            </div>
          </div>

          {alignedRows.length === 0 ? (
            <div className="h-[160px] flex items-center justify-center text-[15px] font-bold text-[#8B5E3C] text-center p-4">
              No mistakes logged this week.
            </div>
          ) : !isNearViewport ? (
            <div
              style={{ height: `${alignedChartHeight + 44}px` }}
              className="w-full p-3 animate-pulse bg-[#FFFDF7]"
            />
          ) : (
            <div className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
              {/* LEFT (5 cols): MISTAKE COUNTS THIS WEEK (sorted by total cost, worst first, 40px row height) */}
              <div
                data-testid="week-chart-mistake-counts"
                className="lg:col-span-5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/75 p-2 flex flex-col"
              >
                <div className="px-2 pb-1 text-[13px] font-extrabold uppercase text-[#8B5E3C] flex items-center justify-between">
                  <span>Mistake Counts (Tag &amp; Trades)</span>
                  <span>Trades</span>
                </div>
                <div
                  style={{ height: `${alignedChartHeight}px` }}
                  className="w-full"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={alignedRows}
                      margin={{ top: 16, right: 36, left: 6, bottom: 32 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="rgba(139, 94, 60, 0.22)"
                      />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        domain={[0, (max: number) => Math.max(max + 1, 3)]}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 13.5,
                          fontWeight: 700,
                        }}
                      />
                      <YAxis
                        type="category"
                        dataKey="rowLabel"
                        interval={0}
                        width={162}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 13.5,
                          fontWeight: 800,
                        }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          borderColor: '#8B5E3C',
                          borderWidth: '2px',
                          borderRadius: '12px',
                          fontSize: '14px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                        formatter={(val: number) => [
                          `${val} ${val === 1 ? 'trade' : 'trades'}`,
                          'Count',
                        ]}
                      />
                      <Bar
                        dataKey="count"
                        name="Trades"
                        stroke="#8B5E3C"
                        strokeWidth={2}
                        barSize={22}
                        minPointSize={6}
                        radius={[0, 7, 7, 0]}
                        isAnimationActive={false}
                      >
                        {alignedRows.map((entry) => (
                          <Cell
                            key={entry.name}
                            fill={entry.isMinor ? '#F7E2A0' : '#F5B8B0'}
                          />
                        ))}
                        <LabelList
                          dataKey="count"
                          position="right"
                          style={{
                            fill: '#5C3D2E',
                            fontSize: 13.5,
                            fontWeight: 800,
                          }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* RIGHT (7 cols): COST OF MISTAKES (TOTAL P&L) — Horizontal diverging bar chart, exact same 40px rows & row order */}
              <div
                data-testid="week-chart-mistake-cost"
                className="lg:col-span-7 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/75 p-2 flex flex-col"
              >
                <div className="px-2 pb-1 text-[13px] font-extrabold uppercase text-[#8B5E3C] flex items-center justify-between">
                  <span>Cost of Mistakes (Total P&amp;L, Worst First)</span>
                  <span>$0 Centre Line</span>
                </div>
                <div
                  style={{ height: `${alignedChartHeight}px` }}
                  className="w-full"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={alignedRows}
                      margin={{ top: 16, right: 48, left: 6, bottom: 32 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="rgba(139, 94, 60, 0.22)"
                      />
                      <XAxis
                        type="number"
                        domain={costDomain}
                        tickFormatter={(v: number) =>
                          formatWholeDollarsSigned(v)
                        }
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 13.5,
                          fontWeight: 700,
                        }}
                      />
                      <YAxis
                        type="category"
                        dataKey="rowLabel"
                        interval={0}
                        width={162}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 13.5,
                          fontWeight: 800,
                        }}
                      />
                      <ReferenceLine
                        x={0}
                        stroke="#8B5E3C"
                        strokeWidth={2.5}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          borderColor: '#8B5E3C',
                          borderWidth: '2px',
                          borderRadius: '12px',
                          fontSize: '14px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                        formatter={(val: number) => [
                          formatWholeDollarsSigned(val),
                          'Total P&L',
                        ]}
                      />
                      <Bar
                        dataKey="wholeDollarPnl"
                        name="Total P&L"
                        stroke="#8B5E3C"
                        strokeWidth={2}
                        barSize={22}
                        minPointSize={6}
                        radius={[6, 6, 6, 6]}
                        isAnimationActive={false}
                      >
                        {alignedRows.map((entry) => (
                          <Cell
                            key={entry.name}
                            fill={
                              entry.wholeDollarPnl >= 0 ? '#BFE3C0' : '#F5B8B0'
                            }
                          />
                        ))}
                        <LabelList
                          dataKey="wholeDollarPnl"
                          content={(props: {
                            x?: number | string;
                            y?: number | string;
                            width?: number | string;
                            height?: number | string;
                            value?: number | string;
                          }) => {
                            const rawX = Number(props.x) || 0;
                            const rawY = Number(props.y) || 0;
                            const rawW = Number(props.width) || 0;
                            const rawH = Number(props.height) || 22;
                            const val = Number(props.value) || 0;
                            const labelText = formatWholeDollarsSigned(val);
                            const isNeg = val < 0;
                            const leftEdge = Math.min(rawX, rawX + rawW);
                            const rightEdge = Math.max(rawX, rawX + rawW);
                            const labelX = isNeg
                              ? Math.max(166, leftEdge - 6)
                              : rightEdge + 6;
                            const anchor = isNeg ? 'end' : 'start';

                            return (
                              <text
                                x={labelX}
                                y={rawY + rawH / 2 + 4.5}
                                textAnchor={anchor}
                                fill={isNeg ? '#9B2C20' : '#2F6B3A'}
                                fontSize={13.5}
                                fontWeight={800}
                              >
                                {labelText}
                              </text>
                            );
                          }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Bottom 2-Col Row: Chart 3 (Mistakes by Day) + Chart 4 (Enriched Mistakes by Session) */}
        <div className="week-charts-2col-grid">
          {/* Chart 3: Mistakes by day (Mon to Sun stacked bar: major vs small) */}
          <section
            data-testid="week-chart-mistakes-by-day"
            className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden flex flex-col"
          >
            <div className="px-3.5 py-1.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
              <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
                MISTAKES BY DAY (MON – SUN)
              </h3>
              <div className="flex items-center gap-2 text-[12px] font-extrabold text-[#5C3D2E]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded-sm bg-[#F5B8B0] border border-[#8B5E3C]" />
                  Major
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded-sm bg-[#F7E2A0] border border-[#8B5E3C]" />
                  Small
                </span>
              </div>
            </div>
            <div className="p-2.5 flex-1">
              {!isNearViewport ? (
                <div className="w-full h-[230px] animate-pulse bg-[#FFFDF7] rounded-xl" />
              ) : (
                <div className="w-full h-[230px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={byDayData}
                      margin={{ top: 16, right: 16, left: 4, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="rgba(139, 94, 60, 0.22)"
                      />
                      <XAxis
                        dataKey="day"
                        interval={0}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 14,
                          fontWeight: 700,
                        }}
                      />
                      <YAxis
                        allowDecimals={false}
                        domain={[0, (max: number) => Math.max(max, 2)]}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 14,
                          fontWeight: 700,
                        }}
                        width={36}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          borderColor: '#8B5E3C',
                          borderWidth: '2px',
                          borderRadius: '12px',
                          fontSize: '15px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                      />
                      <Bar
                        dataKey="major"
                        name="Major mistakes"
                        stackId="a"
                        fill="#F5B8B0"
                        stroke="#8B5E3C"
                        strokeWidth={2}
                        barSize={30}
                        isAnimationActive={false}
                      />
                      <Bar
                        dataKey="small"
                        name="Small mistakes"
                        stackId="a"
                        fill="#F7E2A0"
                        stroke="#8B5E3C"
                        strokeWidth={2}
                        barSize={30}
                        radius={[6, 6, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </section>

          {/* Chart 4 (§5): Enriched Mistakes by Session (Top 2 mistakes, Win rate, small P&L bar, equal height) */}
          <section
            data-testid="week-chart-mistakes-by-session"
            className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden flex flex-col"
          >
            <div className="px-3.5 py-1.5 bg-[#DCEEF2] border-b-2 border-[#8B5E3C]">
              <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
                MISTAKES BY SESSION (LONDON vs NEW YORK)
              </h3>
            </div>
            <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 flex-1 items-stretch">
                {sessionData.map((sess) => {
                  const barWidthPct =
                    sess.totalPnl === 0
                      ? 4
                      : Math.max(
                          12,
                          Math.round(
                            (Math.abs(sess.totalPnl) / maxSessionAbsPnl) * 100
                          )
                        );
                  const isPos = sess.totalPnl >= 0;

                  return (
                    <div
                      key={sess.session}
                      data-testid={`week-session-card-${sess.session}`}
                      className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between gap-2 h-full"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C]">
                            {sess.label}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E]">
                            {sess.tradesCount}{' '}
                            {sess.tradesCount === 1 ? 'trade' : 'trades'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 text-[13px] font-bold text-[#5C3D2E] pt-0.5">
                          <div className="px-2 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]/50">
                            <span className="block text-[11px] text-[#8B5E3C] uppercase">
                              Win rate
                            </span>
                            <strong data-testid={`week-session-winrate-${sess.session}`}>
                              {sess.winRate.toFixed(0)}% ({sess.wins}W/
                              {sess.losses}L)
                            </strong>
                          </div>
                          <div className="px-2 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]/50">
                            <span className="block text-[11px] text-[#8B5E3C] uppercase">
                              Rule-broken
                            </span>
                            <strong
                              className={
                                sess.ruleBrokenCount > 0
                                  ? 'text-[#9B2C20]'
                                  : 'text-[#2F6B3A]'
                              }
                            >
                              {sess.ruleBrokenCount} of {sess.tradesCount}
                            </strong>
                          </div>
                        </div>

                        {/* Small P&L bar */}
                        <div className="space-y-1 pt-0.5">
                          <div className="flex items-center justify-between text-[13.5px] font-extrabold">
                            <span className="text-[#5C3D2E]">Session P&amp;L</span>
                            <span
                              className={
                                isPos ? 'text-[#2F6B3A]' : 'text-[#9B2C20]'
                              }
                            >
                              {formatWholeDollarsSigned(sess.totalPnl)}
                            </span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-[#F0DED4]/80 border border-[#8B5E3C]/60 overflow-hidden">
                            <div
                              style={{ width: `${barWidthPct}%` }}
                              className={`h-full rounded-full ${
                                isPos ? 'bg-[#2F6B3A]' : 'bg-[#9B2C20]'
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Top 2 mistakes for this session */}
                      <div className="pt-1.5 border-t border-dotted border-[#8B5E3C]/50 space-y-1">
                        <span className="block text-[11.5px] font-extrabold uppercase text-[#8B5E3C]">
                          Top mistakes in {sess.label}
                        </span>
                        {sess.topMistakes.length === 0 ? (
                          <span className="text-[12.5px] font-bold text-[#2F6B3A]">
                            No mistakes logged
                          </span>
                        ) : (
                          <div
                            data-testid={`week-session-top-mistakes-${sess.session}`}
                            className="flex flex-wrap gap-1"
                          >
                            {sess.topMistakes.map((m) => (
                              <span
                                key={m.tag}
                                className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[11.5px] font-extrabold ${
                                  m.isMinor
                                    ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                    : 'bg-[#F8D0CC] text-[#9B2C20]'
                                }`}
                              >
                                {m.tag} ×{m.count}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="px-3 py-1.5 rounded-xl bg-[#F0DED4]/75 border border-[#8B5E3C] text-[13px] font-bold text-[#5C3D2E]">
                Allowed trading windows: London (1–4 AM) and New York (8–11 AM).
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  });
WeekMistakeChartsSection.displayName = 'WeekMistakeChartsSection';

// ============================================================================
// SUB-COMPONENT: Section 2 — "CHARTS BY DAY" (Day Strip, Filter Chips, By Trade & Contact Sheet)
// ============================================================================
type ChartsByDayFilterId = 'priority' | 'all' | 'losing' | 'rule-broken';

interface ChartsByDaySectionProps {
  analytics: WeekAnalytics;
  daysMap: Record<string, DayRecord>;
  onSelectDate: (dateIso: string) => void;
  onOpenViewerWithItems: (
    items: DayChartViewerItem[],
    initialTradeId?: string,
    initialSlot?: 'entry' | 'result',
    dayJumpContext?: {
      selectableDayIsos: string[];
      activeDayIso: string;
      onSelectViewerDay: (nextDayIso: string) => void;
    }
  ) => void;
}

function getWorstDayWithChartsIso(analytics: WeekAnalytics): string {
  const daysWithCharts = analytics.daysStrip.filter((d) => d.chartsCount > 0);
  if (daysWithCharts.length === 0) {
    return analytics.daysStrip[0]?.dateIso || 'all';
  }
  // Pick the worst day that has charts (score 0 / most rule breaks / lowest P&L;
  // on Nov 23-29, Mon Nov 23 has score 0, 5 trades, Over Trading x2, -$233)
  const zeroScoreBroken = daysWithCharts.filter(
    (d) => d.disciplineScore === 0 && d.pnl < 0
  );
  if (zeroScoreBroken.length > 0) {
    zeroScoreBroken.sort((a, b) => a.pnl - b.pnl);
    return zeroScoreBroken[0].dateIso;
  }
  const sortedByPnl = [...daysWithCharts].sort((a, b) => a.pnl - b.pnl);
  return sortedByPnl[0].dateIso;
}

const ChartsByDaySection: React.FC<ChartsByDaySectionProps> = React.memo(
  ({ analytics, daysMap, onSelectDate, onOpenViewerWithItems }) => {
    const worstDayIso = useMemo(
      () => getWorstDayWithChartsIso(analytics),
      [analytics]
    );

    const [selectedDayTab, setSelectedDayTab] = useState<string>(
      () => worstDayIso
    );
    const [activeFilter, setActiveFilter] =
      useState<ChartsByDayFilterId>('priority');
    const [viewMode, setViewMode] = useState<'by-trade' | 'contact-sheet'>(() =>
      getInitialChartsViewMode()
    );
    const [isFadingSwap, setIsFadingSwap] = useState(false);
    const [activeNotePopupTradeId, setActiveNotePopupTradeId] = useState<
      string | null
    >(null);

    // For "All days" view: each day group can be collapsed (all collapsed except the worst day by default — §2e)
    const [expandedAllDaysMap, setExpandedAllDaysMap] = useState<
      Record<string, boolean>
    >(() => ({
      [worstDayIso]: true,
    }));

    // Reset default selected day when switching weeks
    useEffect(() => {
      const nextWorst = getWorstDayWithChartsIso(analytics);
      setSelectedDayTab(nextWorst);
      setExpandedAllDaysMap({ [nextWorst]: true });
    }, [analytics]);

    const triggerQuickSwap = useCallback((fn: () => void) => {
      setIsFadingSwap(true);
      fn();
      window.setTimeout(() => {
        setIsFadingSwap(false);
      }, 120);
    }, []);

    const handleSelectViewMode = (mode: 'by-trade' | 'contact-sheet') => {
      triggerQuickSwap(() => {
        setViewMode(mode);
      });
      try {
        window.localStorage.setItem(CHARTS_VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // Ignore
      }
    };

    // Selectable day tabs: 'all' + each day in Mon..Sun that has chartsCount > 0
    const selectableDaysWithCharts = useMemo(
      () =>
        analytics.daysStrip
          .filter((d) => d.chartsCount > 0)
          .map((d) => d.dateIso),
      [analytics.daysStrip]
    );

    const selectableTabOrder = useMemo(
      () => ['all', ...selectableDaysWithCharts],
      [selectableDaysWithCharts]
    );

    // Preload thumbnails of the selected day only (§6)
    useEffect(() => {
      if (selectedDayTab === 'all') return;
      const dayRecord = daysMap[selectedDayTab];
      if (!dayRecord?.trades) return;
      void prefetchDaySignedUrls(dayRecord);
      for (const trade of dayRecord.trades) {
        for (const chart of trade.charts || []) {
          if (chart.type === 'tv' && chart.tvLink) {
            const parsed = parseTradingViewSnapshotLink(chart.tvLink);
            if (parsed && parsed.thumbCandidates[0]) {
              const img = new Image();
              img.referrerPolicy = 'no-referrer';
              img.src = parsed.thumbCandidates[0];
            }
          } else if (chart.type === 'upload' && chart.imagePath) {
            void getOrRefreshSignedChartUrl(chart.imagePath, false);
          }
        }
      }
    }, [selectedDayTab, daysMap]);

    // Filter predicate for a trade group
    const matchesFilter = useCallback(
      (group: WeekChartReviewGroup, filter: ChartsByDayFilterId): boolean => {
        const isLosing = (Number(group.trade.outcome) || 0) < 0;
        const isRuleBroken = group.classification === 'rule-broken';
        if (filter === 'priority') return isRuleBroken || isLosing;
        if (filter === 'losing') return isLosing;
        if (filter === 'rule-broken') return isRuleBroken;
        return true;
      },
      []
    );

    // Groups in the selected day (or all days) before trade-filter
    const dayScopedGroups = useMemo(() => {
      if (selectedDayTab === 'all') {
        return analytics.allWeekChartGroups;
      }
      return analytics.allWeekChartGroups.filter(
        (g) => g.date === selectedDayTab
      );
    }, [analytics.allWeekChartGroups, selectedDayTab]);

    // Filter chip chart counts for the selected day / all days
    const filterCounts = useMemo(() => {
      const countCharts = (f: ChartsByDayFilterId) =>
        dayScopedGroups
          .filter((g) => matchesFilter(g, f))
          .reduce((s, g) => s + g.charts.length, 0);
      return {
        priority: countCharts('priority'),
        all: countCharts('all'),
        losing: countCharts('losing'),
        'rule-broken': countCharts('rule-broken'),
      };
    }, [dayScopedGroups, matchesFilter]);

    const filteredGroups = useMemo(
      () => dayScopedGroups.filter((g) => matchesFilter(g, activeFilter)),
      [dayScopedGroups, matchesFilter, activeFilter]
    );

    // Keyboard Left/Right arrows & tablet swipe on the day strip / panel (§2a)
    const stepSelectedDay = useCallback(
      (delta: -1 | 1) => {
        if (selectableTabOrder.length <= 1) return;
        const curIdx = selectableTabOrder.indexOf(selectedDayTab);
        const nextIdx =
          (curIdx + delta + selectableTabOrder.length) %
          selectableTabOrder.length;
        triggerQuickSwap(() => {
          setSelectedDayTab(selectableTabOrder[nextIdx]);
        });
      },
      [selectableTabOrder, selectedDayTab, triggerQuickSwap]
    );

    const touchStartXRef = useRef<number | null>(null);
    const handleTouchStart = (e: React.TouchEvent) => {
      if (e.touches.length === 1) {
        touchStartXRef.current = e.touches[0].clientX;
      }
    };
    const handleTouchEnd = (e: React.TouchEvent) => {
      if (touchStartXRef.current === null || e.changedTouches.length === 0) {
        return;
      }
      const dx = e.changedTouches[0].clientX - touchStartXRef.current;
      touchStartXRef.current = null;
      if (Math.abs(dx) > 48) {
        stepSelectedDay(dx < 0 ? 1 : -1);
      }
    };

    // Open viewer across current selection (filtered day or week) with Shift+Left/Right day jump support
    const handleOpenChartInSelection = useCallback(
      (
        tradeId: string,
        slot: 'entry' | 'result',
        overrideGroups?: WeekChartReviewGroup[],
        overrideDayIso?: string
      ) => {
        const targetGroups = overrideGroups || filteredGroups;
        const items: DayChartViewerItem[] = [];
        for (const group of targetGroups) {
          const dayRecord = daysMap[group.date];
          for (const c of group.charts) {
            items.push({
              date: group.date,
              trade: group.trade,
              tradeIndex: group.tradeIndex,
              chart: c,
              day: dayRecord,
            });
          }
          if (dayRecord) {
            void prefetchDaySignedUrls(dayRecord);
          }
        }
        if (items.length === 0) return;

        const currentDayIso =
          overrideDayIso ||
          (selectedDayTab === 'all'
            ? items.find((it) => it.trade.id === tradeId)?.date ||
              selectableDaysWithCharts[0] ||
              ''
            : selectedDayTab);

        onOpenViewerWithItems(items, tradeId, slot, {
          selectableDayIsos: selectableDaysWithCharts,
          activeDayIso: currentDayIso,
          onSelectViewerDay: (nextDayIso: string) => {
            setSelectedDayTab(nextDayIso);
            const nextDayGroups = analytics.allWeekChartGroups.filter(
              (g) =>
                g.date === nextDayIso && matchesFilter(g, activeFilter)
            );
            const fallbackGroups =
              nextDayGroups.length > 0
                ? nextDayGroups
                : analytics.allWeekChartGroups.filter(
                    (g) => g.date === nextDayIso
                  );
            if (fallbackGroups.length > 0 && fallbackGroups[0].charts[0]) {
              handleOpenChartInSelection(
                fallbackGroups[0].trade.id,
                fallbackGroups[0].charts[0].slot,
                fallbackGroups,
                nextDayIso
              );
            }
          },
        });
      },
      [
        filteredGroups,
        daysMap,
        selectedDayTab,
        selectableDaysWithCharts,
        onOpenViewerWithItems,
        analytics.allWeekChartGroups,
        matchesFilter,
        activeFilter,
      ]
    );

    const selectedDayStripItem = useMemo(
      () =>
        analytics.daysStrip.find((d) => d.dateIso === selectedDayTab) || null,
      [analytics.daysStrip, selectedDayTab]
    );

    const renderCompactByTradeRow = (group: WeekChartReviewGroup) => {
      const isWin = group.trade.outcome >= 0;
      const noteText =
        (group.trade.notes || '').trim() ||
        (group.trade.reviewNote || '').trim();

      return (
        <div
          key={`${group.date}-${group.trade.id}`}
          data-testid={`charts-by-day-trade-row-${group.trade.id}`}
          className="px-2.5 py-1.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] grid grid-cols-1 md:grid-cols-12 gap-2 items-center"
        >
          {/* Left side (6 cols): Trade chip, result badge, tag chips (wrap), 1-line note with ellipsis & tooltip */}
          <div className="md:col-span-6 flex flex-col gap-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2.5 py-0.5 rounded-lg bg-[#DCEEF2] border border-[#8B5E3C] font-heading text-[14.5px] font-bold text-[#5C3D2E]">
                #{group.tradeIndex + 1} {group.trade.asset}{' '}
                <span className="text-[12.5px] font-extrabold text-[#8B5E3C]">
                  ({group.trade.session})
                </span>
              </span>

              <span
                className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[14px] font-extrabold ${
                  isWin
                    ? 'bg-[#BFE3C0]/75 text-[#2F6B3A]'
                    : 'bg-[#F5B8B0]/75 text-[#9B2C20]'
                }`}
              >
                {formatCurrency(group.trade.outcome, true)} (
                {formatRMultiple(group.rMultiple)})
              </span>
            </div>

            {group.effectiveTags.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {group.effectiveTags.map((tag) => (
                  <span
                    key={tag}
                    className={`px-2 py-0.2 rounded-full border border-[#8B5E3C] text-[11.5px] font-extrabold ${
                      isMinorMistake(tag)
                        ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                        : 'bg-[#F8D0CC] text-[#9B2C20]'
                    }`}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            ) : (
              <span className="text-[12px] font-extrabold text-[#2F6B3A]">
                Clean trade (no mistakes)
              </span>
            )}

            {noteText && (
              <p
                title={noteText}
                data-testid={`charts-by-day-trade-note-${group.trade.id}`}
                className="text-[13px] font-bold text-[#5C3D2E] m-0 truncate"
              >
                {noteText}
              </p>
            )}
          </div>

          {/* Right side (6 cols): Entry / Result thumbnails sitting BESIDE it on the same row (§2c) */}
          <div className="md:col-span-6 week-by-trade-thumbs-grid">
            {group.charts.map((chart) => (
              <ChartThumbnailCard
                key={`${group.trade.id}-${chart.slot}`}
                chart={chart}
                testId={`week-review-thumb-${group.trade.id}-${chart.slot}`}
                onClick={() =>
                  handleOpenChartInSelection(group.trade.id, chart.slot)
                }
              />
            ))}
          </div>
        </div>
      );
    };

    const renderContactSheetGrid = (groupsToRender: WeekChartReviewGroup[]) => {
      const tiles: Array<{
        group: WeekChartReviewGroup;
        chart: WeekChartReviewGroup['charts'][number];
      }> = [];
      for (const g of groupsToRender) {
        for (const c of g.charts) {
          tiles.push({ group: g, chart: c });
        }
      }

      return (
        <div
          data-testid="charts-contact-sheet-grid"
          className="week-contact-sheet-grid"
        >
          {tiles.map(({ group, chart }) => {
            const isWin = group.trade.outcome >= 0;
            const noteText =
              (group.trade.notes || '').trim() ||
              (group.trade.reviewNote || '').trim();
            const isNoteShown =
              activeNotePopupTradeId === `${group.trade.id}-${chart.slot}`;

            return (
              <div
                key={`${group.date}-${group.trade.id}-${chart.slot}`}
                data-testid={`contact-sheet-tile-${group.trade.id}-${chart.slot}`}
                title={
                  noteText
                    ? `#${group.tradeIndex + 1} ${group.trade.asset} (${formatCurrency(group.trade.outcome, true)}): ${noteText}`
                    : `#${group.tradeIndex + 1} ${group.trade.asset} (${formatCurrency(group.trade.outcome, true)})`
                }
                onClick={() =>
                  handleOpenChartInSelection(group.trade.id, chart.slot)
                }
                className={`rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] overflow-hidden flex flex-col cursor-pointer transition-transform ${
                  isWin
                    ? 'border-l-[6px] border-l-[#2F6B3A]'
                    : 'border-l-[6px] border-l-[#9B2C20]'
                }`}
              >
                {/* Top Strip: Trade number badge, result & tag count */}
                <div className="px-2 py-1 bg-[#FFFBF2] border-b border-[#8B5E3C]/50 flex items-center justify-between gap-1 text-[11.5px] font-extrabold">
                  <span className="px-1.5 py-0.2 rounded bg-[#DCEEF2] border border-[#8B5E3C] text-[#5C3D2E] truncate">
                    #{group.tradeIndex + 1} {group.trade.asset}
                  </span>
                  <span
                    className={
                      isWin ? 'text-[#2F6B3A]' : 'text-[#9B2C20]'
                    }
                  >
                    {formatWholeDollarsSigned(group.trade.outcome)}
                  </span>
                </div>

                {/* 16:9 Chart Image */}
                <div className="relative w-full aspect-video bg-[#FFFBF2] flex items-center justify-center overflow-hidden">
                  <ChartImageSurface
                    chart={chart}
                    variant="thumb"
                    alt={`#${group.tradeIndex + 1} ${chart.slot}`}
                    imgClassName="w-full h-full object-contain bg-[#FFFBF2]"
                  />

                  {group.effectiveTags.length > 0 && (
                    <span className="absolute top-1 left-1 px-1.5 py-0.2 rounded-full bg-[#F8D0CC] border border-[#9B2C20] text-[10.5px] font-extrabold text-[#9B2C20]">
                      {group.effectiveTags.length}{' '}
                      {group.effectiveTags.length === 1 ? 'tag' : 'tags'}
                    </span>
                  )}

                  {noteText && (
                    <button
                      type="button"
                      data-testid={`contact-sheet-note-btn-${group.trade.id}-${chart.slot}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveNotePopupTradeId((prev) =>
                          prev === `${group.trade.id}-${chart.slot}`
                            ? null
                            : `${group.trade.id}-${chart.slot}`
                        );
                      }}
                      title={noteText}
                      className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-[#FFFDF7]/95 border border-[#8B5E3C] text-[10px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <FileText className="w-2.5 h-2.5" />
                      <span>Note</span>
                    </button>
                  )}
                </div>

                {/* Bottom Slot + Label */}
                <div className="px-2 py-1 bg-[#FFFDF7] border-t border-[#8B5E3C]/40 flex items-center justify-between gap-1 text-[11px] font-extrabold text-[#5C3D2E]">
                  <span
                    className={`px-1.5 py-0.2 rounded border border-[#8B5E3C] ${
                      chart.slot === 'entry' ? 'bg-[#DCEEF2]' : 'bg-[#F2D29B]'
                    }`}
                  >
                    {chart.slot === 'entry' ? 'Entry' : 'Result'}
                  </span>
                  <span className="truncate text-right flex-1">
                    {chart.label || `${group.weekdayShort}`}
                  </span>
                </div>

                {isNoteShown && noteText && (
                  <div className="px-2 py-1.5 bg-[#F7E2A0]/80 border-t border-[#8B5E3C] text-[11.5px] font-bold text-[#5C3D2E]">
                    {noteText}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      );
    };

    const filterOptions: Array<{
      id: ChartsByDayFilterId;
      label: string;
      count: number;
    }> = [
      {
        id: 'priority',
        label: 'Rule-broken + losing',
        count: filterCounts.priority,
      },
      { id: 'all', label: 'All trades', count: filterCounts.all },
      { id: 'losing', label: 'Losing', count: filterCounts.losing },
      {
        id: 'rule-broken',
        label: 'Rule-broken',
        count: filterCounts['rule-broken'],
      },
    ];

    return (
      <section
        id="week-sec-charts"
        aria-label="Charts by day"
        data-testid="week-charts-by-day-card"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="week-section-anchor rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
      >
        {/* Header: Title "CHARTS BY DAY" + Total chart count badge + View Toggle ("By trade" / "Contact sheet") */}
        <div className="px-3.5 py-2 bg-[#DCEEF2] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#8B5E3C] m-0">
              CHARTS BY DAY
            </h2>
            <span
              data-testid="week-charts-total-badge"
              className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1"
            >
              <Camera className="w-3.5 h-3.5 text-[#8B5E3C]" />
              <span>
                {analytics.totalChartsInWeek}{' '}
                {analytics.totalChartsInWeek === 1 ? 'chart' : 'charts'}
              </span>
            </span>
          </div>

          {analytics.totalChartsInWeek > 0 && (
            <div
              role="group"
              aria-label="Charts view mode"
              className="inline-flex items-center rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] p-0.5 gap-0.5"
            >
              <button
                type="button"
                data-testid="charts-view-mode-by-trade"
                aria-pressed={viewMode === 'by-trade'}
                onClick={() => handleSelectViewMode('by-trade')}
                className={`px-2.5 py-1 rounded-lg text-[12.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                  viewMode === 'by-trade'
                    ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                    : 'text-[#5C3D2E]'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>By trade</span>
              </button>
              <button
                type="button"
                data-testid="charts-view-mode-contact-sheet"
                aria-pressed={viewMode === 'contact-sheet'}
                onClick={() => handleSelectViewMode('contact-sheet')}
                className={`px-2.5 py-1 rounded-lg text-[12.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                  viewMode === 'contact-sheet'
                    ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                    : 'text-[#5C3D2E]'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>Contact sheet</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-3 space-y-2.5">
          {analytics.totalChartsInWeek === 0 ? (
            <div
              data-testid="week-charts-empty-state"
              className="py-5 text-center text-[15px] font-bold text-[#8B5E3C]"
            >
              No charts attached this week. Add charts to your trades to review
              them here.
            </div>
          ) : (
            <>
              {/* a) DAY STRIP at the top of the card: "All days" tile + 7 tiles Mon to Sun (keyboard Left/Right arrows supported) */}
              <div
                role="tablist"
                aria-label="Select day for chart review"
                data-testid="charts-by-day-strip"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    stepSelectedDay(-1);
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    stepSelectedDay(1);
                  }
                }}
                className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 outline-none"
              >
                {/* "All days" tile at the start */}
                <button
                  type="button"
                  role="tab"
                  data-testid="charts-day-tile-all"
                  aria-selected={selectedDayTab === 'all'}
                  onClick={() =>
                    triggerQuickSwap(() => setSelectedDayTab('all'))
                  }
                  className={`touch-btn px-2 py-1.5 rounded-xl border-2 flex flex-col items-center justify-between gap-1 cursor-pointer transition-colors ${
                    selectedDayTab === 'all'
                      ? 'bg-[#F2D29B] border-[#8B5E3C] ring-1 ring-[#8B5E3C]'
                      : 'bg-[#FFFDF7] border-[#8B5E3C]/65'
                  }`}
                >
                  <span className="font-heading text-[13px] font-bold uppercase text-[#8B5E3C]">
                    All days
                  </span>
                  <span className="px-2 py-0.2 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[11.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-0.5">
                    <Camera className="w-3 h-3 text-[#8B5E3C]" />
                    <span>{analytics.totalChartsInWeek}</span>
                  </span>
                  <span
                    className={`text-[11.5px] font-extrabold ${
                      analytics.summary.netPnl >= 0
                        ? 'text-[#2F6B3A]'
                        : 'text-[#9B2C20]'
                    }`}
                  >
                    {formatWholeDollarsSigned(analytics.summary.netPnl)}
                  </span>
                </button>

                {/* Seven tiles Mon to Sun */}
                {analytics.daysStrip.map((d) => {
                  const hasCharts = d.chartsCount > 0;
                  const isSelected = selectedDayTab === d.dateIso;
                  const isGreen = d.status === 'green';
                  const isYellow = d.status === 'yellow';
                  const isRed = d.status === 'red';

                  return (
                    <button
                      key={d.dateIso}
                      type="button"
                      role="tab"
                      disabled={!hasCharts}
                      data-testid={`charts-day-tile-${d.dateIso}`}
                      aria-selected={isSelected}
                      onClick={() => {
                        if (!hasCharts) return;
                        triggerQuickSwap(() => setSelectedDayTab(d.dateIso));
                      }}
                      className={`touch-btn px-1.5 py-1.5 rounded-xl border-2 flex flex-col items-center justify-between gap-1 transition-colors ${
                        !hasCharts
                          ? 'bg-[#FFFDF7]/50 border-[#8B5E3C]/30 opacity-45 cursor-not-allowed'
                          : isSelected
                            ? 'bg-[#F2D29B] border-[#8B5E3C] ring-1 ring-[#8B5E3C] cursor-pointer'
                            : 'bg-[#FFFDF7] border-[#8B5E3C]/70 cursor-pointer'
                      }`}
                    >
                      <span className="font-heading text-[12.5px] font-bold text-[#5C3D2E] whitespace-nowrap">
                        {d.weekdayShort} {d.dayNum}
                      </span>

                      <div className="flex items-center gap-1">
                        <span
                          className={`w-4 h-4 rounded-full border border-[#8B5E3C] flex items-center justify-center text-[10px] font-extrabold ${
                            isGreen
                              ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                              : isYellow
                                ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                : isRed
                                  ? 'bg-[#F5B8B0] text-[#9B2C20]'
                                  : 'bg-[#FFFBF2] text-[#8B5E3C]'
                          }`}
                        >
                          {isGreen ? '✓' : isYellow ? '~' : isRed ? '✕' : ''}
                        </span>
                        <span className="px-1.5 py-0.2 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[11px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-0.5">
                          <Camera className="w-2.5 h-2.5 text-[#8B5E3C]" />
                          <span>{d.chartsCount}</span>
                        </span>
                      </div>

                      <span
                        className={`text-[11.5px] font-extrabold ${
                          !d.hasTrades
                            ? 'text-[#8B5E3C]'
                            : d.pnl >= 0
                              ? 'text-[#2F6B3A]'
                              : 'text-[#9B2C20]'
                        }`}
                      >
                        {d.hasTrades ? formatWholeDollarsSigned(d.pnl) : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* b) FILTER CHIPS under the strip */}
              <div
                data-testid="charts-by-day-filters"
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  {filterOptions.map((chip) => {
                    const isActive = activeFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        data-testid={`charts-filter-chip-${chip.id}`}
                        aria-pressed={isActive}
                        onClick={() =>
                          triggerQuickSwap(() => setActiveFilter(chip.id))
                        }
                        className={`px-3 py-1 rounded-full border-2 text-[13px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-[#8B5E3C] border-[#8B5E3C] text-[#FFFDF7]'
                            : 'bg-[#FFFDF7] border-[#8B5E3C]/65 text-[#5C3D2E]'
                        }`}
                      >
                        <span>{chip.label}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[11.5px] ${
                            isActive
                              ? 'bg-[#FFFDF7] text-[#5C3D2E]'
                              : 'bg-[#F0DED4] text-[#5C3D2E]'
                          }`}
                        >
                          {chip.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <span className="text-[12px] font-bold text-[#8B5E3C]">
                  Tip: Use Left / Right arrows to switch days
                </span>
              </div>

              {/* c / d / e) SELECTED DAY PANEL or ALL DAYS STICKY GROUPS (120ms opacity swap) */}
              <div
                data-testid="charts-selected-day-panel"
                style={{ opacity: isFadingSwap ? 0.45 : 1 }}
                className="week-quick-fade space-y-2.5"
              >
                {selectedDayTab !== 'all' && selectedDayStripItem ? (
                  <>
                    {/* Selected Day Header Line + Open day button (§2c) */}
                    <div
                      data-testid="charts-selected-day-header"
                      className="px-3 py-2 rounded-xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="text-[14.5px] sm:text-[15px] font-extrabold text-[#5C3D2E]">
                        <span>
                          {selectedDayStripItem.weekdayShort}{' '}
                          {formatShortMonthDay(selectedDayStripItem.dateIso)}:{' '}
                        </span>
                        <span
                          className={
                            selectedDayStripItem.pnl >= 0
                              ? 'text-[#2F6B3A]'
                              : 'text-[#9B2C20]'
                          }
                        >
                          {formatWholeDollarsSigned(selectedDayStripItem.pnl)}
                        </span>
                        <span>
                          , {selectedDayStripItem.tradesCount}{' '}
                          {selectedDayStripItem.tradesCount === 1
                            ? 'trade'
                            : 'trades'}
                          , score {selectedDayStripItem.disciplineScore}
                        </span>
                        {selectedDayStripItem.overTradesCount > 0 && (
                          <span className="text-[#9B2C20]">
                            , Over Trading ×
                            {selectedDayStripItem.overTradesCount}
                          </span>
                        )}
                        {selectedDayStripItem.overTradesCount === 0 &&
                          selectedDayStripItem.topMistakes[0] && (
                            <span className="text-[#9B2C20]">
                              , {selectedDayStripItem.topMistakes[0].tag} ×
                              {selectedDayStripItem.topMistakes[0].count}
                            </span>
                          )}
                      </div>

                      <button
                        type="button"
                        data-testid="charts-selected-day-open-btn"
                        onClick={() =>
                          onSelectDate(selectedDayStripItem.dateIso)
                        }
                        className="px-3 py-1 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <span>Open day</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {filteredGroups.length === 0 ? (
                      <div className="py-5 text-center text-[14.5px] font-bold text-[#8B5E3C] bg-[#FFFDF7] rounded-xl border border-[#8B5E3C]/60">
                        No charts match this filter on{' '}
                        {selectedDayStripItem.weekdayShort}{' '}
                        {formatShortMonthDay(selectedDayStripItem.dateIso)}.
                      </div>
                    ) : viewMode === 'contact-sheet' ? (
                      renderContactSheetGrid(filteredGroups)
                    ) : (
                      <div className="space-y-2">
                        {filteredGroups.map((group) =>
                          renderCompactByTradeRow(group)
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  /* e) "All days" view: grouped under sticky day headers, collapsible (all collapsed except worst day by default) */
                  <div
                    data-testid="charts-all-days-grouped-view"
                    className="space-y-2.5"
                  >
                    {analytics.daysStrip
                      .filter((d) => d.chartsCount > 0)
                      .map((dayItem) => {
                        const dayGroups = filteredGroups.filter(
                          (g) => g.date === dayItem.dateIso
                        );
                        if (dayGroups.length === 0) return null;
                        const dayChartsFilteredCount = dayGroups.reduce(
                          (s, g) => s + g.charts.length,
                          0
                        );
                        const isDayOpen = Boolean(
                          expandedAllDaysMap[dayItem.dateIso]
                        );

                        return (
                          <div
                            key={dayItem.dateIso}
                            data-testid={`charts-all-days-group-${dayItem.dateIso}`}
                            className="rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] overflow-hidden"
                          >
                            {/* Sticky Day Header */}
                            <div
                              role="button"
                              tabIndex={0}
                              data-testid={`charts-all-days-header-${dayItem.dateIso}`}
                              aria-expanded={isDayOpen}
                              onClick={() =>
                                setExpandedAllDaysMap((prev) => ({
                                  ...prev,
                                  [dayItem.dateIso]: !prev[dayItem.dateIso],
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setExpandedAllDaysMap((prev) => ({
                                    ...prev,
                                    [dayItem.dateIso]: !prev[dayItem.dateIso],
                                  }));
                                }
                              }}
                              className="sticky top-0 z-10 px-3 py-2 bg-[#F0DED4] border-b border-[#8B5E3C]/60 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
                            >
                              <div className="flex flex-wrap items-center gap-2 text-[14.5px] font-extrabold text-[#5C3D2E]">
                                <span>
                                  {dayItem.weekdayShort}{' '}
                                  {formatShortMonthDay(dayItem.dateIso)}
                                </span>
                                <span
                                  className={
                                    dayItem.pnl >= 0
                                      ? 'text-[#2F6B3A]'
                                      : 'text-[#9B2C20]'
                                  }
                                >
                                  {formatWholeDollarsSigned(dayItem.pnl)}
                                </span>
                                <span className="px-2 py-0.2 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] inline-flex items-center gap-1">
                                  <Camera className="w-3 h-3 text-[#8B5E3C]" />
                                  <span>
                                    {dayChartsFilteredCount}{' '}
                                    {dayChartsFilteredCount === 1
                                      ? 'chart'
                                      : 'charts'}
                                  </span>
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectDate(dayItem.dateIso);
                                  }}
                                  className="px-2.5 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <span>Open day</span>
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                                {isDayOpen ? (
                                  <ChevronUp className="w-4 h-4 text-[#8B5E3C]" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-[#8B5E3C]" />
                                )}
                              </div>
                            </div>

                            <div
                              data-expanded={isDayOpen ? 'true' : 'false'}
                              className="collapsible-grid-wrapper"
                            >
                              <div className="collapsible-grid-inner">
                                {isDayOpen && (
                                  <div className="p-2.5 space-y-2 bg-[#FFFBF2]">
                                    {viewMode === 'contact-sheet'
                                      ? renderContactSheetGrid(dayGroups)
                                      : dayGroups.map((g) =>
                                          renderCompactByTradeRow(g)
                                        )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    );
  }
);
ChartsByDaySection.displayName = 'ChartsByDaySection';

// ============================================================================
// SUB-COMPONENT: Section 8 — WEEK RESULTS VIEW (Lazy-mounted charts, no draw-in animation)
// ============================================================================
interface WeekResultsViewSectionProps {
  analytics: WeekAnalytics;
  onNavigateToHistory: () => void;
}

const WeekResultsViewSection: React.FC<WeekResultsViewSectionProps> =
  React.memo(({ analytics, onNavigateToHistory }) => {
    const [mountRef, isNearViewport] = useNearViewportMount('300px');
    const [equityMode, setEquityMode] = useState<'trade' | 'day'>('trade');
    const rvr = analytics.rulesVsResults;
    const isSmallSample =
      rvr.clean.tradesCount < 5 || rvr.ruleBroken.tradesCount < 5;

    const groups = [
      {
        stats: rvr.clean,
        softBg: 'bg-[#BFE3C0]/50',
        textColor: 'text-[#2F6B3A]',
      },
      {
        stats: rvr.smallMistake,
        softBg: 'bg-[#F7E2A0]/60',
        textColor: 'text-[#5C3D2E]',
      },
      {
        stats: rvr.ruleBroken,
        softBg: 'bg-[#F5B8B0]/50',
        textColor: 'text-[#9B2C20]',
      },
    ];

    const equityChartPoints = useMemo(() => {
      if (equityMode === 'trade') {
        if (analytics.equityCurveByTrade.length === 0) return [];
        return [
          { label: 'Start', cumulativePnl: 0 },
          ...analytics.equityCurveByTrade.map((pt) => ({
            label: pt.label,
            cumulativePnl: Math.round(pt.cumulativePnl),
          })),
        ];
      }
      if (analytics.equityCurveByDay.length === 0) return [];
      return [
        { label: 'Start', cumulativePnl: 0 },
        ...analytics.equityCurveByDay.map((pt) => ({
          label: pt.day,
          cumulativePnl: Math.round(pt.cumulativePnl),
        })),
      ];
    }, [equityMode, analytics.equityCurveByTrade, analytics.equityCurveByDay]);

    return (
      <section
        id="week-sec-results"
        ref={mountRef}
        aria-label="Week results view"
        data-testid="week-results-view-card"
        className="week-section-anchor week-content-visibility rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
      >
        <div className="px-3.5 py-2 bg-[#BFE3C0] border-b-2 border-[#8B5E3C]">
          <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#2F6B3A] m-0">
            WEEK RESULTS &amp; DISCIPLINE VIEW
          </h2>
        </div>

        <div className="p-3 space-y-3">
          {/* 1. Rules vs Results (this week) */}
          <div
            data-testid="week-rules-vs-results-block"
            className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] m-0">
                RULES vs RESULTS (THIS WEEK)
              </h3>
              {isSmallSample && (
                <button
                  type="button"
                  data-testid="week-rules-open-this-month-link"
                  onClick={onNavigateToHistory}
                  className="px-2.5 py-1 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>View This month on HISTORY</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {groups.map(({ stats, softBg, textColor }) => (
                <div
                  key={stats.group}
                  data-testid={`week-rvr-group-${stats.group}`}
                  className={`p-2.5 rounded-xl border-2 border-[#8B5E3C] ${softBg} space-y-1`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`font-heading text-[15px] font-bold uppercase ${textColor}`}
                    >
                      {stats.label}
                    </span>
                    <span className="px-2 py-0.2 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]">
                      {stats.tradesCount}{' '}
                      {stats.tradesCount === 1 ? 'trade' : 'trades'}
                    </span>
                  </div>

                  <div
                    className={`text-[19px] font-extrabold ${
                      stats.totalPnl > 0
                        ? 'text-[#2F6B3A]'
                        : stats.totalPnl < 0
                          ? 'text-[#9B2C20]'
                          : 'text-[#5C3D2E]'
                    }`}
                  >
                    {formatCurrency(stats.totalPnl, true)}
                  </div>

                  <div className="flex items-center justify-between text-[12.5px] font-bold text-[#5C3D2E] pt-1 border-t border-[#8B5E3C]/35">
                    <span>Win rate: {stats.winRate.toFixed(0)}%</span>
                    <span>Total R: {formatRMultiple(stats.totalR)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div
              data-testid="week-rvr-summary-sentence"
              className="px-3 py-2 rounded-xl bg-[#F0DED4]/75 border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E]"
            >
              {rvr.summarySentence}
            </div>
          </div>

          {/* 2. Equity curve this week + Discipline score by day */}
          <div className="week-charts-2col-grid">
            <div
              data-testid="week-equity-curve-card"
              className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] m-0">
                  EQUITY CURVE THIS WEEK
                </h3>
                <div className="inline-flex rounded-lg bg-[#FFFBF2] border border-[#8B5E3C] p-0.5">
                  <button
                    type="button"
                    data-testid="week-equity-mode-trade"
                    onClick={() => setEquityMode('trade')}
                    className={`px-2 py-0.5 rounded-md text-[12px] font-extrabold cursor-pointer ${
                      equityMode === 'trade'
                        ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                        : 'text-[#5C3D2E]'
                    }`}
                  >
                    By trade
                  </button>
                  <button
                    type="button"
                    data-testid="week-equity-mode-day"
                    onClick={() => setEquityMode('day')}
                    className={`px-2 py-0.5 rounded-md text-[12px] font-extrabold cursor-pointer ${
                      equityMode === 'day'
                        ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                        : 'text-[#5C3D2E]'
                    }`}
                  >
                    By day
                  </button>
                </div>
              </div>

              {equityChartPoints.length === 0 ? (
                <div className="h-[220px] flex items-center justify-center text-[15px] font-bold text-[#8B5E3C]">
                  No trades logged this week.
                </div>
              ) : !isNearViewport ? (
                <div className="w-full h-[220px] animate-pulse bg-[#FFFBF2] rounded-xl" />
              ) : (
                <div className="w-full h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={equityChartPoints}
                      margin={{ top: 12, right: 18, left: 10, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="rgba(139, 94, 60, 0.22)"
                      />
                      <XAxis
                        dataKey="label"
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 13.5,
                          fontWeight: 700,
                        }}
                      />
                      <YAxis
                        tickFormatter={(v: number) =>
                          formatWholeDollarsSigned(v)
                        }
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 13,
                          fontWeight: 700,
                        }}
                        width={68}
                      />
                      <ReferenceLine
                        y={0}
                        stroke="#8B5E3C"
                        strokeDasharray="3 3"
                        strokeWidth={1.5}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          borderColor: '#8B5E3C',
                          borderWidth: '2px',
                          borderRadius: '12px',
                          fontSize: '15px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                        formatter={(val: number) => [
                          formatWholeDollarsSigned(val),
                          'Cumulative P&L',
                        ]}
                      />
                      <Line
                        type="monotone"
                        dataKey="cumulativePnl"
                        stroke="#2F6B3A"
                        strokeWidth={3}
                        dot={{
                          r: 4.5,
                          fill: '#BFE3C0',
                          stroke: '#8B5E3C',
                          strokeWidth: 2,
                        }}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Discipline score by day */}
            <div
              data-testid="week-discipline-by-day-card"
              className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col gap-2"
            >
              <h3 className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] m-0">
                DISCIPLINE SCORE BY DAY
              </h3>

              {analytics.disciplineScoreByDay.length === 0 ? (
                <div className="h-[220px] flex items-center justify-center text-[15px] font-bold text-[#8B5E3C]">
                  No active trading days this week.
                </div>
              ) : !isNearViewport ? (
                <div className="w-full h-[220px] animate-pulse bg-[#FFFBF2] rounded-xl" />
              ) : (
                <div className="w-full h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={analytics.disciplineScoreByDay}
                      margin={{ top: 20, right: 16, left: 4, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="rgba(139, 94, 60, 0.22)"
                      />
                      <XAxis
                        dataKey="day"
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 14,
                          fontWeight: 700,
                        }}
                      />
                      <YAxis
                        domain={[0, 100]}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 13.5,
                          fontWeight: 700,
                        }}
                        width={40}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          borderColor: '#8B5E3C',
                          borderWidth: '2px',
                          borderRadius: '12px',
                          fontSize: '15px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                        formatter={(val: number) => [`${val} / 100`, 'Score']}
                      />
                      <Bar
                        dataKey="score"
                        name="Discipline Score"
                        stroke="#8B5E3C"
                        strokeWidth={2}
                        barSize={36}
                        minPointSize={6}
                        radius={[8, 8, 0, 0]}
                        isAnimationActive={false}
                      >
                        {analytics.disciplineScoreByDay.map((entry) => (
                          <Cell
                            key={entry.date}
                            fill={
                              entry.status === 'green'
                                ? '#BFE3C0'
                                : entry.status === 'yellow'
                                  ? '#F7E2A0'
                                  : '#F5B8B0'
                            }
                          />
                        ))}
                        <LabelList
                          dataKey="score"
                          position="top"
                          style={{
                            fill: '#5C3D2E',
                            fontSize: 13.5,
                            fontWeight: 800,
                          }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* 3. Compact "Worst losing sequence" line */}
          <div
            data-testid="week-worst-losing-sequence"
            className="px-3.5 py-2 rounded-xl bg-[#F8D0CC]/65 border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 text-[14.5px] font-extrabold text-[#5C3D2E]"
          >
            <span>
              <strong className="text-[#9B2C20]">Worst losing sequence:</strong>{' '}
              {analytics.worstLosingSequence.summaryLine}
            </span>
          </div>
        </div>
      </section>
    );
  });
WeekResultsViewSection.displayName = 'WeekResultsViewSection';

// ============================================================================
// SUB-COMPONENT: Section 9 — FEELINGS THIS WEEK
// ============================================================================
interface WeekFeelingsSectionProps {
  analytics: WeekAnalytics;
}

const WeekFeelingsSection: React.FC<WeekFeelingsSectionProps> = React.memo(
  ({ analytics }) => {
    return (
      <section
        id="week-sec-feelings"
        aria-label="Feelings this week"
        data-testid="week-feelings-card"
        className="week-section-anchor week-content-visibility rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
      >
        <div className="px-3.5 py-2 bg-[#E2DCEB] border-b-2 border-[#8B5E3C]">
          <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#8B5E3C] m-0">
            FEELINGS THIS WEEK
          </h2>
        </div>

        <div className="p-3">
          {analytics.feelings.length === 0 ? (
            <div className="py-3 text-center text-[15px] font-bold text-[#8B5E3C]">
              No feelings selected on TODAY for this week yet.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {analytics.feelings.map((f) => (
                <div
                  key={f.emotion}
                  data-testid={`week-feeling-chip-${f.emotion}`}
                  className="px-3 py-2 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-wrap items-center gap-2 text-[14.5px] font-bold text-[#5C3D2E]"
                >
                  <span className="px-2.5 py-0.5 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] font-extrabold">
                    {f.emotion}: {f.daysCount}{' '}
                    {f.daysCount === 1 ? 'day' : 'days'}
                  </span>
                  <span>
                    avg{' '}
                    <strong
                      className={
                        f.avgPnl >= 0 ? 'text-[#2F6B3A]' : 'text-[#9B2C20]'
                      }
                    >
                      {formatWholeDollarsSigned(f.avgPnl)}
                    </strong>
                    , score <strong>{f.avgScore}</strong>
                  </span>
                  {!f.hasEnoughData && (
                    <span className="text-[12.5px] font-bold text-[#8B5E3C] italic">
                      (not enough data)
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    );
  }
);
WeekFeelingsSection.displayName = 'WeekFeelingsSection';

// ============================================================================
// SUB-COMPONENT: Section 4 & 10 — LEARN FROM THIS WEEK (Auto Insights + Day-Grouped Lessons & Mistake Notes)
// ============================================================================
interface LearnFromThisWeekSectionProps {
  analytics: WeekAnalytics;
  onSelectDate: (dateIso: string) => void;
}

const LearnFromThisWeekSection: React.FC<LearnFromThisWeekSectionProps> =
  React.memo(({ analytics, onSelectDate }) => {
    // §4: Group lessons & mistake notes by day (newest day first), open the 2 newest days by default, rest collapsed
    const dayGroups = useMemo(() => {
      const groupedMap = new Map<
        string,
        {
          dateIso: string;
          weekdayShort: string;
          status: DayDisciplineStatus;
          items: WeekLessonNoteItem[];
        }
      >();

      for (const item of analytics.lessonsAndNotes) {
        let group = groupedMap.get(item.date);
        if (!group) {
          const stripMatch = analytics.daysStrip.find(
            (d) => d.dateIso === item.date
          );
          group = {
            dateIso: item.date,
            weekdayShort: item.weekdayShort,
            status: stripMatch?.status || 'empty',
            items: [],
          };
          groupedMap.set(item.date, group);
        }
        group.items.push(item);
      }

      return Array.from(groupedMap.values());
    }, [analytics.lessonsAndNotes, analytics.daysStrip]);

    const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>(
      () => {
        const init: Record<string, boolean> = {};
        dayGroups.slice(0, 2).forEach((g) => {
          init[g.dateIso] = true;
        });
        return init;
      }
    );

    // Reset to 2 newest days open whenever week or dayGroups change
    useEffect(() => {
      const next: Record<string, boolean> = {};
      dayGroups.slice(0, 2).forEach((g) => {
        next[g.dateIso] = true;
      });
      setExpandedDays(next);
    }, [analytics.weekStartIso, dayGroups]);

    const areAllDaysExpanded =
      dayGroups.length > 0 &&
      dayGroups.every((g) => Boolean(expandedDays[g.dateIso]));

    const handleToggleExpandCollapseAll = () => {
      if (areAllDaysExpanded) {
        setExpandedDays({});
      } else {
        const allOpen: Record<string, boolean> = {};
        for (const g of dayGroups) {
          allOpen[g.dateIso] = true;
        }
        setExpandedDays(allOpen);
      }
    };

    const renderInsightIcon = (
      icon: WeekAnalytics['autoInsights'][number]['icon']
    ) => {
      switch (icon) {
        case 'repeat':
          return <Repeat className="w-4 h-4 text-[#9B2C20] shrink-0" />;
        case 'revenge':
          return <Flame className="w-4 h-4 text-[#9B2C20] shrink-0" />;
        case 'overtrade':
          return <AlertTriangle className="w-4 h-4 text-[#9B2C20] shrink-0" />;
        case 'best':
          return <Trophy className="w-4 h-4 text-[#2F6B3A] shrink-0" />;
        case 'rules':
          return <Scale className="w-4 h-4 text-[#8B5E3C] shrink-0" />;
        case 'checklist':
          return <ListChecks className="w-4 h-4 text-[#8B5E3C] shrink-0" />;
      }
    };

    return (
      <section
        id="week-sec-learn"
        aria-label="Learn from this week"
        data-testid="week-learn-card"
        className="week-section-anchor week-content-visibility rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
      >
        <div className="px-3.5 py-2 bg-[#E8E0A9] border-b-2 border-[#8B5E3C]">
          <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#8B5E3C] m-0">
            LEARN FROM THIS WEEK
          </h2>
        </div>

        <div className="p-3 space-y-3">
          {/* 1. AUTO INSIGHTS */}
          <div
            data-testid="week-auto-insights-block"
            className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-2"
          >
            <h3 className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] m-0">
              AUTO INSIGHTS
            </h3>

            {analytics.autoInsights.length === 0 ? (
              <p className="text-[14.5px] font-bold text-[#8B5E3C] m-0">
                Insights will appear once trades are logged for this week.
              </p>
            ) : (
              <ul
                data-testid="week-auto-insights-list"
                className="space-y-1.5 m-0 p-0 list-none"
              >
                {analytics.autoInsights.map((bullet) => (
                  <li
                    key={bullet.id}
                    data-testid={`week-insight-${bullet.id}`}
                    className="px-3 py-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/75 flex items-center gap-2 text-[14.5px] font-bold text-[#5C3D2E]"
                  >
                    {renderInsightIcon(bullet.icon)}
                    <span>{bullet.text}</span>
                  </li>
                ))}
              </ul>
            )}

            <p
              data-testid="week-insights-sample-caption"
              className="text-[13px] font-extrabold text-[#8B5E3C] m-0 pt-0.5"
            >
              Based on {analytics.summary.tradesCount}{' '}
              {analytics.summary.tradesCount === 1 ? 'trade' : 'trades'} this
              week.
              {analytics.summary.tradesCount < 10
                ? ' Small sample: treat it as a hint.'
                : ''}
            </p>
          </div>

          {/* 2. LESSONS & MISTAKE NOTES THIS WEEK — GROUPED BY DAY (§4) */}
          <div
            data-testid="week-lessons-written-block"
            className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] m-0">
                  LESSONS &amp; MISTAKE NOTES THIS WEEK
                </h3>
                <span className="px-2 py-0.2 rounded-full bg-[#E8E0A9] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]">
                  {analytics.lessonsAndNotes.length}{' '}
                  {analytics.lessonsAndNotes.length === 1 ? 'note' : 'notes'}
                </span>
              </div>

              {dayGroups.length > 0 && (
                <button
                  type="button"
                  data-testid="week-lessons-expand-collapse-all-btn"
                  onClick={handleToggleExpandCollapseAll}
                  className="touch-btn px-3 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
                >
                  {areAllDaysExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              )}
            </div>

            {dayGroups.length === 0 ? (
              <p className="text-[14.5px] font-bold text-[#8B5E3C] m-0">
                No lessons or mistake trade notes written this week.
              </p>
            ) : (
              <div className="space-y-2">
                {dayGroups.map((group) => {
                  const isOpen = Boolean(expandedDays[group.dateIso]);

                  return (
                    <div
                      key={group.dateIso}
                      data-testid={`week-lessons-day-group-${group.dateIso}`}
                      className="rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] overflow-hidden"
                    >
                      {/* Collapsible Day Header */}
                      <div
                        role="button"
                        tabIndex={0}
                        data-testid={`week-lessons-day-header-${group.dateIso}`}
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedDays((prev) => ({
                            ...prev,
                            [group.dateIso]: !prev[group.dateIso],
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setExpandedDays((prev) => ({
                              ...prev,
                              [group.dateIso]: !prev[group.dateIso],
                            }));
                          }
                        }}
                        className="px-3 py-2 bg-[#F0DED4]/85 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-heading text-[15px] font-bold text-[#5C3D2E]">
                            {formatReadableDate(group.dateIso)}
                          </span>
                          <span className="px-2 py-0.2 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]">
                            {group.items.length}{' '}
                            {group.items.length === 1 ? 'item' : 'items'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectDate(group.dateIso);
                            }}
                            className="px-2.5 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Open day</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4 text-[#8B5E3C]" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#8B5E3C]" />
                          )}
                        </div>
                      </div>

                      <div
                        data-expanded={isOpen ? 'true' : 'false'}
                        className="collapsible-grid-wrapper"
                      >
                        <div className="collapsible-grid-inner">
                          {isOpen && (
                            <div className="p-2.5 space-y-1.5 border-t border-[#8B5E3C]/50">
                              {group.items.map((item) => (
                                <div
                                  key={item.id}
                                  data-testid={`week-lesson-item-${item.id}`}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C]/65 space-y-1"
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`px-2 py-0.2 rounded-full border border-[#8B5E3C] text-[11.5px] font-extrabold ${
                                        item.kind === 'daily-lesson'
                                          ? 'bg-[#E8E0A9] text-[#5C3D2E]'
                                          : item.kind === 'review-note'
                                            ? 'bg-[#DCEEF2] text-[#5C3D2E]'
                                            : 'bg-[#F8D0CC] text-[#9B2C20]'
                                      }`}
                                    >
                                      {item.kind === 'daily-lesson'
                                        ? 'Lesson for tomorrow'
                                        : item.kind === 'review-note'
                                          ? `Chart review (#${item.tradeNumber} ${item.asset})`
                                          : `Trade note (#${item.tradeNumber} ${item.asset})`}
                                    </span>
                                    {item.tags?.map((t) => (
                                      <span
                                        key={t}
                                        className={`px-1.5 py-0.2 rounded border border-[#8B5E3C] text-[11px] font-extrabold ${
                                          isMinorMistake(t)
                                            ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                            : 'bg-[#F5B8B0] text-[#9B2C20]'
                                        }`}
                                      >
                                        {t}
                                      </span>
                                    ))}
                                  </div>
                                  <p className="text-[14px] font-bold text-[#5C3D2E] m-0">
                                    {item.text}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  });
LearnFromThisWeekSection.displayName = 'LearnFromThisWeekSection';

// ============================================================================
// SUB-COMPONENT: Section 11 — MY WEEKLY REFLECTION (saved with 600ms debounce)
// ============================================================================
interface WeeklyReflectionSectionProps {
  weekStartIso: string;
  quickPickRules: string[];
  savedEntry?: WeeklyReflectionEntry;
  onSaveReflection: (
    weekStartIso: string,
    patch: Partial<Omit<WeeklyReflectionEntry, 'updatedAt'>>
  ) => void;
  onCopyWeekSummary: (currentDraft: {
    wentWell: string;
    lesson: string;
    nextRule: string;
  }) => void;
}

const WeeklyReflectionSection: React.FC<WeeklyReflectionSectionProps> =
  React.memo(
    ({
      weekStartIso,
      quickPickRules,
      savedEntry,
      onSaveReflection,
      onCopyWeekSummary,
    }) => {
      const [wentWell, setWentWell] = useState(savedEntry?.wentWell || '');
      const [lesson, setLesson] = useState(savedEntry?.lesson || '');
      const [nextRule, setNextRule] = useState(savedEntry?.nextRule || '');
      const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');

      const debounceRef = useRef<number | null>(null);
      const pendingRef = useRef<{
        weekStartIso: string;
        patch: { wentWell: string; lesson: string; nextRule: string };
      } | null>(null);

      const flushPending = useCallback(() => {
        if (debounceRef.current !== null) {
          window.clearTimeout(debounceRef.current);
          debounceRef.current = null;
        }
        if (pendingRef.current) {
          const { weekStartIso: targetWeek, patch } = pendingRef.current;
          pendingRef.current = null;
          onSaveReflection(targetWeek, patch);
          setSaveStatus('saved');
        }
      }, [onSaveReflection]);

      useEffect(() => {
        flushPending();
        setWentWell(savedEntry?.wentWell || '');
        setLesson(savedEntry?.lesson || '');
        setNextRule(savedEntry?.nextRule || '');
        setSaveStatus('saved');
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [weekStartIso]);

      useEffect(() => {
        return () => {
          flushPending();
        };
      }, [flushPending]);

      const scheduleAutoSave = (nextPatch: {
        wentWell: string;
        lesson: string;
        nextRule: string;
      }) => {
        setSaveStatus('saving');
        pendingRef.current = {
          weekStartIso,
          patch: nextPatch,
        };
        if (debounceRef.current !== null) {
          window.clearTimeout(debounceRef.current);
        }
        debounceRef.current = window.setTimeout(() => {
          flushPending();
        }, 600);
      };

      const handleWentWellChange = (val: string) => {
        setWentWell(val);
        scheduleAutoSave({ wentWell: val, lesson, nextRule });
      };

      const handleLessonChange = (val: string) => {
        setLesson(val);
        scheduleAutoSave({ wentWell, lesson: val, nextRule });
      };

      const handleNextRuleChange = (val: string) => {
        const clamped = val.slice(0, 140);
        setNextRule(clamped);
        scheduleAutoSave({ wentWell, lesson, nextRule: clamped });
      };

      return (
        <section
          id="week-sec-reflection"
          aria-label="My weekly reflection"
          data-testid="week-reflection-card"
          className="week-section-anchor week-content-visibility rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
        >
          <div className="px-3.5 py-2 bg-[#F2D29B] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#8B5E3C] m-0">
                MY WEEKLY REFLECTION
              </h2>
              <span
                data-testid="week-reflection-save-status"
                className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[12px] font-extrabold ${
                  saveStatus === 'saved'
                    ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                    : 'bg-[#F7E2A0] text-[#5C3D2E]'
                }`}
              >
                {saveStatus === 'saved' ? 'Saved ✓' : 'Saving...'}
              </span>
            </div>

            <button
              type="button"
              data-testid="copy-week-summary-btn"
              onClick={() => {
                flushPending();
                onCopyWeekSummary({ wentWell, lesson, nextRule });
              }}
              className="touch-btn px-3 py-1 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-4 h-4 text-[#8B5E3C]" />
              <span>Copy week summary</span>
            </button>
          </div>

          <div className="p-3 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="week-reflection-went-well"
                  className="font-heading text-[15px] font-bold uppercase text-[#2F6B3A] block"
                >
                  What went well this week
                </label>
                <textarea
                  id="week-reflection-went-well"
                  data-testid="week-reflection-went-well"
                  rows={3}
                  value={wentWell}
                  onChange={(e) => handleWentWellChange(e.target.value)}
                  placeholder="Clean entries, respected sessions, stayed patient..."
                  className="w-full p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="week-reflection-lesson"
                  className="font-heading text-[15px] font-bold uppercase text-[#8B5E3C] block"
                >
                  Biggest lesson
                </label>
                <textarea
                  id="week-reflection-lesson"
                  data-testid="week-reflection-lesson"
                  rows={3}
                  value={lesson}
                  onChange={(e) => handleLessonChange(e.target.value)}
                  placeholder="What pattern or habit stood out most this week?"
                  className="w-full p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#DCEEF2]/65 border-2 border-[#8B5E3C] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="week-reflection-next-rule"
                  className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C]"
                >
                  ONE rule for next week (shown on TODAY next week)
                </label>
                <span
                  data-testid="week-reflection-char-counter"
                  className="text-[13px] font-extrabold text-[#5C3D2E]"
                >
                  {nextRule.length} / 140
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12.5px] font-extrabold text-[#8B5E3C]">
                  Quick-pick:
                </span>
                {quickPickRules.map((chipText, idx) => (
                  <button
                    key={chipText}
                    type="button"
                    data-testid={`week-quick-pick-rule-${idx}`}
                    onClick={() => handleNextRuleChange(chipText)}
                    className="px-2.5 py-1 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-bold text-[#5C3D2E] cursor-pointer"
                  >
                    + {chipText}
                  </button>
                ))}
              </div>

              <input
                id="week-reflection-next-rule"
                type="text"
                maxLength={140}
                data-testid="week-reflection-next-rule"
                value={nextRule}
                onChange={(e) => handleNextRuleChange(e.target.value)}
                placeholder="Write one clear rule to focus on next week..."
                className="touch-input w-full px-3 py-2 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none"
              />
            </div>
          </div>
        </section>
      );
    }
  );
WeeklyReflectionSection.displayName = 'WeeklyReflectionSection';

// ============================================================================
// MAIN PAGE: WeeklyReview
// ============================================================================
const MINI_NAV_SECTIONS = [
  { id: 'week-sec-mistakes', label: 'Mistakes' },
  { id: 'week-sec-charts', label: 'Charts' },
  { id: 'week-sec-results', label: 'Results' },
  { id: 'week-sec-feelings', label: 'Feelings' },
  { id: 'week-sec-learn', label: 'Learn' },
  { id: 'week-sec-reflection', label: 'Reflection' },
] as const;

export const WeeklyReview: React.FC<WeeklyReviewProps> = React.memo(
  ({
    daysMap,
    settings,
    onSelectDayToEdit,
    onNavigateToHistory,
    onUpdateTradeForDate,
    onUpdateWeeklyReview,
    onEnsureDateRangeLoaded,
    onNotify,
  }) => {
    const todayIso = getTodayDateISO();
    const currentWeekMondayIso = getWeekStartMondayISO(todayIso);

    const [weekStartIso, setWeekStartIso] = useState<string>(() =>
      getInitialWeekStartMonday()
    );
    const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
    const [isSwitchingWeek, setIsSwitchingWeek] = useState(false);
    const [activeMiniNavId, setActiveMiniNavId] =
      useState<string>('week-sec-mistakes');

    const leftColumnRef = useRef<HTMLDivElement>(null);
    const rightColumnRef = useRef<HTMLDivElement>(null);

    // Chart viewer modal state for multi-day week chart sets + day-jump callbacks
    const [viewerState, setViewerState] = useState<{
      open: boolean;
      items: DayChartViewerItem[];
      initialTradeId?: string | null;
      initialSlot?: 'entry' | 'result' | null;
      dayJumpContext?: {
        selectableDayIsos: string[];
        activeDayIso: string;
        onSelectViewerDay: (nextDayIso: string) => void;
      } | null;
    }>({
      open: false,
      items: [],
      initialTradeId: null,
      initialSlot: null,
      dayJumpContext: null,
    });

    // Save current scroll positions before navigating or opening viewer (§6)
    const saveCurrentScrollPositions = useCallback(() => {
      savedScrollPositions[weekStartIso] = {
        leftTop: leftColumnRef.current?.scrollTop || 0,
        rightTop: rightColumnRef.current?.scrollTop || 0,
      };
    }, [weekStartIso]);

    // Restore scroll positions on mount or week return (§6)
    useEffect(() => {
      const saved = savedScrollPositions[weekStartIso];
      if (!saved) return;
      if (leftColumnRef.current) {
        leftColumnRef.current.scrollTop = saved.leftTop;
      }
      if (rightColumnRef.current) {
        rightColumnRef.current.scrollTop = saved.rightTop;
      }
    }, [weekStartIso]);

    const handleSelectDayWithScrollSave = useCallback(
      (dateIso: string) => {
        saveCurrentScrollPositions();
        onSelectDayToEdit(dateIso);
      },
      [saveCurrentScrollPositions, onSelectDayToEdit]
    );

    // Switching weeks keeps old content with reduced opacity until new data arrives (no full skeleton flash — §6)
    const handleSelectWeek = useCallback((anyDateInWeekIso: string) => {
      const normalizedMonday = getWeekStartMondayISO(anyDateInWeekIso);
      setIsSwitchingWeek(true);
      setWeekStartIso(normalizedMonday);
      try {
        window.localStorage.setItem(
          LAST_VIEWED_WEEK_STORAGE_KEY,
          normalizedMonday
        );
      } catch {
        // Ignore storage error
      }
      window.setTimeout(() => {
        setIsSwitchingWeek(false);
      }, 130);
    }, []);

    // Ensure selected week + previous week + next week are prefetched in the background (§6 & §12)
    useEffect(() => {
      const prevWeekMon = shiftDateISO(weekStartIso, -7);
      const nextWeekSun = shiftDateISO(weekStartIso, 13);
      void onEnsureDateRangeLoaded?.(prevWeekMon, nextWeekSun);
    }, [weekStartIso, onEnsureDateRangeLoaded]);

    // Request signed URLs in ONE batch per week and cache them (§6)
    useEffect(() => {
      const weekDates = getWeekDatesFromMonday(weekStartIso);
      void prefetchWeekSignedUrls(weekDates, daysMap);
    }, [weekStartIso, daysMap]);

    // Track active section in right panel via IntersectionObserver for the sticky mini-nav (§5)
    useEffect(() => {
      const rootEl = rightColumnRef.current;
      if (!rootEl || typeof IntersectionObserver === 'undefined') return;

      const targets = MINI_NAV_SECTIONS.map((s) =>
        document.getElementById(s.id)
      ).filter((el): el is HTMLElement => el !== null);
      if (targets.length === 0) return;

      const observer = new IntersectionObserver(
        (entries) => {
          const visible = entries
            .filter((e) => e.isIntersecting)
            .sort(
              (a, b) =>
                a.boundingClientRect.top - b.boundingClientRect.top
            );
          if (visible.length > 0 && visible[0].target.id) {
            setActiveMiniNavId(visible[0].target.id);
          }
        },
        {
          root: rootEl.scrollHeight > rootEl.clientHeight ? rootEl : null,
          rootMargin: '-60px 0px -55% 0px',
          threshold: [0, 0.15, 0.5],
        }
      );

      targets.forEach((t) => observer.observe(t));
      return () => observer.disconnect();
    }, [weekStartIso]);

    const handleJumpToSection = (sectionId: string) => {
      setActiveMiniNavId(sectionId);
      const targetEl = document.getElementById(sectionId);
      if (!targetEl) return;
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    // Memoize week analytics keyed by weekStartIso, daysMap, settings (§6 & §12)
    const analytics = useMemo(
      () => computeWeekAnalytics(weekStartIso, daysMap, settings, todayIso),
      [weekStartIso, daysMap, settings, todayIso]
    );

    const latestWeekWithTradesIso = useMemo(
      () => getLatestWeekWithTradesISO(daysMap),
      [daysMap]
    );

    const handleOpenViewerWithItems = useCallback(
      (
        items: DayChartViewerItem[],
        initialTradeId?: string,
        initialSlot?: 'entry' | 'result',
        dayJumpContext?: {
          selectableDayIsos: string[];
          activeDayIso: string;
          onSelectViewerDay: (nextDayIso: string) => void;
        }
      ) => {
        saveCurrentScrollPositions();
        setViewerState({
          open: true,
          items,
          initialTradeId: initialTradeId || null,
          initialSlot: initialSlot || null,
          dayJumpContext: dayJumpContext || null,
        });
      },
      [saveCurrentScrollPositions]
    );

    const handleCopyWeekSummary = useCallback(
      (draftReflection: {
        wentWell: string;
        lesson: string;
        nextRule: string;
      }) => {
        const rangeStr = formatWeekRangeLabel(analytics.weekStartIso);
        const s = analytics.summary;
        const topMistakesStr =
          analytics.mistakeRows.length === 0
            ? 'None'
            : analytics.mistakeRows
                .slice(0, 4)
                .map(
                  (m) =>
                    `${m.tag} (${m.tradesCount}x, ${formatWholeDollarsSigned(m.totalPnl)})`
                )
                .join(', ');

        const lines = [
          `WEEKLY REVIEW: ${rangeStr}`,
          `Net P&L: ${formatCurrency(s.netPnl, true)} (${formatRMultiple(s.totalR)})`,
          `Trades: ${s.tradesCount} (limit ${s.dailyMaxLimit}/day) | Win rate: ${s.winRate.toFixed(0)}% (${s.wins}W/${s.losses}L)`,
          `Avg Discipline Score: ${s.activeDaysCount > 0 ? `${s.avgDisciplineScore}/100` : 'N/A'} | Days: ${s.cleanDaysCount} clean / ${s.ruleBrokenDaysCount} broken`,
          `Over-trades: ${s.overTradesCount} | Rule breaks: ${s.ruleBreaksViolationsCount} | Small mistakes: ${s.smallMistakesCount}`,
          `Top mistakes: ${topMistakesStr}`,
          `What went well: ${draftReflection.wentWell.trim() || '—'}`,
          `Biggest lesson: ${draftReflection.lesson.trim() || '—'}`,
          `ONE rule for next week: ${draftReflection.nextRule.trim() || '—'}`,
        ];

        const text = lines.join('\n');
        try {
          void navigator.clipboard.writeText(text);
        } catch {
          // Ignore clipboard errors in headless mode
        }
        onNotify('Week summary copied', 'success');
      },
      [analytics, onNotify]
    );

    const savedReflection = settings.weeklyReviews?.[analytics.weekStartIso];
    const fallbackViewerDay =
      viewerState.items[0]?.day ||
      daysMap[analytics.weekStartIso] ||
      createEmptyDay(analytics.weekStartIso);

    const viewerDayJumpProps = useMemo(() => {
      const ctx = viewerState.dayJumpContext;
      if (!ctx || ctx.selectableDayIsos.length <= 1) {
        return {
          onJumpDay: undefined,
          canJumpPrevDay: false,
          canJumpNextDay: false,
        };
      }
      return {
        canJumpPrevDay: true,
        canJumpNextDay: true,
        onJumpDay: (dir: 'prev' | 'next') => {
          const idx = ctx.selectableDayIsos.indexOf(ctx.activeDayIso);
          const nextIdx =
            dir === 'prev'
              ? (idx - 1 + ctx.selectableDayIsos.length) %
                ctx.selectableDayIsos.length
              : (idx + 1) % ctx.selectableDayIsos.length;
          ctx.onSelectViewerDay(ctx.selectableDayIsos[nextIdx]);
        },
      };
    }, [viewerState.dayJumpContext]);

    return (
      <>
        <div
          data-testid="weekly-review-page"
          style={{ opacity: isSwitchingWeek ? 0.65 : 1 }}
          className="week-review-grid week-quick-fade h-full min-h-0"
        >
          {/* LEFT COLUMN (~32% on desktop >= 1300px): Week Selector + 8 Summary Cards + 7-Day Strip */}
          <div
            ref={leftColumnRef}
            data-testid="week-left-column"
            onScroll={saveCurrentScrollPositions}
            className="week-left-column paper-sheet p-3 sm:p-3.5 flex flex-col gap-2.5 min-h-0 h-full panel-scroll"
          >
            {/* §2 & §5: WEEK SELECTOR CARD — Title is the Week Range + Status Badge (no duplicate "WEEKLY REVIEW" heading) */}
            <div
              data-testid="week-selector-card"
              className="p-3 rounded-xl bg-[#BFE3C0]/65 border-2 border-[#8B5E3C] space-y-2 shrink-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="week-range-picker-trigger"
                  onClick={() => setIsDatePickerOpen((prev) => !prev)}
                  title="Click to pick any date and jump to its week"
                  className="touch-btn px-2.5 py-1 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] font-heading text-[16px] sm:text-[17.5px] font-bold text-[#2F6B3A] inline-flex items-center gap-1.5 cursor-pointer text-left"
                >
                  <CalendarRange className="w-4 h-4 text-[#2F6B3A] shrink-0 stroke-[2.5]" />
                  <span>{formatWeekRangeLabel(analytics.weekStartIso)}</span>
                </button>

                {/* Status Badge: "In progress" / "Current week (in progress)" or "Complete" */}
                <span
                  data-testid="week-status-badge"
                  className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[12px] font-extrabold shrink-0 ${
                    analytics.isCurrentWeek
                      ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                      : analytics.isFutureWeek
                        ? 'bg-[#DCEEF2] text-[#5C3D2E]'
                        : 'bg-[#FFFDF7] text-[#2F6B3A]'
                  }`}
                >
                  {analytics.isCurrentWeek
                    ? 'Current week (in progress)'
                    : analytics.isFutureWeek
                      ? 'Future week'
                      : 'Complete'}
                </span>
              </div>

              {isDatePickerOpen && (
                <div className="flex items-center gap-2 pt-0.5">
                  <input
                    type="date"
                    data-testid="week-date-picker-input"
                    value={analytics.weekStartIso}
                    onChange={(e) => {
                      if (e.target.value) {
                        handleSelectWeek(e.target.value);
                        setIsDatePickerOpen(false);
                      }
                    }}
                    aria-label="Pick date to jump to week"
                    className="touch-input h-[40px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] outline-none flex-1 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => setIsDatePickerOpen(false)}
                    className="touch-btn h-[40px] px-3 rounded-xl bg-[#F0DED4] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              )}

              {/* Navigation Controls: Prev week, Next week, This week, Last week with trades */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="week-prev-btn"
                  onClick={() =>
                    handleSelectWeek(shiftDateISO(analytics.weekStartIso, -7))
                  }
                  aria-label="Previous week"
                  className="touch-btn h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Prev week</span>
                </button>

                <button
                  type="button"
                  data-testid="week-next-btn"
                  onClick={() =>
                    handleSelectWeek(shiftDateISO(analytics.weekStartIso, 7))
                  }
                  aria-label="Next week"
                  className="touch-btn h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Next week</span>
                  <ChevronRight className="w-4 h-4" />
                </button>

                {!analytics.isCurrentWeek && (
                  <button
                    type="button"
                    data-testid="week-this-week-btn"
                    onClick={() => handleSelectWeek(currentWeekMondayIso)}
                    className="touch-btn h-[38px] px-3 rounded-xl bg-[#F2D29B] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                  >
                    This week
                  </button>
                )}

                {!analytics.hasAnyTrades &&
                  latestWeekWithTradesIso &&
                  latestWeekWithTradesIso !== analytics.weekStartIso && (
                    <button
                      type="button"
                      data-testid="week-last-with-trades-btn"
                      onClick={() => handleSelectWeek(latestWeekWithTradesIso)}
                      className="touch-btn h-[38px] px-3 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
                    >
                      Last week with trades
                    </button>
                  )}
              </div>
            </div>

            {/* §4: 8 WEEK SUMMARY CARDS (2x4) */}
            <WeekSummaryCardsSection analytics={analytics} />

            {/* §5: WEEK DAYS STRIP (Mon to Sun) */}
            <WeekDaysStripSection
              analytics={analytics}
              onSelectDate={handleSelectDayWithScrollSave}
            />
          </div>

          {/* RIGHT AREA (~68% on desktop >= 1300px): Single clean scrollable container with sticky mini-nav */}
          <div
            ref={rightColumnRef}
            data-testid="week-right-column"
            onScroll={saveCurrentScrollPositions}
            className="week-right-column paper-sheet p-3 sm:p-3.5 flex flex-col gap-3 min-h-0 h-full panel-scroll"
          >
            {/* §5: Sticky Mini-Navigation at the top of the right panel */}
            <nav
              aria-label="Weekly review section jump links"
              data-testid="week-sticky-mini-nav"
              className="sticky top-0 z-20 -mx-1 px-2.5 py-1.5 rounded-xl bg-[#FFFDF7]/95 backdrop-blur-xs border-2 border-[#8B5E3C] flex items-center justify-between gap-2 overflow-x-auto shrink-0 shadow-xs"
            >
              <span className="font-heading text-[13px] font-bold uppercase text-[#8B5E3C] shrink-0 hidden sm:inline">
                Jump to:
              </span>
              <div className="flex items-center gap-1.5 flex-1 sm:justify-end">
                {MINI_NAV_SECTIONS.map((sec) => {
                  const isActive = activeMiniNavId === sec.id;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      data-testid={`week-mini-nav-${sec.label.toLowerCase()}`}
                      aria-current={isActive ? 'true' : undefined}
                      onClick={() => handleJumpToSection(sec.id)}
                      className={`px-3 py-1 rounded-lg text-[13px] font-extrabold whitespace-nowrap cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#8B5E3C] text-[#FFFDF7] border border-[#8B5E3C]'
                          : 'bg-[#FFFBF2] text-[#5C3D2E] border border-[#8B5E3C]/55'
                      }`}
                    >
                      {sec.label}
                    </button>
                  );
                })}
              </div>
            </nav>

            {/* Empty Week Banner with Shortcut when no trades exist in selected week */}
            {!analytics.hasAnyTrades && (
              <div
                data-testid="week-empty-state-banner"
                className="p-4 rounded-xl bg-[#F0DED4]/80 border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <div className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C]">
                    No trades logged for{' '}
                    {formatWeekRangeLabel(analytics.weekStartIso)}
                  </div>
                  <p className="text-[15px] font-bold text-[#5C3D2E] m-0">
                    Log trades on TODAY or jump to your most recent active week
                    to review your habits.
                  </p>
                </div>

                {latestWeekWithTradesIso &&
                  latestWeekWithTradesIso !== analytics.weekStartIso && (
                    <button
                      type="button"
                      data-testid="week-empty-banner-jump-btn"
                      onClick={() => handleSelectWeek(latestWeekWithTradesIso)}
                      className="touch-btn px-4 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] cursor-pointer shrink-0"
                    >
                      Open last week with trades (
                      {formatShortMonthDay(latestWeekWithTradesIso)})
                    </button>
                  )}
              </div>
            )}

            {/* 1. REPEATED MISTAKES (Collapsed by default, accordion, compact single-line trades — §3) */}
            <RepeatedMistakesSection
              analytics={analytics}
              daysMap={daysMap}
              onSelectDate={handleSelectDayWithScrollSave}
              onOpenViewerWithItems={handleOpenViewerWithItems}
            />

            {/* 2. MISTAKE CHARTS (Shared-order Counts + Horizontal Diverging Cost of Mistakes + By Day + Enriched Session Cards — §1 & §5) */}
            <WeekMistakeChartsSection analytics={analytics} />

            {/* 3. CHARTS BY DAY (Day strip, filter chips, compact By trade rows, Contact sheet toggle — §2) */}
            <ChartsByDaySection
              analytics={analytics}
              daysMap={daysMap}
              onSelectDate={handleSelectDayWithScrollSave}
              onOpenViewerWithItems={handleOpenViewerWithItems}
            />

            {/* 4. WEEK RESULTS VIEW */}
            <WeekResultsViewSection
              analytics={analytics}
              onNavigateToHistory={onNavigateToHistory}
            />

            {/* 5. FEELINGS THIS WEEK */}
            <WeekFeelingsSection analytics={analytics} />

            {/* 6. LEARN FROM THIS WEEK (Auto Insights + Day-Grouped Lessons & Mistake Notes — §4) */}
            <LearnFromThisWeekSection
              analytics={analytics}
              onSelectDate={handleSelectDayWithScrollSave}
            />

            {/* 7. MY WEEKLY REFLECTION (saved per week) */}
            <WeeklyReflectionSection
              weekStartIso={analytics.weekStartIso}
              quickPickRules={analytics.quickPickNextWeekRules}
              savedEntry={savedReflection}
              onSaveReflection={onUpdateWeeklyReview}
              onCopyWeekSummary={handleCopyWeekSummary}
            />
          </div>
        </div>

        {/* In-App Chart Viewer Modal for Mistake Rows & Charts by Day (with Shift+Left/Right & on-screen day jump) */}
        {viewerState.open && viewerState.items.length > 0 && (
          <Suspense fallback={null}>
            <LazyChartViewerModal
              isOpen={viewerState.open}
              day={fallbackViewerDay}
              customItems={viewerState.items}
              settings={settings}
              initialTradeId={viewerState.initialTradeId}
              initialSlot={viewerState.initialSlot}
              onJumpDay={viewerDayJumpProps.onJumpDay}
              canJumpPrevDay={viewerDayJumpProps.canJumpPrevDay}
              canJumpNextDay={viewerDayJumpProps.canJumpNextDay}
              onClose={() =>
                setViewerState({
                  open: false,
                  items: [],
                  initialTradeId: null,
                  initialSlot: null,
                  dayJumpContext: null,
                })
              }
              onUpdateTrade={(tradeId, patch) => {
                const matched = viewerState.items.find(
                  (it) => it.trade.id === tradeId
                );
                const targetDate = matched?.date || analytics.weekStartIso;
                onUpdateTradeForDate(targetDate, tradeId, patch);
              }}
              onUpdateTradeForDate={onUpdateTradeForDate}
              onEditTrade={(trade) => {
                const matched = viewerState.items.find(
                  (it) => it.trade.id === trade.id
                );
                const targetDate = matched?.date || analytics.weekStartIso;
                setViewerState({
                  open: false,
                  items: [],
                  initialTradeId: null,
                  initialSlot: null,
                  dayJumpContext: null,
                });
                handleSelectDayWithScrollSave(targetDate);
              }}
            />
          </Suspense>
        )}
      </>
    );
  }
);

WeeklyReview.displayName = 'WeeklyReview';
export default WeeklyReview;
