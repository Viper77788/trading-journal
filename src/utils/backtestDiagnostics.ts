import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { TRADE_CHARTS_BUCKET } from './chartStorage';
import {
  BacktestAttempt,
  BacktestRecord,
  makeBacktestKey,
  normalizeBacktestSymbol,
} from '../types/backtest';

export const LOCAL_BACKTEST_PREFIX = 'apexflow_backtests_v1_';

export interface BacktestRowDiagnostic {
  key: string;
  id?: string;
  date: string;
  symbol: string;
  attemptsCount: number;
  tradesCount: number;
  chartsCount: number;
  updatedAt: string | null;
  record: BacktestRecord;
}

export interface BacktestStorageFileInfo {
  path: string;
  folder: string;
  name: string;
  dateHint: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  sizeBytes: number | null;
}

export interface LocalDeviceInspection {
  localRowsCount: number;
  localTradesCount: number;
  unsyncedLocalChangesCount: number;
  localOnlyKeys: string[];
  localMap: Record<string, BacktestRecord>;
  queuedChangesCount: number;
}

export interface BacktestDataCheckReport {
  checkedAt: string;
  tableMissing: boolean;
  serverError: string | null;
  serverRows: BacktestRowDiagnostic[];
  totalServerAttempts: number;
  totalServerTrades: number;
  totalServerCharts: number;
  storageFiles: BacktestStorageFileInfo[];
  storageError: string | null;
  orphanStorageFiles: BacktestStorageFileInfo[];
  localInspection: LocalDeviceInspection;
}

export function getShortUserId(userId?: string | null): string {
  if (!userId) return '-';
  if (userId.length <= 14) return userId;
  return `${userId.slice(0, 8)}…${userId.slice(-4)}`;
}

export function getAppBuildId(): string {
  try {
    return typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__
      ? __APP_BUILD_ID__
      : 'local';
  } catch {
    return 'local';
  }
}

export function isMissingBacktestsTableError(
  error: {
    code?: string;
    message?: string;
    details?: string;
  } | null
): boolean {
  if (!error) return false;
  const code = (error.code || '').toUpperCase();
  const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    msg.includes('could not find the table') ||
    msg.includes('relation "public.backtests" does not exist') ||
    msg.includes('relation "backtests" does not exist')
  );
}

/**
 * READ-ONLY: Fetches ALL rows from public.backtests for this user using range pagination
 * (avoids PostgREST's 1,000-row cap). Never mutates any server or local data.
 */
export async function fetchAllBacktestRowsReadOnly(userId: string): Promise<{
  rows: BacktestRowDiagnostic[];
  tableMissing: boolean;
  errorText: string | null;
}> {
  if (!userId || !isSupabaseConfigured) {
    return {
      rows: [],
      tableMissing: false,
      errorText: !isSupabaseConfigured
        ? 'Supabase is not configured in this build.'
        : null,
    };
  }

  const PAGE_SIZE = 1000;
  let from = 0;
  const collected: BacktestRowDiagnostic[] = [];

  try {
    while (true) {
      const { data, error } = await supabase
        .from('backtests')
        .select('id, user_id, date, symbol, data, created_at, updated_at')
        .eq('user_id', userId)
        .order('date', { ascending: false })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        const formatted = [error.code, error.message, error.details]
          .filter(Boolean)
          .join(' — ');
        return {
          rows: [],
          tableMissing: isMissingBacktestsTableError(error),
          errorText: formatted || 'Failed to query public.backtests',
        };
      }

      const batch = data || [];
      for (const row of batch) {
        const sym = normalizeBacktestSymbol(row.symbol);
        const attempts = Array.isArray(row.data?.attempts)
          ? (row.data.attempts as BacktestAttempt[])
          : [];
        let tradesCount = 0;
        let chartsCount = 0;
        for (const att of attempts) {
          const trades = Array.isArray(att.trades) ? att.trades : [];
          tradesCount += trades.length;
          for (const tr of trades) {
            chartsCount += Array.isArray(tr.charts) ? tr.charts.length : 0;
          }
        }
        const record: BacktestRecord = {
          id: row.id,
          user_id: row.user_id,
          date: row.date,
          symbol: sym,
          data: { attempts },
          created_at: row.created_at,
          updated_at: row.updated_at,
        };
        collected.push({
          key: makeBacktestKey(row.date, sym),
          id: row.id,
          date: row.date,
          symbol: sym,
          attemptsCount: attempts.length,
          tradesCount,
          chartsCount,
          updatedAt: row.updated_at || null,
          record,
        });
      }

      if (batch.length < PAGE_SIZE) {
        break;
      }
      from += PAGE_SIZE;
    }

    return {
      rows: collected,
      tableMissing: false,
      errorText: null,
    };
  } catch (err) {
    return {
      rows: [],
      tableMissing: false,
      errorText:
        err instanceof Error ? err.message : 'Unexpected error reading backtests',
    };
  }
}

