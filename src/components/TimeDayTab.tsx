import React, { useMemo, useState } from 'react';
import { Clock, CalendarDays, ArrowUpRight, Info } from 'lucide-react';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import {
  SESSIONS_ORDER,
  TimeDayCell,
  WEEKDAY_LABELS,
  computeTimeDayAnalytics,
  formatHourLabel,
} from '../utils/timeDayAnalytics';
import {
  formatCompactCurrency,
  formatRMultiple,
  formatReadableDate,
} from '../utils/formatters';
import {
  getAnalyticsViewLabel,
  resolveAnalyticsMode,
} from '../utils/tradingMode';
import { Overlay, OverlayHeader } from './Overlay';

export type HeatmapMetric = 'netR' | 'netDollar' | 'winRate' | 'trades';
export type HeatmapViewMode = 'hourly' | 'session';

interface TimeDayTabProps {
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  onSelectDayToEdit: (dateIso: string) => void;
  onOpenSettings?: () => void;
}

const METRIC_OPTIONS: Array<{ id: HeatmapMetric; label: string }> = [
  { id: 'netR', label: 'Net R' },
  { id: 'netDollar', label: 'Net $' },
  { id: 'winRate', label: 'Win rate' },
  { id: 'trades', label: 'Trades' },
];

function formatCellMetricValue(
  cell: TimeDayCell,
  metric: HeatmapMetric
): string {
  if (cell.trades === 0) return '—';
  if (metric === 'netR') {
    if (cell.rTradesCount === 0) return '—';
    return formatRMultiple(cell.netR);
  }
  if (metric === 'netDollar') {
    const sign = cell.netDollar > 0 ? '+' : '';
    return `${sign}${formatCompactCurrency(cell.netDollar)}`;
  }
  if (metric === 'winRate') {
    return `${Math.round(cell.winRate)}%`;
  }
  return String(cell.trades);
}

function getHeatAttributes(
  cell: TimeDayCell | undefined,
  metric: HeatmapMetric,
  maxAbs: number
): {
  tone: 'pos' | 'neg' | 'flat' | 'empty';
  level: '0' | '1' | '2' | '3';
  classicBg: string;
  classicText: string;
} {
  if (!cell || cell.trades === 0) {
    return {
      tone: 'empty',
      level: '0',
      classicBg: 'bg-[#FFFDF7]',
      classicText: 'text-[#8B5E3C]/50',
    };
  }

  let val = 0;
  if (metric === 'netR') {
    if (cell.rTradesCount === 0) {
      return {
        tone: 'flat',
        level: '1',
        classicBg: 'bg-[#F0DED4]/50',
        classicText: 'text-[#5C3D2E]',
      };
    }
    val = cell.netR;
  } else if (metric === 'netDollar') {
    val = cell.netDollar;
  } else if (metric === 'winRate') {
    val = cell.winRate - 50;
  } else {
    val = cell.trades;
  }

  const ratio = maxAbs > 0 ? Math.min(1, Math.abs(val) / maxAbs) : 0;
  const level: '1' | '2' | '3' =
    ratio >= 0.66 ? '3' : ratio >= 0.33 ? '2' : '1';

  if (metric === 'trades') {
    return {
      tone: 'flat',
      level,
      classicBg:
        level === '3'
          ? 'bg-[#DCEEF2]'
          : level === '2'
            ? 'bg-[#DCEEF2]/70'
            : 'bg-[#DCEEF2]/40',
      classicText: 'text-[#5C3D2E]',
    };
  }

  if (val > 0) {
    return {
      tone: 'pos',
      level,
      classicBg:
        level === '3'
          ? 'bg-[#BFE3C0]'
          : level === '2'
            ? 'bg-[#BFE3C0]/75'
            : 'bg-[#BFE3C0]/45',
      classicText: 'text-[#2F6B3A]',
    };
  }

  if (val < 0) {
    return {
      tone: 'neg',
      level,
      classicBg:
        level === '3'
          ? 'bg-[#F5B8B0]'
          : level === '2'
            ? 'bg-[#F5B8B0]/75'
            : 'bg-[#F5B8B0]/45',
      classicText: 'text-[#9B2C20]',
    };
  }

  return {
    tone: 'flat',
    level: '1',
    classicBg: 'bg-[#F0DED4]/60',
    classicText: 'text-[#5C3D2E]',
  };
}

