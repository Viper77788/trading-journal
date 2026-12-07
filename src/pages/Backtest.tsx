import React, { useState, useMemo, useCallback, useEffect, useRef, Suspense } from 'react';
import {
  FlaskConical,
  ClipboardEdit,
  CalendarDays,
  GitCompareArrows,
  BarChart3,
  AlertCircle,
  RefreshCw,
  Check,
  CloudOff,
  Download,
  Archive,
  Upload,
  ChevronDown,
} from 'lucide-react';
import {
  BacktestImportSummary,
  HonestBacktestStatus,
  MoveBacktestTradeResult,
} from '../hooks/useBacktests';
import {
  exportBacktestDataJson,
  formatLastBackupAge,
} from '../utils/backtestBackup';
import { downloadBacktestChartsZip } from '../utils/chartStorage';
import { Z_INDEX } from '../components/Overlay';
import { SlidingTabMarker } from '../components/live/SlidingTabMarker';
import { useLive } from '../contexts/LiveThemeContext';
import { BacktestRestoreModal } from '../components/backtest/BacktestRestoreModal';
import {
  BacktestAttempt,
  BacktestRecord,
  BacktestTrade,
  makeBacktestKey,
  normalizeBacktestSymbol,
} from '../types/backtest';
import { DayRecord } from '../types/day';
import {
  AccountSettings,
  AccountSnapshot,
  BacktestSettings,
  DEFAULT_BACKTEST_SETTINGS,
} from '../types/settings';
import { TradeChartSlot, TradeEntry } from '../types/trade';
import { EffectiveLayout } from '../hooks/useLayoutMode';
import { getTodayDateISO } from '../utils/formatters';
import { buildOrderedAttemptCharts } from '../utils/backtestCalculations';
import { BacktestLogTab } from '../components/backtest/BacktestLogTab';
import { BacktestDaysTab } from '../components/backtest/BacktestDaysTab';
import { BacktestCompareTab } from '../components/backtest/BacktestCompareTab';
import type { DayChartViewerItem } from '../components/ChartViewerModal';

const LazyChartViewerModal = React.lazy(
  () => import('../components/ChartViewerModal')
);
const LazyBacktestStatsTab = React.lazy(
  () => import('../components/backtest/BacktestStatsTab')
);

export type BacktestSubTabId = 'log' | 'days' | 'compare' | 'stats';

// Remember last sub-tab while the app is open
let rememberedBacktestSubTab: BacktestSubTabId = 'log';

function getLatestBacktestedRecord(
  backtestsMap: Record<string, BacktestRecord>
): BacktestRecord | null {
  const valid = Object.values(backtestsMap || {}).filter(
    (rec) => (rec.data?.attempts?.length || 0) > 0
  );
  if (valid.length === 0) return null;
  valid.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.updated_at || '').localeCompare(a.updated_at || '');
  });
  return valid[0];
}

