import { DayRecord } from '../types/day';
import { TradeEntry, TradingSession } from '../types/trade';
import { calculateTradeR } from './calculations';

export const WEEKDAY_LABELS = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;

export const SESSIONS_ORDER: readonly TradingSession[] = [
  'London',
  'NY',
  'Outside',
];

const ENTRY_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidEntryTime(raw: string): boolean {
  return ENTRY_TIME_RE.test((raw || '').trim());
}

export function parseEntryHour(entryTime?: string): number | null {
  if (typeof entryTime !== 'string') return null;
  const trimmed = entryTime.trim();
  const match = ENTRY_TIME_RE.exec(trimmed);
  if (!match) return null;
  return Number(match[1]);
}

export function getCurrentLocalHHMM(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Returns 0 for Monday through 6 for Sunday (consistent with formatters.ts UTC helpers).
 */
export function getWeekdayIndexMonSun(dateIso: string): number {
  const [y, m, d] = (dateIso || '').split('-').map(Number);
  if (!y || !m || !d) return 0;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const utcDay = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  return utcDay === 0 ? 6 : utcDay - 1;
}

export function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export interface TimeDayCell {
  key: string;
  weekdayIndex: number; // 0..6 (Mon..Sun) or -1 for totals across weekdays
  weekdayLabel: string;
  hour: number | null; // 0..23 or null for weekday/session totals
  session?: TradingSession;
  trades: number;
  rTradesCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  netR: number;
  avgR: number;
  netDollar: number;
  dates: string[];
  isLowSample: boolean;
}

export interface TimeDaySummary {
  totalTrades: number;
  timedTradesCount: number;
  untimedTradesCount: number;
  activeHours: number[];
  hourlyGrid: Record<string, TimeDayCell>;
  weekdayTotals: TimeDayCell[];
  hourTotals: Record<number, TimeDayCell>;
  sessionGrid: Record<string, TimeDayCell>;
  sessionTotals: Record<TradingSession, TimeDayCell>;
  bestSlots: TimeDayCell[];
  worstSlots: TimeDayCell[];
  bestSessionSlots: TimeDayCell[];
  worstSessionSlots: TimeDayCell[];
}

interface CellAccumulator {
  key: string;
  weekdayIndex: number;
  weekdayLabel: string;
  hour: number | null;
  session?: TradingSession;
  trades: number;
  rTradesCount: number;
  wins: number;
  losses: number;
  breakevens: number;
  netR: number;
  netDollar: number;
  dateSet: Set<string>;
}

function round2(val: number): number {
  const n = Math.round((Number(val) || 0) * 100) / 100;
  return Object.is(n, -0) || Math.abs(n) < 0.005 ? 0 : n;
}

function createAcc(
  key: string,
  weekdayIndex: number,
  weekdayLabel: string,
  hour: number | null,
  session?: TradingSession
): CellAccumulator {
  return {
    key,
    weekdayIndex,
    weekdayLabel,
    hour,
    session,
    trades: 0,
    rTradesCount: 0,
    wins: 0,
    losses: 0,
    breakevens: 0,
    netR: 0,
    netDollar: 0,
    dateSet: new Set<string>(),
  };
}

function addTradeToAcc(
  acc: CellAccumulator,
  trade: TradeEntry,
  dateIso: string
): void {
  const outcome = Number(trade.outcome) || 0;
  const risk = Number(trade.riskAmount) || 0;

  acc.trades += 1;
  acc.netDollar += outcome;
  acc.dateSet.add(dateIso);

  if (outcome > 0) acc.wins += 1;
  else if (outcome < 0) acc.losses += 1;
  else acc.breakevens += 1;

  // Skip zero-risk trades from R metrics (avoid divide-by-zero / distortion)
  if (risk > 0) {
    const r = calculateTradeR(trade);
    if (Number.isFinite(r)) {
      acc.rTradesCount += 1;
      acc.netR += r;
    }
  }
}

function finalizeAcc(acc: CellAccumulator): TimeDayCell {
  const netR = round2(acc.netR);
  const avgR = acc.rTradesCount > 0 ? round2(netR / acc.rTradesCount) : 0;
  const winRate =
    acc.trades > 0 ? Math.round((acc.wins / acc.trades) * 1000) / 10 : 0;
  return {
    key: acc.key,
    weekdayIndex: acc.weekdayIndex,
    weekdayLabel: acc.weekdayLabel,
    hour: acc.hour,
    ...(acc.session ? { session: acc.session } : {}),
    trades: acc.trades,
    rTradesCount: acc.rTradesCount,
    wins: acc.wins,
    losses: acc.losses,
    breakevens: acc.breakevens,
    winRate,
    netR,
    avgR,
    netDollar: round2(acc.netDollar),
    dates: Array.from(acc.dateSet).sort().reverse(),
    isLowSample: acc.trades > 0 && acc.trades < 3,
  };
}

function pickBestAndWorst(cells: TimeDayCell[]): {
  best: TimeDayCell[];
  worst: TimeDayCell[];
} {
  const qualified = cells.filter((c) => c.trades >= 3);
  if (qualified.length === 0) {
    return { best: [], worst: [] };
  }

  const best = qualified
    .filter((c) => c.netR > 0 || (c.rTradesCount === 0 && c.netDollar > 0))
    .sort((a, b) => {
      if (b.netR !== a.netR) return b.netR - a.netR;
      if (b.avgR !== a.avgR) return b.avgR - a.avgR;
      return b.netDollar - a.netDollar;
    })
    .slice(0, 3);

  const bestKeys = new Set(best.map((c) => c.key));

  const worst = qualified
    .filter(
      (c) =>
        !bestKeys.has(c.key) &&
        (c.netR < 0 || (c.rTradesCount === 0 && c.netDollar < 0))
    )
    .sort((a, b) => {
      if (a.netR !== b.netR) return a.netR - b.netR;
      if (a.avgR !== b.avgR) return a.avgR - b.avgR;
      return a.netDollar - b.netDollar;
    })
    .slice(0, 3);

  return { best, worst };
}

export function computeTimeDayAnalytics(
  daysMap: Record<string, DayRecord> | null | undefined
): TimeDaySummary {
  const source = daysMap || {};

  const hourlyAccMap = new Map<string, CellAccumulator>();
  const hourTotalsAcc = new Map<number, CellAccumulator>();
  const weekdayTotalsAcc: CellAccumulator[] = WEEKDAY_LABELS.map((lbl, idx) =>
    createAcc(`wd-${idx}`, idx, lbl, null)
  );
  const sessionAccMap = new Map<string, CellAccumulator>();
  const sessionTotalsAcc: Record<TradingSession, CellAccumulator> = {
    London: createAcc('sess-London', -1, 'All', null, 'London'),
    NY: createAcc('sess-NY', -1, 'All', null, 'NY'),
    Outside: createAcc('sess-Outside', -1, 'All', null, 'Outside'),
  };

  let totalTrades = 0;
  let timedTradesCount = 0;
  let untimedTradesCount = 0;
  const activeHourSet = new Set<number>();

  for (const [dateIso, day] of Object.entries(source)) {
    if (!day || !Array.isArray(day.trades) || day.trades.length === 0) continue;
    const wdIdx = getWeekdayIndexMonSun(dateIso);
    const wdLabel = WEEKDAY_LABELS[wdIdx];

    for (const trade of day.trades) {
      if (!trade) continue;
      totalTrades += 1;

      // Always include in weekday totals & session breakdown
      addTradeToAcc(weekdayTotalsAcc[wdIdx], trade, dateIso);

      const sess: TradingSession =
        trade.session === 'London' ||
        trade.session === 'NY' ||
        trade.session === 'Outside'
          ? trade.session
          : 'Outside';

      const sessCellKey = `${wdIdx}-${sess}`;
      let sessAcc = sessionAccMap.get(sessCellKey);
      if (!sessAcc) {
        sessAcc = createAcc(sessCellKey, wdIdx, wdLabel, null, sess);
        sessionAccMap.set(sessCellKey, sessAcc);
      }
      addTradeToAcc(sessAcc, trade, dateIso);
      addTradeToAcc(sessionTotalsAcc[sess], trade, dateIso);

      // Only include in hourly grid if valid entryTime
      const hour = parseEntryHour(trade.entryTime);
      if (hour === null) {
        untimedTradesCount += 1;
        continue;
      }

      timedTradesCount += 1;
      activeHourSet.add(hour);

      const hKey = `${wdIdx}-${hour}`;
      let cellAcc = hourlyAccMap.get(hKey);
      if (!cellAcc) {
        cellAcc = createAcc(hKey, wdIdx, wdLabel, hour);
        hourlyAccMap.set(hKey, cellAcc);
      }
      addTradeToAcc(cellAcc, trade, dateIso);

      let htAcc = hourTotalsAcc.get(hour);
      if (!htAcc) {
        htAcc = createAcc(`hr-${hour}`, -1, 'All', hour);
        hourTotalsAcc.set(hour, htAcc);
      }
      addTradeToAcc(htAcc, trade, dateIso);
    }
  }

  const activeHours = Array.from(activeHourSet).sort((a, b) => a - b);

  const hourlyGrid: Record<string, TimeDayCell> = {};
  for (const [key, acc] of hourlyAccMap.entries()) {
    hourlyGrid[key] = finalizeAcc(acc);
  }

  const hourTotals: Record<number, TimeDayCell> = {};
  for (const [hour, acc] of hourTotalsAcc.entries()) {
    hourTotals[hour] = finalizeAcc(acc);
  }

  const sessionGrid: Record<string, TimeDayCell> = {};
  for (const [key, acc] of sessionAccMap.entries()) {
    sessionGrid[key] = finalizeAcc(acc);
  }

  const sessionTotals: Record<TradingSession, TimeDayCell> = {
    London: finalizeAcc(sessionTotalsAcc.London),
    NY: finalizeAcc(sessionTotalsAcc.NY),
    Outside: finalizeAcc(sessionTotalsAcc.Outside),
  };

  const weekdayTotals = weekdayTotalsAcc.map(finalizeAcc);

  const { best: bestSlots, worst: worstSlots } = pickBestAndWorst(
    Object.values(hourlyGrid)
  );
  const { best: bestSessionSlots, worst: worstSessionSlots } = pickBestAndWorst(
    Object.values(sessionGrid)
  );

  return {
    totalTrades,
    timedTradesCount,
    untimedTradesCount,
    activeHours,
    hourlyGrid,
    weekdayTotals,
    hourTotals,
    sessionGrid,
    sessionTotals,
    bestSlots,
    worstSlots,
    bestSessionSlots,
    worstSessionSlots,
  };
}
