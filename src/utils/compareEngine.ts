import {
  BacktestAttempt,
  BacktestRecord,
  classifyTradeManagement,
  formatBacktestSessionLabel,
  formatManagementTagDisplayLabel,
  getTradeManagementTags,
  isNoManagementTag,
  isNoTradeAttempt,
  makeBacktestKey,
} from '../types/backtest';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import { MistakeTag, TradeChartAttachment, TradeEntry } from '../types/trade';
import {
  ResolvedAccount,
  formatAccountDollarsCompact,
  formatAccountSizeShort,
  getAccountForBacktest,
  getAccountForDay,
} from './accountProfiles';
import {
  calculateDayTotals,
  calculateTradeR,
  evaluateDayDiscipline,
  getEffectiveTradeMistakes,
  isMajorMistake,
} from './calculations';
import {
  buildOrderedAttemptCharts,
  calculateAttemptTotals,
  calculateBacktestTradeR,
  classifyBacktestTradeOutcome,
  convertBacktestTradeToViewerTradeEntry,
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
  formatBacktestWLB,
  round2,
} from './backtestCalculations';
import type { DayChartViewerItem } from '../components/ChartViewerModal';

export type CompareDisplayMode = 'r' | 'dollars' | 'scaled';
export type ComparePeriodMode = 'day' | 'week' | 'month';
export type CompareSideKind = 'attempt' | 'real';
export type CompareTone = 'good' | 'bad' | 'equal' | 'neutral';
export type CompareDensity = 'comfortable' | 'compact';

const DENSITY_STORAGE_KEY = 'apexflow.compare.density';

/**
 * Resolves effective density: user's explicit choice wins; otherwise AUTO uses
 * Comfortable for <= 3 pairs and Compact for 4+ pairs.
 */
export function resolveCompareDensity(
  userChoice: CompareDensity | null,
  pairsCount: number
): CompareDensity {
  if (userChoice === 'comfortable' || userChoice === 'compact') {
    return userChoice;
  }
  return pairsCount > 3 ? 'compact' : 'comfortable';
}

export function readStoredCompareDensity(): CompareDensity | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    return raw === 'comfortable' || raw === 'compact' ? raw : null;
  } catch {
    return null;
  }
}

export function writeStoredCompareDensity(density: CompareDensity): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(DENSITY_STORAGE_KEY, density);
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

export function computePairUsdDiffForMode(
  pair: CompareTradePair,
  displayMode: CompareDisplayMode,
  scaling: CompareScalingInfo
): string | null {
  if (displayMode === 'r' || !pair.tradeA || !pair.tradeB) return null;
  let usdA = pair.tradeA.usdResult;
  let usdB = pair.tradeB.usdResult;
  if (displayMode === 'scaled' && scaling.canScale) {
    if (scaling.scaledSide === 'A') {
      usdA = Math.round(usdA * scaling.multiplier);
    } else if (scaling.scaledSide === 'B') {
      usdB = Math.round(usdB * scaling.multiplier);
    }
  }
  const diff = Math.round(usdB - usdA);
  if (diff === 0) return '$0';
  return formatBacktestSignedWholeDollar(diff);
}

/**
 * Formats a pair navigator chip with arrow + words (never color alone).
 */
export function formatPairNavigatorChipText(
  pair: CompareTradePair,
  displayMode: CompareDisplayMode,
  scaling: CompareScalingInfo
): string {
  const isPaired = Boolean(pair.tradeA && pair.tradeB);
  if (!isPaired || pair.rDiffBMinusA === null) {
    return `#${pair.index} Unpaired`;
  }
  const usdDiff = computePairUsdDiffForMode(pair, displayMode, scaling);
  const base =
    Math.abs(pair.rDiffBMinusA) < 0.01
      ? `= Same`
      : pair.rDiffBMinusA > 0
        ? `↑ ${Math.abs(pair.rDiffBMinusA).toFixed(2)}R better`
        : `↓ ${Math.abs(pair.rDiffBMinusA).toFixed(2)}R worse`;
  return usdDiff ? `#${pair.index} ${base} · ${usdDiff}` : `#${pair.index} ${base}`;
}

export interface CompareTradeCardModel {
  id: string;
  orderNumber: number;
  direction?: 'long' | 'short';
  symbol: string;
  sessionLabel: string;
  rResult: number;
  usdResult: number;
  plannedRiskUsd: number;
  outcome: 'win' | 'loss' | 'breakeven';
  followedPlan: boolean | null;
  tags: MistakeTag[];
  hasMajorMistake: boolean;
  management: string[];
  whatIfR?: number;
  note: string;
  entryChart: TradeChartAttachment | null;
  resultChart: TradeChartAttachment | null;
  extraCharts: TradeChartAttachment[];
  allCharts: TradeChartAttachment[];
  viewerTrade: TradeEntry;
  isReal: boolean;
}

export interface CompareSideModel {
  optionId: string;
  kind: CompareSideKind;
  shortRole: string; // 'Practice' | 'Live'
  title: string; // e.g. 'Attempt 1' (never 'Attempt 1: Attempt 1') or 'Live Journal'
  subtitle: string;
  accountChipText: string; // e.g. 'Practice · $10,000 · 1R = $100'
  account: ResolvedAccount;
  date: string;
  symbol: string;
  marketDate?: string; // Market day replayed (practice attempt)
  doneOn?: string; // Calendar day when replay was logged
  dayKnown: boolean;
  learnedSince: string;
  noTrade: boolean;
  noTradeReason?: string;
  noTradeNote?: string;
  attemptNumber?: number;
  isEmptyAttempt: boolean;

  tradesCount: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  totalR: number;
  avgR: number;
  bestTradeR: number | null;
  worstTradeR: number | null;
  totalUsd: number;
  avgPlannedRiskUsd: number | null;
  mistakeTagsCount: number;
  tradesWithMajorMistakes: number;
  majorMistakeTagsCount: number;
  majorTagNames: string[];
  followedPlanPct: number | null;
  managedTradesCount: number;
  recordedManagementCount: number;
  managedPct: number | null;
  managementTagNames: string[];
  disciplineScore: number | null;
  sessionsTraded: string[];
  rows: CompareTradeCardModel[];
  viewerItems: DayChartViewerItem[];
}

export interface CompareStatRow {
  key: string;
  label: string;
  tooltip: string;
  valueA: string;
  valueB: string;
  barPctA: number | null; // 0..100 for butterfly bar, null if non-numeric
  barPctB: number | null;
  difference: number | null;
  diffArrow: '↑' | '↓' | '=' | '·';
  diffShort: string; // e.g. '+1.49R', 'Equal', 'Different'
  diffChipText: string; // single unified chip text (arrow + value + words)
  higherIsBetter: boolean | null;
  tone: CompareTone; // B relative to A (good/bad ONLY on quality rows; neutral/equal on count/context rows)
  plainLabel: string; // e.g. 'Live is 1.49R worse'
  note?: string; // optional explainer note (e.g. R-vs-$ explainer on Total $)
  aboveCapA?: boolean; // red "above cap" chip on Avg planned risk $
  aboveCapB?: boolean;
}

export interface CompareVerdictTile {
  key: 'r-gap' | 'trade-gap' | 'mistakes';
  label: string;
  value: string;
  detail: string;
  tone: CompareTone;
  tooltip: string;
}

export interface CompareScalingInfo {
  canScale: boolean;
  multiplier: number;
  formulaText: string; // e.g. '×2.5 = $250 / $100'
  scaledSide: 'A' | 'B' | null;
  targetOneR: number;
  sourceOneR: number;
}

export interface CompareTradePair {
  index: number; // 1-based (#1 vs #1)
  tradeA: CompareTradeCardModel | null;
  tradeB: CompareTradeCardModel | null;
  rDiffBMinusA: number | null;
  rDiffLabel: string;
  tone: CompareTone;
  hasAnyEntryChart: boolean;
  hasBothEntryCharts: boolean;
}

export interface CompareModel {
  sideA: CompareSideModel;
  sideB: CompareSideModel;
  mode: CompareDisplayMode;
  modeDescription: string;
  scaling: CompareScalingInfo;
  verdictSentence: string;
  perTradeLine: string | null;
  verdictTiles: CompareVerdictTile[];
  rows: CompareStatRow[];
  pairs: CompareTradePair[];
  whyGapBullets: string[];
  whyGapFootnote: string | null;
  rVsUsdExplainer: string | null;
}

