import React, { useState, useMemo, useCallback, Suspense } from 'react';
import {
  FlaskConical,
  ClipboardEdit,
  CalendarDays,
  GitCompareArrows,
  BarChart3,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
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
  BacktestSettings,
  DEFAULT_BACKTEST_SETTINGS,
} from '../types/settings';
import { TradeChartSlot, TradeEntry } from '../types/trade';
import { SyncStatus } from '../hooks/useTrades';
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

export interface BacktestPageProps {
  userId: string;
  effectiveLayout?: EffectiveLayout;
  backtestsMap: Record<string, BacktestRecord>;
  isLoadingBacktests: boolean;
  backtestSyncStatus: SyncStatus;
  loadError: string | null;
  onRetryLoad: () => void;
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  onUpdateSettings: (patch: Partial<AccountSettings>) => void;
  onCreateAttempt: (
    dateIso: string,
    symbol: string,
    opts?: { label?: string; learnedSince?: string }
  ) => BacktestAttempt;
  onAddTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string | null,
    payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string }
  ) => { attemptId: string; trade: BacktestTrade };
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
  ) => void;
  onDeleteAttempt: (dateIso: string, symbol: string, attemptId: string) => void;
  onDeleteBacktestDay: (dateIso: string, symbol: string) => void;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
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

export const BacktestPage: React.FC<BacktestPageProps> = ({
  userId,
  backtestsMap,
  isLoadingBacktests,
  backtestSyncStatus,
  loadError,
  onRetryLoad,
  daysMap,
  settings,
  onUpdateSettings,
  onCreateAttempt,
  onAddTrade,
  onUpdateTrade,
  onDeleteTrade,
  onDeleteAttempt,
  onDeleteBacktestDay,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<BacktestSubTabId>(
    () => rememberedBacktestSubTab
  );

  const btSettings: BacktestSettings = useMemo(
    () => ({
      ...DEFAULT_BACKTEST_SETTINGS,
      ...(settings.backtestSettings || {}),
      setups:
        settings.backtestSettings?.setups &&
        settings.backtestSettings.setups.length > 0
          ? settings.backtestSettings.setups
          : DEFAULT_BACKTEST_SETTINGS.setups,
    }),
    [settings.backtestSettings]
  );

  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getTodayDateISO()
  );
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() =>
    normalizeBacktestSymbol(btSettings.lastPair || 'XAUUSD')
  );
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    null
  );

  const handleSelectSubTab = useCallback((next: BacktestSubTabId) => {
    rememberedBacktestSubTab = next;
    setSubTab(next);
  }, []);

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
      className="backtest-page-shell h-full min-h-0"
    >
      {/* FIXED 36px PRACTICE MODE BANNER (lavender, single line, never wraps) */}
      <div
        data-testid="backtest-practice-banner"
        className="h-[36px] min-h-[36px] max-h-[36px] shrink-0 px-3 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 overflow-hidden"
      >
        <div className="flex items-center gap-2 min-w-0">
          <FlaskConical className="w-4 h-4 text-[#5C3D2E] shrink-0" />
          <span className="text-[14.5px] sm:text-[15.5px] font-extrabold text-[#5C3D2E] whitespace-nowrap truncate">
            PRACTICE MODE - not real money, not counted in your journal stats
          </span>
        </div>
      </div>

      {/* FIXED 48px SUB-TAB ROW (sticky on tablet) */}
      <div
        data-testid="backtest-subtabs-bar"
        className="backtest-subtabs-sticky-row h-[48px] min-h-[48px] shrink-0 px-2 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex items-center justify-between gap-2"
      >
        <div
          role="tablist"
          aria-label="Backtest sections"
          className="flex items-center gap-1.5"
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
                className={`touch-btn h-[38px] px-3 sm:px-4 rounded-xl font-heading text-[15px] sm:text-[16px] font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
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
        </div>

        <span className="hidden md:inline-block text-[14.5px] font-extrabold text-[#8B5E3C] whitespace-nowrap pr-1">
          MT5 Replay Practice Lab
        </span>
      </div>

      {/* Calm Inline Error Banner (if cloud load failed) */}
      {loadError && (
        <div
          data-testid="backtest-load-error"
          className="shrink-0 px-3 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 text-[15px] font-extrabold text-[#9B2C20]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </span>
          <button
            type="button"
            onClick={onRetryLoad}
            className="h-[34px] px-3 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* SUB-TAB BODY */}
      <div className="backtest-subtab-body flex-1 min-h-0 overflow-hidden">
        {isLoadingBacktests ? (
          <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-5 paper-sheet p-4 space-y-3 animate-pulse">
              <div className="h-10 rounded-xl bg-[#E2DCEB]/70 border border-[#8B5E3C]/35" />
              <div className="h-14 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/35" />
              <div className="h-24 rounded-xl bg-[#E2DCEB]/50 border border-[#8B5E3C]/35" />
              <div className="h-12 rounded-xl bg-[#E2DCEB]/70 border border-[#8B5E3C]/35" />
            </div>
            <div className="lg:col-span-7 paper-sheet p-4 space-y-3 animate-pulse">
              <div className="h-10 rounded-xl bg-[#E2DCEB]/70 border border-[#8B5E3C]/35" />
              <div className="h-28 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/35" />
              <div className="h-28 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/35" />
            </div>
          </div>
        ) : (
          <>
            {subTab === 'log' && (
              <BacktestLogTab
                userId={userId}
                selectedDate={selectedDate}
                onSelectDate={(d) => {
                  setSelectedDate(d);
                  setSelectedAttemptId(null);
                }}
                selectedSymbol={selectedSymbol}
                onSelectSymbol={(s) => {
                  setSelectedSymbol(s);
                  setSelectedAttemptId(null);
                }}
                selectedAttemptId={selectedAttemptId}
                onSelectAttemptId={setSelectedAttemptId}
                record={activeRecord}
                settings={settings}
                backtestSyncStatus={backtestSyncStatus}
                onUpdateBacktestSettings={handleUpdateBacktestSettings}
                onCreateAttempt={onCreateAttempt}
                onAddTrade={onAddTrade}
                onUpdateTrade={onUpdateTrade}
                onDeleteTrade={onDeleteTrade}
                onOpenViewer={handleOpenAttemptViewer}
                onNotify={onNotify}
              />
            )}

            {subTab === 'days' && (
              <BacktestDaysTab
                backtestsMap={backtestsMap}
                daysMap={daysMap}
                onOpenDayInLog={(dateIso, symbol, attemptId) => {
                  setSelectedDate(dateIso);
                  setSelectedSymbol(normalizeBacktestSymbol(symbol));
                  setSelectedAttemptId(attemptId || null);
                  handleSelectSubTab('log');
                }}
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
                onAddAnotherAttempt={(dateIso, symbol) => {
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
                }}
                onOpenViewerItems={(params) => {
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
                }}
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
                  onGoToLog={() => handleSelectSubTab('log')}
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
    </div>
  );
};

export default BacktestPage;
