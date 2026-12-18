import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PATTERN_UNLOCK_MIN_TRADES,
  findTradingPatterns,
  getConfidenceFromSample,
} from '../patternFinder';
import { DEFAULT_ACCOUNT_SETTINGS } from '../../types/settings';
import { DayRecord } from '../../types/day';
import { TradeEntry } from '../../types/trade';
import { shiftDateISO } from '../formatters';

function makeTrade(partial: Partial<TradeEntry> = {}): TradeEntry {
  return {
    id: partial.id || `t-${Math.random().toString(36).slice(2, 7)}`,
    tradeNumber: partial.tradeNumber ?? 1,
    session: partial.session || 'NY',
    asset: partial.asset || 'XAUUSD',
    riskPercent: partial.riskPercent ?? 1,
    riskAmount: partial.riskAmount ?? 100,
    setupQuality: 4,
    disciplineScore: 5,
    outcome: partial.outcome ?? 200,
    mistakes: partial.mistakes || ['None'],
    notes: '',
    charts: [],
    ...(partial.entryTime !== undefined ? { entryTime: partial.entryTime } : {}),
    createdAt: '2026-12-01T14:00:00.000Z',
  };
}

function makeDay(
  date: string,
  trades: TradeEntry[],
  extra: Partial<DayRecord> = {}
): DayRecord {
  return {
    date,
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: true,
      mentalStateCalm: true,
    },
    trades: trades.map((t, idx) => ({ ...t, tradeNumber: idx + 1 })),
    audit: {
      stuckToMaxTrades: true,
      respectedRiskCap: true,
      executedInAllowedWindows: true,
      emotions: [],
      customEmotion: '',
      keyLesson: '',
    },
    updatedAt: `${date}T18:00:00.000Z`,
    ...extra,
  };
}

test('pattern finder is locked below 30 trades and unlocks at 30', () => {
  const days29: Record<string, DayRecord> = {};
  for (let i = 0; i < 29; i++) {
    const d = shiftDateISO('2026-10-01', i);
    days29[d] = makeDay(d, [makeTrade({ id: `t-${i}` })]);
  }

  const resLocked = findTradingPatterns(days29, DEFAULT_ACCOUNT_SETTINGS);
  assert.equal(resLocked.locked, true);
  assert.equal(resLocked.totalTrades, 29);
  assert.equal(resLocked.unlockTarget, PATTERN_UNLOCK_MIN_TRADES);
  assert.deepEqual(resLocked.patterns, []);

  // Add 30th trade -> unlocks
  const d30 = shiftDateISO('2026-10-01', 29);
  const days30: Record<string, DayRecord> = {
    ...days29,
    [d30]: makeDay(d30, [makeTrade({ id: 't-29' })]),
  };
  const resUnlocked = findTradingPatterns(days30, DEFAULT_ACCOUNT_SETTINGS);
  assert.equal(resUnlocked.locked, false);
  assert.equal(resUnlocked.totalTrades, 30);
});

test('confidence thresholds map 5-9=low, 10-19=medium, 20+=good', () => {
  assert.equal(getConfidenceFromSample(5), 'low');
  assert.equal(getConfidenceFromSample(9), 'low');
  assert.equal(getConfidenceFromSample(10), 'medium');
  assert.equal(getConfidenceFromSample(19), 'medium');
  assert.equal(getConfidenceFromSample(20), 'good');
  assert.equal(getConfidenceFromSample(42), 'good');
});

test('bucket minimum (< 5 in either bucket) suppresses detector', () => {
  // 30 trades total: 26 XAUUSD (+2R) and only 4 EURUSD (-2R) -> EURUSD bucket < 5 -> no pair pattern
  const daysMap: Record<string, DayRecord> = {};
  for (let i = 0; i < 30; i++) {
    const d = shiftDateISO('2026-10-01', i);
    const isEur = i < 4;
    daysMap[d] = makeDay(d, [
      makeTrade({
        id: `t-${i}`,
        asset: isEur ? 'EURUSD' : 'XAUUSD',
        outcome: isEur ? -200 : 200,
        riskAmount: 100,
      }),
    ]);
  }

  const res = findTradingPatterns(daysMap, DEFAULT_ACCOUNT_SETTINGS);
  assert.equal(res.locked, false);
  assert.equal(
    res.patterns.some((p) => p.id.startsWith('asset-')),
    false
  );
});