/**
 * READ-ONLY: Lists all backtest chart files in Supabase Storage (`trade-charts/<userId>/backtest-*`).
 */
export async function listBacktestStorageFilesReadOnly(
  userId: string
): Promise<{
  files: BacktestStorageFileInfo[];
  errorText: string | null;
}> {
  if (!userId || !isSupabaseConfigured) {
    return { files: [], errorText: null };
  }

  const allFiles: BacktestStorageFileInfo[] = [];

  try {
    // Step 1: list folders directly inside `<userId>`
    const topFolders: string[] = [];
    let folderOffset = 0;
    const LIMIT = 1000;

    while (true) {
      const { data, error } = await supabase.storage
        .from(TRADE_CHARTS_BUCKET)
        .list(userId, {
          limit: LIMIT,
          offset: folderOffset,
          sortBy: { column: 'name', order: 'desc' },
        });

      if (error) {
        return {
          files: [],
          errorText: error.message || 'Could not list storage folders.',
        };
      }

      const items = data || [];
      for (const item of items) {
        if (!item.name) continue;
        // Folders have id === null in Supabase Storage list(), files have an id or metadata
        const isBacktestFolder = item.name.startsWith('backtest-');
        if (isBacktestFolder && !item.id) {
          topFolders.push(item.name);
        } else if (isBacktestFolder && item.id) {
          allFiles.push({
            path: `${userId}/${item.name}`,
            folder: userId,
            name: item.name,
            dateHint: extractBacktestDateFromFolder(item.name),
            createdAt: item.created_at || null,
            updatedAt: item.updated_at || null,
            sizeBytes:
              typeof item.metadata?.size === 'number'
                ? item.metadata.size
                : null,
          });
        }
      }

      if (items.length < LIMIT) break;
      folderOffset += LIMIT;
    }

    // Step 2: list files inside each `<userId>/backtest-*` folder
    for (const folder of topFolders) {
      let fileOffset = 0;
      const dateHint = extractBacktestDateFromFolder(folder);
      while (true) {
        const { data, error } = await supabase.storage
          .from(TRADE_CHARTS_BUCKET)
          .list(`${userId}/${folder}`, {
            limit: LIMIT,
            offset: fileOffset,
            sortBy: { column: 'created_at', order: 'desc' },
          });

        if (error) {
          return {
            files: allFiles,
            errorText: `Error listing ${folder}: ${error.message}`,
          };
        }

        const items = data || [];
        for (const item of items) {
          if (!item.name || item.name === '.emptyFolderPlaceholder') continue;
          allFiles.push({
            path: `${userId}/${folder}/${item.name}`,
            folder,
            name: item.name,
            dateHint,
            createdAt: item.created_at || null,
            updatedAt: item.updated_at || null,
            sizeBytes:
              typeof item.metadata?.size === 'number'
                ? item.metadata.size
                : null,
          });
        }

        if (items.length < LIMIT) break;
        fileOffset += LIMIT;
      }
    }

    // Sort newest upload first
    allFiles.sort((a, b) =>
      (b.createdAt || b.updatedAt || b.name).localeCompare(
        a.createdAt || a.updatedAt || a.name
      )
    );

    return { files: allFiles, errorText: null };
  } catch (err) {
    return {
      files: allFiles,
      errorText:
        err instanceof Error ? err.message : 'Failed to inspect chart storage.',
    };
  }
}

