import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ZoomIn,
  ZoomOut,
  Edit3,
  Copy,
  Check,
  PanelRightClose,
  PanelRightOpen,
  Move,
  Plus,
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import {
  TradeEntry,
  TradeChartAttachment,
  TradeChartSlot,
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
import { Overlay, Z_INDEX } from './Overlay';
import { GalaxyAuroraBg } from './live/GalaxyAuroraBg';

export interface DayChartViewerItem {
  date?: string;
  trade: TradeEntry;
  tradeIndex: number;
  chart: TradeChartAttachment;
  day?: DayRecord;
}

export type ViewerChartFilter = 'all' | 'losses' | 'mistakes';

// Remember desktop "Hide panel" choice while the app is open (Phase B §2)
let rememberedDesktopSidePanelHidden = false;

export function buildOrderedDayCharts(day: DayRecord): DayChartViewerItem[] {
  const list: DayChartViewerItem[] = [];
  (day.trades || []).forEach((trade, tradeIndex) => {
    const charts = trade.charts || [];
    const entryChart = charts.find((c) => c.slot === 'entry');
    const resultChart = charts.find((c) => c.slot === 'result');
    const extraChart = charts.find((c) => c.slot === 'extra');
    if (entryChart) {
      list.push({ date: day.date, trade, tradeIndex, chart: entryChart, day });
    }
    if (resultChart) {
      list.push({ date: day.date, trade, tradeIndex, chart: resultChart, day });
    }
    if (extraChart) {
      list.push({ date: day.date, trade, tradeIndex, chart: extraChart, day });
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
  initialSlot?: TradeChartSlot | null;
  isPracticeMode?: boolean;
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
  isPracticeMode = false,
  onClose,
  onUpdateTrade,
  onUpdateTradeForDate,
  onEditTrade,
  onJumpDay,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const transformLayerRef = useRef<HTMLDivElement | null>(null);
  const stripThumbRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const reasonPopoverRef = useRef<HTMLDivElement | null>(null);

  // Track whether viewport is desktop (>= 1024px) or tablet/phone (< 1024px)
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setIsDesktopViewport(window.innerWidth >= 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Desktop side panel state (remembered in session) vs Tablet/Phone bottom sheet (hidden by default)
  const [isDesktopPanelHidden, setIsDesktopPanelHidden] = useState<boolean>(
    () => rememberedDesktopSidePanelHidden
  );
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setIsMobileSheetOpen(false);
    }
  }, [isOpen]);

  const isSidePanelVisible = isDesktopViewport
    ? !isDesktopPanelHidden
    : isMobileSheetOpen;

  const toggleSidePanel = useCallback(() => {
    if (isDesktopViewport) {
      setIsDesktopPanelHidden((prev) => {
        const next = !prev;
        rememberedDesktopSidePanelHidden = next;
        return next;
      });
    } else {
      setIsMobileSheetOpen((prev) => !prev);
    }
  }, [isDesktopViewport]);

  // Filter dropdown popover & Review "+ Reason" popover
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [isReasonPopoverOpen, setIsReasonPopoverOpen] = useState(false);

  useEffect(() => {
    if (!isFilterMenuOpen && !isReasonPopoverOpen) return;
    const handlePointerDownOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        isFilterMenuOpen &&
        filterMenuRef.current &&
        target &&
        !filterMenuRef.current.contains(target)
      ) {
        setIsFilterMenuOpen(false);
      }
      if (
        isReasonPopoverOpen &&
        reasonPopoverRef.current &&
        target &&
        !reasonPopoverRef.current.contains(target)
      ) {
        setIsReasonPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDownOutside);
    return () => {
      document.removeEventListener('mousedown', handlePointerDownOutside);
    };
  }, [isFilterMenuOpen, isReasonPopoverOpen]);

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
      setIsFilterMenuOpen(false);
      setIsReasonPopoverOpen(false);
    }
  }, [isOpen]);

  const itemHasMistakes = useCallback(
    (item: DayChartViewerItem): boolean => {
      if (isPracticeMode) {
        return (item.trade.mistakes || []).some(
          (m) => Boolean(m) && m !== 'None'
        );
      }
      const itemDay = item.day || day;
      const tags = getEffectiveTradeMistakes(
        item.trade,
        item.tradeIndex,
        itemDay,
        settings
      );
      return tags.length > 0;
    },
    [day, settings, isPracticeMode]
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

  // Find Entry, Result, and Extra chart indices in `items` for the current trade
  const sameTradeSlotIndices = useMemo(() => {
    if (!activeItem) return { entryIdx: -1, resultIdx: -1, extraIdx: -1 };
    const tId = activeItem.trade.id;
    const tDate = activeItem.date || activeItem.day?.date || day.date;
    let entryIdx = -1;
    let resultIdx = -1;
    let extraIdx = -1;
    items.forEach((it, idx) => {
      const itDate = it.date || it.day?.date || day.date;
      if (it.trade.id === tId && itDate === tDate) {
        if (it.chart.slot === 'entry') entryIdx = idx;
        else if (it.chart.slot === 'result') resultIdx = idx;
        else if (it.chart.slot === 'extra') extraIdx = idx;
      }
    });
    return { entryIdx, resultIdx, extraIdx };
  }, [activeItem, items, day.date]);

  const showExtraSlotSwitch = useMemo(
    () =>
      isPracticeMode ||
      allItems.some((it) => it.chart.slot === 'extra') ||
      sameTradeSlotIndices.extraIdx >= 0,
    [isPracticeMode, allItems, sameTradeSlotIndices.extraIdx]
  );

  // ============================================================================
  // HIGH-PERFORMANCE 60FPS ZOOM & PAN ENGINE
  // - Direct DOM transform writes during drag/pinch/wheel (zero modal re-renders per frame)
  // - Clamped pan so chart never leaves view
  // - Keeps zoom & position when switching Entry <-> Result of same trade; resets to Fit on new trade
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
      const maxX = Math.max(
        (scaledW - sw) / 2 + sw * 0.16,
        ((scale - 1) * sw) / 2
      );
      const maxY = Math.max(
        (scaledH - sh) / 2 + sh * 0.16,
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

  // Keep zoom/pan across Entry <-> Result of same trade; reset to Fit on trade change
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
      const cur = transformRef.current;
      applyTransformToDom(cur.scale, cur.x, cur.y, false, true);
    }
    lastTradeKeyRef.current = tradeKey;
  }, [isOpen, activeDateIso, activeTradeId, activeItem, applyTransformToDom]);

  // Re-clamp when desktop side panel collapses/expands
  useEffect(() => {
    const cur = transformRef.current;
    if (cur.scale > 1.01) {
      window.requestAnimationFrame(() => {
        applyTransformToDom(cur.scale, cur.x, cur.y, true, false);
      });
    }
  }, [isDesktopPanelHidden, applyTransformToDom]);

  // Scroll the active bottom-strip thumbnail into view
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
        // Ignore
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

  // Native non-passive wheel listener on stage
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!isOpen || !stageEl) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = stageEl.getBoundingClientRect();
      const offsetX = e.clientX - (rect.left + rect.width / 2);
      const offsetY = e.clientY - (rect.top + rect.height / 2);
      const cur = transformRef.current;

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
      // Ignore synthetic events
    }

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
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
    setIsReasonPopoverOpen(false);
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
    setIsReasonPopoverOpen(false);
  };

  // Copy original TradingView link
  const [copiedTvLink, setCopiedTvLink] = useState(false);
  const handleCopyTvLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeItem?.chart.tvLink) return;
    try {
      void navigator.clipboard.writeText(activeItem.chart.tvLink);
      setCopiedTvLink(true);
      window.setTimeout(() => setCopiedTvLink(false), 1800);
    } catch {
      // Ignore
    }
  };

  // Preload adjacent chart images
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

  // Viewer keyboard navigation (body scroll lock, inert #root, Tab focus trap, Escape-to-close & focus restore are handled by shared <Overlay>)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFilterMenuOpen) {
          e.preventDefault();
          setIsFilterMenuOpen(false);
          return;
        }
        if (isReasonPopoverOpen) {
          e.preventDefault();
          setIsReasonPopoverOpen(false);
          return;
        }
        if (!isDesktopViewport && isMobileSheetOpen) {
          e.preventDefault();
          setIsMobileSheetOpen(false);
          return;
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
          applyTransformToDom(cur.scale, cur.x + panStep, cur.y, true, false);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          applyTransformToDom(cur.scale, cur.x - panStep, cur.y, true, false);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          applyTransformToDom(cur.scale, cur.x, cur.y + panStep, true, false);
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          applyTransformToDom(cur.scale, cur.x, cur.y - panStep, true, false);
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
        handleZoomStep(0.5);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomStep(-0.5);
      } else if (e.key === '0') {
        e.preventDefault();
        handleFitZoom();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    isOpen,
    isFilterMenuOpen,
    isReasonPopoverOpen,
    isDesktopViewport,
    isMobileSheetOpen,
    goPrev,
    goNext,
    showDayJumpControls,
    handleJumpDay,
    applyTransformToDom,
    handleZoomStep,
    handleFitZoom,
  ]);

  if (!activeItem) {
    return null;
  }

  const { trade, tradeIndex, chart } = activeItem;
  const activeDayRecord = activeItem.day || day;
  const overLimit = isPracticeMode
    ? false
    : isTradeOverLimit(tradeIndex, activeDayRecord, settings);
  const effectiveMistakes = isPracticeMode
    ? (trade.mistakes || []).filter((m) => Boolean(m) && m !== 'None')
    : getEffectiveTradeMistakes(trade, tradeIndex, activeDayRecord, settings);
  const isWin = trade.outcome >= 0;
  const tradeR = calculateTradeR(trade);
  const rString = formatRMultiple(tradeR);

  const formattedHeaderDate = activeDateIso
    ? formatShortWeekdayMonthDay(activeDateIso).replace(',', '')
    : '';

  const isZoomedIn = zoomPercent > 101;
  const captionText = (chart.label || '').trim();

  const currentFilterLabel =
    viewerFilter === 'all'
      ? `All (${filterCounts.all})`
      : viewerFilter === 'losses'
        ? `Losses only (${filterCounts.losses})`
        : `Mistakes only (${filterCounts.mistakes})`;

  // Reusable Side Panel content (used in desktop right column and tablet/phone bottom sheet)
  const renderSidePanelCards = () => (
    <div className="flex flex-col gap-2">
      {/* Card 1: "#1 XAUUSD - London", Result pill (-$205, -1.00R), small muted "Risk $205 (0.82%)", Edit trade icon button, full date */}
      <div
        data-testid="viewer-side-card-summary"
        className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              data-testid="viewer-side-pair"
              className={`font-heading text-[17px] font-bold leading-snug break-words ${
                overLimit ? 'text-[#9B2C20]' : 'text-[#5C3D2E]'
              }`}
            >
              #{tradeIndex + 1} {trade.asset} - {trade.session}
            </span>
          </div>

          {onEditTrade && (
            <button
              type="button"
              data-testid="viewer-edit-trade-btn"
              title="Edit trade"
              aria-label="Edit trade"
              onClick={() => {
                flushPendingReview();
                onClose();
                onEditTrade(trade);
              }}
              className="w-[34px] h-[34px] rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0"
            >
              <Edit3 className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="viewer-side-result"
            className={`px-2.5 py-0.5 rounded-lg border border-[#8B5E3C] text-[16px] font-extrabold ${
              isWin
                ? 'bg-[#BFE3C0]/85 text-[#2F6B3A]'
                : 'bg-[#F5B8B0]/85 text-[#9B2C20]'
            }`}
          >
            {formatWholeDollarViewer(trade.outcome)} · {rString}
          </span>
          <span
            data-testid="viewer-side-risk"
            className="text-[14.5px] font-bold text-[#8B5E3C]"
          >
            Risk ${Math.round(trade.riskAmount).toLocaleString('en-US')} (
            {trade.riskPercent}%)
          </span>
        </div>

        {activeDateIso && (
          <div
            data-testid="viewer-side-date"
            className="text-[14.5px] font-bold text-[#8B5E3C]"
          >
            {formatReadableDate(activeDateIso)}
          </div>
        )}
      </div>

      {/* Card 2: Mistake tag chips (full names) or green "Clean trade" chip */}
      <div
        data-testid="viewer-side-mistakes"
        className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C] flex flex-wrap gap-1.5"
      >
        {effectiveMistakes.length === 0 ? (
          <span className="px-2.5 py-0.5 rounded-full bg-[#BFE3C0]/75 border border-[#8B5E3C] text-[15px] font-extrabold text-[#2F6B3A]">
            Clean trade
          </span>
        ) : (
          effectiveMistakes.map((m) => {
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
          })
        )}
      </div>

      {/* Card 3: Trade note, fully wrapped (hidden if empty) */}
      {trade.notes && trade.notes.trim().length > 0 && (
        <div
          data-testid="viewer-side-trade-note"
          className="p-2.5 rounded-xl bg-[#FFFBF2] border border-[#8B5E3C]"
        >
          <p className="text-[16px] font-semibold text-[#5C3D2E] m-0 leading-snug break-words">
            {trade.notes}
          </p>
        </div>
      )}

      {/* Card 4: "My review": ONE textarea with auto-save "Saved" indicator and single "+ Reason" popover chip */}
      <div
        data-testid="viewer-side-review-card"
        className="p-2.5 rounded-xl bg-[#E8E0A9]/55 border border-[#8B5E3C] space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label
              htmlFor="viewer-review-note"
              className="font-heading text-[16px] font-bold uppercase text-[#8B5E3C]"
            >
              My review
            </label>
            <span
              data-testid="viewer-review-note-status"
              className={`px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12.5px] font-extrabold ${
                reviewSaveStatus === 'saved'
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : 'bg-[#F7E2A0] text-[#5C3D2E]'
              }`}
            >
              {reviewSaveStatus === 'saved' ? 'Saved' : 'Saving...'}
            </span>
          </div>

          {/* Single "+ Reason" chip opening a small popover with quick-pick reasons */}
          <div ref={reasonPopoverRef} className="relative">
            <button
              type="button"
              data-testid="viewer-add-reason-btn"
              aria-expanded={isReasonPopoverOpen}
              onClick={() => setIsReasonPopoverOpen((prev) => !prev)}
              className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#8B5E3C]" />
              <span>Reason</span>
            </button>

            {isReasonPopoverOpen && (
              <div
                data-testid="viewer-reason-popover"
                style={{ zIndex: Z_INDEX.popover }}
                className="overlay-popover-surface absolute right-0 mt-2.5 w-[228px] p-2 rounded-xl flex flex-col gap-1"
              >
                <div
                  aria-hidden="true"
                  className="absolute -top-[7px] right-4 w-3 h-3 rotate-45 bg-[#FFFBF2] border-l-2 border-t-2 border-[#5C3D2E]"
                />
                {QUICK_REVIEW_REASON_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    data-testid={`review-reason-chip-${chip}`}
                    onClick={() => handleAppendReasonChip(chip)}
                    className="relative z-10 w-full px-2.5 py-1.5 rounded-lg bg-[#FFFBF2] hover:bg-[#F2D29B]/70 border border-[#8B5E3C]/60 text-left text-[14.5px] font-bold text-[#5C3D2E] cursor-pointer transition-colors"
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <textarea
          id="viewer-review-note"
          data-testid="viewer-review-note-input"
          rows={4}
          value={reviewDraft}
          onChange={(e) => handleReviewChange(e.target.value)}
          placeholder="Why did this trade go this way?"
          className="w-full p-2.5 rounded-xl bg-[#FFFDF7] border border-[#8B5E3C] text-[16px] font-semibold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none resize-none"
        />
      </div>
    </div>
  );

  const canCloseViewerOnEscape =
    !isFilterMenuOpen && !isReasonPopoverOpen && !isMobileSheetOpen;

  return (
    <Overlay
      isOpen={isOpen}
      onClose={handleClose}
      variant="viewer"
      closeOnScrimClick={false}
      closeOnEscape={canCloseViewerOnEscape}
      ariaLabel="In-app trade chart viewer"
      testId="chart-viewer-overlay"
      surfaceTestId="chart-viewer-modal-frame"
    >
      {/* ZONE 1: FIXED 56px DARK BROWN TOP BAR (NO user-written text here — nothing moves or resizes when captions/tags change) */}
      <div className="shrink-0 relative z-30">
        <header
          data-testid="viewer-top-bar"
          className="live-galaxy-card live-galaxy-header live-galaxy-viewer-bar overflow-visible h-[56px] px-2.5 lg:px-3.5 bg-[#5C3D2E] text-[#FFFBF2] border-b border-[#FFFBF2]/20 flex items-center justify-between gap-1.5 lg:gap-2"
        >
          <div className="live-galaxy-bg-clip">
            <GalaxyAuroraBg variant="header" />
          </div>
          {/* LEFT (fixed space): "Chart 4 of 14" + small date "Mon Nov 23" + always-reserved ENTRY | RESULT segmented switch */}
          <div className="flex items-center gap-2 lg:gap-2.5 shrink-0">
            <div className="flex items-baseline gap-2 min-w-[116px] lg:min-w-[220px] shrink-0">
              <span
                data-testid="viewer-chart-counter"
                className="font-heading text-[16px] lg:text-[18px] font-bold uppercase text-[#FFFBF2] whitespace-nowrap"
              >
                {items.length > 0
                  ? `Chart ${safeIndex + 1} of ${items.length}`
                  : '0 Charts'}
              </span>
              {formattedHeaderDate && (
                <span
                  data-testid="viewer-header-date"
                  className="text-[14.5px] font-extrabold text-[#F0DED4] whitespace-nowrap hidden lg:inline"
                >
                  {formattedHeaderDate}
                </span>
              )}
            </div>

            {/* Always-reserved ENTRY | RESULT segmented switch (disables missing slot) */}
            <div
              role="group"
              aria-label="Switch Entry or Result chart"
              data-testid="viewer-slot-switch"
              className="h-[38px] lg:h-[40px] inline-flex items-center rounded-xl bg-[#3E271D] border border-[#FFFBF2]/45 p-0.5 gap-0.5 shrink-0"
            >
              <button
                type="button"
                data-testid="viewer-slot-switch-entry"
                aria-pressed={chart.slot === 'entry'}
                disabled={sameTradeSlotIndices.entryIdx < 0}
                onClick={() => {
                  if (sameTradeSlotIndices.entryIdx >= 0) {
                    flushPendingReview();
                    setCurrentIndex(sameTradeSlotIndices.entryIdx);
                  }
                }}
                title={
                  sameTradeSlotIndices.entryIdx >= 0
                    ? 'Show Entry chart'
                    : 'No Entry chart for this trade'
                }
                className={`h-[32px] lg:h-[34px] w-[58px] lg:w-[72px] rounded-lg text-[13px] lg:text-[14px] font-extrabold transition-colors ${
                  chart.slot === 'entry'
                    ? 'bg-[#FFFBF2] text-[#5C3D2E] cursor-pointer'
                    : sameTradeSlotIndices.entryIdx >= 0
                      ? 'text-[#FFFBF2]/90 hover:bg-[#FFFBF2]/15 cursor-pointer'
                      : 'text-[#FFFBF2]/30 cursor-not-allowed'
                }`}
              >
                ENTRY
              </button>
              <button
                type="button"
                data-testid="viewer-slot-switch-result"
                aria-pressed={chart.slot === 'result'}
                disabled={sameTradeSlotIndices.resultIdx < 0}
                onClick={() => {
                  if (sameTradeSlotIndices.resultIdx >= 0) {
                    flushPendingReview();
                    setCurrentIndex(sameTradeSlotIndices.resultIdx);
                  }
                }}
                title={
                  sameTradeSlotIndices.resultIdx >= 0
                    ? 'Show Result chart'
                    : 'No Result chart for this trade'
                }
                className={`h-[32px] lg:h-[34px] w-[58px] lg:w-[72px] rounded-lg text-[13px] lg:text-[14px] font-extrabold transition-colors ${
                  chart.slot === 'result'
                    ? 'bg-[#FFFBF2] text-[#5C3D2E] cursor-pointer'
                    : sameTradeSlotIndices.resultIdx >= 0
                      ? 'text-[#FFFBF2]/90 hover:bg-[#FFFBF2]/15 cursor-pointer'
                      : 'text-[#FFFBF2]/30 cursor-not-allowed'
                }`}
              >
                RESULT
              </button>
              {showExtraSlotSwitch && (
                <button
                  type="button"
                  data-testid="viewer-slot-switch-extra"
                  aria-pressed={chart.slot === 'extra'}
                  disabled={sameTradeSlotIndices.extraIdx < 0}
                  onClick={() => {
                    if (sameTradeSlotIndices.extraIdx >= 0) {
                      flushPendingReview();
                      setCurrentIndex(sameTradeSlotIndices.extraIdx);
                    }
                  }}
                  title={
                    sameTradeSlotIndices.extraIdx >= 0
                      ? 'Show Extra chart'
                      : 'No Extra chart for this trade'
                  }
                  className={`h-[32px] lg:h-[34px] w-[54px] lg:w-[68px] rounded-lg text-[13px] lg:text-[14px] font-extrabold transition-colors ${
                    chart.slot === 'extra'
                      ? 'bg-[#E2DCEB] text-[#5C3D2E] cursor-pointer'
                      : sameTradeSlotIndices.extraIdx >= 0
                        ? 'text-[#FFFBF2]/90 hover:bg-[#FFFBF2]/15 cursor-pointer'
                        : 'text-[#FFFBF2]/30 cursor-not-allowed'
                  }`}
                >
                  EXTRA
                </button>
              )}
            </div>
          </div>

          {/* CENTER: ONE Filter Dropdown Button ("All (14)") */}
          <div ref={filterMenuRef} className="relative shrink-0 hidden md:block">
            {allItems.length > 1 && (
              <>
                <button
                  type="button"
                  data-testid="viewer-filter-dropdown-btn"
                  aria-haspopup="menu"
                  aria-expanded={isFilterMenuOpen}
                  onClick={() => setIsFilterMenuOpen((prev) => !prev)}
                  title="Filter charts in viewer"
                  className="h-[38px] lg:h-[40px] px-2.5 lg:px-3.5 rounded-xl bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/50 text-[14px] lg:text-[15px] font-extrabold text-[#FFFBF2] inline-flex items-center gap-1 lg:gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <span>{currentFilterLabel}</span>
                  <ChevronDown className="w-4 h-4 text-[#FFFBF2]" />
                </button>

                {isFilterMenuOpen && (
                  <div
                    role="menu"
                    data-testid="viewer-filter-menu"
                    style={{ zIndex: Z_INDEX.popover }}
                    className="overlay-popover-surface absolute left-1/2 -translate-x-1/2 mt-2.5 w-[216px] p-1.5 rounded-xl flex flex-col gap-1"
                  >
                    <div
                      aria-hidden="true"
                      className="absolute -top-[7px] left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-[#FFFBF2] border-l-2 border-t-2 border-[#5C3D2E]"
                    />
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="viewer-filter-all"
                      onClick={() => {
                        setViewerFilter('all');
                        setIsFilterMenuOpen(false);
                      }}
                      className={`relative z-10 w-full px-3 py-2 rounded-lg text-left text-[15px] font-extrabold cursor-pointer transition-colors ${
                        viewerFilter === 'all'
                          ? 'bg-[#5C3D2E] text-[#FFFBF2]'
                          : 'text-[#5C3D2E] hover:bg-[#F2D29B]/55'
                      }`}
                    >
                      All ({filterCounts.all})
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="viewer-filter-losses"
                      onClick={() => {
                        setViewerFilter('losses');
                        setIsFilterMenuOpen(false);
                      }}
                      className={`relative z-10 w-full px-3 py-2 rounded-lg text-left text-[15px] font-extrabold cursor-pointer transition-colors ${
                        viewerFilter === 'losses'
                          ? 'bg-[#9B2C20] text-[#FFFBF2]'
                          : 'text-[#5C3D2E] hover:bg-[#F2D29B]/55'
                      }`}
                    >
                      Losses only ({filterCounts.losses})
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="viewer-filter-mistakes"
                      onClick={() => {
                        setViewerFilter('mistakes');
                        setIsFilterMenuOpen(false);
                      }}
                      className={`relative z-10 w-full px-3 py-2 rounded-lg text-left text-[15px] font-extrabold cursor-pointer transition-colors ${
                        viewerFilter === 'mistakes'
                          ? 'bg-[#5C3D2E] text-[#FFFBF2]'
                          : 'text-[#5C3D2E] hover:bg-[#F2D29B]/55'
                      }`}
                    >
                      Mistakes only ({filterCounts.mistakes})
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* RIGHT: Zoom out, "100%" (fixed-width click=Fit), Zoom in, Panel toggle icon, Prev, Next, Close (all 40px on desktop, 36px on tablet portrait) */}
          <div className="flex items-center gap-1 lg:gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="viewer-zoom-out"
              onClick={() => handleZoomStep(-0.5)}
              title="Zoom out (-)"
              aria-label="Zoom out"
              className="w-[36px] h-[36px] lg:w-[40px] lg:h-[40px] rounded-xl bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/45 text-[#FFFBF2] flex items-center justify-center cursor-pointer transition-colors"
            >
              <ZoomOut className="w-4 h-4" />
            </button>

            <button
              type="button"
              data-testid="viewer-zoom-level"
              onClick={handleFitZoom}
              title="Click to Fit chart (100%)"
              aria-label={`Current zoom ${zoomPercent}%. Click to Fit.`}
              className={`w-[56px] h-[36px] lg:w-[66px] lg:h-[40px] rounded-xl border text-[13.5px] lg:text-[14.5px] font-extrabold flex items-center justify-center cursor-pointer transition-colors ${
                isZoomedIn
                  ? 'bg-[#FFFBF2] border-[#FFFBF2] text-[#5C3D2E]'
                  : 'bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border-[#FFFBF2]/45 text-[#FFFBF2]'
              }`}
            >
              {zoomPercent}%
            </button>

            <button
              type="button"
              data-testid="viewer-zoom-in"
              onClick={() => handleZoomStep(0.5)}
              title="Zoom in (+)"
              aria-label="Zoom in"
              className="w-[36px] h-[36px] lg:w-[40px] lg:h-[40px] rounded-xl bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/45 text-[#FFFBF2] flex items-center justify-center cursor-pointer transition-colors"
            >
              <ZoomIn className="w-4 h-4" />
            </button>

            <button
              type="button"
              data-testid="viewer-toggle-panel-btn"
              aria-pressed={isSidePanelVisible}
              onClick={toggleSidePanel}
              title={
                isSidePanelVisible ? 'Hide trade panel' : 'Show trade panel'
              }
              aria-label={
                isSidePanelVisible ? 'Hide trade panel' : 'Show trade panel'
              }
              className={`w-[36px] h-[36px] lg:w-[40px] lg:h-[40px] rounded-xl border flex items-center justify-center cursor-pointer transition-colors ${
                isSidePanelVisible
                  ? 'bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border-[#FFFBF2]/45 text-[#FFFBF2]'
                  : 'bg-[#FFFBF2] border-[#FFFBF2] text-[#5C3D2E]'
              }`}
            >
              {isSidePanelVisible ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelRightOpen className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              data-testid="viewer-prev-btn"
              disabled={items.length <= 1}
              onClick={goPrev}
              title="Previous chart (P • Shift+Left for previous day)"
              aria-label="Previous chart"
              className="w-[36px] h-[36px] lg:w-[40px] lg:h-[40px] rounded-xl bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/45 text-[#FFFBF2] flex items-center justify-center cursor-pointer disabled:opacity-35 transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <button
              type="button"
              data-testid="viewer-next-btn"
              disabled={items.length <= 1}
              onClick={goNext}
              title="Next chart (N • Shift+Right for next day)"
              aria-label="Next chart"
              className="w-[36px] h-[36px] lg:w-[40px] lg:h-[40px] rounded-xl bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/45 text-[#FFFBF2] flex items-center justify-center cursor-pointer disabled:opacity-35 transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <button
              type="button"
              data-testid="viewer-close-btn"
              onClick={handleClose}
              title="Close (Esc)"
              aria-label="Close chart viewer"
              className="w-[36px] h-[36px] lg:w-[40px] lg:h-[40px] rounded-xl bg-[#FFFBF2]/15 hover:bg-[#9B2C20] border border-[#FFFBF2]/55 text-[#FFFBF2] flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>
        {isPracticeMode && (
          <div
            data-testid="viewer-practice-stripe"
            className="h-[6px] w-full bg-[#E2DCEB] border-b border-[#5C3D2E]/40"
          />
        )}
      </div>

        {/* MAIN VIEWER BODY: Left = Stage Column (Stage + Bottom Strip INSIDE it), Right = Fixed-Width Desktop Side Panel */}
        <div className="flex-1 min-h-0 flex overflow-hidden bg-[#FFFDF7]">
          {/* STAGE COLUMN (contains flexible STAGE + fixed 72px BOTTOM STRIP inside itself) */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#F3E7D6]">
            {/* ZONE 2: STAGE (zero padding, chart beige #F3E7D6, rounded inner area) */}
            {items.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3 bg-[#F3E7D6]">
                <p className="text-[17px] font-extrabold text-[#5C3D2E] m-0">
                  No charts match the &ldquo;
                  {viewerFilter === 'losses' ? 'Losses only' : 'Mistakes only'}
                  &rdquo; filter.
                </p>
                <button
                  type="button"
                  onClick={() => setViewerFilter('all')}
                  className="px-4 py-2 rounded-xl bg-[#F2D29B] border border-[#8B5E3C] font-heading text-[16px] font-bold text-[#5C3D2E] cursor-pointer"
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
                className={`flex-1 min-h-0 relative overflow-hidden flex items-center justify-center select-none p-0 bg-[#F3E7D6] ${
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
                  className="w-full h-full flex items-center justify-center bg-[#F3E7D6]"
                >
                  <ChartImageSurface
                    chart={chart}
                    variant="viewer"
                    alt={`Trade #${tradeIndex + 1} ${chart.slot} chart`}
                    applySafeTrim={true}
                    surfaceBgClass="bg-[#F3E7D6]"
                    imgClassName="w-full h-full object-contain bg-[#F3E7D6]"
                    onImageDimensions={(dims) => {
                      naturalDimsRef.current = {
                        width: dims.naturalWidth,
                        height: dims.naturalHeight,
                      };
                    }}
                  />
                </div>

                {/* Floating Top-Center "Drag to move" hint when zoomed (fades out after 2s) */}
                {isZoomedIn && (
                  <div
                    data-testid="viewer-drag-to-move-hint"
                    data-visible={showDragHint ? 'true' : 'false'}
                    style={{
                      opacity: showDragHint ? 1 : 0,
                      transform: showDragHint
                        ? 'translate3d(-50%, 0, 0)'
                        : 'translate3d(-50%, -4px, 0)',
                      transition:
                        'opacity 220ms ease-out, transform 220ms ease-out',
                    }}
                    className="pointer-events-none absolute top-3 left-1/2 px-3 py-1 rounded-full bg-[#5C3D2E] border border-[#FFFBF2]/55 text-[14px] font-extrabold text-[#FFFBF2] shadow-[0_6px_18px_rgba(0,0,0,0.3)] inline-flex items-center gap-1.5"
                  >
                    <Move className="w-4 h-4 text-[#FFFBF2]" />
                    <span>Drag to move</span>
                  </div>
                )}

                {/* Floating TOP-LEFT Caption Pill (12px margin below top bar, max 60% width, never covers TradingView logo or time axis) */}
                {captionText.length > 0 && (
                  <div
                    data-testid="viewer-stage-caption-pill"
                    title={captionText}
                    className="pointer-events-none absolute top-3 left-3 max-w-[60%] px-3 py-1 rounded-full bg-[#FFFBF2] border-2 border-[#5C3D2E] shadow-[0_6px_18px_rgba(0,0,0,0.22)] text-[15px] font-bold text-[#5C3D2E] truncate"
                  >
                    {captionText}
                  </div>
                )}

                {/* Floating Bottom-Right Icon Button: Copy original link */}
                {chart.type === 'tv' && chart.tvLink && (
                  <button
                    type="button"
                    data-testid="viewer-copy-tv-link"
                    onClick={handleCopyTvLink}
                    onPointerDown={(e) => e.stopPropagation()}
                    title={
                      copiedTvLink
                        ? 'Copied original TradingView link!'
                        : 'Copy original link'
                    }
                    aria-label="Copy original link"
                    className="absolute bottom-3 right-3 w-[38px] h-[38px] rounded-xl bg-[#FFFBF2] border-2 border-[#5C3D2E] shadow-[0_4px_12px_rgba(0,0,0,0.2)] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                  >
                    {copiedTvLink ? (
                      <Check className="w-4 h-4 text-[#2F6B3A]" />
                    ) : (
                      <Copy className="w-4 h-4 text-[#5C3D2E]" />
                    )}
                  </button>
                )}
              </div>
            )}

            {/* ZONE 3: FIXED 72px DARK BROWN BOTTOM STRIP (INSIDE stage column — 88x52 cream-bordered thumbnails, 2px cream highlight on active) */}
            <div
              data-testid="viewer-bottom-strip"
              className="live-galaxy-card live-galaxy-header live-galaxy-viewer-strip relative h-[72px] shrink-0 bg-[#5C3D2E] border-t border-[#FFFBF2]/25 overflow-hidden"
            >
              <GalaxyAuroraBg variant="header" />
              <div className="relative z-[2] h-full px-3 flex items-center gap-2 overflow-x-auto">
              {items.map((item, idx) => {
                const isCurrent = idx === safeIndex;
                const itemDate = item.date || item.day?.date || day.date;
                const prevDate =
                  idx > 0
                    ? items[idx - 1].date || items[idx - 1].day?.date || day.date
                    : null;
                const showDaySep =
                  Boolean(itemDate) && (idx === 0 || itemDate !== prevDate);
                const dayShortLabel = itemDate
                  ? formatShortWeekdayMonthDay(itemDate).split(' ')[0].replace(',', '')
                  : '';

                const slotShort =
                  item.chart.slot === 'entry'
                    ? 'Entry'
                    : item.chart.slot === 'result'
                      ? 'Result'
                      : 'Extra';
                const itemDay = item.day || day;
                const itemTags = isPracticeMode
                  ? (item.trade.mistakes || []).filter(
                      (m) => Boolean(m) && m !== 'None'
                    )
                  : getEffectiveTradeMistakes(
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
                const tooltipText = `${
                  dayShortLabel ? `${dayShortLabel} ` : ''
                }#${item.tradeIndex + 1} ${slotShort} ${outcomeFormatted}${tagsSuffix}`;
                const itemIsWin = item.trade.outcome >= 0;

                return (
                  <React.Fragment
                    key={`${itemDate || ''}-${item.trade.id}-${item.chart.slot}`}
                  >
                    {showDaySep && dayShortLabel && (
                      <button
                        type="button"
                        data-testid={`viewer-strip-day-sep-${itemDate}`}
                        title={`Jump to ${formatReadableDate(itemDate)}`}
                        onClick={() => {
                          flushPendingReview();
                          setCurrentIndex(idx);
                        }}
                        className="h-[46px] px-2 rounded-lg bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/45 text-[13px] font-extrabold text-[#FFFBF2] shrink-0 cursor-pointer flex items-center justify-center transition-colors"
                      >
                        {dayShortLabel}
                      </button>
                    )}

                    <button
                      ref={(el) => {
                        stripThumbRefs.current[idx] = el;
                      }}
                      type="button"
                      data-testid={`viewer-strip-thumb-${idx}`}
                      aria-current={isCurrent ? 'true' : undefined}
                      aria-label={tooltipText}
                      title={tooltipText}
                      onClick={() => {
                        flushPendingReview();
                        setCurrentIndex(idx);
                      }}
                      className={`relative w-[88px] h-[52px] rounded-lg overflow-hidden bg-[#F3E7D6] shrink-0 cursor-pointer p-0 transition-opacity ${
                        isCurrent
                          ? 'border-2 border-[#FFFBF2] opacity-100'
                          : 'border border-[#FFFBF2]/45 opacity-80 hover:opacity-100'
                      }`}
                    >
                      <ChartImageSurface
                        chart={item.chart}
                        variant="thumb"
                        alt={tooltipText}
                        surfaceBgClass="bg-[#F3E7D6]"
                        imgClassName="w-full h-full object-contain bg-[#F3E7D6]"
                      />
                      {/* Tiny win (green) / loss (red) dot */}
                      <span
                        data-testid={`viewer-strip-dot-${idx}`}
                        className={`pointer-events-none absolute top-1 right-1 w-2.5 h-2.5 rounded-full border border-[#FFFDF7] ${
                          itemIsWin ? 'bg-[#2F6B3A]' : 'bg-[#9B2C20]'
                        }`}
                      />
                    </button>
                  </React.Fragment>
                );
              })}
              </div>
            </div>
          </div>

          {/* DESKTOP FIXED-WIDTH SIDE PANEL (clamp 300px to 360px, scrolls inside itself, cream surface with 3px dark brown left border) */}
          {isDesktopViewport && !isDesktopPanelHidden && (
            <aside
              data-testid="viewer-side-panel"
              className="live-galaxy-card live-galaxy-sidepanel viewer-side-panel-fixed relative h-full bg-[#FFFBF2] border-l-[3px] border-[#5C3D2E] overflow-hidden"
            >
              <GalaxyAuroraBg variant="card" />
              <div className="relative z-[2] h-full panel-scroll p-2.5">
                {renderSidePanelCards()}
              </div>
            </aside>
          )}
        </div>

      {/* TABLET & PHONE BOTTOM SHEET (< 1024px, hidden by default, opens from top-bar panel icon) */}
      <Overlay
        isOpen={isOpen && !isDesktopViewport && isMobileSheetOpen}
        onClose={() => setIsMobileSheetOpen(false)}
        variant="sheet"
        nested={true}
        closeOnScrimClick={true}
        closeOnEscape={true}
        ariaLabel="Trade details and review"
        testId="viewer-mobile-sheet-backdrop"
        surfaceTestId="viewer-side-panel"
        surfaceClassName="max-h-[76vh]"
      >
        {/* Dark brown top handle bar with centered cream pill + title + cream X */}
        <div
          data-testid="viewer-mobile-sheet-handle-bar"
          className="live-galaxy-card live-galaxy-header shrink-0 bg-[#5C3D2E] text-[#FFFBF2] px-4 pt-2.5 pb-3 flex flex-col gap-2"
        >
          <GalaxyAuroraBg variant="header" />
          <div className="flex justify-center" aria-hidden="true">
            <span className="w-12 h-1.5 rounded-full bg-[#FFFBF2]/70" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-heading text-[18px] font-bold uppercase text-[#FFFBF2]">
              Trade Details &amp; Review
            </span>
            <button
              type="button"
              data-testid="viewer-mobile-sheet-close"
              onClick={() => setIsMobileSheetOpen(false)}
              aria-label="Close trade panel"
              className="w-10 h-10 rounded-xl bg-[#FFFBF2]/15 hover:bg-[#FFFBF2]/25 border border-[#FFFBF2]/55 text-[#FFFBF2] flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
        {isPracticeMode && (
          <div className="h-[6px] w-full bg-[#E2DCEB] border-b border-[#5C3D2E]/40 shrink-0" />
        )}
        <div className="live-galaxy-card live-galaxy-sidepanel relative flex-1 min-h-0 bg-[#FFFBF2] overflow-hidden">
          <GalaxyAuroraBg variant="card" />
          <div className="relative z-[2] h-full panel-scroll p-3">
            {renderSidePanelCards()}
          </div>
        </div>
      </Overlay>
    </Overlay>
  );
};

export default ChartViewerModal;
