import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ChevronDown,
  Download,
  Archive,
  Upload,
  RotateCcw,
  AlertTriangle,
  FileImage,
  Link2,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { isSupabaseConfigured } from '../../lib/supabaseClient';
import { BacktestRecord } from '../../types/backtest';
import { TradeChartSlot } from '../../types/trade';
import {
  BacktestStorageFileInfo,
  hasUnsyncedLocalBacktestData,
  listOrphanBacktestStorageFiles,
} from '../../utils/backtestDiagnostics';
import {
  collectDeviceAndServerBacktests,
  exportBacktestDataJson,
  formatLastBackupAge,
} from '../../utils/backtestBackup';
import {
  downloadBacktestChartsZip,
  removeChartFilesFromStorage,
} from '../../utils/chartStorage';
import { BacktestImportSummary } from '../../hooks/useBacktests';
import { ChartImageSurface } from '../ChartThumbnail';
import { Overlay, OverlayHeader } from '../Overlay';
import { BacktestRestoreModal } from './BacktestRestoreModal';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';

export interface BacktestDataAndBackupSectionProps {
  userId?: string | null;
  backtestsMap?: Record<string, BacktestRecord>;
  lastSavedAt?: string | null;
  lastError?: string | null;
  lastBackupAt?: string | null;
  queuedChangesCount?: number;
  onRelinkOrphanChart?: (params: {
    dateIso: string;
    symbol: string;
    attemptId: string;
    tradeId: string;
    slot: TradeChartSlot;
    imagePath: string;
    sizeBytes?: number | null;
  }) => Promise<{ ok: boolean; errorText?: string }>;
  onImportBacktests?: (
    records: BacktestRecord[]
  ) => Promise<BacktestImportSummary>;
  onFlushQueue?: () => Promise<unknown>;
  onRecordBackupTime?: (iso: string) => void;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

function formatTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '—';
  }
}

export const BacktestDataAndBackupSection: React.FC<
  BacktestDataAndBackupSectionProps
