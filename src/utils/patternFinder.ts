import { DayRecord, EmotionTag } from '../types/day';
import { AccountSettings } from '../types/settings';
import { MistakeTag, TradeEntry } from '../types/trade';
import {
  calculateTradeR,
  getDayMaxTradesLimit,
  getEffectiveTradeMistakes,
} from './calculations';
import {
  WEEKDAY_LABELS,
  formatHourLabel,
  getWeekdayIndexMonSun,
  parseEntryHour,
} from './timeDayAnalytics';

export const PATTERN_UNLOCK_MIN_TRADES = 30;
export const PATTERN_MIN_BUCKET_TRADES = 5;
export const PATTERN_MAX_RESULTS = 8;

export type PatternConfidence = 'low' | 'medium' | 'good';
export type PatternSeverity = 'leak' | 'strength' | 'info';

export interface PatternEvidence {
  trades: number;
  winRate: number;
  avgR: number;
  netR: number;
  netDollar: number;
}

export interface DetectedPattern {
  id: string;
  title: string;
  summary: string;
  evidence: PatternEvidence;
  confidence: PatternConfidence;
  severity: PatternSeverity;
  suggestion: string;
  isTimeBased?: boolean;
}

export interface PatternFinderResult {
  locked: boolean;
  totalTrades: number;
  unlockTarget: number;
  patterns: DetectedPattern[];
}

interface FlatTrade {
  dateIso: string;
  day: DayRecord;
  trade: TradeEntry;
  tradeIndex: number;
  outcome: number;
  risk: number;
  r: number | null; // null if risk <= 0 (skipped from R metrics)
  mistakes: MistakeTag[];
  brokeRule: boolean;
  weekdayIndex: number;
  hour: number | null;
  isOverTradingDay: boolean;
}

interface BucketStats {
  trades: number;
  rTradesCount: number;
  wins: number;
  losses: number;
  winRate: number;
  netR: number;
  avgR: number;
  netDollar: number;
  ruleBreakCount: number;
  ruleBreakRate: number;
}

function round2(val: number): number {
  const n = Math.round((Number(val) || 0) * 100) / 100;
  return Object.is(n, -0) || Math.abs(n) < 0.005 ? 0 : n;
}

export function getConfidenceFromSample(
  weakerBucketTrades: number
): PatternConfidence {
  if (weakerBucketTrades >= 20) return 'good';
  if (weakerBucketTrades >= 10) return 'medium';
  return 'low';
}

function computeBucketStats(items: FlatTrade[]): BucketStats {
  let wins = 0;
  let losses = 0;
  let netDollar = 0;
  let netR = 0;
  let rTradesCount = 0;
  let ruleBreakCount = 0;

  for (const item of items) {
    netDollar += item.outcome;
    if (item.outcome > 0) wins += 1;
    else if (item.outcome < 0) losses += 1;
    if (item.r !== null) {
      rTradesCount += 1;
      netR += item.r;
    }
    if (item.brokeRule) ruleBreakCount += 1;
  }

  const trades = items.length;
  const roundedNetR = round2(netR);
  const avgR = rTradesCount > 0 ? round2(roundedNetR / rTradesCount) : 0;
  const winRate = trades > 0 ? Math.round((wins / trades) * 1000) / 10 : 0;
  const ruleBreakRate =
    trades > 0 ? Math.round((ruleBreakCount / trades) * 1000) / 10 : 0;

  return {
    trades,
    rTradesCount,
    wins,
    losses,
    winRate,
    netR: roundedNetR,
    avgR,
    netDollar: round2(netDollar),
    ruleBreakCount,
    ruleBreakRate,
  };
}

function toEvidence(stats: BucketStats): PatternEvidence {
  return {
    trades: stats.trades,
    winRate: stats.winRate,
    avgR: stats.avgR,
    netR: stats.netR,
    netDollar: stats.netDollar,
  };
}

