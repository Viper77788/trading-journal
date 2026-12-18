import { DayRecord } from '../types/day';
import {
  AccountSettings,
  AnalyticsModeView,
  TradingMode,
} from '../types/settings';

export type ResolvedAnalyticsMode = 'live' | 'demo' | 'all';

/**
 * Returns the user's currently active trading mode ('live' | 'demo').
 * Defaults to 'live' for old settings rows without tradingMode.
 */
export function getActiveMode(
  settings?: Partial<AccountSettings> | null
): TradingMode {
  return settings?.tradingMode?.active === 'demo' ? 'demo' : 'live';
}

/**
 * Returns the configured analytics view preference ('active' | 'live' | 'demo' | 'all').
 * Defaults to 'active' for old settings rows.
 */
export function getAnalyticsViewSetting(
  settings?: Partial<AccountSettings> | null
): AnalyticsModeView {
  const raw = settings?.tradingMode?.analyticsView;
  if (raw === 'live' || raw === 'demo' || raw === 'all' || raw === 'active') {
    return raw;
  }
  return 'active';
}

/**
 * Returns a saved day's mode ('live' | 'demo').
 * Missing or unknown mode always means 'live' (full backward compatibility).
 */
export function getDayMode(
  day?: Pick<DayRecord, 'mode'> | null
): TradingMode {
  return day?.mode === 'demo' ? 'demo' : 'live';
}

/**
 * Resolves the effective mode for displaying/editing a day on TODAY:
 * - Days with trades ALWAYS use their own saved mode (missing = 'live').
 * - Empty days with an explicit `day.mode` use that mode.
 * - Empty days without `day.mode` follow the active mode in Settings.
 */
export function getEffectiveDayMode(
  day?: Pick<DayRecord, 'mode' | 'trades'> | null,
  settings?: Partial<AccountSettings> | null
): TradingMode {
  if (day && Array.isArray(day.trades) && day.trades.length > 0) {
    return getDayMode(day);
  }
  if (day?.mode === 'demo' || day?.mode === 'live') {
    return day.mode;
  }
  return getActiveMode(settings);
}

/**
 * Resolves the effective analytics filter ('live' | 'demo' | 'all').
 * When analyticsView is 'active', follows settings.tradingMode.active.
 */
export function resolveAnalyticsMode(
  settings?: Partial<AccountSettings> | null
): ResolvedAnalyticsMode {
  const view = getAnalyticsViewSetting(settings);
  if (view === 'active') {
    return getActiveMode(settings);
  }
  return view;
}

/**
 * Filters a daysMap according to the user's resolved analytics view.
 * Always returns a new record map with the same DayRecord shape.
 */
export function selectDaysForView(
  daysMap: Record<string, DayRecord> | null | undefined,
  settings?: Partial<AccountSettings> | null
): Record<string, DayRecord> {
  const source = daysMap || {};
  const effective = resolveAnalyticsMode(settings);
  if (effective === 'all') {
    return { ...source };
  }

  const filtered: Record<string, DayRecord> = {};
  for (const [dateIso, day] of Object.entries(source)) {
    if (!day) continue;
    if (getDayMode(day) === effective) {
      filtered[dateIso] = day;
    }
  }
  return filtered;
}

export function getAnalyticsViewLabel(mode: ResolvedAnalyticsMode): string {
  if (mode === 'demo') return 'Demo';
  if (mode === 'all') return 'Live + Demo';
  return 'Live';
}
