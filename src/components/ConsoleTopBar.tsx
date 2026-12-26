import { useEffect, useState } from 'react';
import { LogIn, Maximize2, Minimize2, Radio, Sliders } from 'lucide-react';
import type { AppTab } from '../types/game';
import type { AuthUser } from '../types/auth';
import { PWAInstallButton } from './PWAInstallButton';

interface ConsoleTopBarProps {
  activeTab: AppTab;
  radioPlaying: boolean;
  radioDockOpen: boolean;
  isFullscreen: boolean;
  onlineSearchingCount?: number;
  authUser?: AuthUser | null;
  onOpenAuth?: () => void;
  onToggleFullscreen: () => void;
  onToggleRadioDock: () => void;
  onSelectTab: (tab: AppTab) => void;
  onOpenCalibration: () => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'play', label: 'Albums' },
  { id: 'songs', label: 'Songs' },
  { id: 'master', label: 'Master List' },
  { id: 'band', label: 'Band' },
  { id: 'multi', label: 'Online' },
  { id: 'history', label: 'Scores' },
];

function formatClock(date: Date): string {
  return date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function ConsoleTopBar({
  activeTab,
  radioPlaying,
  radioDockOpen,
  isFullscreen,
  onlineSearchingCount = 0,
  authUser = null,
  onOpenAuth,
  onToggleFullscreen,
  onToggleRadioDock,
  onSelectTab,
  onOpenCalibration,
}: ConsoleTopBarProps) {
  const [clockText, setClockText] = useState(() => formatClock(new Date()));

  useEffect(() => {
    const tick = () => setClockText(formatClock(new Date()));
    const id = window.setInterval(tick, 15000);
    return () => window.clearInterval(id);
  }, []);

  const renderNavButtons = (mobileRow = false) =>
    NAV_ITEMS.map((item) => {
      const active = activeTab === item.id;
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelectTab(item.id)}
          className={`relative whitespace-nowrap shrink-0 transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-sm ${
            mobileRow
              ? 'py-1.5 text-[11px] sm:text-xs font-semibold flex-1 text-center'
              : 'py-1.5 text-[12px] sm:text-sm font-medium'
          } ${active ? 'text-[#F4F5F7]' : 'text-white/55 hover:text-[#FBBF24]'}`}
        >
          {item.id === 'master' && mobileRow ? 'Master' : item.label}
          {item.id === 'multi' && onlineSearchingCount > 0 ? (
            <span
              aria-label={`${onlineSearchingCount} searching`}
              className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-[#F59E0B] align-middle animate-pulse"
            />
          ) : null}
          {active ? (
            <span
              aria-hidden="true"
              className="stage-nav-underline absolute left-1 right-1 -bottom-0.5 h-[2px] rounded-full bg-[#F59E0B]"
            />
          ) : null}
        </button>
      );
    });

  return (
    <header className="fixed top-0 left-0 right-0 z-40 pt-safe bg-gradient-to-b from-[#07080C]/94 via-[#07080C]/70 to-transparent pointer-events-none">
      <div className="mx-auto w-full max-w-[1440px] px-safe pointer-events-auto">
        <div className="topbar-row flex items-center justify-between gap-2 sm:gap-5 px-3.5 sm:px-6">
          <div className="flex items-center gap-3 md:gap-7 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onSelectTab('play')}
              className="font-display text-lg sm:text-2xl font-extrabold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-md"
            >
              Guitar Legends
            </button>

            <nav
              aria-label="Dashboard navigation"
              className="topbar-inline-nav items-center gap-4 lg:gap-6 overflow-x-auto no-scrollbar min-w-0"
            >
              {renderNavButtons(false)}
            </nav>
          </div>

          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleRadioDock}
              aria-label={radioDockOpen ? 'Hide radio player' : 'Show radio player'}
              className={`stage-btn-secondary h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                radioPlaying
                  ? 'bg-[#F59E0B]/18 text-[#FBBF24] border border-[#F59E0B]/40'
                  : radioDockOpen
                  ? 'bg-white/[0.12] border border-white/[0.12] text-[#F4F5F7]'
                  : 'border border-transparent text-white/70 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              {radioPlaying ? (
                <span className="flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
                  <span className="w-[2px] h-3 bg-[#FBBF24] rounded-full animate-eq-bar" style={{ animationDuration: '0.52s' }} />
                  <span className="w-[2px] h-3 bg-[#FBBF24] rounded-full animate-eq-bar" style={{ animationDuration: '0.72s', animationDelay: '-0.2s' }} />
                  <span className="w-[2px] h-3 bg-[#FBBF24] rounded-full animate-eq-bar" style={{ animationDuration: '0.6s', animationDelay: '-0.35s' }} />
                </span>
              ) : (
                <Radio className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline">Radio</span>
            </button>

            <PWAInstallButton />

            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="stage-btn-icon w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            {onOpenAuth ? (
              <button
                type="button"
                onClick={onOpenAuth}
                aria-label={authUser ? `Account: ${authUser.displayName}` : 'Sign in or register'}
                className={`stage-btn-secondary h-8 rounded-full inline-flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                  authUser
                    ? 'pl-1.5 pr-2.5 bg-white/[0.08] border border-white/[0.14] text-[#F4F5F7] hover:bg-white/[0.14]'
                    : 'px-2.5 bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#FBBF24] hover:bg-[#F59E0B]/25'
                }`}
              >
                {authUser ? (
                  <>
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold text-[#07080C] shrink-0"
                      style={{ backgroundColor: authUser.accentColor }}
                    >
                      {(authUser.displayName || authUser.username).slice(0, 1).toUpperCase()}
                    </span>
                    <span className="hidden sm:inline max-w-[88px] truncate">
                      {authUser.displayName}
                    </span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Sign In</span>
                  </>
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={onOpenCalibration}
              aria-label="Sync and controller settings"
              className="stage-btn-icon w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <Sliders className="w-4 h-4" />
            </button>
            <span className="hidden md:block text-xs font-medium text-white/75 tabular-nums whitespace-nowrap shrink-0">
              {clockText}
            </span>
          </div>
        </div>

        {/* Dedicated full-width tab strip on narrow portrait phones */}
        <nav
          aria-label="Mobile navigation"
          className="topbar-mobile-nav items-center justify-between gap-0.5 px-2.5 pb-1.5 border-b border-white/[0.06]"
        >
          {renderNavButtons(true)}
        </nav>
      </div>
    </header>
  );
}
