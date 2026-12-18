import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { DayRecord, SessionChecklistState, DailyAuditState } from '../types/day';
import {
  AccountSettings,
  AccountSnapshot,
  DEFAULT_ACCOUNT_SETTINGS,
  TradingMode,
  WeeklyReflectionEntry,
} from '../types/settings';
import { TradeEntry } from '../types/trade';
import { computeDashboardAnalytics } from '../utils/calculations';
import {
  getAccountForDay,
  getActiveAccountProfile,
  makeSnapshotFromProfile,
} from '../utils/accountProfiles';
import { removeChartFilesFromStorage } from '../utils/chartStorage';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { mergeAccountSettingsForWrite } from '../utils/backtestMerge';
import { mergeDayRecords } from '../utils/dayMerge';
import {
  getActiveMode,
  getDayMode,
  selectDaysForView,
} from '../utils/tradingMode';

export type SyncStatus = 'saved' | 'saving' | 'offline';

const DAYS_STORAGE_KEY = 'apexflow_days_v1';
const SETTINGS_STORAGE_KEY = 'apexflow_account_settings_v1';
const CALC_STORAGE_KEY = 'apexflow_calculator_settings_v1';
const DEMO_CLEANUP_FLAG_KEY = 'apexflow_demo_cleaned_v2';
const MIGRATION_PROMPTED_KEY = 'apexflow_cloud_migration_prompted_v1';

// Known seeded demo notes and lessons from the previous demo seed generator
const KNOWN_DEMO_NOTES = new Set([
  'Clean London sweep of Asian low with 5m displacement candle close.',
  'Followed plan, stopped out cleanly at invalidation level.',
  'Chased breakout candle before retest.',
  'Entered outside NY/London window trying to make back trade #1 loss.',
  'A+ NY 9:30 AM liquidity sweep and 2.5R target hit.',
  'Clean London continuation after fair value gap fill.',
  'Closed slightly early ahead of 10 AM data release, still +1.5R.',
  'Waited 25 minutes into NY session for liquidity grab, +2.2R.',
  'Reduced risk on second trade, respected stop loss.',
  'Textbook London 2:15 AM EST expansion to previous day high.',
  'NY pullback continuation, trailed stop cleanly.',
  'London session liquidity sweep at key 4H demand zone (+2.1R).',
  'NY 9:00 AM EST opening drive continuation, partial at 1.6R.',
]);

const KNOWN_DEMO_LESSONS = new Set([
  'Keep honoring hard stops without hesitation during NY open.',
  'Never increase risk above 1.0% ($250) after a losing trade.',
  'One high-quality setup is enough to lock in the day.',
  'Pre-marking high-impact news times kept execution stress-free.',
  'Choppy pre-CPI price action — stayed flat and protected capital.',
  'Scaling down risk on trade #2 after a big win works great.',
  'Full checklist completion before 8 AM EST keeps focus sharp.',
  'Continue stopping at 2 winning trades when daily target is met.',
]);

function isSeededDemoTrade(trade: TradeEntry): boolean {
  const isSeededId = /^\d{4}-\d{2}-\d{2}-t[12]$/.test(trade.id);
  const isSeededNote = KNOWN_DEMO_NOTES.has((trade.notes || '').trim());
  return isSeededId || isSeededNote;
}

function cleanSeededDemoDays(
  rawMap: Record<string, DayRecord>
): Record<string, DayRecord> {
  const cleaned: Record<string, DayRecord> = {};

  for (const [dateIso, day] of Object.entries(rawMap || {})) {
    if (!day) continue;
    const userTrades = (day.trades || []).filter((t) => !isSeededDemoTrade(t));
    const hadSeededTrades =
      (day.trades || []).length > 0 && userTrades.length < day.trades.length;
    const hasSeededLesson = KNOWN_DEMO_LESSONS.has(
      (day.audit?.keyLesson || '').trim()
    );

    if ((hadSeededTrades || hasSeededLesson) && userTrades.length === 0) {
      continue;
    }

    cleaned[dateIso] = {
      ...day,
      trades: userTrades.map((t, idx) => ({ ...t, tradeNumber: idx + 1 })),
      audit: {
        ...day.audit,
        keyLesson: hasSeededLesson ? '' : day.audit?.keyLesson || '',
      },
    };
  }

  return cleaned;
}

function hasMeaningfulDayContent(day: DayRecord): boolean {
  if (!day) return false;
  if ((day.trades || []).length > 0) return true;
  if (
    day.checklist?.checkedEconomicCalendar ||
    day.checklist?.confirmedAllowedWindows ||
    day.checklist?.mentalStateCalm
  ) {
    return true;
  }
  if (
    day.audit?.stuckToMaxTrades !== null ||
    day.audit?.respectedRiskCap !== null ||
    day.audit?.executedInAllowedWindows !== null ||
    (day.audit?.emotions || []).length > 0 ||
    Boolean(day.audit?.customEmotion?.trim()) ||
    Boolean(day.audit?.keyLesson?.trim())
  ) {
    return true;
  }
  return false;
}

