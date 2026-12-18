import {
  BacktestAttempt,
  BacktestRecord,
  BacktestTrade,
  normalizeBacktestSymbol,
} from '../types/backtest';
import { TradeChartAttachment, TradeChartSlot } from '../types/trade';
import {
  AccountSettings,
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_BACKTEST_SETTINGS,
  WeeklyReflectionEntry,
} from '../types/settings';

const SLOT_ORDER: TradeChartSlot[] = ['entry', 'result', 'extra'];

function timestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function mergeChartAttachments(
  serverCharts: TradeChartAttachment[] = [],
  localCharts: TradeChartAttachment[] = [],
  preferLocalOnSameSlot: boolean
): TradeChartAttachment[] {
  const bySlot = new Map<TradeChartSlot, TradeChartAttachment>();

  for (const c of serverCharts) {
    if (c && c.slot) bySlot.set(c.slot, c);
  }
  for (const c of localCharts) {
    if (!c || !c.slot) continue;
    const existing = bySlot.get(c.slot);
    if (!existing) {
      bySlot.set(c.slot, c);
    } else if (preferLocalOnSameSlot) {
      bySlot.set(c.slot, c);
    } else {
      const localTs = timestampMs(c.addedAt);
      const serverTs = timestampMs(existing.addedAt);
      if (localTs >= serverTs) {
        bySlot.set(c.slot, c);
      }
    }
  }

  return Array.from(bySlot.values()).sort(
    (a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)
  );
}

/**
 * Merges two versions of a BacktestRecord (server vs local) by attempt id and trade id.
 * - Union of attempts & trades so two PCs never overwrite each other's work.
 * - For matching ids, the newest `updatedAt` (or `createdAt`) wins per item.
 * - Explicit `deletedAttemptIds` and `deletedTradeIds` remove ONLY those explicitly deleted ids.
 */
