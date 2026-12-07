import React, { useState, useEffect, useRef } from 'react';
import {
  Info,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  BarChart3,
} from 'lucide-react';
import {
  CompareDensity,
  CompareSideModel,
  CompareStatRow,
  CompareTone,
} from '../../utils/compareEngine';
import { formatAccountSizeShort } from '../../utils/accountProfiles';
import { Z_INDEX } from '../Overlay';

interface CompareStatsTableProps {
  sideA: CompareSideModel;
  sideB: CompareSideModel;
  rows: CompareStatRow[];
  tintA: 'lavender' | 'peach' | 'blue';
  tintB: 'lavender' | 'peach' | 'blue';
  density?: CompareDensity;
}

interface NumberGroupConfig {
  id: string;
  title: string;
  keys: string[];
}

const NUMBER_GROUPS: NumberGroupConfig[] = [
  {
    id: 'performance',
    title: 'PERFORMANCE',
    keys: ['totalR', 'totalUsd', 'winRate', 'wlb', 'trades'],
  },
  {
    id: 'behaviour',
    title: 'BEHAVIOUR',
    keys: ['mistakes', 'majorMistakes', 'followedPlan', 'managedPct', 'score'],
  },
  {
    id: 'per-trade',
    title: 'PER TRADE',
    keys: ['avgR', 'bestTradeR', 'worstTradeR', 'sessions'],
  },
  {
    id: 'risk-account',
    title: 'RISK AND ACCOUNT',
    keys: ['oneR', 'avgRiskUsd'],
  },
];

const CORE_MISSING_KEYS = ['trades', 'totalR', 'totalUsd', 'mistakes'];

function headerTintClass(tint: 'lavender' | 'peach' | 'blue'): string {
  if (tint === 'peach') return 'bg-[#F2D29B] text-[#5C3D2E]';
  if (tint === 'blue') return 'bg-[#DCEEF2] text-[#5C3D2E]';
  return 'bg-[#E2DCEB] text-[#5C3D2E]';
}

function barFillClass(tint: 'lavender' | 'peach' | 'blue'): string {
  if (tint === 'peach') return 'bg-[#D48A2C]';
  if (tint === 'blue') return 'bg-[#4F8FA3]';
  return 'bg-[#8B6DB0]';
}

function diffChipClass(tone: CompareTone): string {
  if (tone === 'good') return 'bg-[#BFE3C0] border-[#2F6B3A] text-[#14532d]';
  if (tone === 'bad') return 'bg-[#F5B8B0] border-[#9B2C20] text-[#7f1d1d]';
  return 'bg-[#F0DED4] border-[#8B5E3C] text-[#5C3D2E]';
}

function isDescriptiveTextValue(val: string): boolean {
  const lower = val.toLowerCase();
  return (
    val.length > 18 ||
    lower.includes('not tracked') ||
    lower.includes('no score') ||
    lower.includes('no trades') ||
    lower.includes('no activity')
  );
}

interface NumberRowItemProps {
  row: CompareStatRow;
  tintA: 'lavender' | 'peach' | 'blue';
  tintB: 'lavender' | 'peach' | 'blue';
  density: CompareDensity;
  openTipKey: string | null;
  onTogglePinTip: (key: string) => void;
  onHoverTip: (key: string | null) => void;
}

