import { useEffect, useState } from 'react';
import { Maximize2, Minimize2, Radio, Sliders } from 'lucide-react';
import type { AppTab } from '../types/game';
import { PWAInstallButton } from './PWAInstallButton';

interface ConsoleTopBarProps {
  activeTab: AppTab;
  radioPlaying: boolean;
  radioDockOpen: boolean;
  isFullscreen: boolean;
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

  return (
    <header className="fixed top-0 left-0 right-0 z-40 pt-safe bg-gradient-to-b from-[#07080C]/88 via-[#07080C]/45 to-transparent pointer-events-none">
      <div className="mx-auto w-full max-w-[1440px] px-safe h-12 sm:h-14 flex items-center justify-between gap-2 sm:gap-6 pointer-events-auto">
        <div className="flex items-center gap-3 sm:gap-8 min-w-0 flex-1 pl-3.5 sm:pl-6">
          <button
            type="button"
            onClick={() => onSelectTab('play')}
            className="font-display text-base sm:text-2xl font-extrabold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-md"
          >
            Guitar Legends
          </button>

          <nav
            aria-label="Dashboard navigation"
            className="flex items-center gap-3.5 sm:gap-6 overflow-x-auto no-scrollbar min-w-0"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative py-1.5 text-[12px] sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-sm ${
                    active ? 'text-[#F4F5F7]' : 'text-white/55 hover:text-white/90'
                  }`}
                >
                  {item.label}
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 -bottom-0.5 h-[2px] rounded-full bg-[#F4F5F7]"
                    />
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 pr-3.5 sm:pr-6">
          <button
            type="button"
            onClick={onToggleRadioDock}
            aria-label={radioDockOpen ? 'Hide radio player' : 'Show radio player'}
            className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
              radioPlaying
                ? 'bg-[#F59E0B]/18 text-[#FBBF24] border border-[#F59E0B]/35'
                : radioDockOpen
                ? 'bg-white/[0.12] text-[#F4F5F7]'
                : 'text-white/70 hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            <Radio className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Radio</span>
          </button>

          <PWAInstallButton />

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/[0.10] transition-colors duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenCalibration}
            aria-label="Sync and controller settings"
            className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/[0.10] transition-colors duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <Sliders className="w-4 h-4" />
          </button>
          <span className="hidden sm:block text-xs font-medium text-white/75 tabular-nums whitespace-nowrap shrink-0">
            {clockText}
          </span>
        </div>
      </div>
    </header>
  );
}
