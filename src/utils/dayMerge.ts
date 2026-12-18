import {
  DailyAuditState,
  DayRecord,
  EmotionTag,
  SessionChecklistState,
} from '../types/day';
import { AccountSnapshot, TradingMode } from '../types/settings';
import { TradeChartAttachment, TradeEntry } from '../types/trade';

function isValidMode(v: unknown): v is TradingMode {
  return v === 'live' || v === 'demo';
}

function timestampMs(iso?: unknown): number {
  if (typeof iso !== 'string' || !iso.trim()) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function normalizeChecklist(raw?: unknown): SessionChecklistState {
  const c =
    raw && typeof raw === 'object'
      ? (raw as Partial<SessionChecklistState>)
      : {};
  return {
    checkedEconomicCalendar: Boolean(c.checkedEconomicCalendar),
    confirmedAllowedWindows: Boolean(c.confirmedAllowedWindows),
    mentalStateCalm: Boolean(c.mentalStateCalm),
  };
}

function isChecklistEmpty(c: SessionChecklistState): boolean {
  return (
    !c.checkedEconomicCalendar &&
    !c.confirmedAllowedWindows &&
    !c.mentalStateCalm
  );
}

function normalizeAudit(raw?: unknown): DailyAuditState {
  const a =
    raw && typeof raw === 'object' ? (raw as Partial<DailyAuditState>) : {};
  return {
    stuckToMaxTrades:
      typeof a.stuckToMaxTrades === 'boolean' ? a.stuckToMaxTrades : null,
    respectedRiskCap:
      typeof a.respectedRiskCap === 'boolean' ? a.respectedRiskCap : null,
    executedInAllowedWindows:
      typeof a.executedInAllowedWindows === 'boolean'
        ? a.executedInAllowedWindows
        : null,
    emotions: Array.isArray(a.emotions)
      ? (a.emotions.filter((e): e is EmotionTag => typeof e === 'string') as EmotionTag[])
      : [],
    customEmotion: typeof a.customEmotion === 'string' ? a.customEmotion : '',
    keyLesson: typeof a.keyLesson === 'string' ? a.keyLesson : '',
    ...(typeof a.savedAt === 'string' && a.savedAt ? { savedAt: a.savedAt } : {}),
  };
}

function isAuditEmpty(a: DailyAuditState): boolean {
  return (
    a.stuckToMaxTrades === null &&
    a.respectedRiskCap === null &&
    a.executedInAllowedWindows === null &&
    a.emotions.length === 0 &&
    !a.customEmotion.trim() &&
    !a.keyLesson.trim() &&
    !a.savedAt
  );
}

function normalizeDeletedMap(raw?: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  for (const [id, ts] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof id === 'string' && id.trim()) {
      out[id] = typeof ts === 'string' && ts.trim() ? ts : '';
    }
  }
  return out;
}

function mergeDeletedMaps(
  a: Record<string, string>,
  b: Record<string, string>
): Record<string, string> {
  const merged: Record<string, string> = { ...a };
  for (const [id, ts] of Object.entries(b)) {
    if (!(id in merged)) {
      merged[id] = ts;
    } else if (timestampMs(ts) > timestampMs(merged[id])) {
      merged[id] = ts;
    } else if (!merged[id] && ts) {
      merged[id] = ts;
    }
  }
  return merged;
}

function extractValidTrades(raw?: unknown): TradeEntry[] {
  if (!Array.isArray(raw)) return [];
  const valid: TradeEntry[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as TradeEntry).id === 'string' &&
      (item as TradeEntry).id.trim().length > 0
    ) {
      valid.push(item as TradeEntry);
    }
  }
  return valid;
}

function hasValidAccountSnapshot(s?: unknown): s is AccountSnapshot {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  const snap = s as Partial<AccountSnapshot>;
  return (
    typeof snap.size === 'number' &&
    Number.isFinite(snap.size) &&
    snap.size > 0 &&
    typeof snap.riskPct === 'number' &&
    Number.isFinite(snap.riskPct) &&
    snap.riskPct > 0
  );
}

function hasValidMaxTradesSnapshot(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1;
}

function hasValidChecklistSnapshot(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 3;
}

function normalizeCharts(
  winnerCharts?: TradeChartAttachment[],
  loserCharts?: TradeChartAttachment[]
): TradeChartAttachment[] {
  if (Array.isArray(winnerCharts)) return winnerCharts;
  if (Array.isArray(loserCharts)) return loserCharts;
  return [];
}

