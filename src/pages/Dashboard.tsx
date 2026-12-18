import React, { useState, useEffect, useRef, Suspense } from 'react';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import { TradeEntry } from '../types/trade';
import { DashboardAnalytics } from '../utils/calculations';
import { prefetchDaySignedUrls } from '../utils/chartStorage';
import {
  getAnalyticsViewLabel,
  resolveAnalyticsMode,
} from '../utils/tradingMode';
import { EffectiveLayout } from '../hooks/useLayoutMode';
import { AnimatedNumber } from '../components/animations/AnimatedNumber';
import { SlidingTabMarker } from '../components/live/SlidingTabMarker';
import {
  CalendarHeatmap,
  EquityCurveChart,
  MistakeBarChart,
  EmotionDonutChart,
  WinLossChart,
} from '../components/Charts';
import { RulesVsResultsCard } from '../components/RulesVsResultsCard';

const LazyChartViewerModal = React.lazy(
  () => import('../components/ChartViewerModal')
);
const LazyTimeDayTab = React.lazy(() => import('../components/TimeDayTab'));
const LazyPatternsTab = React.lazy(() => import('../components/PatternsTab'));

export type HistorySubTabId = 'overview' | 'time-day' | 'patterns';

// Remember the last chosen HISTORY sub-tab while the app is open (same pattern as WeeklyReview)
let rememberedHistorySubTab: HistorySubTabId = 'overview';

const HISTORY_SUB_TABS: Array<{
  id: HistorySubTabId;
  label: string;
  pastelBg: string;
}> = [
  { id: 'overview', label: 'OVERVIEW', pastelBg: '#DCEEF2' },
  { id: 'time-day', label: 'TIME & DAY', pastelBg: '#F2D29B' },
  { id: 'patterns', label: 'PATTERNS', pastelBg: '#E2DCEB' },
];

interface DashboardProps {
  effectiveLayout?: EffectiveLayout;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  analytics: DashboardAnalytics;
  onSelectDayToEdit: (dateIso: string) => void;
  onOpenSettings?: () => void;
  onUpdateTradeForDate?: (
    dateIso: string,
    tradeId: string,
    patch: Partial<TradeEntry>
  ) => void;
}

