import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Edit3,
  Copy,
  Check,
  Link2,
  Image as ImageIcon,
  PanelRightClose,
  PanelRightOpen,
  Maximize2,
  Move,
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import {
  TradeEntry,
  TradeChartAttachment,
  QUICK_REVIEW_REASON_CHIPS,
} from '../types/trade';
import {
  getEffectiveTradeMistakes,
  isMinorMistake,
  isTradeOverLimit,
  calculateTradeR,
} from '../utils/calculations';
import {
  formatCurrency,
  formatRMultiple,
  formatReadableDate,
  formatShortWeekdayMonthDay,
} from '../utils/formatters';
import { parseTradingViewSnapshotLink } from '../utils/tradingView';
import { getOrRefreshSignedChartUrl } from '../utils/chartStorage';
import { ChartImageSurface } from './ChartThumbnail';

export interface DayChartViewerItem {
  date?: string;
  trade: TradeEntry;
  tradeIndex: number;
  chart: TradeChartAttachment;
  day?: DayRecord;
}

export type ViewerChartFilter = 'all' | 'losses' | 'mistakes';

// Remember the "Hide panel" choice while the app is open (Phase B §2)
let rememberedViewerSidePanelHidden = false;

export function buildOrderedDayCharts(day: DayRecord): DayChartViewerItem[] {
  const list: DayChartViewerItem[] = [];
  (day.trades || []).forEach((trade, tradeIndex) => {
    const charts = trade.charts || [];
    const entryChart = charts.find((c) => c.slot === 'entry');
    const resultChart = charts.find((c) => c.slot === 'result');
    if (entryChart) {
      list.push({ date: day.date, trade, tradeIndex, chart: entryChart, day });
    }
    if (resultChart) {
      list.push({ date: day.date, trade, tradeIndex, chart: resultChart, day });
    }
  });
  return list;
}

