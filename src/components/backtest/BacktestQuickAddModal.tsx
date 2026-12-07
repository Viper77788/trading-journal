import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  X,
  Upload,
  Link2,
  Trash2,
  Check,
  RefreshCw,
  AlertCircle,
  Plus,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  ArrowRightLeft,
} from 'lucide-react';
import { Overlay, OverlayHeader } from '../Overlay';
import {
  BACKTEST_SESSIONS,
  BacktestDirection,
  BacktestRecord,
  BacktestSession,
  BacktestTrade,
  NO_MANAGEMENT_DISPLAY_LABEL,
  NO_MANAGEMENT_TAG,
  getAllManagementTags,
  getTradeManagementTags,
  isKnownBacktestSession,
  isNoManagementTag,
  makeBacktestKey,
  normalizeBacktestSymbol,
} from '../../types/backtest';
import { shiftDateISO } from '../../utils/formatters';
import { MoveBacktestTradeResult } from '../../hooks/useBacktests';
import {
  AccountSettings,
  BacktestSettings,
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_BACKTEST_SETTINGS,
} from '../../types/settings';
import { getAccountForBacktest } from '../../utils/accountProfiles';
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

function formatShortMonthDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export interface BacktestQuickAddModalProps {
  isOpen: boolean;
  userId: string;
  dateIso: string;
  symbol: string;
  attemptId?: string | null;
  attemptNumber: number;
  nextTradeNumber: number;
  backtestsMap?: Record<string, BacktestRecord>;
  editingTrade: BacktestTrade | null;
  initialChartAttachment?: TradeChartAttachment | null;
  settings?: AccountSettings;
  backtestSettings: BacktestSettings;
  onClose: () => void;
  onRememberSession: (session: BacktestSession) => void;
  onAddManagementTag?: (tag: string) => void;
  onSaveTrade: (
    payload: Omit<BacktestTrade, 'id' | 'n' | 'createdAt'> & { id?: string },
    mode: 'close' | 'addNext',
    targetOpts?: { targetDate: string; targetAttemptId: string | null }
  ) => { savedNumber: number } | void;
  onMoveTrade?: (params: {
    targetDate: string;
    targetAttemptId: string | null;
    updatedTrade: BacktestTrade;
  }) => Promise<MoveBacktestTradeResult>;
  onDeleteTrade?: (trade: BacktestTrade) => void;
}

