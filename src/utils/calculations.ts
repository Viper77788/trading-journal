import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import { TradeEntry, MistakeTag, TradeChartAttachment } from '../types/trade';
import {
  getTodayDateISO,
  shiftDateISO,
  getWeekStartMondayISO,
  formatShortMonthDay,
} from './formatters';

export const MAJOR_MISTAKE_TAGS: MistakeTag[] = [
  'Over Trading',
  'Broke Rules',
  'Revenge Trade',
  'FOMO',
  'Moved Stop Loss',
  'Overleveraged',
];

export const MANUAL_MAJOR_MISTAKE_TAGS: MistakeTag[] = [
  'Broke Rules',
  'Revenge Trade',
  'FOMO',
  'Moved Stop Loss',
  'Overleveraged',
];

export const MINOR_MISTAKE_TAGS: MistakeTag[] = [
  'Early Exit',
  'Late Entry',
];

export function isMajorMistake(tag: MistakeTag): boolean {
  return MAJOR_MISTAKE_TAGS.includes(tag);
}

export function isMinorMistake(tag: MistakeTag): boolean {
  return MINOR_MISTAKE_TAGS.includes(tag);
}

export function getMaxRiskDollar(settings: AccountSettings): number {
  return (
    Math.round(((settings.accountSize * settings.maxRiskPercent) / 100) * 100) /
    100
  );
}

export function isTradeRiskViolated(
  trade: TradeEntry,
  settings: AccountSettings
): boolean {
  const maxRiskDollar = getMaxRiskDollar(settings);
  return (
    trade.riskPercent > settings.maxRiskPercent + 0.001 ||
    trade.riskAmount > maxRiskDollar + 0.01
  );
}

/**
 * Returns the effective max trades per day for a specific DayRecord.
 * Uses `day.maxTradesSnapshot` if present on a day with trades; otherwise falls back to `settings.maxTradesPerDay`.
 */
export function getDayMaxTradesLimit(
  day: DayRecord | undefined,
  settings: AccountSettings
): number {
  if (
    day &&
    typeof day.maxTradesSnapshot === 'number' &&
    day.maxTradesSnapshot >= 1 &&
    (day.trades?.length ?? 0) > 0
  ) {
    return day.maxTradesSnapshot;
  }
  return settings.maxTradesPerDay;
}

/**
 * Trade number N (1-based, i.e. tradeIndexZeroBased + 1) counts as an over-trade
 * when N is greater than the day's max trades limit (Â§1: derived only).
 */
export function isTradeOverLimit(
  tradeIndexZeroBased: number,
  day: DayRecord | undefined,
  settings: AccountSettings
): boolean {
  const limit = getDayMaxTradesLimit(day, settings);
  return tradeIndexZeroBased + 1 > limit;
}

export function getDayOverTradesCount(
  day: DayRecord | undefined,
  settings: AccountSettings
): number {
  if (!day || !day.trades) return 0;
  const limit = getDayMaxTradesLimit(day, settings);
  return Math.max(0, day.trades.length - limit);
}

/**
 * Subtract 20 points for the first over-trade and 10 more for every additional one.
 */
export function getOverTradingPenalty(extraTradesCount: number): number {
  if (extraTradesCount <= 0) return 0;
  return 20 + (extraTradesCount - 1) * 10;
}

/**
 * Returns the effective mistake tags for a trade at `tradeIndexZeroBased` (Â§1):
 * - "Over Trading" is AUTOMATIC ONLY (derived from trade order > maxTradesLimit, never read from stored `trade.mistakes`).
 * - Trades #1 to #maxLimit can never have "Over Trading".
 */
export function getEffectiveTradeMistakes(
  trade: TradeEntry,
  tradeIndexZeroBased: number,
  day: DayRecord | undefined,
  settings: AccountSettings
): MistakeTag[] {
  const userTags = (trade.mistakes || []).filter(
    (m): m is MistakeTag =>
      Boolean(m) && m !== 'None' && m !== 'Over Trading'
  );
  const overLimit = isTradeOverLimit(tradeIndexZeroBased, day, settings);
  if (overLimit) {
    return ['Over Trading', ...userTags];
  }
  return userTags;
}

export interface AutoSuggestedAudit {
  stuckToMaxTrades: boolean;
  respectedRiskCap: boolean;
  executedInAllowedWindows: boolean;
}

export function getAutoSuggestedAudit(
  day: DayRecord,
  settings: AccountSettings
): AutoSuggestedAudit {
  const trades = day.trades || [];
  const maxLimit = getDayMaxTradesLimit(day, settings);
  const stuckToMaxTrades = trades.length <= maxLimit;
  const respectedRiskCap = trades.every(
    (t) => !isTradeRiskViolated(t, settings)
  );
  const executedInAllowedWindows = trades.every(
    (t) => t.session === 'London' || t.session === 'NY'
  );

  return {
    stuckToMaxTrades,
    respectedRiskCap,
    executedInAllowedWindows,
  };
}

export function getEffectiveAuditAnswers(
  day: DayRecord,
  settings: AccountSettings
): AutoSuggestedAudit {
  const suggested = getAutoSuggestedAudit(day, settings);
  return {
    stuckToMaxTrades:
      day.audit.stuckToMaxTrades !== null
        ? day.audit.stuckToMaxTrades
        : suggested.stuckToMaxTrades,
    respectedRiskCap:
      day.audit.respectedRiskCap !== null
        ? day.audit.respectedRiskCap
        : suggested.respectedRiskCap,
    executedInAllowedWindows:
      day.audit.executedInAllowedWindows !== null
        ? day.audit.executedInAllowedWindows
        : suggested.executedInAllowedWindows,
  };
}

export function hasDayActivity(day: DayRecord | undefined): boolean {
  if (!day) return false;
  const checklistCount = [
    day.checklist?.checkedEconomicCalendar,
    day.checklist?.confirmedAllowedWindows,
    day.checklist?.mentalStateCalm,
  ].filter(Boolean).length;

  const hasManualAudit =
    day.audit?.stuckToMaxTrades !== null ||
    day.audit?.respectedRiskCap !== null ||
    day.audit?.executedInAllowedWindows !== null ||
    Boolean(day.audit?.emotions && day.audit.emotions.length > 0) ||
    Boolean(day.audit?.keyLesson && day.audit.keyLesson.trim().length > 0) ||
    Boolean(day.audit?.savedAt);

  return (
    Boolean(day.trades && day.trades.length > 0) ||
    checklistCount > 0 ||
    hasManualAudit
  );
}

export function isDayEmpty(day: DayRecord | undefined): boolean {
  return !hasDayActivity(day);
}

export type DayDisciplineStatus = 'green' | 'yellow' | 'red' | 'empty';

/**
 * Â§4: SCORE BREAKDOWN (tap to open)
 * The shared discipline score function returns a breakdown:
 * { total, rawTotal, base, items: [{ key, label, points, count, detail }] }
 * where `rawTotal` always equals `base` plus the sum of `items[i].points`,
 * and `total` is `Math.max(0, Math.min(100, rawTotal))`.
 */
export interface DisciplineScoreBreakdownItem {
  key: string;
  label: string;
  points: number; // <= 0 (e.g. -20, -5, 0)
  count: number;
  detail: string;
}

export interface DisciplineScoreBreakdown {
  total: number; // Clamped [0, 100]
  rawTotal: number; // Unclamped base + sum(items.points)
  base: number; // 100 on trade days
  items: DisciplineScoreBreakdownItem[];
}

export interface DayDisciplineEvaluation {
  status: DayDisciplineStatus;
  score: number;
  breakdown: DisciplineScoreBreakdown;
  ruleBreaksCount: number;
  smallMistakesCount: number;
  overTradesCount: number;
  overTradingPenalty: number;
  overTradingReason: string | null;
  maxTradesLimit: number;
  hasTrades: boolean;
  isEmpty: boolean;
}

/**
 * SINGLE SHARED SOURCE OF TRUTH FOR DISCIPLINE, SCORE BREAKDOWN & OVER-TRADING RULES (Â§1 & Â§4):
 * - Over-trading is derived only: Trade N > maxTradesLimit is an over-trade.
 *   First over-trade subtracts 20 points; each additional over-trade subtracts 10 more points.
 * - Every rule and cap is represented explicitly in `breakdown.items` so `base + sum(items.points) === rawTotal`,
 *   and `total === Math.max(0, Math.min(100, rawTotal))`.
 */
