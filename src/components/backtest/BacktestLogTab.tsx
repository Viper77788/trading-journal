import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Plus,
  Edit3,
  Trash2,
  Upload,
  Link2,
  X,
  Check,
  RefreshCw,
  AlertCircle,
  ArrowUpDown,
  MessageSquareCheck,
} from 'lucide-react';
import {
  BacktestAttempt,
  BacktestDirection,
  BacktestRecord,
  BacktestTrade,
  COMMON_BACKTEST_PAIRS,
  normalizeBacktestSymbol,
} from '../../types/backtest';
import {
  AccountSettings,
  BacktestSettings,
  DEFAULT_BACKTEST_SETTINGS,
} from '../../types/settings';
import {
  MistakeTag,
  TradeChartAttachment,
  TradeChartSlot,
  TradingSession,
} from '../../types/trade';
import {
  MANUAL_MAJOR_MISTAKE_TAGS,
  MINOR_MISTAKE_TAGS,
  isMinorMistake,
} from '../../utils/calculations';
import {
  calculateAttemptTotals,
  calculateBacktestTradeR,
  formatBacktestResultPair,
  formatBacktestSignedR,
  formatBacktestSignedWholeDollar,
  round2,
} from '../../utils/backtestCalculations';
import { shiftDateISO, formatReadableDate } from '../../utils/formatters';
import {
  parseTradingViewSnapshotLink,
  TV_INVALID_LINK_ERROR,
} from '../../utils/tradingView';
import {
  uploadChartBlobToStorage,
  removeChartFilesFromStorage,
  prefetchBacktestSignedUrls,
} from '../../utils/chartStorage';
import { ChartThumb, ChartImageSurface } from '../ChartThumbnail';
import { SyncStatus } from '../../hooks/useTrades';
import { BacktestConfirmDialog } from './BacktestConfirmDialog';
import { createPortal } from 'react-dom';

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
  settings: AccountSettings;
  backtestSyncStatus: SyncStatus;
  onUpdateBacktestSettings: (patch: Partial<BacktestSettings>) => void;
  onCreateAttempt: (
    dateIso: string,
    symbol: string,
    opts?: { label?: string; learnedSince?: string }
  ) => BacktestAttempt;
  onAddTrade: (
    dateIso: string,
    symbol: string,
    attemptId: string | null,
    payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string }
  ) => { attemptId: string; trade: BacktestTrade };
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
  ) => void;
  onOpenViewer: (
    dateIso: string,
    symbol: string,
    attempt: BacktestAttempt,
    tradeId: string,
    slot: TradeChartSlot
  ) => void;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

