import { useEffect, useRef } from 'react';
import { readNormalizedPad, type NormalizedPadInput } from '../engine/GamepadManager';

export interface GamepadUIOptions {
  enabled: boolean;
  onBack: () => void;
  onSwitchTab: (dir: -1 | 1) => void;
  onToggleSettings: () => void;
  onToggleRadioPlay: () => void;
  onToggleRadioDock: () => void;
  onRadioSkip: () => void;
  onRadioMute: () => void;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input[type="range"]:not([disabled])',
  'input[type="checkbox"]:not([disabled])',
  'a[href]',
  '[role="button"]:not([aria-disabled="true"])',
].join(',');

function getScopeRoot(): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  if (dialogs.length > 0) return dialogs[dialogs.length - 1];
  return document.body;
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.tabIndex < 0) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
      return false;
    }
    // Skip full-viewport invisible backdrop close buttons
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return false;
    if (rect.width >= window.innerWidth * 0.9 && rect.height >= window.innerHeight * 0.9) return false;
    return true;
  });
}

function adjustRangeInput(el: HTMLInputElement, delta: -1 | 1) {
  const step = Number.parseFloat(el.step || '1') || 1;
  const min = Number.parseFloat(el.min || '0');
  const max = Number.parseFloat(el.max || '100');
  const cur = Number.parseFloat(el.value || '0');
  const next = Math.max(min, Math.min(max, Number((cur + delta * step).toFixed(4))));
  if (next === cur) return;

  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (nativeSetter) {
    nativeSetter.call(el, String(next));
  } else {
    el.value = String(next);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function moveSpatialFocus(dir: 'up' | 'down' | 'left' | 'right'): boolean {
  const root = getScopeRoot();
  const candidates = getFocusableElements(root);
  if (candidates.length === 0) return false;

  const active = document.activeElement as HTMLElement | null;
  const activeInScope = active && candidates.includes(active) ? active : null;

  if (!activeInScope) {
    candidates[0].focus({ preventScroll: false });
    candidates[0].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    return true;
  }

  // Adjust slider values directly with Left / Right
  if (
    activeInScope instanceof HTMLInputElement &&
    activeInScope.type === 'range' &&
    (dir === 'left' || dir === 'right')
  ) {
    adjustRangeInput(activeInScope, dir === 'right' ? 1 : -1);
    return true;
  }

  const from = activeInScope.getBoundingClientRect();
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of candidates) {
    if (el === activeInScope) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;
    const dx = tx - fx;
    const dy = ty - fy;

    let primary = 0;
    let secondary = 0;

    if (dir === 'right') {
      if (dx <= 6) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === 'left') {
      if (dx >= -6) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === 'down') {
      if (dy <= 6) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else {
      if (dy >= -6) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    // Strongly favor aligned items in the intended row/column
    const score = primary + secondary * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (best) {
    best.focus({ preventScroll: true });
    best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    return true;
  }
  return false;
}

/**
 * Global console-style OEM gamepad navigation for every menu, album tile,
 * tracklist row, sheet, slider, checkbox, and radio button when outside gameplay.
 */
export function useGamepadUI(options: GamepadUIOptions) {
  const optsRef = useRef(options);
  optsRef.current = options;

  useEffect(() => {
    if (!options.enabled || typeof navigator === 'undefined' || !navigator.getGamepads) {
      return;
    }

    let rafId = 0;
    let activePadIdx: number | null = null;
    let seeded = false;
    let prev: Partial<NormalizedPadInput> = {};
    let repeatDir: 'up' | 'down' | 'left' | 'right' | null = null;
    let nextRepeatMs = 0;

    const markNavActive = () => {
      document.body.classList.add('gp-nav-active');
    };
    const clearNavActive = () => {
      document.body.classList.remove('gp-nav-active');
    };
    window.addEventListener('pointerdown', clearNavActive, { passive: true });
    window.addEventListener('mousedown', clearNavActive, { passive: true });

    const pickPad = (pads: (Gamepad | null)[]): Gamepad | null => {
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (!p || !p.connected) continue;
        if (p.buttons.some((b) => b.pressed || b.value > 0.5)) {
          activePadIdx = p.index;
          return p;
        }
      }
      if (activePadIdx !== null) {
        const kept = pads.find((p) => p && p.connected && p.index === activePadIdx);
        if (kept) return kept;
      }
      for (let i = 0; i < pads.length; i++) {
        if (pads[i] && pads[i]!.connected) {
          activePadIdx = pads[i]!.index;
          return pads[i]!;
        }
      }
      return null;
    };

    const tick = (nowMs: number) => {
      rafId = requestAnimationFrame(tick);

      // Pause UI navigation while user is actively remapping a hardware button
      if (document.querySelector('[data-controller-remapping="true"]')) {
        return;
      }

      const pads = navigator.getGamepads();
      const pad = pickPad(pads);
      if (!pad) return;

      const cur = readNormalizedPad(pad, 0.45);
      if (!seeded) {
        seeded = true;
        prev = cur;
        return;
      }
      const justPressed = (key: keyof NormalizedPadInput) =>
        Boolean(cur[key]) && !Boolean(prev[key]);

      const heldDir: 'up' | 'down' | 'left' | 'right' | null = cur.up
        ? 'up'
        : cur.down
        ? 'down'
        : cur.left
        ? 'left'
        : cur.right
        ? 'right'
        : null;

      if (heldDir) {
        if (heldDir !== repeatDir) {
          repeatDir = heldDir;
          nextRepeatMs = nowMs + 360;
          markNavActive();
          moveSpatialFocus(heldDir);
        } else if (nowMs >= nextRepeatMs) {
          nextRepeatMs = nowMs + 125;
          markNavActive();
          moveSpatialFocus(heldDir);
        }
      } else {
        repeatDir = null;
      }

      if (justPressed('confirm')) {
        markNavActive();
        const root = getScopeRoot();
        const active = document.activeElement as HTMLElement | null;
        if (active && root.contains(active) && active !== document.body) {
          active.click();
        } else {
          const list = getFocusableElements(root);
          if (list.length > 0) {
            list[0].focus({ preventScroll: false });
          }
        }
      }

      if (justPressed('back')) {
        markNavActive();
        optsRef.current.onBack();
      }

      const inControllerTab = Boolean(document.querySelector('[data-controller-tab="true"]'));

      if (justPressed('lb') && !inControllerTab) {
        markNavActive();
        optsRef.current.onSwitchTab(-1);
      }

      if (justPressed('rb') && !inControllerTab) {
        markNavActive();
        optsRef.current.onSwitchTab(1);
      }

      if ((justPressed('start') || justPressed('actionY')) && !inControllerTab) {
        markNavActive();
        optsRef.current.onToggleSettings();
      }

      if (justPressed('actionX')) {
        markNavActive();
        optsRef.current.onToggleRadioPlay();
      }

      if (justPressed('select') && !inControllerTab) {
        markNavActive();
        optsRef.current.onToggleRadioDock();
      }

      if (justPressed('rs')) {
        markNavActive();
        optsRef.current.onRadioSkip();
      }

      if (justPressed('ls')) {
        markNavActive();
        optsRef.current.onRadioMute();
      }

      prev = cur;
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointerdown', clearNavActive);
      window.removeEventListener('mousedown', clearNavActive);
      clearNavActive();
    };
  }, [options.enabled]);
}