export function evaluateDayDiscipline(
  day: DayRecord | undefined,
  settings: AccountSettings
): DayDisciplineEvaluation {
  const maxTradesLimit = getDayMaxTradesLimit(day, settings);

  if (!day || isDayEmpty(day)) {
    return {
      status: 'empty',
      score: 0,
      breakdown: {
        total: 0,
        rawTotal: 0,
        base: 0,
        items: [],
      },
      ruleBreaksCount: 0,
      smallMistakesCount: 0,
      overTradesCount: 0,
      overTradingPenalty: 0,
      overTradingReason: null,
      maxTradesLimit,
      hasTrades: false,
      isEmpty: true,
    };
  }

  const trades = day.trades || [];
  const hasTrades = trades.length > 0;

  const checklistCount = [
    day.checklist.checkedEconomicCalendar,
    day.checklist.confirmedAllowedWindows,
    day.checklist.mentalStateCalm,
  ].filter(Boolean).length;

  const effectiveAudit = getEffectiveAuditAnswers(day, settings);

  const overTradesCount = Math.max(0, trades.length - maxTradesLimit);
  const overTradingPenalty = getOverTradingPenalty(overTradesCount);
  const overTradingReason =
    overTradesCount > 0
      ? `-${overTradingPenalty}: ${overTradesCount} extra ${
          overTradesCount === 1 ? 'trade' : 'trades'
        }`
      : null;

  // Count distinct major violations and minor mistakes across trades and review answers
  let majorMistakeTagsCount = 0;
  let smallMistakesCount = 0;
  let riskCapBrokenTradesCount = 0;
  let outsideSessionTradesCount = 0;

  trades.forEach((t) => {
    if (isTradeRiskViolated(t, settings)) {
      riskCapBrokenTradesCount += 1;
    }
    if (t.session === 'Outside') {
      outsideSessionTradesCount += 1;
    }
    const cleanManualTags = (t.mistakes || []).filter(
      (m): m is MistakeTag =>
        Boolean(m) && m !== 'None' && m !== 'Over Trading'
    );
    for (const m of cleanManualTags) {
      if (isMajorMistake(m)) {
        majorMistakeTagsCount += 1;
      } else if (isMinorMistake(m)) {
        smallMistakesCount += 1;
      }
    }
  });

  // Review answers marked No (count total No answers for display, and count extra major violations not already covered by trades)
  let reviewAnswersNoDisplayCount = 0;
  let extraReviewNoMajorViolations = 0;

  const hasExplicitOrTradeAudit =
    hasTrades ||
    day.audit.stuckToMaxTrades !== null ||
    day.audit.respectedRiskCap !== null ||
    day.audit.executedInAllowedWindows !== null;

  if (hasExplicitOrTradeAudit) {
    if (!effectiveAudit.stuckToMaxTrades) {
      reviewAnswersNoDisplayCount += 1;
      if (overTradesCount === 0) {
        extraReviewNoMajorViolations += 1;
      }
    }
    if (!effectiveAudit.respectedRiskCap) {
      reviewAnswersNoDisplayCount += 1;
      if (riskCapBrokenTradesCount === 0) {
        extraReviewNoMajorViolations += 1;
      }
    }
    if (!effectiveAudit.executedInAllowedWindows) {
      reviewAnswersNoDisplayCount += 1;
      if (outsideSessionTradesCount === 0) {
        extraReviewNoMajorViolations += 1;
      }
    }
  }

  const otherMajorViolationsCount =
    majorMistakeTagsCount +
    riskCapBrokenTradesCount +
    outsideSessionTradesCount +
    extraReviewNoMajorViolations;

  const ruleBreaksCount = overTradesCount + otherMajorViolationsCount;

  // Non-trade day with checklist/audit activity
  if (!hasTrades) {
    let baseNoTrade = Math.round((checklistCount / 3) * 100);
    if (
      checklistCount === 0 &&
      (day.audit.stuckToMaxTrades === true ||
        day.audit.respectedRiskCap === true ||
        day.audit.executedInAllowedWindows === true)
    ) {
      baseNoTrade = 85;
    } else if (checklistCount === 0 && ruleBreaksCount > 0) {
      baseNoTrade = 100;
    }

    const reviewDeduction =
      ruleBreaksCount > 0
        ? -(baseNoTrade - Math.min(75, baseNoTrade - ruleBreaksCount * 25))
        : 0;
    const rawNoTrade = baseNoTrade + reviewDeduction;
    const clampedNoTrade = Math.max(0, Math.min(100, rawNoTrade));

    const noTradeItems: DisciplineScoreBreakdownItem[] = [
      {
        key: 'checklist',
        label: `Checklist done: ${checklistCount} of 3`,
        points: 0,
        count: checklistCount,
        detail: `${checklistCount} of 3 pre-trade checks completed (no trades taken)`,
      },
      {
        key: 'review_no',
        label: `Review answers marked No: ${reviewAnswersNoDisplayCount}`,
        points: reviewDeduction,
        count: reviewAnswersNoDisplayCount,
        detail:
          reviewAnswersNoDisplayCount > 0
            ? `${reviewAnswersNoDisplayCount} end-of-day review answer(s) marked No`
            : 'All review answers respected',
      },
    ].sort((a, b) => a.points - b.points);

    return {
      status: ruleBreaksCount > 0 ? 'red' : 'empty',
      score: clampedNoTrade,
      breakdown: {
        total: clampedNoTrade,
        rawTotal: rawNoTrade,
        base: baseNoTrade,
        items: noTradeItems,
      },
      ruleBreaksCount,
      smallMistakesCount,
      overTradesCount,
      overTradingPenalty,
      overTradingReason,
      maxTradesLimit,
      hasTrades: false,
      isEmpty: false,
    };
  }

  // Trade day scoring rules (exact match to existing rules, decomposed into additive items from base = 100)
  const base = 100;
  const uncheckedChecklistCount = 3 - checklistCount;
  const checklistPoints = -(uncheckedChecklistCount * 5); // 0 to -15

  const avgDisciplineStars =
    trades.reduce((sum, t) => sum + (t.disciplineScore || 5), 0) /
    trades.length;
  const starDeductionAbs = Math.round(((5 - avgDisciplineStars) / 4) * 15);
  const starPoints = -starDeductionAbs;

  let runningScore = base + checklistPoints + starPoints;

  // Minor mistakes: -5 per tag (plus any cap to 95 - smallMistakesCount * 5 if checklist/stars were 0)
  let minorMistakePoints = 0;
  if (smallMistakesCount > 0) {
    const afterMinor = Math.min(
      runningScore - smallMistakesCount * 5,
      95 - smallMistakesCount * 5
    );
    minorMistakePoints = afterMinor - runningScore;
    runningScore = afterMinor;
  }

  // Other major violations: -25 per major violation (and score capped at <= 75 before over-trading penalty)
  const majorMistakesPoints = -(majorMistakeTagsCount * 25);
  const riskCapPoints = -(riskCapBrokenTradesCount * 25);
  const outsideSessionPoints = -(outsideSessionTradesCount * 25);
  let reviewNoPoints = -(extraReviewNoMajorViolations * 25);

  if (otherMajorViolationsCount > 0) {
    const rawAfterMajor =
      runningScore +
      majorMistakesPoints +
      riskCapPoints +
      outsideSessionPoints +
      reviewNoPoints;
    const cappedAfterMajor = Math.min(rawAfterMajor, 75);
    const capDiff = cappedAfterMajor - rawAfterMajor; // <= 0
    if (capDiff < 0) {
      // Fold any 75-cap difference into the active major violation item so base + sum(items) === rawTotal
      reviewNoPoints += capDiff;
    }
    runningScore = cappedAfterMajor;
  }

  const overTradingPoints = -overTradingPenalty;
  runningScore += overTradingPoints;

  const rawTotal = Math.round(runningScore);
  const total = Math.max(0, Math.min(100, rawTotal));

  const items: DisciplineScoreBreakdownItem[] = [
    {
      key: 'checklist',
      label: `Checklist done: ${checklistCount} of 3`,
      points: checklistPoints,
      count: uncheckedChecklistCount,
      detail:
        uncheckedChecklistCount === 0
          ? 'All 3 pre-trade checks ticked'
          : `${uncheckedChecklistCount} unchecked pre-trade item${uncheckedChecklistCount === 1 ? '' : 's'} (-5 each)`,
    },
    {
      key: 'over_trading',
      label: `Over-trading: ${overTradesCount} extra ${overTradesCount === 1 ? 'trade' : 'trades'}`,
      points: overTradingPoints,
      count: overTradesCount,
      detail:
        overTradesCount === 0
          ? `Stayed within ${maxTradesLimit}-trade daily limit`
          : `-20 for 1st extra trade, -10 for each additional`,
    },
    {
      key: 'major_mistakes',
      label: `Major mistakes: ${majorMistakeTagsCount} ${majorMistakeTagsCount === 1 ? 'tag' : 'tags'}`,
      points: majorMistakesPoints,
      count: majorMistakeTagsCount,
      detail:
        majorMistakeTagsCount === 0
          ? 'No major mistake tags logged'
          : '-25 pts per major mistake tag',
    },
    {
      key: 'minor_mistakes',
      label: `Minor mistakes: ${smallMistakesCount} ${smallMistakesCount === 1 ? 'tag' : 'tags'}`,
      points: minorMistakePoints,
      count: smallMistakesCount,
      detail:
        smallMistakesCount === 0
          ? 'No minor mistake tags logged'
          : '-5 pts per minor mistake tag',
    },
    {
      key: 'review_no',
      label: `Review answers marked No: ${reviewAnswersNoDisplayCount}`,
      points: reviewNoPoints,
      count: reviewAnswersNoDisplayCount,
      detail:
        reviewAnswersNoDisplayCount === 0
          ? 'All end-of-day review questions answered Yes'
          : reviewNoPoints === 0
            ? 'Already counted under trade deductions above'
            : `${extraReviewNoMajorViolations} unlogged rule break(s) marked No in review (-25 each)`,
    },
    {
      key: 'risk_cap',
      label: `Risk cap broken: ${riskCapBrokenTradesCount}`,
      points: riskCapPoints,
      count: riskCapBrokenTradesCount,
      detail:
        riskCapBrokenTradesCount === 0
          ? `All trades respected ${settings.maxRiskPercent}% risk limit`
          : `${riskCapBrokenTradesCount} trade(s) exceeded max risk limit (-25 each)`,
    },
    {
      key: 'outside_sessions',
      label: `Outside allowed sessions: ${outsideSessionTradesCount}`,
      points: outsideSessionPoints,
      count: outsideSessionTradesCount,
      detail:
        outsideSessionTradesCount === 0
          ? 'All trades taken in London or NY sessions'
          : `${outsideSessionTradesCount} trade(s) outside London/NY (-25 each)`,
    },
  ];

  if (starPoints < 0) {
    items.push({
      key: 'discipline_stars',
      label: `Trade discipline rating: ${avgDisciplineStars.toFixed(1)} / 5â˜…`,
      points: starPoints,
      count: trades.length,
      detail: 'Self-rated discipline stars across trades',
    });
  }

  // Sort largest deduction (most negative points) first (Â§4)
  items.sort((a, b) => a.points - b.points);

  let status: DayDisciplineStatus = 'green';
  if (ruleBreaksCount > 0 || overTradesCount > 0) {
    status = 'red';
  } else if (smallMistakesCount > 0) {
    status = 'yellow';
  } else {
    status = 'green';
  }

  return {
    status,
    score: total,
    breakdown: {
      total,
      rawTotal,
      base,
      items,
    },
    ruleBreaksCount,
    smallMistakesCount,
    overTradesCount,
    overTradingPenalty,
    overTradingReason,
    maxTradesLimit,
    hasTrades: true,
    isEmpty: false,
  };
}

export function calculateDailyDisciplineScore(
  day: DayRecord,
  settings: AccountSettings
): number {
  return evaluateDayDiscipline(day, settings).score;
}

/**
 * Â§1: Single shared source of truth for an individual trade's R multiple (rounded to 2 decimal places).
 * Every day, week, and last-week R total is strictly the sum of each trade's own `calculateTradeR(trade)`.
 */
