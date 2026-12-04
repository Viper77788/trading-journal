import {
  MistakeTag,
  TradeChartAttachment,
  TradingSession,
} from './trade';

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
