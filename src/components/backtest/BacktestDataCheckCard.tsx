import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Database,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  Server,
  Clock,
  FileImage,
  Link2,
  Download,
  Archive,
  Upload,
  RotateCcw,
  PlusCircle,
} from 'lucide-react';
import { supabaseHost } from '../../lib/supabaseClient';
import { BacktestRecord } from '../../types/backtest';
import { TradeChartSlot } from '../../types/trade';
import {
  BacktestDataCheckReport,
  BacktestStorageFileInfo,
  getAppBuildId,
  getShortUserId,
  runBacktestDataCheckReadOnly,
} from '../../utils/backtestDiagnostics';
import {
  collectDeviceAndServerBacktests,
  exportBacktestDataJson,
  formatLastBackupAge,
} from '../../utils/backtestBackup';
import { downloadBacktestChartsZip } from '../../utils/chartStorage';
import { BacktestImportSummary } from '../../hooks/useBacktests';
import { ChartImageSurface } from '../ChartThumbnail';
import { Overlay, OverlayHeader } from '../Overlay';
import { BacktestRestoreModal } from './BacktestRestoreModal';

export interface BacktestDataCheckCardProps {
  userId?: string | null;
  userEmail?: string | null;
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
  onRebuildFromOrphanChart?: (file: BacktestStorageFileInfo) => void;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return 'Never';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const BacktestDataCheckCard: React.FC<BacktestDataCheckCardProps> = ({
  userId,
  userEmail,
  backtestsMap = {},
  lastSavedAt,
  lastError,
  lastBackupAt,
  queuedChangesCount = 0,
  onRelinkOrphanChart,
  onImportBacktests,
  onFlushQueue,
  onRecordBackupTime,
  onRebuildFromOrphanChart,
  onNotify,
}) => {
  const [report, setReport] = useState<BacktestDataCheckReport | null>(null);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [showOrphans, setShowOrphans] = useState<boolean>(false);
  const [isRecovering, setIsRecovering] = useState<boolean>(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [isZippingBacktestCharts, setIsZippingBacktestCharts] =
    useState<boolean>(false);
  const [isRestoreOpen, setIsRestoreOpen] = useState<boolean>(false);

  // Re-link Orphan Chart Modal state
  const [relinkFile, setRelinkFile] = useState<BacktestStorageFileInfo | null>(
    null
  );
  const [targetRowKey, setTargetRowKey] = useState<string>('');
  const [targetAttemptId, setTargetAttemptId] = useState<string>('');
  const [targetTradeId, setTargetTradeId] = useState<string>('');
  const [targetSlot, setTargetSlot] = useState<TradeChartSlot>('entry');
  const [isRelinking, setIsRelinking] = useState<boolean>(false);

  const runCheck = useCallback(async () => {
    if (!userId) return;
    setIsChecking(true);
    try {
      const res = await runBacktestDataCheckReadOnly(
        userId,
        queuedChangesCount
      );
      setReport(res);
    } finally {
      setIsChecking(false);
    }
  }, [userId, queuedChangesCount]);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const buildId = getAppBuildId();
  const shortUserId = getShortUserId(userId);
  const effectiveError =
    report?.serverError || report?.storageError || lastError || null;

  // Group orphan charts by day (newest day first, sorted by upload time)
  const groupedOrphans = useMemo(() => {
    const groups = new Map<string, BacktestStorageFileInfo[]>();
    for (const file of report?.orphanStorageFiles || []) {
      const dayKey =
        file.dateHint ||
        (file.createdAt ? file.createdAt.slice(0, 10) : 'Unknown date');
      const list = groups.get(dayKey) || [];
      list.push(file);
      groups.set(dayKey, list);
    }
    return Array.from(groups.entries()).sort((a, b) =>
      b[0].localeCompare(a[0])
    );
  }, [report?.orphanStorageFiles]);

  // Available days -> attempts -> trades for Re-link dropdowns
  const availableRows = useMemo(() => {
    return Object.entries(backtestsMap)
      .filter(([, rec]) => (rec.data?.attempts || []).some((a) => (a.trades || []).length > 0))
      .sort((a, b) => b[1].date.localeCompare(a[1].date));
  }, [backtestsMap]);

  const selectedRowRecord = targetRowKey ? backtestsMap[targetRowKey] : undefined;
  const availableAttempts = useMemo(
    () =>
      (selectedRowRecord?.data?.attempts || []).filter(
        (a) => (a.trades || []).length > 0
      ),
    [selectedRowRecord]
  );
  const selectedAttempt = availableAttempts.find((a) => a.id === targetAttemptId);
  const availableTrades = useMemo(
    () => selectedAttempt?.trades || [],
    [selectedAttempt]
  );

  const openRelinkModal = (file: BacktestStorageFileInfo) => {
    setRelinkFile(file);
    // Pre-select matching date if available, else first row with trades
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
    // Infer slot hint from filename if present
    if (file.name.includes('-result-')) setTargetSlot('result');
    else if (file.name.includes('-extra-')) setTargetSlot('extra');
    else setTargetSlot('entry');
  };

  const backupAge = useMemo(
    () => formatLastBackupAge(lastBackupAt),
    [lastBackupAt]
  );

  const hasRecoverableLocalData = Boolean(
    report &&
      (report.localInspection.unsyncedLocalChangesCount > 0 ||
        report.localInspection.localOnlyKeys.length > 0)
  );

  const handleRecoverLocalData = async () => {
    if (!userId || !onImportBacktests || isRecovering) return;
    setIsRecovering(true);
    setRecoveryNotice(null);
    try {
      const combined = await collectDeviceAndServerBacktests(userId, {});
      const records = Object.values(combined).filter(
        (r) => (r.data?.attempts?.length || 0) > 0
      );
      if (onFlushQueue) {
        await onFlushQueue();
      }
      if (records.length === 0) {
        setRecoveryNotice('No unsynced local backtest records were found on this device.');
        onNotify?.('No unsynced local backtest data found on this device.', 'info');
        await runCheck();
        return;
      }
      const summary = await onImportBacktests(records);
      if (summary.errors.length === 0) {
        const msg = `Recovered & merged ${summary.daysSynced} day(s): +${summary.attemptsAdded} attempt(s), +${summary.tradesAdded} trade(s), ${summary.chartsCount} chart ref(s).`;
        setRecoveryNotice(msg);
        onNotify?.(msg, 'success');
      } else {
        const msg = `Recovery hit an error: ${summary.errors[0]}`;
        setRecoveryNotice(msg);
        onNotify?.(msg, 'error');
      }
      await runCheck();
    } finally {
      setIsRecovering(false);
    }
  };

  const handleExportBacktestJson = async () => {
    const counts = await exportBacktestDataJson(userId, backtestsMap);
    onRecordBackupTime?.(new Date().toISOString());
    onNotify?.(
      `Exported backtest JSON (${counts.daysCount} day(s), ${counts.tradesCount} trade(s), ${counts.chartsCount} chart ref(s))!`,
      'success'
    );
  };

  const handleDownloadBacktestZip = async () => {
    if (isZippingBacktestCharts) return;
    setIsZippingBacktestCharts(true);
    try {
      const res = await downloadBacktestChartsZip(
        backtestsMap,
        report?.orphanStorageFiles || []
      );
      if (res.count > 0) {
        onRecordBackupTime?.(new Date().toISOString());
        onNotify?.(
          `Downloaded ${res.count} backtest chart ${res.count === 1 ? 'image' : 'images'} (ZIP)!`,
          'success'
        );
      } else {
        onNotify?.('No uploaded backtest chart files found to zip.', 'info');
      }
    } catch {
      onNotify?.('Could not build backtest charts ZIP.', 'error');
    } finally {
      setIsZippingBacktestCharts(false);
    }
  };

  const handleConfirmRelink = async () => {
    if (
      !relinkFile ||
      !selectedRowRecord ||
      !targetAttemptId ||
      !targetTradeId ||
      !onRelinkOrphanChart
    ) {
      return;
    }
    setIsRelinking(true);
    try {
      const res = await onRelinkOrphanChart({
        dateIso: selectedRowRecord.date,
        symbol: selectedRowRecord.symbol,
        attemptId: targetAttemptId,
        tradeId: targetTradeId,
        slot: targetSlot,
        imagePath: relinkFile.path,
        sizeBytes: relinkFile.sizeBytes,
      });
      if (res.ok) {
        onNotify?.(
          `Re-linked chart to ${selectedRowRecord.date} (${selectedRowRecord.symbol})!`,
          'success'
        );
        setRelinkFile(null);
        await runCheck();
      } else {
        onNotify?.(res.errorText || 'Could not re-link chart.', 'error');
      }
    } finally {
      setIsRelinking(false);
    }
  };

  return (
    <div
      data-testid="backtest-data-check-card"
      className="rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] overflow-hidden"
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-[#F0DED4] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Database className="w-5 h-5 text-[#5C3D2E] shrink-0" />
          <h4 className="font-heading text-[17px] sm:text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
            DATA CHECK
          </h4>
          {report && !report.tableMissing && !effectiveError && (
            <span
              data-testid="data-check-connected-badge"
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#BFE3C0] border border-[#8B5E3C] text-[13px] font-extrabold text-[#2F6B3A]"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Connected</span>
            </span>
          )}
          {report?.tableMissing && (
            <span
              data-testid="data-check-table-missing-badge"
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F5B8B0] border border-[#8B5E3C] text-[13px] font-extrabold text-[#9B2C20]"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Table missing</span>
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid="data-check-refresh-btn"
          disabled={isChecking || !userId}
          onClick={() => void runCheck()}
          className="touch-btn h-[38px] px-3.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`w-4 h-4 ${isChecking ? 'animate-spin' : ''}`}
          />
          <span>{isChecking ? 'Checking...' : 'Refresh check'}</span>
        </button>
      </div>

      <div className="p-3.5 space-y-3">
        {/* Identity & Connection Metadata Grid */}
        <div
          data-testid="data-check-meta-grid"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
        >
          <div className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]">
            <div className="text-[12.5px] font-extrabold uppercase text-[#8B5E3C]">
              Account &amp; User ID
            </div>
            <div
              data-testid="data-check-email"
              className="text-[15.5px] font-extrabold text-[#5C3D2E] truncate"
              title={userEmail || ''}
            >
              {userEmail || '-'}
            </div>
            <div
              data-testid="data-check-userid"
              className="text-[13.5px] font-bold text-[#8B5E3C] font-mono"
            >
              {shortUserId}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]">
            <div className="text-[12.5px] font-extrabold uppercase text-[#8B5E3C] flex items-center gap-1">
              <Server className="w-3.5 h-3.5" />
              <span>Supabase Host</span>
            </div>
            <div
              data-testid="data-check-host"
              className="text-[14.5px] font-extrabold text-[#5C3D2E] break-all font-mono"
            >
              {supabaseHost}
            </div>
            <div
              data-testid="data-check-build"
              className="text-[13.5px] font-bold text-[#8B5E3C]"
            >
              Build: <span className="font-mono">{buildId}</span>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]">
            <div className="text-[12.5px] font-extrabold uppercase text-[#8B5E3C] flex items-center gap-1">
              <FileImage className="w-3.5 h-3.5" />
              <span>Storage &amp; Local Queue</span>
            </div>
            <div
              data-testid="data-check-storage-count"
              className="text-[15.5px] font-extrabold text-[#5C3D2E] tabular-nums"
            >
              {report ? report.storageFiles.length : '…'} chart files in storage
            </div>
            <div
              data-testid="data-check-unsynced-count"
              className={`text-[13.5px] font-extrabold tabular-nums ${
                (report?.localInspection.unsyncedLocalChangesCount ?? 0) > 0
                  ? 'text-[#9B2C20]'
                  : 'text-[#2F6B3A]'
              }`}
            >
              {report
                ? `${report.localInspection.unsyncedLocalChangesCount} unsynced local changes on this device`
                : 'Checking local device…'}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]">
            <div className="text-[12.5px] font-extrabold uppercase text-[#8B5E3C] flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              <span>Last Save &amp; Errors</span>
            </div>
            <div
              data-testid="data-check-last-save"
              className="text-[15px] font-extrabold text-[#5C3D2E]"
            >
              Last save: {formatDateTimeShort(lastSavedAt)}
            </div>
            <div
              data-testid="data-check-last-error"
              className={`text-[13.5px] font-bold truncate ${
                effectiveError ? 'text-[#9B2C20]' : 'text-[#2F6B3A]'
              }`}
              title={effectiveError || 'None'}
            >
              Error: {effectiveError || 'None'}
            </div>
          </div>
        </div>

        {/* Phase 2: Local Recovery + Export / ZIP / Restore Controls */}
        <div
          data-testid="data-check-backup-bar"
          className="p-3 rounded-xl bg-[#E2DCEB]/45 border border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="data-check-last-backup-badge"
              className={`px-2.5 py-1 rounded-full border border-[#8B5E3C] text-[13.5px] font-extrabold ${
                backupAge.isStale
                  ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                  : 'bg-[#BFE3C0] text-[#2F6B3A]'
              }`}
            >
              {backupAge.label}
            </span>

            {hasRecoverableLocalData && onImportBacktests && (
              <button
                type="button"
                data-testid="recover-local-data-btn"
                disabled={isRecovering}
                onClick={() => void handleRecoverLocalData()}
                className="touch-btn h-[38px] px-3.5 rounded-xl bg-[#BFE3C0] border-2 border-[#5C3D2E] text-[14.5px] font-extrabold text-[#2F6B3A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw
                  className={`w-4 h-4 ${isRecovering ? 'animate-spin' : ''}`}
                />
                <span>
                  {isRecovering ? 'Recovering...' : 'Recover local data'}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="data-check-export-json-btn"
              onClick={() => void handleExportBacktestJson()}
              className="touch-btn h-[38px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export backtest data (JSON)</span>
            </button>

            <button
              type="button"
              data-testid="data-check-export-zip-btn"
              disabled={isZippingBacktestCharts}
              onClick={() => void handleDownloadBacktestZip()}
              className="touch-btn h-[38px] px-3 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Archive className="w-4 h-4" />
              <span>
                {isZippingBacktestCharts
                  ? 'Zipping...'
                  : 'Download backtest charts (ZIP)'}
              </span>
            </button>

            {onImportBacktests && (
              <button
                type="button"
                data-testid="data-check-restore-json-btn"
                onClick={() => setIsRestoreOpen(true)}
                className="touch-btn h-[38px] px-3 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Restore from backup (JSON)</span>
              </button>
            )}
          </div>
        </div>

        {recoveryNotice && (
          <div
            data-testid="data-check-recovery-notice"
            className="p-2.5 rounded-xl bg-[#BFE3C0]/80 border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#2F6B3A]"
          >
            {recoveryNotice}
          </div>
        )}

        {/* Prominent Error Details Box (never swallowed) */}
        {effectiveError && (
          <div
            data-testid="data-check-error-banner"
            className="p-3 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#9B2C20] flex items-start gap-2"
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <div>
                {report?.tableMissing
                  ? 'The Supabase "backtests" table is missing or not reachable via PostgREST.'
                  : 'Supabase reported an error while checking backtests:'}
              </div>
              <div className="text-[14px] font-bold break-words font-mono">
                {effectiveError}
              </div>
            </div>
          </div>
        )}

        {/* Server Rows Table */}
        <div className="rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] overflow-hidden">
          <div className="px-3 py-2 bg-[#E2DCEB]/75 border-b border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="data-check-rows-summary"
              className="text-[15px] font-extrabold text-[#5C3D2E] tabular-nums"
            >
              Server Backtest Rows:{' '}
              {report
                ? `${report.serverRows.length} rows (${report.totalServerAttempts} attempts · ${report.totalServerTrades} trades · ${report.totalServerCharts} chart refs)`
                : 'Loading…'}
            </span>
            {report && (
              <span className="text-[13px] font-bold text-[#8B5E3C] inline-flex items-center gap-1">
                <HardDrive className="w-3.5 h-3.5" />
                <span>
                  Local browser cache: {report.localInspection.localRowsCount}{' '}
                  rows ({report.localInspection.localTradesCount} trades)
                </span>
              </span>
            )}
          </div>

          {!report ? (
            <div className="p-4 text-[15px] font-bold text-[#8B5E3C]">
              Querying Supabase…
            </div>
          ) : report.serverRows.length === 0 ? (
            <div
              data-testid="data-check-empty-rows"
              className="p-4 text-[15.5px] font-bold text-[#5C3D2E]"
            >
              0 rows found in <code>public.backtests</code> for your account
              {report.storageFiles.length > 0
                ? ` — however, ${report.storageFiles.length} uploaded backtest chart file(s) exist in Storage!`
                : '.'}
            </div>
          ) : (
            <div className="max-h-[240px] overflow-auto panel-scroll">
              <table className="w-full text-left border-collapse text-[15px]">
                <thead className="sticky top-0 bg-[#FFFDF7] border-b border-[#8B5E3C]/60 text-[13px] uppercase text-[#8B5E3C] font-extrabold">
                  <tr>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Pair</th>
                    <th className="py-2 px-3 text-right">Attempts</th>
                    <th className="py-2 px-3 text-right">Trades</th>
                    <th className="py-2 px-3 text-right">Charts</th>
                    <th className="py-2 px-3">Updated At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#8B5E3C]/25 font-bold text-[#5C3D2E]">
                  {report.serverRows.map((row) => (
                    <tr
                      key={row.key}
                      data-testid={`data-check-row-${row.date}-${row.symbol}`}
                      className="hover:bg-[#E2DCEB]/30"
                    >
                      <td className="py-1.5 px-3 tabular-nums whitespace-nowrap">
                        {row.date}
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        {row.symbol}
                      </td>
                      <td className="py-1.5 px-3 text-right tabular-nums">
                        {row.attemptsCount}
                      </td>
                      <td className="py-1.5 px-3 text-right tabular-nums">
                        {row.tradesCount}
                      </td>
                      <td className="py-1.5 px-3 text-right tabular-nums">
                        {row.chartsCount}
                      </td>
                      <td className="py-1.5 px-3 tabular-nums whitespace-nowrap text-[14px] text-[#8B5E3C]">
                        {formatDateTimeShort(row.updatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Orphan Charts Gallery (Phase 1 §11 + Phase 2 §14) */}
        {report && report.orphanStorageFiles.length > 0 && (
          <div
            data-testid="data-check-orphan-charts"
            className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] overflow-hidden"
          >
            <div className="px-3 py-2 bg-[#F7E2A0]/80 border-b border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
              <div className="text-[15px] font-extrabold text-[#5C3D2E]">
                Orphan charts: {report.orphanStorageFiles.length} uploaded{' '}
                {report.orphanStorageFiles.length === 1 ? 'file' : 'files'} not
                linked to any saved trade
              </div>
              <button
                type="button"
                data-testid="toggle-orphan-charts-btn"
                onClick={() => setShowOrphans((v) => !v)}
                className="h-[34px] px-3 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
              >
                {showOrphans
                  ? 'Hide orphan charts'
                  : `View & re-link (${report.orphanStorageFiles.length})`}
              </button>
            </div>

            {showOrphans && (
              <div className="p-3 space-y-3 max-h-[380px] overflow-y-auto panel-scroll">
                {groupedOrphans.map(([dayKey, files]) => (
                  <div key={dayKey} className="space-y-1.5">
                    <div className="text-[14px] font-extrabold uppercase text-[#8B5E3C] border-b border-[#8B5E3C]/35 pb-1">
                      {dayKey} ({files.length}{' '}
                      {files.length === 1 ? 'chart' : 'charts'})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {files.map((file) => (
                        <div
                          key={file.path}
                          data-testid="orphan-chart-card"
                          className="p-2 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] flex flex-col gap-2"
                        >
                          <div className="w-full h-[120px] rounded-lg overflow-hidden border border-[#8B5E3C]/50 bg-[#F3E7D6]">
                            <ChartImageSurface
                              chart={{
                                slot: 'entry',
                                type: 'upload',
                                imagePath: file.path,
                                addedAt: file.createdAt || '',
                              }}
                              variant="thumb"
                              alt={file.name}
                            />
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div
                              className="text-[13px] font-extrabold text-[#5C3D2E] truncate font-mono"
                              title={file.path}
                            >
                              {file.name}
                            </div>
                            <div className="text-[12.5px] font-bold text-[#8B5E3C]">
                              Uploaded: {formatDateTimeShort(file.createdAt)}
                              {file.sizeBytes
                                ? ` · ${Math.round(file.sizeBytes / 1024)} KB`
                                : ''}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {onRelinkOrphanChart && (
                              <button
                                type="button"
                                data-testid="relink-orphan-btn"
                                onClick={() => openRelinkModal(file)}
                                className="flex-1 h-[36px] px-2.5 rounded-lg bg-[#E2DCEB] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                <span>Re-link</span>
                              </button>
                            )}
                            {onRebuildFromOrphanChart && (
                              <button
                                type="button"
                                data-testid="rebuild-from-orphan-btn"
                                onClick={() => onRebuildFromOrphanChart(file)}
                                className="flex-1 h-[36px] px-2.5 rounded-lg bg-[#BFE3C0] border border-[#8B5E3C] text-[13px] font-extrabold text-[#2F6B3A] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                <span>Create trade</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Re-link Orphan Chart Modal (shared Overlay) */}
      <Overlay
        isOpen={Boolean(relinkFile)}
        onClose={() => {
          if (!isRelinking) setRelinkFile(null);
        }}
        variant="modal"
        closeOnScrimClick={!isRelinking}
        ariaLabel="Re-link orphan chart to a trade"
        testId="relink-orphan-modal"
        surfaceClassName="max-w-[500px]"
      >
        <OverlayHeader
          title="RE-LINK ORPHAN CHART"
          subtitle={relinkFile?.name}
          onClose={() => {
            if (!isRelinking) setRelinkFile(null);
          }}
          practiceStripe={true}
        />
        <div className="p-4 bg-[#FFFBF2] space-y-3.5">
          {availableRows.length === 0 ? (
            <p className="text-[15.5px] font-bold text-[#5C3D2E] m-0">
              No saved backtest trades exist yet to link this chart to. Log a
              trade in BACKTEST first, then click &ldquo;Re-link to a trade&rdquo;.
            </p>
          ) : (
            <>
              <div className="space-y-1">
                <label className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                  1. Market Date &amp; Pair
                </label>
                <select
                  data-testid="relink-date-select"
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
                  className="w-full h-[44px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15.5px] font-bold text-[#5C3D2E] outline-none"
                >
                  {availableRows.map(([key, rec]) => (
                    <option key={key} value={key}>
                      {rec.date} — {rec.symbol}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                    2. Attempt
                  </label>
                  <select
                    data-testid="relink-attempt-select"
                    value={targetAttemptId}
                    onChange={(e) => {
                      const nextAttId = e.target.value;
                      setTargetAttemptId(nextAttId);
                      const att = availableAttempts.find(
                        (a) => a.id === nextAttId
                      );
                      setTargetTradeId(att?.trades?.[0]?.id || '');
                    }}
                    className="w-full h-[44px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15.5px] font-bold text-[#5C3D2E] outline-none"
                  >
                    {availableAttempts.map((att) => (
                      <option key={att.id} value={att.id}>
                        {att.label || `Attempt ${att.number}`} (
                        {att.trades.length} trades)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                    3. Trade
                  </label>
                  <select
                    data-testid="relink-trade-select"
                    value={targetTradeId}
                    onChange={(e) => setTargetTradeId(e.target.value)}
                    className="w-full h-[44px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15.5px] font-bold text-[#5C3D2E] outline-none"
                  >
                    {availableTrades.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        #{tr.n} {tr.direction.toUpperCase()} ({tr.rResult >= 0 ? '+' : ''}
                        {tr.rResult}R)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <span className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                  4. Chart Slot
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(['entry', 'result', 'extra'] as TradeChartSlot[]).map(
                    (slot) => (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setTargetSlot(slot)}
                        className={`h-[42px] rounded-xl border-2 border-[#8B5E3C] font-heading text-[15px] font-bold uppercase cursor-pointer ${
                          targetSlot === slot
                            ? 'bg-[#E2DCEB] text-[#5C3D2E]'
                            : 'bg-[#FFFDF7] text-[#8B5E3C]'
                        }`}
                      >
                        {slot}
                      </button>
                    )
                  )}
                </div>
              </div>
            </>
          )}

          <div className="pt-2 flex items-center justify-between gap-2 border-t border-[#8B5E3C]/30">
            <button
              type="button"
              disabled={isRelinking}
              onClick={() => setRelinkFile(null)}
              className="h-[44px] px-4 rounded-xl bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[15.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="relink-confirm-btn"
              disabled={
                isRelinking ||
                !selectedRowRecord ||
                !targetAttemptId ||
                !targetTradeId
              }
              onClick={() => void handleConfirmRelink()}
              className="h-[44px] px-5 rounded-xl bg-[#BFE3C0] border-2 border-[#5C3D2E] font-heading text-[16px] font-bold uppercase text-[#2F6B3A] cursor-pointer disabled:opacity-50"
            >
              {isRelinking ? 'Linking...' : 'Re-link Chart'}
            </button>
          </div>
        </div>
      </Overlay>

      {/* Restore from JSON Backup Modal */}
      {onImportBacktests && (
        <BacktestRestoreModal
          isOpen={isRestoreOpen}
          onClose={() => {
            setIsRestoreOpen(false);
            void runCheck();
          }}
          onImportRecords={onImportBacktests}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};

export default BacktestDataCheckCard;
