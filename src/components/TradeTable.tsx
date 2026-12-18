import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Plus,
  Trash2,
  Edit3,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Image as ImageIcon,
  Lock,
} from 'lucide-react';
import { Overlay, OverlayHeader } from './Overlay';
import {
  TradeEntry,
  TradingSession,
  MistakeTag,
  MANUAL_MISTAKE_TAGS,
  TradeChartAttachment,
  TradeChartSlot,
} from '../types/trade';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import {
  isTradeRiskViolated,
  isMinorMistake,
  getDayMaxTradesLimit,
  getDayOverTradesCount,
  isTradeOverLimit,
  getEffectiveTradeMistakes,
  getRecentTradedPairs,
  calculateTradeR,
} from '../utils/calculations';
import { getAccountForDay } from '../utils/accountProfiles';
import { formatCurrency, formatRMultiple } from '../utils/formatters';
import {
  getCurrentLocalHHMM,
  isValidEntryTime,
} from '../utils/timeDayAnalytics';
import { removeChartFilesFromStorage } from '../utils/chartStorage';
import { AnimatedNumber } from './animations/AnimatedNumber';
import { TradeChartsFormSection } from './TradeChartsFormSection';

export interface ExternalTradeModalRequest {
  mode: 'new' | 'edit';
  trade?: TradeEntry;
  openChartsSection?: boolean;
  nonce: number;
}

interface TradeTableProps {
  userId?: string | null;
  day: DayRecord;
  daysMap?: Record<string, DayRecord>;
  trades: TradeEntry[];
  settings: AccountSettings;
  onUpdateSettings: (patch: Partial<AccountSettings>) => void;
  onAddTrade: (customPayload?: Partial<TradeEntry>) => {
    ok: boolean;
    reason?: string;
  };
  onUpdateTrade: (tradeId: string, patch: Partial<TradeEntry>) => void;
  onDeleteTrade: (tradeId: string) => void;
  onNotify: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info',
    actionLabel?: string,
    onAction?: () => void
  ) => void;
  dailyPnl: number;
  dailyR: number;
  onOpenChartViewer?: (tradeId: string, slot?: TradeChartSlot) => void;
  onOpenAddChartModal?: (requestedTradeId?: string | null) => void;
  externalModalRequest?: ExternalTradeModalRequest | null;
}

interface TradeRowCardProps {
  trade: TradeEntry;
  tradeIndex: number;
  day: DayRecord;
  settings: AccountSettings;
  isConfirmingDelete: boolean;
  onEdit: (trade: TradeEntry, openCharts?: boolean) => void;
  onToggleConfirmDelete: (tradeId: string) => void;
  onConfirmDelete: (tradeId: string) => void;
  onCancelDelete: () => void;
  onOpenChartViewer?: (tradeId: string, slot?: TradeChartSlot) => void;
  onOpenAddChartModal?: (requestedTradeId?: string | null) => void;
}

