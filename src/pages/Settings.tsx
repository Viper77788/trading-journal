import React, { useState, useMemo } from 'react';
import {
  Download,
  ShieldCheck,
  Clock,
  Monitor,
  Archive,
  HardDrive,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import { DayRecord } from '../types/day';
import { BacktestRecord } from '../types/backtest';
import {
  AccountSettings,
  BacktestSettings,
  DEFAULT_BACKTEST_SETTINGS,
  InactivityTimeoutOption,
} from '../types/settings';
import {
  calculateChartStorageUsage,
  downloadAllChartImagesZip,
} from '../utils/chartStorage';
import {
  useLayoutMode,
  LayoutPreference,
} from '../hooks/useLayoutMode';
import { TradeChartSlot } from '../types/trade';
import { BacktestImportSummary } from '../hooks/useBacktests';
import { getAppBuildId } from '../utils/backtestDiagnostics';
import { AccountProfileCard } from '../components/AccountProfileCard';
import { BacktestDataAndBackupSection } from '../components/backtest/BacktestDataAndBackupSection';
import { useLive } from '../contexts/LiveThemeContext';
import {
  writeLiveStrengthMirror,
  writeLiveStyleMirror,
  writeLiveThemeMirror,
} from '../utils/liveThemeStorage';
import {
  getLiveThemeStrength,
  getLiveThemeStyle,
  isLiveThemeEnabled,
  LiveThemeStrength,
  LiveThemeStyle,
} from '../types/settings';

interface SettingsPageProps {
  settings: AccountSettings;
  daysMap?: Record<string, DayRecord>;
  backtestsMap?: Record<string, BacktestRecord>;
  userId?: string | null;
  userEmail?: string | null;
  backtestLastSavedAt?: string | null;
  backtestLastError?: string | null;
  backtestQueuedCount?: number;
  onRelinkOrphanChart?: (params: {
    dateIso: string;
    symbol: string;
    attemptId: string;
    tradeId: string;
    slot: TradeChartSlot;
    imagePath: string;
    sizeBytes?: number | null;
  }) => Promise<{ ok: boolean; errorText?: string }>;
  onImportBacktests?: (
    records: BacktestRecord[]
  ) => Promise<BacktestImportSummary>;
  onFlushBacktestQueue?: () => Promise<unknown>;
  onUpdateSettings: (patch: Partial<AccountSettings>) => void;
  onExportJson: () => void;
  onNotify?: (
    title: string,
    type: 'success' | 'warning' | 'error' | 'info'
  ) => void;
}

const TIMEOUT_OPTIONS: Array<{
  value: InactivityTimeoutOption;
  label: string;
}> = [
  { value: 0, label: 'Off' },
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '60 min' },
];

const LAYOUT_OPTIONS: Array<{
  value: LayoutPreference;
  label: string;
}> = [
  { value: 'auto', label: 'Auto' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'tablet', label: 'Tablet' },
];

