import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  Suspense,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Edit3,
  Trash2,
  ArrowUpDown,
  MessageSquareCheck,
  SkipForward,
  RotateCcw,
} from 'lucide-react';
import { Overlay, OverlayHeader } from '../Overlay';
import {
  BACKTEST_SESSIONS,
  BacktestAttempt,
  BacktestRecord,
  BacktestSession,
  BacktestTrade,
  COMMON_BACKTEST_PAIRS,
  NO_MANAGEMENT_DISPLAY_LABEL,
  classifyTradeManagement,
  formatBacktestSessionLabel,
  getAllManagementTags,
  getTradeManagementTags,
  isAttemptTrulyEmpty,
  isNoManagementTag,
  isNoTradeAttempt,
  normalizeBacktestSymbol,
} from '../../types/backtest';
import {
  AccountSettings,
  AccountSnapshot,
  BacktestSettings,
  DEFAULT_BACKTEST_SETTINGS,
} from '../../types/settings';
import {
  getActiveAccountProfile,
  makeSnapshotFromProfile,
} from '../../utils/accountProfiles';
import { TradeChartAttachment, TradeChartSlot } from '../../types/trade';
import { isMinorMistake } from '../../utils/calculations';
import {
  BACKTEST_BREAKEVEN_THRESHOLD_R,
  calculateAttemptTotals,
  calculateBacktestTradeR,
  classifyBacktestTradeOutcome,
  formatBacktestResultPair,
  formatBacktestSignedR,
  round2,
} from '../../utils/backtestCalculations';
import { shiftDateISO, formatReadableDate } from '../../utils/formatters';
import { prefetchBacktestSignedUrls } from '../../utils/chartStorage';
import { ChartThumb } from '../ChartThumbnail';
import { MoveBacktestTradeResult } from '../../hooks/useBacktests';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';
import { NoTradePopover } from './NoTradePopover';
import { useLive } from '../../contexts/LiveThemeContext';

const LazyBacktestQuickAddModal = React.lazy(
  () => import('./BacktestQuickAddModal')
);

const SLOT_ORDER: TradeChartSlot[] = ['entry', 'result', 'extra'];

interface BacktestLogTabProps {
  userId: string;
  selectedDate: string;
  onSelectDate: (dateIso: string) => void;
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  selectedAttemptId: string | null;
  onSelectAttemptId: (attemptId: string | null) => void;
  record: BacktestRecord | undefined;
  backtestsMap: Record<string, BacktestRecord>;
  settings: AccountSettings;
  onUpdateBacktestSettings: (patch: Partial<BacktestSettings>) => void;
  onCreateAttempt: (
    dateIso: string,
    symbol: string,
    opts?: { label?: string; learnedSince?: string }
  ) => BacktestAttempt;
  onUpdateAttemptMeta: (
    dateIso: string,
    symbol: string,
    attemptId: string,
    patch: Partial<Pick<BacktestAttempt, 'label' | 'learnedSince' | 'notes'>>
  ) => void;
  onMarkAttemptNoTrade?: (
    dateIso: string,
    symbol: string,
    attemptId: string | null,
    payload: { reason?: string; note?: string }
  ) => { ok: boolean; attemptId: string };
  onUnmarkAttemptNoTrade?: (
    dateIso: string,
    symbol: string,
    attemptId: string
  ) => void;
  onAddTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string | null,
    payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string },
    accountSnapshot?: AccountSnapshot
  ) => {
    attemptId: string;
    trade: BacktestTrade;
    clearedNoTrade?: { reason?: string; note?: string };
  };
  onUpdateTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string,
    tradeId: string,
    patch: Partial<BacktestTrade>
  ) => void;
  onDeleteTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string,
    tradeId: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
  onDeleteAttempt?: (
    dateIso: string,
    symbol: string,
    attemptId: string
  ) => Promise<{ ok: boolean; errorText?: string }>;
  deletingAttemptIds?: Set<string>;
  deletingTradeIds?: Set<string>;
  fadingOutTradeIds?: Set<string>;
  onMoveTrade: (params: {
    sourceDate: string;
    sourceSymbol: string;
    sourceAttemptId: string;
    targetDate: string;
    targetSymbol: string;
    targetAttemptId: string | null;
    updatedTrade: BacktestTrade;
  }) => Promise<MoveBacktestTradeResult>;
  onOpenViewer: (
    dateIso: string,
    symbol: string,
    attempt: BacktestAttempt,
    tradeId: string,
    slot: TradeChartSlot
  ) => void;
  onDraftNotesDirtyChange?: (isDirty: boolean) => void;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info',
    actionLabel?: string,
    onAction?: () => void
  ) => void;
}

// ============================================================================
// MINI R EQUITY LINE (Straight SVG segments, zero-bundle, crisp at any zoom)
// ============================================================================
const MiniAttemptEquityChart: React.FC<{ trades: BacktestTrade[] }> = React.memo(
  ({ trades }) => {
    const { isLive, showStillAurora } = useLive();
    const darkChart = isLive || showStillAurora;

    const points = useMemo(() => {
      const arr: Array<{ xIdx: number; r: number }> = [{ xIdx: 0, r: 0 }];
      let cum = 0;
      for (let i = 0; i < trades.length; i++) {
        cum = round2(cum + calculateBacktestTradeR(trades[i]));
        arr.push({ xIdx: i + 1, r: cum });
      }
      return arr;
    }, [trades]);

    const W = 320;
    const H = 104;
    const padX = 16;
    const padY = 14;
    const innerW = W - padX * 2;
    const innerH = H - padY * 2;

    const minR = Math.min(0, ...points.map((p) => p.r));
    const maxR = Math.max(0, ...points.map((p) => p.r));
    const span = Math.max(1, maxR - minR);

    const mapX = (idx: number) =>
      points.length <= 1
        ? padX
        : padX + (idx / (points.length - 1)) * innerW;
    const mapY = (rVal: number) => padY + ((maxR - rVal) / span) * innerH;

    const zeroY = mapY(0);
    const polyPoints = points
      .map((p) => `${mapX(p.xIdx).toFixed(1)},${mapY(p.r).toFixed(1)}`)
      .join(' ');

    const finalR = points[points.length - 1]?.r ?? 0;
    const lineColor = darkChart
      ? finalR > 0
        ? '#34D399'
        : finalR < 0
          ? '#F87171'
          : '#94A3B8'
      : finalR > 0
        ? '#2F6B3A'
        : finalR < 0
          ? '#9B2C20'
          : '#8B5E3C';

    return (
      <div
        data-testid="bt-mini-equity-chart"
        className="rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] p-2.5 space-y-1"
      >
        <div className="flex items-center justify-between text-[13px] font-extrabold uppercase text-[#8B5E3C]">
          <span>Attempt R Curve</span>
          <span
            className={`tabular-nums ${
              finalR > 0
                ? 'text-[#2F6B3A]'
                : finalR < 0
                  ? 'text-[#9B2C20]'
                  : 'text-[#5C3D2E]'
            }`}
          >
            {formatBacktestSignedR(finalR)}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[104px] block overflow-visible"
          role="img"
          aria-label={`Attempt R equity line ending at ${formatBacktestSignedR(finalR)}`}
        >
          {/* 0R Baseline */}
          <line
            x1={padX}
            y1={zeroY}
            x2={W - padX}
            y2={zeroY}
            stroke={darkChart ? 'rgba(255,255,255,0.28)' : '#8B5E3C'}
            strokeOpacity={darkChart ? 1 : 0.45}
            strokeWidth={1.5}
            strokeDasharray="4 4"
          />

          {trades.length > 0 ? (
            <>
              <polyline
                fill="none"
                stroke={lineColor}
                strokeWidth={2.5}
                strokeLinejoin="miter"
                points={polyPoints}
              />
              {points.slice(1).map((p) => (
                <circle
                  key={p.xIdx}
                  cx={mapX(p.xIdx)}
                  cy={mapY(p.r)}
                  r={3.8}
                  fill={darkChart ? '#030408' : '#E2DCEB'}
                  stroke={darkChart ? lineColor : '#5C3D2E'}
                  strokeWidth={darkChart ? 2.2 : 1.8}
                >
                  <title>{`Trade #${p.xIdx}: ${formatBacktestSignedR(p.r)}`}</title>
                </circle>
              ))}
            </>
          ) : (
            <text
              x={W / 2}
              y={zeroY - 8}
              textAnchor="middle"
              fill="#8B5E3C"
              fontSize="13"
              fontWeight="700"
            >
              0.00R — add trades to plot curve
            </text>
          )}
        </svg>
      </div>
    );
  }
);

