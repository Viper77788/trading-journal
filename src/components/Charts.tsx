import React, { useState, useMemo } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  LabelList,
} from 'recharts';
import {
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  Camera,
  ExternalLink,
} from 'lucide-react';
import {
  DashboardAnalytics,
  calculateDayTotals,
  evaluateDayDiscipline,
  DayDisciplineStatus,
} from '../utils/calculations';
import {
  formatCurrency,
  formatReadableDate,
  getTodayDateISO,
} from '../utils/formatters';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import { useLive } from '../contexts/LiveThemeContext';
import { ScoreBreakdownPanel } from './ScoreBreakdownPanel';

interface CalendarHeatmapProps {
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  onSelectDate: (dateIso: string) => void;
  onViewDayCharts?: (dateIso: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
];

function formatCalendarCellPnl(val: number): string {
  const num = Number(val) || 0;
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  const abs = Math.round(Math.abs(num));
  if (abs >= 1000) {
    return `${sign}$${(abs / 1000).toFixed(1)}k`;
  }
  return `${sign}$${abs}`;
}

interface CalendarDayCellProps {
  date: string;
  dayNum: number;
  hasTrades: boolean;
  pnl: number;
  chartsCount: number;
  status: DayDisciplineStatus;
  isToday: boolean;
  isSelected: boolean;
  onTapCell: (dateIso: string) => void;
}

const CalendarDayCell: React.FC<CalendarDayCellProps> = React.memo(
  ({
    date,
    dayNum,
    hasTrades,
    pnl,
    chartsCount,
    status,
    isToday,
    isSelected,
    onTapCell,
  }) => {
    const isGreen = status === 'green';
    const isYellow = status === 'yellow';
    const isRed = status === 'red';

    const isProfitDay = hasTrades && pnl > 0;
    const isLossDay = hasTrades && pnl < 0;
    const isBreakevenDay = hasTrades && pnl === 0;

    // Classic high-visibility Profit Green / Loss Red cell surface (preserved even when selected/today via ring)
    const cellSurfaceClass = isProfitDay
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
            ? 'bg-[#F2D29B]/75 border-2 border-[#5C3D2E] ring-1 ring-[#5C3D2E]'
            : isToday
              ? 'bg-[#F2D29B]/40 border-2 border-[#8B5E3C]'
              : 'bg-[#FFFDF7] hover:bg-[#FFFBF2] border border-[#8B5E3C]/25';

    const dayNumClass = isProfitDay
      ? 'font-extrabold text-[#14532d]'
      : isLossDay
        ? 'font-extrabold text-[#7f1d1d]'
        : isBreakevenDay || isToday || isSelected
          ? 'font-extrabold text-[#5C3D2E]'
          : 'font-bold text-[#8B5E3C]/80';

    return (
      <button
        type="button"
        data-testid={`calendar-cell-${date}`}
        data-status={status}
        data-day-tone={
          isProfitDay
            ? 'win'
            : isLossDay
              ? 'loss'
              : isYellow
                ? 'almost'
                : isBreakevenDay
                  ? 'flat'
                  : 'empty'
        }
        data-day-selected={isSelected ? 'true' : undefined}
        data-outcome={
          isProfitDay
            ? 'win'
            : isLossDay
              ? 'loss'
              : isBreakevenDay
                ? 'breakeven'
                : 'empty'
        }
        onClick={() => onTapCell(date)}
        title={`Select ${date}`}
        className={`no-scale-active calendar-day-cell live-galaxy-day-cell relative px-1 py-0.5 rounded-lg flex flex-col items-center justify-between overflow-hidden transition-colors duration-150 cursor-pointer ${
          isToday || isSelected ? 'live-today-ring' : ''
        } ${cellSurfaceClass}`}
      >
        {/* Chart Count Camera Dot in Top-Right Corner (zero layout shift — §4) */}
        {chartsCount > 0 && (
          <span
            data-testid={`calendar-chart-dot-${date}`}
            title={`${chartsCount} ${chartsCount === 1 ? 'chart' : 'charts'}`}
            className="absolute top-0.5 right-0.5 px-1 py-0.2 rounded-full bg-[#FFFDF7] border border-[#5C3D2E]/80 text-[9px] font-extrabold text-[#5C3D2E] leading-none inline-flex items-center gap-0.5 pointer-events-none"
          >
            <Camera className="w-2.5 h-2.5 text-[#5C3D2E]" />
            <span>{chartsCount}</span>
          </span>
        )}

        {/* Top: Day Number */}
        <span
          className={`text-[12.5px] sm:text-[13.5px] tabular-nums leading-none ${dayNumClass}`}
        >
          {dayNum}
        </span>

        {/* Middle: Discipline Status Circle */}
        <div
          className={`w-5 h-5 sm:w-[22px] sm:h-[22px] rounded-full border-[1.5px] flex items-center justify-center shrink-0 ${
            isGreen
              ? 'bg-[#bbf7d0] border-[#15803d] text-[#14532d]'
              : isYellow
                ? 'bg-[#F7E2A0] border-[#8B5E3C] text-[#5C3D2E]'
                : isRed
                  ? 'bg-[#fecaca] border-[#b91c1c] text-[#7f1d1d]'
                  : 'bg-[#FFFDF7]/90 border-[#8B5E3C]/35'
          }`}
        >
          {isGreen && <Check className="w-3 h-3 stroke-[3]" />}
          {isYellow && (
            <span className="text-[13px] font-extrabold leading-none">~</span>
          )}
          {isRed && <X className="w-3 h-3 stroke-[3]" />}
        </div>

        {/* Bottom: High-Visibility Tabular P&L Label that never overflows */}
        {hasTrades ? (
          <span
            data-testid={`calendar-pnl-${date}`}
            className={`text-[12.5px] sm:text-[13.5px] font-extrabold tracking-tight tabular-nums leading-none max-w-full overflow-hidden text-ellipsis whitespace-nowrap ${
              isProfitDay
                ? 'text-[#14532d]'
                : isLossDay
                  ? 'text-[#7f1d1d]'
                  : 'text-[#5C3D2E]'
            }`}
          >
            {formatCalendarCellPnl(pnl)}
          </span>
        ) : (
          <span className="h-[13px]" />
        )}
      </button>
    );
  }
);

CalendarDayCell.displayName = 'CalendarDayCell';

export const CalendarHeatmap: React.FC<CalendarHeatmapProps> = React.memo(
  ({ daysMap, settings, onSelectDate, onViewDayCharts }) => {
    const todayIso = getTodayDateISO();
    const [initYear, initMonth] = todayIso.split('-').map(Number);

    const [viewYear, setViewYear] = useState<number>(initYear || 2026);
    const [viewMonth, setViewMonth] = useState<number>((initMonth || 11) - 1);
    const [selectedDayIso, setSelectedDayIso] = useState<string>(todayIso);
    const [isScoreBreakdownOpen, setIsScoreBreakdownOpen] =
      useState<boolean>(false);
    const [monthSlideDir, setMonthSlideDir] = useState<'left' | 'right' | null>(
      null
    );
    const { isLive } = useLive();

    const handleStepMonth = (delta: number) => {
      if (isLive) {
        setMonthSlideDir(delta > 0 ? 'right' : 'left');
      }
      const dt = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
      setViewYear(dt.getUTCFullYear());
      setViewMonth(dt.getUTCMonth());
    };

    const firstDayOfWeek = new Date(
      Date.UTC(viewYear, viewMonth, 1)
    ).getUTCDay();
    const daysInMonth = new Date(
      Date.UTC(viewYear, viewMonth + 1, 0)
    ).getUTCDate();

    // Always render 6 rows (42 cells total) so the calendar grid never shifts height or scrolls internally (§3.7)
    const leadingBlanks = Array.from({ length: firstDayOfWeek }, (_, i) => i);
    const totalSlots = 42;
    const trailingBlanksCount = Math.max(
      0,
      totalSlots - (firstDayOfWeek + daysInMonth)
    );
    const trailingBlanks = Array.from(
      { length: trailingBlanksCount },
      (_, i) => i
    );

    const monthCells = useMemo(
      () =>
        Array.from({ length: daysInMonth }, (_, idx) => {
          const dayNum = idx + 1;
          const mm = String(viewMonth + 1).padStart(2, '0');
          const dd = String(dayNum).padStart(2, '0');
          const dateIso = `${viewYear}-${mm}-${dd}`;
          const day = daysMap[dateIso];
          const evalRes = evaluateDayDiscipline(day, settings);
          const chartsCount = (day?.trades || []).reduce(
            (sum, t) => sum + (t.charts?.length || 0),
            0
          );

          if (!day || evalRes.isEmpty) {
            return {
              date: dateIso,
              dayNum,
              hasTrades: false,
              pnl: 0,
              chartsCount: 0,
              status: 'empty' as DayDisciplineStatus,
            };
          }

          const { totalPnl } = calculateDayTotals(day);

          return {
            date: dateIso,
            dayNum,
            hasTrades: evalRes.hasTrades,
            pnl: totalPnl,
            chartsCount,
            status: evalRes.status,
          };
        }),
      [daysInMonth, viewMonth, viewYear, daysMap, settings]
    );

    const selectedDayRecord = daysMap[selectedDayIso];
    const selectedDayEval = evaluateDayDiscipline(selectedDayRecord, settings);
    const selectedDayTotals = selectedDayRecord
      ? calculateDayTotals(selectedDayRecord)
      : { totalPnl: 0, totalR: 0 };
    const selectedDayTradesCount = selectedDayRecord?.trades?.length || 0;
    const selectedDayChartsCount = (selectedDayRecord?.trades || []).reduce(
      (sum, t) => sum + (t.charts?.length || 0),
      0
    );

    return (
      <div className="shared-cal-wrapper flex-1 flex flex-col min-h-0 h-full gap-1.5">
        {/* Fixed-Height Month Title Bar with Prev / Next Month Arrow Buttons */}
        <div className="shared-cal-header h-[52px] min-h-[52px] px-3 py-1 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleStepMonth(-1)}
            aria-label="Previous month"
            className="no-scale-active touch-btn w-10 h-10 rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border-2 border-[#8B5E3C] flex items-center justify-center text-[#5C3D2E] cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <h2 className="font-heading text-[20px] sm:text-[22px] font-bold uppercase text-[#8B5E3C] m-0 text-center">
            {MONTH_NAMES[viewMonth]} {viewYear}
          </h2>

          <button
            type="button"
            onClick={() => handleStepMonth(1)}
            aria-label="Next month"
            className="no-scale-active touch-btn w-10 h-10 rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border-2 border-[#8B5E3C] flex items-center justify-center text-[#5C3D2E] cursor-pointer transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Calendar Box Stretching to Fill Available Panel Height on Desktop, Natural Height on Tablet/Phone */}
        <div className="shared-cal-box flex-1 flex flex-col min-h-0 p-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] gap-1 overflow-hidden">
          {/* Weekday Header Row */}
          <div className="grid grid-cols-7 gap-1.5 text-center pb-0.5 border-b border-dotted border-[#8B5E3C]/40 shrink-0">
            {WEEKDAYS.map((dayName) => (
              <div
                key={dayName}
                className="font-heading text-[13px] sm:text-[14px] font-bold text-[#8B5E3C]"
              >
                {dayName}
              </div>
            ))}
          </div>

          {/* 6-Row x 7-Col Month Grid (42 slots, shared tablet/phone full-size cells) */}
          <div
            key={`${viewYear}-${viewMonth}`}
            className={`calendar-6row-grid shared-cal-grid flex-1 min-h-0 ${
              monthSlideDir === 'right'
                ? 'live-slide-from-right'
                : monthSlideDir === 'left'
                  ? 'live-slide-from-left'
                  : ''
            }`}
          >
            {leadingBlanks.map((b) => (
              <div key={`lead-${b}`} className="rounded-xl bg-transparent" />
            ))}

            {monthCells.map((cell) => (
              <CalendarDayCell
                key={cell.date}
                date={cell.date}
                dayNum={cell.dayNum}
                hasTrades={cell.hasTrades}
                pnl={cell.pnl}
                chartsCount={cell.chartsCount}
                status={cell.status}
                isToday={cell.date === todayIso}
                isSelected={cell.date === selectedDayIso}
                onTapCell={(dateIso) => setSelectedDayIso(dateIso)}
              />
            ))}

            {trailingBlanks.map((b) => (
              <div key={`trail-${b}`} className="rounded-xl bg-transparent" />
            ))}
          </div>
        </div>

        {/* Selected-Day Strip — ALWAYS one fixed-height line on desktop so the calendar grid above never shrinks */}
        <div
          data-testid="history-selected-day-strip"
          className="shared-cal-strip h-[44px] min-h-[44px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-nowrap items-center justify-between gap-2 shrink-0 overflow-hidden"
        >
          <div
            title={
              selectedDayEval.isEmpty
                ? `${formatReadableDate(selectedDayIso)}: No trades logged`
                : `${formatReadableDate(selectedDayIso)}: ${formatCurrency(selectedDayTotals.totalPnl, true)} • ${selectedDayTradesCount} ${selectedDayTradesCount === 1 ? 'trade' : 'trades'} • Score ${selectedDayEval.score}/100`
            }
            className="flex-1 min-w-0 text-[13px] xl:text-[13.5px] font-bold text-[#5C3D2E] truncate tabular-nums"
          >
            <strong>{formatReadableDate(selectedDayIso)}:</strong>{' '}
            {selectedDayEval.isEmpty ? (
              <span className="text-[#8B5E3C]">No trades logged</span>
            ) : (
              <>
                <span
                  className={
                    selectedDayTotals.totalPnl >= 0
                      ? 'text-[#14532d] font-extrabold'
                      : 'text-[#7f1d1d] font-extrabold'
                  }
                >
                  {formatCurrency(selectedDayTotals.totalPnl, true)}
                </span>{' '}
                • {selectedDayTradesCount}{' '}
                {selectedDayTradesCount === 1 ? 'trade' : 'trades'} •{' '}
                <span className="hidden 2xl:inline">Score </span>
                {selectedDayEval.score}/100
              </>
            )}
          </div>

          <div className="flex flex-nowrap items-center gap-1 shrink-0">
            {!selectedDayEval.isEmpty && (
              <button
                type="button"
                data-testid="history-score-details-btn"
                onClick={() => setIsScoreBreakdownOpen(true)}
                title="Score details"
                className="no-scale-active h-[30px] px-2 rounded-lg bg-[#FFFBF2] hover:bg-[#F2D29B]/40 border border-[#8B5E3C] text-[12px] font-extrabold text-[#8B5E3C] whitespace-nowrap cursor-pointer transition-colors"
              >
                <span>Score</span>
                <span className="hidden 2xl:inline"> details</span>
              </button>
            )}
            {selectedDayChartsCount > 0 && onViewDayCharts && (
              <button
                type="button"
                data-testid="history-view-charts-btn"
                onClick={() => onViewDayCharts(selectedDayIso)}
                title={`View ${selectedDayChartsCount} ${selectedDayChartsCount === 1 ? 'chart' : 'charts'}`}
                className="no-scale-active h-[30px] px-2 rounded-lg bg-[#DCEEF2] hover:bg-[#cbe5eb] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
              >
                <Camera className="w-3.5 h-3.5 text-[#8B5E3C] shrink-0" />
                <span>
                  <span className="hidden 2xl:inline">View </span>
                  Charts ({selectedDayChartsCount})
                </span>
              </button>
            )}
            <button
              type="button"
              data-testid="history-open-day-btn"
              onClick={() => onSelectDate(selectedDayIso)}
              title="Open day in Today tracker"
              className="no-scale-active h-[30px] px-2 rounded-lg bg-[#F2D29B] hover:bg-[#ebc47f] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
            >
              <span>Open day</span>
              <ExternalLink className="w-3 h-3 shrink-0" />
            </button>
          </div>
        </div>

        {!selectedDayEval.isEmpty && (
          <ScoreBreakdownPanel
            isOpen={isScoreBreakdownOpen}
            breakdown={selectedDayEval.breakdown}
            mode="modal"
            onClose={() => setIsScoreBreakdownOpen(false)}
          />
        )}

        {/* Fixed Legend Underneath */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[14px] sm:text-[15px] font-bold text-[#5C3D2E] shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full bg-[#BFE3C0] border-2 border-[#8B5E3C] inline-block" />
            <span>Disciplined</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full bg-[#F7E2A0] border-2 border-[#8B5E3C] inline-block" />
            <span>Almost / small mistake</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full bg-[#F5B8B0] border-2 border-[#8B5E3C] inline-block" />
            <span>Rule broken</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full bg-[#FFFDF7] border-2 border-[#8B5E3C] inline-block" />
            <span>No trades</span>
          </div>
        </div>
      </div>
    );
  }
);

CalendarHeatmap.displayName = 'CalendarHeatmap';

interface EquityCurveChartProps {
  data: DashboardAnalytics['equityCurve'];
  isAnimationActive?: boolean;
}

function formatAxisDollars(val: number): string {
  const num = Number(val) || 0;
  if (num < 0) {
    return `-$${Math.abs(num).toLocaleString('en-US')}`;
  }
  return `$${num.toLocaleString('en-US')}`;
}

export const EquityCurveChart: React.FC<EquityCurveChartProps> = React.memo(
  ({ data, isAnimationActive = true }) => {
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;

    if (data.length === 0) {
      return (
        <div className="flex-1 h-[190px] flex items-center justify-center text-[16px] font-bold text-[#8B5E3C] text-center px-3">
          Your profit chart will appear after your first trade.
        </div>
      );
    }

    const gridStroke = darkChart
      ? 'rgba(255, 255, 255, 0.12)'
      : 'rgba(139, 94, 60, 0.25)';
    const axisStroke = darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E';
    const tickFill = darkChart ? '#E2E8F0' : '#5C3D2E';
    const tooltipContentStyle = darkChart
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
        };

    if (data.length === 1) {
      const singleDay = data[0];
      const barFill = darkChart
        ? singleDay.cumulativePnl >= 0
          ? '#34D399'
          : '#F87171'
        : singleDay.cumulativePnl >= 0
          ? '#BFE3C0'
          : '#F5B8B0';
      const barData = [
        {
          label: singleDay.date.slice(5),
          cumulativePnl: singleDay.cumulativePnl,
        },
      ];

      return (
        <div className="flex-1 w-full h-[190px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barData}
              margin={{ top: 24, right: 24, left: 16, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="4 4" stroke={gridStroke} />
              <XAxis
                dataKey="label"
                stroke={axisStroke}
                tick={{ fill: tickFill, fontSize: 15, fontWeight: 700 }}
                tickMargin={8}
              />
              <YAxis
                tickFormatter={formatAxisDollars}
                stroke={axisStroke}
                tick={{ fill: tickFill, fontSize: 14, fontWeight: 700 }}
                width={72}
              />
              <Tooltip
                contentStyle={tooltipContentStyle}
                itemStyle={darkChart ? { color: '#6EE7B7' } : undefined}
                formatter={(value: number) => [
                  formatCurrency(value, true),
                  'Total Profit',
                ]}
              />
              <Bar
                dataKey="cumulativePnl"
                name="Total Profit"
                fill={barFill}
                stroke={darkChart ? 'rgba(255,255,255,0.3)' : '#8B5E3C'}
                strokeWidth={2}
                barSize={72}
                radius={[10, 10, 0, 0]}
                isAnimationActive={isAnimationActive}
                animationBegin={0}
                animationDuration={350}
              >
                <LabelList
                  dataKey="cumulativePnl"
                  position="top"
                  formatter={(v: number) => formatCurrency(v, true)}
                  style={{
                    fill: darkChart ? '#F8FAFC' : '#5C3D2E',
                    fontSize: 15,
                    fontWeight: 800,
                  }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    }

    const chartDataWithZeroStart = [
      {
        date: 'Start',
        dailyPnl: 0,
        cumulativePnl: 0,
        balance: 0,
        disciplineScore: 100,
      },
      ...data,
    ];

    return (
      <div className="flex-1 w-full h-[190px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={chartDataWithZeroStart}
            margin={{ top: 12, right: 20, left: 12, bottom: 8 }}
          >
            <CartesianGrid strokeDasharray="4 4" stroke={gridStroke} />
            <XAxis
              dataKey="date"
              tickFormatter={(v) =>
                v === 'Start' ? 'Start' : String(v).slice(5)
              }
              stroke={axisStroke}
              tick={{ fill: tickFill, fontSize: 14, fontWeight: 700 }}
              tickMargin={6}
            />
            <YAxis
              tickFormatter={formatAxisDollars}
              stroke={axisStroke}
              tick={{ fill: tickFill, fontSize: 14, fontWeight: 700 }}
              width={72}
            />
            <Tooltip
              contentStyle={tooltipContentStyle}
              itemStyle={darkChart ? { color: '#6EE7B7' } : undefined}
              formatter={(value: number) => [
                formatCurrency(value, true),
                'Total Profit',
              ]}
            />
            <Line
              type="monotone"
              dataKey="cumulativePnl"
              stroke={darkChart ? '#34D399' : '#2F6B3A'}
              strokeWidth={3.5}
              dot={
                darkChart
                  ? { r: 5, fill: '#02040a', stroke: '#34D399', strokeWidth: 2.5 }
                  : { r: 5, fill: '#BFE3C0', stroke: '#8B5E3C', strokeWidth: 2 }
              }
              activeDot={
                darkChart
                  ? { r: 6.5, fill: '#00ff9d', stroke: '#ffffff', strokeWidth: 2 }
                  : undefined
              }
              isAnimationActive={isAnimationActive}
              animationBegin={0}
              animationDuration={350}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }
);

EquityCurveChart.displayName = 'EquityCurveChart';

interface MistakeBarChartProps {
  data: DashboardAnalytics['mistakeChartData'];
  isAnimationActive?: boolean;
}

export const MistakeBarChart: React.FC<MistakeBarChartProps> = React.memo(
  ({ data, isAnimationActive = true }) => {
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;

    if (data.length === 0) {
      return (
        <div className="flex-1 h-[190px] flex items-center justify-center text-[16px] font-bold text-[#8B5E3C] text-center px-3">
          No mistakes recorded yet.
        </div>
      );
    }

    const chartHeightPx = Math.max(190, data.length * 34 + 28);

    return (
      <div
        data-testid="mistake-bar-chart-scroll-container"
        className="flex-1 w-full max-h-[240px] panel-scroll pr-0.5"
      >
        <div
          data-testid="mistake-bar-chart-inner"
          style={{ height: `${chartHeightPx}px` }}
          className="w-full"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              layout="vertical"
              data={data}
              margin={{ top: 6, right: 28, left: 6, bottom: 6 }}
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
                type="number"
                allowDecimals={false}
                domain={[0, (dataMax: number) => Math.max(dataMax, 2)]}
                stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
                tick={{
                  fill: darkChart ? '#E2E8F0' : '#5C3D2E',
                  fontSize: 13,
                  fontWeight: 700,
                }}
              />
              <YAxis
                type="category"
                dataKey="name"
                interval={0}
                width={136}
                stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
                tick={{
                  fill: darkChart ? '#F8FAFC' : '#5C3D2E',
                  fontSize: 13.5,
                  fontWeight: 700,
                }}
              />
              <Tooltip
                contentStyle={
                  darkChart
                    ? {
                        backgroundColor: 'rgba(8, 13, 24, 0.94)',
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
              />
              <Bar
                dataKey="count"
                name="Times happened"
                stroke={darkChart ? 'rgba(255, 255, 255, 0.32)' : '#8B5E3C'}
                strokeWidth={darkChart ? 1.5 : 2}
                barSize={20}
                radius={[0, 8, 8, 0]}
                isAnimationActive={isAnimationActive}
                animationBegin={0}
                animationDuration={350}
              >
                {data.map((entry) => (
                  <Cell
                    key={entry.name}
                    fill={
                      darkChart
                        ? entry.isMinor
                          ? 'rgba(251, 191, 36, 0.85)'
                          : 'rgba(248, 113, 113, 0.84)'
                        : entry.isMinor
                          ? '#F7E2A0'
                          : '#F5B8B0'
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }
);

MistakeBarChart.displayName = 'MistakeBarChart';

const PASTEL_PIE_COLORS = [
  '#BFE3C0',
  '#DCEEF2',
  '#F2D29B',
  '#E2DCEB',
  '#F8D0CC',
  '#E8E0A9',
];

const GALAXY_PIE_COLORS = [
  '#34D399',
  '#38BDF8',
  '#FBBF24',
  '#A78BFA',
  '#F87171',
  '#2DD4BF',
];

const GALAXY_PIE_CHIP_BGS = [
  'rgba(16, 185, 129, 0.24)',
  'rgba(56, 189, 248, 0.24)',
  'rgba(251, 191, 36, 0.24)',
  'rgba(167, 139, 250, 0.24)',
  'rgba(248, 113, 113, 0.24)',
  'rgba(45, 212, 191, 0.24)',
];

interface EmotionDonutChartProps {
  data: DashboardAnalytics['emotionChartData'];
  isAnimationActive?: boolean;
}

export const EmotionDonutChart: React.FC<EmotionDonutChartProps> = React.memo(
  ({ data, isAnimationActive = true }) => {
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;

    if (data.length === 0) {
      return (
        <div className="flex-1 h-[190px] flex items-center justify-center text-[16px] font-bold text-[#8B5E3C] text-center px-3">
          Tap your feelings on TODAY to see them here.
        </div>
      );
    }

    const pieColors = darkChart ? GALAXY_PIE_COLORS : PASTEL_PIE_COLORS;

    return (
      <div className="flex-1 h-[190px] flex items-center gap-2">
        <div className="w-[42%] h-36 flex items-center justify-center shrink-0">
          <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full border-2 border-[#8B5E3C] p-1 bg-[#FFFDF7]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={18}
                  outerRadius={46}
                  paddingAngle={data.length > 1 ? 4 : 0}
                  stroke="none"
                  isAnimationActive={isAnimationActive}
                  animationBegin={0}
                  animationDuration={350}
                >
                  {data.map((entry, idx) => (
                    <Cell
                      key={entry.name}
                      fill={pieColors[idx % pieColors.length]}
                    />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={
                    darkChart
                      ? {
                          backgroundColor: 'rgba(8, 13, 24, 0.94)',
                          borderColor: 'rgba(56, 189, 248, 0.55)',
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
                  itemStyle={darkChart ? { color: '#F8FAFC' } : undefined}
                  formatter={(
                    value: number,
                    name: string,
                    item: { payload?: { percent?: number } }
                  ) => [
                    `${item?.payload?.percent ?? 0}% (${value} ${
                      value === 1 ? 'day' : 'days'
                    })`,
                    name,
                  ]}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="flex-1 min-w-0 space-y-1.5 overflow-y-auto max-h-40 pr-1">
          {data.map((item, idx) => (
            <div
              key={item.name}
              style={{
                backgroundColor: darkChart
                  ? GALAXY_PIE_CHIP_BGS[idx % GALAXY_PIE_CHIP_BGS.length]
                  : PASTEL_PIE_COLORS[idx % PASTEL_PIE_COLORS.length],
                borderColor: darkChart
                  ? `${GALAXY_PIE_COLORS[idx % GALAXY_PIE_COLORS.length]}88`
                  : undefined,
              }}
              className="flex items-center justify-between gap-1.5 px-2.5 py-1 rounded-xl border border-[#8B5E3C] text-[13px] sm:text-[14px] font-bold text-[#5C3D2E]"
            >
              <span className="whitespace-nowrap">
                {item.name} ({item.percent}%)
              </span>
              <span className="shrink-0">{item.value}d</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
);

EmotionDonutChart.displayName = 'EmotionDonutChart';

interface WinLossChartProps {
  wins: number;
  losses: number;
  isAnimationActive?: boolean;
}

export const WinLossChart: React.FC<WinLossChartProps> = React.memo(
  ({ wins, losses, isAnimationActive = true }) => {
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;

    if (wins === 0 && losses === 0) {
      return (
        <div className="flex-1 h-[190px] flex items-center justify-center text-[16px] font-bold text-[#8B5E3C] text-center px-3">
          Wins and losses will show up after your first trade.
        </div>
      );
    }

    const data = [
      {
        name: 'Wins',
        count: wins,
        fill: darkChart ? 'rgba(52, 211, 153, 0.85)' : '#BFE3C0',
      },
      {
        name: 'Losses',
        count: losses,
        fill: darkChart ? 'rgba(248, 113, 113, 0.85)' : '#F5B8B0',
      },
    ];

    return (
      <div className="flex-1 w-full h-[190px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 24, right: 24, left: 0, bottom: 10 }}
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
              dataKey="name"
              stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
              tick={{
                fill: darkChart ? '#F8FAFC' : '#5C3D2E',
                fontSize: 16,
                fontWeight: 700,
              }}
              tickMargin={10}
            />
            <YAxis
              allowDecimals={false}
              domain={[0, (dataMax: number) => Math.max(dataMax + 1, 2)]}
              stroke={darkChart ? 'rgba(255, 255, 255, 0.28)' : '#5C3D2E'}
              tick={{
                fill: darkChart ? '#E2E8F0' : '#5C3D2E',
                fontSize: 14,
                fontWeight: 700,
              }}
              width={40}
            />
            <Tooltip
              contentStyle={
                darkChart
                  ? {
                      backgroundColor: 'rgba(8, 13, 24, 0.94)',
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
              itemStyle={darkChart ? { color: '#F8FAFC' } : undefined}
            />
            <Bar
              dataKey="count"
              name="Trades"
              stroke={darkChart ? 'rgba(255, 255, 255, 0.35)' : '#8B5E3C'}
              strokeWidth={darkChart ? 1.5 : 2}
              barSize={64}
              radius={[8, 8, 0, 0]}
              isAnimationActive={isAnimationActive}
              animationBegin={0}
              animationDuration={350}
            >
              {data.map((entry) => (
                <Cell key={entry.name} fill={entry.fill} />
              ))}
              <LabelList
                dataKey="count"
                position="top"
                style={{
                  fill: darkChart ? '#F8FAFC' : '#5C3D2E',
                  fontSize: 16,
                  fontWeight: 800,
                }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }
);

WinLossChart.displayName = 'WinLossChart';
