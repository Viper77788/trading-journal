import { DayRecord } from '../types/day';
import { BacktestAttempt, BacktestRecord } from '../types/backtest';
import {
  AccountProfile,
  AccountProfilesBucket,
  AccountSettings,
  AccountSnapshot,
  AccountsConfig,
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_BACKTEST_SETTINGS,
} from '../types/settings';
import { getActiveMode, getDayMode } from './tradingMode';

export const ACCOUNT_PRESET_SIZES = [10000, 25000, 50000, 100000] as const;
export const DEFAULT_DEMO_ACCOUNT_SIZE = 10000;
export const DEFAULT_DEMO_RISK_PCT = 1.0;

export interface NormalizedAccountsConfig extends AccountsConfig {
  demo: AccountProfilesBucket;
  baseline: {
    live: { size: number; riskPct: number };
    demo: { size: number; riskPct: number };
    backtest: { size: number; riskPct: number };
  };
}

export interface ResolvedAccount {
  profileId?: string;
  label: string;
  size: number;
  riskPct: number;
  capDollars: number;
  oneR: number;
  source: 'snapshot' | 'baseline' | 'active';
  isLocked: boolean;
}

function round2(val: number): number {
  const n = Math.round((Number(val) || 0) * 100) / 100;
  return Object.is(n, -0) || Math.abs(n) < 0.005 ? 0 : n;
}

function sanitizeSize(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 100 ? Math.round(n * 100) / 100 : fallback;
}

function sanitizeRiskPct(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0.05 && n <= 100
    ? Math.round(n * 100) / 100
    : fallback;
}

export function computeOneR(size: number, riskPct: number): number {
  return round2((sanitizeSize(size, 0) * sanitizeRiskPct(riskPct, 0)) / 100);
}

export function formatAccountSizeShort(size: number): string {
  const rounded = Math.round(Number(size) || 0);
  return `$${rounded.toLocaleString('en-US')}`;
}