MiniAttemptEquityChart.displayName = 'MiniAttemptEquityChart';

// ============================================================================
// MEMOIZED TRADE ROW FOR LOG TAB (prevents unrelated status/sync re-renders)
// ============================================================================
interface BacktestTradeRowProps {
  trade: BacktestTrade;
  selectedDate: string;
  selectedSymbol: string;
  activeAttempt: BacktestAttempt | null;
  isNewAnim: boolean;
  isDeleting: boolean;
  isFadingOut: boolean;
  onEdit: (trade: BacktestTrade) => void;
  onRequestDelete: (trade: BacktestTrade) => void;
  onOpenViewer: (
    dateIso: string,
    symbol: string,
    attempt: BacktestAttempt,
    tradeId: string,
    slot: TradeChartSlot
  ) => void;
}

const BacktestTradeRow: React.FC<BacktestTradeRowProps> = React.memo(
  ({
    trade,
    selectedDate,
    selectedSymbol,
    activeAttempt,
    isNewAnim,
    isDeleting,
    isFadingOut,
    onEdit,
    onRequestDelete,
    onOpenViewer,
  }) => {
    const tradeR = calculateBacktestTradeR(trade);
    const outcome = classifyBacktestTradeOutcome(tradeR);
    const isWin = outcome === 'win';
    const isLoss = outcome === 'loss';
    const isBE = outcome === 'breakeven';
    const cleanTags = (trade.tags || []).filter((m) => Boolean(m) && m !== 'None');
    const mgmtTags = getTradeManagementTags(trade);
    const hasWhatIf =
      typeof trade.whatIfR === 'number' && Number.isFinite(trade.whatIfR);
    const tradeCharts = (trade.charts || []).slice().sort((a, b) => {
      return SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot);
    });
    const showSlotPill = tradeCharts.length >= 2;
    const sessionLabel = formatBacktestSessionLabel(trade.session);
    const isThreeCharts = tradeCharts.length >= 3;

    return (
      <article
        data-testid={`bt-trade-row-${trade.n}`}
        data-deleting={isDeleting ? 'true' : 'false'}
        className={`p-3 rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] flex flex-col gap-2.5 transition-opacity duration-150 ${
          isThreeCharts
            ? '2xl:flex-row 2xl:items-center 2xl:justify-between'
            : 'sm:flex-row sm:items-center sm:justify-between'
        } ${isNewAnim ? 'backtest-trade-enter' : ''} ${
          isFadingOut
            ? 'bt-row-fade-out'
            : isDeleting
              ? 'opacity-45 pointer-events-none select-none'
              : ''
        }`}
      >
        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="font-heading text-[17px] font-bold text-[#5C3D2E] tabular-nums">
                #{trade.n}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border border-[#8B5E3C] text-[13px] font-extrabold uppercase ${
                  trade.direction === 'long'
                    ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                    : 'bg-[#F5B8B0] text-[#9B2C20]'
                }`}
              >
                {trade.direction}
              </span>
              <span className="font-heading text-[16px] font-bold text-[#5C3D2E]">
                {selectedSymbol}
              </span>
              <span
                data-testid={`bt-trade-session-${trade.n}`}
                className="px-2 py-0.5 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E]"
              >
                {sessionLabel}
              </span>
              {mgmtTags.map((mTag) => {
                const isNoMgmt = isNoManagementTag(mTag);
                return (
                  <span
                    key={mTag}
                    data-testid={`bt-trade-mgmt-chip-${trade.n}`}
                    className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[13.5px] font-extrabold whitespace-nowrap ${
                      isNoMgmt
                        ? 'bg-[#ece9f2] text-[#5C3D2E]'
                        : 'bg-[#DCEEF2] text-[#5C3D2E]'
                    }`}
                  >
                    {isNoMgmt ? NO_MANAGEMENT_DISPLAY_LABEL : mTag}
                  </span>
                );
              })}
              {hasWhatIf && (
                <span
                  data-testid={`bt-trade-whatif-chip-${trade.n}`}
                  title={`What-if result: ${formatBacktestSignedR(trade.whatIfR!)}`}
                  className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C]/80 text-[13px] font-extrabold text-[#5C3D2E] tabular-nums whitespace-nowrap"
                >
                  What if: {formatBacktestSignedR(trade.whatIfR!)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                data-testid={`bt-trade-result-${trade.n}`}
                title={
                  isBE
                    ? `Break-even (within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R)`
                    : undefined
                }
                className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[16px] font-extrabold tabular-nums text-right ${
                  isWin
                    ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                    : isLoss
                      ? 'bg-[#F5B8B0] text-[#9B2C20]'
                      : 'bg-[#F7E2A0]/70 text-[#5C3D2E]'
                }`}
              >
                {formatBacktestResultPair(trade.usdResult, tradeR)}
                {isBE ? ' (BE)' : ''}
              </span>

              <button
                type="button"
                data-testid={`bt-edit-trade-${trade.n}`}
                disabled={isDeleting}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onEdit(trade);
                }}
                aria-label={`Edit trade #${trade.n}`}
                title="Edit trade"
                className="no-scale-active bt-action-icon-btn w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl bg-[#F2D29B] hover:bg-[#EBC47F] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer transition-colors duration-150"
              >
                <Edit3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                data-testid={`bt-delete-trade-${trade.n}`}
                disabled={isDeleting}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onRequestDelete(trade);
                }}
                aria-label={`Delete trade #${trade.n}`}
                title="Delete trade"
                className="no-scale-active bt-action-icon-btn w-[44px] h-[44px] min-w-[44px] min-h-[44px] rounded-xl bg-[#F8D0CC] hover:bg-[#F5B8B0] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer transition-colors duration-150"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[14px] font-extrabold ${
                trade.followedPlan
                  ? 'bg-[#BFE3C0]/80 text-[#2F6B3A]'
                  : 'bg-[#F5B8B0]/85 text-[#9B2C20]'
              }`}
            >
              {trade.followedPlan ? 'Followed plan' : 'Off plan'}
            </span>

            {cleanTags.map((tag) => {
              const minor = isMinorMistake(tag);
              return (
                <span
                  key={tag}
                  className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[14px] font-extrabold ${
                    minor
                      ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                      : 'bg-[#F8D0CC] text-[#9B2C20]'
                  }`}
                >
                  {tag}
                </span>
              );
            })}

            {trade.reviewNote && trade.reviewNote.trim().length > 0 && (
              <span
                title={trade.reviewNote}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E8E0A9] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E]"
              >
                <MessageSquareCheck className="w-3.5 h-3.5 text-[#2F6B3A]" />
                <span>Reviewed</span>
              </span>
            )}
          </div>

          {trade.note && (
            <p className="text-[16px] font-semibold text-[#5C3D2E] m-0 leading-snug break-words">
              {trade.note}
            </p>
          )}
        </div>

        {tradeCharts.length > 0 && activeAttempt && (
          <div
            className={
              isThreeCharts
                ? 'grid grid-cols-3 gap-1.5 w-full max-w-[492px] 2xl:w-[492px] shrink-0'
                : 'flex items-center gap-1.5 shrink-0 flex-wrap sm:flex-nowrap'
            }
          >
            {tradeCharts.map((ch) => (
              <div
                key={ch.slot}
                className={
                  isThreeCharts
                    ? 'w-full min-w-0'
                    : 'w-[136px] xl:w-[158px] shrink-0'
                }
              >
                <ChartThumb
                  chart={ch}
                  showSlotPill={showSlotPill}
                  testId={`bt-row-${trade.n}-thumb-${ch.slot}`}
                  onClick={() =>
                    onOpenViewer(
                      selectedDate,
                      selectedSymbol,
                      activeAttempt,
                      trade.id,
                      ch.slot
                    )
                  }
                />
              </div>
            ))}
          </div>
        )}
      </article>
    );
  }
);

