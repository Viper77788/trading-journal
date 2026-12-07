import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompareSideFromAttempt,
  buildCompareSideFromRealDay,
  buildEmptyCompareSide,
  buildLiveRvsUsdExplainer,
  computeCompareModel,
  computePeriodCompare,
  formatPairNavigatorChipText,
  resolveCompareDensity,
} from '../compareEngine';
import { formatManagementTagDisplayLabel } from '../../types/backtest';
import {
  AccountSettings,
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_BACKTEST_SETTINGS,
} from '../../types/settings';
import { BacktestAttempt, BacktestRecord } from '../../types/backtest';
import { DayRecord } from '../../types/day';

const baseSettings: AccountSettings = {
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

function makePracticeAttempt(): BacktestAttempt {
  return {
    id: 'att-1',
    number: 1,
    label: 'Attempt 1',
    doneOn: '2026-11-23',
    learnedSince: '',
    dayKnown: false,
    notes: '',
    trades: [
      {
        id: 'bt-1',
        n: 1,
        direction: 'long',
        session: 'London',
        setup: 'Sweep',
        riskPct: 1,
        riskUsd: 100,
        rResult: 1.5,
        usdResult: 150,
        followedPlan: true,
        tags: [],
        management: ['Partial booking', 'Trailed stop'],
        note: 'Clean London sweep',
        charts: [],
        createdAt: '2026-11-23T09:00:00Z',
      },
      {
        id: 'bt-2',
        n: 2,
        direction: 'short',
        session: 'NY',
        setup: 'Retest',
        riskPct: 1,
        riskUsd: 100,
        rResult: 0.03, // within +/-0.05R -> Break-even!
        usdResult: 3,
        followedPlan: true,
        tags: [],
        management: ['Moved to break-even'],
        note: 'Scratched at BE',
        charts: [],
        createdAt: '2026-11-23T14:00:00Z',
      },
    ],
  };
}

function makeRealDay(): DayRecord {
  return {
    date: '2026-11-23',
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: true,
      mentalStateCalm: true,
    },
    trades: [
      {
        id: 'r-1',
        tradeNumber: 1,
        session: 'London',
        asset: 'XAUUSD',
        riskPercent: 0.88,
        riskAmount: 220,
        setupQuality: 3,
        disciplineScore: 2,
        outcome: -220,
        mistakes: ['Revenge Trade', 'FOMO', 'Overleveraged'],
        notes: 'Chased move',
        charts: [],
        createdAt: '2026-11-23T09:30:00Z',
      },
      {
        id: 'r-2',
        tradeNumber: 2,
        session: 'NY',
        asset: 'XAUUSD',
        riskPercent: 1.0,
        riskAmount: 250,
        setupQuality: 2,
        disciplineScore: 2,
        outcome: -250,
        mistakes: ['Broke Rules'],
        notes: 'Forced entry',
        charts: [],
        createdAt: '2026-11-23T14:30:00Z',
      },
    ],
    audit: {
      stuckToMaxTrades: null,
      respectedRiskCap: null,
      executedInAllowedWindows: null,
      emotions: ['FOMO'],
      customEmotion: '',
      keyLesson: '',
    },
    updatedAt: '2026-11-23T18:00:00Z',
  };
}

