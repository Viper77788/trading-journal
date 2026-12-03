import React, { useState, useEffect, useCallback } from 'react';
import {
  Database,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  Server,
  Clock,
  FileImage,
} from 'lucide-react';
import { supabaseHost } from '../../lib/supabaseClient';
import {
  BacktestDataCheckReport,
  getAppBuildId,
  getShortUserId,
  runBacktestDataCheckReadOnly,
} from '../../utils/backtestDiagnostics';

export interface BacktestDataCheckCardProps {
  userId?: string | null;
  userEmail?: string | null;
  lastSavedAt?: string | null;
  lastError?: string | null;
  queuedChangesCount?: number;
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
  lastSavedAt,
  lastError,
  queuedChangesCount = 0,
}) => {
  const [report, setReport] = useState<BacktestDataCheckReport | null>(null);
  const [isChecking, setIsChecking] = useState<boolean>(false);

  const runCheck = useCallback(async () => {
    if (!userId) return;
    setIsChecking(true);
    try {
      const res = await runBacktestDataCheckReadOnly(userId, queuedChangesCount);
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
            DATA CHECK (READ-ONLY)
          </h4>
          {report && !report.tableMissing && !effectiveError && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#BFE3C0] border border-[#8B5E3C] text-[13px] font-extrabold text-[#2F6B3A]">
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

        {/* Storage Files Preview (when storage files exist) */}
        {report && report.storageFiles.length > 0 && (
          <div
            data-testid="data-check-storage-summary"
            className="p-2.5 rounded-xl bg-[#E2DCEB]/45 border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E] flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              Backtest storage folder (<code>trade-charts/{shortUserId}/backtest-*</code>):{' '}
              <strong>{report.storageFiles.length}</strong> file(s) total,{' '}
              <strong>{report.orphanStorageFiles.length}</strong> unlinked (orphan) chart(s).
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export default BacktestDataCheckCard;
