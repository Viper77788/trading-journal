import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeDayRecords } from '../dayMerge';
import { DayRecord } from '../../types/day';
import { TradeEntry } from '../../types/trade';

function makeTrade(partial: Partial<TradeEntry> = {}): TradeEntry {
  return {
    id: partial.id || '2026-12-01-t-1',
    tradeNumber: partial.tradeNumber ?? 1,
    session: partial.session || 'NY',
    asset: partial.asset || 'XAUUSD',
    riskPercent: partial.riskPercent ?? 1,
    riskAmount: partial.riskAmount ?? 250,
    setupQuality: partial.setupQuality ?? 4,
    disciplineScore: partial.disciplineScore ?? 5,
    outcome: partial.outcome ?? 500,
    mistakes: partial.mistakes || ['None'],
    notes: partial.notes ?? '',
    charts: partial.charts || [],
    createdAt: partial.createdAt || '2026-12-01T14:00:00.000Z',
    ...(partial.updatedAt ? { updatedAt: partial.updatedAt } : {}),
  };
}

function makeDay(
  date: string,
  trades: TradeEntry[] = [],
  extra: Partial<DayRecord> = {}
): DayRecord {
  return {
    date,
    checklist: {
      checkedEconomicCalendar: false,
      confirmedAllowedWindows: false,
      mentalStateCalm: false,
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
    updatedAt: '2026-12-01T15:00:00.000Z',
    ...extra,
  };
}

test('two devices add different trades to the same day -> both kept', () => {
  const serverTrade = makeTrade({
    id: 't-device-a',
    asset: 'XAUUSD',
    outcome: 300,
    updatedAt: '2026-12-01T14:10:00.000Z',
  });
  const localTrade = makeTrade({
    id: 't-device-b',
    asset: 'EURUSD',
    outcome: -150,
    updatedAt: '2026-12-01T14:15:00.000Z',
  });

  const server = makeDay('2026-12-01', [serverTrade], {
    updatedAt: '2026-12-01T14:10:00.000Z',
  });
  const local = makeDay('2026-12-01', [localTrade], {
    updatedAt: '2026-12-01T14:15:00.000Z',
  });

  const merged = mergeDayRecords(local, server);
  assert.equal(merged.trades.length, 2);
  assert.deepEqual(
    merged.trades.map((t) => t.id),
    ['t-device-a', 't-device-b']
  );
  assert.deepEqual(
    merged.trades.map((t) => t.tradeNumber),
    [1, 2]
  );
});

test('same trade edited on both devices -> newer updatedAt wins', () => {
  const olderServerTrade = makeTrade({
    id: 't-shared',
    outcome: 200,
    notes: 'older server note',
    updatedAt: '2026-12-01T14:10:00.000Z',
  });
  const newerLocalTrade = makeTrade({
    id: 't-shared',
    outcome: 450,
    notes: 'newer local note',
    updatedAt: '2026-12-01T14:25:00.000Z',
  });

  const mergedLocalWins = mergeDayRecords(
    makeDay('2026-12-01', [newerLocalTrade]),
    makeDay('2026-12-01', [olderServerTrade])
  );
  assert.equal(mergedLocalWins.trades.length, 1);
  assert.equal(mergedLocalWins.trades[0].outcome, 450);
  assert.equal(mergedLocalWins.trades[0].notes, 'newer local note');

  // Reverse: server edit is newer than local edit
  const newerServerTrade = makeTrade({
    id: 't-shared',
    outcome: -250,
    notes: 'server edited later',
    updatedAt: '2026-12-01T16:00:00.000Z',
  });
  const mergedServerWins = mergeDayRecords(
    makeDay('2026-12-01', [newerLocalTrade]),
    makeDay('2026-12-01', [newerServerTrade])
  );
  assert.equal(mergedServerWins.trades.length, 1);
  assert.equal(mergedServerWins.trades[0].outcome, -250);
  assert.equal(mergedServerWins.trades[0].notes, 'server edited later');
});

test('same trade edited without trade.updatedAt falls back to day updatedAt', () => {
  const serverTrade = makeTrade({
    id: 't-legacy',
    notes: 'server latest',
  });
  const localTrade = makeTrade({
    id: 't-legacy',
    notes: 'stale local',
  });

  const merged = mergeDayRecords(
    makeDay('2026-12-01', [localTrade], {
      updatedAt: '2026-12-01T12:00:00.000Z',
    }),
    makeDay('2026-12-01', [serverTrade], {
      updatedAt: '2026-12-01T18:00:00.000Z',
    })
  );
  assert.equal(merged.trades.length, 1);
  assert.equal(merged.trades[0].notes, 'server latest');
});

test('trade deleted locally does not reappear from server', () => {
  const t1 = makeTrade({ id: 't-keep', outcome: 500 });
  const t2 = makeTrade({ id: 't-delete-me', outcome: -250 });

  const server = makeDay('2026-12-01', [t1, t2], {
    updatedAt: '2026-12-01T14:00:00.000Z',
  });
  const local = makeDay('2026-12-01', [t1], {
    deletedTradeIds: { 't-delete-me': '2026-12-01T15:00:00.000Z' },
    updatedAt: '2026-12-01T15:00:00.000Z',
  });

  const merged = mergeDayRecords(local, server);
  assert.deepEqual(
    merged.trades.map((t) => t.id),
    ['t-keep']
  );
  assert.equal(merged.trades[0].tradeNumber, 1);
  assert.equal(merged.deletedTradeIds?.['t-delete-me'], '2026-12-01T15:00:00.000Z');

  // Also ensure server tombstone suppresses stale local trade
  const mergedFromServerDelete = mergeDayRecords(
    makeDay('2026-12-01', [t1, t2]),
    makeDay('2026-12-01', [t1], {
      deletedTradeIds: { 't-delete-me': '2026-12-01T16:00:00.000Z' },
    })
  );
  assert.deepEqual(
    mergedFromServerDelete.trades.map((t) => t.id),
    ['t-keep']
  );
});

test('old row without new fields and malformed inputs do not crash', () => {
  const legacyServer = {
    date: '2026-10-10',
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: false,
      mentalStateCalm: true,
    },
    trades: [makeTrade({ id: 'old-t1' })],
    audit: {
      stuckToMaxTrades: true,
      respectedRiskCap: true,
      executedInAllowedWindows: null,
      emotions: ['Calm'],
      customEmotion: '',
      keyLesson: 'Stay patient',
    },
    updatedAt: '2026-10-10T16:00:00.000Z',
  } as DayRecord;

  const mergedLegacy = mergeDayRecords(
    { date: '2026-10-10' },
    legacyServer
  );
  assert.equal(mergedLegacy.date, '2026-10-10');
  assert.equal(mergedLegacy.trades.length, 1);
  assert.equal(mergedLegacy.checklist.checkedEconomicCalendar, true);
  assert.equal(mergedLegacy.audit.keyLesson, 'Stay patient');

  // Malformed / null / undefined inputs
  const mergedMalformed = mergeDayRecords(
    null,
    {
      date: '2026-10-11',
      trades: [null as unknown as TradeEntry, { id: '' } as TradeEntry],
      checklist: 'invalid' as unknown as DayRecord['checklist'],
      audit: null as unknown as DayRecord['audit'],
      deletedTradeIds: ['bad'] as unknown as Record<string, string>,
    }
  );
  assert.equal(mergedMalformed.date, '2026-10-11');
  assert.deepEqual(mergedMalformed.trades, []);
  assert.equal(mergedMalformed.checklist.checkedEconomicCalendar, false);
  assert.equal(mergedMalformed.audit.keyLesson, '');
});