export function calculateTradeR(
  trade: Pick<TradeEntry, 'outcome' | 'riskAmount'>
): number {
  const risk = Number(trade.riskAmount) || 0;
  if (risk <= 0) return 0;
  const outcome = Number(trade.outcome) || 0;
  return Math.round((outcome / risk) * 100) / 100;
}

export function calculateTradesTotalR(
  trades: Array<Pick<TradeEntry, 'outcome' | 'riskAmount'>>
): number {
  if (!trades || trades.length === 0) return 0;
  const sum = trades.reduce((acc, t) => acc + calculateTradeR(t), 0);
  return Math.round(sum * 100) / 100;
}

export function calculateDayTotals(day: DayRecord) {
  const trades = day.trades || [];
  const totalPnl = trades.reduce((sum, t) => sum + (Number(t.outcome) || 0), 0);
  const totalRiskDollar = trades.reduce(
    (sum, t) => sum + (Number(t.riskAmount) || 0),
    0
  );
  const totalR = calculateTradesTotalR(trades);

  return {
    totalPnl: Math.round(totalPnl * 100) / 100,
    totalRiskDollar: Math.round(totalRiskDollar * 100) / 100,
    totalR,
  };
}

/**
 * Â§5: Returns the most recent non-empty "Lesson for tomorrow" (`audit.keyLesson`)
 * from a date strictly BEFORE `currentDateIso` (not only yesterday).
 */
export function getLatestEarlierLesson(
  daysMap: Record<string, DayRecord>,
  currentDateIso: string
): { date: string; lesson: string } | null {
  const earlierDatesDesc = Object.keys(daysMap)
    .filter((d) => d < currentDateIso)
    .sort()
    .reverse();

  for (const dateIso of earlierDatesDesc) {
    const text = (daysMap[dateIso]?.audit?.keyLesson || '').trim();
    if (text.length > 0) {
      return { date: dateIso, lesson: text };
    }
  }
  return null;
}

/**
 * Â§6: CLEAN vs RULE-BROKEN TRADES P&L (History)
 * Shared trade classifier:
 * - 'rule-broken': has any major mistake tag (Broke Rules, Revenge Trade, FOMO, Moved Stop Loss, Overleveraged,
 *   and automatic Over Trading) OR its risk is above the risk cap (percent or dollars) OR outside allowed session.
 * - 'small-mistake': has only minor tags (Early Exit, Late Entry) and no major tag / risk violation.
 * - 'clean': no tags or "None", risk within cap, and within the trade limit.
 */
export type TradeRuleClassification = 'clean' | 'small-mistake' | 'rule-broken';

export function classifyTradeCompliance(
  trade: TradeEntry,
  tradeIndexZeroBased: number,
  day: DayRecord | undefined,
  settings: AccountSettings
): TradeRuleClassification {
  const effectiveTags = getEffectiveTradeMistakes(
    trade,
    tradeIndexZeroBased,
    day,
    settings
  );
  const riskViolated = isTradeRiskViolated(trade, settings);
  const overLimit = isTradeOverLimit(tradeIndexZeroBased, day, settings);
  const hasMajorTag = effectiveTags.some((tag) => isMajorMistake(tag));

  if (hasMajorTag || riskViolated || overLimit || trade.session === 'Outside') {
    return 'rule-broken';
  }

  const hasMinorTag = effectiveTags.some((tag) => isMinorMistake(tag));
  if (hasMinorTag) {
    return 'small-mistake';
  }

  return 'clean';
}

export type RulesVsResultsPeriod = 'this-month' | 'last-30-days' | 'all-time';

export interface ClassifiedTradeItem {
  date: string;
  trade: TradeEntry;
  tradeIndex: number;
  classification: TradeRuleClassification;
  effectiveTags: MistakeTag[];
  rMultiple: number;
}

export interface RulesVsResultsGroupStats {
  group: TradeRuleClassification;
  label: string;
  tradesCount: number;
  wins: number;
  losses: number;
  winRate: number;
  totalPnl: number;
  avgPnl: number;
  totalR: number;
  trades: ClassifiedTradeItem[];
}

export interface RulesVsResultsComparison {
  period: RulesVsResultsPeriod;
  clean: RulesVsResultsGroupStats;
  smallMistake: RulesVsResultsGroupStats;
  ruleBroken: RulesVsResultsGroupStats;
  cleanDaysCount: number;
  cleanDaysPnl: number;
  ruleBrokenDaysCount: number;
  ruleBrokenDaysPnl: number;
  summarySentence: string;
}

function formatWholeDollarsAbs(val: number): string {
  return `$${Math.round(Math.abs(val)).toLocaleString('en-US')}`;
}