export function formatAccountDollarsCompact(dollars: number): string {
  const r = round2(dollars);
  if (Math.abs(r - Math.round(r)) < 0.005) {
    return `$${Math.round(r).toLocaleString('en-US')}`;
  }
  return `$${r.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Returns a normalized AccountsConfig from settings without mutating existing baseline.
 * Baseline is captured ONCE from the user's original scalar settings (e.g. live 25000/1%,
 * backtest 10000/1%) and never overwritten thereafter.
 */
export function ensureAccountsConfig(
  settings: AccountSettings | null | undefined
): NormalizedAccountsConfig {
  const s = settings || DEFAULT_ACCOUNT_SETTINGS;
  const bt = {
    ...DEFAULT_BACKTEST_SETTINGS,
    ...(s.backtestSettings || {}),
  };

  const scalarLiveSize = sanitizeSize(s.accountSize, 25000);
  const scalarLiveRisk = sanitizeRiskPct(s.maxRiskPercent, 1.0);
  const scalarBtSize = sanitizeSize(bt.accountSize, 10000);
  const scalarBtRisk = sanitizeRiskPct(bt.defaultRiskPct, 1.0);

  const existing = s.accounts;

  const baseline = {
    live: {
      size: sanitizeSize(existing?.baseline?.live?.size, scalarLiveSize),
      riskPct: sanitizeRiskPct(existing?.baseline?.live?.riskPct, scalarLiveRisk),
    },
    demo: {
      size: sanitizeSize(
        existing?.baseline?.demo?.size,
        DEFAULT_DEMO_ACCOUNT_SIZE
      ),
      riskPct: sanitizeRiskPct(
        existing?.baseline?.demo?.riskPct,
        DEFAULT_DEMO_RISK_PCT
      ),
    },
    backtest: {
      size: sanitizeSize(existing?.baseline?.backtest?.size, scalarBtSize),
      riskPct: sanitizeRiskPct(
        existing?.baseline?.backtest?.riskPct,
        scalarBtRisk
      ),
    },
  };

  const rawLiveProfiles = Array.isArray(existing?.live?.profiles)
    ? existing!.live.profiles
        .filter((p) => p && typeof p.id === 'string' && p.id.trim().length > 0)
        .map((p) => ({
          id: p.id,
          label: typeof p.label === 'string' ? p.label : '',
          size: sanitizeSize(p.size, scalarLiveSize),
          riskPct: sanitizeRiskPct(p.riskPct, scalarLiveRisk),
        }))
    : [];

  const liveProfiles: AccountProfile[] =
    rawLiveProfiles.length > 0
      ? rawLiveProfiles
      : [
          {
            id: 'live-default',
            label: '',
            size: scalarLiveSize,
            riskPct: scalarLiveRisk,
          },
        ];

  const liveActiveId =
    existing?.live?.activeId &&
    liveProfiles.some((p) => p.id === existing.live.activeId)
      ? existing.live.activeId
      : liveProfiles[0].id;

  const rawDemoProfiles = Array.isArray(existing?.demo?.profiles)
    ? existing!.demo!.profiles
        .filter((p) => p && typeof p.id === 'string' && p.id.trim().length > 0)
        .map((p) => ({
          id: p.id,
          label: typeof p.label === 'string' ? p.label : '',
          size: sanitizeSize(p.size, DEFAULT_DEMO_ACCOUNT_SIZE),
          riskPct: sanitizeRiskPct(p.riskPct, DEFAULT_DEMO_RISK_PCT),
        }))
    : [];

  const demoProfiles: AccountProfile[] =
    rawDemoProfiles.length > 0
      ? rawDemoProfiles
      : [
          {
            id: 'demo-default',
            label: 'Demo',
            size: DEFAULT_DEMO_ACCOUNT_SIZE,
            riskPct: DEFAULT_DEMO_RISK_PCT,
          },
        ];

  const demoActiveId =
    existing?.demo?.activeId &&
    demoProfiles.some((p) => p.id === existing.demo!.activeId)
      ? existing.demo!.activeId
      : demoProfiles[0].id;

  const rawBtProfiles = Array.isArray(existing?.backtest?.profiles)
    ? existing!.backtest.profiles
        .filter((p) => p && typeof p.id === 'string' && p.id.trim().length > 0)
        .map((p) => ({
          id: p.id,
          label: typeof p.label === 'string' ? p.label : '',
          size: sanitizeSize(p.size, scalarBtSize),
          riskPct: sanitizeRiskPct(p.riskPct, scalarBtRisk),
        }))
    : [];

  const btProfiles: AccountProfile[] =
    rawBtProfiles.length > 0
      ? rawBtProfiles
      : [
          {
            id: 'bt-default',
            label: '',
            size: scalarBtSize,
            riskPct: scalarBtRisk,
          },
        ];

  const btActiveId =
    existing?.backtest?.activeId &&
    btProfiles.some((p) => p.id === existing.backtest.activeId)
      ? existing.backtest.activeId
      : btProfiles[0].id;

  return {
    live: {
      profiles: liveProfiles,
      activeId: liveActiveId,
    },
    demo: {
      profiles: demoProfiles,
      activeId: demoActiveId,
    },
    backtest: {
      profiles: btProfiles,
      activeId: btActiveId,
    },
    baseline,
  };
}

export function getActiveAccountProfile(
  settings: AccountSettings | null | undefined,
  kind: 'live' | 'demo' | 'backtest'
): AccountProfile {
  const cfg = ensureAccountsConfig(settings);
  const bucket = cfg[kind];
  return (
    bucket.profiles.find((p) => p.id === bucket.activeId) || bucket.profiles[0]
  );
}

export function makeSnapshotFromProfile(profile: AccountProfile): AccountSnapshot {
  return {
    profileId: profile.id,
    label: (profile.label || '').trim(),
    size: profile.size,
    riskPct: profile.riskPct,
  };
}

/**
 * SINGLE SOURCE OF TRUTH for resolving which account a DayRecord uses:
 * 1. Explicit `day.accountSnapshot` (locked on first trade or changed for this day only)
 * 2. Old traded days without a snapshot -> `settings.accounts.baseline[dayMode]` (never shifts when active account or mode changes!)
 * 3. Empty days with 0 trades -> currently active profile for the day's mode (or active trading mode if unset)
 */
export function getAccountForDay(
  day: DayRecord | undefined | null,
  settings: AccountSettings
): ResolvedAccount {
  const cfg = ensureAccountsConfig(settings);
  const hasTrades = Boolean(day && (day.trades?.length || 0) > 0);
  const dayMode: 'live' | 'demo' = hasTrades
    ? getDayMode(day)
    : day?.mode === 'demo' || day?.mode === 'live'
      ? day.mode
      : getActiveMode(settings);
  const modeBaseline = cfg.baseline[dayMode];

  if (
    day?.accountSnapshot &&
    Number.isFinite(day.accountSnapshot.size) &&
    day.accountSnapshot.size > 0
  ) {
    const size = sanitizeSize(day.accountSnapshot.size, modeBaseline.size);
    const riskPct = sanitizeRiskPct(
      day.accountSnapshot.riskPct,
      modeBaseline.riskPct
    );
    const oneR = computeOneR(size, riskPct);
    return {
      profileId: day.accountSnapshot.profileId,
      label: (day.accountSnapshot.label || '').trim(),
      size,
      riskPct,
      capDollars: oneR,
      oneR,
      source: 'snapshot',
      isLocked: hasTrades,
    };
  }

  if (hasTrades) {
    const size = modeBaseline.size;
    const riskPct = modeBaseline.riskPct;
    const oneR = computeOneR(size, riskPct);
    return {
      label: '',
      size,
      riskPct,
      capDollars: oneR,
      oneR,
      source: 'baseline',
      isLocked: true,
    };
  }

  const active = getActiveAccountProfile(settings, dayMode);
  const oneR = computeOneR(active.size, active.riskPct);
  return {
    profileId: active.id,
    label: (active.label || '').trim(),
    size: active.size,
    riskPct: active.riskPct,
    capDollars: oneR,
    oneR,
    source: 'active',
    isLocked: false,
  };
}

function isBacktestRecord(
  val: BacktestRecord | BacktestAttempt
): val is BacktestRecord {
  return 'data' in val && Boolean(val.data && Array.isArray(val.data.attempts));
}

/**
 * SINGLE SOURCE OF TRUTH for resolving which practice account a BacktestRecord or BacktestAttempt uses:
 * 1. Explicit `attempt.accountSnapshot` (locked on first trade)
 * 2. Old backtest attempt/record with trades and no snapshot -> `settings.accounts.baseline.backtest`
 * 3. Empty/new backtest replay -> currently active backtest profile
 */
export function getAccountForBacktest(
  recordOrAttempt: BacktestRecord | BacktestAttempt | undefined | null,
  settings: AccountSettings
): ResolvedAccount {
  const cfg = ensureAccountsConfig(settings);

  let targetAttempt: BacktestAttempt | undefined;
  let hasTrades = false;

  if (recordOrAttempt) {
    if (isBacktestRecord(recordOrAttempt)) {
      const attempts = recordOrAttempt.data?.attempts || [];
      targetAttempt =
        attempts.find((a) => a.accountSnapshot && a.accountSnapshot.size > 0) ||
        attempts[attempts.length - 1];
      hasTrades = attempts.some((a) => (a.trades?.length || 0) > 0);
    } else {
      targetAttempt = recordOrAttempt;
      hasTrades = (recordOrAttempt.trades?.length || 0) > 0;
    }
  }

  if (
    targetAttempt?.accountSnapshot &&
    Number.isFinite(targetAttempt.accountSnapshot.size) &&
    targetAttempt.accountSnapshot.size > 0
  ) {
    const size = sanitizeSize(
      targetAttempt.accountSnapshot.size,
      cfg.baseline.backtest.size
    );
    const riskPct = sanitizeRiskPct(
      targetAttempt.accountSnapshot.riskPct,
      cfg.baseline.backtest.riskPct
    );
    const oneR = computeOneR(size, riskPct);
    return {
      profileId: targetAttempt.accountSnapshot.profileId,
      label: (targetAttempt.accountSnapshot.label || '').trim(),
      size,
      riskPct,
      capDollars: oneR,
      oneR,
      source: 'snapshot',
      isLocked: hasTrades,
    };
  }

  if (hasTrades) {
    const size = cfg.baseline.backtest.size;
    const riskPct = cfg.baseline.backtest.riskPct;
    const oneR = computeOneR(size, riskPct);
    return {
      label: '',
      size,
      riskPct,
      capDollars: oneR,
      oneR,
      source: 'baseline',
      isLocked: true,
    };
  }

  const active = getActiveAccountProfile(settings, 'backtest');
  const oneR = computeOneR(active.size, active.riskPct);
  return {
    profileId: active.id,
    label: (active.label || '').trim(),
    size: active.size,
    riskPct: active.riskPct,
    capDollars: oneR,
    oneR,
    source: 'active',
    isLocked: false,
  };
}

/**
 * Builds an AccountSettings patch that saves `nextAccounts` AND mirrors the active
 * live/backtest profiles back to legacy scalar fields (`accountSize`, `maxRiskPercent`,
 * `backtestSettings.accountSize`, `backtestSettings.defaultRiskPct`) so every screen
 * stays backward-compatible.
 */
export function buildSettingsPatchWithAccounts(
  currentSettings: AccountSettings,
  nextAccounts: AccountsConfig
): Partial<AccountSettings> {
  const activeLive =
    nextAccounts.live.profiles.find(
      (p) => p.id === nextAccounts.live.activeId
    ) || nextAccounts.live.profiles[0];
  const activeBt =
    nextAccounts.backtest.profiles.find(
      (p) => p.id === nextAccounts.backtest.activeId
    ) || nextAccounts.backtest.profiles[0];

  const currentBt = {
    ...DEFAULT_BACKTEST_SETTINGS,
    ...(currentSettings.backtestSettings || {}),
  };

  return {
    accountSize: activeLive.size,
    maxRiskPercent: activeLive.riskPct,
    backtestSettings: {
      ...currentBt,
      accountSize: activeBt.size,
      defaultRiskPct: activeBt.riskPct,
    },
    accounts: nextAccounts,
  };
}

export function formatAccountChipLabel(acc: ResolvedAccount): string {
  const sizeStr = formatAccountSizeShort(acc.size);
  const capStr = formatAccountDollarsCompact(acc.capDollars);
  if (acc.label) {
    return `${acc.label} (${sizeStr}) · Max risk ${capStr}`;
  }
  return `Account ${sizeStr} · Max risk ${capStr}`;
}