test('immutable snapshots once set on server are never overwritten', () => {
  const server = makeDay('2026-12-02', [makeTrade({ id: 't-1' })], {
    accountSnapshot: {
      profileId: 'acct-server',
      label: '$50k Eval',
      size: 50000,
      riskPct: 1,
    },
    maxTradesSnapshot: 3,
    checklistSnapshotAtFirstTrade: 3,
    updatedAt: '2026-12-02T14:00:00.000Z',
  });

  // Case A: local has undefined snapshots
  const localUndefined = makeDay('2026-12-02', [makeTrade({ id: 't-2' })], {
    accountSnapshot: undefined,
    maxTradesSnapshot: undefined,
    checklistSnapshotAtFirstTrade: undefined,
    updatedAt: '2026-12-02T15:00:00.000Z',
  });

  const mergedA = mergeDayRecords(localUndefined, server);
  assert.deepEqual(mergedA.accountSnapshot, server.accountSnapshot);
  assert.equal(mergedA.maxTradesSnapshot, 3);
  assert.equal(mergedA.checklistSnapshotAtFirstTrade, 3);

  // Case B: local has different snapshots
  const localDifferent = makeDay('2026-12-02', [makeTrade({ id: 't-2' })], {
    accountSnapshot: {
      profileId: 'acct-local',
      label: '$25k Live',
      size: 25000,
      riskPct: 2,
    },
    maxTradesSnapshot: 5,
    checklistSnapshotAtFirstTrade: 1,
    updatedAt: '2026-12-02T16:00:00.000Z',
  });

  const mergedB = mergeDayRecords(localDifferent, server);
  assert.deepEqual(mergedB.accountSnapshot, server.accountSnapshot);
  assert.equal(mergedB.maxTradesSnapshot, 3);
  assert.equal(mergedB.checklistSnapshotAtFirstTrade, 3);
});

