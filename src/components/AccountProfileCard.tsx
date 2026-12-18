import React, { useState, useRef, useEffect } from 'react';
import {
  Wallet,
  FlaskConical,
  ChevronDown,
  Plus,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import {
  AccountProfile,
  AccountSettings,
} from '../types/settings';
import {
  ACCOUNT_PRESET_SIZES,
  buildSettingsPatchWithAccounts,
  computeOneR,
  ensureAccountsConfig,
  formatAccountDollarsCompact,
  formatAccountSizeShort,
} from '../utils/accountProfiles';
import { Z_INDEX } from './Overlay';

interface AccountProfileCardProps {
  kind: 'live' | 'demo' | 'backtest';
  settings: AccountSettings;
  onUpdateSettings: (patch: Partial<AccountSettings>) => void;
  showMaxTradesPerDay?: boolean;
}

export const AccountProfileCard: React.FC<AccountProfileCardProps> = ({
  kind,
  settings,
  onUpdateSettings,
  showMaxTradesPerDay = false,
}) => {
  const accountsCfg = ensureAccountsConfig(settings);
  const bucket = accountsCfg[kind];
  const activeProfile: AccountProfile =
    bucket.profiles.find((p) => p.id === bucket.activeId) || bucket.profiles[0];

  const isPresetSize = (ACCOUNT_PRESET_SIZES as readonly number[]).includes(
    activeProfile.size
  );
  const [showCustomInput, setShowCustomInput] = useState<boolean>(!isPresetSize);
  const [isManageOpen, setIsManageOpen] = useState<boolean>(false);
  const [newLabel, setNewLabel] = useState<string>('');
  const [newSize, setNewSize] = useState<string>(
    kind === 'live' ? '50000' : kind === 'demo' ? '10000' : '25000'
  );
  const [newRiskPct, setNewRiskPct] = useState<string>('1');
  const manageWrapRef = useRef<HTMLDivElement | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isPresetSize) setShowCustomInput(true);
  }, [isPresetSize]);

  useEffect(() => {
    if (!isManageOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        manageWrapRef.current &&
        e.target instanceof Node &&
        !manageWrapRef.current.contains(e.target)
      ) {
        setIsManageOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsManageOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isManageOpen]);

  const commitBucket = (
    nextProfiles: AccountProfile[],
    nextActiveId: string
  ) => {
    const nextAccounts = {
      ...accountsCfg,
      [kind]: {
        profiles: nextProfiles,
        activeId: nextActiveId,
      },
    };
    onUpdateSettings(buildSettingsPatchWithAccounts(settings, nextAccounts));
  };

  const updateActiveProfile = (patch: Partial<AccountProfile>) => {
    const nextProfiles = bucket.profiles.map((p) =>
      p.id === activeProfile.id ? { ...p, ...patch } : p
    );
    commitBucket(nextProfiles, activeProfile.id);
  };

  const handleSelectProfile = (profileId: string) => {
    commitBucket(bucket.profiles, profileId);
  };

  const handleAddProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedSize = Math.max(100, Number(newSize) || 25000);
    const parsedRisk = Math.max(0.1, Math.min(20, Number(newRiskPct) || 1));
    const fresh: AccountProfile = {
      id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: newLabel.trim(),
      size: parsedSize,
      riskPct: parsedRisk,
    };
    commitBucket([...bucket.profiles, fresh], fresh.id);
    setNewLabel('');
  };

  const handleRenameProfile = (profileId: string, label: string) => {
    const nextProfiles = bucket.profiles.map((p) =>
      p.id === profileId ? { ...p, label } : p
    );
    commitBucket(nextProfiles, bucket.activeId);
  };

  const handleRemoveProfile = (profileId: string) => {
    if (bucket.profiles.length <= 1) return;
    const remaining = bucket.profiles.filter((p) => p.id !== profileId);
    const nextActive =
      bucket.activeId === profileId ? remaining[0].id : bucket.activeId;
    commitBucket(remaining, nextActive);
  };

  const oneR = computeOneR(activeProfile.size, activeProfile.riskPct);
  const isLive = kind === 'live';
  const isDemo = kind === 'demo';
  const headerBgClass = isLive
    ? 'bg-[#DCEEF2]'
    : isDemo
      ? 'bg-[#F2D29B]'
      : 'bg-[#E2DCEB]';
  const cardTitle = isLive
    ? 'LIVE ACCOUNT'
    : isDemo
      ? 'DEMO ACCOUNT'
      : 'PRACTICE ACCOUNT';
  const kindDisplay = isLive ? 'Live' : isDemo ? 'Demo' : 'Practice';

  return (
    <div
      data-testid={`settings-${kind}-account-card`}
      className="rounded-xl border-2 border-[#8B5E3C] bg-[#FFFDF7] overflow-visible flex flex-col"
    >
      {/* Header Bar */}
      <div
        className={`px-3.5 py-2 rounded-t-[10px] border-b-2 border-[#8B5E3C] flex flex-wrap items-center justify-between gap-2 ${headerBgClass}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {isLive || isDemo ? (
            <Wallet className="w-4 h-4 text-[#5C3D2E] shrink-0" />
          ) : (
            <FlaskConical className="w-4 h-4 text-[#5C3D2E] shrink-0" />
          )}
          <h3 className="font-heading text-[17px] sm:text-[18px] font-bold uppercase text-[#5C3D2E] m-0">
            {cardTitle}
          </h3>
          {activeProfile.label && (
            <span className="px-2 py-0.5 rounded-full bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-extrabold text-[#5C3D2E] truncate max-w-[160px]">
              {activeProfile.label}
            </span>
          )}
        </div>

        {/* Manage accounts popover trigger */}
        <div ref={manageWrapRef} className="relative shrink-0">
          <button
            type="button"
            data-testid={`manage-${kind}-accounts-btn`}
            aria-expanded={isManageOpen}
            aria-haspopup="dialog"
            onClick={() => setIsManageOpen((v) => !v)}
            className="no-scale-active h-[34px] px-2.5 rounded-lg bg-[#FFFDF7] hover:bg-[#FFFBF2] border border-[#8B5E3C] text-[13.5px] font-extrabold text-[#5C3D2E] inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <span>Manage accounts ({bucket.profiles.length})</span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          </button>

          {isManageOpen && (
            <div
              role="dialog"
              aria-label={`Manage ${kind} accounts`}
              data-testid={`${kind}-accounts-popover`}
              style={{ zIndex: Z_INDEX.popover }}
              className="overlay-popover-surface absolute right-0 top-full mt-2 w-[340px] sm:w-[370px] max-w-[calc(100vw-24px)] p-3 space-y-2.5 text-left"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-heading text-[15.5px] font-bold uppercase text-[#5C3D2E]">
                  {kindDisplay} Accounts
                </span>
                <button
                  type="button"
                  onClick={() => setIsManageOpen(false)}
                  aria-label="Close accounts menu"
                  className="no-scale-active w-[30px] h-[30px] rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Saved profiles list */}
              <div className="space-y-1.5 max-h-[190px] overflow-y-auto panel-scroll pr-0.5">
                {bucket.profiles.map((prof) => {
                  const isActive = prof.id === activeProfile.id;
                  const profOneR = computeOneR(prof.size, prof.riskPct);
                  return (
                    <div
                      key={prof.id}
                      data-testid={`${kind}-profile-item-${prof.id}`}
                      className={`p-2 rounded-xl border-2 flex items-center justify-between gap-2 ${
                        isActive
                          ? isLive
                            ? 'bg-[#DCEEF2]/70 border-[#5C3D2E]'
                            : 'bg-[#E2DCEB]/80 border-[#5C3D2E]'
                          : 'bg-[#FFFDF7] border-[#8B5E3C]/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectProfile(prof.id)}
                        className="no-scale-active flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                      >
                        <span
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-[#BFE3C0] border-[#2F6B3A] text-[#2F6B3A]'
                              : 'bg-[#FFFBF2] border-[#8B5E3C]/60'
                          }`}
                        >
                          {isActive && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[14px] font-extrabold text-[#5C3D2E] truncate">
                            {prof.label
                              ? `${prof.label} (${formatAccountSizeShort(prof.size)})`
                              : formatAccountSizeShort(prof.size)}
                          </div>
                          <div className="text-[12.5px] font-bold text-[#8B5E3C] tabular-nums">
                            {prof.riskPct}% · 1R ={' '}
                            {formatAccountDollarsCompact(profOneR)}
                          </div>
                        </div>
                      </button>

                      <input
                        type="text"
                        aria-label={`Rename ${prof.label || formatAccountSizeShort(prof.size)}`}
                        value={prof.label}
                        onChange={(e) =>
                          handleRenameProfile(prof.id, e.target.value)
                        }
                        placeholder="Label"
                        className="w-[92px] h-[30px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13px] font-bold text-[#5C3D2E] outline-none"
                      />

                      <button
                        type="button"
                        disabled={bucket.profiles.length <= 1}
                        onClick={() => handleRemoveProfile(prof.id)}
                        aria-label={`Remove account ${prof.label || formatAccountSizeShort(prof.size)}`}
                        title={
                          bucket.profiles.length <= 1
                            ? 'Keep at least one account'
                            : 'Remove account'
                        }
                        className="no-scale-active w-[30px] h-[30px] rounded-lg bg-[#F8D0CC] hover:bg-[#F5B8B0] border border-[#8B5E3C] text-[#9B2C20] flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Add new profile form */}
              <form
                onSubmit={handleAddProfile}
                className="pt-2 border-t border-[#8B5E3C]/40 space-y-2"
              >
                <div className="text-[12.5px] font-extrabold uppercase text-[#8B5E3C]">
                  Add new {kindDisplay.toLowerCase()} account
                </div>
                <div className="grid grid-cols-12 gap-1.5">
                  <input
                    type="text"
                    aria-label="New account label"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="e.g. Prop 100k"
                    className="col-span-5 h-[36px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-bold text-[#5C3D2E] outline-none"
                  />
                  <input
                    type="number"
                    aria-label="New account size"
                    min={100}
                    step={500}
                    value={newSize}
                    onChange={(e) => setNewSize(e.target.value)}
                    placeholder="$50000"
                    className="col-span-4 h-[36px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-bold text-[#5C3D2E] tabular-nums outline-none"
                  />
                  <input
                    type="number"
                    aria-label="New account risk percent"
                    min={0.1}
                    max={20}
                    step={0.1}
                    value={newRiskPct}
                    onChange={(e) => setNewRiskPct(e.target.value)}
                    placeholder="1%"
                    className="col-span-3 h-[36px] px-2 rounded-lg bg-[#FFFDF7] border border-[#8B5E3C] text-[13.5px] font-bold text-[#5C3D2E] tabular-nums outline-none"
                  />
                </div>
                <button
                  type="submit"
                  data-testid={`add-${kind}-account-submit`}
                  className="no-scale-active w-full h-[36px] rounded-xl bg-[#BFE3C0] hover:bg-[#add9af] border border-[#8B5E3C] text-[14px] font-extrabold text-[#2F6B3A] inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add &amp; set active</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Body: Quick size chips + Label + Risk % + Auto Max Risk $ */}
      <div className="p-3 space-y-2.5">
        {/* Quick size chips + Custom */}
        <div className="flex flex-wrap items-center gap-1.5">
          {ACCOUNT_PRESET_SIZES.map((preset) => {
            const selected = activeProfile.size === preset && !showCustomInput;
            return (
              <button
                key={preset}
                type="button"
                data-testid={`${kind}-size-chip-${preset}`}
                aria-pressed={selected}
                onClick={() => {
                  setShowCustomInput(false);
                  updateActiveProfile({ size: preset });
                }}
                className={`no-scale-active touch-btn h-[38px] px-3 rounded-xl border-2 text-[14.5px] font-extrabold tabular-nums cursor-pointer transition-colors ${
                  selected
                    ? isLive || isDemo
                      ? 'bg-[#BFE3C0] border-[#2F6B3A] text-[#14532d]'
                      : 'bg-[#E2DCEB] border-[#5C3D2E] text-[#5C3D2E]'
                    : 'bg-[#FFFBF2] hover:bg-[#F2D29B]/40 border-[#8B5E3C] text-[#5C3D2E]'
                }`}
              >
                {formatAccountSizeShort(preset)}
              </button>
            );
          })}

          <button
            type="button"
            data-testid={`${kind}-size-chip-custom`}
            aria-pressed={showCustomInput}
            onClick={() => {
              setShowCustomInput(true);
              window.setTimeout(() => customInputRef.current?.focus(), 20);
            }}
            className={`no-scale-active touch-btn h-[38px] px-3 rounded-xl border-2 text-[14.5px] font-extrabold cursor-pointer transition-colors ${
              showCustomInput
                ? 'bg-[#F2D29B] border-[#5C3D2E] text-[#5C3D2E]'
                : 'bg-[#FFFBF2] hover:bg-[#F2D29B]/40 border-[#8B5E3C] text-[#5C3D2E]'
            }`}
          >
            Custom
          </button>

          {showCustomInput && (
            <div className="flex items-center gap-1">
              <span className="text-[15px] font-extrabold text-[#8B5E3C]">$</span>
              <input
                ref={customInputRef}
                type="number"
                inputMode="decimal"
                aria-label={`${kindDisplay} Custom Account Size`}
                data-testid={
                  isLive
                    ? 'input-live-account-size'
                    : isDemo
                      ? 'input-demo-account-size'
                      : 'input-backtest-account-size'
                }
                min={100}
                step={500}
                value={activeProfile.size}
                onChange={(e) =>
                  updateActiveProfile({
                    size: Math.max(
                      100,
                      Number(e.target.value) || (isDemo ? 10000 : 25000)
                    ),
                  })
                }
                className="touch-input w-[112px] h-[38px] px-2.5 rounded-xl bg-[#FFFDF7] border-2 border-[#8B5E3C] text-[15px] font-extrabold text-[#5C3D2E] tabular-nums outline-none"
              />
            </div>
          )}
        </div>

        {/* Row 2: Optional Label + Risk % + Auto Max Risk $ (+ optional Max Trades / Day) */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
          <div className={showMaxTradesPerDay ? 'sm:col-span-4' : 'sm:col-span-5'}>
            <label className="block text-[12px] font-extrabold uppercase text-[#8B5E3C] mb-0.5">
              Account Label (optional)
            </label>
            <input
              type="text"
              aria-label={`${kindDisplay} Account Label`}
              data-testid={`input-${kind}-account-label`}
              value={activeProfile.label}
              onChange={(e) => updateActiveProfile({ label: e.target.value })}
              placeholder={
                isLive
                  ? 'e.g. Prop 100k'
                  : isDemo
                    ? 'e.g. Broker Demo 10k'
                    : 'e.g. Replay 10k'
              }
              className="touch-input w-full h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15px] font-bold text-[#5C3D2E] placeholder-[#8B5E3C]/60 outline-none"
            />
          </div>

          <div className={showMaxTradesPerDay ? 'sm:col-span-2' : 'sm:col-span-3'}>
            <label className="block text-[12px] font-extrabold uppercase text-[#8B5E3C] mb-0.5">
              {isLive || isDemo ? 'Max Risk %' : 'Default Risk %'}
            </label>
            <input
              type="number"
              inputMode="decimal"
              aria-label={
                isLive
                  ? 'Max Risk Percent'
                  : isDemo
                    ? 'Demo Max Risk Percent'
                    : 'Backtest Default Risk Percent'
              }
              data-testid={
                isLive
                  ? 'input-live-risk-pct'
                  : isDemo
                    ? 'input-demo-risk-pct'
                    : 'input-backtest-default-risk'
              }
              step={0.1}
              min={0.1}
              max={20}
              value={activeProfile.riskPct}
              onChange={(e) =>
                updateActiveProfile({
                  riskPct: Math.max(0.1, Number(e.target.value) || 1.0),
                })
              }
              className="touch-input w-full h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15.5px] font-extrabold text-[#5C3D2E] tabular-nums outline-none"
            />
          </div>

          {showMaxTradesPerDay && (
            <div className="sm:col-span-3">
              <label className="block text-[12px] font-extrabold uppercase text-[#8B5E3C] mb-0.5">
                Max Trades / Day
              </label>
              <input
                type="number"
                inputMode="numeric"
                aria-label={`${kindDisplay} Max Trades Per Day`}
                data-testid={`input-${kind}-max-trades-per-day`}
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
                className="touch-input w-full h-[40px] px-3 rounded-xl bg-[#FFFBF2] border-2 border-[#8B5E3C] text-[15.5px] font-extrabold text-[#5C3D2E] tabular-nums outline-none"
              />
            </div>
          )}

          <div className={showMaxTradesPerDay ? 'sm:col-span-3' : 'sm:col-span-4'}>
            <div className="text-[12px] font-extrabold uppercase text-[#8B5E3C] mb-0.5">
              {isLive || isDemo ? 'Max Risk $ (Auto)' : '1R Risk $ (Auto)'}
            </div>
            <div
              data-testid={`${kind}-auto-max-risk`}
              className={`h-[40px] px-3 rounded-xl border-2 border-[#8B5E3C] text-[16px] font-extrabold tabular-nums flex items-center justify-center ${
                isLive || isDemo
                  ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                  : 'bg-[#E2DCEB]/70 text-[#5C3D2E]'
              }`}
            >
              {formatAccountDollarsCompact(oneR)}
            </div>
          </div>
        </div>

        {/* Plain-English protection note */}
        <p className="text-[13.5px] font-bold text-[#8B5E3C] m-0">
          Changing the active account only affects new days. Past days keep the
          account they were traded on.
        </p>
      </div>
    </div>
  );
};