function formatWholeDollarsSigned(val: number): string {
  const rounded = Math.round(val);
  if (rounded > 0) return `+$${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  return '$0';
}

export function computeRulesVsResults(
  daysMap: Record<string, DayRecord>,
  settings: AccountSettings,
  period: RulesVsResultsPeriod,
  referenceDateIso?: string
): RulesVsResultsComparison {
  const todayIso = referenceDateIso || getTodayDateISO();
  const currentMonthPrefix = todayIso.slice(0, 7); // YYYY-MM
  const thirtyDaysAgoIso = shiftDateISO(todayIso, -29);

  const sortedDates = Object.keys(daysMap)
    .sort()
    .filter((dateIso) => {
      if (period === 'this-month') {
        return dateIso.startsWith(currentMonthPrefix);
      }
      if (period === 'last-30-days') {
        return dateIso >= thirtyDaysAgoIso && dateIso <= todayIso;
      }
      return true;
    });

  const makeEmptyGroup = (
    group: TradeRuleClassification,
    label: string
  ): RulesVsResultsGroupStats => ({
    group,
    label,
    tradesCount: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    totalPnl: 0,
    avgPnl: 0,
    totalR: 0,
    trades: [],
  });

  const groups: Record<TradeRuleClassification, RulesVsResultsGroupStats> = {
    clean: makeEmptyGroup('clean', 'Clean'),
    'small-mistake': makeEmptyGroup('small-mistake', 'Small mistakes'),
    'rule-broken': makeEmptyGroup('rule-broken', 'Rule-broken'),
  };

  let cleanDaysCount = 0;
  let cleanDaysPnl = 0;
  let ruleBrokenDaysCount = 0;
  let ruleBrokenDaysPnl = 0;

  for (const dateIso of sortedDates) {
    const day = daysMap[dateIso];
    if (!day || !day.trades || day.trades.length === 0) continue;

    const dayEval = evaluateDayDiscipline(day, settings);
    const { totalPnl: dayPnl } = calculateDayTotals(day);

    if (dayEval.status === 'green') {
      cleanDaysCount += 1;
      cleanDaysPnl += dayPnl;
    } else if (dayEval.status === 'red') {
      ruleBrokenDaysCount += 1;
      ruleBrokenDaysPnl += dayPnl;
    }

    day.trades.forEach((trade, idx) => {
      const classification = classifyTradeCompliance(
        trade,
        idx,
        day,
        settings
      );
      const effectiveTags = getEffectiveTradeMistakes(
        trade,
        idx,
        day,
        settings
      );
      const outcome = Number(trade.outcome) || 0;
      const rMultiple = calculateTradeR(trade);

      const bucket = groups[classification];
      bucket.tradesCount += 1;
      if (outcome > 0) bucket.wins += 1;
      else if (outcome < 0) bucket.losses += 1;
      bucket.totalPnl += outcome;
      bucket.totalR += rMultiple;
      bucket.trades.push({
        date: dateIso,
        trade,
        tradeIndex: idx,
        classification,
        effectiveTags,
        rMultiple,
      });
    });
  }

  for (const bucket of Object.values(groups)) {
    bucket.totalPnl = Math.round(bucket.totalPnl * 100) / 100;
    bucket.totalR = Math.round(bucket.totalR * 100) / 100;
    bucket.avgPnl =
      bucket.tradesCount > 0
        ? Math.round((bucket.totalPnl / bucket.tradesCount) * 100) / 100
        : 0;
    bucket.winRate =
      bucket.tradesCount > 0
        ? Math.round((bucket.wins / bucket.tradesCount) * 1000) / 10
        : 0;
    // Sort trades newest first
    bucket.trades.sort((a, b) =>
      a.date === b.date
        ? b.tradeIndex - a.tradeIndex
        : b.date.localeCompare(a.date)
    );
  }

  const clean = groups.clean;
  const smallMistake = groups['small-mistake'];
  const ruleBroken = groups['rule-broken'];

  let summarySentence = '';
  if (clean.tradesCount < 5 || ruleBroken.tradesCount < 5) {
    summarySentence = `Need 5 trades in each group for a reliable comparison (clean: ${clean.tradesCount}, rule-broken: ${ruleBroken.tradesCount})`;
  } else if (ruleBroken.totalPnl < 0 && clean.totalPnl >= 0) {
    summarySentence = `Rule-broken trades lost ${formatWholeDollarsAbs(
      ruleBroken.totalPnl
    )} while clean trades made ${formatWholeDollarsSigned(
      clean.totalPnl
    )}. Your rule breaks cost you money.`;
  } else if (ruleBroken.totalPnl > clean.totalPnl) {
    summarySentence = `Rule-broken trades made ${formatWholeDollarsSigned(
      ruleBroken.totalPnl
    )} (${ruleBroken.wins} ${
      ruleBroken.wins === 1 ? 'win' : 'wins'
    } in ${ruleBroken.tradesCount} trades) vs ${formatWholeDollarsSigned(
      clean.totalPnl
    )} on clean trades â€” short-term variance can reward bad habits.`;
  } else {
    summarySentence = `Clean trades made ${formatWholeDollarsSigned(
      clean.totalPnl
    )} (${clean.winRate.toFixed(
      0
    )}% win rate) compared with ${formatWholeDollarsSigned(
      ruleBroken.totalPnl
    )} on rule-broken trades.`;
  }

  return {
    period,
    clean,
    smallMistake,
    ruleBroken,
    cleanDaysCount,
    cleanDaysPnl: Math.round(cleanDaysPnl * 100) / 100,
    ruleBrokenDaysCount,
    ruleBrokenDaysPnl: Math.round(ruleBrokenDaysPnl * 100) / 100,
    summarySentence,
  };
}

/**
 * Returns the 4 most recently traded pairs for one-tap entry in the Add Trade modal.
 */
export function getRecentTradedPairs(
  daysMap: Record<string, DayRecord>,
  currentDay?: DayRecord
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushPair = (raw?: string) => {
    const cleaned = (raw || '').trim().toUpperCase();
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    result.push(cleaned);
  };

  if (currentDay?.trades) {
    for (let i = currentDay.trades.length - 1; i >= 0; i--) {
      pushPair(currentDay.trades[i].asset);
      if (result.length >= 4) return result;
    }
  }

  const sortedDatesDesc = Object.keys(daysMap).sort().reverse();
  for (const d of sortedDatesDesc) {
    const trades = daysMap[d]?.trades || [];
    for (let i = trades.length - 1; i >= 0; i--) {
      pushPair(trades[i].asset);
      if (result.length >= 4) return result;
    }
  }

  const defaults = ['XAUUSD', 'EURUSD', 'GBPUSD', 'NAS100'];
  for (const def of defaults) {
    pushPair(def);
    if (result.length >= 4) break;
  }

  return result;
}

export interface DashboardAnalytics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  netPnl: number;
  avgSetupQuality: number;
  avgDisciplineScore: number;
  avgRealRewardToRisk: number;
  totalRuleViolations: number;
  totalSmallMistakes: number;
  overTradingDaysCount: number;
  totalOverTradesCount: number;
  weeklyOverTradesCount: number;
  tradesWithoutFullChecksCount: number;
  currentDisciplineStreak: number;
  bestDisciplineStreak: number;
  cleanDaysCount: number;
  almostDaysCount: number;
  ruleBrokenDaysCount: number;
  activeTradingDaysCount: number;
  equityCurve: Array<{
    date: string;
    dailyPnl: number;
    cumulativePnl: number;
    balance: number;
    disciplineScore: number;
  }>;
  mistakeChartData: Array<{ name: string; count: number; isMinor: boolean }>;
  emotionChartData: Array<{ name: string; value: number; percent: number }>;
  daySummaries: Array<{
    date: string;
    pnl: number;
    tradesCount: number;
    disciplineScore: number;
    ruleBreaksCount: number;
    smallMistakesCount: number;
    overTradesCount: number;
    status: DayDisciplineStatus;
  }>;
}

export function computeDashboardAnalytics(
  daysMap: Record<string, DayRecord>,
  settings: AccountSettings
): DashboardAnalytics {
  const sortedDates = Object.keys(daysMap).sort();

  let totalTrades = 0;
  let wins = 0;
  let losses = 0;
  let netPnl = 0;
  let setupQualitySum = 0;
  let disciplineScoreSum = 0;
  let activeDaysCount = 0;
  let totalRuleViolations = 0;
  let totalSmallMistakes = 0;
  let overTradingDaysCount = 0;
  let totalOverTradesCount = 0;
  let tradesWithoutFullChecksCount = 0;
  let cleanDaysCount = 0;
  let almostDaysCount = 0;
  let ruleBrokenDaysCount = 0;
  let winRSum = 0;
  let winRCount = 0;

  const mistakeCounts: Record<string, number> = {};
  const emotionCounts: Record<string, number> = {};

  const equityCurve: DashboardAnalytics['equityCurve'] = [];
  const daySummaries: DashboardAnalytics['daySummaries'] = [];

  let runningPnl = 0;
  let currentStreak = 0;
  let bestStreak = 0;

  const overTradesByDate: Record<string, number> = {};

  for (const date of sortedDates) {
    const day = daysMap[date];
    if (!day) continue;

    const trades = day.trades || [];
    const evalResult = evaluateDayDiscipline(day, settings);
    const { totalPnl } = calculateDayTotals(day);

    // Â§2c: Count of trades taken without full 3 of 3 pre-trade checks
    const currentChecklistCount = [
      day.checklist?.checkedEconomicCalendar,
      day.checklist?.confirmedAllowedWindows,
      day.checklist?.mentalStateCalm,
    ].filter(Boolean).length;
    const checksAtTradeTime =
      typeof day.checklistSnapshotAtFirstTrade === 'number'
        ? Math.min(currentChecklistCount, day.checklistSnapshotAtFirstTrade)
        : currentChecklistCount;

    if (trades.length > 0 && checksAtTradeTime < 3) {
      tradesWithoutFullChecksCount += trades.length;
    }

    // Â§1: Over-trading count is strictly derived from trade order > maxTradesLimit
    const dayOverTradeInstances = evalResult.overTradesCount;
    const dayHasOverTrading = dayOverTradeInstances > 0;

    trades.forEach((t, idx) => {
      totalTrades += 1;
      setupQualitySum += t.setupQuality || 0;

      if (t.outcome > 0) {
        wins += 1;
        if (t.riskAmount > 0) {
          winRSum += t.outcome / t.riskAmount;
          winRCount += 1;
        }
      } else if (t.outcome < 0) {
        losses += 1;
      }

      const effectiveMistakes = getEffectiveTradeMistakes(
        t,
        idx,
        day,
        settings
      );

      for (const m of effectiveMistakes) {
        if (m && m !== 'None') {
          mistakeCounts[m] = (mistakeCounts[m] || 0) + 1;
        }
      }
    });

    if (dayHasOverTrading) {
      overTradingDaysCount += 1;
      totalOverTradesCount += dayOverTradeInstances;
      overTradesByDate[date] = dayOverTradeInstances;
    }

    for (const em of day.audit.emotions || []) {
      emotionCounts[em] = (emotionCounts[em] || 0) + 1;
    }

    if (trades.length > 0) {
      activeDaysCount += 1;
      disciplineScoreSum += evalResult.score;
      netPnl += totalPnl;
      runningPnl += totalPnl;
      totalRuleViolations += evalResult.ruleBreaksCount;
      totalSmallMistakes += evalResult.smallMistakesCount;

      if (evalResult.status === 'red') {
        ruleBrokenDaysCount += 1;
        currentStreak = 0; // Major rule break (including any over-trade) resets the streak
      } else if (evalResult.status === 'yellow') {
        almostDaysCount += 1;
        currentStreak += 1;
        if (currentStreak > bestStreak) bestStreak = currentStreak;
      } else {
        cleanDaysCount += 1;
        currentStreak += 1;
        if (currentStreak > bestStreak) bestStreak = currentStreak;
      }

      equityCurve.push({
        date,
        dailyPnl: Math.round(totalPnl * 100) / 100,
        cumulativePnl: Math.round(runningPnl * 100) / 100,
        balance: Math.round((settings.accountSize + runningPnl) * 100) / 100,
        disciplineScore: evalResult.score,
      });

      daySummaries.push({
        date,
        pnl: Math.round(totalPnl * 100) / 100,
        tradesCount: trades.length,
        disciplineScore: evalResult.score,
        ruleBreaksCount: evalResult.ruleBreaksCount,
        smallMistakesCount: evalResult.smallMistakesCount,
        overTradesCount: dayOverTradeInstances,
        status: evalResult.status,
      });
    } else if (hasDayActivity(day)) {
      daySummaries.push({
        date,
        pnl: 0,
        tradesCount: 0,
        disciplineScore: evalResult.score,
        ruleBreaksCount: evalResult.ruleBreaksCount,
        smallMistakesCount: evalResult.smallMistakesCount,
        overTradesCount: 0,
        status: 'empty',
      });
    }
  }

  // Calculate weekly count of over-trades (7-day window ending on latest active date or today)
  let weeklyOverTradesCount = 0;
  const activeDatesWithTrades = sortedDates.filter(
    (d) => (daysMap[d]?.trades?.length ?? 0) > 0
  );
  if (activeDatesWithTrades.length > 0) {
    const anchorDateIso =
      activeDatesWithTrades[activeDatesWithTrades.length - 1];
    const [ay, am, ad] = anchorDateIso.split('-').map(Number);
    const anchorMs = Date.UTC(ay || 2026, (am || 1) - 1, ad || 1);
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    for (const [dateIso, count] of Object.entries(overTradesByDate)) {
      const [dy, dm, dd] = dateIso.split('-').map(Number);
      const dtMs = Date.UTC(dy || 2026, (dm || 1) - 1, dd || 1);
      if (anchorMs - dtMs >= 0 && anchorMs - dtMs < sevenDaysMs) {
        weeklyOverTradesCount += count;
      }
    }
    if (weeklyOverTradesCount === 0 && totalOverTradesCount > 0) {
      weeklyOverTradesCount = totalOverTradesCount;
    }
  }

  const winRate =
    totalTrades > 0 ? Math.round((wins / totalTrades) * 1000) / 10 : 0;
  const avgSetupQuality =
    totalTrades > 0 ? Math.round((setupQualitySum / totalTrades) * 10) / 10 : 0;
  const avgDisciplineScore =
    activeDaysCount > 0
      ? Math.round(disciplineScoreSum / activeDaysCount)
      : 0;
  const avgRealRewardToRisk =
    winRCount > 0 ? Math.round((winRSum / winRCount) * 100) / 100 : 2.0;

  const mistakeChartData = Object.entries(mistakeCounts)
    .map(([name, count]) => ({
      name,
      count,
      isMinor: isMinorMistake(name as MistakeTag),
    }))
    .sort((a, b) => b.count - a.count);

  const totalEmotionCount = Object.values(emotionCounts).reduce(
    (s, v) => s + v,
    0
  );
  const emotionChartData = Object.entries(emotionCounts)
    .map(([name, value]) => ({
      name,
      value,
      percent:
        totalEmotionCount > 0
          ? Math.round((value / totalEmotionCount) * 100)
          : 0,
    }))
    .sort((a, b) => b.value - a.value);

  return {
    totalTrades,
    wins,
    losses,
    winRate,
    netPnl: Math.round(netPnl * 100) / 100,
    avgSetupQuality,
    avgDisciplineScore,
    avgRealRewardToRisk,
    totalRuleViolations,
    totalSmallMistakes,
    overTradingDaysCount,
    totalOverTradesCount,
    weeklyOverTradesCount,
    tradesWithoutFullChecksCount,
    currentDisciplineStreak: currentStreak,
    bestDisciplineStreak: bestStreak,
    cleanDaysCount,
    almostDaysCount,
    ruleBrokenDaysCount,
    activeTradingDaysCount: activeDaysCount,
    equityCurve,
    mistakeChartData,
    emotionChartData,
    daySummaries,
  };
}

// ============================================================================
// WEEKLY REVIEW ANALYTICS (Â§2 - Â§12: Shared Discipline, Over-Trading & Compliance)
// ============================================================================

export const WEEKDAY_SHORT_NAMES = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;

export type WeekdayShortName = (typeof WEEKDAY_SHORT_NAMES)[number];

export interface WeekTradeInstance {
  date: string;
  weekdayIdx: number; // 0=Mon .. 6=Sun
  weekdayShort: WeekdayShortName;
  trade: TradeEntry;
  tradeIndex: number; // 0-based index within that day
  effectiveTags: MistakeTag[];
  classification: TradeRuleClassification;
  rMultiple: number;
  dayChecksDone: number;
}

export interface WeekDayStripItem {
  dateIso: string;
  weekdayIdx: number;
  weekdayShort: WeekdayShortName;
  dayNum: number;
  status: DayDisciplineStatus;
  isEmpty: boolean;
  hasTrades: boolean;
  tradesCount: number;
  maxTradesLimit: number;
  overTradesCount: number;
  pnl: number;
  totalR: number;
  disciplineScore: number;
  ruleBreaksCount: number;
  smallMistakesCount: number;
  topMistakes: Array<{ tag: MistakeTag; count: number; isMinor: boolean }>;
  chartsCount: number;
  isBestDay: boolean;
  isWorstDay: boolean;
}

export interface WeekMistakeRow {
  tag: MistakeTag;
  isMinor: boolean;
  tradesCount: number;
  prevWeekTradesCount: number;
  deltaVsLastWeek: number;
  daysOccurred: WeekdayShortName[];
  dayIndices: number[];
  lostAmount: number; // <= 0, sum of losing trades with this tag (Â§4)
  lostAbs: number; // >= 0, magnitude of losing trades with this tag (Â§4)
  wonAmount: number; // >= 0, sum of winning trades with this tag (Â§4)
  totalPnl: number; // Net P&L = lostAmount + wonAmount
  totalR: number;
  isRepeated: boolean; // >= 2 trades
  isDailyHabit: boolean; // >= 3 different days
  isMostRepeated: boolean;
  isMostCostly: boolean; // highest lostAbs > 0 (Â§4)
  trades: WeekTradeInstance[];
  chartsCount: number;
}

export interface WeekEmotionRow {
  emotion: string;
  daysCount: number;
  avgPnl: number;
  avgScore: number;
  hasEnoughData: boolean; // >= 3 days
}

export interface WeekInsightBullet {
  id: string;
  icon: 'repeat' | 'revenge' | 'overtrade' | 'best' | 'rules' | 'checklist';
  tone: 'red' | 'yellow' | 'green' | 'neutral';
  text: string;
}

export interface WeekLessonNoteItem {
  id: string;
  date: string;
  weekdayShort: WeekdayShortName;
  kind: 'daily-lesson' | 'trade-note' | 'review-note';
  text: string;
  tradeNumber?: number;
  asset?: string;
  outcome?: number;
  tags?: MistakeTag[];
}

export interface WeekChartReviewGroup {
  date: string;
  weekdayShort: WeekdayShortName;
  trade: TradeEntry;
  tradeIndex: number;
  classification: TradeRuleClassification;
  effectiveTags: MistakeTag[];
  rMultiple: number;
  isPriorityReview: boolean; // rule-broken OR losing trade
  charts: TradeChartAttachment[];
}

export interface WeekSessionBreakdown {
  session: 'London' | 'NY' | 'Outside';
  label: string;
  tradesCount: number;
  wins: number;
  losses: number;
  winRate: number;
  ruleBrokenCount: number;
  totalPnl: number;
  topMistakes: Array<{ tag: MistakeTag; count: number; isMinor: boolean }>;
}

export interface WeekSummaryMetrics {
  netPnl: number;
  totalR: number;
  tradesCount: number;
  wins: number;
  losses: number;
  winRate: number;
  avgDisciplineScore: number;
  activeDaysCount: number;
  cleanDaysCount: number;
  almostDaysCount: number;
  ruleBrokenDaysCount: number;
  overTradesCount: number;
  overTradesPnl: number;
  overTradedDays: WeekdayShortName[];
  ruleBreaksViolationsCount: number;
  smallMistakesCount: number;
  tradesWithoutFullChecksCount: number;
  tradesWithoutFullChecksPnl: number;
  dailyMaxLimit: number;
}

export interface WeekAnalytics {
  weekStartIso: string; // Monday YYYY-MM-DD
  weekEndIso: string; // Sunday YYYY-MM-DD
  prevWeekStartIso: string;
  isCurrentWeek: boolean;
  isFutureWeek: boolean;
  hasAnyTrades: boolean;
  hasPrevWeekData: boolean;
  summary: WeekSummaryMetrics;
  prevSummary: WeekSummaryMetrics;
  daysStrip: WeekDayStripItem[];
  mistakeRows: WeekMistakeRow[];
  mistakeCountChartData: Array<{
    name: string;
    rowLabel: string;
    count: number;
    totalPnl: number;
    wholeDollarPnl: number;
    isMinor: boolean;
  }>;
  mistakeCostChartData: Array<{
    name: string;
    rowLabel: string;
    count: number;
    totalPnl: number;
    wholeDollarPnl: number;
    isMinor: boolean;
  }>;
  mistakesByDayChartData: Array<{
    day: WeekdayShortName;
    dateIso: string;
    major: number;
    small: number;
    total: number;
  }>;
  sessionBreakdown: WeekSessionBreakdown[];
  rulesVsResults: RulesVsResultsComparison;
  equityCurveByTrade: Array<{
    label: string;
    tradeLabel: string;
    date: string;
    weekdayShort: WeekdayShortName;
    isFirstTradeOfDay: boolean;
    pnl: number;
    cumulativePnl: number;
  }>;
  equityCurveByDay: Array<{
    day: WeekdayShortName;
    date: string;
    dailyPnl: number;
    cumulativePnl: number;
  }>;
  disciplineScoreByDay: Array<{
    day: WeekdayShortName;
    date: string;
    score: number;
    status: DayDisciplineStatus;
  }>;
  worstLosingSequence: {
    maxConsecutiveLosses: number;
    lossesWithNextTrade: number;
    nextTradeRuleBrokenCount: number;
    nextTradeRevengeTagCount: number;
    summaryLine: string;
  };
  feelings: WeekEmotionRow[];
  autoInsights: WeekInsightBullet[];
  lessonsAndNotes: WeekLessonNoteItem[];
  priorityChartGroups: WeekChartReviewGroup[];
  allWeekChartGroups: WeekChartReviewGroup[];
  totalChartsInWeek: number;
  quickPickNextWeekRules: string[];
  suggestedFocusForNextWeek: {
    tag: MistakeTag;
    lostAbs: number;
    tradesCount: number;
    suggestedRule: string;
    isMinor: boolean;
    lostAmount: number;
    wonAmount: number;
    netPnl: number;
  } | null;
}

export function getWeekDatesFromMonday(weekStartMondayIso: string): string[] {
  const mon = getWeekStartMondayISO(weekStartMondayIso);
  return Array.from({ length: 7 }, (_, i) => shiftDateISO(mon, i));
}

export function getLatestWeekWithTradesISO(
  daysMap: Record<string, DayRecord>
): string | null {
  const tradeDatesDesc = Object.keys(daysMap)
    .filter((d) => (daysMap[d]?.trades?.length ?? 0) > 0)
    .sort()
    .reverse();

  if (tradeDatesDesc.length === 0) return null;
  return getWeekStartMondayISO(tradeDatesDesc[0]);
}

/**
 * Â§11: "THIS WEEK'S FOCUS" on TODAY:
 * Returns the "ONE rule for next week" written in the PREVIOUS week relative to `selectedDateIso`'s week.
 */
export function getThisWeeksFocusFromPrevWeek(
  settings: AccountSettings,
  selectedDateIso: string
): {
  prevWeekStartIso: string;
  currentWeekStartIso: string;
  ruleText: string;
  titleLabel: string;
} | null {
  const currentWeekStartIso = getWeekStartMondayISO(selectedDateIso);
  const prevWeekStartIso = shiftDateISO(currentWeekStartIso, -7);
  const entry = settings.weeklyReviews?.[prevWeekStartIso];
  const ruleText = (entry?.nextRule || '').trim();
  if (!ruleText) return null;

  return {
    prevWeekStartIso,
    currentWeekStartIso,
    ruleText,
    titleLabel: `This week's focus (from Week of ${formatShortMonthDay(prevWeekStartIso)})`,
  };
}

