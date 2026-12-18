import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTimeDayAnalytics,
  getWeekdayIndexMonSun,
  isValidEntryTime,
  parseEntryHour,
} from '../timeDayAnalytics';
import { DayRecord } from '../../types/day';
import { TradeEntry } from '../../types/trade';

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

function makeDay(date: string, trades: TradeEntry[]): DayRecord {
  return {
    date,
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: true,
      mentalStateCalm: true,
    },
    trades,
    audit: {
      stuckToMaxTrades: true,
      respectedRiskCap: true,
      executedInAllowedWindows: true,
      emotions: [],
      customEmotion: '',
      keyLesson: '',
    },
    updatedAt: `${date}T18:00:00.000Z`,
  };
}

test('weekday mapping is strictly Monday=0 through Sunday=6', () => {
  // 2026-11-30 is Monday .. 2026-12-06 is Sunday
  assert.equal(getWeekdayIndexMonSun('2026-11-30'), 0); // Mon
  assert.equal(getWeekdayIndexMonSun('2026-12-01'), 1); // Tue
  assert.equal(getWeekdayIndexMonSun('2026-12-02'), 2); // Wed
  assert.equal(getWeekdayIndexMonSun('2026-12-03'), 3); // Thu
  assert.equal(getWeekdayIndexMonSun('2026-12-04'), 4); // Fri
  assert.equal(getWeekdayIndexMonSun('2026-12-05'), 5); // Sat
  assert.equal(getWeekdayIndexMonSun('2026-12-06'), 6); // Sun
});

test('entryTime validation and hour parsing handles valid and invalid strings', () => {
  assert.equal(isValidEntryTime('09:30'), true);
  assert.equal(isValidEntryTime('00:00'), true);
  assert.equal(isValidEntryTime('23:59'), true);
  assert.equal(isValidEntryTime('24:00'), false);
  assert.equal(isValidEntryTime('9:30'), false);
  assert.equal(isValidEntryTime(''), false);

  assert.equal(parseEntryHour('09:45'), 9);
  assert.equal(parseEntryHour('14:05'), 14);
  assert.equal(parseEntryHour(undefined), null);
  assert.equal(parseEntryHour('invalid'), null);
});

test('trades without entryTime are excluded from hourly grid but included in weekday & session totals', () => {
  // 2026-11-30 = Monday
  const daysMap: Record<string, DayRecord> = {
    '2026-11-30': makeDay('2026-11-30', [
      makeTrade({ id: 't1', session: 'NY', entryTime: '09:30', outcome: 200, riskAmount: 100 }),
      makeTrade({ id: 't2', session: 'London', outcome: -100, riskAmount: 100 }), // no entryTime
      makeTrade({ id: 't3', session: 'NY', entryTime: '', outcome: 150, riskAmount: 100 }), // empty entryTime
    ]),
  };

  const summary = computeTimeDayAnalytics(daysMap);
  assert.equal(summary.totalTrades, 3);
  assert.equal(summary.timedTradesCount, 1);
  assert.equal(summary.untimedTradesCount, 2);
  assert.deepEqual(summary.activeHours, [9]);

  // Hourly grid only has Mon 09:00 with 1 trade
  const mon9 = summary.hourlyGrid['0-9'];
  assert.ok(mon9);
  assert.equal(mon9.trades, 1);
  assert.equal(mon9.netR, 2);
  assert.equal(mon9.isLowSample, true);

  // Weekday total for Mon includes all 3 trades
  const monTotal = summary.weekdayTotals[0];
  assert.equal(monTotal.trades, 3);
  assert.equal(monTotal.netDollar, 250);
  assert.equal(monTotal.netR, 2.5);

  // Session grid includes untimed trades too
  assert.equal(summary.sessionGrid['0-NY'].trades, 2);
  assert.equal(summary.sessionGrid['0-London'].trades, 1);
});

test('zero-risk trades do not divide by zero or crash and are skipped from R metrics', () => {
  const daysMap: Record<string, DayRecord> = {
    '2026-12-01': makeDay('2026-12-01', [
      makeTrade({ id: 't-zero', entryTime: '10:00', riskAmount: 0, outcome: 500 }),
      makeTrade({ id: 't-normal', entryTime: '10:15', riskAmount: 100, outcome: 200 }),
    ]),
  };

  const summary = computeTimeDayAnalytics(daysMap);
  const tue10 = summary.hourlyGrid['1-10'];
  assert.ok(tue10);
  assert.equal(tue10.trades, 2);
  assert.equal(tue10.rTradesCount, 1);
  assert.equal(tue10.netDollar, 700);
  // Only the 1 valid-risk trade (+2R) counts in R metrics -> avgR = 2, not NaN or 1
  assert.equal(tue10.netR, 2);
  assert.equal(tue10.avgR, 2);
  assert.equal(Number.isFinite(tue10.avgR), true);
});