const TradeRowCard: React.FC<TradeRowCardProps> = React.memo(
  ({
    trade,
    tradeIndex,
    day,
    settings,
    isConfirmingDelete,
    onEdit,
    onToggleConfirmDelete,
    onConfirmDelete,
    onCancelDelete,
    onOpenChartViewer,
    onOpenAddChartModal,
  }) => {
    const violated = isTradeRiskViolated(trade, settings, day);
    const overLimit = isTradeOverLimit(tradeIndex, day, settings);
    const effectiveMistakes = getEffectiveTradeMistakes(
      trade,
      tradeIndex,
      day,
      settings
    );
    const isWin = trade.outcome >= 0;
    const sessionName =
      trade.session === 'London'
        ? 'London'
        : trade.session === 'NY'
          ? 'NY'
          : 'Outside';
    const tradeR = calculateTradeR(trade);
    const rString = formatRMultiple(tradeR);
    const chartsCount = trade.charts?.length || 0;

    return (
      <div
        data-testid={`trade-card-${tradeIndex + 1}`}
        className={`trade-row-card-container rounded-xl bg-[#FFFDF7] border-2 px-3.5 py-2.5 space-y-1.5 ${
          overLimit ? 'border-[#9B2C20]' : 'border-[#8B5E3C]'
        }`}
      >
        {/* Line 1: Trade #, pair, session chip, money risked | Result badge + Edit/Delete icon buttons (single row when card >= 560px — §1) */}
        <div
          data-testid={`trade-card-line1-${tradeIndex + 1}`}
          className="trade-row-line1"
        >
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            <span
              className={`px-2 py-0.5 rounded-lg border font-heading text-[15px] sm:text-[16px] font-bold shrink-0 ${
                overLimit
                  ? 'bg-[#F5B8B0] border-[#9B2C20] text-[#9B2C20]'
                  : 'bg-[#DCEEF2] border-[#8B5E3C] text-[#8B5E3C]'
              }`}
            >
              #{tradeIndex + 1}
            </span>
            <span className="text-[17px] sm:text-[18px] font-extrabold text-[#5C3D2E] shrink-0">
              {trade.asset}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-[#F0DED4] border border-[#8B5E3C] text-[15px] sm:text-[16px] font-bold text-[#5C3D2E] shrink-0 tabular-nums">
              {trade.entryTime
                ? `${sessionName} · ${trade.entryTime}`
                : sessionName}
            </span>
            <span className="text-[15px] sm:text-[16px] font-semibold text-[#5C3D2E] whitespace-nowrap">
              Risk: <strong>{formatCurrency(trade.riskAmount)}</strong> (
              {trade.riskPercent}%)
            </span>
          </div>

          <div
            data-testid={`trade-card-actions-${tradeIndex + 1}`}
            className="flex items-center gap-1.5 sm:gap-2 shrink-0"
          >
            <span
              className={`px-2.5 py-1 rounded-xl border-2 border-[#8B5E3C] leading-none inline-flex items-baseline gap-1 whitespace-nowrap ${
                isWin
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : 'bg-[#F5B8B0] text-[#9B2C20]'
              }`}
            >
              <strong className="text-[17px] sm:text-[18px] font-extrabold">
                {formatCurrency(trade.outcome, true)}
              </strong>
              <span className="text-[14px] sm:text-[15px] font-bold opacity-90">
                / {rString}
              </span>
            </span>

            <button
              type="button"
              onClick={() => onEdit(trade, false)}
              aria-label="Edit trade"
              title="Edit trade"
              className="no-print trade-icon-btn rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0"
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onToggleConfirmDelete(trade.id)}
              aria-label="Delete trade"
              title="Delete trade"
              className="no-print trade-icon-btn rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline Delete Confirmation */}
        {isConfirmingDelete && (
          <div className="no-print px-3 py-2 rounded-xl bg-[#F5B8B0]/60 border-2 border-[#8B5E3C] flex items-center justify-between gap-2">
            <span className="text-[16px] font-bold text-[#9B2C20]">
              Delete this trade?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onConfirmDelete(trade.id)}
                className="touch-btn px-3.5 py-1.5 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#9B2C20] cursor-pointer"
              >
                Yes
              </button>
              <button
                type="button"
                onClick={onCancelDelete}
                className="touch-btn px-3.5 py-1.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Line 2: Risk limit warning, note, Charts chip / + Add chart chip, and mistake tags (§4) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-dotted border-[#8B5E3C]/40">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {violated && (
              <span className="px-2.5 py-0.5 rounded-lg bg-[#F5B8B0] border border-[#8B5E3C] text-[15px] font-extrabold text-[#9B2C20]">
                Over your risk limit!
              </span>
            )}
            {trade.notes && (
              <span className="text-[15px] text-[#5C3D2E] truncate max-w-md">
                {trade.notes}
              </span>
            )}

            {/* Charts count chip or soft "+ Add chart" chip (§1 & §4) */}
            {chartsCount > 0 ? (
              <button
                type="button"
                data-testid={`trade-charts-chip-${tradeIndex + 1}`}
                onClick={() => onOpenChartViewer?.(trade.id)}
                className="no-print px-2.5 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#8B5E3C]" />
                <span>
                  {chartsCount} {chartsCount === 1 ? 'chart' : 'charts'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                data-testid={`trade-add-chart-chip-${tradeIndex + 1}`}
                onClick={() => {
                  if (onOpenAddChartModal) {
                    onOpenAddChartModal(trade.id);
                  } else {
                    onEdit(trade, true);
                  }
                }}
                className="no-print px-2.5 py-0.5 rounded-full bg-[#FFFBF2] border border-dashed border-[#8B5E3C] text-[13px] font-bold text-[#8B5E3C] inline-flex items-center gap-1 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>+ Add chart</span>
              </button>
            )}
          </div>

          {effectiveMistakes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {effectiveMistakes.map((m) => {
                const minor = isMinorMistake(m);
                const isOverTradeChip = m === 'Over Trading';
                return (
                  <span
                    key={m}
                    data-testid={
                      isOverTradeChip ? 'over-trading-chip' : undefined
                    }
                    className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[14px] font-extrabold ${
                      isOverTradeChip
                        ? 'bg-[#F5B8B0] text-[#9B2C20]'
                        : minor
                          ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                          : 'bg-[#F8D0CC] text-[#9B2C20]'
                    }`}
                  >
                    {m}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }
);

TradeRowCard.displayName = 'TradeRowCard';

export const TradeTable: React.FC<TradeTableProps> = React.memo(
  ({
    userId,
    day,
    daysMap = {},
    trades,
    settings,
    onAddTrade,
    onUpdateTrade,
    onDeleteTrade,
    onNotify,
    dailyPnl,
    dailyR,
    onOpenChartViewer,
    onOpenAddChartModal,
    externalModalRequest,
  }) => {
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isOverLimitConfirmOpen, setIsOverLimitConfirmOpen] = useState(false);
    const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
    const overLimitCancelRef = useRef<HTMLButtonElement | null>(null);
    const discardCancelRef = useRef<HTMLButtonElement | null>(null);
    const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
    const [draftTradeId, setDraftTradeId] = useState<string>('');
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(
      null
    );
    const [showMoreDetails, setShowMoreDetails] = useState(false);

    // 5 Simple Fields for the Pop-up Form (+ optional Entry time)
    const [asset, setAsset] = useState('XAUUSD');
    const [session, setSession] = useState<TradingSession>('NY');
    const [entryTime, setEntryTime] = useState<string>('');
    const [riskDollar, setRiskDollar] = useState<string>('250');
    const [resultType, setResultType] = useState<'WIN' | 'LOSS'>('WIN');
    const [resultDollar, setResultDollar] = useState<string>('500');
    const [notes, setNotes] = useState('');

    // Optional More Details & Charts
    const [setupQuality, setSetupQuality] = useState<number>(4);
    const [disciplineScore, setDisciplineScore] = useState<number>(5);
    const [mistakes, setMistakes] = useState<MistakeTag[]>(['None']);
    const [charts, setCharts] = useState<TradeChartAttachment[]>([]);
    const [isChartUploading, setIsChartUploading] = useState<boolean>(false);

    const chartsSectionAnchorRef = useRef<HTMLDivElement | null>(null);
    const pendingOpenChartsSectionRef = useRef<boolean>(false);

    // Track visualViewport for on-screen virtual keyboard safety (§3.6)
    const [vvMetrics, setVvMetrics] = useState<{
      maxHeightPx: number | null;
      offsetY: number;
    }>({
      maxHeightPx: null,
      offsetY: 0,
    });

    useEffect(() => {
      if (
        (!isModalOpen && !isOverLimitConfirmOpen) ||
        typeof window === 'undefined'
      ) {
        return;
      }
      const vv = window.visualViewport;
      if (!vv) return;

      const updateMetrics = () => {
        const keyboardHeight = Math.max(
          0,
          window.innerHeight - (vv.offsetTop + vv.height)
        );
        setVvMetrics({
          maxHeightPx: Math.max(280, Math.round(vv.height * 0.92)),
          offsetY: keyboardHeight > 20 ? -Math.round(keyboardHeight / 2) : 0,
        });
      };

      updateMetrics();
      vv.addEventListener('resize', updateMetrics);
      vv.addEventListener('scroll', updateMetrics);
      return () => {
        vv.removeEventListener('resize', updateMetrics);
        vv.removeEventListener('scroll', updateMetrics);
      };
    }, [isModalOpen, isOverLimitConfirmOpen]);

    const dayAccount = getAccountForDay(day, settings);
    const maxRiskDollar = dayAccount.capDollars;
    const maxTradesLimit = getDayMaxTradesLimit(day, settings);
    const overTradesCount = getDayOverTradesCount(day, settings);
    const isAtOrOverLimit = trades.length >= maxTradesLimit;
    const isStrictlyOverLimit = trades.length > maxTradesLimit;

    const latestTradesCountRef = useRef(trades.length);
    latestTradesCountRef.current = trades.length;
    const latestLimitRef = useRef(maxTradesLimit);
    latestLimitRef.current = maxTradesLimit;

    const recentPairs = useMemo(
      () => getRecentTradedPairs(daysMap, day),
      [daysMap, day]
    );

    const scrollToChartsSection = () => {
      window.setTimeout(() => {
        chartsSectionAnchorRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 90);
    };

    const prepareAndOpenAddModal = (openCharts = false) => {
      const shouldOpenCharts =
        openCharts || pendingOpenChartsSectionRef.current;
      pendingOpenChartsSectionRef.current = false;
      const newId = `${day.date}-t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setEditingTradeId(null);
      setDraftTradeId(newId);
      setAsset(recentPairs[0] || 'XAUUSD');
      setSession('NY');
      setEntryTime(getCurrentLocalHHMM());
      setRiskDollar(String(maxRiskDollar));
      setResultType('WIN');
      setResultDollar(String(maxRiskDollar * 2));
      setNotes('');
      setSetupQuality(4);
      setDisciplineScore(5);
      setMistakes(['None']);
      setCharts([]);
      setIsChartUploading(false);
      setShowMoreDetails(shouldOpenCharts);
      setConfirmDiscardOpen(false);
      setIsOverLimitConfirmOpen(false);
      setIsModalOpen(true);
      if (shouldOpenCharts) {
        scrollToChartsSection();
      }
    };

    const handleTapAddTrade = (
      overrideCurrentCount?: number,
      openCharts = false
    ) => {
      const currentCount =
        typeof overrideCurrentCount === 'number'
          ? overrideCurrentCount
          : latestTradesCountRef.current;
      const limit = latestLimitRef.current;

      if (currentCount >= limit) {
        pendingOpenChartsSectionRef.current = openCharts;
        setIsOverLimitConfirmOpen(true);
        return;
      }
      prepareAndOpenAddModal(openCharts);
    };

    const openEditTradeModal = (t: TradeEntry, openCharts = false) => {
      setEditingTradeId(t.id);
      setDraftTradeId(t.id);
      setAsset(t.asset || 'XAUUSD');
      setSession(t.session === 'London' ? 'London' : 'NY');
      setEntryTime(t.entryTime || '');
      setRiskDollar(String(t.riskAmount || maxRiskDollar));
      setResultType(t.outcome >= 0 ? 'WIN' : 'LOSS');
      setResultDollar(String(Math.abs(t.outcome || 0)));
      setNotes(t.notes || '');
      setSetupQuality(t.setupQuality || 4);
      setDisciplineScore(t.disciplineScore || 5);
      const cleanedMistakes = (t.mistakes || []).filter(
        (m) => m !== 'Over Trading'
      );
      setMistakes(cleanedMistakes.length > 0 ? cleanedMistakes : ['None']);
      setCharts(t.charts || []);
      setIsChartUploading(false);
      setShowMoreDetails(openCharts);
      setConfirmDiscardOpen(false);
      setIsModalOpen(true);
      if (openCharts) {
        scrollToChartsSection();
      }
    };

    // Respond to external modal requests from ChartsOfTheDayCard or ChartViewerModal
    const lastNonceRef = useRef<number>(0);
    useEffect(() => {
      if (
        !externalModalRequest ||
        externalModalRequest.nonce === lastNonceRef.current
      ) {
        return;
      }
      lastNonceRef.current = externalModalRequest.nonce;
      if (externalModalRequest.mode === 'edit' && externalModalRequest.trade) {
        openEditTradeModal(
          externalModalRequest.trade,
          Boolean(externalModalRequest.openChartsSection)
        );
      } else {
        handleTapAddTrade(
          undefined,
          Boolean(externalModalRequest.openChartsSection)
        );
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [externalModalRequest]);

    const hasTypedTradeData =
      notes.trim().length > 0 ||
      (!editingTradeId && charts.length > 0) ||
      (!editingTradeId && mistakes.some((m) => m !== 'None'));

    const handleRequestCloseModal = () => {
      if (isChartUploading) return;
      if (confirmDiscardOpen) {
        setConfirmDiscardOpen(false);
        return;
      }
      if (hasTypedTradeData) {
        setConfirmDiscardOpen(true);
        return;
      }
      handleCloseModalWithoutSaving();
    };

    const handleCloseModalWithoutSaving = () => {
      if (isChartUploading) return;
      // If cancelling a brand-new trade draft, clean up any uploaded draft chart files
      if (!editingTradeId && charts.length > 0) {
        const draftUploadPaths = charts
          .filter((c) => c.type === 'upload' && c.imagePath)
          .map((c) => c.imagePath);
        if (draftUploadPaths.length > 0) {
          void removeChartFilesFromStorage(draftUploadPaths);
        }
      }
      setConfirmDiscardOpen(false);
      setIsModalOpen(false);
    };

    const toggleMistakeInModal = (tag: MistakeTag) => {
      if (tag === 'None') {
        setMistakes(['None']);
        return;
      }
      const withoutNone = mistakes.filter((m) => m !== 'None');
      const exists = withoutNone.includes(tag);
      const next = exists
        ? withoutNone.filter((m) => m !== tag)
        : [...withoutNone, tag];
      setMistakes(next.length === 0 ? ['None'] : next);
    };

    const handleSaveModal = (e: React.FormEvent) => {
      e.preventDefault();
      if (isChartUploading) return;

      const trimmedEntryTime = entryTime.trim();
      if (trimmedEntryTime && !isValidEntryTime(trimmedEntryTime)) {
        onNotify(
          'Entry time must be in 24-hour HH:MM format (e.g. 09:30).',
          'warning'
        );
        return;
      }
      const normalizedEntryTime = trimmedEntryTime || undefined;

      const numericRisk = Math.max(0, Number(riskDollar) || 0);
      const numericResultAbs = Math.max(0, Number(resultDollar) || 0);
      const signedOutcome =
        resultType === 'WIN' ? numericResultAbs : -numericResultAbs;
      const normalizedAsset = asset.trim().toUpperCase() || 'XAUUSD';

      if (editingTradeId) {
        onUpdateTrade(editingTradeId, {
          asset: normalizedAsset,
          session,
          entryTime: normalizedEntryTime,
          riskAmount: numericRisk,
          outcome: signedOutcome,
          notes: notes.trim(),
          setupQuality,
          disciplineScore,
          mistakes,
          charts,
        });
        onNotify('Trade updated!', 'success');
      } else {
        const createdTradeId = draftTradeId;
        const res = onAddTrade({
          id: createdTradeId,
          asset: normalizedAsset,
          session,
          entryTime: normalizedEntryTime,
          riskAmount: numericRisk,
          outcome: signedOutcome,
          notes: notes.trim(),
          setupQuality,
          disciplineScore,
          mistakes,
          charts,
        });
        if (res.ok) {
          onNotify('Trade saved!', 'success', 'Add chart', () => {
            onOpenAddChartModal?.(createdTradeId);
          });
        } else if (res.reason) {
          onNotify(res.reason, 'warning');
        }
      }
      setIsModalOpen(false);
    };

    const handleFieldFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      const target = e.currentTarget;
      window.setTimeout(() => {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 90);
    };

    const handleQuickOpenChartsInModal = () => {
      setShowMoreDetails(true);
      scrollToChartsSection();
    };

    const calculatedRiskPctInModal =
      dayAccount.size > 0
        ? (((Number(riskDollar) || 0) / dayAccount.size) * 100).toFixed(1)
        : '0.0';

    const modalsPortal = (
      <>
        {/* PART 1.1: OVER-LIMIT CONFIRMATION DIALOG (shared Overlay, 420px, Cancel focused left, red action right) */}
        <Overlay
          isOpen={isOverLimitConfirmOpen}
          onClose={() => setIsOverLimitConfirmOpen(false)}
          variant="confirm"
          layer="confirm"
          closeOnScrimClick={true}
          initialFocusRef={overLimitCancelRef}
          ariaLabelledBy="over-limit-dialog-title"
          testId="over-limit-dialog"
          surfaceTestId="over-limit-dialog-surface"
          surfaceClassName="max-w-[420px]"
          surfaceStyle={
            vvMetrics.offsetY !== 0
              ? { transform: `translate3d(0, ${vvMetrics.offsetY}px, 0)` }
              : undefined
          }
        >
          <OverlayHeader
            title="Over your daily limit"
            titleId="over-limit-dialog-title"
            icon={<AlertTriangle className="w-5 h-5 text-[#F5B8B0]" />}
            onClose={() => setIsOverLimitConfirmOpen(false)}
            closeLabel="Close dialog"
          />

          <div className="p-5 bg-[#FFFBF2] space-y-5">
            <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-relaxed">
              You already logged {trades.length} of {maxTradesLimit} trades
              today. Log this extra trade anyway? It will be tagged Over Trading
              and lower your discipline score.
            </p>

            <div className="flex items-center justify-between gap-3">
              <button
                ref={overLimitCancelRef}
                type="button"
                onClick={() => setIsOverLimitConfirmOpen(false)}
                className="touch-btn min-h-[46px] px-5 rounded-xl bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-log-extra-trade"
                onClick={() => prepareAndOpenAddModal(false)}
                className="touch-btn min-h-[46px] px-5 rounded-xl bg-[#9B2C20] border-2 border-[#5C3D2E] font-heading text-[16px] font-bold uppercase text-[#FFFBF2] cursor-pointer"
              >
                Log it anyway
              </button>
            </div>
          </div>
        </Overlay>

        {/* PART 3.6 & SECTION 1: CENTERED 2-COLUMN ADD / EDIT TRADE MODAL (shared Overlay, dark header, cream body) */}
        <Overlay
          isOpen={isModalOpen}
          onClose={handleRequestCloseModal}
          variant="modal"
          layer="modal"
          closeOnScrimClick={false}
          closeOnEscape={!isChartUploading}
          ariaLabelledBy="add-trade-modal-title"
          testId="add-trade-modal"
          surfaceTestId="add-trade-modal-surface"
          surfaceClassName="max-w-[640px]"
          surfaceStyle={{
            maxHeight: vvMetrics.maxHeightPx
              ? `${vvMetrics.maxHeightPx}px`
              : '90dvh',
            transform:
              vvMetrics.offsetY !== 0
                ? `translate3d(0, ${vvMetrics.offsetY}px, 0)`
                : undefined,
          }}
        >
          {/* Dark Brown Header (#5C3D2E + cream text & cream X button) */}
          <OverlayHeader
            title={editingTradeId ? 'EDIT TRADE' : 'ADD A TRADE'}
            titleId="add-trade-modal-title"
            onClose={handleRequestCloseModal}
            closeLabel="Close modal"
          />

          {/* Form with Cream Scrollable Body + Sticky Footer */}
          <form
            onSubmit={handleSaveModal}
            className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#FFFBF2]"
          >
            <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5 panel-scroll">
                          {/* Row 1 (2 Columns): Pair / Asset (with 4 recent pair chips) + Session */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[16px] font-bold text-[#5C3D2E] mb-1">
                                1. Pair / Asset
                              </label>
                              <input
                                type="text"
                                inputMode="text"
                                autoCapitalize="characters"
                                required
                                value={asset}
                                onFocus={handleFieldFocus}
                                onChange={(e) =>
                                  setAsset(e.target.value.toUpperCase())
                                }
                                placeholder="Example: XAUUSD"
                                className="w-full min-h-[52px] px-3.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[17px] font-bold text-[#5C3D2E] outline-none"
                              />
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {recentPairs.map((pair) => {
                                  const isSelectedPair =
                                    asset.trim().toUpperCase() === pair;
                                  return (
                                    <button
                                      key={pair}
                                      type="button"
                                      aria-pressed={isSelectedPair}
                                      onClick={() => setAsset(pair)}
                                      className={`min-h-[36px] px-2.5 py-1 rounded-lg border border-[#8B5E3C] text-[14px] font-extrabold cursor-pointer ${
                                        isSelectedPair
                                          ? 'bg-[#F2D29B] text-[#5C3D2E] border-2'
                                          : 'bg-[#FFFDF7] text-[#8B5E3C]'
                                      }`}
                                    >
                                      {pair}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div>
                              <label className="block text-[16px] font-bold text-[#5C3D2E] mb-1">
                                2. Session
                              </label>
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  aria-pressed={session === 'London'}
                                  onClick={() => setSession('London')}
                                  className={`touch-btn min-h-[52px] rounded-xl border-2 border-[#8B5E3C] text-[16px] font-bold cursor-pointer ${
                                    session === 'London'
                                      ? 'bg-[#DCEEF2] text-[#5C3D2E]'
                                      : 'bg-[#FFFBF2] text-[#8B5E3C]'
                                  }`}
                                >
                                  London
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={session === 'NY'}
                                  onClick={() => setSession('NY')}
                                  className={`touch-btn min-h-[52px] rounded-xl border-2 border-[#8B5E3C] text-[16px] font-bold cursor-pointer ${
                                    session === 'NY'
                                      ? 'bg-[#F2D29B] text-[#5C3D2E]'
                                      : 'bg-[#FFFBF2] text-[#8B5E3C]'
                                  }`}
                                >
                                  New York
                                </button>
                              </div>

                              {/* Optional Entry time (HH:MM, 24h local) */}
                              <div className="mt-2 flex items-center gap-2">
                                <label
                                  htmlFor="trade-entry-time-input"
                                  className="text-[14px] font-bold text-[#8B5E3C] whitespace-nowrap shrink-0"
                                >
                                  Entry time (optional)
                                </label>
                                <input
                                  id="trade-entry-time-input"
                                  type="time"
                                  data-testid="trade-entry-time-input"
                                  value={entryTime}
                                  onFocus={handleFieldFocus}
                                  onChange={(e) => setEntryTime(e.target.value)}
                                  className="touch-input flex-1 min-w-0 h-[38px] px-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] tabular-nums outline-none"
                                />
                                {entryTime && (
                                  <button
                                    type="button"
                                    data-testid="trade-entry-time-clear-btn"
                                    onClick={() => setEntryTime('')}
                                    aria-label="Clear entry time"
                                    className="no-scale-active h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-bold text-[#8B5E3C] hover:text-[#5C3D2E] cursor-pointer shrink-0"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Row 2 (2 Columns): Risk ($) + Result (WIN/LOSS + $) */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <label className="text-[16px] font-bold text-[#5C3D2E]">
                                  3. Money risked ($)
                                </label>
                                <span className="text-[16px] font-bold text-[#8B5E3C]">
                                  ({calculatedRiskPctInModal}%)
                                </span>
                              </div>
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step="any"
                                required
                                value={riskDollar}
                                onFocus={handleFieldFocus}
                                onChange={(e) => setRiskDollar(e.target.value)}
                                className="w-full min-h-[52px] px-3.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[17px] font-bold text-[#5C3D2E] outline-none"
                              />
                              {Number(riskDollar) > maxRiskDollar && (
                                <div className="mt-1 px-2.5 py-1 rounded-lg bg-[#F5B8B0] border border-[#8B5E3C] text-[15px] font-bold text-[#9B2C20]">
                                  Over {formatCurrency(maxRiskDollar)} risk
                                  limit!
                                </div>
                              )}
                            </div>

                            <div>
                              <label className="block text-[16px] font-bold text-[#5C3D2E] mb-1">
                                4. Result ($ amount)
                              </label>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  aria-pressed={resultType === 'WIN'}
                                  onClick={() => setResultType('WIN')}
                                  className={`touch-btn min-h-[52px] px-3.5 rounded-xl border-2 border-[#8B5E3C] text-[16px] font-extrabold cursor-pointer shrink-0 ${
                                    resultType === 'WIN'
                                      ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                                      : 'bg-[#FFFBF2] text-[#8B5E3C]'
                                  }`}
                                >
                                  WIN
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={resultType === 'LOSS'}
                                  onClick={() => setResultType('LOSS')}
                                  className={`touch-btn min-h-[52px] px-3.5 rounded-xl border-2 border-[#8B5E3C] text-[16px] font-extrabold cursor-pointer shrink-0 ${
                                    resultType === 'LOSS'
                                      ? 'bg-[#F5B8B0] text-[#9B2C20]'
                                      : 'bg-[#FFFBF2] text-[#8B5E3C]'
                                  }`}
                                >
                                  LOSS
                                </button>
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  step="any"
                                  required
                                  value={resultDollar}
                                  onFocus={handleFieldFocus}
                                  onChange={(e) =>
                                    setResultDollar(e.target.value)
                                  }
                                  placeholder="$"
                                  className="flex-1 min-w-0 min-h-[52px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[17px] font-bold text-[#5C3D2E] outline-none"
                                />
                              </div>
                            </div>
                          </div>

                          {/* Row 3: Quick Note + Small "Add chart" button near the note field (§1) */}
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <label className="block text-[16px] font-bold text-[#5C3D2E]">
                                5. Quick note (optional)
                              </label>
                              <button
                                type="button"
                                data-testid="quick-add-chart-toggle"
                                onClick={handleQuickOpenChartsInModal}
                                className="px-2.5 py-1 rounded-lg bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ImageIcon className="w-3.5 h-3.5 text-[#8B5E3C]" />
                                <span>
                                  {charts.length > 0
                                    ? `Charts (${charts.length}/2)`
                                    : '+ Add chart'}
                                </span>
                              </button>
                            </div>
                            <input
                              type="text"
                              inputMode="text"
                              value={notes}
                              onFocus={handleFieldFocus}
                              onChange={(e) => setNotes(e.target.value)}
                              placeholder="Short note about this trade..."
                              className="w-full min-h-[52px] px-3.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] text-[#5C3D2E] outline-none"
                            />
                          </div>

                          {/* Collapsible "More details (optional)" including "Charts (optional)" (§1) */}
                          <div>
                            <button
                              type="button"
                              data-testid="toggle-more-details-btn"
                              onClick={() =>
                                setShowMoreDetails((prev) => !prev)
                              }
                              className="touch-btn w-full min-h-[48px] px-3.5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] flex items-center justify-between cursor-pointer"
                            >
                              <span>
                                More details &amp; Charts (optional
                                {charts.length > 0
                                  ? ` • ${charts.length} attached`
                                  : ''}
                                )
                              </span>
                              {showMoreDetails ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>

                            {showMoreDetails && (
                              <div className="mt-2.5 p-3.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-3">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div>
                                    <span className="block text-[16px] font-bold text-[#5C3D2E] mb-1">
                                      Setup Quality (1–5)
                                    </span>
                                    <div className="flex items-center gap-2">
                                      {[1, 2, 3, 4, 5].map((num) => (
                                        <button
                                          key={num}
                                          type="button"
                                          aria-pressed={setupQuality >= num}
                                          onClick={() => setSetupQuality(num)}
                                          className={`touch-btn w-11 h-11 rounded-full border-2 border-[#8B5E3C] text-[16px] font-extrabold cursor-pointer ${
                                            setupQuality >= num
                                              ? 'bg-[#F2D29B] text-[#5C3D2E]'
                                              : 'bg-[#FFFDF7] text-[#8B5E3C]'
                                          }`}
                                        >
                                          {num}
                                        </button>
                                      ))}
                                    </div>
                                  </div>

                                  <div>
                                    <span className="block text-[16px] font-bold text-[#5C3D2E] mb-1">
                                      Discipline (1–5)
                                    </span>
                                    <div className="flex items-center gap-2">
                                      {[1, 2, 3, 4, 5].map((num) => (
                                        <button
                                          key={num}
                                          type="button"
                                          aria-pressed={disciplineScore >= num}
                                          onClick={() =>
                                            setDisciplineScore(num)
                                          }
                                          className={`touch-btn w-11 h-11 rounded-full border-2 border-[#8B5E3C] text-[16px] font-extrabold cursor-pointer ${
                                            disciplineScore >= num
                                              ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                                              : 'bg-[#FFFDF7] text-[#8B5E3C]'
                                          }`}
                                        >
                                          {num}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                <div>
                                  <span className="block text-[16px] font-bold text-[#5C3D2E] mb-1.5">
                                    Mistake tags (Yellow = Small mistake • Red =
                                    Rule break)
                                  </span>
                                  <div className="flex flex-wrap gap-2">
                                    {MANUAL_MISTAKE_TAGS.map((tag) => {
                                      const selected = mistakes.includes(tag);
                                      const minor = isMinorMistake(tag);
                                      return (
                                        <button
                                          key={tag}
                                          type="button"
                                          aria-pressed={selected}
                                          onClick={() =>
                                            toggleMistakeInModal(tag)
                                          }
                                          className={`touch-btn min-h-[44px] px-3 py-1 rounded-xl border-2 border-[#8B5E3C] text-[15px] font-bold cursor-pointer ${
                                            selected
                                              ? tag === 'None'
                                                ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                                                : minor
                                                  ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                                                  : 'bg-[#F5B8B0] text-[#9B2C20]'
                                              : 'bg-[#FFFDF7] text-[#5C3D2E]'
                                          }`}
                                        >
                                          {tag}
                                        </button>
                                      );
                                    })}

                                    {/* §1: Locked Over Trading chip with tooltip "Added automatically after trade N" */}
                                    <span
                                      data-testid="locked-over-trading-picker-chip"
                                      title={`Added automatically after trade ${maxTradesLimit}`}
                                      className="min-h-[44px] px-3 py-1 rounded-xl border-2 border-dashed border-[#8B5E3C]/65 bg-[#F0DED4]/55 text-[14px] font-bold text-[#8B5E3C] inline-flex items-center gap-1.5 cursor-not-allowed select-none"
                                    >
                                      <Lock className="w-3.5 h-3.5 shrink-0" />
                                      <span>
                                        Over Trading (auto &gt; {maxTradesLimit})
                                      </span>
                                    </span>
                                  </div>
                                </div>

                                {/* Section 1: Charts (optional) */}
                                <div ref={chartsSectionAnchorRef}>
                                  <TradeChartsFormSection
                                    userId={userId || 'anon'}
                                    dateIso={day.date}
                                    draftTradeId={draftTradeId}
                                    charts={charts}
                                    onChangeCharts={setCharts}
                                    onUploadingChange={setIsChartUploading}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Sticky Footer (Close and SAVE TRADE always visible — blocked only while upload is running) */}
                        <div className="px-5 py-3 border-t-2 border-[#5C3D2E]/35 bg-[#FFFDF7] flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            disabled={isChartUploading}
                            onClick={handleRequestCloseModal}
                            className="touch-btn min-h-[48px] px-5 rounded-xl bg-[#FFFBF2] border-2 border-[#5C3D2E] text-[17px] font-bold text-[#5C3D2E] cursor-pointer disabled:opacity-50"
                          >
                            Close
                          </button>
                          <button
                            type="submit"
                            disabled={isChartUploading}
                            data-testid="save-trade-submit"
                            className="touch-btn flex-1 min-h-[48px] px-6 rounded-xl bg-[#BFE3C0] border-2 border-[#5C3D2E] font-heading text-[18px] font-bold uppercase text-[#2F6B3A] cursor-pointer disabled:opacity-50"
                          >
                            {isChartUploading
                              ? 'UPLOADING CHART...'
                              : editingTradeId
                                ? 'SAVE CHANGES'
                                : 'SAVE TRADE'}
                          </button>
                        </div>
                      </form>
        </Overlay>

        {/* Nested Discard Unsaved Trade Confirm Dialog (lighter 0.5 scrim, focus on Cancel, red Discard on right) */}
        <Overlay
          isOpen={confirmDiscardOpen}
          onClose={() => setConfirmDiscardOpen(false)}
          variant="confirm"
          layer="confirm"
          nested={true}
          closeOnScrimClick={true}
          initialFocusRef={discardCancelRef}
          ariaLabelledBy="add-trade-discard-title"
          testId="add-trade-discard-confirm"
          surfaceClassName="max-w-[420px]"
        >
          <OverlayHeader
            title="Discard changes?"
            titleId="add-trade-discard-title"
            icon={<AlertTriangle className="w-5 h-5 text-[#F7E2A0]" />}
            onClose={() => setConfirmDiscardOpen(false)}
            closeLabel="Keep editing"
          />
          <div className="p-5 bg-[#FFFBF2] space-y-5">
            <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-relaxed">
              You have unsaved notes or charts on this trade. Discard them and
              close?
            </p>
            <div className="flex items-center justify-between gap-3">
              <button
                ref={discardCancelRef}
                type="button"
                onClick={() => setConfirmDiscardOpen(false)}
                className="touch-btn min-h-[46px] px-5 rounded-xl bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-discard-trade"
                onClick={handleCloseModalWithoutSaving}
                className="touch-btn min-h-[46px] px-5 rounded-xl bg-[#9B2C20] border-2 border-[#5C3D2E] font-heading text-[16px] font-bold uppercase text-[#FFFBF2] cursor-pointer"
              >
                Discard
              </button>
            </div>
          </div>
        </Overlay>
      </>
    );

    return (
      <section
        aria-label="My Trades Today"
        className="flex flex-col flex-1 min-h-0 gap-2"
      >
        {/* Slim Pastel Heading Bar + Always-Enabled "ADD TRADE" Button (§1.1 & §1.2) */}
        <div className="px-3.5 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="font-heading text-[19px] sm:text-[22px] font-bold uppercase text-[#8B5E3C] m-0 leading-tight">
              MY TRADES TODAY
            </h2>
            <span className="text-[16px] font-semibold text-[#5C3D2E] block leading-tight">
              <strong
                data-testid="trades-header-count"
                className={
                  isStrictlyOverLimit
                    ? 'text-[#9B2C20] font-extrabold'
                    : 'text-[#5C3D2E] font-bold'
                }
              >
                {trades.length} of {maxTradesLimit} trades
              </strong>{' '}
              • Limit {formatCurrency(maxRiskDollar)} ({dayAccount.riskPct}
              %)
            </span>
          </div>

          <button
            type="button"
            data-testid="add-trade-btn"
            onClick={() => handleTapAddTrade(undefined, false)}
            className={`no-print touch-btn min-h-[44px] px-4 rounded-xl border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase tracking-wide flex items-center justify-center gap-1.5 shrink-0 cursor-pointer ${
              isAtOrOverLimit
                ? 'bg-[#F5B8B0] text-[#9B2C20]'
                : 'bg-[#BFE3C0] text-[#2F6B3A]'
            }`}
          >
            <Plus className="w-4 h-4 stroke-[2.8]" />
            <span>ADD TRADE</span>
          </button>
        </div>

        {/* Slim Red Notice when over the daily limit (§1.2) */}
        {overTradesCount > 0 && (
          <div
            data-testid="over-limit-notice"
            className="px-3.5 py-2 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#9B2C20] shrink-0"
          >
            Over limit: {overTradesCount} extra{' '}
            {overTradesCount === 1 ? 'trade' : 'trades'}. This day counts as a
            rule break.
          </div>
        )}

        {/* Scrollable Trade Cards List */}
        <div className="flex-1 panel-scroll space-y-2 pr-0.5 min-h-0">
          {trades.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#FFFDF7] border-2 border-dashed border-[#8B5E3C]/60 text-center flex flex-col items-center justify-center h-full min-h-[110px] gap-2.5">
              <div className="text-[16px] sm:text-[17px] font-bold text-[#8B5E3C]">
                No trades yet today. Tap ADD TRADE to start.
              </div>
              <button
                type="button"
                onClick={() => handleTapAddTrade(undefined, false)}
                className="no-print touch-btn min-h-[44px] px-5 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#2F6B3A] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4 stroke-[2.8]" />
                <span>ADD TRADE</span>
              </button>
            </div>
          ) : (
            trades.map((trade, idx) => (
              <TradeRowCard
                key={trade.id}
                trade={trade}
                tradeIndex={idx}
                day={day}
                settings={settings}
                isConfirmingDelete={confirmDeleteId === trade.id}
                onEdit={openEditTradeModal}
                onToggleConfirmDelete={(id) =>
                  setConfirmDeleteId((prev) => (prev === id ? null : id))
                }
                onConfirmDelete={(id) => {
                  onDeleteTrade(id);
                  setConfirmDeleteId(null);
                  onNotify('Trade deleted.', 'info');
                }}
                onCancelDelete={() => setConfirmDeleteId(null)}
                onOpenChartViewer={onOpenChartViewer}
                onOpenAddChartModal={onOpenAddChartModal}
              />
            ))
          )}
        </div>

        {/* Pinned Bottom Bar: Total today & R total */}
        <div className="px-4 py-2 rounded-xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex items-center justify-between gap-2 shrink-0">
          <div className="text-[17px] font-extrabold text-[#5C3D2E]">
            Total today:{' '}
            <span
              className={
                dailyPnl > 0
                  ? 'text-[#2F6B3A]'
                  : dailyPnl < 0
                    ? 'text-[#9B2C20]'
                    : 'text-[#5C3D2E]'
              }
            >
              <AnimatedNumber
                value={dailyPnl}
                formatter={(v) => formatCurrency(v, true)}
              />
            </span>
          </div>
          <div className="text-[17px] font-bold text-[#5C3D2E]">
            R total:{' '}
            <strong>
              <AnimatedNumber
                value={dailyR}
                formatter={(v) => formatRMultiple(v)}
              />
            </strong>
          </div>
        </div>

        {modalsPortal}
      </section>
    );
  }
);

TradeTable.displayName = 'TradeTable';
