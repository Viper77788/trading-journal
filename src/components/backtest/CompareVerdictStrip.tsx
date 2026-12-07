import React, { useState, useRef, useEffect } from 'react';
import { Info, AlertTriangle, Lightbulb } from 'lucide-react';
import { CompareTone, CompareVerdictTile } from '../../utils/compareEngine';
import { Z_INDEX } from '../Overlay';
import { GalaxyAuroraBg } from '../live/GalaxyAuroraBg';

interface CompareVerdictStripProps {
  sentence: string;
  perTradeLine?: string | null;
  tiles: CompareVerdictTile[];
  whyGapBullets?: string[];
  whyGapFootnote?: string | null;
  learnedSince?: string;
  showDayKnownBadge?: boolean;
}

function tileSurfaceClass(tone: CompareTone): string {
  if (tone === 'good') return 'bg-[#BFE3C0]/60 border-[#2F6B3A]';
  if (tone === 'bad') return 'bg-[#F5B8B0]/65 border-[#9B2C20]';
  return 'bg-[#F0DED4]/75 border-[#8B5E3C]';
}

function tileValueClass(tone: CompareTone): string {
  if (tone === 'good') return 'text-[#14532d]';
  if (tone === 'bad') return 'text-[#7f1d1d]';
  return 'text-[#5C3D2E]';
}

export const CompareVerdictStrip: React.FC<CompareVerdictStripProps> =
  React.memo(
    ({
      sentence,
      perTradeLine,
      tiles,
      whyGapBullets = [],
      whyGapFootnote,
      learnedSince,
      showDayKnownBadge,
    }) => {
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
          aria-label="Comparison verdict and reasons"
          style={{ contain: 'none' }}
          className="compare-verdict-band relative z-20"
        >
          {/* LEFT (~60% on >= 1280px): 20px Headline + 3 Big Tiles (~88px tall, 32px value) */}
          <div
            style={{ contain: 'none' }}
            className="live-galaxy-card paper-sheet p-3.5 flex flex-col justify-between gap-2.5 overflow-visible"
          >
            <div className="live-galaxy-bg-clip">
              <GalaxyAuroraBg variant="card" />
            </div>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <p
                  data-testid="bt-compare-verdict-sentence"
                  aria-live="polite"
                  className="text-[20px] font-extrabold text-[#5C3D2E] m-0 leading-snug"
                >
                  {sentence}
                </p>
                {learnedSince && learnedSince.trim().length > 0 && (
                  <p className="text-[16px] font-semibold text-[#5C3D2E] m-0">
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
                  className="px-3 py-0.5 rounded-full bg-[#F7E2A0] border-2 border-[#8B5E3C] text-[16px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1.5 shrink-0"
                >
                  <AlertTriangle className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                  <span>Day already known</span>
                </span>
              )}
            </div>

            {/* 3 Big Labelled Tiles in one row (each ~88px tall, 32px bold value, 16px caption) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {tiles.map((tile, tileIdx) => {
                const isPinned = pinnedTipKey === tile.key;
                const isTipOpen = isPinned || hoveredTipKey === tile.key;
                const tooltipId = `bt-compare-tooltip-${tile.key}`;
                return (
                  <div
                    key={tile.key}
                    data-testid={`bt-compare-tile-${tile.key}`}
                    data-tone={tile.tone}
                    style={{ animationDelay: `${tileIdx * 40}ms` }}
                    className={`compare-stagger-in relative min-h-[84px] px-3 py-2.5 rounded-2xl border-2 flex flex-col justify-between gap-1 ${tileSurfaceClass(tile.tone)}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E] leading-tight">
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
                        className="no-scale-active w-[32px] h-[32px] rounded-full bg-[#FFFDF7] hover:bg-[#E2DCEB] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer shrink-0 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5C3D2E]"
                      >
                        <Info className="w-4 h-4" />
                      </button>
                    </div>

                    <div
                      className={`font-heading font-bold tabular-nums leading-tight ${
                        tile.value.length > 14 ? 'text-[22px]' : 'text-[32px] leading-none'
                      } ${tileValueClass(tile.tone)}`}
                    >
                      {tile.value}
                    </div>

                    <div className="text-[16px] font-bold text-[#5C3D2E] leading-snug">
                      {tile.detail}
                    </div>

                    {isTipOpen && (
                      <div
                        id={tooltipId}
                        role="tooltip"
                        data-testid={`bt-compare-tooltip-${tile.key}`}
                        style={{ zIndex: Z_INDEX.popover }}
                        className="overlay-popover-surface absolute right-2 top-11 w-[280px] max-w-[calc(100vw-32px)] p-3 text-[16px] font-bold text-[#5C3D2E] leading-snug"
                      >
                        {tile.tooltip}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* PHASE 2b: Neutral 16px per-trade line when both sides traded and counts differ */}
            {perTradeLine && (
              <p
                data-testid="bt-compare-per-trade-line"
                className="px-3 py-1.5 rounded-xl bg-[#F0DED4]/75 border border-[#8B5E3C]/60 text-[16px] font-bold text-[#5C3D2E] m-0 leading-snug"
              >
                {perTradeLine}
              </p>
            )}
          </div>

          {/* RIGHT (~40% on >= 1280px): WHY THE GAP card (olive header, max 4 bullets, 16px, up to 2 lines each) */}
          <aside
            data-testid="bt-compare-why-gap"
            aria-label="Why the gap"
            className="paper-sheet flex flex-col overflow-hidden"
          >
            <div className="min-h-[42px] px-4 py-2 bg-[#E8E0A9] border-b-2 border-[#8B5E3C] flex items-center gap-2 shrink-0">
              <Lightbulb className="w-5 h-5 text-[#5C3D2E] shrink-0" />
              <h3 className="font-heading text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
                WHY THE GAP
              </h3>
            </div>
            <div className="px-4 py-3 flex-1 flex flex-col justify-center gap-2">
              {whyGapBullets.length > 0 ? (
                <ul className="m-0 p-0 space-y-1.5 list-none">
                  {whyGapBullets.slice(0, 4).map((bullet, i) => (
                    <li
                      key={i}
                      style={{ animationDelay: `${i * 45}ms` }}
                      className="compare-stagger-in flex items-start gap-2.5 text-[16px] font-bold text-[#5C3D2E] leading-snug"
                    >
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-full bg-[#8B5E3C] mt-2 shrink-0"
                      />
                      <span className="line-clamp-2">{bullet}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[16px] font-bold text-[#8B5E3C] m-0">
                  Neither side has trades to compare on this day.
                </p>
              )}

              {whyGapFootnote && (
                <p
                  data-testid="bt-compare-why-gap-footnote"
                  className="text-[16px] font-semibold text-[#8B5E3C] m-0 leading-snug pt-0.5"
                >
                  {whyGapFootnote}
                </p>
              )}
            </div>
          </aside>
        </section>
      );
    }
  );

CompareVerdictStrip.displayName = 'CompareVerdictStrip';
