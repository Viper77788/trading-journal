import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';

interface BacktestConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export const BacktestConfirmDialog: React.FC<BacktestConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="backtest-confirm-dialog"
      onClick={onCancel}
      className="no-print fixed inset-0 z-[10050] bg-[#5C3D2E]/45 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] shadow-[0_14px_36px_rgba(92,61,46,0.18)] overflow-hidden"
      >
        <div className="h-[52px] px-4 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-[#9B2C20] shrink-0" />
            <h3 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            title="Close (Esc)"
            className="w-8 h-8 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-relaxed">
            {message}
          </p>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid="backtest-confirm-cancel"
              onClick={onCancel}
              className="touch-btn h-[44px] px-4 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              data-testid="backtest-confirm-ok"
              onClick={onConfirm}
              className="touch-btn h-[44px] px-5 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#9B2C20] cursor-pointer"
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
