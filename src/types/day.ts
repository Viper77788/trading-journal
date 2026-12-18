import { TradeEntry } from './trade';
import { AccountSnapshot, TradingMode } from './settings';

export type EmotionTag =
  | 'Patient'
  | 'Impatient'
  | 'FOMO'
  | 'Calm'
  | 'Anxious'
  | 'Overconfident'
  | 'Revenge'
  | 'Focused';

export const EMOTION_TAGS: EmotionTag[] = [
  'Patient',
  'Calm',
  'Focused',
  'Impatient',
  'FOMO',
  'Anxious',
  'Overconfident',
  'Revenge',
];

export interface SessionChecklistState {
  checkedEconomicCalendar: boolean;
  confirmedAllowedWindows: boolean;
  mentalStateCalm: boolean;
}

export interface DailyAuditState {
  stuckToMaxTrades: boolean | null; // null = use auto-suggestion
  respectedRiskCap: boolean | null;
  executedInAllowedWindows: boolean | null;
  emotions: EmotionTag[];
  customEmotion: string;
  keyLesson: string;
  savedAt?: string;
}

export interface DayRecord {
  date: string; // YYYY-MM-DD
  mode?: TradingMode; // missing means 'live' (backward compatible)
  modeUpdatedAt?: string; // set only on explicit reclassification in Settings
  checklist: SessionChecklistState;
  trades: TradeEntry[];
  audit: DailyAuditState;
  maxTradesSnapshot?: number;
  checklistSnapshotAtFirstTrade?: number;
  accountSnapshot?: AccountSnapshot;
  deletedTradeIds?: Record<string, string>; // tradeId -> deletedAt ISO timestamp
  checklistUpdatedAt?: string;
  auditUpdatedAt?: string;
  updatedAt: string;
}