test('after-loss detector operates strictly within the same day (never crosses day boundaries)', () => {
  // 30 single-trade days alternating loss (-1R) and win (+2R):
  // If detector mistakenly crossed day boundaries, it would see 15 after-loss and 14 after-win!
  // Because each day has only 1 trade, same-day afterLoss=0 and afterWin=0 -> must NOT emit after-loss pattern.
  const singleTradeDays: Record<string, DayRecord> = {};
  for (let i = 0; i < 30; i++) {
    const d = shiftDateISO('2026-09-01', i);
    singleTradeDays[d] = makeDay(d, [
      makeTrade({
        id: `sd-${i}`,
        outcome: i % 2 === 0 ? -100 : 200,
        riskAmount: 100,
        mistakes: i % 2 === 1 ? ['FOMO'] : ['None'],
      }),
    ]);
  }

  const resSingle = findTradingPatterns(singleTradeDays, DEFAULT_ACCOUNT_SETTINGS);
  assert.equal(
    resSingle.patterns.some((p) => p.id === 'after-loss-same-day'),
    false
  );

  // Now create 15 multi-trade days:
  // 8 days: Loss -> Loss (FOMO)  (8 same-day after-loss trades, -1.5R, 100% rule break)
  // 8 days: Win  -> Win  (Clean) (8 same-day after-win trades, +2R, 0% rule break)
  // Total = 32 trades -> MUST detect 'after-loss-same-day' with confidence 'low' (min bucket = 8)
  const multiTradeDays: Record<string, DayRecord> = {};
  for (let i = 0; i < 8; i++) {
    const d = shiftDateISO('2026-10-01', i);
    multiTradeDays[d] = makeDay(d, [
      makeTrade({ id: `l1-${i}`, outcome: -100, riskAmount: 100 }),
      makeTrade({
        id: `l2-${i}`,
        outcome: -150,
        riskAmount: 100,
        mistakes: ['Revenge Trade'],
      }),
    ]);
  }
  for (let i = 0; i < 8; i++) {
    const d = shiftDateISO('2026-10-15', i);
    multiTradeDays[d] = makeDay(d, [
      makeTrade({ id: `w1-${i}`, outcome: 150, riskAmount: 100 }),
      makeTrade({ id: `w2-${i}`, outcome: 200, riskAmount: 100 }),
    ]);
  }

  const resMulti = findTradingPatterns(multiTradeDays, DEFAULT_ACCOUNT_SETTINGS);
  const afterLossPattern = resMulti.patterns.find(
    (p) => p.id === 'after-loss-same-day'
  );
  assert.ok(afterLossPattern);
  assert.equal(afterLossPattern.severity, 'leak');
  assert.equal(afterLossPattern.confidence, 'low'); // weaker bucket = 8 (5-9)
  assert.equal(afterLossPattern.evidence.trades, 8);
});

test('pattern finder handles zero-risk trades safely without NaN or crashing', () => {
  const daysMap: Record<string, DayRecord> = {};
  for (let i = 0; i < 32; i++) {
    const d = shiftDateISO('2026-10-01', i);
    daysMap[d] = makeDay(d, [
      makeTrade({
        id: `zr-${i}`,
        asset: i < 16 ? 'GBPUSD' : 'XAUUSD',
        riskAmount: i % 4 === 0 ? 0 : 100, // every 4th trade has 0 risk
        outcome: i < 16 ? -150 : 250,
      }),
    ]);
  }

  const res = findTradingPatterns(daysMap, DEFAULT_ACCOUNT_SETTINGS);
  assert.equal(res.locked, false);
  for (const p of res.patterns) {
    assert.equal(Number.isFinite(p.evidence.avgR), true);
    assert.equal(Number.isFinite(p.evidence.netR), true);
    assert.equal(Number.isFinite(p.evidence.winRate), true);
  }
});