/**
 * Safely merges a local `DayRecord` with the latest server `DayRecord` before writing.
 * - Unions trades by `trade.id` so two devices never overwrite each other's trades.
 * - When the same `trade.id` exists on both sides, keeps the newer `updatedAt`
 *   (falling back to the day's `updatedAt`, then `createdAt`).
 * - Honors `deletedTradeIds` tombstones from both sides so intentionally deleted trades never return.
 * - Merges checklist and audit by newest field-group timestamp without wiping non-empty server data
 *   with empty/default local values.
 * - Preserves immutable snapshots (`accountSnapshot`, `maxTradesSnapshot`,
 *   `checklistSnapshotAtFirstTrade`) once set on the server.
 * - Never throws on malformed or legacy rows.
 */
export function mergeDayRecords(
  local: Partial<DayRecord> | null | undefined,
  server: Partial<DayRecord> | null | undefined
): DayRecord {
  const safeLocal: Partial<DayRecord> =
    local && typeof local === 'object' && !Array.isArray(local) ? local : {};
  const safeServer: Partial<DayRecord> =
    server && typeof server === 'object' && !Array.isArray(server) ? server : {};

  const resolvedDate =
    (typeof safeLocal.date === 'string' && safeLocal.date.trim()) ||
    (typeof safeServer.date === 'string' && safeServer.date.trim()) ||
    '';

  const localDayTs = timestampMs(safeLocal.updatedAt);
  const serverDayTs = timestampMs(safeServer.updatedAt);

  // 1. Merge deletion tombstones from both sides
  const mergedDeleted = mergeDeletedMaps(
    normalizeDeletedMap(safeServer.deletedTradeIds),
    normalizeDeletedMap(safeLocal.deletedTradeIds)
  );
  const deletedIdSet = new Set(Object.keys(mergedDeleted));

  // 2. Union trades by id (server order first, then local-only additions)
  const serverTrades = extractValidTrades(safeServer.trades).filter(
    (t) => !deletedIdSet.has(t.id)
  );
  const localTrades = extractValidTrades(safeLocal.trades).filter(
    (t) => !deletedIdSet.has(t.id)
  );

  const serverTradeMap = new Map<string, TradeEntry>();
  for (const t of serverTrades) {
    serverTradeMap.set(t.id, t);
  }
  const localTradeMap = new Map<string, TradeEntry>();
  for (const t of localTrades) {
    localTradeMap.set(t.id, t);
  }

  const orderedTradeIds: string[] = [];
  for (const t of serverTrades) {
    if (!orderedTradeIds.includes(t.id)) {
      orderedTradeIds.push(t.id);
    }
  }
  for (const t of localTrades) {
    if (!orderedTradeIds.includes(t.id)) {
      orderedTradeIds.push(t.id);
    }
  }

  const mergedTrades: TradeEntry[] = [];
  for (const tid of orderedTradeIds) {
    const st = serverTradeMap.get(tid);
    const lt = localTradeMap.get(tid);
    if (st && !lt) {
      mergedTrades.push(st);
    } else if (lt && !st) {
      mergedTrades.push(lt);
    } else if (st && lt) {
      const ltTs =
        timestampMs(lt.updatedAt) || localDayTs || timestampMs(lt.createdAt);
      const stTs =
        timestampMs(st.updatedAt) || serverDayTs || timestampMs(st.createdAt);
      const localWins = ltTs >= stTs;
      const winner = localWins ? lt : st;
      const loser = localWins ? st : lt;
      mergedTrades.push({
        ...loser,
        ...winner,
        charts: normalizeCharts(winner.charts, loser.charts),
      });
    }
  }

  const numberedTrades: TradeEntry[] = mergedTrades.map((t, idx) => ({
    ...t,
    tradeNumber: idx + 1,
  }));

  // 3. Merge checklist by field-group timestamp without wiping non-empty data with defaults
  const localChecklist = normalizeChecklist(safeLocal.checklist);
  const serverChecklist = normalizeChecklist(safeServer.checklist);
  const localChecklistTs = timestampMs(safeLocal.checklistUpdatedAt);
  const serverChecklistTs = timestampMs(safeServer.checklistUpdatedAt);
  const localClEmpty = isChecklistEmpty(localChecklist);
  const serverClEmpty = isChecklistEmpty(serverChecklist);

  let mergedChecklist: SessionChecklistState;
  let mergedChecklistUpdatedAt: string | undefined;

  if (localChecklistTs > 0 && serverChecklistTs > 0) {
    if (localChecklistTs >= serverChecklistTs) {
      mergedChecklist = localChecklist;
      mergedChecklistUpdatedAt = safeLocal.checklistUpdatedAt;
    } else {
      mergedChecklist = serverChecklist;
      mergedChecklistUpdatedAt = safeServer.checklistUpdatedAt;
    }
  } else if (localChecklistTs > 0 && serverChecklistTs === 0) {
    if (!localClEmpty || serverClEmpty || localChecklistTs >= serverDayTs) {
      mergedChecklist = localChecklist;
      mergedChecklistUpdatedAt = safeLocal.checklistUpdatedAt;
    } else {
      mergedChecklist = serverChecklist;
    }
  } else if (serverChecklistTs > 0 && localChecklistTs === 0) {
    if (!serverClEmpty || localClEmpty || serverChecklistTs >= localDayTs) {
      mergedChecklist = serverChecklist;
      mergedChecklistUpdatedAt = safeServer.checklistUpdatedAt;
    } else {
      mergedChecklist = localChecklist;
    }
  } else {
    // Neither side has explicit checklistUpdatedAt (legacy rows)
    if (localClEmpty && !serverClEmpty) {
      mergedChecklist = serverChecklist;
    } else if (serverClEmpty && !localClEmpty) {
      mergedChecklist = localChecklist;
    } else {
      mergedChecklist =
        localDayTs >= serverDayTs ? localChecklist : serverChecklist;
    }
  }

  // 4. Merge audit by field-group timestamp without wiping non-empty data with defaults
  const localAudit = normalizeAudit(safeLocal.audit);
  const serverAudit = normalizeAudit(safeServer.audit);
  const localAuditTs = timestampMs(
    safeLocal.auditUpdatedAt || localAudit.savedAt
  );
  const serverAuditTs = timestampMs(
    safeServer.auditUpdatedAt || serverAudit.savedAt
  );
  const localAuditEmpty = isAuditEmpty(localAudit);
  const serverAuditEmpty = isAuditEmpty(serverAudit);

  let localAuditWins: boolean;
  let winnerHasExplicitAuditTs = false;
  let mergedAuditUpdatedAt: string | undefined;

  if (localAuditTs > 0 && serverAuditTs > 0) {
    localAuditWins = localAuditTs >= serverAuditTs;
    winnerHasExplicitAuditTs = true;
    mergedAuditUpdatedAt = localAuditWins
      ? safeLocal.auditUpdatedAt || localAudit.savedAt
      : safeServer.auditUpdatedAt || serverAudit.savedAt;
  } else if (localAuditTs > 0 && serverAuditTs === 0) {
    localAuditWins = !localAuditEmpty || serverAuditEmpty || localAuditTs >= serverDayTs;
    winnerHasExplicitAuditTs = localAuditWins;
    mergedAuditUpdatedAt = localAuditWins
      ? safeLocal.auditUpdatedAt || localAudit.savedAt
      : undefined;
  } else if (serverAuditTs > 0 && localAuditTs === 0) {
    localAuditWins = !(!serverAuditEmpty || localAuditEmpty || serverAuditTs >= localDayTs);
    winnerHasExplicitAuditTs = !localAuditWins;
    mergedAuditUpdatedAt = !localAuditWins
      ? safeServer.auditUpdatedAt || serverAudit.savedAt
      : undefined;
  } else {
    if (localAuditEmpty && !serverAuditEmpty) {
      localAuditWins = false;
    } else if (serverAuditEmpty && !localAuditEmpty) {
      localAuditWins = true;
    } else {
      localAuditWins = localDayTs >= serverDayTs;
    }
  }

  const winAudit = localAuditWins ? localAudit : serverAudit;
  const loseAudit = localAuditWins ? serverAudit : localAudit;

  const mergedSavedAt =
    timestampMs(localAudit.savedAt) >= timestampMs(serverAudit.savedAt)
      ? localAudit.savedAt || serverAudit.savedAt
      : serverAudit.savedAt || localAudit.savedAt;

  const mergedAudit: DailyAuditState = {
    stuckToMaxTrades:
      winAudit.stuckToMaxTrades !== null
        ? winAudit.stuckToMaxTrades
        : loseAudit.stuckToMaxTrades,
    respectedRiskCap:
      winAudit.respectedRiskCap !== null
        ? winAudit.respectedRiskCap
        : loseAudit.respectedRiskCap,
    executedInAllowedWindows:
      winAudit.executedInAllowedWindows !== null
        ? winAudit.executedInAllowedWindows
        : loseAudit.executedInAllowedWindows,
    emotions:
      winAudit.emotions.length > 0
        ? winAudit.emotions
        : winnerHasExplicitAuditTs && !isAuditEmpty(winAudit)
          ? winAudit.emotions
          : loseAudit.emotions,
    customEmotion: winAudit.customEmotion.trim()
      ? winAudit.customEmotion
      : winnerHasExplicitAuditTs && !isAuditEmpty(winAudit)
        ? winAudit.customEmotion
        : loseAudit.customEmotion,
    keyLesson: winAudit.keyLesson.trim()
      ? winAudit.keyLesson
      : winnerHasExplicitAuditTs && !isAuditEmpty(winAudit)
        ? winAudit.keyLesson
        : loseAudit.keyLesson,
    ...(mergedSavedAt ? { savedAt: mergedSavedAt } : {}),
  };

  // 5. Preserve immutable snapshots once set on the server
  const mergedMaxTradesSnapshot = hasValidMaxTradesSnapshot(
    safeServer.maxTradesSnapshot
  )
    ? safeServer.maxTradesSnapshot
    : hasValidMaxTradesSnapshot(safeLocal.maxTradesSnapshot)
      ? safeLocal.maxTradesSnapshot
      : undefined;

  const mergedChecklistSnapshot = hasValidChecklistSnapshot(
    safeServer.checklistSnapshotAtFirstTrade
  )
    ? safeServer.checklistSnapshotAtFirstTrade
    : hasValidChecklistSnapshot(safeLocal.checklistSnapshotAtFirstTrade)
      ? safeLocal.checklistSnapshotAtFirstTrade
      : undefined;

  const mergedAccountSnapshot = hasValidAccountSnapshot(
    safeServer.accountSnapshot
  )
    ? safeServer.accountSnapshot
    : hasValidAccountSnapshot(safeLocal.accountSnapshot)
      ? safeLocal.accountSnapshot
      : undefined;

  // 6. Preserve day.mode immutably once a day has trades (unless explicitly reclassified via modeUpdatedAt)
  const localModeTs = timestampMs(safeLocal.modeUpdatedAt);
  const serverModeTs = timestampMs(safeServer.modeUpdatedAt);
  const serverHasTrades = extractValidTrades(safeServer.trades).length > 0;
  let mergedMode: TradingMode | undefined;
  let mergedModeUpdatedAt: string | undefined;

  if (localModeTs > 0 || serverModeTs > 0) {
    if (localModeTs >= serverModeTs && isValidMode(safeLocal.mode)) {
      mergedMode = safeLocal.mode;
      mergedModeUpdatedAt = safeLocal.modeUpdatedAt;
    } else if (isValidMode(safeServer.mode)) {
      mergedMode = safeServer.mode;
      mergedModeUpdatedAt = safeServer.modeUpdatedAt;
    } else if (isValidMode(safeLocal.mode)) {
      mergedMode = safeLocal.mode;
      mergedModeUpdatedAt = safeLocal.modeUpdatedAt;
    }
  } else if (isValidMode(safeServer.mode)) {
    mergedMode = safeServer.mode;
  } else if (serverHasTrades) {
    // Legacy traded day on server without mode field is implicitly 'live'; never overwrite with 'demo'
    mergedMode = undefined;
  } else if (isValidMode(safeLocal.mode)) {
    mergedMode = safeLocal.mode;
  }

  const mergedUpdatedAt = new Date(
    Math.max(localDayTs, serverDayTs, Date.now())
  ).toISOString();

  const result: DayRecord = {
    date: resolvedDate,
    checklist: mergedChecklist,
    trades: numberedTrades,
    audit: mergedAudit,
    updatedAt: mergedUpdatedAt,
  };

  if (mergedMode !== undefined) {
    result.mode = mergedMode;
  }
  if (mergedModeUpdatedAt) {
    result.modeUpdatedAt = mergedModeUpdatedAt;
  }
  if (mergedMaxTradesSnapshot !== undefined) {
    result.maxTradesSnapshot = mergedMaxTradesSnapshot;
  }
  if (mergedChecklistSnapshot !== undefined) {
    result.checklistSnapshotAtFirstTrade = mergedChecklistSnapshot;
  }
  if (mergedAccountSnapshot !== undefined) {
    result.accountSnapshot = mergedAccountSnapshot;
  }
  if (Object.keys(mergedDeleted).length > 0) {
    result.deletedTradeIds = mergedDeleted;
  }
  if (mergedChecklistUpdatedAt) {
    result.checklistUpdatedAt = mergedChecklistUpdatedAt;
  }
  if (mergedAuditUpdatedAt) {
    result.auditUpdatedAt = mergedAuditUpdatedAt;
  }

  return result;
}
