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
  PeriodSideSummary,
} from '../../utils/compareEngine';
import {
  formatBacktestSignedR,
  round2,
} from '../../utils/backtestCalculations';

interface ComparePeriodViewProps {
  result: PeriodCompareResult;
}

const rColorClass = (val: number): string => {
  if (val > 0) return 'text-[#2F6B3A]';
  if (val < 0) return 'text-[#9B2C20]';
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
          className={`px-3.5 py-2 border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2 ${headerBg}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] font-heading text-[12px] font-bold uppercase text-[#5C3D2E] shrink-0">
              {roleLabel}
            </span>
            <h3 className="font-heading text-[15.5px] font-bold uppercase text-[#5C3D2E] m-0 truncate">
              {title}
            </h3>
          </div>
          {isLive && (
            <span className="px-2 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 shrink-0">
              <BookOpen className="w-3 h-3" />
              <span>Read-only</span>
            </span>
          )}
        </div>

        <div className="p-3 grid grid-cols-3 sm:grid-cols-6 gap-2">
          <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/50">
            <div className="text-[11.5px] font-extrabold uppercase text-[#8B5E3C]">
              Net R
            </div>
            <div
              className={`font-heading text-[19px] font-bold tabular-nums leading-tight mt-0.5 ${rColorClass(summary.netR)}`}
            >
              {formatBacktestSignedR(summary.netR)}
            </div>
          </div>

          <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/50">
            <div className="text-[11.5px] font-extrabold uppercase text-[#8B5E3C]">
              Days traded
            </div>
            <div className="font-heading text-[19px] font-bold tabular-nums text-[#5C3D2E] leading-tight mt-0.5">
              {summary.daysTraded}
            </div>
          </div>

          <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/50">
            <div className="text-[11.5px] font-extrabold uppercase text-[#8B5E3C]">
              Win days
            </div>
            <div className="font-heading text-[19px] font-bold tabular-nums text-[#2F6B3A] leading-tight mt-0.5">
              {summary.winDays}
            </div>
          </div>

          <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/50">
            <div className="text-[11.5px] font-extrabold uppercase text-[#8B5E3C]">
              Loss days
            </div>
            <div className="font-heading text-[19px] font-bold tabular-nums text-[#9B2C20] leading-tight mt-0.5">
              {summary.lossDays}
            </div>
          </div>

          <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/50">
            <div className="text-[11.5px] font-extrabold uppercase text-[#8B5E3C]">
              No-trade
            </div>
            <div className="font-heading text-[19px] font-bold tabular-nums text-[#5C3D2E] leading-tight mt-0.5">
              {summary.noTradeDays}
            </div>
          </div>

          <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/50">
            <div className="text-[11.5px] font-extrabold uppercase text-[#8B5E3C]">
              Mistakes
            </div>
            <div
              className={`font-heading text-[19px] font-bold tabular-nums leading-tight mt-0.5 ${
                summary.mistakeTags > 0 ? 'text-[#9B2C20]' : 'text-[#2F6B3A]'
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

export const ComparePeriodView: React.FC<ComparePeriodViewProps> = React.memo(
  ({ result }) => {
    const rGap = round2(result.live.netR - result.practice.netR);
    const gapPillClass =
      rGap > 0
        ? 'bg-[#BFE3C0] border-[#2F6B3A] text-[#2F6B3A]'
        : rGap < 0
          ? 'bg-[#F5B8B0] border-[#9B2C20] text-[#9B2C20]'
          : 'bg-[#FFFBF2] border-[#8B5E3C] text-[#5C3D2E]';

    const gapLabel =
      result.practice.daysTraded === 0 && result.live.daysTraded === 0
        ? 'No trades in period'
        : rGap === 0
          ? 'Even (0.00R)'
          : rGap > 0
            ? `↑ Live ahead by ${formatBacktestSignedR(rGap)}`
            : `↓ Live behind by ${formatBacktestSignedR(rGap)}`;

    return (
      <div
        data-testid="bt-compare-period-view"
        className="compare-stagger-in flex-1 min-h-0 flex flex-col gap-2.5 overflow-y-auto lg:overflow-hidden"
      >
        {/* Summary Row: Practice (lavender) vs Live (peach) */}
        <div className="shrink-0 grid grid-cols-1 xl:grid-cols-2 gap-2.5">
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
            className="shrink-0 px-3.5 py-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/65 flex items-start sm:items-center gap-2 text-[14.5px] font-bold text-[#5C3D2E]"
          >
            <Info className="w-4 h-4 text-[#8B5E3C] shrink-0 mt-0.5 sm:mt-0" />
            <span>
              Practice days and live days are matched by calendar date. Practice
              replays older market days.
            </span>
          </div>
        )}

        {/* Cumulative R Line Chart Card */}
        <section
          aria-label="Cumulative R comparison chart"
          data-testid="bt-compare-period-chart-card"
          className="paper-sheet flex-1 min-h-[280px] flex flex-col overflow-hidden"
        >
          <div className="px-3.5 py-2 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#5C3D2E] shrink-0" />
              <h3 className="font-heading text-[15.5px] font-bold uppercase text-[#5C3D2E] m-0">
                CUMULATIVE R · {result.label.toUpperCase()}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Clear Legend */}
              <div className="flex items-center gap-3 text-[13.5px] font-extrabold text-[#5C3D2E]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-1 rounded-full bg-[#7C5FA6]" />
                  <span>Practice</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-1 rounded-full bg-[#D48A2C]" />
                  <span>Live Journal</span>
                </span>
              </div>

              <span
                data-testid="bt-compare-period-gap-pill"
                className={`px-2.5 py-0.5 rounded-full border text-[13px] font-extrabold tabular-nums ${gapPillClass}`}
              >
                {gapLabel}
              </span>
            </div>
          </div>

          <div className="flex-1 min-h-[220px] p-3">
            {result.points.length === 0 ? (
              <div
                data-testid="bt-compare-period-empty"
                className="h-full min-h-[200px] rounded-xl border-2 border-dashed border-[#8B5E3C]/45 bg-[#FFFBF2] flex flex-col items-center justify-center text-center p-6 gap-1.5"
              >
                <div className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E]">
                  No trades in {result.label}
                </div>
                <p className="text-[15.5px] font-bold text-[#8B5E3C] m-0">
                  Use the Previous / Next period arrows above to view a week or
                  month with practice or live data.
                </p>
              </div>
            ) : (
              <div className="w-full h-full min-h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={result.points}
                    margin={{ top: 12, right: 20, left: 4, bottom: 8 }}
                  >
                    <CartesianGrid
                      stroke="#8B5E3C"
                      strokeOpacity={0.16}
                      strokeDasharray="3 3"
                    />
                    <XAxis
                      dataKey="shortDate"
                      tick={{
                        fill: '#5C3D2E',
                        fontSize: 13,
                        fontWeight: 700,
                      }}
                      stroke="#8B5E3C"
                    />
                    <YAxis
                      tick={{
                        fill: '#5C3D2E',
                        fontSize: 13,
                        fontWeight: 700,
                      }}
                      stroke="#8B5E3C"
                      tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${v}R`}
                      width={58}
                    />
                    <ReferenceLine
                      y={0}
                      stroke="#8B5E3C"
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) {
                          return null;
                        }
                        const pt = payload[0]?.payload as
                          | {
                              date: string;
                              practiceDailyR: number;
                              liveDailyR: number;
                              practiceCumR: number;
                              liveCumR: number;
                            }
                          | undefined;
                        if (!pt) return null;
                        return (
                          <div className="p-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#5C3D2E] shadow-md text-[13.5px] font-bold text-[#5C3D2E] space-y-1 tabular-nums">
                            <div className="font-heading text-[14px] font-bold uppercase border-b border-[#8B5E3C]/30 pb-1">
                              {pt.date}
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-full bg-[#7C5FA6]" />
                                <span>Practice:</span>
                              </span>
                              <span>
                                {formatBacktestSignedR(pt.practiceCumR)} (day{' '}
                                {formatBacktestSignedR(pt.practiceDailyR)})
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-full bg-[#D48A2C]" />
                                <span>Live:</span>
                              </span>
                              <span>
                                {formatBacktestSignedR(pt.liveCumR)} (day{' '}
                                {formatBacktestSignedR(pt.liveDailyR)})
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
                      stroke="#7C5FA6"
                      strokeWidth={3}
                      dot={{ r: 4, fill: '#7C5FA6', stroke: '#FFFDF7', strokeWidth: 1.5 }}
                      activeDot={{ r: 6, fill: '#7C5FA6', stroke: '#5C3D2E', strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                    <Line
                      type="linear"
                      dataKey="liveCumR"
                      name="Live Journal"
                      stroke="#D48A2C"
                      strokeWidth={3}
                      dot={{ r: 4, fill: '#D48A2C', stroke: '#FFFDF7', strokeWidth: 1.5 }}
                      activeDot={{ r: 6, fill: '#D48A2C', stroke: '#5C3D2E', strokeWidth: 2 }}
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
