import React, { useEffect, useRef } from 'react';
import {
  CalendarCheck,
  BarChart2,
  CalendarRange,
  FlaskConical,
  Calculator,
  Settings,
  LogOut,
  Check,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { SyncStatus } from '../hooks/useTrades';
import { TradingMode } from '../types/settings';
import { SlidingTabMarker } from './live/SlidingTabMarker';

export type NavPageId =
  | 'tracker'
  | 'dashboard'
  | 'week'
  | 'backtest'
  | 'calculator'
  | 'settings';

interface SidebarProps {
  activePage: NavPageId;
  onSelectPage: (page: NavPageId) => void;
  syncStatus: SyncStatus;
  activeMode?: TradingMode;
  userEmail?: string | null;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(
  ({
    activePage,
    onSelectPage,
    syncStatus,
    activeMode = 'live',
    userEmail,
    onLogout,
  }) => {
    const tabs: Array<{
      id: NavPageId;
      label: string;
      pageTitle: string;
      shortTitle: string;
      pastelColor: string;
      icon: React.ElementType;
    }> = [
      {
        id: 'tracker',
        label: 'TODAY',
        pageTitle: 'DAILY TRADING TRACKER',
        shortTitle: 'TRACKER',
        pastelColor: '#F2D29B',
        icon: CalendarCheck,
      },
      {
        id: 'dashboard',
        label: 'HISTORY',
        pageTitle: 'MY PROGRESS',
        shortTitle: 'PROGRESS',
        pastelColor: '#DCEEF2',
        icon: BarChart2,
      },
      {
        id: 'week',
        label: 'WEEK',
        pageTitle: 'WEEKLY REVIEW',
        shortTitle: 'WEEK',
        pastelColor: '#BFE3C0',
        icon: CalendarRange,
      },
      {
        id: 'backtest',
        label: 'BACKTEST',
        pageTitle: 'BACKTEST LAB',
        shortTitle: 'BACKTEST',
        pastelColor: '#E2DCEB',
        icon: FlaskConical,
      },
      {
        id: 'calculator',
        label: 'FUTURE',
        pageTitle: 'FUTURE CALCULATOR',
        shortTitle: 'FUTURE',
        pastelColor: '#F0DED4',
        icon: Calculator,
      },
      {
        id: 'settings',
        label: 'SETTINGS',
        pageTitle: 'SETTINGS',
        shortTitle: 'SETTINGS',
        pastelColor: '#E8E0A9',
        icon: Settings,
      },
    ];

    const activeTabMeta = tabs.find((t) => t.id === activePage) || tabs[0];
    const navTrackRef = useRef<HTMLDivElement | null>(null);
    const mainNavRef = useRef<HTMLElement | null>(null);

    // Phone <= 480px only: auto-scroll active top nav tab into view
    useEffect(() => {
      if (typeof window === 'undefined' || window.innerWidth > 480) return;
      const track = navTrackRef.current;
      if (!track) return;
      const activeEl = track.querySelector<HTMLElement>(
        `[data-testid="nav-tab-${activePage}"]`
      );
      if (!activeEl) return;
      const prefersReduced = Boolean(
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      );
      activeEl.scrollIntoView({
        inline: 'nearest',
        block: 'nearest',
        behavior: prefersReduced ? 'auto' : 'smooth',
      });
    }, [activePage]);

    return (
      <header className="no-print app-header-shell w-full px-3 pt-2 pb-0 shrink-0">
        <div className="app-header-bar w-full px-2 sm:px-3 py-1.5 rounded-2xl bg-[#FFFDF7] border-2 border-[#8B5E3C] flex items-center justify-between gap-1 sm:gap-1.5">
          {/* Left: Page Title + Cloud Sync Status + Compact DEMO Chip (only in Demo mode) */}
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 shrink-0">
            <h1 className="app-page-title font-heading text-[14.5px] md:text-[17px] lg:text-[20px] xl:text-[23px] font-bold uppercase text-[#8B5E3C] leading-none m-0 whitespace-nowrap">
              <span className="hidden 2xl:inline">
                {activeTabMeta.pageTitle}
              </span>
              <span className="2xl:hidden">{activeTabMeta.shortTitle}</span>
            </h1>

            {/* Tiny Cloud Sync Status Pill (hidden on BACKTEST where the single honest status chip lives in the page header) */}
            {activePage !== 'backtest' && (
              <span
                data-testid="topbar-sync-status-pill"
                data-status={syncStatus}
                title={
                  syncStatus === 'saved'
                    ? 'Saved to cloud'
                    : syncStatus === 'saving'
                      ? 'Saving to cloud...'
                      : 'Offline'
                }
                className={`inline-flex items-center gap-1 px-1.5 lg:px-2 py-0.5 rounded-full border border-[#8B5E3C] text-[12px] sm:text-[13px] font-extrabold shrink-0 ${
                  syncStatus === 'saved'
                    ? 'bg-[#BFE3C0] text-[#2F6B3A]'
                    : syncStatus === 'saving'
                      ? 'bg-[#F7E2A0] text-[#7A5A10]'
                      : 'bg-[#F5B8B0] text-[#9B2C20]'
                }`}
              >
                {syncStatus === 'saved' && (
                  <>
                    <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                    <span className="hidden lg:inline">Saved</span>
                  </>
                )}
                {syncStatus === 'saving' && (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin stroke-[2.4]" />
                    <span className="hidden lg:inline">Saving...</span>
                  </>
                )}
                {syncStatus === 'offline' && (
                  <>
                    <WifiOff className="w-3.5 h-3.5 stroke-[2.4]" />
                    <span className="hidden lg:inline">Offline</span>
                  </>
                )}
              </span>
            )}

            {/* Compact DEMO mode chip — shown ONLY when active mode is demo; clicking opens Settings */}
            {activeMode === 'demo' && (
              <button
                type="button"
                data-testid="topbar-demo-mode-chip"
                onClick={() => onSelectPage('settings')}
                title="Demo Mode active — click to open Settings"
                aria-label="Demo mode active, go to settings"
                className="no-scale-active inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded-full bg-[#F2D29B] hover:bg-[#ebc47f] border border-[#8B5E3C] font-heading text-[11px] sm:text-[12.5px] font-bold uppercase tracking-wide text-[#5C3D2E] cursor-pointer shrink-0 whitespace-nowrap transition-colors"
              >
                DEMO
              </button>
            )}
          </div>

          {/* Right: 6 Pastel Tabs + User Email (2xl+) + Log out Button (scroll-snap + fade hint ONLY <= 480px) */}
          <div className="phone-nav-scroll-wrap flex items-center gap-1 lg:gap-1.5 shrink-0">
            <div
              ref={navTrackRef}
              className="phone-nav-scroll-track flex items-center gap-1 lg:gap-1.5"
            >
            <nav
              ref={mainNavRef}
              aria-label="Main navigation"
              className="relative flex items-center gap-1 lg:gap-1.5"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activePage === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`nav-tab-${tab.id}`}
                    data-active={isActive ? 'true' : 'false'}
                    onClick={() => onSelectPage(tab.id)}
                    style={{
                      backgroundColor: isActive ? tab.pastelColor : '#FFFBF2',
                    }}
                    className={`touch-btn nav-tab-btn h-[42px] lg:h-[44px] px-1.5 md:px-2 lg:px-2.5 xl:px-3 rounded-xl flex items-center justify-center gap-1 lg:gap-1.5 font-heading text-[11.5px] md:text-[13px] lg:text-[15px] xl:text-[16.5px] font-bold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'border-2 border-[#8B5E3C] text-[#5C3D2E]'
                        : 'border border-[#8B5E3C]/50 text-[#8B5E3C]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 stroke-[2.2]" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
              <SlidingTabMarker
                containerRef={mainNavRef}
                activeSelector={`[data-testid="nav-tab-${activePage}"]`}
                activeKey={activePage}
              />
            </nav>

            {userEmail && (
              <span
                title={userEmail}
                data-testid="nav-user-email"
                className="hidden 2xl:inline-block max-w-[150px] truncate text-[13.5px] font-bold text-[#5C3D2E] px-2.5 py-1 rounded-lg bg-[#FFFBF2] border border-[#8B5E3C]/40"
              >
                {userEmail}
              </span>
            )}

            <button
              type="button"
              onClick={onLogout}
              aria-label="Log out"
              className="touch-btn nav-logout-btn h-[42px] lg:h-[44px] px-2 lg:px-3 rounded-xl bg-[#F8D0CC] border-2 border-[#8B5E3C] text-[#5C3D2E] flex items-center justify-center gap-1 lg:gap-1.5 font-heading text-[13px] lg:text-[15.5px] font-bold tracking-wide transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              title="Sign out of your private journal"
            >
              <LogOut className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 stroke-[2.3]" />
              <span className="hidden xl:inline">Log out</span>
            </button>
            </div>
          </div>
        </div>
      </header>
    );
  }
);

Sidebar.displayName = 'Sidebar';
