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
  Sparkles,
  HelpCircle,
  MessageSquareText,
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { SlidingTabMarker } from '../components/live/SlidingTabMarker';
import { GalaxyAuroraBg } from '../components/live/GalaxyAuroraBg';
import { useLive } from '../contexts/LiveThemeContext';
import { AccountSettings, WeeklyReflectionEntry } from '../types/settings';
import { TradeEntry, MistakeTag, TradeChartSlot } from '../types/trade';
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
  isTradeOverLimit,
} from '../utils/calculations';
import { getAccountForDay } from '../utils/accountProfiles';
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
import { ChartThumb } from '../components/ChartThumbnail';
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

function formatWholeDollarsAbs(val: number): string {
  const rounded = Math.round(Math.abs(val));
  return `$${rounded.toLocaleString('en-US')}`;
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
// SHARED COMPACT TRADE ROW (Phase C §7 — Used in DAY REVIEW and Expanded MISTAKES rows)
// - Target height ~120-130px so 5+ trades fit in DAY REVIEW at 1920x1080 (80% zoom) without scrolling
// - Left:
//   Line 1: "#1 XAUUSD - London - $205 (0.82%)" with result pill (-$205 -1.00R) at right + small Open day icon button
//   Line 2: mistake tag chips (full names) or green "Clean" chip + tiny "✓ Review" chip if a review note exists
//   Line 3: trade note, fully wrapped (no "...")
// - Right: 16:9 ChartThumb (~240-260px wide); or 2 thumbnails side by side (~200px each) when trade has 2 charts
// - No inline review chips, Edit note buttons, or yellow review box (reviewing is done in the viewer only)
// ============================================================================
interface TradeWithChartsRowProps {
  dateIso: string;
  weekdayShort?: string;
  showDateBadge?: boolean;
  trade: TradeEntry;
  tradeIndex: number;
  dayRecord?: DayRecord;
  settings: AccountSettings;
  effectiveTags: MistakeTag[];
  onOpenWeekChartViewer: (
    tradeId: string,
    slot: TradeChartSlot,
    dateIso: string
  ) => void;
  onOpenDay?: (dateIso: string) => void;
  testIdPrefix: string;
}

const TradeWithChartsRow: React.FC<TradeWithChartsRowProps> = React.memo(
  ({
    dateIso,
    weekdayShort,
    showDateBadge = false,
    trade,
    tradeIndex,
    dayRecord,
    settings,
    effectiveTags,
    onOpenWeekChartViewer,
    onOpenDay,
    testIdPrefix,
  }) => {
    const isWin = trade.outcome >= 0;
    const rMult = calculateTradeR(trade);
    const overLimit = isTradeOverLimit(tradeIndex, dayRecord, settings);

    const orderedCharts = useMemo(
      () =>
        [...(trade.charts || [])].sort((a, b) =>
          a.slot === 'entry' ? -1 : b.slot === 'entry' ? 1 : 0
        ),
      [trade.charts]
    );

    const hasSingleChart = orderedCharts.length === 1;
    const hasTwoCharts = orderedCharts.length >= 2;
    const hasReviewNote = Boolean(trade.reviewNote && trade.reviewNote.trim().length > 0);
    const firstChartSlot = orderedCharts[0]?.slot || 'result';

    return (
      <div
        data-testid={`${testIdPrefix}-trade-card-${tradeIndex + 1}`}
        className={`week-compact-trade-row px-2.5 py-1.5 rounded-2xl bg-[#FFFBF2] border-2 ${
          overLimit ? 'border-[#9B2C20]' : 'border-[#8B5E3C]'
        }`}
      >
        {/* LEFT COLUMN: 3 clean lines */}
        <div className="flex-1 min-w-0 space-y-1">
          {/* Line 1: "#1 XAUUSD - London - $205 (0.82%)" + result pill (-$205 · -1.00R) at right + small Open day icon button */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {showDateBadge && (
                <span className="px-2 py-0.5 rounded-lg bg-[#F0DED4] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] shrink-0">
                  {weekdayShort ? `${weekdayShort} ` : ''}
                  {formatShortMonthDay(dateIso)}
                </span>
              )}
              <span
                className={`font-heading text-[16.5px] font-bold leading-snug ${
                  overLimit ? 'text-[#9B2C20]' : 'text-[#5C3D2E]'
                }`}
              >
                #{tradeIndex + 1} {trade.asset} - {trade.session} -{' '}
                <span className="font-sans text-[16px] font-bold text-[#8B5E3C]">
                  ${Math.round(trade.riskAmount).toLocaleString('en-US')} (
                  {trade.riskPercent}%)
                </span>
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                data-testid={`${testIdPrefix}-result-pill-${tradeIndex + 1}`}
                className={`px-2.5 py-0.5 rounded-xl border border-[#8B5E3C] text-[16px] font-extrabold whitespace-nowrap ${
                  isWin
                    ? 'bg-[#BFE3C0]/85 text-[#2F6B3A]'
                    : 'bg-[#F5B8B0]/85 text-[#9B2C20]'
                }`}
              >
                {formatWholeDollarsSigned(trade.outcome)} ·{' '}
                {formatRMultiple(rMult)}
              </span>

              {/* When trade has no chart, show circular Review check badge at the end of the row */}
              {hasReviewNote && orderedCharts.length === 0 && (
                <span
                  data-testid={`${testIdPrefix}-review-chip-${tradeIndex + 1}`}
                  title="Reviewed"
                  aria-label="Reviewed"
                  className="w-6 h-6 rounded-full bg-[#BFE3C0] border border-[#8B5E3C] text-[#2F6B3A] inline-flex items-center justify-center shrink-0"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                </span>
              )}

              {onOpenDay && (
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-open-day-btn-${tradeIndex + 1}`}
                  onClick={() => onOpenDay(dateIso)}
                  title="Open day on TODAY"
                  aria-label="Open day on TODAY"
                  className="w-[32px] h-[32px] rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <ExternalLink className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Line 2: Mistake tag chips (full names) or green "Clean" chip (Review badge is NOT mixed with mistake tags) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {effectiveTags.length === 0 ? (
              <span className="px-2.5 py-0.5 rounded-full bg-[#BFE3C0]/70 border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#2F6B3A]">
                Clean
              </span>
            ) : (
              effectiveTags.map((tag) => (
                <span
                  key={tag}
                  className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[14.5px] font-extrabold ${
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

          {/* Line 3: Trade note, fully wrapped (NO "...") */}
          {trade.notes && trade.notes.trim().length > 0 && (
            <p className="text-[16px] font-semibold text-[#5C3D2E] m-0 leading-snug break-words">
              {trade.notes}
            </p>
          )}
        </div>

        {/* RIGHT COLUMN: 1 chart (~216-222px wide, NO slot pill needed) or 2 charts side-by-side (~196px each, WITH small ENTRY/RESULT pills) */}
        {hasSingleChart && (
          <div className="relative w-full sm:w-[216px] xl:w-[222px] shrink-0">
            <ChartThumb
              chart={orderedCharts[0]}
              showSlotPill={false}
              alt={`#${tradeIndex + 1} ${trade.asset} ${orderedCharts[0].slot} chart`}
              title={`Open #${tradeIndex + 1} ${trade.asset} ${orderedCharts[0].slot} chart`}
              testId={`${testIdPrefix}-thumb-${trade.id}-${orderedCharts[0].slot}`}
              onClick={() =>
                onOpenWeekChartViewer(
                  trade.id,
                  orderedCharts[0].slot,
                  dateIso
                )
              }
            />

            {/* Small icon-only circular Review check badge next to thumbnail's top-right corner */}
            {hasReviewNote && (
              <button
                type="button"
                data-testid={`${testIdPrefix}-review-chip-${tradeIndex + 1}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenWeekChartViewer(trade.id, firstChartSlot, dateIso);
                }}
                title="Reviewed, open chart"
                aria-label="Reviewed, open chart"
                className="absolute -top-1.5 -right-1.5 z-10 w-6 h-6 rounded-full bg-[#BFE3C0] border-2 border-[#8B5E3C] text-[#2F6B3A] flex items-center justify-center cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </button>
            )}
          </div>
        )}

        {hasTwoCharts && (
          <div className="relative w-full sm:w-[396px] grid grid-cols-2 gap-1.5 shrink-0">
            {orderedCharts.map((chart) => (
              <ChartThumb
                key={`${trade.id}-${chart.slot}`}
                chart={chart}
                showSlotPill={true}
                alt={`#${tradeIndex + 1} ${trade.asset} ${chart.slot} chart`}
                title={`Open #${tradeIndex + 1} ${trade.asset} ${chart.slot} chart`}
                testId={`${testIdPrefix}-thumb-${trade.id}-${chart.slot}`}
                onClick={() =>
                  onOpenWeekChartViewer(trade.id, chart.slot, dateIso)
                }
              />
            ))}

            {/* Small icon-only circular Review check badge next to thumbnail's top-right corner */}
            {hasReviewNote && (
              <button
                type="button"
                data-testid={`${testIdPrefix}-review-chip-${tradeIndex + 1}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenWeekChartViewer(trade.id, firstChartSlot, dateIso);
                }}
                title="Reviewed, open chart"
                aria-label="Reviewed, open chart"
                className="absolute -top-1.5 -right-1.5 z-10 w-6 h-6 rounded-full bg-[#BFE3C0] border-2 border-[#8B5E3C] text-[#2F6B3A] flex items-center justify-center cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);
TradeWithChartsRow.displayName = 'TradeWithChartsRow';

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
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;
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

    // Phase C §6: In the SUMMARY 7-day strip, do not show Sat or Sun when they have no trades.
    // Show them only if they have trades. The remaining days share the width and height equally.
    const visibleSummaryDaysStrip = useMemo(
      () =>
        analytics.daysStrip.filter(
          (d) => d.weekdayIdx < 5 || d.hasTrades
        ),
      [analytics.daysStrip]
    );

    const equityChartPoints = useMemo(() => {
      if (equityMode === 'trade') {
        if (analytics.equityCurveByTrade.length === 0) return [];
        return [
          {
            label: 'Start',
            cumulativePnl: 0,
            weekdayShort: '',
            isFirstTradeOfDay: false,
          },
          ...analytics.equityCurveByTrade.map((pt) => ({
            label: pt.label,
            cumulativePnl: Math.round(pt.cumulativePnl),
            weekdayShort: pt.weekdayShort,
            isFirstTradeOfDay: pt.isFirstTradeOfDay,
          })),
        ];
      }
      if (analytics.equityCurveByDay.length === 0) return [];
      return [
        {
          label: 'Start',
          cumulativePnl: 0,
          weekdayShort: '',
          isFirstTradeOfDay: false,
        },
        ...analytics.equityCurveByDay.map((pt) => ({
          label: pt.day,
          cumulativePnl: Math.round(pt.cumulativePnl),
          weekdayShort: pt.day,
          isFirstTradeOfDay: false,
        })),
      ];
    }, [equityMode, analytics.equityCurveByTrade, analytics.equityCurveByDay]);

    const dayDividerPoints = useMemo(() => {
      if (equityMode !== 'trade') return [];
      return analytics.equityCurveByTrade.filter((pt) => pt.isFirstTradeOfDay);
    }, [equityMode, analytics.equityCurveByTrade]);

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
            className={`live-galaxy-card px-3.5 py-2.5 rounded-2xl border-2 border-[#8B5E3C] flex flex-col justify-between gap-1 ${
              summary.netPnl > 0
                ? 'bg-[#BFE3C0]/80'
                : summary.netPnl < 0
                  ? 'bg-[#F5B8B0]/75'
                  : 'bg-[#FFFDF7]'
            }`}
          >
            <GalaxyAuroraBg variant="card" />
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
            className="live-galaxy-card px-3.5 py-2.5 rounded-2xl bg-[#BFE3C0] border-2 border-[#8B5E3C] flex flex-col justify-between gap-1"
          >
            <GalaxyAuroraBg variant="card" />
            <span className="text-[16px] font-bold text-[#2F6B3A]">
              Avg Discipline Score
            </span>
            <div
              data-testid="week-card-discipline-value"
              className="text-[22px] xl:text-[24px] font-extrabold text-[#2F6B3A] leading-tight"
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

        {/* 2. BOTTOM SPLIT: Day Strip (Left) + Week Equity Curve Chart (Right) — fills remaining screen height */}
        <div className="week-summary-bottom-split flex-1 min-h-0">
          {/* LEFT: Day Strip — Click a day to jump to DAY REVIEW for that day */}
          <section
            aria-label="Week days strip"
            data-testid="week-days-strip-card"
            className="paper-sheet p-3 flex flex-col min-h-0 h-full overflow-hidden"
          >
            <div className="px-3.5 py-2 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                WEEK DAY STRIP
              </h2>
              <span className="text-[15px] font-extrabold text-[#5C3D2E]">
                Click any day to open DAY REVIEW
              </span>
            </div>

            <div className="mt-2.5 flex-1 min-h-0 panel-scroll flex flex-col justify-between gap-2 live-stagger-group">
              {visibleSummaryDaysStrip.map((dayItem) => {
                const isGreen = dayItem.status === 'green';
                const isYellow = dayItem.status === 'yellow';
                const isRed = dayItem.status === 'red';
                const visibleMistakes = dayItem.topMistakes.slice(0, 3);
                const extraMistakesCount = Math.max(
                  0,
                  dayItem.topMistakes.length - 3
                );

                return (
                  <button
                    key={dayItem.dateIso}
                    type="button"
                    data-testid={`week-strip-day-${dayItem.dateIso}`}
                    data-status={dayItem.status}
                    onClick={() => onJumpToDayReview(dayItem.dateIso)}
                    className="touch-btn week-day-strip-row w-full flex-1 min-h-[54px] px-3 py-1.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer transition-transform"
                  >
                    {/* Left: Status Badge + Day & Date + Best/Worst + Charts Count */}
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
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

                    {/* Middle: Day's Mistake Tags (up to 3 chips plus "+N" — Phase D §10) */}
                    {dayItem.hasTrades && (
                      <div
                        data-testid={`week-strip-mistakes-${dayItem.dateIso}`}
                        className="flex flex-wrap items-center gap-1"
                      >
                        {visibleMistakes.length === 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-[#BFE3C0]/60 border border-[#8B5E3C] text-[13px] font-extrabold text-[#2F6B3A]">
                            Clean
                          </span>
                        ) : (
                          <>
                            {visibleMistakes.map((m) => (
                              <span
                                key={m.tag}
                                className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[13px] font-extrabold ${
                                  m.isMinor
                                    ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                    : 'bg-[#F8D0CC] text-[#9B2C20]'
                                }`}
                              >
                                {m.tag}
                                {m.count > 1 ? ` (${m.count})` : ''}
                              </span>
                            ))}
                            {extraMistakesCount > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]">
                                +{extraMistakesCount}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {/* Right: Trades, Score, and P&L */}
                    <div className="flex items-center gap-3 shrink-0">
                      {dayItem.hasTrades ? (
                        <>
                          <span className="text-[15.5px] font-bold text-[#5C3D2E]">
                            {dayItem.tradesCount}{' '}
                            {dayItem.tradesCount === 1 ? 'trade' : 'trades'} •{' '}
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

          {/* RIGHT: One Compact Chart — Week Equity Curve (straight line segments + day dividers in "By trade" mode) */}
          <section
            aria-label="Equity curve this week"
            data-testid="week-equity-curve-card"
            className="live-galaxy-card live-galaxy-chart-card paper-sheet p-3 flex flex-col min-h-0 h-full overflow-hidden"
          >
            <GalaxyAuroraBg variant="card" />
            <div className="px-3.5 py-2 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#2F6B3A] m-0">
                WEEK EQUITY CURVE
              </h2>

              <div className="inline-flex rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] p-0.5 gap-0.5">
                <button
                  type="button"
                  data-testid="week-equity-mode-trade"
                  data-week-eq-active={equityMode === 'trade' ? 'true' : 'false'}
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
                  data-week-eq-active={equityMode === 'day' ? 'true' : 'false'}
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

            <div className="live-galaxy-chart-plot-box mt-2.5 flex-1 min-h-[260px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] p-3 flex flex-col">
              {equityChartPoints.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-[17px] font-bold text-[#8B5E3C] text-center">
                  No trades logged for this week yet.
                </div>
              ) : (
                <div className="flex-1 w-full min-h-[230px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={equityChartPoints}
                      margin={{ top: 24, right: 24, left: 12, bottom: 12 }}
                    >
                      <CartesianGrid
                        strokeDasharray="4 4"
                        stroke={
                          darkChart
                            ? 'rgba(255, 255, 255, 0.12)'
                            : 'rgba(139, 94, 60, 0.25)'
                        }
                      />
                      <XAxis
                        dataKey="label"
                        stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
                        tick={{
                          fill: darkChart ? '#E2E8F0' : '#5C3D2E',
                          fontSize: 15,
                          fontWeight: 700,
                        }}
                      />
                      <YAxis
                        tickFormatter={(v: number) =>
                          formatWholeDollarsSigned(v)
                        }
                        stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
                        tick={{
                          fill: darkChart ? '#E2E8F0' : '#5C3D2E',
                          fontSize: 15,
                          fontWeight: 700,
                        }}
                        width={76}
                      />
                      <ReferenceLine
                        y={0}
                        stroke={darkChart ? 'rgba(255, 255, 255, 0.38)' : '#8B5E3C'}
                        strokeDasharray="4 4"
                        strokeWidth={2}
                      />
                      {/* Faint vertical day dividers with small Mon-Fri labels in "By trade" mode (Phase D §10) */}
                      {dayDividerPoints.map((pt) => (
                        <ReferenceLine
                          key={`day-div-${pt.date}-${pt.label}`}
                          x={pt.label}
                          stroke={
                            darkChart
                              ? 'rgba(255, 255, 255, 0.22)'
                              : 'rgba(139, 94, 60, 0.38)'
                          }
                          strokeDasharray="3 3"
                          strokeWidth={1.5}
                          label={{
                            value: pt.weekdayShort,
                            position: 'top',
                            fill: darkChart ? '#CBD5E1' : '#8B5E3C',
                            fontSize: 13,
                            fontWeight: 800,
                          }}
                        />
                      ))}
                      <Tooltip
                        contentStyle={
                          darkChart
                            ? {
                                backgroundColor: 'rgba(10, 15, 20, 0.92)',
                                borderColor: 'rgba(52, 211, 153, 0.55)',
                                borderWidth: '1.5px',
                                borderRadius: '12px',
                                fontSize: '16px',
                                fontWeight: 700,
                                color: '#F8FAFC',
                              }
                            : {
                                backgroundColor: '#FFFDF7',
                                borderColor: '#8B5E3C',
                                borderWidth: '2px',
                                borderRadius: '12px',
                                fontSize: '16px',
                                fontWeight: 700,
                                color: '#5C3D2E',
                              }
                        }
                        itemStyle={darkChart ? { color: '#6EE7B7' } : undefined}
                        formatter={(val: number) => [
                          formatWholeDollarsSigned(val),
                          'Cumulative P&L',
                        ]}
                      />
                      <Line
                        type="linear"
                        dataKey="cumulativePnl"
                        stroke={darkChart ? '#34D399' : '#2F6B3A'}
                        strokeWidth={3.5}
                        dot={
                          darkChart
                            ? {
                                r: 5.5,
                                fill: '#02040a',
                                stroke: '#34D399',
                                strokeWidth: 2.5,
                              }
                            : {
                                r: 5.5,
                                fill: '#BFE3C0',
                                stroke: '#8B5E3C',
                                strokeWidth: 2,
                              }
                        }
                        activeDot={
                          darkChart
                            ? {
                                r: 7,
                                fill: '#00ff9d',
                                stroke: '#ffffff',
                                strokeWidth: 2,
                              }
                            : undefined
                        }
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
// SUB-TAB 2: DAY REVIEW (Day Strip without empty Sat/Sun + Shared Trade-with-Charts Row + Right "WHY THIS SCORE?" & "REVIEW NOTES" + Contact Sheet)
// ============================================================================
interface DayReviewSubTabProps {
  analytics: WeekAnalytics;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  selectedDayIso: string;
  chartsOnlyMode: boolean;
  onToggleChartsOnlyMode: () => void;
  onSelectDayIso: (dateIso: string) => void;
  onOpenOnToday: (dateIso: string) => void;
  onOpenWeekChartViewer: (
    tradeId: string,
    slot: TradeChartSlot,
    dateIso: string
  ) => void;
}

const DayReviewSubTab: React.FC<DayReviewSubTabProps> = React.memo(
  ({
    analytics,
    daysMap,
    settings,
    selectedDayIso,
    chartsOnlyMode,
    onToggleChartsOnlyMode,
    onSelectDayIso,
    onOpenOnToday,
    onOpenWeekChartViewer,
  }) => {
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

    // Phase C §6: Do not show Sat or Sun when they have no trades. Show them only if they have trades.
    const visibleDayReviewStrip = useMemo(
      () =>
        analytics.daysStrip.filter(
          (d) => d.weekdayIdx < 5 || d.hasTrades
        ),
      [analytics.daysStrip]
    );

    const trades = dayRecord.trades || [];
    const dayChartsCount = trades.reduce(
      (sum, t) => sum + (t.charts?.length || 0),
      0
    );
    const anyTradeHasBothCharts = useMemo(
      () => trades.some((t) => (t.charts?.length || 0) >= 2),
      [trades]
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

    // Active deductions for "WHY THIS SCORE?" (Phase D §9)
    const activeDeductionItems = useMemo(
      () => dayEval.breakdown.items.filter((it) => it.points < 0),
      [dayEval.breakdown.items]
    );

    // Saved review notes and quick-pick reasons of that day's trades for "REVIEW NOTES" card (Phase D §9)
    const dayReviewNotesList = useMemo(
      () =>
        trades
          .map((t, idx) => ({
            trade: t,
            tradeNumber: idx + 1,
            reviewNote: (t.reviewNote || '').trim(),
          }))
          .filter((item) => item.reviewNote.length > 0),
      [trades]
    );

    return (
      <div
        data-testid="week-subtab-panel-day-review"
        className="week-subtab-body flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden"
      >
        {/* Top Day Strip (Mon-Fri, plus Sat/Sun only if they have trades) + Desktop "Charts only" & "Open on TODAY" buttons */}
        <div className="live-galaxy-card live-galaxy-day-bar paper-sheet p-2 flex flex-col xl:flex-row xl:items-center justify-between gap-2 shrink-0">
          <GalaxyAuroraBg variant="header" />
          <div
            role="tablist"
            aria-label="Choose day to review"
            data-testid="day-review-strip"
            style={{
              gridTemplateColumns: `repeat(${visibleDayReviewStrip.length}, minmax(0, 1fr))`,
            }}
            className="grid gap-1.5 w-full xl:flex-1"
          >
            {visibleDayReviewStrip.map((d) => {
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
                  className={`touch-btn week-touch-target px-2 py-1.5 rounded-xl border-2 flex flex-col items-center justify-between gap-0.5 overflow-hidden cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#F2D29B] border-[#8B5E3C] ring-2 ring-[#8B5E3C]'
                      : 'bg-[#FFFBF2] border-[#8B5E3C]/65'
                  }`}
                >
                  <div className="flex items-center gap-1 max-w-full">
                    <span className="font-heading text-[14.5px] sm:text-[15.5px] font-bold text-[#5C3D2E] whitespace-nowrap">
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
                      {isGreen ? '✓' : isYellow ? '~' : isRed ? '✕' : ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-1 text-[13px] font-extrabold max-w-full">
                    <span
                      className={
                        !d.hasTrades
                          ? 'text-[#8B5E3C]'
                          : d.pnl >= 0
                            ? 'text-[#2F6B3A]'
                            : 'text-[#9B2C20]'
                      }
                    >
                      {d.hasTrades ? formatWholeDollarsSigned(d.pnl) : '—'}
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

          {/* Right Controls on Desktop (>= 1281px; on Tablet 744-1280px they sit as 48px icon buttons in the sub-tab bar) */}
          <div className="hidden xl:flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              data-testid="day-review-charts-only-toggle"
              aria-pressed={chartsOnlyMode}
              onClick={onToggleChartsOnlyMode}
              className={`touch-btn px-3.5 py-2 rounded-xl border-2 border-[#8B5E3C] font-heading text-[16px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                chartsOnlyMode
                  ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                  : 'bg-[#DCEEF2] text-[#5C3D2E]'
              }`}
            >
              {chartsOnlyMode ? (
                <>
                  <LayoutList className="w-4 h-4" />
                  <span>Trades &amp; review</span>
                </>
              ) : (
                <>
                  <Grid className="w-4 h-4" />
                  <span>Charts only ({dayChartsCount})</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="day-review-open-today-btn"
              onClick={() => onOpenOnToday(selectedDayIso)}
              className="touch-btn px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>Open on TODAY</span>
              <ExternalLink className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* CONTACT SHEET MODE ("Charts only" toggle active — Phase C §5) */}
        {chartsOnlyMode ? (
          <section
            aria-label="Day charts contact sheet"
            data-testid="day-review-contact-sheet"
            className="paper-sheet p-3.5 flex-1 min-h-0 panel-scroll space-y-3"
          >
            <div className="px-3.5 py-2 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                {formatReadableDate(selectedDayIso)} — CONTACT SHEET (
                {dayChartsCount} {dayChartsCount === 1 ? 'CHART' : 'CHARTS'})
              </h2>
              <span
                data-testid="contact-sheet-header-hint"
                className="text-[16px] font-extrabold text-[#5C3D2E]"
              >
                {anyTradeHasBothCharts
                  ? 'Entry & Result side by side • Click any chart to open the viewer'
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
                  const isWin = trade.outcome >= 0;
                  const rMult = calculateTradeR(trade);
                  const orderedCharts = [...(trade.charts || [])].sort((a, b) =>
                    a.slot === 'entry' ? -1 : b.slot === 'entry' ? 1 : 0
                  );

                  return orderedCharts.map((chart) => {
                    const slotUpper =
                      chart.slot === 'entry' ? 'ENTRY' : 'RESULT';

                    return (
                      <div
                        key={`${trade.id}-${chart.slot}`}
                        role="button"
                        tabIndex={0}
                        data-testid={`contact-sheet-thumb-${trade.id}-${chart.slot}`}
                        onClick={() =>
                          onOpenWeekChartViewer(
                            trade.id,
                            chart.slot,
                            selectedDayIso
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenWeekChartViewer(
                              trade.id,
                              chart.slot,
                              selectedDayIso
                            );
                          }
                        }}
                        className="week-thumb-card group rounded-2xl border border-[#8B5E3C] bg-[#FFFDF7] overflow-hidden flex flex-col text-left cursor-pointer outline-none"
                      >
                        {/* Shared 16:9 ChartThumb (object-fit: contain, safe trim, no cropping of axis or logo, compact slot pill shown in contact sheet) */}
                        <ChartThumb
                          chart={chart}
                          interactive={false}
                          showSlotPill={true}
                          alt={`${slotUpper} - #${idx + 1} ${trade.asset} - ${trade.session}`}
                          className="rounded-none border-0 border-b border-[#8B5E3C]"
                        />

                        {/* Two short lines under ChartThumb (NO trade note, NO "...") */}
                        <div className="p-2.5 bg-[#FFFDF7] space-y-1.5">
                          {/* Line 1: "RESULT - #1 XAUUSD - London" */}
                          <div
                            data-testid={`contact-card-line1-${trade.id}-${chart.slot}`}
                            className="font-heading text-[16px] font-bold text-[#5C3D2E] leading-snug break-words"
                          >
                            {slotUpper} - #{idx + 1} {trade.asset} -{' '}
                            {trade.session}
                          </div>

                          {/* Line 2: result pill (-$205 · -1.00R) + full mistake tag chips (wrapped) */}
                          <div
                            data-testid={`contact-card-line2-${trade.id}-${chart.slot}`}
                            className="flex flex-wrap items-center gap-1.5"
                          >
                            <span
                              className={`inline-block px-2 py-0.5 rounded-lg border border-[#8B5E3C] text-[14.5px] font-extrabold ${
                                isWin
                                  ? 'bg-[#BFE3C0]/85 text-[#2F6B3A]'
                                  : 'bg-[#F5B8B0]/85 text-[#9B2C20]'
                              }`}
                            >
                              {formatWholeDollarsSigned(trade.outcome)} ·{' '}
                              {formatRMultiple(rMult)}
                            </span>

                            {effectiveTags.length === 0 ? (
                              <span className="px-2 py-0.5 rounded-full bg-[#BFE3C0]/70 border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#2F6B3A]">
                                Clean
                              </span>
                            ) : (
                              effectiveTags.map((tag) => (
                                <span
                                  key={tag}
                                  className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[13.5px] font-extrabold ${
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
                        </div>
                      </div>
                    );
                  });
                })}
              </div>
            )}
          </section>
        ) : (
          /* DEFAULT 2-PANEL SPLIT: Left = Day's Trades & Thumbnails, Right = Day's Score, WHY THIS SCORE?, EOD Answers, Emotion, Lesson & REVIEW NOTES */
          <div className="week-2panel-split flex-1 min-h-0">
            {/* LEFT PANEL: That day's trades using shared TradeWithChartsRow */}
            <section
              aria-label="Day trades and charts"
              data-testid="day-review-trades-panel"
              className="paper-sheet p-2.5 flex flex-col min-h-0 h-full panel-scroll space-y-2"
            >
              <div className="px-3.5 py-1.5 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                  TRADES ON {formatReadableDate(selectedDayIso)} (
                  {trades.length})
                </h2>
                <span
                  data-testid="day-review-header-totals"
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
                <div className="space-y-1.5">
                  {trades.map((trade, idx) => {
                    const effectiveTags = getEffectiveTradeMistakes(
                      trade,
                      idx,
                      dayRecord,
                      settings
                    );
                    return (
                      <TradeWithChartsRow
                        key={trade.id}
                        dateIso={selectedDayIso}
                        trade={trade}
                        tradeIndex={idx}
                        dayRecord={dayRecord}
                        settings={settings}
                        effectiveTags={effectiveTags}
                        onOpenWeekChartViewer={onOpenWeekChartViewer}
                        testIdPrefix="day-review"
                      />
                    );
                  })}
                </div>
              )}
            </section>

            {/* RIGHT PANEL: Score, WHY THIS SCORE?, End-of-Day Review answers, Emotion, Lesson for tomorrow (shrink-0), and REVIEW NOTES */}
            <aside
              aria-label="Day discipline and review summary"
              data-testid="day-review-audit-panel"
              className="paper-sheet p-3 flex flex-col min-h-0 h-full panel-scroll space-y-2.5"
            >
              <div className="px-3.5 py-2 rounded-xl bg-[#E8E0A9] border-2 border-[#8B5E3C] shrink-0">
                <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                  DAY SCORE &amp; REVIEW
                </h2>
              </div>

              {/* 1. Score & Status Card */}
              <div
                data-testid="day-review-score-card"
                className={`p-3 rounded-2xl border-2 border-[#8B5E3C] flex items-center justify-between gap-3 shrink-0 ${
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
                  <div className="font-heading text-[15.5px] font-bold uppercase">
                    Discipline Status
                  </div>
                  <div className="text-[20px] font-extrabold">
                    {dayEval.status === 'green'
                      ? 'Clean Day ✓'
                      : dayEval.status === 'yellow'
                        ? 'Almost Clean (~)'
                        : dayEval.status === 'red'
                          ? 'Rule Broken ✕'
                          : 'No Activity'}
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-[15px] font-bold">Discipline Score</div>
                  <div className="text-[24px] font-extrabold leading-none">
                    {dayEval.isEmpty ? '—' : `${dayEval.score} / 100`}
                  </div>
                </div>
              </div>

              {/* 2. WHY THIS SCORE? (Phase D §9 — Uses shared evaluateDayDiscipline breakdown) */}
              <div
                data-testid="day-review-why-score"
                className="p-3 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5 shrink-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-heading text-[16.5px] font-bold uppercase text-[#8B5E3C] m-0 inline-flex items-center gap-1.5">
                    <HelpCircle className="w-4 h-4 text-[#8B5E3C]" />
                    <span>WHY THIS SCORE?</span>
                  </h3>
                  <span className="text-[14.5px] font-extrabold text-[#5C3D2E]">
                    Start: {dayEval.breakdown.base} pts
                  </span>
                </div>

                {dayEval.isEmpty ? (
                  <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                    No trades or checklist activity logged for this day.
                  </p>
                ) : activeDeductionItems.length === 0 ? (
                  <p className="text-[16px] font-extrabold text-[#2F6B3A] m-0">
                    No deductions — all rules and pre-trade checks were
                    followed!
                  </p>
                ) : (
                  <ul className="space-y-1.5 m-0 p-0 list-none">
                    {activeDeductionItems.map((item) => (
                      <li
                        key={item.key}
                        data-testid={`day-review-why-item-${item.key}`}
                        className="px-2.5 py-1.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/75 flex items-center justify-between gap-2 text-[15.5px] font-bold text-[#5C3D2E]"
                      >
                        <span>{item.label}</span>
                        <span className="px-2 py-0.5 rounded-lg bg-[#F5B8B0] border border-[#9B2C20] text-[14.5px] font-extrabold text-[#9B2C20] shrink-0">
                          {item.points} pts
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {dayEval.status === 'red' && (
                  <div
                    data-testid="day-review-rule-broken-reason"
                    className="px-2.5 py-1.5 rounded-xl bg-[#F8D0CC] border border-[#9B2C20] text-[15px] font-extrabold text-[#9B2C20]"
                  >
                    Rule broken reason:{' '}
                    {dayEval.overTradesCount > 0 && dayEval.ruleBreaksCount > 0
                      ? `${dayEval.overTradesCount} extra over-limit ${dayEval.overTradesCount === 1 ? 'trade' : 'trades'} and ${dayEval.ruleBreaksCount} major rule ${dayEval.ruleBreaksCount === 1 ? 'violation' : 'violations'}`
                      : dayEval.overTradesCount > 0
                        ? `${dayEval.overTradesCount} extra ${dayEval.overTradesCount === 1 ? 'trade' : 'trades'} above the ${dayEval.maxTradesLimit}-trade limit`
                        : `${dayEval.ruleBreaksCount} major rule ${dayEval.ruleBreaksCount === 1 ? 'violation' : 'violations'}`}
                  </div>
                )}
              </div>

              {/* 3. End-of-Day Review Answers */}
              <div
                data-testid="day-review-eod-answers"
                className="p-3 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5 shrink-0"
              >
                <h3 className="font-heading text-[16.5px] font-bold uppercase text-[#8B5E3C] m-0">
                  END-OF-DAY REVIEW ANSWERS
                </h3>

                {[
                  {
                    label: `Stuck to max ${dayEval.maxTradesLimit} trades`,
                    ok: effectiveAudit.stuckToMaxTrades,
                  },
                  {
                    label: `Respected ${getAccountForDay(dayRecord, settings).riskPct}% risk cap`,
                    ok: effectiveAudit.respectedRiskCap,
                  },
                  {
                    label: 'Traded inside London / NY windows',
                    ok: effectiveAudit.executedInAllowedWindows,
                  },
                ].map((q) => (
                  <div
                    key={q.label}
                    className="px-2.5 py-1.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/75 flex items-center justify-between gap-2 text-[15.5px] font-bold text-[#5C3D2E]"
                  >
                    <span>{q.label}</span>
                    <span
                      className={`px-2 py-0.5 rounded-lg border border-[#8B5E3C] text-[14.5px] font-extrabold ${
                        dayEval.isEmpty
                          ? 'bg-[#FFFBF2] text-[#8B5E3C]'
                          : q.ok
                            ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                            : 'bg-[#F5B8B0] text-[#9B2C20]'
                      }`}
                    >
                      {dayEval.isEmpty ? '—' : q.ok ? 'Yes ✓' : 'No ✕'}
                    </span>
                  </div>
                ))}
              </div>

              {/* 4. Emotion / Feelings */}
              <div
                data-testid="day-review-emotions"
                className="p-3 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1.5 shrink-0"
              >
                <h3 className="font-heading text-[16.5px] font-bold uppercase text-[#8B5E3C] m-0">
                  EMOTIONS &amp; FEELINGS
                </h3>
                {emotionsList.length === 0 ? (
                  <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                    No feelings logged for this day.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {emotionsList.map((em) => (
                      <span
                        key={em}
                        className="px-3 py-0.5 rounded-full bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[15.5px] font-extrabold text-[#5C3D2E]"
                      >
                        {em}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 5. Lesson for Tomorrow (fits its content — shrink-0, no flex-1 — Phase D §9) */}
              <div
                data-testid="day-review-lesson"
                className="p-3 rounded-2xl bg-[#E8E0A9]/55 border-2 border-[#8B5E3C] space-y-1 shrink-0"
              >
                <h3 className="font-heading text-[16.5px] font-bold uppercase text-[#8B5E3C] m-0">
                  LESSON FOR TOMORROW
                </h3>
                {lessonText ? (
                  <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-snug whitespace-pre-line">
                    {lessonText}
                  </p>
                ) : (
                  <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                    No lesson written for this day.
                  </p>
                )}
              </div>

              {/* 6. REVIEW NOTES (Phase D §9 — Saved review notes and quick-pick reasons of that day's trades) */}
              <div
                data-testid="day-review-notes-card"
                className="p-3 rounded-2xl bg-[#DCEEF2]/65 border-2 border-[#8B5E3C] space-y-1.5 shrink-0"
              >
                <h3 className="font-heading text-[16.5px] font-bold uppercase text-[#8B5E3C] m-0 inline-flex items-center gap-1.5">
                  <MessageSquareText className="w-4 h-4 text-[#8B5E3C]" />
                  <span>REVIEW NOTES ({dayReviewNotesList.length})</span>
                </h3>
                {dayReviewNotesList.length === 0 ? (
                  <p className="text-[15.5px] font-bold text-[#8B5E3C] m-0">
                    No review notes saved on trades for this day yet. Use the
                    quick-pick reason chips on any trade row on the left.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {dayReviewNotesList.map((item) => (
                      <div
                        key={item.trade.id}
                        data-testid={`day-review-note-item-${item.tradeNumber}`}
                        className="px-2.5 py-1.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[15.5px] font-bold text-[#5C3D2E]"
                      >
                        <span className="font-extrabold text-[#8B5E3C]">
                          #{item.tradeNumber} {item.trade.asset}:
                        </span>{' '}
                        <span>{item.reviewNote}</span>
                      </div>
                    ))}
                  </div>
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
// SUB-TAB 3: MISTAKES (Honest Costs: LOST main number, WON, NET + Full-Height Bar Chart + Shared TradeWithChartsRow in Expanded Rows)
// ============================================================================
interface MistakesSubTabProps {
  analytics: WeekAnalytics;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  onSelectDate: (dateIso: string) => void;
  onOpenWeekChartViewer: (
    tradeId: string,
    slot: TradeChartSlot,
    dateIso: string
  ) => void;
}

const MistakesSubTab: React.FC<MistakesSubTabProps> = React.memo(
  ({
    analytics,
    daysMap,
    settings,
    onSelectDate,
    onOpenWeekChartViewer,
  }) => {
    const [expandedTag, setExpandedTag] = useState<string | null>(null);
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;

    useEffect(() => {
      setExpandedTag(null);
    }, [analytics.weekStartIso]);

    // Phase D §7: Sort by LOST money descending (highest lostAbs first)
    const mistakesSortedByLost = useMemo(() => {
      return [...analytics.mistakeRows].sort((a, b) => {
        if (b.lostAbs !== a.lostAbs) return b.lostAbs - a.lostAbs;
        if (b.tradesCount !== a.tradesCount)
          return b.tradesCount - a.tradesCount;
        return a.totalPnl - b.totalPnl;
      });
    }, [analytics.mistakeRows]);

    const mergedChartData = useMemo(() => {
      return mistakesSortedByLost.map((row) => {
        const lostShort =
          row.lostAbs > 0
            ? `-$${Math.round(row.lostAbs).toLocaleString('en-US')}`
            : '$0';
        const lostTooltipText =
          row.lostAbs > 0
            ? `Lost -$${Math.round(row.lostAbs).toLocaleString('en-US')}`
            : 'Lost $0';
        const wonTooltipText =
          row.wonAmount > 0
            ? `Won +$${Math.round(row.wonAmount).toLocaleString('en-US')}`
            : 'Won $0';
        const netTooltipText = `Net ${formatWholeDollarsSigned(row.totalPnl)}`;
        const tradesText = `${row.tradesCount} ${
          row.tradesCount === 1 ? 'trade' : 'trades'
        }`;

        return {
          tag: row.tag,
          yLabel: `${row.tag} (${row.tradesCount})`,
          tradesCount: row.tradesCount,
          lostAmount: row.lostAmount,
          lostAbs: row.lostAbs,
          wonAmount: row.wonAmount,
          totalPnl: row.totalPnl,
          barLostMag: Math.max(12, Math.round(row.lostAbs)),
          shortBarLabel: `${lostShort} · ${tradesText}`,
          tooltipBreakdown: `${lostTooltipText} · ${wonTooltipText} · ${netTooltipText} (${tradesText})`,
          isMinor: row.isMinor,
        };
      });
    }, [mistakesSortedByLost]);

    // Nice round axis ticks up to the next round number above the largest loss (e.g. $0, $250, $500, $750, $1,000)
    const lossAxisScale = useMemo(() => {
      const rawMax =
        mergedChartData.length === 0
          ? 250
          : Math.max(...mergedChartData.map((d) => d.lostAbs), 100);
      let step = 250;
      if (rawMax <= 100) step = 25;
      else if (rawMax <= 250) step = 50;
      else if (rawMax <= 500) step = 100;
      else if (rawMax <= 1250) step = 250;
      else if (rawMax <= 2500) step = 500;
      else if (rawMax <= 5000) step = 1000;
      else step = 2500;

      const domainMax = Math.max(step, Math.ceil(rawMax / step) * step);
      const ticks: number[] = [];
      for (let v = 0; v <= domainMax; v += step) {
        ticks.push(v);
      }
      return { domainMax, ticks };
    }, [mergedChartData]);

    return (
      <div
        data-testid="week-subtab-panel-mistakes"
        className="week-subtab-body week-2panel-split flex-1 min-h-0"
      >
        {/* LEFT PANEL: ONE List of Mistakes This Week, Sorted by LOST (Most Costly First) */}
        <section
          aria-label="Mistakes this week"
          data-testid="week-mistakes-card"
          className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
        >
          <div className="px-3.5 py-2 rounded-xl bg-[#F8D0CC] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <h2 className="font-heading text-[18px] font-bold uppercase text-[#9B2C20] m-0">
              COMMON MISTAKES THIS WEEK (BY LOST $)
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
          ) : mistakesSortedByLost.length === 0 ? (
            <div
              data-testid="week-mistakes-empty-clean"
              className="p-5 rounded-2xl bg-[#BFE3C0]/70 border-2 border-[#8B5E3C] text-center text-[18px] font-extrabold text-[#2F6B3A]"
            >
              No mistakes tagged this week. Great discipline!
            </div>
          ) : (
            <div className="space-y-2.5">
              {mistakesSortedByLost.map((row) => {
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
                          {row.tradesCount === 1 ? 'trade' : 'trades'}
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

                      {/* Right: LOST (main number on pill), plus Won & Net in smaller text (Phase D §7) */}
                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <div className="flex flex-col items-end">
                          <span
                            data-testid={`week-mistake-lost-${row.tag}`}
                            className="px-3 py-0.5 rounded-xl bg-[#F5B8B0]/85 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#9B2C20]"
                          >
                            Lost{' '}
                            {row.lostAbs > 0
                              ? `-$${Math.round(row.lostAbs).toLocaleString('en-US')}`
                              : '$0'}
                          </span>
                          <span
                            data-testid={`week-mistake-won-net-${row.tag}`}
                            className="text-[13.5px] font-extrabold text-[#5C3D2E] mt-0.5"
                          >
                            Won{' '}
                            <strong className="text-[#2F6B3A]">
                              {row.wonAmount > 0
                                ? `+$${Math.round(row.wonAmount).toLocaleString('en-US')}`
                                : '$0'}
                            </strong>{' '}
                            - Net{' '}
                            <strong
                              className={
                                row.totalPnl >= 0
                                  ? 'text-[#2F6B3A]'
                                  : 'text-[#9B2C20]'
                              }
                            >
                              {formatWholeDollarsSigned(row.totalPnl)}
                            </strong>
                          </span>
                        </div>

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
                            <span>— vs last wk</span>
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

                    {/* Expanded Mistake Content: Shared TradeWithChartsRow for each trade */}
                    <div
                      data-testid={`week-mistake-accordion-wrapper-${row.tag}`}
                      data-expanded={isExpanded ? 'true' : 'false'}
                      className="collapsible-grid-wrapper"
                    >
                      <div className="collapsible-grid-inner">
                        {isExpanded && (
                          <div
                            data-testid={`week-mistake-expanded-${row.tag}`}
                            className="p-2.5 bg-[#FFFDF7] border-t-2 border-[#8B5E3C] space-y-1.5"
                          >
                            {row.trades.map((inst) => (
                              <TradeWithChartsRow
                                key={`${inst.date}-${inst.trade.id}`}
                                dateIso={inst.date}
                                weekdayShort={inst.weekdayShort}
                                showDateBadge={true}
                                trade={inst.trade}
                                tradeIndex={inst.tradeIndex}
                                dayRecord={daysMap[inst.date]}
                                settings={settings}
                                effectiveTags={inst.effectiveTags}
                                onOpenWeekChartViewer={onOpenWeekChartViewer}
                                onOpenDay={onSelectDate}
                                testIdPrefix={`week-mistake-${row.tag}-${inst.date}`}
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

        {/* RIGHT PANEL: Full-Height Horizontal Bar Chart Showing LOST Money per Mistake */}
        <section
          aria-label="Mistake count and cost chart"
          data-testid="week-chart-mistakes-merged"
          className="live-galaxy-card live-galaxy-chart-card paper-sheet p-3.5 flex flex-col min-h-0 h-full overflow-hidden space-y-3"
        >
          <GalaxyAuroraBg variant="card" />
          <div className="px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
              LOST MONEY &amp; BREAKDOWN BY MISTAKE
            </h2>
            <div className="flex items-center gap-2.5 text-[14.5px] font-extrabold text-[#5C3D2E]">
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

          <div className="live-galaxy-chart-plot-box flex-1 min-h-[320px] rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] p-3 flex flex-col">
            {mergedChartData.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-center text-[17px] font-bold text-[#8B5E3C]">
                No mistake data for this week.
              </div>
            ) : (
              <div className="flex-1 w-full h-full min-h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    layout="vertical"
                    data={mergedChartData}
                    margin={{ top: 14, right: 168, left: 10, bottom: 14 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={
                        darkChart
                          ? 'rgba(255, 255, 255, 0.12)'
                          : 'rgba(139, 94, 60, 0.25)'
                      }
                    />
                    <XAxis
                      type="number"
                      domain={[0, lossAxisScale.domainMax]}
                      ticks={lossAxisScale.ticks}
                      tickFormatter={(v: number) =>
                        `$${Math.round(v).toLocaleString('en-US')}`
                      }
                      stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
                      tick={{
                        fill: darkChart ? '#E2E8F0' : '#5C3D2E',
                        fontSize: 15.5,
                        fontWeight: 800,
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="yLabel"
                      interval={0}
                      width={176}
                      stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
                      tick={{
                        fill: darkChart ? '#F8FAFC' : '#5C3D2E',
                        fontSize: 16,
                        fontWeight: 800,
                      }}
                    />
                    <Tooltip
                      contentStyle={
                        darkChart
                          ? {
                              backgroundColor: 'rgba(10, 15, 20, 0.92)',
                              borderColor: 'rgba(248, 113, 113, 0.55)',
                              borderWidth: '1.5px',
                              borderRadius: '12px',
                              fontSize: '16px',
                              fontWeight: 700,
                              color: '#F8FAFC',
                            }
                          : {
                              backgroundColor: '#FFFDF7',
                              borderColor: '#8B5E3C',
                              borderWidth: '2px',
                              borderRadius: '12px',
                              fontSize: '16px',
                              fontWeight: 700,
                              color: '#5C3D2E',
                            }
                      }
                      itemStyle={darkChart ? { color: '#FCA5A5' } : undefined}
                      formatter={(
                        _val: number,
                        _name: string,
                        item: {
                          payload?: {
                            tooltipBreakdown?: string;
                          };
                        }
                      ) => [
                        item?.payload?.tooltipBreakdown || '',
                        'Cost Breakdown',
                      ]}
                    />
                    <Bar
                      dataKey="barLostMag"
                      name="Lost Money"
                      stroke={darkChart ? 'rgba(255, 255, 255, 0.35)' : '#8B5E3C'}
                      strokeWidth={2}
                      barSize={34}
                      minPointSize={10}
                      radius={[0, 10, 10, 0]}
                      isAnimationActive={false}
                    >
                      {mergedChartData.map((entry) => (
                        <Cell
                          key={entry.tag}
                          fill={
                            darkChart
                              ? entry.isMinor
                                ? 'rgba(251, 191, 36, 0.85)'
                                : 'rgba(248, 113, 113, 0.82)'
                              : entry.isMinor
                                ? '#F7E2A0'
                                : '#F5B8B0'
                          }
                        />
                      ))}
                      <LabelList
                        dataKey="shortBarLabel"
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
                          const h = Number(props.height) || 34;
                          return (
                            <text
                              x={x + w + 10}
                              y={y + h / 2 + 5}
                              textAnchor="start"
                              fill={darkChart ? '#F8FAFC' : '#5C3D2E'}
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
// SUB-TAB 4: IMPROVE (Top 3 Auto Insights + SUGGESTED FOCUS FOR NEXT WEEK + Lessons Grouped by Day + Full-Height Equal-Gap Reflection)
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
    const top3Insights = useMemo(
      () => analytics.autoInsights.slice(0, 3),
      [analytics.autoInsights]
    );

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

    const scheduleAutoSave = (
      nextPatch: {
        wentWell: string;
        lesson: string;
        nextRule: string;
      },
      immediate = false
    ) => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      if (immediate) {
        pendingRef.current = null;
        onSaveReflection(analytics.weekStartIso, nextPatch);
        setSaveStatus('saved');
        return;
      }
      setSaveStatus('saving');
      pendingRef.current = {
        weekStartIso: analytics.weekStartIso,
        patch: nextPatch,
      };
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

    const handleNextRuleChange = (val: string, immediate = false) => {
      const clamped = val.slice(0, 140);
      setNextRule(clamped);
      scheduleAutoSave({ wentWell, lesson, nextRule: clamped }, immediate);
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

    const suggestedFocus = analytics.suggestedFocusForNextWeek;

    return (
      <div
        data-testid="week-subtab-panel-improve"
        className="week-subtab-body week-improve-split flex-1 min-h-0"
      >
        {/* LEFT PANEL: Top 3 Auto Insights + SUGGESTED FOCUS FOR NEXT WEEK + Lessons & Mistake Notes Grouped by Day */}
        <section
          aria-label="What I need to improve"
          data-testid="week-learn-card"
          className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll space-y-3"
        >
          {/* 1. TOP 3 AUTO INSIGHTS ONLY */}
          <div
            data-testid="week-auto-insights-block"
            className="p-3 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-2 shrink-0"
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
                    className="px-3 py-2 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C]/80 flex items-center gap-2.5 text-[16px] font-bold text-[#5C3D2E]"
                  >
                    {renderInsightIcon(bullet.icon)}
                    <span>{bullet.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 2. SUGGESTED FOCUS FOR NEXT WEEK (Phase D §8 — Based on the mistake with the highest LOST money; skipped if no mistake) */}
          {suggestedFocus && (
            <div
              data-testid="week-suggested-focus-card"
              className="p-3.5 rounded-2xl bg-[#F2D29B]/65 border-2 border-[#8B5E3C] space-y-2 shrink-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-[#8B5E3C] shrink-0" />
                  <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                    SUGGESTED FOCUS FOR NEXT WEEK
                  </h2>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-[#F8D0CC] border border-[#9B2C20] text-[14px] font-extrabold text-[#9B2C20]">
                  Top loss: {suggestedFocus.tag} (-
                  {formatWholeDollarsAbs(suggestedFocus.lostAbs)} across{' '}
                  {suggestedFocus.tradesCount}{' '}
                  {suggestedFocus.tradesCount === 1 ? 'trade' : 'trades'})
                </span>
              </div>

              <div className="p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3">
                <p
                  data-testid="week-suggested-focus-rule-text"
                  className="text-[17px] font-extrabold text-[#5C3D2E] m-0"
                >
                  &ldquo;{suggestedFocus.suggestedRule}&rdquo;
                </p>
                <button
                  type="button"
                  data-testid="suggested-focus-use-rule-btn"
                  onClick={() =>
                    handleNextRuleChange(suggestedFocus.suggestedRule, true)
                  }
                  className="touch-btn px-3.5 py-1.5 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#2F6B3A] cursor-pointer shrink-0"
                >
                  Use as my rule
                </button>
              </div>
            </div>
          )}

          {/* 3. LESSONS & MISTAKE NOTES GROUPED BY DAY (Only Latest Day Open by Default) */}
          <div
            data-testid="week-lessons-written-block"
            className="p-3 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-2.5 flex-1"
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

        {/* RIGHT PANEL: MY WEEKLY REFLECTION (Stacked with equal 16px gaps, textareas share panel height equally via flex: 1 — Phase D §8) */}
        <section
          aria-label="My weekly reflection"
          data-testid="week-reflection-card"
          className="paper-sheet p-3.5 flex flex-col min-h-0 h-full panel-scroll gap-4"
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
              className="touch-btn px-3 py-1 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-4 h-4 text-[#8B5E3C]" />
              <span>Copy week summary</span>
            </button>
          </div>

          <div className="flex-1 min-h-0 flex flex-col gap-4">
            {/* 1. What went well this week (flex-1 so it shares panel height equally) */}
            <div className="flex-1 min-h-[120px] flex flex-col gap-1.5">
              <label
                htmlFor="week-reflection-went-well"
                className="font-heading text-[16px] font-bold uppercase text-[#2F6B3A] block shrink-0"
              >
                What went well this week
              </label>
              <textarea
                id="week-reflection-went-well"
                data-testid="week-reflection-went-well"
                rows={4}
                value={wentWell}
                onChange={(e) => handleWentWellChange(e.target.value)}
                placeholder="Clean entries, respected sessions, stayed patient..."
                className="flex-1 w-full p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
              />
            </div>

            {/* 2. Biggest lesson (flex-1 so it shares panel height equally) */}
            <div className="flex-1 min-h-[120px] flex flex-col gap-1.5">
              <label
                htmlFor="week-reflection-lesson"
                className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C] block shrink-0"
              >
                Biggest lesson
              </label>
              <textarea
                id="week-reflection-lesson"
                data-testid="week-reflection-lesson"
                rows={4}
                value={lesson}
                onChange={(e) => handleLessonChange(e.target.value)}
                placeholder="What pattern or habit stood out most this week?"
                className="flex-1 w-full p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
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
                    onClick={() => handleNextRuleChange(chipText, true)}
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
                onChange={(e) => handleNextRuleChange(e.target.value, false)}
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
    const [chartsOnlyMode, setChartsOnlyMode] = useState(false);
    const [weekSlideDir, setWeekSlideDir] = useState<'left' | 'right' | null>(
      null
    );
    const { isLive } = useLive();
    const weekSubTabsRef = useRef<HTMLDivElement | null>(null);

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
          (d) => d.dateIso === prev && (d.weekdayIdx < 5 || d.hasTrades)
        );
        return existsInWeek ? prev : defaultDayForWeek;
      });
    }, [analytics.daysStrip, defaultDayForWeek]);

    const selectedDayRecord =
      daysMap[selectedDayIso] || createEmptyDay(selectedDayIso);
    const selectedDayChartsCount = (selectedDayRecord.trades || []).reduce(
      (sum, t) => sum + (t.charts?.length || 0),
      0
    );

    const handleSelectWeek = useCallback(
      (anyDateInWeekIso: string) => {
        const normalizedMonday = getWeekStartMondayISO(anyDateInWeekIso);
        if (isLive) {
          setWeekSlideDir(
            normalizedMonday > weekStartIso
              ? 'right'
              : normalizedMonday < weekStartIso
                ? 'left'
                : null
          );
        }
        setWeekStartIso(normalizedMonday);
        try {
          window.localStorage.setItem(
            LAST_VIEWED_WEEK_STORAGE_KEY,
            normalizedMonday
          );
        } catch {
          // Ignore
        }
      },
      [isLive, weekStartIso]
    );

    // Jump from SUMMARY day strip directly to DAY REVIEW for that day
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
      initialSlot: TradeChartSlot | null;
      initialDateIso: string | null;
    }>({
      open: false,
      initialTradeId: null,
      initialSlot: null,
      initialDateIso: null,
    });

    const handleOpenWeekChartViewer = useCallback(
      (tradeId: string, slot: TradeChartSlot, dateIso: string) => {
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
                    `${m.tag} (${m.tradesCount}x, Lost -$${Math.round(m.lostAbs)}, Net ${formatWholeDollarsSigned(m.totalPnl)})`
                )
                .join(', ');

        const lines = [
          `WEEKLY REVIEW: ${rangeStr}`,
          `Net P&L: ${formatCurrency(s.netPnl, true)} (${formatRMultiple(s.totalR)})`,
          `Trades: ${s.tradesCount} (${s.overTradesCount} over limit) | Win rate: ${s.winRate.toFixed(0)}% (${s.wins}W/${s.losses}L)`,
          `Avg Discipline Score: ${s.activeDaysCount > 0 ? `${s.avgDisciplineScore}/100` : 'N/A'} | Rule-broken days: ${s.ruleBrokenDaysCount} of ${s.activeDaysCount}`,
          `Top mistakes: ${topMistakesStr}`,
          `What went well: ${draftReflection.wentWell.trim() || '—'}`,
          `Biggest lesson: ${draftReflection.lesson.trim() || '—'}`,
          `ONE rule for next week: ${draftReflection.nextRule.trim() || '—'}`,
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
          {/* TOP BAR (Phase D §11: Compressed on Tablet so content starts within top 25% of screen, Week selector on one row, sticky sub-tabs, 48px touch targets) */}
          <div
            data-testid="week-top-bar"
            className="paper-sheet week-top-bar-tablet-compact week-subtabs-sticky-row px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0"
          >
            {/* Left / Row 1 on Tablet: Week Selector on ONE row */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                data-testid="week-prev-btn"
                onClick={() =>
                  handleSelectWeek(shiftDateISO(analytics.weekStartIso, -7))
                }
                aria-label="Previous week"
                className="touch-btn week-touch-target h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Prev</span>
              </button>

              <button
                type="button"
                data-testid="week-range-picker-trigger"
                onClick={() => setIsDatePickerOpen((prev) => !prev)}
                title="Click to pick any date and jump to its week"
                className="touch-btn week-touch-target h-[40px] px-3.5 rounded-xl bg-[#BFE3C0]/70 border-2 border-[#8B5E3C] font-heading text-[17px] font-bold text-[#2F6B3A] inline-flex items-center gap-2 cursor-pointer"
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
                className="touch-btn week-touch-target h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                data-testid="week-this-week-btn"
                disabled={analytics.isCurrentWeek}
                onClick={() => handleSelectWeek(currentWeekMondayIso)}
                className="touch-btn week-touch-target h-[40px] px-3 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer disabled:opacity-50"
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
                    className="touch-input week-touch-target h-[40px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] outline-none cursor-pointer"
                  />
                </div>
              )}

              {/* Hide "Complete" badge on tablet (<1280px) so week selector stays on one single row */}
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

            {/* Right / Row 2 on Tablet: 4 Sub-Tabs + Tablet 48px Icon Buttons for "Charts only" and "Open on TODAY" */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 w-full xl:w-auto">
              <div
                ref={weekSubTabsRef}
                role="tablist"
                aria-label="Weekly review sub-tabs"
                data-testid="week-subtabs-bar"
                className="relative flex flex-wrap items-center gap-1.5"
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
                      className={`touch-btn week-touch-target h-[40px] px-3.5 rounded-xl font-heading text-[16px] font-bold tracking-wide cursor-pointer transition-colors ${
                        isActive
                          ? 'border-2 border-[#8B5E3C] text-[#5C3D2E]'
                          : 'border border-[#8B5E3C]/60 text-[#8B5E3C]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
                <SlidingTabMarker
                  containerRef={weekSubTabsRef}
                  activeSelector={`[data-testid="week-subtab-${activeSubTab}"]`}
                  activeKey={activeSubTab}
                />
              </div>

              {/* Tablet (< 1280px) 48px icon buttons for "Charts only" and "Open on TODAY" when on DAY REVIEW */}
              {activeSubTab === 'day-review' && (
                <div className="flex xl:hidden items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="day-review-tablet-charts-only-btn"
                    aria-label={
                      chartsOnlyMode
                        ? 'Show trades and review'
                        : `Charts only (${selectedDayChartsCount})`
                    }
                    title={
                      chartsOnlyMode
                        ? 'Show trades and review'
                        : `Charts only (${selectedDayChartsCount})`
                    }
                    aria-pressed={chartsOnlyMode}
                    onClick={() => setChartsOnlyMode((prev) => !prev)}
                    className={`touch-btn week-touch-target w-[48px] h-[48px] rounded-xl border-2 border-[#8B5E3C] flex items-center justify-center cursor-pointer ${
                      chartsOnlyMode
                        ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                        : 'bg-[#DCEEF2] text-[#5C3D2E]'
                    }`}
                  >
                    {chartsOnlyMode ? (
                      <LayoutList className="w-5 h-5" />
                    ) : (
                      <Grid className="w-5 h-5" />
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid="day-review-tablet-open-today-btn"
                    aria-label="Open on TODAY"
                    title="Open on TODAY"
                    onClick={() => onSelectDayToEdit(selectedDayIso)}
                    className="touch-btn week-touch-target w-[48px] h-[48px] rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                  >
                    <ExternalLink className="w-5 h-5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* ACTIVE SUB-TAB CONTENT */}
          <div
            key={`${weekStartIso}-${activeSubTab}`}
            className={`flex-1 min-h-0 flex flex-col ${
              weekSlideDir === 'right'
                ? 'live-slide-from-right'
                : weekSlideDir === 'left'
                  ? 'live-slide-from-left'
                  : ''
            }`}
          >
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
              chartsOnlyMode={chartsOnlyMode}
              onToggleChartsOnlyMode={() => setChartsOnlyMode((prev) => !prev)}
              onSelectDayIso={setSelectedDayIso}
              onOpenOnToday={onSelectDayToEdit}
              onOpenWeekChartViewer={handleOpenWeekChartViewer}
            />
          )}

          {activeSubTab === 'mistakes' && (
            <MistakesSubTab
              analytics={analytics}
              daysMap={daysMap}
              settings={settings}
              onSelectDate={onSelectDayToEdit}
              onOpenWeekChartViewer={handleOpenWeekChartViewer}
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
