import type { CSSProperties } from 'react';
import { Trash2 } from 'lucide-react';
import type { AppSettings, PlayRecord } from '../types/game';

interface HistoryViewProps {
  history: PlayRecord[];
  settings: AppSettings;
  onOpenCalibration: () => void;
  onClearHistory: () => void;
}

export function HistoryView({
  history,
  settings,
  onOpenCalibration,
  onClearHistory,
}: HistoryViewProps) {
  const bestAcc = history.length > 0 ? Math.max(...history.map((r) => r.accuracy)) : 0;
  const bestCombo = history.length > 0 ? Math.max(...history.map((r) => r.maxCombo)) : 0;

  return (
    <div className="relative z-10 h-full android-scroll page-scroll-pad px-safe">
      <div className="mx-auto w-full max-w-3xl px-3.5 sm:px-6 space-y-4">
        <header className="space-y-0.5">
          <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#F4F5F7]">
            Scores &amp; Setup
          </h1>
          <p className="text-[11px] sm:text-xs text-white/65">
            Track your best runs and fine-tune audio sync and speed
          </p>
        </header>

        {/* Summary Metrics */}
        <div className="stage-panel grid grid-cols-3 divide-x divide-white/[0.08] py-3 rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08]">
          <div className="text-center px-2">
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#F4F5F7] tabular-nums leading-none">
              {history.length}
            </div>
            <div className="text-[10px] sm:text-[11px] text-white/55 mt-1">Runs</div>
          </div>
          <div className="text-center px-2">
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#F59E0B] tabular-nums leading-none">
              {bestAcc.toFixed(bestAcc % 1 === 0 ? 0 : 1)}%
            </div>
            <div className="text-[10px] sm:text-[11px] text-white/55 mt-1">Best Acc</div>
          </div>
          <div className="text-center px-2">
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#F4F5F7] tabular-nums leading-none">
              {bestCombo}
            </div>
            <div className="text-[10px] sm:text-[11px] text-white/55 mt-1">Max Streak</div>
          </div>
        </div>

        {/* Device Tuning Quick Row */}
        <button
          type="button"
          onClick={onOpenCalibration}
          className="stage-panel stage-btn-secondary w-full py-3 px-3.5 rounded-2xl bg-[#0B0C10]/74 hover:bg-[#111319]/80 backdrop-blur-xl border border-white/[0.08] flex items-center justify-between text-left min-h-[52px]"
        >
          <div>
            <p className="text-[13px] sm:text-sm font-semibold text-[#F4F5F7]">Sync &amp; Performance</p>
            <p className="text-[11px] text-white/55 tabular-nums mt-0.5">
              Offset {settings.audioOffsetMs >= 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs} ms · {settings.highwaySpeed.toFixed(1)}× · {settings.fpsMode === 'auto' ? 'Auto' : `${settings.fpsMode}Hz`}
            </p>
          </div>
          <span className="text-[11px] font-semibold text-[#F59E0B] whitespace-nowrap shrink-0">Adjust</span>
        </button>

        {/* Recent Runs List */}
        <div className="stage-panel rounded-2xl bg-[#0B0C10]/74 backdrop-blur-xl border border-white/[0.08] p-3.5 sm:p-5 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#F4F5F7]">Recent Runs</h2>
            {history.length > 0 ? (
              <button
                type="button"
                onClick={onClearHistory}
                className="stage-btn-icon inline-flex items-center gap-1 rounded-lg text-[11px] text-white/55 hover:text-[#EF4444] hover:bg-[#EF4444]/10 min-h-[32px] px-2 whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3 h-3" />
                Clear
              </button>
            ) : null}
          </div>

          {history.length === 0 ? (
            <div className="py-8 text-center text-xs text-white/50">
              Finish a song to record your score, accuracy, and streak here.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] -mx-3.5 sm:-mx-5">
              {history.map((rec, idx) => (
                <div
                  key={rec.id}
                  style={{ '--row-i': idx } as CSSProperties}
                  className="stage-row group px-3.5 sm:px-5 py-2.5 flex items-center gap-2.5 min-h-[52px]"
                >
                  <div
                    className={`stage-grade-badge relative z-10 w-9 h-9 rounded-lg border flex items-center justify-center font-display text-lg font-extrabold shrink-0 ${
                      rec.failed
                        ? 'bg-[#EF4444]/15 border-[#EF4444]/40 text-[#EF4444]'
                        : 'bg-white/[0.06] border-white/[0.08] text-[#F59E0B]'
                    }`}
                  >
                    {rec.grade}
                  </div>
                  <div className="relative z-10 min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-[#F4F5F7] group-hover:text-[#FDE68A] transition-colors truncate leading-tight">
                      {rec.title}
                    </p>
                    <p className="text-[11px] text-white/55 truncate tabular-nums mt-0.5">
                      {rec.failed ? <span className="text-[#F87171] font-semibold">Failed · </span> : null}
                      {rec.difficulty} · {rec.laneCount}L · {rec.accuracy}% · {rec.maxCombo} streak
                    </p>
                  </div>
                  <div className="relative z-10 text-right shrink-0">
                    <div className="font-mono-num text-xs font-semibold text-[#F4F5F7]">
                      {rec.score.toLocaleString()}
                    </div>
                    <div className="text-[10px] text-white/45">
                      {new Date(rec.playedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