export const Dashboard: React.FC<DashboardProps> = React.memo(
  ({
    effectiveLayout = 'desktop',
    daysMap,
    settings,
    analytics,
    onSelectDayToEdit,
    onOpenSettings,
    onUpdateTradeForDate,
  }) => {
    const [activeSubTab, setActiveSubTab] = useState<HistorySubTabId>(
      () => rememberedHistorySubTab
    );
    const historySubTabsRef = useRef<HTMLDivElement | null>(null);
    const [viewerDateIso, setViewerDateIso] = useState<string | null>(null);
    const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
      () =>
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    );

    const handleSelectSubTab = (next: HistorySubTabId) => {
      rememberedHistorySubTab = next;
      setActiveSubTab(next);
    };

    const analyticsMode = resolveAnalyticsMode(settings);
    const analyticsViewLabel = getAnalyticsViewLabel(analyticsMode);

    useEffect(() => {
      if (typeof window === 'undefined' || !window.matchMedia) return;
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = (e: MediaQueryListEvent) =>
        setPrefersReducedMotion(e.matches);
      setPrefersReducedMotion(mq.matches);
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }, []);

    const totalTradingDays = analytics.activeTradingDaysCount;
    const cleanDays = analytics.cleanDaysCount;
    const isTablet = effectiveLayout === 'tablet';
    const chartAnimActive = !isTablet && !prefersReducedMotion;

    const handleViewDayCharts = (dateIso: string) => {
      const targetDay = daysMap[dateIso];
      if (!targetDay) return;
      void prefetchDaySignedUrls(targetDay);
      setViewerDateIso(dateIso);
    };

    const viewerDayRecord = viewerDateIso ? daysMap[viewerDateIso] : undefined;

    return (
      <>
        <div
          data-testid="history-page-shell"
          className="history-page-shell flex flex-col gap-2"
        >
          {/* HISTORY Sub-Tab Bar (same SlidingTabMarker & pastel style as WEEK / BACKTEST) */}
          <div className="paper-sheet px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div
              ref={historySubTabsRef}
              role="tablist"
              aria-label="History sub-tabs"
              data-testid="history-subtabs-bar"
              className="relative flex flex-wrap items-center gap-1.5"
            >
              {HISTORY_SUB_TABS.map((tab) => {
                const isActive = activeSubTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    data-testid={`history-subtab-${tab.id}`}
                    aria-selected={isActive}
                    onClick={() => handleSelectSubTab(tab.id)}
                    style={{
                      backgroundColor: isActive ? tab.pastelBg : '#FFFBF2',
                    }}
                    className={`touch-btn h-[38px] px-3.5 rounded-xl font-heading text-[15px] sm:text-[16px] font-bold tracking-wide cursor-pointer transition-colors ${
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
                containerRef={historySubTabsRef}
                activeSelector={`[data-testid="history-subtab-${activeSubTab}"]`}
                activeKey={activeSubTab}
              />
            </div>

            <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#5C3D2E]">
              <span
                data-testid="history-analytics-view-chip"
                className="px-2.5 py-0.5 rounded-full bg-[#F0DED4] border border-[#8B5E3C] font-extrabold"
              >
                {analyticsViewLabel}
              </span>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="no-scale-active underline text-[13px] font-extrabold text-[#8B5E3C] hover:text-[#5C3D2E] cursor-pointer"
                >
                  Settings
                </button>
              )}
            </div>
          </div>

          {activeSubTab === 'overview' && (
          <div className="history-grid flex-1 min-h-0">
          {/* LEFT / TOP: Summary Bar + 6-Row Monthly Calendar with Selected-Day Strip & Fixed Legend Below */}
          <div className="history-calendar-panel paper-sheet p-3 sm:p-3.5 flex flex-col min-h-0 h-full gap-2 overflow-hidden">
            <div
              data-testid="history-summary-banner"
              className="px-3.5 py-2 rounded-xl bg-[#F0DED4] border-2 border-[#8B5E3C] text-[15px] sm:text-[16px] font-bold text-[#5C3D2E] shrink-0"
            >
              {totalTradingDays === 0 ? (
                <span>
                  Your progress will show up here after your first day.
                </span>
              ) : (
                <span>
                  You followed all rules on{' '}
                  <strong className="text-[#2F6B3A]">
                    {cleanDays} of your last {totalTradingDays}
                  </strong>{' '}
                  trading {totalTradingDays === 1 ? 'day' : 'days'}
                  {analytics.weeklyOverTradesCount > 0 ? (
                    <>
                      {' '}
                      •{' '}
                      <strong
                        data-testid="weekly-over-trades-summary"
                        className="text-[#9B2C20]"
                      >
                        {analytics.weeklyOverTradesCount}{' '}
                        {analytics.weeklyOverTradesCount === 1
                          ? 'over-trade'
                          : 'over-trades'}{' '}
                        this week
                      </strong>
                    </>
                  ) : null}
                  .
                </span>
              )}
            </div>

            <CalendarHeatmap
              daysMap={daysMap}
              settings={settings}
              onSelectDate={onSelectDayToEdit}
              onViewDayCharts={handleViewDayCharts}
            />
          </div>

          {/* RIGHT / BOTTOM: Stat Cards (including Over-trading days next to Rule Breaks) + 2x2 Charts Grid */}
          <div className="history-stats-panel paper-sheet p-3 sm:p-3.5 flex flex-col min-h-0 h-full gap-2.5 panel-scroll">
            {/* Stat Cards Grid */}
            <div className="history-stat-cards-grid shrink-0">
              {/* 1. Win Rate */}
              <div className="px-3 py-2 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <div className="text-[15px] font-bold text-[#8B5E3C]">
                  Win Rate
                </div>
                <div className="text-[22px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5">
                  <AnimatedNumber
                    value={analytics.winRate}
                    formatter={(v) => `${v.toFixed(0)}%`}
                  />
                </div>
                <div className="text-[14px] font-bold text-[#5C3D2E] mt-0.5">
                  {analytics.wins} {analytics.wins === 1 ? 'win' : 'wins'} /{' '}
                  {analytics.losses} {analytics.losses === 1 ? 'loss' : 'losses'}
                </div>
              </div>

              {/* 2. Average Discipline */}
              <div className="px-3 py-2 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <div className="text-[15px] font-bold text-[#2F6B3A]">
                  Avg Discipline
                </div>
                <div className="text-[22px] font-extrabold text-[#2F6B3A] leading-tight mt-0.5">
                  <AnimatedNumber
                    value={analytics.avgDisciplineScore}
                    formatter={(v) => `${Math.round(v)} / 100`}
                  />
                </div>
                <div className="text-[14px] font-bold text-[#2F6B3A] mt-0.5">
                  Daily habit score
                </div>
              </div>

              {/* 3. Rule Breaks (§3: show number of rule-broken DAYS as big number, sub-label "days with a rule break", and second small line "N violations in total") */}
              <div className="px-3 py-2 rounded-xl bg-[#F8D0CC] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <div className="text-[15px] font-bold text-[#9B2C20]">
                  Rule Breaks
                </div>
                <div
                  data-testid="stat-rule-breaks"
                  className="text-[22px] font-extrabold text-[#9B2C20] leading-tight mt-0.5"
                >
                  <AnimatedNumber
                    value={analytics.ruleBrokenDaysCount}
                    formatter={(v) => Math.round(v).toString()}
                  />
                </div>
                <div className="mt-0.5 space-y-0.5">
                  <div
                    data-testid="stat-rule-breaks-sublabel"
                    className="text-[13px] font-bold text-[#9B2C20] leading-tight"
                  >
                    {analytics.ruleBrokenDaysCount === 1
                      ? 'day with a rule break'
                      : 'days with a rule break'}
                  </div>
                  <div
                    data-testid="stat-rule-breaks-total-violations"
                    className="text-[11.5px] font-extrabold text-[#9B2C20]/85 leading-tight"
                  >
                    {analytics.totalRuleViolations}{' '}
                    {analytics.totalRuleViolations === 1
                      ? 'violation in total'
                      : 'violations in total'}
                  </div>
                </div>
              </div>

              {/* 4. Over-trading days (next to Rule Breaks — §1.2) */}
              <div className="px-3 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <div className="text-[15px] font-bold text-[#9B2C20]">
                  Over-trading days
                </div>
                <div
                  data-testid="stat-over-trading-days"
                  className="text-[22px] font-extrabold text-[#9B2C20] leading-tight mt-0.5"
                >
                  <AnimatedNumber
                    value={analytics.overTradingDaysCount}
                    formatter={(v) => Math.round(v).toString()}
                  />
                </div>
                <div className="text-[14px] font-bold text-[#9B2C20] mt-0.5">
                  Exceeded trade limit
                </div>
              </div>

              {/* 5. Small Mistakes */}
              <div className="px-3 py-2 rounded-xl bg-[#F7E2A0] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <div className="text-[15px] font-bold text-[#8B5E3C]">
                  Small Mistakes
                </div>
                <div className="text-[22px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5">
                  <AnimatedNumber
                    value={analytics.totalSmallMistakes}
                    formatter={(v) => Math.round(v).toString()}
                  />
                </div>
                <div className="text-[14px] font-bold text-[#5C3D2E] mt-0.5">
                  Early / late entries
                </div>
              </div>

              {/* 6. Trades without full checks (§2c) */}
              <div className="px-3 py-2 rounded-xl bg-[#E8E0A9] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <div className="text-[14.5px] font-bold text-[#8B5E3C] leading-tight">
                  Trades without full checks
                </div>
                <div
                  data-testid="stat-trades-without-full-checks"
                  className="text-[22px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5"
                >
                  <AnimatedNumber
                    value={analytics.tradesWithoutFullChecksCount}
                    formatter={(v) => Math.round(v).toString()}
                  />
                </div>
                <div className="text-[13.5px] font-bold text-[#5C3D2E] mt-0.5">
                  Fewer than 3/3 checks
                </div>
              </div>

              {/* 7. Current Streak */}
              <div className="px-3 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <div className="text-[15px] font-bold text-[#8B5E3C]">
                  Current Streak
                </div>
                <div
                  data-testid="stat-current-streak"
                  className="text-[22px] font-extrabold text-[#5C3D2E] leading-tight mt-0.5"
                >
                  <span
                    className={
                      analytics.currentDisciplineStreak >= 1
                        ? 'live-streak-flame inline-block'
                        : 'inline-block'
                    }
                  >
                    🔥
                  </span>{' '}
                  <AnimatedNumber
                    value={analytics.currentDisciplineStreak}
                    formatter={(v) => {
                      const n = Math.round(v);
                      return `${n} ${n === 1 ? 'day' : 'days'}`;
                    }}
                  />
                </div>
                <div className="text-[14px] font-bold text-[#5C3D2E] mt-0.5">
                  Best: {analytics.bestDisciplineStreak}{' '}
                  {analytics.bestDisciplineStreak === 1 ? 'day' : 'days'}
                </div>
              </div>
            </div>

            {/* 2-Column Charts Grid */}
            <div className="history-charts-grid shrink-0">
              {/* 1. Profit Over Time */}
              <section className="chart-card flex flex-col min-h-[210px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden">
                <div className="px-3.5 py-1.5 bg-[#BFE3C0] border-b-2 border-[#8B5E3C] shrink-0">
                  <h2 className="font-heading text-[18px] font-bold uppercase text-[#2F6B3A] m-0">
                    PROFIT OVER TIME
                  </h2>
                </div>
                <div className="p-2 flex-1 flex flex-col min-h-0">
                  <EquityCurveChart
                    data={analytics.equityCurve}
                    isAnimationActive={chartAnimActive}
                  />
                </div>
              </section>

              {/* 2. Most Common Mistakes */}
              <section className="chart-card flex flex-col min-h-[210px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden">
                <div className="px-3.5 py-1.5 bg-[#F8D0CC] border-b-2 border-[#8B5E3C] shrink-0">
                  <h2 className="font-heading text-[18px] font-bold uppercase text-[#9B2C20] m-0">
                    MOST COMMON MISTAKES
                  </h2>
                </div>
                <div className="p-2 flex-1 flex flex-col min-h-0">
                  <MistakeBarChart
                    data={analytics.mistakeChartData}
                    isAnimationActive={chartAnimActive}
                  />
                </div>
              </section>

              {/* 3. Feelings */}
              <section className="chart-card flex flex-col min-h-[210px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden">
                <div className="px-3.5 py-1.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] shrink-0">
                  <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                    FEELINGS
                  </h2>
                </div>
                <div className="p-2 flex-1 flex flex-col min-h-0">
                  <EmotionDonutChart
                    data={analytics.emotionChartData}
                    isAnimationActive={chartAnimActive}
                  />
                </div>
              </section>

              {/* 4. Win / Loss */}
              <section className="chart-card flex flex-col min-h-[210px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden">
                <div className="px-3.5 py-1.5 bg-[#DCEEF2] border-b-2 border-[#8B5E3C] shrink-0">
                  <h2 className="font-heading text-[18px] font-bold uppercase text-[#8B5E3C] m-0">
                    WIN / LOSS
                  </h2>
                </div>
                <div className="p-2 flex-1 flex flex-col min-h-0">
                  <WinLossChart
                    wins={analytics.wins}
                    losses={analytics.losses}
                    isAnimationActive={chartAnimActive}
                  />
                </div>
              </section>
            </div>

            {/* §2: RULES vs RESULTS moved to the bottom of the right panel, below the charts, collapsed by default */}
            <RulesVsResultsCard
              daysMap={daysMap}
              settings={settings}
              onSelectDate={onSelectDayToEdit}
            />
          </div>
          </div>
          )}

          {activeSubTab !== 'overview' && (
            <div className="flex-1 min-h-0">
              <Suspense
                fallback={
                  <div className="h-full w-full paper-sheet flex items-center justify-center p-6">
                    <span className="font-heading text-[18px] font-bold text-[#8B5E3C] uppercase">
                      Loading...
                    </span>
                  </div>
                }
              >
                {activeSubTab === 'time-day' && (
                  <LazyTimeDayTab
                    daysMap={daysMap}
                    settings={settings}
                    onSelectDayToEdit={onSelectDayToEdit}
                    onOpenSettings={onOpenSettings}
                  />
                )}
                {activeSubTab === 'patterns' && (
                  <LazyPatternsTab
                    daysMap={daysMap}
                    settings={settings}
                    onJumpToTimeDay={() => handleSelectSubTab('time-day')}
                    onOpenSettings={onOpenSettings}
                  />
                )}
              </Suspense>
            </div>
          )}
        </div>

        {/* In-App Chart Viewer opened from History Selected-Day Strip */}
        {viewerDateIso && viewerDayRecord && (
          <Suspense fallback={null}>
            <LazyChartViewerModal
              isOpen={Boolean(viewerDateIso)}
              day={viewerDayRecord}
              settings={settings}
              onClose={() => setViewerDateIso(null)}
              onUpdateTrade={(tradeId, patch) => {
                onUpdateTradeForDate?.(viewerDateIso, tradeId, patch);
              }}
              onEditTrade={() => {
                const targetIso = viewerDateIso;
                setViewerDateIso(null);
                onSelectDayToEdit(targetIso);
              }}
            />
          </Suspense>
        )}
      </>
    );
  }
);

Dashboard.displayName = 'Dashboard';
export default Dashboard;
