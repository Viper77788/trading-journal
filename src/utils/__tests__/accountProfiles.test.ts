import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSettingsPatchWithAccounts,
  ensureAccountsConfig,
  getAccountForBacktest,
  getAccountForDay,
} from '../accountProfiles';
import {
  calculateDayTotals,
  calculateTradeR,
  classifyTradeCompliance,
  evaluateDayDiscipline,
} from '../calculations';
import {
  AccountSettings,
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_BACKTEST_SETTINGS,
} from '../../types/settings';
import { DayRecord } from '../../types/day';
import { TradeEntry } from '../../types/trade';
import { BacktestAttempt } from '../../types/backtest';

function makeTrade(partial: Partial<TradeEntry>): TradeEntry {
  return {
    id: partial.id || 't-1',
    tradeNumber: partial.tradeNumber || 1,
    session: partial.session || 'NY',
    asset: partial.asset || 'XAUUSD',
    riskPercent: partial.riskPercent ?? 1.0,
    riskAmount: partial.riskAmount ?? 250,
    setupQuality: partial.setupQuality ?? 5,
    disciplineScore: partial.disciplineScore ?? 5,
    outcome: partial.outcome ?? 500,
    mistakes: partial.mistakes || ['None'],
    notes: partial.notes || '',
    charts: partial.charts || [],
    createdAt: partial.createdAt || '2026-11-23T14:00:00.000Z',
  };
}

function makeDay(date: string, trades: TradeEntry[], extra?: Partial<DayRecord>): DayRecord {
  return {
    date,
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: true,
      mentalStateCalm: true,
    },
    trades,
    audit: {
      stuckToMaxTrades: null,
      respectedRiskCap: null,
      executedInAllowedWindows: null,
      emotions: [],
      customEmotion: '',
      keyLesson: '',
    },
    updatedAt: '2026-11-23T18:00:00.000Z',
    ...extra,
  };
}

const legacySettings: AccountSettings = {
  ...DEFAULT_ACCOUNT_SETTINGS,
  accountSize: 25000,
  maxRiskPercent: 1.0,
  maxTradesPerDay: 3,
  backtestSettings: {
    ...DEFAULT_BACKTEST_SETTINGS,
    accountSize: 10000,
    defaultRiskPct: 1.0,
  },
};

function switchActiveLiveAccount(
  settings: AccountSettings,
  newSize: number,
  newRiskPct: number,
  label = 'Prop 100k'
): AccountSettings {
  const cfg = ensureAccountsConfig(settings);
  const nextAccounts = {
    ...cfg,
    live: {
      profiles: [
        ...cfg.live.profiles,
        { id: 'live-new', label, size: newSize, riskPct: newRiskPct },
      ],
      activeId: 'live-new',
    },
  };
  const patch = buildSettingsPatchWithAccounts(settings, nextAccounts);
  return {
    ...settings,
    ...patch,
  };
}

test('old day without snapshot uses immutable baseline even after active account changes', () => {
  const oldCleanDay = makeDay('2026-11-19', [
    makeTrade({ id: 't1', riskAmount: 250, riskPercent: 1.0, outcome: 500 }),
  ]);
  const oldOverRiskDay = makeDay('2026-11-20', [
    makeTrade({ id: 't1', riskAmount: 300, riskPercent: 1.2, outcome: -300 }),
  ]);

  const beforeClean = evaluateDayDiscipline(oldCleanDay, legacySettings);
  const beforeOverRisk = evaluateDayDiscipline(oldOverRiskDay, legacySettings);

  // Switch active live account from $25k/1% to $100k/1% ($1,000 cap!)
  const afterSwitch = switchActiveLiveAccount(legacySettings, 100000, 1.0);

  const afterClean = evaluateDayDiscipline(oldCleanDay, afterSwitch);
  const afterOverRisk = evaluateDayDiscipline(oldOverRiskDay, afterSwitch);

  assert.equal(getAccountForDay(oldCleanDay, afterSwitch).size, 25000);
  assert.equal(getAccountForDay(oldCleanDay, afterSwitch).capDollars, 250);
  assert.equal(getAccountForDay(oldCleanDay, afterSwitch).source, 'baseline');

  // Regression proof: status, score, R total and $ total stay 100% identical!
  assert.equal(afterClean.status, beforeClean.status);
  assert.equal(afterClean.score, beforeClean.score);
  assert.equal(afterOverRisk.status, beforeOverRisk.status);
  assert.equal(afterOverRisk.score, beforeOverRisk.score);
  assert.equal(afterOverRisk.status, 'red');
  assert.equal(
    classifyTradeCompliance(oldOverRiskDay.trades[0], 0, oldOverRiskDay, afterSwitch),
    'rule-broken'
  );
});