export function mergeBacktestRecords(
  serverRecord: BacktestRecord | null | undefined,
  localRecord: BacktestRecord,
  options?: {
    deletedAttemptIds?: string[];
    deletedTradeIds?: string[];
    isAdditiveRecovery?: boolean;
  }
): BacktestRecord {
  const deletedAttSet = new Set(options?.deletedAttemptIds || []);
  const deletedTradeSet = new Set(options?.deletedTradeIds || []);
  const isAdditive = Boolean(options?.isAdditiveRecovery);

  if (!serverRecord) {
    const cleanedAttempts = (localRecord.data?.attempts || [])
      .filter((a) => !deletedAttSet.has(a.id))
      .map((a) => ({
        ...a,
        trades: (a.trades || [])
          .filter((t) => !deletedTradeSet.has(t.id))
          .map((t, idx) => ({ ...t, n: idx + 1 })),
      }));
    return {
      ...localRecord,
      symbol: normalizeBacktestSymbol(localRecord.symbol),
      data: { attempts: cleanedAttempts },
    };
  }

  const serverAttempts = Array.isArray(serverRecord.data?.attempts)
    ? serverRecord.data.attempts
    : [];
  const localAttempts = Array.isArray(localRecord.data?.attempts)
    ? localRecord.data.attempts
    : [];

  const serverAttMap = new Map<string, BacktestAttempt>();
  for (const a of serverAttempts) {
    if (!deletedAttSet.has(a.id)) {
      serverAttMap.set(a.id, a);
    }
  }

  const localAttMap = new Map<string, BacktestAttempt>();
  for (const a of localAttempts) {
    if (!deletedAttSet.has(a.id)) {
      localAttMap.set(a.id, a);
    }
  }

  const allAttIds = Array.from(
    new Set([...serverAttMap.keys(), ...localAttMap.keys()])
  );

  const mergedAttempts: BacktestAttempt[] = [];

  for (const attId of allAttIds) {
    const sAtt = serverAttMap.get(attId);
    const lAtt = localAttMap.get(attId);

    if (sAtt && !lAtt) {
      // Attempt exists only on server (created on another PC) — preserve it!
      mergedAttempts.push({
        ...sAtt,
        trades: (sAtt.trades || [])
          .filter((t) => !deletedTradeSet.has(t.id))
          .map((t, idx) => ({ ...t, n: idx + 1 })),
      });
      continue;
    }

    if (lAtt && !sAtt) {
      // Attempt exists only locally — include it!
      mergedAttempts.push({
        ...lAtt,
        trades: (lAtt.trades || [])
          .filter((t) => !deletedTradeSet.has(t.id))
          .map((t, idx) => ({ ...t, n: idx + 1 })),
      });
      continue;
    }

    if (sAtt && lAtt) {
      const sAttTs = timestampMs(sAtt.updatedAt || serverRecord.updated_at);
      const lAttTs = timestampMs(lAtt.updatedAt || localRecord.updated_at);
      const localAttNewer = lAttTs >= sAttTs;

      // Merge trades by trade.id (union)
      const sTradeMap = new Map<string, BacktestTrade>();
      for (const t of sAtt.trades || []) {
        if (!deletedTradeSet.has(t.id)) {
          sTradeMap.set(t.id, t);
        }
      }
      const lTradeMap = new Map<string, BacktestTrade>();
      for (const t of lAtt.trades || []) {
        if (!deletedTradeSet.has(t.id)) {
          lTradeMap.set(t.id, t);
        }
      }

      const orderedTradeIds: string[] = [];
      for (const t of sAtt.trades || []) {
        if (!deletedTradeSet.has(t.id) && !orderedTradeIds.includes(t.id)) {
          orderedTradeIds.push(t.id);
        }
      }
      for (const t of lAtt.trades || []) {
        if (!deletedTradeSet.has(t.id) && !orderedTradeIds.includes(t.id)) {
          orderedTradeIds.push(t.id);
        }
      }

      const mergedTrades: BacktestTrade[] = [];
      for (const tid of orderedTradeIds) {
        const st = sTradeMap.get(tid);
        const lt = lTradeMap.get(tid);
        if (st && !lt) {
          mergedTrades.push(st);
        } else if (lt && !st) {
          mergedTrades.push(lt);
        } else if (st && lt) {
          const stTs = timestampMs(st.updatedAt || st.createdAt);
          const ltTs = timestampMs(lt.updatedAt || lt.createdAt);
          const localTradeNewer = isAdditive ? ltTs > stTs : ltTs >= stTs;
          const winner = localTradeNewer ? lt : st;
          const loser = localTradeNewer ? st : lt;
          mergedTrades.push({
            ...loser,
            ...winner,
            charts: isAdditive
              ? mergeChartAttachments(st.charts, lt.charts, localTradeNewer)
              : winner.charts || [],
          });
        }
      }

      const numberedTrades = mergedTrades.map((t, idx) => ({
        ...t,
        n: idx + 1,
      }));

      // Preserve non-empty notes if one side is empty; otherwise newest wins
      const pickText = (sText: string, lText: string): string => {
        const sTrim = (sText || '').trim();
        const lTrim = (lText || '').trim();
        if (isAdditive) {
          if (sTrim && !lTrim) return sText;
          if (lTrim && !sTrim) return lText;
          return lAttTs > sAttTs ? lText : sText;
        }
        return localAttNewer ? lText : sText;
      };

      const winnerAtt = localAttNewer ? lAtt : sAtt;
      const loserAtt = localAttNewer ? sAtt : lAtt;
      const effectiveNoTrade =
        numberedTrades.length === 0 && Boolean(winnerAtt.noTrade);

      mergedAttempts.push({
        ...loserAtt,
        ...winnerAtt,
        id: attId,
        notes: pickText(sAtt.notes || '', lAtt.notes || ''),
        learnedSince: pickText(sAtt.learnedSince || '', lAtt.learnedSince || ''),
        noTrade: effectiveNoTrade ? true : undefined,
        noTradeReason: effectiveNoTrade ? winnerAtt.noTradeReason : undefined,
        noTradeNote: effectiveNoTrade ? winnerAtt.noTradeNote : undefined,
        accountSnapshot:
          winnerAtt.accountSnapshot || loserAtt.accountSnapshot || undefined,
        trades: numberedTrades,
        updatedAt: new Date(
          Math.max(sAttTs, lAttTs, Date.now())
        ).toISOString(),
      });
    }
  }

  mergedAttempts.sort((a, b) => a.number - b.number);

  return {
    id: serverRecord.id || localRecord.id,
    user_id: serverRecord.user_id || localRecord.user_id,
    date: localRecord.date || serverRecord.date,
    symbol: normalizeBacktestSymbol(localRecord.symbol || serverRecord.symbol),
    data: { attempts: mergedAttempts },
    created_at: serverRecord.created_at || localRecord.created_at,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Safely merges a partial AccountSettings patch onto the latest server AccountSettings
 * so updating backtestSettings on one PC NEVER wipes weeklyReviews or other settings
 * saved on another PC.
 */
export function mergeAccountSettingsForWrite(
  serverRaw: Partial<AccountSettings> | null | undefined,
  dirtyPatch: Partial<AccountSettings>
): AccountSettings {
  const base: AccountSettings = {
    ...DEFAULT_ACCOUNT_SETTINGS,
    ...(serverRaw || {}),
    weeklyReviews: {
      ...(serverRaw?.weeklyReviews || {}),
    },
    backtestSettings: {
      ...DEFAULT_BACKTEST_SETTINGS,
      ...(serverRaw?.backtestSettings || {}),
    },
  };

  const mergedWeeklyReviews: Record<string, WeeklyReflectionEntry> = {
    ...(base.weeklyReviews || {}),
  };

  if (dirtyPatch.weeklyReviews) {
    for (const [weekKey, localEntry] of Object.entries(
      dirtyPatch.weeklyReviews
    )) {
      const serverEntry = mergedWeeklyReviews[weekKey];
      if (
        !serverEntry ||
        timestampMs(localEntry.updatedAt) >= timestampMs(serverEntry.updatedAt)
      ) {
        mergedWeeklyReviews[weekKey] = localEntry;
      }
    }
  }

  const mergedBacktestSettings = dirtyPatch.backtestSettings
    ? {
        ...DEFAULT_BACKTEST_SETTINGS,
        ...(base.backtestSettings || {}),
        ...dirtyPatch.backtestSettings,
        managementTags: Array.from(
          new Set([
            ...(base.backtestSettings?.managementTags || []),
            ...(dirtyPatch.backtestSettings.managementTags || []),
          ])
        ),
      }
    : base.backtestSettings;

  const {
    weeklyReviews: _wr,
    backtestSettings: _bt,
    accounts: _acc,
    tradingMode: _tm,
    ui: _ui,
    ...scalarPatch
  } = dirtyPatch;
  void _wr;
  void _bt;
  void _acc;
  void _tm;
  void _ui;

  // Preserve server baseline per bucket ONCE it exists (baseline is immutable once saved)
  const mergedAccounts = dirtyPatch.accounts
    ? {
        ...base.accounts,
        ...dirtyPatch.accounts,
        demo: dirtyPatch.accounts.demo || base.accounts?.demo,
        baseline: {
          live:
            base.accounts?.baseline?.live ||
            dirtyPatch.accounts.baseline.live,
          backtest:
            base.accounts?.baseline?.backtest ||
            dirtyPatch.accounts.baseline.backtest,
          ...(base.accounts?.baseline?.demo ||
          dirtyPatch.accounts.baseline.demo
            ? {
                demo:
                  base.accounts?.baseline?.demo ||
                  dirtyPatch.accounts.baseline.demo,
              }
            : {}),
        },
      }
    : base.accounts;

  const mergedTradingMode = dirtyPatch.tradingMode
    ? {
        active:
          dirtyPatch.tradingMode.active ?? base.tradingMode?.active ?? 'live',
        analyticsView:
          dirtyPatch.tradingMode.analyticsView ??
          base.tradingMode?.analyticsView ??
          'active',
      }
    : base.tradingMode;

  const mergedUi = dirtyPatch.ui
    ? {
        liveTheme: false,
        liveStyle: 'aurora' as const,
        liveStrength: 'medium' as const,
        ...(base.ui || {}),
        ...dirtyPatch.ui,
      }
    : base.ui;

  return {
    ...base,
    ...scalarPatch,
    weeklyReviews: mergedWeeklyReviews,
    backtestSettings: mergedBacktestSettings,
    accounts: mergedAccounts,
    ...(mergedTradingMode ? { tradingMode: mergedTradingMode } : {}),
    ui: mergedUi,
  };
}
