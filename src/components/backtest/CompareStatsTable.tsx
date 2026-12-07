import React from 'react';
import {
  CompareSideModel,
  CompareStatRow,
  CompareTone,
} from '../../utils/compareEngine';

interface CompareStatsTableProps {
  sideA: CompareSideModel;
  sideB: CompareSideModel;
  rows: CompareStatRow[];
  tintA: 'lavender' | 'peach' | 'blue';
  tintB: 'lavender' | 'peach' | 'blue';
}

function headerBg(tint: 'lavender' | 'peach' | 'blue'): string {
  if (tint === 'peach') return 'bg-[#F2D29B]';
  if (tint === 'blue') return 'bg-[#DCEEF2]';
  return 'bg-[#E2DCEB]';
}

function barBg(tint: 'lavender' | 'peach' | 'blue'): string {
  if (tint === 'peach') return 'bg-[#F2D29B]';
  if (tint === 'blue') return 'bg-[#DCEEF2]';
  return 'bg-[#E2DCEB]';
}

function diffPillClass(tone: CompareTone): string {
  if (tone === 'good') {
    return 'bg-[#BFE3C0] border-[#2F6B3A] text-[#14532d]';
  }
  if (tone === 'bad') {
    return 'bg-[#F5B8B0] border-[#9B2C20] text-[#7f1d1d]';
  }
  if (tone === 'equal') {
    return 'bg-[#F0DED4] border-[#8B5E3C] text-[#5C3D2E]';
  }
  return 'bg-[#FFFBF2] border-[#8B5E3C]/70 text-[#5C3D2E]';
}

export const CompareStatsTable: React.FC<CompareStatsTableProps> = React.memo(
  ({ sideA, sideB, rows, tintA, tintB }) => {
    return (
      <section
        data-testid="bt-compare-stats-table"
        aria-label="Side by side comparison metrics"
        className="paper-sheet overflow-hidden flex flex-col"
      >
        {/* Table Column Header */}
        <div className="grid grid-cols-12 border-b-2 border-[#8B5E3C] text-[13.5px] font-extrabold uppercase text-[#5C3D2E]">
          <div className={`col-span-4 px-2.5 py-2 border-r border-[#8B5E3C]/50 truncate ${headerBg(tintA)}`}>
            A · {sideA.title}
          </div>
          <div className="col-span-4 px-2 py-2 bg-[#FFFBF2] border-r border-[#8B5E3C]/50 text-center">
            Metric &amp; Diff
          </div>
          <div className={`col-span-4 px-2.5 py-2 text-right truncate ${headerBg(tintB)}`}>
            B · {sideB.title}
          </div>
        </div>

        {/* Aligned Rows */}
        <div className="divide-y divide-[#8B5E3C]/30 bg-[#FFFDF7]">
          {rows.map((row) => (
            <div
              key={row.key}
              data-testid={`bt-compare-row-${row.key}`}
              title={row.plainLabel}
              className="grid grid-cols-12 items-center px-2 py-2 gap-1.5 hover:bg-[#FFFBF2] transition-colors"
            >
              {/* Side A Value + Mini Bar */}
              <div className="col-span-4 pr-1 space-y-1 min-w-0">
                <div className="text-[14px] font-extrabold text-[#5C3D2E] tabular-nums leading-snug break-words">
                  {row.valueA}
                </div>
                {row.barPctA !== null && (
                  <div className="h-[6px] w-full rounded-full bg-[#F0DED4]/55 overflow-hidden">
                    <div
                      className={`compare-mini-bar h-full rounded-full border-r border-[#8B5E3C]/60 ${barBg(tintA)}`}
                      style={{
                        transform: `scaleX(${Math.max(0.04, Math.min(1, row.barPctA / 100))})`,
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Center Metric Name + Difference Pill (arrow + word, never color only) */}
              <div className="col-span-4 px-1 text-center space-y-1 min-w-0">
                <div className="text-[12.5px] font-extrabold uppercase text-[#8B5E3C] leading-tight">
                  {row.label}
                </div>
                <div className="flex justify-center">
                  <span
                    data-testid={`bt-compare-diff-${row.key}`}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[12px] font-extrabold tabular-nums whitespace-nowrap ${diffPillClass(row.tone)}`}
                  >
                    <span aria-hidden="true">{row.diffArrow}</span>
                    <span>{row.diffShort}</span>
                  </span>
                </div>
                <div className="text-[11.5px] font-bold text-[#8B5E3C] leading-tight hidden sm:block">
                  {row.plainLabel}
                </div>
              </div>

              {/* Side B Value + Mini Bar */}
              <div className="col-span-4 pl-1 space-y-1 text-right min-w-0">
                <div className="text-[14px] font-extrabold text-[#5C3D2E] tabular-nums leading-snug break-words">
                  {row.valueB}
                </div>
                {row.barPctB !== null && (
                  <div className="h-[6px] w-full rounded-full bg-[#F0DED4]/55 overflow-hidden">
                    <div
                      className={`compare-mini-bar h-full rounded-full border-r border-[#8B5E3C]/60 ${barBg(tintB)}`}
                      style={{
                        transform: `scaleX(${Math.max(0.04, Math.min(1, row.barPctB / 100))})`,
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }
);

CompareStatsTable.displayName = 'CompareStatsTable';