export function buildLiveRvsUsdExplainer(
  side: CompareSideModel
): string | null {
  if (side.kind !== 'real' || side.tradesCount === 0) return null;
  const oneR = side.account.oneR;
  if (!Number.isFinite(oneR) || oneR <= 0) return null;

  const expectedUsd = Math.round(side.totalR * oneR);
  const actualUsd = Math.round(side.totalUsd);
  if (Math.abs(expectedUsd - actualUsd) < 1) return null;

  const risks = side.rows.map((r) =>
    formatAccountDollarsCompact(r.plannedRiskUsd)
  );
  let riskPhrase = '';
  if (risks.length === 1) {
    riskPhrase = `your trade risked ${risks[0]}`;
  } else if (risks.length === 2) {
    riskPhrase = `your trades risked ${risks[0]} and ${risks[1]}`;
  } else if (risks.length > 2) {
    riskPhrase = `your trades risked ${risks.slice(0, -1).join(', ')} and ${risks[risks.length - 1]}`;
  } else {
    riskPhrase = 'planned risk per trade differed from your 1R cap';
  }

  return `Live ${formatBacktestSignedR(side.totalR)} × ${formatAccountDollarsCompact(oneR)} = ${formatBacktestSignedWholeDollar(expectedUsd)}, but actual is ${formatBacktestSignedWholeDollar(actualUsd)} because ${riskPhrase}.`;
}

export function formatCleanAttemptTitle(attempt: BacktestAttempt): string {
  const defaultLabel = `Attempt ${attempt.number}`;
  const trimmed = (attempt.label || '').trim();
  if (
    !trimmed ||
    trimmed.toLowerCase() === defaultLabel.toLowerCase()
  ) {
    return defaultLabel;
  }
  return `${defaultLabel} · ${trimmed}`;
}

export function formatCompareAccountChip(
  kind: CompareSideKind,
  acc: ResolvedAccount
): string {
  const prefix = kind === 'real' ? 'Live' : 'Practice';
  const sizeStr = formatAccountSizeShort(acc.size);
  const oneRStr = formatAccountDollarsCompact(acc.oneR);
  const labelPart = acc.label ? `${acc.label} · ${sizeStr}` : sizeStr;
  if (kind === 'real') {
    return `${prefix} · ${labelPart} · max risk ${oneRStr}`;
  }
  return `${prefix} · ${labelPart} · 1R = ${oneRStr}`;
}

