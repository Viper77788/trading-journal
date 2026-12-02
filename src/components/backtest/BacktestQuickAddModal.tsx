import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Upload,
  Link2,
  Trash2,
  Check,
  RefreshCw,
  AlertCircle,
  Plus,
} from 'lucide-react';
import {
  BACKTEST_SESSIONS,
  BacktestDirection,
  BacktestSession,
  BacktestTrade,
  isKnownBacktestSession,
} from '../../types/backtest';
import {
  BacktestSettings,
  DEFAULT_BACKTEST_SETTINGS,
} from '../../types/settings';
import {
  MistakeTag,
  TradeChartAttachment,
  TradeChartSlot,
} from '../../types/trade';
import {
  MANUAL_MAJOR_MISTAKE_TAGS,
  MINOR_MISTAKE_TAGS,
} from '../../utils/calculations';
import {
  calculateBacktestTradeR,
  formatBacktestResultPair,
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
  round2,
} from '../../utils/backtestCalculations';
import {
  parseTradingViewSnapshotLink,
  TV_INVALID_LINK_ERROR,
} from '../../utils/tradingView';
import {
  uploadChartBlobToStorage,
  removeChartFilesFromStorage,
} from '../../utils/chartStorage';
import { ChartImageSurface } from '../ChartThumbnail';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';

const SLOT_ORDER: TradeChartSlot[] = ['entry', 'result', 'extra'];
const SLOT_LABELS: Record<TradeChartSlot, string> = {
  entry: 'Entry',
  result: 'Result',
  extra: 'Extra',
};

export interface BacktestQuickAddModalProps {
  isOpen: boolean;
  userId: string;
  dateIso: string;
  symbol: string;
  attemptNumber: number;
  nextTradeNumber: number;
  editingTrade: BacktestTrade | null;
  backtestSettings: BacktestSettings;
  onClose: () => void;
  onRememberSession: (session: BacktestSession) => void;
  onSaveTrade: (
    payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string },
    mode: 'close' | 'addNext'
  ) => { savedNumber: number } | void;
  onDeleteTrade?: (trade: BacktestTrade) => void;
}