function computeSingleWeekRaw(
  weekStartIso: string,
  daysMap: Record<string, DayRecord>,
  settings: AccountSettings
) {
  const monIso = getWeekStartMondayISO(weekStartIso);
  const weekDates = getWeekDatesFromMonday(monIso);

  let netPnl = 0;
  let totalR = 0;
  let tradesCount = 0;
  let wins = 0;
  let losses = 0;
  let disciplineScoreSum = 0;
  let activeDaysCount = 0;
  let cleanDaysCount = 0;
  let almostDaysCount = 0;
  let ruleBrokenDaysCount = 0;
  let overTradesCount = 0;
  let overTradesPnl = 0;
  const overTradedDays: WeekdayShortName[] = [];
  let ruleBreaksViolationsCount = 0;
  let smallMistakesCount = 0;
  let tradesWithoutFullChecksCount = 0;
  let tradesWithoutFullChecksPnl = 0;

  const allTradesChronological: WeekTradeInstance[] = [];
  const mistakeCountMap: Record<string, number> = {};
  const mistakeTradesMap: Record<string, WeekTradeInstance[]> = {};
  const mistakeDaysSetMap: Record<string, Set<number>> = {};

  const daysStrip: WeekDayStripItem[] = [];
  const weekDaysRecordSubset: Record<string, DayRecord> = {};

  weekDates.forEach((dateIso, weekdayIdx) => {
    const weekdayShort = WEEKDAY_SHORT_NAMES[weekdayIdx];
    const dayNum = Number(dateIso.split('-')[2]) || 1;
    const day = daysMap[dateIso];
    if (day) {
      weekDaysRecordSubset[dateIso] = day;
    }

    const evalRes = evaluateDayDiscipline(day, settings);
    const { totalPnl: dayPnl, totalR: dayR } = day
      ? calculateDayTotals(day)
      : { totalPnl: 0, totalR: 0 };
    const trades = day?.trades || [];

    const currentChecklistCount = day
      ? [
          day.checklist?.checkedEconomicCalendar,
          day.checklist?.confirmedAllowedWindows,
          day.checklist?.mentalStateCalm,
        ].filter(Boolean).length
      : 0;
    const checksAtTradeTime =
      day && typeof day.checklistSnapshotAtFirstTrade === 'number'
        ? Math.min(currentChecklistCount, day.checklistSnapshotAtFirstTrade)
        : currentChecklistCount;

    if (trades.length > 0 && checksAtTradeTime < 3) {
      tradesWithoutFullChecksCount += trades.length;
      tradesWithoutFullChecksPnl += dayPnl;
    }

    const dayMistakeCounts: Record<string, number> = {};
    let dayChartsCount = 0;

    trades.forEach((trade, idx) => {
      tradesCount += 1;
      const outcome = Number(trade.outcome) || 0;
      const rMult = calculateTradeR(trade);

      if (outcome > 0) wins += 1;
      else if (outcome < 0) losses += 1;

      if (isTradeOverLimit(idx, day, settings)) {
        overTradesPnl += outcome;
      }

      const effectiveTags = getEffectiveTradeMistakes(
        trade,
        idx,
        day,
        settings
      );
      const classification = classifyTradeCompliance(
        trade,
        idx,
        day,
        settings
      );

      const inst: WeekTradeInstance = {
        date: dateIso,
        weekdayIdx,
        weekdayShort,
        trade,
        tradeIndex: idx,
        effectiveTags,
        classification,
        rMultiple: rMult,
        dayChecksDone: checksAtTradeTime,
      };
      allTradesChronological.push(inst);

      dayChartsCount += trade.charts?.length || 0;

      for (const tag of effectiveTags) {
        if (!tag || tag === 'None') continue;
        dayMistakeCounts[tag] = (dayMistakeCounts[tag] || 0) + 1;
        mistakeCountMap[tag] = (mistakeCountMap[tag] || 0) + 1;
        if (!mistakeTradesMap[tag]) mistakeTradesMap[tag] = [];
        mistakeTradesMap[tag].push(inst);
        if (!mistakeDaysSetMap[tag]) mistakeDaysSetMap[tag] = new Set();
        mistakeDaysSetMap[tag].add(weekdayIdx);
      }
    });

    if (evalRes.overTradesCount > 0) {
      overTradesCount += evalRes.overTradesCount;
      overTradedDays.push(weekdayShort);
    }

    if (trades.length > 0) {
      activeDaysCount += 1;
      netPnl += dayPnl;
      totalR += dayR;
      disciplineScoreSum += evalRes.score;
      ruleBreaksViolationsCount += evalRes.ruleBreaksCount;
      smallMistakesCount += evalRes.smallMistakesCount;

      if (evalRes.status === 'green') cleanDaysCount += 1;
      else if (evalRes.status === 'yellow') almostDaysCount += 1;
      else if (evalRes.status === 'red') ruleBrokenDaysCount += 1;
    } else if (!evalRes.isEmpty && evalRes.ruleBreaksCount > 0) {
      ruleBreaksViolationsCount += evalRes.ruleBreaksCount;
      if (evalRes.status === 'red') ruleBrokenDaysCount += 1;
    }

    const topMistakes = Object.entries(dayMistakeCounts)
      .map(([tag, count]) => ({
        tag: tag as MistakeTag,
        count,
        isMinor: isMinorMistake(tag as MistakeTag),
      }))
      .sort((a, b) => b.count - a.count);

    daysStrip.push({
      dateIso,
      weekdayIdx,
      weekdayShort,
      dayNum,
      status: evalRes.status,
      isEmpty: evalRes.isEmpty,
      hasTrades: evalRes.hasTrades,
      tradesCount: trades.length,
      maxTradesLimit: evalRes.maxTradesLimit,
      overTradesCount: evalRes.overTradesCount,
      pnl: Math.round(dayPnl * 100) / 100,
      totalR: Math.round(dayR * 100) / 100,
      disciplineScore: evalRes.score,
      ruleBreaksCount: evalRes.ruleBreaksCount,
      smallMistakesCount: evalRes.smallMistakesCount,
      topMistakes,
      chartsCount: dayChartsCount,
      isBestDay: false,
      isWorstDay: false,
    });
  });

  // Mark Best day and Worst day on days with trades (Â§5)
  const tradeDaysInStrip = daysStrip.filter((d) => d.hasTrades);
  if (tradeDaysInStrip.length >= 1) {
    let bestDay = tradeDaysInStrip[0];
    let worstDay = tradeDaysInStrip[0];
    for (const d of tradeDaysInStrip) {
      if (d.pnl > bestDay.pnl) bestDay = d;
      if (d.pnl < worstDay.pnl) worstDay = d;
    }
    if (bestDay.pnl > 0) {
      bestDay.isBestDay = true;
    }
    if (
      worstDay.pnl < 0 &&
      (tradeDaysInStrip.length > 1 || !bestDay.isBestDay)
    ) {
      worstDay.isWorstDay = true;
    }
  }

  const winRate =
    tradesCount > 0 ? Math.round((wins / tradesCount) * 1000) / 10 : 0;
  const avgDisciplineScore =
    activeDaysCount > 0 ? Math.round(disciplineScoreSum / activeDaysCount) : 0;

  const summary: WeekSummaryMetrics = {
    netPnl: Math.round(netPnl * 100) / 100,
    totalR: Math.round(totalR * 100) / 100,
    tradesCount,
    wins,
    losses,
    winRate,
    avgDisciplineScore,
    activeDaysCount,
    cleanDaysCount,
    almostDaysCount,
    ruleBrokenDaysCount,
    overTradesCount,
    overTradesPnl: Math.round(overTradesPnl * 100) / 100,
    overTradedDays,
    ruleBreaksViolationsCount,
    smallMistakesCount,
    tradesWithoutFullChecksCount,
    tradesWithoutFullChecksPnl:
      Math.round(tradesWithoutFullChecksPnl * 100) / 100,
    dailyMaxLimit: settings.maxTradesPerDay,
  };

  return {
    monIso,
    weekDates,
    weekDaysRecordSubset,
    summary,
    daysStrip,
    allTradesChronological,
    mistakeCountMap,
    mistakeTradesMap,
    mistakeDaysSetMap,
  };
}