> = ({
  userId,
  backtestsMap = {},
  lastSavedAt,
  lastError,
  lastBackupAt,
  queuedChangesCount = 0,
  onRelinkOrphanChart,
  onImportBacktests,
  onFlushQueue,
  onRecordBackupTime,
  onNotify,
}) => {
  // Collapsed by default
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [orphanFiles, setOrphanFiles] = useState<BacktestStorageFileInfo[]>([]);
  const [isOrphansDismissed, setIsOrphansDismissed] = useState<boolean>(false);
  const [isReviewModalOpen, setIsReviewModalOpen] = useState<boolean>(false);
  const [previewOrphan, setPreviewOrphan] =
    useState<BacktestStorageFileInfo | null>(null);
  const [pendingDeleteOrphan, setPendingDeleteOrphan] =
    useState<BacktestStorageFileInfo | null>(null);
  const [deletingOrphanPath, setDeletingOrphanPath] = useState<string | null>(
    null
  );

  // Link-to-trade modal state
  const [relinkFile, setRelinkFile] = useState<BacktestStorageFileInfo | null>(
    null
  );
  const [targetRowKey, setTargetRowKey] = useState<string>('');
  const [targetAttemptId, setTargetAttemptId] = useState<string>('');
  const [targetTradeId, setTargetTradeId] = useState<string>('');
  const [targetSlot, setTargetSlot] = useState<TradeChartSlot>('entry');
  const [isRelinking, setIsRelinking] = useState<boolean>(false);

  const [isZippingBacktestCharts, setIsZippingBacktestCharts] =
    useState<boolean>(false);
  const [isRestoreOpen, setIsRestoreOpen] = useState<boolean>(false);
  const [isRecovering, setIsRecovering] = useState<boolean>(false);

  const summary = useMemo(() => {
    const records = Object.values(backtestsMap || {}).filter(
      (rec) => (rec.data?.attempts?.length || 0) > 0
    );
    let tradesCount = 0;
    let chartsCount = 0;
    let latestUpdated: string | null = lastSavedAt || null;

    for (const rec of records) {
      if (
        rec.updated_at &&
        (!latestUpdated || rec.updated_at > latestUpdated)
      ) {
        latestUpdated = rec.updated_at;
      }
      for (const att of rec.data?.attempts || []) {
        const trades = Array.isArray(att.trades) ? att.trades : [];
        tradesCount += trades.length;
        for (const tr of trades) {
          chartsCount += Array.isArray(tr.charts) ? tr.charts.length : 0;
        }
      }
    }

    return {
      daysCount: records.length,
      tradesCount,
      chartsCount,
      latestSaveIso: lastSavedAt || latestUpdated,
    };
  }, [backtestsMap, lastSavedAt]);

  const backupAge = useMemo(
    () => formatLastBackupAge(lastBackupAt),
    [lastBackupAt]
  );

  const hasUnsyncedLocal = useMemo(
    () =>
      hasUnsyncedLocalBacktestData(userId, backtestsMap, queuedChangesCount),
    [userId, backtestsMap, queuedChangesCount]
  );

  // Check for unlinked chart files quietly in background (read-only)
  const refreshOrphans = useCallback(async () => {
    if (!userId) {
      setOrphanFiles([]);
      return;
    }
    const res = await listOrphanBacktestStorageFiles(userId, backtestsMap);
    setOrphanFiles(res.orphans);
  }, [userId, backtestsMap]);

  useEffect(() => {
    void refreshOrphans();
  }, [refreshOrphans]);

  const isConnected = isSupabaseConfigured && !lastError;
  const lastSaveLabel = formatTimeShort(summary.latestSaveIso);

  // Available days -> attempts -> trades for Link to trade modal
  const availableRows = useMemo(() => {
    return Object.entries(backtestsMap)
      .filter(([, rec]) =>
        (rec.data?.attempts || []).some((a) => (a.trades || []).length > 0)
      )
      .sort((a, b) => b[1].date.localeCompare(a[1].date));
  }, [backtestsMap]);

  const selectedRowRecord = targetRowKey
    ? backtestsMap[targetRowKey]
    : undefined;
  const availableAttempts = useMemo(
    () =>
      (selectedRowRecord?.data?.attempts || []).filter(
        (a) => (a.trades || []).length > 0
      ),
    [selectedRowRecord]
  );
  const selectedAttempt = availableAttempts.find(
    (a) => a.id === targetAttemptId
  );
  const availableTrades = useMemo(
    () => selectedAttempt?.trades || [],
    [selectedAttempt]
  );

  const openRelinkModal = (file: BacktestStorageFileInfo) => {
    setRelinkFile(file);
    const matching =
      (file.dateHint &&
        availableRows.find(([, r]) => r.date === file.dateHint)) ||
      availableRows[0];
    if (matching) {
      const [rowKey, rec] = matching;
      setTargetRowKey(rowKey);
      const firstAtt = (rec.data?.attempts || []).find(
        (a) => (a.trades || []).length > 0
      );
      setTargetAttemptId(firstAtt?.id || '');
      setTargetTradeId(firstAtt?.trades?.[0]?.id || '');
    } else {
      setTargetRowKey('');
      setTargetAttemptId('');
      setTargetTradeId('');
    }
    if (file.name.includes('-result-')) setTargetSlot('result');
    else if (file.name.includes('-extra-')) setTargetSlot('extra');
    else setTargetSlot('entry');
  };

  const handleConfirmRelink = async () => {
    if (!relinkFile || !onRelinkOrphanChart) return;
    const rec = targetRowKey ? backtestsMap[targetRowKey] : undefined;
    if (!rec || !targetAttemptId || !targetTradeId) {
      onNotify?.('Pick a day, attempt, and trade first.', 'warning');
      return;
    }
    setIsRelinking(true);
    try {
      const res = await onRelinkOrphanChart({
        dateIso: rec.date,
        symbol: rec.symbol,
        attemptId: targetAttemptId,
        tradeId: targetTradeId,
        slot: targetSlot,
        imagePath: relinkFile.path,
        sizeBytes: relinkFile.sizeBytes,
      });
      if (res.ok) {
        onNotify?.(
          `Linked chart to ${rec.date} (${rec.symbol}) — ${targetSlot} slot.`,
          'success'
        );
        setOrphanFiles((prev) =>
          prev.filter((f) => f.path !== relinkFile.path)
        );
        setRelinkFile(null);
      } else {
        onNotify?.(res.errorText || 'Failed to link chart.', 'error');
      }
    } finally {
      setIsRelinking(false);
    }
  };

  const handleConfirmDeleteOrphan = async () => {
    if (!pendingDeleteOrphan) return;
    const target = pendingDeleteOrphan;
    setPendingDeleteOrphan(null);
    setDeletingOrphanPath(target.path);
    try {
      await removeChartFilesFromStorage([target.path]);
      setOrphanFiles((prev) => prev.filter((f) => f.path !== target.path));
      onNotify?.('Unlinked chart file deleted permanently.', 'info');
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Failed to delete chart file.',
        'error'
      );
    } finally {
      setDeletingOrphanPath(null);
    }
  };

  const handleExportJson = async () => {
    if (!userId) return;
    const res = await exportBacktestDataJson(userId, backtestsMap);
    onRecordBackupTime?.(new Date().toISOString());
    onNotify?.(
      `Exported ${res.daysCount} backtest day(s) & ${res.tradesCount} trade(s) to JSON.`,
      'success'
    );
  };

  const handleDownloadChartsZip = async () => {
    if (isZippingBacktestCharts) return;
    setIsZippingBacktestCharts(true);
    try {
      const res = await downloadBacktestChartsZip(backtestsMap);
      if (res.count === 0) {
        onNotify?.('No uploaded backtest chart images to zip yet.', 'info');
      } else {
        onRecordBackupTime?.(new Date().toISOString());
        onNotify?.(
          `Downloaded ${res.count} backtest chart(s) in ZIP.`,
          'success'
        );
      }
    } catch {
      onNotify?.('Failed to build backtest charts ZIP.', 'error');
    } finally {
      setIsZippingBacktestCharts(false);
    }
  };

  const handleRecoverLocalData = async () => {
    if (!userId || !onImportBacktests || isRecovering) return;
    setIsRecovering(true);
    try {
      const combined = await collectDeviceAndServerBacktests(userId, {});
      const records = Object.values(combined).filter(
        (r) => (r.data?.attempts?.length || 0) > 0
      );
      if (onFlushQueue) {
        await onFlushQueue();
      }
      if (records.length === 0) {
        onNotify?.('Everything on this device already matches the server.', 'info');
        return;
      }
      const res = await onImportBacktests(records);
      if (res.errors.length === 0) {
        onNotify?.(
          `Recovered ${res.daysSynced} day(s): +${res.attemptsAdded} attempt(s), +${res.tradesAdded} trade(s).`,
          'success'
        );
      } else {
        onNotify?.(`Recovery error: ${res.errors[0]}`, 'error');
      }
    } finally {
      setIsRecovering(false);
    }
  };

  const visibleOrphans = isOrphansDismissed ? [] : orphanFiles;

  return (
    <div
      data-testid="bt-data-backup-section"
      className="rounded-xl border-2 border-[#8B5E3C] bg-[#FFFDF7] overflow-hidden"
    >
      {/* Collapsed one-line header button */}
      <button
        type="button"
        data-testid="bt-data-backup-toggle"
        aria-expanded={isOpen}
        aria-controls="bt-data-backup-panel"
        onClick={() => setIsOpen((v) => !v)}
        className="no-scale-active w-full min-h-[52px] px-3.5 py-2.5 bg-[#FFFBF2] hover:bg-[#E2DCEB]/45 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer transition-colors duration-150"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-heading text-[16px] font-bold text-[#5C3D2E] whitespace-nowrap">
            Data and backup
          </span>
          <span
            data-testid="bt-data-backup-summary"
            className="text-[14px] font-bold text-[#5C3D2E] inline-flex flex-wrap items-center gap-1.5"
          >
            <span
              className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12.5px] font-extrabold ${
                isConnected
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : 'bg-[#F5B8B0] text-[#9B2C20]'
              }`}
            >
              {isConnected ? 'Connected' : 'Error'}
            </span>
            <span className="tabular-nums">
              · {summary.daysCount} {summary.daysCount === 1 ? 'day' : 'days'} ·{' '}
              {summary.tradesCount}{' '}
              {summary.tradesCount === 1 ? 'trade' : 'trades'} · Last save{' '}
              {lastSaveLabel} ·{' '}
              <span
                className={
                  backupAge.isStale
                    ? 'px-1.5 py-0.5 rounded bg-[#F7E2A0] text-[#5C3D2E]'
                    : ''
                }
              >
                {backupAge.label}
              </span>
            </span>
          </span>
        </div>

        <ChevronDown
          className={`bt-chevron-rotate w-5 h-5 text-[#5C3D2E] shrink-0 transition-transform duration-200 ease-out ${
            isOpen ? 'rotate-180' : 'rotate-0'
          }`}
        />
      </button>

      {/* Expanded details (clean, minimal — zero host/user id/rows table/temp diagnostics) */}
      {isOpen && (
        <div
          id="bt-data-backup-panel"
          data-testid="bt-data-backup-body"
          className="bt-drawer-enter p-3.5 border-t border-[#8B5E3C]/60 bg-[#FFFDF7] space-y-3"
        >
          {/* Compact live numbers */}
          <div className="flex flex-wrap items-center gap-2 text-[14.5px] font-extrabold text-[#5C3D2E] tabular-nums">
            <span className="px-2.5 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]">
              {summary.daysCount} {summary.daysCount === 1 ? 'day' : 'days'}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]">
              {summary.tradesCount}{' '}
              {summary.tradesCount === 1 ? 'trade' : 'trades'}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]">
              {summary.chartsCount}{' '}
              {summary.chartsCount === 1 ? 'chart' : 'charts'}
            </span>
            <span
              data-testid="bt-unsynced-changes-pill"
              className={`px-2.5 py-1 rounded-lg border border-[#8B5E3C] ${
                queuedChangesCount > 0
                  ? 'bg-[#F7E2A0] text-[#9B2C20]'
                  : 'bg-[#FFFBF2] text-[#5C3D2E]'
              }`}
            >
              Unsynced changes: {queuedChangesCount}
            </span>
            <span
              data-testid="bt-last-backup-pill"
              className={`px-2.5 py-1 rounded-lg border border-[#8B5E3C] ${
                backupAge.isStale
                  ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                  : 'bg-[#BFE3C0]/80 text-[#2F6B3A]'
              }`}
            >
              {backupAge.label}
              {backupAge.isStale && ' (back up recommended)'}
            </span>
          </div>

          {/* Real sync error line if present */}
          {lastError && (
            <div className="p-2.5 rounded-xl bg-[#F5B8B0] border-2 border-[#9B2C20] flex flex-wrap items-center justify-between gap-2 text-[14px] font-extrabold text-[#9B2C20]">
              <span className="break-words">{lastError}</span>
              {onFlushQueue && (
                <button
                  type="button"
                  onClick={() => void onFlushQueue()}
                  className="no-scale-active h-[36px] px-3 rounded-lg bg-[#FFFDF7] border border-[#5C3D2E] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          {/* 3 Backup / Restore buttons (+ conditional Recover local data ONLY when unsynced local data exists) */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="bt-settings-export-json"
              onClick={() => void handleExportJson()}
              className="touch-btn h-[42px] px-3.5 rounded-xl bg-[#BFE3C0] hover:bg-[#B0DAB2] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#2F6B3A] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Export (JSON)</span>
            </button>

            <button
              type="button"
              data-testid="bt-settings-export-zip"
              disabled={isZippingBacktestCharts}
              onClick={() => void handleDownloadChartsZip()}
              className="touch-btn h-[42px] px-3.5 rounded-xl bg-[#F2D29B] hover:bg-[#EBC47F] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Archive className="w-4 h-4" />
              <span>
                {isZippingBacktestCharts
                  ? 'Building ZIP...'
                  : 'Download charts (ZIP)'}
              </span>
            </button>

            <button
              type="button"
              data-testid="bt-settings-restore-json"
              onClick={() => setIsRestoreOpen(true)}
              className="touch-btn h-[42px] px-3.5 rounded-xl bg-[#E2DCEB] hover:bg-[#D5CCE4] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>Restore from backup (JSON)</span>
            </button>

            {hasUnsyncedLocal && onImportBacktests && (
              <button
                type="button"
                data-testid="bt-recover-local-btn"
                disabled={isRecovering}
                onClick={() => void handleRecoverLocalData()}
                className="touch-btn h-[42px] px-3.5 rounded-xl bg-[#F7E2A0] hover:bg-[#F2D29B] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>
                  {isRecovering ? 'Recovering...' : 'Recover local data'}
                </span>
              </button>
            )}
          </div>

          {/* Unlinked chart files: NOTHING when 0; ONE small yellow line when > 0 */}
          {visibleOrphans.length > 0 && (
            <div
              data-testid="bt-orphan-summary-line"
              className="px-3 py-2 rounded-xl bg-[#F7E2A0]/85 border border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 text-[14px] font-extrabold text-[#5C3D2E]"
            >
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                <span>
                  {visibleOrphans.length} unlinked chart{' '}
                  {visibleOrphans.length === 1 ? 'file' : 'files'}
                </span>
              </span>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="bt-orphan-review-btn"
                  onClick={() => setIsReviewModalOpen(true)}
                  className="no-scale-active h-[34px] px-3 rounded-lg bg-[#FFFDF7] hover:bg-[#E2DCEB] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] cursor-pointer transition-colors"
                >
                  Review
                </button>
                <button
                  type="button"
                  data-testid="bt-orphan-dismiss-btn"
                  onClick={() => setIsOrphansDismissed(true)}
                  className="no-scale-active h-[34px] px-3 rounded-lg bg-transparent hover:bg-[#FFFDF7]/70 border border-[#8B5E3C]/70 text-[13.5px] font-bold text-[#5C3D2E] cursor-pointer transition-colors"
                >
                  Dismiss for now
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Restore from Backup JSON Modal */}
      {onImportBacktests && (
        <BacktestRestoreModal
          isOpen={isRestoreOpen}
          onClose={() => setIsRestoreOpen(false)}
          onImportRecords={onImportBacktests}
          onNotify={onNotify}
        />
      )}

      {/* Review Unlinked Chart Files Overlay */}
      <Overlay
        isOpen={isReviewModalOpen}
        onClose={() => setIsReviewModalOpen(false)}
        ariaLabel="Review unlinked chart files"
        testId="bt-orphan-review-modal"
        closeOnScrimClick={true}
        surfaceClassName="max-w-[760px] max-h-[85dvh]"
      >
        <OverlayHeader
          title={`Unlinked chart files (${orphanFiles.length})`}
          subtitle="Link a chart back to a trade or remove files you no longer need."
          icon={<FileImage className="w-5 h-5" />}
          practiceStripe={true}
          onClose={() => setIsReviewModalOpen(false)}
        />

        <div className="p-4 panel-scroll flex-1 min-h-0 space-y-2.5 bg-[#FFFDF7]">
          {orphanFiles.length === 0 ? (
            <div className="p-6 text-center rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]/60 text-[15px] font-bold text-[#5C3D2E]">
              All backtest chart files are linked.
            </div>
          ) : (
            orphanFiles.map((file) => {
              const isDeletingThis = deletingOrphanPath === file.path;
              return (
                <div
                  key={file.path}
                  className={`p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-opacity duration-150 ${
                    isDeletingThis ? 'opacity-45 pointer-events-none' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {/* Clicking thumbnail opens in-app preview overlay — NEVER a new browser tab */}
                    <button
                      type="button"
                      onClick={() => setPreviewOrphan(file)}
                      title="Preview chart image"
                      aria-label={`Preview ${file.name}`}
                      className="no-scale-active w-[124px] h-[78px] rounded-xl overflow-hidden border-2 border-[#8B5E3C] bg-[#FFFDF7] shrink-0 cursor-pointer"
                    >
                      <ChartImageSurface
                        variant="thumb"
                        chart={{
                          slot: 'entry',
                          type: 'upload',
                          imagePath: file.path,
                          addedAt: file.createdAt || new Date().toISOString(),
                        }}
                        imgClassName="w-full h-full object-cover"
                      />
                    </button>

                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[15px] font-extrabold text-[#5C3D2E] truncate">
                        {file.dateHint
                          ? `Date hint: ${file.dateHint}`
                          : 'Backtest chart'}
                      </div>
                      <div className="text-[13.5px] font-bold text-[#8B5E3C] truncate">
                        {file.name}
                      </div>
                      {file.createdAt && (
                        <div className="text-[13px] font-bold text-[#8B5E3C]">
                          Uploaded {file.createdAt.slice(0, 10)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {onRelinkOrphanChart && availableRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openRelinkModal(file)}
                        className="no-scale-active h-[40px] px-3 rounded-xl bg-[#E2DCEB] hover:bg-[#D5CCE4] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Link2 className="w-4 h-4" />
                        <span>Link to trade</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setPendingDeleteOrphan(file)}
                      className="no-scale-active h-[40px] px-3 rounded-xl bg-[#F8D0CC] hover:bg-[#F5B8B0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#9B2C20] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Delete file</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </Overlay>

      {/* In-App Full Preview for Orphan Chart (never opens in new browser tab) */}
      <Overlay
        isOpen={Boolean(previewOrphan)}
        onClose={() => setPreviewOrphan(null)}
        ariaLabel="Chart preview"
        variant="viewer"
        layer="confirm"
        nested={true}
        closeOnScrimClick={true}
        surfaceClassName="max-w-[960px] max-h-[88dvh]"
      >
        <OverlayHeader
          title={previewOrphan?.name || 'Chart preview'}
          practiceStripe={true}
          onClose={() => setPreviewOrphan(null)}
        />
        {previewOrphan && (
          <div className="p-3 bg-[#FFFBF2] flex items-center justify-center max-h-[76dvh] overflow-auto">
            <ChartImageSurface
              variant="viewer"
              chart={{
                slot: 'entry',
                type: 'upload',
                imagePath: previewOrphan.path,
                addedAt: previewOrphan.createdAt || new Date().toISOString(),
              }}
              imgClassName="max-w-full max-h-[70dvh] rounded-xl border border-[#8B5E3C] object-contain"
            />
          </div>
        )}
      </Overlay>

      {/* Link Orphan Chart to Trade Modal */}
      <Overlay
        isOpen={Boolean(relinkFile)}
        onClose={() => setRelinkFile(null)}
        ariaLabel="Link chart to trade"
        layer="confirm"
        nested={true}
        closeOnScrimClick={false}
        surfaceClassName="max-w-[500px]"
      >
        <OverlayHeader
          title="Link to trade"
          icon={<Link2 className="w-5 h-5" />}
          practiceStripe={true}
          onClose={() => setRelinkFile(null)}
        />

        <div className="p-4 space-y-3 bg-[#FFFDF7]">
          <div className="space-y-1">
            <label className="block text-[14px] font-extrabold text-[#5C3D2E]">
              Market day &amp; pair
            </label>
            <select
              value={targetRowKey}
              onChange={(e) => {
                const nextKey = e.target.value;
                setTargetRowKey(nextKey);
                const rec = backtestsMap[nextKey];
                const firstAtt = (rec?.data?.attempts || []).find(
                  (a) => (a.trades || []).length > 0
                );
                setTargetAttemptId(firstAtt?.id || '');
                setTargetTradeId(firstAtt?.trades?.[0]?.id || '');
              }}
              className="w-full h-[42px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] outline-none"
            >
              {availableRows.map(([k, r]) => (
                <option key={k} value={k}>
                  {r.date} — {r.symbol}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="block text-[14px] font-extrabold text-[#5C3D2E]">
                Attempt
              </label>
              <select
                value={targetAttemptId}
                onChange={(e) => {
                  const attId = e.target.value;
                  setTargetAttemptId(attId);
                  const att = availableAttempts.find((a) => a.id === attId);
                  setTargetTradeId(att?.trades?.[0]?.id || '');
                }}
                className="w-full h-[42px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] outline-none"
              >
                {availableAttempts.map((a) => (
                  <option key={a.id} value={a.id}>
                    Attempt {a.number}: {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[14px] font-extrabold text-[#5C3D2E]">
                Trade
              </label>
              <select
                value={targetTradeId}
                onChange={(e) => setTargetTradeId(e.target.value)}
                className="w-full h-[42px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] outline-none"
              >
                {availableTrades.map((t) => (
                  <option key={t.id} value={t.id}>
                    #{t.n} {t.direction.toUpperCase()} ({t.rResult}R)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[14px] font-extrabold text-[#5C3D2E]">
              Chart slot
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['entry', 'result', 'extra'] as TradeChartSlot[]).map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setTargetSlot(slot)}
                  className={`h-[40px] rounded-xl border-2 text-[14px] font-extrabold uppercase cursor-pointer ${
                    targetSlot === slot
                      ? 'bg-[#E2DCEB] border-[#5C3D2E] text-[#5C3D2E]'
                      : 'bg-[#FFFBF2] border-[#8B5E3C] text-[#8B5E3C]'
                  }`}
                >
                  {slot}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#8B5E3C]/35">
            <button
              type="button"
              onClick={() => setRelinkFile(null)}
              className="h-[42px] px-4 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isRelinking || !targetTradeId}
              onClick={() => void handleConfirmRelink()}
              className="h-[42px] px-5 rounded-xl bg-[#BFE3C0] border-2 border-[#5C3D2E] text-[15px] font-extrabold text-[#2F6B3A] cursor-pointer disabled:opacity-50"
            >
              {isRelinking ? 'Linking...' : 'Link chart'}
            </button>
          </div>
        </div>
      </Overlay>

      {/* Permanent Delete Confirm for Unlinked Chart File */}
      <BacktestConfirmDialog
        isOpen={Boolean(pendingDeleteOrphan)}
        title="Delete chart file forever?"
        message="This file will be removed forever. It will be deleted from storage permanently and cannot be undone."
        confirmLabel="Delete file"
        cancelLabel="Cancel"
        nested={true}
        onCancel={() => setPendingDeleteOrphan(null)}
        onConfirm={() => void handleConfirmDeleteOrphan()}
      />
    </div>
  );
};

export default BacktestDataAndBackupSection;