export const BacktestQuickAddModal: React.FC<BacktestQuickAddModalProps> = ({
  isOpen,
  userId,
  dateIso,
  symbol,
  attemptNumber,
  nextTradeNumber,
  editingTrade,
  backtestSettings,
  onClose,
  onRememberSession,
  onSaveTrade,
  onDeleteTrade,
}) => {
  const isEditing = Boolean(editingTrade);
  const btSettings: BacktestSettings = useMemo(
    () => ({
      ...DEFAULT_BACKTEST_SETTINGS,
      ...backtestSettings,
    }),
    [backtestSettings]
  );

  const defaultSession: BacktestSession = isKnownBacktestSession(
    btSettings.lastSession
  )
    ? btSettings.lastSession
    : 'London';

  const [draftTradeId, setDraftTradeId] = useState<string>(
    () => `bt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );
  const [direction, setDirection] = useState<BacktestDirection>('long');
  const [session, setSession] = useState<BacktestSession>(defaultSession);
  const [resultMode, setResultMode] = useState<'R' | '$'>('R');
  const [resultInput, setResultInput] = useState<string>('');
  const [followedPlan, setFollowedPlan] = useState<boolean>(true);
  const [mistakesExpanded, setMistakesExpanded] = useState<boolean>(false);
  const [selectedTags, setSelectedTags] = useState<MistakeTag[]>([]);
  const [note, setNote] = useState<string>('');
  const [charts, setCharts] = useState<TradeChartAttachment[]>([]);

  // Chart upload / TV link state
  const [isUploadingChart, setIsUploadingChart] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [chartError, setChartError] = useState<string | null>(null);
  const [showTvLinkRow, setShowTvLinkRow] = useState<boolean>(false);
  const [tvLinkDraft, setTvLinkDraft] = useState<string>('');
  const [targetSlotForInput, setTargetSlotForInput] =
    useState<TradeChartSlot | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // Validation, saved confirmation, and close/delete confirms
  const [resultError, setResultError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState<boolean>(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState<boolean>(false);

  const resultInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tvInputRef = useRef<HTMLInputElement | null>(null);
  const chartsRef = useRef<TradeChartAttachment[]>(charts);
  chartsRef.current = charts;
  const savedTimerRef = useRef<number | null>(null);

  // Initialize form whenever modal opens or editingTrade changes
  useEffect(() => {
    if (!isOpen) return;
    setResultError(null);
    setChartError(null);
    setShowTvLinkRow(false);
    setTvLinkDraft('');
    setTargetSlotForInput(null);
    setConfirmDiscardOpen(false);
    setConfirmDeleteOpen(false);
    setSavedNotice(null);

    if (editingTrade) {
      const existingTags = (editingTrade.tags || []).filter(
        (m) => Boolean(m) && m !== 'None'
      );
      setDraftTradeId(editingTrade.id);
      setDirection(editingTrade.direction || 'long');
      setSession(
        isKnownBacktestSession(editingTrade.session)
          ? editingTrade.session
          : defaultSession
      );
      setResultMode('R');
      setResultInput(String(calculateBacktestTradeR(editingTrade)));
      setFollowedPlan(Boolean(editingTrade.followedPlan));
      setSelectedTags(existingTags);
      setMistakesExpanded(!editingTrade.followedPlan || existingTags.length > 0);
      setNote(editingTrade.note || '');
      setCharts(editingTrade.charts || []);
    } else {
      setDraftTradeId(
        `bt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      );
      setDirection('long');
      setSession(defaultSession);
      setResultMode('R');
      setResultInput('');
      setFollowedPlan(true);
      setSelectedTags([]);
      setMistakesExpanded(false);
      setNote('');
      setCharts([]);
    }

    const focusTimer = window.setTimeout(() => {
      resultInputRef.current?.focus();
      if (editingTrade) {
        resultInputRef.current?.select();
      }
    }, 35);

    return () => window.clearTimeout(focusTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingTrade?.id]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  // Risk calculation (uses backtest default risk %, or preserves existing trade's riskPct when editing)
  const effectiveRiskPct = useMemo(() => {
    if (
      editingTrade &&
      typeof editingTrade.riskPct === 'number' &&
      editingTrade.riskPct > 0
    ) {
      return editingTrade.riskPct;
    }
    return btSettings.defaultRiskPct || 1;
  }, [editingTrade, btSettings.defaultRiskPct]);

  const effectiveRiskUsd = useMemo(() => {
    if (
      editingTrade &&
      typeof editingTrade.riskUsd === 'number' &&
      editingTrade.riskUsd > 0
    ) {
      return editingTrade.riskUsd;
    }
    return round2(((btSettings.accountSize || 25000) * effectiveRiskPct) / 100);
  }, [editingTrade, btSettings.accountSize, effectiveRiskPct]);

  const parsedResult = useMemo(() => {
    const trimmed = resultInput.trim();
    if (!trimmed) return { valid: false, rVal: 0, usdVal: 0 };
    const raw = parseFloat(trimmed);
    if (!Number.isFinite(raw)) return { valid: false, rVal: 0, usdVal: 0 };
    if (resultMode === 'R') {
      const rVal = round2(raw);
      return { valid: true, rVal, usdVal: round2(rVal * effectiveRiskUsd) };
    }
    const usdVal = round2(raw);
    const rVal = effectiveRiskUsd > 0 ? round2(usdVal / effectiveRiskUsd) : 0;
    return { valid: true, rVal, usdVal };
  }, [resultInput, resultMode, effectiveRiskUsd]);

  // Dirty detection for Esc / X confirmation
  const isDirty = useMemo(() => {
    if (!isOpen) return false;
    if (editingTrade) {
      const origR = String(calculateBacktestTradeR(editingTrade));
      const origTags = (editingTrade.tags || [])
        .filter((m) => Boolean(m) && m !== 'None')
        .join(',');
      const origCharts = (editingTrade.charts || [])
        .map((c) => `${c.slot}:${c.imagePath || c.tvLink || ''}`)
        .join(',');
      const curCharts = charts
        .map((c) => `${c.slot}:${c.imagePath || c.tvLink || ''}`)
        .join(',');
      return (
        resultInput.trim() !== origR ||
        direction !== editingTrade.direction ||
        followedPlan !== Boolean(editingTrade.followedPlan) ||
        selectedTags.join(',') !== origTags ||
        note.trim() !== (editingTrade.note || '').trim() ||
        curCharts !== origCharts ||
        (isKnownBacktestSession(editingTrade.session) &&
          session !== editingTrade.session)
      );
    }
    return (
      resultInput.trim().length > 0 ||
      note.trim().length > 0 ||
      selectedTags.length > 0 ||
      charts.length > 0
    );
  }, [
    isOpen,
    editingTrade,
    resultInput,
    direction,
    session,
    followedPlan,
    selectedTags,
    note,
    charts,
  ]);

  const handleRequestClose = useCallback(() => {
    if (confirmDeleteOpen) {
      setConfirmDeleteOpen(false);
      return;
    }
    if (confirmDiscardOpen) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [confirmDeleteOpen, confirmDiscardOpen, isDirty, onClose]);

  const handleConfirmDiscard = useCallback(() => {
    // Clean up any newly uploaded draft charts that were never saved
    if (!editingTrade) {
      const unsavedPaths = chartsRef.current
        .filter((c) => c.type === 'upload' && c.imagePath)
        .map((c) => c.imagePath);
      if (unsavedPaths.length > 0) {
        void removeChartFilesFromStorage(unsavedPaths);
      }
    }
    setConfirmDiscardOpen(false);
    onClose();
  }, [editingTrade, onClose]);

  // Next available chart slot (or explicit replacement slot)
  const resolveChartSlot = useCallback(
    (preferredSlot?: TradeChartSlot | null): TradeChartSlot | null => {
      if (preferredSlot) return preferredSlot;
      const used = new Set(chartsRef.current.map((c) => c.slot));
      for (const s of SLOT_ORDER) {
        if (!used.has(s)) return s;
      }
      return null;
    },
    []
  );

  // Reuse existing WEBP compression & private Supabase trade-charts bucket
  const handleAttachImageFile = useCallback(
    async (file: File | Blob, preferredSlot?: TradeChartSlot | null) => {
      setChartError(null);
      const slot = resolveChartSlot(preferredSlot);
      if (!slot) {
        setChartError(
          'All 3 chart slots (Entry, Result, Extra) are full. Click a slot to replace it.'
        );
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setChartError("You're offline. Reconnect to upload.");
        return;
      }

      setIsUploadingChart(true);
      setUploadProgress(15);

      try {
        const { validateAndCompressChartImage } = await import(
          '../../utils/chartCompression'
        );
        const compressed = await validateAndCompressChartImage(file, (pct) => {
          setUploadProgress(pct);
        });

        // Duplicate paste guard (allow replacing same slot explicitly)
        if (
          !preferredSlot &&
          chartsRef.current.some(
            (c) => c.contentHash && c.contentHash === compressed.contentHash
          )
        ) {
          setChartError('This screenshot is already attached to this trade.');
          return;
        }

        setUploadProgress(90);
        const uploaded = await uploadChartBlobToStorage({
          userId,
          dateIso: `backtest-${dateIso}`,
          tradeId: draftTradeId,
          slot,
          blob: compressed.blob,
        });

        const nextAttachment: TradeChartAttachment = {
          slot,
          type: 'upload',
          imagePath: uploaded.imagePath,
          width: compressed.width,
          height: compressed.height,
          sizeBytes: compressed.sizeBytes,
          contentHash: compressed.contentHash,
          addedAt: new Date().toISOString(),
        };

        setCharts((prev) => {
          const existing = prev.find((c) => c.slot === slot);
          if (
            existing?.type === 'upload' &&
            existing.imagePath &&
            existing.imagePath !== uploaded.imagePath &&
            !editingTrade
          ) {
            void removeChartFilesFromStorage([existing.imagePath]);
          }
          const without = prev.filter((c) => c.slot !== slot);
          return [...without, nextAttachment].sort(
            (a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)
          );
        });
      } catch (err) {
        setChartError(
          err instanceof Error
            ? err.message
            : 'Could not upload screenshot. Try PNG, JPG, or WEBP under 10 MB.'
        );
      } finally {
        setIsUploadingChart(false);
        setUploadProgress(0);
        setTargetSlotForInput(null);
      }
    },
    [userId, dateIso, draftTradeId, resolveChartSlot, editingTrade]
  );

  // Ctrl+V paste works anywhere inside the modal
  useEffect(() => {
    if (!isOpen || confirmDiscardOpen || confirmDeleteOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleAttachImageFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isOpen, confirmDiscardOpen, confirmDeleteOpen, handleAttachImageFile]);

  // Esc key handler inside modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleRequestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, handleRequestClose]);

  const handleAttachTvLink = () => {
    setChartError(null);
    const trimmed = tvLinkDraft.trim();
    if (!trimmed) return;
    const slot = resolveChartSlot(targetSlotForInput);
    if (!slot) {
      setChartError(
        'All 3 chart slots are full. Remove or click a slot to replace it.'
      );
      return;
    }
    const parsed = parseTradingViewSnapshotLink(trimmed);
    if (!parsed) {
      setChartError(TV_INVALID_LINK_ERROR);
      return;
    }
    const nextAttachment: TradeChartAttachment = {
      slot,
      type: 'tv',
      tvLink: parsed.canonicalLink,
      addedAt: new Date().toISOString(),
    };
    setCharts((prev) => {
      const without = prev.filter((c) => c.slot !== slot);
      return [...without, nextAttachment].sort(
        (a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)
      );
    });
    setTvLinkDraft('');
    setShowTvLinkRow(false);
    setTargetSlotForInput(null);
  };

  const handleRemoveChart = (slot: TradeChartSlot) => {
    const target = charts.find((c) => c.slot === slot);
    if (target?.type === 'upload' && target.imagePath && !editingTrade) {
      void removeChartFilesFromStorage([target.imagePath]);
    }
    setCharts((prev) => prev.filter((c) => c.slot !== slot));
    setChartError(null);
  };

  const handleSelectFollowedPlan = (val: boolean) => {
    setFollowedPlan(val);
    if (!val) {
      setMistakesExpanded(true);
    } else if (selectedTags.length === 0) {
      setMistakesExpanded(false);
    }
  };

  const handleToggleTag = (tag: MistakeTag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const executeSave = (mode: 'close' | 'addNext') => {
    if (isUploadingChart) return;
    if (!parsedResult.valid) {
      setResultError(
        resultMode === 'R'
          ? 'Type the result in R, for example -1 or 2.5'
          : 'Type the result in $, for example -250 or 500'
      );
      resultInputRef.current?.focus();
      return;
    }

    setResultError(null);
    onRememberSession(session);

    // Preserve any older stored fields (setup, entryTime, exitTime, plannedR, maxR, reviewNote)
    const payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & {
      id?: string;
    } = {
      id: draftTradeId,
      direction,
      session,
      setup: editingTrade?.setup ?? '',
      riskPct: effectiveRiskPct,
      riskUsd: effectiveRiskUsd,
      rResult: parsedResult.rVal,
      usdResult: parsedResult.usdVal,
      followedPlan,
      tags: selectedTags,
      note: note.trim(),
      entryTime: editingTrade?.entryTime,
      exitTime: editingTrade?.exitTime,
      plannedR: editingTrade?.plannedR,
      maxR: editingTrade?.maxR,
      charts,
      reviewNote: editingTrade?.reviewNote,
    };

    const res = onSaveTrade(payload, isEditing ? 'close' : mode);

    if (!isEditing && mode === 'addNext') {
      const savedNum = res?.savedNumber ?? nextTradeNumber;
      setSavedNotice(`Saved #${savedNum}`);
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      savedTimerRef.current = window.setTimeout(() => {
        setSavedNotice(null);
      }, 2400);

      // Clear form while keeping Session remembered
      setDraftTradeId(
        `bt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      );
      setResultInput('');
      setFollowedPlan(true);
      setMistakesExpanded(false);
      setSelectedTags([]);
      setNote('');
      setCharts([]);
      setChartError(null);
      setShowTvLinkRow(false);
      setTvLinkDraft('');
      setTargetSlotForInput(null);
      window.setTimeout(() => {
        resultInputRef.current?.focus();
      }, 25);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeSave(isEditing ? 'close' : 'addNext');
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter') return;
    if (showTvLinkRow && (e.target as HTMLElement)?.dataset.tvInput === 'true') {
      e.preventDefault();
      handleAttachTvLink();
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const displayTradeNumber = editingTrade ? editingTrade.n : nextTradeNumber;
  const showMistakeChips = !followedPlan || mistakesExpanded || selectedTags.length > 0;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        isEditing
          ? `Edit practice trade #${displayTradeNumber}`
          : `Add practice trade #${displayTradeNumber}`
      }
      data-testid="bt-quick-add-modal-backdrop"
      onClick={handleRequestClose}
      className="no-print fixed inset-0 z-[10020] bg-[#5C3D2E]/55 flex items-center justify-center p-0 md:p-4"
    >
      <div
        data-testid="bt-quick-add-modal"
        onClick={(e) => e.stopPropagation()}
        className="viewer-fade-enter w-full h-full md:h-auto md:max-h-[94vh] md:max-w-[760px] rounded-none md:rounded-[16px] bg-[#FFFDF7] border-0 md:border-2 border-[#8B5E3C] shadow-[0_18px_48px_rgba(92,61,46,0.22)] flex flex-col overflow-hidden"
      >
        {/* FIXED HEADER (56px) — never changes height or shifts */}
        <header
          data-testid="bt-modal-header"
          className="h-[56px] min-h-[56px] max-h-[56px] shrink-0 px-4 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex flex-col justify-center">
            <h2 className="font-heading text-[18px] sm:text-[19px] font-bold uppercase text-[#5C3D2E] leading-tight m-0 truncate">
              {isEditing
                ? `EDIT PRACTICE TRADE - #${displayTradeNumber}`
                : `ADD PRACTICE TRADE - #${displayTradeNumber}`}
            </h2>
            <div className="text-[13.5px] font-bold text-[#8B5E3C] leading-tight truncate">
              {dateIso} · {symbol} · Attempt {attemptNumber}
            </div>
          </div>

          <button
            type="button"
            data-testid="bt-modal-close-btn"
            onClick={handleRequestClose}
            aria-label="Close modal"
            title="Close (Esc)"
            className="w-[40px] h-[40px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* FORM WRAPPER (BODY + FIXED 64px FOOTER) */}
        <form
          onSubmit={handleFormSubmit}
          onKeyDown={handleFormKeyDown}
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          {/* BODY: 16px gaps, fits 1920x1080 at 80% zoom without scrolling */}
          <div
            data-testid="bt-modal-body"
            className="flex-1 min-h-0 panel-scroll p-4 flex flex-col gap-4"
          >
            {/* Unsaved changes confirm banner (shown if closing with typed data) */}
            {confirmDiscardOpen && (
              <div
                data-testid="bt-modal-discard-confirm"
                className="p-3 rounded-xl bg-[#F7E2A0] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0"
              >
                <span className="text-[15.5px] font-extrabold text-[#5C3D2E]">
                  Discard this unsaved trade?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="bt-modal-keep-editing-btn"
                    onClick={() => setConfirmDiscardOpen(false)}
                    className="h-[40px] px-3.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    data-testid="bt-modal-confirm-discard-btn"
                    onClick={handleConfirmDiscard}
                    className="h-[40px] px-3.5 rounded-xl bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#9B2C20] cursor-pointer"
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}

            {/* a) ONE ROW: DIRECTION (Long / Short) + SESSION (London | NY | Asia), each >= 48px high */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 shrink-0">
              <div className="sm:col-span-5 space-y-1.5">
                <span className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                  Direction
                </span>
                <div
                  role="group"
                  aria-label="Trade direction"
                  className="grid grid-cols-2 gap-2"
                >
                  <button
                    type="button"
                    data-testid="bt-dir-long"
                    aria-pressed={direction === 'long'}
                    onClick={() => setDirection('long')}
                    className={`h-[48px] rounded-xl border-2 border-[#8B5E3C] font-heading text-[17px] font-bold uppercase cursor-pointer transition-colors ${
                      direction === 'long'
                        ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                        : 'bg-[#FFFBF2] text-[#8B5E3C]'
                    }`}
                  >
                    Long
                  </button>
                  <button
                    type="button"
                    data-testid="bt-dir-short"
                    aria-pressed={direction === 'short'}
                    onClick={() => setDirection('short')}
                    className={`h-[48px] rounded-xl border-2 border-[#8B5E3C] font-heading text-[17px] font-bold uppercase cursor-pointer transition-colors ${
                      direction === 'short'
                        ? 'bg-[#F5B8B0] text-[#9B2C20]'
                        : 'bg-[#FFFBF2] text-[#8B5E3C]'
                    }`}
                  >
                    Short
                  </button>
                </div>
              </div>

              <div className="sm:col-span-7 space-y-1.5">
                <span className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                  Session
                </span>
                <div
                  role="group"
                  aria-label="Trading session"
                  className="grid grid-cols-3 gap-2"
                >
                  {BACKTEST_SESSIONS.map((sess) => {
                    const active = session === sess;
                    return (
                      <button
                        key={sess}
                        type="button"
                        data-testid={`bt-session-${sess}`}
                        aria-pressed={active}
                        onClick={() => setSession(sess)}
                        className={`h-[48px] rounded-xl border-2 border-[#8B5E3C] font-heading text-[16.5px] font-bold cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#E2DCEB] text-[#5C3D2E]'
                            : 'bg-[#FFFBF2] text-[#8B5E3C]'
                        }`}
                      >
                        {sess}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* b) RESULT: Large R input (autofocus) + R/$ switch + calculated $ below */}
            <div className="space-y-1.5 shrink-0">
              <label
                htmlFor="bt-modal-result-input"
                className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]"
              >
                Result
              </label>
              <div className="p-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1">
                <div className="flex items-center gap-2">
                  <input
                    id="bt-modal-result-input"
                    ref={resultInputRef}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    data-testid="bt-result-input"
                    value={resultInput}
                    onChange={(e) => {
                      setResultInput(e.target.value);
                      if (resultError) setResultError(null);
                    }}
                    placeholder={
                      resultMode === 'R' ? 'e.g. -1 or 2.5' : 'e.g. -250 or 500'
                    }
                    className={`flex-1 min-w-0 h-[52px] px-3.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] font-heading text-[26px] font-bold tabular-nums outline-none ${
                      parsedResult.valid
                        ? parsedResult.rVal > 0
                          ? 'text-[#2F6B3A]'
                          : parsedResult.rVal < 0
                            ? 'text-[#9B2C20]'
                            : 'text-[#5C3D2E]'
                        : 'text-[#5C3D2E]'
                    }`}
                  />

                  <div
                    role="group"
                    aria-label="Result unit"
                    className="h-[52px] p-1 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] inline-flex items-center gap-1 shrink-0"
                  >
                    <button
                      type="button"
                      data-testid="bt-unit-r"
                      aria-pressed={resultMode === 'R'}
                      onClick={() => setResultMode('R')}
                      className={`h-[40px] w-[46px] rounded-lg font-heading text-[17px] font-bold cursor-pointer ${
                        resultMode === 'R'
                          ? 'bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E]'
                          : 'text-[#8B5E3C]'
                      }`}
                    >
                      R
                    </button>
                    <button
                      type="button"
                      data-testid="bt-unit-usd"
                      aria-pressed={resultMode === '$'}
                      onClick={() => setResultMode('$')}
                      className={`h-[40px] w-[46px] rounded-lg font-heading text-[17px] font-bold cursor-pointer ${
                        resultMode === '$'
                          ? 'bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E]'
                          : 'text-[#8B5E3C]'
                      }`}
                    >
                      $
                    </button>
                  </div>
                </div>

                <div
                  data-testid="bt-calculated-preview"
                  className="text-[15px] font-bold text-[#8B5E3C] tabular-nums px-0.5"
                >
                  {parsedResult.valid
                    ? resultMode === 'R'
                      ? `= ${formatBacktestSignedWholeDollar(parsedResult.usdVal)} at ${effectiveRiskPct}%`
                      : `= ${formatBacktestSignedR(parsedResult.rVal)} at ${effectiveRiskPct}%`
                    : `1R = $${Math.round(effectiveRiskUsd).toLocaleString('en-US')} at ${effectiveRiskPct}%`}
                </div>
              </div>

              {resultError && (
                <div
                  data-testid="bt-form-error"
                  className="px-3 py-1.5 rounded-xl bg-[#F5B8B0] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#9B2C20] flex items-center gap-1.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{resultError}</span>
                </div>
              )}
            </div>

            {/* c) FOLLOWED MY PLAN? Two large 48px buttons */}
            <div className="space-y-1.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                  Followed my plan?
                </span>
                {!showMistakeChips && (
                  <button
                    type="button"
                    data-testid="bt-modal-expand-mistakes"
                    onClick={() => setMistakesExpanded(true)}
                    className="text-[14.5px] font-extrabold text-[#8B5E3C] underline underline-offset-2 cursor-pointer"
                  >
                    + Add mistake
                  </button>
                )}
              </div>

              <div
                role="group"
                aria-label="Followed my plan"
                className="grid grid-cols-2 gap-2"
              >
                <button
                  type="button"
                  data-testid="bt-plan-yes"
                  aria-pressed={followedPlan}
                  onClick={() => handleSelectFollowedPlan(true)}
                  className={`h-[48px] rounded-xl border-2 border-[#8B5E3C] font-heading text-[17px] font-bold uppercase cursor-pointer transition-colors ${
                    followedPlan
                      ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                      : 'bg-[#FFFBF2] text-[#8B5E3C]'
                  }`}
                >
                  Yes
                </button>
                <button
                  type="button"
                  data-testid="bt-plan-no"
                  aria-pressed={!followedPlan}
                  onClick={() => handleSelectFollowedPlan(false)}
                  className={`h-[48px] rounded-xl border-2 border-[#8B5E3C] font-heading text-[17px] font-bold uppercase cursor-pointer transition-colors ${
                    !followedPlan
                      ? 'bg-[#F5B8B0] text-[#9B2C20]'
                      : 'bg-[#FFFBF2] text-[#8B5E3C]'
                  }`}
                >
                  No
                </button>
              </div>
            </div>

            {/* d) MISTAKES (optional — collapsed to "+ Add mistake" when Followed=Yes, open automatically when Followed=No) */}
            {showMistakeChips && (
              <div
                data-testid="bt-modal-mistakes-section"
                className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-2 shrink-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                    Mistakes (optional)
                  </span>
                  {followedPlan && selectedTags.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setMistakesExpanded(false)}
                      className="text-[13.5px] font-extrabold text-[#8B5E3C] cursor-pointer"
                    >
                      Hide
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] font-extrabold uppercase text-[#9B2C20] mr-0.5">
                    Major:
                  </span>
                  {MANUAL_MAJOR_MISTAKE_TAGS.map((tag) => {
                    const active = selectedTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`bt-tag-${tag}`}
                        aria-pressed={active}
                        onClick={() => handleToggleTag(tag)}
                        className={`min-h-[36px] px-3 py-1 rounded-full border text-[14.5px] font-extrabold cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[#9B2C20]'
                            : 'bg-[#FFFDF7] border-[#8B5E3C]/65 text-[#5C3D2E]'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] font-extrabold uppercase text-[#8B5E3C] mr-0.5">
                    Minor:
                  </span>
                  {MINOR_MISTAKE_TAGS.map((tag) => {
                    const active = selectedTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`bt-tag-${tag}`}
                        aria-pressed={active}
                        onClick={() => handleToggleTag(tag)}
                        className={`min-h-[36px] px-3 py-1 rounded-full border text-[14.5px] font-extrabold cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#F7E2A0] border-2 border-[#8B5E3C] text-[#5C3D2E]'
                            : 'bg-[#FFFDF7] border-[#8B5E3C]/65 text-[#5C3D2E]'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* e) NOTE: One-line text field */}
            <div className="space-y-1.5 shrink-0">
              <label
                htmlFor="bt-modal-note-input"
                className="block text-[14px] font-extrabold uppercase text-[#8B5E3C]"
              >
                Note
              </label>
              <input
                id="bt-modal-note-input"
                type="text"
                data-testid="bt-note-input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="One-line note"
                className="w-full h-[46px] px-3.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/65 outline-none"
              />
            </div>

            {/* f) CHARTS: Dashed lavender drop zone (~110px) or 3 slots (Entry / Result / Extra) */}
            <div className="space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-extrabold uppercase text-[#8B5E3C]">
                  Charts ({charts.length}/3)
                </span>
                <button
                  type="button"
                  data-testid="bt-toggle-tv-link-btn"
                  onClick={() => {
                    setShowTvLinkRow((prev) => !prev);
                    window.setTimeout(() => tvInputRef.current?.focus(), 20);
                  }}
                  className="text-[14px] font-extrabold text-[#5C3D2E] underline underline-offset-2 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>or paste a TradingView link</span>
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                data-testid="bt-chart-file-input"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleAttachImageFile(file, targetSlotForInput);
                  }
                  e.target.value = '';
                }}
                className="sr-only"
              />

              {charts.length === 0 ? (
                <div
                  data-testid="bt-chart-dropzone"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const file = e.dataTransfer?.files?.[0];
                    if (file) void handleAttachImageFile(file);
                  }}
                  onClick={() => {
                    setTargetSlotForInput(null);
                    fileInputRef.current?.click();
                  }}
                  className={`min-h-[110px] px-4 py-3 rounded-xl border-2 border-dashed border-[#8B5E3C] flex flex-col items-center justify-center text-center gap-1 cursor-pointer transition-colors ${
                    isDragOver ? 'bg-[#E2DCEB]' : 'bg-[#E2DCEB]/45'
                  }`}
                >
                  {isUploadingChart ? (
                    <div className="w-full max-w-[280px] space-y-1.5">
                      <div className="flex items-center justify-between text-[14.5px] font-extrabold text-[#5C3D2E]">
                        <span className="inline-flex items-center gap-1.5">
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Compressing &amp; uploading...</span>
                        </span>
                        <span className="tabular-nums">{uploadProgress}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] overflow-hidden">
                        <div
                          style={{ width: `${uploadProgress || 15}%` }}
                          className="h-full bg-[#5C3D2E]"
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-[16px] font-extrabold text-[#5C3D2E]">
                        <Upload className="w-4 h-4 text-[#5C3D2E] shrink-0" />
                        <span>
                          Ctrl+V to paste, drop an image, or click to upload
                        </span>
                      </div>
                      <span className="text-[14px] font-bold text-[#5C3D2E]">
                        In MT5: Win+Shift+S then Ctrl+V here
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div
                    data-testid="bt-modal-chart-slots"
                    className="grid grid-cols-3 gap-2.5"
                  >
                    {SLOT_ORDER.map((slot) => {
                      const attached = charts.find((c) => c.slot === slot);
                      const slotLabel = SLOT_LABELS[slot];

                      if (attached) {
                        return (
                          <div
                            key={slot}
                            data-testid={`bt-draft-chart-${slot}`}
                            onClick={() => {
                              setTargetSlotForInput(slot);
                              fileInputRef.current?.click();
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setIsDragOver(true);
                            }}
                            onDragLeave={() => setIsDragOver(false)}
                            onDrop={(e) => {
                              e.preventDefault();
                              setIsDragOver(false);
                              const file = e.dataTransfer?.files?.[0];
                              if (file) void handleAttachImageFile(file, slot);
                            }}
                            title={`Click or drop to replace ${slotLabel} chart`}
                            className="relative aspect-video rounded-xl border-2 border-[#8B5E3C] bg-[#F3E7D6] overflow-hidden cursor-pointer"
                          >
                            <ChartImageSurface
                              chart={attached}
                              variant="thumb"
                              alt={`${slotLabel} chart`}
                              surfaceBgClass="bg-[#F3E7D6]"
                              imgClassName="w-full h-full object-contain bg-[#F3E7D6]"
                            />
                            <span className="pointer-events-none absolute top-1 left-1 px-1.5 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] text-[12px] font-extrabold uppercase text-[#5C3D2E]">
                              {slotLabel}
                            </span>
                            <button
                              type="button"
                              data-testid={`bt-remove-chart-${slot}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveChart(slot);
                              }}
                              aria-label={`Remove ${slotLabel} chart`}
                              title={`Remove ${slotLabel} chart`}
                              className="absolute top-1 right-1 w-7 h-7 rounded-full bg-[#F8D0CC] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      }

                      return (
                        <button
                          key={slot}
                          type="button"
                          data-testid={`bt-empty-slot-${slot}`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setIsDragOver(true);
                          }}
                          onDragLeave={() => setIsDragOver(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setIsDragOver(false);
                            const file = e.dataTransfer?.files?.[0];
                            if (file) void handleAttachImageFile(file, slot);
                          }}
                          onClick={() => {
                            setTargetSlotForInput(slot);
                            fileInputRef.current?.click();
                          }}
                          className="aspect-video rounded-xl border-2 border-dashed border-[#8B5E3C] bg-[#E2DCEB]/45 flex flex-col items-center justify-center text-center gap-1 p-2 cursor-pointer"
                        >
                          <Plus className="w-5 h-5 text-[#5C3D2E]" />
                          <span className="text-[14px] font-extrabold text-[#5C3D2E]">
                            {isUploadingChart && targetSlotForInput === slot
                              ? `${uploadProgress}%`
                              : slotLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[13.5px] font-bold text-[#8B5E3C]">
                    Ctrl+V pastes into the next free slot. Click any chart to
                    replace it.
                  </div>
                </div>
              )}

              {showTvLinkRow && (
                <div className="flex items-center gap-2">
                  <input
                    ref={tvInputRef}
                    type="url"
                    data-tv-input="true"
                    data-testid="bt-tv-link-input"
                    value={tvLinkDraft}
                    onChange={(e) => setTvLinkDraft(e.target.value)}
                    placeholder="https://www.tradingview.com/x/..."
                    className="flex-1 min-w-0 h-[42px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] outline-none"
                  />
                  <button
                    type="button"
                    data-testid="bt-tv-link-add-btn"
                    onClick={handleAttachTvLink}
                    className="h-[42px] px-4 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] cursor-pointer shrink-0"
                  >
                    Attach
                  </button>
                </div>
              )}

              {chartError && (
                <div
                  data-testid="bt-chart-error"
                  className="p-2.5 rounded-xl bg-[#F5B8B0] border border-[#8B5E3C] text-[14.5px] font-extrabold text-[#9B2C20] flex items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{chartError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setChartError(null)}
                    className="px-2.5 py-1 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* FIXED FOOTER (64px): Cancel | Save | SAVE & ADD NEXT (or Delete | Cancel | SAVE CHANGES in Edit mode) */}
          <footer
            data-testid="bt-modal-footer"
            className="h-[64px] min-h-[64px] max-h-[64px] shrink-0 px-4 bg-[#FFFBF2] border-t-2 border-[#8B5E3C] flex items-center justify-between gap-2"
          >
            {/* Left fixed slot: Delete button (Edit mode) or "Saved #N" confirmation (Add mode) */}
            <div className="flex items-center gap-2 min-w-[110px]">
              {isEditing && editingTrade && onDeleteTrade ? (
                <button
                  type="button"
                  data-testid="bt-modal-delete-btn"
                  onClick={() => setConfirmDeleteOpen(true)}
                  aria-label={`Delete trade #${editingTrade.n}`}
                  title="Delete trade"
                  className="h-[48px] w-[48px] rounded-xl bg-[#F8D0CC] border-2 border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              ) : savedNotice ? (
                <span
                  data-testid="bt-modal-saved-feedback"
                  className="px-3 py-1 rounded-full bg-[#BFE3C0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#2F6B3A] inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Check className="w-4 h-4 stroke-[2.6]" />
                  <span>{savedNotice}</span>
                </span>
              ) : null}
            </div>

            {/* Right buttons */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="bt-modal-cancel-btn"
                onClick={handleRequestClose}
                className="h-[48px] px-4 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
              >
                Cancel
              </button>

              {isEditing ? (
                <button
                  type="submit"
                  data-testid="bt-modal-save-btn"
                  disabled={isUploadingChart}
                  className="h-[48px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[17px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span>SAVE CHANGES</span>
                  <span className="hidden sm:inline px-1.5 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] font-sans text-[12px] font-extrabold text-[#5C3D2E]">
                    Enter
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="bt-modal-save-btn"
                    disabled={isUploadingChart}
                    onClick={() => executeSave('close')}
                    className="h-[48px] px-4 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] font-heading text-[16.5px] font-bold uppercase text-[#5C3D2E] cursor-pointer disabled:opacity-50"
                  >
                    Save
                  </button>
                  <button
                    type="submit"
                    data-testid="bt-modal-save-next-btn"
                    disabled={isUploadingChart}
                    className="h-[48px] px-4 sm:px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16.5px] font-bold uppercase text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span>SAVE &amp; ADD NEXT</span>
                    <span className="hidden sm:inline px-1.5 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] font-sans text-[12px] font-extrabold text-[#5C3D2E]">
                      Enter
                    </span>
                  </button>
                </>
              )}
            </div>
          </footer>
        </form>

        {/* Delete confirmation dialog from inside Edit modal */}
        {isEditing && editingTrade && onDeleteTrade && (
          <BacktestConfirmDialog
            isOpen={confirmDeleteOpen}
            title="Delete practice trade?"
            message={`Remove Trade #${editingTrade.n} (${formatBacktestResultPair(
              editingTrade.usdResult,
              calculateBacktestTradeR(editingTrade)
            )}) from this attempt? Any uploaded charts for this trade will also be removed.`}
            confirmLabel="Delete trade"
            onCancel={() => setConfirmDeleteOpen(false)}
            onConfirm={() => {
              onDeleteTrade(editingTrade);
              setConfirmDeleteOpen(false);
              onClose();
            }}
          />
        )}
      </div>
    </div>,
    document.body
  );
};

export default BacktestQuickAddModal;
