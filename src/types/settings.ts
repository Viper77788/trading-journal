export type InactivityTimeoutOption = 0 | 15 | 30 | 60;

export interface WeeklyReflectionEntry {
  wentWell: string;
  lesson: string;
  nextRule: string;
  updatedAt: string;
}

export interface BacktestSettings {
  accountSize: number; // default $25,000 (separate from real account)
  defaultRiskPct: number; // default 1.0%
  setups: string[]; // kept in storage for backwards compatibility
  lastPair: string; // default 'XAUUSD'
  lastDate?: string; // last selected market date in BACKTEST
  lastSession?: 'London' | 'NY' | 'Asia'; // remembered last session
  lastSetup?: string;
  lastRiskPct?: number;
  lastBackupAt?: string; // ISO timestamp of last backtest JSON/ZIP backup
  managementTags?: string[]; // custom user-added risk-management tags
}

export const DEFAULT_BACKTEST_SETTINGS: BacktestSettings = {
  accountSize: 25000,
  defaultRiskPct: 1,
  setups: [
    'Liquidity Sweep + BOS',
    'London Open Breakout',
    'NY Session Pullback',
    'FVG Retest',
    'Order Block Rejection',
  ],
  lastPair: 'XAUUSD',
  lastSession: 'London',
  lastSetup: 'Liquidity Sweep + BOS',
  lastRiskPct: 1,
};

export interface AccountProfile {
  id: string;
  label: string;
  size: number;
  riskPct: number;
}

export interface AccountSnapshot {
  profileId?: string;
  label: string;
  size: number;
  riskPct: number;
}

export interface AccountProfilesBucket {
  profiles: AccountProfile[];
  activeId: string;
}

export type TradingMode = 'live' | 'demo';
export type AnalyticsModeView = 'active' | 'live' | 'demo' | 'all';

export interface TradingModeSettings {
  active: TradingMode;
  analyticsView: AnalyticsModeView;
}

export interface AccountsConfig {
  live: AccountProfilesBucket;
  demo?: AccountProfilesBucket;
  backtest: AccountProfilesBucket;
  baseline: {
    live: { size: number; riskPct: number };
    demo?: { size: number; riskPct: number };
    backtest: { size: number; riskPct: number };
  };
}

export type LiveThemeStyle = 'calm' | 'aurora';
export type LiveThemeStrength = 'soft' | 'medium' | 'rich';

export interface UiSettings {
  liveTheme?: boolean; // default false (OFF = classic look)
  liveStyle?: LiveThemeStyle; // default 'aurora'
  liveStrength?: LiveThemeStrength; // default 'medium'
}

export interface AccountSettings {
  accountSize: number; // default $25,000 (mirrored to active live profile)
  maxRiskPercent: number; // default 1.0% (mirrored to active live profile)
  maxTradesPerDay: number; // default 3
  theme: 'dark' | 'light';
  showPrintButton?: boolean; // default false (OFF)
  inactivityTimeoutMinutes?: InactivityTimeoutOption; // default 30 (minutes; 0 = Off)
  weeklyReviews?: Record<string, WeeklyReflectionEntry>;
  backtestSettings?: BacktestSettings;
  accounts?: AccountsConfig;
  tradingMode?: TradingModeSettings;
  ui?: UiSettings;
}

export const DEFAULT_ACCOUNT_SETTINGS: AccountSettings = {
  accountSize: 25000,
  maxRiskPercent: 1.0,
  maxTradesPerDay: 3,
  theme: 'dark',
  showPrintButton: false,
  inactivityTimeoutMinutes: 30,
  weeklyReviews: {},
  backtestSettings: DEFAULT_BACKTEST_SETTINGS,
  tradingMode: {
    active: 'live',
    analyticsView: 'active',
  },
  ui: {
    liveTheme: false,
    liveStyle: 'aurora',
    liveStrength: 'medium',
  },
};

export function isLiveThemeEnabled(
  settings?: Partial<AccountSettings> | null
): boolean {
  return Boolean(settings?.ui?.liveTheme);
}

export function getLiveThemeStyle(
  settings?: Partial<AccountSettings> | null
): LiveThemeStyle {
  return settings?.ui?.liveStyle === 'calm' ? 'calm' : 'aurora';
}

export function getLiveThemeStrength(
  settings?: Partial<AccountSettings> | null
): LiveThemeStrength {
  const s = settings?.ui?.liveStrength;
  if (s === 'soft' || s === 'rich' || s === 'medium') return s;
  return 'medium';
}

export type ProjectionPeriod = '1m' | '3m' | '6m' | '1y' | 'custom';

export interface CalculatorSettings {
  startingBalance: number;
  riskPercent: number;
  winRate: number;
  rewardToRisk: number;
  tradesPerDay: number;
  tradingDaysPerWeek: number;
  period: ProjectionPeriod;
  customMonths: number;
  monthlyDepositOrWithdrawal: number; // positive = deposit, negative = withdrawal
  compounding: boolean;
  commissionPerTrade: number;
  targetMilestone: number;
}

export const DEFAULT_CALCULATOR_SETTINGS: CalculatorSettings = {
  startingBalance: 25000,
  riskPercent: 1.0,
  winRate: 50,
  rewardToRisk: 2.0,
  tradesPerDay: 3,
  tradingDaysPerWeek: 5,
  period: '6m',
  customMonths: 6,
  monthlyDepositOrWithdrawal: 0,
  compounding: true,
  commissionPerTrade: 2.5,
  targetMilestone: 50000,
};