function fmtSignedR(val: number): string {
  const r = round2(val);
  return `${r > 0 ? '+' : ''}${r.toFixed(2)}R`;
}

function fmtSignedDollar(val: number): string {
  const rounded = Math.round(val);
  if (rounded > 0) return `+$${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  return '$0';
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

const SEVERITY_RANK: Record<PatternSeverity, number> = {
  leak: 0,
  strength: 1,
  info: 2,
};

/**
 * Pure, rules-based pattern finder (no AI, no network).
 * Locked until at least 30 trades exist in the selected analytics view.
 * Every detector requires >= 5 trades in each compared bucket.
 */
export function findTradingPatterns(
  daysMap: Record<string, DayRecord> | null | undefined,
  settings: AccountSettings
): PatternFinderResult {
  const source = daysMap || {};
  const sortedDates = Object.keys(source).sort();

  const flatTrades: FlatTrade[] = [];
  const dayGroups: FlatTrade[][] = [];

  for (const dateIso of sortedDates) {
    const day = source[dateIso];
    if (!day || !Array.isArray(day.trades) || day.trades.length === 0) continue;

    const maxLimit = getDayMaxTradesLimit(day, settings);
    const isOverTradingDay = day.trades.length > maxLimit;
    const weekdayIndex = getWeekdayIndexMonSun(dateIso);
    const group: FlatTrade[] = [];

    day.trades.forEach((trade, tradeIndex) => {
      if (!trade) return;
      const outcome = Number(trade.outcome) || 0;
      const risk = Number(trade.riskAmount) || 0;
      let r: number | null = null;
      if (risk > 0) {
        const computed = calculateTradeR(trade);
        if (Number.isFinite(computed)) {
          r = computed;
        }
      }
      const mistakes = getEffectiveTradeMistakes(trade, tradeIndex, day, settings);
      const entry: FlatTrade = {
        dateIso,
        day,
        trade,
        tradeIndex,
        outcome,
        risk,
        r,
        mistakes,
        brokeRule: mistakes.length > 0,
        weekdayIndex,
        hour: parseEntryHour(trade.entryTime),
        isOverTradingDay,
      };
      flatTrades.push(entry);
      group.push(entry);
    });

    if (group.length > 0) {
      dayGroups.push(group);
    }
  }

  const totalTrades = flatTrades.length;
  if (totalTrades < PATTERN_UNLOCK_MIN_TRADES) {
    return {
      locked: true,
      totalTrades,
      unlockTarget: PATTERN_UNLOCK_MIN_TRADES,
      patterns: [],
    };
  }

  const detected: DetectedPattern[] = [];

  // 1. WEEKDAY: best and worst weekday by avg R
  {
    const byWd = new Map<number, FlatTrade[]>();
    for (const ft of flatTrades) {
      const list = byWd.get(ft.weekdayIndex) || [];
      list.push(ft);
      byWd.set(ft.weekdayIndex, list);
    }
    const eligible = Array.from(byWd.entries())
      .filter(([, list]) => list.length >= PATTERN_MIN_BUCKET_TRADES)
      .map(([wdIdx, list]) => ({
        wdIdx,
        label: WEEKDAY_LABELS[wdIdx],
        stats: computeBucketStats(list),
      }));

    if (eligible.length >= 2) {
      const sortedByAvgR = [...eligible].sort(
        (a, b) => b.stats.avgR - a.stats.avgR
      );
      const best = sortedByAvgR[0];
      const worst = sortedByAvgR[sortedByAvgR.length - 1];
      const gap = round2(best.stats.avgR - worst.stats.avgR);

      if (gap >= 0.25 && worst.stats.avgR < 0) {
        const othersCount = totalTrades - worst.stats.trades;
        if (othersCount >= PATTERN_MIN_BUCKET_TRADES) {
          detected.push({
            id: `weekday-worst-${worst.label}`,
            title: `${worst.label} tends to be your toughest weekday`,
            summary: `So far, ${worst.label} trades average ${fmtSignedR(worst.stats.avgR)} (${worst.stats.netR < 0 ? fmtSignedR(worst.stats.netR) : fmtSignedDollar(worst.stats.netDollar)}) across ${worst.stats.trades} trades, vs ${fmtSignedR(best.stats.avgR)} on ${best.label}.`,
            evidence: toEvidence(worst.stats),
            confidence: getConfidenceFromSample(
              Math.min(worst.stats.trades, best.stats.trades)
            ),
            severity: 'leak',
            suggestion: `Consider half size or stricter A+ filtering on ${worst.label} until results stabilize.`,
            isTimeBased: true,
          });
        }
      }

      if (gap >= 0.25 && best.stats.avgR > 0.15) {
        detected.push({
          id: `weekday-best-${best.label}`,
          title: `${best.label} tends to be your strongest weekday`,
          summary: `So far, ${best.label} trades average ${fmtSignedR(best.stats.avgR)} with a ${Math.round(best.stats.winRate)}% win rate across ${best.stats.trades} trades.`,
          evidence: toEvidence(best.stats),
          confidence: getConfidenceFromSample(
            Math.min(best.stats.trades, worst.stats.trades)
          ),
          severity: 'strength',
          suggestion: `Protect your routine on ${best.label} — review what keeps your execution calm on these days.`,
          isTimeBased: true,
        });
      }
    }
  }

  // 2. TIME OF DAY: best & worst hour (if enough timed trades), else session comparison
  {
    const byHour = new Map<number, FlatTrade[]>();
    for (const ft of flatTrades) {
      if (ft.hour === null) continue;
      const list = byHour.get(ft.hour) || [];
      list.push(ft);
      byHour.set(ft.hour, list);
    }
    const eligibleHours = Array.from(byHour.entries())
      .filter(([, list]) => list.length >= PATTERN_MIN_BUCKET_TRADES)
      .map(([hr, list]) => ({
        hr,
        label: formatHourLabel(hr),
        stats: computeBucketStats(list),
      }));

    if (eligibleHours.length >= 2) {
      const sorted = [...eligibleHours].sort(
        (a, b) => b.stats.avgR - a.stats.avgR
      );
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      if (round2(best.stats.avgR - worst.stats.avgR) >= 0.25) {
        if (worst.stats.avgR < 0) {
          detected.push({
            id: `hour-worst-${worst.hr}`,
            title: `${worst.label} hour tends to drag results down`,
            summary: `So far, trades entered around ${worst.label} average ${fmtSignedR(worst.stats.avgR)} across ${worst.stats.trades} trades (vs ${fmtSignedR(best.stats.avgR)} at ${best.label}).`,
            evidence: toEvidence(worst.stats),
            confidence: getConfidenceFromSample(
              Math.min(worst.stats.trades, best.stats.trades)
            ),
            severity: 'leak',
            suggestion: `Review your ${worst.label} entries in TIME & DAY and check whether price action is choppy then.`,
            isTimeBased: true,
          });
        }
        if (best.stats.avgR > 0.15) {
          detected.push({
            id: `hour-best-${best.hr}`,
            title: `${best.label} hour tends to produce your best R`,
            summary: `So far, trades entered around ${best.label} average ${fmtSignedR(best.stats.avgR)} (${Math.round(best.stats.winRate)}% win rate across ${best.stats.trades} trades).`,
            evidence: toEvidence(best.stats),
            confidence: getConfidenceFromSample(
              Math.min(best.stats.trades, worst.stats.trades)
            ),
            severity: 'strength',
            suggestion: `Focus your sharpest prep and checklist attention ahead of the ${best.label} window.`,
            isTimeBased: true,
          });
        }
      }
    } else {
      // Fallback to session comparison when timed trades are sparse
      const bySess = new Map<string, FlatTrade[]>();
      for (const ft of flatTrades) {
        const s = ft.trade.session || 'Outside';
        const list = bySess.get(s) || [];
        list.push(ft);
        bySess.set(s, list);
      }
      const eligibleSess = Array.from(bySess.entries())
        .filter(([, list]) => list.length >= PATTERN_MIN_BUCKET_TRADES)
        .map(([sess, list]) => ({
          sess,
          stats: computeBucketStats(list),
        }));
      if (eligibleSess.length >= 2) {
        const sorted = [...eligibleSess].sort(
          (a, b) => b.stats.avgR - a.stats.avgR
        );
        const best = sorted[0];
        const worst = sorted[sorted.length - 1];
        if (round2(best.stats.avgR - worst.stats.avgR) >= 0.25) {
          if (worst.stats.avgR < 0) {
            detected.push({
              id: `session-worst-${worst.sess}`,
              title: `${worst.sess} session tends to underperform`,
              summary: `So far, ${worst.sess} trades average ${fmtSignedR(worst.stats.avgR)} across ${worst.stats.trades} trades, compared to ${fmtSignedR(best.stats.avgR)} in ${best.sess}.`,
              evidence: toEvidence(worst.stats),
              confidence: getConfidenceFromSample(
                Math.min(worst.stats.trades, best.stats.trades)
              ),
              severity: 'leak',
              suggestion: `Add Entry times to narrow down which hour inside ${worst.sess} is causing the drag.`,
              isTimeBased: true,
            });
          } else if (best.stats.avgR > 0.15) {
            detected.push({
              id: `session-best-${best.sess}`,
              title: `${best.sess} session tends to be your strongest window`,
              summary: `So far, ${best.sess} trades average ${fmtSignedR(best.stats.avgR)} across ${best.stats.trades} trades (vs ${fmtSignedR(worst.stats.avgR)} in ${worst.sess}).`,
              evidence: toEvidence(best.stats),
              confidence: getConfidenceFromSample(
                Math.min(best.stats.trades, worst.stats.trades)
              ),
              severity: 'strength',
              suggestion: `Prioritize your main setups during ${best.sess}.`,
              isTimeBased: true,
            });
          }
        }
      }
    }
  }

  // 3. TRADE NUMBER OF DAY: 1st vs 2nd vs 3rd+
  {
    const first = flatTrades.filter((ft) => ft.tradeIndex === 0);
    const second = flatTrades.filter((ft) => ft.tradeIndex === 1);
    const thirdPlus = flatTrades.filter((ft) => ft.tradeIndex >= 2);

    const firstStats = computeBucketStats(first);
    if (
      first.length >= PATTERN_MIN_BUCKET_TRADES &&
      thirdPlus.length >= PATTERN_MIN_BUCKET_TRADES
    ) {
      const thirdStats = computeBucketStats(thirdPlus);
      if (round2(firstStats.avgR - thirdStats.avgR) >= 0.25 && thirdStats.avgR < 0) {
        detected.push({
          id: 'trade-num-third-plus-leak',
          title: '3rd+ trades of the day tend to drop off',
          summary: `So far, trade #3 and later average ${fmtSignedR(thirdStats.avgR)} across ${thirdStats.trades} trades, while your 1st trade averages ${fmtSignedR(firstStats.avgR)} (${firstStats.trades} trades).`,
          evidence: toEvidence(thirdStats),
          confidence: getConfidenceFromSample(
            Math.min(firstStats.trades, thirdStats.trades)
          ),
          severity: 'leak',
          suggestion:
            'Consider stepping away after 2 trades unless an A+ setup appears with zero frustration.',
        });
      }
    } else if (
      first.length >= PATTERN_MIN_BUCKET_TRADES &&
      second.length >= PATTERN_MIN_BUCKET_TRADES
    ) {
      const secondStats = computeBucketStats(second);
      if (
        round2(firstStats.avgR - secondStats.avgR) >= 0.25 &&
        secondStats.avgR < 0
      ) {
        detected.push({
          id: 'trade-num-second-leak',
          title: '2nd trades of the day tend to perform worse than your 1st',
          summary: `So far, 2nd trades average ${fmtSignedR(secondStats.avgR)} (${secondStats.trades} trades) vs ${fmtSignedR(firstStats.avgR)} on your 1st trade (${firstStats.trades} trades).`,
          evidence: toEvidence(secondStats),
          confidence: getConfidenceFromSample(
            Math.min(firstStats.trades, secondStats.trades)
          ),
          severity: 'leak',
          suggestion:
            'Take a mandatory 15-minute reset after your first trade before looking for a second entry.',
        });
      }
    }
  }

  // 4. AFTER-LOSS vs AFTER-WIN BEHAVIOR (STRICTLY WITHIN THE SAME DAY)
  {
    const afterLoss: FlatTrade[] = [];
    const afterWin: FlatTrade[] = [];

    for (const group of dayGroups) {
      for (let i = 1; i < group.length; i++) {
        const prev = group[i - 1];
        const curr = group[i];
        if (prev.outcome < 0) afterLoss.push(curr);
        else if (prev.outcome > 0) afterWin.push(curr);
      }
    }

    if (
      afterLoss.length >= PATTERN_MIN_BUCKET_TRADES &&
      afterWin.length >= PATTERN_MIN_BUCKET_TRADES
    ) {
      const lossStats = computeBucketStats(afterLoss);
      const winStats = computeBucketStats(afterWin);
      const rDrop = round2(winStats.avgR - lossStats.avgR);
      const rbJump = round2(lossStats.ruleBreakRate - winStats.ruleBreakRate);

      if ((rDrop >= 0.25 && lossStats.avgR < 0) || rbJump >= 15) {
        detected.push({
          id: 'after-loss-same-day',
          title: 'Trades right after a same-day loss tend to slip',
          summary: `So far, trades taken after a loss on the same day average ${fmtSignedR(lossStats.avgR)} with a ${Math.round(lossStats.ruleBreakRate)}% rule-break rate (${lossStats.trades} trades), vs ${fmtSignedR(winStats.avgR)} and ${Math.round(winStats.ruleBreakRate)}% after a win (${winStats.trades} trades).`,
          evidence: toEvidence(lossStats),
          confidence: getConfidenceFromSample(
            Math.min(lossStats.trades, winStats.trades)
          ),
          severity: 'leak',
          suggestion:
            'Build a short cool-down pause after any stop loss before taking another trade the same day.',
        });
      } else if (round2(lossStats.avgR - winStats.avgR) >= 0.25 && winStats.avgR < 0) {
        detected.push({
          id: 'after-win-overconfidence',
          title: 'Trades right after a same-day win tend to give back gains',
          summary: `So far, trades after a win on the same day average ${fmtSignedR(winStats.avgR)} (${winStats.trades} trades) vs ${fmtSignedR(lossStats.avgR)} after a loss (${lossStats.trades} trades).`,
          evidence: toEvidence(winStats),
          confidence: getConfidenceFromSample(
            Math.min(lossStats.trades, winStats.trades)
          ),
          severity: 'leak',
          suggestion:
            'Watch for post-win overconfidence — locking in a solid green first trade is a valid end to the day.',
        });
      }
    }
  }

  // 5. MISTAKE COST: top mistake tag by total money lost
  {
    const byTag = new Map<MistakeTag, FlatTrade[]>();
    for (const ft of flatTrades) {
      for (const m of ft.mistakes) {
        if (!m || m === 'None') continue;
        const list = byTag.get(m) || [];
        list.push(ft);
        byTag.set(m, list);
      }
    }
    const cleanTradesCount = flatTrades.filter((ft) => !ft.brokeRule).length;
    const costly = Array.from(byTag.entries())
      .filter(([, list]) => list.length >= PATTERN_MIN_BUCKET_TRADES)
      .map(([tag, list]) => ({ tag, stats: computeBucketStats(list) }))
      .filter((item) => item.stats.netDollar < 0 || item.stats.netR < 0)
      .sort((a, b) => a.stats.netDollar - b.stats.netDollar);

    if (costly.length > 0 && cleanTradesCount >= PATTERN_MIN_BUCKET_TRADES) {
      const top = costly[0];
      detected.push({
        id: `mistake-cost-${top.tag}`,
        title: `"${top.tag}" tends to be your costliest mistake`,
        summary: `So far, "${top.tag}" appeared in ${top.stats.trades} trades and totaled ${fmtSignedDollar(top.stats.netDollar)} (${fmtSignedR(top.stats.netR)}, ${Math.round(top.stats.winRate)}% win rate).`,
        evidence: toEvidence(top.stats),
        confidence: getConfidenceFromSample(
          Math.min(top.stats.trades, cleanTradesCount)
        ),
        severity: 'leak',
        suggestion: `Make eliminating "${top.tag}" your single focus rule for the next week.`,
      });
    }
  }

  // 6. FEELINGS VS RESULTS: avg R & rule-break rate per feeling chip
  {
    const byFeeling = new Map<EmotionTag, FlatTrade[]>();
    for (const ft of flatTrades) {
      const emotions = ft.day.audit?.emotions || [];
      for (const emo of emotions) {
        const list = byFeeling.get(emo) || [];
        list.push(ft);
        byFeeling.set(emo, list);
      }
    }
    const feelingCandidates = Array.from(byFeeling.entries())
      .filter(([, list]) => {
        const restCount = totalTrades - list.length;
        return (
          list.length >= PATTERN_MIN_BUCKET_TRADES &&
          restCount >= PATTERN_MIN_BUCKET_TRADES
        );
      })
      .map(([emotion, list]) => {
        const withStats = computeBucketStats(list);
        const without = flatTrades.filter(
          (ft) => !(ft.day.audit?.emotions || []).includes(emotion)
        );
        const withoutStats = computeBucketStats(without);
        return {
          emotion,
          withStats,
          withoutStats,
          diffR: round2(withStats.avgR - withoutStats.avgR),
        };
      });

    const worstFeeling = feelingCandidates
      .filter((c) => c.diffR <= -0.25 && c.withStats.avgR < 0)
      .sort((a, b) => a.withStats.netR - b.withStats.netR)[0];

    if (worstFeeling) {
      detected.push({
        id: `feeling-leak-${worstFeeling.emotion}`,
        title: `"${worstFeeling.emotion}" days tend to hurt execution`,
        summary: `So far, trades on "${worstFeeling.emotion}" days average ${fmtSignedR(worstFeeling.withStats.avgR)} with a ${Math.round(worstFeeling.withStats.ruleBreakRate)}% rule-break rate across ${worstFeeling.withStats.trades} trades.`,
        evidence: toEvidence(worstFeeling.withStats),
        confidence: getConfidenceFromSample(
          Math.min(
            worstFeeling.withStats.trades,
            worstFeeling.withoutStats.trades
          )
        ),
        severity: 'leak',
        suggestion: `When you notice "${worstFeeling.emotion}" before trading, pause or cut risk size.`,
      });
    }

    const bestFeeling = feelingCandidates
      .filter((c) => c.diffR >= 0.25 && c.withStats.avgR > 0.15)
      .sort((a, b) => b.withStats.netR - a.withStats.netR)[0];

    if (bestFeeling) {
      detected.push({
        id: `feeling-strength-${bestFeeling.emotion}`,
        title: `"${bestFeeling.emotion}" days tend to bring your cleanest results`,
        summary: `So far, trades on "${bestFeeling.emotion}" days average ${fmtSignedR(bestFeeling.withStats.avgR)} with a ${Math.round(bestFeeling.withStats.ruleBreakRate)}% rule-break rate (${bestFeeling.withStats.trades} trades).`,
        evidence: toEvidence(bestFeeling.withStats),
        confidence: getConfidenceFromSample(
          Math.min(
            bestFeeling.withStats.trades,
            bestFeeling.withoutStats.trades
          )
        ),
        severity: 'strength',
        suggestion: `Treat feeling "${bestFeeling.emotion}" as your green-light baseline before pressing buy or sell.`,
      });
    }
  }

  // 7. PAIR / ASSET: best and worst symbol
  {
    const byAsset = new Map<string, FlatTrade[]>();
    for (const ft of flatTrades) {
      const sym = (ft.trade.asset || 'UNKNOWN').trim().toUpperCase();
      const list = byAsset.get(sym) || [];
      list.push(ft);
      byAsset.set(sym, list);
    }
    const eligibleAssets = Array.from(byAsset.entries())
      .filter(([, list]) => list.length >= PATTERN_MIN_BUCKET_TRADES)
      .map(([asset, list]) => ({ asset, stats: computeBucketStats(list) }));

    if (eligibleAssets.length >= 2) {
      const sorted = [...eligibleAssets].sort(
        (a, b) => b.stats.avgR - a.stats.avgR
      );
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      if (round2(best.stats.avgR - worst.stats.avgR) >= 0.25) {
        if (worst.stats.avgR < 0) {
          detected.push({
            id: `asset-worst-${worst.asset}`,
            title: `${worst.asset} tends to underperform your other pairs`,
            summary: `So far, ${worst.asset} averages ${fmtSignedR(worst.stats.avgR)} across ${worst.stats.trades} trades (vs ${fmtSignedR(best.stats.avgR)} on ${best.asset}).`,
            evidence: toEvidence(worst.stats),
            confidence: getConfidenceFromSample(
              Math.min(worst.stats.trades, best.stats.trades)
            ),
            severity: 'leak',
            suggestion: `Review whether ${worst.asset} fits your setup cleanly or if focusing on ${best.asset} is simpler.`,
          });
        }
        if (best.stats.avgR > 0.15) {
          detected.push({
            id: `asset-best-${best.asset}`,
            title: `${best.asset} tends to be your best-performing instrument`,
            summary: `So far, ${best.asset} averages ${fmtSignedR(best.stats.avgR)} (${Math.round(best.stats.winRate)}% win rate across ${best.stats.trades} trades).`,
            evidence: toEvidence(best.stats),
            confidence: getConfidenceFromSample(
              Math.min(best.stats.trades, worst.stats.trades)
            ),
            severity: 'strength',
            suggestion: `Keep ${best.asset} as your primary focus instrument.`,
          });
        }
      }
    }
  }

  // 8. RISK SIZE: bigger-than-usual risk trades vs normal/smaller
  {
    const positiveRisks = flatTrades
      .map((ft) => ft.risk)
      .filter((r) => r > 0);
    if (positiveRisks.length >= PATTERN_MIN_BUCKET_TRADES * 2) {
      const medRisk = median(positiveRisks);
      const bigRisk = flatTrades.filter(
        (ft) => ft.risk > 0 && ft.risk > medRisk * 1.15
      );
      const normalRisk = flatTrades.filter(
        (ft) => ft.risk > 0 && ft.risk <= medRisk * 1.15
      );

      if (
        bigRisk.length >= PATTERN_MIN_BUCKET_TRADES &&
        normalRisk.length >= PATTERN_MIN_BUCKET_TRADES
      ) {
        const bigStats = computeBucketStats(bigRisk);
        const normalStats = computeBucketStats(normalRisk);
        if (round2(normalStats.avgR - bigStats.avgR) >= 0.25) {
          detected.push({
            id: 'risk-size-oversized',
            title: 'Bigger-than-usual risk trades tend to perform worse',
            summary: `So far, trades risking above $${Math.round(medRisk * 1.15).toLocaleString('en-US')} average ${fmtSignedR(bigStats.avgR)} (${bigStats.trades} trades), vs ${fmtSignedR(normalStats.avgR)} at normal risk (${normalStats.trades} trades).`,
            evidence: toEvidence(bigStats),
            confidence: getConfidenceFromSample(
              Math.min(bigStats.trades, normalStats.trades)
            ),
            severity: 'leak',
            suggestion:
              'Keep risk fixed at your standard 1R cap rather than sizing up mid-session.',
          });
        }
      }
    }
  }

  // 9. OVER-TRADING DAYS VS NORMAL DAYS
  {
    const overDayTrades = flatTrades.filter((ft) => ft.isOverTradingDay);
    const normalDayTrades = flatTrades.filter((ft) => !ft.isOverTradingDay);
    if (
      overDayTrades.length >= PATTERN_MIN_BUCKET_TRADES &&
      normalDayTrades.length >= PATTERN_MIN_BUCKET_TRADES
    ) {
      const overStats = computeBucketStats(overDayTrades);
      const normalStats = computeBucketStats(normalDayTrades);
      if (
        round2(normalStats.avgR - overStats.avgR) >= 0.2 ||
        overStats.avgR < 0
      ) {
        detected.push({
          id: 'overtrading-days-vs-normal',
          title: 'Over-trading days tend to drag down your average R',
          summary: `So far, trades on days past your daily limit average ${fmtSignedR(overStats.avgR)} (${overStats.trades} trades) vs ${fmtSignedR(normalStats.avgR)} on normal-limit days (${normalStats.trades} trades).`,
          evidence: toEvidence(overStats),
          confidence: getConfidenceFromSample(
            Math.min(overStats.trades, normalStats.trades)
          ),
          severity: 'leak',
          suggestion:
            'Honor your max trades per day limit — stopping on time protects your best days.',
        });
      }
    }
  }

  // 10. STREAKS: performance after 2+ consecutive losses
  {
    const afterTwoLosses: FlatTrade[] = [];
    const baselineTrades: FlatTrade[] = [];
    let consecutiveLosses = 0;

    for (const ft of flatTrades) {
      if (consecutiveLosses >= 2) {
        afterTwoLosses.push(ft);
      } else {
        baselineTrades.push(ft);
      }
      if (ft.outcome < 0) {
        consecutiveLosses += 1;
      } else if (ft.outcome > 0) {
        consecutiveLosses = 0;
      }
    }

    if (
      afterTwoLosses.length >= PATTERN_MIN_BUCKET_TRADES &&
      baselineTrades.length >= PATTERN_MIN_BUCKET_TRADES
    ) {
      const streakStats = computeBucketStats(afterTwoLosses);
      const baseStats = computeBucketStats(baselineTrades);
      if (round2(baseStats.avgR - streakStats.avgR) >= 0.25 && streakStats.avgR < 0) {
        detected.push({
          id: 'streak-after-two-losses',
          title: 'Performance tends to dip after 2+ losses in a row',
          summary: `So far, trades taken after 2+ consecutive losses average ${fmtSignedR(streakStats.avgR)} with a ${Math.round(streakStats.ruleBreakRate)}% rule-break rate (${streakStats.trades} trades) vs ${fmtSignedR(baseStats.avgR)} otherwise.`,
          evidence: toEvidence(streakStats),
          confidence: getConfidenceFromSample(
            Math.min(streakStats.trades, baseStats.trades)
          ),
          severity: 'leak',
          suggestion:
            'After 2 consecutive stop losses, pause for the session or step down to half risk.',
        });
      }
    }
  }

  // Sort: leak first, then strength, then info; within each by absolute net R impact descending
  detected.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const rDiff = Math.abs(b.evidence.netR) - Math.abs(a.evidence.netR);
    if (Math.abs(rDiff) > 0.005) return rDiff;
    return Math.abs(b.evidence.netDollar) - Math.abs(a.evidence.netDollar);
  });

  return {
    locked: false,
    totalTrades,
    unlockTarget: PATTERN_UNLOCK_MIN_TRADES,
    patterns: detected.slice(0, PATTERN_MAX_RESULTS),
  };
}
