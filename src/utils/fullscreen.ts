/**
 * Fullscreen helpers for immersive browser playback.
 * Note: browsers allow exiting tabs/address bars immediately when launched as an
 * installed PWA (display: "fullscreen"), and in a normal browser tab require a
 * user gesture for the Fullscreen API.
 */

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export function isFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export async function enterFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  if (isFullscreenActive()) return true;
  const el = document.documentElement as FullscreenElement;
  try {
    if (el.requestFullscreen) {
      await el.requestFullscreen({ navigationUI: 'hide' });
      return true;
    }
    if (el.webkitRequestFullscreen) {
      await el.webkitRequestFullscreen();
      return true;
    }
  } catch {
    // Browser blocked fullscreen (no gesture or iframe restriction)
  }
  return false;
}

export async function exitFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  const doc = document as FullscreenDocument;
  try {
    if (doc.fullscreenElement && doc.exitFullscreen) {
      await doc.exitFullscreen();
    } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore exit errors
  }
}

export async function toggleFullscreen(): Promise<boolean> {
  if (isFullscreenActive()) {
    await exitFullscreen();
    return false;
  }
  return enterFullscreen();
}

/**
 * Tries entering fullscreen immediately on load, and seamlessly falls back to the
 * first user pointer/key interaction when the browser requires a gesture.
 * Respects manual Escape / Exit so fullscreen isn't forced back after dismissal.
 */
export function installAutoFullscreen(onChange?: (active: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  let dismissed = false;
  let wasActive = isFullscreenActive();

  const notify = () => {
    const active = isFullscreenActive();
    if (wasActive && !active) {
      dismissed = true;
    }
    wasActive = active;
    onChange?.(active);
  };

  const cleanupGestures = () => {
    window.removeEventListener('pointerdown', handleFirstGesture, true);
    window.removeEventListener('keydown', handleFirstGesture, true);
  };

  const handleFirstGesture = () => {
    if (dismissed || isStandaloneDisplay() || isFullscreenActive()) {
      cleanupGestures();
      return;
    }
    void enterFullscreen().then((ok) => {
      if (ok) cleanupGestures();
    });
  };

  // Attempt immediately on load (succeeds in kiosks / permissive webviews)
  if (!isStandaloneDisplay() && !isFullscreenActive()) {
    void enterFullscreen().then((ok) => {
      if (ok) cleanupGestures();
    });
    window.addEventListener('pointerdown', handleFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', handleFirstGesture, { capture: true, passive: true });
  }

  document.addEventListener('fullscreenchange', notify);
  document.addEventListener('webkitfullscreenchange', notify);

  return () => {
    cleanupGestures();
    document.removeEventListener('fullscreenchange', notify);
    document.removeEventListener('webkitfullscreenchange', notify);
  };
}