const NumberRowItem: React.FC<NumberRowItemProps> = React.memo(
  ({
    row,
    tintA,
    tintB,
    density,
    openTipKey,
    onTogglePinTip,
    onHoverTip,
  }) => {
    const isCompact = density === 'compact';
    const isTipOpen = openTipKey === row.key;
    const tooltipId = `bt-compare-num-tip-${row.key}`;
    const descA = isDescriptiveTextValue(row.valueA);
    const descB = isDescriptiveTextValue(row.valueB);

    const numSizeClass = isCompact
      ? 'font-heading text-[24px] font-bold text-[#5C3D2E] tabular-nums leading-tight'
      : 'font-heading text-[28px] font-bold text-[#5C3D2E] tabular-nums leading-tight';

    return (
      <div
        data-testid={`bt-compare-stat-row-${row.key}`}
        data-tone={row.tone}
        data-density={density}
        className={`${
          isCompact ? 'min-h-[64px] px-3.5 py-2 gap-1.5' : 'min-h-[88px] px-4 py-3.5 gap-2.5'
        } transition-colors duration-100 hover:bg-[#FFFBF2] flex flex-col justify-center`}
      >
        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(200px,260px)_minmax(0,1fr)] gap-2.5 items-center">
          {/* Side A Value + Butterfly Bar (grows toward center; origin right center) */}
          <div className="flex flex-col items-start sm:items-end gap-1 min-w-0">
            <div className="flex flex-wrap items-center sm:justify-end gap-1.5">
              <span
                className={
                  descA
                    ? 'text-[16px] font-bold text-[#8B5E3C] sm:text-right leading-snug'
                    : `${numSizeClass} sm:text-right`
                }
              >
                {row.valueA}
              </span>
              {row.aboveCapA && (
                <span
                  data-testid={`bt-compare-above-cap-a-${row.key}`}
                  className="px-2.5 py-0.5 rounded-full bg-[#F5B8B0] border border-[#9B2C20] text-[16px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>above cap</span>
                </span>
              )}
            </div>

            {row.barPctA !== null && (
              <div
                aria-hidden="true"
                className={`w-full ${isCompact ? 'h-2' : 'h-2.5'} rounded-full bg-[#F0DED4]/85 overflow-hidden flex justify-end`}
              >
                <div
                  className={`compare-mini-bar h-full w-full rounded-full ${barFillClass(tintA)}`}
                  style={{
                    transformOrigin: 'right center',
                    transform: `scaleX(${Math.max(0.05, row.barPctA / 100)})`,
                  }}
                />
              </div>
            )}
          </div>

          {/* Center: Metric Name (16px Fredoka) + (i) Tooltip + Single Diff Chip */}
          <div className="relative flex flex-col items-center justify-center text-center gap-1 px-1">
            <div className="inline-flex items-center gap-1.5">
              <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] leading-tight">
                {row.label}
              </span>
              <button
                type="button"
                data-testid={`bt-compare-stat-info-${row.key}`}
                aria-label={`Definition of ${row.label}`}
                aria-expanded={isTipOpen}
                aria-describedby={isTipOpen ? tooltipId : undefined}
                onClick={() => onTogglePinTip(row.key)}
                onMouseEnter={() => onHoverTip(row.key)}
                onMouseLeave={() => onHoverTip(null)}
                onFocus={() => onHoverTip(row.key)}
                onBlur={() => onHoverTip(null)}
                className="no-scale-active w-[28px] h-[28px] rounded-full bg-[#FFFDF7] hover:bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5C3D2E]"
              >
                <Info className="w-3.5 h-3.5" />
              </button>
            </div>

            <span
              data-testid={`bt-compare-stat-chip-${row.key}`}
              className={`px-3 ${isCompact ? 'py-0.5' : 'py-1'} rounded-full border-2 text-[16px] font-extrabold tabular-nums leading-tight ${diffChipClass(row.tone)}`}
            >
              {row.diffChipText}
            </span>

            {isTipOpen && (
              <div
                id={tooltipId}
                role="tooltip"
                data-testid={`bt-compare-stat-tooltip-${row.key}`}
                style={{ zIndex: Z_INDEX.popover }}
                className="overlay-popover-surface absolute left-1/2 -translate-x-1/2 top-9 w-[290px] max-w-[calc(100vw-32px)] p-3 text-left text-[16px] font-bold text-[#5C3D2E] leading-snug"
              >
                {row.tooltip}
              </div>
            )}
          </div>

          {/* Side B Value + Butterfly Bar (grows toward center; origin left center) */}
          <div className="flex flex-col items-start gap-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={
                  descB
                    ? 'text-[16px] font-bold text-[#8B5E3C] leading-snug'
                    : numSizeClass
                }
              >
                {row.valueB}
              </span>
              {row.aboveCapB && (
                <span
                  data-testid={`bt-compare-above-cap-b-${row.key}`}
                  className="px-2.5 py-0.5 rounded-full bg-[#F5B8B0] border border-[#9B2C20] text-[16px] font-extrabold text-[#7f1d1d] inline-flex items-center gap-1"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>above cap</span>
                </span>
              )}
            </div>

            {row.barPctB !== null && (
              <div
                aria-hidden="true"
                className={`w-full ${isCompact ? 'h-2' : 'h-2.5'} rounded-full bg-[#F0DED4]/85 overflow-hidden flex justify-start`}
              >
                <div
                  className={`compare-mini-bar h-full w-full rounded-full ${barFillClass(tintB)}`}
                  style={{
                    transformOrigin: 'left center',
                    transform: `scaleX(${Math.max(0.05, row.barPctB / 100)})`,
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {/* Optional R-vs-$ Explainer Note */}
        {row.note && (
          <div
            data-testid="bt-compare-r-vs-usd-explainer"
            className="px-3.5 py-2 rounded-xl bg-[#F0DED4] border border-[#8B5E3C] flex items-start gap-2 text-[16px] font-bold text-[#5C3D2E] leading-snug"
          >
            <Info className="w-5 h-5 text-[#8B5E3C] shrink-0 mt-0.5" />
            <span>{row.note}</span>
          </div>
        )}
      </div>
    );
  }
);

NumberRowItem.displayName = 'NumberRowItem';

export const CompareStatsTable: React.FC<CompareStatsTableProps> = React.memo(
  ({ sideA, sideB, rows, tintA, tintB, density = 'comfortable' }) => {
    const [showAllMissingRows, setShowAllMissingRows] = useState(false);
    const [collapsedCardIds, setCollapsedCardIds] = useState<Set<string>>(
      () => new Set()
    );
    const [pinnedTipKey, setPinnedTipKey] = useState<string | null>(null);
    const [hoveredTipKey, setHoveredTipKey] = useState<string | null>(null);
    const sectionRef = useRef<HTMLElement | null>(null);

    const openTipKey = pinnedTipKey || hoveredTipKey;

    useEffect(() => {
      setShowAllMissingRows(false);
    }, [sideA.optionId, sideB.optionId, sideA.date]);

    useEffect(() => {
      if (!openTipKey) return;
      const onMouseDown = (e: MouseEvent) => {
        if (
          sectionRef.current &&
          e.target instanceof Node &&
          !sectionRef.current.contains(e.target)
        ) {
          setPinnedTipKey(null);
          setHoveredTipKey(null);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setPinnedTipKey(null);
          setHoveredTipKey(null);
        }
      };
      document.addEventListener('mousedown', onMouseDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [openTipKey]);

    const handleTogglePinTip = (key: string) => {
      setPinnedTipKey((prev) => (prev === key ? null : key));
    };

    const toggleCard = (id: string) => {
      setCollapsedCardIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    };

    const allCollapsed = NUMBER_GROUPS.every((g) => collapsedCardIds.has(g.id));
    const handleToggleAllCards = () => {
      if (allCollapsed) {
        setCollapsedCardIds(new Set());
      } else {
        setCollapsedCardIds(new Set(NUMBER_GROUPS.map((g) => g.id)));
      }
    };

    const rowMap = new Map<string, CompareStatRow>();
    for (const r of rows) {
      rowMap.set(r.key, r);
    }

    const sideAMissing = sideA.tradesCount === 0;
    const sideBMissing = sideB.tradesCount === 0;
    const oneSideMissing = sideAMissing !== sideBMissing;
    const missingSide = sideBMissing ? sideB : sideA;
    const presentSide = sideBMissing ? sideA : sideB;

    const headerALabel = `A · ${sideA.title} (${sideA.shortRole} ${formatAccountSizeShort(sideA.account.size)})`;
    const headerBLabel = `B · ${sideB.title} (${sideB.shortRole} ${formatAccountSizeShort(sideB.account.size)})`;

    const renderSideContextBar = () => (
      <div className="grid grid-cols-2 border-b-2 border-[#8B5E3C] text-[16px] font-heading font-bold uppercase">
        <div
          className={`px-4 py-1.5 truncate border-r border-[#8B5E3C]/50 ${headerTintClass(tintA)}`}
          title={headerALabel}
        >
          {headerALabel}
        </div>
        <div
          className={`px-4 py-1.5 truncate text-right ${headerTintClass(tintB)}`}
          title={headerBLabel}
        >
          {headerBLabel}
        </div>
      </div>
    );

    const hiddenMissingCount = Math.max(
      0,
      rows.length - CORE_MISSING_KEYS.length
    );

    return (
      <section
        ref={sectionRef}
        aria-label="Numbers comparison"
        data-testid="bt-compare-stats-table"
        className="space-y-3.5"
      >
        {/* 48px Olive Section Header Bar + Collapse all / Expand all */}
        <div className="paper-sheet overflow-hidden">
          <div className="min-h-[48px] px-4 py-2 bg-[#E8E0A9] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-[#5C3D2E] shrink-0" />
              <h3 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
                NUMBERS
              </h3>
              <span className="text-[16px] font-bold text-[#5C3D2E] hidden md:inline">
                Bars show side scale · Chips carry good/bad or neutral context
              </span>
            </div>

            {(!oneSideMissing || showAllMissingRows) && (
              <button
                type="button"
                data-testid="bt-compare-numbers-collapse-all"
                onClick={handleToggleAllCards}
                aria-label={
                  allCollapsed
                    ? 'Expand all number cards'
                    : 'Collapse all number cards'
                }
                className="no-scale-active touch-btn min-h-[40px] px-3.5 rounded-xl bg-[#FFFDF7] hover:bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {allCollapsed ? (
                  <>
                    <ChevronDown className="w-4 h-4" />
                    <span>Expand all</span>
                  </>
                ) : (
                  <>
                    <ChevronUp className="w-4 h-4" />
                    <span>Collapse all</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Missing-Side Banner */}
        {oneSideMissing && (
          <div
            data-testid="bt-compare-missing-side-banner"
            className="px-4 py-2.5 rounded-2xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-3 text-[16px] font-extrabold text-[#5C3D2E]"
          >
            <span className="inline-flex items-center gap-2">
              <Info className="w-5 h-5 text-[#8B5E3C] shrink-0" />
              <span>
                {missingSide.shortRole} had no trades on this day, so only{' '}
                {presentSide.shortRole} numbers are shown.
              </span>
            </span>
          </div>
        )}

        {/* When one side has no trades & collapsed: show ONLY the 4 core rows + expand button */}
        {oneSideMissing && !showAllMissingRows ? (
          <div key={density} className="compare-density-fade space-y-3.5">
            <div
              style={{ contain: 'none' }}
              className="paper-sheet overflow-visible"
            >
              <div className="min-h-[44px] px-4 py-2 bg-[#FFFBF2] border-b-2 border-[#8B5E3C] font-heading text-[18px] font-bold uppercase text-[#5C3D2E] rounded-t-[14px] flex items-center">
                DAY SUMMARY
              </div>
              {renderSideContextBar()}
              <div className="divide-y-2 divide-[#8B5E3C]/25">
                {CORE_MISSING_KEYS.map((k) => {
                  const row = rowMap.get(k);
                  if (!row) return null;
                  return (
                    <NumberRowItem
                      key={row.key}
                      row={row}
                      tintA={tintA}
                      tintB={tintB}
                      density={density}
                      openTipKey={openTipKey}
                      onTogglePinTip={handleTogglePinTip}
                      onHoverTip={setHoveredTipKey}
                    />
                  );
                })}
              </div>
            </div>

            <div className="flex justify-center">
              <button
                type="button"
                data-testid="bt-compare-toggle-missing-rows"
                onClick={() => setShowAllMissingRows(true)}
                className="no-scale-active touch-btn min-h-[48px] px-5 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <ChevronDown className="w-5 h-5" />
                <span>
                  Show {hiddenMissingCount} rows that need trades on both sides
                </span>
              </button>
            </div>
          </div>
        ) : (
          /* Full 2x2 Grid of Collapsible Cards */
          <div key={density} className="compare-density-fade space-y-3.5">
            <div className="compare-numbers-grid items-start">
              {NUMBER_GROUPS.map((group, gIdx) => {
                const groupRows = group.keys
                  .map((k) => rowMap.get(k))
                  .filter((r): r is CompareStatRow => Boolean(r));
                const isCollapsed = collapsedCardIds.has(group.id);
                return (
                  <article
                    key={group.id}
                    data-testid={`bt-compare-numbers-card-${group.id}`}
                    data-collapsed={isCollapsed ? 'true' : 'false'}
                    style={{
                      contain: 'none',
                      animationDelay: `${gIdx * 45}ms`,
                    }}
                    className="compare-stagger-in paper-sheet flex flex-col overflow-visible"
                  >
                    <div
                      className={`px-4 py-1.5 bg-[#FFFBF2] ${
                        isCollapsed
                          ? 'rounded-[14px]'
                          : 'border-b-2 border-[#8B5E3C] rounded-t-[14px]'
                      } flex items-center justify-between gap-2`}
                    >
                      <span className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E]">
                        {group.title}
                        {isCollapsed && (
                          <span className="ml-2 text-[16px] font-sans font-bold normal-case text-[#8B5E3C]">
                            ({groupRows.length} rows hidden)
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        data-testid={`bt-compare-numbers-toggle-${group.id}`}
                        aria-expanded={!isCollapsed}
                        aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${group.title} card`}
                        onClick={() => toggleCard(group.id)}
                        className="no-scale-active w-[44px] h-[44px] rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/60 border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                      >
                        {isCollapsed ? (
                          <ChevronDown className="w-5 h-5" />
                        ) : (
                          <ChevronUp className="w-5 h-5" />
                        )}
                      </button>
                    </div>

                    {!isCollapsed && (
                      <>
                        {renderSideContextBar()}
                        <div className="divide-y-2 divide-[#8B5E3C]/25 flex-1">
                          {groupRows.map((row) => (
                            <NumberRowItem
                              key={row.key}
                              row={row}
                              tintA={tintA}
                              tintB={tintB}
                              density={density}
                              openTipKey={openTipKey}
                              onTogglePinTip={handleTogglePinTip}
                              onHoverTip={setHoveredTipKey}
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </article>
                );
              })}
            </div>

            {oneSideMissing && showAllMissingRows && (
              <div className="flex justify-center">
                <button
                  type="button"
                  data-testid="bt-compare-toggle-missing-rows"
                  onClick={() => setShowAllMissingRows(false)}
                  className="no-scale-active touch-btn min-h-[48px] px-5 rounded-xl bg-[#FFFDF7] hover:bg-[#E2DCEB]/60 border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <ChevronUp className="w-5 h-5" />
                  <span>
                    Hide {hiddenMissingCount} rows that need trades on both
                    sides
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    );
  }
);

CompareStatsTable.displayName = 'CompareStatsTable';
