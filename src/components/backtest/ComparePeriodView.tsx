import React from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { BookOpen, Info, TrendingUp } from 'lucide-react';
import {
  PeriodCompareResult,
  PeriodCumulativePoint,
  PeriodSideSummary,
} from '../../utils/compareEngine';
import {
  formatBacktestSignedR,
  round2,
} from '../../utils/backtestCalculations';
import { GalaxyAuroraBg } from '../live/GalaxyAuroraBg';
import { useLive } from '../../contexts/LiveThemeContext';

interface ComparePeriodViewProps {
  result: PeriodCompareResult;
}

const rColorClass = (val: number): string => {
  if (val > 0) return 'text-[#14532d]';
  if (val < 0) return 'text-[#7f1d1d]';
  return 'text-[#5C3D2E]';
};

interface PeriodSummaryCardProps {
  title: string;
  roleLabel: string;
  headerBg: string;
  isLive?: boolean;
  summary: PeriodSideSummary;
  testId: string;
}

const PeriodSummaryCard: React.FC<PeriodSummaryCardProps> = React.memo(
  ({ title, roleLabel, headerBg, isLive = false, summary, testId }) => {
    return (
      <section
        data-testid={testId}
        className="paper-sheet overflow-hidden flex flex-col"
      >
        <div
          className={`px-4 py-2.5 border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2 ${headerBg}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2.5 py-0.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] shrink-0">
              {roleLabel}
            </span>
            <h3 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0 truncate">
              {title}
            </h3>
          </div>
          {isLive && (
            <span className="px-2.5 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 shrink-0">
              <BookOpen className="w-4 h-4" />
              <span>Read-only</span>
            </span>
          )}
        </div>

        {/* 6 Bigger KPI Tiles (24px numbers, 16px labels) */}
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/50">
            <div className="text-[16px] font-extrabold text-[#8B5E3C] leading-tight">
              Net R
            </div>
            <div
              className={`font-heading text-[24px] font-bold tabular-nums leading-tight mt-1 ${rColorClass(summary.netR)}`}
            >
              {formatBacktestSignedR(summary.netR)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/50">
            <div className="text-[16px] font-extrabold text-[#8B5E3C] leading-tight">
              Days
            </div>
            <div className="font-heading text-[24px] font-bold tabular-nums text-[#5C3D2E] leading-tight mt-1">
              {summary.daysTraded}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/50">
            <div className="text-[16px] font-extrabold text-[#8B5E3C] leading-tight">
              Win days
            </div>
            <div className="font-heading text-[24px] font-bold tabular-nums text-[#14532d] leading-tight mt-1">
              {summary.winDays}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/50">
            <div className="text-[16px] font-extrabold text-[#8B5E3C] leading-tight">
              Loss days
            </div>
            <div className="font-heading text-[24px] font-bold tabular-nums text-[#7f1d1d] leading-tight mt-1">
              {summary.lossDays}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/50">
            <div className="text-[16px] font-extrabold text-[#8B5E3C] leading-tight">
              No-trade
            </div>
            <div className="font-heading text-[24px] font-bold tabular-nums text-[#5C3D2E] leading-tight mt-1">
              {summary.noTradeDays}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/50">
            <div className="text-[16px] font-extrabold text-[#8B5E3C] leading-tight">
              Mistakes
            </div>
            <div
              className={`font-heading text-[24px] font-bold tabular-nums leading-tight mt-1 ${
                summary.mistakeTags > 0 ? 'text-[#7f1d1d]' : 'text-[#14532d]'
              }`}
            >
              {summary.mistakeTags}
            </div>
          </div>
        </div>
      </section>
    );
  }
);

PeriodSummaryCard.displayName = 'PeriodSummaryCard';

// Filled dot for real data, hollow dot for carry-forward ("no data this day")
interface CustomDotProps {
  cx?: number;
  cy?: number;
  payload?: PeriodCumulativePoint;
  color: string;
  dataFlagKey: 'hasPracticeData' | 'hasLiveData';
  darkChart?: boolean;
}

const PeriodStatusDot: React.FC<CustomDotProps> = ({
  cx,
  cy,
  payload,
  color,
  dataFlagKey,
  darkChart = false,
}) => {
  if (typeof cx !== 'number' || typeof cy !== 'number' || !payload) {
    return null;
  }
  const hasRealData = Boolean(payload[dataFlagKey]);
  const hollowBg = darkChart ? '#02040a' : '#FFFDF7';
  if (hasRealData) {
    return (
      <circle
        cx={cx}
        cy={cy}
        r={5}
        fill={color}
        stroke={hollowBg}
        strokeWidth={2}
      />
    );
  }
  return (
    <circle
      cx={cx}
      cy={cy}
      r={4.5}
      fill={hollowBg}
      stroke={color}
      strokeWidth={2.5}
    />
  );
};

export const ComparePeriodView: React.FC<ComparePeriodViewProps> = React.memo(
  ({ result }) => {
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;
    const practiceStroke = darkChart ? '#38BDF8' : '#7C5FA6';
    const liveStroke = darkChart ? '#FBBF24' : '#D48A2C';

    const rGap = round2(result.live.netR - result.practice.netR);
    const gapPillClass =
      rGap > 0
        ? 'bg-[#BFE3C0] border-[#2F6B3A] text-[#14532d]'
        : rGap < 0
          ? 'bg-[#F5B8B0] border-[#9B2C20] text-[#7f1d1d]'
          : 'bg-[#F0DED4] border-[#8B5E3C] text-[#5C3D2E]';

    const gapLabel =
      result.practice.daysTraded === 0 && result.live.daysTraded === 0
        ? 'No trades in period'
        : rGap === 0
          ? 'Level'
          : rGap > 0
            ? `↑ Live is ${Math.abs(rGap).toFixed(2)}R ahead`
            : `↓ Live is ${Math.abs(rGap).toFixed(2)}R behind`;

    return (
      <div
        data-testid="bt-compare-period-view"
        className="compare-stagger-in flex flex-col gap-4"
      >
        {/* Summary Row: Practice (lavender) vs Live (peach) */}
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
          <PeriodSummaryCard
            title={`Practice · ${result.label}`}
            roleLabel="Practice"
            headerBg="bg-[#E2DCEB]"
            summary={result.practice}
            testId="bt-compare-period-practice"
          />
          <PeriodSummaryCard
            title={`Live Journal · ${result.label}`}
            roleLabel="Live"
            headerBg="bg-[#F2D29B]"
            isLive={true}
            summary={result.live}
            testId="bt-compare-period-live"
          />
        </div>

        {/* Conditional Honesty Note (ONLY when practice and live market dates differ) */}
        {result.datesDiffer && (
          <div
            data-testid="bt-compare-period-honesty-note"
            className="px-4 py-3 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/65 flex items-start sm:items-center gap-2.5 text-[16px] font-bold text-[#5C3D2E]"
          >
            <Info className="w-5 h-5 text-[#8B5E3C] shrink-0 mt-0.5 sm:mt-0" />
            <span>
              Practice days and live days are matched by calendar date. Practice
              replays older market days.
            </span>
          </div>
        )}

        {/* Cumulative R Line Chart Card (at least 420px chart height on desktop) */}
        <section
          aria-label="Cumulative R comparison chart"
          data-testid="bt-compare-period-chart-card"
          className="live-galaxy-card live-galaxy-chart-card paper-sheet flex flex-col overflow-hidden"
        >
          <GalaxyAuroraBg variant="card" />
          <div className="px-5 py-3.5 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[#5C3D2E] shrink-0" />
              <h3 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
                CUMULATIVE R · {result.label.toUpperCase()}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {/* Legend: Practice, Live Journal, Filled = traded, Hollow = no data this day */}
              <div className="flex flex-wrap items-center gap-4 text-[16px] font-extrabold text-[#5C3D2E]">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-4 h-1.5 rounded-full"
                    style={{ backgroundColor: practiceStroke }}
                  />
                  <span>Practice</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-4 h-1.5 rounded-full"
                    style={{ backgroundColor: liveStroke }}
                  />
                  <span>Live Journal</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#8B5E3C]">
                  <span
                    className={`w-3.5 h-3.5 rounded-full border-2 ${
                      darkChart
                        ? 'bg-[#E2E8F0] border-[#02040a] ring-1 ring-[#E2E8F0]'
                        : 'bg-[#5C3D2E] border-[#FFFDF7] ring-1 ring-[#5C3D2E]'
                    }`}
                  />
                  <span>traded</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#8B5E3C]">
                  <span
                    className={`w-3.5 h-3.5 rounded-full border-2 ${
                      darkChart
                        ? 'bg-[#02040a] border-[#E2E8F0]'
                        : 'bg-[#FFFDF7] border-[#5C3D2E]'
                    }`}
                  />
                  <span>no data this day</span>
                </span>
              </div>

              <span
                data-testid="bt-compare-period-gap-pill"
                className={`px-3.5 py-1 rounded-full border-2 text-[16px] font-extrabold tabular-nums ${gapPillClass}`}
              >
                {gapLabel}
              </span>
            </div>
          </div>

          <div className="p-4">
            {result.points.length === 0 ? (
              <div
                data-testid="bt-compare-period-empty"
                className="min-h-[300px] rounded-2xl border-2 border-dashed border-[#8B5E3C]/45 bg-[#FFFBF2] flex flex-col items-center justify-center text-center p-8 gap-2"
              >
                <div className="font-heading text-[20px] font-bold uppercase text-[#5C3D2E]">
                  No trades in {result.label}
                </div>
                <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                  Use the Previous / Next period arrows above to view a week or
                  month with practice or live data.
                </p>
              </div>
            ) : (
              <div className="w-full h-[340px] lg:h-[440px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={result.points}
                    margin={{ top: 16, right: 24, left: 8, bottom: 12 }}
                  >
                    <CartesianGrid
                      stroke={darkChart ? '#ffffff' : '#8B5E3C'}
                      strokeOpacity={darkChart ? 0.12 : 0.18}
                      strokeDasharray="3 3"
                    />
                    <XAxis
                      dataKey="shortDate"
                      tick={{
                        fill: darkChart ? '#E2E8F0' : '#5C3D2E',
                        fontSize: 15,
                        fontWeight: 700,
                      }}
                      stroke={darkChart ? 'rgba(255,255,255,0.28)' : '#8B5E3C'}
                      tickMargin={8}
                    />
                    <YAxis
                      tick={{
                        fill: darkChart ? '#E2E8F0' : '#5C3D2E',
                        fontSize: 15,
                        fontWeight: 700,
                      }}
                      stroke={darkChart ? 'rgba(255,255,255,0.28)' : '#8B5E3C'}
                      tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${v}R`}
                      width={64}
                    />
                    <ReferenceLine
                      y={0}
                      stroke={darkChart ? 'rgba(255,255,255,0.36)' : '#8B5E3C'}
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) {
                          return null;
                        }
                        const pt = payload[0]?.payload as
                          | PeriodCumulativePoint
                          | undefined;
                        if (!pt) return null;
                        return (
                          <div
                            className={`p-3 rounded-xl border-2 shadow-md text-[16px] font-bold space-y-1.5 tabular-nums ${
                              darkChart
                                ? 'bg-[#0a0f14]/95 border-[#34d399]/60 text-[#F8FAFC]'
                                : 'bg-[#FFFBF2] border-[#5C3D2E] text-[#5C3D2E]'
                            }`}
                          >
                            <div
                              className={`font-heading text-[16px] font-bold uppercase border-b pb-1 ${
                                darkChart
                                  ? 'border-white/15'
                                  : 'border-[#8B5E3C]/30'
                              }`}
                            >
                              {pt.date}
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className="w-3 h-3 rounded-full border-2"
                                  style={{
                                    borderColor: practiceStroke,
                                    backgroundColor: pt.hasPracticeData
                                      ? practiceStroke
                                      : darkChart
                                        ? '#02040a'
                                        : '#FFFDF7',
                                  }}
                                />
                                <span>Practice:</span>
                              </span>
                              <span>
                                {formatBacktestSignedR(pt.practiceCumR)} (
                                {pt.hasPracticeData
                                  ? `day ${formatBacktestSignedR(pt.practiceDailyR)}`
                                  : 'no data this day'}
                                )
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className="w-3 h-3 rounded-full border-2"
                                  style={{
                                    borderColor: liveStroke,
                                    backgroundColor: pt.hasLiveData
                                      ? liveStroke
                                      : darkChart
                                        ? '#02040a'
                                        : '#FFFDF7',
                                  }}
                                />
                                <span>Live:</span>
                              </span>
                              <span>
                                {formatBacktestSignedR(pt.liveCumR)} (
                                {pt.hasLiveData
                                  ? `day ${formatBacktestSignedR(pt.liveDailyR)}`
                                  : 'no data this day'}
                                )
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Line
                      type="linear"
                      dataKey="practiceCumR"
                      name="Practice"
                      stroke={practiceStroke}
                      strokeWidth={3}
                      dot={(props) => (
                        <PeriodStatusDot
                          key={`p-dot-${props.index}`}
                          cx={props.cx}
                          cy={props.cy}
                          payload={props.payload}
                          color={practiceStroke}
                          dataFlagKey="hasPracticeData"
                          darkChart={darkChart}
                        />
                      )}
                      activeDot={{
                        r: 7,
                        fill: practiceStroke,
                        stroke: darkChart ? '#ffffff' : '#5C3D2E',
                        strokeWidth: 2,
                      }}
                      isAnimationActive={false}
                    />
                    <Line
                      type="linear"
                      dataKey="liveCumR"
                      name="Live Journal"
                      stroke={liveStroke}
                      strokeWidth={3}
                      dot={(props) => (
                        <PeriodStatusDot
                          key={`l-dot-${props.index}`}
                          cx={props.cx}
                          cy={props.cy}
                          payload={props.payload}
                          color={liveStroke}
                          dataFlagKey="hasLiveData"
                          darkChart={darkChart}
                        />
                      )}
                      activeDot={{
                        r: 7,
                        fill: liveStroke,
                        stroke: darkChart ? '#ffffff' : '#5C3D2E',
                        strokeWidth: 2,
                      }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }
);

ComparePeriodView.displayName = 'ComparePeriodView';
