import {
  MistakeTag,
  TradeChartAttachment,
  TradingSession,
} from './trade';
import { AccountSnapshot } from './settings';

export type BacktestDirection = 'long' | 'short';
export type BacktestSession = 'London' | 'NY' | 'Asia';

export const BACKTEST_SESSIONS: BacktestSession[] = ['London', 'NY', 'Asia'];

export const NO_TRADE_REASONS: string[] = [
  'No setup',
  'Outside my window',
  'Choppy / range',
  'Waiting for confirmation',
  'Too risky',
];

export const NO_MANAGEMENT_TAG = 'No management';
export const NO_MANAGEMENT_DISPLAY_LABEL = 'No management (left it alone)';

export const DEFAULT_MANAGEMENT_TAGS: string[] = [
  'Partial booking',
  'Moved to break-even',
  'Trailed stop',
  'Held to target',
];

export function isNoManagementTag(tag?: string | null): boolean {
  const clean = (tag || '').trim().toLowerCase();
  return (
    clean === 'no management' ||
    clean === 'no management (left it alone)'
  );
}

/**
 * Display-only label formatter for management tags.
 * Never mutates stored IDs; fixes known display typos (e.g. "Mange Risk" -> "Manage Risk")
 * and applies clean capitalisation consistently across chips, bullets, tooltips, and aria-labels.
 */
export function formatManagementTagDisplayLabel(tag?: string | null): string {
  const clean = (tag || '').trim();
  if (!clean) return '';
  if (isNoManagementTag(clean)) return NO_MANAGEMENT_DISPLAY_LABEL;
  const lower = clean.toLowerCase();
  if (lower === 'mange risk' || lower === 'manage risk') {
    return 'Manage Risk';
  }
  const builtIn = DEFAULT_MANAGEMENT_TAGS.find(
    (t) => t.toLowerCase() === lower
  );
  if (builtIn) return builtIn;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function getTradeManagementTags(
  trade: Pick<BacktestTrade, 'management'> | null | undefined
): string[] {
  if (!Array.isArray(trade?.management)) return [];
  const out: string[] = [];
  for (const raw of trade.management) {
    const clean = (raw || '').trim();
    if (!clean) continue;
    const normalized = isNoManagementTag(clean) ? NO_MANAGEMENT_TAG : clean;
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out;
}

export type TradeManagementCategory = 'managed' | 'unmanaged' | 'unrecorded';

export function classifyTradeManagement(
  trade: Pick<BacktestTrade, 'management'> | null | undefined
): TradeManagementCategory {
  const tags = getTradeManagementTags(trade);
  if (tags.length === 0) return 'unrecorded';
  if (tags.some((t) => !isNoManagementTag(t))) return 'managed';
  return 'unmanaged';
}

export function getAllManagementTags(customTags?: string[]): string[] {
  const seen = new Set<string>(DEFAULT_MANAGEMENT_TAGS);
  const combined = [...DEFAULT_MANAGEMENT_TAGS];
  for (const raw of customTags || []) {
    const clean = (raw || '').trim();
    if (!clean || isNoManagementTag(clean) || seen.has(clean)) continue;
    seen.add(clean);
    combined.push(clean);
  }
  return combined;
}

export function isKnownBacktestSession(
  s?: string | null
): s is BacktestSession {
  return s === 'London' || s === 'NY' || s === 'Asia';
}

export function formatBacktestSessionLabel(s?: string | null): string {
  return isKnownBacktestSession(s) ? s : '-';
}

export interface BacktestTrade {
  id: string;
  n: number;
  direction: BacktestDirection;
  setup: string;
  riskPct: number;
  riskUsd: number;
  rResult: number;
  usdResult: number;
  followedPlan: boolean;
  tags: MistakeTag[];
  note: string;
  session?: BacktestSession | TradingSession;
  entryTime?: string;
  exitTime?: string;
  plannedR?: number;
  maxR?: number;
  charts: TradeChartAttachment[];
  reviewNote?: string;
  management?: string[];
  whatIfR?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface BacktestAttempt {
  id: string;
  number: number;
  label: string;
  doneOn: string; // YYYY-MM-DD when the user did this replay
  learnedSince: string;
  dayKnown: boolean; // true automatically for attempt 2+
  trades: BacktestTrade[];
  notes: string;
  noTrade?: boolean;
  noTradeReason?: string;
  noTradeNote?: string;
  accountSnapshot?: AccountSnapshot;
  updatedAt?: string;
}

export function isNoTradeAttempt(
  attempt: Pick<BacktestAttempt, 'noTrade' | 'trades'> | null | undefined
): boolean {
  return Boolean(attempt?.noTrade && (attempt.trades?.length || 0) === 0);
}

export interface BacktestDayData {
  attempts: BacktestAttempt[];
}

export interface BacktestRecord {
  id?: string;
  user_id?: string;
  date: string; // Market date being replayed (YYYY-MM-DD)
  symbol: string; // e.g. XAUUSD
  data: BacktestDayData;
  created_at?: string;
  updated_at?: string;
}

export const COMMON_BACKTEST_PAIRS: string[] = [
  'XAUUSD',
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'NAS100',
  'US30',
  'BTCUSD',
];

export function normalizeBacktestSymbol(raw?: string | null): string {
  const cleaned = (raw || '').trim().toUpperCase().replace(/\s+/g, '');
  return cleaned || 'XAUUSD';
}

export function makeBacktestKey(dateIso: string, symbol: string): string {
  return `${dateIso}::${normalizeBacktestSymbol(symbol)}`;
}

export function createEmptyAttempt(
  number: number,
  doneOnIso: string,
  label?: string,
  learnedSince = ''
): BacktestAttempt {
  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    number,
    label: (label || '').trim() || `Attempt ${number}`,
    doneOn: doneOnIso,
    learnedSince: learnedSince.trim(),
    dayKnown: number >= 2,
    trades: [],
    notes: '',
  };
}

/**
 * True ONLY when an attempt has 0 trades AND no no-trade mark, no notes,
 * no learnedSince, and no custom label. Attempts with any of those fields
 * are never treated as empty.
 */
export function isAttemptTrulyEmpty(
  attempt: BacktestAttempt | null | undefined
): boolean {
  if (!attempt) return false;
  if ((attempt.trades?.length || 0) > 0) return false;
  if (attempt.noTrade) return false;
  if ((attempt.notes || '').trim().length > 0) return false;
  if ((attempt.learnedSince || '').trim().length > 0) return false;
  const trimmedLabel = (attempt.label || '').trim();
  if (trimmedLabel.length > 0 && trimmedLabel !== `Attempt ${attempt.number}`) {
    return false;
  }
  return true;
}
