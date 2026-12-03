import {
  BacktestAttempt,
  BacktestRecord,
  makeBacktestKey,
  normalizeBacktestSymbol,
} from '../types/backtest';
import { LOCAL_BACKTEST_PREFIX } from './backtestDiagnostics';
import { getAllQueuedBacktestOps } from './backtestIdbQueue';
import { mergeBacktestRecords } from './backtestMerge';

export interface BacktestBackupPayload {
  kind: 'apexflow-backtests-backup';
  version: '2.0.0';
  exportedAt: string;
  notice: string;
  backtests: Record<string, BacktestRecord>;
  records: BacktestRecord[];
}

export interface ParsedBacktestBackup {
  valid: boolean;
  error?: string;
  exportedAt?: string;
  records: BacktestRecord[];
  daysCount: number;
  attemptsCount: number;
  tradesCount: number;
  chartsCount: number;
}

export interface BackupAgeStatus {
  label: string;
  isStale: boolean;
  daysAgo: number | null;
}

export function formatLastBackupAge(lastBackupAt?: string | null): BackupAgeStatus {
  if (!lastBackupAt) {
    return { label: 'Last backup: Never', isStale: true, daysAgo: null };
  }
  const ms = Date.parse(lastBackupAt);
  if (Number.isNaN(ms)) {
    return { label: 'Last backup: Never', isStale: true, daysAgo: null };
  }
  const diffDays = Math.max(0, Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24)));
  if (diffDays === 0) {
    return { label: 'Last backup: Today', isStale: false, daysAgo: 0 };
  }
  if (diffDays === 1) {
    return { label: 'Last backup: 1 day ago', isStale: false, daysAgo: 1 };
  }
  return {
    label: `Last backup: ${diffDays} days ago`,
    isStale: diffDays >= 7,
    daysAgo: diffDays,
  };
}

/**
 * Collects any backtest data present ONLY on this device (localStorage + IndexedDB queue)
 * and merges it non-destructively with `backtestsMap` for complete export or recovery.
 */
export async function collectDeviceAndServerBacktests(
  userId: string | null | undefined,
  serverMap: Record<string, BacktestRecord>
): Promise<Record<string, BacktestRecord>> {
  const combined: Record<string, BacktestRecord> = { ...(serverMap || {}) };

  if (typeof window !== 'undefined' && userId) {
    try {
      const raw = window.localStorage.getItem(
        `${LOCAL_BACKTEST_PREFIX}${userId}`
      );
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const rec of Object.values(
            parsed as Record<string, BacktestRecord>
          )) {
            if (!rec?.date || !Array.isArray(rec?.data?.attempts)) continue;
            const sym = normalizeBacktestSymbol(rec.symbol);
            const key = makeBacktestKey(rec.date, sym);
            combined[key] = mergeBacktestRecords(combined[key], rec, {
              isAdditiveRecovery: true,
            });
          }
        }
      }
    } catch {
      // Ignore malformed localStorage
    }

    try {
      const queued = await getAllQueuedBacktestOps(userId);
      for (const op of queued) {
        if (op.kind === 'upsert' && op.record) {
          combined[op.recordKey] = mergeBacktestRecords(
            combined[op.recordKey],
            op.record,
            { isAdditiveRecovery: true }
          );
        }
      }
    } catch {
      // Ignore IDB read issues
    }
  }

  return combined;
}

export async function exportBacktestDataJson(
  userId: string | null | undefined,
  backtestsMap: Record<string, BacktestRecord>
): Promise<{
  daysCount: number;
  attemptsCount: number;
  tradesCount: number;
  chartsCount: number;
}> {
  const combined = await collectDeviceAndServerBacktests(userId, backtestsMap);
  const records = Object.values(combined)
    .filter((r) => (r.data?.attempts?.length || 0) > 0)
    .sort((a, b) => b.date.localeCompare(a.date));

  let attemptsCount = 0;
  let tradesCount = 0;
  let chartsCount = 0;
  for (const r of records) {
    for (const att of r.data.attempts) {
      attemptsCount += 1;
      for (const tr of att.trades || []) {
        tradesCount += 1;
        chartsCount += (tr.charts || []).length;
      }
    }
  }

  const payload: BacktestBackupPayload = {
    kind: 'apexflow-backtests-backup',
    version: '2.0.0',
    exportedAt: new Date().toISOString(),
    notice:
      'Includes every backtest market day, attempt, trade, tag, note, reviewNote, chart path/link, and any unsynced local data from this device. Use "Download backtest charts (ZIP)" to back up uploaded screenshot image files.',
    backtests: combined,
    records,
  };

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `apexflow-backtests-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return {
    daysCount: records.length,
    attemptsCount,
    tradesCount,
    chartsCount,
  };
}

/**
 * Parses either a dedicated Backtest JSON backup OR a full ApexFlow Settings JSON backup.
 */
export function parseBacktestBackupJson(rawText: string): ParsedBacktestBackup {
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      return {
        valid: false,
        error: 'File is not a valid JSON object.',
        records: [],
        daysCount: 0,
        attemptsCount: 0,
        tradesCount: 0,
        chartsCount: 0,
      };
    }

    let rawRecords: BacktestRecord[] = [];
    if (Array.isArray(parsed.records)) {
      rawRecords = parsed.records as BacktestRecord[];
    } else if (parsed.backtests && typeof parsed.backtests === 'object') {
      rawRecords = Object.values(
        parsed.backtests as Record<string, BacktestRecord>
      );
    } else if (Array.isArray(parsed)) {
      rawRecords = parsed as BacktestRecord[];
    }

    const byKey = new Map<string, BacktestRecord>();
    for (const r of rawRecords) {
      if (!r || typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) {
        continue;
      }
      const attempts = Array.isArray(r.data?.attempts)
        ? (r.data.attempts as BacktestAttempt[])
        : [];
      if (attempts.length === 0) continue;
      const sym = normalizeBacktestSymbol(r.symbol);
      const key = makeBacktestKey(r.date, sym);
      const normalized: BacktestRecord = {
        ...r,
        symbol: sym,
        data: { attempts },
      };
      const existing = byKey.get(key);
      byKey.set(
        key,
        existing
          ? mergeBacktestRecords(existing, normalized, {
              isAdditiveRecovery: true,
            })
          : normalized
      );
    }

    const records = Array.from(byKey.values()).sort((a, b) =>
      b.date.localeCompare(a.date)
    );

    if (records.length === 0) {
      return {
        valid: false,
        error: 'No valid backtest days or attempts were found in this JSON file.',
        records: [],
        daysCount: 0,
        attemptsCount: 0,
        tradesCount: 0,
        chartsCount: 0,
      };
    }

    let attemptsCount = 0;
    let tradesCount = 0;
    let chartsCount = 0;
    for (const r of records) {
      for (const att of r.data.attempts) {
        attemptsCount += 1;
        for (const tr of att.trades || []) {
          tradesCount += 1;
          chartsCount += (tr.charts || []).length;
        }
      }
    }

    return {
      valid: true,
      exportedAt:
        typeof parsed.exportedAt === 'string' ? parsed.exportedAt : undefined,
      records,
      daysCount: records.length,
      attemptsCount,
      tradesCount,
      chartsCount,
    };
  } catch (err) {
    return {
      valid: false,
      error:
        err instanceof Error
          ? `Could not parse JSON: ${err.message}`
          : 'Could not parse JSON file.',
      records: [],
      daysCount: 0,
      attemptsCount: 0,
      tradesCount: 0,
      chartsCount: 0,
    };
  }
}