function getSlotLabel(cell: TimeDayCell): string {
  if (cell.hour !== null) {
    return `${cell.weekdayLabel} ${formatHourLabel(cell.hour)}`;
  }
  if (cell.session) {
    return `${cell.weekdayLabel} · ${cell.session}`;
  }
  return cell.weekdayLabel;
}

export const TimeDayTab: React.FC<TimeDayTabProps> = React.memo(
  ({ daysMap, settings, onSelectDayToEdit, onOpenSettings }) => {
    const summary = useMemo(() => computeTimeDayAnalytics(daysMap), [daysMap]);
    const [metric, setMetric] = useState<HeatmapMetric>('netR');
    const [preferredView, setPreferredView] = useState<HeatmapViewMode | null>(
      null
    );
    const [selectedCell, setSelectedCell] = useState<TimeDayCell | null>(null);

    const viewMode: HeatmapViewMode =
      preferredView ??
      (summary.timedTradesCount > 0 ? 'hourly' : 'session');

    const analyticsMode = resolveAnalyticsMode(settings);
    const analyticsLabel = getAnalyticsViewLabel(analyticsMode);

    const maxAbs = useMemo(() => {
      const cells =
        viewMode === 'hourly'
          ? Object.values(summary.hourlyGrid)
          : Object.values(summary.sessionGrid);
      let m = 0;
      for (const c of cells) {
        if (c.trades === 0) continue;
        const v =
          metric === 'netR'
            ? Math.abs(c.netR)
            : metric === 'netDollar'
              ? Math.abs(c.netDollar)
              : metric === 'winRate'
                ? Math.abs(c.winRate - 50)
                : c.trades;
        if (v > m) m = v;
      }
      return m || 1;
    }, [summary, viewMode, metric]);

    const bestSlots =
      viewMode === 'hourly' && summary.timedTradesCount > 0
        ? summary.bestSlots
        : summary.bestSessionSlots;
    const worstSlots =
      viewMode === 'hourly' && summary.timedTradesCount > 0
        ? summary.worstSlots
        : summary.worstSessionSlots;

    return (
      <div
        data-testid="history-time-day-tab"
        className="paper-sheet p-3 sm:p-4 h-full min-h-0 flex flex-col gap-3 panel-scroll"
      >
        {/* Top Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Heatmap metric"
              className="flex flex-wrap items-center gap-1"
            >
              {METRIC_OPTIONS.map((opt) => {
                const isSelected = metric === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`heatmap-metric-${opt.id}`}
                    aria-pressed={isSelected}
                    onClick={() => setMetric(opt.id)}
                    className={`touch-btn h-[38px] px-3 rounded-full border-2 border-[#8B5E3C] text-[14.5px] font-extrabold cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                        : 'bg-[#FFFDF7] text-[#8B5E3C]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Heatmap grouping"
              className="flex items-center gap-1"
            >
              <button
                type="button"
                data-testid="heatmap-view-hourly"
                aria-pressed={viewMode === 'hourly'}
                onClick={() => setPreferredView('hourly')}
                className={`touch-btn h-[38px] px-3 rounded-full border-2 border-[#8B5E3C] text-[14px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === 'hourly'
                    ? 'bg-[#F2D29B] text-[#5C3D2E]'
                    : 'bg-[#FFFDF7] text-[#8B5E3C]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Hourly</span>
              </button>
              <button
                type="button"
                data-testid="heatmap-view-session"
                aria-pressed={viewMode === 'session'}
                onClick={() => setPreferredView('session')}
                className={`touch-btn h-[38px] px-3 rounded-full border-2 border-[#8B5E3C] text-[14px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === 'session'
                    ? 'bg-[#DCEEF2] text-[#5C3D2E]'
                    : 'bg-[#FFFDF7] text-[#8B5E3C]'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>Sessions</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#5C3D2E]">
            <span
              data-testid="time-day-analytics-view-badge"
              className="px-2.5 py-1 rounded-full bg-[#F0DED4] border border-[#8B5E3C] font-extrabold"
            >
              View: {analyticsLabel}
            </span>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="no-scale-active underline text-[13.5px] font-extrabold text-[#8B5E3C] hover:text-[#5C3D2E] cursor-pointer"
              >
                Change in Settings
              </button>
            )}
          </div>
        </div>

        {/* Empty State */}
        {summary.totalTrades === 0 ? (
          <div
            data-testid="time-day-empty-state"
            className="flex-1 flex flex-col items-center justify-center text-center p-8 rounded-2xl bg-[#FFFBF2] border-2 border-dashed border-[#8B5E3C]/60 gap-2"
          >
            <Clock className="w-10 h-10 text-[#8B5E3C] live-empty-float" />
            <h3 className="font-heading text-[20px] font-bold uppercase text-[#5C3D2E] m-0">
              No trades in this view yet
            </h3>
            <p className="text-[16px] font-semibold text-[#5C3D2E] max-w-[460px] m-0">
              Log trades on TODAY (or switch Analytics view in Settings). Adding
              an Entry time to your trades unlocks the hourly breakdown.
            </p>
          </div>
        ) : (
          <>
            {/* Untimed Trades Notice */}
            {summary.untimedTradesCount > 0 && (
              <div
                data-testid="time-day-untimed-notice"
                className="px-3.5 py-2 rounded-xl bg-[#F0DED4] border border-[#8B5E3C] text-[14px] font-bold text-[#5C3D2E] flex items-center gap-2 shrink-0"
              >
                <Info className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                <span>
                  {summary.untimedTradesCount}{' '}
                  {summary.untimedTradesCount === 1 ? 'trade has' : 'trades have'}{' '}
                  no time and {summary.untimedTradesCount === 1 ? 'is' : 'are'}{' '}
                  not included in the hourly view. They are still counted in the
                  weekday and session totals.
                </span>
              </div>
            )}

            {/* Best 3 / Worst 3 Summary Strip */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 shrink-0">
              <div className="rounded-xl border-2 border-[#8B5E3C] bg-[#FFFDF7] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#BFE3C0] border-b-2 border-[#8B5E3C] font-heading text-[15px] font-bold uppercase text-[#2F6B3A]">
                  BEST 3 TIME SLOTS (3+ TRADES)
                </div>
                <div className="p-2.5 flex flex-wrap gap-1.5">
                  {bestSlots.length === 0 ? (
                    <span className="text-[14px] font-semibold text-[#8B5E3C]">
                      Needs at least 3 trades in a slot to rank best times.
                    </span>
                  ) : (
                    bestSlots.map((slot) => (
                      <button
                        key={slot.key}
                        type="button"
                        onClick={() => setSelectedCell(slot)}
                        className="no-scale-active px-2.5 py-1 rounded-lg bg-[#BFE3C0]/60 border border-[#2F6B3A] text-[13.5px] font-extrabold text-[#14532d] tabular-nums cursor-pointer"
                      >
                        {getSlotLabel(slot)} · {formatRMultiple(slot.netR)} (
                        {slot.trades})
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div className="rounded-xl border-2 border-[#8B5E3C] bg-[#FFFDF7] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#F8D0CC] border-b-2 border-[#8B5E3C] font-heading text-[15px] font-bold uppercase text-[#9B2C20]">
                  WORST 3 TIME SLOTS (3+ TRADES)
                </div>
                <div className="p-2.5 flex flex-wrap gap-1.5">
                  {worstSlots.length === 0 ? (
                    <span className="text-[14px] font-semibold text-[#8B5E3C]">
                      No losing slots with 3+ trades so far.
                    </span>
                  ) : (
                    worstSlots.map((slot) => (
                      <button
                        key={slot.key}
                        type="button"
                        onClick={() => setSelectedCell(slot)}
                        className="no-scale-active px-2.5 py-1 rounded-lg bg-[#F5B8B0]/65 border border-[#9B2C20] text-[13.5px] font-extrabold text-[#9B2C20] tabular-nums cursor-pointer"
                      >
                        {getSlotLabel(slot)} · {formatRMultiple(slot.netR)} (
                        {slot.trades})
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Main Heatmap Container (horizontal scroll inside own wrapper with sticky weekday labels) */}
            <div className="rounded-xl border-2 border-[#8B5E3C] bg-[#FFFDF7] overflow-hidden flex flex-col">
              <div className="px-3.5 py-2 bg-[#F2D29B] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-heading text-[16px] sm:text-[17px] font-bold uppercase text-[#5C3D2E] m-0">
                  {viewMode === 'hourly'
                    ? 'WEEKDAY × HOUR HEATMAP'
                    : 'WEEKDAY × SESSION HEATMAP'}
                </h3>
                <span className="text-[13px] font-bold text-[#5C3D2E] flex items-center gap-2">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-[#8B5E3C] inline-block" />
                    Low sample (&lt;3 trades)
                  </span>
                  <span>· Tap any cell for dates</span>
                </span>
              </div>

              {viewMode === 'hourly' && summary.activeHours.length === 0 ? (
                <div
                  data-testid="time-day-no-timed-trades"
                  className="p-6 text-center space-y-2 bg-[#FFFBF2]"
                >
                  <p className="text-[16px] font-bold text-[#5C3D2E] m-0">
                    None of the {summary.totalTrades} trades in this view have
                    an Entry time yet.
                  </p>
                  <p className="text-[14.5px] font-semibold text-[#8B5E3C] m-0">
                    Add an Entry time (HH:MM) when logging or editing trades on
                    TODAY to unlock the hourly grid, or switch to{' '}
                    <button
                      type="button"
                      onClick={() => setPreferredView('session')}
                      className="no-scale-active underline font-extrabold text-[#5C3D2E] cursor-pointer"
                    >
                      Sessions view
                    </button>
                    .
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto p-3">
                  {viewMode === 'hourly' ? (
                    <div
                      data-testid="time-day-hourly-grid"
                      className="grid gap-1.5 min-w-max"
                      style={{
                        gridTemplateColumns: `72px repeat(${summary.activeHours.length}, minmax(74px, 1fr)) 84px`,
                      }}
                    >
                      {/* Header Row */}
                      <div className="sticky left-0 z-10 bg-[#FFFDF7] px-2 py-1.5 text-[12.5px] font-extrabold uppercase text-[#8B5E3C] flex items-center">
                        Day
                      </div>
                      {summary.activeHours.map((hr) => (
                        <div
                          key={`hdr-${hr}`}
                          className="px-1.5 py-1.5 text-center text-[13px] font-extrabold text-[#5C3D2E] tabular-nums"
                        >
                          {formatHourLabel(hr)}
                        </div>
                      ))}
                      <div className="px-1.5 py-1.5 text-center text-[12.5px] font-extrabold uppercase text-[#8B5E3C]">
                        Total
                      </div>

                      {/* Weekday Rows */}
                      {WEEKDAY_LABELS.map((wdLabel, wdIdx) => {
                        const rowTotal = summary.weekdayTotals[wdIdx];
                        return (
                          <React.Fragment key={wdLabel}>
                            <div className="sticky left-0 z-10 bg-[#FFFDF7] pr-2 flex items-center font-heading text-[14.5px] font-bold text-[#5C3D2E]">
                              {wdLabel}
                            </div>
                            {summary.activeHours.map((hr) => {
                              const cell = summary.hourlyGrid[`${wdIdx}-${hr}`];
                              const heat = getHeatAttributes(
                                cell,
                                metric,
                                maxAbs
                              );
                              const hasTrades = Boolean(
                                cell && cell.trades > 0
                              );
                              return (
                                <button
                                  key={`${wdIdx}-${hr}`}
                                  type="button"
                                  disabled={!hasTrades}
                                  data-testid={`heatmap-cell-${wdIdx}-${hr}`}
                                  data-heat-tone={heat.tone}
                                  data-heat-level={heat.level}
                                  data-low-sample={
                                    cell?.isLowSample ? 'true' : undefined
                                  }
                                  onClick={() => cell && setSelectedCell(cell)}
                                  aria-label={
                                    cell
                                      ? `${wdLabel} ${formatHourLabel(hr)}: ${formatCellMetricValue(cell, metric)}, ${cell.trades} ${cell.trades === 1 ? 'trade' : 'trades'}${cell.isLowSample ? ', low sample' : ''}`
                                      : `${wdLabel} ${formatHourLabel(hr)}: no trades`
                                  }
                                  className={`heatmap-cell relative min-h-[54px] px-1.5 py-1 rounded-lg border border-[#8B5E3C]/50 flex flex-col items-center justify-center tabular-nums transition-colors ${heat.classicBg} ${heat.classicText} ${
                                    hasTrades
                                      ? 'cursor-pointer hover:border-[#5C3D2E]'
                                      : 'cursor-default opacity-60'
                                  } ${cell?.isLowSample ? 'opacity-75' : ''}`}
                                >
                                  {cell?.isLowSample && (
                                    <span
                                      aria-hidden="true"
                                      title="Low sample (<3 trades)"
                                      className="heatmap-low-dot absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-current opacity-80"
                                    />
                                  )}
                                  <span className="text-[13.5px] font-extrabold leading-tight">
                                    {cell
                                      ? formatCellMetricValue(cell, metric)
                                      : '—'}
                                  </span>
                                  {hasTrades && cell && (
                                    <span className="text-[11px] font-bold opacity-80 leading-tight">
                                      {cell.trades}t
                                    </span>
                                  )}
                                </button>
                              );
                            })}

                            {/* Weekday Total Cell */}
                            <button
                              type="button"
                              disabled={rowTotal.trades === 0}
                              onClick={() =>
                                rowTotal.trades > 0 && setSelectedCell(rowTotal)
                              }
                              aria-label={`${wdLabel} total: ${formatCellMetricValue(rowTotal, metric)}, ${rowTotal.trades} trades`}
                              className={`heatmap-total-cell min-h-[54px] px-1.5 py-1 rounded-lg border-2 border-[#8B5E3C]/70 bg-[#FFFBF2] flex flex-col items-center justify-center tabular-nums ${
                                rowTotal.trades > 0
                                  ? 'cursor-pointer text-[#5C3D2E]'
                                  : 'cursor-default text-[#8B5E3C]/50'
                              }`}
                            >
                              <span className="text-[13.5px] font-extrabold leading-tight">
                                {formatCellMetricValue(rowTotal, metric)}
                              </span>
                              {rowTotal.trades > 0 && (
                                <span className="text-[11px] font-bold text-[#8B5E3C] leading-tight">
                                  {rowTotal.trades}t
                                </span>
                              )}
                            </button>
                          </React.Fragment>
                        );
                      })}

                      {/* Hour Totals Footer Row */}
                      <div className="sticky left-0 z-10 bg-[#FFFDF7] pr-2 flex items-center text-[12.5px] font-extrabold uppercase text-[#8B5E3C]">
                        Total
                      </div>
                      {summary.activeHours.map((hr) => {
                        const hrCell = summary.hourTotals[hr];
                        return (
                          <button
                            key={`tot-${hr}`}
                            type="button"
                            disabled={!hrCell || hrCell.trades === 0}
                            onClick={() => hrCell && setSelectedCell(hrCell)}
                            className="heatmap-total-cell min-h-[46px] px-1.5 py-1 rounded-lg border border-[#8B5E3C]/70 bg-[#FFFBF2] flex flex-col items-center justify-center tabular-nums text-[#5C3D2E] cursor-pointer"
                          >
                            <span className="text-[13px] font-extrabold leading-tight">
                              {hrCell
                                ? formatCellMetricValue(hrCell, metric)
                                : '—'}
                            </span>
                            {hrCell && hrCell.trades > 0 && (
                              <span className="text-[11px] font-bold text-[#8B5E3C] leading-tight">
                                {hrCell.trades}t
                              </span>
                            )}
                          </button>
                        );
                      })}
                      <div className="min-h-[46px] px-1.5 py-1 rounded-lg bg-[#F0DED4]/60 border border-[#8B5E3C]/60 flex items-center justify-center text-[12px] font-extrabold text-[#5C3D2E] tabular-nums">
                        {summary.timedTradesCount} timed
                      </div>
                    </div>
                  ) : (
                    /* Session x Weekday Fallback Grid */
                    <div
                      data-testid="time-day-session-grid"
                      className="grid gap-1.5 min-w-[420px]"
                      style={{
                        gridTemplateColumns:
                          '72px repeat(3, minmax(96px, 1fr)) 88px',
                      }}
                    >
                      <div className="sticky left-0 z-10 bg-[#FFFDF7] px-2 py-1.5 text-[12.5px] font-extrabold uppercase text-[#8B5E3C] flex items-center">
                        Day
                      </div>
                      {SESSIONS_ORDER.map((sess) => (
                        <div
                          key={sess}
                          className="px-2 py-1.5 text-center text-[13.5px] font-extrabold text-[#5C3D2E]"
                        >
                          {sess === 'NY' ? 'New York' : sess}
                        </div>
                      ))}
                      <div className="px-2 py-1.5 text-center text-[12.5px] font-extrabold uppercase text-[#8B5E3C]">
                        Total
                      </div>

                      {WEEKDAY_LABELS.map((wdLabel, wdIdx) => {
                        const rowTotal = summary.weekdayTotals[wdIdx];
                        return (
                          <React.Fragment key={wdLabel}>
                            <div className="sticky left-0 z-10 bg-[#FFFDF7] pr-2 flex items-center font-heading text-[14.5px] font-bold text-[#5C3D2E]">
                              {wdLabel}
                            </div>
                            {SESSIONS_ORDER.map((sess) => {
                              const cell =
                                summary.sessionGrid[`${wdIdx}-${sess}`];
                              const heat = getHeatAttributes(
                                cell,
                                metric,
                                maxAbs
                              );
                              const hasTrades = Boolean(
                                cell && cell.trades > 0
                              );
                              return (
                                <button
                                  key={`${wdIdx}-${sess}`}
                                  type="button"
                                  disabled={!hasTrades}
                                  data-testid={`heatmap-session-${wdIdx}-${sess}`}
                                  data-heat-tone={heat.tone}
                                  data-heat-level={heat.level}
                                  data-low-sample={
                                    cell?.isLowSample ? 'true' : undefined
                                  }
                                  onClick={() => cell && setSelectedCell(cell)}
                                  aria-label={
                                    cell
                                      ? `${wdLabel} ${sess}: ${formatCellMetricValue(cell, metric)}, ${cell.trades} trades${cell.isLowSample ? ', low sample' : ''}`
                                      : `${wdLabel} ${sess}: no trades`
                                  }
                                  className={`heatmap-cell relative min-h-[54px] px-2 py-1 rounded-lg border border-[#8B5E3C]/50 flex flex-col items-center justify-center tabular-nums transition-colors ${heat.classicBg} ${heat.classicText} ${
                                    hasTrades
                                      ? 'cursor-pointer hover:border-[#5C3D2E]'
                                      : 'cursor-default opacity-60'
                                  } ${cell?.isLowSample ? 'opacity-75' : ''}`}
                                >
                                  {cell?.isLowSample && (
                                    <span
                                      aria-hidden="true"
                                      className="heatmap-low-dot absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-current opacity-80"
                                    />
                                  )}
                                  <span className="text-[14px] font-extrabold leading-tight">
                                    {cell
                                      ? formatCellMetricValue(cell, metric)
                                      : '—'}
                                  </span>
                                  {hasTrades && cell && (
                                    <span className="text-[11.5px] font-bold opacity-80 leading-tight">
                                      {cell.trades}t · {Math.round(cell.winRate)}
                                      %
                                    </span>
                                  )}
                                </button>
                              );
                            })}

                            <button
                              type="button"
                              disabled={rowTotal.trades === 0}
                              onClick={() =>
                                rowTotal.trades > 0 && setSelectedCell(rowTotal)
                              }
                              className={`heatmap-total-cell min-h-[54px] px-1.5 py-1 rounded-lg border-2 border-[#8B5E3C]/70 bg-[#FFFBF2] flex flex-col items-center justify-center tabular-nums ${
                                rowTotal.trades > 0
                                  ? 'cursor-pointer text-[#5C3D2E]'
                                  : 'cursor-default text-[#8B5E3C]/50'
                              }`}
                            >
                              <span className="text-[13.5px] font-extrabold leading-tight">
                                {formatCellMetricValue(rowTotal, metric)}
                              </span>
                              {rowTotal.trades > 0 && (
                                <span className="text-[11px] font-bold text-[#8B5E3C] leading-tight">
                                  {rowTotal.trades}t
                                </span>
                              )}
                            </button>
                          </React.Fragment>
                        );
                      })}

                      {/* Session Totals Row */}
                      <div className="sticky left-0 z-10 bg-[#FFFDF7] pr-2 flex items-center text-[12.5px] font-extrabold uppercase text-[#8B5E3C]">
                        Total
                      </div>
                      {SESSIONS_ORDER.map((sess) => {
                        const sCell = summary.sessionTotals[sess];
                        return (
                          <button
                            key={`stot-${sess}`}
                            type="button"
                            disabled={sCell.trades === 0}
                            onClick={() =>
                              sCell.trades > 0 && setSelectedCell(sCell)
                            }
                            className="heatmap-total-cell min-h-[46px] px-1.5 py-1 rounded-lg border border-[#8B5E3C]/70 bg-[#FFFBF2] flex flex-col items-center justify-center tabular-nums text-[#5C3D2E] cursor-pointer"
                          >
                            <span className="text-[13.5px] font-extrabold leading-tight">
                              {formatCellMetricValue(sCell, metric)}
                            </span>
                            {sCell.trades > 0 && (
                              <span className="text-[11px] font-bold text-[#8B5E3C] leading-tight">
                                {sCell.trades}t
                              </span>
                            )}
                          </button>
                        );
                      })}
                      <div className="min-h-[46px] px-1.5 py-1 rounded-lg bg-[#F0DED4]/60 border border-[#8B5E3C]/60 flex items-center justify-center text-[12px] font-extrabold text-[#5C3D2E] tabular-nums">
                        {summary.totalTrades} total
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* Cell Detail Dialog via shared Overlay */}
        <Overlay
          isOpen={Boolean(selectedCell)}
          onClose={() => setSelectedCell(null)}
          variant="modal"
          layer="modal"
          ariaLabel="Time slot details"
          testId="heatmap-cell-detail-overlay"
          surfaceClassName="max-w-[440px]"
        >
          {selectedCell && (
            <>
              <OverlayHeader
                title={getSlotLabel(selectedCell)}
                onClose={() => setSelectedCell(null)}
              />
              <div className="p-4 bg-[#FFFBF2] space-y-3">
                <div className="grid grid-cols-2 gap-2 tabular-nums">
                  <div className="p-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]">
                    <div className="text-[12px] font-extrabold uppercase text-[#8B5E3C]">
                      Trades (W / L)
                    </div>
                    <div className="text-[17px] font-extrabold text-[#5C3D2E]">
                      {selectedCell.trades} ({selectedCell.wins}W /{' '}
                      {selectedCell.losses}L)
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]">
                    <div className="text-[12px] font-extrabold uppercase text-[#8B5E3C]">
                      Win Rate
                    </div>
                    <div className="text-[17px] font-extrabold text-[#5C3D2E]">
                      {Math.round(selectedCell.winRate)}%
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]">
                    <div className="text-[12px] font-extrabold uppercase text-[#8B5E3C]">
                      Net R / Avg R
                    </div>
                    <div
                      className={`text-[17px] font-extrabold ${
                        selectedCell.netR >= 0
                          ? 'text-[#2F6B3A]'
                          : 'text-[#9B2C20]'
                      }`}
                    >
                      {selectedCell.rTradesCount > 0
                        ? `${formatRMultiple(selectedCell.netR)} (${formatRMultiple(selectedCell.avgR)})`
                        : '—'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]">
                    <div className="text-[12px] font-extrabold uppercase text-[#8B5E3C]">
                      Net $
                    </div>
                    <div
                      className={`text-[17px] font-extrabold ${
                        selectedCell.netDollar >= 0
                          ? 'text-[#2F6B3A]'
                          : 'text-[#9B2C20]'
                      }`}
                    >
                      {selectedCell.netDollar > 0 ? '+' : ''}
                      {formatCompactCurrency(selectedCell.netDollar)}
                    </div>
                  </div>
                </div>

                {selectedCell.isLowSample && (
                  <p className="text-[13.5px] font-bold text-[#8B5E3C] m-0">
                    Low sample size ({selectedCell.trades}{' '}
                    {selectedCell.trades === 1 ? 'trade' : 'trades'}). Treat
                    with caution until 3+ trades are logged in this slot.
                  </p>
                )}

                <div className="space-y-1.5">
                  <div className="text-[12.5px] font-extrabold uppercase text-[#8B5E3C]">
                    Days in this slot ({selectedCell.dates.length})
                  </div>
                  <div className="max-h-[200px] overflow-y-auto panel-scroll space-y-1.5 pr-0.5">
                    {selectedCell.dates.map((dateIso) => (
                      <div
                        key={dateIso}
                        className="px-3 py-2 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C]/70 flex items-center justify-between gap-2"
                      >
                        <span className="text-[14.5px] font-bold text-[#5C3D2E] tabular-nums">
                          {formatReadableDate(dateIso)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCell(null);
                            onSelectDayToEdit(dateIso);
                          }}
                          className="touch-btn h-[34px] px-3 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Open day</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </Overlay>
      </div>
    );
  }
);

TimeDayTab.displayName = 'TimeDayTab';
export default TimeDayTab;
