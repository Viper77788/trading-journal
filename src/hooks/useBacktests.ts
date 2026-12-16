import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import {
  BacktestAttempt,
  BacktestRecord,
  BacktestTrade,
  createEmptyAttempt,
  makeBacktestKey,
  normalizeBacktestSymbol,
} from '../types/backtest';
import { AccountSnapshot } from '../types/settings';
import { TradeChartAttachment, TradeChartSlot } from '../types/trade';
import { getTodayDateISO } from '../utils/formatters';
import { removeChartFilesFromStorage } from '../utils/chartStorage';
import { LOCAL_BACKTEST_PREFIX } from '../utils/backtestDiagnostics';
import {
  QueuedBacktestOp,
  getAllQueuedBacktestOps,
  getQueuedBacktestOp,
  makeQueueOpKey,
  putQueuedBacktestOp,
  removeQueuedBacktestOpIfRevisionMatches,
} from '../utils/backtestIdbQueue';
import { mergeBacktestRecords } from '../utils/backtestMerge';

export type HonestBacktestStatus = 'saved' | 'saving' | 'error' | 'queued';

export interface BacktestImportSummary {
  daysSynced: number;
  attemptsAdded: number;
  tradesAdded: number;
  chartsCount: number;
  errors: string[];
}

export interface MoveBacktestTradeResult {
  ok: boolean;
  error?: string;
  targetAttemptId?: string;
  movedTradeNumber?: number;
}

function writeLocalMirrorNonDestructive(
  userId: string,
  map: Record<string, BacktestRecord>
): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      `${LOCAL_BACKTEST_PREFIX}${userId}`,
      JSON.stringify(map)
    );
  } catch {
    // Ignore quota errors
  }
}

function formatSupabaseError(error: {
  code?: string;
  message?: string;
  details?: string;
}): string {
  const parts = [error.code, error.message, error.details].filter(Boolean);
  return parts.join(' — ') || 'Unknown database error';
}

function collectChartPathsFromAttempt(attempt: BacktestAttempt): string[] {
  const paths: string[] = [];
  for (const t of attempt.trades || []) {
    for (const c of t.charts || []) {
      if (c.type === 'upload' && c.imagePath) {
        paths.push(c.imagePath);
      }
    }
  }
  return paths;
}

const SLOT_ORDER: TradeChartSlot[] = ['entry', 'result', 'extra'];

function waitForFadeOut(): Promise<void> {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.setTimeout(resolve, 165);
  });
}

function recordFingerprint(rec: BacktestRecord | undefined): string {
  if (!rec) return '';
  const attSig = (rec.data?.attempts || [])
    .map(
      (a) =>
        `${a.id}:${a.number}:${a.label}:${a.updatedAt || ''}:${a.notes.length}:${a.learnedSince.length}:${a.noTrade ? '1' : '0'}:${a.noTradeReason || ''}:${a.noTradeNote || ''}:${(a.trades || []).map((t) => `${t.id}:${t.n}:${t.rResult}:${t.updatedAt || ''}:${(t.charts || []).length}:${(t.management || []).join(';')}:${t.whatIfR ?? ''}`).join(',')}`
    )
    .join('|');
  return `${rec.id || ''}|${rec.date}|${rec.symbol}|${rec.updated_at || ''}|${attSig}`;
}

/**
 * Compares two backtests maps by row id, updated_at, and content signature.
 * Reuses exact object references for unchanged rows; returns `changed: false`
 * if nothing changed so React never triggers unnecessary re-renders.
 */
function reconcileBacktestMaps(
  prev: Record<string, BacktestRecord>,
  incoming: Record<string, BacktestRecord>
): { changed: boolean; map: Record<string, BacktestRecord> } {
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(incoming);
  let changed = prevKeys.length !== nextKeys.length;
  const reconciled: Record<string, BacktestRecord> = {};

  for (const key of nextKeys) {
    const prevRec = prev[key];
    const nextRec = incoming[key];
    if (prevRec && recordFingerprint(prevRec) === recordFingerprint(nextRec)) {
      reconciled[key] = prevRec;
    } else {
      reconciled[key] = nextRec;
      changed = true;
    }
  }

  return changed ? { changed: true, map: reconciled } : { changed: false, map: prev };
}

