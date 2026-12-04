import React, { useState, useMemo } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Cell,
} from 'recharts';
import { Play, Info, SkipForward } from 'lucide-react';
import { BacktestRecord, isNoTradeAttempt } from '../../types/backtest';
import {
  BacktestDateRangePreset,
  BacktestGroupStat,
  computeBacktestStats,
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
} from '../../utils/backtestCalculations';

interface BacktestStatsTabProps {
  backtestsMap: Record<string, BacktestRecord>;
  onGoToLog: () => void;
}

function getNiceDomain(values: number[]): [number, number] {
  if (!values.length) return [-1, 1];
  const rawMin = Math.min(0, ...values);
  const rawMax = Math.max(0, ...values);
  const absMax = Math.max(Math.abs(rawMin), Math.abs(rawMax), 1);
  const step = absMax <= 4 ? 1 : absMax <= 10 ? 2 : absMax <= 25 ? 5 : 10;
  const minTick = Math.floor(rawMin / step) * step;
  const maxTick = Math.ceil(rawMax / step) * step;
  return [minTick === 0 && maxTick === 0 ? -1 : minTick, maxTick === 0 ? 1 : maxTick];
}

function renderShortBarLabel(totalR: number, count: number): string {
  const sign = totalR > 0 ? '+' : totalR < 0 ? '-' : '';
  return `${sign}${Math.abs(totalR).toFixed(1)}R · ${count} ${count === 1 ? 'trade' : 'trades'}`;
}

interface HorizontalGroupBarsProps {
  data: BacktestGroupStat[];
  emptyText: string;
  testIdPrefix: string;
}

