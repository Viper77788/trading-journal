import {
  BacktestAttempt,
  BacktestRecord,
  BacktestTrade,
  classifyTradeManagement,
  formatBacktestSessionLabel,
  getTradeManagementTags,
  isAttemptTrulyEmpty,
  isKnownBacktestSession,
  isNoManagementTag,
  isNoTradeAttempt,
} from '../types/backtest';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import {
  MistakeTag,
  TradeChartAttachment,
  TradeEntry,
  TradingSession,
} from '../types/trade';
import {
  calculateDayTotals,
  calculateTradeR,
  evaluateDayDiscipline,
  getEffectiveTradeMistakes,
  isMinorMistake,
} from './calculations';
import { shiftDateISO, getTodayDateISO } from './formatters';
import type { DayChartViewerItem } from '../components/ChartViewerModal';

function parseIsoDateLocal(dateIso: string): Date {
  const [y, m, d] = (dateIso || '').split('-').map((n) => Number(n));
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

// ============================================================================
// ONE SHARED R CALCULATION FUNCTION FOR ALL BACKTEST TRADES, ATTEMPTS & STATS
// ============================================================================
export function round2(val: number): number {
  const n = Math.round((Number(val) || 0) * 100) / 100;
  return Object.is(n, -0) || Math.abs(n) < 0.005 ? 0 : n;
}

// ONE SHARED CONSTANT & FUNCTION FOR BREAK-EVEN CLASSIFICATION (+/- 0.05R)
export const BACKTEST_BREAKEVEN_THRESHOLD_R = 0.05;

export type BacktestTradeOutcome = 'win' | 'loss' | 'breakeven';

export function classifyBacktestTradeOutcome(rVal: number): BacktestTradeOutcome {
  const r = round2(rVal);
  if (Math.abs(r) <= BACKTEST_BREAKEVEN_THRESHOLD_R) return 'breakeven';
  return r > 0 ? 'win' : 'loss';
}

export function formatBacktestWLB(
  wins: number,
  losses: number,
  breakeven: number
): string {
  return `${wins}W / ${losses}L / ${breakeven}BE`;
}

export function calculateBacktestTradeR(
  trade: Pick<BacktestTrade, 'rResult' | 'usdResult' | 'riskUsd'>
): number {
  if (typeof trade.rResult === 'number' && Number.isFinite(trade.rResult)) {
    return round2(trade.rResult);
  }
  const risk = Number(trade.riskUsd) || 0;
  if (risk > 0 && Number.isFinite(trade.usdResult)) {
    return round2(trade.usdResult / risk);
  }
  return 0;
}

export function calculateBacktestTradesTotalR(
  trades: Array<Pick<BacktestTrade, 'rResult' | 'usdResult' | 'riskUsd'>>
): number {
  let sum = 0;
  for (const t of trades || []) {
    sum += calculateBacktestTradeR(t);
  }
  return round2(sum);
}

export function formatBacktestSignedWholeDollar(val: number): string {
  const rounded = Math.round(Number(val) || 0);
  if (rounded > 0) return `+$${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  return '$0';
}

export function formatBacktestSignedR(val: number): string {
  const r = round2(val);
  if (r > 0) return `+${r.toFixed(2)}R`;
  if (r < 0) return `-${Math.abs(r).toFixed(2)}R`;
  return '0.00R';
}

export function formatBacktestResultPair(usd: number, rVal: number): string {
  return `${formatBacktestSignedWholeDollar(usd)} · ${formatBacktestSignedR(rVal)}`;
}

// ============================================================================
// ATTEMPT TOTALS
// ============================================================================
export interface AttemptTotals {
  tradesCount: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  totalR: number;
  totalUsd: number;
  mistakesCount: number;
  tradesWithMistakes: number;
  followedPlanCount: number;
  followedPlanPct: number;
  avgR: number;
  avgWinR: number;
  avgLossR: number;
}

export function calculateAttemptTotals(
  attempt: BacktestAttempt | undefined | null
): AttemptTotals {
  const trades = attempt?.trades || [];
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let totalUsd = 0;
  let mistakesCount = 0;
  let tradesWithMistakes = 0;
  let followedPlanCount = 0;
  let winRSum = 0;
  let lossRSum = 0;

  for (const t of trades) {
    const r = calculateBacktestTradeR(t);
    const usd = Number(t.usdResult) || 0;
    totalUsd += usd;
    const outcome = classifyBacktestTradeOutcome(r);
    if (outcome === 'win') {
      wins += 1;
      winRSum += r;
    } else if (outcome === 'loss') {
      losses += 1;
      lossRSum += Math.abs(r);
    } else {
      breakeven += 1;
    }

    const cleanTags = (t.tags || []).filter((m) => Boolean(m) && m !== 'None');
    if (cleanTags.length > 0) {
      tradesWithMistakes += 1;
      mistakesCount += cleanTags.length;
    }
    if (t.followedPlan) {
      followedPlanCount += 1;
    }
  }

  const tradesCount = trades.length;
  const totalR = calculateBacktestTradesTotalR(trades);
  const winRate =
    tradesCount > 0 ? Math.round((wins / tradesCount) * 1000) / 10 : 0;
  const followedPlanPct =
    tradesCount > 0
      ? Math.round((followedPlanCount / tradesCount) * 100)
      : 0;
  const avgR = tradesCount > 0 ? round2(totalR / tradesCount) : 0;
  const avgWinR = wins > 0 ? round2(winRSum / wins) : 0;
  const avgLossR = losses > 0 ? round2(lossRSum / losses) : 0;

  return {
    tradesCount,
    wins,
    losses,
    breakeven,
    winRate,
    totalR,
    totalUsd: round2(totalUsd),
    mistakesCount,
    tradesWithMistakes,
    followedPlanCount,
    followedPlanPct,
    avgR,
    avgWinR,
    avgLossR,
  };
}

// ============================================================================
// VIEWER ADAPTER: REUSE SHARED ChartViewerModal WITHOUT REBUILDING IT
// ============================================================================
export function convertBacktestTradeToViewerTradeEntry(
  btTrade: BacktestTrade,
  symbol: string,
  indexZeroBased: number
): TradeEntry {
  const dirLabel = btTrade.direction === 'long' ? 'LONG' : 'SHORT';
  const session: TradingSession =
    btTrade.session === 'London' || btTrade.session === 'NY'
      ? btTrade.session
      : 'Outside';
  const sessionNoteTag = btTrade.session === 'Asia' ? '[Asia] ' : '';
  const dirPart = `${dirLabel} • ${sessionNoteTag}`;
  const combinedNote = `${dirPart}${btTrade.note || ''}`.trim();
  const riskAmt =
    Number(btTrade.riskUsd) > 0
      ? Number(btTrade.riskUsd)
      : Math.abs(Number(btTrade.usdResult) || 0) /
          Math.max(0.01, Math.abs(calculateBacktestTradeR(btTrade))) || 250;

  // Ensure calculateTradeR(viewerEntry) equals calculateBacktestTradeR(btTrade)
  const rVal = calculateBacktestTradeR(btTrade);
  const effectiveOutcome =
    Number.isFinite(btTrade.usdResult) && riskAmt > 0
      ? btTrade.usdResult
      : round2(rVal * riskAmt);

  return {
    id: btTrade.id,
    tradeNumber: btTrade.n || indexZeroBased + 1,
    session,
    asset: symbol || 'XAUUSD',
    riskPercent: Number(btTrade.riskPct) || 1,
    riskAmount: round2(riskAmt),
    setupQuality: btTrade.followedPlan ? 5 : 2,
    disciplineScore: btTrade.followedPlan ? 5 : 2,
    outcome: effectiveOutcome,
    mistakes: (btTrade.tags || []).filter((m) => Boolean(m) && m !== 'None'),
    notes: combinedNote,
    charts: btTrade.charts || [],
    reviewNote: btTrade.reviewNote || '',
    createdAt: btTrade.createdAt || new Date().toISOString(),
  };
}

export function buildOrderedAttemptCharts(
  dateIso: string,
  symbol: string,
  attempt: BacktestAttempt | undefined | null
): DayChartViewerItem[] {
  if (!attempt) return [];
  const items: DayChartViewerItem[] = [];
  const slotOrder: Array<'entry' | 'result' | 'extra'> = [
    'entry',
    'result',
    'extra',
  ];

  (attempt.trades || []).forEach((btTrade, tradeIndex) => {
    const viewerTrade = convertBacktestTradeToViewerTradeEntry(
      btTrade,
      symbol,
      tradeIndex
    );
    const charts = btTrade.charts || [];
    for (const slot of slotOrder) {
      const found = charts.find((c) => c.slot === slot);
      if (found) {
        items.push({
          date: dateIso,
          trade: viewerTrade,
          tradeIndex,
          chart: found,
        });
      }
    }
  });

  return items;
}

// ============================================================================
// PHASE 2: DAYS LIBRARY SUMMARIES
// ============================================================================
export interface BacktestDaySummary {
  key: string;
  recordId?: string;
  date: string;
  weekday: string;
  symbol: string;
  updatedAt?: string;
  attemptsCount: number;
  totalTradesAllAttempts: number;
  hasTrades: boolean;
  isNoTradeDay: boolean;
  noTradeReason?: string;
  noTradeNote?: string;
  noTradeAttemptId?: string;
  bestAttemptR: number;
  bestAttemptNumber: number;
  latestAttemptR: number;
  latestAttemptNumber: number;
  hasJournalDay: boolean;
  attempts: Array<{
    attempt: BacktestAttempt;
    totals: AttemptTotals;
  }>;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function buildBacktestDaySummaries(
  backtestsMap: Record<string, BacktestRecord>,
  daysMap: Record<string, DayRecord>
): BacktestDaySummary[] {
  const summaries: BacktestDaySummary[] = [];

  for (const [key, record] of Object.entries(backtestsMap || {})) {
    const attempts = (record.data?.attempts || [])
      .slice()
      .sort((a, b) => a.number - b.number);
    if (attempts.length === 0) continue;

    const attemptStats = attempts.map((attempt) => ({
      attempt,
      totals: calculateAttemptTotals(attempt),
    }));

    const tradingEntries = attemptStats.filter(
      (item) => item.totals.tradesCount > 0
    );
    const noTradeEntries = attemptStats.filter((item) =>
      isNoTradeAttempt(item.attempt)
    );

    // An empty attempt that is simply opened (0 trades, noTrade !== true) must NOT count as a replayed day
    if (tradingEntries.length === 0 && noTradeEntries.length === 0) {
      continue;
    }

    const hasTrades = tradingEntries.length > 0;
    const isNoTradeDay = !hasTrades && noTradeEntries.length > 0;
    const primaryNoTrade = noTradeEntries[noTradeEntries.length - 1]?.attempt;

    const bestEntry = hasTrades
      ? tradingEntries.reduce((best, cur) =>
          cur.totals.totalR > best.totals.totalR ? cur : best
        )
      : attemptStats[attemptStats.length - 1];
    const latestEntry = hasTrades
      ? tradingEntries[tradingEntries.length - 1]
      : attemptStats[attemptStats.length - 1];

    const totalTradesAllAttempts = attemptStats.reduce(
      (sum, item) => sum + item.totals.tradesCount,
      0
    );

    const parsedDate = parseIsoDateLocal(record.date);
    const weekday = WEEKDAY_NAMES[parsedDate.getDay()] || '';
    const journalDay = daysMap[record.date];
    const hasJournalDay = Boolean(
      journalDay && (journalDay.trades?.length || 0) > 0
    );

    summaries.push({
      key,
      recordId: record.id,
      date: record.date,
      weekday,
      symbol: record.symbol,
      updatedAt: record.updated_at,
      attemptsCount: attempts.length,
      totalTradesAllAttempts,
      hasTrades,
      isNoTradeDay,
      noTradeReason: primaryNoTrade?.noTradeReason,
      noTradeNote: primaryNoTrade?.noTradeNote,
      noTradeAttemptId: primaryNoTrade?.id,
      bestAttemptR: hasTrades ? bestEntry.totals.totalR : 0,
      bestAttemptNumber: bestEntry.attempt.number,
      latestAttemptR: hasTrades ? latestEntry.totals.totalR : 0,
      latestAttemptNumber: latestEntry.attempt.number,
      hasJournalDay,
      attempts: attemptStats,
    });
  }

  return summaries.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return a.symbol.localeCompare(b.symbol);
  });
}

export interface BacktestDayCountsScope {
  startDate?: string;
  endDate?: string;
  pair?: string; // 'ALL' or symbol
}

export interface BacktestDayCountsResult {
  replayedTradingDaysCount: number;
  noTradeDaysCount: number;
}

/**
 * Shared day counter used by BOTH DAYS and STATS so replayed trading days
 * and no-trade days always match across all filters.
 */
export function countBacktestDaySummaries(
  summaries: BacktestDaySummary[]
): BacktestDayCountsResult {
  let replayedTradingDaysCount = 0;
  let noTradeDaysCount = 0;
  for (const item of summaries) {
    if (item.isNoTradeDay) {
      noTradeDaysCount += 1;
    } else {
      replayedTradingDaysCount += 1;
    }
  }
  return { replayedTradingDaysCount, noTradeDaysCount };
}

export function countBacktestDaysInScope(
  backtestsMap: Record<string, BacktestRecord>,
  scope: BacktestDayCountsScope = {}
): BacktestDayCountsResult {
  const { startDate = '', endDate = '', pair = 'ALL' } = scope;
  const all = buildBacktestDaySummaries(backtestsMap, {});
  const scoped = all.filter((item) => {
    if (startDate && item.date < startDate) return false;
    if (endDate && item.date > endDate) return false;
    if (pair && pair !== 'ALL' && item.symbol !== pair) return false;
    return true;
  });
  return countBacktestDaySummaries(scoped);
}

// ============================================================================
// PHASE 2: COMPARE VIEW MODELS (ATTEMPT VS ATTEMPT OR ATTEMPT VS REAL JOURNAL)
// ============================================================================
export interface ComparisonTradeRow {
  id: string;
  orderNumber: number;
  direction?: 'long' | 'short';
  pair: string;
  sessionLabel: string;
  setupOrSession: string;
  rResult: number;
  usdResult: number;
  followedPlan: boolean | null;
  tags: MistakeTag[];
  management: string[];
  whatIfR?: number;
  note: string;
  charts: TradeChartAttachment[];
  viewerTrade: TradeEntry;
  isJournal: boolean;
}

export interface ComparisonSideData {
  optionId: string; // 'journal' or attempt.id
  kind: 'attempt' | 'journal';
  title: string;
  subtitle: string;
  dayKnown: boolean;
  learnedSince: string;
  noTrade: boolean;
  noTradeReason?: string;
  noTradeNote?: string;
  isEmptyAttempt: boolean;
  attemptNumber?: number;
  tradesCount: number;
  managedTradesCount: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  totalR: number;
  totalUsd: number;
  mistakesCount: number;
  followedPlanPct: number | null;
  disciplineScore: number | null;
  rows: ComparisonTradeRow[];
  viewerItems: DayChartViewerItem[];
}

export function buildAttemptComparisonSide(
  dateIso: string,
  symbol: string,
  attempt: BacktestAttempt
): ComparisonSideData {
  const totals = calculateAttemptTotals(attempt);
  let managedTradesCount = 0;
  const rows: ComparisonTradeRow[] = (attempt.trades || []).map((t, idx) => {
    const mgmt = getTradeManagementTags(t);
    if (classifyTradeManagement(t) === 'managed') {
      managedTradesCount += 1;
    }
    return {
      id: t.id,
      orderNumber: t.n || idx + 1,
      direction: t.direction,
      pair: symbol,
      sessionLabel: formatBacktestSessionLabel(t.session),
      setupOrSession: t.setup || formatBacktestSessionLabel(t.session),
      rResult: calculateBacktestTradeR(t),
      usdResult: Number(t.usdResult) || 0,
      followedPlan: t.followedPlan,
      tags: (t.tags || []).filter((m) => Boolean(m) && m !== 'None'),
      management: mgmt,
      whatIfR:
        typeof t.whatIfR === 'number' && Number.isFinite(t.whatIfR)
          ? round2(t.whatIfR)
          : undefined,
      note: t.note || '',
      charts: t.charts || [],
      viewerTrade: convertBacktestTradeToViewerTradeEntry(t, symbol, idx),
      isJournal: false,
    };
  });

  const markedNoTrade = isNoTradeAttempt(attempt);

  return {
    optionId: attempt.id,
    kind: 'attempt',
    title: `Attempt ${attempt.number}: ${attempt.label}`,
    subtitle: `Done on ${attempt.doneOn || dateIso} • ${symbol}`,
    dayKnown: Boolean(attempt.dayKnown || attempt.number >= 2),
    learnedSince: attempt.learnedSince || '',
    noTrade: markedNoTrade,
    noTradeReason: markedNoTrade ? attempt.noTradeReason : undefined,
    noTradeNote: markedNoTrade ? attempt.noTradeNote : undefined,
    isEmptyAttempt: isAttemptTrulyEmpty(attempt),
    attemptNumber: attempt.number,
    tradesCount: totals.tradesCount,
    managedTradesCount,
    wins: totals.wins,
    losses: totals.losses,
    breakeven: totals.breakeven,
    winRate: totals.winRate,
    totalR: totals.totalR,
    totalUsd: totals.totalUsd,
    mistakesCount: totals.mistakesCount,
    followedPlanPct: totals.followedPlanPct,
    disciplineScore: null,
    rows,
    viewerItems: buildOrderedAttemptCharts(dateIso, symbol, attempt),
  };
}

export function buildJournalComparisonSide(
  day: DayRecord,
  settings: AccountSettings
): ComparisonSideData {
  const totals = calculateDayTotals(day);
  const evalResult = evaluateDayDiscipline(day, settings);
  const trades = day.trades || [];

  let mistakesCount = 0;
  let followedCount = 0;
  const rows: ComparisonTradeRow[] = [];
  const viewerItems: DayChartViewerItem[] = [];

  trades.forEach((trade, idx) => {
    const tags = getEffectiveTradeMistakes(trade, idx, day, settings);
    mistakesCount += tags.length;
    const followed = tags.length === 0;
    if (followed) followedCount += 1;

    rows.push({
      id: trade.id,
      orderNumber: trade.tradeNumber || idx + 1,
      pair: trade.asset || 'TRADE',
      sessionLabel: trade.session || '-',
      setupOrSession: trade.session || '-',
      rResult: calculateTradeR(trade),
      usdResult: Number(trade.outcome) || 0,
      followedPlan: followed,
      tags,
      management: [],
      note: trade.notes || '',
      charts: trade.charts || [],
      viewerTrade: trade,
      isJournal: true,
    });

    const slotOrder: Array<'entry' | 'result' | 'extra'> = [
      'entry',
      'result',
      'extra',
    ];
    for (const slot of slotOrder) {
      const found = (trade.charts || []).find((c) => c.slot === slot);
      if (found) {
        viewerItems.push({
          date: day.date,
          trade,
          tradeIndex: idx,
          chart: found,
          day,
        });
      }
    }
  });

  let wins = 0;
  let losses = 0;
  for (const t of trades) {
    if ((Number(t.outcome) || 0) > 0) wins += 1;
    else if ((Number(t.outcome) || 0) < 0) losses += 1;
  }
  const winRate =
    trades.length > 0 ? Math.round((wins / trades.length) * 1000) / 10 : 0;

  const followedPlanPct =
    trades.length > 0 ? Math.round((followedCount / trades.length) * 100) : 0;

  return {
    optionId: 'journal',
    kind: 'journal',
    title: 'My real journal',
    subtitle: `Live journal (${day.date}) • Read-only`,
    dayKnown: false,
    learnedSince: '',
    noTrade: false,
    isEmptyAttempt: false,
    tradesCount: trades.length,
    managedTradesCount: 0,
    wins,
    losses,
    breakeven: Math.max(0, trades.length - wins - losses),
    winRate,
    totalR: totals.totalR,
    totalUsd: totals.totalPnl,
    mistakesCount,
    followedPlanPct,
    disciplineScore: evalResult.score,
    rows,
    viewerItems,
  };
}

export function buildWhatChangedSummary(
  sideA: ComparisonSideData,
  sideB: ComparisonSideData
): string {
  const diffR = round2(sideB.totalR - sideA.totalR);
  const diffMistakes = sideB.mistakesCount - sideA.mistakesCount;
  const labelB =
    sideB.kind === 'journal'
      ? 'My real journal'
      : `Attempt ${sideB.attemptNumber || ''}`.trim();

  let rPhrase: string;
  if (Math.abs(diffR) < 0.01) {
    rPhrase = `${labelB} finished at the same R (${formatBacktestSignedR(sideB.totalR)})`;
  } else if (diffR > 0) {
    rPhrase = `${labelB} is +${diffR.toFixed(2)}R better`;
  } else {
    rPhrase = `${labelB} is ${diffR.toFixed(2)}R lower`;
  }

  let mPhrase = '';
  if (diffMistakes < 0) {
    const absM = Math.abs(diffMistakes);
    mPhrase = `, with ${absM} fewer ${absM === 1 ? 'mistake' : 'mistakes'}`;
  } else if (diffMistakes > 0) {
    mPhrase = `, with ${diffMistakes} more ${diffMistakes === 1 ? 'mistake' : 'mistakes'}`;
  } else {
    mPhrase = ', with the same mistake count';
  }

  const honestyNote = sideB.dayKnown
    ? ` Note: ${labelB.toLowerCase()} had the day already known.`
    : sideA.dayKnown
      ? ` Note: ${sideA.kind === 'attempt' ? `attempt ${sideA.attemptNumber}` : 'side A'} had the day already known.`
      : '';

  // Special sentence when comparing a No-Trade attempt against a real journal day with trades
  const noTradeSide = sideA.noTrade ? sideA : sideB.noTrade ? sideB : null;
  const journalSide =
    sideA.kind === 'journal'
      ? sideA
      : sideB.kind === 'journal'
        ? sideB
        : null;

  let skipJournalSentence = '';
  if (noTradeSide && journalSide && journalSide.tradesCount > 0) {
    const skipDeltaR = round2(0 - journalSide.totalR);
    skipJournalSentence = ` Skipping this day would have changed your result by ${formatBacktestSignedR(skipDeltaR)}.`;
  }

  return `${rPhrase}${mPhrase}.${skipJournalSentence}${honestyNote}`;
}

// ============================================================================
// PHASE 3: BACKTEST STATS ENGINE (PRACTICE DATA ONLY — NEVER TOUCHES REAL DATA)
// ============================================================================
export type BacktestDateRangePreset = 'all' | '30d' | '90d' | 'custom';

export interface BacktestStatsFilters {
  rangePreset: BacktestDateRangePreset;
  customStart?: string;
  customEnd?: string;
  pair: string; // 'ALL' or symbol
  includeDayKnown: boolean; // default FALSE
}

export interface BacktestGroupStat {
  name: string;
  totalR: number;
  tradesCount: number;
  wins: number;
  winRate: number;
  avgR: number;
  isReliable: boolean; // >= 30 trades
}

export interface BacktestMistakeStat {
  tag: MistakeTag;
  count: number;
  totalR: number;
  isMinor: boolean;
  isReliable: boolean;
}

export interface BacktestEquityPoint {
  tradeIdx: number;
  label: string;
  date: string;
  cumulativeR: number;
  tradeR: number;
}

export interface BacktestStatsTradeRef {
  date: string;
  symbol: string;
  attempt: BacktestAttempt;
  trade: BacktestTrade;
  r: number;
}

export interface BacktestManagementGroupStats {
  key: 'managed' | 'unmanaged' | 'unrecorded';
  label: string;
  tradesCount: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  avgR: number;
  totalR: number;
  avgWinR: number;
  avgLossR: number;
  worstLossR: number;
  isReliable: boolean; // >= 30 trades
  trades: BacktestStatsTradeRef[];
}

export interface BacktestManagementTagBar {
  tag: string;
  tradesCount: number;
  avgR: number;
  totalR: number;
  winRate: number;
  isReliable: boolean;
  trades: BacktestStatsTradeRef[];
}

export interface BacktestWhatIfSummary {
  managedCount: number;
  managedSavedR: number; // sum(actualR - whatIfR)
  unmanagedCount: number;
  unmanagedCostR: number; // sum(whatIfR - actualR)
}

export interface BacktestRiskManagementStats {
  managed: BacktestManagementGroupStats;
  unmanaged: BacktestManagementGroupStats;
  unrecorded: BacktestManagementGroupStats;
  byTag: BacktestManagementTagBar[];
  whatIf: BacktestWhatIfSummary;
  conclusionSentence: string | null; // ONLY when BOTH managed >= 30 AND unmanaged >= 30
}

function buildManagementGroupStats(
  key: 'managed' | 'unmanaged' | 'unrecorded',
  label: string,
  refs: BacktestStatsTradeRef[]
): BacktestManagementGroupStats {
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let winRSum = 0;
  let lossRSum = 0;
  let worstLossR = 0;
  let totalR = 0;

  for (const ref of refs) {
    const r = ref.r;
    totalR = round2(totalR + r);
    const outcome = classifyBacktestTradeOutcome(r);
    if (outcome === 'win') {
      wins += 1;
      winRSum += r;
    } else if (outcome === 'loss') {
      losses += 1;
      lossRSum += Math.abs(r);
      if (r < worstLossR) worstLossR = r;
    } else {
      breakeven += 1;
    }
  }

  const tradesCount = refs.length;
  return {
    key,
    label,
    tradesCount,
    wins,
    losses,
    breakeven,
    winRate:
      tradesCount > 0 ? Math.round((wins / tradesCount) * 1000) / 10 : 0,
    avgR: tradesCount > 0 ? round2(totalR / tradesCount) : 0,
    totalR: round2(totalR),
    avgWinR: wins > 0 ? round2(winRSum / wins) : 0,
    avgLossR: losses > 0 ? round2(lossRSum / losses) : 0,
    worstLossR: round2(worstLossR),
    isReliable: tradesCount >= 30,
    trades: refs,
  };
}

export function computeBacktestRiskManagementStats(
  backtestsMap: Record<string, BacktestRecord>,
  filters: BacktestStatsFilters,
  applyFilters = true
): BacktestRiskManagementStats {
  const effectiveFilters: BacktestStatsFilters = applyFilters
    ? filters
    : {
        rangePreset: 'all',
        pair: 'ALL',
        includeDayKnown: true,
      };

  const todayIso = getTodayDateISO();
  let startBound = '';
  let endBound = '';
  if (effectiveFilters.rangePreset === '30d') {
    startBound = shiftDateISO(todayIso, -29);
    endBound = todayIso;
  } else if (effectiveFilters.rangePreset === '90d') {
    startBound = shiftDateISO(todayIso, -89);
    endBound = todayIso;
  } else if (effectiveFilters.rangePreset === 'custom') {
    startBound = effectiveFilters.customStart || '';
    endBound = effectiveFilters.customEnd || '';
  }

  const managedRefs: BacktestStatsTradeRef[] = [];
  const unmanagedRefs: BacktestStatsTradeRef[] = [];
  const unrecordedRefs: BacktestStatsTradeRef[] = [];
  const tagMap = new Map<string, BacktestStatsTradeRef[]>();

  let managedWhatIfCount = 0;
  let managedSavedR = 0;
  let unmanagedWhatIfCount = 0;
  let unmanagedCostR = 0;

  const sortedRecords = Object.values(backtestsMap || {}).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return a.symbol.localeCompare(b.symbol);
  });

  for (const record of sortedRecords) {
    if (startBound && record.date < startBound) continue;
    if (endBound && record.date > endBound) continue;
    if (effectiveFilters.pair !== 'ALL' && record.symbol !== effectiveFilters.pair)
      continue;

    const attempts = (record.data?.attempts || [])
      .slice()
      .sort((a, b) => a.number - b.number);

    for (const attempt of attempts) {
      const isKnown = Boolean(attempt.dayKnown || attempt.number >= 2);
      if (isKnown && !effectiveFilters.includeDayKnown) continue;

      for (const trade of attempt.trades || []) {
        const r = calculateBacktestTradeR(trade);
        const ref: BacktestStatsTradeRef = {
          date: record.date,
          symbol: record.symbol,
          attempt,
          trade,
          r,
        };
        const category = classifyTradeManagement(trade);
        const hasWhatIf =
          typeof trade.whatIfR === 'number' && Number.isFinite(trade.whatIfR);

        if (category === 'managed') {
          managedRefs.push(ref);
          if (hasWhatIf) {
            managedWhatIfCount += 1;
            managedSavedR = round2(managedSavedR + (r - trade.whatIfR!));
          }
        } else if (category === 'unmanaged') {
          unmanagedRefs.push(ref);
          if (hasWhatIf) {
            unmanagedWhatIfCount += 1;
            unmanagedCostR = round2(unmanagedCostR + (trade.whatIfR! - r));
          }
        } else {
          unrecordedRefs.push(ref);
          if (hasWhatIf) {
            unmanagedWhatIfCount += 1;
            unmanagedCostR = round2(unmanagedCostR + (trade.whatIfR! - r));
          }
        }

        const tags = getTradeManagementTags(trade);
        for (const tag of tags) {
          const list = tagMap.get(tag) || [];
          list.push(ref);
          tagMap.set(tag, list);
        }
      }
    }
  }

  const managed = buildManagementGroupStats('managed', 'Managed', managedRefs);
  const unmanaged = buildManagementGroupStats(
    'unmanaged',
    'Not managed',
    unmanagedRefs
  );
  const unrecorded = buildManagementGroupStats(
    'unrecorded',
    'No management recorded',
    unrecordedRefs
  );

  const byTag: BacktestManagementTagBar[] = Array.from(tagMap.entries())
    .map(([tag, refs]) => {
      let totalR = 0;
      let wins = 0;
      for (const ref of refs) {
        totalR = round2(totalR + ref.r);
        if (classifyBacktestTradeOutcome(ref.r) === 'win') wins += 1;
      }
      const count = refs.length;
      return {
        tag,
        tradesCount: count,
        avgR: count > 0 ? round2(totalR / count) : 0,
        totalR: round2(totalR),
        winRate: count > 0 ? Math.round((wins / count) * 1000) / 10 : 0,
        isReliable: count >= 30,
        trades: refs,
      };
    })
    .sort((a, b) => {
      if (isNoManagementTag(a.tag) && !isNoManagementTag(b.tag)) return 1;
      if (!isNoManagementTag(a.tag) && isNoManagementTag(b.tag)) return -1;
      if (b.avgR !== a.avgR) return b.avgR - a.avgR;
      return b.tradesCount - a.tradesCount;
    });

  let conclusionSentence: string | null = null;
  if (managed.tradesCount >= 30 && unmanaged.tradesCount >= 30) {
    const diffAvg = round2(managed.avgR - unmanaged.avgR);
    conclusionSentence = `Across ${managed.tradesCount} managed trades and ${unmanaged.tradesCount} unmanaged trades, managed trades averaged ${formatBacktestSignedR(managed.avgR)} vs ${formatBacktestSignedR(unmanaged.avgR)} (${formatBacktestSignedR(diffAvg)}/trade difference).`;
  }

  return {
    managed,
    unmanaged,
    unrecorded,
    byTag,
    whatIf: {
      managedCount: managedWhatIfCount,
      managedSavedR: round2(managedSavedR),
      unmanagedCount: unmanagedWhatIfCount,
      unmanagedCostR: round2(unmanagedCostR),
    },
    conclusionSentence,
  };
}

export interface BacktestStatsResult {
  tradesCount: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  avgR: number;
  expectancyR: number;
  totalR: number;
  totalUsd: number;
  maxDrawdownR: number;
  profitFactor: number | null; // null if no losses (or 0 trades)
  avgWinR: number;
  avgLossR: number;
  bestDay: { date: string; symbol: string; totalR: number } | null;
  worstDay: { date: string; symbol: string; totalR: number } | null;
  equityCurve: BacktestEquityPoint[];
  byFollowedPlan: BacktestGroupStat[];
  bySetup: BacktestGroupStat[];
  bySession: BacktestGroupStat[];
  byWeekday: BacktestGroupStat[];
  byMistake: BacktestMistakeStat[];
  availablePairs: string[];
  excludedDayKnownAttempts: number;
  noTradeDaysCount: number;
  replayedTradingDaysCount: number;
  conclusionSentence: string | null; // ONLY shown when >= 30 trades
}

export function computeBacktestStats(
  backtestsMap: Record<string, BacktestRecord>,
  filters: BacktestStatsFilters
): BacktestStatsResult {
  const todayIso = getTodayDateISO();
  let startBound = '';
  let endBound = '';

  if (filters.rangePreset === '30d') {
    startBound = shiftDateISO(todayIso, -29);
    endBound = todayIso;
  } else if (filters.rangePreset === '90d') {
    startBound = shiftDateISO(todayIso, -89);
    endBound = todayIso;
  } else if (filters.rangePreset === 'custom') {
    startBound = filters.customStart || '';
    endBound = filters.customEnd || '';
  }

  const pairSet = new Set<string>();
  let excludedDayKnownAttempts = 0;

  interface FlattenedTrade {
    date: string;
    symbol: string;
    attemptNumber: number;
    trade: BacktestTrade;
    r: number;
    weekday: string;
  }

  const flatTrades: FlattenedTrade[] = [];
  const dayBucketMap = new Map<
    string,
    { date: string; symbol: string; totalR: number }
  >();

  const sortedRecords = Object.values(backtestsMap || {}).sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.symbol.localeCompare(b.symbol);
  });

  for (const record of sortedRecords) {
    pairSet.add(record.symbol);

    if (startBound && record.date < startBound) continue;
    if (endBound && record.date > endBound) continue;
    if (filters.pair !== 'ALL' && record.symbol !== filters.pair) continue;

    const attempts = (record.data?.attempts || [])
      .slice()
      .sort((a, b) => a.number - b.number);

    const parsedDate = parseIsoDateLocal(record.date);
    const weekday = WEEKDAY_NAMES[parsedDate.getDay()] || 'Mon';

    for (const attempt of attempts) {
      const isKnown = Boolean(attempt.dayKnown || attempt.number >= 2);
      if (isKnown && !filters.includeDayKnown) {
        excludedDayKnownAttempts += 1;
        continue;
      }

      const trades = attempt.trades || [];
      if (trades.length === 0) {
        continue;
      }

      const dayKey = `${record.date}::${record.symbol}::att${attempt.number}`;
      const attemptR = calculateBacktestTradesTotalR(trades);
      dayBucketMap.set(dayKey, {
        date: record.date,
        symbol: record.symbol,
        totalR: attemptR,
      });

      for (const trade of trades) {
        flatTrades.push({
          date: record.date,
          symbol: record.symbol,
          attemptNumber: attempt.number,
          trade,
          r: calculateBacktestTradeR(trade),
          weekday,
        });
      }
    }
  }

  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let totalUsd = 0;
  let cumulativeR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;

  const equityCurve: BacktestEquityPoint[] = [];
  const planAgg = new Map<string, { totalR: number; count: number; wins: number }>([
    ['Followed plan', { totalR: 0, count: 0, wins: 0 }],
    ['Did not follow plan', { totalR: 0, count: 0, wins: 0 }],
  ]);
  const setupAgg = new Map<string, { totalR: number; count: number; wins: number }>();
  const sessionAgg = new Map<string, { totalR: number; count: number; wins: number }>();
  const weekdayAgg = new Map<string, { totalR: number; count: number; wins: number }>();
  const mistakeAgg = new Map<MistakeTag, { count: number; totalR: number }>();

  flatTrades.forEach((ft, idx) => {
    const r = ft.r;
    totalUsd += Number(ft.trade.usdResult) || 0;

    const outcome = classifyBacktestTradeOutcome(r);
    if (outcome === 'win') {
      wins += 1;
      grossWinR += r;
    } else if (outcome === 'loss') {
      losses += 1;
      grossLossR += Math.abs(r);
    } else {
      breakeven += 1;
    }

    cumulativeR = round2(cumulativeR + r);
    if (cumulativeR > peakR) {
      peakR = cumulativeR;
    }
    const dd = round2(peakR - cumulativeR);
    if (dd > maxDrawdownR) {
      maxDrawdownR = dd;
    }

    equityCurve.push({
      tradeIdx: idx + 1,
      label: `#${idx + 1} (${ft.date.slice(5)})`,
      date: ft.date,
      cumulativeR,
      tradeR: r,
    });

    const planKey = ft.trade.followedPlan
      ? 'Followed plan'
      : 'Did not follow plan';
    const pCur = planAgg.get(planKey)!;
    pCur.totalR = round2(pCur.totalR + r);
    pCur.count += 1;
    if (outcome === 'win') pCur.wins += 1;

    const setupKey = (ft.trade.setup || '').trim() || 'Unspecified';
    const sCur = setupAgg.get(setupKey) || { totalR: 0, count: 0, wins: 0 };
    sCur.totalR = round2(sCur.totalR + r);
    sCur.count += 1;
    if (outcome === 'win') sCur.wins += 1;
    setupAgg.set(setupKey, sCur);

    const sessionKey = isKnownBacktestSession(ft.trade.session)
      ? ft.trade.session
      : 'Unknown';
    const sessCur = sessionAgg.get(sessionKey) || { totalR: 0, count: 0, wins: 0 };
    sessCur.totalR = round2(sessCur.totalR + r);
    sessCur.count += 1;
    if (outcome === 'win') sessCur.wins += 1;
    sessionAgg.set(sessionKey, sessCur);

    const wdCur = weekdayAgg.get(ft.weekday) || { totalR: 0, count: 0, wins: 0 };
    wdCur.totalR = round2(wdCur.totalR + r);
    wdCur.count += 1;
    if (outcome === 'win') wdCur.wins += 1;
    weekdayAgg.set(ft.weekday, wdCur);

    const cleanTags = (ft.trade.tags || []).filter((m) => Boolean(m) && m !== 'None');
    for (const tag of cleanTags) {
      const mCur = mistakeAgg.get(tag) || { count: 0, totalR: 0 };
      mCur.count += 1;
      mCur.totalR = round2(mCur.totalR + r);
      mistakeAgg.set(tag, mCur);
    }
  });

  const tradesCount = flatTrades.length;
  const totalR = calculateBacktestTradesTotalR(flatTrades.map((f) => f.trade));
  const winRate =
    tradesCount > 0 ? Math.round((wins / tradesCount) * 1000) / 10 : 0;
  const avgR = tradesCount > 0 ? round2(totalR / tradesCount) : 0;
  const avgWinR = wins > 0 ? round2(grossWinR / wins) : 0;
  const avgLossR = losses > 0 ? round2(grossLossR / losses) : 0;
  const winProb = tradesCount > 0 ? wins / tradesCount : 0;
  const lossProb = tradesCount > 0 ? losses / tradesCount : 0;
  const expectancyR =
    tradesCount > 0 ? round2(winProb * avgWinR - lossProb * avgLossR) : 0;
  const profitFactor =
    grossLossR > 0
      ? round2(grossWinR / grossLossR)
      : grossWinR > 0
        ? 99.99
        : null;

  const dayList = Array.from(dayBucketMap.values());
  const bestDay =
    dayList.length > 0
      ? dayList.reduce((best, cur) => (cur.totalR > best.totalR ? cur : best))
      : null;
  const worstDay =
    dayList.length > 0
      ? dayList.reduce((worst, cur) => (cur.totalR < worst.totalR ? cur : worst))
      : null;

  const mapToGroupArray = (
    map: Map<string, { totalR: number; count: number; wins: number }>,
    customOrder?: string[]
  ): BacktestGroupStat[] => {
    const arr: BacktestGroupStat[] = Array.from(map.entries()).map(
      ([name, val]) => ({
        name,
        totalR: round2(val.totalR),
        tradesCount: val.count,
        wins: val.wins,
        winRate: val.count > 0 ? Math.round((val.wins / val.count) * 1000) / 10 : 0,
        avgR: val.count > 0 ? round2(val.totalR / val.count) : 0,
        isReliable: val.count >= 30,
      })
    );
    if (customOrder) {
      return arr.sort((a, b) => {
        const ia = customOrder.indexOf(a.name);
        const ib = customOrder.indexOf(b.name);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
    }
    return arr.sort((a, b) => b.totalR - a.totalR);
  };

  const byFollowedPlan = mapToGroupArray(planAgg, [
    'Followed plan',
    'Did not follow plan',
  ]);
  const bySetup = mapToGroupArray(setupAgg);
  const bySession = mapToGroupArray(sessionAgg, [
    'London',
    'NY',
    'Asia',
    'Unknown',
  ]);
  const byWeekday = mapToGroupArray(weekdayAgg, [
    'Mon',
    'Tue',
    'Wed',
    'Thu',
    'Fri',
    'Sat',
    'Sun',
  ]);

  const byMistake: BacktestMistakeStat[] = Array.from(mistakeAgg.entries())
    .map(([tag, val]) => ({
      tag,
      count: val.count,
      totalR: round2(val.totalR),
      isMinor: isMinorMistake(tag),
      isReliable: val.count >= 30,
    }))
    .sort((a, b) => b.count - a.count);

  // Only show conclusion sentence when >= 30 trades
  let conclusionSentence: string | null = null;
  if (tradesCount >= 30) {
    const followed = byFollowedPlan.find((g) => g.name === 'Followed plan');
    const offPlan = byFollowedPlan.find(
      (g) => g.name === 'Did not follow plan'
    );
    if (followed && offPlan && followed.tradesCount > 0 && offPlan.tradesCount > 0) {
      conclusionSentence = `Across ${tradesCount} practice trades (${expectancyR >= 0 ? '+' : ''}${expectancyR.toFixed(2)}R expectancy), following your plan averaged ${formatBacktestSignedR(followed.avgR)}/trade vs ${formatBacktestSignedR(offPlan.avgR)}/trade off-plan.`;
    } else {
      conclusionSentence = `Across ${tradesCount} practice trades, your average expectancy is ${expectancyR >= 0 ? '+' : ''}${expectancyR.toFixed(2)}R with a ${winRate.toFixed(1)}% win rate.`;
    }
  }

  // Shared day counter used by both DAYS and STATS (respects date range and pair filter)
  const { replayedTradingDaysCount, noTradeDaysCount } =
    countBacktestDaysInScope(backtestsMap, {
      startDate: startBound,
      endDate: endBound,
      pair: filters.pair,
    });

  return {
    tradesCount,
    wins,
    losses,
    breakeven,
    winRate,
    avgR,
    expectancyR,
    totalR,
    totalUsd: round2(totalUsd),
    maxDrawdownR,
    profitFactor,
    avgWinR,
    avgLossR,
    bestDay,
    worstDay,
    equityCurve,
    byFollowedPlan,
    bySetup,
    bySession,
    byWeekday,
    byMistake,
    availablePairs: Array.from(pairSet).sort(),
    excludedDayKnownAttempts,
    noTradeDaysCount,
    replayedTradingDaysCount,
    conclusionSentence,
  };
}

export function computeBacktestFutureStats(
  backtestsMap: Record<string, BacktestRecord>
): {
  tradesCount: number;
  winRate: number;
  avgWinR: number;
  avgR: number;
} {
  const stats = computeBacktestStats(backtestsMap, {
    rangePreset: 'all',
    pair: 'ALL',
    includeDayKnown: false,
  });
  return {
    tradesCount: stats.tradesCount,
    winRate: stats.winRate,
    avgWinR: stats.avgWinR > 0 ? stats.avgWinR : 2.0,
    avgR: stats.avgR,
  };
}
