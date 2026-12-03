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
import { getTodayDateISO } from '../utils/formatters';
import { removeChartFilesFromStorage } from '../utils/chartStorage';
import { SyncStatus } from './useTrades';

const LOCAL_BACKTEST_PREFIX = 'apexflow_backtests_v1_';

function isMissingBacktestsTableError(error: {
  code?: string;
  message?: string;
  details?: string;
} | null): boolean {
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

function readLocalBacktests(userId: string): Record<string, BacktestRecord> {
  if (typeof window === 'undefined' || !userId) return {};
  try {
    const raw = window.localStorage.getItem(`${LOCAL_BACKTEST_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, BacktestRecord>;
    }
  } catch {
    // Ignore malformed local backup
  }
  return {};
}

function writeLocalBacktests(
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

export function useBacktests(
  userId: string | null,
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void
) {
  const [backtestsMap, setBacktestsMap] = useState<
    Record<string, BacktestRecord>
  >({});
  const [isLoadingBacktests, setIsLoadingBacktests] = useState<boolean>(false);
  const [backtestSyncStatus, setBacktestSyncStatus] =
    useState<SyncStatus>('saved');
  const [needsTableSetup, setNeedsTableSetup] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const mapRef = useRef<Record<string, BacktestRecord>>({});
  mapRef.current = backtestsMap;

  const timersRef = useRef<Record<string, number>>({});
  const inflightSavesRef = useRef<number>(0);

  const loadFromCloud = useCallback(async () => {
    if (!userId) {
      setBacktestsMap({});
      setIsLoadingBacktests(false);
      setNeedsTableSetup(false);
      setLoadError(null);
      return;
    }

    setIsLoadingBacktests(true);
    setLoadError(null);

    if (!isSupabaseConfigured) {
      const local = readLocalBacktests(userId);
      setBacktestsMap(local);
      setIsLoadingBacktests(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('backtests')
        .select('id, user_id, date, symbol, data, created_at, updated_at')
        .eq('user_id', userId)
        .order('date', { ascending: false });

      if (error) {
        const msg = [error.code, error.message, error.details]
          .filter(Boolean)
          .join(' — ');
        setLastError(msg || 'Failed to load backtests');
        if (isMissingBacktestsTableError(error)) {
          setNeedsTableSetup(true);
          const local = readLocalBacktests(userId);
          setBacktestsMap(local);
          setBacktestSyncStatus('saved');
          setIsLoadingBacktests(false);
          return;
        }
        throw error;
      }

      setNeedsTableSetup(false);
      const nextMap: Record<string, BacktestRecord> = {};
      for (const row of data || []) {
        const sym = normalizeBacktestSymbol(row.symbol);
        const key = makeBacktestKey(row.date, sym);
        const attempts = Array.isArray(row.data?.attempts)
          ? (row.data.attempts as BacktestAttempt[])
          : [];
        nextMap[key] = {
          id: row.id,
          user_id: row.user_id,
          date: row.date,
          symbol: sym,
          data: { attempts },
          created_at: row.created_at,
          updated_at: row.updated_at,
        };
      }

      setBacktestsMap(nextMap);
      writeLocalBacktests(userId, nextMap);
      setBacktestSyncStatus('saved');
    } catch (err) {
      const local = readLocalBacktests(userId);
      setBacktestsMap(local);
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Could not load practice sessions right now.'
      );
      setBacktestSyncStatus(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'offline'
          : 'saved'
      );
    } finally {
      setIsLoadingBacktests(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadFromCloud();
  }, [loadFromCloud]);

  useEffect(() => {
    return () => {
      Object.values(timersRef.current).forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const persistRecordDebounced = useCallback(
    (key: string, record: BacktestRecord) => {
      if (!userId) return;

      // Always mirror to user-scoped localStorage immediately so refreshes preserve state
      const snapshot = { ...mapRef.current, [key]: record };
      writeLocalBacktests(userId, snapshot);

      if (!isSupabaseConfigured || needsTableSetup) {
        setBacktestSyncStatus('saved');
        return;
      }

      if (timersRef.current[key]) {
        window.clearTimeout(timersRef.current[key]);
      }

      setBacktestSyncStatus('saving');

      timersRef.current[key] = window.setTimeout(async () => {
        delete timersRef.current[key];
        inflightSavesRef.current += 1;
        try {
          const { error } = await supabase.from('backtests').upsert(
            {
              user_id: userId,
              date: record.date,
              symbol: record.symbol,
              data: record.data,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id,date,symbol' }
          );

          if (error) {
            const msg = [error.code, error.message, error.details]
              .filter(Boolean)
              .join(' — ');
            setLastError(msg || 'Failed to save backtest');
            if (isMissingBacktestsTableError(error)) {
              setNeedsTableSetup(true);
            } else {
              setBacktestSyncStatus(
                typeof navigator !== 'undefined' && navigator.onLine === false
                  ? 'offline'
                  : 'saved'
              );
              onNotify?.('Could not sync practice data to cloud.', 'warning');
              return;
            }
          } else {
            setLastSavedAt(new Date().toISOString());
            setLastError(null);
          }
        } catch (err) {
          setLastError(
            err instanceof Error ? err.message : 'Network error saving backtest'
          );
          setBacktestSyncStatus('offline');
          return;
        } finally {
          inflightSavesRef.current = Math.max(0, inflightSavesRef.current - 1);
          if (inflightSavesRef.current === 0) {
            setBacktestSyncStatus('saved');
          }
        }
      }, 600);
    },
    [userId, needsTableSetup, onNotify]
  );

  const deleteRecordFromCloud = useCallback(
    async (dateIso: string, symbol: string) => {
      if (!userId || !isSupabaseConfigured || needsTableSetup) return;
      try {
        await supabase
          .from('backtests')
          .delete()
          .eq('user_id', userId)
          .eq('date', dateIso)
          .eq('symbol', normalizeBacktestSymbol(symbol));
      } catch {
        // Non-blocking
      }
    },
    [userId, needsTableSetup]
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

      const newAttempt = createEmptyAttempt(
        nextNum,
        getTodayDateISO(),
        opts?.label,
        opts?.learnedSince || ''
      );

      const nextRecord: BacktestRecord = {
        ...(existing || {
          date: dateIso,
          symbol,
          user_id: userId || undefined,
          created_at: new Date().toISOString(),
        }),
        data: {
          attempts: [...existingAttempts, newAttempt],
        },
        updated_at: new Date().toISOString(),
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      persistRecordDebounced(key, nextRecord);
      return newAttempt;
    },
    [userId, persistRecordDebounced]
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

      const nextAttempts = (existing.data?.attempts || []).map((att) =>
        att.id === attemptId ? { ...att, ...patch } : att
      );
      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: nextAttempts },
        updated_at: new Date().toISOString(),
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      persistRecordDebounced(key, nextRecord);
    },
    [persistRecordDebounced]
  );

  const addBacktestTrade = useCallback(
    (
      dateIso: string,
      rawSymbol: string,
      attemptId: string | null,
      tradeInput: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string }
    ): { attemptId: string; trade: BacktestTrade } => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      let attempts = existing?.data?.attempts
        ? [...existing.data.attempts]
        : [];

      let targetAttemptId = attemptId || '';
      if (!targetAttemptId || !attempts.some((a) => a.id === targetAttemptId)) {
        if (attempts.length === 0) {
          const first = createEmptyAttempt(1, getTodayDateISO(), 'Attempt 1');
          attempts = [first];
          targetAttemptId = first.id;
        } else {
          targetAttemptId = attempts[attempts.length - 1].id;
        }
      }

      let createdTrade: BacktestTrade | null = null;
      const nextAttempts = attempts.map((att) => {
        if (att.id !== targetAttemptId) return att;
        const nextN = (att.trades?.length || 0) + 1;
        const newTrade: BacktestTrade = {
          ...tradeInput,
          id:
            tradeInput.id ||
            `bt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          n: nextN,
          createdAt: new Date().toISOString(),
        };
        createdTrade = newTrade;
        return {
          ...att,
          trades: [...(att.trades || []), newTrade],
        };
      });

      const nextRecord: BacktestRecord = {
        ...(existing || {
          date: dateIso,
          symbol,
          user_id: userId || undefined,
          created_at: new Date().toISOString(),
        }),
        data: { attempts: nextAttempts },
        updated_at: new Date().toISOString(),
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      persistRecordDebounced(key, nextRecord);

      return {
        attemptId: targetAttemptId,
        trade: createdTrade!,
      };
    },
    [userId, persistRecordDebounced]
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

      const nextAttempts = (existing.data?.attempts || []).map((att) => {
        if (att.id !== attemptId) return att;
        return {
          ...att,
          trades: (att.trades || []).map((t) =>
            t.id === tradeId ? { ...t, ...patch } : t
          ),
        };
      });

      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: nextAttempts },
        updated_at: new Date().toISOString(),
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      persistRecordDebounced(key, nextRecord);
    },
    [persistRecordDebounced]
  );

  const deleteBacktestTrade = useCallback(
    (
      dateIso: string,
      rawSymbol: string,
      attemptId: string,
      tradeId: string
    ) => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return;

      const removedPaths: string[] = [];
      const nextAttempts = (existing.data?.attempts || []).map((att) => {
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
        return { ...att, trades: remaining };
      });

      if (removedPaths.length > 0) {
        void removeChartFilesFromStorage(removedPaths);
      }

      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: nextAttempts },
        updated_at: new Date().toISOString(),
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      persistRecordDebounced(key, nextRecord);
    },
    [persistRecordDebounced]
  );

  const deleteAttempt = useCallback(
    (dateIso: string, rawSymbol: string, attemptId: string) => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return;

      const targetAttempt = (existing.data?.attempts || []).find(
        (a) => a.id === attemptId
      );
      if (targetAttempt) {
        const paths = collectChartPathsFromAttempt(targetAttempt);
        if (paths.length > 0) {
          void removeChartFilesFromStorage(paths);
        }
      }

      const remaining = (existing.data?.attempts || []).filter(
        (a) => a.id !== attemptId
      );

      if (remaining.length === 0) {
        if (timersRef.current[key]) {
          window.clearTimeout(timersRef.current[key]);
          delete timersRef.current[key];
        }
        setBacktestsMap((prev) => {
          const next = { ...prev };
          delete next[key];
          mapRef.current = next;
          if (userId) writeLocalBacktests(userId, next);
          return next;
        });
        void deleteRecordFromCloud(dateIso, symbol);
        return;
      }

      const nextRecord: BacktestRecord = {
        ...existing,
        data: { attempts: remaining },
        updated_at: new Date().toISOString(),
      };

      setBacktestsMap((prev) => {
        const next = { ...prev, [key]: nextRecord };
        mapRef.current = next;
        return next;
      });
      persistRecordDebounced(key, nextRecord);
    },
    [userId, persistRecordDebounced, deleteRecordFromCloud]
  );

  const deleteBacktestDay = useCallback(
    (dateIso: string, rawSymbol: string) => {
      const symbol = normalizeBacktestSymbol(rawSymbol);
      const key = makeBacktestKey(dateIso, symbol);
      const existing = mapRef.current[key];
      if (!existing) return;

      const allPaths: string[] = [];
      for (const att of existing.data?.attempts || []) {
        allPaths.push(...collectChartPathsFromAttempt(att));
      }
      if (allPaths.length > 0) {
        void removeChartFilesFromStorage(allPaths);
      }

      if (timersRef.current[key]) {
        window.clearTimeout(timersRef.current[key]);
        delete timersRef.current[key];
      }

      setBacktestsMap((prev) => {
        const next = { ...prev };
        delete next[key];
        mapRef.current = next;
        if (userId) writeLocalBacktests(userId, next);
        return next;
      });
      void deleteRecordFromCloud(dateIso, symbol);
    },
    [userId, deleteRecordFromCloud]
  );

  const clearBacktestsOnLogout = useCallback(() => {
    Object.values(timersRef.current).forEach((id) => window.clearTimeout(id));
    timersRef.current = {};
    // SAFETY: Never clear localStorage backtest data on logout/auto-lock so unsynced data is never lost
    setBacktestsMap({});
    mapRef.current = {};
    setNeedsTableSetup(false);
    setLoadError(null);
    setBacktestSyncStatus('saved');
  }, []);

  return {
    backtestsMap,
    isLoadingBacktests,
    backtestSyncStatus,
    needsTableSetup,
    loadError,
    lastSavedAt,
    lastError,
    retryLoadBacktests: loadFromCloud,
    createAttempt,
    updateAttemptMeta,
    addBacktestTrade,
    updateBacktestTrade,
    deleteBacktestTrade,
    deleteAttempt,
    deleteBacktestDay,
    clearBacktestsOnLogout,
  };
}