export function buildCompareSideFromAttempt(params: {
  date: string;
  symbol: string;
  attempt: BacktestAttempt;
  settings: AccountSettings;
}): CompareSideModel {
  const { date, symbol, attempt, settings } = params;
  const account = getAccountForBacktest(attempt, settings);
  const totals = calculateAttemptTotals(attempt);
  const trades = attempt.trades || [];
  const markedNoTrade = isNoTradeAttempt(attempt);

  let managedTradesCount = 0;
  let recordedManagementCount = 0;
  let tradesWithMajorMistakes = 0;
  let majorMistakeTagsCount = 0;
  let plannedRiskSum = 0;
  let plannedRiskCount = 0;
  let bestTradeR: number | null = null;
  let worstTradeR: number | null = null;

  const sessionSet = new Set<string>();
  const majorTagCounts = new Map<string, number>();
  const mgmtTagCounts = new Map<string, number>();

  const rows: CompareTradeCardModel[] = trades.map((t, idx) => {
    const r = calculateBacktestTradeR(t);
    const outcome = classifyBacktestTradeOutcome(r);
    if (bestTradeR === null || r > bestTradeR) bestTradeR = r;
    if (worstTradeR === null || r < worstTradeR) worstTradeR = r;

    const plannedRisk =
      typeof t.riskUsd === 'number' && Number.isFinite(t.riskUsd) && t.riskUsd > 0
        ? round2(t.riskUsd)
        : account.oneR;
    plannedRiskSum += plannedRisk;
    plannedRiskCount += 1;

    const sessionLabel = formatBacktestSessionLabel(t.session);
    if (sessionLabel && sessionLabel !== '-') sessionSet.add(sessionLabel);

    const tags = (t.tags || []).filter(
      (m): m is MistakeTag => Boolean(m) && m !== 'None'
    );
    const majorTags = tags.filter((m) => isMajorMistake(m));
    if (majorTags.length > 0) {
      tradesWithMajorMistakes += 1;
      majorMistakeTagsCount += majorTags.length;
      for (const mt of majorTags) {
        majorTagCounts.set(mt, (majorTagCounts.get(mt) || 0) + 1);
      }
    }

    const mgmtTags = getTradeManagementTags(t);
    const cat = classifyTradeManagement(t);
    if (cat !== 'unrecorded') recordedManagementCount += 1;
    if (cat === 'managed') {
      managedTradesCount += 1;
      for (const m of mgmtTags) {
        if (!isNoManagementTag(m)) {
          mgmtTagCounts.set(m, (mgmtTagCounts.get(m) || 0) + 1);
        }
      }
    }

    const allCharts = t.charts || [];
    const entryChart = allCharts.find((c) => c.slot === 'entry') || null;
    const resultChart = allCharts.find((c) => c.slot === 'result') || null;
    const extraCharts = allCharts.filter(
      (c) => c.slot !== 'entry' && c.slot !== 'result'
    );

    return {
      id: t.id,
      orderNumber: t.n || idx + 1,
      direction: t.direction,
      symbol,
      sessionLabel,
      rResult: r,
      usdResult: Number(t.usdResult) || 0,
      plannedRiskUsd: plannedRisk,
      outcome,
      followedPlan: t.followedPlan,
      tags,
      hasMajorMistake: majorTags.length > 0,
      management: mgmtTags,
      whatIfR:
        typeof t.whatIfR === 'number' && Number.isFinite(t.whatIfR)
          ? round2(t.whatIfR)
          : undefined,
      note: t.note || '',
      entryChart,
      resultChart,
      extraCharts,
      allCharts,
      viewerTrade: convertBacktestTradeToViewerTradeEntry(t, symbol, idx),
      isReal: false,
    };
  });

  const majorTagNames = Array.from(majorTagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  const managementTagNames = Array.from(mgmtTagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  const managedPct =
    recordedManagementCount > 0
      ? Math.round((managedTradesCount / recordedManagementCount) * 100)
      : null;

  const isEmptyAttempt =
    trades.length === 0 &&
    !markedNoTrade &&
    !(attempt.notes || '').trim() &&
    !(attempt.learnedSince || '').trim() &&
    (!(attempt.label || '').trim() ||
      attempt.label.trim() === `Attempt ${attempt.number}`);

  return {
    optionId: attempt.id,
    kind: 'attempt',
    shortRole: 'Practice',
    title: formatCleanAttemptTitle(attempt),
    subtitle: `Replayed on ${attempt.doneOn || date} · ${symbol}`,
    accountChipText: formatCompareAccountChip('attempt', account),
    account,
    date,
    symbol,
    marketDate: date,
    doneOn: attempt.doneOn || undefined,
    dayKnown: Boolean(attempt.dayKnown || attempt.number >= 2),
    learnedSince: attempt.learnedSince || '',
    noTrade: markedNoTrade,
    noTradeReason: markedNoTrade ? attempt.noTradeReason : undefined,
    noTradeNote: markedNoTrade ? attempt.noTradeNote : undefined,
    attemptNumber: attempt.number,
    isEmptyAttempt,

    tradesCount: totals.tradesCount,
    wins: totals.wins,
    losses: totals.losses,
    breakeven: totals.breakeven,
    winRate: totals.winRate,
    totalR: totals.totalR,
    avgR: totals.avgR,
    bestTradeR,
    worstTradeR,
    totalUsd: totals.totalUsd,
    avgPlannedRiskUsd:
      plannedRiskCount > 0 ? round2(plannedRiskSum / plannedRiskCount) : null,
    mistakeTagsCount: totals.mistakesCount,
    tradesWithMajorMistakes,
    majorMistakeTagsCount,
    majorTagNames,
    followedPlanPct: totals.tradesCount > 0 ? totals.followedPlanPct : null,
    managedTradesCount,
    recordedManagementCount,
    managedPct,
    managementTagNames,
    disciplineScore: null,
    sessionsTraded: Array.from(sessionSet),
    rows,
    viewerItems: buildOrderedAttemptCharts(date, symbol, attempt),
  };
}

export function buildCompareSideFromRealDay(params: {
  day: DayRecord;
  settings: AccountSettings;
}): CompareSideModel {
  const { day, settings } = params;
  const account = getAccountForDay(day, settings);
  const totals = calculateDayTotals(day);
  const evalResult = evaluateDayDiscipline(day, settings);
  const trades = day.trades || [];

  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let mistakeTagsCount = 0;
  let tradesWithMajorMistakes = 0;
  let majorMistakeTagsCount = 0;
  let followedCount = 0;
  let plannedRiskSum = 0;
  let plannedRiskCount = 0;
  let bestTradeR: number | null = null;
  let worstTradeR: number | null = null;

  const sessionSet = new Set<string>();
  const majorTagCounts = new Map<string, number>();
  const viewerItems: DayChartViewerItem[] = [];

  const rows: CompareTradeCardModel[] = trades.map((trade, idx) => {
    const r = calculateTradeR(trade);
    const outcome = classifyBacktestTradeOutcome(r);
    if (outcome === 'win') wins += 1;
    else if (outcome === 'loss') losses += 1;
    else breakeven += 1;

    if (bestTradeR === null || r > bestTradeR) bestTradeR = r;
    if (worstTradeR === null || r < worstTradeR) worstTradeR = r;

    const plannedRisk =
      Number(trade.riskAmount) > 0 ? round2(Number(trade.riskAmount)) : 0;
    if (plannedRisk > 0) {
      plannedRiskSum += plannedRisk;
      plannedRiskCount += 1;
    }

    const sessionLabel: string = trade.session || '-';
    if (sessionLabel && sessionLabel !== '-') sessionSet.add(sessionLabel);

    const tags = getEffectiveTradeMistakes(trade, idx, day, settings);
    mistakeTagsCount += tags.length;
    if (tags.length === 0) followedCount += 1;

    const majorTags = tags.filter((m) => isMajorMistake(m));
    if (majorTags.length > 0) {
      tradesWithMajorMistakes += 1;
      majorMistakeTagsCount += majorTags.length;
      for (const mt of majorTags) {
        majorTagCounts.set(mt, (majorTagCounts.get(mt) || 0) + 1);
      }
    }

    const allCharts = trade.charts || [];
    const entryChart = allCharts.find((c) => c.slot === 'entry') || null;
    const resultChart = allCharts.find((c) => c.slot === 'result') || null;
    const extraCharts = allCharts.filter(
      (c) => c.slot !== 'entry' && c.slot !== 'result'
    );

    const orderedSlots = ['entry', 'result', 'extra'] as const;
    for (const slot of orderedSlots) {
      const ch = allCharts.find((c) => c.slot === slot);
      if (ch) {
        viewerItems.push({
          trade,
          tradeIndex: idx,
          chart: ch,
          date: day.date,
          day,
        });
      }
    }

    return {
      id: trade.id,
      orderNumber: trade.tradeNumber || idx + 1,
      direction: undefined,
      symbol: trade.asset || 'XAUUSD',
      sessionLabel,
      rResult: r,
      usdResult: Number(trade.outcome) || 0,
      plannedRiskUsd: plannedRisk,
      outcome,
      followedPlan: tags.length === 0,
      tags,
      hasMajorMistake: majorTags.length > 0,
      management: [],
      note: trade.notes || '',
      entryChart,
      resultChart,
      extraCharts,
      allCharts,
      viewerTrade: trade,
      isReal: true,
    };
  });

  const majorTagNames = Array.from(majorTagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  const tradesCount = trades.length;
  const winRate =
    tradesCount > 0 ? Math.round((wins / tradesCount) * 1000) / 10 : 0;
  const avgR = tradesCount > 0 ? round2(totals.totalR / tradesCount) : 0;
  const followedPlanPct =
    tradesCount > 0 ? Math.round((followedCount / tradesCount) * 100) : null;

  return {
    optionId: 'journal',
    kind: 'real',
    shortRole: 'Live',
    title: 'Live Journal',
    subtitle: `Real trading day (${day.date}) · Read-only`,
    accountChipText: formatCompareAccountChip('real', account),
    account,
    date: day.date,
    symbol: trades[0]?.asset || 'XAUUSD',
    dayKnown: false,
    learnedSince: '',
    noTrade: false,
    isEmptyAttempt: false,

    tradesCount,
    wins,
    losses,
    breakeven,
    winRate,
    totalR: totals.totalR,
    avgR,
    bestTradeR,
    worstTradeR,
    totalUsd: totals.totalPnl,
    avgPlannedRiskUsd:
      plannedRiskCount > 0 ? round2(plannedRiskSum / plannedRiskCount) : null,
    mistakeTagsCount,
    tradesWithMajorMistakes,
    majorMistakeTagsCount,
    majorTagNames,
    followedPlanPct,
    managedTradesCount: 0,
    recordedManagementCount: 0,
    managedPct: null,
    managementTagNames: [],
    disciplineScore: evalResult.isEmpty ? null : evalResult.score,
    sessionsTraded: Array.from(sessionSet),
    rows,
    viewerItems,
  };
}

export function buildEmptyCompareSide(params: {
  kind: CompareSideKind;
  date: string;
  symbol: string;
  settings: AccountSettings;
}): CompareSideModel {
  const { kind, date, symbol, settings } = params;
  const account =
    kind === 'real'
      ? getAccountForDay(undefined, settings)
      : getAccountForBacktest(undefined, settings);

  return {
    optionId: kind === 'real' ? 'journal-empty' : 'attempt-empty',
    kind,
    shortRole: kind === 'real' ? 'Live' : 'Practice',
    title: kind === 'real' ? 'Live Journal' : 'Practice',
    subtitle:
      kind === 'real'
        ? `No live trades on ${date}`
        : `No practice trades on ${date}`,
    accountChipText: formatCompareAccountChip(kind, account),
    account,
    date,
    symbol,
    dayKnown: false,
    learnedSince: '',
    noTrade: false,
    isEmptyAttempt: true,
    tradesCount: 0,
    wins: 0,
    losses: 0,
    breakeven: 0,
    winRate: 0,
    totalR: 0,
    avgR: 0,
    bestTradeR: null,
    worstTradeR: null,
    totalUsd: 0,
    avgPlannedRiskUsd: null,
    mistakeTagsCount: 0,
    tradesWithMajorMistakes: 0,
    majorMistakeTagsCount: 0,
    majorTagNames: [],
    followedPlanPct: null,
    managedTradesCount: 0,
    recordedManagementCount: 0,
    managedPct: null,
    managementTagNames: [],
    disciplineScore: null,
    sessionsTraded: [],
    rows: [],
    viewerItems: [],
  };
}

export function computeScalingInfo(
  sideA: CompareSideModel,
  sideB: CompareSideModel
): CompareScalingInfo {
  const oneRA = sideA.account.oneR;
  const oneRB = sideB.account.oneR;

  // Prefer scaling Practice side to Live side's 1R
  if (sideA.kind === 'attempt' && sideB.kind === 'real' && oneRA > 0 && oneRB > 0) {
    const mult = round2(oneRB / oneRA);
    return {
      canScale: true,
      multiplier: mult,
      formulaText: `×${mult} = ${formatAccountDollarsCompact(oneRB)} / ${formatAccountDollarsCompact(oneRA)}`,
      scaledSide: 'A',
      targetOneR: oneRB,
      sourceOneR: oneRA,
    };
  }
  if (sideB.kind === 'attempt' && sideA.kind === 'real' && oneRA > 0 && oneRB > 0) {
    const mult = round2(oneRA / oneRB);
    return {
      canScale: true,
      multiplier: mult,
      formulaText: `×${mult} = ${formatAccountDollarsCompact(oneRA)} / ${formatAccountDollarsCompact(oneRB)}`,
      scaledSide: 'B',
      targetOneR: oneRA,
      sourceOneR: oneRB,
    };
  }
  if (oneRA > 0 && oneRB > 0) {
    const mult = round2(oneRB / oneRA);
    return {
      canScale: true,
      multiplier: mult,
      formulaText: `×${mult} = ${formatAccountDollarsCompact(oneRB)} / ${formatAccountDollarsCompact(oneRA)}`,
      scaledSide: 'A',
      targetOneR: oneRB,
      sourceOneR: oneRA,
    };
  }
  return {
    canScale: false,
    multiplier: 1,
    formulaText: '×1.0',
    scaledSide: null,
    targetOneR: oneRB || oneRA || 100,
    sourceOneR: oneRA || 100,
  };
}

function getEffectiveDollarsForSide(
  side: CompareSideModel,
  slot: 'A' | 'B',
  mode: CompareDisplayMode,
  scaling: CompareScalingInfo
): number {
  if (mode === 'scaled' && scaling.canScale && scaling.scaledSide === slot) {
    return round2(side.totalR * scaling.targetOneR);
  }
  return side.totalUsd;
}

function makeNumericRow(params: {
  key: string;
  label: string;
  tooltip: string;
  numA: number | null;
  numB: number | null;
  displayA: string;
  displayB: string;
  unit: 'R' | '$' | '%' | 'count' | 'score';
  higherIsBetter: boolean | null;
  nameA: string;
  nameB: string;
  note?: string;
  aboveCapA?: boolean;
  aboveCapB?: boolean;
}): CompareStatRow {
  const {
    key,
    label,
    tooltip,
    numA,
    numB,
    displayA,
    displayB,
    unit,
    higherIsBetter,
    nameA,
    nameB,
    note,
    aboveCapA,
    aboveCapB,
  } = params;

  if (numA === null || numB === null) {
    const missingChip =
      numA !== null && numB === null
        ? `${nameA} only`
        : numA === null && numB !== null
          ? `${nameB} only`
          : 'Not on either side';
    return {
      key,
      label,
      tooltip,
      valueA: displayA,
      valueB: displayB,
      barPctA: null,
      barPctB: null,
      difference: null,
      diffArrow: '·',
      diffShort: missingChip,
      diffChipText: missingChip,
      higherIsBetter,
      tone: 'neutral',
      plainLabel: missingChip,
      note,
      aboveCapA,
      aboveCapB,
    };
  }

  const diff = round2(numB - numA);
  const absMax = Math.max(Math.abs(numA), Math.abs(numB), 0.001);
  const barPctA =
    Math.abs(numA) < 0.005 ? 4 : Math.max(8, Math.round((Math.abs(numA) / absMax) * 100));
  const barPctB =
    Math.abs(numB) < 0.005 ? 4 : Math.max(8, Math.round((Math.abs(numB) / absMax) * 100));

  if (Math.abs(diff) < 0.01) {
    return {
      key,
      label,
      tooltip,
      valueA: displayA,
      valueB: displayB,
      barPctA,
      barPctB,
      difference: 0,
      diffArrow: '=',
      diffShort: 'Same',
      diffChipText: '= Same',
      higherIsBetter,
      tone: 'equal',
      plainLabel: `${nameB} and ${nameA} are the same`,
      note,
      aboveCapA,
      aboveCapB,
    };
  }

  const absDiff = Math.abs(diff);
  const formatPctPts = (val: number): string => {
    const isWhole = Math.abs(val - Math.round(val)) < 0.05;
    const numStr = isWhole ? String(Math.round(val)) : val.toFixed(1);
    return `${numStr} ${Number(numStr) === 1 ? 'pt' : 'pts'}`;
  };
  const formattedAbs =
    unit === 'R'
      ? `${absDiff.toFixed(2)}R`
      : unit === '$'
        ? `$${Math.round(absDiff).toLocaleString('en-US')}`
        : unit === '%'
          ? formatPctPts(absDiff)
          : `${Math.round(absDiff)}`;
  const sign = diff > 0 ? '+' : '-';
  const diffArrow: '↑' | '↓' = diff > 0 ? '↑' : '↓';
  const diffShort = `${sign}${formattedAbs}`;

  if (higherIsBetter === null) {
    return {
      key,
      label,
      tooltip,
      valueA: displayA,
      valueB: displayB,
      barPctA,
      barPctB,
      difference: diff,
      diffArrow: '·',
      diffShort: 'Different',
      diffChipText: `· ${diffShort} · Different`,
      higherIsBetter,
      tone: 'neutral',
      plainLabel: `${nameB} is ${formattedAbs} ${diff > 0 ? 'higher' : 'lower'} than ${nameA}`,
      note,
      aboveCapA,
      aboveCapB,
    };
  }

  const isBBetter = higherIsBetter ? diff > 0 : diff < 0;
  const tone: CompareTone = isBBetter ? 'good' : 'bad';
  const word = isBBetter ? 'better' : 'worse';

  const plainLabel =
    unit === 'count' && key === 'mistakes'
      ? `${nameB} has ${Math.round(absDiff)} ${diff > 0 ? 'more' : 'fewer'} ${Math.round(absDiff) === 1 ? 'tag' : 'tags'}`
      : `${nameB} is ${formattedAbs} ${word}`;

  const diffChipText = `${diffArrow} ${formattedAbs} · ${nameB} is ${word}`;

  return {
    key,
    label,
    tooltip,
    valueA: displayA,
    valueB: displayB,
    barPctA,
    barPctB,
    difference: diff,
    diffArrow,
    diffShort,
    diffChipText,
    higherIsBetter,
    tone,
    plainLabel,
    note,
    aboveCapA,
    aboveCapB,
  };
}

export function buildWhyGapBullets(
  sideA: CompareSideModel,
  sideB: CompareSideModel
): string[] {
  const bullets: string[] = [];

  // 1. Major mistakes & rule breaks contrast (most important)
  if (sideA.mistakeTagsCount !== sideB.mistakeTagsCount) {
    const more =
      sideB.mistakeTagsCount > sideA.mistakeTagsCount ? sideB : sideA;
    const less = more === sideB ? sideA : sideB;
    const tagList = more.majorTagNames.slice(0, 3).join(' + ');
    const moreText =
      more.tradesWithMajorMistakes > 0
        ? `${more.shortRole}: ${more.tradesWithMajorMistakes} of ${more.tradesCount} trades had ${tagList || 'major mistakes'} (${more.mistakeTagsCount} ${more.mistakeTagsCount === 1 ? 'tag' : 'tags'})`
        : `${more.shortRole}: ${more.mistakeTagsCount} mistake ${more.mistakeTagsCount === 1 ? 'tag' : 'tags'}`;
    const lessText =
      less.mistakeTagsCount === 0
        ? `${less.shortRole}: 0 mistakes`
        : `${less.shortRole}: ${less.mistakeTagsCount} mistake ${less.mistakeTagsCount === 1 ? 'tag' : 'tags'}`;
    bullets.push(`${moreText}. ${lessText}.`);
  }

  // 2. No-trade patience contrast
  if (sideA.noTrade !== sideB.noTrade) {
    const skipped = sideA.noTrade ? sideA : sideB;
    const traded = skipped === sideA ? sideB : sideA;
    if (traded.tradesCount > 0) {
      const impact = round2(0 - traded.totalR);
      bullets.push(
        `${skipped.shortRole} stayed flat (0R${skipped.noTradeReason ? ` — ${skipped.noTradeReason}` : ''}); skipping ${traded.shortRole.toLowerCase()} trades would have changed the result by ${formatBacktestSignedR(impact)}.`
      );
    }
  }

  // 3. Risk management tags contrast
  const practiceSide =
    sideA.kind === 'attempt' ? sideA : sideB.kind === 'attempt' ? sideB : null;
  const otherSide = practiceSide === sideA ? sideB : sideA;
  if (practiceSide && practiceSide.managedTradesCount > 0) {
    const tagsPreview = practiceSide.managementTagNames
      .slice(0, 2)
      .map((t) => formatManagementTagDisplayLabel(t))
      .filter(Boolean)
      .join(', ');
    const otherStatus =
      otherSide.kind === 'real'
        ? `${otherSide.shortRole} trades do not track management tags`
        : otherSide.recordedManagementCount === 0
          ? `${otherSide.title} had no management recorded`
          : `${otherSide.title} managed ${otherSide.managedTradesCount} of ${otherSide.tradesCount} trades`;
    bullets.push(
      `${practiceSide.shortRole} trades were managed${tagsPreview ? ` (${tagsPreview})` : ''}. ${otherStatus}.`
    );
  }

  // 4. Planned risk sizing contrast
  if (
    sideA.avgPlannedRiskUsd !== null &&
    sideB.avgPlannedRiskUsd !== null &&
    Math.abs(sideA.avgPlannedRiskUsd - sideB.avgPlannedRiskUsd) >= 15
  ) {
    bullets.push(
      `${sideB.shortRole} risk per trade averaged ${formatAccountDollarsCompact(sideB.avgPlannedRiskUsd)} vs ${sideA.shortRole.toLowerCase()} ${formatAccountDollarsCompact(sideA.avgPlannedRiskUsd)}.`
    );
  }

  // 5. Trade count / over-trading contrast
  if (
    bullets.length < 4 &&
    sideA.tradesCount !== sideB.tradesCount &&
    sideA.tradesCount > 0 &&
    sideB.tradesCount > 0
  ) {
    bullets.push(
      `${sideB.shortRole} took ${sideB.tradesCount} ${sideB.tradesCount === 1 ? 'trade' : 'trades'} vs ${sideA.shortRole.toLowerCase()} ${sideA.tradesCount} (${sideB.tradesCount > sideA.tradesCount ? '+' : ''}${sideB.tradesCount - sideA.tradesCount}).`
    );
  }

  // 6. Session difference
  if (
    bullets.length < 4 &&
    sideA.sessionsTraded.length > 0 &&
    sideB.sessionsTraded.length > 0
  ) {
    const sA = sideA.sessionsTraded.join(', ');
    const sB = sideB.sessionsTraded.join(', ');
    if (sA !== sB) {
      bullets.push(
        `Sessions differed: ${sideA.shortRole} traded ${sA} while ${sideB.shortRole} traded ${sB}.`
      );
    }
  }

  // 7. Day-already-known honesty caveat
  if (bullets.length < 4 && (sideA.dayKnown || sideB.dayKnown)) {
    bullets.push(
      'One practice attempt had the market day already known (Attempt 2+), so treat its edge with extra caution.'
    );
  }

  return bullets.slice(0, 4);
}

export function computeCompareModel(
  sideA: CompareSideModel,
  sideB: CompareSideModel,
  mode: CompareDisplayMode = 'r'
): CompareModel {
  const scaling = computeScalingInfo(sideA, sideB);
  const nameA =
    sideA.kind === sideB.kind ? sideA.title : sideA.shortRole;
  const nameB =
    sideA.kind === sideB.kind ? sideB.title : sideB.shortRole;

  const modeDescription =
    mode === 'r'
      ? 'Fair comparison in R multiples — removes account size differences ($10k vs $25k).'
      : mode === 'dollars'
        ? 'Raw dollars on each side’s own account balance.'
        : scaling.canScale
          ? `Practice R multiplied by Live 1R (${scaling.formulaText}) so both sides show dollars at the same risk size.`
          : 'Scaled dollars using matched 1R risk.';

  const effUsdA = Math.round(getEffectiveDollarsForSide(sideA, 'A', mode, scaling));
  const effUsdB = Math.round(getEffectiveDollarsForSide(sideB, 'B', mode, scaling));

  const formatMistakesCell = (s: CompareSideModel): string => {
    if (s.tradesCount === 0) return s.noTrade ? 'No trade (0)' : '0 tags';
    return `${s.mistakeTagsCount} ${s.mistakeTagsCount === 1 ? 'tag' : 'tags'}`;
  };

  const formatMajorMistakesCell = (s: CompareSideModel): string => {
    if (s.tradesCount === 0) return '0 of 0 trades';
    return `${s.tradesWithMajorMistakes} of ${s.tradesCount} (${s.majorMistakeTagsCount} ${s.majorMistakeTagsCount === 1 ? 'tag' : 'tags'})`;
  };

  const formatManagedCell = (s: CompareSideModel): string => {
    if (s.kind === 'real') return 'Not tracked on live trades';
    if (s.tradesCount === 0) return 'No trades';
    if (s.recordedManagementCount === 0) return 'Not tracked on older trades';
    return `${s.managedPct}% (${s.managedTradesCount}/${s.recordedManagementCount})`;
  };

  const liveSideForExplainer =
    sideB.kind === 'real' ? sideB : sideA.kind === 'real' ? sideA : null;
  const rVsUsdExplainer = liveSideForExplainer
    ? buildLiveRvsUsdExplainer(liveSideForExplainer)
    : null;

  const wlbSame =
    sideA.wins === sideB.wins &&
    sideA.losses === sideB.losses &&
    sideA.breakeven === sideB.breakeven;

  const rows: CompareStatRow[] = [
    makeNumericRow({
      key: 'trades',
      label: 'Trades',
      tooltip: 'Total number of trades taken on each side. Count is context, not good or bad by itself.',
      numA: sideA.tradesCount,
      numB: sideB.tradesCount,
      displayA: sideA.noTrade ? '0 (No trade)' : String(sideA.tradesCount),
      displayB: sideB.noTrade ? '0 (No trade)' : String(sideB.tradesCount),
      unit: 'count',
      higherIsBetter: null,
      nameA,
      nameB,
    }),
    {
      key: 'wlb',
      label: 'W / L / BE',
      tooltip: 'Wins, Losses, and Break-Even trades. BE = within +/-0.05R.',
      valueA:
        sideA.tradesCount > 0
          ? formatBacktestWLB(sideA.wins, sideA.losses, sideA.breakeven)
          : sideA.noTrade
            ? 'No trade (0R)'
            : 'No trades',
      valueB:
        sideB.tradesCount > 0
          ? formatBacktestWLB(sideB.wins, sideB.losses, sideB.breakeven)
          : sideB.noTrade
            ? 'No trade (0R)'
            : 'No trades',
      barPctA: null,
      barPctB: null,
      difference: round2(sideB.wins - sideA.wins),
      diffArrow: wlbSame ? '=' : '·',
      diffShort: wlbSame ? 'Same' : 'Different',
      diffChipText:
        sideA.tradesCount === 0 || sideB.tradesCount === 0
          ? sideA.tradesCount > 0
            ? `${nameA} only`
            : sideB.tradesCount > 0
              ? `${nameB} only`
              : '= Same'
          : wlbSame
            ? '= Same'
            : '· Different',
      higherIsBetter: null,
      tone: wlbSame ? 'equal' : 'neutral',
      plainLabel: wlbSame
        ? 'Same win/loss/BE split (BE = within ±0.05R)'
        : `${nameA}: ${formatBacktestWLB(sideA.wins, sideA.losses, sideA.breakeven)} vs ${nameB}: ${formatBacktestWLB(sideB.wins, sideB.losses, sideB.breakeven)}`,
    },
    makeNumericRow({
      key: 'winRate',
      label: 'Win %',
      tooltip: 'Percentage of trades that finished as wins (above +0.05R). Higher is better.',
      numA: sideA.tradesCount > 0 ? sideA.winRate : null,
      numB: sideB.tradesCount > 0 ? sideB.winRate : null,
      displayA: sideA.tradesCount > 0 ? `${sideA.winRate.toFixed(1)}%` : 'No trades',
      displayB: sideB.tradesCount > 0 ? `${sideB.winRate.toFixed(1)}%` : 'No trades',
      unit: '%',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'totalR',
      label: 'Total R',
      tooltip: 'Sum of all trade R multiples on this day. Removes account size differences. Higher is better.',
      numA: sideA.totalR,
      numB: sideB.totalR,
      displayA: formatBacktestSignedR(sideA.totalR),
      displayB: formatBacktestSignedR(sideB.totalR),
      unit: 'R',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'avgR',
      label: 'Avg R per trade',
      tooltip: 'Average R multiple earned or lost per trade (Total R divided by trade count). Higher is better.',
      numA: sideA.tradesCount > 0 ? sideA.avgR : null,
      numB: sideB.tradesCount > 0 ? sideB.avgR : null,
      displayA:
        sideA.tradesCount > 0 ? formatBacktestSignedR(sideA.avgR) : 'No trades',
      displayB:
        sideB.tradesCount > 0 ? formatBacktestSignedR(sideB.avgR) : 'No trades',
      unit: 'R',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'bestTradeR',
      label: 'Best trade R',
      tooltip: 'Highest single-trade R multiple on this day. Higher is better.',
      numA: sideA.bestTradeR,
      numB: sideB.bestTradeR,
      displayA:
        sideA.bestTradeR !== null
          ? formatBacktestSignedR(sideA.bestTradeR)
          : 'No trades',
      displayB:
        sideB.bestTradeR !== null
          ? formatBacktestSignedR(sideB.bestTradeR)
          : 'No trades',
      unit: 'R',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'worstTradeR',
      label: 'Worst trade R',
      tooltip: 'Lowest single-trade R multiple on this day. Higher (smaller loss) is better.',
      numA: sideA.worstTradeR,
      numB: sideB.worstTradeR,
      displayA:
        sideA.worstTradeR !== null
          ? formatBacktestSignedR(sideA.worstTradeR)
          : 'No trades',
      displayB:
        sideB.worstTradeR !== null
          ? formatBacktestSignedR(sideB.worstTradeR)
          : 'No trades',
      unit: 'R',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'totalUsd',
      label: mode === 'scaled' ? 'Total $ (scaled)' : 'Total $',
      tooltip:
        mode === 'scaled'
          ? `Net P&L in dollars with Practice scaled to Live 1R (${scaling.formulaText}). Higher is better.`
          : 'Net P&L in dollars on each side’s own account. Higher is better.',
      numA: effUsdA,
      numB: effUsdB,
      displayA:
        mode === 'scaled' && scaling.scaledSide === 'A'
          ? `${formatBacktestSignedWholeDollar(effUsdA)} (scaled)`
          : formatBacktestSignedWholeDollar(effUsdA),
      displayB:
        mode === 'scaled' && scaling.scaledSide === 'B'
          ? `${formatBacktestSignedWholeDollar(effUsdB)} (scaled)`
          : formatBacktestSignedWholeDollar(effUsdB),
      unit: '$',
      higherIsBetter: true,
      nameA,
      nameB,
      note: rVsUsdExplainer || undefined,
    }),
    makeNumericRow({
      key: 'avgRiskUsd',
      label: 'Avg planned risk $',
      tooltip: 'Average planned dollar risk per trade. Context metric — a red "above cap" chip warns if average risk exceeded that side’s 1R cap.',
      numA: sideA.avgPlannedRiskUsd,
      numB: sideB.avgPlannedRiskUsd,
      displayA:
        sideA.avgPlannedRiskUsd !== null
          ? formatAccountDollarsCompact(sideA.avgPlannedRiskUsd)
          : 'No trades',
      displayB:
        sideB.avgPlannedRiskUsd !== null
          ? formatAccountDollarsCompact(sideB.avgPlannedRiskUsd)
          : 'No trades',
      unit: '$',
      higherIsBetter: null,
      nameA,
      nameB,
      aboveCapA:
        sideA.avgPlannedRiskUsd !== null &&
        sideA.avgPlannedRiskUsd > sideA.account.oneR + 0.01,
      aboveCapB:
        sideB.avgPlannedRiskUsd !== null &&
        sideB.avgPlannedRiskUsd > sideB.account.oneR + 0.01,
    }),
    makeNumericRow({
      key: 'oneR',
      label: '1R in $ on each side',
      tooltip: 'Account size multiplied by max/default risk %. Context for comparing dollars across different accounts.',
      numA: sideA.account.oneR,
      numB: sideB.account.oneR,
      displayA: formatAccountDollarsCompact(sideA.account.oneR),
      displayB: formatAccountDollarsCompact(sideB.account.oneR),
      unit: '$',
      higherIsBetter: null,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'mistakes',
      label: 'Mistake tags',
      tooltip: 'Total number of mistake tags across all trades on this day. Fewer is better.',
      numA: sideA.mistakeTagsCount,
      numB: sideB.mistakeTagsCount,
      displayA: formatMistakesCell(sideA),
      displayB: formatMistakesCell(sideB),
      unit: 'count',
      higherIsBetter: false,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'majorMistakes',
      label: 'Trades with major mistakes',
      tooltip: 'Trades tagged with a major rule break (FOMO, Revenge Trade, Overleveraged, Broke Rules, Moved Stop Loss, or Over Trading). Fewer is better.',
      numA: sideA.tradesWithMajorMistakes,
      numB: sideB.tradesWithMajorMistakes,
      displayA: formatMajorMistakesCell(sideA),
      displayB: formatMajorMistakesCell(sideB),
      unit: 'count',
      higherIsBetter: false,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'followedPlan',
      label: 'Plan followed %',
      tooltip: 'Share of trades executed according to plan with no mistake tags. Higher is better.',
      numA: sideA.followedPlanPct,
      numB: sideB.followedPlanPct,
      displayA:
        sideA.followedPlanPct !== null
          ? `${sideA.followedPlanPct}%`
          : 'No trades',
      displayB:
        sideB.followedPlanPct !== null
          ? `${sideB.followedPlanPct}%`
          : 'No trades',
      unit: '%',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'managedPct',
      label: 'Managed %',
      tooltip: 'Share of recorded practice trades where active risk management was used (partials, break-even, trailed stop). Higher is better when comparing two practice attempts.',
      numA: sideA.managedPct,
      numB: sideB.managedPct,
      displayA: formatManagedCell(sideA),
      displayB: formatManagedCell(sideB),
      unit: '%',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    makeNumericRow({
      key: 'score',
      label: 'Discipline Score',
      tooltip: 'Live daily discipline score out of 100 based on rules, risk cap, trade limit, and sessions. Practice attempts do not compute a daily score.',
      numA: sideA.disciplineScore,
      numB: sideB.disciplineScore,
      displayA:
        sideA.kind === 'attempt'
          ? 'Practice has no score'
          : sideA.disciplineScore !== null
            ? `${sideA.disciplineScore} / 100`
            : 'No activity',
      displayB:
        sideB.kind === 'attempt'
          ? 'Practice has no score'
          : sideB.disciplineScore !== null
            ? `${sideB.disciplineScore} / 100`
            : 'No activity',
      unit: 'score',
      higherIsBetter: true,
      nameA,
      nameB,
    }),
    {
      key: 'sessions',
      label: 'Sessions traded',
      tooltip: 'Market sessions where trades were taken (Asia, London, NY). Context metric.',
      valueA:
        sideA.sessionsTraded.length > 0
          ? sideA.sessionsTraded.join(', ')
          : 'None',
      valueB:
        sideB.sessionsTraded.length > 0
          ? sideB.sessionsTraded.join(', ')
          : 'None',
      barPctA: null,
      barPctB: null,
      difference: null,
      diffArrow:
        sideA.sessionsTraded.join(',') === sideB.sessionsTraded.join(',')
          ? '='
          : '·',
      diffShort:
        sideA.sessionsTraded.join(',') === sideB.sessionsTraded.join(',')
          ? 'Same'
          : 'Different',
      diffChipText:
        sideA.sessionsTraded.join(',') === sideB.sessionsTraded.join(',')
          ? '= Same'
          : '· Different',
      higherIsBetter: null,
      tone:
        sideA.sessionsTraded.join(',') === sideB.sessionsTraded.join(',')
          ? 'equal'
          : 'neutral',
      plainLabel:
        sideA.sessionsTraded.join(',') === sideB.sessionsTraded.join(',')
          ? 'Both sides traded the same sessions'
          : `${nameA}: ${sideA.sessionsTraded.join(', ') || 'None'} vs ${nameB}: ${sideB.sessionsTraded.join(', ') || 'None'}`,
    },
  ];

  // Verdict Strip (1 plain sentence + 3 big labelled tiles)
  const rDiff = round2(sideB.totalR - sideA.totalR);
  const tradeDiff = sideB.tradesCount - sideA.tradesCount;
  const mistakeDiff = sideB.mistakeTagsCount - sideA.mistakeTagsCount;

  const usdDiff = round2(effUsdB - effUsdA);
  const primaryGapValue =
    mode === 'r'
      ? formatBacktestSignedR(rDiff)
      : formatBacktestSignedWholeDollar(usdDiff);

  const sideAHasNoTrades = sideA.tradesCount === 0 && !sideA.noTrade;
  const sideBHasNoTrades = sideB.tradesCount === 0 && !sideB.noTrade;
  const oneSideDidNotTrade =
    (sideBHasNoTrades && sideA.tradesCount > 0) ||
    (sideAHasNoTrades && sideB.tradesCount > 0);

  const fmtUsdForHeadline = (val: number, isScaledSide: boolean): string => {
    const base = formatBacktestSignedWholeDollar(val);
    return isScaledSide ? `${base} scaled` : base;
  };

  const formatDidNotTradeOutcome = (
    silentName: string,
    activeName: string,
    activeSide: CompareSideModel,
    activeLetter: 'A' | 'B'
  ): string => {
    if (mode === 'r') {
      if (activeSide.totalR > 0) {
        return `${silentName} did not trade. ${activeName} made ${formatBacktestSignedR(activeSide.totalR)}.`;
      }
      if (activeSide.totalR < 0) {
        return `${silentName} did not trade. ${activeName} lost ${Math.abs(activeSide.totalR).toFixed(2)}R (${formatBacktestSignedR(activeSide.totalR)}).`;
      }
      return `${silentName} did not trade. ${activeName} finished flat (0.00R).`;
    }
    const activeUsd = activeLetter === 'A' ? effUsdA : effUsdB;
    const isScaled =
      mode === 'scaled' && scaling.canScale && scaling.scaledSide === activeLetter;
    const valStr = fmtUsdForHeadline(activeUsd, isScaled);
    if (activeUsd > 0) {
      return `${silentName} did not trade. ${activeName} made ${valStr}.`;
    }
    if (activeUsd < 0) {
      return `${silentName} did not trade. ${activeName} lost $${Math.abs(activeUsd).toLocaleString('en-US')}${isScaled ? ' scaled' : ''}.`;
    }
    return `${silentName} did not trade. ${activeName} finished flat ($0).`;
  };

  const isScaledA =
    mode === 'scaled' && scaling.canScale && scaling.scaledSide === 'A';
  const isScaledB =
    mode === 'scaled' && scaling.canScale && scaling.scaledSide === 'B';

  let verdictSentence = '';
  if (sideA.noTrade && sideB.tradesCount > 0) {
    const skipImpact = round2(0 - sideB.totalR);
    verdictSentence = `${nameA} skipped the day (0R) while ${nameB} finished ${formatBacktestSignedR(sideB.totalR)} — staying flat would have changed the result by ${formatBacktestSignedR(skipImpact)}.`;
  } else if (sideB.noTrade && sideA.tradesCount > 0) {
    const skipImpact = round2(0 - sideA.totalR);
    verdictSentence = `${nameB} skipped the day (0R) while ${nameA} finished ${formatBacktestSignedR(sideA.totalR)} — staying flat would have changed the result by ${formatBacktestSignedR(skipImpact)}.`;
  } else if (sideAHasNoTrades && sideBHasNoTrades) {
    verdictSentence = `Neither ${nameA} nor ${nameB} traded on this day.`;
  } else if (sideBHasNoTrades && sideA.tradesCount > 0) {
    verdictSentence = formatDidNotTradeOutcome(nameB, nameA, sideA, 'A');
  } else if (sideAHasNoTrades && sideB.tradesCount > 0) {
    verdictSentence = formatDidNotTradeOutcome(nameA, nameB, sideB, 'B');
  } else if (mode === 'r') {
    if (Math.abs(rDiff) < 0.01) {
      verdictSentence = `${nameB} and ${nameA} finished tied at ${formatBacktestSignedR(sideB.totalR)} (${mistakeDiff === 0 ? 'same mistake count' : `${Math.abs(mistakeDiff)} ${mistakeDiff > 0 ? 'more' : 'fewer'} mistake tags on ${nameB}`}).`;
    } else if (rDiff > 0) {
      verdictSentence = `${nameB} finished ${Math.abs(rDiff).toFixed(2)}R ahead of ${nameA} (${formatBacktestSignedR(sideB.totalR)} vs ${formatBacktestSignedR(sideA.totalR)}).`;
    } else {
      verdictSentence = `${nameB} finished ${Math.abs(rDiff).toFixed(2)}R behind ${nameA} (${formatBacktestSignedR(sideB.totalR)} vs ${formatBacktestSignedR(sideA.totalR)}).`;
    }
  } else {
    // $ own account or SCALED mode headline
    const absUsdGap = `$${Math.abs(Math.round(usdDiff)).toLocaleString('en-US')}`;
    const bVal = fmtUsdForHeadline(effUsdB, isScaledB);
    const aVal = fmtUsdForHeadline(effUsdA, isScaledA);
    if (Math.abs(usdDiff) < 1) {
      verdictSentence = `${nameB} and ${nameA} finished tied at ${bVal}.`;
    } else if (usdDiff > 0) {
      verdictSentence = `${nameB} finished ${absUsdGap} ahead of ${nameA} (${bVal} vs ${aVal}).`;
    } else {
      verdictSentence = `${nameB} finished ${absUsdGap} behind ${nameA} (${bVal} vs ${aVal}).`;
    }
  }

  // PHASE 2b: Per-trade line when both sides traded and trade counts differ
  let perTradeLine: string | null = null;
  let oppositeDirectionBullet: string | null = null;
  if (
    sideA.tradesCount > 0 &&
    sideB.tradesCount > 0 &&
    sideA.tradesCount !== sideB.tradesCount
  ) {
    perTradeLine = `Per trade: ${nameB} ${formatBacktestSignedR(sideB.avgR)} vs ${nameA} ${formatBacktestSignedR(sideA.avgR)} (${nameB} took ${sideB.tradesCount} ${sideB.tradesCount === 1 ? 'trade' : 'trades'}, ${nameA} took ${sideA.tradesCount})`;
    const avgRDiff = round2(sideB.avgR - sideA.avgR);
    if (avgRDiff > 0.01 && rDiff < -0.01) {
      oppositeDirectionBullet = `${nameB} made more per trade (${formatBacktestSignedR(sideB.avgR)} vs ${formatBacktestSignedR(sideA.avgR)}) but took fewer trades.`;
    } else if (avgRDiff < -0.01 && rDiff > 0.01) {
      oppositeDirectionBullet = `${nameA} made more per trade (${formatBacktestSignedR(sideA.avgR)} vs ${formatBacktestSignedR(sideB.avgR)}) but took fewer trades.`;
    }
  }

  // Honest major-mistake sentence for Tile 3
  const focusMistakeSide =
    sideB.kind === 'real'
      ? sideB
      : sideA.kind === 'real'
        ? sideA
        : sideB.mistakeTagsCount >= sideA.mistakeTagsCount
          ? sideB
          : sideA;
  const honestMistakeLine =
    focusMistakeSide.tradesWithMajorMistakes > 0
      ? `${focusMistakeSide.tradesWithMajorMistakes} of ${focusMistakeSide.tradesCount} ${focusMistakeSide.shortRole.toLowerCase()} trades had major mistakes (${focusMistakeSide.mistakeTagsCount} ${focusMistakeSide.mistakeTagsCount === 1 ? 'tag' : 'tags'})`
      : focusMistakeSide.mistakeTagsCount > 0
        ? `${focusMistakeSide.mistakeTagsCount} minor mistake ${focusMistakeSide.mistakeTagsCount === 1 ? 'tag' : 'tags'} on ${focusMistakeSide.shortRole} (0 major)`
        : `0 major mistakes (${sideA.mistakeTagsCount} vs ${sideB.mistakeTagsCount} tags)`;

  // PHASE 2c: First tile becomes neutral beige "DAY RESULT" when one side did not trade
  let firstTile: CompareVerdictTile;
  if (oneSideDidNotTrade) {
    const activeIsA = sideBHasNoTrades;
    const activeName = activeIsA ? nameA : nameB;
    const silentName = activeIsA ? nameB : nameA;
    const activeSide = activeIsA ? sideA : sideB;
    const activeVal =
      mode === 'r'
        ? formatBacktestSignedR(activeSide.totalR)
        : formatBacktestSignedWholeDollar(activeIsA ? effUsdA : effUsdB);
    const silentVal = mode === 'r' ? '0R' : '$0';
    firstTile = {
      key: 'r-gap',
      label: 'Day result',
      value: `${activeName} ${activeVal} - ${silentName} ${silentVal}`,
      detail: `${silentName} did not trade`,
      tone: 'neutral',
      tooltip: `${silentName} had no trades on this day, so ${activeName}’s day result is shown neutrally instead of a red gap.`,
    };
  } else {
    firstTile = {
      key: 'r-gap',
      label: mode === 'r' ? 'R gap' : mode === 'scaled' ? 'Scaled $ gap' : '$ gap',
      value: primaryGapValue,
      detail:
        Math.abs(rDiff) < 0.01
          ? `${nameB} and ${nameA} tied`
          : `${nameB} is ${Math.abs(rDiff).toFixed(2)}R ${rDiff > 0 ? 'better' : 'worse'}`,
      tone: rDiff > 0.005 ? 'good' : rDiff < -0.005 ? 'bad' : 'equal',
      tooltip:
        mode === 'r'
          ? 'Difference in Total R (Side B minus Side A). Using R keeps accounts of different sizes fair.'
          : mode === 'scaled'
            ? `Shows Side B minus Side A with Practice scaled to Live 1R (${scaling.formulaText}).`
            : 'Raw dollar difference (Side B minus Side A) on each side’s own account size.',
    };
  }

  const verdictTiles: CompareVerdictTile[] = [
    firstTile,
    {
      key: 'trade-gap',
      label: 'Trade count gap',
      value:
        tradeDiff === 0
          ? 'Same (0)'
          : `${tradeDiff > 0 ? '+' : ''}${tradeDiff} ${Math.abs(tradeDiff) === 1 ? 'trade' : 'trades'}`,
      detail: `${nameA}: ${sideA.tradesCount} · ${nameB}: ${sideB.tradesCount}`,
      tone: 'neutral',
      tooltip:
        'Difference in number of trades taken (Side B minus Side A). Trade count is context, not good or bad by itself.',
    },
    {
      key: 'mistakes',
      label: 'Mistake tags',
      value:
        mistakeDiff === 0
          ? `Equal (${sideB.mistakeTagsCount})`
          : `${mistakeDiff > 0 ? '+' : ''}${mistakeDiff} ${Math.abs(mistakeDiff) === 1 ? 'tag' : 'tags'}`,
      detail: honestMistakeLine,
      tone: mistakeDiff < 0 ? 'good' : mistakeDiff > 0 ? 'bad' : 'equal',
      tooltip:
        'Total mistake tags (Side B minus Side A). Fewer mistake tags is better. Major tags include Revenge Trade, FOMO, Overleveraged, Broke Rules, Moved Stop Loss, and automatic Over Trading.',
    },
  ];

  // Trade-by-trade pairs (#1 vs #1, #2 vs #2, ...)
  const maxRows = Math.max(sideA.rows.length, sideB.rows.length);
  const pairs: CompareTradePair[] = Array.from({ length: maxRows }, (_, idx) => {
    const tradeA = sideA.rows[idx] || null;
    const tradeB = sideB.rows[idx] || null;
    let rDiffPair: number | null = null;
    let rDiffLabel = 'Unpaired';
    let tone: CompareTone = 'neutral';
    if (tradeA && tradeB) {
      rDiffPair = round2(tradeB.rResult - tradeA.rResult);
      if (Math.abs(rDiffPair) < 0.01) {
        rDiffLabel = 'Equal (0R)';
        tone = 'equal';
      } else {
        rDiffLabel = formatBacktestSignedR(rDiffPair);
        tone = rDiffPair > 0 ? 'good' : 'bad';
      }
    }
    const hasBothEntryCharts = Boolean(tradeA?.entryChart && tradeB?.entryChart);
    const hasAnyEntryChart = Boolean(tradeA?.entryChart || tradeB?.entryChart);

    return {
      index: idx + 1,
      tradeA,
      tradeB,
      rDiffBMinusA: rDiffPair,
      rDiffLabel,
      tone,
      hasAnyEntryChart,
      hasBothEntryCharts,
    };
  });

  let whyGapBullets: string[];
  let whyGapFootnote: string | null = null;
  if (oneSideDidNotTrade) {
    const activeIsA = sideBHasNoTrades;
    const activeName = activeIsA ? nameA : nameB;
    const silentName = activeIsA ? nameB : nameA;
    const activeSide = activeIsA ? sideA : sideB;
    whyGapBullets = [
      `${silentName} did not trade, so there is no gap to explain. ${activeName} took ${activeSide.tradesCount} ${activeSide.tradesCount === 1 ? 'trade' : 'trades'} (${formatBacktestSignedR(activeSide.totalR)}).`,
    ];
    if (
      activeSide.kind === 'attempt' &&
      activeSide.marketDate &&
      activeSide.doneOn &&
      activeSide.doneOn !== activeSide.marketDate
    ) {
      whyGapFootnote =
        'Practice replays older market days, so this is not a missed-profit number.';
    }
  } else {
    const baseBullets = buildWhyGapBullets(sideA, sideB);
    whyGapBullets = oppositeDirectionBullet
      ? [oppositeDirectionBullet, ...baseBullets].slice(0, 4)
      : baseBullets;
  }

  return {
    sideA,
    sideB,
    mode,
    modeDescription,
    scaling,
    verdictSentence,
    perTradeLine,
    verdictTiles,
    rows,
    pairs,
    whyGapBullets,
    whyGapFootnote,
    rVsUsdExplainer,
  };
}

// ============================================================================
// PERIOD COMPARE (WEEK | MONTH) — MATCHED BY CALENDAR DATE
// ============================================================================
export interface PeriodSideSummary {
  netR: number;
  netUsd: number;
  tradesCount: number;
  daysTraded: number;
  winDays: number;
  lossDays: number;
  noTradeDays: number;
  mistakeTags: number;
}

export interface PeriodCumulativePoint {
  date: string;
  shortDate: string;
  practiceDailyR: number;
  liveDailyR: number;
  practiceCumR: number;
  liveCumR: number;
  hasPracticeData: boolean;
  hasLiveData: boolean;
}

export interface PeriodCompareResult {
  period: 'week' | 'month';
  startDate: string;
  endDate: string;
  label: string;
  practice: PeriodSideSummary;
  live: PeriodSideSummary;
  points: PeriodCumulativePoint[];
  datesDiffer: boolean;
}

export function computePeriodCompare(params: {
  period: 'week' | 'month';
  startDate: string;
  endDate: string;
  label: string;
  symbol: string;
  backtestsMap: Record<string, BacktestRecord>;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
}): PeriodCompareResult {
  const {
    period,
    startDate,
    endDate,
    label,
    symbol,
    backtestsMap,
    daysMap,
    settings,
  } = params;

  const practice: PeriodSideSummary = {
    netR: 0,
    netUsd: 0,
    tradesCount: 0,
    daysTraded: 0,
    winDays: 0,
    lossDays: 0,
    noTradeDays: 0,
    mistakeTags: 0,
  };
  const live: PeriodSideSummary = {
    netR: 0,
    netUsd: 0,
    tradesCount: 0,
    daysTraded: 0,
    winDays: 0,
    lossDays: 0,
    noTradeDays: 0,
    mistakeTags: 0,
  };

  // Collect all calendar dates in [startDate, endDate] that have either practice or live data
  const practiceDateSet = new Set<string>();
  const liveDateSet = new Set<string>();
  const allDateSet = new Set<string>();

  for (const rec of Object.values(backtestsMap || {})) {
    if (rec.date < startDate || rec.date > endDate) continue;
    if (symbol !== 'ALL' && rec.symbol !== symbol) continue;
    const meaningful = (rec.data?.attempts || []).some(
      (a) => (a.trades?.length || 0) > 0 || isNoTradeAttempt(a)
    );
    if (meaningful) {
      practiceDateSet.add(rec.date);
      allDateSet.add(rec.date);
    }
  }

  for (const [dateIso, day] of Object.entries(daysMap || {})) {
    if (dateIso < startDate || dateIso > endDate) continue;
    if ((day.trades?.length || 0) > 0) {
      liveDateSet.add(dateIso);
      allDateSet.add(dateIso);
    }
  }

  const sortedDates = Array.from(allDateSet).sort();
  let practiceCumR = 0;
  let liveCumR = 0;
  const points: PeriodCumulativePoint[] = [];

  for (const dateIso of sortedDates) {
    // Practice day (Attempt 1 preferred for fair period compare; fallback to latest meaningful attempt)
    let pDayR = 0;
    let pDayUsd = 0;
    const key =
      symbol !== 'ALL' ? makeBacktestKey(dateIso, symbol) : null;
    const matchingRecs = key
      ? backtestsMap[key]
        ? [backtestsMap[key]]
        : []
      : Object.values(backtestsMap || {}).filter((r) => r.date === dateIso);

    let pHasTrades = false;
    let pIsNoTrade = false;

    for (const rec of matchingRecs) {
      const attempts = (rec.data?.attempts || [])
        .slice()
        .sort((a, b) => a.number - b.number);
      const tradingAtt = attempts.find((a) => (a.trades?.length || 0) > 0);
      if (tradingAtt) {
        pHasTrades = true;
        const tot = calculateAttemptTotals(tradingAtt);
        pDayR = round2(pDayR + tot.totalR);
        pDayUsd = round2(pDayUsd + tot.totalUsd);
        practice.tradesCount += tot.tradesCount;
        practice.mistakeTags += tot.mistakesCount;
      } else if (attempts.some((a) => isNoTradeAttempt(a))) {
        pIsNoTrade = true;
      }
    }

    if (pHasTrades) {
      practice.daysTraded += 1;
      if (pDayR > 0) practice.winDays += 1;
      else if (pDayR < 0) practice.lossDays += 1;
    } else if (pIsNoTrade) {
      practice.noTradeDays += 1;
    }
    practice.netR = round2(practice.netR + pDayR);
    practice.netUsd = round2(practice.netUsd + pDayUsd);

    // Live day
    let lDayR = 0;
    const dayRec = daysMap[dateIso];
    if (dayRec && (dayRec.trades?.length || 0) > 0) {
      const dayTot = calculateDayTotals(dayRec);
      lDayR = dayTot.totalR;
      live.daysTraded += 1;
      live.tradesCount += dayRec.trades.length;
      live.netR = round2(live.netR + dayTot.totalR);
      live.netUsd = round2(live.netUsd + dayTot.totalPnl);
      if (dayTot.totalR > 0) live.winDays += 1;
      else if (dayTot.totalR < 0) live.lossDays += 1;
      dayRec.trades.forEach((tr, idx) => {
        live.mistakeTags += getEffectiveTradeMistakes(
          tr,
          idx,
          dayRec,
          settings
        ).length;
      });
    }

    practiceCumR = round2(practiceCumR + pDayR);
    liveCumR = round2(liveCumR + lDayR);

    points.push({
      date: dateIso,
      shortDate: dateIso.slice(5),
      practiceDailyR: pDayR,
      liveDailyR: lDayR,
      practiceCumR,
      liveCumR,
      hasPracticeData: pHasTrades || pIsNoTrade,
      hasLiveData: Boolean(dayRec && (dayRec.trades?.length || 0) > 0),
    });
  }

  // Check if the set of practice market dates differs from live market dates
  let datesDiffer = false;
  if (practiceDateSet.size > 0 && liveDateSet.size > 0) {
    if (practiceDateSet.size !== liveDateSet.size) {
      datesDiffer = true;
    } else {
      for (const d of practiceDateSet) {
        if (!liveDateSet.has(d)) {
          datesDiffer = true;
          break;
        }
      }
    }
  } else if (practiceDateSet.size > 0 || liveDateSet.size > 0) {
    datesDiffer = practiceDateSet.size > 0 && liveDateSet.size === 0;
  }

  return {
    period,
    startDate,
    endDate,
    label,
    practice,
    live,
    points,
    datesDiffer,
  };
}