function extractBacktestDateFromFolder(folderName: string): string | null {
  const m = folderName.match(/backtest-(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/**
 * READ-ONLY: Inspects localStorage on THIS device without clearing or modifying anything.
 */
export function inspectLocalBacktestStateReadOnly(
  userId: string,
  serverRows: BacktestRowDiagnostic[],
  queuedChangesCount = 0
): LocalDeviceInspection {
  const localMap: Record<string, BacktestRecord> = {};
  if (typeof window !== 'undefined' && userId) {
    try {
      const raw = window.localStorage.getItem(
        `${LOCAL_BACKTEST_PREFIX}${userId}`
      );
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          Object.assign(localMap, parsed as Record<string, BacktestRecord>);
        }
      }
    } catch {
      // Read-only: never delete or overwrite malformed data
    }
  }

  const serverByKey = new Map<string, BacktestRecord>();
  for (const r of serverRows) {
    serverByKey.set(r.key, r.record);
  }

  let localRowsCount = 0;
  let localTradesCount = 0;
  let unsyncedLocalChangesCount = queuedChangesCount;
  const localOnlyKeys: string[] = [];

  for (const [key, localRec] of Object.entries(localMap)) {
    const localAttempts = Array.isArray(localRec?.data?.attempts)
      ? localRec.data.attempts
      : [];
    if (localAttempts.length === 0) continue;
    localRowsCount += 1;

    const serverRec = serverByKey.get(key);
    const serverTradeIds = new Set<string>();
    const serverAttemptIds = new Set<string>();
    if (serverRec) {
      for (const a of serverRec.data?.attempts || []) {
        serverAttemptIds.add(a.id);
        for (const t of a.trades || []) {
          serverTradeIds.add(t.id);
        }
      }
    }

    let rowHasUnsynced = !serverRec;
    for (const att of localAttempts) {
      if (!serverAttemptIds.has(att.id)) {
        rowHasUnsynced = true;
      }
      for (const tr of att.trades || []) {
        localTradesCount += 1;
        if (!serverTradeIds.has(tr.id)) {
          rowHasUnsynced = true;
        }
      }
    }

    if (
      !rowHasUnsynced &&
      serverRec &&
      localRec.updated_at &&
      serverRec.updated_at &&
      localRec.updated_at > serverRec.updated_at
    ) {
      rowHasUnsynced = true;
    }

    if (rowHasUnsynced) {
      localOnlyKeys.push(key);
      if (queuedChangesCount === 0) {
        unsyncedLocalChangesCount += 1;
      }
    }
  }

  return {
    localRowsCount,
    localTradesCount,
    unsyncedLocalChangesCount,
    localOnlyKeys,
    localMap,
    queuedChangesCount,
  };
}

/**
 * READ-ONLY: Runs the full Backtest Data Check report.
 */
export async function runBacktestDataCheckReadOnly(
  userId: string,
  queuedChangesCount = 0
): Promise<BacktestDataCheckReport> {
  const [rowsRes, storageRes] = await Promise.all([
    fetchAllBacktestRowsReadOnly(userId),
    listBacktestStorageFilesReadOnly(userId),
  ]);

  let totalServerAttempts = 0;
  let totalServerTrades = 0;
  let totalServerCharts = 0;
  const referencedPaths = new Set<string>();

  for (const r of rowsRes.rows) {
    totalServerAttempts += r.attemptsCount;
    totalServerTrades += r.tradesCount;
    totalServerCharts += r.chartsCount;
    for (const att of r.record.data?.attempts || []) {
      for (const tr of att.trades || []) {
        for (const ch of tr.charts || []) {
          if (ch.type === 'upload' && ch.imagePath) {
            referencedPaths.add(ch.imagePath);
          }
        }
      }
    }
  }

  const orphanStorageFiles = storageRes.files.filter(
    (f) => !referencedPaths.has(f.path)
  );

  const localInspection = inspectLocalBacktestStateReadOnly(
    userId,
    rowsRes.rows,
    queuedChangesCount
  );

  return {
    checkedAt: new Date().toISOString(),
    tableMissing: rowsRes.tableMissing,
    serverError: rowsRes.errorText,
    serverRows: rowsRes.rows,
    totalServerAttempts,
    totalServerTrades,
    totalServerCharts,
    storageFiles: storageRes.files,
    storageError: storageRes.errorText,
    orphanStorageFiles,
    localInspection,
  };
}