export const BacktestLogTab: React.FC<BacktestLogTabProps> = ({
  userId,
  selectedDate,
  onSelectDate,
  selectedSymbol,
  onSelectSymbol,
  selectedAttemptId,
  onSelectAttemptId,
  record,
  settings,
  backtestSyncStatus,
  onUpdateBacktestSettings,
  onCreateAttempt,
  onAddTrade,
  onUpdateTrade,
  onDeleteTrade,
  onOpenViewer,
  onNotify,
}) => {
  const btSettings: BacktestSettings = useMemo(
    () => ({
      ...DEFAULT_BACKTEST_SETTINGS,
      ...(settings.backtestSettings || {}),
      setups:
        settings.backtestSettings?.setups &&
        settings.backtestSettings.setups.length > 0
          ? settings.backtestSettings.setups
          : DEFAULT_BACKTEST_SETTINGS.setups,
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

  // ---- Form State (Quick Entry ~10s per trade) ----
  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [draftTradeId, setDraftTradeId] = useState<string>(
    () => `bt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );
  const [direction, setDirection] = useState<BacktestDirection>('long');
  const [resultMode, setResultMode] = useState<'R' | '$'>('R');
  const [resultInput, setResultInput] = useState<string>('');
  const [setup, setSetup] = useState<string>(
    () => btSettings.lastSetup || btSettings.setups[0] || ''
  );
  const [addingNewSetup, setAddingNewSetup] = useState<boolean>(false);
  const [newSetupDraft, setNewSetupDraft] = useState<string>('');
  const [followedPlan, setFollowedPlan] = useState<boolean>(true);
  const [selectedTags, setSelectedTags] = useState<MistakeTag[]>([]);
  const [note, setNote] = useState<string>('');
  const [charts, setCharts] = useState<TradeChartAttachment[]>([]);

  // Collapsed "More details" state
  const [showMoreDetails, setShowMoreDetails] = useState<boolean>(false);
  const [riskPctInput, setRiskPctInput] = useState<string>(() =>
    String(btSettings.lastRiskPct ?? btSettings.defaultRiskPct ?? 1)
  );
  const [session, setSession] = useState<TradingSession>('NY');
  const [entryTime, setEntryTime] = useState<string>('');
  const [exitTime, setExitTime] = useState<string>('');
  const [plannedRInput, setPlannedRInput] = useState<string>('');
  const [maxRInput, setMaxRInput] = useState<string>('');
  const [reviewNote, setReviewNote] = useState<string>('');

  // Chart upload / TV link state
  const [isUploadingChart, setIsUploadingChart] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [chartError, setChartError] = useState<string | null>(null);
  const [showTvLinkRow, setShowTvLinkRow] = useState<boolean>(false);
  const [tvLinkDraft, setTvLinkDraft] = useState<string>('');
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // Pair selector custom input
  const [isCustomPair, setIsCustomPair] = useState<boolean>(false);
  const [customPairInput, setCustomPairInput] = useState<string>('');

  // Sort toggle + New trade slide-in tracking + New Attempt modal + Delete Confirm
  const [sortOrder, setSortOrder] = useState<'order' | 'newest'>('order');
  const [lastAddedTradeId, setLastAddedTradeId] = useState<string | null>(null);
  const [isNewAttemptOpen, setIsNewAttemptOpen] = useState<boolean>(false);
  const [newAttemptLabel, setNewAttemptLabel] = useState<string>('');
  const [newAttemptLearned, setNewAttemptLearned] = useState<string>('');
  const [pendingDeleteTrade, setPendingDeleteTrade] =
    useState<BacktestTrade | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const resultInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chartsRef = useRef<TradeChartAttachment[]>(charts);
  chartsRef.current = charts;

  // Autofocus result input on mount for immediate keyboard entry
  useEffect(() => {
    const t = window.setTimeout(() => {
      resultInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(t);
  }, []);

  // Risk & result live preview calculation
  const numericRiskPct = useMemo(() => {
    const parsed = parseFloat(riskPctInput);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    return btSettings.defaultRiskPct || 1;
  }, [riskPctInput, btSettings.defaultRiskPct]);

  const riskUsd = useMemo(
    () => round2((btSettings.accountSize * numericRiskPct) / 100),
    [btSettings.accountSize, numericRiskPct]
  );

  const parsedResult = useMemo(() => {
    const raw = parseFloat(resultInput);
    if (!Number.isFinite(raw)) {
      return { valid: false, rVal: 0, usdVal: 0 };
    }
    if (resultMode === 'R') {
      const rVal = round2(raw);
      const usdVal = round2(rVal * riskUsd);
      return { valid: true, rVal, usdVal };
    }
    const usdVal = round2(raw);
    const rVal = riskUsd > 0 ? round2(usdVal / riskUsd) : 0;
    return { valid: true, rVal, usdVal };
  }, [resultInput, resultMode, riskUsd]);

  const missedRPreview = useMemo(() => {
    const maxR = parseFloat(maxRInput);
    if (!Number.isFinite(maxR) || !parsedResult.valid) return null;
    const diff = round2(maxR - parsedResult.rVal);
    return diff > 0.05 ? diff : null;
  }, [maxRInput, parsedResult]);

  // Reset form for next trade (remembering pair, setup, and risk %)
  const resetFormForNextTrade = useCallback(
    (keepSetup?: string, keepRiskPct?: string) => {
      setEditingTradeId(null);
      setDraftTradeId(
        `bt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      );
      setResultInput('');
      if (keepSetup !== undefined) setSetup(keepSetup);
      if (keepRiskPct !== undefined) setRiskPctInput(keepRiskPct);
      setFollowedPlan(true);
      setSelectedTags([]);
      setNote('');
      setCharts([]);
      setEntryTime('');
      setExitTime('');
      setPlannedRInput('');
      setMaxRInput('');
      setReviewNote('');
      setChartError(null);
      setFormError(null);
      setTvLinkDraft('');
      setShowTvLinkRow(false);
      window.setTimeout(() => {
        resultInputRef.current?.focus();
      }, 30);
    },
    []
  );

  // Load a trade into Quick Entry for editing
  const handleStartEditTrade = (trade: BacktestTrade) => {
    setEditingTradeId(trade.id);
    setDraftTradeId(trade.id);
    setDirection(trade.direction);
    setResultMode('R');
    setResultInput(String(calculateBacktestTradeR(trade)));
    setSetup(trade.setup || btSettings.setups[0] || '');
    setFollowedPlan(Boolean(trade.followedPlan));
    setSelectedTags(
      (trade.tags || []).filter((m) => Boolean(m) && m !== 'None')
    );
    setNote(trade.note || '');
    setCharts(trade.charts || []);
    setRiskPctInput(String(trade.riskPct || btSettings.defaultRiskPct || 1));
    setSession(trade.session || 'NY');
    setEntryTime(trade.entryTime || '');
    setExitTime(trade.exitTime || '');
    setPlannedRInput(
      trade.plannedR !== undefined ? String(trade.plannedR) : ''
    );
    setMaxRInput(trade.maxR !== undefined ? String(trade.maxR) : '');
    setReviewNote(trade.reviewNote || '');
    setChartError(null);
    setFormError(null);
    window.setTimeout(() => {
      resultInputRef.current?.focus();
      resultInputRef.current?.select();
    }, 30);
  };

  // Next available chart slot (Entry -> Result -> Extra)
  const getNextAvailableSlot = useCallback((): TradeChartSlot | null => {
    const used = new Set(chartsRef.current.map((c) => c.slot));
    for (const s of SLOT_ORDER) {
      if (!used.has(s)) return s;
    }
    return null;
  }, []);

  // Process image file (paste, drag-drop, or file upload) using existing WEBP pipeline + trade-charts bucket
  const handleAttachImageFile = useCallback(
    async (file: File | Blob) => {
      setChartError(null);
      const nextSlot = getNextAvailableSlot();
      if (!nextSlot) {
        setChartError('All 3 chart slots (Entry, Result, Extra) are full.');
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

        // Duplicate paste protection
        if (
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
          dateIso: `backtest-${selectedDate}`,
          tradeId: draftTradeId,
          slot: nextSlot,
          blob: compressed.blob,
        });

        const nextAttachment: TradeChartAttachment = {
          slot: nextSlot,
          type: 'upload',
          imagePath: uploaded.imagePath,
          width: compressed.width,
          height: compressed.height,
          sizeBytes: compressed.sizeBytes,
          contentHash: compressed.contentHash,
          addedAt: new Date().toISOString(),
        };

        setCharts((prev) => [...prev, nextAttachment]);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not upload screenshot. Try PNG, JPG, or WEBP under 10 MB.';
        setChartError(msg);
      } finally {
        setIsUploadingChart(false);
        setUploadProgress(0);
      }
    },
    [userId, selectedDate, draftTradeId, getNextAvailableSlot]
  );

  // Ctrl+V paste handler for MT5 screenshots (Win+Shift+S -> Ctrl+V)
  useEffect(() => {
    if (isNewAttemptOpen || pendingDeleteTrade) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const imgFile = item.getAsFile();
          if (imgFile) {
            e.preventDefault();
            void handleAttachImageFile(imgFile);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleAttachImageFile, isNewAttemptOpen, pendingDeleteTrade]);

  const handleAttachTvLink = () => {
    setChartError(null);
    const trimmed = tvLinkDraft.trim();
    if (!trimmed) return;
    const nextSlot = getNextAvailableSlot();
    if (!nextSlot) {
      setChartError('All 3 chart slots (Entry, Result, Extra) are full.');
      return;
    }
    const parsed = parseTradingViewSnapshotLink(trimmed);
    if (!parsed) {
      setChartError(TV_INVALID_LINK_ERROR);
      return;
    }
    const nextAttachment: TradeChartAttachment = {
      slot: nextSlot,
      type: 'tv',
      tvLink: parsed.canonicalLink,
      addedAt: new Date().toISOString(),
    };
    setCharts((prev) => [...prev, nextAttachment]);
    setTvLinkDraft('');
    setShowTvLinkRow(false);
  };

  const handleRemoveDraftChart = (slot: TradeChartSlot) => {
    const target = charts.find((c) => c.slot === slot);
    // Only delete from storage immediately if we are not editing an already-saved chart (or remove it safely)
    if (target?.type === 'upload' && target.imagePath && !editingTradeId) {
      void removeChartFilesFromStorage([target.imagePath]);
    }
    setCharts((prev) => prev.filter((c) => c.slot !== slot));
    setChartError(null);
  };

  const handleToggleTag = (tag: MistakeTag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleConfirmNewSetup = () => {
    const cleaned = newSetupDraft.trim();
    if (!cleaned) {
      setAddingNewSetup(false);
      return;
    }
    const existing = btSettings.setups.find(
      (s) => s.toLowerCase() === cleaned.toLowerCase()
    );
    const finalSetup = existing || cleaned;
    if (!existing) {
      onUpdateBacktestSettings({
        setups: [...btSettings.setups, cleaned],
        lastSetup: cleaned,
      });
    }
    setSetup(finalSetup);
    setNewSetupDraft('');
    setAddingNewSetup(false);
  };

  const handleSaveTrade = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isUploadingChart) return;

    if (!parsedResult.valid) {
      setFormError(
        resultMode === 'R'
          ? 'Enter a result in R (for example -1 or 2.5).'
          : 'Enter a result in $ (for example -250 or 500).'
      );
      resultInputRef.current?.focus();
      return;
    }

    setFormError(null);
    const plannedRNum = parseFloat(plannedRInput);
    const maxRNum = parseFloat(maxRInput);

    const payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & {
      id?: string;
    } = {
      id: draftTradeId,
      direction,
      setup: setup || btSettings.setups[0] || 'General',
      riskPct: numericRiskPct,
      riskUsd,
      rResult: parsedResult.rVal,
      usdResult: parsedResult.usdVal,
      followedPlan,
      tags: selectedTags,
      note: note.trim(),
      session,
      entryTime: entryTime.trim() || undefined,
      exitTime: exitTime.trim() || undefined,
      plannedR: Number.isFinite(plannedRNum) ? round2(plannedRNum) : undefined,
      maxR: Number.isFinite(maxRNum) ? round2(maxRNum) : undefined,
      charts,
      reviewNote: reviewNote.trim() || undefined,
    };

    // Remember last pair, setup, and risk %
    onUpdateBacktestSettings({
      lastPair: selectedSymbol,
      lastSetup: payload.setup,
      lastRiskPct: numericRiskPct,
    });

    if (editingTradeId && activeAttempt) {
      onUpdateTrade(
        selectedDate,
        selectedSymbol,
        activeAttempt.id,
        editingTradeId,
        payload
      );
      onNotify?.('Practice trade updated', 'success');
      resetFormForNextTrade(payload.setup, String(numericRiskPct));
      return;
    }

    const res = onAddTrade(
      selectedDate,
      selectedSymbol,
      activeAttempt?.id || null,
      payload
    );
    onSelectAttemptId(res.attemptId);
    setLastAddedTradeId(res.trade.id);
    window.setTimeout(() => setLastAddedTradeId(null), 500);
    resetFormForNextTrade(payload.setup, String(numericRiskPct));
  };

  // Allow Enter key inside form inputs (except buttons/textareas) to save immediately
  const handleQuickEntryKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter') return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'TEXTAREA' || tag === 'BUTTON') return;
    if (addingNewSetup) return;
    if (showTvLinkRow && (e.target as HTMLElement)?.dataset.tvInput === 'true') {
      e.preventDefault();
      handleAttachTvLink();
      return;
    }
    e.preventDefault();
    handleSaveTrade();
  };

  // New attempt modal submit
  const handleCreateNewAttemptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    resetFormForNextTrade();
    onNotify?.(`Started Attempt ${created.number}`, 'info');
  };

  // Pair dropdown options including current symbol
  const pairOptions = useMemo(() => {
    const set = new Set(COMMON_BACKTEST_PAIRS);
    set.add(normalizeBacktestSymbol(selectedSymbol));
    return Array.from(set);
  }, [selectedSymbol]);

  const trades = activeAttempt?.trades || [];
  const displayedTrades = useMemo(() => {
    if (sortOrder === 'newest') {
      return trades.slice().reverse();
    }
    return trades;
  }, [trades, sortOrder]);

  const totals = useMemo(
    () => calculateAttemptTotals(activeAttempt),
    [activeAttempt]
  );

  const isAboveSoftLimit = trades.length > (settings.maxTradesPerDay || 3);
  const isDayKnown = Boolean(
    activeAttempt && (activeAttempt.dayKnown || activeAttempt.number >= 2)
  );

  return (
    <div className="flex flex-col gap-2.5 h-full min-h-0">
      {/* ROW 1 (FIXED 56px on desktop): Market date picker, Pair, Attempt selector + New attempt, Day already known chip */}
      <div
        data-testid="backtest-log-toolbar"
        className="backtest-fixed-row min-h-[56px] lg:h-[56px] shrink-0 px-3 py-1.5 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-wrap lg:flex-nowrap items-center justify-between gap-2"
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

          {/* Attempt Selector (fixed max-width, single-line clamp with full label in tooltip) */}
          <div className="flex items-center gap-1.5 min-w-0">
            <select
              aria-label="Select attempt"
              data-testid="backtest-attempt-select"
              title={
                activeAttempt
                  ? `Attempt ${activeAttempt.number}: ${activeAttempt.label}`
                  : 'Attempt 1 (new)'
              }
              value={activeAttempt?.id || ''}
              onChange={(e) => {
                onSelectAttemptId(e.target.value || null);
                setEditingTradeId(null);
              }}
              className="touch-input h-[38px] w-[190px] sm:w-[230px] max-w-[230px] px-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] truncate outline-none cursor-pointer"
            >
              {attempts.length === 0 ? (
                <option value="">Attempt 1 (not started)</option>
              ) : (
                attempts.map((att) => (
                  <option
                    key={att.id}
                    value={att.id}
                    title={`Attempt ${att.number}: ${att.label}`}
                  >
                    {`#${att.number} — ${att.label}`}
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
              className="touch-btn h-[38px] px-3 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>New attempt</span>
            </button>
          </div>
        </div>

        {/* Right side of Row 1: Day already known chip + Fixed-place Saved indicator */}
        <div className="flex items-center gap-2 shrink-0">
          {isDayKnown && activeAttempt && (
            <span
              data-testid="backtest-day-known-chip"
              title="You have already replayed this market date before, so the outcome is known."
              className="px-2.5 py-1 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] whitespace-nowrap"
            >
              Attempt {activeAttempt.number} - day already known
            </span>
          )}

          <span
            data-testid="backtest-save-status"
            className={`inline-flex items-center justify-center gap-1 w-[86px] h-[30px] rounded-full border border-[#8B5E3C] text-[13.5px] font-extrabold shrink-0 ${
              backtestSyncStatus === 'saved'
                ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                : backtestSyncStatus === 'saving'
                  ? 'bg-[#F7E2A0] text-[#5C3D2E]'
                  : 'bg-[#F5B8B0] text-[#9B2C20]'
            }`}
          >
            {backtestSyncStatus === 'saved' ? (
              <>
                <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                <span>Saved</span>
              </>
            ) : backtestSyncStatus === 'saving' ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Saving</span>
              </>
            ) : (
              <span>Offline</span>
            )}
          </span>
        </div>
      </div>

      {/* MAIN TWO-COLUMN LOG SPLIT (Left ~38% Quick Entry, Right ~62% Trades Panel) */}
      <div className="backtest-log-split flex-1 min-h-0">
        {/* LEFT COLUMN: QUICK ENTRY CARD */}
        <section
          data-testid="backtest-quick-entry-card"
          className="paper-sheet flex flex-col min-h-0 overflow-hidden"
        >
          {/* Fixed 44px Lavender Header */}
          <div className="h-[44px] shrink-0 px-3.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
            <h2 className="font-heading text-[17px] font-bold uppercase text-[#5C3D2E] m-0 whitespace-nowrap">
              {editingTradeId ? 'EDIT PRACTICE TRADE' : 'QUICK ENTRY'}
            </h2>
            <span className="text-[14px] font-extrabold text-[#5C3D2E] tabular-nums whitespace-nowrap">
              1R = ${Math.round(riskUsd).toLocaleString('en-US')} (
              {numericRiskPct}%)
            </span>
          </div>

          <form
            onSubmit={handleSaveTrade}
            onKeyDown={handleQuickEntryKeyDown}
            className="flex-1 min-h-0 panel-scroll p-3 flex flex-col gap-2.5"
          >
            {/* a) Direction Toggle (Long / Short, 48px high) */}
            <div
              role="group"
              aria-label="Trade direction"
              className="grid grid-cols-2 gap-2 shrink-0"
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
                LONG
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
                SHORT
              </button>
            </div>

            {/* b) Result Field: Big R input with R/$ switch + calculated $ below */}
            <div className="p-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] space-y-1 shrink-0">
              <div className="flex items-center gap-2">
                <input
                  ref={resultInputRef}
                  type="number"
                  step="any"
                  inputMode="decimal"
                  aria-label={
                    resultMode === 'R' ? 'Result in R' : 'Result in dollars'
                  }
                  data-testid="bt-result-input"
                  value={resultInput}
                  onChange={(e) => {
                    setResultInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={resultMode === 'R' ? 'e.g. -1 or 2.5' : 'e.g. -250 or 500'}
                  className={`flex-1 min-w-0 h-[48px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] font-heading text-[24px] font-bold tabular-nums outline-none ${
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
                  className="h-[48px] p-1 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] inline-flex items-center gap-1 shrink-0"
                >
                  <button
                    type="button"
                    data-testid="bt-unit-r"
                    aria-pressed={resultMode === 'R'}
                    onClick={() => setResultMode('R')}
                    className={`h-[36px] w-[42px] rounded-lg font-heading text-[16px] font-bold cursor-pointer ${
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
                    className={`h-[36px] w-[42px] rounded-lg font-heading text-[16px] font-bold cursor-pointer ${
                      resultMode === '$'
                        ? 'bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E]'
                        : 'text-[#8B5E3C]'
                    }`}
                  >
                    $
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[14.5px] font-bold text-[#8B5E3C] tabular-nums px-0.5">
                <span data-testid="bt-calculated-preview">
                  {parsedResult.valid
                    ? resultMode === 'R'
                      ? `Calculated: ${formatBacktestSignedWholeDollar(parsedResult.usdVal)}`
                      : `Calculated: ${formatBacktestSignedR(parsedResult.rVal)}`
                    : `Type ${resultMode === 'R' ? 'R multiple' : 'dollar P&L'} (Enter saves)`}
                </span>
                {missedRPreview !== null && (
                  <span className="text-[#9B2C20] font-extrabold">
                    Missed +{missedRPreview.toFixed(2)}R
                  </span>
                )}
              </div>
            </div>

            {/* c) One Row: Setup dropdown | Followed my plan? Yes / No */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end shrink-0">
              <div className="sm:col-span-7 space-y-1">
                <label
                  htmlFor="bt-setup-select"
                  className="block text-[14px] font-extrabold text-[#5C3D2E]"
                >
                  Setup
                </label>
                {!addingNewSetup ? (
                  <select
                    id="bt-setup-select"
                    data-testid="bt-setup-select"
                    value={setup}
                    onChange={(e) => {
                      if (e.target.value === '__ADD_NEW__') {
                        setAddingNewSetup(true);
                        setNewSetupDraft('');
                      } else {
                        setSetup(e.target.value);
                      }
                    }}
                    className="touch-input w-full h-[42px] px-2.5 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] outline-none cursor-pointer"
                  >
                    {btSettings.setups.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                    {setup && !btSettings.setups.includes(setup) && (
                      <option value={setup}>{setup}</option>
                    )}
                    <option value="__ADD_NEW__">+ Add new setup...</option>
                  </select>
                ) : (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      autoFocus
                      data-testid="bt-new-setup-inline"
                      value={newSetupDraft}
                      onChange={(e) => setNewSetupDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleConfirmNewSetup();
                        } else if (e.key === 'Escape') {
                          setAddingNewSetup(false);
                        }
                      }}
                      placeholder="Setup name"
                      className="flex-1 min-w-0 h-[42px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmNewSetup}
                      className="h-[42px] px-2.5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>

              <div className="sm:col-span-5 space-y-1">
                <span className="block text-[14px] font-extrabold text-[#5C3D2E]">
                  Followed plan?
                </span>
                <div
                  role="group"
                  aria-label="Followed plan"
                  className="grid grid-cols-2 gap-1 h-[42px]"
                >
                  <button
                    type="button"
                    data-testid="bt-plan-yes"
                    aria-pressed={followedPlan}
                    onClick={() => setFollowedPlan(true)}
                    className={`rounded-xl border-2 border-[#8B5E3C] text-[15px] font-extrabold cursor-pointer ${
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
                    onClick={() => setFollowedPlan(false)}
                    className={`rounded-xl border-2 border-[#8B5E3C] text-[15px] font-extrabold cursor-pointer ${
                      !followedPlan
                        ? 'bg-[#F5B8B0] text-[#9B2C20]'
                        : 'bg-[#FFFBF2] text-[#8B5E3C]'
                    }`}
                  >
                    No
                  </button>
                </div>
              </div>
            </div>

            {/* d) Mistake Tags in 2 compact groups (Major red / Minor yellow) */}
            <div className="space-y-1.5 shrink-0">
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
                      className={`px-2.5 py-1 rounded-full border text-[14px] font-extrabold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#F5B8B0] border-2 border-[#8B5E3C] text-[#9B2C20]'
                          : 'bg-[#FFFBF2] border-[#8B5E3C]/65 text-[#5C3D2E]'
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
                      className={`px-2.5 py-1 rounded-full border text-[14px] font-extrabold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#F7E2A0] border-2 border-[#8B5E3C] text-[#5C3D2E]'
                          : 'bg-[#FFFBF2] border-[#8B5E3C]/65 text-[#5C3D2E]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* e) One-line Note */}
            <div className="shrink-0">
              <input
                type="text"
                aria-label="Trade note"
                data-testid="bt-note-input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="One-line note (e.g. swept Asian low, clean 5m BOS)"
                className="touch-input w-full h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15.5px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/65 outline-none"
              />
            </div>

            {/* f) MT5 Chart Drop Zone (3 charts: Entry, Result, Extra) */}
            <div className="space-y-1.5 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                data-testid="bt-chart-file-input"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAttachImageFile(f);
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
                    const f = e.dataTransfer?.files?.[0];
                    if (f) void handleAttachImageFile(f);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`min-h-[108px] px-3 py-2.5 rounded-xl border-2 border-dashed border-[#8B5E3C] flex flex-col items-center justify-center text-center gap-1 cursor-pointer transition-colors ${
                    isDragOver ? 'bg-[#E2DCEB]' : 'bg-[#E2DCEB]/45'
                  }`}
                >
                  {isUploadingChart ? (
                    <div className="w-full max-w-[260px] space-y-1.5">
                      <div className="flex items-center justify-between text-[14px] font-extrabold text-[#5C3D2E]">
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
                      <div className="flex items-center gap-1.5 text-[15px] font-extrabold text-[#5C3D2E]">
                        <Upload className="w-4 h-4 text-[#5C3D2E] shrink-0" />
                        <span>
                          Ctrl+V to paste, drop an image, or click to upload
                        </span>
                      </div>
                      <span className="text-[13.5px] font-bold text-[#5C3D2E]">
                        In MT5: Win+Shift+S then Ctrl+V here, or File &gt; Save
                        as Picture.
                      </span>
                      <button
                        type="button"
                        data-testid="bt-toggle-tv-link-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowTvLinkRow((prev) => !prev);
                        }}
                        className="mt-0.5 px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Or paste TradingView link</span>
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-3 gap-2">
                    {charts.map((c) => {
                      const slotLabel =
                        c.slot === 'entry'
                          ? 'Entry'
                          : c.slot === 'result'
                            ? 'Result'
                            : 'Extra';
                      return (
                        <div
                          key={c.slot}
                          data-testid={`bt-draft-chart-${c.slot}`}
                          className="relative aspect-video rounded-xl border-2 border-[#8B5E3C] bg-[#F3E7D6] overflow-hidden"
                        >
                          <ChartImageSurface
                            chart={c}
                            variant="thumb"
                            alt={`${slotLabel} chart`}
                            surfaceBgClass="bg-[#F3E7D6]"
                            imgClassName="w-full h-full object-contain bg-[#F3E7D6]"
                          />
                          <span className="pointer-events-none absolute top-1 left-1 px-1.5 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] text-[11px] font-extrabold uppercase text-[#5C3D2E]">
                            {slotLabel}
                          </span>
                          <button
                            type="button"
                            data-testid={`bt-remove-chart-${c.slot}`}
                            onClick={() => handleRemoveDraftChart(c.slot)}
                            aria-label={`Remove ${slotLabel} chart`}
                            title={`Remove ${slotLabel} chart`}
                            className="absolute top-1 right-1 w-6 h-6 rounded-full bg-[#F8D0CC] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}

                    {charts.length < 3 && (
                      <div
                        role="button"
                        tabIndex={0}
                        data-testid="bt-add-more-chart-tile"
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDragOver(true);
                        }}
                        onDragLeave={() => setIsDragOver(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDragOver(false);
                          const f = e.dataTransfer?.files?.[0];
                          if (f) void handleAttachImageFile(f);
                        }}
                        onClick={() => fileInputRef.current?.click()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            fileInputRef.current?.click();
                          }
                        }}
                        className="aspect-video rounded-xl border-2 border-dashed border-[#8B5E3C] bg-[#E2DCEB]/50 flex flex-col items-center justify-center text-center p-1.5 cursor-pointer"
                      >
                        <Plus className="w-5 h-5 text-[#5C3D2E]" />
                        <span className="text-[13px] font-extrabold text-[#5C3D2E]">
                          {isUploadingChart
                            ? `${uploadProgress}%`
                            : '+ Add chart'}
                        </span>
                      </div>
                    )}
                  </div>

                  {charts.length < 3 && (
                    <div className="flex items-center justify-between gap-2 text-[13px] font-bold text-[#5C3D2E]">
                      <span>Ctrl+V pastes next chart ({charts.length}/3)</span>
                      <button
                        type="button"
                        data-testid="bt-toggle-tv-link-btn"
                        onClick={() => setShowTvLinkRow((prev) => !prev)}
                        className="px-2 py-0.5 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>TradingView link</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {showTvLinkRow && charts.length < 3 && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    data-tv-input="true"
                    data-testid="bt-tv-link-input"
                    value={tvLinkDraft}
                    onChange={(e) => setTvLinkDraft(e.target.value)}
                    placeholder="https://www.tradingview.com/x/..."
                    className="flex-1 min-w-0 h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14px] font-bold text-[#5C3D2E] outline-none"
                  />
                  <button
                    type="button"
                    data-testid="bt-tv-link-add-btn"
                    onClick={handleAttachTvLink}
                    className="h-[38px] px-3 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer shrink-0"
                  >
                    Attach
                  </button>
                </div>
              )}

              {chartError && (
                <div
                  data-testid="bt-chart-error"
                  className="p-2 rounded-xl bg-[#F5B8B0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#9B2C20] flex items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{chartError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setChartError(null)}
                    className="px-2 py-0.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>

            {/* Collapsible "More details" (collapsed by default) */}
            <div className="rounded-xl border border-[#8B5E3C]/65 bg-[#FFFBF2] overflow-hidden shrink-0">
              <button
                type="button"
                data-testid="bt-more-details-toggle"
                aria-expanded={showMoreDetails}
                onClick={() => setShowMoreDetails((prev) => !prev)}
                className="w-full h-[36px] px-3 flex items-center justify-between text-[14.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
              >
                <span>More details (session, times, risk %, planned/max R)</span>
                {showMoreDetails ? (
                  <ChevronUp className="w-4 h-4 text-[#8B5E3C]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#8B5E3C]" />
                )}
              </button>

              {showMoreDetails && (
                <div className="p-2.5 pt-1 border-t border-[#8B5E3C]/40 grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[13px] font-extrabold text-[#5C3D2E] mb-0.5">
                      Session
                    </label>
                    <select
                      value={session}
                      onChange={(e) =>
                        setSession(e.target.value as TradingSession)
                      }
                      className="w-full h-[38px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E]"
                    >
                      <option value="London">London</option>
                      <option value="NY">NY</option>
                      <option value="Outside">Outside</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[13px] font-extrabold text-[#5C3D2E] mb-0.5">
                      Risk %
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="20"
                      data-testid="bt-risk-pct-input"
                      value={riskPctInput}
                      onChange={(e) => setRiskPctInput(e.target.value)}
                      className="w-full h-[38px] px-2.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E] tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[13px] font-extrabold text-[#5C3D2E] mb-0.5">
                      Entry time
                    </label>
                    <input
                      type="time"
                      value={entryTime}
                      onChange={(e) => setEntryTime(e.target.value)}
                      className="w-full h-[38px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E] tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[13px] font-extrabold text-[#5C3D2E] mb-0.5">
                      Exit time
                    </label>
                    <input
                      type="time"
                      value={exitTime}
                      onChange={(e) => setExitTime(e.target.value)}
                      className="w-full h-[38px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E] tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[13px] font-extrabold text-[#5C3D2E] mb-0.5">
                      Planned R
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={plannedRInput}
                      onChange={(e) => setPlannedRInput(e.target.value)}
                      placeholder="e.g. 2.5"
                      className="w-full h-[38px] px-2.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E] tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[13px] font-extrabold text-[#5C3D2E] mb-0.5">
                      Max R reached
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={maxRInput}
                      onChange={(e) => setMaxRInput(e.target.value)}
                      placeholder="e.g. 4.0"
                      className="w-full h-[38px] px-2.5 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-bold text-[#5C3D2E] tabular-nums"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="block text-[13px] font-extrabold text-[#5C3D2E] mb-0.5">
                      Review note
                    </label>
                    <textarea
                      rows={2}
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Post-trade review note..."
                      className="w-full p-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[14.5px] font-semibold text-[#5C3D2E] resize-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {formError && (
              <div
                data-testid="bt-form-error"
                className="p-2 rounded-xl bg-[#F5B8B0] border border-[#8B5E3C] text-[14px] font-extrabold text-[#9B2C20]"
              >
                {formError}
              </div>
            )}

            {/* g) Big SAVE TRADE Button */}
            <div className="flex items-center gap-2 pt-0.5 shrink-0 mt-auto">
              {editingTradeId && (
                <button
                  type="button"
                  onClick={() => resetFormForNextTrade()}
                  className="touch-btn h-[48px] px-4 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                data-testid="bt-save-trade-btn"
                disabled={isUploadingChart}
                className="touch-btn flex-1 h-[48px] px-4 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[18px] font-bold uppercase text-[#5C3D2E] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <span>{editingTradeId ? 'UPDATE TRADE' : 'SAVE TRADE'}</span>
                <span className="px-2 py-0.5 rounded-md bg-[#FFFDF7] border border-[#8B5E3C] font-sans text-[12px] font-extrabold text-[#5C3D2E]">
                  Enter
                </span>
              </button>
            </div>
          </form>
        </section>

        {/* RIGHT COLUMN: TRADES PANEL */}
        <section
          data-testid="backtest-trades-panel"
          className="paper-sheet flex flex-col min-h-0 overflow-hidden"
        >
          {/* Fixed 44px Header (NO user-written text in header!) */}
          <div className="h-[44px] shrink-0 px-3.5 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="font-heading text-[17px] font-bold uppercase text-[#5C3D2E] m-0 whitespace-nowrap">
                PRACTICE TRADES ({trades.length})
              </h2>
              {isAboveSoftLimit && (
                <span
                  data-testid="backtest-soft-limit-chip"
                  title="Soft reminder only — practice mode never blocks adding trades."
                  className="px-2 py-0.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] whitespace-nowrap"
                >
                  Above my {settings.maxTradesPerDay || 3}-trade limit
                </span>
              )}
            </div>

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
              <span>{sortOrder === 'order' ? 'Trade order' : 'Newest first'}</span>
            </button>
          </div>

          {/* Scrollable Trades List Body */}
          <div className="flex-1 min-h-0 panel-scroll p-3 space-y-2.5">
            {/* Full attempt label & learned-since shown INSIDE card body so headers never resize */}
            {activeAttempt &&
              (activeAttempt.label !== `Attempt ${activeAttempt.number}` ||
                activeAttempt.learnedSince) && (
                <div
                  data-testid="backtest-attempt-meta-box"
                  className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] space-y-1"
                >
                  <div className="text-[15px] font-extrabold text-[#5C3D2E] break-words">
                    Attempt {activeAttempt.number}: {activeAttempt.label}
                  </div>
                  {activeAttempt.learnedSince && (
                    <div className="text-[14.5px] font-semibold text-[#5C3D2E] break-words">
                      <span className="font-extrabold text-[#8B5E3C]">
                        Learned since:{' '}
                      </span>
                      {activeAttempt.learnedSince}
                    </div>
                  )}
                </div>
              )}

            {displayedTrades.length === 0 ? (
              <div
                data-testid="backtest-log-empty-state"
                className="h-full min-h-[260px] flex flex-col items-center justify-center text-center p-6 rounded-xl bg-[#FFFBF2] border-2 border-dashed border-[#8B5E3C]/65 gap-3"
              >
                <div className="font-heading text-[20px] font-bold text-[#8B5E3C] uppercase">
                  No trades in this attempt
                </div>
                <p className="text-[16px] font-bold text-[#5C3D2E] m-0 max-w-[380px]">
                  Replay {formatReadableDate(selectedDate)} ({selectedSymbol}) in
                  MT5 and type your first result in R on the left.
                </p>
                <button
                  type="button"
                  onClick={() => resultInputRef.current?.focus()}
                  className="touch-btn h-[44px] px-5 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold uppercase text-[#5C3D2E] cursor-pointer"
                >
                  Add your first trade
                </button>
              </div>
            ) : (
              displayedTrades.map((trade) => {
                const tradeR = calculateBacktestTradeR(trade);
                const isWin = tradeR > 0;
                const isLoss = tradeR < 0;
                const cleanTags = (trade.tags || []).filter(
                  (m) => Boolean(m) && m !== 'None'
                );
                const tradeCharts = (trade.charts || []).slice().sort((a, b) => {
                  return SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot);
                });
                const showSlotPill = tradeCharts.length >= 2;
                const missedR =
                  typeof trade.maxR === 'number' && trade.maxR > tradeR + 0.05
                    ? round2(trade.maxR - tradeR)
                    : null;
                const isNewAnim = trade.id === lastAddedTradeId;

                return (
                  <article
                    key={trade.id}
                    data-testid={`bt-trade-row-${trade.n}`}
                    className={`week-compact-trade-row p-3 rounded-xl border-2 border-[#8B5E3C] bg-[#FFFBF2] ${
                      isNewAnim ? 'backtest-trade-enter' : ''
                    } ${
                      editingTradeId === trade.id ? 'bg-[#E2DCEB]/35' : ''
                    }`}
                  >
                    {/* Left Info Block */}
                    <div className="flex-1 min-w-0 space-y-1.5">
                      {/* Line 1: #N DIR PAIR Setup + Result pill + Edit/Delete */}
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
                          {trade.setup && (
                            <span className="px-2 py-0.5 rounded-full bg-[#E2DCEB] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E]">
                              {trade.setup}
                            </span>
                          )}
                          {trade.session && (
                            <span className="text-[14px] font-bold text-[#8B5E3C]">
                              • {trade.session}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            data-testid={`bt-trade-result-${trade.n}`}
                            className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[16px] font-extrabold tabular-nums text-right ${
                              isWin
                                ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                                : isLoss
                                  ? 'bg-[#F5B8B0] text-[#9B2C20]'
                                  : 'bg-[#FFFDF7] text-[#5C3D2E]'
                            }`}
                          >
                            {formatBacktestResultPair(trade.usdResult, tradeR)}
                          </span>

                          <button
                            type="button"
                            data-testid={`bt-edit-trade-${trade.n}`}
                            onClick={() => handleStartEditTrade(trade)}
                            aria-label={`Edit trade #${trade.n}`}
                            title="Edit trade"
                            className="trade-icon-btn rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            data-testid={`bt-delete-trade-${trade.n}`}
                            onClick={() => setPendingDeleteTrade(trade)}
                            aria-label={`Delete trade #${trade.n}`}
                            title="Delete trade"
                            className="trade-icon-btn rounded-lg bg-[#F8D0CC] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Line 2: Followed Plan + Mistake Tags (full names, wrapped) + Missed R + Review check */}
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

                        {missedR !== null && (
                          <span className="px-2 py-0.5 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] tabular-nums">
                            Max {trade.maxR?.toFixed(2)}R (missed +
                            {missedR.toFixed(2)}R)
                          </span>
                        )}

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

                      {/* Line 3: Fully wrapped note (never truncated with "...") */}
                      {trade.note && (
                        <p className="text-[16px] font-semibold text-[#5C3D2E] m-0 leading-snug break-words">
                          {trade.note}
                        </p>
                      )}
                    </div>

                    {/* Right Chart Thumbnails (same shared ChartThumb component) */}
                    {tradeCharts.length > 0 && activeAttempt && (
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap sm:flex-nowrap">
                        {tradeCharts.map((ch) => (
                          <div
                            key={ch.slot}
                            className="w-[144px] xl:w-[164px] shrink-0"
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
              })
            )}
          </div>

          {/* Pinned Bottom Totals Bar */}
          <footer
            data-testid="backtest-log-totals-bar"
            className="min-h-[52px] shrink-0 px-3.5 py-2 bg-[#E2DCEB]/65 border-t-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex flex-wrap items-center gap-4 text-[16px] font-extrabold text-[#5C3D2E] tabular-nums">
              <span>
                Trades:{' '}
                <strong data-testid="bt-total-trades">{totals.tradesCount}</strong>
              </span>
              <span>
                W / L:{' '}
                <strong className="text-[#2F6B3A]">{totals.wins}W</strong>
                {' / '}
                <strong className="text-[#9B2C20]">{totals.losses}L</strong>
                {totals.breakeven > 0 ? ` / ${totals.breakeven}BE` : ''}
              </span>
              <span>
                Win rate:{' '}
                <strong data-testid="bt-total-winrate">
                  {totals.winRate.toFixed(1)}%
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-2 tabular-nums">
              <span
                data-testid="bt-total-result"
                className={`px-3 py-1 rounded-xl border-2 border-[#8B5E3C] font-heading text-[18px] font-bold ${
                  totals.totalR > 0
                    ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                    : totals.totalR < 0
                      ? 'bg-[#F5B8B0] text-[#9B2C20]'
                      : 'bg-[#FFFDF7] text-[#5C3D2E]'
                }`}
              >
                {formatBacktestResultPair(totals.totalUsd, totals.totalR)}
              </span>
            </div>
          </footer>
        </section>
      </div>

      {/* New Attempt Modal */}
      {isNewAttemptOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New practice attempt"
            data-testid="backtest-new-attempt-modal"
            onClick={() => setIsNewAttemptOpen(false)}
            className="no-print fixed inset-0 z-[10050] bg-[#5C3D2E]/45 flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[480px] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] shadow-[0_14px_36px_rgba(92,61,46,0.18)] overflow-hidden"
            >
              <div className="h-[52px] px-4 bg-[#E2DCEB] border-b-2 border-[#8B5E3C] flex items-center justify-between gap-2">
                <h3 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
                  NEW ATTEMPT ({selectedDate} · {selectedSymbol})
                </h3>
                <button
                  type="button"
                  onClick={() => setIsNewAttemptOpen(false)}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form
                onSubmit={handleCreateNewAttemptSubmit}
                className="p-4 space-y-3"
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
                    className="touch-input w-full h-[44px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-bold text-[#5C3D2E] outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="bt-new-attempt-learned"
                    className="block text-[15px] font-extrabold text-[#5C3D2E]"
                  >
                    What I learned since last attempt (optional)
                  </label>
                  <textarea
                    id="bt-new-attempt-learned"
                    rows={3}
                    data-testid="bt-new-attempt-learned-input"
                    value={newAttemptLearned}
                    onChange={(e) => setNewAttemptLearned(e.target.value)}
                    placeholder="e.g. Wait for 5m close after liquidity sweep, no revenge entries"
                    className="w-full p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] outline-none resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsNewAttemptOpen(false)}
                    className="touch-btn h-[44px] px-4 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer"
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
            </div>
          </div>,
          document.body
        )}

      {/* Delete Trade Confirmation Dialog */}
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
          if (pendingDeleteTrade && activeAttempt) {
            onDeleteTrade(
              selectedDate,
              selectedSymbol,
              activeAttempt.id,
              pendingDeleteTrade.id
            );
            if (editingTradeId === pendingDeleteTrade.id) {
              resetFormForNextTrade();
            }
            onNotify?.('Practice trade deleted', 'info');
          }
          setPendingDeleteTrade(null);
        }}
      />
    </div>
  );
};