test('empty local vs full server does not wipe server data', () => {
  const server = makeDay(
    '2026-12-03',
    [makeTrade({ id: 't-server-1', outcome: 600 })],
    {
      checklist: {
        checkedEconomicCalendar: true,
        confirmedAllowedWindows: true,
        mentalStateCalm: true,
      },
      checklistUpdatedAt: '2026-12-03T13:00:00.000Z',
      audit: {
        stuckToMaxTrades: true,
        respectedRiskCap: true,
        executedInAllowedWindows: true,
        emotions: ['Calm', 'Patient'],
        customEmotion: 'Focused',
        keyLesson: 'Wait for NY open sweep.',
        savedAt: '2026-12-03T17:00:00.000Z',
      },
      auditUpdatedAt: '2026-12-03T17:00:00.000Z',
      maxTradesSnapshot: 3,
      checklistSnapshotAtFirstTrade: 3,
      accountSnapshot: {
        label: '$25k Account',
        size: 25000,
        riskPct: 1,
      },
      updatedAt: '2026-12-03T17:00:00.000Z',
    }
  );

  // Local is an empty day created with a newer updatedAt
  const emptyLocal = makeDay('2026-12-03', [], {
    updatedAt: '2026-12-03T19:00:00.000Z',
  });

  const merged = mergeDayRecords(emptyLocal, server);
  assert.equal(merged.trades.length, 1);
  assert.equal(merged.trades[0].id, 't-server-1');
  assert.deepEqual(merged.checklist, server.checklist);
  assert.equal(merged.audit.stuckToMaxTrades, true);
  assert.equal(merged.audit.respectedRiskCap, true);
  assert.equal(merged.audit.executedInAllowedWindows, true);
  assert.deepEqual(merged.audit.emotions, ['Calm', 'Patient']);
  assert.equal(merged.audit.customEmotion, 'Focused');
  assert.equal(merged.audit.keyLesson, 'Wait for NY open sweep.');
  assert.equal(merged.maxTradesSnapshot, 3);
  assert.equal(merged.checklistSnapshotAtFirstTrade, 3);
  assert.deepEqual(merged.accountSnapshot, server.accountSnapshot);
});

test('checklist and audit merge independently by field-group timestamp', () => {
  const server = makeDay('2026-12-04', [], {
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: true,
      mentalStateCalm: false,
    },
    checklistUpdatedAt: '2026-12-04T10:00:00.000Z',
    audit: {
      stuckToMaxTrades: true,
      respectedRiskCap: true,
      executedInAllowedWindows: true,
      emotions: ['Calm'],
      customEmotion: '',
      keyLesson: 'Server newer lesson',
    },
    auditUpdatedAt: '2026-12-04T18:00:00.000Z',
    updatedAt: '2026-12-04T18:00:00.000Z',
  });

  const local = makeDay('2026-12-04', [], {
    checklist: {
      checkedEconomicCalendar: true,
      confirmedAllowedWindows: true,
      mentalStateCalm: true,
    },
    checklistUpdatedAt: '2026-12-04T11:00:00.000Z',
    audit: {
      stuckToMaxTrades: false,
      respectedRiskCap: null,
      executedInAllowedWindows: null,
      emotions: [],
      customEmotion: '',
      keyLesson: 'Local older lesson',
    },
    auditUpdatedAt: '2026-12-04T16:00:00.000Z',
    updatedAt: '2026-12-04T16:00:00.000Z',
  });

  const merged = mergeDayRecords(local, server);
  // Local checklist is newer -> wins
  assert.equal(merged.checklist.mentalStateCalm, true);
  // Server audit is newer -> wins
  assert.equal(merged.audit.stuckToMaxTrades, true);
  assert.equal(merged.audit.keyLesson, 'Server newer lesson');
});

test('day.mode stays immutable on traded days during normal merges, and updates on explicit reclassification', () => {
  // Server has a demo traded day; stale local device tries to save with live or missing mode
  const serverDemoDay = makeDay('2026-12-05', [makeTrade({ id: 't-1' })], {
    mode: 'demo',
    updatedAt: '2026-12-05T14:00:00.000Z',
  });
  const staleLocalLive = makeDay('2026-12-05', [makeTrade({ id: 't-2' })], {
    mode: 'live',
    updatedAt: '2026-12-05T15:00:00.000Z',
  });

  const mergedImmutable = mergeDayRecords(staleLocalLive, serverDemoDay);
  assert.equal(mergedImmutable.mode, 'demo');

  // Legacy traded day on server (missing mode = live) must not be overwritten by demo without modeUpdatedAt
  const legacyServerLive = makeDay('2026-12-06', [makeTrade({ id: 't-1' })]);
  const localAccidentalDemo = makeDay('2026-12-06', [makeTrade({ id: 't-2' })], {
    mode: 'demo',
  });
  const mergedLegacy = mergeDayRecords(localAccidentalDemo, legacyServerLive);
  assert.equal(mergedLegacy.mode, undefined);

  // Explicit reclassification (with modeUpdatedAt) updates mode cleanly
  const reclassifiedLocal = makeDay('2026-12-06', [makeTrade({ id: 't-1' })], {
    mode: 'demo',
    modeUpdatedAt: '2026-12-18T10:00:00.000Z',
  });
  const mergedReclassified = mergeDayRecords(reclassifiedLocal, legacyServerLive);
  assert.equal(mergedReclassified.mode, 'demo');
  assert.equal(mergedReclassified.modeUpdatedAt, '2026-12-18T10:00:00.000Z');
});
