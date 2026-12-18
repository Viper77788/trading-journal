import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Sparkles,
  TrendingUp,
  Lightbulb,
  Lock,
  Clock,
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { AccountSettings } from '../types/settings';
import {
  DetectedPattern,
  PatternConfidence,
  findTradingPatterns,
} from '../utils/patternFinder';
import {
  formatCompactCurrency,
  formatRMultiple,
} from '../utils/formatters';
import {
  getAnalyticsViewLabel,
  resolveAnalyticsMode,
} from '../utils/tradingMode';

interface PatternsTabProps {
  daysMap: Record<string, DayRecord>;
  settings: AccountSettings;
  onJumpToTimeDay?: () => void;
  onOpenSettings?: () => void;
}

function getConfidenceLabel(c: PatternConfidence): string {
  if (c === 'good') return 'Good confidence (20+)';
  if (c === 'medium') return 'Medium confidence (10–19)';
  return 'Low confidence (5–9)';
}

function getSeverityStyle(severity: DetectedPattern['severity']): {
  barBg: string;
  barText: string;
  cardBorder: string;
  icon: React.ElementType;
  badgeText: string;
} {
  if (severity === 'leak') {
    return {
      barBg: 'bg-[#F8D0CC]',
      barText: 'text-[#9B2C20]',
      cardBorder: 'border-[#8B5E3C]',
      icon: AlertTriangle,
      badgeText: 'LEAK',
    };
  }
  if (severity === 'strength') {
    return {
      barBg: 'bg-[#BFE3C0]',
      barText: 'text-[#2F6B3A]',
      cardBorder: 'border-[#8B5E3C]',
      icon: TrendingUp,
      badgeText: 'STRENGTH',
    };
  }
  return {
    barBg: 'bg-[#DCEEF2]',
    barText: 'text-[#5C3D2E]',
    cardBorder: 'border-[#8B5E3C]',
    icon: Lightbulb,
    badgeText: 'INSIGHT',
  };
}

