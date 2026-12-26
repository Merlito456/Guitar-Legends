import { useEffect, useRef, useState } from 'react';
import { Gamepad2, RotateCcw, X } from 'lucide-react';
import type { AppSettings, FpsMode } from '../types/game';
import { LANE_META } from '../types/game';
import { synthAudio } from '../engine/synthAudio';
import {
  DEFAULT_CONTROLLER_CONFIG,
  GamepadPoller,
  getButtonLabel,
  getLaneBindingLabel,
  getPresetBinding,
  listConnectedControllers,
  triggerGamepadRumble,
  type AxisBinding,
  type ConnectedControllerInfo,
  type ControllerBinding,
  type ControllerPreset,
} from '../engine/GamepadManager';

interface CalibrationSheetProps {
  settings: AppSettings;
  activeTab?: 'sync' | 'controller';
  onTabChange?: (tab: 'sync' | 'controller') => void;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
}

type RemapTarget =
  | { kind: 'lane'; index: number }
  | { kind: 'strumUp' }
  | { kind: 'strumDown' }
  | { kind: 'overdrive' }
  | { kind: 'pause' }
  | { kind: 'back' }
  | { kind: 'restart' };

export function CalibrationSheet({
  settings,
  activeTab,
  onTabChange,
  onUpdate,
  onClose,
}: CalibrationSheetProps) {
  const [internalTab, setInternalTab] = useState<'sync' | 'controller'>('sync');
  const tab = activeTab ?? internalTab;
  const setTab = (next: 'sync' | 'controller') => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [testing, setTesting] = useState(false);
  const [beatFlash, setBeatFlash] = useState(false);
  const [tapDiffs, setTapDiffs] = useState<number[]>([]);
  const lastBeatTimeRef = useRef<number>(0);
  const intervalRef = useRef<number | null>(null);

  // Controller setup state
  const [controllers, setControllers] = useState<ConnectedControllerInfo[]>([]);
  const [pressedLanes, setPressedLanes] = useState<boolean[]>([false, false, false, false, false]);
  const [lastRawBtn, setLastRawBtn] = useState<string | null>(null);
  const [liveInputSummary, setLiveInputSummary] = useState<string>('None yet');
  const [lastKeyEvent, setLastKeyEvent] = useState<string | null>(null);
  const [remapTarget, setRemapTarget] = useState<RemapTarget | null>(null);
  const [wizardStep, setWizardStep] = useState<number | null>(null);
  const wizardDraftRef = useRef<{ lanes: number[]; laneAxes: Array<AxisBinding | null> } | null>(null);
  const wizardStepRef = useRef<number | null>(null);
  wizardStepRef.current = wizardStep;
  const lastWizardAtRef = useRef(0);
  const remapRef = useRef<RemapTarget | null>(null);
  remapRef.current = remapTarget;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    return () => {
      if (intervalRef.current !== null) window.clearInterval(intervalRef.current);
    };
  }, []);

  // Live OEM gamepad discovery + button tester + 1-tap remapper
  useEffect(() => {
    if (tab !== 'controller') return;

    const poller = new GamepadPoller();
    const syncList = () => setControllers(listConnectedControllers());
    syncList();
    window.addEventListener('gamepadconnected', syncList);
    window.addEventListener('gamepaddisconnected', syncList);

    const handleKey = (e: KeyboardEvent) => {
      setLastKeyEvent(`${e.key} (${e.code})`);
    };
    window.addEventListener('keydown', handleKey, { passive: true });

    let rafId = 0;
    let lastSummary = '';
    const poll = () => {
      rafId = requestAnimationFrame(poll);
      const rawPads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pads = listConnectedControllers();
      const primary = pads[0];
      const brand = primary?.brand ?? 'xbox';

      // Build ultra-sensitive live input readout so user can immediately verify what the browser sees
      const activeParts: string[] = [];
      for (let pi = 0; pi < rawPads.length; pi++) {
        const gp = rawPads[pi];
        if (!gp || !gp.connected) continue;
        for (let bi = 0; bi < gp.buttons.length; bi++) {
          const b = gp.buttons[bi];
          if (b && (b.pressed || b.value > 0.08)) {
            activeParts.push(`B${bi}:${b.value.toFixed(2)}`);
          }
        }
        for (let ai = 0; ai < gp.axes.length; ai++) {
          const v = gp.axes[ai] ?? 0;
          if (Math.abs(v) > 0.25 && Math.abs(v - -1) > 0.12) {
            activeParts.push(`A${ai}:${v.toFixed(2)}`);
          }
        }
      }
      const summary = activeParts.length > 0 ? activeParts.join(' · ') : 'None yet';
      if (summary !== lastSummary) {
        lastSummary = summary;
        setLiveInputSummary(summary);
      }

      poller.poll(
        settingsRef.current.controller,
        5,
        {
          onLaneDown: (lane) =>
            setPressedLanes((prev) => prev.map((v, i) => (i === lane ? true : v))),
          onLaneUp: (lane) =>
            setPressedLanes((prev) => prev.map((v, i) => (i === lane ? false : v))),
          onOverdrive: () => {},
          onPause: () => {},
          onConfirm: () => {},
          onRawButton: (btnIdx, pressed) => {
            if (!pressed) return;
            setLastRawBtn(`${getButtonLabel(btnIdx, brand)} (btn ${btnIdx})`);

            const curCtrl = settingsRef.current.controller;
            const makeBase = (): ControllerBinding => {
              const preset = getPresetBinding(curCtrl.preset, brand, 5);
              return curCtrl.customBinding
                ? {
                    ...curCtrl.customBinding,
                    lanes: [...curCtrl.customBinding.lanes],
                    laneAxes: curCtrl.customBinding.laneAxes
                      ? [...curCtrl.customBinding.laneAxes]
                      : [null, null, null, null, null],
                  }
                : {
                    ...preset,
                    lanes: [...preset.lanes],
                    laneAxes: [null, null, null, null, null],
                  };
            };

            const wStep = wizardStepRef.current;
            if (wStep !== null && wizardDraftRef.current) {
              const now = performance.now();
              if (now - lastWizardAtRef.current < 220) return;
              lastWizardAtRef.current = now;
              wizardDraftRef.current.lanes[wStep] = btnIdx;
              wizardDraftRef.current.laneAxes[wStep] = null;
              if (curCtrl.rumbleEnabled) triggerGamepadRumble(0.35, 50);
              if (wStep < 3) {
                setWizardStep(wStep + 1);
              } else {
                const base = makeBase();
                for (let i = 0; i < 4; i++) {
                  const mappedBtn = wizardDraftRef.current.lanes[i];
                  base.lanes[i] = mappedBtn;
                  base.laneAxes![i] = wizardDraftRef.current.laneAxes[i];
                  if (mappedBtn >= 0) {
                    if (base.overdrive === mappedBtn) base.overdrive = null;
                    if (base.pause === mappedBtn) base.pause = null;
                    if (base.back === mappedBtn) base.back = null;
                    if (base.restart === mappedBtn) base.restart = null;
                  }
                }
                base.altLanes = undefined;
                onUpdateRef.current({ controller: { ...curCtrl, customBinding: base } });
                wizardDraftRef.current = null;
                setWizardStep(null);
              }
              return;
            }

            const target = remapRef.current;
            if (!target) return;

            const base = makeBase();
            if (target.kind === 'lane') {
              base.lanes[target.index] = btnIdx;
              base.laneAxes![target.index] = null;
              if (base.overdrive === btnIdx) base.overdrive = null;
              if (base.pause === btnIdx) base.pause = null;
              if (base.back === btnIdx) base.back = null;
              if (base.restart === btnIdx) base.restart = null;
              base.altLanes = undefined;
            } else if (target.kind === 'strumUp') {
              base.strumUp = btnIdx;
            } else if (target.kind === 'strumDown') {
              base.strumDown = btnIdx;
            } else if (target.kind === 'overdrive') {
              base.overdrive = btnIdx;
            } else if (target.kind === 'pause') {
              base.pause = btnIdx;
            } else if (target.kind === 'back') {
              base.back = btnIdx;
            } else if (target.kind === 'restart') {
              base.restart = btnIdx;
            }

            onUpdateRef.current({
              controller: {
                ...curCtrl,
                customBinding: base,
              },
            });
            setRemapTarget(null);
            if (curCtrl.rumbleEnabled) triggerGamepadRumble(0.4, 65);
          },
          onRawAxis: (axisIdx, sign, rest, pressed) => {
            if (!pressed) return;
            setLastRawBtn(`Axis ${axisIdx}${sign === 1 ? '+' : '-'}`);

            const curCtrl = settingsRef.current.controller;
            const makeBase = (): ControllerBinding => {
              const preset = getPresetBinding(curCtrl.preset, brand, 5);
              return curCtrl.customBinding
                ? {
                    ...curCtrl.customBinding,
                    lanes: [...curCtrl.customBinding.lanes],
                    laneAxes: curCtrl.customBinding.laneAxes
                      ? [...curCtrl.customBinding.laneAxes]
                      : [null, null, null, null, null],
                  }
                : {
                    ...preset,
                    lanes: [...preset.lanes],
                    laneAxes: [null, null, null, null, null],
                  };
            };

            const wStep = wizardStepRef.current;
            if (wStep !== null && wizardDraftRef.current) {
              const now = performance.now();
              if (now - lastWizardAtRef.current < 220) return;
              lastWizardAtRef.current = now;
              wizardDraftRef.current.lanes[wStep] = -1;
              wizardDraftRef.current.laneAxes[wStep] = { axis: axisIdx, sign, rest };
              if (curCtrl.rumbleEnabled) triggerGamepadRumble(0.35, 50);
              if (wStep < 3) {
                setWizardStep(wStep + 1);
              } else {
                const base = makeBase();
                for (let i = 0; i < 4; i++) {
                  const mappedBtn = wizardDraftRef.current.lanes[i];
                  base.lanes[i] = mappedBtn;
                  base.laneAxes![i] = wizardDraftRef.current.laneAxes[i];
                  if (mappedBtn >= 0) {
                    if (base.overdrive === mappedBtn) base.overdrive = null;
                    if (base.pause === mappedBtn) base.pause = null;
                    if (base.back === mappedBtn) base.back = null;
                    if (base.restart === mappedBtn) base.restart = null;
                  }
                }
                base.altLanes = undefined;
                onUpdateRef.current({ controller: { ...curCtrl, customBinding: base } });
                wizardDraftRef.current = null;
                setWizardStep(null);
              }
              return;
            }

            const target = remapRef.current;
            if (!target || target.kind !== 'lane') return;

            const base = makeBase();
            base.lanes[target.index] = -1;
            base.laneAxes![target.index] = { axis: axisIdx, sign, rest };
            base.altLanes = undefined;
            onUpdateRef.current({
              controller: {
                ...curCtrl,
                customBinding: base,
              },
            });
            setRemapTarget(null);
            if (curCtrl.rumbleEnabled) triggerGamepadRumble(0.4, 65);
          },
        },
        0.22
      );
    };
    rafId = requestAnimationFrame(poll);

    const listTimer = window.setInterval(syncList, 1000);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(listTimer);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('gamepadconnected', syncList);
      window.removeEventListener('gamepaddisconnected', syncList);
    };
  }, [tab]);

  const toggleMetronomeTest = () => {
    if (testing) {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      setTesting(false);
      return;
    }

    synthAudio.ensureContext();
    setTapDiffs([]);
    setTesting(true);
    let beatCount = 0;

    const triggerBeat = () => {
      lastBeatTimeRef.current = performance.now();
      synthAudio.playMetronomeClick(beatCount % 4 === 0);
      beatCount++;
      setBeatFlash(true);
      window.setTimeout(() => setBeatFlash(false), 110);
    };

    triggerBeat();
    intervalRef.current = window.setInterval(triggerBeat, 500);
  };

  const handleTap = () => {
    if (!testing || lastBeatTimeRef.current === 0) return;
    const now = performance.now();
    let diff = now - lastBeatTimeRef.current;
    if (diff > 250) diff -= 500;
    const clamped = Math.max(-250, Math.min(250, Math.round(diff)));
    const next = [...tapDiffs.slice(-7), clamped];
    setTapDiffs(next);
    const avg = Math.round(next.reduce((a, b) => a + b, 0) / next.length);
    onUpdate({ audioOffsetMs: avg });
    if (settings.hapticsEnabled && navigator.vibrate) {
      navigator.vibrate(10);
    }
  };

  const primaryPad = controllers[0] ?? null;
  const activeBrand = primaryPad?.brand ?? 'xbox';
  const effectiveBinding =
    settings.controller.customBinding ??
    getPresetBinding(settings.controller.preset, activeBrand, 5);

  const updateController = (patch: Partial<AppSettings['controller']>) => {
    onUpdate({ controller: { ...settings.controller, ...patch } });
  };

  const isRemapping = (t: RemapTarget) => {
    if (!remapTarget || remapTarget.kind !== t.kind) return false;
    return t.kind === 'lane' && remapTarget.kind === 'lane'
      ? remapTarget.index === t.index
      : true;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 px-safe bg-black/70 backdrop-blur-sm animate-fade-fast">
      <button
        type="button"
        aria-label="Close calibration"
        onClick={onClose}
        className="absolute inset-0 w-full h-full cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sync and controller settings"
        data-controller-tab={tab === 'controller' ? 'true' : undefined}
        data-controller-remapping={remapTarget || wizardStep !== null ? 'true' : undefined}
        className="relative z-10 w-full max-w-md bg-[#13151B] rounded-t-2xl sm:rounded-2xl border-t sm:border border-white/[0.08] pb-safe sm:pb-0 animate-sheet-up"
      >
        <div className="flex sm:hidden justify-center pt-2.5 pb-1.5">
          <div className="w-8 h-1 rounded-full bg-white/20" />
        </div>

        <div className="px-4 pt-2 sm:pt-4 pb-5 space-y-3 max-h-[86dvh] android-scroll">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-xl font-bold text-[#F4F5F7]">Sync &amp; Controls</h2>
              <p className="text-[11px] text-[#8B92A5]">Audio latency, speed, and controllers</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#8B92A5] hover:bg-white/[0.06]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Section Tabs */}
          <div className="grid grid-cols-2 bg-[#0B0C10] p-0.5 rounded-xl border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTab('sync')}
              className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'sync' ? 'bg-[#F59E0B] text-[#0B0C10]' : 'text-[#8B92A5]'
              }`}
            >
              Audio &amp; Display
            </button>
            <button
              type="button"
              onClick={() => setTab('controller')}
              className={`h-9 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                tab === 'controller' ? 'bg-[#F59E0B] text-[#0B0C10]' : 'text-[#8B92A5]'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5" />
              Controller
            </button>
          </div>

          {tab === 'sync' ? (
            <div className="space-y-4">
              {/* Interactive Tap Calibrator */}
              <div className="rounded-xl bg-[#1A1D26] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#F4F5F7]">Tap-to-beat sync</span>
                  <span className="font-mono-num text-xs text-[#F59E0B]">
                    {settings.audioOffsetMs >= 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs} ms
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={toggleMetronomeTest}
                    className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
                      testing ? 'bg-[#272B36] text-[#F4F5F7]' : 'bg-[#F59E0B] text-[#0B0C10]'
                    }`}
                  >
                    {testing ? 'Stop Click' : 'Start Click'}
                  </button>
                  <button
                    type="button"
                    disabled={!testing}
                    onClick={handleTap}
                    className={`h-9 rounded-lg text-xs font-semibold transition-transform active:scale-95 ${
                      testing
                        ? beatFlash
                          ? 'bg-[#FBBF24] text-[#0B0C10]'
                          : 'bg-[#2C3140] text-[#F4F5F7]'
                        : 'bg-[#20242F] text-[#5B6275] cursor-not-allowed'
                    }`}
                  >
                    Tap on Beat {tapDiffs.length > 0 ? `(${tapDiffs.length})` : ''}
                  </button>
                </div>
              </div>

              {/* Manual Offset Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#9DA5B8]">
                  <span>Audio offset</span>
                  <button
                    type="button"
                    onClick={() => onUpdate({ audioOffsetMs: 0 })}
                    className="text-[#F59E0B] font-medium"
                  >
                    Reset 0 ms
                  </button>
                </div>
                <input
                  type="range"
                  min={-250}
                  max={250}
                  step={5}
                  value={settings.audioOffsetMs}
                  onChange={(e) => onUpdate({ audioOffsetMs: Number(e.target.value) })}
                  className="m3-slider"
                />
                <div className="flex justify-between text-[10px] text-[#6F778B] tabular-nums">
                  <span>-250 ms earlier</span>
                  <span>+250 ms later</span>
                </div>
              </div>

              {/* Highway Speed */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#9DA5B8]">
                  <span>Highway speed (scales with BPM)</span>
                  <span className="font-mono-num text-[#F4F5F7]">{settings.highwaySpeed.toFixed(1)}×</span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={1.6}
                  step={0.1}
                  value={settings.highwaySpeed}
                  onChange={(e) => onUpdate({ highwaySpeed: Number(e.target.value) })}
                  className="m3-slider"
                />
              </div>

              {/* Frame Rate Mode */}
              <div className="flex items-center justify-between gap-2.5">
                <div>
                  <p className="text-xs font-medium text-[#F4F5F7]">Frame rate mode</p>
                  <p className="text-[11px] text-[#8B92A5]">Match display refresh</p>
                </div>
                <div className="flex bg-[#0B0C10] p-0.5 rounded-lg border border-white/[0.06]">
                  {(['auto', '120', '60'] as FpsMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onUpdate({ fpsMode: mode })}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md min-h-[32px] ${
                        settings.fpsMode === mode ? 'bg-[#F59E0B] text-[#0B0C10]' : 'text-[#8B92A5]'
                      }`}
                    >
                      {mode === 'auto' ? 'Auto' : `${mode}Hz`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Toggles */}
              <div className="space-y-1 pt-2 border-t border-white/[0.06]">
                <label className="flex items-center justify-between py-2 min-h-[40px] cursor-pointer">
                  <span className="text-xs text-[#F4F5F7]">Touch haptics on hit</span>
                  <input
                    type="checkbox"
                    checked={settings.hapticsEnabled}
                    onChange={(e) => onUpdate({ hapticsEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#F59E0B]"
                  />
                </label>
                <label className="flex items-center justify-between py-2 min-h-[40px] cursor-pointer">
                  <div>
                    <span className="text-xs text-[#F4F5F7] block">Lyrics auto-captions</span>
                    <span className="text-[10px] text-[#7D8599]">Show synced lyrics in players and gameplay</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.captionsEnabled}
                    onChange={(e) => onUpdate({ captionsEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#F59E0B]"
                  />
                </label>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Detected Hardware Status */}
              <div className="rounded-xl bg-[#1A1D26] p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F4F5F7] truncate">
                    {primaryPad ? primaryPad.name : 'No controller detected'}
                  </span>
                  <span className="text-[11px] font-medium text-[#F59E0B] shrink-0">
                    {primaryPad ? primaryPad.brandLabel : 'USB / BT'}
                  </span>
                </div>
                <p className="text-[11px] text-[#8B92A5] leading-relaxed">
                  {primaryPad
                    ? `${primaryPad.buttonCount} buttons · ${primaryPad.axisCount} axes · ${primaryPad.mapping} mapping${primaryPad.supportsRumble ? ' · rumble ready' : ''}`
                    : 'Plug in or pair BSP-D3, Xbox, PlayStation, Nintendo, Backbone, Razer Kishi, GameSir, Flydigi, Steam Deck, 8BitDo, Logitech, Guitar Hero, Rock Band, Riffmaster, or CRKD.'}
                </p>
                {primaryPad && (primaryPad.brand === 'bsp-d3' || primaryPad.mapping !== 'standard') ? (
                  <p className="text-[10px] text-[#F59E0B] leading-relaxed pt-0.5">
                    BSP-D3 / HID mode detected. Run the guided calibration below to map your real LT, LB, RT, RB (supports both buttons and trigger axes), or pair BSP-D3 with RB + HOME for Xbox mode.
                  </p>
                ) : null}
                {primaryPad ? (
                  <div className="rounded-lg bg-[#0B0C10]/70 border border-white/[0.06] px-2.5 py-1.5 space-y-0.5 text-[10px] font-mono-num">
                    <p className="text-[#D7DCE8] truncate">
                      Live signal: <span className="text-[#F59E0B]">{liveInputSummary}</span>
                    </p>
                    {lastRawBtn !== null ? (
                      <p className="text-[#9DA5B8] truncate">Last button/axis: {lastRawBtn}</p>
                    ) : null}
                    {lastKeyEvent !== null ? (
                      <p className="text-[#9DA5B8] truncate">Last key event: {lastKeyEvent}</p>
                    ) : null}
                  </div>
                ) : null}
                <div className="pt-1.5">
                  {wizardStep === null ? (
                    <button
                      type="button"
                      onClick={() => {
                        setRemapTarget(null);
                        lastWizardAtRef.current = 0;
                        wizardDraftRef.current = {
                          lanes: [...effectiveBinding.lanes],
                          laneAxes: effectiveBinding.laneAxes
                            ? [...effectiveBinding.laneAxes]
                            : [null, null, null, null, null],
                        };
                        setWizardStep(0);
                      }}
                      className="w-full h-9 rounded-lg bg-[#F59E0B] text-[#0B0C10] text-xs font-semibold active:scale-[0.99] transition-transform"
                    >
                      Calibrate LT → LB → RT → RB
                    </button>
                  ) : (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/50 px-3 py-2">
                      <span className="text-xs font-semibold text-[#F4F5F7]">
                        Step {wizardStep + 1}/4:{' '}
                        {['Pull LT (Green)', 'Press LB (Red)', 'Pull RT (Amber)', 'Press RB (Cobalt)'][wizardStep]}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (wizardStep < 3) {
                              setWizardStep(wizardStep + 1);
                            } else {
                              wizardDraftRef.current = null;
                              setWizardStep(null);
                            }
                          }}
                          className="text-[11px] font-medium text-[#A3ABC0]"
                        >
                          Skip
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            wizardDraftRef.current = null;
                            setWizardStep(null);
                          }}
                          className="text-[11px] font-medium text-[#F59E0B]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Preset Profile Selector */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#9DA5B8]">Layout profile</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'triggers', label: 'Triggers', desc: 'LT / LB / RT / RB' },
                      { id: 'shifted', label: 'Shifted HID', desc: '8 / 6 / 9 / 7' },
                      { id: 'face', label: 'Face Pad', desc: 'D-Pad + A/B' },
                      { id: 'guitar', label: 'Guitar', desc: 'GH / RB Fret' },
                    ] as Array<{ id: ControllerPreset; label: string; desc: string }>
                  ).map((p) => {
                    const active = settings.controller.preset === p.id && !settings.controller.customBinding;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => updateController({ preset: p.id, customBinding: null })}
                        className={`py-2 px-1.5 rounded-lg border text-center min-h-[46px] transition-colors ${
                          active
                            ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0C10]'
                            : 'bg-[#1A1D26] border-white/[0.06] text-[#D7DCE8]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold">{p.label}</div>
                        <div className={`text-[9px] mt-0.5 ${active ? 'text-[#0B0C10]/75' : 'text-[#8B92A5]'}`}>
                          {p.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Fret Tester + 1-Tap Custom Button Remapper */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-[#9DA5B8]">
                    {remapTarget ? 'Press any button on your controller...' : 'Tap a lane below to remap'}
                  </p>
                  {settings.controller.customBinding ? (
                    <button
                      type="button"
                      onClick={() => {
                        setRemapTarget(null);
                        updateController({ customBinding: null });
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[#F59E0B]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-5 gap-1">
                  {LANE_META.map((meta, i) => {
                    const pressed = pressedLanes[i];
                    const remapping = isRemapping({ kind: 'lane', index: i });
                    return (
                      <button
                        key={meta.name}
                        type="button"
                        onClick={() =>
                          setRemapTarget(remapping ? null : { kind: 'lane', index: i })
                        }
                        style={{
                          borderColor: remapping ? '#FFFFFF' : pressed ? meta.glow : `${meta.color}88`,
                          backgroundColor: pressed ? meta.color : '#171A23',
                        }}
                        className="py-2 px-1 rounded-lg border-2 text-center transition-colors min-h-[46px]"
                      >
                        <div className={`text-[9px] font-semibold ${pressed ? 'text-[#0B0C10]' : 'text-[#D7DCE8]'}`}>
                          {meta.name}
                        </div>
                        <div className={`text-[9px] font-mono truncate mt-0.5 ${pressed ? 'text-[#0B0C10]/85' : 'text-[#9DA5B8]'}`}>
                          {remapping ? '...' : getLaneBindingLabel(effectiveBinding, i, activeBrand)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Secondary Action Bindings */}
                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  {(
                    [
                      { target: { kind: 'overdrive' as const }, label: 'Power Mode', val: effectiveBinding.overdrive },
                      { target: { kind: 'pause' as const }, label: 'Pause', val: effectiveBinding.pause },
                      { target: { kind: 'back' as const }, label: 'Back / List', val: effectiveBinding.back ?? (activeBrand === 'nintendo' ? 0 : 1) },
                      { target: { kind: 'restart' as const }, label: 'Restart', val: effectiveBinding.restart ?? 3 },
                      { target: { kind: 'strumUp' as const }, label: 'Strum Up', val: effectiveBinding.strumUp },
                      { target: { kind: 'strumDown' as const }, label: 'Strum Down', val: effectiveBinding.strumDown },
                    ]
                  ).map((row) => {
                    const active = isRemapping(row.target);
                    return (
                      <button
                        key={row.label}
                        type="button"
                        onClick={() => setRemapTarget(active ? null : row.target)}
                        className={`px-2.5 py-2 rounded-lg border flex items-center justify-between text-[11px] min-h-[38px] ${
                          active
                            ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F4F5F7]'
                            : 'border-white/[0.06] bg-[#171A23] text-[#D7DCE8]'
                        }`}
                      >
                        <span>{row.label}</span>
                        <span className="font-mono text-[#F59E0B]">
                          {active ? 'Press...' : getButtonLabel(row.val, activeBrand)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Strum & Rumble Toggles */}
              <div className="space-y-0.5 pt-2 border-t border-white/[0.06]">
                <label className="flex items-center justify-between py-1.5 min-h-[40px] cursor-pointer">
                  <div>
                    <span className="text-xs text-[#F4F5F7] block">Require strum bar</span>
                    <span className="text-[10px] text-[#7D8599]">Turn on for plastic Guitar Hero guitars</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.controller.strumRequired}
                    onChange={(e) => updateController({ strumRequired: e.target.checked })}
                    className="w-4 h-4 accent-[#F59E0B]"
                  />
                </label>
                <label className="flex items-center justify-between py-1.5 min-h-[40px] cursor-pointer">
                  <span className="text-xs text-[#F4F5F7]">Controller rumble feedback</span>
                  <input
                    type="checkbox"
                    checked={settings.controller.rumbleEnabled}
                    onChange={(e) => updateController({ rumbleEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#F59E0B]"
                  />
                </label>
                {primaryPad?.supportsRumble ? (
                  <button
                    type="button"
                    onClick={() => triggerGamepadRumble(0.65, 160)}
                    className="text-[11px] font-semibold text-[#F59E0B] py-1"
                  >
                    Test vibration
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setRemapTarget(null);
                    onUpdate({ controller: DEFAULT_CONTROLLER_CONFIG });
                  }}
                  className="block text-[11px] text-[#8B92A5] hover:text-[#F4F5F7] py-1"
                >
                  Restore default OEM bindings
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