export const SettingsPage: React.FC<SettingsPageProps> = React.memo(
  ({
    settings,
    daysMap = {},
    backtestsMap = {},
    userId,
    userEmail,
    backtestLastSavedAt,
    backtestLastError,
    backtestQueuedCount = 0,
    onRelinkOrphanChart,
    onImportBacktests,
    onFlushBacktestQueue,
    onUpdateSettings,
    onExportJson,
    onNotify,
  }) => {
    const { layoutPreference, setLayoutPreference, effectiveLayout } =
      useLayoutMode();
    const [isZippingCharts, setIsZippingCharts] = useState(false);

    const backtestSettings: BacktestSettings = {
      ...DEFAULT_BACKTEST_SETTINGS,
      ...(settings.backtestSettings || {}),
      setups:
        settings.backtestSettings?.setups &&
        settings.backtestSettings.setups.length > 0
          ? settings.backtestSettings.setups
          : DEFAULT_BACKTEST_SETTINGS.setups,
    };

    const updateBacktestSettings = (patch: Partial<BacktestSettings>) => {
      onUpdateSettings({
        backtestSettings: {
          ...backtestSettings,
          ...patch,
        },
      });
    };

    const isPrintEnabled = Boolean(settings.showPrintButton);
    const isLiveThemeOn = isLiveThemeEnabled(settings);
    const liveThemeStyle = getLiveThemeStyle(settings);
    const liveThemeStrength = getLiveThemeStrength(settings);
    const { prefersReducedMotion } = useLive();
    const handleToggleLiveTheme = (next: boolean) => {
      writeLiveThemeMirror(next);
      onUpdateSettings({ ui: { liveTheme: next } });
    };
    const handleSelectLiveStyle = (next: LiveThemeStyle) => {
      writeLiveStyleMirror(next);
      onUpdateSettings({ ui: { liveStyle: next } });
    };
    const handleSelectLiveStrength = (next: LiveThemeStrength) => {
      writeLiveStrengthMirror(next);
      onUpdateSettings({ ui: { liveStrength: next } });
    };
    const currentTimeout: InactivityTimeoutOption =
      settings.inactivityTimeoutMinutes !== undefined
        ? settings.inactivityTimeoutMinutes
        : 30;

    const storageSummary = useMemo(
      () => calculateChartStorageUsage(daysMap, backtestsMap),
      [daysMap, backtestsMap]
    );

    const handleDownloadChartsZip = async () => {
      if (isZippingCharts) return;
      if (storageSummary.uploadedCount === 0) {
        onNotify?.('No uploaded chart screenshots found to zip.', 'info');
        return;
      }
      setIsZippingCharts(true);
      try {
        const res = await downloadAllChartImagesZip(daysMap, backtestsMap);
        if (res.count > 0) {
          onNotify?.(
            `Downloaded ${res.count} chart ${res.count === 1 ? 'image' : 'images'} (ZIP)!`,
            'success'
          );
        } else {
          onNotify?.('Could not download chart images right now.', 'warning');
        }
      } catch {
        onNotify?.('Could not build chart images ZIP.', 'error');
      } finally {
        setIsZippingCharts(false);
      }
    };

    return (
      <div
        data-testid="settings-page-root"
        className="paper-sheet p-3.5 sm:p-4 space-y-3 h-full panel-scroll"
      >
        <div className="px-4 py-2 rounded-xl bg-[#E8E0A9] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-[20px] sm:text-[22px] font-bold uppercase text-[#8B5E3C] m-0">
            MY ACCOUNT RULES &amp; BACKUP
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-[15px] font-semibold text-[#5C3D2E]">
            {userEmail && (
              <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] font-bold">
                <ShieldCheck className="w-4 h-4 text-[#2F6B3A]" />
                <span>{userEmail}</span>
              </span>
            )}
            <span>Saved automatically to your private cloud account</span>
          </div>
        </div>

        {/* Compact 2-column layout designed to fit at 1920x1080 / 80% zoom without page scroll */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {/* LEFT COLUMN (7/12): LIVE ACCOUNT + BACKTEST (PRACTICE MODE) */}
          <div className="lg:col-span-7 space-y-3 live-stagger-group">
            <AccountProfileCard
              kind="live"
              settings={settings}
              onUpdateSettings={onUpdateSettings}
            />

            <section
              data-testid="settings-backtest-section"
              className="space-y-2"
            >
              <AccountProfileCard
                kind="backtest"
                settings={settings}
                onUpdateSettings={onUpdateSettings}
              />

              {/* Compact Data and Backup Section (collapsed by default) */}
              <BacktestDataAndBackupSection
                userId={userId}
                backtestsMap={backtestsMap}
                lastSavedAt={backtestLastSavedAt}
                lastError={backtestLastError}
                lastBackupAt={backtestSettings.lastBackupAt}
                queuedChangesCount={backtestQueuedCount}
                onRelinkOrphanChart={onRelinkOrphanChart}
                onImportBacktests={onImportBacktests}
                onFlushQueue={onFlushBacktestQueue}
                onRecordBackupTime={(iso) =>
                  updateBacktestSettings({ lastBackupAt: iso })
                }
                onNotify={onNotify}
              />
            </section>
          </div>

          {/* RIGHT COLUMN (5/12): Max Trades, Layout, Print + Live Theme + Auto-lock, Export Backup */}
          <div className="lg:col-span-5 space-y-2.5 live-stagger-group">
            {/* Max Trades / Day */}
            <div className="p-3 rounded-xl bg-[#F8D0CC] border-2 border-[#8B5E3C] flex items-center justify-between gap-3">
              <div>
                <div className="text-[16px] font-extrabold text-[#5C3D2E]">
                  Max Trades / Day
                </div>
                <p className="text-[14px] text-[#5C3D2E] m-0">
                  Daily trade limit (default 3)
                </p>
              </div>
              <input
                type="number"
                inputMode="numeric"
                aria-label="Max Trades Per Day"
                data-testid="input-max-trades-per-day"
                min={1}
                max={15}
                value={settings.maxTradesPerDay}
                onChange={(e) =>
                  onUpdateSettings({
                    maxTradesPerDay: Math.max(
                      1,
                      Math.min(15, Number(e.target.value) || 3)
                    ),
                  })
                }
                className="touch-input w-24 h-[42px] px-3 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[17px] font-extrabold text-[#5C3D2E] outline-none shrink-0"
              />
            </div>

            {/* Layout Setting: Auto / Desktop / Tablet */}
            <div className="p-3 rounded-xl bg-[#E2DCEB] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 text-[16px] font-extrabold text-[#5C3D2E]">
                  <Monitor className="w-4 h-4 text-[#8B5E3C]" />
                  <span>Layout</span>
                </div>
                <p className="text-[13.5px] text-[#5C3D2E] m-0">
                  Auto uses Tablet on touch ≤1366px. Now:{' '}
                  <strong className="uppercase">{effectiveLayout}</strong>
                </p>
              </div>

              <div
                role="group"
                aria-label="Layout mode"
                className="flex flex-wrap items-center gap-1.5 shrink-0"
              >
                {LAYOUT_OPTIONS.map((opt) => {
                  const isSelected = layoutPreference === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`layout-option-${opt.value}`}
                      aria-pressed={isSelected}
                      onClick={() => setLayoutPreference(opt.value)}
                      className={`touch-btn h-[38px] px-3 rounded-full border-2 border-[#8B5E3C] text-[15px] font-extrabold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                          : 'bg-[#FFFDF7] text-[#8B5E3C]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Show Print Button + Auto-lock combined neatly */}
            <div className="p-3 rounded-xl bg-[#F0DED4] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[16px] font-extrabold text-[#5C3D2E]">
                  Show Print button
                </div>
                <p className="text-[13.5px] text-[#5C3D2E] m-0">
                  Show Print button on Today sheet
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ showPrintButton: true })}
                  className={`touch-btn h-[38px] min-w-[60px] px-3 rounded-full border-2 border-[#8B5E3C] text-[15px] font-extrabold transition-colors cursor-pointer ${
                    isPrintEnabled
                      ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                      : 'bg-[#FFFDF7] text-[#8B5E3C]'
                  }`}
                >
                  ON
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ showPrintButton: false })}
                  className={`touch-btn h-[38px] min-w-[60px] px-3 rounded-full border-2 border-[#8B5E3C] text-[15px] font-extrabold transition-colors cursor-pointer ${
                    !isPrintEnabled
                      ? 'bg-[#F5B8B0] text-[#9B2C20]'
                      : 'bg-[#FFFDF7] text-[#8B5E3C]'
                  }`}
                >
                  OFF
                </button>
              </div>
            </div>

            {/* LIVE THEME optional calm motion switch */}
            <div
              data-testid="live-theme-card"
              className="p-3 rounded-xl bg-[#E8E0A9] border-2 border-[#8B5E3C] space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-heading text-[16px] font-bold uppercase text-[#5C3D2E]">
                    <Sparkles className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                    <span>LIVE THEME</span>
                  </div>
                  <p className="text-[16px] leading-snug text-[#5C3D2E] m-0">
                    Adds calm, smooth motion to every button, card and tab.
                    Never moves numbers. OFF = classic look.
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Live theme"
                  className="flex items-center gap-1.5 shrink-0"
                >
                  <button
                    type="button"
                    data-testid="live-theme-on-btn"
                    aria-pressed={isLiveThemeOn}
                    onClick={() => handleToggleLiveTheme(true)}
                    className={`touch-btn h-[38px] min-w-[60px] px-3 rounded-full border-2 border-[#8B5E3C] text-[16px] font-extrabold transition-colors cursor-pointer ${
                      isLiveThemeOn
                        ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                        : 'bg-[#FFFDF7] text-[#8B5E3C]'
                    }`}
                  >
                    ON
                  </button>
                  <button
                    type="button"
                    data-testid="live-theme-off-btn"
                    aria-pressed={!isLiveThemeOn}
                    onClick={() => handleToggleLiveTheme(false)}
                    className={`touch-btn h-[38px] min-w-[60px] px-3 rounded-full border-2 border-[#8B5E3C] text-[16px] font-extrabold transition-colors cursor-pointer ${
                      !isLiveThemeOn
                        ? 'bg-[#F5B8B0] text-[#9B2C20]'
                        : 'bg-[#FFFDF7] text-[#8B5E3C]'
                    }`}
                  >
                    OFF
                  </button>
                </div>
              </div>
              {isLiveThemeOn && (
                <div
                  data-testid="live-theme-subcontrols"
                  className="pt-2 border-t border-[#8B5E3C]/30 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E]">
                      STYLE
                    </span>
                    <div
                      role="group"
                      aria-label="Live theme style"
                      className="flex items-center gap-1.5 shrink-0"
                    >
                      {(
                        [
                          { value: 'calm', label: 'Calm' },
                          { value: 'aurora', label: 'Aurora' },
                        ] as const
                      ).map((opt) => {
                        const selected = liveThemeStyle === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`live-style-${opt.value}`}
                            aria-pressed={selected}
                            onClick={() => handleSelectLiveStyle(opt.value)}
                            className={`touch-btn h-[38px] px-3.5 rounded-full border-2 border-[#8B5E3C] text-[16px] font-extrabold transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                                : 'bg-[#FFFDF7] text-[#8B5E3C]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-heading text-[16px] font-bold uppercase text-[#5C3D2E]">
                      STRENGTH
                    </span>
                    <div
                      role="group"
                      aria-label="Live theme strength"
                      className="flex items-center gap-1.5 shrink-0"
                    >
                      {(
                        [
                          { value: 'soft', label: 'Soft' },
                          { value: 'medium', label: 'Medium' },
                          { value: 'rich', label: 'Rich' },
                        ] as const
                      ).map((opt) => {
                        const selected = liveThemeStrength === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`live-strength-${opt.value}`}
                            aria-pressed={selected}
                            onClick={() => handleSelectLiveStrength(opt.value)}
                            className={`touch-btn h-[38px] px-3.5 rounded-full border-2 border-[#8B5E3C] text-[16px] font-extrabold transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                                : 'bg-[#FFFDF7] text-[#8B5E3C]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
              {prefersReducedMotion && (
                <p
                  data-testid="live-theme-reduced-motion-note"
                  className="text-[16px] font-bold text-[#5C3D2E] m-0 pt-1 border-t border-[#8B5E3C]/30"
                >
                  Your device asks for reduced motion. Live theme is paused
                  (still colours only).
                </p>
              )}
            </div>

            <div className="p-3 rounded-xl bg-[#DCEEF2] border-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[16px] font-extrabold text-[#5C3D2E]">
                <Clock className="w-4 h-4 text-[#8B5E3C]" />
                <span>Auto-lock</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {TIMEOUT_OPTIONS.map((opt) => {
                  const isSelected = currentTimeout === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ inactivityTimeoutMinutes: opt.value })
                      }
                      className={`touch-btn h-[36px] px-2.5 rounded-full border-2 border-[#8B5E3C] text-[14px] font-extrabold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                          : 'bg-[#FFFDF7] text-[#8B5E3C]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Export Backup + Download All Chart Images (ZIP) + Chart Storage Usage */}
            <div className="p-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[16px] font-extrabold text-[#5C3D2E]">
                  Export Backup &amp; Chart Storage
                </span>
                <span
                  data-testid="chart-storage-usage-line"
                  className="px-2.5 py-0.5 rounded-full bg-[#DCEEF2] border border-[#8B5E3C] text-[12.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#8B5E3C]" />
                  <span>{storageSummary.formattedText}</span>
                </span>
              </div>
              <p className="text-[13.5px] text-[#5C3D2E] m-0">
                JSON includes trades, notes, and chart links. Download uploaded
                images as a ZIP below.
              </p>
              {storageSummary.isOverWarningThreshold && (
                <div
                  data-testid="chart-storage-warning"
                  className="p-2 rounded-lg bg-[#F7E2A0] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] flex items-center gap-1.5"
                >
                  <AlertTriangle className="w-4 h-4 text-[#8B5E3C] shrink-0" />
                  <span>Over 800 MB used. Export a ZIP backup to free space.</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="export-backup-btn"
                  onClick={onExportJson}
                  className="touch-btn flex-1 min-w-[140px] h-[42px] px-3 rounded-xl bg-[#BFE3C0] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#2F6B3A] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Backup</span>
                </button>

                <button
                  type="button"
                  data-testid="download-charts-zip-btn"
                  disabled={isZippingCharts}
                  onClick={() => void handleDownloadChartsZip()}
                  className="touch-btn flex-1 min-w-[170px] h-[42px] px-3 rounded-xl bg-[#F2D29B] border-2 border-[#8B5E3C] text-[14.5px] font-extrabold text-[#5C3D2E] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Archive className="w-4 h-4" />
                  <span>
                    {isZippingCharts ? 'Building ZIP...' : 'Download charts (ZIP)'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Quiet build identifier at very bottom of SETTINGS */}
        <div
          data-testid="settings-build-id"
          className="pt-0.5 text-right text-[12px] font-semibold text-[#8B5E3C]/65 tabular-nums select-text"
        >
          Build: {getAppBuildId()}
        </div>
      </div>
    );
  }
);

SettingsPage.displayName = 'SettingsPage';
export default SettingsPage;