export interface BacktestPageProps {
  userId: string;
  effectiveLayout?: EffectiveLayout;
  backtestsMap: Record<string, BacktestRecord>;
  isLoadingBacktests: boolean;
  hasLoadedBacktestsOnce: boolean;
  honestStatus: HonestBacktestStatus;
  lastSavedAt: string | null;
  lastError: string | null;
  pendingQueueCount: number;
  deletingDayKeys: Set<string>;
  deletingAttemptIds: Set<string>;
  deletingTradeIds: Set<string>;
  fadingOutDayKeys?: Set<string>;
  fadingOutAttemptIds?: Set<string>;
  fadingOutTradeIds?: Set<string>;
  loadError: string | null;
  onRetryLoad: () => void;
  onSyncFromServer: () => void;
  onFlushQueue: () => Promise<unknown>;
  onImportBacktests: (
    records: BacktestRecord[]
  ) => Promise<BacktestImportSummary>;
  onDraftNotesDirtyChange: (isDirty: boolean) => void;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  onUpdateSettings: (patch: Partial<AccountSettings>) => void;
  onCreateAttempt: (
    dateIso: string,
    symbol: string,
    opts?: { label?: string; learnedSince?: string }
  ) => BacktestAttempt;
  onUpdateAttemptMeta: (
    dateIso: string,
    symbol: string,
    attemptId: string,
    patch: Partial<Pick<BacktestAttempt, 'label' | 'learnedSince' | 'notes'>>
  ) => void;
  onMarkAttemptNoTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string | null,
    payload: { reason?: string; note?: string }
  ) => { ok: boolean; attemptId: string };
  onUnmarkAttemptNoTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string
  ) => void;
  onAddTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string | null,
    payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string },
    accountSnapshot?: AccountSnapshot
  ) => {
    attemptId: string;
    trade: BacktestTrade;
    clearedNoTrade?: { reason?: string; note?: string };
  };
  onUpdateTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string,
    tradeId: string,
    patch: Partial<BacktestTrade>
  ) => void;
  onDeleteTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string,
    tradeId: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
  onDeleteAttempt: (
    dateIso: string,
    symbol: string,
    attemptId: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
  onDeleteBacktestDay: (
    dateIso: string,
    symbol: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
  onMoveTrade: (params: {
    sourceDate: string;
    sourceSymbol: string;
    sourceAttemptId: string;
    targetDate: string;
    targetSymbol: string;
    targetAttemptId: string | null;
    updatedTrade: BacktestTrade;
  }) => Promise<MoveBacktestTradeResult>;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info',
    actionLabel?: string,
    onAction?: () => void
  ) => void;
}

const SUB_TABS: Array<{
  id: BacktestSubTabId;
  label: string;
  icon: React.ElementType;
}> = [
  { id: 'log', label: 'LOG', icon: ClipboardEdit },
  { id: 'days', label: 'DAYS', icon: CalendarDays },
  { id: 'compare', label: 'COMPARE', icon: GitCompareArrows },
  { id: 'stats', label: 'STATS', icon: BarChart3 },
];