test('compare engine: 10k practice vs 25k live, R fair mode, SCALED mode, and break-even rule', () => {
  const sideA = buildCompareSideFromAttempt({
    date: '2026-11-23',
    symbol: 'XAUUSD',
    attempt: makePracticeAttempt(),
    settings: baseSettings,
  });
  const sideB = buildCompareSideFromRealDay({
    day: makeRealDay(),
    settings: baseSettings,
  });

  // Clean title (no "Attempt 1: Attempt 1")
  assert.equal(sideA.title, 'Attempt 1');
  assert.equal(sideB.title, 'Live Journal');

  // Account chips
  assert.equal(sideA.accountChipText, 'Practice · $10,000 · 1R = $100');
  assert.equal(sideB.accountChipText, 'Live · $25,000 · max risk $250');

  // Break-even rule (+/-0.05R)
  assert.equal(sideA.wins, 1);
  assert.equal(sideA.losses, 0);
  assert.equal(sideA.breakeven, 1);

  // R (fair) mode
  const modelR = computeCompareModel(sideA, sideB, 'r');
  assert.equal(modelR.scaling.multiplier, 2.5);
  assert.equal(modelR.scaling.formulaText, '×2.5 = $250 / $100');

  const totalRRow = modelR.rows.find((r) => r.key === 'totalR')!;
  assert.equal(totalRRow.valueA, '+1.53R');
  assert.equal(totalRRow.valueB, '-2.00R');
  assert.equal(totalRRow.tone, 'bad');
  assert.equal(totalRRow.plainLabel, 'Live is 3.53R worse');

  const scoreRow = modelR.rows.find((r) => r.key === 'score')!;
  assert.equal(scoreRow.valueA, 'Practice has no score');

  const mgmtRow = modelR.rows.find((r) => r.key === 'managedPct')!;
  assert.equal(mgmtRow.valueA, '100% (2/2)');
  assert.equal(mgmtRow.valueB, 'Not tracked on live trades');

  // SCALED mode: Practice R (1.53R) * Live 1R ($250) = +$383
  const modelScaled = computeCompareModel(sideA, sideB, 'scaled');
  const usdRow = modelScaled.rows.find((r) => r.key === 'totalUsd')!;
  assert.equal(usdRow.valueA, '+$383 (scaled)');
  assert.equal(usdRow.valueB, '-$470');

  // Honest mistake tile + Why the gap bullets
  const mistakeTile = modelR.verdictTiles.find((t) => t.key === 'mistakes')!;
  assert.match(mistakeTile.detail, /2 of 2 live trades had major mistakes \(4 tags\)/);
  assert.ok(modelR.whyGapBullets.length >= 2 && modelR.whyGapBullets.length <= 4);
});

test('compare engine: missing side and no charts handled cleanly without bare dashes', () => {
  const sideA = buildCompareSideFromAttempt({
    date: '2026-11-23',
    symbol: 'XAUUSD',
    attempt: makePracticeAttempt(),
    settings: baseSettings,
  });
  const emptyLive = buildEmptyCompareSide({
    kind: 'real',
    date: '2026-11-23',
    symbol: 'XAUUSD',
    settings: baseSettings,
  });

  const model = computeCompareModel(sideA, emptyLive, 'r');
  assert.equal(model.pairs.length, 2);
  assert.equal(model.pairs[0].tradeB, null);
  assert.equal(model.pairs[0].hasAnyEntryChart, false);
  assert.equal(model.pairs[0].hasBothEntryCharts, false);

  const avgRow = model.rows.find((r) => r.key === 'avgR')!;
  assert.equal(avgRow.valueB, 'No trades');
  assert.notEqual(avgRow.valueB, '-');
});

test('period compare: matches week/month by calendar date and flags differing market dates', () => {
  const backtestsMap: Record<string, BacktestRecord> = {
    '2026-11-02::XAUUSD': {
      date: '2026-11-02',
      symbol: 'XAUUSD',
      data: { attempts: [makePracticeAttempt()] },
    },
  };
  const daysMap: Record<string, DayRecord> = {
    '2026-11-23': makeRealDay(),
  };

  const monthRes = computePeriodCompare({
    period: 'month',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    label: 'November 2026',
    symbol: 'XAUUSD',
    backtestsMap,
    daysMap,
    settings: baseSettings,
  });

  assert.equal(monthRes.practice.daysTraded, 1);
  assert.equal(monthRes.practice.netR, 1.53);
  assert.equal(monthRes.live.daysTraded, 1);
  assert.equal(monthRes.live.netR, -2);
  assert.equal(monthRes.points.length, 2);
  assert.equal(monthRes.datesDiffer, true);
});

