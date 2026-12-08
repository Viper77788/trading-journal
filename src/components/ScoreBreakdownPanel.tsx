import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { DisciplineScoreBreakdown } from '../utils/calculations';
import { Overlay, OverlayHeader, Z_INDEX } from './Overlay';

export interface ScoreBreakdownPanelProps {
  isOpen: boolean;
  breakdown: DisciplineScoreBreakdown;
  onClose: () => void;
  /**
   * 'popover': compact anchored popover on Desktop (no scrim, 2px dark brown border, 0 8px 24px rgba(0,0,0,0.3), arrow + offset)
   * 'modal': centered modal via shared <Overlay> on Tablet / History
   */
  mode?: 'popover' | 'modal';
  anchorRect?: DOMRect | null;
}

export const ScoreBreakdownPanel: React.FC<ScoreBreakdownPanelProps> = ({
  isOpen,
  breakdown,
  onClose,
  mode = 'modal',
  anchorRect = null,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const isAnchoredPopover =
    mode === 'popover' && Boolean(anchorRect) && typeof window !== 'undefined';

  // Popover-only Escape and outside-click close (modal mode uses shared <Overlay>)
  useEffect(() => {
    if (!isOpen || !isAnchoredPopover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [isOpen, isAnchoredPopover, onClose]);

  const maxDeductionAbs = Math.max(
    25,
    ...breakdown.items.map((item) => Math.abs(item.points))
  );

  const renderBreakdownBody = () => (
    <>
      <div className="p-3.5 overflow-y-auto panel-scroll space-y-2.5 bg-[#FFFBF2]">
        {/* Base Score Row */}
        <div
          data-testid="score-breakdown-base-row"
          className="px-3 py-1.5 rounded-xl bg-[#BFE3C0]/55 border border-[#8B5E3C] flex items-center justify-between text-[14.5px] font-extrabold text-[#2F6B3A]"
        >
          <span>Starting base score</span>
          <span className="tabular-nums">{breakdown.base} pts</span>
        </div>

        {/* Deduction & Zero-Point Items Sorted Largest Deduction First */}
        <div className="space-y-1.5">
          {breakdown.items.map((item) => {
            const isZero = item.points === 0;
            const absPts = Math.abs(item.points);
            const barWidthPct = isZero
              ? 0
              : Math.min(
                  100,
                  Math.max(10, Math.round((absPts / maxDeductionAbs) * 100))
                );

            return (
              <div
                key={item.key}
                data-testid={`score-breakdown-item-${item.key}`}
                data-points={item.points}
                className={`px-3 py-2 rounded-xl border ${
                  isZero
                    ? 'bg-[#FFFDF7] border-[#8B5E3C]/35 text-[#8B5E3C]/80'
                    : 'bg-[#FFFDF7] border-[#8B5E3C] text-[#5C3D2E]'
                } space-y-1`}
              >
                <div className="flex items-center justify-between gap-2 text-[14px] font-extrabold">
                  <span>{item.label}</span>
                  <span
                    className={`tabular-nums ${
                      isZero ? 'text-[#8B5E3C]/70' : 'text-[#9B2C20]'
                    }`}
                  >
                    ({item.points === 0 ? '0' : item.points})
                  </span>
                </div>

                {!isZero && (
                  <div className="w-full h-2 rounded-full bg-[#F0DED4]/70 border border-[#8B5E3C]/50 overflow-hidden">
                    <div
                      data-testid={`score-breakdown-bar-${item.key}`}
                      style={{ width: `${barWidthPct}%` }}
                      className="h-full bg-[#F5B8B0] border-r border-[#9B2C20]"
                    />
                  </div>
                )}

                <div className="text-[12.5px] font-bold opacity-85 leading-snug">
                  {item.detail}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Footer */}
      <div className="px-4 py-2.5 bg-[#F0DED4] border-t-2 border-[#5C3D2E] shrink-0 space-y-0.5">
        <div
          data-testid="score-breakdown-total-line"
          className="flex items-center justify-between text-[16px] font-extrabold text-[#5C3D2E]"
        >
          <span>Score:</span>
          <span
            className={`tabular-nums ${
              breakdown.total >= 80
                ? 'text-[#2F6B3A]'
                : breakdown.total >= 50
                  ? 'text-[#8B5E3C]'
                  : 'text-[#9B2C20]'
            }`}
          >
            {breakdown.total} / 100
          </span>
        </div>

        {breakdown.rawTotal < 0 && (
          <div
            data-testid="score-breakdown-raw-total-line"
            className="text-[13px] font-extrabold text-[#9B2C20]"
          >
            Raw total {breakdown.rawTotal}, shown as 0
          </div>
        )}
      </div>
    </>
  );

  // Desktop Anchored Popover: NO scrim, 2px dark brown border, 0 8px 24px rgba(0,0,0,0.3), solid cream bg, arrow + clear offset
  if (isAnchoredPopover && anchorRect) {
    if (!isOpen || typeof document === 'undefined') return null;

    const panelWidth = Math.min(400, window.innerWidth - 24);
    const desiredTop = Math.round(anchorRect.bottom + 12);
    const maxTop = Math.max(12, window.innerHeight - 460);
    const top = Math.max(12, Math.min(desiredTop, maxTop));
    const availableMaxHeight = Math.max(260, window.innerHeight - top - 16);
    const left = Math.min(
      window.innerWidth - panelWidth - 16,
      Math.max(16, Math.round(anchorRect.left))
    );
    const arrowLeft = Math.max(
      20,
      Math.min(
        panelWidth - 24,
        Math.round(anchorRect.left + anchorRect.width / 2 - left)
      )
    );

    return createPortal(
      <div
        ref={popoverRef}
        data-testid="score-breakdown-panel"
        data-panel-mode="popover"
        role="dialog"
        aria-labelledby="score-breakdown-title"
        style={{
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${panelWidth}px`,
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: `${availableMaxHeight}px`,
          zIndex: Z_INDEX.popover,
        }}
        className="no-print overlay-popover-surface overlay-dialog-enter flex flex-col overflow-visible"
      >
        {/* Top pointer arrow toward trigger */}
        <span
          aria-hidden="true"
          style={{ left: `${arrowLeft}px` }}
          className="pointer-events-none absolute -top-[8px] -translate-x-1/2 w-3.5 h-3.5 rotate-45 bg-[#5C3D2E] border-l-2 border-t-2 border-[#5C3D2E]"
        />

        <div className="rounded-[12px] overflow-hidden flex flex-col max-h-full">
          {/* Dark brown header bar for clear contrast */}
          <div className="overlay-header-bar px-4 py-2.5 bg-[#5C3D2E] text-[#FFFBF2] flex items-center justify-between gap-2 shrink-0">
            <h3
              id="score-breakdown-title"
              className="font-heading text-[16px] sm:text-[17px] font-bold uppercase text-[#FFFBF2] m-0 leading-tight"
            >
              How today&apos;s score was calculated
            </h3>
            <button
              type="button"
              data-testid="score-breakdown-close-btn"
              onClick={onClose}
              aria-label="Close score breakdown"
              title="Close (Esc)"
              className="w-8 h-8 rounded-lg bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/55 flex items-center justify-center text-[#FFFBF2] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {renderBreakdownBody()}
        </div>
      </div>,
      document.body
    );
  }

  // Modal mode (Tablet / History) -> uses ONE shared <Overlay>
  return (
    <Overlay
      isOpen={isOpen}
      onClose={onClose}
      variant="modal"
      layer="modal"
      closeOnScrimClick={true}
      ariaLabelledBy="score-breakdown-title"
      testId="score-breakdown-backdrop"
      surfaceTestId="score-breakdown-panel"
      surfaceClassName="max-w-[460px] max-h-[86dvh]"
    >
      <OverlayHeader
        title="How today's score was calculated"
        titleId="score-breakdown-title"
        onClose={onClose}
        closeLabel="Close score breakdown"
        closeTestId="score-breakdown-close-btn"
      />
      {renderBreakdownBody()}
    </Overlay>
  );
};
