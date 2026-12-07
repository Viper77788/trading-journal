import React, { useEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { GalaxyAuroraBg } from './live/GalaxyAuroraBg';

// ============================================================================
// ONE SHARED Z-INDEX SCALE ACROSS THE ENTIRE APP
// page 0 | sticky 10 | popover 50 | modal 100 | confirm 110 | toast 120
// ============================================================================
export const Z_INDEX = {
  page: 0,
  sticky: 10,
  popover: 50,
  modal: 100,
  confirm: 110,
  toast: 120,
} as const;

// Active overlay stack (module-level, zero React re-renders of background page)
const activeOverlayStack: string[] = [];
let savedBodyOverflow = '';
let savedScrollX = 0;
let savedScrollY = 0;

function lockBackgroundPage() {
  if (typeof document === 'undefined') return;
  savedBodyOverflow = document.body.style.overflow;
  savedScrollX = window.scrollX;
  savedScrollY = window.scrollY;
  document.body.style.overflow = 'hidden';

  const rootEl = document.getElementById('root') as
    | (HTMLElement & { inert?: boolean })
    | null;
  if (rootEl) {
    rootEl.setAttribute('aria-hidden', 'true');
    rootEl.setAttribute('inert', '');
    try {
      rootEl.inert = true;
    } catch {
      // Attribute fallback already set
    }
  }
}

function unlockBackgroundPage() {
  if (typeof document === 'undefined') return;
  document.body.style.overflow = savedBodyOverflow;

  const rootEl = document.getElementById('root') as
    | (HTMLElement & { inert?: boolean })
    | null;
  if (rootEl) {
    rootEl.removeAttribute('aria-hidden');
    rootEl.removeAttribute('inert');
    try {
      rootEl.inert = false;
    } catch {
      // Ignore
    }
  }

  if (window.scrollX !== savedScrollX || window.scrollY !== savedScrollY) {
    window.scrollTo(savedScrollX, savedScrollY);
  }
}

function pushOverlay(id: string): number {
  const idx = activeOverlayStack.indexOf(id);
  if (idx === -1) {
    if (activeOverlayStack.length === 0) {
      lockBackgroundPage();
    }
    activeOverlayStack.push(id);
  }
  return activeOverlayStack.length;
}

function removeOverlay(id: string) {
  const idx = activeOverlayStack.indexOf(id);
  if (idx !== -1) {
    activeOverlayStack.splice(idx, 1);
    if (activeOverlayStack.length === 0) {
      unlockBackgroundPage();
    }
  }
}

function isTopOverlay(id: string): boolean {
  return (
    activeOverlayStack.length > 0 &&
    activeOverlayStack[activeOverlayStack.length - 1] === id
  );
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  return Array.from(nodes).filter(
    (el) => el.offsetParent !== null || el === document.activeElement
  );
}

export type OverlayVariant = 'modal' | 'viewer' | 'confirm' | 'sheet';

export interface OverlayProps {
  isOpen: boolean;
  onClose: () => void;
  variant?: OverlayVariant;
  layer?: 'modal' | 'confirm';
  /** Explicitly render as a nested overlay (lighter 0.5 scrim + confirm z-index 110). Auto-detected if another overlay is already open. */
  nested?: boolean;
  /** Clicking the scrim closes the overlay. False for forms with typed data and for the chart viewer. */
  closeOnScrimClick?: boolean;
  /** Escape key closes the overlay (only when this overlay is topmost). */
  closeOnEscape?: boolean;
  /** Optional ref to receive focus immediately when opened (e.g. Cancel button in confirms, R input in Quick Add). */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  testId?: string;
  surfaceTestId?: string;
  /** Extra classes on the dialog surface (e.g. max-w-[640px]). */
  surfaceClassName?: string;
  surfaceStyle?: React.CSSProperties;
  /** Extra classes on the scrim container (e.g. items-end for bottom sheet). */
  backdropClassName?: string;
  children: React.ReactNode;
}

export const Overlay: React.FC<OverlayProps> = ({
  isOpen,
  onClose,
  variant = 'modal',
  layer,
  nested,
  closeOnScrimClick = true,
  closeOnEscape = true,
  initialFocusRef,
  ariaLabel,
  ariaLabelledBy,
  testId,
  surfaceTestId,
  surfaceClassName = '',
  surfaceStyle,
  backdropClassName = '',
  children,
}) => {
  const overlayId = useId();
  const [shouldRender, setShouldRender] = useState<boolean>(isOpen);
  const [isExiting, setIsExiting] = useState<boolean>(false);
  const [detectedNested, setDetectedNested] = useState<boolean>(false);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeOnEscapeRef = useRef(closeOnEscape);
  closeOnEscapeRef.current = closeOnEscape;
  const initialFocusRefHolder = useRef(initialFocusRef);
  initialFocusRefHolder.current = initialFocusRef;

  // Handle mount / 100ms opacity-only exit transition (instant under reduced motion)
  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setIsExiting(false);
      return;
    }
    if (!shouldRender) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setShouldRender(false);
      setIsExiting(false);
      return;
    }

    setIsExiting(true);
    const timer = window.setTimeout(() => {
      setShouldRender(false);
      setIsExiting(false);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [isOpen, shouldRender]);

  // Register in overlay stack, lock background page, trap Tab focus, handle Escape, restore focus on close
  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const depth = pushOverlay(overlayId);
    setDetectedNested(depth > 1);

    const focusTimer = window.setTimeout(() => {
      const targetRef = initialFocusRefHolder.current;
      if (targetRef?.current) {
        targetRef.current.focus();
      } else if (surfaceRef.current) {
        const focusables = getFocusableElements(surfaceRef.current);
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          surfaceRef.current.focus();
        }
      }
    }, 20);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopOverlay(overlayId)) return;

      if (e.key === 'Escape' && closeOnEscapeRef.current) {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab' && surfaceRef.current) {
        const focusables = getFocusableElements(surfaceRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          surfaceRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (!active || !surfaceRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
          return;
        }
        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown, true);
      removeOverlay(overlayId);
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === 'function') {
        window.setTimeout(() => {
          try {
            prev.focus();
          } catch {
            // Ignore if trigger unmounted
          }
        }, 0);
      }
    };
  }, [isOpen, overlayId]);

  if (!shouldRender || typeof document === 'undefined') {
    return null;
  }

  const isNested = Boolean(nested ?? detectedNested);
  const resolvedLayer =
    layer || (variant === 'confirm' || isNested ? 'confirm' : 'modal');
  const zIndex =
    resolvedLayer === 'confirm' ? Z_INDEX.confirm : Z_INDEX.modal;

  // Solid dark warm brown scrim (NO blur, NO backdrop-filter, NO gradients)
  const scrimBg = isNested
    ? 'rgba(28, 16, 10, 0.50)'
    : variant === 'viewer'
      ? 'rgba(20, 12, 8, 0.86)'
      : 'rgba(28, 16, 10, 0.78)';

  const defaultBackdropLayout =
    variant === 'sheet'
      ? 'flex items-end justify-center p-0'
      : variant === 'viewer'
        ? 'flex items-center justify-center px-[2.5vw] py-[3.5vh]'
        : 'flex items-center justify-center p-6';

  const defaultSurfaceBase =
    variant === 'sheet'
      ? 'w-full rounded-t-[16px] rounded-b-none bg-[#FFFBF2] border-t-[3px] border-x-[3px] border-b-0 border-[#5C3D2E] shadow-[0_24px_64px_rgba(0,0,0,0.45)] flex flex-col overflow-hidden outline-none'
      : variant === 'viewer'
        ? 'w-[94vw] h-[92vh] max-w-[94vw] max-h-[92vh] rounded-[16px] bg-[#FFFBF2] border-[3px] border-[#5C3D2E] shadow-[0_24px_64px_rgba(0,0,0,0.45)] flex flex-col overflow-hidden relative outline-none'
        : 'w-full rounded-[16px] bg-[#FFFBF2] border-[3px] border-[#5C3D2E] shadow-[0_24px_64px_rgba(0,0,0,0.45)] flex flex-col overflow-hidden outline-none';

  return createPortal(
    <div
      data-testid={testId || `overlay-scrim-${variant}`}
      data-overlay-variant={variant}
      data-overlay-nested={isNested ? 'true' : 'false'}
      onClick={() => {
        if (closeOnScrimClick && !isExiting) {
          onCloseRef.current();
        }
      }}
      style={{
        backgroundColor: scrimBg,
        zIndex,
      }}
      className={`no-print fixed inset-0 ${defaultBackdropLayout} ${
        isExiting ? 'overlay-scrim-exit' : 'overlay-scrim-enter'
      } ${backdropClassName}`}
    >
      <div
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        data-testid={surfaceTestId}
        onClick={(e) => e.stopPropagation()}
        style={surfaceStyle}
        className={`${defaultSurfaceBase} ${
          isExiting ? 'overlay-dialog-exit' : 'overlay-dialog-enter'
        } ${surfaceClassName}`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
};

// ============================================================================
// SHARED DARK BROWN DIALOG HEADER BAR (#5C3D2E + cream #FFFBF2 text & X button)
// In BACKTEST dialogs, `practiceStripe` renders a 6px lavender (#E2DCEB) stripe right below it.
// ============================================================================
export interface OverlayHeaderProps {
  title: React.ReactNode;
  titleId?: string;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  closeTestId?: string;
  practiceStripe?: boolean;
  rightContent?: React.ReactNode;
  testId?: string;
}

export const OverlayHeader: React.FC<OverlayHeaderProps> = ({
  title,
  titleId,
  subtitle,
  icon,
  onClose,
  closeLabel = 'Close dialog',
  closeTestId,
  practiceStripe = false,
  rightContent,
  testId,
}) => {
  return (
    <div className="shrink-0">
      <header
        data-testid={testId}
        className="live-galaxy-card live-galaxy-header h-[56px] min-h-[56px] max-h-[56px] px-4 bg-[#5C3D2E] text-[#FFFBF2] flex items-center justify-between gap-3"
      >
        <GalaxyAuroraBg variant="header" />
        <div className="flex items-center gap-2.5 min-w-0">
          {icon && <span className="shrink-0 text-[#FFFBF2]">{icon}</span>}
          <div className="min-w-0 flex flex-col justify-center">
            <h2
              id={titleId}
              className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#FFFBF2] leading-tight m-0 truncate"
            >
              {title}
            </h2>
            {subtitle && (
              <div className="text-[13px] font-bold text-[#F0DED4] leading-tight truncate">
                {subtitle}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {rightContent}
          {onClose && (
            <button
              type="button"
              data-testid={closeTestId}
              onClick={onClose}
              aria-label={closeLabel}
              title="Close (Esc)"
              className="w-[40px] h-[40px] rounded-xl bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/55 text-[#FFFBF2] flex items-center justify-center cursor-pointer transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </header>
      {practiceStripe && (
        <div
          data-testid="overlay-practice-stripe"
          className="h-[6px] w-full bg-[#E2DCEB] border-b border-[#5C3D2E]/40"
        />
      )}
    </div>
  );
};