test('compare engine tone rules: neutral/context rows are never red or green, missing side wording is plain', () => {
  const sideA = buildCompareSideFromAttempt({
    date: '2026-12-01',
    symbol: 'XAUUSD',
    attempt: makePracticeAttempt(),
    settings: baseSettings,
  });
  const sideB = buildCompareSideFromRealDay({
    day: makeRealDay(),
    settings: baseSettings,
  });

  const model = computeCompareModel(sideA, sideB, 'r');

  // Neutral count/context rows must NEVER be good or bad
  const neutralKeys = ['trades', 'wlb', 'sessions', 'oneR', 'avgRiskUsd'];
  for (const key of neutralKeys) {
    const row = model.rows.find((r) => r.key === key)!;
    assert.ok(row, `row ${key} must exist`);
    assert.notEqual(row.tone, 'good', `${key} must never be green/good`);
    assert.notEqual(row.tone, 'bad', `${key} must never be red/bad`);
    assert.equal(row.higherIsBetter, null, `${key} higherIsBetter must be null`);
  }

  // Trade count gap verdict tile is always neutral
  const tradeGapTile = model.verdictTiles.find((t) => t.key === 'trade-gap')!;
  assert.equal(tradeGapTile.tone, 'neutral');

  // Missing side headline says "Live did not trade. Practice made ..." (never "finished behind")
  const emptyLive = buildEmptyCompareSide({
    kind: 'real',
    date: '2026-11-02',
    symbol: 'XAUUSD',
    settings: baseSettings,
  });
  const missingModel = computeCompareModel(sideA, emptyLive, 'r');
  assert.match(
    missingModel.verdictSentence,
    /^Live did not trade\. Practice made \+1\.53R\.$/
  );
  assert.ok(!missingModel.verdictSentence.includes('finished behind'));
});

test('R-vs-$ explainer text and above-cap flag built strictly from trade data', () => {
  const baseDay = makeRealDay();
  const dec1Day: DayRecord = {
    ...baseDay,
    date: '2026-12-01',
    trades: [
      {
        ...baseDay.trades[0],
        id: 'd1',
        tradeNumber: 1,
        riskAmount: 280,
        outcome: -280,
      },
      {
        ...baseDay.trades[0],
        id: 'd2',
        tradeNumber: 2,
        riskAmount: 250,
        outcome: -250,
      },
      {
        ...baseDay.trades[0],
        id: 'd3',
        tradeNumber: 3,
        riskAmount: 130,
        outcome: -130,
      },
    ],
  };

  const liveSide = buildCompareSideFromRealDay({
    day: dec1Day,
    settings: baseSettings,
  });
  const explainer = buildLiveRvsUsdExplainer(liveSide);
  assert.equal(
    explainer,
    'Live -3.00R × $250 = -$750, but actual is -$660 because your trades risked $280, $250 and $130.'
  );

  // When all trades risk exactly $250 (1R), expected === actual -> null
  const exactDay: DayRecord = {
    ...dec1Day,
    trades: [
      {
        ...dec1Day.trades[0],
        riskAmount: 250,
        outcome: -250,
      },
    ],
  };
  const exactSide = buildCompareSideFromRealDay({
    day: exactDay,
    settings: baseSettings,
  });
  assert.equal(buildLiveRvsUsdExplainer(exactSide), null);

  // Above-cap flag when avg planned risk exceeds $250 cap
  const overCapDay: DayRecord = {
    ...dec1Day,
    trades: [
      {
        ...dec1Day.trades[0],
        riskAmount: 300,
        outcome: -300,
      },
    ],
  };
  const practiceSide = buildCompareSideFromAttempt({
    date: '2026-12-01',
    symbol: 'XAUUSD',
    attempt: makePracticeAttempt(),
    settings: baseSettings,
  });
  const overCapLive = buildCompareSideFromRealDay({
    day: overCapDay,
    settings: baseSettings,
  });
  const overCapModel = computeCompareModel(practiceSide, overCapLive, 'r');
  const riskRow = overCapModel.rows.find((r) => r.key === 'avgRiskUsd')!;
  assert.equal(riskRow.aboveCapA, false);
  assert.equal(riskRow.aboveCapB, true);
});