export function useBacktests(
  userId: string | null,
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info',
    actionLabel?: string,
    onAction?: () => void
  ) => void
) {
  const [backtestsMap, setBacktestsMap] = useState<
    Record<string, BacktestRecord>
  >({});
  const [isLoadingBacktests, setIsLoadingBacktests] = useState<boolean>(false);
  const [hasLoadedBacktestsOnce, setHasLoadedBacktestsOnce] =
    useState<boolean>(false);
  const [honestStatus, setHonestStatus] =
    useState<HonestBacktestStatus>('saved');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [pendingQueueCount, setPendingQueueCount] = useState<number>(0);
  const [deletingDayKeys, setDeletingDayKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [deletingAttemptIds, setDeletingAttemptIds] = useState<Set<string>>(
    () => new Set()
  );
  const [deletingTradeIds, setDeletingTradeIds] = useState<Set<string>>(
    () => new Set()
  );
  const [fadingOutDayKeys, setFadingOutDayKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [fadingOutAttemptIds, setFadingOutAttemptIds] = useState<Set<string>>(
    () => new Set()
  );
  const [fadingOutTradeIds, setFadingOutTradeIds] = useState<Set<string>>(
    () => new Set()
  );

  const mapRef = useRef<Record<string, BacktestRecord>>({});
  mapRef.current = backtestsMap;

  const hasLoadedOnceRef = useRef<boolean>(false);
  const serverUpdatedAtRef = useRef<Record<string, string>>({});
  const revisionByKeyRef = useRef<Record<string, number>>({});
  const inflightCountRef = useRef<number>(0);
  const pendingCountRef = useRef<number>(0);
  const hasUnsavedDraftNotesRef = useRef<boolean>(false);
  const lastLoadAtRef = useRef<number>(0);
  const isFlushingRef = useRef<boolean>(false);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const updatePendingCountState = useCallback((count: number) => {
    pendingCountRef.current = count;
    setPendingQueueCount(count);
  }, []);

  const refreshPendingCount = useCallback(async () => {
    if (!userId) {
      updatePendingCountState(0);
      return 0;
    }
    const ops = await getAllQueuedBacktestOps(userId);
    updatePendingCountState(ops.length);
    return ops.length;
  }, [userId, updatePendingCountState]);

  /**
   * Fetches one row from server for merge-before-write comparison.
   */
  const fetchSingleServerRecord = useCallback(
    async (
      uid: string,
      dateIso: string,
      symbol: string
    ): Promise<{
      record: BacktestRecord | null;
      error: { code?: string; message?: string; details?: string } | null;
    }> => {
      const { data, error } = await supabase
        .from('backtests')
        .select('id, user_id, date, symbol, data, created_at, updated_at')
        .eq('user_id', uid)
        .eq('date', dateIso)
        .eq('symbol', normalizeBacktestSymbol(symbol))
        .maybeSingle();

      if (error) {
        return { record: null, error };
      }
      if (!data) {
        return { record: null, error: null };
      }

      const sym = normalizeBacktestSymbol(data.symbol);
      return {
        record: {
          id: data.id,
          user_id: data.user_id,
          date: data.date,
          symbol: sym,
          data: {
            attempts: Array.isArray(data.data?.attempts)
              ? (data.data.attempts as BacktestAttempt[])
              : [],
          },
          created_at: data.created_at,
          updated_at: data.updated_at,
        },
        error: null,
      };
    },
    []
  );

  /**
   * Executes one queued IndexedDB op against Supabase with merge-before-write.
   * NEVER removes from IndexedDB unless the server confirms success.
   */
  const executeQueuedOp = useCallback(
    async (
      op: QueuedBacktestOp
    ): Promise<{ ok: boolean; errorText?: string; confirmedRecord?: BacktestRecord | null }> => {
      if (!userId || !isSupabaseConfigured) {
        return { ok: false, errorText: 'Cloud database is not configured.' };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { ok: false, errorText: 'Offline — waiting to reconnect.' };
      }

      inflightCountRef.current += 1;
      setHonestStatus('saving');

      try {
        // Always check latest server version before writing so two PCs never overwrite each other
        const fetched = await fetchSingleServerRecord(
          userId,
          op.date,
          op.symbol
        );
        if (fetched.error) {
          const msg = formatSupabaseError(fetched.error);
          setLastError(msg);
          return { ok: false, errorText: msg };
        }

        const serverRow = fetched.record;

        if (op.kind === 'delete') {
          // If another PC added new attempts not in deletedAttemptIds, preserve them!
          if (serverRow && op.deletedAttemptIds.length > 0) {
            const deletedSet = new Set(op.deletedAttemptIds);
            const remaining = (serverRow.data?.attempts || []).filter(
              (a) => !deletedSet.has(a.id)
            );
            if (remaining.length > 0) {
              const { data: upData, error: upErr } = await supabase
                .from('backtests')
                .upsert(
                  {
                    user_id: userId,
                    date: op.date,
                    symbol: op.symbol,
                    data: { attempts: remaining },
                    updated_at: new Date().toISOString(),
                  },
                  { onConflict: 'user_id,date,symbol' }
                )
                .select('id, user_id, date, symbol, data, created_at, updated_at')
                .single();

              if (upErr) {
                const msg = formatSupabaseError(upErr);
                setLastError(msg);
                return { ok: false, errorText: msg };
              }

              const confirmed: BacktestRecord = {
                id: upData.id,
                user_id: upData.user_id,
                date: upData.date,
                symbol: normalizeBacktestSymbol(upData.symbol),
                data: {
                  attempts: Array.isArray(upData.data?.attempts)
                    ? (upData.data.attempts as BacktestAttempt[])
                    : [],
                },
                created_at: upData.created_at,
                updated_at: upData.updated_at,
              };
              serverUpdatedAtRef.current[op.recordKey] =
                confirmed.updated_at || '';
              await removeQueuedBacktestOpIfRevisionMatches(
                userId,
                op.recordKey,
                op.revision
              );
              setBacktestsMap((prev) => {
                const next = { ...prev, [op.recordKey]: confirmed };
                mapRef.current = next;
                writeLocalMirrorNonDestructive(userId, next);
                return next;
              });
              setLastSavedAt(new Date().toISOString());
              setLastError(null);
              return { ok: true, confirmedRecord: confirmed };
            }
          }

          const { error: delErr } = await supabase
            .from('backtests')
            .delete()
            .eq('user_id', userId)
            .eq('date', op.date)
            .eq('symbol', normalizeBacktestSymbol(op.symbol));

          if (delErr) {
            const msg = formatSupabaseError(delErr);
            setLastError(msg);
            return { ok: false, errorText: msg };
          }

          delete serverUpdatedAtRef.current[op.recordKey];
          await removeQueuedBacktestOpIfRevisionMatches(
            userId,
            op.recordKey,
            op.revision
          );
          setLastSavedAt(new Date().toISOString());
          setLastError(null);
          return { ok: true, confirmedRecord: null };
        }

        // kind === 'upsert'
        const localRec = op.record;
        if (!localRec) {
          await removeQueuedBacktestOpIfRevisionMatches(
            userId,
            op.recordKey,
            op.revision
          );
          return { ok: true, confirmedRecord: serverRow };
        }

        const serverIsNewerOrUnknown =
          Boolean(serverRow) &&
          (!op.baseServerUpdatedAt ||
            serverRow!.updated_at !== op.baseServerUpdatedAt);

        const recordToWrite = serverIsNewerOrUnknown
          ? mergeBacktestRecords(serverRow, localRec, {
              deletedAttemptIds: op.deletedAttemptIds,
              deletedTradeIds: op.deletedTradeIds,
            })
          : localRec;

        const nowIso = new Date().toISOString();
        const { data: savedRow, error: upErr } = await supabase
          .from('backtests')
          .upsert(
            {
              user_id: userId,
              date: recordToWrite.date,
              symbol: normalizeBacktestSymbol(recordToWrite.symbol),
              data: recordToWrite.data,
              updated_at: nowIso,
            },
            { onConflict: 'user_id,date,symbol' }
          )
          .select('id, user_id, date, symbol, data, created_at, updated_at')
          .single();

        if (upErr) {
          const msg = formatSupabaseError(upErr);
          setLastError(msg);
          return { ok: false, errorText: msg };
        }

        const confirmed: BacktestRecord = {
          id: savedRow.id,
          user_id: savedRow.user_id,
          date: savedRow.date,
          symbol: normalizeBacktestSymbol(savedRow.symbol),
          data: {
            attempts: Array.isArray(savedRow.data?.attempts)
              ? (savedRow.data.attempts as BacktestAttempt[])
              : [],
          },
          created_at: savedRow.created_at,
          updated_at: savedRow.updated_at,
        };

        serverUpdatedAtRef.current[op.recordKey] = confirmed.updated_at || nowIso;

        const removed = await removeQueuedBacktestOpIfRevisionMatches(
          userId,
          op.recordKey,
          op.revision
        );

        // Update React state with server-confirmed merged record only if no newer local edit arrived while in-flight
        if (removed) {
          setBacktestsMap((prev) => {
            const next = { ...prev, [op.recordKey]: confirmed };
            mapRef.current = next;
            writeLocalMirrorNonDestructive(userId, next);
            return next;
          });
        }

        setLastSavedAt(new Date().toISOString());
        setLastError(null);
        return { ok: true, confirmedRecord: confirmed };
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Network error syncing backtest';
        setLastError(msg);
        return { ok: false, errorText: msg };
      } finally {
        inflightCountRef.current = Math.max(0, inflightCountRef.current - 1);
      }
    },
    [userId, fetchSingleServerRecord]
  );

  /**
   * Flushes all queued IndexedDB changes for this user to Supabase.
   * Updates honestStatus ONLY according to confirmed outcomes.
   */
  const flushPendingQueue = useCallback(async (): Promise<{
    syncedCount: number;
    remainingCount: number;
    lastErr: string | null;
  }> => {
    if (!userId || !isSupabaseConfigured) {
      return { syncedCount: 0, remainingCount: pendingCountRef.current, lastErr: null };
    }
    if (isFlushingRef.current) {
      return { syncedCount: 0, remainingCount: pendingCountRef.current, lastErr: null };
    }
    isFlushingRef.current = true;

    let syncedCount = 0;
    let firstErr: string | null = null;

    try {
      const ops = await getAllQueuedBacktestOps(userId);
      updatePendingCountState(ops.length);
      if (ops.length === 0) {
        if (!loadError && !lastError) {
          setHonestStatus('saved');
        }
        return { syncedCount: 0, remainingCount: 0, lastErr: null };
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setHonestStatus('queued');
        setLastError('Offline — changes saved locally on this device and waiting to sync.');
        return { syncedCount: 0, remainingCount: ops.length, lastErr: 'Offline' };
      }

      setHonestStatus('saving');
      for (const op of ops) {
        const res = await executeQueuedOp(op);
        if (res.ok) {
          syncedCount += 1;
        } else if (!firstErr && res.errorText) {
          firstErr = res.errorText;
        }
      }

      const remaining = await refreshPendingCount();
      if (remaining > 0) {
        setHonestStatus(
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'queued'
            : 'error'
        );
      } else if (firstErr) {
        setHonestStatus('error');
      } else {
        setHonestStatus('saved');
        setLastError(null);
      }

      return { syncedCount, remainingCount: remaining, lastErr: firstErr };
    } finally {
      isFlushingRef.current = false;
    }
  }, [
    userId,
    executeQueuedOp,
    refreshPendingCount,
    updatePendingCountState,
    loadError,
    lastError,
  ]);

  /**
   * Server is the source of truth: loads ALL rows via pagination (.range),
   * overlays any pending IndexedDB queue ops without dropping them, and flushes the queue.
   */
  const loadFromCloud = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!userId) {
        setBacktestsMap({});
        mapRef.current = {};
        setIsLoadingBacktests(false);
        hasLoadedOnceRef.current = false;
        setHasLoadedBacktestsOnce(false);
        setLoadError(null);
        setLastError(null);
        setLastSavedAt(null);
        updatePendingCountState(0);
        setHonestStatus('saved');
        return;
      }

      // After first load, NEVER flash a loading skeleton on background/manual refresh
      if (!opts?.silent && !hasLoadedOnceRef.current) {
        setIsLoadingBacktests(true);
      }
      setLoadError(null);

      // Always read pending IndexedDB ops first so local unsynced edits are never clobbered
      const queuedOps = await getAllQueuedBacktestOps(userId);
      updatePendingCountState(queuedOps.length);

      if (!isSupabaseConfigured) {
        setLoadError('Supabase is not configured.');
        setLastError('Supabase is not configured.');
        setHonestStatus('error');
        setIsLoadingBacktests(false);
        return;
      }

      try {
        const PAGE_SIZE = 1000;
        let from = 0;
        const serverMap: Record<string, BacktestRecord> = {};
        const nextServerUpdatedAt: Record<string, string> = {};

        while (true) {
          const { data, error } = await supabase
            .from('backtests')
            .select('id, user_id, date, symbol, data, created_at, updated_at')
            .eq('user_id', userId)
            .order('date', { ascending: false })
            .range(from, from + PAGE_SIZE - 1);

          if (error) {
            const msg = formatSupabaseError(error);
            setLastError(msg);
            setLoadError(msg);
            // Apply any pending IndexedDB ops to current view so user sees their unsynced edits,
            // but NEVER falsely display "Saved"!
            if (queuedOps.length > 0) {
              setBacktestsMap((prev) => {
                const next = { ...prev };
                for (const op of queuedOps) {
                  if (op.kind === 'upsert' && op.record) {
                    next[op.recordKey] = op.record;
                  }
                }
                mapRef.current = next;
                return next;
              });
            }
            setHonestStatus('error');
            setIsLoadingBacktests(false);
            return;
          }

          const batch = data || [];
          for (const row of batch) {
            const sym = normalizeBacktestSymbol(row.symbol);
            const key = makeBacktestKey(row.date, sym);
            const attempts = Array.isArray(row.data?.attempts)
              ? (row.data.attempts as BacktestAttempt[])
              : [];
            serverMap[key] = {
              id: row.id,
              user_id: row.user_id,
              date: row.date,
              symbol: sym,
              data: { attempts },
              created_at: row.created_at,
              updated_at: row.updated_at,
            };
            if (row.updated_at) {
              nextServerUpdatedAt[key] = row.updated_at;
            }
          }

          if (batch.length < PAGE_SIZE) break;
          from += PAGE_SIZE;
        }

        serverUpdatedAtRef.current = nextServerUpdatedAt;
        lastLoadAtRef.current = Date.now();

        // Overlay any pending IndexedDB ops cleanly using union merge
        const mergedView: Record<string, BacktestRecord> = { ...serverMap };
        for (const op of queuedOps) {
          if (op.kind === 'delete') {
            if (
              mergedView[op.recordKey] &&
              op.deletedAttemptIds.length > 0
            ) {
              const delSet = new Set(op.deletedAttemptIds);
              const rem = (mergedView[op.recordKey].data?.attempts || []).filter(
                (a) => !delSet.has(a.id)
              );
              if (rem.length === 0) {
                delete mergedView[op.recordKey];
              } else {
                mergedView[op.recordKey] = {
                  ...mergedView[op.recordKey],
                  data: { attempts: rem },
                };
              }
            } else {
              delete mergedView[op.recordKey];
            }
          } else if (op.kind === 'upsert' && op.record) {
            mergedView[op.recordKey] = mergeBacktestRecords(
              serverMap[op.recordKey],
              op.record,
              {
                deletedAttemptIds: op.deletedAttemptIds,
                deletedTradeIds: op.deletedTradeIds,
              }
            );
          }
        }

        // Only call setBacktestsMap if at least one row truly changed (id + updated_at + content)
        const reconciled = reconcileBacktestMaps(mapRef.current, mergedView);
        if (reconciled.changed) {
          setBacktestsMap(reconciled.map);
          mapRef.current = reconciled.map;
          writeLocalMirrorNonDestructive(userId, reconciled.map);
        }
        hasLoadedOnceRef.current = true;
        setHasLoadedBacktestsOnce(true);

        if (queuedOps.length > 0) {
          setHonestStatus('queued');
          void flushPendingQueue();
        } else {
          setLastError(null);
          setHonestStatus('saved');
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not load practice sessions from server.';
        setLoadError(msg);
        setLastError(msg);
        setHonestStatus(
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'queued'
            : 'error'
        );
      } finally {
        hasLoadedOnceRef.current = true;
        setHasLoadedBacktestsOnce(true);
        setIsLoadingBacktests(false);
      }
    },
    [userId, updatePendingCountState, flushPendingQueue]
  );

  // Initial load on user sign-in
  useEffect(() => {
    void loadFromCloud();
  }, [loadFromCloud]);

  // Retry queue on online reconnect, on window focus, and every 30 seconds
  useEffect(() => {
    if (!userId) return;

    const handleOnline = () => {
      void flushPendingQueue().then(() => {
        if (pendingCountRef.current === 0) {
          void loadFromCloud({ silent: true });
        }
      });
    };

    const handleFocus = () => {
      if (pendingCountRef.current > 0) {
        void flushPendingQueue();
      } else if (Date.now() - lastLoadAtRef.current > 15000) {
        void loadFromCloud({ silent: true });
      }
    };

    const intervalId = window.setInterval(() => {
      if (pendingCountRef.current > 0) {
        void flushPendingQueue();
      }
    }, 30000);

    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleFocus);
    };
  }, [userId, flushPendingQueue, loadFromCloud]);

  // Browser "unsaved changes" warning if closing tab while changes are queued or saving
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (
        pendingCountRef.current > 0 ||
        inflightCountRef.current > 0 ||
        hasUnsavedDraftNotesRef.current
      ) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const setHasUnsavedDraftNotes = useCallback((flag: boolean) => {
    hasUnsavedDraftNotesRef.current = flag;
  }, []);

  /**
   * Writes to IndexedDB FIRST, updates local mirror, and immediately sends to Supabase.
   */
  const queueAndSaveNow = useCallback(
    async (
      key: string,
      record: BacktestRecord,
      tombstones?: {
        deletedAttemptIds?: string[];
        deletedTradeIds?: string[];
      }
    ): Promise<{ ok: boolean; errorText?: string }> => {
      if (!userId) return { ok: false, errorText: 'Not signed in' };

      const existingOp = await getQueuedBacktestOp(userId, key);
      const nextRev = (revisionByKeyRef.current[key] || existingOp?.revision || 0) + 1;
      revisionByKeyRef.current[key] = nextRev;

      const mergedDeletedAtts = Array.from(
        new Set([
          ...(existingOp?.deletedAttemptIds || []),
          ...(tombstones?.deletedAttemptIds || []),
        ])
      );
      const mergedDeletedTrades = Array.from(
        new Set([
          ...(existingOp?.deletedTradeIds || []),
          ...(tombstones?.deletedTradeIds || []),
        ])
      );

      const op: QueuedBacktestOp = {
        opKey: makeQueueOpKey(userId, key),
        userId,
        recordKey: key,
        date: record.date,
        symbol: normalizeBacktestSymbol(record.symbol),
        kind: 'upsert',
        record,
        deletedAttemptIds: mergedDeletedAtts,
        deletedTradeIds: mergedDeletedTrades,
        baseServerUpdatedAt:
          existingOp?.baseServerUpdatedAt ??
          serverUpdatedAtRef.current[key] ??
          null,
        queuedAt: new Date().toISOString(),
        revision: nextRev,
      };

      // 1. Write to IndexedDB FIRST (local safety net)
      await putQueuedBacktestOp(op);
      const countAfterPut = await refreshPendingCount();
      writeLocalMirrorNonDestructive(userId, { ...mapRef.current, [key]: record });

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setLastError('Offline — change saved locally and waiting to sync.');
        setHonestStatus('queued');
        return { ok: false, errorText: 'Offline' };
      }

      // 2. Sync immediately to Supabase
      const res = await executeQueuedOp(op);
      const remaining = await refreshPendingCount();
      if (res.ok && remaining === 0) {
        setHonestStatus('saved');
      } else if (!res.ok) {
        setHonestStatus(
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'queued'
            : 'error'
        );
        if (countAfterPut > 0) {
          onNotifyRef.current?.(
            `Not saved to server: ${res.errorText || 'Check connection'}`,
            'error'
          );
        }
      } else if (remaining > 0) {
        setHonestStatus('queued');
      }
      return { ok: res.ok, errorText: res.errorText };
    },
    [userId, refreshPendingCount, executeQueuedOp]
  );

  const createAttempt = useCallback(
    (
      dateIso: string,
      rawSymbol: string,
      opts?: { label?: string; learnedSince?: string }
    ): BacktestAttempt => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      const existingAttempts = existing?.data?.attempts || [];
      const nextNum =
        existingAttempts.reduce((m, a) => Math.max(m, a.number), 0) + 1;

      const nowIso = new Date().toISOString();
      const newAttempt: BacktestAttempt = {
        ...createEmptyAttempt(
          nextNum,
          getTodayDateISO(),
          opts?.label,
          opts?.learnedSince || ''
        ),
        updatedAt: nowIso,
      };

      const nextRecord: BacktestRecord = {
        ...(existing || {
          date: dateIso,
          symbol,
          user_id: userId || undefined,
          created_at: nowIso,
        }),
        data: {
          attempts: [...existingAttempts, newAttempt],
        },
        updated_at: nowIso,
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      void queueAndSaveNow(key, nextRecord);
      return newAttempt;
    },
    [userId, queueAndSaveNow]
  );

  const updateAttemptMeta = useCallback(
    (
      dateIso: string,
      rawSymbol: string,
      attemptId: string,
      patch: Partial<Pick<BacktestAttempt, 'label' | 'learnedSince' | 'notes'>>
    ) => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return;

      const nowIso = new Date().toISOString();
      const nextAttempts = (existing.data?.attempts || []).map((att) =>
        att.id === attemptId ? { ...att, ...patch, updatedAt: nowIso } : att
      );
      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: nextAttempts },
        updated_at: nowIso,
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      void queueAndSaveNow(key, nextRecord);
    },
    [queueAndSaveNow]
  );

  const markAttemptNoTrade = useCallback(
    (
      dateIso: string,
      rawSymbol: string,
      attemptId: string | null,
      payload: { reason?: string; note?: string }
    ): { ok: boolean; attemptId: string } => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      let attempts = existing?.data?.attempts ? [...existing.data.attempts] : [];
      const nowIso = new Date().toISOString();

      let targetAttemptId = attemptId || '';
      if (targetAttemptId && attempts.some((a) => a.id === targetAttemptId)) {
        const target = attempts.find((a) => a.id === targetAttemptId)!;
        // Only offer/apply the no-trade mark when the attempt has 0 trades
        if ((target.trades?.length || 0) > 0) {
          return { ok: false, attemptId: targetAttemptId };
        }
      } else {
        const emptyExisting = attempts.find(
          (a) => (a.trades?.length || 0) === 0
        );
        if (emptyExisting) {
          targetAttemptId = emptyExisting.id;
        } else {
          const nextNum =
            attempts.reduce((m, a) => Math.max(m, a.number), 0) + 1;
          const fresh: BacktestAttempt = {
            ...createEmptyAttempt(
              nextNum,
              getTodayDateISO(),
              `Attempt ${nextNum}`
            ),
            updatedAt: nowIso,
          };
          attempts = [...attempts, fresh];
          targetAttemptId = fresh.id;
        }
      }

      const nextAttempts = attempts.map((att) => {
        if (att.id !== targetAttemptId) return att;
        return {
          ...att,
          noTrade: true,
          noTradeReason: payload.reason?.trim() || undefined,
          noTradeNote: payload.note?.trim() || undefined,
          updatedAt: nowIso,
        };
      });

      const nextRecord: BacktestRecord = {
        ...(existing || {
          date: dateIso,
          symbol,
          user_id: userId || undefined,
          created_at: nowIso,
        }),
        data: { attempts: nextAttempts },
        updated_at: nowIso,
      };

      mapRef.current = { ...mapRef.current, [key]: nextRecord };
      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      void queueAndSaveNow(key, nextRecord);
      return { ok: true, attemptId: targetAttemptId };
    },
    [userId, queueAndSaveNow]
  );

  const unmarkAttemptNoTrade = useCallback(
    (dateIso: string, rawSymbol: string, attemptId: string) => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return;

      const nowIso = new Date().toISOString();
      const nextAttempts = (existing.data?.attempts || []).map((att) => {
        if (att.id !== attemptId) return att;
        return {
          ...att,
          noTrade: false,
          noTradeReason: undefined,
          noTradeNote: undefined,
          updatedAt: nowIso,
        };
      });

      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: nextAttempts },
        updated_at: nowIso,
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      void queueAndSaveNow(key, nextRecord);
    },
    [queueAndSaveNow]
  );

  const addBacktestTrade = useCallback(
    (
      dateIso: string,
      rawSymbol: string,
      attemptId: string | null,
      tradeInput: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string },
      accountSnapshot?: AccountSnapshot
    ): {
      attemptId: string;
      trade: BacktestTrade;
      clearedNoTrade?: { reason?: string; note?: string };
    } => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      let attempts = existing?.data?.attempts
        ? [...existing.data.attempts]
        : [];

      const nowIso = new Date().toISOString();
      let targetAttemptId = attemptId || '';
      if (targetAttemptId === '__NEW__') {
        const nextNum = attempts.reduce((m, a) => Math.max(m, a.number), 0) + 1;
        const fresh: BacktestAttempt = {
          ...createEmptyAttempt(nextNum, getTodayDateISO(), `Attempt ${nextNum}`),
          updatedAt: nowIso,
        };
        attempts = [...attempts, fresh];
        targetAttemptId = fresh.id;
      } else if (
        !targetAttemptId ||
        !attempts.some((a) => a.id === targetAttemptId)
      ) {
        if (attempts.length === 0) {
          const first: BacktestAttempt = {
            ...createEmptyAttempt(1, getTodayDateISO(), 'Attempt 1'),
            updatedAt: nowIso,
          };
          attempts = [first];
          targetAttemptId = first.id;
        } else {
          targetAttemptId = attempts[attempts.length - 1].id;
        }
      }

      let createdTrade: BacktestTrade | null = null;
      let clearedNoTrade: { reason?: string; note?: string } | undefined;
      const nextAttempts = attempts.map((att) => {
        if (att.id !== targetAttemptId) return att;
        if (att.noTrade) {
          clearedNoTrade = {
            reason: att.noTradeReason,
            note: att.noTradeNote,
          };
        }
        const nextN = (att.trades?.length || 0) + 1;
        const newTrade: BacktestTrade = {
          ...tradeInput,
          id:
            tradeInput.id ||
            `bt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          n: nextN,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        createdTrade = newTrade;
        const nextSnapshot =
          att.accountSnapshot && att.accountSnapshot.size > 0
            ? att.accountSnapshot
            : (att.trades?.length || 0) === 0 && accountSnapshot
              ? accountSnapshot
              : att.accountSnapshot;
        return {
          ...att,
          noTrade: undefined,
          noTradeReason: undefined,
          noTradeNote: undefined,
          accountSnapshot: nextSnapshot,
          updatedAt: nowIso,
          trades: [...(att.trades || []), newTrade],
        };
      });

      const nextRecord: BacktestRecord = {
        ...(existing || {
          date: dateIso,
          symbol,
          user_id: userId || undefined,
          created_at: nowIso,
        }),
        data: { attempts: nextAttempts },
        updated_at: nowIso,
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      void queueAndSaveNow(key, nextRecord);

      return {
        attemptId: targetAttemptId,
        trade: createdTrade!,
        clearedNoTrade,
      };
    },
    [userId, queueAndSaveNow]
  );

  const updateBacktestTrade = useCallback(
    (
      dateIso: string,
      rawSymbol: string,
      attemptId: string,
      tradeId: string,
      patch: Partial<BacktestTrade>
    ) => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return;

      const nowIso = new Date().toISOString();
      const nextAttempts = (existing.data?.attempts || []).map((att) => {
        if (att.id !== attemptId) return att;
        return {
          ...att,
          updatedAt: nowIso,
          trades: (att.trades || []).map((t) =>
            t.id === tradeId ? { ...t, ...patch, updatedAt: nowIso } : t
          ),
        };
      });

      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: nextAttempts },
        updated_at: nowIso,
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      void queueAndSaveNow(key, nextRecord);
    },
    [queueAndSaveNow]
  );

  const deleteBacktestTrade = useCallback(
    async (
      dateIso: string,
      rawSymbol: string,
      attemptId: string,
      tradeId: string
    ): Promise<{ ok: boolean; errorText?: string }> => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return { ok: false, errorText: 'Trade day not found.' };
      if (!userId || !isSupabaseConfigured) {
        return { ok: false, errorText: 'Not connected to cloud database.' };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const msg = 'You are offline. Reconnect to delete this trade.';
        setLastError(msg);
        setHonestStatus('error');
        return { ok: false, errorText: msg };
      }

      setDeletingTradeIds((prev) => new Set(prev).add(tradeId));
      setHonestStatus('saving');

      try {
        const fetched = await fetchSingleServerRecord(userId, dateIso, symbol);
        if (fetched.error) {
          const msg = formatSupabaseError(fetched.error);
          setLastError(msg);
          setHonestStatus('error');
          return { ok: false, errorText: msg };
        }

        const baseRecord = fetched.record || existing;
        const nowIso = new Date().toISOString();
        const removedPaths: string[] = [];
        const nextAttempts = (baseRecord.data?.attempts || []).map((att) => {
          if (att.id !== attemptId) return att;
          const target = (att.trades || []).find((t) => t.id === tradeId);
          if (target) {
            for (const c of target.charts || []) {
              if (c.type === 'upload' && c.imagePath) {
                removedPaths.push(c.imagePath);
              }
            }
          }
          const remaining = (att.trades || [])
            .filter((t) => t.id !== tradeId)
            .map((t, idx) => ({ ...t, n: idx + 1 }));
          return { ...att, updatedAt: nowIso, trades: remaining };
        });

        const { data: savedRow, error: upErr } = await supabase
          .from('backtests')
          .upsert(
            {
              user_id: userId,
              date: dateIso,
              symbol,
              data: { attempts: nextAttempts },
              updated_at: nowIso,
            },
            { onConflict: 'user_id,date,symbol' }
          )
          .select('id, user_id, date, symbol, data, created_at, updated_at')
          .single();

        if (upErr) {
          const msg = formatSupabaseError(upErr);
          setLastError(msg);
          setHonestStatus('error');
          return { ok: false, errorText: msg };
        }

        const confirmed: BacktestRecord = {
          id: savedRow.id,
          user_id: savedRow.user_id,
          date: savedRow.date,
          symbol: normalizeBacktestSymbol(savedRow.symbol),
          data: {
            attempts: Array.isArray(savedRow.data?.attempts)
              ? (savedRow.data.attempts as BacktestAttempt[])
              : [],
          },
          created_at: savedRow.created_at,
          updated_at: savedRow.updated_at,
        };

        serverUpdatedAtRef.current[key] = confirmed.updated_at || nowIso;

        // Smooth fade-out after server confirms delete, before removing row
        setFadingOutTradeIds((prev) => new Set(prev).add(tradeId));
        await waitForFadeOut();

        mapRef.current = { ...mapRef.current, [key]: confirmed };
        setBacktestsMap((prev) => {
          const next = { ...prev, [key]: confirmed };
          mapRef.current = next;
          writeLocalMirrorNonDestructive(userId, next);
          return next;
        });

        if (removedPaths.length > 0) {
          void removeChartFilesFromStorage(removedPaths);
        }

        setLastSavedAt(new Date().toISOString());
        setLastError(null);
        setHonestStatus('saved');
        return { ok: true };
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Network error deleting trade.';
        setLastError(msg);
        setHonestStatus('error');
        return { ok: false, errorText: msg };
      } finally {
        setDeletingTradeIds((prev) => {
          if (!prev.has(tradeId)) return prev;
          const next = new Set(prev);
          next.delete(tradeId);
          return next;
        });
        setFadingOutTradeIds((prev) => {
          if (!prev.has(tradeId)) return prev;
          const next = new Set(prev);
          next.delete(tradeId);
          return next;
        });
      }
    },
    [userId, fetchSingleServerRecord]
  );

  const deleteAttempt = useCallback(
    async (
      dateIso: string,
      rawSymbol: string,
      attemptId: string
    ): Promise<{ ok: boolean; errorText?: string }> => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return { ok: false, errorText: 'Practice day not found.' };
      if (!userId || !isSupabaseConfigured) {
        return { ok: false, errorText: 'Not connected to cloud database.' };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const msg = 'You are offline. Reconnect to delete this attempt.';
        setLastError(msg);
        setHonestStatus('error');
        return { ok: false, errorText: msg };
      }

      const isOnlyAttempt = (existing.data?.attempts || []).length <= 1;
      setDeletingAttemptIds((prev) => new Set(prev).add(attemptId));
      if (isOnlyAttempt) {
        setDeletingDayKeys((prev) => new Set(prev).add(key));
      }
      setHonestStatus('saving');

      try {
        const fetched = await fetchSingleServerRecord(userId, dateIso, symbol);
        if (fetched.error) {
          const msg = formatSupabaseError(fetched.error);
          setLastError(msg);
          setHonestStatus('error');
          return { ok: false, errorText: msg };
        }

        const baseRecord = fetched.record || existing;
        const targetAttempt = (baseRecord.data?.attempts || []).find(
          (a) => a.id === attemptId
        );
        const pathsToClean = targetAttempt
          ? collectChartPathsFromAttempt(targetAttempt)
          : [];

        const remaining = (baseRecord.data?.attempts || []).filter(
          (a) => a.id !== attemptId
        );

        if (remaining.length === 0) {
          const { error: delErr } = await supabase
            .from('backtests')
            .delete()
            .eq('user_id', userId)
            .eq('date', dateIso)
            .eq('symbol', symbol);

          if (delErr) {
            const msg = formatSupabaseError(delErr);
            setLastError(msg);
            setHonestStatus('error');
            return { ok: false, errorText: msg };
          }

          delete serverUpdatedAtRef.current[key];
          setFadingOutAttemptIds((prev) => new Set(prev).add(attemptId));
          setFadingOutDayKeys((prev) => new Set(prev).add(key));
          await waitForFadeOut();

          setBacktestsMap((prev) => {
            const next = { ...prev };
            delete next[key];
            mapRef.current = next;
            writeLocalMirrorNonDestructive(userId, next);
            return next;
          });
        } else {
          const nowIso = new Date().toISOString();
          const { data: savedRow, error: upErr } = await supabase
            .from('backtests')
            .upsert(
              {
                user_id: userId,
                date: dateIso,
                symbol,
                data: { attempts: remaining },
                updated_at: nowIso,
              },
              { onConflict: 'user_id,date,symbol' }
            )
            .select('id, user_id, date, symbol, data, created_at, updated_at')
            .single();

          if (upErr) {
            const msg = formatSupabaseError(upErr);
            setLastError(msg);
            setHonestStatus('error');
            return { ok: false, errorText: msg };
          }

          const confirmed: BacktestRecord = {
            id: savedRow.id,
            user_id: savedRow.user_id,
            date: savedRow.date,
            symbol: normalizeBacktestSymbol(savedRow.symbol),
            data: {
              attempts: Array.isArray(savedRow.data?.attempts)
                ? (savedRow.data.attempts as BacktestAttempt[])
                : [],
            },
            created_at: savedRow.created_at,
            updated_at: savedRow.updated_at,
          };

          serverUpdatedAtRef.current[key] = confirmed.updated_at || nowIso;
          setFadingOutAttemptIds((prev) => new Set(prev).add(attemptId));
          await waitForFadeOut();

          setBacktestsMap((prev) => {
            const next = { ...prev, [key]: confirmed };
            mapRef.current = next;
            writeLocalMirrorNonDestructive(userId, next);
            return next;
          });
        }

        if (pathsToClean.length > 0) {
          void removeChartFilesFromStorage(pathsToClean);
        }

        setLastSavedAt(new Date().toISOString());
        setLastError(null);
        setHonestStatus('saved');
        return { ok: true };
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Network error deleting attempt.';
        setLastError(msg);
        setHonestStatus('error');
        return { ok: false, errorText: msg };
      } finally {
        setDeletingAttemptIds((prev) => {
          if (!prev.has(attemptId)) return prev;
          const next = new Set(prev);
          next.delete(attemptId);
          return next;
        });
        setFadingOutAttemptIds((prev) => {
          if (!prev.has(attemptId)) return prev;
          const next = new Set(prev);
          next.delete(attemptId);
          return next;
        });
        if (isOnlyAttempt) {
          setDeletingDayKeys((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        }
        setFadingOutDayKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [userId, fetchSingleServerRecord]
  );

  const deleteBacktestDay = useCallback(
    async (
      dateIso: string,
      rawSymbol: string
    ): Promise<{ ok: boolean; errorText?: string }> => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return { ok: false, errorText: 'Practice day not found.' };
      if (!userId || !isSupabaseConfigured) {
        return { ok: false, errorText: 'Not connected to cloud database.' };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const msg = 'You are offline. Reconnect to delete this day.';
        setLastError(msg);
        setHonestStatus('error');
        return { ok: false, errorText: msg };
      }

      // Dim the row immediately — NEVER remove it before server confirms!
      setDeletingDayKeys((prev) => new Set(prev).add(key));
      setHonestStatus('saving');

      try {
        const fetched = await fetchSingleServerRecord(userId, dateIso, symbol);
        if (fetched.error) {
          const msg = formatSupabaseError(fetched.error);
          setLastError(msg);
          setHonestStatus('error');
          return { ok: false, errorText: msg };
        }

        const deletedAttemptIds = (existing.data?.attempts || []).map(
          (a) => a.id
        );
        const allPaths: string[] = [];
        for (const att of existing.data?.attempts || []) {
          allPaths.push(...collectChartPathsFromAttempt(att));
        }

        // Preserve any brand-new attempts added from another PC not in deletedAttemptIds
        const serverRow = fetched.record;
        const deletedSet = new Set(deletedAttemptIds);
        const remainingFromOtherPc = (serverRow?.data?.attempts || []).filter(
          (a) => !deletedSet.has(a.id)
        );

        if (remainingFromOtherPc.length > 0) {
          const nowIso = new Date().toISOString();
          const { data: savedRow, error: upErr } = await supabase
            .from('backtests')
            .upsert(
              {
                user_id: userId,
                date: dateIso,
                symbol,
                data: { attempts: remainingFromOtherPc },
                updated_at: nowIso,
              },
              { onConflict: 'user_id,date,symbol' }
            )
            .select('id, user_id, date, symbol, data, created_at, updated_at')
            .single();

          if (upErr) {
            const msg = formatSupabaseError(upErr);
            setLastError(msg);
            setHonestStatus('error');
            return { ok: false, errorText: msg };
          }

          const confirmed: BacktestRecord = {
            id: savedRow.id,
            user_id: savedRow.user_id,
            date: savedRow.date,
            symbol: normalizeBacktestSymbol(savedRow.symbol),
            data: {
              attempts: Array.isArray(savedRow.data?.attempts)
                ? (savedRow.data.attempts as BacktestAttempt[])
                : [],
            },
            created_at: savedRow.created_at,
            updated_at: savedRow.updated_at,
          };

          serverUpdatedAtRef.current[key] = confirmed.updated_at || nowIso;
          setBacktestsMap((prev) => {
            const next = { ...prev, [key]: confirmed };
            mapRef.current = next;
            writeLocalMirrorNonDestructive(userId, next);
            return next;
          });
        } else {
          const { error: delErr } = await supabase
            .from('backtests')
            .delete()
            .eq('user_id', userId)
            .eq('date', dateIso)
            .eq('symbol', symbol);

          if (delErr) {
            const msg = formatSupabaseError(delErr);
            setLastError(msg);
            setHonestStatus('error');
            return { ok: false, errorText: msg };
          }

          delete serverUpdatedAtRef.current[key];
          setFadingOutDayKeys((prev) => new Set(prev).add(key));
          await waitForFadeOut();

          setBacktestsMap((prev) => {
            const next = { ...prev };
            delete next[key];
            mapRef.current = next;
            writeLocalMirrorNonDestructive(userId, next);
            return next;
          });
        }

        if (allPaths.length > 0) {
          void removeChartFilesFromStorage(allPaths);
        }

        setLastSavedAt(new Date().toISOString());
        setLastError(null);
        setHonestStatus('saved');
        return { ok: true };
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Network error deleting day.';
        setLastError(msg);
        setHonestStatus('error');
        return { ok: false, errorText: msg };
      } finally {
        setDeletingDayKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        setFadingOutDayKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [userId, fetchSingleServerRecord]
  );

  /**
   * Phase 3 §17: Safe two-phase trade move across dates/attempts.
   * 1) Writes TARGET day first and waits for server confirmation.
   * 2) ONLY if target is confirmed, removes trade from SOURCE day (renumbering both attempts).
   * 3) If target fails, keeps SOURCE completely untouched and returns error for Retry.
   * 4) Chart storage files stay where they are — only the references move!
   */
  const moveBacktestTrade = useCallback(
    async (params: {
      sourceDate: string;
      sourceSymbol: string;
      sourceAttemptId: string;
      targetDate: string;
      targetSymbol: string;
      targetAttemptId: string | null; // null = latest or create Attempt 1; '__NEW__' = create new attempt
      updatedTrade: BacktestTrade;
    }): Promise<MoveBacktestTradeResult> => {
      if (!userId || !isSupabaseConfigured) {
        return { ok: false, error: 'Not connected to cloud database.' };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { ok: false, error: 'You are offline. Reconnect and retry the move.' };
      }

      const srcSym = normalizeBacktestSymbol(params.sourceSymbol);
      const tgtSym = normalizeBacktestSymbol(params.targetSymbol);
      const srcKey = makeBacktestKey(params.sourceDate, srcSym);
      const tgtKey = makeBacktestKey(params.targetDate, tgtSym);

      const srcRec = mapRef.current[srcKey];
      if (!srcRec) {
        return { ok: false, error: 'Original trade day was not found.' };
      }

      const nowIso = new Date().toISOString();

      // Step 1: Build updated TARGET record (fetch latest target from server first)
      const fetchedTarget = await fetchSingleServerRecord(
        userId,
        params.targetDate,
        tgtSym
      );
      if (fetchedTarget.error) {
        return { ok: false, error: formatSupabaseError(fetchedTarget.error) };
      }

      const baseTarget = fetchedTarget.record || mapRef.current[tgtKey];
      const targetAttempts: BacktestAttempt[] = baseTarget?.data?.attempts
        ? baseTarget.data.attempts.map((a) => ({
            ...a,
            trades: [...(a.trades || [])],
          }))
        : [];

      let resolvedTargetAttemptId = params.targetAttemptId || '';
      if (resolvedTargetAttemptId === '__NEW__') {
        const nextNum =
          targetAttempts.reduce((m, a) => Math.max(m, a.number), 0) + 1;
        const fresh: BacktestAttempt = {
          ...createEmptyAttempt(nextNum, getTodayDateISO(), `Attempt ${nextNum}`),
          updatedAt: nowIso,
        };
        targetAttempts.push(fresh);
        resolvedTargetAttemptId = fresh.id;
      } else if (
        !resolvedTargetAttemptId ||
        !targetAttempts.some((a) => a.id === resolvedTargetAttemptId)
      ) {
        if (targetAttempts.length === 0) {
          const first: BacktestAttempt = {
            ...createEmptyAttempt(1, getTodayDateISO(), 'Attempt 1'),
            updatedAt: nowIso,
          };
          targetAttempts.push(first);
          resolvedTargetAttemptId = first.id;
        } else {
          resolvedTargetAttemptId =
            targetAttempts[targetAttempts.length - 1].id;
        }
      }

      let movedTradeNumber = 1;
      const nextTargetAttempts = targetAttempts.map((att) => {
        if (att.id !== resolvedTargetAttemptId) return att;
        // Deduplicate by id in case of retry after partial success
        const existingWithout = (att.trades || []).filter(
          (t) => t.id !== params.updatedTrade.id
        );
        const movedTrade: BacktestTrade = {
          ...params.updatedTrade,
          n: existingWithout.length + 1,
          updatedAt: nowIso,
        };
        movedTradeNumber = movedTrade.n;
        return {
          ...att,
          updatedAt: nowIso,
          trades: [...existingWithout, movedTrade].map((t, idx) => ({
            ...t,
            n: idx + 1,
          })),
        };
      });

      // If source & target are the SAME (date, symbol) row (moving between attempts on same day)
      const isSameRow = srcKey === tgtKey;
      const finalTargetAttempts = isSameRow
        ? nextTargetAttempts.map((att) => {
            if (att.id !== params.sourceAttemptId) return att;
            return {
              ...att,
              updatedAt: nowIso,
              trades: (att.trades || [])
                .filter((t) => t.id !== params.updatedTrade.id)
                .map((t, idx) => ({ ...t, n: idx + 1 })),
            };
          })
        : nextTargetAttempts;

      // Write TARGET to Supabase FIRST and confirm!
      setHonestStatus('saving');
      const { data: savedTgtRow, error: tgtErr } = await supabase
        .from('backtests')
        .upsert(
          {
            user_id: userId,
            date: params.targetDate,
            symbol: tgtSym,
            data: { attempts: finalTargetAttempts },
            updated_at: nowIso,
          },
          { onConflict: 'user_id,date,symbol' }
        )
        .select('id, user_id, date, symbol, data, created_at, updated_at')
        .single();

      if (tgtErr) {
        const msg = formatSupabaseError(tgtErr);
        setLastError(msg);
        setHonestStatus('error');
        return { ok: false, error: msg };
      }

      const confirmedTarget: BacktestRecord = {
        id: savedTgtRow.id,
        user_id: savedTgtRow.user_id,
        date: savedTgtRow.date,
        symbol: normalizeBacktestSymbol(savedTgtRow.symbol),
        data: {
          attempts: Array.isArray(savedTgtRow.data?.attempts)
            ? (savedTgtRow.data.attempts as BacktestAttempt[])
            : [],
        },
        created_at: savedTgtRow.created_at,
        updated_at: savedTgtRow.updated_at,
      };
      serverUpdatedAtRef.current[tgtKey] = confirmedTarget.updated_at || nowIso;

      if (isSameRow) {
        setBacktestsMap((prev) => {
          const next = { ...prev, [tgtKey]: confirmedTarget };
          mapRef.current = next;
          writeLocalMirrorNonDestructive(userId, next);
          return next;
        });
        setLastSavedAt(new Date().toISOString());
        setLastError(null);
        setHonestStatus('saved');
        return {
          ok: true,
          targetAttemptId: resolvedTargetAttemptId,
          movedTradeNumber,
        };
      }

      // Step 2: Target is CONFIRMED on server -> now remove trade from SOURCE and renumber!
      const nextSourceAttempts = (srcRec.data?.attempts || []).map((att) => {
        if (att.id !== params.sourceAttemptId) return att;
        const remaining = (att.trades || [])
          .filter((t) => t.id !== params.updatedTrade.id)
          .map((t, idx) => ({ ...t, n: idx + 1 }));
        return { ...att, updatedAt: nowIso, trades: remaining };
      });

      const nextSourceRecord: BacktestRecord = {
        ...srcRec,
        data: { attempts: nextSourceAttempts },
        updated_at: nowIso,
      };

      setBacktestsMap((prev) => {
        const next = {
          ...prev,
          [tgtKey]: confirmedTarget,
          [srcKey]: nextSourceRecord,
        };
        mapRef.current = next;
        writeLocalMirrorNonDestructive(userId, next);
        return next;
      });

      // Queue & save source cleanup immediately (with tombstone so merge keeps it removed)
      const srcRes = await queueAndSaveNow(srcKey, nextSourceRecord, {
        deletedTradeIds: [params.updatedTrade.id],
      });

      if (!srcRes.ok) {
        // Target IS saved safely; source cleanup stays queued in IndexedDB and will auto-retry!
        return {
          ok: true,
          targetAttemptId: resolvedTargetAttemptId,
          movedTradeNumber,
        };
      }

      return {
        ok: true,
        targetAttemptId: resolvedTargetAttemptId,
        movedTradeNumber,
      };
    },
    [userId, fetchSingleServerRecord, queueAndSaveNow]
  );

  /**
   * Phase 1 §11: Re-links an orphan storage chart file to an existing trade (or chosen slot).
   */
  const relinkOrphanChartToTrade = useCallback(
    async (params: {
      dateIso: string;
      symbol: string;
      attemptId: string;
      tradeId: string;
      slot: TradeChartSlot;
      imagePath: string;
      sizeBytes?: number | null;
    }): Promise<{ ok: boolean; errorText?: string }> => {
      const sym = normalizeBacktestSymbol(params.symbol);
      const key = makeBacktestKey(params.dateIso, sym);
      const existing = mapRef.current[key];
      if (!existing) {
        return { ok: false, errorText: 'Selected day record was not found.' };
      }

      const nowIso = new Date().toISOString();
      const attachment: TradeChartAttachment = {
        slot: params.slot,
        type: 'upload',
        imagePath: params.imagePath,
        sizeBytes: params.sizeBytes || undefined,
        addedAt: nowIso,
      };

      let found = false;
      const nextAttempts = (existing.data?.attempts || []).map((att) => {
        if (att.id !== params.attemptId) return att;
        return {
          ...att,
          updatedAt: nowIso,
          trades: (att.trades || []).map((t) => {
            if (t.id !== params.tradeId) return t;
            found = true;
            const withoutSlot = (t.charts || []).filter(
              (c) => c.slot !== params.slot
            );
            const nextCharts = [...withoutSlot, attachment].sort(
              (a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)
            );
            return { ...t, charts: nextCharts, updatedAt: nowIso };
          }),
        };
      });

      if (!found) {
        return { ok: false, errorText: 'Selected trade was not found.' };
      }

      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: nextAttempts },
        updated_at: nowIso,
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });

      return await queueAndSaveNow(key, nextRecord);
    },
    [queueAndSaveNow]
  );

  /**
   * Phase 2 §12 & §13: Merges incoming BacktestRecords (from local recovery or JSON backup)
   * onto the server by attempt id & trade id (union, no duplicates, NEVER deletes).
   */
  const importMergedBacktestRecords = useCallback(
    async (
      incomingRecords: BacktestRecord[]
    ): Promise<BacktestImportSummary> => {
      const summary: BacktestImportSummary = {
        daysSynced: 0,
        attemptsAdded: 0,
        tradesAdded: 0,
        chartsCount: 0,
        errors: [],
      };

      if (!userId || !isSupabaseConfigured) {
        summary.errors.push('Not signed in or cloud database not configured.');
        return summary;
      }

      setHonestStatus('saving');

      const nextMap: Record<string, BacktestRecord> = { ...mapRef.current };

      for (const rawRec of incomingRecords) {
        if (!rawRec?.date || !Array.isArray(rawRec?.data?.attempts)) continue;
        const sym = normalizeBacktestSymbol(rawRec.symbol);
        const key = makeBacktestKey(rawRec.date, sym);

        try {
          const fetched = await fetchSingleServerRecord(userId, rawRec.date, sym);
          if (fetched.error) {
            const msg = formatSupabaseError(fetched.error);
            summary.errors.push(`${rawRec.date} ${sym}: ${msg}`);
            continue;
          }

          const serverBefore = fetched.record;
          const beforeAttIds = new Set(
            (serverBefore?.data?.attempts || []).map((a) => a.id)
          );
          const beforeTradeIds = new Set<string>();
          for (const a of serverBefore?.data?.attempts || []) {
            for (const t of a.trades || []) beforeTradeIds.add(t.id);
          }

          const merged = mergeBacktestRecords(
            serverBefore,
            { ...rawRec, symbol: sym, user_id: userId },
            { isAdditiveRecovery: true }
          );

          const nowIso = new Date().toISOString();
          const { data: savedRow, error: upErr } = await supabase
            .from('backtests')
            .upsert(
              {
                user_id: userId,
                date: merged.date,
                symbol: sym,
                data: merged.data,
                updated_at: nowIso,
              },
              { onConflict: 'user_id,date,symbol' }
            )
            .select('id, user_id, date, symbol, data, created_at, updated_at')
            .single();

          if (upErr) {
            const msg = formatSupabaseError(upErr);
            summary.errors.push(`${rawRec.date} ${sym}: ${msg}`);
            continue;
          }

          const confirmed: BacktestRecord = {
            id: savedRow.id,
            user_id: savedRow.user_id,
            date: savedRow.date,
            symbol: normalizeBacktestSymbol(savedRow.symbol),
            data: {
              attempts: Array.isArray(savedRow.data?.attempts)
                ? (savedRow.data.attempts as BacktestAttempt[])
                : [],
            },
            created_at: savedRow.created_at,
            updated_at: savedRow.updated_at,
          };

          nextMap[key] = confirmed;
          serverUpdatedAtRef.current[key] = confirmed.updated_at || nowIso;
          summary.daysSynced += 1;

          for (const a of confirmed.data.attempts) {
            if (!beforeAttIds.has(a.id)) summary.attemptsAdded += 1;
            for (const t of a.trades || []) {
              if (!beforeTradeIds.has(t.id)) summary.tradesAdded += 1;
              summary.chartsCount += (t.charts || []).length;
            }
          }
        } catch (err) {
          summary.errors.push(
            `${rawRec.date} ${sym}: ${err instanceof Error ? err.message : 'Import failed'}`
          );
        }
      }

      setBacktestsMap(nextMap);
      mapRef.current = nextMap;
      writeLocalMirrorNonDestructive(userId, nextMap);

      if (summary.errors.length > 0) {
        setLastError(summary.errors[0]);
        setHonestStatus('error');
      } else {
        setLastSavedAt(new Date().toISOString());
        setLastError(null);
        setHonestStatus('saved');
      }

      return summary;
    },
    [userId, fetchSingleServerRecord]
  );

  const retryLoadBacktests = useCallback(
    () => loadFromCloud({ silent: false }),
    [loadFromCloud]
  );

  const syncFromServerSilent = useCallback(
    () => loadFromCloud({ silent: true }),
    [loadFromCloud]
  );

  const clearBacktestsOnLogout = useCallback(() => {
    // SAFETY: Never clear IndexedDB or localStorage on logout/auto-lock!
    setBacktestsMap({});
    mapRef.current = {};
    serverUpdatedAtRef.current = {};
    hasLoadedOnceRef.current = false;
    setHasLoadedBacktestsOnce(false);
    setLoadError(null);
    setLastError(null);
    setLastSavedAt(null);
    updatePendingCountState(0);
    setHonestStatus('saved');
  }, [updatePendingCountState]);

  return {
    backtestsMap,
    isLoadingBacktests,
    hasLoadedBacktestsOnce,
    honestStatus,
    loadError,
    lastSavedAt,
    lastError,
    pendingQueueCount,
    deletingDayKeys,
    deletingAttemptIds,
    deletingTradeIds,
    fadingOutDayKeys,
    fadingOutAttemptIds,
    fadingOutTradeIds,
    retryLoadBacktests,
    syncFromServerSilent,
    flushPendingQueue,
    setHasUnsavedDraftNotes,
    createAttempt,
    updateAttemptMeta,
    markAttemptNoTrade,
    unmarkAttemptNoTrade,
    addBacktestTrade,
    updateBacktestTrade,
    deleteBacktestTrade,
    deleteAttempt,
    deleteBacktestDay,
    moveBacktestTrade,
    relinkOrphanChartToTrade,
    importMergedBacktestRecords,
    clearBacktestsOnLogout,
  };
}