function formatWholeDollarViewer(val: number): string {
  const rounded = Math.round(val);
  if (rounded > 0) return `+$${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  return '$0';
}

interface ChartViewerModalProps {
  isOpen: boolean;
  day: DayRecord;
  customItems?: DayChartViewerItem[] | null;
  settings: AccountSettings;
  initialTradeId?: string | null;
  initialSlot?: 'entry' | 'result' | null;
  onClose: () => void;
  onUpdateTrade: (tradeId: string, patch: Partial<TradeEntry>) => void;
  onUpdateTradeForDate?: (
    dateIso: string,
    tradeId: string,
    patch: Partial<TradeEntry>
  ) => void;
  onEditTrade?: (trade: TradeEntry) => void;
  onJumpDay?: (direction: 'prev' | 'next') => void;
  canJumpPrevDay?: boolean;
  canJumpNextDay?: boolean;
}

export const ChartViewerModal: React.FC<ChartViewerModalProps> = ({
  isOpen,
  day,
  customItems,
  settings,
  initialTradeId,
  initialSlot,
  onClose,
  onUpdateTrade,
  onUpdateTradeForDate,
  onEditTrade,
  onJumpDay,
  canJumpPrevDay,
  canJumpNextDay,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const transformLayerRef = useRef<HTMLDivElement | null>(null);
  const stripThumbRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [isSidePanelHidden, setIsSidePanelHidden] = useState<boolean>(
    () => rememberedViewerSidePanelHidden
  );

  const toggleSidePanelHidden = useCallback(() => {
    setIsSidePanelHidden((prev) => {
      const next = !prev;
      rememberedViewerSidePanelHidden = next;
      return next;
    });
  }, []);

  const allItems = useMemo(
    () =>
      customItems && customItems.length > 0
        ? customItems
        : buildOrderedDayCharts(day),
    [customItems, day]
  );

  // Viewer internal filter: All / Losses only / Mistakes only
  const [viewerFilter, setViewerFilter] = useState<ViewerChartFilter>('all');

  useEffect(() => {
    if (isOpen) {
      setViewerFilter('all');
    }
  }, [isOpen]);

  const itemHasMistakes = useCallback(
    (item: DayChartViewerItem): boolean => {
      const itemDay = item.day || day;
      const tags = getEffectiveTradeMistakes(
        item.trade,
        item.tradeIndex,
        itemDay,
        settings
      );
      return tags.length > 0;
    },
    [day, settings]
  );

  const filterCounts = useMemo(() => {
    let losses = 0;
    let mistakes = 0;
    for (const it of allItems) {
      if ((Number(it.trade.outcome) || 0) < 0) losses += 1;
      if (itemHasMistakes(it)) mistakes += 1;
    }
    return {
      all: allItems.length,
      losses,
      mistakes,
    };
  }, [allItems, itemHasMistakes]);

  const items = useMemo(() => {
    if (viewerFilter === 'losses') {
      return allItems.filter((it) => (Number(it.trade.outcome) || 0) < 0);
    }
    if (viewerFilter === 'mistakes') {
      return allItems.filter((it) => itemHasMistakes(it));
    }
    return allItems;
  }, [allItems, viewerFilter, itemHasMistakes]);

  const [currentIndex, setCurrentIndex] = useState<number>(0);

  // Sync starting index when modal opens or initialTradeId / initialSlot changes
  useEffect(() => {
    if (!isOpen || items.length === 0) return;
    if (initialTradeId) {
      const matchIdx = items.findIndex(
        (item) =>
          item.trade.id === initialTradeId &&
          (!initialSlot || item.chart.slot === initialSlot)
      );
      if (matchIdx >= 0) {
        setCurrentIndex(matchIdx);
        return;
      }
      const anyForTrade = items.findIndex(
        (item) => item.trade.id === initialTradeId
      );
      if (anyForTrade >= 0) {
        setCurrentIndex(anyForTrade);
        return;
      }
    }
    setCurrentIndex(0);
  }, [isOpen, initialTradeId, initialSlot, items.length, viewerFilter]);

  const safeIndex =
    items.length > 0 ? Math.max(0, Math.min(items.length - 1, currentIndex)) : 0;
  const activeItem = items[safeIndex] || allItems[0] || null;
  const activeTradeId = activeItem?.trade.id || '';
  const activeDateIso =
    activeItem?.date || activeItem?.day?.date || day.date || '';

  // Find Entry and Result chart indices in `items` for the current trade (for top bar Entry/Result switch)
  const sameTradeSlotIndices = useMemo(() => {
    if (!activeItem) return { entryIdx: -1, resultIdx: -1 };
    const tId = activeItem.trade.id;
    const tDate = activeItem.date || activeItem.day?.date || day.date;
    let entryIdx = -1;
    let resultIdx = -1;
    items.forEach((it, idx) => {
      const itDate = it.date || it.day?.date || day.date;
      if (it.trade.id === tId && itDate === tDate) {
        if (it.chart.slot === 'entry') entryIdx = idx;
        else if (it.chart.slot === 'result') resultIdx = idx;
      }
    });
    return { entryIdx, resultIdx };
  }, [activeItem, items, day.date]);

  const tradeHasBothSlotsInFilter =
    sameTradeSlotIndices.entryIdx >= 0 && sameTradeSlotIndices.resultIdx >= 0;

  // ============================================================================
  // HIGH-PERFORMANCE 60FPS ZOOM & PAN ENGINE (Phase B §1)
  // - Uses direct DOM transform writes during drag/pinch/wheel so the entire modal
  //   does not re-render on every pointermove frame.
  // - Clamps pan so the chart never leaves the visible stage.
  // - Keeps zoom & position when switching between Entry and Result of the same trade,
  //   and resets to Fit (100%) when changing trades.
  // ============================================================================
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [isDraggingState, setIsDraggingState] = useState<boolean>(false);
  const [showDragHint, setShowDragHint] = useState<boolean>(false);
  const dragHintTimerRef = useRef<number | null>(null);

  const transformRef = useRef<{ scale: number; x: number; y: number }>({
    scale: 1,
    x: 0,
    y: 0,
  });
  const naturalDimsRef = useRef<{ width: number; height: number }>({
    width: 1600,
    height: 1000,
  });
  const lastTradeKeyRef = useRef<string>('');

  const triggerDragHint = useCallback(() => {
    setShowDragHint(true);
    if (dragHintTimerRef.current !== null) {
      window.clearTimeout(dragHintTimerRef.current);
    }
    dragHintTimerRef.current = window.setTimeout(() => {
      setShowDragHint(false);
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (dragHintTimerRef.current !== null) {
        window.clearTimeout(dragHintTimerRef.current);
      }
    };
  }, []);

  const getStageMetrics = useCallback(() => {
    const stageEl = stageRef.current;
    const sw = stageEl?.clientWidth || 1200;
    const sh = stageEl?.clientHeight || 750;
    const nw = Math.max(1, naturalDimsRef.current.width || 1600);
    const nh = Math.max(1, naturalDimsRef.current.height || 1000);
    const fitRatio = Math.min(sw / nw, sh / nh);
    const fittedW = nw * fitRatio;
    const fittedH = nh * fitRatio;
    return { sw, sh, nw, nh, fitRatio, fittedW, fittedH };
  }, []);

  const clampPan = useCallback(
    (scale: number, x: number, y: number): { x: number; y: number } => {
      if (scale <= 1.001) return { x: 0, y: 0 };
      const { sw, sh, fittedW, fittedH } = getStageMetrics();
      const scaledW = fittedW * scale;
      const scaledH = fittedH * scale;
      // Allow panning across the full scaled image while keeping at least 25% of the stage covered
      const maxX = Math.max(
        (scaledW - sw) / 2 + sw * 0.18,
        ((scale - 1) * sw) / 2
      );
      const maxY = Math.max(
        (scaledH - sh) / 2 + sh * 0.18,
        ((scale - 1) * sh) / 2
      );
      return {
        x: Math.max(-maxX, Math.min(maxX, x)),
        y: Math.max(-maxY, Math.min(maxY, y)),
      };
    },
    [getStageMetrics]
  );

  const applyTransformToDom = useCallback(
    (
      nextScale: number,
      nextX: number,
      nextY: number,
      animate = false,
      syncState = true
    ) => {
      const clampedScale = Math.max(1, Math.min(5, nextScale));
      const wasZoomed = transformRef.current.scale > 1.01;
      const isNowZoomed = clampedScale > 1.01;
      const clampedPan = clampPan(clampedScale, nextX, nextY);

      transformRef.current = {
        scale: clampedScale,
        x: clampedPan.x,
        y: clampedPan.y,
      };

      const layer = transformLayerRef.current;
      if (layer) {
        layer.style.transition = animate
          ? 'transform 130ms cubic-bezier(0.22, 1, 0.36, 1)'
          : 'none';
        layer.style.transform = `translate3d(${clampedPan.x.toFixed(2)}px, ${clampedPan.y.toFixed(2)}px, 0) scale(${clampedScale.toFixed(4)})`;
      }

      if (syncState) {
        setZoomPercent(Math.round(clampedScale * 100));
      }
      if (!wasZoomed && isNowZoomed) {
        triggerDragHint();
      } else if (!isNowZoomed) {
        setShowDragHint(false);
      }
    },
    [clampPan, triggerDragHint]
  );

  // Zoom toward a point (offsetX, offsetY relative to stage center)
  const zoomTowardPoint = useCallback(
    (
      targetScale: number,
      offsetXFromCenter = 0,
      offsetYFromCenter = 0,
      animate = true
    ) => {
      const prev = transformRef.current;
      const nextScale = Math.max(1, Math.min(5, targetScale));
      if (nextScale <= 1.001) {
        applyTransformToDom(1, 0, 0, animate, true);
        return;
      }
      const ratio = nextScale / prev.scale;
      const nextX = offsetXFromCenter - (offsetXFromCenter - prev.x) * ratio;
      const nextY = offsetYFromCenter - (offsetYFromCenter - prev.y) * ratio;
      applyTransformToDom(nextScale, nextX, nextY, animate, true);
    },
    [applyTransformToDom]
  );

  // Keep zoom & pan when switching between Entry and Result of the SAME trade;
  // reset to Fit (100%) when changing trades or opening/closing the modal.
  useEffect(() => {
    if (!isOpen || !activeItem) {
      lastTradeKeyRef.current = '';
      applyTransformToDom(1, 0, 0, false, true);
      return;
    }
    const tradeKey = `${activeDateIso}::${activeTradeId}`;
    if (lastTradeKeyRef.current && lastTradeKeyRef.current !== tradeKey) {
      applyTransformToDom(1, 0, 0, false, true);
    } else if (!lastTradeKeyRef.current) {
      applyTransformToDom(1, 0, 0, false, true);
    } else {
      // Same trade (Entry <-> Result switch): keep current zoom and pan!
      const cur = transformRef.current;
      applyTransformToDom(cur.scale, cur.x, cur.y, false, true);
    }
    lastTradeKeyRef.current = tradeKey;
  }, [isOpen, activeDateIso, activeTradeId, activeItem, applyTransformToDom]);

  // Re-clamp when side panel collapses/expands
  useEffect(() => {
    const cur = transformRef.current;
    if (cur.scale > 1.01) {
      window.requestAnimationFrame(() => {
        applyTransformToDom(cur.scale, cur.x, cur.y, true, false);
      });
    }
  }, [isSidePanelHidden, applyTransformToDom]);

  // Scroll the active bottom-strip thumbnail chip into view smoothly
  useEffect(() => {
    const btn = stripThumbRefs.current[safeIndex];
    if (btn && typeof btn.scrollIntoView === 'function') {
      try {
        btn.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
          inline: 'center',
        });
      } catch {
        // Ignore in headless/non-scrolling environments
      }
    }
  }, [safeIndex]);

  // Pointer & Touch Gesture State
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const dragSessionRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });
  const pinchSessionRef = useRef<{
    active: boolean;
    initialDist: number;
    initialScale: number;
    initialMidX: number;
    initialMidY: number;
    initialPanX: number;
    initialPanY: number;
  }>({
    active: false,
    initialDist: 1,
    initialScale: 1,
    initialMidX: 0,
    initialMidY: 0,
    initialPanX: 0,
    initialPanY: 0,
  });

  // Attach native non-passive wheel listener on the stage so Ctrl+wheel zooms toward cursor
  // and plain wheel / two-finger scroll pans when zoomed (shift+wheel pans sideways).
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!isOpen || !stageEl) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = stageEl.getBoundingClientRect();
      const offsetX = e.clientX - (rect.left + rect.width / 2);
      const offsetY = e.clientY - (rect.top + rect.height / 2);
      const cur = transformRef.current;

      // Trackpad pinch (ctrlKey) or mouse wheel when not zoomed or when Ctrl/Meta held -> Zoom toward cursor
      const isMouseWheelStep =
        !e.ctrlKey && !e.shiftKey && Math.abs(e.deltaX) === 0 && cur.scale <= 1.01;

      if (e.ctrlKey || e.metaKey || isMouseWheelStep) {
        const zoomFactor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        const nextScale = Math.max(1, Math.min(5, cur.scale * zoomFactor));
        if (nextScale <= 1.001) {
          applyTransformToDom(1, 0, 0, false, true);
        } else {
          const ratio = nextScale / cur.scale;
          const nextX = offsetX - (offsetX - cur.x) * ratio;
          const nextY = offsetY - (offsetY - cur.y) * ratio;
          applyTransformToDom(nextScale, nextX, nextY, false, true);
        }
        return;
      }

      // When zoomed in: plain wheel or two-finger trackpad scroll pans (shift+wheel pans sideways)
      if (cur.scale > 1.01) {
        const dx = e.shiftKey && e.deltaX === 0 ? -e.deltaY : -e.deltaX;
        const dy = e.shiftKey && e.deltaX === 0 ? 0 : -e.deltaY;
        applyTransformToDom(cur.scale, cur.x + dx, cur.y + dy, false, false);
      }
    };

    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      stageEl.removeEventListener('wheel', onWheel);
    };
  }, [isOpen, applyTransformToDom, items.length]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const stageEl = stageRef.current;
    if (!stageEl) return;

    try {
      stageEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without capture
    }

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      // Begin two-finger pinch zoom anchored at the pinch midpoint
      const pts = Array.from(activePointersRef.current.values());
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      const rect = stageEl.getBoundingClientRect();
      const midX = (pts[0].x + pts[1].x) / 2 - (rect.left + rect.width / 2);
      const midY = (pts[0].y + pts[1].y) / 2 - (rect.top + rect.height / 2);

      dragSessionRef.current.active = false;
      setIsDraggingState(false);
      pinchSessionRef.current = {
        active: true,
        initialDist: Math.max(10, Math.hypot(dx, dy)),
        initialScale: transformRef.current.scale,
        initialMidX: midX,
        initialMidY: midY,
        initialPanX: transformRef.current.x,
        initialPanY: transformRef.current.y,
      };
      return;
    }

    if (activePointersRef.current.size === 1) {
      dragSessionRef.current = {
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: transformRef.current.x,
        originY: transformRef.current.y,
      };
      setIsDraggingState(true);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
    }

    if (
      pinchSessionRef.current.active &&
      activePointersRef.current.size >= 2 &&
      stageRef.current
    ) {
      const pts = Array.from(activePointersRef.current.values());
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      const dist = Math.max(10, Math.hypot(dx, dy));
      const pinch = pinchSessionRef.current;
      const nextScale = Math.max(
        1,
        Math.min(5, pinch.initialScale * (dist / pinch.initialDist))
      );

      const rect = stageRef.current.getBoundingClientRect();
      const curMidX = (pts[0].x + pts[1].x) / 2 - (rect.left + rect.width / 2);
      const curMidY = (pts[0].y + pts[1].y) / 2 - (rect.top + rect.height / 2);
      const ratio = nextScale / pinch.initialScale;
      const nextX =
        curMidX - (pinch.initialMidX - pinch.initialPanX) * ratio;
      const nextY =
        curMidY - (pinch.initialMidY - pinch.initialPanY) * ratio;

      applyTransformToDom(nextScale, nextX, nextY, false, true);
      return;
    }

    if (
      dragSessionRef.current.active &&
      (dragSessionRef.current.pointerId === e.pointerId ||
        dragSessionRef.current.pointerId === null)
    ) {
      const cur = transformRef.current;
      if (cur.scale <= 1.001) return;
      const dx = e.clientX - dragSessionRef.current.startX;
      const dy = e.clientY - dragSessionRef.current.startY;
      applyTransformToDom(
        cur.scale,
        dragSessionRef.current.originX + dx,
        dragSessionRef.current.originY + dy,
        false,
        false
      );
    }
  };

  const handleStagePointerUpOrCancel = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchSessionRef.current.active = false;
    }
    if (activePointersRef.current.size === 1) {
      const [[remId, remPt]] = Array.from(activePointersRef.current.entries());
      dragSessionRef.current = {
        active: true,
        pointerId: remId,
        startX: remPt.x,
        startY: remPt.y,
        originX: transformRef.current.x,
        originY: transformRef.current.y,
      };
    } else if (activePointersRef.current.size === 0) {
      dragSessionRef.current.active = false;
      dragSessionRef.current.pointerId = null;
      setIsDraggingState(false);
    }
  };

  // Double-click toggles Fit (100%) and 250% at the clicked point (Phase B §1)
  const handleDoubleClickZoom = (e: React.MouseEvent<HTMLDivElement>) => {
    const stageEl = stageRef.current;
    const cur = transformRef.current;
    if (cur.scale > 1.08) {
      applyTransformToDom(1, 0, 0, true, true);
      return;
    }
    if (!stageEl) {
      zoomTowardPoint(2.5, 0, 0, true);
      return;
    }
    const rect = stageEl.getBoundingClientRect();
    const offsetX = e.clientX - (rect.left + rect.width / 2);
    const offsetY = e.clientY - (rect.top + rect.height / 2);
    zoomTowardPoint(2.5, offsetX, offsetY, true);
  };

  const handleZoomStep = useCallback(
    (delta: number) => {
      const cur = transformRef.current;
      const next = Math.max(
        1,
        Math.min(5, Math.round((cur.scale + delta) * 100) / 100)
      );
      zoomTowardPoint(next, 0, 0, true);
    },
    [zoomTowardPoint]
  );

  const handleFitZoom = useCallback(() => {
    applyTransformToDom(1, 0, 0, true, true);
  }, [applyTransformToDom]);

  // "100% pixels" button: displays image at 1:1 native pixel resolution (or 200% if already larger than native)
  const handleNativePixelsZoom = useCallback(() => {
    const { fitRatio } = getStageMetrics();
    const nativeScale =
      fitRatio > 0 && fitRatio < 0.96
        ? Math.min(5, Math.max(1.35, 1 / fitRatio))
        : 2;
    zoomTowardPoint(nativeScale, 0, 0, true);
  }, [getStageMetrics, zoomTowardPoint]);

  // Review note auto-save with 600ms debounce
  const [reviewDraft, setReviewDraft] = useState<string>('');
  const [reviewSaveStatus, setReviewSaveStatus] = useState<'saved' | 'saving'>(
    'saved'
  );
  const debounceReviewRef = useRef<number | null>(null);
  const pendingReviewRef = useRef<{
    dateIso?: string;
    tradeId: string;
    text: string;
  } | null>(null);

  const flushPendingReview = useCallback(() => {
    if (debounceReviewRef.current !== null) {
      window.clearTimeout(debounceReviewRef.current);
      debounceReviewRef.current = null;
    }
    if (pendingReviewRef.current) {
      const { dateIso, tradeId, text } = pendingReviewRef.current;
      pendingReviewRef.current = null;
      if (dateIso && onUpdateTradeForDate) {
        onUpdateTradeForDate(dateIso, tradeId, { reviewNote: text });
      } else {
        onUpdateTrade(tradeId, { reviewNote: text });
      }
      setReviewSaveStatus('saved');
    }
  }, [onUpdateTrade, onUpdateTradeForDate]);

  useEffect(() => {
    flushPendingReview();
    setReviewDraft(activeItem?.trade.reviewNote || '');
    setReviewSaveStatus('saved');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeItem?.trade.id, isOpen]);

  useEffect(() => {
    return () => {
      flushPendingReview();
    };
  }, [flushPendingReview]);

  const handleReviewChange = (nextText: string) => {
    setReviewDraft(nextText);
    if (!activeItem) return;
    setReviewSaveStatus('saving');
    pendingReviewRef.current = {
      dateIso: activeItem.date || activeItem.day?.date || day.date,
      tradeId: activeItem.trade.id,
      text: nextText,
    };
    if (debounceReviewRef.current !== null) {
      window.clearTimeout(debounceReviewRef.current);
    }
    debounceReviewRef.current = window.setTimeout(() => {
      flushPendingReview();
    }, 600);
  };

  const handleAppendReasonChip = (chip: string) => {
    const trimmed = reviewDraft.trim();
    const nextText = trimmed
      ? trimmed.includes(chip)
        ? trimmed
        : `${trimmed} • ${chip}`
      : chip;
    handleReviewChange(nextText);
  };

  // Copy original TradingView link
  const [copiedTvLink, setCopiedTvLink] = useState(false);
  const handleCopyTvLink = () => {
    if (!activeItem?.chart.tvLink) return;
    try {
      void navigator.clipboard.writeText(activeItem.chart.tvLink);
      setCopiedTvLink(true);
      window.setTimeout(() => setCopiedTvLink(false), 1800);
    } catch {
      // Ignore
    }
  };

  // Preload adjacent chart images so switching feels instant
  useEffect(() => {
    if (!isOpen || items.length <= 1) return;
    const neighborIndices = [
      (safeIndex - 1 + items.length) % items.length,
      (safeIndex + 1) % items.length,
    ];
    for (const idx of neighborIndices) {
      const neighbor = items[idx]?.chart;
      if (!neighbor) continue;
      if (neighbor.type === 'tv' && neighbor.tvLink) {
        const parsed = parseTradingViewSnapshotLink(neighbor.tvLink);
        if (parsed) {
          const img = new Image();
          img.referrerPolicy = 'no-referrer';
          img.src = parsed.primaryS3Url;
        }
      } else if (neighbor.type === 'upload' && neighbor.imagePath) {
        void getOrRefreshSignedChartUrl(neighbor.imagePath, false).then(
          (url) => {
            if (url) {
              const img = new Image();
              img.src = url;
            }
          }
        );
      }
    }
  }, [isOpen, items, safeIndex]);

  const handleClose = useCallback(() => {
    flushPendingReview();
    onClose();
  }, [flushPendingReview, onClose]);

  const goPrev = useCallback(() => {
    if (items.length <= 1) return;
    flushPendingReview();
    setCurrentIndex((prev) => (prev - 1 + items.length) % items.length);
  }, [items.length, flushPendingReview]);

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    flushPendingReview();
    setCurrentIndex((prev) => (prev + 1) % items.length);
  }, [items.length, flushPendingReview]);

  const distinctDatesInItems = useMemo(() => {
    const seen: string[] = [];
    for (const it of items) {
      const dt = it.date || it.day?.date || day.date;
      if (dt && !seen.includes(dt)) {
        seen.push(dt);
      }
    }
    return seen;
  }, [items, day.date]);

  const hasMultipleDaysInItems = distinctDatesInItems.length > 1;
  const showDayJumpControls = Boolean(onJumpDay) || hasMultipleDaysInItems;
  const effectiveCanJumpPrevDay = onJumpDay
    ? Boolean(canJumpPrevDay)
    : hasMultipleDaysInItems;
  const effectiveCanJumpNextDay = onJumpDay
    ? Boolean(canJumpNextDay)
    : hasMultipleDaysInItems;

  const handleJumpDay = useCallback(
    (direction: 'prev' | 'next') => {
      flushPendingReview();
      if (onJumpDay) {
        onJumpDay(direction);
        return;
      }
      if (distinctDatesInItems.length <= 1) return;
      const curDayIdx = distinctDatesInItems.indexOf(activeDateIso);
      const nextDayIdx =
        direction === 'prev'
          ? (curDayIdx - 1 + distinctDatesInItems.length) %
            distinctDatesInItems.length
          : (curDayIdx + 1) % distinctDatesInItems.length;
      const targetDate = distinctDatesInItems[nextDayIdx];
      const firstChartIdx = items.findIndex(
        (it) => (it.date || it.day?.date || day.date) === targetDate
      );
      if (firstChartIdx >= 0) {
        setCurrentIndex(firstChartIdx);
      }
    },
    [
      flushPendingReview,
      onJumpDay,
      distinctDatesInItems,
      activeDateIso,
      items,
      day.date,
    ]
  );

  // Body scroll lock, focus restore, keyboard navigation, and focus trap
  // Keyboard rules (Phase B §1):
  // - When zoomed in (scale > 1.01), arrow keys pan in all 4 directions!
  // - When NOT zoomed in, Left/Right arrows switch charts (Shift+Left/Right jumps days).
  // - N / P keys (and Prev/Next buttons) ALWAYS switch charts.
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    window.setTimeout(() => {
      dialogRef.current?.focus();
    }, 20);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length > 0) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')
      ) {
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        goNext();
        return;
      }
      if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        goPrev();
        return;
      }

      const cur = transformRef.current;
      const isZoomed = cur.scale > 1.01;
      const panStep = 64;

      if (isZoomed && !e.shiftKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          applyTransformToDom(
            cur.scale,
            cur.x + panStep,
            cur.y,
            true,
            false
          );
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          applyTransformToDom(
            cur.scale,
            cur.x - panStep,
            cur.y,
            true,
            false
          );
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          applyTransformToDom(
            cur.scale,
            cur.x,
            cur.y + panStep,
            true,
            false
          );
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          applyTransformToDom(
            cur.scale,
            cur.x,
            cur.y - panStep,
            true,
            false
          );
          return;
        }
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey && showDayJumpControls) {
          handleJumpDay('prev');
        } else {
          goPrev();
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey && showDayJumpControls) {
          handleJumpDay('next');
        } else {
          goNext();
        }
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomStep(0.35);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomStep(-0.35);
      } else if (e.key === '0') {
        e.preventDefault();
        handleFitZoom();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [
    isOpen,
    handleClose,
    goPrev,
    goNext,
    showDayJumpControls,
    handleJumpDay,
    applyTransformToDom,
    handleZoomStep,
    handleFitZoom,
  ]);

  if (!isOpen || !activeItem || typeof document === 'undefined') {
    return null;
  }

  const { trade, tradeIndex, chart } = activeItem;
  const activeDayRecord = activeItem.day || day;
  const overLimit = isTradeOverLimit(tradeIndex, activeDayRecord, settings);
  const effectiveMistakes = getEffectiveTradeMistakes(
    trade,
    tradeIndex,
    activeDayRecord,
    settings
  );
  const isWin = trade.outcome >= 0;
  const tradeR = calculateTradeR(trade);
  const rString = formatRMultiple(tradeR);

  const formattedHeaderDate = activeDateIso
    ? formatShortWeekdayMonthDay(activeDateIso).replace(',', '')
    : '';

  const isZoomedIn = zoomPercent > 101;

  return createPortal(
    <div
      data-testid="chart-viewer-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="In-app trade chart viewer"
      ref={dialogRef}
      tabIndex={-1}
      onClick={handleClose}
      className="no-print fixed inset-0 z-[10000] bg-[#5C3D2E]/82 flex items-center justify-center p-1 sm:p-1.5 outline-none viewer-fade-enter"
    >
      <div
        data-testid="chart-viewer-modal-frame"
        onClick={(e) => e.stopPropagation()}
        className="w-[97vw] h-[95vh] max-w-[97vw] max-h-[95vh] rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex flex-col overflow-hidden"
      >
        {/* Top Viewer Bar (one slim row): "Chart 4 of 14 - Mon Nov 23", Entry/Result switch (when trade has both), filters, zoom controls, Fit, 100% pixels, Reset, Hide panel, Prev/Next, Close */}
        <div className="px-2.5 py-1.5 bg-[#F2D29B] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-1.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              data-testid="viewer-chart-counter"
              className="font-heading text-[17px] sm:text-[18px] font-bold uppercase text-[#8B5E3C] whitespace-nowrap"
            >
              {items.length > 0
                ? `Chart ${safeIndex + 1} of ${items.length}${formattedHeaderDate ? ` - ${formattedHeaderDate}` : ''}`
                : '0 Charts in Filter'}
            </span>

            {/* Entry / Result Switch (shown when the trade has both charts) */}
            {tradeHasBothSlotsInFilter ? (
              <div
                role="group"
                aria-label="Switch Entry or Result chart for this trade"
                data-testid="viewer-slot-switch"
                className="inline-flex items-center rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] p-0.5 gap-0.5"
              >
                <button
                  type="button"
                  data-testid="viewer-slot-switch-entry"
                  aria-pressed={chart.slot === 'entry'}
                  onClick={() => {
                    if (sameTradeSlotIndices.entryIdx >= 0) {
                      flushPendingReview();
                      setCurrentIndex(sameTradeSlotIndices.entryIdx);
                    }
                  }}
                  className={`px-2.5 py-0.5 rounded-lg text-[13.5px] font-extrabold cursor-pointer transition-colors ${
                    chart.slot === 'entry'
                      ? 'bg-[#DCEEF2] border border-[#8B5E3C] text-[#5C3D2E]'
                      : 'text-[#8B5E3C]'
                  }`}
                >
                  Entry
                </button>
                <button
                  type="button"
                  data-testid="viewer-slot-switch-result"
                  aria-pressed={chart.slot === 'result'}
                  onClick={() => {
                    if (sameTradeSlotIndices.resultIdx >= 0) {
                      flushPendingReview();
                      setCurrentIndex(sameTradeSlotIndices.resultIdx);
                    }
                  }}
                  className={`px-2.5 py-0.5 rounded-lg text-[13.5px] font-extrabold cursor-pointer transition-colors ${
                    chart.slot === 'result'
                      ? 'bg-[#F2D29B] border border-[#8B5E3C] text-[#5C3D2E]'
                      : 'text-[#8B5E3C]'
                  }`}
                >
                  Result
                </button>
              </div>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E]">
                {chart.slot === 'entry' ? 'Entry chart' : 'Result chart'}
                {chart.label ? ` • ${chart.label}` : ''}
              </span>
            )}

            {/* Filter inside the Viewer: All / Losses only / Mistakes only */}
            {allItems.length > 1 && (
              <div
                role="group"
                aria-label="Filter charts in viewer"
                data-testid="viewer-filter-group"
                className="inline-flex items-center rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] p-0.5 gap-0.5"
              >
                <button
                  type="button"
                  data-testid="viewer-filter-all"
                  aria-pressed={viewerFilter === 'all'}
                  onClick={() => setViewerFilter('all')}
                  className={`px-2 py-0.5 rounded-lg text-[13px] font-extrabold cursor-pointer transition-colors ${
                    viewerFilter === 'all'
                      ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                      : 'text-[#5C3D2E]'
                  }`}
                >
                  All ({filterCounts.all})
                </button>
                <button
                  type="button"
                  data-testid="viewer-filter-losses"
                  aria-pressed={viewerFilter === 'losses'}
                  onClick={() => setViewerFilter('losses')}
                  className={`px-2 py-0.5 rounded-lg text-[13px] font-extrabold cursor-pointer transition-colors ${
                    viewerFilter === 'losses'
                      ? 'bg-[#9B2C20] text-[#FFFDF7]'
                      : 'text-[#5C3D2E]'
                  }`}
                >
                  Losses only ({filterCounts.losses})
                </button>
                <button
                  type="button"
                  data-testid="viewer-filter-mistakes"
                  aria-pressed={viewerFilter === 'mistakes'}
                  onClick={() => setViewerFilter('mistakes')}
                  className={`px-2 py-0.5 rounded-lg text-[13px] font-extrabold cursor-pointer transition-colors ${
                    viewerFilter === 'mistakes'
                      ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                      : 'text-[#5C3D2E]'
                  }`}
                >
                  Mistakes only ({filterCounts.mistakes})
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {/* On-Screen Day Arrows */}
            {showDayJumpControls && (
              <div className="inline-flex items-center gap-1 mr-0.5">
                <button
                  type="button"
                  data-testid="viewer-prev-day-btn"
                  disabled={!effectiveCanJumpPrevDay}
                  onClick={() => handleJumpDay('prev')}
                  title="Previous day with charts (Shift + Left Arrow)"
                  aria-label="Previous day with charts"
                  className="h-9 px-2 rounded-xl bg-[#E8E0A9] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] flex items-center gap-0.5 cursor-pointer disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden 2xl:inline">Prev day</span>
                </button>
                <button
                  type="button"
                  data-testid="viewer-next-day-btn"
                  disabled={!effectiveCanJumpNextDay}
                  onClick={() => handleJumpDay('next')}
                  title="Next day with charts (Shift + Right Arrow)"
                  aria-label="Next day with charts"
                  className="h-9 px-2 rounded-xl bg-[#E8E0A9] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] flex items-center gap-0.5 cursor-pointer disabled:opacity-40"
                >
                  <span className="hidden 2xl:inline">Next day</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Zoom Controls (-, level, +, Fit, 100% pixels, Reset) */}
            <button
              type="button"
              data-testid="viewer-zoom-out"
              onClick={() => handleZoomStep(-0.5)}
              title="Zoom out"
              aria-label="Zoom out"
              className="h-9 px-2 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span
              data-testid="viewer-zoom-level"
              className="px-2 py-0.5 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]/70 text-[13.5px] font-extrabold text-[#5C3D2E] min-w-[52px] text-center"
            >
              {zoomPercent}%
            </span>
            <button
              type="button"
              data-testid="viewer-zoom-in"
              onClick={() => handleZoomStep(0.5)}
              title="Zoom in (up to 500%)"
              aria-label="Zoom in"
              className="h-9 px-2 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="viewer-zoom-fit"
              onClick={handleFitZoom}
              title="Fit chart to viewer (100%)"
              className={`h-9 px-2.5 rounded-xl border border-[#8B5E3C] text-[13px] font-extrabold flex items-center gap-1 cursor-pointer ${
                !isZoomedIn
                  ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                  : 'bg-[#FFFDF7] text-[#5C3D2E]'
              }`}
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Fit</span>
            </button>
            <button
              type="button"
              data-testid="viewer-zoom-100px"
              onClick={handleNativePixelsZoom}
              title="View at 100% native pixels"
              className="h-9 px-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] flex items-center cursor-pointer"
            >
              <span>100% pixels</span>
            </button>
            <button
              type="button"
              data-testid="viewer-zoom-reset"
              onClick={handleFitZoom}
              title="Reset zoom and position"
              className="h-9 px-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Reset</span>
            </button>

            {/* Hide / Show Side Panel Toggle */}
            <button
              type="button"
              data-testid="viewer-toggle-panel-btn"
              aria-pressed={isSidePanelHidden}
              onClick={toggleSidePanelHidden}
              title={
                isSidePanelHidden
                  ? 'Show trade details side panel'
                  : 'Hide side panel so chart uses full width'
              }
              className={`h-9 px-2.5 rounded-xl border-2 border-[#8B5E3C] text-[13.5px] font-extrabold flex items-center gap-1 cursor-pointer transition-colors ${
                isSidePanelHidden
                  ? 'bg-[#8B5E3C] text-[#FFFDF7]'
                  : 'bg-[#FFFDF7] text-[#5C3D2E]'
              }`}
            >
              {isSidePanelHidden ? (
                <>
                  <PanelRightOpen className="w-4 h-4" />
                  <span>Show panel</span>
                </>
              ) : (
                <>
                  <PanelRightClose className="w-4 h-4" />
                  <span>Hide panel</span>
                </>
              )}
            </button>

            {/* Prev / Next Chart Buttons */}
            <button
              type="button"
              data-testid="viewer-prev-btn"
              disabled={items.length <= 1}
              onClick={goPrev}
              aria-label="Previous chart (P)"
              title="Previous chart (P)"
              className="h-9 px-2.5 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] text-[#5C3D2E] text-[13.5px] font-extrabold flex items-center gap-0.5 cursor-pointer disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Prev</span>
            </button>
            <button
              type="button"
              data-testid="viewer-next-btn"
              disabled={items.length <= 1}
              onClick={goNext}
              aria-label="Next chart (N)"
              title="Next chart (N)"
              className="h-9 px-2.5 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] text-[#5C3D2E] text-[13.5px] font-extrabold flex items-center gap-0.5 cursor-pointer disabled:opacity-40"
            >
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>

            {/* Close X Button */}
            <button
              type="button"
              data-testid="viewer-close-btn"
              onClick={handleClose}
              aria-label="Close chart viewer"
              className="w-9 h-9 rounded-full bg-[#F8D0CC] border-2 border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer ml-0.5"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Viewer Body: Chart Stage (full width when panel hidden, ~74% when visible) + Calm Pastel Side Panel */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-[#FFFBF2]">
          {/* Left / Top: Zero-Padding Warm Beige Interactive Zoom & Pan Image Stage */}
          <div
            className={`${
              isSidePanelHidden
                ? 'w-full h-full'
                : 'lg:w-[74%] h-[58%] lg:h-full border-b-2 lg:border-b-0 lg:border-r-2 border-[#8B5E3C]'
            } flex flex-col min-h-0 bg-[#FFFBF2]`}
          >
            {items.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
                <p className="text-[17px] font-extrabold text-[#5C3D2E] m-0">
                  No charts match the &ldquo;
                  {viewerFilter === 'losses' ? 'Losses only' : 'Mistakes only'}
                  &rdquo; filter.
                </p>
                <button
                  type="button"
                  onClick={() => setViewerFilter('all')}
                  className="touch-btn px-4 py-2 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] cursor-pointer"
                >
                  Show all charts ({allItems.length})
                </button>
              </div>
            ) : (
              <div
                ref={stageRef}
                data-testid="viewer-image-stage"
                onDoubleClick={handleDoubleClickZoom}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUpOrCancel}
                onPointerCancel={handleStagePointerUpOrCancel}
                style={{ touchAction: 'none' }}
                className={`flex-1 min-h-0 relative overflow-hidden flex items-center justify-center select-none p-0 bg-[#FFFBF2] ${
                  isDraggingState && isZoomedIn
                    ? 'cursor-grabbing'
                    : isZoomedIn
                      ? 'cursor-grab'
                      : 'cursor-zoom-in'
                }`}
              >
                <div
                  ref={transformLayerRef}
                  data-testid="viewer-transform-layer"
                  style={{
                    transform: 'translate3d(0px, 0px, 0) scale(1)',
                    transformOrigin: 'center center',
                    willChange: 'transform',
                  }}
                  className="w-full h-full flex items-center justify-center bg-[#FFFBF2]"
                >
                  <ChartImageSurface
                    chart={chart}
                    variant="viewer"
                    alt={`Trade #${tradeIndex + 1} ${chart.slot} chart`}
                    imgClassName="w-full h-full object-contain bg-[#FFFBF2]"
                    onImageDimensions={(dims) => {
                      naturalDimsRef.current = {
                        width: dims.naturalWidth,
                        height: dims.naturalHeight,
                      };
                    }}
                  />
                </div>

                {/* Small "Drag to move" hint when zoomed (fades out after 2 seconds) */}
                {isZoomedIn && (
                  <div
                    data-testid="viewer-drag-to-move-hint"
                    data-visible={showDragHint ? 'true' : 'false'}
                    style={{
                      opacity: showDragHint ? 1 : 0,
                      transform: showDragHint
                        ? 'translate3d(0, 0, 0)'
                        : 'translate3d(0, -4px, 0)',
                      transition: 'opacity 220ms ease-out, transform 220ms ease-out',
                    }}
                    className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5"
                  >
                    <Move className="w-4 h-4 text-[#8B5E3C]" />
                    <span>Drag to move • Arrow keys pan • Double-click to Fit</span>
                  </div>
                )}
              </div>
            )}

            {/* Slim Bottom Thumbnail Strip: Full labels like "Mon #1 Result -$205 - Overleveraged" with no "..." truncation */}
            {items.length > 1 && (
              <div
                data-testid="viewer-bottom-strip"
                className="px-2.5 py-1.5 bg-[#F0DED4]/80 border-t border-[#8B5E3C]/65 flex items-center gap-2 overflow-x-auto shrink-0"
              >
                {items.map((item, idx) => {
                  const isCurrent = idx === safeIndex;
                  const slotShort =
                    item.chart.slot === 'entry' ? 'Entry' : 'Result';
                  const itemDateShort = item.date
                    ? formatShortWeekdayMonthDay(item.date).split(' ')[0]
                    : '';
                  const itemDay = item.day || day;
                  const itemTags = getEffectiveTradeMistakes(
                    item.trade,
                    item.tradeIndex,
                    itemDay,
                    settings
                  );
                  const outcomeFormatted = formatWholeDollarViewer(
                    item.trade.outcome
                  );
                  const tagsSuffix =
                    itemTags.length > 0 ? ` - ${itemTags.join(', ')}` : '';
                  const fullStripLabel = `${
                    itemDateShort ? `${itemDateShort} ` : ''
                  }#${item.tradeIndex + 1} ${slotShort} ${outcomeFormatted}${tagsSuffix}`;

                  return (
                    <button
                      key={`${item.date || ''}-${item.trade.id}-${item.chart.slot}`}
                      ref={(el) => {
                        stripThumbRefs.current[idx] = el;
                      }}
                      type="button"
                      data-testid={`viewer-strip-thumb-${idx}`}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => {
                        flushPendingReview();
                        setCurrentIndex(idx);
                      }}
                      className={`px-2.5 py-1 rounded-xl border-2 flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors text-left ${
                        isCurrent
                          ? 'bg-[#F2D29B] border-[#8B5E3C] text-[#5C3D2E] font-extrabold ring-1 ring-[#8B5E3C]'
                          : 'bg-[#FFFDF7] border-[#8B5E3C]/55 text-[#5C3D2E] font-bold'
                      }`}
                    >
                      {item.chart.type === 'tv' ? (
                        <Link2 className="w-3.5 h-3.5 shrink-0 text-[#8B5E3C]" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5 shrink-0 text-[#2F6B3A]" />
                      )}
                      <span className="text-[13.5px] leading-snug whitespace-normal max-w-[290px]">
                        {fullStripLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right / Bottom: Compact Calm Pastel Side Panel (~26% on desktop, hidden when isSidePanelHidden) */}
          {!isSidePanelHidden && (
            <div
              data-testid="viewer-side-panel"
              className="lg:w-[26%] flex-1 lg:h-full panel-scroll p-2.5 sm:p-3 space-y-2 bg-[#FFFDF7]"
            >
              {/* Day and Date Card */}
              {activeDateIso && (
                <div
                  data-testid="viewer-side-date"
                  className="px-2.5 py-1.5 rounded-xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex items-center justify-between gap-2"
                >
                  <span className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C]">
                    {formatReadableDate(activeDateIso)}
                  </span>
                  {onEditTrade && (
                    <button
                      type="button"
                      data-testid="viewer-edit-trade-btn"
                      onClick={() => {
                        flushPendingReview();
                        onClose();
                        onEditTrade(trade);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[14px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit trade</span>
                    </button>
                  )}
                </div>
              )}

              {/* Trade Pair & Session Card */}
              <div className="px-2.5 py-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-lg border font-heading text-[16px] font-bold ${
                      overLimit
                        ? 'bg-[#F5B8B0] border-[#9B2C20] text-[#9B2C20]'
                        : 'bg-[#DCEEF2] border-[#8B5E3C] text-[#8B5E3C]'
                    }`}
                  >
                    Trade #{tradeIndex + 1}
                  </span>
                  <span
                    data-testid="viewer-side-pair"
                    className="text-[19px] font-extrabold text-[#5C3D2E]"
                  >
                    {trade.asset}
                  </span>
                </div>
                <span
                  data-testid="viewer-side-session"
                  className="px-2.5 py-0.5 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E]"
                >
                  {trade.session} session
                </span>
              </div>

              {/* Risk $ & Result with R Cards */}
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C]">
                  <div className="text-[14px] font-bold text-[#8B5E3C]">
                    Risked
                  </div>
                  <div
                    data-testid="viewer-side-risk"
                    className="text-[16.5px] font-extrabold text-[#5C3D2E]"
                  >
                    {formatCurrency(trade.riskAmount)} ({trade.riskPercent}%)
                  </div>
                </div>

                <div
                  className={`p-2 rounded-xl border-2 border-[#8B5E3C] ${
                    isWin
                      ? 'bg-[#BFE3C0]/75 text-[#2F6B3A]'
                      : 'bg-[#F5B8B0]/75 text-[#9B2C20]'
                  }`}
                >
                  <div className="text-[14px] font-bold">Result</div>
                  <div
                    data-testid="viewer-side-result"
                    className="text-[16.5px] font-extrabold"
                  >
                    {formatCurrency(trade.outcome, true)} ({rString})
                  </div>
                </div>
              </div>

              {/* Chart Slot & Copy Original Link */}
              <div className="px-2.5 py-1.5 rounded-xl bg-[#DCEEF2]/65 border border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
                <div className="text-[15.5px] font-bold text-[#5C3D2E]">
                  <strong>
                    {chart.slot === 'entry' ? 'Entry chart' : 'Result chart'}
                  </strong>
                  {chart.label ? `: ${chart.label}` : ''}
                </div>

                {chart.type === 'tv' && chart.tvLink && (
                  <button
                    type="button"
                    data-testid="viewer-copy-tv-link"
                    onClick={handleCopyTvLink}
                    className="px-2.5 py-1 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedTvLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#2F6B3A]" />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy original link</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Mistake Tags (Full tags appear in the viewer) */}
              <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] space-y-1">
                <div className="text-[14px] font-bold text-[#8B5E3C]">
                  Mistake Tags
                </div>
                {effectiveMistakes.length === 0 ? (
                  <div className="text-[16px] font-extrabold text-[#2F6B3A]">
                    Clean trade — no mistakes tagged
                  </div>
                ) : (
                  <div
                    data-testid="viewer-side-mistakes"
                    className="flex flex-wrap gap-1.5"
                  >
                    {effectiveMistakes.map((m) => {
                      const minor = isMinorMistake(m);
                      return (
                        <span
                          key={m}
                          className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[15px] font-extrabold ${
                            minor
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

              {/* Quick Note */}
              {trade.notes && (
                <div className="p-2 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]">
                  <div className="text-[14px] font-bold text-[#8B5E3C]">
                    Trade note
                  </div>
                  <p className="text-[16px] font-semibold text-[#5C3D2E] m-0 mt-0.5 leading-snug">
                    {trade.notes}
                  </p>
                </div>
              )}

              {/* Review Note Box with 600ms Debounced Auto-Save & Quick-Pick Reason Chips */}
              <div className="p-2.5 rounded-xl bg-[#E8E0A9]/65 border-2 border-[#8B5E3C] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="viewer-review-note"
                    className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C]"
                  >
                    Review note
                  </label>
                  <span
                    data-testid="viewer-review-note-status"
                    className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12.5px] font-extrabold ${
                      reviewSaveStatus === 'saved'
                        ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                        : 'bg-[#F7E2A0] text-[#5C3D2E]'
                    }`}
                  >
                    {reviewSaveStatus === 'saved' ? 'Saved ✓' : 'Saving...'}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1">
                  {QUICK_REVIEW_REASON_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      data-testid={`review-reason-chip-${chip}`}
                      onClick={() => handleAppendReasonChip(chip)}
                      className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-bold text-[#5C3D2E] cursor-pointer"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>

                <textarea
                  id="viewer-review-note"
                  data-testid="viewer-review-note-input"
                  rows={2}
                  value={reviewDraft}
                  onChange={(e) => handleReviewChange(e.target.value)}
                  placeholder="Why did this trade go this way?"
                  className="w-full p-2 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ChartViewerModal;