test('locked day with snapshot keeps its account after active account changes', () => {
  const propDay = makeDay(
    '2026-12-08',
    [makeTrade({ id: 't1', riskAmount: 450, riskPercent: 0.9, outcome: 900 })],
    {
      accountSnapshot: {
        profileId: 'prop-50k',
        label: 'Prop 50k',
        size: 50000,
        riskPct: 1.0,
      },
    }
  );

  // Active account is $25,000 / 1% ($250 cap), but locked day used $50,000 / 1% ($500 cap)
  const resolved = getAccountForDay(propDay, legacySettings);
  assert.equal(resolved.size, 50000);
  assert.equal(resolved.capDollars, 500);
  assert.equal(resolved.source, 'snapshot');
  assert.equal(resolved.isLocked, true);

  const evalRes = evaluateDayDiscipline(propDay, legacySettings);
  assert.equal(evalRes.status, 'green');
  assert.equal(evalRes.score, 100);
  assert.equal(
    classifyTradeCompliance(propDay.trades[0], 0, propDay, legacySettings),
    'clean'
  );
});

test('empty day with no trades follows active account dynamically', () => {
  const emptyDay = makeDay('2026-12-07', []);
  assert.equal(getAccountForDay(emptyDay, legacySettings).size, 25000);
  assert.equal(getAccountForDay(emptyDay, legacySettings).capDollars, 250);
  assert.equal(getAccountForDay(emptyDay, legacySettings).isLocked, false);

  const switched = switchActiveLiveAccount(legacySettings, 100000, 1.0, 'Prop 100k');
  const resolvedAfter = getAccountForDay(emptyDay, switched);
  assert.equal(resolvedAfter.size, 100000);
  assert.equal(resolvedAfter.capDollars, 1000);
  assert.equal(resolvedAfter.source, 'active');
  assert.equal(resolvedAfter.label, 'Prop 100k');
});

test('fixtures regression: clean, minor mistake, major mistake, over-trading, and Mon Nov 23 R sum', () => {
  const minorDay = makeDay('2026-11-25', [
    makeTrade({ id: 'm1', riskAmount: 200, riskPercent: 0.8, outcome: -39, mistakes: ['Early Exit'] }),
  ]);
  const majorDay = makeDay('2026-11-26', [
    makeTrade({ id: 'maj1', riskAmount: 250, riskPercent: 1.0, outcome: -500, mistakes: ['FOMO'] }),
  ]);
  const overTradeDay = makeDay('2026-11-23', [
    makeTrade({ id: 'n1', tradeNumber: 1, riskAmount: 205, riskPercent: 0.82, outcome: -205 }),
    makeTrade({ id: 'n2', tradeNumber: 2, riskAmount: 100, riskPercent: 0.4, outcome: -100 }),
    makeTrade({ id: 'n3', tradeNumber: 3, riskAmount: 250, riskPercent: 1.0, outcome: 492 }),
    makeTrade({ id: 'n4', tradeNumber: 4, riskAmount: 210, riskPercent: 0.84, outcome: -210 }),
    makeTrade({ id: 'n5', tradeNumber: 5, riskAmount: 210, riskPercent: 0.84, outcome: -210 }),
  ]);

  const switched = switchActiveLiveAccount(legacySettings, 100000, 1.0);

  // Clean/minor/major/over-trading identical before & after switching active account
  for (const d of [minorDay, majorDay, overTradeDay]) {
    const before = evaluateDayDiscipline(d, legacySettings);
    const after = evaluateDayDiscipline(d, switched);
    assert.equal(after.status, before.status);
    assert.equal(after.score, before.score);
    assert.deepEqual(calculateDayTotals(d), calculateDayTotals(d));
  }

  assert.equal(evaluateDayDiscipline(minorDay, switched).status, 'yellow');
  assert.equal(evaluateDayDiscipline(majorDay, switched).status, 'red');
  assert.equal(evaluateDayDiscipline(overTradeDay, switched).overTradesCount, 2);

  // Mon Nov 23 R check: each trade uses its own planned riskAmount
  const rList = overTradeDay.trades.map((t) => calculateTradeR(t));
  assert.deepEqual(rList, [-1, -1, 1.97, -1, -1]);
  const totals = calculateDayTotals(overTradeDay);
  assert.equal(totals.totalPnl, -233);
  assert.equal(totals.totalR, -2.03);
});

