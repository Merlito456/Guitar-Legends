import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install fullscreen app"
        className="h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 bg-[#F59E0B] text-[#0B0C10] hover:bg-[#FBBF24] transition-colors active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install fullscreen app on iOS"
          className="h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 text-white/75 hover:text-white hover:bg-white/[0.10] transition-colors active:scale-95"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">App</span>
        </button>

        {showIOSGuide ? (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-[#13151B] border border-white/[0.10] p-5 space-y-3 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#F4F5F7]">Open Fullscreen on iPhone / iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-[#A3ABC0] leading-relaxed">
                1. Tap the <strong className="text-[#F4F5F7]">Share</strong> button in Safari.<br />
                2. Choose <strong className="text-[#F4F5F7]">Add to Home Screen</strong>.<br />
                3. Launch Guitar Legends from your home screen with no browser bars.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-xl bg-[#F59E0B] text-[#0B0C10] py-2 text-xs font-semibold"
              >
                Got it
              </button>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  return null;
}
