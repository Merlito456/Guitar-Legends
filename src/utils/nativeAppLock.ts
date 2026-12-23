export interface NativeAppLockOptions {
  /** Called when the browser/Android back action is triggered instead of leaving the app. */
  onBackAction?: () => void;
  /** Returns true while inside active gameplay (locks Tab focus traversal too). */
  isGameplayActive?: () => boolean;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (EDITABLE_TAGS.has(target.tagName)) return true;
  return target.isContentEditable;
}

function isRangeInput(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement && target.type === 'range';
}

const BLOCKED_FUNCTION_KEYS = new Set([
  'F1',
  'F3',
  'F5',
  'F6',
  'F7',
  'F10',
  'F12',
]);

const SCROLL_NAV_KEYS = new Set([
  ' ',
  'Spacebar',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);

const BLOCKED_CTRL_KEYS = new Set([
  'a',
  'c',
  'f',
  'g',
  'h',
  'j',
  'k',
  'o',
  'p',
  'r',
  's',
  'u',
  'v',
  'x',
  '=',
  '+',
  '-',
  '_',
  '0',
]);

/**
 * Suppresses default browser chrome interactions (context menus, text selection,
 * pinch/wheel zoom, drag-navigation, middle-click autoscroll, pull-to-refresh,
 * accidental back-swipes, and common browser shortcuts) so the app behaves like
 * a dedicated native game. Only calls preventDefault() — game event listeners
 * continue to receive every key, pointer, and gamepad event normally.
 */
export function installNativeAppLock(options: NativeAppLockOptions = {}): () => void {
  const { onBackAction, isGameplayActive } = options;

  const preventDefault = (e: Event) => {
    e.preventDefault();
  };

  const handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  const handleSelectStart = (e: Event) => {
    if (isEditableTarget(e.target) && !isRangeInput(e.target)) return;
    e.preventDefault();
  };

  const handleDragStart = (e: DragEvent) => {
    e.preventDefault();
  };

  const handleClipboard = (e: ClipboardEvent) => {
    if (isEditableTarget(e.target) && !isRangeInput(e.target)) return;
    e.preventDefault();
  };

  const handleAuxClick = (e: MouseEvent) => {
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
    }
  };

  const handleMouseDown = (e: MouseEvent) => {
    // Prevent middle-click autoscroll crosshair
    if (e.button === 1) {
      e.preventDefault();
    }
  };

  const handleWheel = (e: WheelEvent) => {
    // Block Ctrl/Cmd + scroll browser zoom
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
    }
  };

  const handleTouchMove = (e: TouchEvent) => {
    // Block browser pinch-to-zoom while keeping single-finger scrolling & pointer events intact
    if (e.touches.length > 1) {
      e.preventDefault();
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    const editable = isEditableTarget(e.target) && !isRangeInput(e.target);

    // Block browser function shortcuts (refresh, find, help, view source, save, print, zoom)
    if (BLOCKED_FUNCTION_KEYS.has(e.key)) {
      e.preventDefault();
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      const lower = e.key.toLowerCase();
      if (!editable && BLOCKED_CTRL_KEYS.has(lower)) {
        e.preventDefault();
        return;
      }
      if (lower === 'r' || lower === 's' || lower === 'p' || lower === 'f' || lower === 'g' || lower === 'u') {
        e.preventDefault();
        return;
      }
      if (lower === '=' || lower === '+' || lower === '-' || lower === '0') {
        e.preventDefault();
        return;
      }
    }

    // Block Alt+Arrow browser back/forward navigation
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home')) {
      e.preventDefault();
      return;
    }

    if (editable) return;

    // Block Backspace browser navigation
    if (e.key === 'Backspace') {
      e.preventDefault();
      return;
    }

    // Block Space / Arrow / Page keys from scrolling the page
    if (SCROLL_NAV_KEYS.has(e.key)) {
      e.preventDefault();
      return;
    }

    // Block Tab focus jumping during active gameplay
    if (e.key === 'Tab' && isGameplayActive?.()) {
      e.preventDefault();
    }
  };

  // Guard against accidental browser back button / Android edge-swipe exit
  const guardHistory = () => {
    try {
      window.history.pushState({ guitarLegendsLock: true }, '', window.location.href);
    } catch {
      // Ignore restricted history contexts
    }
  };

  const handlePopState = () => {
    guardHistory();
    onBackAction?.();
  };

  guardHistory();

  const nonPassive = { passive: false } as const;
  const captureNonPassive = { passive: false, capture: true } as const;

  document.addEventListener('contextmenu', handleContextMenu, captureNonPassive);
  document.addEventListener('selectstart', handleSelectStart, captureNonPassive);
  document.addEventListener('dragstart', handleDragStart, captureNonPassive);
  document.addEventListener('copy', handleClipboard, captureNonPassive);
  document.addEventListener('cut', handleClipboard, captureNonPassive);
  document.addEventListener('auxclick', handleAuxClick, captureNonPassive);
  document.addEventListener('mousedown', handleMouseDown, captureNonPassive);
  document.addEventListener('dblclick', preventDefault, captureNonPassive);
  window.addEventListener('dragover', preventDefault, nonPassive);
  window.addEventListener('drop', preventDefault, nonPassive);
  window.addEventListener('wheel', handleWheel, nonPassive);
  window.addEventListener('touchmove', handleTouchMove, nonPassive);
  window.addEventListener('gesturestart', preventDefault, nonPassive);
  window.addEventListener('gesturechange', preventDefault, nonPassive);
  window.addEventListener('gestureend', preventDefault, nonPassive);
  window.addEventListener('keydown', handleKeyDown, captureNonPassive);
  window.addEventListener('popstate', handlePopState);

  return () => {
    document.removeEventListener('contextmenu', handleContextMenu, captureNonPassive);
    document.removeEventListener('selectstart', handleSelectStart, captureNonPassive);
    document.removeEventListener('dragstart', handleDragStart, captureNonPassive);
    document.removeEventListener('copy', handleClipboard, captureNonPassive);
    document.removeEventListener('cut', handleClipboard, captureNonPassive);
    document.removeEventListener('auxclick', handleAuxClick, captureNonPassive);
    document.removeEventListener('mousedown', handleMouseDown, captureNonPassive);
    document.removeEventListener('dblclick', preventDefault, captureNonPassive);
    window.removeEventListener('dragover', preventDefault);
    window.removeEventListener('drop', preventDefault);
    window.removeEventListener('wheel', handleWheel);
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('gesturestart', preventDefault);
    window.removeEventListener('gesturechange', preventDefault);
    window.removeEventListener('gestureend', preventDefault);
    window.removeEventListener('keydown', handleKeyDown, captureNonPassive);
    window.removeEventListener('popstate', handlePopState);
  };
}
