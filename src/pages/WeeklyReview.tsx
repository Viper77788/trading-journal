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
  Grid,
  LayoutList,
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { AccountSettings, WeeklyReflectionEntry } from '../types/settings';
import {
  TradeEntry,
  MistakeTag,
  QUICK_REVIEW_REASON_CHIPS,
} from '../types/trade';
import {
  WeekAnalytics,
  WeekLessonNoteItem,
  DayDisciplineStatus,
  computeWeekAnalytics,
  getLatestWeekWithTradesISO,
  getWeekDatesFromMonday,
  getEffectiveTradeMistakes,
  getEffectiveAuditAnswers,
  evaluateDayDiscipline,
  calculateDayTotals,
  calculateTradeR,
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
import { prefetchWeekSignedUrls } from '../utils/chartStorage';
import { EffectiveLayout } from '../hooks/useLayoutMode';
import { WeekChartThumbnail } from '../components/ChartThumbnail';
import { DayChartViewerItem } from '../components/ChartViewerModal';
import { createEmptyDay } from '../hooks/useTrades';

const LazyChartViewerModal = React.lazy(
  () => import('../components/ChartViewerModal')
);

const LAST_VIEWED_WEEK_STORAGE_KEY = 'apexflow_last_viewed_week_v1';

export type WeekSubTabId = 'summary' | 'day-review' | 'mistakes' | 'improve';

// Remember the last chosen sub-tab while the app is open (Default is SUMMARY)
let rememberedSubTabInSession: WeekSubTabId = 'summary';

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
// SUB-COMPONENT: "vs last week" Comparison Pill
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
          className="inline-flex items-center gap-1 text-[14px] font-bold text-[#8B5E3C]"
        >
          <Minus className="w-3.5 h-3.5 shrink-0" />
          <span>{hasPrevData ? `${label} vs last wk` : 'No data last wk'}</span>
        </span>
      );
    }

    const isBetter = direction === 'better';
    return (
      <span
        data-testid={testId}
        data-trend={isBetter ? 'better' : 'worse'}
        className={`inline-flex items-center gap-1 text-[14px] font-extrabold ${
          isBetter ? 'text-[#2F6B3A]' : 'text-[#9B2C20]'
        }`}
      >
        {isBetter ? (
          <ArrowUpRight className="w-4 h-4 shrink-0 stroke-[2.6]" />
        ) : (
          <ArrowDownRight className="w-4 h-4 shrink-0 stroke-[2.6]" />
        )}
        <span>{label} vs last wk</span>
      </span>
    );
  }
);
VsLastWeekPill.displayName = 'VsLastWeekPill';

// ============================================================================
// SUB-TAB 1: SUMMARY (5 Big Summary Cards + 7-Day Strip + Week Equity Curve)
// ============================================================================
interface SummarySubTabProps {
  analytics: WeekAnalytics;
  latestWeekWithTradesIso: string | null;
  onJumpToDayReview: (dateIso: string) => void;
  onJumpToWeek: (weekStartIso: string) => void;
  onJumpToImprove: () => void;
}