BacktestTradeRow.displayName = 'BacktestTradeRow';

export const BacktestLogTab: React.FC<BacktestLogTabProps> = React.memo(({
  userId,
  selectedDate,
  onSelectDate,
  selectedSymbol,
  onSelectSymbol,
  selectedAttemptId,
  onSelectAttemptId,
  record,
  backtestsMap,
  settings,
  onUpdateBacktestSettings,
  onCreateAttempt,
  onUpdateAttemptMeta,
  onMarkAttemptNoTrade,
  onUnmarkAttemptNoTrade,
  onAddTrade,
  onUpdateTrade,
  onDeleteTrade,
  onDeleteAttempt,
  deletingAttemptIds,
  deletingTradeIds,
  fadingOutTradeIds,
  onMoveTrade,
  onOpenViewer,
  onDraftNotesDirtyChange,
  onNotify,
}) => {
  const btSettings: BacktestSettings = useMemo(
    () => ({
      ...DEFAULT_BACKTEST_SETTINGS,
      ...(settings.backtestSettings || {}),
    }),
    [settings.backtestSettings]
  );

  const attempts = useMemo(
    () =>
      (record?.data?.attempts || [])
        .slice()
        .sort((a, b) => a.number - b.number),
    [record]
  );

  const activeAttempt: BacktestAttempt | null = useMemo(() => {
    if (attempts.length === 0) return null;
    if (selectedAttemptId) {
      const found = attempts.find((a) => a.id === selectedAttemptId);
      if (found) return found;
    }
    return attempts[attempts.length - 1];
  }, [attempts, selectedAttemptId]);

  useEffect(() => {
    if (activeAttempt && activeAttempt.id !== selectedAttemptId) {
      onSelectAttemptId(activeAttempt.id);
    } else if (!activeAttempt && selectedAttemptId !== null) {
      onSelectAttemptId(null);
    }
  }, [activeAttempt, selectedAttemptId, onSelectAttemptId]);

  // Prefetch signed URLs for uploaded charts in this record
  useEffect(() => {
    if (record) {
      void prefetchBacktestSignedUrls(record);
    }
  }, [record]);

  // Prefetch Quick Add modal chunk on idle so pressing N opens instantly
  useEffect(() => {
    const t = window.setTimeout(() => {
      void import('./BacktestQuickAddModal');
    }, 300);
    return () => window.clearTimeout(t);
  }, []);

  // Modal state (Add or Edit)
  const [isQuickAddOpen, setIsQuickAddOpen] = useState<boolean>(false);
  const [editingTrade, setEditingTrade] = useState<BacktestTrade | null>(null);

  // Pair custom input
  const [isCustomPair, setIsCustomPair] = useState<boolean>(false);
  const [customPairInput, setCustomPairInput] = useState<string>('');

  // Sort toggle, management filter, slide-in animation, New Attempt modal, Delete Confirm
  const [sortOrder, setSortOrder] = useState<'order' | 'newest'>('order');
  const [managementFilter, setManagementFilter] = useState<string>('ALL');
  const [lastAddedTradeId, setLastAddedTradeId] = useState<string | null>(null);
  const [isNewAttemptOpen, setIsNewAttemptOpen] = useState<boolean>(false);
  const [newAttemptLabel, setNewAttemptLabel] = useState<string>('');
  const [newAttemptLearned, setNewAttemptLearned] = useState<string>('');
  const [pendingDeleteTrade, setPendingDeleteTrade] =
    useState<BacktestTrade | null>(null);
  const [pendingDeleteAttempt, setPendingDeleteAttempt] =
    useState<BacktestAttempt | null>(null);
  const [isNoTradePopoverOpen, setIsNoTradePopoverOpen] =
    useState<boolean>(false);

  // Right-card Notes box (Attempt 1 -> attempt.notes; Attempt 2+ -> attempt.learnedSince), debounced 600ms
  const currentAttemptNumber = activeAttempt?.number ?? 1;
  const isAttempt2Plus = currentAttemptNumber >= 2;
  const activeAttemptId = activeAttempt?.id || null;

  const [notesDraft, setNotesDraft] = useState<string>('');
  const notesTimerRef = useRef<number | null>(null);
  const pendingNotesRef = useRef<{
    dateIso: string;
    symbol: string;
    attemptId: string | null;
    isLearnedSince: boolean;
    text: string;
  } | null>(null);

  const flushPendingNotes = useCallback(() => {
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    const pending = pendingNotesRef.current;
    if (!pending) {
      onDraftNotesDirtyChange?.(false);
      return;
    }
    pendingNotesRef.current = null;
    onDraftNotesDirtyChange?.(false);

    let targetId = pending.attemptId;
    if (!targetId) {
      const created = onCreateAttempt(pending.dateIso, pending.symbol, {
        label: 'Attempt 1',
      });
      targetId = created.id;
      onSelectAttemptId(created.id);
    }

    onUpdateAttemptMeta(
      pending.dateIso,
      pending.symbol,
      targetId,
      pending.isLearnedSince
        ? { learnedSince: pending.text }
        : { notes: pending.text }
    );
  }, [
    onCreateAttempt,
    onSelectAttemptId,
    onUpdateAttemptMeta,
    onDraftNotesDirtyChange,
  ]);

  useEffect(() => {
    flushPendingNotes();
    if (!activeAttempt) {
      setNotesDraft('');
      return;
    }
    setNotesDraft(
      activeAttempt.number >= 2
        ? activeAttempt.learnedSince || ''
        : activeAttempt.notes || ''
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAttemptId, selectedDate, selectedSymbol]);

  // Flush pending debounced notes immediately on unmount, tab hide (visibilitychange), pagehide, and beforeunload
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingNotes();
      }
    };
    const handlePageHide = () => {
      flushPendingNotes();
    };
    const handleBeforeUnload = () => {
      flushPendingNotes();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      flushPendingNotes();
    };
  }, [flushPendingNotes]);

  const handleNotesChange = (nextText: string) => {
    setNotesDraft(nextText);
    pendingNotesRef.current = {
      dateIso: selectedDate,
      symbol: selectedSymbol,
      attemptId: activeAttemptId,
      isLearnedSince: isAttempt2Plus,
      text: nextText,
    };
    onDraftNotesDirtyChange?.(true);
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
    }
    notesTimerRef.current = window.setTimeout(() => {
      flushPendingNotes();
    }, 500);
  };

  const openAddModal = useCallback(() => {
    setEditingTrade(null);
    setIsQuickAddOpen(true);
  }, []);

  const openEditModal = useCallback((trade: BacktestTrade) => {
    setEditingTrade(trade);
    setIsQuickAddOpen(true);
  }, []);

  // Pressing N (when no input is focused and no dialog is open) opens Quick Add modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        isQuickAddOpen ||
        isNewAttemptOpen ||
        pendingDeleteTrade ||
        pendingDeleteAttempt
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 'n' && e.key !== 'N') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[data-testid="chart-viewer-overlay"]')) {
        return;
      }
      e.preventDefault();
      openAddModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isQuickAddOpen,
    isNewAttemptOpen,
    pendingDeleteTrade,
    pendingDeleteAttempt,
    openAddModal,
  ]);

  const handleRememberSession = useCallback(
    (nextSession: BacktestSession) => {
      onUpdateBacktestSettings({
        lastPair: selectedSymbol,
        lastSession: nextSession,
      });
    },
    [onUpdateBacktestSettings, selectedSymbol]
  );

  const handleAddManagementTag = useCallback(
    (newTag: string) => {
      const trimmed = newTag.trim();
      if (!trimmed) return;
      const existing = btSettings.managementTags || [];
      const exists = existing.some(
        (t) => t.toLowerCase() === trimmed.toLowerCase()
      );
      if (exists) return;
      onUpdateBacktestSettings({
        managementTags: [...existing, trimmed],
      });
    },
    [btSettings.managementTags, onUpdateBacktestSettings]
  );

  const formatShortMonthDay = (iso: string): string => {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  };

  const handleSaveFromModal = useCallback(
    (
      payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string },
      mode: 'close' | 'addNext',
      targetOpts?: { targetDate: string; targetAttemptId: string | null }
    ) => {
      const targetDate = targetOpts?.targetDate || selectedDate;
      const targetAttemptId =
        targetOpts && targetOpts.targetDate !== selectedDate
          ? targetOpts.targetAttemptId
          : targetOpts?.targetAttemptId || activeAttempt?.id || null;

      if (editingTrade && activeAttempt) {
        onUpdateTrade(
          selectedDate,
          selectedSymbol,
          activeAttempt.id,
          editingTrade.id,
          payload
        );
        onNotify?.('Practice trade updated', 'success');
        setIsQuickAddOpen(false);
        setEditingTrade(null);
        return { savedNumber: editingTrade.n };
      }

      const activeBtSnapshot = makeSnapshotFromProfile(
        getActiveAccountProfile(settings, 'backtest')
      );
      const res = onAddTrade(
        targetDate,
        selectedSymbol,
        targetAttemptId,
        payload,
        activeBtSnapshot
      );

      if (res.clearedNoTrade && onMarkAttemptNoTrade) {
        const prevMeta = res.clearedNoTrade;
        const addedTradeId = res.trade.id;
        const addedAttemptId = res.attemptId;
        onNotify?.('No-trade mark removed', 'info', 'Undo', () => {
          void onDeleteTrade(
            targetDate,
            selectedSymbol,
            addedAttemptId,
            addedTradeId
          ).then((delRes) => {
            if (delRes.ok) {
              onMarkAttemptNoTrade(targetDate, selectedSymbol, addedAttemptId, {
                reason: prevMeta.reason,
                note: prevMeta.note,
              });
            }
          });
        });
      }

      if (targetDate === selectedDate) {
        onSelectAttemptId(res.attemptId);
        setLastAddedTradeId(res.trade.id);
        window.setTimeout(() => setLastAddedTradeId(null), 500);
      } else if (!res.clearedNoTrade) {
        const shortLabel = formatShortMonthDay(targetDate);
        onNotify?.(
          `Saved #${res.trade.n} to ${shortLabel}`,
          'success',
          'View day',
          () => {
            onSelectDate(targetDate);
            onSelectAttemptId(res.attemptId);
          }
        );
      }

      if (mode === 'close') {
        setIsQuickAddOpen(false);
        setEditingTrade(null);
      }

      return { savedNumber: res.trade.n };
    },
    [
      editingTrade,
      activeAttempt,
      onUpdateTrade,
      selectedDate,
      selectedSymbol,
      onNotify,
      onAddTrade,
      onDeleteTrade,
      onMarkAttemptNoTrade,
      onSelectAttemptId,
      onSelectDate,
    ]
  );

  const handleMoveFromModal = useCallback(
    async (params: {
      targetDate: string;
      targetAttemptId: string | null;
      updatedTrade: BacktestTrade;
    }): Promise<MoveBacktestTradeResult> => {
      if (!activeAttempt) {
        return { ok: false, error: 'Source attempt not found.' };
      }
      const res = await onMoveTrade({
        sourceDate: selectedDate,
        sourceSymbol: selectedSymbol,
        sourceAttemptId: activeAttempt.id,
        targetDate: params.targetDate,
        targetSymbol: selectedSymbol,
        targetAttemptId: params.targetAttemptId,
        updatedTrade: params.updatedTrade,
      });

      if (res.ok) {
        setIsQuickAddOpen(false);
        setEditingTrade(null);
        const shortLabel = formatShortMonthDay(params.targetDate);
        onNotify?.(
          `Moved to ${shortLabel}`,
          'success',
          'View day',
          () => {
            onSelectDate(params.targetDate);
            if (res.targetAttemptId) {
              onSelectAttemptId(res.targetAttemptId);
            }
          }
        );
      }

      return res;
    },
    [
      activeAttempt,
      onMoveTrade,
      selectedDate,
      selectedSymbol,
      onNotify,
      onSelectDate,
      onSelectAttemptId,
    ]
  );

  const handleDeleteFromModal = useCallback(
    (trade: BacktestTrade) => {
      if (!activeAttempt) return;
      void onDeleteTrade(selectedDate, selectedSymbol, activeAttempt.id, trade.id).then(
        (res) => {
          if (res.ok) {
            onNotify?.('Practice trade deleted', 'info');
          } else {
            onNotify?.(
              res.errorText || 'Could not delete trade on server. Trade kept safe.',
              'error'
            );
          }
        }
      );
    },
    [activeAttempt, onDeleteTrade, selectedDate, selectedSymbol, onNotify]
  );

  // New attempt modal submit
  const handleCreateNewAttemptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    flushPendingNotes();
    const nextNum =
      attempts.reduce((m, a) => Math.max(m, a.number), 0) + 1;
    const created = onCreateAttempt(selectedDate, selectedSymbol, {
      label: newAttemptLabel.trim() || `Attempt ${nextNum}`,
      learnedSince: newAttemptLearned.trim(),
    });
    onSelectAttemptId(created.id);
    setIsNewAttemptOpen(false);
    setNewAttemptLabel('');
    setNewAttemptLearned('');
    onNotify?.(`Started Attempt ${created.number}`, 'info');
  };

  useEffect(() => {
    if (!isNewAttemptOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsNewAttemptOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isNewAttemptOpen]);

  const pairOptions = useMemo(() => {
    const set = new Set(COMMON_BACKTEST_PAIRS);
    set.add(normalizeBacktestSymbol(selectedSymbol));
    return Array.from(set);
  }, [selectedSymbol]);

  const trades = activeAttempt?.trades || [];

  const availableManagementFilterTags = useMemo(() => {
    const base = getAllManagementTags(btSettings.managementTags);
    const seen = new Set(base.map((t) => t.toLowerCase()));
    const extra: string[] = [];
    for (const tr of trades) {
      for (const tag of getTradeManagementTags(tr)) {
        if (isNoManagementTag(tag)) continue;
        if (!seen.has(tag.toLowerCase())) {
          seen.add(tag.toLowerCase());
          extra.push(tag);
        }
      }
    }
    return [...base, ...extra];
  }, [btSettings.managementTags, trades]);

  const displayedTrades = useMemo(() => {
    const filtered = trades.filter((t) => {
      if (managementFilter === 'ALL') return true;
      if (managementFilter === 'MANAGED') {
        return classifyTradeManagement(t) === 'managed';
      }
      if (managementFilter === 'UNMANAGED') {
        return classifyTradeManagement(t) === 'unmanaged';
      }
      const tags = getTradeManagementTags(t);
      return tags.some(
        (tag) => tag.toLowerCase() === managementFilter.toLowerCase()
      );
    });
    if (sortOrder === 'newest') {
      return filtered.slice().reverse();
    }
    return filtered;
  }, [trades, sortOrder, managementFilter]);

  const totals = useMemo(
    () => calculateAttemptTotals(activeAttempt),
    [activeAttempt]
  );

  // Session split R for London / NY / Asia in this attempt
  const sessionSplit = useMemo(() => {
    const sums: Record<BacktestSession, { r: number; count: number }> = {
      London: { r: 0, count: 0 },
      NY: { r: 0, count: 0 },
      Asia: { r: 0, count: 0 },
    };
    for (const t of trades) {
      if (t.session === 'London' || t.session === 'NY' || t.session === 'Asia') {
        sums[t.session].r = round2(sums[t.session].r + calculateBacktestTradeR(t));
        sums[t.session].count += 1;
      }
    }
    return sums;
  }, [trades]);

  const isAboveSoftLimit = trades.length > (settings.maxTradesPerDay || 3);
  const isDayKnown = Boolean(
    activeAttempt && (activeAttempt.dayKnown || activeAttempt.number >= 2)
  );
  const nextTradeNumber = trades.length + 1;
  const hasCustomAttemptLabel = Boolean(
    activeAttempt &&
      activeAttempt.label &&
      activeAttempt.label !== `Attempt ${activeAttempt.number}`
  );

  return (
    <div className="flex flex-col gap-2.5 h-full min-h-0">
      {/* DATE / ATTEMPT ROW (FIXED 56px on desktop): Prev/Next, Date, Pair, Attempt selector, + New attempt, Day known chip, + QUICK ADD [N] */}
      <div
        data-testid="backtest-log-toolbar"
        className="backtest-fixed-row min-h-[56px] lg:h-[56px] shrink-0 px-3 py-1 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-wrap lg:flex-nowrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 min-w-0">
          {/* Market Date Picker with Prev / Next */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="backtest-prev-day-btn"
              onClick={() => onSelectDate(shiftDateISO(selectedDate, -1))}
              aria-label="Previous market day"
              title="Previous market day"
              className="touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <input
              type="date"
              aria-label="Market date to replay"
              data-testid="backtest-market-date-input"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) onSelectDate(e.target.value);
              }}
              className="touch-input h-[38px] px-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] tabular-nums outline-none"
            />
            <button
              type="button"
              data-testid="backtest-next-day-btn"
              onClick={() => onSelectDate(shiftDateISO(selectedDate, 1))}
              aria-label="Next market day"
              title="Next market day"
              className="touch-btn w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {/* Pair Selector */}
          <div className="flex items-center gap-1 shrink-0">
            {!isCustomPair ? (
              <select
                aria-label="Trading pair"
                data-testid="backtest-pair-select"
                value={selectedSymbol}
                onChange={(e) => {
                  if (e.target.value === '__CUSTOM__') {
                    setCustomPairInput('');
                    setIsCustomPair(true);
                  } else {
                    const sym = normalizeBacktestSymbol(e.target.value);
                    onSelectSymbol(sym);
                    onUpdateBacktestSettings({ lastPair: sym });
                  }
                }}
                className="touch-input h-[38px] px-2.5 rounded-xl bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] outline-none cursor-pointer"
              >
                {pairOptions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
                <option value="__CUSTOM__">+ Custom pair...</option>
              </select>
            ) : (
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  aria-label="Custom pair symbol"
                  autoFocus
                  value={customPairInput}
                  onChange={(e) =>
                    setCustomPairInput(e.target.value.toUpperCase())
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const sym = normalizeBacktestSymbol(customPairInput);
                      onSelectSymbol(sym);
                      onUpdateBacktestSettings({ lastPair: sym });
                      setIsCustomPair(false);
                    } else if (e.key === 'Escape') {
                      setIsCustomPair(false);
                    }
                  }}
                  placeholder="e.g. XAGUSD"
                  className="w-28 h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const sym = normalizeBacktestSymbol(customPairInput);
                    onSelectSymbol(sym);
                    onUpdateBacktestSettings({ lastPair: sym });
                    setIsCustomPair(false);
                  }}
                  className="h-[38px] px-2.5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                >
                  Set
                </button>
              </div>
            )}
          </div>

          {/* Attempt Selector ("Attempt 1", single-line clamped with full tooltip) */}
          <div className="flex items-center gap-1.5 min-w-0">
            <select
              aria-label="Select attempt"
              data-testid="backtest-attempt-select"
              title={
                activeAttempt
                  ? `Attempt ${activeAttempt.number}: ${activeAttempt.label}`
                  : 'Attempt 1'
              }
              value={activeAttempt?.id || ''}
              onChange={(e) => {
                onSelectAttemptId(e.target.value || null);
              }}
              className="touch-input h-[38px] w-[170px] sm:w-[215px] max-w-[215px] px-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] truncate outline-none cursor-pointer"
            >
              {attempts.length === 0 ? (
                <option value="">Attempt 1</option>
              ) : (
                attempts.map((att) => (
                  <option
                    key={att.id}
                    value={att.id}
                    title={`Attempt ${att.number}: ${att.label}`}
                  >
                    {att.label === `Attempt ${att.number}`
                      ? `Attempt ${att.number}`
                      : `Attempt ${att.number} — ${att.label}`}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              data-testid="backtest-new-attempt-btn"
              onClick={() => {
                const nextNum =
                  attempts.reduce((m, a) => Math.max(m, a.number), 0) + 1;
                setNewAttemptLabel(`Attempt ${nextNum}`);
                setNewAttemptLearned('');
                setIsNewAttemptOpen(true);
              }}
              className="touch-btn h-[38px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>New attempt</span>
            </button>

            {activeAttempt && isAttemptTrulyEmpty(activeAttempt) && onDeleteAttempt && (
              <button
                type="button"
                data-testid="bt-delete-empty-attempt-btn"
                disabled={Boolean(deletingAttemptIds?.has(activeAttempt.id))}
                onClick={() => setPendingDeleteAttempt(activeAttempt)}
                title={`Delete Attempt ${activeAttempt.number} (requires confirmation)`}
                className="no-scale-active touch-btn h-[38px] px-3 rounded-xl bg-[#fee2e2] hover:bg-[#fecaca] border-2 border-[#dc2626] text-[14px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-50 transition-colors"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Delete attempt</span>
              </button>
            )}

            {isDayKnown && activeAttempt && (
              <span
                data-testid="backtest-day-known-chip"
                title="You have already replayed this market date before, so the outcome is known."
                className="px-2.5 py-1 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] whitespace-nowrap shrink-0"
              >
                Day already known
              </span>
            )}

            {isNoTradeAttempt(activeAttempt) && activeAttempt && (
              <span
                data-testid="bt-log-no-trade-chip"
                title={
                  [activeAttempt.noTradeReason, activeAttempt.noTradeNote]
                    .filter(Boolean)
                    .join(' — ') || 'Marked as no-trade day (0R)'
                }
                className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[13.5px] font-extrabold text-[#5C3D2E] whitespace-nowrap shrink-0"
              >
                <SkipForward className="w-3.5 h-3.5 text-[#5C3D2E] shrink-0" />
                <span>
                  No trade
                  {activeAttempt.noTradeReason
                    ? ` · ${activeAttempt.noTradeReason}`
                    : ''}
                </span>
                {onUnmarkAttemptNoTrade && (
                  <button
                    type="button"
                    data-testid="bt-log-no-trade-undo-btn"
                    onClick={() => {
                      onUnmarkAttemptNoTrade(
                        selectedDate,
                        selectedSymbol,
                        activeAttempt.id
                      );
                      onNotify?.('No-trade mark removed', 'info');
                    }}
                    className="no-scale-active px-2 py-0.5 rounded-full bg-[#FFFDF7] hover:bg-[#E2DCEB] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] cursor-pointer transition-colors"
                  >
                    Undo
                  </button>
                )}
              </span>
            )}
          </div>
        </div>

        {/* Far Right: 48px Lavender "+ QUICK ADD" Button with "N" key hint */}
        <button
          type="button"
          data-testid="bt-quick-add-btn"
          onClick={openAddModal}
          title="Quick add practice trade (Shortcut: N)"
          className="touch-btn h-[48px] px-4 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16.5px] font-bold uppercase text-[#5C3D2E] inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Plus className="w-5 h-5 stroke-[2.6] shrink-0" />
          <span>QUICK ADD</span>
          <span className="hidden sm:inline-flex items-center justify-center px-1.5 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] font-sans text-[12px] font-extrabold text-[#5C3D2E] leading-none">
            N
          </span>
        </button>
      </div>

      {/* TWO-COLUMN LOG BODY: LEFT (~66%) PRACTICE TRADES, RIGHT (~34%) THIS ATTEMPT */}
      <div className="backtest-log-split flex-1 min-h-0">
        {/* LEFT COLUMN (~66%): PRACTICE TRADES (no bottom totals bar) */}
        <section
          data-testid="backtest-trades-panel"
          className="paper-sheet flex flex-col min-h-0 overflow-hidden"
        >
          <div className="h-[44px] shrink-0 px-3.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
            <h2 className="font-heading text-[17px] font-bold uppercase text-[#5C3D2E] m-0 whitespace-nowrap">
              PRACTICE TRADES (
              {managementFilter === 'ALL'
                ? trades.length
                : `${displayedTrades.length}/${trades.length}`}
              )
            </h2>

            <div className="flex items-center gap-1.5 shrink-0">
              <select
                aria-label="Filter practice trades by risk management"
                data-testid="bt-log-mgmt-filter"
                value={managementFilter}
                onChange={(e) => setManagementFilter(e.target.value)}
                className="h-[32px] max-w-[180px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] outline-none cursor-pointer"
              >
                <option value="ALL">All management</option>
                <option value="MANAGED">Managed</option>
                <option value="UNMANAGED">Not managed</option>
                {availableManagementFilterTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>

              <button
                type="button"
                data-testid="bt-sort-toggle"
                onClick={() =>
                  setSortOrder((prev) => (prev === 'order' ? 'newest' : 'order'))
                }
                title="Toggle trade sort order"
                className="h-[32px] px-2.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-[#8B5E3C]" />
                <span>
                  {sortOrder === 'order' ? 'Trade order' : 'Newest first'}
                </span>
              </button>
            </div>
          </div>

          <div
            style={{ overflowAnchor: 'none' }}
            className="flex-1 min-h-0 panel-scroll p-3 space-y-2.5"
          >
            {trades.length > 0 && displayedTrades.length === 0 ? (
              <div
                data-testid="bt-log-mgmt-filter-empty"
                className="p-6 rounded-xl bg-[#FFFBF2] border-2 border-dashed border-[#8B5E3C]/60 text-center space-y-2.5"
              >
                <div className="font-heading text-[18px] font-bold text-[#5C3D2E]">
                  No trades match &ldquo;
                  {managementFilter === 'MANAGED'
                    ? 'Managed'
                    : managementFilter === 'UNMANAGED'
                      ? 'Not managed'
                      : managementFilter}
                  &rdquo;
                </div>
                <button
                  type="button"
                  onClick={() => setManagementFilter('ALL')}
                  className="no-scale-active h-[38px] px-4 rounded-xl bg-[#E2DCEB] hover:bg-[#d5cce4] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
                >
                  Show all {trades.length}{' '}
                  {trades.length === 1 ? 'trade' : 'trades'}
                </button>
              </div>
            ) : displayedTrades.length === 0 ? (
              <div
                data-testid="backtest-log-empty-state"
                className="h-full min-h-[260px] flex flex-col items-center justify-center text-center p-6 rounded-xl bg-[#FFFBF2] border-2 border-dashed border-[#8B5E3C]/65 gap-3"
              >
                {isNoTradeAttempt(activeAttempt) && activeAttempt ? (
                  <>
                    <div className="w-12 h-12 rounded-full bg-[#ece9f2] border-2 border-[#7c748a] flex items-center justify-center text-[#5C3D2E]">
                      <SkipForward className="w-6 h-6" />
                    </div>
                    <div className="font-heading text-[21px] font-bold text-[#5C3D2E] uppercase">
                      Marked as No-Trade Day (0R)
                    </div>
                    <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[440px]">
                      {activeAttempt.noTradeReason && (
                        <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#ece9f2] border border-[#7c748a] text-[14px] font-extrabold mr-1.5">
                          {activeAttempt.noTradeReason}
                        </span>
                      )}
                      {activeAttempt.noTradeNote ||
                        'Skipped this market day — counts as 0R and does not change win/loss totals.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      {onUnmarkAttemptNoTrade && (
                        <button
                          type="button"
                          data-testid="bt-empty-no-trade-undo-btn"
                          onClick={() => {
                            onUnmarkAttemptNoTrade(
                              selectedDate,
                              selectedSymbol,
                              activeAttempt.id
                            );
                            onNotify?.('No-trade mark removed', 'info');
                          }}
                          className="no-scale-active touch-btn h-[48px] px-5 rounded-xl bg-[#FFFDF7] hover:bg-[#ece9f2] border-2 border-[#7c748a] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span>Undo no-trade</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="bt-empty-quick-add-btn"
                        onClick={openAddModal}
                        className="touch-btn h-[48px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Plus className="w-5 h-5 stroke-[2.5]" />
                        <span>Log a trade instead</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="font-heading text-[21px] font-bold text-[#8B5E3C] uppercase">
                      No trades in this attempt yet
                    </div>
                    <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[420px]">
                      Replay {formatReadableDate(selectedDate)} ({selectedSymbol}) in
                      MT5 and press <strong>N</strong> or click below to log your
                      first practice trade.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        data-testid="bt-empty-quick-add-btn"
                        onClick={openAddModal}
                        className="touch-btn h-[48px] px-6 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[17px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Plus className="w-5 h-5 stroke-[2.5]" />
                        <span>Quick add your first trade</span>
                      </button>

                      {onMarkAttemptNoTrade && (
                        <div className="relative">
                          <button
                            type="button"
                            data-testid="bt-log-no-trade-btn"
                            aria-expanded={isNoTradePopoverOpen}
                            onClick={() =>
                              setIsNoTradePopoverOpen((prev) => !prev)
                            }
                            className="no-scale-active touch-btn h-[48px] px-5 rounded-xl bg-[#ece9f2] hover:bg-[#e1dce9] border-2 border-[#7c748a] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer transition-colors"
                          >
                            <SkipForward className="w-4 h-4 shrink-0" />
                            <span>No trade found</span>
                          </button>

                          <NoTradePopover
                            isOpen={isNoTradePopoverOpen}
                            dateLabel={`${formatReadableDate(selectedDate)} (${selectedSymbol})`}
                            align="center"
                            onClose={() => setIsNoTradePopoverOpen(false)}
                            onSave={({ reason, note }) => {
                              const res = onMarkAttemptNoTrade(
                                selectedDate,
                                selectedSymbol,
                                activeAttempt?.id || null,
                                { reason, note }
                              );
                              if (res.ok) {
                                onSelectAttemptId(res.attemptId);
                                onNotify?.('Marked as no-trade day (0R)', 'info');
                              }
                            }}
                          />
                        </div>
                      )}

                      {activeAttempt &&
                        isAttemptTrulyEmpty(activeAttempt) &&
                        onDeleteAttempt && (
                        <button
                          type="button"
                          data-testid="bt-empty-delete-attempt-btn"
                          disabled={Boolean(
                            deletingAttemptIds?.has(activeAttempt.id)
                          )}
                          onClick={() => setPendingDeleteAttempt(activeAttempt)}
                          className="no-scale-active touch-btn h-[48px] px-4 rounded-xl bg-[#fee2e2] hover:bg-[#fecaca] border-2 border-[#dc2626] font-heading text-[15.5px] font-bold uppercase text-[#7f1d1d] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-4 h-4 shrink-0" />
                          <span>Delete Attempt {activeAttempt.number}</span>
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              displayedTrades.map((trade) => (
                <BacktestTradeRow
                  key={trade.id}
                  trade={trade}
                  selectedDate={selectedDate}
                  selectedSymbol={selectedSymbol}
                  activeAttempt={activeAttempt}
                  isNewAnim={trade.id === lastAddedTradeId}
                  isDeleting={Boolean(deletingTradeIds?.has(trade.id))}
                  isFadingOut={Boolean(fadingOutTradeIds?.has(trade.id))}
                  onEdit={openEditModal}
                  onRequestDelete={setPendingDeleteTrade}
                  onOpenViewer={onOpenViewer}
                />
              ))
            )}
          </div>
        </section>

        {/* RIGHT COLUMN (~34%): "THIS ATTEMPT" SUMMARY & NOTES CARD */}
        <aside
          data-testid="backtest-this-attempt-card"
          className="paper-sheet flex flex-col min-h-0 overflow-hidden"
        >
          {/* Fixed 44px Lavender Header */}
          <div className="h-[44px] shrink-0 px-3.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
            <h2 className="font-heading text-[17px] font-bold uppercase text-[#5C3D2E] m-0 whitespace-nowrap">
              THIS ATTEMPT
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] whitespace-nowrap">
              Attempt {currentAttemptNumber}
            </span>
          </div>

          <div className="flex-1 min-h-0 panel-scroll p-3 flex flex-col gap-3">
            {/* Full attempt label inside card body (never changes header height) */}
            {hasCustomAttemptLabel && activeAttempt && (
              <div
                data-testid="backtest-attempt-label-body"
                className="px-3 py-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] break-words"
              >
                {activeAttempt.label}
              </div>
            )}

            {/* a) 4 Stat Tiles: Trades, W/L, Win rate, Total R & $ */}
            <div className="grid grid-cols-2 gap-2 shrink-0">
              <div className="p-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Trades
                </span>
                <div
                  data-testid="bt-total-trades"
                  className="font-heading text-[22px] font-bold text-[#5C3D2E] tabular-nums text-right"
                >
                  {totals.tradesCount}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-col justify-between">
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  W / L / BE
                </span>
                <div
                  data-testid="bt-total-wlb"
                  title={`Break-even trades are within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R`}
                  className="font-heading text-[19px] font-bold tabular-nums text-right leading-tight"
                >
                  <span className="text-[#2F6B3A]">{totals.wins}W</span>
                  <span className="text-[#8B5E3C]"> / </span>
                  <span className="text-[#9B2C20]">{totals.losses}L</span>
                  <span className="text-[#8B5E3C]"> / </span>
                  <span className="text-[#5C3D2E]">{totals.breakeven}BE</span>
                </div>
              </div>

              <div
                title={`Break-even trades (within ±${BACKTEST_BREAKEVEN_THRESHOLD_R}R) are not counted as wins.`}
                className="p-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-col justify-between"
              >
                <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                  Win rate
                </span>
                <div
                  data-testid="bt-total-winrate"
                  className="font-heading text-[22px] font-bold text-[#5C3D2E] tabular-nums text-right"
                >
                  {totals.winRate.toFixed(1)}%
                </div>
              </div>

              <div
                className={`p-2.5 rounded-xl border-2 border-[#8B5E3C] flex flex-col justify-between ${
                  totals.totalR > 0
                    ? 'bg-[#BFE3C0]/65'
                    : totals.totalR < 0
                      ? 'bg-[#F5B8B0]/65'
                      : 'bg-[#E2DCEB]/45'
                }`}
              >
                <span className="text-[13px] font-extrabold uppercase text-[#5C3D2E]">
                  Total R &amp; $
                </span>
                <div
                  data-testid="bt-total-result"
                  className={`font-heading text-[18px] font-bold tabular-nums text-right leading-tight ${
                    totals.totalR > 0
                      ? 'text-[#2F6B3A]'
                      : totals.totalR < 0
                        ? 'text-[#9B2C20]'
                        : 'text-[#5C3D2E]'
                  }`}
                >
                  {formatBacktestResultPair(totals.totalUsd, totals.totalR)}
                </div>
              </div>
            </div>

            {/* b) Mini R Equity Line (straight segments) */}
            <MiniAttemptEquityChart trades={trades} />

            {/* c) Tiny Session Split: London / NY / Asia as 3 small chips */}
            <div
              data-testid="bt-attempt-session-split"
              className="space-y-1.5 shrink-0"
            >
              <span className="block text-[13px] font-extrabold uppercase text-[#8B5E3C]">
                Session Split (R)
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {BACKTEST_SESSIONS.map((sess) => {
                  const data = sessionSplit[sess];
                  return (
                    <div
                      key={sess}
                      data-testid={`bt-session-chip-${sess}`}
                      className={`px-2 py-1.5 rounded-xl border border-[#8B5E3C] text-center tabular-nums ${
                        data.count === 0
                          ? 'bg-[#FFFBF2] text-[#8B5E3C]'
                          : data.r > 0
                            ? 'bg-[#BFE3C0]/70 text-[#2F6B3A]'
                            : data.r < 0
                              ? 'bg-[#F5B8B0]/70 text-[#9B2C20]'
                              : 'bg-[#FFFDF7] text-[#5C3D2E]'
                      }`}
                    >
                      <div className="text-[12.5px] font-extrabold leading-tight">
                        {sess}
                      </div>
                      <div className="font-heading text-[15px] font-bold leading-tight">
                        {data.count > 0 ? formatBacktestSignedR(data.r) : '0.00R'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* d) Autosaving Notes Box (Attempt 1: "Notes" | Attempt 2+: "What changed since attempt 1") */}
            <div className="flex-1 min-h-[110px] flex flex-col gap-1.5">
              <label
                htmlFor="bt-attempt-notes-textarea"
                data-testid="bt-attempt-notes-label"
                className="text-[13.5px] font-extrabold uppercase text-[#8B5E3C]"
              >
                {isAttempt2Plus ? 'What changed since attempt 1' : 'Notes'}
              </label>
              <textarea
                id="bt-attempt-notes-textarea"
                data-testid="bt-attempt-notes-textarea"
                rows={4}
                value={notesDraft}
                onChange={(e) => handleNotesChange(e.target.value)}
                onBlur={flushPendingNotes}
                placeholder={
                  isAttempt2Plus
                    ? 'What did you change or improve on this replay?'
                    : 'Key observations, market structure, or lessons from this replay...'
                }
                className="flex-1 min-h-[96px] w-full p-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15.5px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
              />
            </div>

            {/* e) Soft non-blocking info chip when exceeding max trades */}
            {isAboveSoftLimit && (
              <div
                data-testid="backtest-soft-limit-chip"
                title="Soft reminder only — practice mode never blocks adding trades."
                className="shrink-0 px-3 py-1.5 rounded-xl bg-[#F7E2A0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] text-center"
              >
                Above my {settings.maxTradesPerDay || 3}-trade limit
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Lazy-Loaded Quick Add / Edit Trade Modal */}
      {isQuickAddOpen && (
        <Suspense fallback={null}>
          <LazyBacktestQuickAddModal
            isOpen={isQuickAddOpen}
            userId={userId}
            dateIso={selectedDate}
            symbol={selectedSymbol}
            attemptId={activeAttempt?.id || null}
            attemptNumber={currentAttemptNumber}
            nextTradeNumber={nextTradeNumber}
            backtestsMap={backtestsMap}
            editingTrade={editingTrade}
            settings={settings}
            backtestSettings={btSettings}
            onClose={() => {
              setIsQuickAddOpen(false);
              setEditingTrade(null);
            }}
            onRememberSession={handleRememberSession}
            onAddManagementTag={handleAddManagementTag}
            onSaveTrade={handleSaveFromModal}
            onMoveTrade={handleMoveFromModal}
            onDeleteTrade={handleDeleteFromModal}
          />
        </Suspense>
      )}

      {/* New Attempt Modal (shared Overlay + dark header + 6px lavender practice stripe) */}
      <Overlay
        isOpen={isNewAttemptOpen}
        onClose={() => setIsNewAttemptOpen(false)}
        variant="modal"
        layer="modal"
        closeOnScrimClick={false}
        ariaLabel="New practice attempt"
        testId="backtest-new-attempt-modal"
        surfaceClassName="max-w-[480px]"
      >
        <OverlayHeader
          title={`NEW ATTEMPT (${selectedDate} · ${selectedSymbol})`}
          onClose={() => setIsNewAttemptOpen(false)}
          closeLabel="Close modal"
          practiceStripe={true}
        />

        <form
          onSubmit={handleCreateNewAttemptSubmit}
          className="p-4 bg-[#FFFBF2] space-y-3"
        >
          {attempts.length >= 1 && (
            <div className="p-2.5 rounded-xl bg-[#F7E2A0] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E]">
              This will be marked as &ldquo;day already known&rdquo;
              automatically so your main practice stats stay honest.
            </div>
          )}

          <div className="space-y-1">
            <label
              htmlFor="bt-new-attempt-label"
              className="block text-[15px] font-extrabold text-[#5C3D2E]"
            >
              Attempt label
            </label>
            <input
              id="bt-new-attempt-label"
              type="text"
              autoFocus
              data-testid="bt-new-attempt-label-input"
              value={newAttemptLabel}
              onChange={(e) => setNewAttemptLabel(e.target.value)}
              placeholder="e.g. After risk management study"
              className="touch-input w-full h-[44px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] outline-none"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bt-new-attempt-learned"
              className="block text-[15px] font-extrabold text-[#5C3D2E]"
            >
              What changed since attempt 1 (optional)
            </label>
            <textarea
              id="bt-new-attempt-learned"
              rows={3}
              data-testid="bt-new-attempt-learned-input"
              value={newAttemptLearned}
              onChange={(e) => setNewAttemptLearned(e.target.value)}
              placeholder="e.g. Wait for 5m close after liquidity sweep, no revenge entries"
              className="w-full p-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] outline-none resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsNewAttemptOpen(false)}
              className="touch-btn h-[44px] px-4 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="bt-new-attempt-submit"
              className="touch-btn h-[44px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] cursor-pointer"
            >
              Create attempt
            </button>
          </div>
        </form>
      </Overlay>

      {/* Delete Trade Confirmation Dialog (from trade row icon) */}
      <BacktestConfirmDialog
        isOpen={Boolean(pendingDeleteTrade)}
        title="Delete practice trade?"
        message={
          pendingDeleteTrade
            ? `Remove Trade #${pendingDeleteTrade.n} (${formatBacktestResultPair(
                pendingDeleteTrade.usdResult,
                calculateBacktestTradeR(pendingDeleteTrade)
              )}) from this attempt? Any uploaded screenshots for this trade will also be removed.`
            : ''
        }
        confirmLabel="Delete trade"
        onCancel={() => setPendingDeleteTrade(null)}
        onConfirm={() => {
          const target = pendingDeleteTrade;
          setPendingDeleteTrade(null);
          if (target && activeAttempt) {
            void onDeleteTrade(
              selectedDate,
              selectedSymbol,
              activeAttempt.id,
              target.id
            ).then((res) => {
              if (res.ok) {
                onNotify?.('Practice trade deleted', 'info');
              } else {
                onNotify?.(
                  res.errorText ||
                    'Could not delete trade on server. Trade kept safe.',
                  'error'
                );
              }
            });
          }
        }}
      />
      {/* Delete Attempt Confirmation Dialog (only on explicit Delete click) */}
      <BacktestConfirmDialog
        isOpen={Boolean(pendingDeleteAttempt)}
        title={
          pendingDeleteAttempt
            ? `Delete Attempt ${pendingDeleteAttempt.number}?`
            : 'Delete attempt?'
        }
        message={
          pendingDeleteAttempt
            ? `Delete Attempt ${pendingDeleteAttempt.number} ("${pendingDeleteAttempt.label}") on ${selectedDate} (${selectedSymbol})?`
            : ''
        }
        confirmLabel="Delete attempt"
        onCancel={() => setPendingDeleteAttempt(null)}
        onConfirm={() => {
          const target = pendingDeleteAttempt;
          setPendingDeleteAttempt(null);
          if (target && onDeleteAttempt) {
            void onDeleteAttempt(
              selectedDate,
              selectedSymbol,
              target.id
            ).then((res) => {
              if (res.ok) {
                onSelectAttemptId(null);
                onNotify?.(`Deleted Attempt ${target.number}`, 'info');
              } else {
                onNotify?.(
                  res.errorText ||
                    'Could not delete attempt on server. Kept safe.',
                  'error'
                );
              }
            });
          }
        }}
      />
    </div>
  );
});

BacktestLogTab.displayName = 'BacktestLogTab';