export function createEmptyDay(dateIso: string): DayRecord {
  return {
    date: dateIso,
    checklist: {
      checkedEconomicCalendar: false,
      confirmedAllowedWindows: false,
      mentalStateCalm: false,
    },
    trades: [],
    audit: {
      stuckToMaxTrades: null,
      respectedRiskCap: null,
      executedInAllowedWindows: null,
      emotions: [],
      customEmotion: '',
      keyLesson: '',
    },
    updatedAt: new Date().toISOString(),
  };
}

export function clearLegacyBrowserData(): void {
  try {
    window.localStorage.removeItem(DAYS_STORAGE_KEY);
    window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
    window.localStorage.removeItem(CALC_STORAGE_KEY);
    window.localStorage.removeItem(DEMO_CLEANUP_FLAG_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function useTrades(
  userId: string | null,
  onNotify?: (
    title: string,
    type?: 'success' | 'warning' | 'error' | 'info'
  ) => void
) {
  const [daysMap, setDaysMap] = useState<Record<string, DayRecord>>({});
  const [settings, setSettings] = useState<AccountSettings>(
    DEFAULT_ACCOUNT_SETTINGS
  );
  const [hasLoadedSettings, setHasLoadedSettings] = useState<boolean>(false);
  const [isLoadingCloud, setIsLoadingCloud] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('saved');

  // One-time browser -> Supabase migration state
  const [migrationPromptOpen, setMigrationPromptOpen] = useState<boolean>(false);
  const [isMigrating, setIsMigrating] = useState<boolean>(false);
  const migrationCandidateRef = useRef<{
    days: Record<string, DayRecord>;
    settings: AccountSettings | null;
  } | null>(null);

  // Refs for debounced saving & retry queue
  const daysMapRef = useRef<Record<string, DayRecord>>(daysMap);
  daysMapRef.current = daysMap;

  const settingsRef = useRef<AccountSettings>(settings);
  settingsRef.current = settings;

  const dirtyDaysRef = useRef<Set<string>>(new Set());
  const dirtySettingsRef = useRef<boolean>(false);
  const dirtySettingsPatchRef = useRef<Partial<AccountSettings>>({});
  const debounceTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const lastErrorToastAtRef = useRef<number>(0);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  // Flush dirty records to Supabase
  const flushToSupabase = useCallback(async () => {
    if (!userId || !isSupabaseConfigured) return;

    const datesToSave = Array.from(dirtyDaysRef.current);
    const shouldSaveSettings = dirtySettingsRef.current;

    if (datesToSave.length === 0 && !shouldSaveSettings) {
      setSyncStatus('saved');
      return;
    }

    setSyncStatus('saving');

    // Optimistically clear dirty markers before awaiting; re-add on failure
    dirtyDaysRef.current.clear();
    dirtySettingsRef.current = false;

    let hadError = false;

    if (shouldSaveSettings) {
      const pendingPatch = dirtySettingsPatchRef.current;
      dirtySettingsPatchRef.current = {};

      // Merge-before-write on public.settings so a stale PC updating backtestSettings
      // NEVER overwrites weeklyReviews or account rules saved on another PC.
      let mergedToSave: AccountSettings = settingsRef.current;
      try {
        const { data: latestRow, error: fetchErr } = await supabase
          .from('settings')
          .select('data')
          .eq('user_id', userId)
          .maybeSingle();

        if (!fetchErr && latestRow?.data) {
          mergedToSave = mergeAccountSettingsForWrite(
            latestRow.data as Partial<AccountSettings>,
            pendingPatch
          );
          settingsRef.current = mergedToSave;
          setSettings(mergedToSave);
        }
      } catch {
        // Fall back to local merged state if fetch fails; upsert below will verify
      }

      const { error } = await supabase.from('settings').upsert(
        {
          user_id: userId,
          data: mergedToSave,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
      if (error) {
        dirtySettingsRef.current = true;
        dirtySettingsPatchRef.current = {
          ...pendingPatch,
          ...dirtySettingsPatchRef.current,
          weeklyReviews: {
            ...(pendingPatch.weeklyReviews || {}),
            ...(dirtySettingsPatchRef.current.weeklyReviews || {}),
          },
          backtestSettings:
            pendingPatch.backtestSettings ||
            dirtySettingsPatchRef.current.backtestSettings
              ? {
                  ...DEFAULT_ACCOUNT_SETTINGS.backtestSettings!,
                  ...(pendingPatch.backtestSettings || {}),
                  ...(dirtySettingsPatchRef.current.backtestSettings || {}),
                }
              : undefined,
          tradingMode:
            pendingPatch.tradingMode ||
            dirtySettingsPatchRef.current.tradingMode
              ? {
                  active:
                    dirtySettingsPatchRef.current.tradingMode?.active ??
                    pendingPatch.tradingMode?.active ??
                    'live',
                  analyticsView:
                    dirtySettingsPatchRef.current.tradingMode?.analyticsView ??
                    pendingPatch.tradingMode?.analyticsView ??
                    'active',
                }
              : undefined,
        };
        hadError = true;
      }
    }

    if (datesToSave.length > 0) {
      const currentDays = daysMapRef.current;
      const validDates = datesToSave.filter((dateIso) =>
        Boolean(currentDays[dateIso])
      );

      if (validDates.length > 0) {
        try {
          // Merge-before-write on public.days so two devices editing the same day
          // never silently overwrite each other's trades, checklist, or audit.
          const { data: serverRows, error: fetchDaysErr } = await supabase
            .from('days')
            .select('date, data')
            .eq('user_id', userId)
            .in('date', validDates);

          if (fetchDaysErr) {
            validDates.forEach((d) => dirtyDaysRef.current.add(d));
            hadError = true;
          } else {
            const serverDayMap: Record<string, DayRecord> = {};
            for (const row of serverRows || []) {
              if (row?.date && row?.data) {
                serverDayMap[row.date as string] = row.data as DayRecord;
              }
            }

            const nowIso = new Date().toISOString();
            const mergedByDate: Record<string, DayRecord> = {};
            const rows: Array<{
              user_id: string;
              date: string;
              data: DayRecord;
              updated_at: string;
            }> = [];

            for (const dateIso of validDates) {
              // Re-read latest local record in case edits arrived while fetching
              const localRecord =
                daysMapRef.current[dateIso] || currentDays[dateIso];
              if (!localRecord) continue;
              const serverRecord = serverDayMap[dateIso];
              const merged = mergeDayRecords(localRecord, serverRecord);
              mergedByDate[dateIso] = merged;
              rows.push({
                user_id: userId,
                date: dateIso,
                data: merged,
                updated_at: nowIso,
              });
            }

            if (rows.length > 0) {
              const { error } = await supabase
                .from('days')
                .upsert(rows, { onConflict: 'user_id,date' });

              if (error) {
                validDates.forEach((d) => dirtyDaysRef.current.add(d));
                hadError = true;
              } else {
                setDaysMap((prev) => {
                  let changed = false;
                  const nextMap = { ...prev };
                  for (const [dateIso, merged] of Object.entries(
                    mergedByDate
                  )) {
                    // Don't clobber local state if new edits arrived while saving
                    if (!dirtyDaysRef.current.has(dateIso)) {
                      nextMap[dateIso] = merged;
                      changed = true;
                    }
                  }
                  if (!changed) return prev;
                  daysMapRef.current = nextMap;
                  return nextMap;
                });
              }
            }
          }
        } catch {
          validDates.forEach((d) => dirtyDaysRef.current.add(d));
          hadError = true;
        }
      }
    }

    if (hadError) {
      setSyncStatus('offline');
      const now = Date.now();
      if (now - lastErrorToastAtRef.current > 10000) {
        lastErrorToastAtRef.current = now;
        onNotifyRef.current?.(
          'Could not save to cloud. Retrying automatically...',
          'warning'
        );
      }
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        void flushToSupabase();
      }, 5000);
    } else if (
      dirtyDaysRef.current.size === 0 &&
      !dirtySettingsRef.current
    ) {
      setSyncStatus('saved');
    } else {
      // New edits arrived while saving
      void flushToSupabase();
    }
  }, [userId]);

  const scheduleSave = useCallback(() => {
    if (!userId || !isSupabaseConfigured) return;
    setSyncStatus('saving');
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      void flushToSupabase();
    }, 600);
  }, [userId, flushToSupabase]);

  // Listen for browser coming back online to immediately retry pending saves
  useEffect(() => {
    const handleOnline = () => {
      if (
        userId &&
        (dirtyDaysRef.current.size > 0 || dirtySettingsRef.current)
      ) {
        void flushToSupabase();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [userId, flushToSupabase]);

  // Initial load when user signs in; reset when user signs out
  useEffect(() => {
    if (!userId || !isSupabaseConfigured) {
      setDaysMap({});
      setSettings(DEFAULT_ACCOUNT_SETTINGS);
      setHasLoadedSettings(false);
      setIsLoadingCloud(false);
      setSyncStatus('saved');
      setMigrationPromptOpen(false);
      migrationCandidateRef.current = null;
      dirtyDaysRef.current.clear();
      dirtySettingsRef.current = false;
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      return;
    }

    let isCancelled = false;
    setIsLoadingCloud(true);

    const loadFromSupabase = async () => {
      try {
        const [settingsRes, daysRes] = await Promise.all([
          supabase
            .from('settings')
            .select('data')
            .eq('user_id', userId)
            .maybeSingle(),
          supabase.from('days').select('date, data').eq('user_id', userId),
        ]);

        if (isCancelled) return;

        if (settingsRes.error || daysRes.error) {
          setSyncStatus('offline');
          onNotifyRef.current?.(
            'Error loading cloud data. Retrying...',
            'warning'
          );
          setIsLoadingCloud(false);
          return;
        }

        const rawLoadedSettings = settingsRes.data?.data as
          | Partial<AccountSettings>
          | undefined;
        const loadedSettings: AccountSettings = {
          ...DEFAULT_ACCOUNT_SETTINGS,
          ...(rawLoadedSettings || {}),
          ui: {
            liveTheme: Boolean(rawLoadedSettings?.ui?.liveTheme),
            liveStyle:
              rawLoadedSettings?.ui?.liveStyle === 'calm' ? 'calm' : 'aurora',
            liveStrength:
              rawLoadedSettings?.ui?.liveStrength === 'soft' ||
              rawLoadedSettings?.ui?.liveStrength === 'rich'
                ? rawLoadedSettings.ui.liveStrength
                : 'medium',
          },
        };

        const loadedDays: Record<string, DayRecord> = {};
        const cleanedDatesToPersist: string[] = [];

        for (const row of daysRes.data || []) {
          if (row.date && row.data) {
            const rawDay = row.data as DayRecord;
            const dayLimit =
              typeof rawDay.maxTradesSnapshot === 'number' &&
              rawDay.maxTradesSnapshot >= 1 &&
              (rawDay.trades?.length ?? 0) > 0
                ? rawDay.maxTradesSnapshot
                : loadedSettings.maxTradesPerDay;

            // §1 One-time cleanup: strip any manually stored "Over Trading" tag from trades that are within the limit.
            // Do not touch trades above the limit (they get it automatically).
            let modified = false;
            const cleanedTrades = (rawDay.trades || []).map((t, idx) => {
              const isWithinLimit = idx + 1 <= dayLimit;
              if (
                isWithinLimit &&
                Array.isArray(t.mistakes) &&
                t.mistakes.includes('Over Trading')
              ) {
                modified = true;
                const withoutOverTrading = t.mistakes.filter(
                  (m) => m !== 'Over Trading'
                );
                return {
                  ...t,
                  mistakes:
                    withoutOverTrading.length > 0
                      ? withoutOverTrading
                      : (['None'] as TradeEntry['mistakes']),
                };
              }
              return t;
            });

            if (modified) {
              loadedDays[row.date] = {
                ...rawDay,
                trades: cleanedTrades,
                updatedAt: new Date().toISOString(),
              };
              cleanedDatesToPersist.push(row.date);
            } else {
              loadedDays[row.date] = rawDay;
            }
          }
        }

        daysMapRef.current = loadedDays;
        settingsRef.current = loadedSettings;
        setSettings(loadedSettings);
        setHasLoadedSettings(true);
        setDaysMap(loadedDays);
        setSyncStatus('saved');

        if (cleanedDatesToPersist.length > 0) {
          cleanedDatesToPersist.forEach((d) => dirtyDaysRef.current.add(d));
          void flushToSupabase();
        }

        // Check for one-time migration from localStorage if cloud tables are empty
        const cloudIsEmpty =
          Object.keys(loadedDays).length === 0 && !settingsRes.data;
        const alreadyPrompted =
          window.localStorage.getItem(MIGRATION_PROMPTED_KEY) === 'true';

        if (cloudIsEmpty && !alreadyPrompted) {
          try {
            const rawLocalDays = window.localStorage.getItem(DAYS_STORAGE_KEY);
            const rawLocalSettings =
              window.localStorage.getItem(SETTINGS_STORAGE_KEY);

            const parsedDays: Record<string, DayRecord> = {};
            if (rawLocalDays) {
              const cleaned = cleanSeededDemoDays(
                JSON.parse(rawLocalDays) as Record<string, DayRecord>
              );
              for (const [dateIso, dayRecord] of Object.entries(cleaned)) {
                if (hasMeaningfulDayContent(dayRecord)) {
                  parsedDays[dateIso] = dayRecord;
                }
              }
            }

            let parsedSettings: AccountSettings | null = null;
            if (rawLocalSettings) {
              parsedSettings = {
                ...DEFAULT_ACCOUNT_SETTINGS,
                ...(JSON.parse(rawLocalSettings) as Partial<AccountSettings>),
              };
            }

            if (Object.keys(parsedDays).length > 0) {
              migrationCandidateRef.current = {
                days: parsedDays,
                settings: parsedSettings,
              };
              setMigrationPromptOpen(true);
            } else {
              // No real trades in localStorage; clean up any stale localStorage keys silently
              clearLegacyBrowserData();
            }
          } catch {
            // Ignore malformed localStorage
          }
        }
      } finally {
        if (!isCancelled) {
          setIsLoadingCloud(false);
        }
      }
    };

    void loadFromSupabase();

    return () => {
      isCancelled = true;
    };
  }, [userId]);

  const confirmMigrationToCloud = useCallback(async () => {
    if (!userId || !migrationCandidateRef.current) {
      setMigrationPromptOpen(false);
      return;
    }

    setIsMigrating(true);
    setSyncStatus('saving');
    try {
      const { days: localDays, settings: localSettings } =
        migrationCandidateRef.current;

      const mergedSettings = localSettings || settingsRef.current;
      const dayRows = Object.entries(localDays).map(([dateIso, record]) => ({
        user_id: userId,
        date: dateIso,
        data: record,
        updated_at: new Date().toISOString(),
      }));

      const [settingsUpsert, daysUpsert] = await Promise.all([
        supabase.from('settings').upsert(
          {
            user_id: userId,
            data: mergedSettings,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' }
        ),
        dayRows.length > 0
          ? supabase
              .from('days')
              .upsert(dayRows, { onConflict: 'user_id,date' })
          : Promise.resolve({ error: null }),
      ]);

      if (settingsUpsert.error || daysUpsert.error) {
        setSyncStatus('offline');
        onNotifyRef.current?.(
          'Could not move trades right now. Please try again.',
          'error'
        );
        return;
      }

      setSettings(mergedSettings);
      setDaysMap(localDays);
      window.localStorage.setItem(MIGRATION_PROMPTED_KEY, 'true');
      clearLegacyBrowserData();
      migrationCandidateRef.current = null;
      setMigrationPromptOpen(false);
      setSyncStatus('saved');
      onNotifyRef.current?.(
        'Browser trades moved to your private account!',
        'success'
      );
    } finally {
      setIsMigrating(false);
    }
  }, [userId]);

  const skipMigrationToCloud = useCallback(() => {
    try {
      window.localStorage.setItem(MIGRATION_PROMPTED_KEY, 'true');
      clearLegacyBrowserData();
    } catch {
      // Ignore storage errors
    }
    migrationCandidateRef.current = null;
    setMigrationPromptOpen(false);
  }, []);

  const clearStateOnLogout = useCallback(() => {
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    dirtyDaysRef.current.clear();
    dirtySettingsRef.current = false;
    migrationCandidateRef.current = null;
    setMigrationPromptOpen(false);
    setHasLoadedSettings(false);
    setDaysMap({});
    setSettings(DEFAULT_ACCOUNT_SETTINGS);
    setSyncStatus('saved');
    clearLegacyBrowserData();
  }, []);

  const getDayRecord = useCallback(
    (dateIso: string): DayRecord => {
      return daysMap[dateIso] || createEmptyDay(dateIso);
    },
    [daysMap]
  );

  const updateChecklist = useCallback(
    (dateIso: string, patch: Partial<SessionChecklistState>) => {
      const nowIso = new Date().toISOString();
      setDaysMap((prev) => {
        const current = prev[dateIso] || createEmptyDay(dateIso);
        const shouldSetMode =
          !current.mode &&
          current.trades.length === 0 &&
          !hasMeaningfulDayContent(current);
        const nextRecord: DayRecord = {
          ...current,
          ...(shouldSetMode ? { mode: getActiveMode(settingsRef.current) } : {}),
          checklist: { ...current.checklist, ...patch },
          checklistUpdatedAt: nowIso,
          updatedAt: nowIso,
        };
        const nextMap = { ...prev, [dateIso]: nextRecord };
        daysMapRef.current = nextMap;
        return nextMap;
      });
      dirtyDaysRef.current.add(dateIso);
      scheduleSave();
    },
    [scheduleSave]
  );

  const addTrade = useCallback(
    (
      dateIso: string,
      customPayload?: Partial<TradeEntry>
    ): { ok: boolean; reason?: string } => {
      const current = daysMapRef.current[dateIso] || createEmptyDay(dateIso);
      const dayAcc = getAccountForDay(current, settings);

      const defaultRiskDollar = dayAcc.capDollars;
      const riskAmt =
        customPayload?.riskAmount !== undefined
          ? Number(customPayload.riskAmount)
          : defaultRiskDollar;
      const riskPct =
        dayAcc.size > 0
          ? Math.round(((riskAmt / dayAcc.size) * 100) * 100) / 100
          : dayAcc.riskPct;

      const sanitizedMistakes = (customPayload?.mistakes || ['None']).filter(
        (m) => m !== 'Over Trading'
      );

      const nowIso = new Date().toISOString();
      const newTrade: TradeEntry = {
        id:
          customPayload?.id ||
          `${dateIso}-t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tradeNumber: current.trades.length + 1,
        session: customPayload?.session || 'NY',
        asset: customPayload?.asset || 'XAUUSD',
        riskPercent: riskPct,
        riskAmount: riskAmt,
        setupQuality: customPayload?.setupQuality ?? 4,
        disciplineScore: customPayload?.disciplineScore ?? 5,
        outcome: customPayload?.outcome ?? 0,
        mistakes:
          sanitizedMistakes.length > 0 ? sanitizedMistakes : ['None'],
        notes: customPayload?.notes || '',
        charts: customPayload?.charts || [],
        reviewNote: customPayload?.reviewNote || '',
        ...(customPayload?.entryTime
          ? { entryTime: customPayload.entryTime }
          : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      setDaysMap((prev) => {
        const existing = prev[dateIso] || createEmptyDay(dateIso);
        const nextTradeWithNum: TradeEntry = {
          ...newTrade,
          tradeNumber: existing.trades.length + 1,
        };
        const isFirstTrade = existing.trades.length === 0;
        // Lock mode on first trade (existing traded days keep their own mode forever)
        const lockedMode: TradingMode | undefined = isFirstTrade
          ? existing.mode || getActiveMode(settings)
          : existing.mode;
        const profileMode: TradingMode = isFirstTrade
          ? lockedMode || getActiveMode(settings)
          : getDayMode(existing);
        const snapshot =
          isFirstTrade || existing.maxTradesSnapshot === undefined
            ? settings.maxTradesPerDay
            : existing.maxTradesSnapshot;
        const accountSnapshot: AccountSnapshot =
          existing.accountSnapshot && existing.accountSnapshot.size > 0
            ? existing.accountSnapshot
            : isFirstTrade
              ? makeSnapshotFromProfile(
                  getActiveAccountProfile(settings, profileMode)
                )
              : {
                  label: dayAcc.label,
                  size: dayAcc.size,
                  riskPct: dayAcc.riskPct,
                };
        const currentChecksCount = [
          existing.checklist?.checkedEconomicCalendar,
          existing.checklist?.confirmedAllowedWindows,
          existing.checklist?.mentalStateCalm,
        ].filter(Boolean).length;
        const checklistSnapshot =
          isFirstTrade ||
          existing.checklistSnapshotAtFirstTrade === undefined
            ? currentChecksCount
            : existing.checklistSnapshotAtFirstTrade;

        const nextMap = {
          ...prev,
          [dateIso]: {
            ...existing,
            ...(lockedMode ? { mode: lockedMode } : {}),
            maxTradesSnapshot: snapshot,
            checklistSnapshotAtFirstTrade: checklistSnapshot,
            accountSnapshot,
            trades: [...existing.trades, nextTradeWithNum],
            updatedAt: nowIso,
          },
        };
        daysMapRef.current = nextMap;
        return nextMap;
      });

      dirtyDaysRef.current.add(dateIso);
      scheduleSave();

      return { ok: true };
    },
    [settings, scheduleSave]
  );

  const updateTrade = useCallback(
    (dateIso: string, tradeId: string, patch: Partial<TradeEntry>) => {
      const nowIso = new Date().toISOString();
      setDaysMap((prev) => {
        const current = prev[dateIso] || createEmptyDay(dateIso);
        const dayAcc = getAccountForDay(current, settings);
        const nextTrades = current.trades.map((t) => {
          if (t.id !== tradeId) return t;
          const sanitizedPatch =
            patch.mistakes !== undefined
              ? {
                  ...patch,
                  mistakes: (() => {
                    const filtered = patch.mistakes.filter(
                      (m) => m !== 'Over Trading'
                    );
                    return filtered.length > 0
                      ? filtered
                      : (['None'] as TradeEntry['mistakes']);
                  })(),
                }
              : patch;
          const updated: TradeEntry = {
            ...t,
            ...sanitizedPatch,
            updatedAt: nowIso,
          };

          if (
            patch.riskPercent !== undefined &&
            patch.riskAmount === undefined
          ) {
            updated.riskAmount =
              Math.round(
                ((dayAcc.size * Number(patch.riskPercent)) / 100) * 100
              ) / 100;
          } else if (
            patch.riskAmount !== undefined &&
            patch.riskPercent === undefined
          ) {
            updated.riskPercent =
              dayAcc.size > 0
                ? Math.round(
                    ((Number(patch.riskAmount) / dayAcc.size) * 100) * 100
                  ) / 100
                : 0;
          }

          return updated;
        });

        const nextMap = {
          ...prev,
          [dateIso]: {
            ...current,
            trades: nextTrades,
            updatedAt: nowIso,
          },
        };
        daysMapRef.current = nextMap;
        return nextMap;
      });

      dirtyDaysRef.current.add(dateIso);
      scheduleSave();
    },
    [settings, scheduleSave]
  );

  const deleteTrade = useCallback(
    (dateIso: string, tradeId: string) => {
      const existingDay = daysMapRef.current[dateIso];
      const targetTrade = existingDay?.trades.find((t) => t.id === tradeId);
      if (targetTrade?.charts?.length) {
        const uploadPaths = targetTrade.charts
          .filter((c) => c.type === 'upload' && c.imagePath)
          .map((c) => c.imagePath);
        if (uploadPaths.length > 0) {
          void removeChartFilesFromStorage(uploadPaths);
        }
      }

      const nowIso = new Date().toISOString();
      setDaysMap((prev) => {
        const current = prev[dateIso] || createEmptyDay(dateIso);
        const filtered = current.trades
          .filter((t) => t.id !== tradeId)
          .map((t, idx) => ({ ...t, tradeNumber: idx + 1 }));
        const nextMap = {
          ...prev,
          [dateIso]: {
            ...current,
            maxTradesSnapshot:
              filtered.length === 0 ? undefined : current.maxTradesSnapshot,
            accountSnapshot:
              filtered.length === 0 ? undefined : current.accountSnapshot,
            trades: filtered,
            deletedTradeIds: {
              ...(current.deletedTradeIds || {}),
              [tradeId]: nowIso,
            },
            updatedAt: nowIso,
          },
        };
        daysMapRef.current = nextMap;
        return nextMap;
      });

      dirtyDaysRef.current.add(dateIso);
      scheduleSave();
    },
    [scheduleSave]
  );

  const updateDayAccountSnapshot = useCallback(
    (dateIso: string, snapshot: AccountSnapshot) => {
      setDaysMap((prev) => {
        const current = prev[dateIso] || createEmptyDay(dateIso);
        const nextSize = snapshot.size > 0 ? snapshot.size : 25000;
        const recalculatedTrades = (current.trades || []).map((t) => ({
          ...t,
          riskPercent:
            nextSize > 0
              ? Math.round(((Number(t.riskAmount) / nextSize) * 100) * 100) /
                100
              : t.riskPercent,
        }));
        const nextMap = {
          ...prev,
          [dateIso]: {
            ...current,
            accountSnapshot: {
              profileId: snapshot.profileId,
              label: (snapshot.label || '').trim(),
              size: nextSize,
              riskPct: snapshot.riskPct,
            },
            trades: recalculatedTrades,
            updatedAt: new Date().toISOString(),
          },
        };
        daysMapRef.current = nextMap;
        return nextMap;
      });
      dirtyDaysRef.current.add(dateIso);
      scheduleSave();
    },
    [scheduleSave]
  );

  const updateAudit = useCallback(
    (dateIso: string, patch: Partial<DailyAuditState>) => {
      const nowIso = new Date().toISOString();
      setDaysMap((prev) => {
        const current = prev[dateIso] || createEmptyDay(dateIso);
        const shouldSetMode =
          !current.mode &&
          current.trades.length === 0 &&
          !hasMeaningfulDayContent(current);
        const nextMap = {
          ...prev,
          [dateIso]: {
            ...current,
            ...(shouldSetMode ? { mode: getActiveMode(settingsRef.current) } : {}),
            audit: { ...current.audit, ...patch },
            auditUpdatedAt: nowIso,
            updatedAt: nowIso,
          },
        };
        daysMapRef.current = nextMap;
        return nextMap;
      });

      dirtyDaysRef.current.add(dateIso);
      scheduleSave();
    },
    [scheduleSave]
  );

  const reclassifyDaysMode = useCallback(
    (fromDateIso: string, toDateIso: string, targetMode: TradingMode): number => {
      if (!fromDateIso || !toDateIso || fromDateIso > toDateIso) return 0;
      const nowIso = new Date().toISOString();
      const changedDates: string[] = [];

      const currentMap = daysMapRef.current;
      for (const [dateIso, day] of Object.entries(currentMap)) {
        if (!day) continue;
        if (dateIso < fromDateIso || dateIso > toDateIso) continue;
        if (getDayMode(day) !== targetMode) {
          changedDates.push(dateIso);
        }
      }

      if (changedDates.length === 0) return 0;

      setDaysMap((prev) => {
        const nextMap = { ...prev };
        for (const dateIso of changedDates) {
          const existing = prev[dateIso];
          if (!existing) continue;
          nextMap[dateIso] = {
            ...existing,
            mode: targetMode,
            modeUpdatedAt: nowIso,
            updatedAt: nowIso,
          };
        }
        daysMapRef.current = nextMap;
        return nextMap;
      });

      for (const dateIso of changedDates) {
        dirtyDaysRef.current.add(dateIso);
      }
      scheduleSave();
      return changedDates.length;
    },
    [scheduleSave]
  );

  const updateAccountSettings = useCallback(
    (patch: Partial<AccountSettings>) => {
      setSettings((prev) => {
        const next: AccountSettings = {
          ...prev,
          ...patch,
          backtestSettings: patch.backtestSettings
            ? {
                ...(prev.backtestSettings ||
                  DEFAULT_ACCOUNT_SETTINGS.backtestSettings!),
                ...patch.backtestSettings,
              }
            : prev.backtestSettings,
          tradingMode: patch.tradingMode
            ? {
                active:
                  patch.tradingMode.active ?? prev.tradingMode?.active ?? 'live',
                analyticsView:
                  patch.tradingMode.analyticsView ??
                  prev.tradingMode?.analyticsView ??
                  'active',
              }
            : prev.tradingMode,
          ui: patch.ui
            ? {
                ...(prev.ui || { liveTheme: false }),
                ...patch.ui,
              }
            : prev.ui,
        };
        settingsRef.current = next;
        return next;
      });
      dirtySettingsPatchRef.current = {
        ...dirtySettingsPatchRef.current,
        ...patch,
        backtestSettings: patch.backtestSettings
          ? {
              ...(dirtySettingsPatchRef.current.backtestSettings || {}),
              ...patch.backtestSettings,
            } as AccountSettings['backtestSettings']
          : dirtySettingsPatchRef.current.backtestSettings,
        tradingMode: patch.tradingMode
          ? {
              active:
                patch.tradingMode.active ??
                dirtySettingsPatchRef.current.tradingMode?.active ??
                'live',
              analyticsView:
                patch.tradingMode.analyticsView ??
                dirtySettingsPatchRef.current.tradingMode?.analyticsView ??
                'active',
            }
          : dirtySettingsPatchRef.current.tradingMode,
        ui: patch.ui
          ? {
              ...(dirtySettingsPatchRef.current.ui || {}),
              ...patch.ui,
            }
          : dirtySettingsPatchRef.current.ui,
      };
      dirtySettingsRef.current = true;
      scheduleSave();
    },
    [scheduleSave]
  );

  /**
   * §11: Saves a weekly reflection entry inside `settings.weeklyReviews[weekStartDate]`.
   */
  const updateWeeklyReview = useCallback(
    (
      weekStartIso: string,
      patch: Partial<Omit<WeeklyReflectionEntry, 'updatedAt'>>
    ) => {
      let computedEntry: WeeklyReflectionEntry | null = null;
      setSettings((prev) => {
        const existingMap = prev.weeklyReviews || {};
        const currentEntry: WeeklyReflectionEntry = existingMap[
          weekStartIso
        ] || {
          wentWell: '',
          lesson: '',
          nextRule: '',
          updatedAt: new Date().toISOString(),
        };
        const nextEntry: WeeklyReflectionEntry = {
          wentWell:
            patch.wentWell !== undefined
              ? patch.wentWell
              : currentEntry.wentWell,
          lesson:
            patch.lesson !== undefined ? patch.lesson : currentEntry.lesson,
          nextRule:
            patch.nextRule !== undefined
              ? patch.nextRule.slice(0, 140)
              : currentEntry.nextRule,
          updatedAt: new Date().toISOString(),
        };
        computedEntry = nextEntry;
        const next: AccountSettings = {
          ...prev,
          weeklyReviews: {
            ...existingMap,
            [weekStartIso]: nextEntry,
          },
        };
        settingsRef.current = next;
        return next;
      });
      if (computedEntry) {
        dirtySettingsPatchRef.current = {
          ...dirtySettingsPatchRef.current,
          weeklyReviews: {
            ...(dirtySettingsPatchRef.current.weeklyReviews || {}),
            [weekStartIso]: computedEntry,
          },
        };
      }
      dirtySettingsRef.current = true;
      scheduleSave();
    },
    [scheduleSave]
  );

  /**
   * §12: Ensures days for a date range (e.g., selected week + previous week) are loaded from Supabase in one query and cached.
   */
  const fetchedRangesRef = useRef<Set<string>>(new Set());

  const ensureDateRangeLoaded = useCallback(
    async (startDateIso: string, endDateIso: string) => {
      if (!userId || !isSupabaseConfigured) return;
      const rangeKey = `${userId}:${startDateIso}..${endDateIso}`;
      if (fetchedRangesRef.current.has(rangeKey)) return;
      fetchedRangesRef.current.add(rangeKey);

      try {
        const { data, error } = await supabase
          .from('days')
          .select('date, data')
          .eq('user_id', userId)
          .gte('date', startDateIso)
          .lte('date', endDateIso);

        if (error || !data || data.length === 0) return;

        setDaysMap((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const row of data) {
            if (row.date && row.data && !next[row.date]) {
              next[row.date] = row.data as DayRecord;
              changed = true;
            }
          }
          if (!changed) return prev;
          daysMapRef.current = next;
          return next;
        });
      } catch {
        // Ignore network error; already cached days remain intact
      }
    },
    [userId]
  );

  const exportBackupJson = useCallback((): string => {
    return JSON.stringify(
      {
        version: '1.2.0',
        exportedAt: new Date().toISOString(),
        chartStorageNotice:
          'Chart metadata (TradingView snapshot links and Supabase storage paths) and weeklyReviews are included in this backup. Uploaded screenshot files are not embedded in the JSON; use "Download all chart images (ZIP)" in Settings to download your uploaded chart images.',
        settings: {
          ...settings,
          weeklyReviews: settings.weeklyReviews || {},
        },
        weeklyReviews: settings.weeklyReviews || {},
        daysMap,
      },
      null,
      2
    );
  }, [settings, daysMap]);

  const filteredDaysMap = useMemo(
    () => selectDaysForView(daysMap, settings),
    [daysMap, settings]
  );

  const dashboardAnalytics = useMemo(
    () => computeDashboardAnalytics(filteredDaysMap, settings),
    [filteredDaysMap, settings]
  );

  return {
    daysMap,
    filteredDaysMap,
    settings,
    hasLoadedSettings,
    dashboardAnalytics,
    isLoadingCloud,
    syncStatus,
    migrationPromptOpen,
    isMigrating,
    confirmMigrationToCloud,
    skipMigrationToCloud,
    clearStateOnLogout,
    getDayRecord,
    updateChecklist,
    addTrade,
    updateTrade,
    deleteTrade,
    updateDayAccountSnapshot,
    updateAudit,
    reclassifyDaysMode,
    updateAccountSettings,
    updateWeeklyReview,
    ensureDateRangeLoaded,
    exportBackupJson,
  };
}