function formatTimeHHMM(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

export const BacktestPage: React.FC<BacktestPageProps> = ({
  userId,
  backtestsMap,
  isLoadingBacktests,
  hasLoadedBacktestsOnce,
  honestStatus,
  lastSavedAt,
  lastError,
  pendingQueueCount,
  deletingDayKeys,
  deletingAttemptIds,
  deletingTradeIds,
  fadingOutDayKeys,
  fadingOutAttemptIds,
  fadingOutTradeIds,
  loadError,
  onRetryLoad,
  onSyncFromServer,
  onFlushQueue,
  onImportBacktests,
  onDraftNotesDirtyChange,
  daysMap,
  settings,
  onUpdateSettings,
  onCreateAttempt,
  onUpdateAttemptMeta,
  onMarkAttemptNoTrade,
  onUnmarkAttemptNoTrade,
  onAddTrade,
  onUpdateTrade,
  onDeleteTrade,
  onDeleteAttempt,
  onDeleteBacktestDay,
  onMoveTrade,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<BacktestSubTabId>(
    () => rememberedBacktestSubTab
  );
  // Hoisted Set of expanded day keys in parent so expanded rows survive reloads, syncs, tab switches, sorting & filtering
  const [expandedDayKeys, setExpandedDayKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [isManualSyncing, setIsManualSyncing] = useState<boolean>(false);
  const [isBackupMenuOpen, setIsBackupMenuOpen] = useState<boolean>(false);
  const [isZippingCharts, setIsZippingCharts] = useState<boolean>(false);
  const [isRestoreOpen, setIsRestoreOpen] = useState<boolean>(false);
  const backupMenuRef = useRef<HTMLDivElement | null>(null);
  const subTabsTrackRef = useRef<HTMLDivElement | null>(null);

  // Phone <= 480px only: auto-scroll active Backtest sub-tab into view
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth > 480) return;
    const track = subTabsTrackRef.current;
    if (!track) return;
    const activeEl = track.querySelector<HTMLElement>(
      `[data-testid="backtest-subtab-${subTab}"]`
    );
    if (!activeEl) return;
    const prefersReduced = Boolean(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
    activeEl.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
      behavior: prefersReduced ? 'auto' : 'smooth',
    });
  }, [subTab]);

  const [syncClickCount, setSyncClickCount] = useState(0);
  const { isLive } = useLive();

  const btSettings: BacktestSettings = useMemo(
    () => ({
      ...DEFAULT_BACKTEST_SETTINGS,
      ...(settings.backtestSettings || {}),
    }),
    [settings.backtestSettings]
  );

  const backupAge = useMemo(
    () => formatLastBackupAge(btSettings.lastBackupAt),
    [btSettings.lastBackupAt]
  );

  // Close Backup popover on outside click or Escape
  useEffect(() => {
    if (!isBackupMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        backupMenuRef.current &&
        e.target instanceof Node &&
        !backupMenuRef.current.contains(e.target)
      ) {
        setIsBackupMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsBackupMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isBackupMenuOpen]);

  // Reload from server whenever BACKTEST tab opens (server is source of truth)
  useEffect(() => {
    void onSyncFromServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initialLatest = useMemo(
    () => getLatestBacktestedRecord(backtestsMap),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [selectedDate, setSelectedDate] = useState<string>(
    () => initialLatest?.date || btSettings.lastDate || getTodayDateISO()
  );
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() =>
    normalizeBacktestSymbol(
      initialLatest?.symbol || btSettings.lastPair || 'XAUUSD'
    )
  );
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    null
  );

  // If backtests finish loading asynchronously and the user hasn't picked a date yet, default to most recent server date (or backtestSettings.lastDate)
  const userPickedDateRef = useRef<boolean>(Boolean(initialLatest));
  useEffect(() => {
    if (userPickedDateRef.current || isLoadingBacktests) return;
    const latest = getLatestBacktestedRecord(backtestsMap);
    if (latest) {
      userPickedDateRef.current = true;
      setSelectedDate(latest.date);
      setSelectedSymbol(normalizeBacktestSymbol(latest.symbol));
      setSelectedAttemptId(null);
    } else if (btSettings.lastDate) {
      userPickedDateRef.current = true;
      setSelectedDate(btSettings.lastDate);
    }
  }, [backtestsMap, isLoadingBacktests, btSettings.lastDate]);

  const handleSelectSubTab = useCallback((next: BacktestSubTabId) => {
    rememberedBacktestSubTab = next;
    setSubTab(next);
  }, []);

  const handleToggleExpandDayKey = useCallback((key: string) => {
    setExpandedDayKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleOpenDayInLog = useCallback(
    (dateIso: string, symbol: string, attemptId?: string | null) => {
      userPickedDateRef.current = true;
      setSelectedDate(dateIso);
      setSelectedSymbol(normalizeBacktestSymbol(symbol));
      setSelectedAttemptId(attemptId || null);
      handleSelectSubTab('log');
    },
    [handleSelectSubTab]
  );

  const handleSelectLogDate = useCallback(
    (d: string) => {
      userPickedDateRef.current = true;
      setSelectedDate(d);
      setSelectedAttemptId(null);
      onUpdateSettings({
        backtestSettings: {
          ...btSettings,
          lastDate: d,
        },
      });
    },
    [btSettings, onUpdateSettings]
  );

  const handleSelectLogSymbol = useCallback((s: string) => {
    userPickedDateRef.current = true;
    setSelectedSymbol(s);
    setSelectedAttemptId(null);
  }, []);

  const handleAddAnotherAttemptFromCompare = useCallback(
    (dateIso: string, symbol: string) => {
      userPickedDateRef.current = true;
      const sym = normalizeBacktestSymbol(symbol);
      const created = onCreateAttempt(dateIso, sym);
      setSelectedDate(dateIso);
      setSelectedSymbol(sym);
      setSelectedAttemptId(created.id);
      handleSelectSubTab('log');
      onNotify?.(
        `Started Attempt ${created.number} for ${dateIso} (${sym})`,
        'info'
      );
    },
    [onCreateAttempt, handleSelectSubTab, onNotify]
  );

  const handleOpenViewerItemsFromCompare = useCallback(
    (params: {
      dateIso: string;
      symbol: string;
      attemptId: string;
      items: DayChartViewerItem[];
      initialTradeId: string;
      initialSlot: TradeChartSlot;
      isReadOnlyJournal: boolean;
    }) => {
      if (params.items.length === 0) return;
      setViewerState({
        isOpen: true,
        dateIso: params.dateIso,
        symbol: params.symbol,
        attemptId: params.attemptId,
        items: params.items,
        initialTradeId: params.initialTradeId,
        initialSlot: params.initialSlot,
        isReadOnlyJournal: params.isReadOnlyJournal,
      });
    },
    []
  );

  const handleGoToLog = useCallback(() => {
    handleSelectSubTab('log');
  }, [handleSelectSubTab]);

  const handleUpdateBacktestSettings = useCallback(
    (patch: Partial<BacktestSettings>) => {
      onUpdateSettings({
        backtestSettings: {
          ...btSettings,
          ...patch,
        },
      });
    },
    [btSettings, onUpdateSettings]
  );

  const handleManualSyncClick = useCallback(async () => {
    if (isManualSyncing) return;
    setIsManualSyncing(true);
    try {
      await onFlushQueue();
      await onSyncFromServer();
    } finally {
      setIsManualSyncing(false);
    }
  }, [isManualSyncing, onFlushQueue, onSyncFromServer]);

  const handleExportBacktestJson = useCallback(async () => {
    setIsBackupMenuOpen(false);
    const counts = await exportBacktestDataJson(userId, backtestsMap);
    handleUpdateBacktestSettings({ lastBackupAt: new Date().toISOString() });
    onNotify?.(
      `Exported backtest JSON (${counts.daysCount} day(s), ${counts.tradesCount} trade(s), ${counts.chartsCount} chart ref(s))!`,
      'success'
    );
  }, [userId, backtestsMap, handleUpdateBacktestSettings, onNotify]);

  const handleDownloadBacktestZip = useCallback(async () => {
    if (isZippingCharts) return;
    setIsBackupMenuOpen(false);
    setIsZippingCharts(true);
    try {
      const res = await downloadBacktestChartsZip(backtestsMap);
      if (res.count > 0) {
        handleUpdateBacktestSettings({ lastBackupAt: new Date().toISOString() });
        onNotify?.(
          `Downloaded ${res.count} backtest chart ${res.count === 1 ? 'image' : 'images'} (ZIP)!`,
          'success'
        );
      } else {
        onNotify?.('No uploaded backtest charts found to zip.', 'info');
      }
    } catch {
      onNotify?.('Could not build backtest charts ZIP.', 'error');
    } finally {
      setIsZippingCharts(false);
    }
  }, [isZippingCharts, backtestsMap, handleUpdateBacktestSettings, onNotify]);

  const activeRecordKey = makeBacktestKey(selectedDate, selectedSymbol);
  const activeRecord = backtestsMap[activeRecordKey];

  // Shared In-App Chart Viewer State (reusing ChartViewerModal)
  const [viewerState, setViewerState] = useState<{
    isOpen: boolean;
    dateIso: string;
    symbol: string;
    attemptId: string;
    items: DayChartViewerItem[];
    initialTradeId: string | null;
    initialSlot: TradeChartSlot | null;
    isReadOnlyJournal: boolean;
  }>({
    isOpen: false,
    dateIso: '',
    symbol: '',
    attemptId: '',
    items: [],
    initialTradeId: null,
    initialSlot: null,
    isReadOnlyJournal: false,
  });

  const handleOpenAttemptViewer = useCallback(
    (
      dateIso: string,
      symbol: string,
      attempt: BacktestAttempt,
      tradeId: string,
      slot: TradeChartSlot
    ) => {
      const items = buildOrderedAttemptCharts(dateIso, symbol, attempt);
      if (items.length === 0) return;
      setViewerState({
        isOpen: true,
        dateIso,
        symbol,
        attemptId: attempt.id,
        items,
        initialTradeId: tradeId,
        initialSlot: slot,
        isReadOnlyJournal: false,
      });
    },
    []
  );

  const handleUpdateViewerTrade = useCallback(
    (tradeId: string, patch: Partial<TradeEntry>) => {
      if (viewerState.isReadOnlyJournal) return;
      if (patch.reviewNote !== undefined && viewerState.attemptId) {
        onUpdateTrade(
          viewerState.dateIso,
          viewerState.symbol,
          viewerState.attemptId,
          tradeId,
          { reviewNote: patch.reviewNote }
        );
      }
    },
    [viewerState, onUpdateTrade]
  );

  const viewerDummyDay: DayRecord = useMemo(
    () => ({
      date: viewerState.dateIso || selectedDate,
      checklist: {
        checkedEconomicCalendar: true,
        confirmedAllowedWindows: true,
        mentalStateCalm: true,
      },
      trades: [],
      audit: {
        stuckToMaxTrades: true,
        respectedRiskCap: true,
        executedInAllowedWindows: true,
        emotions: [],
        customEmotion: '',
        keyLesson: '',
      },
      updatedAt: new Date().toISOString(),
    }),
    [viewerState.dateIso, selectedDate]
  );

  return (
    <div
      data-testid="backtest-page-root"
      data-scroll-mode={subTab === 'compare' ? 'compare' : undefined}
      className="backtest-page-shell h-full min-h-0"
    >
      {/* FIXED 48px SUB-TAB ROW with Honest Status Chip, Sync, Backup Menu & Practice Chip */}
      <div
        data-testid="backtest-subtabs-bar"
        className="backtest-subtabs-sticky-row phone-nav-scroll-wrap h-[48px] min-h-[48px] shrink-0 px-2 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 overflow-visible relative"
      >
        <div
          ref={subTabsTrackRef}
          role="tablist"
          aria-label="Backtest sections"
          className="phone-nav-scroll-track relative flex items-center gap-1.5 shrink-0"
        >
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`backtest-subtab-${tab.id}`}
                onClick={() => handleSelectSubTab(tab.id)}
                className={`touch-btn h-[38px] px-2.5 lg:px-4 rounded-xl font-heading text-[14.5px] lg:text-[16px] font-bold uppercase inline-flex items-center gap-1 lg:gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[#5C3D2E]'
                    : 'bg-[#FFFBF2] border border-[#8B5E3C]/50 text-[#8B5E3C]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          <SlidingTabMarker
            containerRef={subTabsTrackRef}
            activeSelector={`[data-testid="backtest-subtab-${subTab}"]`}
            activeKey={subTab}
          />
        </div>

        {/* Right side: Honest Sync Status Chip + Small Sync Icon Button + Practice Mode Chip */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* ONE Honest Status Chip in a Fixed Place */}
          {honestStatus === 'saving' || isManualSyncing ? (
            <span
              data-testid="bt-honest-sync-chip"
              data-status="saving"
              className="h-[34px] px-2.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Saving...</span>
            </span>
          ) : honestStatus === 'error' ? (
            <button
              type="button"
              data-testid="bt-honest-sync-chip"
              data-status="error"
              onClick={() => void handleManualSyncClick()}
              title={
                lastError ||
                loadError ||
                'Save failed. Click to retry syncing with server.'
              }
              className="h-[34px] px-2.5 rounded-full bg-[#F5B8B0] border-2 border-[#9B2C20] text-[13.5px] font-extrabold text-[#9B2C20] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {pendingQueueCount > 0
                  ? `Not saved (${pendingQueueCount}) - Retry`
                  : 'Not saved - Retry'}
              </span>
            </button>
          ) : pendingQueueCount > 0 || honestStatus === 'queued' ? (
            <button
              type="button"
              data-testid="bt-honest-sync-chip"
              data-status="queued"
              onClick={() => void handleManualSyncClick()}
              title={
                lastError ||
                `${pendingQueueCount} change(s) stored safely on this device and waiting to sync.`
              }
              className="h-[34px] px-2.5 rounded-full bg-[#F7E2A0] border-2 border-[#9B2C20] text-[13.5px] font-extrabold text-[#9B2C20] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <CloudOff className="w-3.5 h-3.5 shrink-0" />
              <span>
                {pendingQueueCount}{' '}
                {pendingQueueCount === 1 ? 'change' : 'changes'} waiting to sync
              </span>
            </button>
          ) : (
            <span
              data-testid="bt-honest-sync-chip"
              data-status="saved"
              title={
                lastSavedAt
                  ? `Confirmed saved on server at ${new Date(lastSavedAt).toLocaleTimeString()}`
                  : 'Synced with server'
              }
              className="h-[34px] px-2.5 rounded-full bg-[#BFE3C0] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#2F6B3A] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5 stroke-[2.6] shrink-0" />
              <span>
                {lastSavedAt ? (
                  <>
                    Saved
                    <span className="hidden lg:inline">
                      {' '}
                      at {formatTimeHHMM(lastSavedAt)}
                    </span>
                  </>
                ) : (
                  'Synced'
                )}
              </span>
            </span>
          )}

          {/* Small Sync Icon Button (fixed size, transform-only spin while syncing) */}
          <button
            type="button"
            data-testid="bt-sync-now-btn"
            disabled={isManualSyncing || isLoadingBacktests}
            onClick={() => {
              if (isLive) setSyncClickCount((n) => n + 1);
              void handleManualSyncClick();
            }}
            title="Sync backtests with server now"
            aria-label="Sync backtests with server now"
            className="no-scale-active bt-sync-icon-btn w-[34px] h-[34px] min-w-[34px] min-h-[34px] rounded-xl bg-[#FFFBF2] hover:bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0 transition-colors duration-150"
          >
            <RefreshCw
              className={`w-4 h-4 live-refresh-icon ${
                isManualSyncing || honestStatus === 'saving'
                  ? 'bt-sync-spin'
                  : ''
              }`}
              style={
                isLive && !isManualSyncing && honestStatus !== 'saving'
                  ? { rotate: `${syncClickCount * 90}deg` }
                  : undefined
              }
            />
          </button>

          {/* Small Backup Menu Popover */}
          <div ref={backupMenuRef} className="relative shrink-0">
            <button
              type="button"
              data-testid="bt-backup-menu-btn"
              aria-haspopup="menu"
              aria-expanded={isBackupMenuOpen}
              onClick={() => setIsBackupMenuOpen((v) => !v)}
              title={backupAge.label}
              aria-label="Backup menu"
              className={`h-[34px] px-2 lg:px-2.5 rounded-xl border text-[13.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                backupAge.isStale
                  ? 'bg-[#F7E2A0] border-[#8B5E3C] text-[#5C3D2E]'
                  : 'bg-[#FFFBF2] hover:bg-[#E2DCEB] border-[#8B5E3C] text-[#5C3D2E]'
              }`}
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Backup</span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>

            {isBackupMenuOpen && (
              <div
                role="menu"
                data-testid="bt-backup-menu-popover"
                style={{ zIndex: Z_INDEX.popover }}
                className="overlay-popover-surface absolute right-0 mt-2.5 w-[278px] p-2 rounded-xl flex flex-col gap-1.5"
              >
                <div
                  aria-hidden="true"
                  className="absolute -top-[7px] right-5 w-3 h-3 rotate-45 bg-[#FFFBF2] border-l-2 border-t-2 border-[#5C3D2E]"
                />
                <div
                  data-testid="bt-backup-age-pill"
                  className={`relative z-10 px-2.5 py-1.5 rounded-lg border border-[#8B5E3C] text-[13.5px] font-extrabold ${
                    backupAge.isStale
                      ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                      : 'bg-[#BFE3C0]/80 text-[#2F6B3A]'
                  }`}
                >
                  {backupAge.label}
                  {backupAge.isStale && ' (back up recommended)'}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bt-backup-export-json"
                  onClick={() => void handleExportBacktestJson()}
                  className="relative z-10 w-full px-3 py-2 rounded-lg bg-[#FFFDF7] hover:bg-[#E2DCEB]/70 border border-[#8B5E3C]/60 text-left text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Export backtest data (JSON)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bt-backup-export-zip"
                  disabled={isZippingCharts}
                  onClick={() => void handleDownloadBacktestZip()}
                  className="relative z-10 w-full px-3 py-2 rounded-lg bg-[#FFFDF7] hover:bg-[#F2D29B]/70 border border-[#8B5E3C]/60 text-left text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Archive className="w-4 h-4 shrink-0" />
                  <span>
                    {isZippingCharts
                      ? 'Building charts ZIP...'
                      : 'Download backtest charts (ZIP)'}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="bt-backup-restore-json"
                  onClick={() => {
                    setIsBackupMenuOpen(false);
                    setIsRestoreOpen(true);
                  }}
                  className="relative z-10 w-full px-3 py-2 rounded-lg bg-[#E2DCEB]/65 hover:bg-[#E2DCEB] border border-[#8B5E3C]/60 text-left text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>Restore from backup (JSON)</span>
                </button>
              </div>
            )}
          </div>

          {/* Integrated lavender PRACTICE MODE chip */}
          <span
            data-testid="backtest-practice-chip"
            title="PRACTICE MODE - not counted in journal stats"
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] text-[13.5px] lg:text-[14px] font-extrabold text-[#5C3D2E] whitespace-nowrap shrink-0"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[#5C3D2E] shrink-0" />
            <span>
              PRACTICE MODE
              <span className="hidden xl:inline">
                {' '}
                - not counted in journal stats
              </span>
            </span>
          </span>
        </div>
      </div>

      {/* Prominent Error Banner (if cloud load/save failed — NEVER hidden; Compare tab renders its own integrated retry banner) */}
      {loadError && subTab !== 'compare' && (
        <div
          data-testid="backtest-load-error"
          className="shrink-0 px-3 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 text-[15px] font-extrabold text-[#9B2C20]"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{loadError}</span>
          </span>
          <button
            type="button"
            onClick={() => void handleManualSyncClick()}
            className="h-[34px] px-3 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* SUB-TAB BODY — show skeleton ONLY on very first load, NEVER on silent/manual refresh */}
      <div
        key={subTab}
        className="backtest-subtab-body live-subtab-enter flex-1 min-h-0 overflow-hidden"
      >
        {isLoadingBacktests && !hasLoadedBacktestsOnce && subTab !== 'compare' ? (
          subTab === 'days' ? (
            <div className="paper-sheet h-full flex flex-col overflow-hidden">
              <div className="h-[48px] shrink-0 bg-[#E2DCEB] border-b-2 border-[#8B5E3C]" />
              <div className="h-[56px] shrink-0 bg-[#FFFBF2] border-b border-[#8B5E3C]/65" />
              <div className="p-3 space-y-2 animate-pulse">
                <div className="h-[34px] rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]/25" />
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-[64px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]/35"
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-8 paper-sheet p-4 space-y-3 animate-pulse">
                <div className="h-10 rounded-xl bg-[#E2DCEB]/70 border border-[#8B5E3C]/35" />
                <div className="h-28 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/35" />
                <div className="h-28 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/35" />
              </div>
              <div className="lg:col-span-4 paper-sheet p-4 space-y-3 animate-pulse">
                <div className="h-10 rounded-xl bg-[#E2DCEB]/70 border border-[#8B5E3C]/35" />
                <div className="h-24 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/35" />
                <div className="h-28 rounded-xl bg-[#E2DCEB]/45 border border-[#8B5E3C]/35" />
              </div>
            </div>
          )
        ) : (
          <>
            {subTab === 'log' && (
              <BacktestLogTab
                userId={userId}
                selectedDate={selectedDate}
                onSelectDate={handleSelectLogDate}
                selectedSymbol={selectedSymbol}
                onSelectSymbol={handleSelectLogSymbol}
                selectedAttemptId={selectedAttemptId}
                onSelectAttemptId={setSelectedAttemptId}
                record={activeRecord}
                backtestsMap={backtestsMap}
                settings={settings}
                onUpdateBacktestSettings={handleUpdateBacktestSettings}
                onCreateAttempt={onCreateAttempt}
                onUpdateAttemptMeta={onUpdateAttemptMeta}
                onMarkAttemptNoTrade={onMarkAttemptNoTrade}
                onUnmarkAttemptNoTrade={onUnmarkAttemptNoTrade}
                onAddTrade={onAddTrade}
                onUpdateTrade={onUpdateTrade}
                onDeleteTrade={onDeleteTrade}
                onDeleteAttempt={onDeleteAttempt}
                deletingAttemptIds={deletingAttemptIds}
                deletingTradeIds={deletingTradeIds}
                fadingOutTradeIds={fadingOutTradeIds}
                onMoveTrade={onMoveTrade}
                onOpenViewer={handleOpenAttemptViewer}
                onDraftNotesDirtyChange={onDraftNotesDirtyChange}
                onNotify={onNotify}
              />
            )}

            {subTab === 'days' && (
              <BacktestDaysTab
                backtestsMap={backtestsMap}
                daysMap={daysMap}
                expandedKeys={expandedDayKeys}
                onToggleExpandKey={handleToggleExpandDayKey}
                deletingDayKeys={deletingDayKeys}
                deletingAttemptIds={deletingAttemptIds}
                fadingOutDayKeys={fadingOutDayKeys}
                fadingOutAttemptIds={fadingOutAttemptIds}
                onOpenDayInLog={handleOpenDayInLog}
                onMarkNoTrade={onMarkAttemptNoTrade}
                onUnmarkNoTrade={onUnmarkAttemptNoTrade}
                onDeleteDay={onDeleteBacktestDay}
                onDeleteAttempt={onDeleteAttempt}
                onNotify={onNotify}
              />
            )}

            {subTab === 'compare' && (
              <BacktestCompareTab
                backtestsMap={backtestsMap}
                daysMap={daysMap}
                settings={settings}
                initialDate={selectedDate}
                initialSymbol={selectedSymbol}
                deletingAttemptIds={deletingAttemptIds}
                isLoading={isLoadingBacktests && !hasLoadedBacktestsOnce}
                loadError={loadError}
                onRetryLoad={() => void handleManualSyncClick()}
                onDeleteAttempt={onDeleteAttempt}
                onAddAnotherAttempt={handleAddAnotherAttemptFromCompare}
                onOpenViewerItems={handleOpenViewerItemsFromCompare}
                onNotify={onNotify}
              />
            )}

            {subTab === 'stats' && (
              <Suspense
                fallback={
                  <div className="paper-sheet h-full p-4 space-y-3 animate-pulse">
                    <div className="h-12 rounded-xl bg-[#E2DCEB]/70 border border-[#8B5E3C]/35" />
                    <div className="grid grid-cols-2 lg:grid-cols-6 gap-2">
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-16 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/35"
                        />
                      ))}
                    </div>
                  </div>
                }
              >
                <LazyBacktestStatsTab
                  backtestsMap={backtestsMap}
                  onGoToLog={handleGoToLog}
                  onOpenViewerItems={handleOpenViewerItemsFromCompare}
                />
              </Suspense>
            )}
          </>
        )}
      </div>

      {/* Shared In-App Chart Viewer Modal (reused, never opens charts in new window) */}
      {viewerState.isOpen && (
        <Suspense fallback={null}>
          <LazyChartViewerModal
            isOpen={viewerState.isOpen}
            day={
              viewerState.isReadOnlyJournal && daysMap[viewerState.dateIso]
                ? daysMap[viewerState.dateIso]
                : viewerDummyDay
            }
            customItems={viewerState.items}
            settings={settings}
            initialTradeId={viewerState.initialTradeId}
            initialSlot={viewerState.initialSlot}
            isPracticeMode={!viewerState.isReadOnlyJournal}
            onClose={() =>
              setViewerState((prev) => ({ ...prev, isOpen: false }))
            }
            onUpdateTrade={handleUpdateViewerTrade}
          />
        </Suspense>
      )}
      {/* Restore from Backup JSON Preview Modal */}
      <BacktestRestoreModal
        isOpen={isRestoreOpen}
        onClose={() => setIsRestoreOpen(false)}
        onImportRecords={onImportBacktests}
        onNotify={onNotify}
      />
    </div>
  );
};

export default BacktestPage;
