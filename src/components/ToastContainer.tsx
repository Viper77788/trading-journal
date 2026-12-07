import React from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertCircle, X } from 'lucide-react';
import { Z_INDEX } from './Overlay';
import { useLive } from '../contexts/LiveThemeContext';

export interface ToastMessage {
  id: string;
  title: string;
  type: 'success' | 'warning' | 'error' | 'info';
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = React.memo(
  ({ toasts, onDismiss }) => {
    const shouldReduceMotion = useReducedMotion();
    const { isLive } = useLive();

    return (
      <div
        data-testid="toast-container"
        style={{ zIndex: Z_INDEX.toast }}
        className="no-print fixed bottom-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 max-w-[92vw] sm:max-w-md pointer-events-none"
      >
        <AnimatePresence>
          {toasts.map((t) => {
            const iconColorClass =
              t.type === 'success'
                ? 'text-[#BFE3C0]'
                : t.type === 'error'
                  ? 'text-[#F5B8B0]'
                  : t.type === 'warning'
                    ? 'text-[#F7E2A0]'
                    : 'text-[#DCEEF2]';

            return (
              <motion.div
                key={t.id}
                role="status"
                aria-live="polite"
                data-testid="toast-pill"
                initial={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : isLive
                      ? { opacity: 0, y: 12, scale: 0.98 }
                      : { opacity: 0, y: 10, scale: 0.98 }
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={
                  isLive && !shouldReduceMotion
                    ? { opacity: 0, y: 8 }
                    : { opacity: 0 }
                }
                transition={
                  isLive
                    ? { duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }
                    : { duration: 0.15 }
                }
                className="pointer-events-auto rounded-full bg-[#5C3D2E] text-[#FFFBF2] border-2 border-[#FFFBF2]/30 shadow-[0_12px_32px_rgba(0,0,0,0.38)] px-4 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {t.type === 'success' ? (
                    <Check
                      className={`w-5 h-5 shrink-0 stroke-[2.6] ${iconColorClass}`}
                    />
                  ) : (
                    <AlertCircle
                      className={`w-5 h-5 shrink-0 stroke-[2.3] ${iconColorClass}`}
                    />
                  )}
                  <span className="text-[16px] font-bold leading-snug text-[#FFFBF2]">
                    {t.title}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {t.actionLabel && t.onAction && (
                    <button
                      type="button"
                      data-testid="toast-action-btn"
                      onClick={() => {
                        t.onAction?.();
                        onDismiss(t.id);
                      }}
                      className="touch-btn px-3 py-1 rounded-full bg-[#FFFBF2] border border-[#FFFBF2] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                    >
                      {t.actionLabel}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    onClick={() => onDismiss(t.id)}
                    className="touch-btn p-1 rounded-full text-[#FFFBF2]/80 hover:text-[#FFFBF2] hover:bg-[#FFFBF2]/15 flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    );
  }
);

ToastContainer.displayName = 'ToastContainer';