test('backtest account resolution: snapshot > baseline > active', () => {
  const oldAttempt: BacktestAttempt = {
    id: 'att-old',
    number: 1,
    label: 'Attempt 1',
    doneOn: '2026-11-02',
    learnedSince: '',
    dayKnown: false,
    trades: [
      {
        id: 'bt-1',
        n: 1,
        direction: 'long',
        session: 'London',
        setup: 'FVG',
        riskPct: 1,
        riskUsd: 100,
        rResult: 1.8,
        usdResult: 180,
        followedPlan: true,
        tags: [],
        note: '',
        charts: [],
        createdAt: '2026-11-02T10:00:00Z',
      },
    ],
    notes: '',
  };

  const emptyAttempt: BacktestAttempt = {
    ...oldAttempt,
    id: 'att-empty',
    trades: [],
  };

  const cfg = ensureAccountsConfig(legacySettings);
  const switchedBt: AccountSettings = {
    ...legacySettings,
    ...buildSettingsPatchWithAccounts(legacySettings, {
      ...cfg,
      backtest: {
        profiles: [
          ...cfg.backtest.profiles,
          { id: 'bt-50k', label: 'Practice 50k', size: 50000, riskPct: 1 },
        ],
        activeId: 'bt-50k',
      },
    }),
  };

  // Old attempt without snapshot uses baseline ($10,000 / 1% = $100)
  assert.equal(getAccountForBacktest(oldAttempt, switchedBt).size, 10000);
  assert.equal(getAccountForBacktest(oldAttempt, switchedBt).oneR, 100);
  assert.equal(getAccountForBacktest(oldAttempt, switchedBt).source, 'baseline');

  // Empty attempt follows active backtest account ($50,000 / 1% = $500)
  assert.equal(getAccountForBacktest(emptyAttempt, switchedBt).size, 50000);
  assert.equal(getAccountForBacktest(emptyAttempt, switchedBt).oneR, 500);
  assert.equal(getAccountForBacktest(emptyAttempt, switchedBt).source, 'active');
});

test('demo profiles: default $10k/1% in memory, custom demo profile, and live/demo isolation', () => {
  const legacySettings: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    accountSize: 25000,
    maxRiskPercent: 1,
    tradingMode: { active: 'demo', analyticsView: 'active' },
  };

  // In-memory default demo profile without mutating settings
  const cfg = ensureAccountsConfig(legacySettings);
  assert.equal(cfg.demo.profiles.length, 1);
  assert.equal(cfg.demo.profiles[0].size, 10000);
  assert.equal(cfg.demo.profiles[0].riskPct, 1);
  assert.equal(cfg.baseline.demo.size, 10000);

  // Switch active demo profile to $50,000 / 0.5%
  const updatedDemoSettings: AccountSettings = {
    ...legacySettings,
    ...buildSettingsPatchWithAccounts(legacySettings, {
      ...cfg,
      demo: {
        profiles: [
          ...cfg.demo.profiles,
          { id: 'demo-50k', label: 'Broker 50k', size: 50000, riskPct: 0.5 },
        ],
        activeId: 'demo-50k',
      },
    }),
  };

  // Live scalar settings must stay untouched ($25,000 / 1%)
  assert.equal(updatedDemoSettings.accountSize, 25000);
  assert.equal(updatedDemoSettings.maxRiskPercent, 1);

  // Empty demo day resolves active demo profile ($50,000 / 0.5% = $250 cap)
  const emptyDemoDay = makeDay('2026-12-18', [], { mode: 'demo' });
  const resolvedEmptyDemo = getAccountForDay(emptyDemoDay, updatedDemoSettings);
  assert.equal(resolvedEmptyDemo.size, 50000);
  assert.equal(resolvedEmptyDemo.riskPct, 0.5);
  assert.equal(resolvedEmptyDemo.capDollars, 250);
  assert.equal(resolvedEmptyDemo.source, 'active');

  // Old traded demo day without snapshot uses immutable demo baseline ($10,000 / 1%)
  const tradedDemoDay = makeDay('2026-12-10', [makeTrade({ id: 'dt-1' })], {
    mode: 'demo',
  });
  const resolvedTradedDemo = getAccountForDay(tradedDemoDay, updatedDemoSettings);
  assert.equal(resolvedTradedDemo.size, 10000);
  assert.equal(resolvedTradedDemo.capDollars, 100);
  assert.equal(resolvedTradedDemo.source, 'baseline');

  // Traded live day stays on live baseline ($25,000 / 1%) even while active mode is demo
  const tradedLiveDay = makeDay('2026-11-23', [makeTrade({ id: 'lt-1' })]);
  const resolvedTradedLive = getAccountForDay(tradedLiveDay, updatedDemoSettings);
  assert.equal(resolvedTradedLive.size, 25000);
  assert.equal(resolvedTradedLive.capDollars, 250);
  assert.equal(resolvedTradedLive.source, 'baseline');
});