const HorizontalGroupBars: React.FC<HorizontalGroupBarsProps> = ({
  data,
  emptyText,
  testIdPrefix,
}) => {
  if (data.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-[15px] font-bold text-[#8B5E3C] p-4">
        {emptyText}
      </div>
    );
  }

  const maxAbs = Math.max(
    1,
    ...data.map((d) => Math.abs(d.totalR))
  );

  return (
    <div
      data-testid={testIdPrefix}
      className="h-full panel-scroll pr-1 flex flex-col justify-start gap-2"
    >
      {data.map((row) => {
        const pct = Math.max(6, Math.min(100, (Math.abs(row.totalR) / maxAbs) * 100));
        const isPos = row.totalR >= 0;
        return (
          <div
            key={row.name}
            title={`${row.name}: ${formatBacktestSignedR(row.totalR)} | ${row.tradesCount} trades | ${row.winRate.toFixed(1)}% win rate | Avg ${formatBacktestSignedR(row.avgR)}`}
            className="flex flex-col gap-1"
          >
            <div className="flex items-center justify-between gap-2 text-[14px] font-extrabold text-[#5C3D2E]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate">{row.name}</span>
                {!row.isReliable && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[11.5px] font-extrabold text-[#5C3D2E] whitespace-nowrap shrink-0">
                    Only {row.tradesCount} trades, not reliable yet
                  </span>
                )}
              </div>
              <span
                className={`tabular-nums shrink-0 ${
                  row.totalR > 0
                    ? 'text-[#2F6B3A]'
                    : row.totalR < 0
                      ? 'text-[#9B2C20]'
                      : 'text-[#5C3D2E]'
                }`}
              >
                {renderShortBarLabel(row.totalR, row.tradesCount)}
              </span>
            </div>

            <div className="w-full h-[28px] rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]/65 overflow-hidden relative flex items-center">
              <div
                style={{ width: `${pct}%` }}
                className={`h-full border-r border-[#8B5E3C] flex items-center px-2 text-[13px] font-extrabold tabular-nums ${
                  isPos
                    ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                    : 'bg-[#F5B8B0] text-[#9B2C20]'
                }`}
              >
                <span className="whitespace-nowrap">
                  {row.winRate.toFixed(0)}% WR
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const BacktestStatsTab: React.FC<BacktestStatsTabProps> = ({
  backtestsMap,
  onGoToLog,
}) => {
  const [rangePreset, setRangePreset] =
    useState<BacktestDateRangePreset>('all');
  const [customStart, setCustomStart] = useState<string>('');
  const [customEnd, setCustomEnd] = useState<string>('');
  const [pairFilter, setPairFilter] = useState<string>('ALL');
  // OFF by default per spec!
  const [includeDayKnown, setIncludeDayKnown] = useState<boolean>(false);

  const stats = useMemo(
    () =>
      computeBacktestStats(backtestsMap, {
        rangePreset,
        customStart,
        customEnd,
        pair: pairFilter,
        includeDayKnown,
      }),
    [backtestsMap, rangePreset, customStart, customEnd, pairFilter, includeDayKnown]
  );

  const equityDomain = useMemo(
    () => getNiceDomain(stats.equityCurve.map((p) => p.cumulativeR)),
    [stats.equityCurve]
  );

  const mistakeChartData = useMemo(
    () =>
      stats.byMistake.map((m) => ({
        tag: m.tag,
        count: m.count,
        totalR: m.totalR,
        isMinor: m.isMinor,
        label: `${m.count} (${formatBacktestSignedR(m.totalR)})`,
      })),
    [stats.byMistake]
  );

  const hasAnyBacktestData = useMemo(
    () =>
      Object.values(backtestsMap || {}).some((r) =>
        (r.data?.attempts || []).some(
          (a) => (a.trades?.length || 0) > 0 || isNoTradeAttempt(a)
        )
      ),
    [backtestsMap]
  );

  return (
    <div
      data-testid="backtest-stats-tab"
      className="h-full min-h-0 flex flex-col gap-2.5 overflow-hidden"
    >
      {/* FIXED TOP FILTER ROW */}
      <div
        data-testid="bt-stats-filter-row"
        className="min-h-[52px] shrink-0 px-3 py-1.5 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Date Range Presets */}
          <div
            role="group"
            aria-label="Date range"
            className="h-[38px] p-0.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] inline-flex items-center gap-0.5"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: '30d', label: '30d' },
                { id: '90d', label: '90d' },
                { id: 'custom', label: 'Custom' },
              ] as Array<{ id: BacktestDateRangePreset; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`bt-stats-range-${opt.id}`}
                aria-pressed={rangePreset === opt.id}
                onClick={() => setRangePreset(opt.id)}
                className={`h-[30px] px-3 rounded-lg text-[14px] font-extrabold cursor-pointer ${
                  rangePreset === opt.id
                    ? 'bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E]'
                    : 'text-[#8B5E3C]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {rangePreset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                aria-label="Custom start date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="h-[38px] px-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[14px] font-bold text-[#5C3D2E]"
              />
              <span className="text-[14px] font-extrabold text-[#8B5E3C]">
                to
              </span>
              <input
                type="date"
                aria-label="Custom end date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="h-[38px] px-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[14px] font-bold text-[#5C3D2E]"
              />
            </div>
          )}

          {/* Pair Filter */}
          <select
            aria-label="Filter stats by pair"
            data-testid="bt-stats-pair-filter"
            value={pairFilter}
            onChange={(e) => setPairFilter(e.target.value)}
            className="touch-input h-[38px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
          >
            <option value="ALL">All pairs</option>
            {stats.availablePairs.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <span
            data-testid="bt-stats-filter-no-trade-line"
            title="No-trade days count as 0R and do not change win rate or R averages."
            className="h-[34px] px-2.5 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <SkipForward className="w-3.5 h-3.5 text-[#5C3D2E] shrink-0" />
            <span>
              No-trade days: {stats.noTradeDaysCount} (0R)
            </span>
          </span>
        </div>

        {/* Toggle: Include "day already known" attempts (OFF by default) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={includeDayKnown}
            data-testid="bt-stats-include-known-toggle"
            onClick={() => setIncludeDayKnown((prev) => !prev)}
            className={`touch-btn h-[38px] px-3 rounded-xl border-2 border-[#8B5E3C] text-[14px] font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors ${
              includeDayKnown
                ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                : 'bg-[#FFFBF2] text-[#5C3D2E]'
            }`}
          >
            <span
              className={`w-8 h-4 rounded-full border border-[#8B5E3C] relative inline-flex items-center transition-colors ${
                includeDayKnown ? 'bg-[#8B5E3C]' : 'bg-[#FFFDF7]'
              }`}
            >
              <span
                className={`w-3 h-3 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] transition-transform ${
                  includeDayKnown ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </span>
            <span>Include &lsquo;day already known&rsquo; attempts</span>
          </button>

          {!includeDayKnown && stats.excludedDayKnownAttempts > 0 && (
            <span
              data-testid="bt-stats-excluded-badge"
              className="px-2 py-0.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] whitespace-nowrap"
            >
              {stats.excludedDayKnownAttempts} hidden
            </span>
          )}
        </div>
      </div>

      {!hasAnyBacktestData ? (
        <div
          data-testid="bt-stats-empty"
          className="paper-sheet flex-1 flex flex-col items-center justify-center text-center p-8 gap-3"
        >
          <div className="font-heading text-[22px] font-bold uppercase text-[#8B5E3C]">
            No practice stats yet
          </div>
          <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[420px]">
            Log backtest trades in LOG to track your practice equity curve,
            expectancy, setup performance, and mistakes.
          </p>
          <button
            type="button"
            onClick={onGoToLog}
            className="touch-btn h-[46px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>Log practice trades</span>
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          {/* SAMPLE SIZE CHIP (< 30 trades) OR CONCLUSION SENTENCE (>= 30 trades) */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
            {stats.tradesCount < 30 ? (
              <span
                data-testid="bt-stats-sample-size-chip"
                className="px-3 py-1 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5"
              >
                <Info className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                <span>
                  Only {stats.tradesCount}{' '}
                  {stats.tradesCount === 1 ? 'trade' : 'trades'}, not reliable
                  yet (need 30+ for conclusions)
                </span>
              </span>
            ) : (
              stats.conclusionSentence && (
                <div
                  data-testid="bt-stats-conclusion"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#E2DCEB]/70 border-2 border-[#8B5E3C] text-[15.5px] font-extrabold text-[#5C3D2E]"
                >
                  {stats.conclusionSentence}
                </div>
              )
            )}
          </div>

          {/* TWO UNIFORM 6-CARD KPI ROWS */}
          <div className="shrink-0 space-y-2">
            <div className="backtest-stats-cards-row">
              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Trades
                </span>
                <div
                  data-testid="bt-kpi-trades"
                  className="font-heading text-[22px] font-bold text-[#5C3D2E] tabular-nums text-right"
                >
                  {stats.tradesCount}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Win Rate
                </span>
                <div
                  data-testid="bt-kpi-winrate"
                  className="font-heading text-[22px] font-bold text-[#5C3D2E] tabular-nums text-right"
                >
                  {stats.winRate.toFixed(1)}%
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Avg R
                </span>
                <div
                  className={`font-heading text-[22px] font-bold tabular-nums text-right ${
                    stats.avgR > 0
                      ? 'text-[#2F6B3A]'
                      : stats.avgR < 0
                        ? 'text-[#9B2C20]'
                        : 'text-[#5C3D2E]'
                  }`}
                >
                  {formatBacktestSignedR(stats.avgR)}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Expectancy
                </span>
                <div
                  className={`font-heading text-[22px] font-bold tabular-nums text-right ${
                    stats.expectancyR > 0
                      ? 'text-[#2F6B3A]'
                      : stats.expectancyR < 0
                        ? 'text-[#9B2C20]'
                        : 'text-[#5C3D2E]'
                  }`}
                >
                  {formatBacktestSignedR(stats.expectancyR)}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#E2DCEB]/55 border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#5C3D2E]">
                  Total R
                </span>
                <div
                  data-testid="bt-kpi-total-r"
                  className={`font-heading text-[22px] font-bold tabular-nums text-right ${
                    stats.totalR > 0
                      ? 'text-[#2F6B3A]'
                      : stats.totalR < 0
                        ? 'text-[#9B2C20]'
                        : 'text-[#5C3D2E]'
                  }`}
                >
                  {formatBacktestSignedR(stats.totalR)}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Max Drawdown
                </span>
                <div className="font-heading text-[22px] font-bold text-[#9B2C20] tabular-nums text-right">
                  {stats.maxDrawdownR > 0
                    ? `-${stats.maxDrawdownR.toFixed(2)}R`
                    : '0.00R'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Profit Factor
                </span>
                <div className="font-heading text-[20px] font-bold text-[#5C3D2E] tabular-nums text-right">
                  {stats.profitFactor === null
                    ? '—'
                    : stats.profitFactor >= 99
                      ? '∞'
                      : stats.profitFactor.toFixed(2)}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Best Day
                </span>
                <div className="font-heading text-[18px] font-bold text-[#2F6B3A] tabular-nums text-right truncate">
                  {stats.bestDay
                    ? `${formatBacktestSignedR(stats.bestDay.totalR)} (${stats.bestDay.date.slice(5)})`
                    : '—'}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Worst Day
                </span>
                <div className="font-heading text-[18px] font-bold text-[#9B2C20] tabular-nums text-right truncate">
                  {stats.worstDay
                    ? `${formatBacktestSignedR(stats.worstDay.totalR)} (${stats.worstDay.date.slice(5)})`
                    : '—'}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Avg Win R
                </span>
                <div className="font-heading text-[20px] font-bold text-[#2F6B3A] tabular-nums text-right">
                  +{stats.avgWinR.toFixed(2)}R
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Avg Loss R
                </span>
                <div className="font-heading text-[20px] font-bold text-[#9B2C20] tabular-nums text-right">
                  -{stats.avgLossR.toFixed(2)}R
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Practice $
                </span>
                <div
                  className={`font-heading text-[20px] font-bold tabular-nums text-right ${
                    stats.totalUsd > 0
                      ? 'text-[#2F6B3A]'
                      : stats.totalUsd < 0
                        ? 'text-[#9B2C20]'
                        : 'text-[#5C3D2E]'
                  }`}
                >
                  {formatBacktestSignedWholeDollar(stats.totalUsd)}
                </div>
              </div>

              <div
                data-testid="bt-kpi-no-trade-days"
                title="Skipped market days marked as No trade (0R; not counted as wins or losses)"
                className="p-2.5 rounded-xl bg-[#ece9f2]/85 border-2 border-[#7c748a] flex flex-col justify-between"
              >
                <span className="text-[13px] font-extrabold uppercase text-[#5C3D2E]">
                  No-trade Days
                </span>
                <div className="font-heading text-[20px] font-bold text-[#5C3D2E] tabular-nums text-right">
                  {stats.noTradeDaysCount}
                </div>
              </div>
            </div>
          </div>

          {/* 2x2 FULL-HEIGHT CHARTS GRID */}
          <div className="backtest-stats-charts-grid flex-1 min-h-0">
            {/* CHART 1: EQUITY CURVE IN R (straight linear lines) */}
            <section className="paper-sheet flex flex-col min-h-[240px] lg:min-h-0 overflow-hidden">
              <div className="h-[40px] shrink-0 px-3 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
                <h3 className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] m-0">
                  EQUITY CURVE (R)
                </h3>
                <span className="text-[13.5px] font-extrabold text-[#5C3D2E] tabular-nums">
                  {formatBacktestSignedR(stats.totalR)}
                </span>
              </div>
              <div className="flex-1 min-h-0 p-2.5">
                {stats.equityCurve.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[15px] font-bold text-[#8B5E3C]">
                    No trades match the active filters.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={stats.equityCurve}
                      margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="rgba(139,94,60,0.22)"
                      />
                      <XAxis
                        dataKey="tradeIdx"
                        tick={{ fill: '#5C3D2E', fontSize: 13, fontWeight: 700 }}
                        tickFormatter={(v) => `#${v}`}
                      />
                      <YAxis
                        domain={equityDomain}
                        tick={{ fill: '#5C3D2E', fontSize: 13, fontWeight: 700 }}
                        tickFormatter={(v) => `${v}R`}
                        width={46}
                      />
                      <ReferenceLine y={0} stroke="#8B5E3C" strokeWidth={1.5} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          border: '2px solid #8B5E3C',
                          borderRadius: '12px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                        formatter={(value: number) => [
                          formatBacktestSignedR(value),
                          'Cumulative R',
                        ]}
                        labelFormatter={(_label, payload) => {
                          const pt = payload?.[0]?.payload;
                          return pt
                            ? `Trade #${pt.tradeIdx} (${pt.date}) · ${formatBacktestSignedR(pt.tradeR)}`
                            : '';
                        }}
                      />
                      <Line
                        type="linear"
                        dataKey="cumulativeR"
                        stroke="#5C3D2E"
                        strokeWidth={2.5}
                        dot={{
                          r: 4,
                          fill: '#E2DCEB',
                          stroke: '#5C3D2E',
                          strokeWidth: 2,
                        }}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>

            {/* CHART 2: R WHEN I FOLLOWED MY PLAN VS WHEN I DID NOT */}
            <section className="paper-sheet flex flex-col min-h-[240px] lg:min-h-0 overflow-hidden">
              <div className="h-[40px] shrink-0 px-3 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
                <h3 className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] m-0">
                  R: FOLLOWED PLAN VS DID NOT
                </h3>
                <span className="text-[13.5px] font-extrabold text-[#5C3D2E] tabular-nums">
                  {stats.tradesCount} trades
                </span>
              </div>
              <div className="flex-1 min-h-0 p-2.5">
                <HorizontalGroupBars
                  data={stats.byFollowedPlan.filter((g) => g.tradesCount > 0)}
                  emptyText="No plan-adherence data yet."
                  testIdPrefix="bt-chart-by-followed-plan"
                />
              </div>
            </section>

            {/* CHART 3: R BY SESSION & R BY WEEKDAY (side-by-side in bottom-left quadrant) */}
            <section className="paper-sheet flex flex-col min-h-[240px] lg:min-h-0 overflow-hidden">
              <div className="h-[40px] shrink-0 px-3 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
                <h3 className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] m-0">
                  R BY SESSION &amp; WEEKDAY
                </h3>
              </div>
              <div className="flex-1 min-h-0 p-2.5 grid grid-cols-1 md:grid-cols-2 gap-3 overflow-hidden">
                <div className="flex flex-col min-h-0">
                  <div className="text-[13px] font-extrabold uppercase text-[#8B5E3C] mb-1 shrink-0">
                    By Session
                  </div>
                  <div className="flex-1 min-h-0">
                    <HorizontalGroupBars
                      data={stats.bySession}
                      emptyText="No session data."
                      testIdPrefix="bt-chart-by-session"
                    />
                  </div>
                </div>
                <div className="flex flex-col min-h-0 md:border-l md:border-[#8B5E3C]/35 md:pl-3">
                  <div className="text-[13px] font-extrabold uppercase text-[#8B5E3C] mb-1 shrink-0">
                    By Weekday
                  </div>
                  <div className="flex-1 min-h-0">
                    <HorizontalGroupBars
                      data={stats.byWeekday}
                      emptyText="No weekday data."
                      testIdPrefix="bt-chart-by-weekday"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* CHART 4: MOST COMMON MISTAKES (Major red #F5B8B0, Minor yellow #F7E2A0) */}
            <section className="paper-sheet flex flex-col min-h-[240px] lg:min-h-0 overflow-hidden">
              <div className="h-[40px] shrink-0 px-3 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
                <h3 className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] m-0">
                  MOST COMMON MISTAKES
                </h3>
                <div className="flex items-center gap-2 text-[12.5px] font-extrabold text-[#5C3D2E]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-3 rounded-sm bg-[#F5B8B0] border border-[#8B5E3C]" />
                    <span>Major</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-3 rounded-sm bg-[#F7E2A0] border border-[#8B5E3C]" />
                    <span>Minor</span>
                  </span>
                </div>
              </div>
              <div className="flex-1 min-h-0 p-2.5">
                {mistakeChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[15px] font-bold text-[#2F6B3A]">
                    No mistakes tagged in these practice trades!
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={mistakeChartData}
                      layout="vertical"
                      margin={{ top: 6, right: 24, left: 6, bottom: 6 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        horizontal={false}
                        stroke="rgba(139,94,60,0.22)"
                      />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        tick={{ fill: '#5C3D2E', fontSize: 13, fontWeight: 700 }}
                      />
                      <YAxis
                        type="category"
                        dataKey="tag"
                        interval={0}
                        width={132}
                        tick={{ fill: '#5C3D2E', fontSize: 13.5, fontWeight: 800 }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFDF7',
                          border: '2px solid #8B5E3C',
                          borderRadius: '12px',
                          fontWeight: 700,
                          color: '#5C3D2E',
                        }}
                        formatter={(value: number, _name, item) => [
                          `${value} ${value === 1 ? 'trade' : 'trades'} (${formatBacktestSignedR(item.payload.totalR)})`,
                          item.payload.isMinor ? 'Minor mistake' : 'Major mistake',
                        ]}
                      />
                      <Bar
                        dataKey="count"
                        barSize={28}
                        radius={[0, 8, 8, 0]}
                        isAnimationActive={false}
                      >
                        {mistakeChartData.map((entry) => (
                          <Cell
                            key={entry.tag}
                            fill={entry.isMinor ? '#F7E2A0' : '#F5B8B0'}
                            stroke="#8B5E3C"
                            strokeWidth={1.5}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};

export default BacktestStatsTab;
