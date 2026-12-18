import React, { useState, useCallback, useEffect, useMemo, Suspense } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './lib/supabaseClient';
import { useTrades } from './hooks/useTrades';
import { useBacktests } from './hooks/useBacktests';
import { useCalculator } from './hooks/useCalculator';
import { useLayoutMode } from './hooks/useLayoutMode';
import { getTodayDateISO } from './utils/formatters';
import { getActiveAccountProfile } from './utils/accountProfiles';
import { getActiveMode, resolveAnalyticsMode } from './utils/tradingMode';
import { computeBacktestFutureStats } from './utils/backtestCalculations';
import { collectDeviceAndServerBacktests } from './utils/backtestBackup';
import { Sidebar, NavPageId } from './components/Sidebar';
import { ToastContainer, ToastMessage } from './components/ToastContainer';
import { Overlay, OverlayHeader } from './components/Overlay';
import { LiveThemeProvider } from './contexts/LiveThemeContext';
import { LiveAmbientLayer } from './components/live/LiveAmbientLayer';
import { isLiveThemeEnabled } from './types/settings';
import { DailyTracker } from './pages/DailyTracker';
import { LoginPage } from './pages/LoginPage';

// Code-split HISTORY, WEEK, BACKTEST, FUTURE, and SETTINGS routes so first-load JS for TODAY is minimal (§1 & §12)
const LazyDashboard = React.lazy(() => import('./pages/Dashboard'));
const LazyWeeklyReview = React.lazy(() => import('./pages/WeeklyReview'));
const LazyBacktest = React.lazy(() => import('./pages/Backtest'));
const LazyFutureCalculator = React.lazy(
  () => import('./pages/FutureCalculator')
);
const LazySettingsPage = React.lazy(() => import('./pages/Settings'));

const HASH_TO_PAGE: Record<string, NavPageId> = {
  '#today': 'tracker',
  '#tracker': 'tracker',
  '#history': 'dashboard',
  '#dashboard': 'dashboard',
  '#week': 'week',
  '#backtest': 'backtest',
  '#future': 'calculator',
  '#calculator': 'calculator',
  '#settings': 'settings',
};

const PAGE_TO_HASH: Record<NavPageId, string> = {
  tracker: '#today',
  dashboard: '#history',
  week: '#week',
  backtest: '#backtest',
  calculator: '#future',
  settings: '#settings',
};

