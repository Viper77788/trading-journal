import React, { useState, useEffect, useRef } from 'react';
import { SkipForward, X } from 'lucide-react';
import { NO_TRADE_REASONS } from '../../types/backtest';
import { Z_INDEX } from '../Overlay';

interface NoTradePopoverProps {
  isOpen: boolean;
  dateLabel?: string;
  initialReason?: string;
  initialNote?: string;
  align?: 'left' | 'right' | 'center';
  onClose: () => void;
  onSave: (payload: { reason?: string; note?: string }) => void;
}

export const NoTradePopover: React.FC<NoTradePopoverProps> = ({
  isOpen,
  dateLabel,
  initialReason = '',
  initialNote = '',
  align = 'right',
  onClose,
  onSave,
}) => {
  const [reason, setReason] = useState<string>(initialReason);
  const [note, setNote] = useState<string>(initialNote);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setReason(initialReason || '');
    setNote(initialNote || '');
  }, [isOpen, initialReason, initialNote]);

  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (
        panelRef.current &&
        e.target instanceof Node &&
        !panelRef.current.contains(e.target)
      ) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const alignClass =
    align === 'left'
      ? 'left-0'
      : align === 'center'
        ? 'left-1/2 -translate-x-1/2'
        : 'right-0';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      reason: reason.trim() || undefined,
      note: note.trim() || undefined,
    });
    onClose();
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Mark no-trade day"
      data-testid="bt-no-trade-popover"
      style={{ zIndex: Z_INDEX.popover }}
      className={`overlay-popover-surface absolute top-full mt-2 ${alignClass} w-[330px] sm:w-[360px] max-w-[calc(100vw-24px)] p-3.5 text-left`}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <SkipForward className="w-4 h-4 text-[#5C3D2E] shrink-0" />
            <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] truncate">
              Mark no-trade day
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close popover"
            className="no-scale-active w-[30px] h-[30px] rounded-lg bg-[#FFFDF7] hover:bg-[#E2DCEB]/60 border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {dateLabel && (
          <div className="text-[13.5px] font-bold text-[#8B5E3C] -mt-1.5">
            {dateLabel} · Counts as 0R (skipped, not a win or loss)
          </div>
        )}

        <div className="space-y-1.5">
          <div className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
            Reason (optional)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {NO_TRADE_REASONS.map((opt) => {
              const isSelected = reason === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  data-testid={`bt-no-trade-reason-${opt.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  aria-pressed={isSelected}
                  onClick={() => setReason((prev) => (prev === opt ? '' : opt))}
                  className={`no-scale-active min-h-[36px] px-2.5 py-1 rounded-full border text-[13.5px] font-extrabold cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#E2DCEB] border-[#5C3D2E] border-2 text-[#5C3D2E]'
                      : 'bg-[#FFFDF7] hover:bg-[#E2DCEB]/40 border-[#8B5E3C] text-[#5C3D2E]'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="bt-no-trade-note-input"
            className="block text-[13px] font-extrabold uppercase text-[#8B5E3C]"
          >
            Note (optional)
          </label>
          <input
            id="bt-no-trade-note-input"
            type="text"
            data-testid="bt-no-trade-note-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Price stayed inside range during London"
            className="w-full h-[40px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="no-scale-active h-[40px] px-3.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="bt-no-trade-save-btn"
            className="no-scale-active h-[40px] px-4 rounded-xl bg-[#E2DCEB] hover:bg-[#d5cce4] border-2 border-[#5C3D2E] font-heading text-[15px] font-bold uppercase text-[#5C3D2E] cursor-pointer transition-colors"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
};
