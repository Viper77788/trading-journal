import React, { useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Overlay, OverlayHeader } from '../Overlay';

interface BacktestConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  nested?: boolean;
  practiceStripe?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const BacktestConfirmDialog: React.FC<BacktestConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  nested,
  practiceStripe = true,
  onConfirm,
  onCancel,
}) => {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  return (
    <Overlay
      isOpen={isOpen}
      onClose={onCancel}
      variant="confirm"
      layer="confirm"
      nested={nested}
      closeOnScrimClick={true}
      initialFocusRef={cancelBtnRef}
      ariaLabel={title}
      testId="backtest-confirm-dialog"
      surfaceTestId="backtest-confirm-surface"
      surfaceClassName="max-w-[420px]"
    >
      <OverlayHeader
        title={title}
        icon={<AlertTriangle className="w-5 h-5 text-[#F5B8B0]" />}
        onClose={onCancel}
        closeLabel="Close dialog"
        practiceStripe={practiceStripe}
      />

      <div className="p-5 bg-[#FFFBF2] space-y-5">
        <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-relaxed">
          {message}
        </p>

        {/* Cancel on the left (initial focus), red Delete on the right */}
        <div className="flex items-center justify-between gap-3">
          <button
            ref={cancelBtnRef}
            type="button"
            data-testid="backtest-confirm-cancel"
            onClick={onCancel}
            className="touch-btn h-[46px] px-5 rounded-xl bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid="backtest-confirm-ok"
            onClick={onConfirm}
            className="touch-btn h-[46px] px-5 rounded-xl bg-[#9B2C20] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#FFFBF2] cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Overlay>
  );
};