const SummarySubTab: React.FC<SummarySubTabProps> = React.memo(
  ({
    analytics,
    latestWeekWithTradesIso,
    onJumpToDayReview,
    onJumpToWeek,
    onJumpToImprove,
  }) => {
    const [equityMode, setEquityMode] = useState<'trade' | 'day'>('trade');
    const { summary, prevSummary, hasPrevWeekData } = analytics;

    // 1. Net P&L
    const pnlDiff =
      Math.round((summary.netPnl - prevSummary.netPnl) * 100) / 100;
    const pnlTrend: 'better' | 'worse' | 'equal' =
      pnlDiff > 0.01 ? 'better' : pnlDiff < -0.01 ? 'worse' : 'equal';

    // 2. Win Rate
    const wrDiff =
      Math.round((summary.winRate - prevSummary.winRate) * 10) / 10;
    const wrTrend: 'better' | 'worse' | 'equal' =
      wrDiff > 0.05 ? 'better' : wrDiff < -0.05 ? 'worse' : 'equal';

    // 3. Trades (and over-limit count)
    const overDiff = summary.overTradesCount - prevSummary.overTradesCount;
    const tradesTrend: 'better' | 'worse' | 'equal' =
      overDiff < 0 ? 'better' : overDiff > 0 ? 'worse' : 'equal';

    // 4. Avg Discipline Score
    const scoreDiff =
      summary.avgDisciplineScore - prevSummary.avgDisciplineScore;
    const scoreTrend: 'better' | 'worse' | 'equal' =
      scoreDiff > 0 ? 'better' : scoreDiff < 0 ? 'worse' : 'equal';

    // 5. Rule-broken days (out of days traded)
    const brokenDaysDiff =
      summary.ruleBrokenDaysCount - prevSummary.ruleBrokenDaysCount;
    const brokenDaysTrend: 'better' | 'worse' | 'equal' =
      brokenDaysDiff < 0 ? 'better' : brokenDaysDiff > 0 ? 'worse' : 'equal';

    const equityChartPoints = useMemo(() => {
      if (equityMode === 'trade') {
        if (analytics.equityCurveByTrade.length === 0) return [];
        return [
          { label: 'Start', cumulativePnl: 0 },
          ...analytics.equityCurveByTrade.map((pt) => ({
            label: pt.label,
            cumulativePnl: Math.round(pt.cumulativePnl),
            dayStartLabel: pt.isFirstTradeOfDay ? pt.weekdayShort : '',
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
      <div
        data-testid="week-subtab-panel-summary"
        className="week-subtab-body flex-1 min-h-0 flex flex-col gap-3 overflow-hidden"
      >
        {/* Empty Week Friendly Banner (still allows jumping to IMPROVE to write reflection) */}
        {!analytics.hasAnyTrades && (
          <div
            data-testid="week-empty-state-banner"
            className="px-4 py-3 rounded-2xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3 shrink-0"
          >
            <div>
              <div className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C]">
                No trades logged for{' '}
                {formatWeekRangeLabel(analytics.weekStartIso)}
              </div>
              <p className="text-[16px] font-bold text-[#5C3D2E] m-0">
                You can still write your weekly reflection on IMPROVE, or jump
                to your last active week.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="week-empty-write-reflection-btn"
                onClick={onJumpToImprove}
                className="touch-btn px-3.5 py-2 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#2F6B3A] cursor-pointer"
              >
                Write weekly reflection
              </button>
              {latestWeekWithTradesIso &&
                latestWeekWithTradesIso !== analytics.weekStartIso && (
                  <button
                    type="button"
                    data-testid="week-empty-banner-jump-btn"
                    onClick={() => onJumpToWeek(latestWeekWithTradesIso)}
                    className="touch-btn px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] cursor-pointer"
                  >
                    Last week with trades (
                    {formatShortMonthDay(latestWeekWithTradesIso)})
                  </button>
                )}
            </div>
          </div>
        )}

        {/* 1. ONLY 5 BIG SUMMARY CARDS */}
        <div
          data-testid="week-summary-cards-grid"
          className="week-5-summary-cards-grid shrink-0"
        >
          {/* Card 1: Net P&L */}
          <div
            data-testid="week-card-net-pnl"
            className={`px-3.5 py-2.5 rounded-2xl border-2 border-[#8B5E3C] flex flex-col justify-between gap-1 ${
              summary.netPnl > 0
                ? 'bg-[#BFE3C0]/80'
                : summary.netPnl < 0
                  ? 'bg-[#F5B8B0]/75'
                  : 'bg-[#FFFDF7]'
            }`}
          >
            <span className="text-[16px] font-bold text-[#8B5E3C]">
              Net P&amp;L
            </span>
            <div
              data-testid="week-card-net-pnl-value"
              className={`text-[22px] xl:text-[24px] font-extrabold leading-tight ${
                summary.netPnl > 0
                  ? 'text-[#2F6B3A]'
                  : summary.netPnl < 0
                    ? 'text-[#9B2C20]'
                    : 'text-[#5C3D2E]'
              }`}
            >
              {formatCurrency(summary.netPnl, true)}{' '}
              <span className="text-[16px]">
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

          {/* Card 2: Win Rate */}
          <div
            data-testid="week-card-winrate"
            className="px-3.5 py-2.5 rounded-2xl bg-[#F2D29B]/80 border-2 border-[#8B5E3C] flex flex-col justify-between gap-1"
          >
            <span className="text-[16px] font-bold text-[#8B5E3C]">
              Win Rate
            </span>
            <div
              data-testid="week-card-winrate-value"
              className="text-[22px] xl:text-[24px] font-extrabold text-[#5C3D2E] leading-tight"
            >
              {summary.winRate.toFixed(0)}%{' '}
              <span className="text-[16px] font-bold text-[#8B5E3C]">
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

          {/* Card 3: Trades (and over-limit count) */}
          <div
            data-testid="week-card-trades"
            className="px-3.5 py-2.5 rounded-2xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-col justify-between gap-1"
          >
            <span className="text-[16px] font-bold text-[#8B5E3C]">
              Trades &amp; Limit
            </span>
            <div
              data-testid="week-card-trades-value"
              className="text-[20px] xl:text-[22px] font-extrabold text-[#5C3D2E] leading-tight"
            >
              {summary.tradesCount}{' '}
              {summary.tradesCount === 1 ? 'trade' : 'trades'}{' '}
              <span
                className={`text-[15px] font-extrabold ${
                  summary.overTradesCount > 0
                    ? 'text-[#9B2C20]'
                    : 'text-[#2F6B3A]'
                }`}
              >
                ({summary.overTradesCount} over limit)
              </span>
            </div>
            <VsLastWeekPill
              testId="week-card-trades-trend"
              hasPrevData={hasPrevWeekData}
              direction={tradesTrend}
              label={`${overDiff > 0 ? `+${overDiff}` : overDiff} over-trades`}
            />
          </div>

          {/* Card 4: Avg Discipline Score */}
          <div
            data-testid="week-card-discipline"
            className="px-3.5 py-2.5 rounded-2xl bg-[#BFE3C0] border-2 border-[#8B5E3C] flex flex-col justify-between gap-1"
          >
            <span className="text-[16px] font-bold text-[#2F6B3A]">
              Avg Discipline Score
            </span>
            <div
              data-testid="week-card-discipline-value"
              className="text-[22px] xl:text-[24px] font-extrabold text-[#2F6B3A] leading-tight"
            >
              {summary.activeDaysCount > 0
                ? `${summary.avgDisciplineScore} / 100`
                : 'â€” / 100'}
            </div>
            <VsLastWeekPill
              testId="week-card-discipline-trend"
              hasPrevData={hasPrevWeekData}
              direction={scoreTrend}
              label={`${scoreDiff > 0 ? '+' : ''}${scoreDiff} pts`}
            />
          </div>

          {/* Card 5: Rule-broken days (out of days traded) */}
          <div
            data-testid="week-card-rule-broken-days"
            className="px-3.5 py-2.5 rounded-2xl bg-[#F8D0CC] border-2 border-[#8B5E3C] flex flex-col justify-between gap-1"
          >
            <span className="text-[16px] font-bold text-[#9B2C20]">
              Rule-broken Days
            </span>
            <div
              data-testid="week-card-rule-broken-days-value"
              className="text-[20px] xl:text-[22px] font-extrabold text-[#9B2C20] leading-tight"
            >
              {summary.ruleBrokenDaysCount} of {summary.activeDaysCount}{' '}
              <span className="text-[15px] font-bold text-[#5C3D2E]">
                days traded
              </span>
            </div>
            <VsLastWeekPill
              testId="week-card-rule-broken-days-trend"
              hasPrevData={hasPrevWeekData}
              direction={brokenDaysTrend}
              label={`${brokenDaysDiff > 0 ? `+${brokenDaysDiff}` : brokenDaysDiff} broken days`}
            />
          </div>
        </div>

        {/* 2. BOTTOM SPLIT: 7-Day Strip (Left) + Week Equity Curve Chart (Right) â€” fills remaining screen height */}
        <div className="week-summary-bottom-split flex-1 min-h-0">
          {/* LEFT: 7-Day Strip (Mon-Sun) â€” Click a day to jump to DAY REVIEW for that day */}
          <section
            aria-label="Week days strip"
            data-testid="week-days-strip-card"
            className="paper-sheet p-3 flex flex-col min-h-0 h-full overflow-hidden"
          >
            <div className="px-3.5 py-2 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                7-DAY STRIP (MON â€“ SUN)
              </h2>
              <span className="text-[15px] font-extrabold text-[#5C3D2E]">
                Click any day to open DAY REVIEW
              </span>
            </div>

            <div className="mt-2.5 flex-1 min-h-0 panel-scroll flex flex-col justify-between gap-1.5">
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
                    onClick={() => onJumpToDayReview(dayItem.dateIso)}
                    className={`touch-btn w-full px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer transition-transform ${
                      dayItem.hasTrades
                        ? 'flex-1 min-h-[56px] py-1.5'
                        : 'flex-[0.4] min-h-[40px] py-1'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-full border-2 border-[#8B5E3C] flex items-center justify-center shrink-0 ${
                          isGreen
                            ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                            : isYellow
                              ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                              : isRed
                                ? 'bg-[#F5B8B0] text-[#9B2C20]'
                                : 'bg-[#FFFDF7] text-[#8B5E3C]'
                        }`}
                      >
                        {isGreen && <Check className="w-4 h-4 stroke-[3]" />}
                        {isYellow && (
                          <span className="text-[16px] font-extrabold leading-none">
                            ~
                          </span>
                        )}
                        {isRed && <X className="w-4 h-4 stroke-[3]" />}
                        {dayItem.status === 'empty' && (
                          <span className="text-[14px] font-bold">
                            {dayItem.dayNum}
                          </span>
                        )}
                      </div>

                      <span className="font-heading text-[17px] font-bold text-[#5C3D2E]">
                        {dayItem.weekdayShort}{' '}
                        {formatShortMonthDay(dayItem.dateIso)}
                      </span>

                      {dayItem.isBestDay && (
                        <span
                          data-testid={`week-strip-best-${dayItem.dateIso}`}
                          className="px-2.5 py-0.5 rounded-full bg-[#BFE3C0] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#2F6B3A]"
                        >
                          Best day
                        </span>
                      )}

                      {dayItem.isWorstDay && (
                        <span
                          data-testid={`week-strip-worst-${dayItem.dateIso}`}
                          className="px-2.5 py-0.5 rounded-full bg-[#F5B8B0] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#9B2C20]"
                        >
                          Worst day
                        </span>
                      )}

                      {dayItem.chartsCount > 0 && (
                        <span
                          data-testid={`week-strip-charts-${dayItem.dateIso}`}
                          className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1"
                        >
                          <Camera className="w-3.5 h-3.5 text-[#8B5E3C]" />
                          <span>{dayItem.chartsCount}</span>
                        </span>
                      )}
                    </div>

                    {dayItem.topMistakes.length > 0 && (
                      <div
                        data-testid={`week-strip-mistakes-${dayItem.dateIso}`}
                        className="flex flex-wrap items-center gap-1 min-w-0 flex-1 justify-center"
                      >
                        {dayItem.topMistakes.slice(0, 3).map((m) => (
                          <span
                            key={m.tag}
                            className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[13px] font-extrabold ${
                              m.isMinor
                                ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                : 'bg-[#F8D0CC] text-[#9B2C20]'
                            }`}
                          >
                            {m.tag}
                          </span>
                        ))}
                        {dayItem.topMistakes.length > 3 && (
                          <span className="text-[13px] font-extrabold text-[#5C3D2E]">
                            +{dayItem.topMistakes.length - 3}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-3 shrink-0">
                      {dayItem.hasTrades ? (
                        <>
                          <span className="text-[16px] font-bold text-[#5C3D2E]">
                            {dayItem.tradesCount}{' '}
                            {dayItem.tradesCount === 1 ? 'trade' : 'trades'} â€¢{' '}
                            <strong className="text-[#8B5E3C]">
                              Score {dayItem.disciplineScore}
                            </strong>
                          </span>
                          <span
                            className={`px-2.5 py-1 rounded-xl border-2 border-[#8B5E3C] text-[16px] font-extrabold min-w-[96px] text-center ${
                              dayItem.pnl >= 0
                                ? 'bg-[#BFE3C0]/80 text-[#2F6B3A]'
                                : 'bg-[#F5B8B0]/80 text-[#9B2C20]'
                            }`}
                          >
                            {formatCurrency(dayItem.pnl, true)}
                          </span>
                        </>
                      ) : (
                        <span className="text-[16px] font-bold text-[#8B5E3C]">
                          No trades
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* RIGHT: One Compact Chart â€” Week Equity Curve */}
          <section
            aria-label="Equity curve this week"
            data-testid="week-equity-curve-card"
            className="paper-sheet p-3 flex flex-col min-h-0 h-full overflow-hidden"
          >
            <div className="px-3.5 py-2 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#2F6B3A] m-0">
                WEEK EQUITY CURVE
              </h2>

              <div className="inline-flex rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] p-0.5 gap-0.5">
                <button
                  type="button"
                  data-testid="week-equity-mode-trade"
                  onClick={() => setEquityMode('trade')}
                  className={`px-3 py-1 rounded-lg text-[14px] font-extrabold cursor-pointer ${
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
                  className={`px-3 py-1 rounded-lg text-[14px] font-extrabold cursor-pointer ${
                    equityMode === 'day'
                      ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                      : 'text-[#5C3D2E]'
                  }`}
                >
                  By day
                </button>
              </div>
            </div>

            <div className="mt-2.5 flex-1 min-h-[260px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] p-3 flex flex-col">
              {equityChartPoints.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-[17px] font-bold text-[#8B5E3C] text-center">
                  No trades logged for this week yet.
                </div>
              ) : (
                <div className="flex-1 w-full min-h-[230px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={equityChartPoints}
                      margin={{ top: 18, right: 24, left: 12, bottom: 12 }}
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
                          fontSize: 15,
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
                          fontSize: 15,
                          fontWeight: 700,
                        }}
                        width={76}
                      />
                      {equityMode === 'trade' &&
                        equityChartPoints
                          .filter(
                            (pt) =>
                              (pt as { dayStartLabel?: string }).dayStartLabel
                          )
                          .map((pt) => (
                            <ReferenceLine
                              key={`div-${pt.label}`}
                              x={pt.label}
                              stroke="rgba(139, 94, 60, 0.35)"
                              strokeDasharray="2 4"
                              label={{
                                value: (pt as { dayStartLabel?: string })
                                  .dayStartLabel,
                                position: 'insideTopLeft',
                                fill: '#8B5E3C',
                                fontSize: 13,
                                fontWeight: 800,
                              }}
                            />
                          ))}
                      <ReferenceLine
                        y={0}
                        stroke="#8B5E3C"
                        strokeDasharray="4 4"
                        strokeWidth={2}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          borderColor: '#8B5E3C',
                          borderWidth: '2px',
                          borderRadius: '12px',
                          fontSize: '16px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                        formatter={(val: number) => [
                          formatWholeDollarsSigned(val),
                          'Cumulative P&L',
                        ]}
                      />
                      <Line
                        type="linear"
                        dataKey="cumulativePnl"
                        stroke="#2F6B3A"
                        strokeWidth={3.5}
                        dot={{
                          r: 5.5,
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

              {/* Compact Worst Losing Sequence Footer inside Equity Curve card */}
              <div
                data-testid="week-worst-losing-sequence"
                className="mt-2 px-3 py-2 rounded-xl bg-[#F0DED4]/85 border border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] shrink-0"
              >
                <strong className="text-[#9B2C20]">Losing sequence:</strong>{' '}
                {analytics.worstLosingSequence.summaryLine}
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }
);
SummarySubTab.displayName = 'SummarySubTab';

// ============================================================================
// SHARED: Trade-with-charts row (used in DAY REVIEW and expanded MISTAKES rows)
// ============================================================================
interface TradeWithChartsRowProps {
  trade: TradeEntry;
  tradeIndex: number;
  dateIso: string;
  effectiveTags: MistakeTag[];
  showDate?: boolean;
  onOpenWeekChartViewer: (
    tradeId: string,
    slot: 'entry' | 'result',
    dateIso: string
  ) => void;
  onUpdateTradeForDate?: (
    dateIso: string,
    tradeId: string,
    patch: Partial<TradeEntry>
  ) => void;
  onOpenDay?: (dateIso: string) => void;
  testId?: string;
}

const TradeWithChartsRow: React.FC<TradeWithChartsRowProps> = React.memo(
  ({
    trade,
    tradeIndex,
    dateIso,
    effectiveTags,
    showDate,
    onOpenWeekChartViewer,
    onUpdateTradeForDate,
    onOpenDay,
    testId,
  }) => {
    const isWin = trade.outcome >= 0;
    const tradeR = calculateTradeR(trade);
    const orderedCharts = [...(trade.charts || [])].sort((a, b) =>
      a.slot === 'entry' ? -1 : b.slot === 'entry' ? 1 : 0
    );
    const reviewNote = (trade.reviewNote || '').trim();
    const hasTwo = orderedCharts.length >= 2;
    const hasOne = orderedCharts.length === 1;

    const toggleReason = (chip: string) => {
      if (!onUpdateTradeForDate) return;
      const parts = reviewNote
        ? reviewNote
            .split(/\s*[,;]\s*/)
            .map((p) => p.trim())
            .filter(Boolean)
        : [];
      const has = parts.some((p) => p.toLowerCase() === chip.toLowerCase());
      const next = has
        ? parts.filter((p) => p.toLowerCase() !== chip.toLowerCase())
        : [...parts, chip];
      onUpdateTradeForDate(dateIso, trade.id, { reviewNote: next.join(', ') });
    };

    const thumbs = orderedCharts.map((chart) => (
      <WeekChartThumbnail
        key={`${trade.id}-${chart.slot}`}
        chart={chart}
        pair={trade.asset}
        tradeNumber={tradeIndex + 1}
        outcome={trade.outcome}
        mistakeTags={effectiveTags}
        testId={`${testId || 'trade-row'}-thumb-${trade.id}-${chart.slot}`}
        onClick={() => onOpenWeekChartViewer(trade.id, chart.slot, dateIso)}
      />
    ));

    const details = (
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {showDate && (
            <span className="px-2.5 py-0.5 rounded-lg bg-[#F0DED4] border border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E]">
              {WEEKDAY_SHORT_NAMES[(new Date(dateIso + 'T00:00:00').getDay() + 6) % 7]}{' '}
              {formatShortMonthDay(dateIso)}
            </span>
          )}
          <span className="px-2.5 py-0.5 rounded-lg bg-[#DCEEF2] border border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E]">
            #{tradeIndex + 1} {trade.asset}
          </span>
          <span className="px-2 py-0.5 rounded-lg bg-[#F0DED4] border border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E]">
            {trade.session}
          </span>
          <span className="text-[16px] font-bold text-[#8B5E3C]">
            Risk: {formatCurrency(trade.riskAmount)} ({trade.riskPercent}%)
          </span>
          <span
            className={`px-2.5 py-0.5 rounded-xl border-2 border-[#8B5E3C] text-[16px] font-extrabold ${
              isWin
                ? 'bg-[#BFE3C0]/80 text-[#2F6B3A]'
                : 'bg-[#F5B8B0]/80 text-[#9B2C20]'
            }`}
          >
            {formatCurrency(trade.outcome, true)} ({formatRMultiple(tradeR)})
          </span>
          {onOpenDay && (
            <button
              type="button"
              onClick={() => onOpenDay(dateIso)}
              className="px-2.5 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Open day</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {effectiveTags.length === 0 ? (
            <span className="px-2.5 py-0.5 rounded-full bg-[#BFE3C0]/60 border border-[#8B5E3C] text-[15px] font-extrabold text-[#2F6B3A]">
              Clean trade
            </span>
          ) : (
            effectiveTags.map((tag) => (
              <span
                key={tag}
                className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[15px] font-extrabold ${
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

        {trade.notes && (
          <p className="text-[16px] font-semibold text-[#5C3D2E] m-0">
            &ldquo;{trade.notes}&rdquo;
          </p>
        )}

        {(reviewNote || onUpdateTradeForDate) && (
          <div
            data-testid={`${testId || 'trade-row'}-review-${trade.id}`}
            className="p-2 rounded-xl bg-[#DCEEF2]/55 border border-[#8B5E3C]/70 space-y-1"
          >
            <div className="text-[15px] font-extrabold text-[#8B5E3C]">
              Review:{' '}
              <span className="text-[16px] font-bold text-[#5C3D2E]">
                {reviewNote || 'No review note yet'}
              </span>
            </div>
            {onUpdateTradeForDate && (
              <div className="flex flex-wrap gap-1">
                {QUICK_REVIEW_REASON_CHIPS.map((chip) => {
                  const active = reviewNote
                    .toLowerCase()
                    .includes(chip.toLowerCase());
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => toggleReason(chip)}
                      className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[14px] font-bold cursor-pointer ${
                        active
                          ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                          : 'bg-[#FFFDF7] text-[#5C3D2E]'
                      }`}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );

    return (
      <div
        data-testid={testId}
        className="p-2.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C]"
      >
        {hasOne ? (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
            <div className="sm:col-span-7 min-w-0">{details}</div>
            <div className="sm:col-span-5 min-w-0">{thumbs}</div>
          </div>
        ) : (
          <div className="space-y-2">
            {details}
            {hasTwo && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {thumbs}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);
TradeWithChartsRow.displayName = 'TradeWithChartsRow';

// ============================================================================
// SUB-TAB 2: DAY REVIEW (Mon-Sun Strip + Left Trades & Large Thumbnails + Right Day Score/Lesson/Emotion/Audit + "Charts only" Toggle)
// ============================================================================
interface DayReviewSubTabProps {
  analytics: WeekAnalytics;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  selectedDayIso: string;
  onSelectDayIso: (dateIso: string) => void;
  onOpenOnToday: (dateIso: string) => void;
  onOpenWeekChartViewer: (
    tradeId: string,
    slot: 'entry' | 'result',
    dateIso: string
  ) => void;
  onUpdateTradeForDate: (
    dateIso: string,
    tradeId: string,
    patch: Partial<TradeEntry>
  ) => void;
}

const DayReviewSubTab: React.FC<DayReviewSubTabProps> = React.memo(
  ({
    analytics,
    daysMap,
    settings,
    selectedDayIso,
    onSelectDayIso,
    onOpenOnToday,
    onOpenWeekChartViewer,
    onUpdateTradeForDate,
  }) => {
    const [chartsOnlyMode, setChartsOnlyMode] = useState<boolean>(false);

    const dayRecord =
      daysMap[selectedDayIso] || createEmptyDay(selectedDayIso);
    const dayEval = useMemo(
      () => evaluateDayDiscipline(dayRecord, settings),
      [dayRecord, settings]
    );
    const dayTotals = useMemo(
      () => calculateDayTotals(dayRecord),
      [dayRecord]
    );
    const effectiveAudit = useMemo(
      () => getEffectiveAuditAnswers(dayRecord, settings),
      [dayRecord, settings]
    );

    const trades = dayRecord.trades || [];
    const dayChartsCount = trades.reduce(
      (sum, t) => sum + (t.charts?.length || 0),
      0
    );

    const emotionsList = useMemo(() => {
      const list: string[] = [...(dayRecord.audit?.emotions || [])];
      const custom = (dayRecord.audit?.customEmotion || '').trim();
      if (custom && !list.includes(custom)) {
        list.push(custom);
      }
      return list;
    }, [dayRecord.audit]);

    const lessonText = (dayRecord.audit?.keyLesson || '').trim();

    return (
      <div
        data-testid="week-subtab-panel-day-review"
        className="week-subtab-body flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden"
      >
        {/* Top Mon-Sun Day Strip + "Charts only" Toggle */}
        <div className="paper-sheet p-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Choose day to review"
            data-testid="day-review-strip"
            className="grid grid-cols-7 gap-1.5 w-full xl:flex-1"
          >
            {analytics.daysStrip.map((d) => {
              const isSelected = d.dateIso === selectedDayIso;
              const isGreen = d.status === 'green';
              const isYellow = d.status === 'yellow';
              const isRed = d.status === 'red';

              return (
                <button
                  key={d.dateIso}
                  type="button"
                  role="tab"
                  data-testid={`day-review-tile-${d.dateIso}`}
                  aria-selected={isSelected}
                  onClick={() => onSelectDayIso(d.dateIso)}
                  className={`touch-btn px-1.5 sm:px-2 py-1.5 rounded-xl border-2 flex flex-col items-center justify-between gap-0.5 overflow-hidden cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#F2D29B] border-[#8B5E3C] ring-2 ring-[#8B5E3C]'
                      : 'bg-[#FFFBF2] border-[#8B5E3C]/65'
                  }`}
                >
                  <div className="flex items-center gap-1 max-w-full">
                    <span className="font-heading text-[14px] sm:text-[15px] font-bold text-[#5C3D2E] whitespace-nowrap">
                      {d.weekdayShort} {d.dayNum}
                    </span>
                    <span
                      className={`w-4 h-4 rounded-full border border-[#8B5E3C] flex items-center justify-center text-[10px] font-extrabold shrink-0 ${
                        isGreen
                          ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                          : isYellow
                            ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                            : isRed
                              ? 'bg-[#F5B8B0] text-[#9B2C20]'
                              : 'bg-[#FFFDF7] text-[#8B5E3C]'
                      }`}
                    >
                      {isGreen ? 'âœ“' : isYellow ? '~' : isRed ? 'âœ•' : ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-1 text-[12.5px] sm:text-[13px] font-extrabold max-w-full">
                    <span
                      className={`truncate ${
                        !d.hasTrades
                          ? 'text-[#8B5E3C]'
                          : d.pnl >= 0
                            ? 'text-[#2F6B3A]'
                            : 'text-[#9B2C20]'
                      }`}
                    >
                      {d.hasTrades ? formatWholeDollarsSigned(d.pnl) : 'â€”'}
                    </span>
                    {d.chartsCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[11px] text-[#5C3D2E] inline-flex items-center gap-0.5 shrink-0">
                        <Camera className="w-2.5 h-2.5 text-[#8B5E3C]" />
                        <span>{d.chartsCount}</span>
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Controls: "Charts only" Toggle + Open on TODAY */}
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              data-testid="day-review-charts-only-toggle"
              aria-pressed={chartsOnlyMode}
              onClick={() => setChartsOnlyMode((prev) => !prev)}
              className={`touch-btn min-w-[48px] min-h-[48px] xl:min-h-0 justify-center px-3.5 py-2 rounded-xl border-2 border-[#8B5E3C] font-heading text-[16px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                chartsOnlyMode
                  ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                  : 'bg-[#DCEEF2] text-[#5C3D2E]'
              }`}
            >
              {chartsOnlyMode ? (
                <>
                  <LayoutList className="w-4 h-4" />
                  <span className="hidden xl:inline">Trades &amp; review</span>
                </>
              ) : (
                <>
                  <Grid className="w-4 h-4" />
                  <span className="hidden xl:inline">Charts only ({dayChartsCount})</span><span className="xl:hidden text-[14px]">{dayChartsCount}</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="day-review-open-today-btn"
              onClick={() => onOpenOnToday(selectedDayIso)}
              className="touch-btn min-w-[48px] min-h-[48px] xl:min-h-0 justify-center px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span className="hidden xl:inline">Open on TODAY</span>
              <ExternalLink className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* CONTACT SHEET MODE ("Charts only" toggle active) */}
        {chartsOnlyMode ? (
          <section
            aria-label="Day charts contact sheet"
            data-testid="day-review-contact-sheet"
            className="paper-sheet p-3.5 flex-1 min-h-0 panel-scroll space-y-3"
          >
            <div className="px-3.5 py-2 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                {formatReadableDate(selectedDayIso)} â€” CONTACT SHEET (
                {dayChartsCount} {dayChartsCount === 1 ? 'CHART' : 'CHARTS'})
              </h2>
              <span className="text-[16px] font-extrabold text-[#5C3D2E]">
                {trades.some((t) => (t.charts?.length || 0) >= 2)
                  ? 'Entry & Result side by side â€¢ Click any chart to open the viewer'
                  : 'Click any chart to open the viewer'}
              </span>
            </div>

            {trades.length === 0 ? (
              <div
                data-testid="day-review-no-trades"
                className="py-12 text-center text-[18px] font-extrabold text-[#8B5E3C]"
              >
                No trades this day
              </div>
            ) : dayChartsCount === 0 ? (
              <div className="py-12 text-center text-[17px] font-bold text-[#8B5E3C]">
                No charts attached to trades on{' '}
                {formatReadableDate(selectedDayIso)}.
              </div>
            ) : (
              <div className="week-contact-large-grid">
                {trades.map((trade, idx) => {
                  const effectiveTags = getEffectiveTradeMistakes(
                    trade,
                    idx,
                    dayRecord,
                    settings
                  );
                  const orderedCharts = [...(trade.charts || [])].sort((a, b) =>
                    a.slot === 'entry' ? -1 : b.slot === 'entry' ? 1 : 0
                  );
                  return orderedCharts.map((chart) => (
                    <WeekChartThumbnail
                      key={`${trade.id}-${chart.slot}`}
                      chart={chart}
                      pair={trade.asset}
                      tradeNumber={idx + 1}
                      outcome={trade.outcome}
                      mistakeTags={effectiveTags}
                      testId={`contact-sheet-thumb-${trade.id}-${chart.slot}`}
                      onClick={() =>
                        onOpenWeekChartViewer(
                          trade.id,
                          chart.slot,
                          selectedDayIso
                        )
                      }
                    />
                  ));
                })}
              </div>
            )}
          </section>
        ) : (
          /* DEFAULT 2-PANEL SPLIT: Left = Day's Trades & Thumbnails, Right = Day's Score, Status, Lesson, Emotion & Review Answers */
          <div className="week-2panel-split flex-1 min-h-0">
            {/* LEFT PANEL: That day's trades as compact rows + their large 16:10 thumbnails under each trade */}
            <section
              aria-label="Day trades and charts"
              data-testid="day-review-trades-panel"
              className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
            >
              <div className="px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                  TRADES ON {formatReadableDate(selectedDayIso)} (
                  {trades.length})
                </h2>
                <span
                  className={`text-[17px] font-extrabold ${
                    dayTotals.totalPnl >= 0
                      ? 'text-[#2F6B3A]'
                      : 'text-[#9B2C20]'
                  }`}
                >
                  {formatCurrency(dayTotals.totalPnl, true)} (
                  {formatRMultiple(dayTotals.totalR)})
                </span>
              </div>

              {trades.length === 0 ? (
                <div
                  data-testid="day-review-no-trades"
                  className="flex-1 min-h-[200px] flex items-center justify-center rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/60 text-[18px] font-extrabold text-[#8B5E3C]"
                >
                  No trades this day
                </div>
              ) : (
                <div className="space-y-2.5">
                  {trades.map((trade, idx) => (
                    <TradeWithChartsRow
                      key={trade.id}
                      trade={trade}
                      tradeIndex={idx}
                      dateIso={selectedDayIso}
                      effectiveTags={getEffectiveTradeMistakes(
                        trade,
                        idx,
                        dayRecord,
                        settings
                      )}
                      testId={`day-review-trade-card-${idx + 1}`}
                      onOpenWeekChartViewer={onOpenWeekChartViewer}
                      onUpdateTradeForDate={onUpdateTradeForDate}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* RIGHT PANEL: That day's Score, Status, Lesson for tomorrow, Emotion, and End-of-Day Review answers */}
            <aside
              aria-label="Day discipline and review summary"
              data-testid="day-review-audit-panel"
              className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
            >
              <div className="px-3.5 py-2 rounded-xl bg-[#E8E0A9] border-2 border-[#8B5E3C] shrink-0">
                <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                  DAY SCORE &amp; REVIEW
                </h2>
              </div>

              {/* 1. Score & Status Card */}
              <div
                data-testid="day-review-score-card"
                className={`p-3.5 rounded-2xl border-2 border-[#8B5E3C] flex items-center justify-between gap-3 ${
                  dayEval.status === 'green'
                    ? 'bg-[#BFE3C0]/75 text-[#2F6B3A]'
                    : dayEval.status === 'yellow'
                      ? 'bg-[#F7E2A0]/80 text-[#5C3D2E]'
                      : dayEval.status === 'red'
                        ? 'bg-[#F5B8B0]/75 text-[#9B2C20]'
                        : 'bg-[#FFFBF2] text-[#8B5E3C]'
                }`}
              >
                <div>
                  <div className="font-heading text-[16px] font-bold uppercase">
                    Discipline Status
                  </div>
                  <div className="text-[20px] font-extrabold">
                    {dayEval.status === 'green'
                      ? 'Clean Day âœ“'
                      : dayEval.status === 'yellow'
                        ? 'Almost Clean (~)'
                        : dayEval.status === 'red'
                          ? 'Rule Broken âœ•'
                          : 'No Activity'}
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-[15px] font-bold">Discipline Score</div>
                  <div className="text-[24px] font-extrabold leading-none">
                    {dayEval.isEmpty ? 'â€”' : `${dayEval.score} / 100`}
                  </div>
                </div>
              </div>

              {/* 1b. WHY THIS SCORE? (same shared breakdown as the TODAY "Why?" popover) */}
              {!dayEval.isEmpty && (
                <div
                  data-testid="day-review-why-score"
                  className="p-3.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5 shrink-0"
                >
                  <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
                    WHY THIS SCORE?
                  </h3>
                  <div className="flex items-center justify-between text-[16px] font-bold text-[#5C3D2E]">
                    <span>Start</span>
                    <span>{dayEval.breakdown.base}</span>
                  </div>
                  {dayEval.breakdown.items
                    .filter((it) => it.points !== 0)
                    .map((it) => (
                      <div
                        key={it.key}
                        className="flex items-start justify-between gap-2 text-[16px] font-bold text-[#5C3D2E]"
                      >
                        <span>{it.detail || it.label}</span>
                        <span className="text-[#9B2C20] font-extrabold shrink-0">
                          {it.points}
                        </span>
                      </div>
                    ))}
                  <div className="flex items-center justify-between pt-1 border-t border-[#8B5E3C]/50 text-[17px] font-extrabold text-[#5C3D2E]">
                    <span>Final score</span>
                    <span>{dayEval.score} / 100</span>
                  </div>
                  {dayEval.status === 'red' && (
                    <p className="text-[15px] font-bold text-[#9B2C20] m-0">
                      Rule broken: at least one major rule was not followed.
                    </p>
                  )}
                </div>
              )}

              {/* 2. End-of-Day Review Answers */}
              <div
                data-testid="day-review-eod-answers"
                className="p-3.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-2"
              >
                <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
                  END-OF-DAY REVIEW ANSWERS
                </h3>

                {[
                  {
                    label: `Stuck to max ${dayEval.maxTradesLimit} trades`,
                    ok: effectiveAudit.stuckToMaxTrades,
                  },
                  {
                    label: `Respected ${settings.maxRiskPercent}% risk cap`,
                    ok: effectiveAudit.respectedRiskCap,
                  },
                  {
                    label: 'Traded inside London / NY windows',
                    ok: effectiveAudit.executedInAllowedWindows,
                  },
                ].map((q) => (
                  <div
                    key={q.label}
                    className="px-3 py-2 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/75 flex items-center justify-between gap-2 text-[16px] font-bold text-[#5C3D2E]"
                  >
                    <span>{q.label}</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[15px] font-extrabold ${
                        dayEval.isEmpty
                          ? 'bg-[#FFFBF2] text-[#8B5E3C]'
                          : q.ok
                            ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                            : 'bg-[#F5B8B0] text-[#9B2C20]'
                      }`}
                    >
                      {dayEval.isEmpty ? 'â€”' : q.ok ? 'Yes âœ“' : 'No âœ•'}
                    </span>
                  </div>
                ))}
              </div>

              {/* 3. Emotion / Feelings */}
              <div
                data-testid="day-review-emotions"
                className="p-3.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-2"
              >
                <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
                  EMOTIONS &amp; FEELINGS
                </h3>
                {emotionsList.length === 0 ? (
                  <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                    No feelings logged for this day.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {emotionsList.map((em) => (
                      <span
                        key={em}
                        className="px-3 py-1 rounded-full bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E]"
                      >
                        {em}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. Lesson for Tomorrow */}
              <div
                data-testid="day-review-lesson"
                className="p-3.5 rounded-2xl bg-[#E8E0A9]/55 border-2 border-[#8B5E3C] space-y-1.5 shrink-0"
              >
                <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
                  LESSON FOR TOMORROW
                </h3>
                {lessonText ? (
                  <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-relaxed whitespace-pre-line">
                    {lessonText}
                  </p>
                ) : (
                  <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                    No lesson written for this day.
                  </p>
                )}
              </div>
              {/* 5. REVIEW NOTES (saved review notes and reasons of this day's trades) */}
              <div
                data-testid="day-review-notes-card"
                className="p-3.5 rounded-2xl bg-[#DCEEF2]/55 border-2 border-[#8B5E3C] space-y-1.5 shrink-0"
              >
                <h3 className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C] m-0">
                  REVIEW NOTES
                </h3>
                {trades.filter((t) => (t.reviewNote || '').trim()).length ===
                0 ? (
                  <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                    No review notes saved for this day.
                  </p>
                ) : (
                  trades.map((t, i) =>
                    (t.reviewNote || '').trim() ? (
                      <div
                        key={t.id}
                        className="text-[16px] font-bold text-[#5C3D2E]"
                      >
                        <span className="px-2 py-0.5 mr-1.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold">
                          #{i + 1} {t.asset}
                        </span>
                        {t.reviewNote}
                      </div>
                    ) : null
                  )
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
    );
  }
);
DayReviewSubTab.displayName = 'DayReviewSubTab';

// ============================================================================
// SUB-TAB 3: MISTAKES (ONE list sorted by cost + ONE merged horizontal bar chart showing count & cost together)
// ============================================================================
interface MistakesSubTabProps {
  analytics: WeekAnalytics;
  onSelectDate: (dateIso: string) => void;
  onOpenWeekChartViewer: (
    tradeId: string,
    slot: 'entry' | 'result',
    dateIso: string
  ) => void;
  onUpdateTradeForDate: (
    dateIso: string,
    tradeId: string,
    patch: Partial<TradeEntry>
  ) => void;
}

const MistakesSubTab: React.FC<MistakesSubTabProps> = React.memo(
  ({ analytics, onSelectDate, onOpenWeekChartViewer, onUpdateTradeForDate }) => {
    // Rows are collapsed by default; sorted by cost (most costly / most negative P&L first)
    const [expandedTag, setExpandedTag] = useState<string | null>(null);

    useEffect(() => {
      setExpandedTag(null);
    }, [analytics.weekStartIso]);

    // Sorted by LOST money (most money lost first); tie-break by count
    const mistakesSortedByCost = useMemo(() => {
      return [...analytics.mistakeRows].sort((a, b) => {
        if (a.lostAbs !== b.lostAbs) return b.lostAbs - a.lostAbs;
        return b.tradesCount - a.tradesCount;
      });
    }, [analytics.mistakeRows]);

    const mergedChartData = useMemo(() => {
      return mistakesSortedByCost.map((row) => ({
        tag: row.tag,
        yLabel: `${row.tag} (${row.tradesCount}x)`,
        tradesCount: row.tradesCount,
        totalPnl: row.totalPnl,
        lostAbs: row.lostAbs,
        wonAmount: row.wonAmount,
        absCostMag: Math.max(12, Math.round(row.lostAbs)),
        combinedLabel: `Lost -$${Math.round(row.lostAbs).toLocaleString('en-US')} - Won +$${Math.round(row.wonAmount).toLocaleString('en-US')} - Net ${formatWholeDollarsSigned(row.totalPnl)} - ${row.tradesCount} ${
          row.tradesCount === 1 ? 'trade' : 'trades'
        }`,
        isMinor: row.isMinor,
      }));
    }, [mistakesSortedByCost]);

    const chartHeight = Math.max(240, mergedChartData.length * 56 + 48);

    return (
      <div
        data-testid="week-subtab-panel-mistakes"
        className="week-subtab-body week-2panel-split flex-1 min-h-0"
      >
        {/* LEFT PANEL: ONE List of Mistakes This Week, Sorted by Cost (Most Costly First) */}
        <section
          aria-label="Mistakes this week"
          data-testid="week-mistakes-card"
          className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
        >
          <div className="px-3.5 py-2 rounded-xl bg-[#F8D0CC] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <h2 className="font-heading text-[18px] font-bold uppercase text-[#9B2C20] m-0">
              COMMON MISTAKES THIS WEEK (BY MONEY LOST)
            </h2>
            <span className="text-[15px] font-extrabold text-[#5C3D2E]">
              Tap a mistake to see its trades &amp; charts
            </span>
          </div>

          {!analytics.hasAnyTrades ? (
            <div
              data-testid="week-mistakes-empty-no-trades"
              className="py-10 text-center text-[17px] font-bold text-[#8B5E3C]"
            >
              No trades logged for this week yet.
            </div>
          ) : mistakesSortedByCost.length === 0 ? (
            <div
              data-testid="week-mistakes-empty-clean"
              className="p-5 rounded-2xl bg-[#BFE3C0]/70 border-2 border-[#8B5E3C] text-center text-[18px] font-extrabold text-[#2F6B3A]"
            >
              No mistakes tagged this week. Great discipline!
            </div>
          ) : (
            <div className="space-y-2.5">
              {mistakesSortedByCost.map((row) => {
                const isExpanded = expandedTag === row.tag;
                const delta = row.deltaVsLastWeek;

                return (
                  <div
                    key={row.tag}
                    data-testid={`week-mistake-row-${row.tag}`}
                    className="rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden"
                  >
                    {/* Clickable Mistake Header Row */}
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
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={`px-3 py-1 rounded-full border-2 border-[#8B5E3C] text-[16px] font-extrabold ${
                            row.isMinor
                              ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                              : 'bg-[#F5B8B0] text-[#9B2C20]'
                          }`}
                        >
                          {row.tag}
                        </span>

                        <span
                          data-testid={`week-mistake-count-${row.tag}`}
                          className="px-2.5 py-0.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E]"
                        >
                          {row.tradesCount}{' '}
                          {row.tradesCount === 1 ? 'time' : 'times'}
                        </span>

                        {row.isMostCostly && (
                          <span
                            data-testid={`week-mistake-highlight-most-costly-${row.tag}`}
                            className="px-2.5 py-0.5 rounded-lg bg-[#F8D0CC] border border-[#9B2C20] text-[13.5px] font-extrabold text-[#9B2C20]"
                          >
                            Most costly
                          </span>
                        )}

                        {row.isMostRepeated && (
                          <span
                            data-testid={`week-mistake-highlight-most-repeated-${row.tag}`}
                            className="px-2.5 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E]"
                          >
                            Most repeated
                          </span>
                        )}

                        {row.isDailyHabit && (
                          <span
                            data-testid={`week-mistake-badge-daily-habit-${row.tag}`}
                            className="px-2.5 py-0.5 rounded-full bg-[#F5B8B0] border-2 border-[#9B2C20] text-[13px] font-extrabold uppercase text-[#9B2C20]"
                          >
                            Daily habit
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <span
                          data-testid={`week-mistake-pnl-${row.tag}`}
                          className="inline-flex flex-col items-end leading-tight"
                        >
                          <span
                            data-testid={`week-mistake-lost-${row.tag}`}
                            className="px-3 py-0.5 rounded-xl border-2 border-[#8B5E3C] bg-[#F5B8B0]/80 text-[17px] font-extrabold text-[#9B2C20]"
                          >
                            Lost {row.lostAbs > 0 ? '-' : ''}$
                            {Math.round(row.lostAbs).toLocaleString('en-US')}
                          </span>
                          <span className="text-[14px] font-bold text-[#5C3D2E] mt-0.5">
                            Won +${Math.round(row.wonAmount).toLocaleString('en-US')} â€¢ Net{' '}
                            {formatWholeDollarsSigned(row.totalPnl)}
                          </span>
                        </span>

                        <span
                          data-testid={`week-mistake-vs-last-${row.tag}`}
                          className={`text-[14px] font-extrabold inline-flex items-center gap-0.5 ${
                            !analytics.hasPrevWeekData || delta === 0
                              ? 'text-[#8B5E3C]'
                              : delta < 0
                                ? 'text-[#2F6B3A]'
                                : 'text-[#9B2C20]'
                          }`}
                        >
                          {!analytics.hasPrevWeekData ? (
                            <span>â€” vs last wk</span>
                          ) : delta > 0 ? (
                            <>
                              <ArrowUpRight className="w-4 h-4" />
                              <span>+{delta} vs last wk</span>
                            </>
                          ) : delta < 0 ? (
                            <>
                              <ArrowDownRight className="w-4 h-4" />
                              <span>{delta} vs last wk</span>
                            </>
                          ) : (
                            <span>Same vs last wk</span>
                          )}
                        </span>

                        {isExpanded ? (
                          <ChevronUp className="w-5 h-5 text-[#8B5E3C]" />
                        ) : (
                          <ChevronDown className="w-5 h-5 text-[#8B5E3C]" />
                        )}
                      </div>
                    </div>

                    {/* Expanded Mistake Content: Trades + Large 16:10 Thumbnails under each trade */}
                    <div
                      data-testid={`week-mistake-accordion-wrapper-${row.tag}`}
                      data-expanded={isExpanded ? 'true' : 'false'}
                      className="collapsible-grid-wrapper"
                    >
                      <div className="collapsible-grid-inner">
                        {isExpanded && (
                          <div
                            data-testid={`week-mistake-expanded-${row.tag}`}
                            className="p-3 bg-[#FFFDF7] border-t-2 border-[#8B5E3C] space-y-2.5"
                          >
                            {row.trades.map((inst) => (
                              <TradeWithChartsRow
                                key={`${inst.date}-${inst.trade.id}`}
                                trade={inst.trade}
                                tradeIndex={inst.tradeIndex}
                                dateIso={inst.date}
                                effectiveTags={inst.effectiveTags}
                                showDate
                                testId={`week-mistake-trade-${row.tag}-${inst.date}-${inst.tradeIndex + 1}`}
                                onOpenWeekChartViewer={onOpenWeekChartViewer}
                                onUpdateTradeForDate={onUpdateTradeForDate}
                                onOpenDay={onSelectDate}
                              />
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
        </section>

        {/* RIGHT PANEL: ONE Unified Horizontal Bar Chart Showing Count and Cost Together */}
        <section
          aria-label="Mistake count and cost chart"
          data-testid="week-chart-mistakes-merged"
          className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
        >
          <div className="px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
              COUNT &amp; COST BY MISTAKE
            </h2>
            <div className="flex items-center gap-2.5 text-[14px] font-extrabold text-[#5C3D2E]">
              <span className="inline-flex items-center gap-1">
                <span className="w-3.5 h-3.5 rounded-sm bg-[#F5B8B0] border border-[#8B5E3C]" />
                Major
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3.5 h-3.5 rounded-sm bg-[#F7E2A0] border border-[#8B5E3C]" />
                Minor
              </span>
            </div>
          </div>

          <div className="flex-1 min-h-[260px] rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] p-3 flex flex-col">
            {mergedChartData.length === 0 ? (
              <div className="text-center text-[17px] font-bold text-[#8B5E3C]">
                No mistake data for this week.
              </div>
            ) : (
              <div
                style={{ minHeight: `${chartHeight}px` }}
                className="w-full flex-1 h-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    layout="vertical"
                    data={mergedChartData}
                    margin={{ top: 12, right: 24, left: 8, bottom: 16 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(139, 94, 60, 0.25)"
                    />
                    <XAxis
                      type="number"
                      tickFormatter={(v: number) =>
                        `$${Math.round(v).toLocaleString('en-US')}`
                      }
                      stroke="#5C3D2E"
                      tick={{
                        fill: '#5C3D2E',
                        fontSize: 14.5,
                        fontWeight: 700,
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="yLabel"
                      interval={0}
                      width={168}
                      stroke="#5C3D2E"
                      tick={{
                        fill: '#5C3D2E',
                        fontSize: 15,
                        fontWeight: 800,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFDF7',
                        borderColor: '#8B5E3C',
                        borderWidth: '2px',
                        borderRadius: '12px',
                        fontSize: '16px',
                        fontWeight: 700,
                        color: '#5C3D2E',
                      }}
                      formatter={(
                        _val: number,
                        _name: string,
                        item: {
                          payload?: {
                            totalPnl?: number;
                            lostAbs?: number;
                            tradesCount?: number;
                          };
                        }
                      ) => [
                        `Lost -$${Math.round(item?.payload?.lostAbs ?? 0)} across ${
                          item?.payload?.tradesCount ?? 0
                        } trades`,
                        'Lost',
                      ]}
                    />
                    <Bar
                      dataKey="absCostMag"
                      name="Cost & Count"
                      stroke="#8B5E3C"
                      strokeWidth={2}
                      barSize={32}
                      minPointSize={8}
                      radius={[0, 8, 8, 0]}
                      isAnimationActive={false}
                    >
                      {mergedChartData.map((entry) => (
                        <Cell
                          key={entry.tag}
                          fill={entry.isMinor ? '#F7E2A0' : '#F5B8B0'}
                        />
                      ))}
                      <LabelList
                        dataKey="combinedLabel"
                        content={(props: {
                          x?: number | string;
                          y?: number | string;
                          width?: number | string;
                          height?: number | string;
                          value?: number | string;
                        }) => {
                          const x = Number(props.x) || 0;
                          const y = Number(props.y) || 0;
                          const w = Number(props.width) || 0;
                          const h = Number(props.height) || 26;
                          return (
                            <text
                              x={x + 8}
                              y={y - 6}
                              textAnchor="start"
                              fill="#5C3D2E"
                              fontSize={15.5}
                              fontWeight={800}
                            >
                              {props.value}
                            </text>
                          );
                        }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }
);
MistakesSubTab.displayName = 'MistakesSubTab';

// ============================================================================
// SUB-TAB 4: IMPROVE (Top 3 Auto Insights + Lessons Grouped by Day with Only Latest Day Open + My Weekly Reflection)
// ============================================================================
interface ImproveSubTabProps {
  analytics: WeekAnalytics;
  savedEntry?: WeeklyReflectionEntry;
  onSelectDate: (dateIso: string) => void;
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

const ImproveSubTab: React.FC<ImproveSubTabProps> = React.memo(
  ({
    analytics,
    savedEntry,
    onSelectDate,
    onSaveReflection,
    onCopyWeekSummary,
  }) => {
    // Top 3 auto insights only
    const top3Insights = useMemo(
      () => analytics.autoInsights.slice(0, 3),
      [analytics.autoInsights]
    );

    // Group lessons & mistake notes by day (newest day first), collapsed by default with ONLY the latest day open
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
        if (dayGroups[0]) {
          init[dayGroups[0].dateIso] = true;
        }
        return init;
      }
    );

    useEffect(() => {
      const next: Record<string, boolean> = {};
      if (dayGroups[0]) {
        next[dayGroups[0].dateIso] = true;
      }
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

    // Weekly reflection auto-save with 600ms debounce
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
    }, [analytics.weekStartIso]);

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
        weekStartIso: analytics.weekStartIso,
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

    const renderInsightIcon = (
      icon: WeekAnalytics['autoInsights'][number]['icon']
    ) => {
      switch (icon) {
        case 'repeat':
          return <Repeat className="w-5 h-5 text-[#9B2C20] shrink-0" />;
        case 'revenge':
          return <Flame className="w-5 h-5 text-[#9B2C20] shrink-0" />;
        case 'overtrade':
          return <AlertTriangle className="w-5 h-5 text-[#9B2C20] shrink-0" />;
        case 'best':
          return <Trophy className="w-5 h-5 text-[#2F6B3A] shrink-0" />;
        case 'rules':
          return <Scale className="w-5 h-5 text-[#8B5E3C] shrink-0" />;
        case 'checklist':
          return <ListChecks className="w-5 h-5 text-[#8B5E3C] shrink-0" />;
      }
    };

    return (
      <div
        data-testid="week-subtab-panel-improve"
        className="week-subtab-body week-improve-split flex-1 min-h-0"
      >
        {/* LEFT PANEL: Top 3 Auto Insights + Lessons & Mistake Notes Grouped by Day (Only Latest Day Open) */}
        <section
          aria-label="What I need to improve"
          data-testid="week-learn-card"
          className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
        >
          {/* 1. TOP 3 AUTO INSIGHTS ONLY */}
          <div
            data-testid="week-auto-insights-block"
            className="p-3.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-2.5 shrink-0"
          >
            <div className="px-3 py-1.5 rounded-xl bg-[#E8E0A9] border-2 border-[#8B5E3C] flex items-center justify-between">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                TOP 3 AUTO INSIGHTS
              </h2>
              <span className="text-[14px] font-extrabold text-[#5C3D2E]">
                {analytics.summary.tradesCount} trades this week
              </span>
            </div>

            {top3Insights.length === 0 ? (
              <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                Insights will appear once trades are logged for this week.
              </p>
            ) : (
              <ul
                data-testid="week-auto-insights-list"
                className="space-y-2 m-0 p-0 list-none"
              >
                {top3Insights.map((bullet) => (
                  <li
                    key={bullet.id}
                    data-testid={`week-insight-${bullet.id}`}
                    className="px-3.5 py-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/80 flex items-center gap-2.5 text-[16px] font-bold text-[#5C3D2E]"
                  >
                    {renderInsightIcon(bullet.icon)}
                    <span>{bullet.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 1b. SUGGESTED FOCUS FOR NEXT WEEK (mistake with the most LOST money) */}
          {analytics.suggestedFocusForNextWeek && (
            <div
              data-testid="week-suggested-focus-card"
              className="p-3.5 rounded-2xl bg-[#BFE3C0]/55 border-2 border-[#8B5E3C] space-y-2 shrink-0"
            >
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#2F6B3A] m-0">
                SUGGESTED FOCUS FOR NEXT WEEK
              </h2>
              <p className="text-[16px] font-bold text-[#5C3D2E] m-0">
                {analytics.suggestedFocusForNextWeek.tag} lost you{' '}
                <strong className="text-[#9B2C20]">
                  -$
                  {Math.round(
                    analytics.suggestedFocusForNextWeek.lostAbs
                  ).toLocaleString('en-US')}
                </strong>{' '}
                this week.
              </p>
              <p
                data-testid="suggested-focus-rule-text"
                className="text-[17px] font-extrabold text-[#5C3D2E] m-0"
              >
                &ldquo;{analytics.suggestedFocusForNextWeek.suggestedRule}&rdquo;
              </p>
              <button
                type="button"
                data-testid="suggested-focus-use-rule-btn"
                onClick={() =>
                  handleNextRuleChange(
                    analytics.suggestedFocusForNextWeek?.suggestedRule || ''
                  )
                }
                className="touch-btn px-3.5 py-1.5 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] cursor-pointer"
              >
                Use as my rule
              </button>
            </div>
          )}

          {/* 2. LESSONS & MISTAKE NOTES GROUPED BY DAY (Only Latest Day Open by Default) */}
          <div
            data-testid="week-lessons-written-block"
            className="p-3.5 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-2.5 flex-1"
          >
            <div className="px-3 py-1.5 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                LESSONS &amp; MISTAKE NOTES ({analytics.lessonsAndNotes.length})
              </h2>

              {dayGroups.length > 1 && (
                <button
                  type="button"
                  data-testid="week-lessons-expand-collapse-all-btn"
                  onClick={handleToggleExpandCollapseAll}
                  className="touch-btn px-3 py-1 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                >
                  {areAllDaysExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              )}
            </div>

            {dayGroups.length === 0 ? (
              <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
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
                      className="rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] overflow-hidden"
                    >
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
                        className="px-3.5 py-2 bg-[#F0DED4] flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-heading text-[16px] font-bold text-[#5C3D2E]">
                            {formatReadableDate(group.dateIso)}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E]">
                            {group.items.length}{' '}
                            {group.items.length === 1 ? 'note' : 'notes'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectDate(group.dateIso);
                            }}
                            className="px-2.5 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Open day</span>
                            <ExternalLink className="w-3.5 h-3.5" />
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
                            <div className="p-3 space-y-2 border-t border-[#8B5E3C]/50">
                              {group.items.map((item) => (
                                <div
                                  key={item.id}
                                  data-testid={`week-lesson-item-${item.id}`}
                                  className="px-3 py-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/75 space-y-1"
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[13px] font-extrabold ${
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
                                        className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12.5px] font-extrabold ${
                                          isMinorMistake(t)
                                            ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                            : 'bg-[#F5B8B0] text-[#9B2C20]'
                                        }`}
                                      >
                                        {t}
                                      </span>
                                    ))}
                                  </div>
                                  <p className="text-[16px] font-bold text-[#5C3D2E] m-0">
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
        </section>

        {/* RIGHT PANEL: MY WEEKLY REFLECTION (What went well, Biggest lesson, ONE rule for next week) */}
        <section
          aria-label="My weekly reflection"
          data-testid="week-reflection-card"
          className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
        >
          <div className="px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                MY WEEKLY REFLECTION
              </h2>
              <span
                data-testid="week-reflection-save-status"
                className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[13px] font-extrabold ${
                  saveStatus === 'saved'
                    ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                    : 'bg-[#F7E2A0] text-[#5C3D2E]'
                }`}
              >
                {saveStatus === 'saved' ? 'Saved âœ“' : 'Saving...'}
              </span>
            </div>

            <button
              type="button"
              data-testid="copy-week-summary-btn"
              onClick={() => {
                flushPending();
                onCopyWeekSummary({ wentWell, lesson, nextRule });
              }}
              className="touch-btn px-3 py-1 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-4 h-4 text-[#8B5E3C]" />
              <span>Copy week summary</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 flex flex-col gap-4">
            {/* 1. What went well this week */}
            <div className="flex-1 min-h-[96px] flex flex-col gap-1">
              <label
                htmlFor="week-reflection-went-well"
                className="font-heading text-[16px] font-bold uppercase text-[#2F6B3A] block"
              >
                What went well this week
              </label>
              <textarea
                id="week-reflection-went-well"
                data-testid="week-reflection-went-well"
                value={wentWell}
                onChange={(e) => handleWentWellChange(e.target.value)}
                placeholder="Clean entries, respected sessions, stayed patient..."
                className="w-full p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex-1 text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
              />
            </div>

            {/* 2. Biggest lesson */}
            <div className="flex-1 min-h-[96px] flex flex-col gap-1">
              <label
                htmlFor="week-reflection-lesson"
                className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] block"
              >
                Biggest lesson
              </label>
              <textarea
                id="week-reflection-lesson"
                data-testid="week-reflection-lesson"
                value={lesson}
                onChange={(e) => handleLessonChange(e.target.value)}
                placeholder="What pattern or habit stood out most this week?"
                className="w-full p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex-1 text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
              />
            </div>

            {/* 3. ONE rule for next week (shown on TODAY next week as "This week's focus") */}
            <div className="p-3.5 rounded-2xl bg-[#DCEEF2]/70 border-2 border-[#8B5E3C] space-y-2.5 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="week-reflection-next-rule"
                  className="font-heading text-[17px] font-bold uppercase text-[#8B5E3C]"
                >
                  ONE rule for next week (shown on TODAY as &ldquo;This
                  week&apos;s focus&rdquo;)
                </label>
                <span
                  data-testid="week-reflection-char-counter"
                  className="text-[14.5px] font-extrabold text-[#5C3D2E]"
                >
                  {nextRule.length} / 140
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[14px] font-extrabold text-[#8B5E3C]">
                  Quick-pick:
                </span>
                {analytics.quickPickNextWeekRules.map((chipText, idx) => (
                  <button
                    key={chipText}
                    type="button"
                    data-testid={`week-quick-pick-rule-${idx}`}
                    onClick={() => handleNextRuleChange(chipText)}
                    className="px-3 py-1 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E] cursor-pointer"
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
                className="touch-input w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none"
              />
            </div>
          </div>
        </section>
      </div>
    );
  }
);
ImproveSubTab.displayName = 'ImproveSubTab';

// ============================================================================
// MAIN PAGE: WeeklyReview
// ============================================================================
const SUB_TABS: Array<{
  id: WeekSubTabId;
  label: string;
  pastelBg: string;
}> = [
  { id: 'summary', label: 'SUMMARY', pastelBg: '#BFE3C0' },
  { id: 'day-review', label: 'DAY REVIEW', pastelBg: '#DCEEF2' },
  { id: 'mistakes', label: 'MISTAKES', pastelBg: '#F8D0CC' },
  { id: 'improve', label: 'IMPROVE', pastelBg: '#F2D29B' },
];

export const WeeklyReview: React.FC<WeeklyReviewProps> = React.memo(
  ({
    daysMap,
    settings,
    onSelectDayToEdit,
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
    const [activeSubTab, setActiveSubTab] = useState<WeekSubTabId>(
      () => rememberedSubTabInSession
    );
    const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);

    const handleSelectSubTab = useCallback((nextTab: WeekSubTabId) => {
      rememberedSubTabInSession = nextTab;
      setActiveSubTab(nextTab);
    }, []);

    // Ensure selected week + previous week + next week are loaded from Supabase
    useEffect(() => {
      const prevWeekMon = shiftDateISO(weekStartIso, -7);
      const nextWeekSun = shiftDateISO(weekStartIso, 13);
      void onEnsureDateRangeLoaded?.(prevWeekMon, nextWeekSun);
    }, [weekStartIso, onEnsureDateRangeLoaded]);

    // Prefetch signed URLs in one batch per week
    useEffect(() => {
      const weekDates = getWeekDatesFromMonday(weekStartIso);
      void prefetchWeekSignedUrls(weekDates, daysMap);
    }, [weekStartIso, daysMap]);

    const analytics = useMemo(
      () => computeWeekAnalytics(weekStartIso, daysMap, settings, todayIso),
      [weekStartIso, daysMap, settings, todayIso]
    );

    const latestWeekWithTradesIso = useMemo(
      () => getLatestWeekWithTradesISO(daysMap),
      [daysMap]
    );

    // Selected day for DAY REVIEW sub-tab (defaults to first day in the week with trades, or Monday)
    const defaultDayForWeek = useMemo(() => {
      const firstActive = analytics.daysStrip.find((d) => d.hasTrades);
      return firstActive?.dateIso || analytics.weekStartIso;
    }, [analytics]);

    const [selectedDayIso, setSelectedDayIso] =
      useState<string>(defaultDayForWeek);

    useEffect(() => {
      setSelectedDayIso((prev) => {
        const existsInWeek = analytics.daysStrip.some(
          (d) => d.dateIso === prev
        );
        return existsInWeek ? prev : defaultDayForWeek;
      });
    }, [analytics.daysStrip, defaultDayForWeek]);

    const handleSelectWeek = useCallback((anyDateInWeekIso: string) => {
      const normalizedMonday = getWeekStartMondayISO(anyDateInWeekIso);
      setWeekStartIso(normalizedMonday);
      try {
        window.localStorage.setItem(
          LAST_VIEWED_WEEK_STORAGE_KEY,
          normalizedMonday
        );
      } catch {
        // Ignore
      }
    }, []);

    // Jump from SUMMARY 7-day strip directly to DAY REVIEW for that day
    const handleJumpToDayReview = useCallback(
      (dateIso: string) => {
        setSelectedDayIso(dateIso);
        handleSelectSubTab('day-review');
      },
      [handleSelectSubTab]
    );

    // Build all week charts in day order (Mon..Sun) and then trade order (Entry then Result)
    const allWeekViewerItems = useMemo<DayChartViewerItem[]>(() => {
      const list: DayChartViewerItem[] = [];
      for (const d of analytics.daysStrip) {
        const dayRecord = daysMap[d.dateIso];
        if (!dayRecord?.trades) continue;
        dayRecord.trades.forEach((trade, tradeIndex) => {
          const charts = trade.charts || [];
          const entryChart = charts.find((c) => c.slot === 'entry');
          const resultChart = charts.find((c) => c.slot === 'result');
          if (entryChart) {
            list.push({
              date: d.dateIso,
              trade,
              tradeIndex,
              chart: entryChart,
              day: dayRecord,
            });
          }
          if (resultChart) {
            list.push({
              date: d.dateIso,
              trade,
              tradeIndex,
              chart: resultChart,
              day: dayRecord,
            });
          }
        });
      }
      return list;
    }, [analytics.daysStrip, daysMap]);

    // In-App Chart Viewer State
    const [viewerState, setViewerState] = useState<{
      open: boolean;
      initialTradeId: string | null;
      initialSlot: 'entry' | 'result' | null;
      initialDateIso: string | null;
    }>({
      open: false,
      initialTradeId: null,
      initialSlot: null,
      initialDateIso: null,
    });

    const handleOpenWeekChartViewer = useCallback(
      (tradeId: string, slot: 'entry' | 'result', dateIso: string) => {
        setViewerState({
          open: true,
          initialTradeId: tradeId,
          initialSlot: slot,
          initialDateIso: dateIso,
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
          `Trades: ${s.tradesCount} (${s.overTradesCount} over limit) | Win rate: ${s.winRate.toFixed(0)}% (${s.wins}W/${s.losses}L)`,
          `Avg Discipline Score: ${s.activeDaysCount > 0 ? `${s.avgDisciplineScore}/100` : 'N/A'} | Rule-broken days: ${s.ruleBrokenDaysCount} of ${s.activeDaysCount}`,
          `Top mistakes: ${topMistakesStr}`,
          `What went well: ${draftReflection.wentWell.trim() || 'â€”'}`,
          `Biggest lesson: ${draftReflection.lesson.trim() || 'â€”'}`,
          `ONE rule for next week: ${draftReflection.nextRule.trim() || 'â€”'}`,
        ];

        try {
          void navigator.clipboard.writeText(lines.join('\n'));
        } catch {
          // Ignore clipboard error
        }
        onNotify('Week summary copied', 'success');
      },
      [analytics, onNotify]
    );

    const savedReflection = settings.weeklyReviews?.[analytics.weekStartIso];
    const fallbackViewerDay =
      (viewerState.initialDateIso && daysMap[viewerState.initialDateIso]) ||
      allWeekViewerItems[0]?.day ||
      daysMap[analytics.weekStartIso] ||
      createEmptyDay(analytics.weekStartIso);

    return (
      <>
        <div data-testid="weekly-review-page" className="week-page-shell">
          {/* TOP BAR (One slim row): Week Selector (Prev / Next / This week + Date Range) + 4 Sub-Tabs (SUMMARY | DAY REVIEW | MISTAKES | IMPROVE) */}
          <div
            data-testid="week-top-bar"
            className="paper-sheet week-top-bar-sticky px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0"
          >
            {/* Left: Week Selector (ONE row on tablet) */}
            <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2 min-w-0">
              <button
                type="button"
                data-testid="week-prev-btn"
                onClick={() =>
                  handleSelectWeek(shiftDateISO(analytics.weekStartIso, -7))
                }
                aria-label="Previous week"
                className="touch-btn h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Prev</span>
              </button>

              <button
                type="button"
                data-testid="week-range-picker-trigger"
                onClick={() => setIsDatePickerOpen((prev) => !prev)}
                title="Click to pick any date and jump to its week"
                className="touch-btn h-[40px] px-3.5 rounded-xl bg-[#BFE3C0]/70 border-2 border-[#8B5E3C] font-heading text-[17px] font-bold text-[#2F6B3A] inline-flex items-center gap-2 cursor-pointer"
              >
                <CalendarRange className="w-4 h-4 text-[#2F6B3A] shrink-0 stroke-[2.5]" />
                <span>{formatWeekRangeLabel(analytics.weekStartIso)}</span>
              </button>

              <button
                type="button"
                data-testid="week-next-btn"
                onClick={() =>
                  handleSelectWeek(shiftDateISO(analytics.weekStartIso, 7))
                }
                aria-label="Next week"
                className="touch-btn h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                data-testid="week-this-week-btn"
                disabled={analytics.isCurrentWeek}
                onClick={() => handleSelectWeek(currentWeekMondayIso)}
                className="touch-btn h-[40px] px-3 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer disabled:opacity-50"
              >
                This week
              </button>

              {isDatePickerOpen && (
                <div className="inline-flex items-center gap-1.5">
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
                    className="touch-input h-[40px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] outline-none cursor-pointer"
                  />
                </div>
              )}

              <span
                data-testid="week-status-badge"
                className={`hidden xl:inline-flex px-2.5 py-1 rounded-full border border-[#8B5E3C] text-[13.5px] font-extrabold ${
                  analytics.isCurrentWeek
                    ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                    : analytics.isFutureWeek
                      ? 'bg-[#DCEEF2] text-[#5C3D2E]'
                      : 'bg-[#FFFBF2] text-[#2F6B3A]'
                }`}
              >
                {analytics.isCurrentWeek
                  ? 'Current week (in progress)'
                  : analytics.isFutureWeek
                    ? 'Future week'
                    : 'Complete'}
              </span>
            </div>

            {/* Right: 4 Sub-Tabs (SUMMARY | DAY REVIEW | MISTAKES | IMPROVE) */}
            <div
              role="tablist"
              aria-label="Weekly review sub-tabs"
              data-testid="week-subtabs-bar"
              className="flex flex-wrap items-center gap-1.5"
            >
              {SUB_TABS.map((tab) => {
                const isActive = activeSubTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    data-testid={`week-subtab-${tab.id}`}
                    aria-selected={isActive}
                    onClick={() => handleSelectSubTab(tab.id)}
                    style={{
                      backgroundColor: isActive ? tab.pastelBg : '#FFFBF2',
                    }}
                    className={`touch-btn h-[40px] px-3.5 rounded-xl font-heading text-[16px] font-bold tracking-wide cursor-pointer transition-colors ${
                      isActive
                        ? 'border-2 border-[#8B5E3C] text-[#5C3D2E]'
                        : 'border border-[#8B5E3C]/60 text-[#8B5E3C]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ACTIVE SUB-TAB CONTENT */}
          {activeSubTab === 'summary' && (
            <SummarySubTab
              analytics={analytics}
              latestWeekWithTradesIso={latestWeekWithTradesIso}
              onJumpToDayReview={handleJumpToDayReview}
              onJumpToWeek={handleSelectWeek}
              onJumpToImprove={() => handleSelectSubTab('improve')}
            />
          )}

          {activeSubTab === 'day-review' && (
            <DayReviewSubTab
              analytics={analytics}
              daysMap={daysMap}
              settings={settings}
              selectedDayIso={selectedDayIso}
              onSelectDayIso={setSelectedDayIso}
              onOpenOnToday={onSelectDayToEdit}
              onOpenWeekChartViewer={handleOpenWeekChartViewer}
              onUpdateTradeForDate={onUpdateTradeForDate}
            />
          )}

          {activeSubTab === 'mistakes' && (
            <MistakesSubTab
              analytics={analytics}
              onSelectDate={onSelectDayToEdit}
              onOpenWeekChartViewer={handleOpenWeekChartViewer}
              onUpdateTradeForDate={onUpdateTradeForDate}
            />
          )}

          {activeSubTab === 'improve' && (
            <ImproveSubTab
              analytics={analytics}
              savedEntry={savedReflection}
              onSelectDate={onSelectDayToEdit}
              onSaveReflection={onUpdateWeeklyReview}
              onCopyWeekSummary={handleCopyWeekSummary}
            />
          )}
        </div>

        {/* In-App Chart Viewer Modal (Prev/Next moves through ALL the week's charts in day order and then trade order) */}
        {viewerState.open && allWeekViewerItems.length > 0 && (
          <Suspense fallback={null}>
            <LazyChartViewerModal
              isOpen={viewerState.open}
              day={fallbackViewerDay}
              customItems={allWeekViewerItems}
              settings={settings}
              initialTradeId={viewerState.initialTradeId}
              initialSlot={viewerState.initialSlot}
              onClose={() =>
                setViewerState({
                  open: false,
                  initialTradeId: null,
                  initialSlot: null,
                  initialDateIso: null,
                })
              }
              onUpdateTrade={(tradeId, patch) => {
                const matched = allWeekViewerItems.find(
                  (it) => it.trade.id === tradeId
                );
                const targetDate = matched?.date || analytics.weekStartIso;
                onUpdateTradeForDate(targetDate, tradeId, patch);
              }}
              onUpdateTradeForDate={onUpdateTradeForDate}
              onEditTrade={(trade) => {
                const matched = allWeekViewerItems.find(
                  (it) => it.trade.id === trade.id
                );
                const targetDate = matched?.date || analytics.weekStartIso;
                setViewerState({
                  open: false,
                  initialTradeId: null,
                  initialSlot: null,
                  initialDateIso: null,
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