export const BacktestQuickAddModal: React.FC<BacktestQuickAddModalProps> = ({
  isOpen,
  userId,
  dateIso,
  symbol,
  attemptId = null,
  attemptNumber,
  nextTradeNumber,
  backtestsMap = {},
  editingTrade,
  initialChartAttachment = null,
  settings,
  backtestSettings,
  onClose,
  onRememberSession,
  onAddManagementTag,
  onSaveTrade,
  onMoveTrade,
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
  const [modalDate, setModalDate] = useState<string>(dateIso);
  const [targetAttemptId, setTargetAttemptId] = useState<string>(
    attemptId || ''
  );
  const [direction, setDirection] = useState<BacktestDirection>('long');
  const [session, setSession] = useState<BacktestSession>(defaultSession);
  const [resultMode, setResultMode] = useState<'R' | '$'>('R');
  const [resultInput, setResultInput] = useState<string>('');
  const [followedPlan, setFollowedPlan] = useState<boolean>(true);
  const [mistakesExpanded, setMistakesExpanded] = useState<boolean>(false);
  const [selectedTags, setSelectedTags] = useState<MistakeTag[]>([]);
  const [selectedManagement, setSelectedManagement] = useState<string[]>([]);
  const [showWhatIf, setShowWhatIf] = useState<boolean>(false);
  const [whatIfInput, setWhatIfInput] = useState<string>('');
  const [isAddingCustomTag, setIsAddingCustomTag] = useState<boolean>(false);
  const [customTagDraft, setCustomTagDraft] = useState<string>('');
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

  // Validation, saved confirmation, and close/delete/move confirms
  const [resultError, setResultError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState<boolean>(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState<boolean>(false);
  const [pendingMovePayload, setPendingMovePayload] =
    useState<BacktestTrade | null>(null);
  const [isMoving, setIsMoving] = useState<boolean>(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  const resultInputRef = useRef<HTMLInputElement | null>(null);
  const moveCancelBtnRef = useRef<HTMLButtonElement | null>(null);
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
    setPendingMovePayload(null);
    setMoveError(null);
    setIsMoving(false);
    setSavedNotice(null);
    setModalDate(dateIso);
    setTargetAttemptId(attemptId || '');

    if (editingTrade) {
      const existingTags = (editingTrade.tags || []).filter(
        (m) => Boolean(m) && m !== 'None'
      );
      const existingMgmt = getTradeManagementTags(editingTrade);
      const hasExistingWhatIf =
        typeof editingTrade.whatIfR === 'number' &&
        Number.isFinite(editingTrade.whatIfR);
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
      setSelectedManagement(existingMgmt);
      setShowWhatIf(hasExistingWhatIf);
      setWhatIfInput(hasExistingWhatIf ? String(editingTrade.whatIfR) : '');
      setIsAddingCustomTag(false);
      setCustomTagDraft('');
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
      setSelectedManagement([]);
      setShowWhatIf(false);
      setWhatIfInput('');
      setIsAddingCustomTag(false);
      setCustomTagDraft('');
      setNote('');
      setCharts(initialChartAttachment ? [initialChartAttachment] : []);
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

  // Attempts available on the chosen modalDate for this symbol
  const targetDayAttempts = useMemo(() => {
    const key = makeBacktestKey(modalDate, normalizeBacktestSymbol(symbol));
    const rec = backtestsMap[key];
    return (rec?.data?.attempts || [])
      .slice()
      .sort((a, b) => a.number - b.number);
  }, [backtestsMap, modalDate, symbol]);

  // Whenever modalDate changes, default targetAttemptId to the latest attempt on that date
  const handleChangeModalDate = useCallback(
    (nextDate: string) => {
      if (!nextDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
      setModalDate(nextDate);
      setMoveError(null);
      if (nextDate === dateIso && attemptId) {
        setTargetAttemptId(attemptId);
        return;
      }
      const key = makeBacktestKey(nextDate, normalizeBacktestSymbol(symbol));
      const rec = backtestsMap[key];
      const list = (rec?.data?.attempts || [])
        .slice()
        .sort((a, b) => a.number - b.number);
      if (list.length > 0) {
        setTargetAttemptId(list[list.length - 1].id);
      } else {
        setTargetAttemptId('');
      }
    },
    [backtestsMap, symbol, dateIso, attemptId]
  );

  // Live header attempt label & next trade number for the selected modalDate
  const resolvedTargetAttempt = useMemo(() => {
    if (targetAttemptId === '__NEW__') return null;
    if (targetAttemptId) {
      const found = targetDayAttempts.find((a) => a.id === targetAttemptId);
      if (found) return found;
    }
    return targetDayAttempts.length > 0
      ? targetDayAttempts[targetDayAttempts.length - 1]
      : null;
  }, [targetAttemptId, targetDayAttempts]);

  const liveAttemptLabel = useMemo(() => {
    if (targetAttemptId === '__NEW__') {
      const nextNum =
        targetDayAttempts.reduce((m, a) => Math.max(m, a.number), 0) + 1;
      return `Attempt ${nextNum} (New)`;
    }
    if (resolvedTargetAttempt) {
      return (
        resolvedTargetAttempt.label || `Attempt ${resolvedTargetAttempt.number}`
      );
    }
    if (modalDate === dateIso) {
      return `Attempt ${attemptNumber}`;
    }
    return 'Attempt 1';
  }, [
    targetAttemptId,
    targetDayAttempts,
    resolvedTargetAttempt,
    modalDate,
    dateIso,
    attemptNumber,
  ]);

  const liveNextTradeNumber = useMemo(() => {
    if (editingTrade) return editingTrade.n;
    if (targetAttemptId === '__NEW__') return 1;
    if (modalDate === dateIso && (!resolvedTargetAttempt || resolvedTargetAttempt.id === attemptId)) {
      return nextTradeNumber;
    }
    return (resolvedTargetAttempt?.trades?.length || 0) + 1;
  }, [
    editingTrade,
    targetAttemptId,
    modalDate,
    dateIso,
    resolvedTargetAttempt,
    attemptId,
    nextTradeNumber,
  ]);

  // Risk calculation routed through shared getAccountForBacktest helper
  const resolvedBtAccount = useMemo(
    () =>
      getAccountForBacktest(
        resolvedTargetAttempt,
        settings || {
          ...DEFAULT_ACCOUNT_SETTINGS,
          backtestSettings: btSettings,
        }
      ),
    [resolvedTargetAttempt, settings, btSettings]
  );

  const effectiveRiskPct = useMemo(() => {
    if (
      editingTrade &&
      typeof editingTrade.riskPct === 'number' &&
      editingTrade.riskPct > 0
    ) {
      return editingTrade.riskPct;
    }
    return resolvedBtAccount.riskPct;
  }, [editingTrade, resolvedBtAccount.riskPct]);

  const effectiveRiskUsd = useMemo(() => {
    if (
      editingTrade &&
      typeof editingTrade.riskUsd === 'number' &&
      editingTrade.riskUsd > 0
    ) {
      return editingTrade.riskUsd;
    }
    return round2((resolvedBtAccount.size * effectiveRiskPct) / 100);
  }, [editingTrade, resolvedBtAccount.size, effectiveRiskPct]);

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
      const origMgmt = getTradeManagementTags(editingTrade).join(',');
      const origWhatIf =
        typeof editingTrade.whatIfR === 'number' &&
        Number.isFinite(editingTrade.whatIfR)
          ? String(editingTrade.whatIfR)
          : '';
      return (
        modalDate !== dateIso ||
        (Boolean(attemptId) &&
          Boolean(targetAttemptId) &&
          targetAttemptId !== attemptId) ||
        resultInput.trim() !== origR ||
        direction !== editingTrade.direction ||
        followedPlan !== Boolean(editingTrade.followedPlan) ||
        selectedTags.join(',') !== origTags ||
        selectedManagement.join(',') !== origMgmt ||
        whatIfInput.trim() !== origWhatIf ||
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
      selectedManagement.length > 0 ||
      whatIfInput.trim().length > 0 ||
      charts.length > 0
    );
  }, [
    isOpen,
    editingTrade,
    modalDate,
    dateIso,
    attemptId,
    targetAttemptId,
    resultInput,
    direction,
    session,
    followedPlan,
    selectedTags,
    selectedManagement,
    whatIfInput,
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
    // Clean up any newly uploaded draft charts that were never saved (NEVER delete a pre-existing orphan chart!)
    if (!editingTrade) {
      const preAttachedPath = initialChartAttachment?.imagePath || null;
      const unsavedPaths = chartsRef.current
        .filter(
          (c) =>
            c.type === 'upload' &&
            c.imagePath &&
            c.imagePath !== preAttachedPath
        )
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
          dateIso: `backtest-${modalDate}`,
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
    [userId, modalDate, draftTradeId, resolveChartSlot, editingTrade]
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

  const managementTagOptions = useMemo(
    () => getAllManagementTags(btSettings.managementTags),
    [btSettings.managementTags]
  );

  const hasManagedSelection = useMemo(
    () => selectedManagement.some((t) => !isNoManagementTag(t)),
    [selectedManagement]
  );

  const handleToggleManagementTag = (tag: string) => {
    if (isNoManagementTag(tag)) {
      setSelectedManagement((prev) =>
        prev.some((t) => isNoManagementTag(t)) ? [] : [NO_MANAGEMENT_TAG]
      );
      return;
    }
    setSelectedManagement((prev) => {
      const withoutNone = prev.filter((t) => !isNoManagementTag(t));
      return withoutNone.includes(tag)
        ? withoutNone.filter((t) => t !== tag)
        : [...withoutNone, tag];
    });
  };

  const handleAddCustomManagementTag = () => {
    const clean = customTagDraft.trim();
    if (!clean || isNoManagementTag(clean)) {
      setIsAddingCustomTag(false);
      setCustomTagDraft('');
      return;
    }
    onAddManagementTag?.(clean);
    setSelectedManagement((prev) => {
      const withoutNone = prev.filter((t) => !isNoManagementTag(t));
      return withoutNone.includes(clean) ? withoutNone : [...withoutNone, clean];
    });
    setCustomTagDraft('');
    setIsAddingCustomTag(false);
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

    const parsedWhatIfNum = Number(whatIfInput.trim().replace(',', '.'));
    const validWhatIfR =
      whatIfInput.trim().length > 0 && Number.isFinite(parsedWhatIfNum)
        ? round2(parsedWhatIfNum)
        : undefined;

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
      management:
        selectedManagement.length > 0 ? selectedManagement : undefined,
      whatIfR: validWhatIfR,
      note: note.trim(),
      entryTime: editingTrade?.entryTime,
      exitTime: editingTrade?.exitTime,
      plannedR: editingTrade?.plannedR,
      maxR: editingTrade?.maxR,
      charts,
      reviewNote: editingTrade?.reviewNote,
    };

    // EDIT mode with changed Market Date (or changed Attempt) -> confirm Move first!
    const isDateOrAttemptChanged =
      isEditing &&
      editingTrade &&
      (modalDate !== dateIso ||
        (Boolean(attemptId) &&
          Boolean(targetAttemptId) &&
          targetAttemptId !== attemptId));

    if (isDateOrAttemptChanged && editingTrade && onMoveTrade) {
      setMoveError(null);
      setPendingMovePayload({
        ...editingTrade,
        ...payload,
        id: editingTrade.id,
        n: editingTrade.n,
        createdAt: editingTrade.createdAt,
      });
      return;
    }

    const res = onSaveTrade(
      payload,
      isEditing ? 'close' : mode,
      {
        targetDate: modalDate,
        targetAttemptId:
          targetAttemptId === '__NEW__'
            ? '__NEW__'
            : resolvedTargetAttempt?.id || null,
      }
    );

    if (!isEditing && mode === 'addNext') {
      const savedNum = res?.savedNumber ?? liveNextTradeNumber;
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
      setSelectedManagement([]);
      setShowWhatIf(false);
      setWhatIfInput('');
      setIsAddingCustomTag(false);
      setCustomTagDraft('');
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

  const executeConfirmedMove = useCallback(
    async (tradeToMove?: BacktestTrade | null) => {
      const candidate = tradeToMove || pendingMovePayload;
      if (!candidate || !onMoveTrade || isMoving) return;
      setIsMoving(true);
      setMoveError(null);
      try {
        const res = await onMoveTrade({
          targetDate: modalDate,
          targetAttemptId:
            targetAttemptId === '__NEW__'
              ? '__NEW__'
              : resolvedTargetAttempt?.id || null,
          updatedTrade: candidate,
        });
        if (res.ok) {
          setPendingMovePayload(null);
        } else {
          setPendingMovePayload(null);
          setMoveError(
            res.error || 'Could not move trade. Original trade was kept safe.'
          );
        }
      } catch (err) {
        setPendingMovePayload(null);
        setMoveError(
          err instanceof Error
            ? err.message
            : 'Could not move trade. Original trade was kept safe.'
        );
      } finally {
        setIsMoving(false);
      }
    },
    [
      pendingMovePayload,
      onMoveTrade,
      isMoving,
      modalDate,
      targetAttemptId,
      resolvedTargetAttempt,
    ]
  );

  const displayTradeNumber = liveNextTradeNumber;
  const showMistakeChips = !followedPlan || mistakesExpanded || selectedTags.length > 0;
  const showAttemptDropdown = targetDayAttempts.length > 1;

  return (
    <>
      <Overlay
        isOpen={isOpen}
        onClose={handleRequestClose}
        variant="modal"
        layer="modal"
        closeOnScrimClick={false}
        closeOnEscape={true}
        initialFocusRef={resultInputRef}
        ariaLabel={
          isEditing
            ? `Edit practice trade #${displayTradeNumber}`
            : `Add practice trade #${displayTradeNumber}`
        }
        testId="bt-quick-add-modal-backdrop"
        surfaceTestId="bt-quick-add-modal"
        backdropClassName="p-0 md:p-6"
        surfaceClassName="h-full md:h-auto md:max-h-[92vh] md:max-w-[760px] rounded-none md:rounded-[16px] border-0 md:border-[3px]"
      >
        {/* FIXED DARK BROWN HEADER (56px) + 6px LAVENDER PRACTICE STRIPE */}
        <OverlayHeader
          testId="bt-modal-header"
          title={
            isEditing
              ? `EDIT PRACTICE TRADE - #${displayTradeNumber}`
              : `ADD PRACTICE TRADE - #${displayTradeNumber}`
          }
          subtitle={`${modalDate} · ${symbol} · ${liveAttemptLabel}`}
          onClose={handleRequestClose}
          closeLabel="Close modal"
          closeTestId="bt-modal-close-btn"
          practiceStripe={true}
        />

        {/* FORM WRAPPER (CREAM BODY + FIXED 64px FOOTER) */}
        <form
          onSubmit={handleFormSubmit}
          onKeyDown={handleFormKeyDown}
          className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#FFFBF2]"
        >
          {/* BODY: compact gaps so it fits 1920x1080 at 80% zoom without scrolling */}
          <div
            data-testid="bt-modal-body"
            className="flex-1 min-h-0 panel-scroll px-4 py-3 flex flex-col gap-3"
          >
            {/* Market Date Row (with Prev/Next day buttons + Attempt picker when target date has multiple attempts) */}
            <div
              data-testid="bt-modal-market-date-row"
              className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-[#8B5E3C]/30 shrink-0"
            >
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="bt-qa-market-date"
                  className="text-[14px] font-extrabold uppercase text-[#8B5E3C] inline-flex items-center gap-1.5"
                >
                  <CalendarDays className="w-4 h-4 text-[#8B5E3C]" />
                  <span>Market date</span>
                </label>

                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="bt-qa-date-prev"
                    onClick={() =>
                      handleChangeModalDate(shiftDateISO(modalDate, -1))
                    }
                    title="Previous day"
                    aria-label="Previous market day"
                    className="w-[36px] h-[38px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <input
                    id="bt-qa-market-date"
                    type="date"
                    data-testid="bt-qa-date-input"
                    value={modalDate}
                    onChange={(e) => handleChangeModalDate(e.target.value)}
                    className="h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] outline-none"
                  />
                  <button
                    type="button"
                    data-testid="bt-qa-date-next"
                    onClick={() =>
                      handleChangeModalDate(shiftDateISO(modalDate, 1))
                    }
                    title="Next day"
                    aria-label="Next market day"
                    className="w-[36px] h-[38px] rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {showAttemptDropdown && (
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="bt-qa-attempt-select"
                    className="text-[13.5px] font-extrabold uppercase text-[#8B5E3C]"
                  >
                    Attempt
                  </label>
                  <select
                    id="bt-qa-attempt-select"
                    data-testid="bt-qa-attempt-select"
                    value={
                      targetAttemptId === '__NEW__'
                        ? '__NEW__'
                        : resolvedTargetAttempt?.id || ''
                    }
                    onChange={(e) => setTargetAttemptId(e.target.value)}
                    className="h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] outline-none cursor-pointer"
                  >
                    {targetDayAttempts.map((att) => (
                      <option key={att.id} value={att.id}>
                        {att.label || `Attempt ${att.number}`} (
                        {att.trades?.length || 0})
                      </option>
                    ))}
                    <option value="__NEW__">+ New attempt</option>
                  </select>
                </div>
              )}
            </div>

            {moveError && (
              <div
                data-testid="bt-move-error-banner"
                className="p-2.5 rounded-xl bg-[#F5B8B0] border-2 border-[#9B2C20] text-[14.5px] font-extrabold text-[#9B2C20] flex flex-wrap items-center justify-between gap-2 shrink-0"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="break-words">{moveError}</span>
                </span>
                <button
                  type="button"
                  data-testid="bt-move-retry-btn"
                  disabled={isMoving}
                  onClick={() => executeSave('close')}
                  className="h-[34px] px-3 rounded-lg bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[14px] font-extrabold text-[#5C3D2E] cursor-pointer shrink-0"
                >
                  Retry move
                </button>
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

            {/* c2) MANAGEMENT (optional) — compact soft-blue (#DCEEF2) toggle chips + inline "+ Add tag" + "+ What if?" */}
            <div
              data-testid="bt-modal-management-section"
              className="space-y-1.5 shrink-0"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-extrabold uppercase text-[#8B5E3C]">
                  Management (optional)
                </span>
                <button
                  type="button"
                  data-testid="bt-modal-whatif-toggle"
                  onClick={() => setShowWhatIf((v) => !v)}
                  className="text-[13.5px] font-extrabold text-[#5C3D2E] underline underline-offset-2 cursor-pointer"
                >
                  {showWhatIf ? 'Hide What if' : '+ What if?'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {managementTagOptions.map((tag) => {
                  const active = selectedManagement.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      data-testid={`bt-mgmt-chip-${tag.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                      aria-pressed={active}
                      onClick={() => handleToggleManagementTag(tag)}
                      className={`no-scale-active min-h-[34px] px-2.5 py-0.5 rounded-full border text-[13.5px] font-extrabold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#DCEEF2] border-2 border-[#5C3D2E] text-[#5C3D2E]'
                          : 'bg-[#FFFDF7] hover:bg-[#DCEEF2]/45 border-[#8B5E3C]/65 text-[#5C3D2E]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}

                <button
                  type="button"
                  data-testid="bt-mgmt-chip-no-management"
                  aria-pressed={selectedManagement.some((t) =>
                    isNoManagementTag(t)
                  )}
                  onClick={() => handleToggleManagementTag(NO_MANAGEMENT_TAG)}
                  className={`no-scale-active min-h-[34px] px-2.5 py-0.5 rounded-full border text-[13.5px] font-extrabold cursor-pointer transition-colors ${
                    selectedManagement.some((t) => isNoManagementTag(t))
                      ? 'bg-[#DCEEF2] border-2 border-[#5C3D2E] text-[#5C3D2E]'
                      : 'bg-[#FFFDF7] hover:bg-[#DCEEF2]/45 border-[#8B5E3C]/65 text-[#5C3D2E]'
                  }`}
                >
                  {NO_MANAGEMENT_DISPLAY_LABEL}
                </button>

                {!isAddingCustomTag ? (
                  <button
                    type="button"
                    data-testid="bt-mgmt-add-tag-btn"
                    onClick={() => setIsAddingCustomTag(true)}
                    className="no-scale-active min-h-[34px] px-2.5 py-0.5 rounded-full border border-dashed border-[#8B5E3C] bg-[#FFFBF2] hover:bg-[#DCEEF2]/40 text-[13px] font-extrabold text-[#8B5E3C] cursor-pointer transition-colors"
                  >
                    + Add tag
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      data-testid="bt-mgmt-custom-input"
                      autoFocus
                      value={customTagDraft}
                      onChange={(e) => setCustomTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleAddCustomManagementTag();
                        } else if (e.key === 'Escape') {
                          e.stopPropagation();
                          setIsAddingCustomTag(false);
                          setCustomTagDraft('');
                        }
                      }}
                      placeholder="Custom tag..."
                      className="h-[34px] w-[140px] px-2.5 rounded-full bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[13.5px] font-bold text-[#5C3D2E] outline-none"
                    />
                    <button
                      type="button"
                      data-testid="bt-mgmt-custom-save-btn"
                      onClick={handleAddCustomManagementTag}
                      className="no-scale-active h-[34px] px-2.5 rounded-full bg-[#DCEEF2] border border-[#5C3D2E] text-[13px] font-extrabold text-[#5C3D2E] cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>

              {showWhatIf && (
                <div
                  data-testid="bt-modal-whatif-row"
                  className="px-3 py-2 rounded-xl bg-[#DCEEF2]/45 border border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2"
                >
                  <label
                    htmlFor="bt-whatif-r-input"
                    className="text-[13.5px] font-bold text-[#5C3D2E]"
                  >
                    {hasManagedSelection
                      ? 'If I had not managed it, the result would be'
                      : 'If I had managed it (BE or partial), the result would be'}
                  </label>
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <input
                      id="bt-whatif-r-input"
                      type="text"
                      inputMode="decimal"
                      data-testid="bt-whatif-r-input"
                      value={whatIfInput}
                      onChange={(e) => setWhatIfInput(e.target.value)}
                      placeholder="e.g. -1 or 2"
                      className="w-[100px] h-[34px] px-2.5 rounded-lg bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] tabular-nums outline-none"
                    />
                    <span className="font-heading text-[15px] font-bold text-[#5C3D2E]">
                      R
                    </span>
                  </div>
                </div>
              )}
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
      </Overlay>

      {/* Nested Move Trade Confirm Dialog (when Market date / attempt changed in Edit mode) */}
      <Overlay
        isOpen={Boolean(pendingMovePayload)}
        onClose={() => {
          if (!isMoving) setPendingMovePayload(null);
        }}
        variant="confirm"
        layer="confirm"
        nested={true}
        closeOnScrimClick={!isMoving}
        initialFocusRef={moveCancelBtnRef}
        ariaLabel="Confirm move practice trade"
        testId="bt-move-confirm-dialog"
        surfaceTestId="bt-move-confirm-surface"
        surfaceClassName="max-w-[440px]"
      >
        <OverlayHeader
          title="MOVE PRACTICE TRADE?"
          icon={<ArrowRightLeft className="w-5 h-5 text-[#E2DCEB]" />}
          onClose={() => {
            if (!isMoving) setPendingMovePayload(null);
          }}
          closeLabel="Cancel move"
          practiceStripe={true}
        />
        <div className="p-5 bg-[#FFFBF2] space-y-5">
          <p
            data-testid="bt-move-confirm-message"
            className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-relaxed"
          >
            Move trade #{editingTrade?.n} from {formatShortMonthDay(dateIso)} to{' '}
            {formatShortMonthDay(modalDate)} ({liveAttemptLabel})?
          </p>
          <p className="text-[14px] font-semibold text-[#8B5E3C] m-0">
            All notes, tags, review notes, and chart screenshots will move
            safely with this trade.
          </p>
          <div className="flex items-center justify-between gap-3">
            <button
              ref={moveCancelBtnRef}
              type="button"
              data-testid="bt-move-cancel-btn"
              disabled={isMoving}
              onClick={() => setPendingMovePayload(null)}
              className="touch-btn h-[46px] px-5 rounded-xl bg-[#FFFDF7] border-2 border-[#5C3D2E] text-[16px] font-extrabold text-[#5C3D2E] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="bt-move-confirm-btn"
              disabled={isMoving}
              onClick={() => void executeConfirmedMove()}
              className="touch-btn h-[46px] px-5 rounded-xl bg-[#5C3D2E] border-2 border-[#5C3D2E] font-heading text-[16px] font-bold uppercase text-[#FFFBF2] cursor-pointer disabled:opacity-50"
            >
              {isMoving ? 'Moving...' : 'Move'}
            </button>
          </div>
        </div>
      </Overlay>

      {/* Nested Discard unsaved trade confirm dialog on top of Quick Add (0.5 scrim, confirm layer 110) */}
      <BacktestConfirmDialog
        isOpen={confirmDiscardOpen}
        nested={true}
        title="Discard this unsaved trade?"
        message="You typed details or attached charts on this practice trade. Discard them and close?"
        cancelLabel="Cancel"
        confirmLabel="Discard"
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={handleConfirmDiscard}
      />

      {/* Nested Delete confirmation dialog on top of Edit modal (0.5 scrim, confirm layer 110) */}
      {isEditing && editingTrade && onDeleteTrade && (
        <BacktestConfirmDialog
          isOpen={confirmDeleteOpen}
          nested={true}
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
    </>
  );
};

export default BacktestQuickAddModal;