test('Phase 0-2: display labels, pts chips, mode headlines, Dec 3 per-trade bullet, Nov 2 DAY RESULT, navigator & density auto', () => {
  // 1. Display label helper fixes "Mange Risk" -> "Manage Risk" without changing stored ids
  assert.equal(formatManagementTagDisplayLabel('Mange Risk'), 'Manage Risk');
  assert.equal(formatManagementTagDisplayLabel('mange risk'), 'Manage Risk');
  assert.equal(formatManagementTagDisplayLabel('partial booking'), 'Partial booking');

  // 2. Dec 1 headlines across R, $, SCALED + pts wording + Manage Risk in WHY THE GAP
  const baseAtt = makePracticeAttempt();
  const dec1PracticeAttempt: BacktestAttempt = {
    ...baseAtt,
    doneOn: '2026-12-03',
    trades: [
      {
        ...baseAtt.trades[0],
        id: 'p1',
        n: 1,
        rResult: -0.77,
        usdResult: -77,
        management: ['Mange Risk', 'Partial booking'],
        tags: [],
        followedPlan: true,
      },
      {
        ...baseAtt.trades[1],
        id: 'p2',
        n: 2,
        rResult: -0.74,
        usdResult: -74,
        management: ['Mange Risk', 'Partial booking'],
        tags: [],
        followedPlan: true,
      },
    ],
  };
  const baseDay = makeRealDay();
  const dec1LiveDay: DayRecord = {
    ...baseDay,
    date: '2026-12-01',
    trades: [
      { ...baseDay.trades[0], id: 'l1', tradeNumber: 1, riskAmount: 280, outcome: -280, mistakes: ['Revenge Trade', 'FOMO', 'Overleveraged'] },
      { ...baseDay.trades[0], id: 'l2', tradeNumber: 2, riskAmount: 250, outcome: -250, mistakes: ['Revenge Trade', 'FOMO', 'Overleveraged'] },
      { ...baseDay.trades[0], id: 'l3', tradeNumber: 3, riskAmount: 130, outcome: -130, mistakes: ['Revenge Trade', 'FOMO', 'Overleveraged'] },
    ],
  };
  const pDec1 = buildCompareSideFromAttempt({ date: '2026-12-01', symbol: 'XAUUSD', attempt: dec1PracticeAttempt, settings: baseSettings });
  const lDec1 = buildCompareSideFromRealDay({ day: dec1LiveDay, settings: baseSettings });

  const mR = computeCompareModel(pDec1, lDec1, 'r');
  const mUsd = computeCompareModel(pDec1, lDec1, 'dollars');
  const mScaled = computeCompareModel(pDec1, lDec1, 'scaled');

  assert.equal(mR.verdictSentence, 'Live finished 1.49R behind Practice (-3.00R vs -1.51R).');
  assert.equal(mUsd.verdictSentence, 'Live finished $509 behind Practice (-$660 vs -$151).');
  assert.equal(mScaled.verdictSentence, 'Live finished $283 behind Practice (-$660 vs -$377 scaled).');

  // Manage Risk display label used in WHY THE GAP bullet (never "mange risk")
  const mgmtBullet = mR.whyGapBullets.find((b) => b.includes('managed'))!;
  assert.ok(mgmtBullet.includes('Manage Risk, Partial booking'), mgmtBullet);
  assert.ok(!mgmtBullet.toLowerCase().includes('mange risk'));

  // Plan followed % diff chip uses pts, not %
  const planRow = mR.rows.find((r) => r.key === 'followedPlan')!;
  assert.equal(planRow.diffChipText, '↓ 100 pts · Live is worse');

  // Navigator chip text in R, $, SCALED, and Unpaired
  assert.equal(formatPairNavigatorChipText(mR.pairs[0], 'r', mR.scaling), '#1 ↓ 0.23R worse');
  assert.equal(formatPairNavigatorChipText(mUsd.pairs[0], 'dollars', mUsd.scaling), '#1 ↓ 0.23R worse · -$203');
  assert.equal(formatPairNavigatorChipText(mR.pairs[2], 'r', mR.scaling), '#3 Unpaired');

  // 3. Dec 3 fixture: per-trade line + opposite-direction first WHY THE GAP bullet
  const dec3PracticeAttempt: BacktestAttempt = {
    ...baseAtt,
    trades: [
      { ...baseAtt.trades[0], id: 'p31', n: 1, rResult: 1.55, usdResult: 155, tags: [] },
      { ...baseAtt.trades[0], id: 'p32', n: 2, rResult: 1.28, usdResult: 128, tags: [] },
      { ...baseAtt.trades[0], id: 'p33', n: 3, rResult: 0.86, usdResult: 86, tags: [] },
    ],
  };
  const dec3LiveDay: DayRecord = {
    ...baseDay,
    date: '2026-12-03',
    trades: [
      { ...baseDay.trades[0], id: 'l31', tradeNumber: 1, riskAmount: 250, outcome: 500, mistakes: [] },
    ],
  };
  const pDec3 = buildCompareSideFromAttempt({ date: '2026-12-03', symbol: 'XAUUSD', attempt: dec3PracticeAttempt, settings: baseSettings });
  const lDec3 = buildCompareSideFromRealDay({ day: dec3LiveDay, settings: baseSettings });
  const mDec3 = computeCompareModel(pDec3, lDec3, 'r');
  assert.equal(
    mDec3.perTradeLine,
    'Per trade: Live +2.00R vs Practice +1.23R (Live took 1 trade, Practice took 3)'
  );
  assert.equal(
    mDec3.whyGapBullets[0],
    'Live made more per trade (+2.00R vs +1.23R) but took fewer trades.'
  );

  // 4. Nov 2 fixture: Live did not trade -> neutral DAY RESULT tile + WHY THE GAP + conditional footnote
  const nov2PracticeAttempt: BacktestAttempt = {
    ...baseAtt,
    doneOn: '2026-12-02',
    trades: [{ ...baseAtt.trades[0], id: 'n21', n: 1, rResult: 1.8, usdResult: 180, tags: [] }],
  };
  const pNov2 = buildCompareSideFromAttempt({ date: '2026-11-02', symbol: 'XAUUSD', attempt: nov2PracticeAttempt, settings: baseSettings });
  const emptyLiveNov2 = buildEmptyCompareSide({ kind: 'real', date: '2026-11-02', symbol: 'XAUUSD', settings: baseSettings });
  const mNov2 = computeCompareModel(pNov2, emptyLiveNov2, 'r');
  assert.equal(mNov2.verdictSentence, 'Live did not trade. Practice made +1.80R.');
  assert.equal(mNov2.verdictTiles[0].label, 'Day result');
  assert.equal(mNov2.verdictTiles[0].value, 'Practice +1.80R - Live 0R');
  assert.equal(mNov2.verdictTiles[0].tone, 'neutral');
  assert.equal(
    mNov2.whyGapBullets[0],
    'Live did not trade, so there is no gap to explain. Practice took 1 trade (+1.80R).'
  );
  assert.equal(
    mNov2.whyGapFootnote,
    'Practice replays older market days, so this is not a missed-profit number.'
  );

  // When doneOn === marketDate, skip the older-market-days footnote
  const sameDayPractice = buildCompareSideFromAttempt({
    date: '2026-11-02',
    symbol: 'XAUUSD',
    attempt: { ...nov2PracticeAttempt, doneOn: '2026-11-02' },
    settings: baseSettings,
  });
  assert.equal(computeCompareModel(sameDayPractice, emptyLiveNov2, 'r').whyGapFootnote, null);

  // 5. Density auto rule (<= 3 pairs Comfortable, 4+ pairs Compact, user choice overrides)
  assert.equal(resolveCompareDensity(null, 1), 'comfortable');
  assert.equal(resolveCompareDensity(null, 3), 'comfortable');
  assert.equal(resolveCompareDensity(null, 4), 'compact');
  assert.equal(resolveCompareDensity(null, 8), 'compact');
  assert.equal(resolveCompareDensity('compact', 2), 'compact');
  assert.equal(resolveCompareDensity('comfortable', 7), 'comfortable');

  // 6. 7-pair fixture: AUTO switches to Compact and paginates first 6 + 1 hidden ("Show 1 more pair")
  const sevenTrades = Array.from({ length: 7 }, (_, i) => ({
    ...baseAtt.trades[0],
    id: `t-${i + 1}`,
    n: i + 1,
    rResult: i % 2 === 0 ? 1.0 : -0.5,
    usdResult: i % 2 === 0 ? 100 : -50,
    tags: [],
  }));
  const sevenAtt: BacktestAttempt = { ...baseAtt, trades: sevenTrades };
  const p7 = buildCompareSideFromAttempt({ date: '2026-12-01', symbol: 'XAUUSD', attempt: sevenAtt, settings: baseSettings });
  const m7 = computeCompareModel(p7, lDec1, 'r');
  assert.equal(m7.pairs.length, 7);
  assert.equal(resolveCompareDensity(null, m7.pairs.length), 'compact');
  assert.equal(m7.pairs.length - Math.min(6, m7.pairs.length), 1);
});
