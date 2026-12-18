import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveMode,
  getAnalyticsViewSetting,
  getDayMode,
  getEffectiveDayMode,
  resolveAnalyticsMode,
  selectDaysForView,
} from '../tradingMode';
import { getAccountForDay } from '../accountProfiles';
import { mergeAccountSettingsForWrite } from '../backtestMerge';
import { AccountSettings, DEFAULT_ACCOUNT_SETTINGS } from '../../types/settings';
import { DayRecord } from '../../types/day';
import { TradeEntry } from '../../types/trade';

function makeTrade(id: string): TradeEntry {
  return {
    id,
    tradeNumber: 1,
    session: 'NY',
    asset: 'XAUUSD',
    riskPercent: 1,
    riskAmount: 250,
    setupQuality: 4,
    disciplineScore: 5,
    outcome: 500,
    mistakes: ['None'],
    notes: '',
    charts: [],
    createdAt: '2026-12-01T14:00:00.000Z',
  };
}

function makeDay(
  date: string,
  opts: { mode?: 'live' | 'demo'; trades?: TradeEntry[] } = {}
): DayRecord {
  return {
    date,
    ...(opts.mode ? { mode: opts.mode } : {}),
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: true,
      mentalStateCalm: true,
    },
    trades: opts.trades ?? [makeTrade(`${date}-t1`)],
    audit: {
      stuckToMaxTrades: true,
      respectedRiskCap: true,
      executedInAllowedWindows: true,
      emotions: [],
      customEmotion: '',
      keyLesson: '',
    },
    updatedAt: '2026-12-01T16:00:00.000Z',
  };
}

test('old settings and days without mode fields default safely to live + active', () => {
  const legacySettings: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    tradingMode: undefined,
  };
  const legacyDay = makeDay('2026-11-15'); // no mode property

  assert.equal(getActiveMode(legacySettings), 'live');
  assert.equal(getActiveMode(undefined), 'live');
  assert.equal(getAnalyticsViewSetting(legacySettings), 'active');
  assert.equal(resolveAnalyticsMode(legacySettings), 'live');
  assert.equal(getDayMode(legacyDay), 'live');
  assert.equal(getDayMode(undefined), 'live');
});

test('selectDaysForView filters correctly for every analyticsView option', () => {
  const daysMap: Record<string, DayRecord> = {
    '2026-11-20': makeDay('2026-11-20'), // legacy -> live
    '2026-11-21': makeDay('2026-11-21', { mode: 'live' }),
    '2026-11-22': makeDay('2026-11-22', { mode: 'demo' }),
    '2026-11-23': makeDay('2026-11-23', { mode: 'demo' }),
  };

  // active = live, analyticsView = active -> live only
  const liveActive: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    tradingMode: { active: 'live', analyticsView: 'active' },
  };
  assert.deepEqual(
    Object.keys(selectDaysForView(daysMap, liveActive)).sort(),
    ['2026-11-20', '2026-11-21']
  );

  // active = demo, analyticsView = active -> demo only
  const demoActive: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    tradingMode: { active: 'demo', analyticsView: 'active' },
  };
  assert.equal(resolveAnalyticsMode(demoActive), 'demo');
  assert.deepEqual(
    Object.keys(selectDaysForView(daysMap, demoActive)).sort(),
    ['2026-11-22', '2026-11-23']
  );

  // active = demo, analyticsView = live -> live only
  const forcedLive: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    tradingMode: { active: 'demo', analyticsView: 'live' },
  };
  assert.equal(resolveAnalyticsMode(forcedLive), 'live');
  assert.deepEqual(
    Object.keys(selectDaysForView(daysMap, forcedLive)).sort(),
    ['2026-11-20', '2026-11-21']
  );

  // active = live, analyticsView = demo -> demo only
  const forcedDemo: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    tradingMode: { active: 'live', analyticsView: 'demo' },
  };
  assert.equal(resolveAnalyticsMode(forcedDemo), 'demo');
  assert.deepEqual(
    Object.keys(selectDaysForView(daysMap, forcedDemo)).sort(),
    ['2026-11-22', '2026-11-23']
  );

  // analyticsView = all -> both live and demo
  const allView: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    tradingMode: { active: 'demo', analyticsView: 'all' },
  };
  assert.equal(resolveAnalyticsMode(allView), 'all');
  assert.deepEqual(
    Object.keys(selectDaysForView(daysMap, allView)).sort(),
    ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23']
  );
});

test('switching active mode never changes an old traded day resolved account or effective mode', () => {
  const oldLiveDay = makeDay('2026-11-10'); // legacy live day with trades, no snapshot

  const liveSettings: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    accountSize: 25000,
    maxRiskPercent: 1,
    tradingMode: { active: 'live', analyticsView: 'active' },
  };
  const switchedToDemo: AccountSettings = {
    ...liveSettings,
    tradingMode: { active: 'demo', analyticsView: 'active' },
  };

  const resolvedBefore = getAccountForDay(oldLiveDay, liveSettings);
  const resolvedAfter = getAccountForDay(oldLiveDay, switchedToDemo);

  assert.equal(resolvedBefore.size, 25000);
  assert.equal(resolvedAfter.size, 25000);
  assert.equal(resolvedAfter.source, 'baseline');
  assert.equal(getEffectiveDayMode(oldLiveDay, switchedToDemo), 'live');

  // Empty new day follows active mode (demo -> $10,000 default demo profile)
  const emptyDay = makeDay('2026-12-18', { trades: [] });
  assert.equal(getEffectiveDayMode(emptyDay, switchedToDemo), 'demo');
  const emptyResolved = getAccountForDay(emptyDay, switchedToDemo);
  assert.equal(emptyResolved.size, 10000);
  assert.equal(emptyResolved.riskPct, 1);
  assert.equal(emptyResolved.source, 'active');
});

test('mergeAccountSettingsForWrite carries through tradingMode and preserves per-bucket baselines', () => {
  const server: Partial<AccountSettings> = {
    accountSize: 25000,
    maxRiskPercent: 1,
    tradingMode: { active: 'live', analyticsView: 'active' },
    accounts: {
      live: {
        profiles: [{ id: 'live-default', label: '', size: 25000, riskPct: 1 }],
        activeId: 'live-default',
      },
      backtest: {
        profiles: [{ id: 'bt-default', label: '', size: 10000, riskPct: 1 }],
        activeId: 'bt-default',
      },
      baseline: {
        live: { size: 25000, riskPct: 1 },
        backtest: { size: 10000, riskPct: 1 },
      },
    },
  };

  const merged = mergeAccountSettingsForWrite(server, {
    tradingMode: { active: 'demo', analyticsView: 'demo' },
  });

  assert.deepEqual(merged.tradingMode, {
    active: 'demo',
    analyticsView: 'demo',
  });
  assert.equal(merged.accounts?.baseline.live.size, 25000);
});
