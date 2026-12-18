import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Printer,
  Check,
  X,
  Wallet,
  Lock,
} from 'lucide-react';
import {
  DayRecord,
  SessionChecklistState,
  DailyAuditState,
} from '../types/day';
import { AccountSettings, AccountSnapshot } from '../types/settings';
import {
  TradeEntry,
  TradeChartSlot,
  TradeChartAttachment,
} from '../types/trade';
import {
  calculateDayTotals,
  evaluateDayDiscipline,
  DayDisciplineStatus,
  getLatestEarlierLesson,
  getThisWeeksFocusFromPrevWeek,
} from '../utils/calculations';
import {
  computeOneR,
  ensureAccountsConfig,
  formatAccountChipLabel,
  formatAccountDollarsCompact,
  formatAccountSizeShort,
  getAccountForDay,
} from '../utils/accountProfiles';
import { getEffectiveDayMode } from '../utils/tradingMode';
import { Z_INDEX } from '../components/Overlay';
import {
  formatReadableDate,
  getTodayDateISO,
  shiftDateISO,
} from '../utils/formatters';
import { prefetchDaySignedUrls } from '../utils/chartStorage';
import { EffectiveLayout } from '../hooks/useLayoutMode';
import { DisciplineGauge } from '../components/DisciplineGauge';
import { ChecklistCard } from '../components/ChecklistCard';
import {
  TradeTable,
  ExternalTradeModalRequest,
} from '../components/TradeTable';
import { ChartsOfTheDayCard } from '../components/ChartsOfTheDayCard';
import { AddChartModal } from '../components/AddChartModal';
import {
  AuditForm,
  FeelingsCard,
  FeelingsAndLessonSection,
} from '../components/AuditForm';

const LazyChartViewerModal = React.lazy(
  () => import('../components/ChartViewerModal')
);

interface DailyTrackerProps {
  userId?: string | null;
  effectiveLayout?: EffectiveLayout;
  selectedDate: string;
  onSelectDate: (dateIso: string) => void;
  day: DayRecord;
  daysMap: Record<string, DayRecord>;
  viewDaysMap?: Record<string, DayRecord>;
  settings: AccountSettings;
  onUpdateChecklist: (patch: Partial<SessionChecklistState>) => void;
  onUpdateSettings: (patch: Partial<AccountSettings>) => void;
  onAddTrade: (customPayload?: Partial<TradeEntry>) => {
    ok: boolean;
    reason?: string;
  };
  onUpdateTrade: (tradeId: string, patch: Partial<TradeEntry>) => void;
  onDeleteTrade: (tradeId: string) => void;
  onUpdateDayAccount?: (snapshot: AccountSnapshot) => void;
  onUpdateAudit: (patch: Partial<DailyAuditState>) => void;
  onNotify: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info',
    actionLabel?: string,
    onAction?: () => void
  ) => void;
}

function getWeekDatesMondayToSunday(selectedDateIso: string) {
  const [y, m, d] = selectedDateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const dayOfWeek = dt.getUTCDay();
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const letters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return letters.map((letter, idx) => {
    const dateIso = shiftDateISO(selectedDateIso, offsetToMonday + idx);
    return {
      letter,
      dateIso,
      dayNum: Number(dateIso.split('-')[2]),
    };
  });
}