function getInitialPageFromHash(): NavPageId {
  if (typeof window === 'undefined') return 'tracker';
  const raw = (window.location.hash || '').toLowerCase();
  return HASH_TO_PAGE[raw] || 'tracker';
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const [activePage, setActivePage] = useState<NavPageId>(() =>
    getInitialPageFromHash()
  );
  const [selectedDate, setSelectedDate] = useState<string>(getTodayDateISO());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const { effectiveLayout } = useLayoutMode();

  const handleSelectPage = useCallback((nextPage: NavPageId) => {
    setActivePage(nextPage);
    if (typeof window !== 'undefined') {
      const targetHash = PAGE_TO_HASH[nextPage] || '#today';
      if (window.location.hash !== targetHash) {
        window.history.replaceState(null, '', targetHash);
      }
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const raw = (window.location.hash || '').toLowerCase();
      const mapped = HASH_TO_PAGE[raw];
      if (mapped) {
        setActivePage(mapped);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const addToast = useCallback(
    (
      title: string,
      type: ToastMessage['type'] = 'info',
      actionLabel?: string,
      onAction?: () => void
    ) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [
        ...prev,
        { id, title, type, actionLabel, onAction },
      ]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, actionLabel ? 3500 : 2000);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Listen to Supabase Auth session
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setIsCheckingAuth(false);
      return;
    }

    let mounted = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (mounted) {
          setSession(data.session ?? null);
          setIsCheckingAuth(false);
        }
      })
      .catch(() => {
        if (mounted) {
          setSession(null);
          setIsCheckingAuth(false);
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) {
        setSession(nextSession ?? null);
        setIsCheckingAuth(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user?.id ?? null;
  const userEmail = session?.user?.email ?? null;

  const {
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
  } = useTrades(userId, addToast);

  const {
    backtestsMap,
    isLoadingBacktests,
    hasLoadedBacktestsOnce,
    honestStatus: backtestHonestStatus,
    loadError: backtestLoadError,
    lastSavedAt: backtestLastSavedAt,
    lastError: backtestLastError,
    pendingQueueCount: backtestPendingQueueCount,
    deletingDayKeys: backtestDeletingDayKeys,
    deletingAttemptIds: backtestDeletingAttemptIds,
    deletingTradeIds: backtestDeletingTradeIds,
    fadingOutDayKeys: backtestFadingOutDayKeys,
    fadingOutAttemptIds: backtestFadingOutAttemptIds,
    fadingOutTradeIds: backtestFadingOutTradeIds,
    retryLoadBacktests,
    syncFromServerSilent: syncBacktestsFromServerSilent,
    flushPendingQueue: flushBacktestPendingQueue,
    setHasUnsavedDraftNotes: setBacktestDraftNotesDirty,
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
  } = useBacktests(userId, addToast);

  const backtestFutureStats = useMemo(
    () => computeBacktestFutureStats(backtestsMap),
    [backtestsMap]
  );

  const {
    calcSettings,
    updateCalcSettings,
    resetCalcSettings,
    projection,
    monteCarlo,
  } = useCalculator();

  // Prefetch HISTORY, WEEK, BACKTEST, FUTURE, and SETTINGS chunks on idle after first paint (§1 & §12)
  useEffect(() => {
    if (!userId || isLoadingCloud) return;
    const prefetchRoutes = () => {
      void import('./pages/Dashboard');
      void import('./pages/WeeklyReview');
      void import('./pages/Backtest');
      void import('./pages/FutureCalculator');
      void import('./pages/Settings');
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(prefetchRoutes);
      return () => win.cancelIdleCallback?.(idleId);
    }

    const timer = window.setTimeout(prefetchRoutes, 900);
    return () => window.clearTimeout(timer);
  }, [userId, isLoadingCloud]);

  const handleLogout = useCallback(async () => {
    // Switch to signed-out Login screen immediately in the same React batch so
    // the empty TODAY page never flashes while awaiting Supabase signOut, and
    // LiveThemeProvider keeps the user's persisted LIVE THEME state intact.
    setSession(null);
    clearStateOnLogout();
    clearBacktestsOnLogout();
    resetCalcSettings();
    try {
      window.localStorage.removeItem('apexflow_calculator_settings_v1');
    } catch {
      // Ignore storage error
    }
    setActivePage('tracker');
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    }
    if (isSupabaseConfigured) {
      try {
        await supabase.auth.signOut();
      } catch {
        // Local session state is already cleared
      }
    }
  }, [clearStateOnLogout, clearBacktestsOnLogout, resetCalcSettings]);

  // Auto-lock inactivity timer (Off / 15 / 30 / 60 minutes; default 30)
  useEffect(() => {
    if (!userId) return;
    const timeoutMinutes =
      settings.inactivityTimeoutMinutes !== undefined
        ? settings.inactivityTimeoutMinutes
        : 30;
    if (!timeoutMinutes || timeoutMinutes <= 0) return;

    const timeoutMs = timeoutMinutes * 60 * 1000;
    let timerId: number;

    const resetTimer = () => {
      window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        void handleLogout();
      }, timeoutMs);
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
    ];

    events.forEach((evt) =>
      window.addEventListener(evt, resetTimer, { passive: true })
    );
    resetTimer();

    return () => {
      window.clearTimeout(timerId);
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [userId, settings.inactivityTimeoutMinutes, handleLogout]);

  const currentDayRecord = session && userId ? getDayRecord(selectedDate) : null;

  const handleExportJson = async () => {
    if (!userId) return;
    let json = exportBackupJson();
    try {
      const parsed = JSON.parse(json);
      const mergedBacktests = await collectDeviceAndServerBacktests(
        userId,
        backtestsMap
      );
      parsed.backtests = mergedBacktests;
      json = JSON.stringify(parsed, null, 2);
    } catch {
      // Fall back to base JSON if parsing ever fails
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trading-habit-tracker-backup-${getTodayDateISO()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    updateAccountSettings({
      backtestSettings: {
        ...(settings.backtestSettings || {
          accountSize: 25000,
          defaultRiskPct: 1,
          setups: [],
          lastPair: 'XAUUSD',
        }),
        lastBackupAt: new Date().toISOString(),
      },
    });
    addToast(
      'Backup downloaded! (Includes journal, backtests & chart metadata; use ZIP export for uploaded images)',
      'success'
    );
  };

  const handleSelectDayFromDashboard = (dateIso: string) => {
    setSelectedDate(dateIso);
    handleSelectPage('tracker');
    addToast(`Opened ${dateIso}`, 'info');
  };

  return (
    <LiveThemeProvider
      serverEnabled={isLiveThemeEnabled(settings)}
      hasLoadedFromServer={Boolean(userId) && hasLoadedSettings}
    >
      <LiveAmbientLayer />
      {isCheckingAuth ? (
        <div className="auth-galaxy-shell min-h-[100dvh] w-full bg-[#FFFBF2] flex items-center justify-center p-4">
          <div className="paper-sheet px-8 py-6 text-center space-y-2">
            <div className="font-heading text-[22px] font-bold text-[#8B5E3C] uppercase">
              DAILY TRADING TRACKER
            </div>
            <p className="text-[16px] font-bold text-[#5C3D2E] m-0">
              Checking session...
            </p>
          </div>
        </div>
      ) : !session || !userId || !currentDayRecord ? (
        <LoginPage />
      ) : (
        <div className="app-viewport-shell" data-layout={effectiveLayout}>
      {/* Soft Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {/* Slim Top Pastel Tab Bar with Page Title, Sync Status, User Email & Log out */}
      <Sidebar
        activePage={activePage}
        onSelectPage={handleSelectPage}
        syncStatus={syncStatus}
        activeMode={getActiveMode(settings)}
        userEmail={userEmail}
        onLogout={handleLogout}
      />

      {/* Main Content Area */}
      <main className="app-main-area w-full">
        {isLoadingCloud ? (
          <div className="h-full min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-4 paper-sheet p-4 space-y-3 animate-pulse">
              <div className="h-12 rounded-xl bg-[#F2D29B]/60 border-2 border-[#8B5E3C]/40" />
              <div className="h-20 rounded-xl bg-[#DCEEF2]/60 border-2 border-[#8B5E3C]/40" />
              <div className="h-20 rounded-xl bg-[#BFE3C0]/60 border-2 border-[#8B5E3C]/40" />
              <div className="h-20 rounded-xl bg-[#E2DCEB]/60 border-2 border-[#8B5E3C]/40" />
              <div className="h-32 rounded-xl bg-[#F0DED4]/60 border-2 border-[#8B5E3C]/40" />
            </div>
            <div className="lg:col-span-4 paper-sheet p-4 space-y-3 animate-pulse">
              <div className="h-10 rounded-xl bg-[#DCEEF2]/60 border-2 border-[#8B5E3C]/40" />
              <div className="h-44 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/40" />
              <div className="h-44 rounded-xl bg-[#E2DCEB]/50 border-2 border-[#8B5E3C]/40" />
            </div>
            <div className="lg:col-span-4 paper-sheet p-4 space-y-3 animate-pulse">
              <div className="h-12 rounded-xl bg-[#F2D29B]/60 border-2 border-[#8B5E3C]/40" />
              <div className="h-64 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/40" />
            </div>
          </div>
        ) : (
          <div key={activePage} className="tab-fade-pane h-full min-h-0">
            {activePage === 'tracker' && (
              <DailyTracker
                userId={userId}
                effectiveLayout={effectiveLayout}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                day={currentDayRecord}
                daysMap={daysMap}
                viewDaysMap={filteredDaysMap}
                settings={settings}
                onUpdateChecklist={(patch) =>
                  updateChecklist(selectedDate, patch)
                }
                onUpdateSettings={updateAccountSettings}
                onAddTrade={(customPayload) =>
                  addTrade(selectedDate, customPayload)
                }
                onUpdateTrade={(tradeId, patch) =>
                  updateTrade(selectedDate, tradeId, patch)
                }
                onDeleteTrade={(tradeId) => deleteTrade(selectedDate, tradeId)}
                onUpdateDayAccount={(snapshot) =>
                  updateDayAccountSnapshot(selectedDate, snapshot)
                }
                onUpdateAudit={(patch) => updateAudit(selectedDate, patch)}
                onNotify={addToast}
              />
            )}

            {activePage !== 'tracker' && (
              <Suspense
                fallback={
                  <div className="h-full w-full paper-sheet flex items-center justify-center p-6">
                    <span className="font-heading text-[20px] font-bold text-[#8B5E3C] uppercase">
                      Loading...
                    </span>
                  </div>
                }
              >
                {activePage === 'dashboard' && (
                  <LazyDashboard
                    effectiveLayout={effectiveLayout}
                    daysMap={filteredDaysMap}
                    settings={settings}
                    analytics={dashboardAnalytics}
                    onSelectDayToEdit={handleSelectDayFromDashboard}
                    onOpenSettings={() => handleSelectPage('settings')}
                    onUpdateTradeForDate={(dateIso, tradeId, patch) =>
                      updateTrade(dateIso, tradeId, patch)
                    }
                  />
                )}

                {activePage === 'week' && (
                  <LazyWeeklyReview
                    effectiveLayout={effectiveLayout}
                    daysMap={filteredDaysMap}
                    settings={settings}
                    onSelectDayToEdit={handleSelectDayFromDashboard}
                    onNavigateToHistory={() => handleSelectPage('dashboard')}
                    onUpdateTradeForDate={(dateIso, tradeId, patch) =>
                      updateTrade(dateIso, tradeId, patch)
                    }
                    onUpdateWeeklyReview={updateWeeklyReview}
                    onEnsureDateRangeLoaded={ensureDateRangeLoaded}
                    onNotify={addToast}
                  />
                )}

                {activePage === 'backtest' && (
                  <LazyBacktest
                    userId={userId}
                    effectiveLayout={effectiveLayout}
                    backtestsMap={backtestsMap}
                    isLoadingBacktests={isLoadingBacktests}
                    hasLoadedBacktestsOnce={hasLoadedBacktestsOnce}
                    honestStatus={backtestHonestStatus}
                    lastSavedAt={backtestLastSavedAt}
                    lastError={backtestLastError}
                    pendingQueueCount={backtestPendingQueueCount}
                    deletingDayKeys={backtestDeletingDayKeys}
                    deletingAttemptIds={backtestDeletingAttemptIds}
                    deletingTradeIds={backtestDeletingTradeIds}
                    fadingOutDayKeys={backtestFadingOutDayKeys}
                    fadingOutAttemptIds={backtestFadingOutAttemptIds}
                    fadingOutTradeIds={backtestFadingOutTradeIds}
                    loadError={backtestLoadError}
                    onRetryLoad={retryLoadBacktests}
                    onSyncFromServer={syncBacktestsFromServerSilent}
                    onFlushQueue={flushBacktestPendingQueue}
                    onImportBacktests={importMergedBacktestRecords}
                    onDraftNotesDirtyChange={setBacktestDraftNotesDirty}
                    daysMap={filteredDaysMap}
                    settings={settings}
                    onUpdateSettings={updateAccountSettings}
                    onCreateAttempt={createAttempt}
                    onUpdateAttemptMeta={updateAttemptMeta}
                    onMarkAttemptNoTrade={markAttemptNoTrade}
                    onUnmarkAttemptNoTrade={unmarkAttemptNoTrade}
                    onAddTrade={addBacktestTrade}
                    onUpdateTrade={updateBacktestTrade}
                    onDeleteTrade={deleteBacktestTrade}
                    onDeleteAttempt={deleteAttempt}
                    onDeleteBacktestDay={deleteBacktestDay}
                    onMoveTrade={moveBacktestTrade}
                    onNotify={addToast}
                  />
                )}

                {activePage === 'calculator' && (
                  <LazyFutureCalculator
                    effectiveLayout={effectiveLayout}
                    calcSettings={calcSettings}
                    onUpdateCalc={updateCalcSettings}
                    onResetCalc={() => {
                      resetCalcSettings();
                      addToast('Calculator reset!', 'info');
                    }}
                    projection={projection}
                    monteCarlo={monteCarlo}
                    realStats={{
                      tradesCount: dashboardAnalytics.totalTrades,
                      winRate: dashboardAnalytics.winRate,
                      rewardToRisk: dashboardAnalytics.avgRealRewardToRisk,
                      currentBalance:
                        getActiveAccountProfile(
                          settings,
                          resolveAnalyticsMode(settings) === 'demo'
                            ? 'demo'
                            : resolveAnalyticsMode(settings) === 'live'
                              ? 'live'
                              : getActiveMode(settings)
                        ).size + dashboardAnalytics.netPnl,
                    }}
                    backtestStats={backtestFutureStats}
                    onNotify={addToast}
                  />
                )}

                {activePage === 'settings' && (
                  <LazySettingsPage
                    settings={settings}
                    daysMap={daysMap}
                    backtestsMap={backtestsMap}
                    userId={userId}
                    userEmail={userEmail}
                    backtestLastSavedAt={backtestLastSavedAt}
                    backtestLastError={backtestLastError}
                    backtestQueuedCount={backtestPendingQueueCount}
                    onRelinkOrphanChart={relinkOrphanChartToTrade}
                    onImportBacktests={importMergedBacktestRecords}
                    onFlushBacktestQueue={flushBacktestPendingQueue}
                    onUpdateSettings={updateAccountSettings}
                    onReclassifyDaysMode={reclassifyDaysMode}
                    onExportJson={() => void handleExportJson()}
                    onNotify={addToast}
                  />
                )}
              </Suspense>
            )}
          </div>
        )}
      </main>

      {/* One-time Browser LocalStorage -> Cloud Migration Pop-up (shared Overlay) */}
      <Overlay
        isOpen={migrationPromptOpen}
        onClose={() => {
          if (!isMigrating) skipMigrationToCloud();
        }}
        variant="confirm"
        layer="confirm"
        closeOnScrimClick={false}
        closeOnEscape={!isMigrating}
        ariaLabel="Move saved trades?"
        testId="migration-confirm-overlay"
        surfaceClassName="max-w-[440px]"
      >
        <OverlayHeader title="MOVE SAVED TRADES?" />
        <div className="p-5 bg-[#FFFBF2] space-y-5">
          <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-relaxed">
            We found trades saved in this browser. Move them to your private
            account?
          </p>
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={isMigrating}
              onClick={skipMigrationToCloud}
              className="touch-btn h-[46px] px-5 rounded-xl bg-[#FFFDF7] border-2 border-[#5C3D2E] font-heading text-[16px] font-bold text-[#5C3D2E] cursor-pointer disabled:opacity-50"
            >
              Skip
            </button>
            <button
              type="button"
              disabled={isMigrating}
              onClick={confirmMigrationToCloud}
              className="touch-btn h-[46px] px-6 rounded-xl bg-[#BFE3C0] border-2 border-[#5C3D2E] font-heading text-[16px] font-bold text-[#2F6B3A] cursor-pointer disabled:opacity-50"
            >
              {isMigrating ? 'Moving...' : 'Move them'}
            </button>
          </div>
        </div>
      </Overlay>
        </div>
      )}
    </LiveThemeProvider>
  );
}
