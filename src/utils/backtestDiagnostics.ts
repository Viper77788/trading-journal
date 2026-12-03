import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { TRADE_CHARTS_BUCKET } from './chartStorage';
import { BacktestRecord } from '../types/backtest';

export const LOCAL_BACKTEST_PREFIX = 'apexflow_backtests_v1_';

export interface BacktestStorageFileInfo {
  path: string;
  folder: string;
  name: string;
  dateHint: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  sizeBytes: number | null;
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

function extractBacktestDateFromFolder(folderName: string): string | null {
  const m = folderName.match(/backtest-(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/**
 * READ-ONLY: Lists backtest chart files in Supabase Storage (`trade-charts/<userId>/backtest-*`)
 * that are NOT referenced by any trade in `backtestsMap`. Never deletes or modifies anything.
 */
export async function listOrphanBacktestStorageFiles(
  userId: string,
  backtestsMap: Record<string, BacktestRecord>
): Promise<{
  orphans: BacktestStorageFileInfo[];
  errorText: string | null;
}> {
  if (!userId || !isSupabaseConfigured) {
    return { orphans: [], errorText: null };
  }

  const referencedPaths = new Set<string>();
  for (const rec of Object.values(backtestsMap || {})) {
    for (const att of rec.data?.attempts || []) {
      for (const tr of att.trades || []) {
        for (const ch of tr.charts || []) {
          if (ch.type === 'upload' && ch.imagePath) {
            referencedPaths.add(ch.imagePath);
          }
        }
      }
    }
  }

  const allFiles: BacktestStorageFileInfo[] = [];

  try {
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
          orphans: [],
          errorText: error.message || 'Could not check chart storage.',
        };
      }

      const items = data || [];
      for (const item of items) {
        if (!item.name) continue;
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
            orphans: allFiles.filter((f) => !referencedPaths.has(f.path)),
            errorText: `Error checking ${folder}: ${error.message}`,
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

    allFiles.sort((a, b) =>
      (b.createdAt || b.updatedAt || b.name).localeCompare(
        a.createdAt || a.updatedAt || a.name
      )
    );

    return {
      orphans: allFiles.filter((f) => !referencedPaths.has(f.path)),
      errorText: null,
    };
  } catch (err) {
    return {
      orphans: allFiles.filter((f) => !referencedPaths.has(f.path)),
      errorText:
        err instanceof Error ? err.message : 'Failed to check chart storage.',
    };
  }
}

/**
 * READ-ONLY: Returns true ONLY if this device has local backtest attempts/trades
 * (in localStorage or pending IndexedDB queue) that are NOT already present on the server
 * (compared strictly by attempt id and trade id). NEVER deletes or modifies local data.
 */
export function hasUnsyncedLocalBacktestData(
  userId: string | null | undefined,
  backtestsMap: Record<string, BacktestRecord>,
  queuedChangesCount = 0
): boolean {
  if (queuedChangesCount > 0) return true;
  if (typeof window === 'undefined' || !userId) return false;

  let localMap: Record<string, BacktestRecord> = {};
  try {
    const raw = window.localStorage.getItem(
      `${LOCAL_BACKTEST_PREFIX}${userId}`
    );
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      localMap = parsed as Record<string, BacktestRecord>;
    }
  } catch {
    return false;
  }

  const serverAttemptIds = new Set<string>();
  const serverTradeIds = new Set<string>();
  for (const rec of Object.values(backtestsMap || {})) {
    for (const att of rec.data?.attempts || []) {
      serverAttemptIds.add(att.id);
      for (const tr of att.trades || []) {
        serverTradeIds.add(tr.id);
      }
    }
  }

  for (const localRec of Object.values(localMap)) {
    const localAttempts = Array.isArray(localRec?.data?.attempts)
      ? localRec.data.attempts
      : [];
    for (const att of localAttempts) {
      if (!serverAttemptIds.has(att.id)) {
        return true;
      }
      for (const tr of att.trades || []) {
        if (!serverTradeIds.has(tr.id)) {
          return true;
        }
      }
    }
  }

  return false;
}