export const DailyTracker: React.FC<DailyTrackerProps> = React.memo(
  ({
    userId,
    effectiveLayout = 'desktop',
    selectedDate,
    onSelectDate,
    day,
    daysMap,
    viewDaysMap,
    settings,
    onUpdateChecklist,
    onUpdateSettings,
    onAddTrade,
    onUpdateTrade,
    onDeleteTrade,
    onUpdateDayAccount,
    onUpdateAudit,
    onNotify,
  }) => {
    const [isWide3Col, setIsWide3Col] = useState<boolean>(() =>
      typeof window !== 'undefined' ? window.innerWidth >= 1300 : true
    );
    const [isTabletLandscape, setIsTabletLandscape] = useState<boolean>(() =>
      typeof window !== 'undefined' ? window.innerWidth >= 1000 : true
    );
    const [savedBanner, setSavedBanner] = useState(false);

    // Unified Add Chart Modal State (§1)
    const [addChartModalState, setAddChartModalState] = useState<{
      open: boolean;
      requestedTradeId: string | null;
      initialPastedFile: File | Blob | null;
    }>({
      open: false,
      requestedTradeId: null,
      initialPastedFile: null,
    });

    // 600ms soft outline highlight on Charts of the Day trade group after saving charts (§1)
    const [highlightedTradeId, setHighlightedTradeId] = useState<string | null>(
      null
    );

    // In-App Chart Viewer State
    const [viewerState, setViewerState] = useState<{
      open: boolean;
      tradeId: string | null;
      slot: TradeChartSlot | null;
    }>({
      open: false,
      tradeId: null,
      slot: null,
    });

    // External Modal Request for TradeTable (e.g. from Viewer "Edit trade" or AddChartModal "Log a trade first" -> ADD TRADE)
    const [externalModalRequest, setExternalModalRequest] =
      useState<ExternalTradeModalRequest | null>(null);

    useEffect(() => {
      const mqlWide = window.matchMedia('(min-width: 1300px)');
      const mqlTabletLand = window.matchMedia('(min-width: 1000px)');
      const onWideChange = (e: MediaQueryListEvent) => setIsWide3Col(e.matches);
      const onLandChange = (e: MediaQueryListEvent) =>
        setIsTabletLandscape(e.matches);
      setIsWide3Col(mqlWide.matches);
      setIsTabletLandscape(mqlTabletLand.matches);

      if (mqlWide.addEventListener && mqlTabletLand.addEventListener) {
        mqlWide.addEventListener('change', onWideChange);
        mqlTabletLand.addEventListener('change', onLandChange);
        return () => {
          mqlWide.removeEventListener('change', onWideChange);
          mqlTabletLand.removeEventListener('change', onLandChange);
        };
      }
    }, []);

    // Fetch signed URLs in one batch per day and cache them in memory
    useEffect(() => {
      void prefetchDaySignedUrls(day);
    }, [day]);

    // Quick Paste on TODAY page (§1):
    // While TODAY is open and no text field is focused (and no modal/dialog is already open),
    // pressing Ctrl+V with an image on the clipboard opens the Add chart modal with the pasted image
    // placed in the first empty slot of the pre-selected trade. Plain text pastes are ignored.
    useEffect(() => {
      const handlePagePaste = (e: ClipboardEvent) => {
        if (addChartModalState.open || viewerState.open) return;
        if (document.querySelector('[role="dialog"]')) return;

        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl) {
          const tag = activeEl.tagName;
          if (
            tag === 'INPUT' ||
            tag === 'TEXTAREA' ||
            tag === 'SELECT' ||
            activeEl.isContentEditable
          ) {
            return;
          }
        }

        const items = e.clipboardData?.items;
        if (!items) return;

        let imageFile: File | null = null;
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            imageFile = item.getAsFile();
            break;
          }
        }

        if (!imageFile) {
          // Ignore pastes of plain text (§1)
          return;
        }

        e.preventDefault();
        setAddChartModalState({
          open: true,
          requestedTradeId: null,
          initialPastedFile: imageFile,
        });
      };

      window.addEventListener('paste', handlePagePaste);
      return () => window.removeEventListener('paste', handlePagePaste);
    }, [addChartModalState.open, viewerState.open]);

    const todayIso = getTodayDateISO();
    const effectiveDayMode = getEffectiveDayMode(day, settings);
    const dayAccount = getAccountForDay(day, settings);
    const modeProfiles =
      effectiveDayMode === 'demo'
        ? ensureAccountsConfig(settings).demo.profiles
        : ensureAccountsConfig(settings).live.profiles;
    const habitDaysMap = viewDaysMap ?? daysMap;

    const [isAccountPopoverOpen, setIsAccountPopoverOpen] = useState(false);
    const [draftAccSize, setDraftAccSize] = useState<string>(
      String(dayAccount.size)
    );
    const [draftAccRiskPct, setDraftAccRiskPct] = useState<string>(
      String(dayAccount.riskPct)
    );
    const [draftAccLabel, setDraftAccLabel] = useState<string>(
      dayAccount.label
    );
    const [draftAccProfileId, setDraftAccProfileId] = useState<
      string | undefined
    >(dayAccount.profileId);
    const accountPopoverWrapRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      setIsAccountPopoverOpen(false);
    }, [selectedDate]);

    useEffect(() => {
      if (!isAccountPopoverOpen) return;
      setDraftAccSize(String(dayAccount.size));
      setDraftAccRiskPct(String(dayAccount.riskPct));
      setDraftAccLabel(dayAccount.label);
      setDraftAccProfileId(dayAccount.profileId);
    }, [
      isAccountPopoverOpen,
      dayAccount.size,
      dayAccount.riskPct,
      dayAccount.label,
      dayAccount.profileId,
    ]);

    useEffect(() => {
      if (!isAccountPopoverOpen) return;
      const onMouseDown = (e: MouseEvent) => {
        if (
          accountPopoverWrapRef.current &&
          e.target instanceof Node &&
          !accountPopoverWrapRef.current.contains(e.target)
        ) {
          setIsAccountPopoverOpen(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setIsAccountPopoverOpen(false);
        }
      };
      document.addEventListener('mousedown', onMouseDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [isAccountPopoverOpen]);

    const handleConfirmDayAccountChange = (e: React.FormEvent) => {
      e.preventDefault();
      if (!onUpdateDayAccount) return;
      const nextSize = Math.max(100, Number(draftAccSize) || dayAccount.size);
      const nextRiskPct = Math.max(
        0.1,
        Math.min(20, Number(draftAccRiskPct) || dayAccount.riskPct)
      );
      onUpdateDayAccount({
        profileId: draftAccProfileId,
        label: draftAccLabel.trim(),
        size: nextSize,
        riskPct: nextRiskPct,
      });
      setIsAccountPopoverOpen(false);
      onNotify(
        `Updated account for ${shortSelectedDate} to ${formatAccountSizeShort(nextSize)} (${nextRiskPct}%)`,
        'info'
      );
    };

    const dayEval = evaluateDayDiscipline(day, settings);
    const { totalPnl, totalR } = calculateDayTotals(day);
    const latestEarlierLesson = getLatestEarlierLesson(
      habitDaysMap,
      selectedDate
    );
    const thisWeeksFocus = getThisWeeksFocusFromPrevWeek(
      settings,
      selectedDate
    );

    const weekDays = getWeekDatesMondayToSunday(selectedDate);

    const handleSaveToday = () => {
      onUpdateAudit({ savedAt: new Date().toISOString() });
      setSavedBanner(true);
      onNotify('Saved today’s tracker sheet!', 'success');
      setTimeout(() => {
        setSavedBanner(false);
      }, 2000);
    };

    const handleOpenChartViewer = useCallback(
      (tradeId: string, slot?: TradeChartSlot) => {
        setViewerState({
          open: true,
          tradeId,
          slot: slot || null,
        });
      },
      []
    );

    const handleOpenAddChartModal = useCallback(
      (requestedTradeId?: string | null) => {
        setAddChartModalState({
          open: true,
          requestedTradeId: requestedTradeId || null,
          initialPastedFile: null,
        });
      },
      []
    );

    const handleSaveTradeChartsFromModal = useCallback(
      (tradeId: string, nextCharts: TradeChartAttachment[]) => {
        onUpdateTrade(tradeId, { charts: nextCharts });
      },
      [onUpdateTrade]
    );

    const handleChartSavedSuccess = useCallback((savedTradeId: string) => {
      setHighlightedTradeId(savedTradeId);
      window.setTimeout(() => {
        setHighlightedTradeId((prev) =>
          prev === savedTradeId ? null : prev
        );
      }, 650);
    }, []);

    const handleOpenNewTradeFromAddChartModal = useCallback(() => {
      setExternalModalRequest({
        mode: 'new',
        openChartsSection: false,
        nonce: Date.now(),
      });
    }, []);

    const handleEditTradeFromViewer = useCallback((trade: TradeEntry) => {
      setExternalModalRequest({
        mode: 'edit',
        trade,
        openChartsSection: false,
        nonce: Date.now(),
      });
    }, []);

    const readableSelectedDate = formatReadableDate(selectedDate);
    const shortSelectedDate = readableSelectedDate.replace(/,\s*\d{4}$/, '');

    // Shared Date Row + Weekly Habit Row + 3 Stat Cards
    const topLeftStatsBlock = (
      <div className="space-y-2 shrink-0">
        {/* Date + Prev/Next + Today + Print locked to ONE fixed-height line (never wraps when Today appears) */}
        <div
          data-testid="today-date-bar"
          className="min-h-[48px] px-2.5 py-1.5 rounded-xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex flex-nowrap items-center justify-between gap-1.5 overflow-hidden"
        >
          <span
            title={readableSelectedDate}
            className="text-[15px] xl:text-[16px] font-extrabold text-[#5C3D2E] whitespace-nowrap truncate min-w-0"
          >
            <span className="hidden 2xl:inline">{readableSelectedDate}</span>
            <span className="2xl:hidden">{shortSelectedDate}</span>
          </span>

          <div className="no-print flex flex-nowrap items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="prev-day-btn"
              aria-label="Previous day"
              onClick={() => onSelectDate(shiftDateISO(selectedDate, -1))}
              title="Previous day"
              className="no-scale-active touch-btn w-[32px] h-[34px] rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <input
              type="date"
              data-testid="date-picker-input"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) onSelectDate(e.target.value);
              }}
              aria-label="Choose date"
              className="touch-input h-[34px] w-[132px] xl:w-[140px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] xl:text-[14.5px] font-bold text-[#5C3D2E] tabular-nums outline-none cursor-pointer shrink-0"
            />

            <button
              type="button"
              data-testid="next-day-btn"
              aria-label="Next day"
              onClick={() => onSelectDate(shiftDateISO(selectedDate, 1))}
              title="Next day"
              className="no-scale-active touch-btn w-[32px] h-[34px] rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            {selectedDate !== todayIso && (
              <button
                type="button"
                data-testid="jump-today-btn"
                onClick={() => onSelectDate(todayIso)}
                className="no-scale-active touch-btn h-[34px] px-2.5 rounded-lg bg-[#F2D29B] hover:bg-[#ebc47f] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] whitespace-nowrap cursor-pointer shrink-0 transition-colors"
              >
                Today
              </button>
            )}

            {Boolean(settings.showPrintButton) && (
              <button
                type="button"
                onClick={() => window.print()}
                title="Print this page"
                aria-label="Print this page"
                className="no-scale-active no-print touch-btn h-[34px] px-2 rounded-lg bg-[#DCEEF2] hover:bg-[#cbe5eb] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0 transition-colors"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span className="hidden 2xl:inline">Print</span>
              </button>
            )}
          </div>
        </div>

        {/* Account Chip for This Day + Override Popover (Phase 1e) */}
        <div
          ref={accountPopoverWrapRef}
          className="relative flex items-center justify-between gap-2"
        >
          <button
            type="button"
            data-testid="today-account-chip"
            aria-expanded={isAccountPopoverOpen}
            aria-haspopup="dialog"
            onClick={() => setIsAccountPopoverOpen((v) => !v)}
            title={
              dayAccount.isLocked
                ? 'Locked to this day (tap to change for this day only)'
                : effectiveDayMode === 'demo'
                  ? 'Follows your active demo account (tap to override for this day)'
                  : 'Follows your active live account (tap to override for this day)'
            }
            className="no-scale-active touch-btn w-full min-h-[38px] px-3 py-1 rounded-xl bg-[#DCEEF2]/80 hover:bg-[#DCEEF2] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate tabular-nums">
              <Wallet className="w-4 h-4 text-[#5C3D2E] shrink-0" />
              {effectiveDayMode === 'demo' && (
                <span
                  data-testid="today-account-demo-badge"
                  className="px-1.5 py-0.2 rounded-full bg-[#F2D29B] border border-[#8B5E3C] font-heading text-[11px] font-bold uppercase text-[#5C3D2E] shrink-0"
                >
                  DEMO
                </span>
              )}
              <span className="truncate">
                {formatAccountChipLabel(dayAccount)}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 text-[12.5px] font-extrabold text-[#8B5E3C] shrink-0">
              {dayAccount.isLocked && <Lock className="w-3.5 h-3.5 shrink-0" />}
              <span>{dayAccount.isLocked ? 'Locked · Change' : 'Change'}</span>
            </span>
          </button>

          {isAccountPopoverOpen && (
            <div
              role="dialog"
              aria-label="Change account for this day"
              data-testid="today-account-popover"
              style={{ zIndex: Z_INDEX.popover }}
              className="overlay-popover-surface absolute left-0 top-full mt-2 w-[340px] sm:w-[370px] max-w-[calc(100vw-24px)] p-3.5 space-y-2.5 text-left"
            >
              <form
                onSubmit={handleConfirmDayAccountChange}
                className="space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-heading text-[15.5px] font-bold text-[#5C3D2E] leading-snug">
                    This day uses {formatAccountSizeShort(dayAccount.size)}.
                    Change for this day only?
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsAccountPopoverOpen(false)}
                    aria-label="Close account popover"
                    className="no-scale-active w-[30px] h-[30px] rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Quick saved profile buttons */}
                <div className="flex flex-wrap gap-1.5">
                  {modeProfiles.map((prof) => {
                    const isPicked =
                      Number(draftAccSize) === prof.size &&
                      Number(draftAccRiskPct) === prof.riskPct &&
                      draftAccLabel === prof.label;
                    return (
                      <button
                        key={prof.id}
                        type="button"
                        onClick={() => {
                          setDraftAccProfileId(prof.id);
                          setDraftAccLabel(prof.label);
                          setDraftAccSize(String(prof.size));
                          setDraftAccRiskPct(String(prof.riskPct));
                        }}
                        className={`no-scale-active px-2.5 py-1 rounded-full border text-[13px] font-extrabold tabular-nums cursor-pointer ${
                          isPicked
                            ? 'bg-[#BFE3C0] border-[#2F6B3A] text-[#14532d]'
                            : 'bg-[#FFFDF7] border-[#8B5E3C] text-[#5C3D2E]'
                        }`}
                      >
                        {prof.label
                          ? `${prof.label} (${formatAccountSizeShort(prof.size)})`
                          : formatAccountSizeShort(prof.size)}{' '}
                        · {prof.riskPct}%
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[12px] font-extrabold uppercase text-[#8B5E3C] mb-0.5">
                      Account Size ($)
                    </label>
                    <input
                      type="number"
                      min={100}
                      step={500}
                      aria-label="This day account size"
                      value={draftAccSize}
                      onChange={(e) => {
                        setDraftAccProfileId(undefined);
                        setDraftAccSize(e.target.value);
                      }}
                      className="w-full h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] tabular-nums outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-extrabold uppercase text-[#8B5E3C] mb-0.5">
                      Max Risk %
                    </label>
                    <input
                      type="number"
                      min={0.1}
                      max={20}
                      step={0.1}
                      aria-label="This day max risk percent"
                      value={draftAccRiskPct}
                      onChange={(e) => {
                        setDraftAccProfileId(undefined);
                        setDraftAccRiskPct(e.target.value);
                      }}
                      className="w-full h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] tabular-nums outline-none"
                    />
                  </div>
                </div>

                <div className="text-[13px] font-bold text-[#8B5E3C] tabular-nums">
                  New cap for {shortSelectedDate}:{' '}
                  <strong className="text-[#5C3D2E]">
                    {formatAccountDollarsCompact(
                      computeOneR(
                        Number(draftAccSize) || dayAccount.size,
                        Number(draftAccRiskPct) || dayAccount.riskPct
                      )
                    )}
                  </strong>{' '}
                  · Recalculates this day only.
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsAccountPopoverOpen(false)}
                    className="no-scale-active h-[38px] px-3.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    data-testid="today-account-confirm-btn"
                    className="no-scale-active h-[38px] px-4 rounded-xl bg-[#BFE3C0] hover:bg-[#add9af] border-2 border-[#2F6B3A] font-heading text-[14.5px] font-bold uppercase text-[#14532d] cursor-pointer transition-colors"
                  >
                    Confirm
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Slim This Week's Habit Row (M T W T F S S) */}
        <div className="px-3 py-1.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="font-heading text-[15px] sm:text-[16px] font-bold uppercase text-[#8B5E3C]">
              THIS WEEK&apos;S HABIT ROW
            </span>
            <div className="flex items-center gap-2 text-[14px] font-bold text-[#5C3D2E]">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded-full bg-[#BFE3C0] border border-[#8B5E3C]" />
                Clean
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded-full bg-[#F7E2A0] border border-[#8B5E3C]" />
                Almost
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-3 rounded-full bg-[#F5B8B0] border border-[#8B5E3C]" />
                Broken
              </span>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-2">
            {weekDays.map((wd) => {
              const targetHabitDay =
                wd.dateIso === selectedDate ? day : habitDaysMap[wd.dateIso];
              const evalRes = evaluateDayDiscipline(targetHabitDay, settings);
              const status: DayDisciplineStatus = evalRes.status;
              const isSelected = wd.dateIso === selectedDate;
              const isTodayHabit = wd.dateIso === getTodayDateISO();

              return (
                <button
                  key={wd.dateIso}
                  type="button"
                  data-testid={`week-day-${wd.dateIso}`}
                  data-status={status}
                  data-live-selected={isSelected ? 'true' : undefined}
                  onClick={() => onSelectDate(wd.dateIso)}
                  title={`Open ${wd.dateIso}`}
                  className={`touch-btn flex flex-col items-center justify-center py-1 rounded-xl cursor-pointer ${
                    isSelected ? 'bg-[#F2D29B]/75 ring-2 ring-[#8B5E3C]' : ''
                  }`}
                >
                  <span className="font-heading text-[15px] font-bold text-[#8B5E3C] leading-none">
                    {wd.letter}
                  </span>
                  <div
                    className={`mt-1 w-8 h-8 rounded-full border-2 border-[#8B5E3C] flex items-center justify-center ${
                      isTodayHabit ? 'live-today-ring' : ''
                    } ${
                      status === 'green'
                        ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                        : status === 'yellow'
                          ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                          : status === 'red'
                            ? 'bg-[#F5B8B0] text-[#9B2C20]'
                            : 'bg-[#FFFBF2] text-[#8B5E3C]'
                    }`}
                  >
                    {status === 'green' && (
                      <Check className="w-4 h-4 stroke-[3]" />
                    )}
                    {status === 'yellow' && (
                      <span className="text-[16px] font-extrabold leading-none">
                        ~
                      </span>
                    )}
                    {status === 'red' && <X className="w-4 h-4 stroke-[3]" />}
                    {status === 'empty' && (
                      <span className="text-[15px] font-bold">{wd.dayNum}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3 Stat Cards */}
        <DisciplineGauge
          score={dayEval.score}
          breakdown={dayEval.breakdown}
          effectiveLayout={effectiveLayout}
          dailyPnl={totalPnl}
          tradesCount={day.trades.length}
          maxTrades={dayEval.maxTradesLimit}
          isEmpty={dayEval.isEmpty}
          overTradingReason={dayEval.overTradingReason}
        />
      </div>
    );

    // Middle column / Trades panel: My Trades Today + Total today bar get the freed space (§2)
    const tradesOnlyColumnContent = (
      <div className="flex flex-col h-full min-h-0">
        <TradeTable
          userId={userId}
          day={day}
          daysMap={daysMap}
          trades={day.trades}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onAddTrade={onAddTrade}
          onUpdateTrade={onUpdateTrade}
          onDeleteTrade={onDeleteTrade}
          onNotify={onNotify}
          dailyPnl={totalPnl}
          dailyR={totalR}
          onOpenChartViewer={handleOpenChartViewer}
          onOpenAddChartModal={handleOpenAddChartModal}
          externalModalRequest={externalModalRequest}
        />
      </div>
    );

    const chartsOfTheDayCardElement = (
      <ChartsOfTheDayCard
        day={day}
        settings={settings}
        highlightedTradeId={highlightedTradeId}
        onOpenViewer={handleOpenChartViewer}
        onOpenAddChartModal={handleOpenAddChartModal}
      />
    );

    const modalsOverlay = (
      <>
        <AddChartModal
          isOpen={addChartModalState.open}
          userId={userId || 'anon'}
          day={day}
          requestedTradeId={addChartModalState.requestedTradeId}
          initialPastedFile={addChartModalState.initialPastedFile}
          onConsumedInitialPastedFile={() =>
            setAddChartModalState((prev) => ({
              ...prev,
              initialPastedFile: null,
            }))
          }
          onClose={() =>
            setAddChartModalState({
              open: false,
              requestedTradeId: null,
              initialPastedFile: null,
            })
          }
          onSaveTradeCharts={handleSaveTradeChartsFromModal}
          onChartSavedSuccess={handleChartSavedSuccess}
          onOpenAddTrade={handleOpenNewTradeFromAddChartModal}
          onNotify={(title, type) => onNotify(title, type)}
        />

        {viewerState.open ? (
          <Suspense fallback={null}>
            <LazyChartViewerModal
              isOpen={viewerState.open}
              day={day}
              settings={settings}
              initialTradeId={viewerState.tradeId}
              initialSlot={viewerState.slot}
              onClose={() =>
                setViewerState({ open: false, tradeId: null, slot: null })
              }
              onUpdateTrade={onUpdateTrade}
              onEditTrade={handleEditTradeFromViewer}
            />
          </Suspense>
        ) : null}
      </>
    );

    const demoBannerStrip =
      effectiveDayMode === 'demo' ? (
        <div
          data-testid="today-demo-mode-banner"
          role="status"
          className="no-print shrink-0 px-3 py-1 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] flex items-center justify-between gap-2"
        >
          <span className="font-heading uppercase tracking-wide">
            DEMO MODE - practice account
          </span>
          <span className="hidden sm:inline text-[12.5px] font-bold opacity-90">
            Kept separate from live stats
          </span>
        </div>
      ) : null;

    // ========================================================================
    // TABLET LAYOUT (§2: Tablet Landscape places Charts of the Day in the RIGHT column below End-of-Day Review;
    // Tablet Portrait places Charts of the Day in its own card below My Trades Today in the grid)
    // ========================================================================
    if (effectiveLayout === 'tablet') {
      return (
        <div className="h-full min-h-0 flex flex-col gap-1.5">
          {demoBannerStrip}
          <div className="today-tablet-grid flex-1 min-h-0">
            {/* AREA 1: OVERVIEW (Date row, weekly habit row, 3 stat cards) */}
            <div className="today-area-overview paper-sheet p-2.5 sm:p-3 flex flex-col min-h-0 panel-scroll">
              {topLeftStatsBlock}
            </div>

            {/* AREA 2: PREP (Before You Trade checklist + Feelings chips) */}
            <div className="today-area-prep paper-sheet p-2.5 sm:p-3 flex flex-col gap-2 min-h-0 panel-scroll">
              <ChecklistCard
                checklist={day.checklist}
                tradesCount={day.trades.length}
                selectedDate={selectedDate}
                latestEarlierLesson={latestEarlierLesson}
                thisWeeksFocus={thisWeeksFocus}
                onSelectDate={onSelectDate}
                onUpdate={onUpdateChecklist}
              />
              <FeelingsCard day={day} onUpdateAudit={onUpdateAudit} />
            </div>

            {/* AREA 3: MY TRADES TODAY (trades list and Total today bar get the freed space — §2) */}
            <div className="today-area-trades paper-sheet p-2.5 sm:p-3 flex flex-col min-h-0 h-full">
              {tradesOnlyColumnContent}
            </div>

            {/* TABLET PORTRAIT (< 1000px): CHARTS OF THE DAY as its own card below My Trades Today in the grid (§2) */}
            {!isTabletLandscape && (
              <div
                data-testid="tablet-portrait-charts-panel"
                className="today-area-charts paper-sheet p-2.5 sm:p-3 flex flex-col min-h-0 panel-scroll"
              >
                {chartsOfTheDayCardElement}
              </div>
            )}

            {/* AREA 4: REVIEW (End-of-Day Review + [Tablet Landscape: Charts of the Day below End-of-Day Review] + Lesson for Tomorrow, with SAVE TODAY pinned at bottom) */}
            <div className="today-area-review paper-sheet p-2.5 sm:p-3 flex flex-col min-h-0 h-full gap-2">
              <div className="flex-1 panel-scroll flex flex-col gap-2.5 min-h-0 pr-0.5">
                <AuditForm
                  day={day}
                  settings={settings}
                  onUpdateAudit={onUpdateAudit}
                />

                {isTabletLandscape && chartsOfTheDayCardElement}

                <div className="flex flex-col min-h-[76px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] overflow-hidden shrink-0">
                  <div className="px-3 py-1 bg-[#E8E0A9] border-b-2 border-[#8B5E3C] shrink-0">
                    <label
                      htmlFor="tablet-lesson-notepad"
                      className="font-heading text-[16px] sm:text-[18px] font-bold uppercase text-[#8B5E3C] block cursor-pointer"
                    >
                      LESSON FOR TOMORROW
                    </label>
                  </div>
                  <div className="p-1.5 flex-1 flex flex-col min-h-0">
                    <textarea
                      id="tablet-lesson-notepad"
                      rows={2}
                      value={day.audit.keyLesson || ''}
                      onChange={(e) =>
                        onUpdateAudit({ keyLesson: e.target.value })
                      }
                      placeholder="Write one simple thing to remember tomorrow..."
                      className="lined-notepad flex-1 w-full px-2 text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none border-0 min-h-[48px]"
                    />
                  </div>
                </div>
              </div>

              <div className="no-print shrink-0">
                <button
                  type="button"
                  onClick={handleSaveToday}
                  className={`touch-btn w-full min-h-[48px] rounded-xl border-2 border-[#8B5E3C] font-heading text-[18px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                    savedBanner
                      ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                      : 'bg-[#F2D29B] text-[#5C3D2E]'
                  }`}
                >
                  {savedBanner ? 'Saved ✓' : 'SAVE TODAY'}
                </button>
              </div>
            </div>
          </div>

          {modalsOverlay}
        </div>
      );
    }

    // ========================================================================
    // DESKTOP LAYOUT (3-Column >= 1300px, 2-Column < 1300px)
    // - 3-Column: Charts of the Day sits in the RIGHT column below End-of-Day Review (§2).
    //   The right column is a scrollable panel only if its content is taller than the screen (no nested scroll).
    //   In the middle column, the trades list and Total today bar get the freed space.
    // ========================================================================
    if (isWide3Col) {
      return (
        <div className="h-full min-h-0 flex flex-col gap-1.5">
          {demoBannerStrip}
          <div className="today-grid flex-1 min-h-0">
            {/* LEFT COLUMN (27%): Date + Weekly row + 3 stat cards + Feelings + Lesson + Pinned SAVE TODAY */}
            <div
              data-testid="desktop-left-column"
              className="paper-sheet p-3.5 flex flex-col min-h-0 h-full gap-2.5 panel-scroll"
            >
              {topLeftStatsBlock}
              <FeelingsAndLessonSection
                day={day}
                onUpdateAudit={onUpdateAudit}
                onNotify={onNotify}
              />
            </div>

            {/* MIDDLE COLUMN (38%): My Trades Today (trades list and Total today bar get the freed space — §1 & §2) */}
            <div
              data-testid="desktop-middle-column"
              className="paper-sheet p-3.5 flex flex-col min-h-0 h-full"
            >
              {tradesOnlyColumnContent}
            </div>

            {/* RIGHT COLUMN (35%): Before You Trade checklist + End-of-Day Review + Charts of the Day (2 thumbnails per row — §1, §2 & §3) */}
            <div
              data-testid="desktop-right-column"
              className="paper-sheet p-3.5 panel-scroll flex flex-col gap-3 min-h-0 h-full"
            >
              <ChecklistCard
                checklist={day.checklist}
                tradesCount={day.trades.length}
                selectedDate={selectedDate}
                latestEarlierLesson={latestEarlierLesson}
                thisWeeksFocus={thisWeeksFocus}
                onSelectDate={onSelectDate}
                onUpdate={onUpdateChecklist}
              />
              <AuditForm
                day={day}
                settings={settings}
                onUpdateAudit={onUpdateAudit}
              />
              {chartsOfTheDayCardElement}
            </div>
          </div>

          {modalsOverlay}
        </div>
      );
    }

    // Desktop narrower 2-column (< 1300px): Left column has overview/checklist/feelings; Right column has Trades + End-of-Day Review + Charts of the Day
    return (
      <div className="h-full min-h-0 flex flex-col gap-1.5">
        {demoBannerStrip}
        <div className="today-grid flex-1 min-h-0">
          <div className="paper-sheet p-3.5 panel-scroll flex flex-col gap-3 min-h-0 h-full">
            {topLeftStatsBlock}
            <ChecklistCard
              checklist={day.checklist}
              tradesCount={day.trades.length}
              selectedDate={selectedDate}
              latestEarlierLesson={latestEarlierLesson}
              thisWeeksFocus={thisWeeksFocus}
              onSelectDate={onSelectDate}
              onUpdate={onUpdateChecklist}
            />
            <FeelingsAndLessonSection
              day={day}
              onUpdateAudit={onUpdateAudit}
              onNotify={onNotify}
            />
          </div>

          <div
            data-testid="desktop-right-column"
            className="paper-sheet p-3.5 panel-scroll flex flex-col min-h-0 h-full gap-3"
          >
            <div className="flex flex-col min-h-[260px] flex-1">
              {tradesOnlyColumnContent}
            </div>
            <AuditForm
              day={day}
              settings={settings}
              onUpdateAudit={onUpdateAudit}
            />
            {chartsOfTheDayCardElement}
          </div>
        </div>

        {modalsOverlay}
      </div>
    );
  }
);

DailyTracker.displayName = 'DailyTracker';
export default DailyTracker;