export const PatternsTab: React.FC<PatternsTabProps> = React.memo(
  ({ daysMap, settings, onJumpToTimeDay, onOpenSettings }) => {
    const result = useMemo(
      () => findTradingPatterns(daysMap, settings),
      [daysMap, settings]
    );
    const analyticsMode = resolveAnalyticsMode(settings);
    const analyticsLabel = getAnalyticsViewLabel(analyticsMode);
    const progressPct = Math.min(
      100,
      Math.round((result.totalTrades / result.unlockTarget) * 100)
    );

    return (
      <div
        data-testid="history-patterns-tab"
        className="paper-sheet p-3 sm:p-4 h-full min-h-0 flex flex-col gap-3 panel-scroll"
      >
        {/* Top Header */}
        <div className="px-3.5 py-2 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#5C3D2E] shrink-0" />
            <h3 className="font-heading text-[17px] sm:text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
              PATTERN FINDER
            </h3>
          </div>
          <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#5C3D2E]">
            <span
              data-testid="patterns-analytics-view-badge"
              className="px-2.5 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] font-extrabold"
            >
              View: {analyticsLabel} ({result.totalTrades} trades)
            </span>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="no-scale-active underline text-[13.5px] font-extrabold text-[#5C3D2E] cursor-pointer"
              >
                Change in Settings
              </button>
            )}
          </div>
        </div>

        {/* Locked Progress Card (< 30 trades) */}
        {result.locked ? (
          <div
            data-testid="patterns-locked-card"
            className="flex-1 flex flex-col items-center justify-center p-6 sm:p-8 rounded-2xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-center gap-3.5"
          >
            <div className="w-12 h-12 rounded-2xl bg-[#E2DCEB] border-2 border-[#8B5E3C] flex items-center justify-center live-empty-float">
              <Lock className="w-6 h-6 text-[#5C3D2E]" />
            </div>
            <div className="space-y-1 max-w-[480px]">
              <h4
                data-testid="patterns-progress-heading"
                className="font-heading text-[20px] sm:text-[22px] font-bold uppercase text-[#5C3D2E] m-0 tabular-nums"
              >
                {result.totalTrades} / {result.unlockTarget} trades - patterns
                unlock at {result.unlockTarget}
              </h4>
              <p className="text-[16px] font-semibold text-[#5C3D2E] m-0">
                Patterns stay locked until you have at least 30 trades in this
                view so small-sample noise does not mislead you.
              </p>
            </div>

            <div className="w-full max-w-[380px] space-y-1.5">
              <div
                role="progressbar"
                aria-valuenow={result.totalTrades}
                aria-valuemin={0}
                aria-valuemax={result.unlockTarget}
                aria-label="Trades logged toward Pattern Finder unlock"
                className="w-full h-4 rounded-full bg-[#FFFDF7] border-2 border-[#8B5E3C] overflow-hidden"
              >
                <div
                  className="h-full bg-[#BFE3C0] live-bar-scalex"
                  style={{
                    transform: `scaleX(${Math.max(0.02, progressPct / 100)})`,
                    transformOrigin: 'left center',
                  }}
                />
              </div>
              <div className="text-[13.5px] font-extrabold text-[#8B5E3C] tabular-nums">
                {Math.max(0, result.unlockTarget - result.totalTrades)} more{' '}
                {result.unlockTarget - result.totalTrades === 1
                  ? 'trade'
                  : 'trades'}{' '}
                needed in {analyticsLabel} view
              </div>
            </div>
          </div>
        ) : result.patterns.length === 0 ? (
          <div
            data-testid="patterns-none-detected"
            className="flex-1 flex flex-col items-center justify-center p-8 rounded-2xl bg-[#FFFBF2] border-2 border-dashed border-[#8B5E3C]/60 text-center gap-2"
          >
            <Lightbulb className="w-9 h-9 text-[#8B5E3C] live-empty-float" />
            <h4 className="font-heading text-[19px] font-bold uppercase text-[#5C3D2E] m-0">
              No strong patterns stand out yet
            </h4>
            <p className="text-[16px] font-semibold text-[#5C3D2E] max-w-[460px] m-0">
              Your results are fairly balanced across buckets so far, or
              individual buckets still have fewer than 5 trades each. Keep
              logging entry times, mistakes, and feelings to reveal deeper
              habits.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 live-stagger-group">
            {result.patterns.map((pattern) => {
              const sty = getSeverityStyle(pattern.severity);
              const Icon = sty.icon;
              const signedDollar = `${pattern.evidence.netDollar > 0 ? '+' : ''}${formatCompactCurrency(pattern.evidence.netDollar)}`;
              return (
                <article
                  key={pattern.id}
                  data-testid={`pattern-card-${pattern.id}`}
                  data-severity={pattern.severity}
                  className={`pattern-insight-card rounded-xl border-2 ${sty.cardBorder} bg-[#FFFDF7] overflow-hidden flex flex-col`}
                >
                  <div
                    className={`px-3.5 py-2 ${sty.barBg} border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${sty.barText}`} />
                      <h4
                        className={`font-heading text-[16px] font-bold leading-snug m-0 ${sty.barText}`}
                      >
                        {pattern.title}
                      </h4>
                    </div>
                    <span
                      data-testid={`pattern-confidence-${pattern.id}`}
                      data-confidence={pattern.confidence}
                      className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[12px] font-extrabold text-[#5C3D2E] shrink-0"
                    >
                      {getConfidenceLabel(pattern.confidence)}
                    </span>
                  </div>

                  <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-2.5">
                      <p className="text-[16px] font-bold text-[#5C3D2E] m-0 leading-snug">
                        {pattern.summary}
                      </p>

                      {/* Evidence Chips */}
                      <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#F0DED4] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]">
                          {pattern.evidence.trades} trades
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]">
                          {Math.round(pattern.evidence.winRate)}% WR
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-[#FFFBF2] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E]">
                          Avg {formatRMultiple(pattern.evidence.avgR)}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full border border-[#8B5E3C] text-[13px] font-extrabold ${
                            pattern.evidence.netR >= 0
                              ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                              : 'bg-[#F5B8B0] text-[#9B2C20]'
                          }`}
                        >
                          Net {formatRMultiple(pattern.evidence.netR)} (
                          {signedDollar})
                        </span>
                      </div>
                    </div>

                    {/* Suggestion + Optional Time & Day Jump */}
                    <div className="pt-2 border-t border-dotted border-[#8B5E3C]/50 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[14.5px] font-bold text-[#8B5E3C] m-0 flex-1 min-w-[180px]">
                        Tip: {pattern.suggestion}
                      </p>
                      {pattern.isTimeBased && onJumpToTimeDay && (
                        <button
                          type="button"
                          onClick={onJumpToTimeDay}
                          className="touch-btn h-[34px] px-3 rounded-lg bg-[#F2D29B] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>View in TIME &amp; DAY</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Honesty Note */}
        <p
          data-testid="patterns-honesty-note"
          className="text-[13.5px] font-bold text-[#8B5E3C] m-0 pt-1 shrink-0"
        >
          Based only on your logged trades in the current analytics view (Live /
          Demo / Both). Rules-based summary — not predictions or guarantees.
        </p>
      </div>
    );
  }
);

PatternsTab.displayName = 'PatternsTab';
export default PatternsTab;
