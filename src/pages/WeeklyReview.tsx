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
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { AccountSettings, WeeklyReflectionEntry } from '../types/settings';
import { TradeEntry } from '../types/trade';
import {
  WeekAnalytics,
  WeekMistakeRow,
  WeekTradeInstance,
  computeWeekAnalytics,
  getLatestWeekWithTradesISO,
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
import { prefetchDaySignedUrls } from '../utils/chartStorage';
import { EffectiveLayout } from '../hooks/useLayoutMode';
import { ChartThumbnailCard } from '../components/ChartThumbnail';
import { DayChartViewerItem } from '../components/ChartViewerModal';
import { createEmptyDay } from '../hooks/useTrades';

const LazyChartViewerModal = React.lazy(
  () => import('../components/ChartViewerModal')
);

const LAST_VIEWED_WEEK_STORAGE_KEY = 'apexflow_last_viewed_week_v1';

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

function formatWholeDollarsSigned(val: number): string {
  const rounded = Math.round(val);
  if (rounded > 0) return `+$${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  return '$0';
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

    // 1. Net P&L & R (higher is better)
    const pnlDiff = Math.round((summary.netPnl - prevSummary.netPnl) * 100) / 100;
    const pnlTrend: 'better' | 'worse' | 'equal' =
      pnlDiff > 0.01 ? 'better' : pnlDiff < -0.01 ? 'worse' : 'equal';

    // 2. Trades taken (fewer over-trades / staying near limit; compare over-trades or count)
    const tradesDiff = summary.tradesCount - prevSummary.tradesCount;
    const tradesTrend: 'better' | 'worse' | 'equal' =
      summary.overTradesCount < prevSummary.overTradesCount
        ? 'better'
        : summary.overTradesCount > prevSummary.overTradesCount
          ? 'worse'
          : 'equal';

    // 3. Win rate (higher is better)
    const wrDiff = Math.round((summary.winRate - prevSummary.winRate) * 10) / 10;
    const wrTrend: 'better' | 'worse' | 'equal' =
      wrDiff > 0.05 ? 'better' : wrDiff < -0.05 ? 'worse' : 'equal';

    // 4. Average Discipline Score (higher is better)
    const scoreDiff =
      summary.avgDisciplineScore - prevSummary.avgDisciplineScore;
    const scoreTrend: 'better' | 'worse' | 'equal' =
      scoreDiff > 0 ? 'better' : scoreDiff < 0 ? 'worse' : 'equal';

    // 5. Clean days / Rule-broken days (more clean or fewer broken is better)
    const cleanNet =
      summary.cleanDaysCount -
      summary.ruleBrokenDaysCount -
      (prevSummary.cleanDaysCount - prevSummary.ruleBrokenDaysCount);
    const cleanDaysTrend: 'better' | 'worse' | 'equal' =
      cleanNet > 0 ? 'better' : cleanNet < 0 ? 'worse' : 'equal';

    // 6. Over-trades (fewer is better)
    const overDiff = summary.overTradesCount - prevSummary.overTradesCount;
    const overTrend: 'better' | 'worse' | 'equal' =
      overDiff < 0 ? 'better' : overDiff > 0 ? 'worse' : 'equal';

    // 7. Rule breaks (violations) & small mistakes (fewer is better)
    const rbDiff =
      summary.ruleBreaksViolationsCount - prevSummary.ruleBreaksViolationsCount;
    const rbTrend: 'better' | 'worse' | 'equal' =
      rbDiff < 0 ? 'better' : rbDiff > 0 ? 'worse' : 'equal';

    // 8. Trades without full checks (fewer is better)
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
                {/* Left: Status circle + Day name & date + Best/Worst day chips + Camera count */}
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

                    {/* Tiny list of that day's top mistake tags */}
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

                {/* Right: Trades count, P&L, Discipline score */}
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
// SUB-COMPONENT: Section 6 — REPEATED MISTAKES ("MISTAKES THIS WEEK")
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
      const [expandedTag, setExpandedTag] = useState<string | null>(null);

      // Reset expanded tag when switching weeks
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
          aria-label="Mistakes this week"
          data-testid="week-mistakes-card"
          className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
        >
          <div className="px-3.5 py-2 bg-[#F8D0CC] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#9B2C20] m-0">
              MISTAKES THIS WEEK
            </h2>
            <span className="text-[13px] font-extrabold text-[#5C3D2E]">
              Tap any mistake row to inspect its trades &amp; charts
            </span>
          </div>

          <div className="p-3 space-y-2">
            {!analytics.hasAnyTrades ? (
              <div
                data-testid="week-mistakes-empty-no-trades"
                className="py-6 text-center text-[16px] font-bold text-[#8B5E3C]"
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
                      className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5 cursor-pointer select-none"
                    >
                      {/* Left: Tag chip + Badges (REPEATED, DAILY HABIT, Most repeated, Most costly) */}
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span
                          className={`px-3 py-1 rounded-full border-2 border-[#8B5E3C] text-[15px] font-extrabold ${
                            row.isMinor
                              ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                              : 'bg-[#F5B8B0] text-[#9B2C20]'
                          }`}
                        >
                          {row.tag}
                        </span>

                        <span
                          data-testid={`week-mistake-count-${row.tag}`}
                          className="px-2.5 py-0.5 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E]"
                        >
                          {row.tradesCount}{' '}
                          {row.tradesCount === 1 ? 'trade' : 'trades'}
                        </span>

                        {row.isRepeated && (
                          <span
                            data-testid={`week-mistake-badge-repeated-${row.tag}`}
                            className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border-2 border-[#9B2C20] text-[11.5px] font-extrabold uppercase text-[#9B2C20]"
                          >
                            REPEATED
                          </span>
                        )}

                        {row.isDailyHabit && (
                          <span
                            data-testid={`week-mistake-badge-daily-habit-${row.tag}`}
                            className="px-2 py-0.5 rounded-full bg-[#F5B8B0] border-2 border-[#9B2C20] text-[11.5px] font-extrabold uppercase text-[#9B2C20]"
                          >
                            DAILY HABIT
                          </span>
                        )}

                        {row.isMostRepeated && (
                          <span
                            data-testid={`week-mistake-highlight-most-repeated-${row.tag}`}
                            className="px-2 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E]"
                          >
                            Most repeated mistake
                          </span>
                        )}

                        {row.isMostCostly && (
                          <span
                            data-testid={`week-mistake-highlight-most-costly-${row.tag}`}
                            className="px-2 py-0.5 rounded-lg bg-[#F8D0CC] border border-[#9B2C20] text-[12px] font-extrabold text-[#9B2C20]"
                          >
                            Most costly mistake
                          </span>
                        )}
                      </div>

                      {/* Right: Days occurred dots + Total P&L + Change vs last week + Expand Chevron */}
                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        {/* Days occurred as small Mon..Sun dots + text */}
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
                          <span className="text-[12.5px] font-extrabold text-[#5C3D2E] ml-1">
                            {row.daysOccurred.join(', ')}
                          </span>
                        </div>

                        {/* Total P&L of those trades */}
                        <span
                          data-testid={`week-mistake-pnl-${row.tag}`}
                          className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[15px] font-extrabold ${
                            row.totalPnl >= 0
                              ? 'bg-[#BFE3C0]/70 text-[#2F6B3A]'
                              : 'bg-[#F5B8B0]/70 text-[#9B2C20]'
                          }`}
                        >
                          {formatCurrency(row.totalPnl, true)}
                        </span>

                        {/* Change vs last week */}
                        <span
                          data-testid={`week-mistake-vs-last-${row.tag}`}
                          className={`text-[12.5px] font-extrabold inline-flex items-center gap-0.5 ${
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

                    {/* Expanded Drilldown: Trades with this mistake + View charts button (§6) */}
                    {isExpanded && (
                      <div
                        data-testid={`week-mistake-expanded-${row.tag}`}
                        className="px-3 pb-3 pt-2 bg-[#FFFBF2] border-t-2 border-[#8B5E3C] space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[13.5px] font-extrabold text-[#8B5E3C] uppercase">
                            Trades tagged with {row.tag} ({row.trades.length})
                          </span>

                          {row.chartsCount > 0 && (
                            <button
                              type="button"
                              data-testid={`week-mistake-view-charts-${row.tag}`}
                              onClick={() => handleOpenMistakeCharts(row)}
                              className="touch-btn px-3 py-1 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Camera className="w-4 h-4 text-[#8B5E3C]" />
                              <span>
                                View charts ({row.chartsCount})
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="space-y-2">
                          {row.trades.map((inst) => {
                            const isWin = inst.trade.outcome >= 0;
                            const charts = inst.trade.charts || [];
                            return (
                              <div
                                key={`${inst.date}-${inst.trade.id}`}
                                data-testid={`week-mistake-trade-${row.tag}-${inst.date}-${inst.tradeIndex + 1}`}
                                className="p-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] space-y-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-extrabold text-[14px] text-[#5C3D2E]">
                                      {formatReadableDate(inst.date)}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]">
                                      #{inst.tradeIndex + 1} {inst.trade.asset}{' '}
                                      ({inst.trade.session})
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md border border-[#8B5E3C] text-[13.5px] font-extrabold ${
                                        isWin
                                          ? 'bg-[#BFE3C0]/70 text-[#2F6B3A]'
                                          : 'bg-[#F5B8B0]/70 text-[#9B2C20]'
                                      }`}
                                    >
                                      {formatCurrency(inst.trade.outcome, true)}{' '}
                                      ({formatRMultiple(inst.rMultiple)})
                                    </span>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => onSelectDate(inst.date)}
                                    className="px-2.5 py-1 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <span>Open day</span>
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                {(inst.trade.notes || inst.trade.reviewNote) && (
                                  <div className="text-[14px] font-bold text-[#5C3D2E] space-y-0.5">
                                    {inst.trade.notes && (
                                      <p className="m-0">
                                        <span className="text-[#8B5E3C]">
                                          Note:{' '}
                                        </span>
                                        {inst.trade.notes}
                                      </p>
                                    )}
                                    {inst.trade.reviewNote && (
                                      <p className="m-0">
                                        <span className="text-[#8B5E3C]">
                                          Chart review:{' '}
                                        </span>
                                        {inst.trade.reviewNote}
                                      </p>
                                    )}
                                  </div>
                                )}

                                {charts.length > 0 && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-w-[540px]">
                                    {charts.map((chart) => (
                                      <ChartThumbnailCard
                                        key={`${inst.trade.id}-${chart.slot}`}
                                        chart={chart}
                                        testId={`week-mistake-thumb-${inst.trade.id}-${chart.slot}`}
                                        onClick={() =>
                                          handleOpenMistakeCharts(
                                            row,
                                            inst.trade.id,
                                            chart.slot
                                          )
                                        }
                                      />
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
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
// SUB-COMPONENT: Section 7 — MISTAKE CHARTS (4 Charts)
// ============================================================================
interface WeekMistakeChartsSectionProps {
  analytics: WeekAnalytics;
  isAnimationActive: boolean;
}

const WeekMistakeChartsSection: React.FC<WeekMistakeChartsSectionProps> =
  React.memo(({ analytics, isAnimationActive }) => {
    const countData = analytics.mistakeCountChartData;
    const costData = analytics.mistakeCostChartData;
    const byDayData = analytics.mistakesByDayChartData;
    const sessionData = analytics.sessionBreakdown;

    const countChartHeight = Math.max(220, countData.length * 34 + 32);

    return (
      <div
        data-testid="week-mistake-charts-grid"
        className="week-charts-2col-grid shrink-0"
      >
        {/* Chart 1: Horizontal bars of mistake counts (YAxis interval 0, row height ~34px) */}
        <section
          data-testid="week-chart-mistake-counts"
          className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden flex flex-col"
        >
          <div className="px-3.5 py-1.5 bg-[#F8D0CC] border-b-2 border-[#8B5E3C]">
            <h3 className="font-heading text-[17px] font-bold uppercase text-[#9B2C20] m-0">
              MISTAKE COUNTS THIS WEEK
            </h3>
          </div>
          <div className="p-2.5 flex-1 flex flex-col justify-center">
            {countData.length === 0 ? (
              <div className="h-[220px] flex items-center justify-center text-[15px] font-bold text-[#8B5E3C] text-center">
                No mistakes logged this week.
              </div>
            ) : (
              <div className="w-full max-h-[260px] panel-scroll pr-0.5">
                <div
                  style={{ height: `${countChartHeight}px` }}
                  className="w-full"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={countData}
                      margin={{ top: 8, right: 32, left: 6, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="4 4"
                        stroke="rgba(139, 94, 60, 0.25)"
                      />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        domain={[0, (max: number) => Math.max(max, 2)]}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 14,
                          fontWeight: 700,
                        }}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        interval={0}
                        width={138}
                        stroke="#5C3D2E"
                        tick={{
                          fill: '#5C3D2E',
                          fontSize: 14,
                          fontWeight: 700,
                        }}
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
                        dataKey="count"
                        name="Trades"
                        stroke="#8B5E3C"
                        strokeWidth={2}
                        barSize={20}
                        radius={[0, 8, 8, 0]}
                        isAnimationActive={isAnimationActive}
                      >
                        {countData.map((entry) => (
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
                            fontSize: 14,
                            fontWeight: 800,
                          }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Chart 2: Cost of mistakes (total P&L per mistake tag, bars up for profit and down for loss, whole-dollar labels) */}
        <section
          data-testid="week-chart-mistake-cost"
          className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden flex flex-col"
        >
          <div className="px-3.5 py-1.5 bg-[#F2D29B] border-b-2 border-[#8B5E3C]">
            <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
              COST OF MISTAKES (TOTAL P&amp;L)
            </h3>
          </div>
          <div className="p-2.5 flex-1 flex flex-col justify-center">
            {costData.length === 0 ? (
              <div className="h-[220px] flex items-center justify-center text-[15px] font-bold text-[#8B5E3C] text-center">
                No mistake cost data for this week.
              </div>
            ) : (
              <div className="w-full h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={costData}
                    margin={{ top: 22, right: 16, left: 12, bottom: 26 }}
                  >
                    <CartesianGrid
                      strokeDasharray="4 4"
                      stroke="rgba(139, 94, 60, 0.25)"
                    />
                    <XAxis
                      dataKey="name"
                      interval={0}
                      angle={-15}
                      textAnchor="end"
                      height={46}
                      stroke="#5C3D2E"
                      tick={{ fill: '#5C3D2E', fontSize: 13, fontWeight: 700 }}
                    />
                    <YAxis
                      tickFormatter={(v: number) => formatWholeDollarsSigned(v)}
                      stroke="#5C3D2E"
                      tick={{ fill: '#5C3D2E', fontSize: 13, fontWeight: 700 }}
                      width={70}
                    />
                    <ReferenceLine y={0} stroke="#8B5E3C" strokeWidth={2} />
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
                        'Net P&L',
                      ]}
                    />
                    <Bar
                      dataKey="wholeDollarPnl"
                      name="Net P&L"
                      stroke="#8B5E3C"
                      strokeWidth={2}
                      barSize={34}
                      radius={[6, 6, 0, 0]}
                      isAnimationActive={isAnimationActive}
                    >
                      {costData.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={
                            entry.wholeDollarPnl >= 0 ? '#BFE3C0' : '#F5B8B0'
                          }
                        />
                      ))}
                      <LabelList
                        dataKey="wholeDollarPnl"
                        position="top"
                        formatter={(v: number) => formatWholeDollarsSigned(v)}
                        style={{
                          fill: '#5C3D2E',
                          fontSize: 13,
                          fontWeight: 800,
                        }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </section>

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
            <div className="w-full h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={byDayData}
                  margin={{ top: 16, right: 16, left: 4, bottom: 8 }}
                >
                  <CartesianGrid
                    strokeDasharray="4 4"
                    stroke="rgba(139, 94, 60, 0.25)"
                  />
                  <XAxis
                    dataKey="day"
                    interval={0}
                    stroke="#5C3D2E"
                    tick={{ fill: '#5C3D2E', fontSize: 14, fontWeight: 700 }}
                  />
                  <YAxis
                    allowDecimals={false}
                    domain={[0, (max: number) => Math.max(max, 2)]}
                    stroke="#5C3D2E"
                    tick={{ fill: '#5C3D2E', fontSize: 14, fontWeight: 700 }}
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
                    isAnimationActive={isAnimationActive}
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
                    isAnimationActive={isAnimationActive}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        {/* Chart 4 (small): Mistakes by session (London vs New York trade count, rule-broken count and P&L) */}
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {sessionData.map((sess) => (
                <div
                  key={sess.session}
                  data-testid={`week-session-card-${sess.session}`}
                  className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C]">
                      {sess.label}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]">
                      {sess.tradesCount}{' '}
                      {sess.tradesCount === 1 ? 'trade' : 'trades'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[14px] font-bold text-[#5C3D2E]">
                    <span>Rule-broken trades:</span>
                    <strong
                      className={
                        sess.ruleBrokenCount > 0
                          ? 'text-[#9B2C20]'
                          : 'text-[#2F6B3A]'
                      }
                    >
                      {sess.ruleBrokenCount}
                    </strong>
                  </div>

                  <div className="flex items-center justify-between text-[14px] font-bold text-[#5C3D2E]">
                    <span>Session Net P&amp;L:</span>
                    <strong
                      className={
                        sess.totalPnl >= 0 ? 'text-[#2F6B3A]' : 'text-[#9B2C20]'
                      }
                    >
                      {formatWholeDollarsSigned(sess.totalPnl)}
                    </strong>
                  </div>
                </div>
              ))}
            </div>

            <div className="px-3 py-1.5 rounded-xl bg-[#F0DED4]/75 border border-[#8B5E3C] text-[13.5px] font-bold text-[#5C3D2E]">
              Allowed trading windows: London (1–4 AM) and New York (8–11 AM).
            </div>
          </div>
        </section>
      </div>
    );
  });
WeekMistakeChartsSection.displayName = 'WeekMistakeChartsSection';

// ============================================================================
// SUB-COMPONENT: Section 8 — WEEK RESULTS VIEW
// ============================================================================
interface WeekResultsViewSectionProps {
  analytics: WeekAnalytics;
  isAnimationActive: boolean;
  onNavigateToHistory: () => void;
}

const WeekResultsViewSection: React.FC<WeekResultsViewSectionProps> =
  React.memo(({ analytics, isAnimationActive, onNavigateToHistory }) => {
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
        aria-label="Week results view"
        data-testid="week-results-view-card"
        className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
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
            {/* Equity curve this week */}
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
              ) : (
                <div className="w-full h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={equityChartPoints}
                      margin={{ top: 12, right: 18, left: 10, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="4 4"
                        stroke="rgba(139, 94, 60, 0.25)"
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
                        isAnimationActive={isAnimationActive}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Discipline score by day (skip empty days) */}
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
              ) : (
                <div className="w-full h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={analytics.disciplineScoreByDay}
                      margin={{ top: 20, right: 16, left: 4, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="4 4"
                        stroke="rgba(139, 94, 60, 0.25)"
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
                        radius={[8, 8, 0, 0]}
                        isAnimationActive={isAnimationActive}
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
        aria-label="Feelings this week"
        data-testid="week-feelings-card"
        className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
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
// SUB-COMPONENT: Section 10 — LEARN FROM THIS WEEK (Auto Insights + Lessons + Charts to Review)
// ============================================================================
interface LearnFromThisWeekSectionProps {
  analytics: WeekAnalytics;
  daysMap: Record<string, DayRecord>;
  onSelectDate: (dateIso: string) => void;
  onOpenViewerWithItems: (
    items: DayChartViewerItem[],
    initialTradeId?: string,
    initialSlot?: 'entry' | 'result'
  ) => void;
}

const LearnFromThisWeekSection: React.FC<LearnFromThisWeekSectionProps> =
  React.memo(
    ({ analytics, daysMap, onSelectDate, onOpenViewerWithItems }) => {
      const [showAllLessons, setShowAllLessons] = useState(false);
      const [showAllWeekCharts, setShowAllWeekCharts] = useState(false);

      useEffect(() => {
        setShowAllLessons(false);
        setShowAllWeekCharts(false);
      }, [analytics.weekStartIso]);

      const visibleLessons = showAllLessons
        ? analytics.lessonsAndNotes
        : analytics.lessonsAndNotes.slice(0, 5);

      const displayedChartGroups =
        showAllWeekCharts || analytics.priorityChartGroups.length === 0
          ? analytics.allWeekChartGroups
          : analytics.priorityChartGroups;

      const handleOpenChartFromReviewSection = (
        tradeId: string,
        slot: 'entry' | 'result'
      ) => {
        const items: DayChartViewerItem[] = [];
        for (const group of displayedChartGroups) {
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
        onOpenViewerWithItems(items, tradeId, slot);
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
            return (
              <AlertTriangle className="w-4 h-4 text-[#9B2C20] shrink-0" />
            );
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
          aria-label="Learn from this week"
          data-testid="week-learn-card"
          className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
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

            {/* 2. LESSONS WRITTEN THIS WEEK */}
            <div
              data-testid="week-lessons-written-block"
              className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] m-0">
                  LESSONS &amp; MISTAKE NOTES THIS WEEK
                </h3>
                <span className="text-[12.5px] font-bold text-[#8B5E3C]">
                  Newest first
                </span>
              </div>

              {analytics.lessonsAndNotes.length === 0 ? (
                <p className="text-[14.5px] font-bold text-[#8B5E3C] m-0">
                  No lessons or mistake trade notes written this week.
                </p>
              ) : (
                <>
                  <div className="space-y-1.5">
                    {visibleLessons.map((item) => (
                      <div
                        key={item.id}
                        data-testid={`week-lesson-item-${item.id}`}
                        className="px-3 py-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/75 flex flex-wrap items-start justify-between gap-2"
                      >
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13px] font-extrabold text-[#8B5E3C]">
                              {formatReadableDate(item.date)}
                            </span>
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
                                className="px-1.5 py-0.2 rounded bg-[#F5B8B0] border border-[#8B5E3C] text-[11px] font-extrabold text-[#9B2C20]"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                          <p className="text-[14.5px] font-bold text-[#5C3D2E] m-0">
                            {item.text}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => onSelectDate(item.date)}
                          className="px-2.5 py-1 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <span>Open day</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {analytics.lessonsAndNotes.length > 5 && (
                    <button
                      type="button"
                      data-testid="week-lessons-show-all-btn"
                      onClick={() => setShowAllLessons((prev) => !prev)}
                      className="touch-btn px-3 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] cursor-pointer"
                    >
                      {showAllLessons
                        ? 'Show fewer'
                        : `Show all (${analytics.lessonsAndNotes.length})`}
                    </button>
                  )}
                </>
              )}
            </div>

            {/* 3. CHARTS TO REVIEW */}
            <div
              data-testid="week-charts-to-review-block"
              className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] m-0">
                    CHARTS TO REVIEW
                  </h3>
                  <p className="text-[12.5px] font-bold text-[#8B5E3C] m-0">
                    {showAllWeekCharts
                      ? 'Showing all charts attached this week'
                      : 'Charts from rule-broken or losing trades this week'}
                  </p>
                </div>

                {analytics.totalChartsInWeek > 0 && (
                  <button
                    type="button"
                    data-testid="week-toggle-all-charts-btn"
                    onClick={() => setShowAllWeekCharts((prev) => !prev)}
                    className="touch-btn px-3 py-1 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] cursor-pointer"
                  >
                    {showAllWeekCharts
                      ? 'Show rule-broken & losing only'
                      : `Show all week's charts (${analytics.totalChartsInWeek})`}
                  </button>
                )}
              </div>

              {analytics.totalChartsInWeek === 0 ? (
                <div
                  data-testid="week-charts-empty-state"
                  className="py-4 text-center text-[14.5px] font-bold text-[#8B5E3C]"
                >
                  No charts attached this week. Add charts to your trades to
                  review them here.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {displayedChartGroups.map((group) => {
                    const isWin = group.trade.outcome >= 0;
                    return (
                      <div
                        key={`${group.date}-${group.trade.id}`}
                        data-testid={`week-review-chart-group-${group.trade.id}`}
                        className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-extrabold text-[13.5px] text-[#5C3D2E]">
                              {group.weekdayShort}{' '}
                              {formatShortMonthDay(group.date)}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-[#DCEEF2] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E]">
                              #{group.tradeIndex + 1} {group.trade.asset}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border border-[#8B5E3C] text-[12.5px] font-extrabold ${
                                isWin
                                  ? 'bg-[#BFE3C0]/70 text-[#2F6B3A]'
                                  : 'bg-[#F5B8B0]/70 text-[#9B2C20]'
                              }`}
                            >
                              {formatCurrency(group.trade.outcome, true)} (
                              {formatRMultiple(group.rMultiple)})
                            </span>
                            {group.effectiveTags.map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.2 rounded-full bg-[#F8D0CC] border border-[#8B5E3C] text-[11.5px] font-extrabold text-[#9B2C20]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="charts-of-day-thumbs-grid">
                          {group.charts.map((chart) => (
                            <ChartThumbnailCard
                              key={`${group.trade.id}-${chart.slot}`}
                              chart={chart}
                              testId={`week-review-thumb-${group.trade.id}-${chart.slot}`}
                              onClick={() =>
                                handleOpenChartFromReviewSection(
                                  group.trade.id,
                                  chart.slot
                                )
                              }
                            />
                          ))}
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
    }
  );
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

      // Sync local drafts when switching weeks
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
          aria-label="My weekly reflection"
          data-testid="week-reflection-card"
          className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden shrink-0"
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
              {/* 1. What went well this week */}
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

              {/* 2. Biggest lesson */}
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

            {/* 3. ONE rule for next week (140 chars max + quick-pick chips) */}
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

              {/* Quick-pick chips taken from top 3 mistakes of the week */}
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
export const WeeklyReview: React.FC<WeeklyReviewProps> = React.memo(
  ({
    effectiveLayout = 'desktop',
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

    // Chart viewer modal state for multi-day week chart sets
    const [viewerState, setViewerState] = useState<{
      open: boolean;
      items: DayChartViewerItem[];
      initialTradeId?: string | null;
      initialSlot?: 'entry' | 'result' | null;
    }>({
      open: false,
      items: [],
      initialTradeId: null,
      initialSlot: null,
    });

    const isTablet = effectiveLayout === 'tablet';
    const chartAnimActive = !isTablet;

    // Persist last viewed week per device in localStorage (never in URL hash — §2)
    const handleSelectWeek = useCallback((anyDateInWeekIso: string) => {
      const normalizedMonday = getWeekStartMondayISO(anyDateInWeekIso);
      setWeekStartIso(normalizedMonday);
      try {
        window.localStorage.setItem(
          LAST_VIEWED_WEEK_STORAGE_KEY,
          normalizedMonday
        );
      } catch {
        // Ignore storage error
      }
    }, []);

    // Ensure selected week and previous week (14 days) are fetched from Supabase if any day is missing (§12)
    useEffect(() => {
      const prevWeekMon = shiftDateISO(weekStartIso, -7);
      const weekEndSun = shiftDateISO(weekStartIso, 6);
      void onEnsureDateRangeLoaded?.(prevWeekMon, weekEndSun);
    }, [weekStartIso, onEnsureDateRangeLoaded]);

    // Memoize week analytics keyed by weekStartIso, daysMap, settings (§12)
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
        initialSlot?: 'entry' | 'result'
      ) => {
        setViewerState({
          open: true,
          items,
          initialTradeId: initialTradeId || null,
          initialSlot: initialSlot || null,
        });
      },
      []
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

    return (
      <>
        <div
          data-testid="weekly-review-page"
          className="week-review-grid h-full min-h-0"
        >
          {/* LEFT COLUMN (~32% on desktop >= 1300px): Week Selector + 8 Summary Cards + 7-Day Strip */}
          <div
            data-testid="week-left-column"
            className="week-left-column paper-sheet p-3 sm:p-3.5 flex flex-col gap-2.5 min-h-0 h-full panel-scroll"
          >
            {/* §2: WEEK SELECTOR CARD */}
            <div
              data-testid="week-selector-card"
              className="p-3 rounded-xl bg-[#BFE3C0]/65 border-2 border-[#8B5E3C] space-y-2 shrink-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <CalendarRange className="w-5 h-5 text-[#2F6B3A] shrink-0 stroke-[2.4]" />
                  <h2 className="font-heading text-[18px] sm:text-[20px] font-bold uppercase text-[#2F6B3A] m-0">
                    WEEKLY REVIEW
                  </h2>
                </div>

                {/* Status Badge: "Current week (in progress)" or "Complete" */}
                <span
                  data-testid="week-status-badge"
                  className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[12px] font-extrabold ${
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

              {/* Clickable Range Button + Hidden/Toggle Date Picker */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="week-range-picker-trigger"
                  onClick={() => setIsDatePickerOpen((prev) => !prev)}
                  title="Click to pick any date and jump to its week"
                  className="touch-btn px-3 py-1.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15.5px] sm:text-[16.5px] font-extrabold text-[#5C3D2E] cursor-pointer text-left flex-1"
                >
                  {formatWeekRangeLabel(analytics.weekStartIso)}
                </button>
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
              onSelectDate={onSelectDayToEdit}
            />
          </div>

          {/* RIGHT AREA (~68% on desktop >= 1300px): Scrollable Panel with Sections 6 to 11 */}
          <div
            data-testid="week-right-column"
            className="week-right-column paper-sheet p-3 sm:p-3.5 flex flex-col gap-3 min-h-0 h-full panel-scroll"
          >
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

            {/* §6: REPEATED MISTAKES (Main section, placed first in the right area) */}
            <RepeatedMistakesSection
              analytics={analytics}
              daysMap={daysMap}
              onSelectDate={onSelectDayToEdit}
              onOpenViewerWithItems={handleOpenViewerWithItems}
            />

            {/* §7: MISTAKE CHARTS (4 Charts) */}
            <WeekMistakeChartsSection
              analytics={analytics}
              isAnimationActive={chartAnimActive}
            />

            {/* §8: WEEK RESULTS VIEW */}
            <WeekResultsViewSection
              analytics={analytics}
              isAnimationActive={chartAnimActive}
              onNavigateToHistory={onNavigateToHistory}
            />

            {/* §9: FEELINGS THIS WEEK */}
            <WeekFeelingsSection analytics={analytics} />

            {/* §10: LEARN FROM THIS WEEK (Auto Insights + Lessons + Charts to Review) */}
            <LearnFromThisWeekSection
              analytics={analytics}
              daysMap={daysMap}
              onSelectDate={onSelectDayToEdit}
              onOpenViewerWithItems={handleOpenViewerWithItems}
            />

            {/* §11: MY WEEKLY REFLECTION (saved per week) */}
            <WeeklyReflectionSection
              weekStartIso={analytics.weekStartIso}
              quickPickRules={analytics.quickPickNextWeekRules}
              savedEntry={savedReflection}
              onSaveReflection={onUpdateWeeklyReview}
              onCopyWeekSummary={handleCopyWeekSummary}
            />
          </div>
        </div>

        {/* In-App Chart Viewer Modal for Mistake Rows & Charts to Review (never opens a new window) */}
        {viewerState.open && viewerState.items.length > 0 && (
          <Suspense fallback={null}>
            <LazyChartViewerModal
              isOpen={viewerState.open}
              day={fallbackViewerDay}
              customItems={viewerState.items}
              settings={settings}
              initialTradeId={viewerState.initialTradeId}
              initialSlot={viewerState.initialSlot}
              onClose={() =>
                setViewerState({
                  open: false,
                  items: [],
                  initialTradeId: null,
                  initialSlot: null,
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
                });
                onSelectDayToEdit(targetDate);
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