export function computeWeekAnalytics(
  weekStartInputIso: string,
  daysMap: Record<string, DayRecord>,
  settings: AccountSettings,
  referenceTodayIso?: string
): WeekAnalytics {
  const todayIso = referenceTodayIso || getTodayDateISO();
  const currentWeekMondayIso = getWeekStartMondayISO(todayIso);
  const weekStartIso = getWeekStartMondayISO(weekStartInputIso);
  const weekEndIso = shiftDateISO(weekStartIso, 6);
  const prevWeekStartIso = shiftDateISO(weekStartIso, -7);

  const isCurrentWeek = weekStartIso === currentWeekMondayIso;
  const isFutureWeek = weekStartIso > currentWeekMondayIso;

  const currentRaw = computeSingleWeekRaw(weekStartIso, daysMap, settings);
  const prevRaw = computeSingleWeekRaw(prevWeekStartIso, daysMap, settings);

  const hasAnyTrades = currentRaw.summary.tradesCount > 0;
  const hasPrevWeekData =
    prevRaw.summary.tradesCount > 0 || prevRaw.summary.activeDaysCount > 0;

  // Â§4: MISTAKES TAB â€” Honest Costs (LOST, WON, NET), sorted by LOST (most money lost first)
  const rawMistakeRows: WeekMistakeRow[] = Object.keys(
    currentRaw.mistakeCountMap
  ).map((tagStr) => {
    const tag = tagStr as MistakeTag;
    const tagTrades = currentRaw.mistakeTradesMap[tag] || [];
    const count = tagTrades.length;
    const prevCount = prevRaw.mistakeCountMap[tag] || 0;
    const dayIndices = Array.from(currentRaw.mistakeDaysSetMap[tag] || []).sort(
      (a, b) => a - b
    );
    const daysOccurred = dayIndices.map((idx) => WEEKDAY_SHORT_NAMES[idx]);
    let lostSum = 0;
    let wonSum = 0;
    for (const inst of tagTrades) {
      const outcome = Number(inst.trade.outcome) || 0;
      if (outcome < 0) lostSum += outcome;
      else if (outcome > 0) wonSum += outcome;
    }
    const lostAmount = Math.round(lostSum * 100) / 100;
    const lostAbs = Math.round(Math.abs(lostAmount) * 100) / 100;
    const wonAmount = Math.round(wonSum * 100) / 100;
    const totalPnl = Math.round((lostAmount + wonAmount) * 100) / 100;
    const totalR =
      Math.round(
        tagTrades.reduce((s, inst) => s + inst.rMultiple, 0) * 100
      ) / 100;
    const chartsCount = tagTrades.reduce(
      (s, inst) => s + (inst.trade.charts?.length || 0),
      0
    );

    return {
      tag,
      isMinor: isMinorMistake(tag),
      tradesCount: count,
      prevWeekTradesCount: prevCount,
      deltaVsLastWeek: count - prevCount,
      daysOccurred,
      dayIndices,
      lostAmount,
      lostAbs,
      wonAmount,
      totalPnl,
      totalR,
      isRepeated: count >= 2,
      isDailyHabit: dayIndices.length >= 3,
      isMostRepeated: false,
      isMostCostly: false,
      trades: tagTrades,
      chartsCount,
    };
  });

  // Sort by LOST money descending (highest lostAbs first), tie-break by count DESC, then more negative totalPnl
  rawMistakeRows.sort((a, b) => {
    if (b.lostAbs !== a.lostAbs) return b.lostAbs - a.lostAbs;
    if (b.tradesCount !== a.tradesCount) return b.tradesCount - a.tradesCount;
    return a.totalPnl - b.totalPnl;
  });

  if (rawMistakeRows.length > 0) {
    // Most repeated mistake highlight on the tag with the highest count
    let mostRepeatedIdx = 0;
    for (let i = 1; i < rawMistakeRows.length; i++) {
      if (rawMistakeRows[i].tradesCount > rawMistakeRows[mostRepeatedIdx].tradesCount) {
        mostRepeatedIdx = i;
      }
    }
    rawMistakeRows[mostRepeatedIdx].isMostRepeated = true;

    // Most costly mistake highlight uses LOST money (highest lostAbs > 0)
    let mostCostlyIdx = -1;
    let highestLostAbs = 0;
    rawMistakeRows.forEach((row, idx) => {
      if (row.lostAbs > highestLostAbs) {
        highestLostAbs = row.lostAbs;
        mostCostlyIdx = idx;
      }
    });
    if (mostCostlyIdx >= 0) {
      rawMistakeRows[mostCostlyIdx].isMostCostly = true;
    }
  }

  // Â§4: MISTAKE CHARTS â€” Sorted by LOST money descending (same order as rawMistakeRows)
  const alignedMistakeChartRows = [...rawMistakeRows].map((r) => ({
    name: r.tag,
    rowLabel: `${r.tag} (${r.tradesCount})`,
    count: r.tradesCount,
    lostAmount: r.lostAmount,
    lostAbs: r.lostAbs,
    wonAmount: r.wonAmount,
    totalPnl: r.totalPnl,
    wholeDollarPnl: Math.round(r.totalPnl),
    isMinor: r.isMinor,
  }));

  const mistakeCountChartData = alignedMistakeChartRows;
  const mistakeCostChartData = alignedMistakeChartRows;

  const mistakesByDayChartData = currentRaw.daysStrip.map((d) => {
    const dayRecord = daysMap[d.dateIso];
    let major = 0;
    let small = 0;
    (dayRecord?.trades || []).forEach((trade, idx) => {
      const tags = getEffectiveTradeMistakes(trade, idx, dayRecord, settings);
      for (const t of tags) {
        if (isMajorMistake(t)) major += 1;
        else if (isMinorMistake(t)) small += 1;
      }
    });
    return {
      day: d.weekdayShort,
      dateIso: d.dateIso,
      major,
      small,
      total: major + small,
    };
  });

  // Chart 4: Mistakes by session (London vs New York, plus Outside if any â€” Â§5: includes winRate & top 2 mistakes)
  const sessionMap: Record<'London' | 'NY' | 'Outside', WeekSessionBreakdown> = {
    London: {
      session: 'London',
      label: 'London',
      tradesCount: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      ruleBrokenCount: 0,
      totalPnl: 0,
      topMistakes: [],
    },
    NY: {
      session: 'NY',
      label: 'New York',
      tradesCount: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      ruleBrokenCount: 0,
      totalPnl: 0,
      topMistakes: [],
    },
    Outside: {
      session: 'Outside',
      label: 'Outside hours',
      tradesCount: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      ruleBrokenCount: 0,
      totalPnl: 0,
      topMistakes: [],
    },
  };

  const sessionMistakeCounts: Record<
    'London' | 'NY' | 'Outside',
    Record<string, number>
  > = {
    London: {},
    NY: {},
    Outside: {},
  };

  for (const inst of currentRaw.allTradesChronological) {
    const sess: 'London' | 'NY' | 'Outside' =
      inst.trade.session === 'London' ||
      inst.trade.session === 'NY' ||
      inst.trade.session === 'Outside'
        ? inst.trade.session
        : 'NY';
    const bucket = sessionMap[sess];
    bucket.tradesCount += 1;
    const outcome = Number(inst.trade.outcome) || 0;
    if (outcome > 0) bucket.wins += 1;
    else if (outcome < 0) bucket.losses += 1;
    if (inst.classification === 'rule-broken') {
      bucket.ruleBrokenCount += 1;
    }
    bucket.totalPnl = Math.round((bucket.totalPnl + outcome) * 100) / 100;

    for (const tag of inst.effectiveTags) {
      if (!tag || tag === 'None') continue;
      sessionMistakeCounts[sess][tag] =
        (sessionMistakeCounts[sess][tag] || 0) + 1;
    }
  }

  for (const sessKey of ['London', 'NY', 'Outside'] as const) {
    const bucket = sessionMap[sessKey];
    bucket.winRate =
      bucket.tradesCount > 0
        ? Math.round((bucket.wins / bucket.tradesCount) * 1000) / 10
        : 0;
    bucket.topMistakes = Object.entries(sessionMistakeCounts[sessKey])
      .map(([tag, count]) => ({
        tag: tag as MistakeTag,
        count,
        isMinor: isMinorMistake(tag as MistakeTag),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 2);
  }

  const sessionBreakdown: WeekSessionBreakdown[] = [
    sessionMap.London,
    sessionMap.NY,
    ...(sessionMap.Outside.tradesCount > 0 ? [sessionMap.Outside] : []),
  ];

  // Â§8: WEEK RESULTS VIEW
  // Reuse computeRulesVsResults on the week's days subset with 'all-time' so it covers strictly the 7 days of this week
  const rulesVsResults = computeRulesVsResults(
    currentRaw.weekDaysRecordSubset,
    settings,
    'all-time',
    weekEndIso
  );

  let runningTradeCum = 0;
  const equityCurveByTrade = currentRaw.allTradesChronological.map(
    (inst, idx) => {
      const outcome = Number(inst.trade.outcome) || 0;
      runningTradeCum = Math.round((runningTradeCum + outcome) * 100) / 100;
      const isFirstTradeOfDay =
        idx === 0 ||
        inst.date !== currentRaw.allTradesChronological[idx - 1].date;
      return {
        label: `#${idx + 1}`,
        tradeLabel: `${inst.weekdayShort} #${inst.tradeIndex + 1} ${inst.trade.asset}`,
        date: inst.date,
        weekdayShort: inst.weekdayShort,
        isFirstTradeOfDay,
        pnl: Math.round(outcome * 100) / 100,
        cumulativePnl: runningTradeCum,
      };
    }
  );

  let runningDayCum = 0;
  const equityCurveByDay = currentRaw.daysStrip
    .filter((d) => d.hasTrades)
    .map((d) => {
      runningDayCum = Math.round((runningDayCum + d.pnl) * 100) / 100;
      return {
        day: d.weekdayShort,
        date: d.dateIso,
        dailyPnl: d.pnl,
        cumulativePnl: runningDayCum,
      };
    });

  const disciplineScoreByDay = currentRaw.daysStrip
    .filter((d) => !d.isEmpty && d.hasTrades)
    .map((d) => ({
      day: d.weekdayShort,
      date: d.dateIso,
      score: d.disciplineScore,
      status: d.status,
    }));

  // Worst losing sequence & post-loss rule-break tracking (Â§8)
  let maxConsecutiveLosses = 0;
  let currentLossRun = 0;
  let lossesWithNextTrade = 0;
  let nextTradeRuleBrokenCount = 0;
  let nextTradeRevengeTagCount = 0;

  const chrono = currentRaw.allTradesChronological;
  chrono.forEach((inst, idx) => {
    const outcome = Number(inst.trade.outcome) || 0;
    if (outcome < 0) {
      currentLossRun += 1;
      if (currentLossRun > maxConsecutiveLosses) {
        maxConsecutiveLosses = currentLossRun;
      }
      if (idx + 1 < chrono.length) {
        lossesWithNextTrade += 1;
        const nextInst = chrono[idx + 1];
        if (nextInst.classification === 'rule-broken') {
          nextTradeRuleBrokenCount += 1;
        }
        if (nextInst.effectiveTags.includes('Revenge Trade')) {
          nextTradeRevengeTagCount += 1;
        }
      }
    } else if (outcome > 0) {
      currentLossRun = 0;
    }
  });

  let losingSeqLine = 'No losing trades logged this week.';
  if (maxConsecutiveLosses > 0) {
    const streakPart = `Longest losing run: ${maxConsecutiveLosses} ${
      maxConsecutiveLosses === 1 ? 'trade' : 'trades'
    } in a row.`;
    if (lossesWithNextTrade > 0) {
      losingSeqLine = `${streakPart} After a loss, ${nextTradeRuleBrokenCount} of ${lossesWithNextTrade} next ${
        lossesWithNextTrade === 1 ? 'trade' : 'trades'
      } broke a rule.`;
    } else {
      losingSeqLine = `${streakPart} No trade was taken immediately after that loss.`;
    }
  }

  // Â§9: FEELINGS THIS WEEK
  const emotionAgg: Record<
    string,
    { daysCount: number; pnlSum: number; scoreSum: number }
  > = {};

  for (const d of currentRaw.daysStrip) {
    const dayRecord = daysMap[d.dateIso];
    if (!dayRecord) continue;
    const emotionsList: string[] = [...(dayRecord.audit?.emotions || [])];
    const customEm = (dayRecord.audit?.customEmotion || '').trim();
    if (customEm && !emotionsList.includes(customEm)) {
      emotionsList.push(customEm);
    }
    if (emotionsList.length === 0) continue;

    for (const em of emotionsList) {
      if (!emotionAgg[em]) {
        emotionAgg[em] = { daysCount: 0, pnlSum: 0, scoreSum: 0 };
      }
      emotionAgg[em].daysCount += 1;
      emotionAgg[em].pnlSum += d.pnl;
      emotionAgg[em].scoreSum += d.disciplineScore;
    }
  }

  const feelings: WeekEmotionRow[] = Object.entries(emotionAgg)
    .map(([emotion, stats]) => ({
      emotion,
      daysCount: stats.daysCount,
      avgPnl: Math.round(stats.pnlSum / stats.daysCount),
      avgScore: Math.round(stats.scoreSum / stats.daysCount),
      hasEnoughData: stats.daysCount >= 3,
    }))
    .sort((a, b) => b.daysCount - a.daysCount);

  // Â§10: AUTO INSIGHTS (3 to 5 bullets, generated from the data, skip any bullet that does not apply)
  const autoInsights: WeekInsightBullet[] = [];

  if (hasAnyTrades) {
    // 1. Most repeated mistake
    if (rawMistakeRows.length > 0) {
      const top = rawMistakeRows[0];
      autoInsights.push({
        id: 'most-repeated',
        icon: 'repeat',
        tone: top.isMinor ? 'yellow' : 'red',
        text: `Most repeated mistake this week: ${top.tag} (${top.tradesCount} ${
          top.tradesCount === 1 ? 'trade' : 'trades'
        }, ${formatWholeDollarsSigned(top.totalPnl)}).`,
      });
    }

    // 2. Post-loss revenge / rule-broken sequence
    if (lossesWithNextTrade > 0 && nextTradeRuleBrokenCount > 0) {
      if (nextTradeRevengeTagCount > 0) {
        autoInsights.push({
          id: 'post-loss',
          icon: 'revenge',
          tone: 'red',
          text: `Revenge trades followed a loss ${nextTradeRevengeTagCount} out of ${lossesWithNextTrade} ${
            lossesWithNextTrade === 1 ? 'time' : 'times'
          } this week.`,
        });
      } else {
        autoInsights.push({
          id: 'post-loss',
          icon: 'revenge',
          tone: 'red',
          text: `After a loss this week, ${nextTradeRuleBrokenCount} out of ${lossesWithNextTrade} next trades broke a rule.`,
        });
      }
    }

    // 3. Over-trading days and cost
    if (currentRaw.summary.overTradesCount > 0) {
      const daysJoined = currentRaw.summary.overTradedDays.join(' and ');
      const extraCount = currentRaw.summary.overTradesCount;
      const overPnl = currentRaw.summary.overTradesPnl;
      const costVerb =
        overPnl < 0
          ? `cost ${formatWholeDollarsSigned(overPnl)}`
          : `resulted in ${formatWholeDollarsSigned(overPnl)}`;
      autoInsights.push({
        id: 'over-trading',
        icon: 'overtrade',
        tone: 'red',
        text: `You over-traded on ${daysJoined} this week. ${extraCount} extra ${
          extraCount === 1 ? 'trade' : 'trades'
        } ${costVerb}.`,
      });
    }

    // 4. Rule-broken vs clean trades P&L
    if (
      rulesVsResults.ruleBroken.tradesCount > 0 &&
      rulesVsResults.clean.tradesCount > 0
    ) {
      const rbPnl = rulesVsResults.ruleBroken.totalPnl;
      const clPnl = rulesVsResults.clean.totalPnl;
      const rbVerb =
        rbPnl < 0
          ? `lost ${formatWholeDollarsAbs(rbPnl)}`
          : `made ${formatWholeDollarsSigned(rbPnl)}`;
      const clVerb =
        clPnl >= 0
          ? `made ${formatWholeDollarsSigned(clPnl)}`
          : `lost ${formatWholeDollarsAbs(clPnl)}`;
      autoInsights.push({
        id: 'rules-vs-clean',
        icon: 'rules',
        tone: rbPnl < 0 ? 'red' : 'neutral',
        text: `This week, rule-broken trades ${rbVerb}; clean trades ${clVerb}.`,
      });
    }

    // 5. Best day this week
    const bestStripDay = currentRaw.daysStrip.find((d) => d.isBestDay);
    if (bestStripDay) {
      const statusText =
        bestStripDay.status === 'green'
          ? 'a clean day'
          : bestStripDay.status === 'yellow'
            ? 'an almost-clean day'
            : 'a day with rule breaks';
      autoInsights.push({
        id: 'best-day',
        icon: 'best',
        tone: bestStripDay.status === 'green' ? 'green' : 'neutral',
        text: `Your best day this week was ${bestStripDay.weekdayShort} (${formatWholeDollarsSigned(
          bestStripDay.pnl
        )}, score ${bestStripDay.disciplineScore}), ${statusText}.`,
      });
    }

    // 6. Trades without all 3 checks
    if (
      autoInsights.length < 5 &&
      currentRaw.summary.tradesWithoutFullChecksCount > 0
    ) {
      autoInsights.push({
        id: 'missing-checks',
        icon: 'checklist',
        tone: 'yellow',
        text: `Trades without all 3 checks this week: ${
          currentRaw.summary.tradesWithoutFullChecksCount
        }. P&L of those trades: ${formatWholeDollarsSigned(
          currentRaw.summary.tradesWithoutFullChecksPnl
        )}.`,
      });
    }
  }

  const trimmedInsights = autoInsights.slice(0, 5);

  // Â§10: LESSONS WRITTEN THIS WEEK (Newest first)
  const lessonsAndNotes: WeekLessonNoteItem[] = [];
  for (let i = currentRaw.daysStrip.length - 1; i >= 0; i--) {
    const d = currentRaw.daysStrip[i];
    const dayRecord = daysMap[d.dateIso];
    if (!dayRecord) continue;

    const lessonText = (dayRecord.audit?.keyLesson || '').trim();
    if (lessonText) {
      lessonsAndNotes.push({
        id: `${d.dateIso}-lesson`,
        date: d.dateIso,
        weekdayShort: d.weekdayShort,
        kind: 'daily-lesson',
        text: lessonText,
      });
    }

    // Trade notes and chart review notes that belong to trades with mistake tags
    const trades = dayRecord.trades || [];
    for (let tIdx = trades.length - 1; tIdx >= 0; tIdx--) {
      const trade = trades[tIdx];
      const effectiveTags = getEffectiveTradeMistakes(
        trade,
        tIdx,
        dayRecord,
        settings
      );
      if (effectiveTags.length === 0) continue;

      const quickNote = (trade.notes || '').trim();
      if (quickNote) {
        lessonsAndNotes.push({
          id: `${d.dateIso}-${trade.id}-note`,
          date: d.dateIso,
          weekdayShort: d.weekdayShort,
          kind: 'trade-note',
          text: quickNote,
          tradeNumber: tIdx + 1,
          asset: trade.asset,
          outcome: trade.outcome,
          tags: effectiveTags,
        });
      }

      const revNote = (trade.reviewNote || '').trim();
      if (revNote) {
        lessonsAndNotes.push({
          id: `${d.dateIso}-${trade.id}-review`,
          date: d.dateIso,
          weekdayShort: d.weekdayShort,
          kind: 'review-note',
          text: revNote,
          tradeNumber: tIdx + 1,
          asset: trade.asset,
          outcome: trade.outcome,
          tags: effectiveTags,
        });
      }
    }
  }

  // Â§10: CHARTS TO REVIEW (charts from rule-broken or losing trades this week, plus all week charts toggle)
  const allWeekChartGroups: WeekChartReviewGroup[] = [];
  let totalChartsInWeek = 0;

  for (const inst of currentRaw.allTradesChronological) {
    const charts = inst.trade.charts || [];
    if (charts.length === 0) continue;
    totalChartsInWeek += charts.length;
    const isPriorityReview =
      inst.classification === 'rule-broken' ||
      (Number(inst.trade.outcome) || 0) < 0;

    allWeekChartGroups.push({
      date: inst.date,
      weekdayShort: inst.weekdayShort,
      trade: inst.trade,
      tradeIndex: inst.tradeIndex,
      classification: inst.classification,
      effectiveTags: inst.effectiveTags,
      rMultiple: inst.rMultiple,
      isPriorityReview,
      charts,
    });
  }

  const priorityChartGroups = allWeekChartGroups.filter(
    (g) => g.isPriorityReview
  );

  // Â§5: SUGGESTED FOCUS FOR NEXT WEEK (takes the mistake with the highest LOST money; skip if no mistake)
  const suggestedFocusByMistake: Record<MistakeTag, string> = {
    'Broke Rules': 'Before every entry, read my 3 rules out loud.',
    'Revenge Trade':
      'After a loss, stand up and wait 20 minutes before the next trade.',
    FOMO: 'Only enter at my planned level. If I missed it, I skip it.',
    'Moved Stop Loss': 'Never touch my stop loss after entry.',
    Overleveraged: 'Risk exactly 1% ($250) maximum on every trade.',
    'Over Trading': 'Hard stop at 3 trades per day, never take trade #4.',
    'Early Exit': 'Hold winners until target or planned structure.',
    'Late Entry': 'If I miss my entry candle, I skip the trade.',
    None: 'Before every entry, read my 3 rules out loud.',
  };

  let suggestedFocusForNextWeek: WeekAnalytics['suggestedFocusForNextWeek'] =
    null;
  if (rawMistakeRows.length > 0) {
    // rawMistakeRows is already sorted by lostAbs descending, then tradesCount descending
    const topMistakeRow =
      rawMistakeRows.find((r) => r.lostAbs > 0) || rawMistakeRows[0];
    if (topMistakeRow) {
      suggestedFocusForNextWeek = {
        tag: topMistakeRow.tag,
        isMinor: topMistakeRow.isMinor,
        lostAmount: topMistakeRow.lostAmount,
        lostAbs: topMistakeRow.lostAbs,
        wonAmount: topMistakeRow.wonAmount,
        netPnl: topMistakeRow.totalPnl,
        tradesCount: topMistakeRow.tradesCount,
        suggestedRule:
          suggestedFocusByMistake[topMistakeRow.tag] ||
          'Before every entry, read my 3 rules out loud.',
      };
    }
  }

  // Â§11: Quick-pick chips above the "One rule" box, taken from the top 3 mistakes of the week
  const mistakeToRuleSuggestion: Record<MistakeTag, string> =
    suggestedFocusByMistake;

  const quickPickNextWeekRules: string[] = [];
  for (const row of rawMistakeRows.slice(0, 3)) {
    const suggestion = mistakeToRuleSuggestion[row.tag];
    if (suggestion && !quickPickNextWeekRules.includes(suggestion)) {
      quickPickNextWeekRules.push(suggestion);
    }
  }
  const fallbackRules = [
    'Hard stop at 3 trades per day, never take trade #4.',
    'After a loss, stand up and wait 20 minutes before the next trade.',
    'Never touch my stop loss after entry.',
  ];
  for (const fb of fallbackRules) {
    if (quickPickNextWeekRules.length >= 3) break;
    if (!quickPickNextWeekRules.includes(fb)) {
      quickPickNextWeekRules.push(fb);
    }
  }

  return {
    weekStartIso,
    weekEndIso,
    prevWeekStartIso,
    isCurrentWeek,
    isFutureWeek,
    hasAnyTrades,
    hasPrevWeekData,
    summary: currentRaw.summary,
    prevSummary: prevRaw.summary,
    daysStrip: currentRaw.daysStrip,
    mistakeRows: rawMistakeRows,
    mistakeCountChartData,
    mistakeCostChartData,
    mistakesByDayChartData,
    sessionBreakdown,
    rulesVsResults,
    equityCurveByTrade,
    equityCurveByDay,
    disciplineScoreByDay,
    worstLosingSequence: {
      maxConsecutiveLosses,
      lossesWithNextTrade,
      nextTradeRuleBrokenCount,
      nextTradeRevengeTagCount,
      summaryLine: losingSeqLine,
    },
    feelings,
    autoInsights: trimmedInsights,
    lessonsAndNotes,
    priorityChartGroups,
    allWeekChartGroups,
    totalChartsInWeek,
    quickPickNextWeekRules,
    suggestedFocusForNextWeek,
  };
}
