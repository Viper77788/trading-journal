import React, { useState, useRef } from 'react';
import { Upload, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Overlay, OverlayHeader } from '../Overlay';
import {
  ParsedBacktestBackup,
  parseBacktestBackupJson,
} from '../../utils/backtestBackup';
import { BacktestRecord } from '../../types/backtest';
import { BacktestImportSummary } from '../../hooks/useBacktests';

interface BacktestRestoreModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportRecords: (records: BacktestRecord[]) => Promise<BacktestImportSummary>;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

export const BacktestRestoreModal: React.FC<BacktestRestoreModalProps> = ({
  isOpen,
  onClose,
  onImportRecords,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [preview, setPreview] = useState<ParsedBacktestBackup | null>(null);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [resultSummary, setResultSummary] =
    useState<BacktestImportSummary | null>(null);

  const handleClose = () => {
    if (isRestoring) return;
    setFileName('');
    setPreview(null);
    setResultSummary(null);
    onClose();
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFileName(file.name);
    setResultSummary(null);
    try {
      const text = await file.text();
      setPreview(parseBacktestBackupJson(text));
    } catch {
      setPreview({
        valid: false,
        error: 'Could not read selected file.',
        records: [],
        daysCount: 0,
        attemptsCount: 0,
        tradesCount: 0,
        chartsCount: 0,
      });
    }
  };

  const handleConfirmRestore = async () => {
    if (!preview?.valid || preview.records.length === 0 || isRestoring) return;
    setIsRestoring(true);
    try {
      const summary = await onImportRecords(preview.records);
      setResultSummary(summary);
      if (summary.errors.length === 0) {
        onNotify?.(
          `Restored & merged ${summary.daysSynced} day(s) (+${summary.tradesAdded} new trade(s), no duplicates).`,
          'success'
        );
      } else {
        onNotify?.(
          `Restore finished with ${summary.errors.length} error(s).`,
          'error'
        );
      }
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <Overlay
      isOpen={isOpen}
      onClose={handleClose}
      variant="modal"
      closeOnScrimClick={!isRestoring}
      ariaLabel="Restore backtest backup from JSON"
      testId="bt-restore-preview-modal"
      surfaceClassName="max-w-[520px]"
    >
      <OverlayHeader
        title="RESTORE BACKTEST BACKUP (JSON)"
        onClose={handleClose}
        closeLabel="Close restore dialog"
        practiceStripe={true}
      />

      <div className="p-5 bg-[#FFFBF2] space-y-4">
        <p className="text-[15.5px] font-bold text-[#5C3D2E] m-0 leading-relaxed">
          Choose a backtest JSON backup (or full ApexFlow backup). Data is{' '}
          <strong>merged by ID</strong> — no duplicates are created and no
          existing trades or days are deleted.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          data-testid="bt-restore-file-input"
          onChange={(e) => void handleFileSelected(e)}
          className="hidden"
        />

        <button
          type="button"
          data-testid="bt-restore-choose-file-btn"
          disabled={isRestoring}
          onClick={() => fileInputRef.current?.click()}
          className="w-full h-[48px] px-4 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <Upload className="w-4 h-4" />
          <span>{fileName ? `Change file (${fileName})` : 'Choose JSON backup file'}</span>
        </button>

        {preview && !preview.valid && (
          <div
            data-testid="bt-restore-error"
            className="p-3 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#9B2C20] flex items-center gap-2"
          >
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span>{preview.error}</span>
          </div>
        )}

        {preview && preview.valid && (
          <div
            data-testid="bt-restore-preview-box"
            className="p-3.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-2"
          >
            <div className="text-[14px] font-extrabold uppercase text-[#8B5E3C]">
              Backup Preview
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-lg bg-[#E2DCEB]/55 border border-[#8B5E3C]">
                <div className="font-heading text-[20px] font-bold text-[#5C3D2E] tabular-nums">
                  {preview.daysCount}
                </div>
                <div className="text-[13px] font-extrabold text-[#8B5E3C]">
                  Days
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[#E2DCEB]/55 border border-[#8B5E3C]">
                <div className="font-heading text-[20px] font-bold text-[#5C3D2E] tabular-nums">
                  {preview.tradesCount}
                </div>
                <div className="text-[13px] font-extrabold text-[#8B5E3C]">
                  Trades
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[#E2DCEB]/55 border border-[#8B5E3C]">
                <div className="font-heading text-[20px] font-bold text-[#5C3D2E] tabular-nums">
                  {preview.chartsCount}
                </div>
                <div className="text-[13px] font-extrabold text-[#8B5E3C]">
                  Charts
                </div>
              </div>
            </div>
            {preview.exportedAt && (
              <div className="text-[13.5px] font-bold text-[#8B5E3C]">
                Exported: {new Date(preview.exportedAt).toLocaleString()}
              </div>
            )}
          </div>
        )}

        {resultSummary && (
          <div
            data-testid="bt-restore-result"
            className={`p-3 rounded-xl border-2 border-[#8B5E3C] text-[15px] font-extrabold flex items-start gap-2 ${
              resultSummary.errors.length > 0
                ? 'bg-[#F5B8B0] text-[#9B2C20]'
                : 'bg-[#BFE3C0] text-[#2F6B3A]'
            }`}
          >
            {resultSummary.errors.length > 0 ? (
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
            )}
            <div>
              {resultSummary.errors.length === 0 ? (
                <>
                  Merged {resultSummary.daysSynced} day(s): +
                  {resultSummary.attemptsAdded} new attempt(s), +
                  {resultSummary.tradesAdded} new trade(s),{' '}
                  {resultSummary.chartsCount} chart ref(s) verified.
                </>
              ) : (
                <>
                  Synced {resultSummary.daysSynced} day(s) with errors:{' '}
                  {resultSummary.errors[0]}
                </>
              )}
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-[#8B5E3C]/30 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={isRestoring}
            onClick={handleClose}
            className="h-[44px] px-4 rounded-xl bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[15.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
          >
            {resultSummary ? 'Done' : 'Cancel'}
          </button>
          {!resultSummary && (
            <button
              type="button"
              data-testid="bt-restore-confirm-btn"
              disabled={!preview?.valid || isRestoring}
              onClick={() => void handleConfirmRestore()}
              className="h-[44px] px-5 rounded-xl bg-[#BFE3C0] border-2 border-[#5C3D2E] font-heading text-[16px] font-bold uppercase text-[#2F6B3A] cursor-pointer disabled:opacity-50"
            >
              {isRestoring ? 'Merging...' : 'Merge & Restore'}
            </button>
          )}
        </div>
      </div>
    </Overlay>
  );
};

export default BacktestRestoreModal;
