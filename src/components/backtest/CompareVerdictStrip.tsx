import React, { useState, useRef, useEffect } from 'react';
import { Info, AlertTriangle } from 'lucide-react';
import { CompareTone, CompareVerdictTile } from '../../utils/compareEngine';
import { Z_INDEX } from '../Overlay';

interface CompareVerdictStripProps {
  sentence: string;
  tiles: CompareVerdictTile[];
  learnedSince?: string;
  showDayKnownBadge?: boolean;
}

function tileSurfaceClass(tone: CompareTone): string {
  if (tone === 'good') return 'bg-[#BFE3C0]/55 border-[#2F6B3A]';
  if (tone === 'bad') return 'bg-[#F5B8B0]/60 border-[#9B2C20]';
  if (tone === 'equal') return 'bg-[#F0DED4]/75 border-[#8B5E3C]';
  return 'bg-[#FFFBF2] border-[#8B5E3C]';
}

function tileValueClass(tone: CompareTone): string {
  if (tone === 'good') return 'text-[#14532d]';
  if (tone === 'bad') return 'text-[#7f1d1d]';
  return 'text-[#5C3D2E]';
}

export const CompareVerdictStrip: React.FC<CompareVerdictStripProps> =
  React.memo(({ sentence, tiles, learnedSince, showDayKnownBadge }) => {
    const [pinnedTipKey, setPinnedTipKey] = useState<string | null>(null);
    const [hoveredTipKey, setHoveredTipKey] = useState<string | null>(null);
    const stripRef = useRef<HTMLDivElement | null>(null);

    const anyTipOpen = Boolean(pinnedTipKey || hoveredTipKey);

    useEffect(() => {
      if (!anyTipOpen) return;
      const onMouseDown = (e: MouseEvent) => {
        if (
          stripRef.current &&
          e.target instanceof Node &&
          !stripRef.current.contains(e.target)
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
    }, [anyTipOpen]);

    return (
      <section
        ref={stripRef}
        data-testid="bt-compare-verdict-strip"
        aria-label="Comparison verdict"
        style={{ contain: 'none' }}
        className="paper-sheet relative z-20 shrink-0 p-3 space-y-2.5 overflow-visible"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <p
              data-testid="bt-compare-verdict-sentence"
              aria-live="polite"
              className="text-[16px] font-extrabold text-[#5C3D2E] m-0 leading-snug"
            >
              {sentence}
            </p>
            {learnedSince && learnedSince.trim().length > 0 && (
              <p className="text-[14.5px] font-semibold text-[#5C3D2E] m-0">
                <span className="font-extrabold text-[#8B5E3C]">
                  Learned since:{' '}
                </span>
                {learnedSince}
              </p>
            )}
          </div>

          {showDayKnownBadge && (
            <span
              data-testid="bt-compare-honesty-chip"
              className="px-2.5 py-1 rounded-full bg-[#F7E2A0] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 shrink-0"
            >
              <AlertTriangle className="w-4 h-4 text-[#8B5E3C] shrink-0" />
              <span>Day already known</span>
            </span>
          )}
        </div>

        {/* 3 Big Labelled Tiles with Tap & Keyboard Info Tooltips */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {tiles.map((tile, tileIdx) => {
            const isPinned = pinnedTipKey === tile.key;
            const isTipOpen = isPinned || hoveredTipKey === tile.key;
            const tooltipId = `bt-compare-tooltip-${tile.key}`;
            return (
              <div
                key={tile.key}
                data-testid={`bt-compare-tile-${tile.key}`}
                style={{ animationDelay: `${tileIdx * 40}ms` }}
                className={`compare-stagger-in relative p-2.5 rounded-xl border-2 flex flex-col justify-between gap-1 ${tileSurfaceClass(tile.tone)}`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-heading text-[13.5px] font-bold uppercase text-[#5C3D2E]">
                    {tile.label}
                  </span>

                  <button
                    type="button"
                    data-testid={`bt-compare-tile-info-${tile.key}`}
                    aria-label={`About ${tile.label}`}
                    aria-expanded={isTipOpen}
                    aria-describedby={isTipOpen ? tooltipId : undefined}
                    onClick={() =>
                      setPinnedTipKey((prev) =>
                        prev === tile.key ? null : tile.key
                      )
                    }
                    onMouseEnter={() => setHoveredTipKey(tile.key)}
                    onMouseLeave={() =>
                      setHoveredTipKey((prev) =>
                        prev === tile.key ? null : prev
                      )
                    }
                    onFocus={() => setHoveredTipKey(tile.key)}
                    onBlur={() =>
                      setHoveredTipKey((prev) =>
                        prev === tile.key ? null : prev
                      )
                    }
                    className="no-scale-active w-[28px] h-[28px] rounded-full bg-[#FFFDF7] hover:bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div
                  className={`font-heading text-[21px] font-bold tabular-nums leading-tight ${tileValueClass(tile.tone)}`}
                >
                  {tile.value}
                </div>

                <div className="text-[13.5px] font-bold text-[#5C3D2E] leading-snug">
                  {tile.detail}
                </div>

                {isTipOpen && (
                  <div
                    id={tooltipId}
                    role="tooltip"
                    data-testid={`bt-compare-tooltip-${tile.key}`}
                    style={{ zIndex: Z_INDEX.popover }}
                    className="overlay-popover-surface absolute right-2 top-9 w-[260px] max-w-[calc(100vw-32px)] p-2.5 text-[13.5px] font-bold text-[#5C3D2E] leading-snug"
                  >
                    {tile.tooltip}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  });

CompareVerdictStrip.displayName = 'CompareVerdictStrip';
