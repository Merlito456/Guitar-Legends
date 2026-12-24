/**
 * Universal OEM Gamepad & Guitar Controller Manager.
 * Covers Xbox (360/One/Series/Elite/PowerA/PDP/Turtle Beach/Scuf/Nacon/Thrustmaster/HORI),
 * PlayStation (DS3/DS4/DualSense/DualSense Edge/Qanba/Victrix),
 * Nintendo (Switch Pro/Joy-Con/PowerA/HORI/PDP),
 * Mobile & Handhelds (Backbone One/Razer Kishi & Wolverine/GameSir/Flydigi/MOGA/Steam Deck/
 * ROG Ally/Legion Go/GuliKit/EasySMX/Retroid/Odin/Abxylute/MFi),
 * Cloud & PC OEMs (Logitech/8BitDo/SteelSeries/Stadia/Amazon Luna/HyperX),
 * and Dedicated Guitars (Guitar Hero/Rock Band/Riffmaster/CRKD Les Paul/Santroller/Raphnet).
 */

export type ControllerBrand =
  | 'xbox'
  | 'playstation'
  | 'nintendo'
  | 'guitar'
  | '8bitdo'
  | 'logitech'
  | 'mobile-clip'
  | 'bsp-d3'
  | 'handheld'
  | 'generic';

export type ControllerPreset = 'triggers' | 'shifted' | 'face' | 'guitar';

export interface AxisBinding {
  axis: number;
  sign: 1 | -1;
  rest: number;
}

export interface ControllerBinding {
  lanes: number[]; // primary button indices for lanes 0..4 (-1 when bound to an axis)
  laneAxes?: Array<AxisBinding | null>; // optional analog trigger axis bindings for lanes 0..4
  altLanes?: number[][]; // alternate button indices per lane (D-pad / face / shoulder fallbacks)
  strumUp: number | null;
  strumDown: number | null;
  overdrive: number | null;
  pause: number | null;
  confirm: number | null;
  back: number | null;
  restart: number | null;
  leftBumper: number | null;
  rightBumper: number | null;
  whammyAxis: number | null;
}

export interface ControllerConfig {
  preset: ControllerPreset;
  strumRequired: boolean; // For dedicated plastic guitar controllers
  rumbleEnabled: boolean;
  deadzone: number;
  customBinding: ControllerBinding | null;
}

export interface ConnectedControllerInfo {
  index: number;
  id: string;
  name: string;
  brand: ControllerBrand;
  brandLabel: string;
  mapping: string;
  buttonCount: number;
  axisCount: number;
  supportsRumble: boolean;
}

export interface ControllerEvents {
  onLaneDown: (lane: number) => void;
  onLaneUp: (lane: number) => void;
  onOverdrive: () => void;
  onPause: () => void;
  onConfirm: () => void;
  onBack?: () => void;
  onRestart?: () => void;
  onDirPress?: (dir: 'up' | 'down' | 'left' | 'right') => void;
  onWhammy?: (amount: number) => void;
  onRawButton?: (buttonIndex: number, pressed: boolean) => void;
  onRawAxis?: (axisIndex: number, sign: 1 | -1, rest: number, pressed: boolean) => void;
}

export interface NormalizedPadInput {
  pad: Gamepad;
  brand: ControllerBrand;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  confirm: boolean;
  back: boolean;
  actionX: boolean; // Square / X / Nintendo Y
  actionY: boolean; // Triangle / Y / Nintendo X
  lb: boolean;
  rb: boolean;
  lt: boolean;
  rt: boolean;
  select: boolean; // View / Share / Minus
  start: boolean; // Menu / Options / Plus
  ls: boolean; // L3
  rs: boolean; // R3
  guide: boolean; // Home / Xbox / PS
}

export const DEFAULT_CONTROLLER_CONFIG: ControllerConfig = {
  preset: 'triggers',
  strumRequired: false,
  rumbleEnabled: true,
  deadzone: 0.45,
  customBinding: null,
};

export function detectControllerBrand(id: string): { brand: ControllerBrand; label: string; name: string } {
  const lower = id.toLowerCase();

  // Dedicated Guitar Hero / Rock Band / Clone Hero / Riffmaster / CRKD hardware
  if (
    lower.includes('guitar') ||
    lower.includes('riffmaster') ||
    lower.includes('rock band') ||
    lower.includes('les paul') ||
    lower.includes('x-plorer') ||
    lower.includes('xplorer') ||
    lower.includes('stratocaster') ||
    lower.includes('jaguar') ||
    lower.includes('harmonix') ||
    lower.includes('redoctane') ||
    lower.includes('crkd') ||
    lower.includes('santroller') ||
    lower.includes('raphnet') ||
    lower.includes('1bad') ||
    lower.includes('12ba') ||
    lower.includes('1430') ||
    lower.includes('3651')
  ) {
    return { brand: 'guitar', label: 'Guitar Controller', name: cleanPadName(id, 'Guitar Controller') };
  }

  // PlayStation (Sony VID 054c, DualSense, DualSense Edge, DS3/4, Qanba, Victrix PS)
  if (
    lower.includes('054c') ||
    lower.includes('dualsense') ||
    lower.includes('dualshock') ||
    lower.includes('playstation') ||
    lower.includes('ps3') ||
    lower.includes('ps4') ||
    lower.includes('ps5') ||
    lower.includes('wireless controller') ||
    lower.includes('qanba')
  ) {
    return { brand: 'playstation', label: 'PlayStation', name: cleanPadName(id, 'PlayStation Controller') };
  }

  // Handheld PCs / Android Gaming Handhelds (Steam Deck 28de, ROG Ally, Legion Go, Odin, Retroid)
  if (
    lower.includes('28de') ||
    lower.includes('steam deck') ||
    lower.includes('steam virtual') ||
    lower.includes('rog ally') ||
    lower.includes('legion go') ||
    lower.includes('odin') ||
    lower.includes('retroid') ||
    lower.includes('anbernic') ||
    lower.includes('abxylute')
  ) {
    return { brand: 'handheld', label: 'Handheld PC', name: cleanPadName(id, 'Handheld Controller') };
  }

  // Nintendo (VID 057e, Switch Pro, Joy-Con, Horipad Switch)
  if (
    lower.includes('057e') ||
    lower.includes('nintendo') ||
    lower.includes('pro controller') ||
    lower.includes('joy-con') ||
    lower.includes('joycon') ||
    lower.includes('switch')
  ) {
    return { brand: 'nintendo', label: 'Nintendo', name: cleanPadName(id, 'Nintendo Controller') };
  }

  // BSP-D3 / ShanWan / ShootingPlus V3 telescopic Bluetooth controllers
  if (
    /\bbsp[-\s]?d3\b/i.test(id) ||
    /\bd3\b/i.test(id) ||
    lower.includes('shootingplus') ||
    lower.includes('shanwan')
  ) {
    return { brand: 'bsp-d3', label: 'BSP-D3', name: cleanPadName(id, 'BSP-D3 Controller') };
  }

  // Mobile Android/iOS Clips & Third-Party Wireless Pads
  if (
    lower.includes('358a') || // Backbone
    lower.includes('backbone') ||
    lower.includes('kishi') ||
    lower.includes('raiju') ||
    lower.includes('gamesir') ||
    lower.includes('3537') || // GameSir
    lower.includes('flydigi') ||
    lower.includes('37d7') || // Flydigi
    lower.includes('moga') ||
    lower.includes('20d6') || // PowerA MOGA
    lower.includes('razer') ||
    lower.includes('1532') || // Razer
    lower.includes('easysmx') ||
    lower.includes('machenike') ||
    lower.includes('gulikit') ||
    lower.includes('05ac') || // Apple MFi
    lower.includes('nimbus') ||
    lower.includes('stratus') ||
    lower.includes('1038') // SteelSeries
  ) {
    return { brand: 'mobile-clip', label: 'Mobile Pad', name: cleanPadName(id, 'Mobile Gamepad') };
  }

  // 8BitDo (VID 2dc8)
  if (lower.includes('2dc8') || lower.includes('8bitdo')) {
    return { brand: '8bitdo', label: '8BitDo', name: cleanPadName(id, '8BitDo Controller') };
  }

  // Logitech (VID 046d)
  if (lower.includes('046d') || lower.includes('logitech')) {
    return { brand: 'logitech', label: 'Logitech', name: cleanPadName(id, 'Logitech Controller') };
  }

  // Xbox & Licensed OEM XInput (Microsoft 045e, PowerA 24c6, PDP 0e6f, Turtle Beach 10f5, Nacon 146b, Thrustmaster 044f, HORI 0f0d, HyperX 0951, Scuf, Mad Catz 0738)
  if (
    lower.includes('045e') ||
    lower.includes('xinput') ||
    lower.includes('xbox') ||
    lower.includes('24c6') ||
    lower.includes('0e6f') ||
    lower.includes('10f5') ||
    lower.includes('146b') ||
    lower.includes('044f') ||
    lower.includes('0f0d') ||
    lower.includes('0951') ||
    lower.includes('0738') ||
    lower.includes('wolverine') ||
    lower.includes('powera') ||
    lower.includes('hori') ||
    lower.includes('scuf') ||
    lower.includes('nacon') ||
    lower.includes('victrix') ||
    lower.includes('turtle beach') ||
    lower.includes('thrustmaster') ||
    lower.includes('stadia') ||
    lower.includes('18d1') || // Google Stadia
    lower.includes('luna') ||
    lower.includes('0171') || // Amazon Luna
    lower.includes('1949') // Amazon
  ) {
    return { brand: 'xbox', label: 'Xbox / XInput', name: cleanPadName(id, 'Xbox Controller') };
  }

  return { brand: 'generic', label: 'OEM / HID', name: cleanPadName(id, 'Game Controller') };
}

function cleanPadName(raw: string, fallback: string): string {
  const stripped = raw
    .replace(/\([^)]*vendor:[^)]*\)/gi, '')
    .replace(/\bSTANDARD GAMEPAD\b/gi, '')
    .trim();
  return stripped.length > 0 ? stripped.slice(0, 42) : fallback;
}

/**
 * Decodes D-Pad / Hat-Switch axes across standard, DirectInput, Android HID,
 * Logitech, and third-party USB adapter layouts.
 */
export function decodePadDirections(
  pad: Gamepad,
  deadzone = 0.5
): { up: boolean; down: boolean; left: boolean; right: boolean } {
  const btn = (i: number) =>
    i >= 0 && i < pad.buttons.length && (pad.buttons[i].pressed || pad.buttons[i].value > deadzone);

  let up = btn(12);
  let down = btn(13);
  let left = btn(14);
  let right = btn(15);

  const axes = pad.axes;
  // Left analog stick navigation
  if (axes.length >= 2) {
    if (axes[1] < -0.6) up = true;
    else if (axes[1] > 0.6) down = true;
    if (axes[0] < -0.6) left = true;
    else if (axes[0] > 0.6) right = true;
  }

  // Non-standard DirectInput / Android HID D-pad axes (axes[6/7] or axes[4/5])
  if (pad.mapping !== 'standard') {
    if (axes.length >= 8) {
      if (axes[7] < -0.6) up = true;
      else if (axes[7] > 0.6) down = true;
      if (axes[6] < -0.6) left = true;
      else if (axes[6] > 0.6) right = true;
    }
    // Windows / Android HID POV Hat Switch on axis 9 (steps of 2/7 from -1.0 to +1.0; >1.1 = neutral)
    if (axes.length >= 10) {
      const hat = axes[9];
      if (hat >= -1.05 && hat <= 1.05) {
        if (hat <= -0.65 || hat >= 0.9) up = true;
        if (hat >= -0.8 && hat <= -0.05) right = true;
        if (hat >= -0.2 && hat <= 0.55) down = true;
        if (hat >= 0.35 && hat <= 1.05) left = true;
      }
    }
  }

  return { up, down, left, right };
}

/**
 * Normalizes any connected OEM gamepad into logical UI buttons regardless of
 * brand (Xbox / PlayStation / Nintendo / Guitar / DirectInput / Handheld / MFi).
 */
export function readNormalizedPad(pad: Gamepad, deadzone = 0.45): NormalizedPadInput {
  const { brand } = detectControllerBrand(pad.id);
  const btn = (i: number) =>
    i >= 0 && i < pad.buttons.length && (pad.buttons[i].pressed || pad.buttons[i].value > deadzone);
  const dirs = decodePadDirections(pad, deadzone);

  const isNintendo = brand === 'nintendo';
  const isGuitar = brand === 'guitar';

  // Physical W3C standard positions:
  // 0 = bottom (Xbox A / PS Cross / Nintendo B / GH Green)
  // 1 = right  (Xbox B / PS Circle / Nintendo A / GH Red)
  // 2 = left   (Xbox X / PS Square / Nintendo Y / GH Blue)
  // 3 = top    (Xbox Y / PS Triangle / Nintendo X / GH Yellow)
  const confirm = isNintendo ? btn(1) : btn(0);
  const back = isNintendo ? btn(0) : isGuitar ? btn(1) : btn(1);

  return {
    pad,
    brand,
    ...dirs,
    confirm,
    back,
    actionX: btn(2),
    actionY: btn(3),
    lb: btn(4),
    rb: btn(5),
    lt: btn(6),
    rt: btn(7),
    select: btn(8),
    start: btn(9),
    ls: btn(10),
    rs: btn(11),
    guide: btn(16),
  };
}

export function getPresetBinding(
  preset: ControllerPreset,
  brand: ControllerBrand,
  laneCount: 4 | 5
): ControllerBinding {
  const isNintendo = brand === 'nintendo';

  if (preset === 'guitar' || brand === 'guitar') {
    // Standard GH / RB / Clone Hero / Riffmaster / CRKD HID mapping:
    // Green=0, Red=1, Yellow=3, Blue=2, Orange=4
    return {
      lanes: laneCount === 5 ? [0, 1, 3, 2, 4] : [0, 1, 3, 2],
      altLanes: [
        [6], // LT backup
        [4], // LB backup
        [7], // RT backup
        [5], // RB backup
        [10], // L3 / Solo button backup
      ],
      strumUp: 12,
      strumDown: 13,
      overdrive: 8, // Back / Select / Star Power
      pause: 9, // Start / Options
      confirm: 0, // Green Fret
      back: 1, // Red Fret
      restart: 3, // Yellow Fret
      leftBumper: 4,
      rightBumper: 5,
      whammyAxis: 2,
    };
  }

  if (preset === 'face') {
    // Face-button arcade layout (Switch / DS4 / DualSense / Xbox / Mobile Clips / Handhelds)
    return {
      lanes: [14, 12, 15, 0, 1],
      altLanes: [
        [6], // L2 / LT / ZL
        [4], // L1 / LB / L
        [7], // R2 / RT / ZR
        [5, 2], // R1 / RB / R or X/Square
        [3], // Y / Triangle / X
      ],
      strumUp: null,
      strumDown: null,
      overdrive: 8,
      pause: 9,
      confirm: isNintendo ? 1 : 0,
      back: isNintendo ? 0 : 1,
      restart: 3,
      leftBumper: 4,
      rightBumper: 5,
      whammyAxis: null,
    };
  }

  if (preset === 'shifted') {
    // Shifted HID / Bluetooth shoulder layout (common on BSP-D3 / DS4 clones where LT=Share/8, RT=Options/9, LB=6, RB=7)
    return {
      lanes: laneCount === 5 ? [8, 6, 9, 7, 0] : [8, 6, 9, 7],
      altLanes: [
        [14],
        [4],
        [15],
        [5],
        [2, 3],
      ],
      strumUp: null,
      strumDown: null,
      overdrive: 10,
      pause: 11,
      confirm: isNintendo ? 1 : 0,
      back: isNintendo ? 0 : 1,
      restart: 3,
      leftBumper: 6,
      rightBumper: 7,
      whammyAxis: null,
    };
  }

  // Default 'triggers': LT, LB, RT, RB layout
  // L2/LT = Green, L1/LB = Red, R2/RT = Amber, R1/RB = Cobalt, A/Cross (or B on Nintendo) = Violet
  return {
    lanes: laneCount === 5 ? [6, 4, 7, 5, 0] : [6, 4, 7, 5],
    altLanes: [
      [14], // D-pad Left
      [12], // D-pad Up
      [15], // D-pad Right
      [13], // D-pad Down
      [2, 3], // Face X/Y fallback for 5th lane
    ],
    strumUp: null,
    strumDown: null,
    overdrive: 8, // Select / View / Share / Minus
    pause: 9, // Start / Options / Menu / Plus
    confirm: isNintendo ? 1 : 0,
    back: isNintendo ? 0 : 1,
    restart: 3,
    leftBumper: 4,
    rightBumper: 5,
    whammyAxis: null,
  };
}

export function getButtonLabel(index: number | null, brand: ControllerBrand): string {
  if (index === null || index < 0) return 'Unbound';
  if (brand === 'playstation') {
    const map: Record<number, string> = {
      0: 'Cross', 1: 'Circle', 2: 'Square', 3: 'Triangle',
      4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2',
      8: 'Share', 9: 'Options', 10: 'L3', 11: 'R3',
      12: 'D-Up', 13: 'D-Down', 14: 'D-Left', 15: 'D-Right',
      16: 'PS', 17: 'Touchpad',
    };
    return map[index] ?? `Btn ${index}`;
  }
  if (brand === 'nintendo') {
    const map: Record<number, string> = {
      0: 'B', 1: 'A', 2: 'Y', 3: 'X',
      4: 'L', 5: 'R', 6: 'ZL', 7: 'ZR',
      8: 'Minus', 9: 'Plus', 10: 'L-Stick', 11: 'R-Stick',
      12: 'D-Up', 13: 'D-Down', 14: 'D-Left', 15: 'D-Right',
      16: 'Home', 17: 'Capture',
    };
    return map[index] ?? `Btn ${index}`;
  }
  if (brand === 'guitar') {
    const map: Record<number, string> = {
      0: 'Green Fret', 1: 'Red Fret', 2: 'Blue Fret', 3: 'Yellow Fret', 4: 'Orange Fret',
      8: 'Star Power', 9: 'Start', 12: 'Strum Up', 13: 'Strum Down',
    };
    return map[index] ?? `Fret/Btn ${index}`;
  }
  if (brand === 'bsp-d3') {
    const map: Record<number, string> = {
      0: 'A', 1: 'B', 2: 'X', 3: 'Y',
      4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT',
      8: 'Select', 9: 'Start', 10: 'L3', 11: 'R3',
      12: 'D-Up', 13: 'D-Down', 14: 'D-Left', 15: 'D-Right',
      16: 'Home', 17: 'Turbo',
    };
    return map[index] ?? `Btn ${index}`;
  }
  // Xbox / XInput / Mobile Clip / Handheld / Logitech / 8BitDo / Generic
  const map: Record<number, string> = {
    0: 'A', 1: 'B', 2: 'X', 3: 'Y',
    4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT',
    8: 'View', 9: 'Menu', 10: 'LS', 11: 'RS',
    12: 'D-Up', 13: 'D-Down', 14: 'D-Left', 15: 'D-Right',
    16: 'Guide', 17: 'Share',
  };
  return map[index] ?? `Btn ${index}`;
}

export function getLaneBindingLabel(
  binding: ControllerBinding,
  laneIndex: number,
  brand: ControllerBrand
): string {
  const axis = binding.laneAxes?.[laneIndex];
  if (axis) {
    return `Axis ${axis.axis}${axis.sign === 1 ? '+' : '-'}`;
  }
  return getButtonLabel(binding.lanes[laneIndex] ?? null, brand);
}

export function listConnectedControllers(): ConnectedControllerInfo[] {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return [];
  const pads = navigator.getGamepads();
  const list: ConnectedControllerInfo[] = [];
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (!pad || !pad.connected) continue;
    const info = detectControllerBrand(pad.id);
    const hasRumble = Boolean(
      (pad as Gamepad & { vibrationActuator?: { playEffect?: unknown } }).vibrationActuator?.playEffect
    );
    list.push({
      index: pad.index,
      id: pad.id,
      name: info.name,
      brand: info.brand,
      brandLabel: info.label,
      mapping: pad.mapping || 'raw',
      buttonCount: pad.buttons.length,
      axisCount: pad.axes.length,
      supportsRumble: hasRumble,
    });
  }
  return list;
}

export function triggerGamepadRumble(strength: number, durationMs: number) {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
  const pads = navigator.getGamepads();
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i] as (Gamepad & {
      vibrationActuator?: {
        playEffect?: (
          type: string,
          params: { duration: number; strongMagnitude: number; weakMagnitude: number }
        ) => Promise<void>;
      };
    }) | null;
    if (pad && pad.connected && pad.vibrationActuator?.playEffect) {
      pad.vibrationActuator
        .playEffect('dual-rumble', {
          duration: durationMs,
          strongMagnitude: Math.min(1, strength),
          weakMagnitude: Math.min(1, strength * 0.7),
        })
        .catch(() => {});
    }
  }
}

export class GamepadPoller {
  private prevRawButtons = new Map<number, boolean[]>();
  private restAxes = new Map<number, number[]>();
  private prevRawAxes = new Map<number, Array<1 | -1 | 0>>();
  private prevLaneState: boolean[] = [false, false, false, false, false];
  private prevStrumUp = false;
  private prevStrumDown = false;
  private prevOverdrive = false;
  private prevPause = false;
  private prevConfirm = false;
  private prevBack = false;
  private prevRestart = false;
  private prevDirs = { up: false, down: false, left: false, right: false };
  private activePadIndex: number | null = null;
  private seeded = false;

  public reset() {
    this.prevRawButtons.clear();
    this.restAxes.clear();
    this.prevRawAxes.clear();
    this.prevLaneState = [false, false, false, false, false];
    this.prevStrumUp = false;
    this.prevStrumDown = false;
    this.prevOverdrive = false;
    this.prevPause = false;
    this.prevConfirm = false;
    this.prevBack = false;
    this.prevRestart = false;
    this.prevDirs = { up: false, down: false, left: false, right: false };
    this.activePadIndex = null;
    this.seeded = false;
  }

  private pickActivePad(pads: (Gamepad | null)[], deadzone: number): Gamepad | null {
    // Prefer whichever connected controller is actively sending a button or axis input
    const btnThresh = Math.min(deadzone, 0.2);
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      const anyBtn = p.buttons.some((b) => b.pressed || b.value > btnThresh);
      if (anyBtn) {
        this.activePadIndex = p.index;
        return p;
      }
      const baseline = this.restAxes.get(p.index);
      if (baseline && baseline.length === p.axes.length) {
        const anyAxis = p.axes.some((v, idx) => Math.abs((v ?? 0) - (baseline[idx] ?? 0)) > 0.35);
        if (anyAxis) {
          this.activePadIndex = p.index;
          return p;
        }
      }
    }
    if (this.activePadIndex !== null) {
      const remembered = pads.find((p) => p && p.connected && p.index === this.activePadIndex);
      if (remembered) return remembered;
    }
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i]!.connected) {
        this.activePadIndex = pads[i]!.index;
        return pads[i]!;
      }
    }
    return null;
  }

  public poll(
    config: ControllerConfig,
    laneCount: 4 | 5,
    events: ControllerEvents,
    rawButtonThreshold?: number
  ): boolean {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return false;
    const pads = navigator.getGamepads();
    const activePad = this.pickActivePad(pads, config.deadzone);
    if (!activePad) return false;

    const { brand } = detectControllerBrand(activePad.id);
    const binding = config.customBinding ?? getPresetBinding(config.preset, brand, laneCount);
    const buttons = activePad.buttons;
    const deadzone = config.deadzone;
    const rawThresh = rawButtonThreshold ?? deadzone;

    const isBtnDown = (idx: number | null | undefined, thresh = deadzone): boolean => {
      if (idx === null || idx === undefined || idx < 0 || idx >= buttons.length) return false;
      const b = buttons[idx];
      return b.pressed || b.value > thresh;
    };

    const dirs = decodePadDirections(activePad, deadzone);
    const backIdx = binding.back ?? (brand === 'nintendo' ? 0 : 1);
    const restartIdx = binding.restart ?? 3;

    // Seed initial held button state without firing phantom edge triggers on screen transitions
    if (!this.seeded) {
      this.seeded = true;
      const initialRaw: boolean[] = new Array(buttons.length);
      for (let i = 0; i < buttons.length; i++) initialRaw[i] = isBtnDown(i);
      this.prevRawButtons.set(activePad.index, initialRaw);
      const initialAxes: number[] = [];
      const initialAxisDirs: Array<1 | -1 | 0> = [];
      for (let i = 0; i < activePad.axes.length; i++) {
        initialAxes.push(activePad.axes[i] ?? 0);
        initialAxisDirs.push(0);
      }
      this.restAxes.set(activePad.index, initialAxes);
      this.prevRawAxes.set(activePad.index, initialAxisDirs);
      this.prevDirs = dirs;
      this.prevConfirm = isBtnDown(binding.confirm);
      this.prevBack = isBtnDown(backIdx);
      this.prevRestart = isBtnDown(restartIdx);
      this.prevPause = isBtnDown(binding.pause);
      this.prevOverdrive = isBtnDown(binding.overdrive);
      return true;
    }

    // Emit raw button edges for live tester / custom button remapper
    const prevRaw = this.prevRawButtons.get(activePad.index) ?? [];
    const nextRaw: boolean[] = new Array(buttons.length);
    for (let i = 0; i < buttons.length; i++) {
      const pressed = isBtnDown(i, rawThresh);
      nextRaw[i] = pressed;
      if (pressed !== Boolean(prevRaw[i])) {
        events.onRawButton?.(i, pressed);
      }
    }
    this.prevRawButtons.set(activePad.index, nextRaw);

    // Track analog axis baselines and emit raw axis edges (supports BSP-D3 / HID triggers on axes)
    let baseline = this.restAxes.get(activePad.index);
    if (!baseline || baseline.length !== activePad.axes.length) {
      baseline = activePad.axes.map((v) => v ?? 0);
      this.restAxes.set(activePad.index, baseline);
    }
    const prevAxisDirs = this.prevRawAxes.get(activePad.index) ?? [];
    const nextAxisDirs: Array<1 | -1 | 0> = new Array(activePad.axes.length);
    for (let i = 0; i < activePad.axes.length; i++) {
      const val = activePad.axes[i] ?? 0;
      const rest = baseline[i] ?? 0;
      const delta = val - rest;
      const prevDir = prevAxisDirs[i] ?? 0;
      let nextDir: 1 | -1 | 0 = 0;
      if (prevDir !== 0) {
        if (Math.abs(delta) > 0.3 && Math.sign(delta) === prevDir) {
          nextDir = prevDir;
        }
      } else if (Math.abs(delta) > 0.55) {
        nextDir = delta > 0 ? 1 : -1;
      }
      nextAxisDirs[i] = nextDir;
      if (nextDir !== prevDir) {
        if (nextDir !== 0) {
          events.onRawAxis?.(i, nextDir, rest, true);
        } else {
          events.onRawAxis?.(i, prevDir as 1 | -1, rest, false);
        }
      }
    }
    this.prevRawAxes.set(activePad.index, nextAxisDirs);

    // Unified direction decoder (supports buttons 12-15, analog stick, DirectInput axes 6/7 & POV hat axis 9)
    if (dirs.up && !this.prevDirs.up) events.onDirPress?.('up');
    if (dirs.down && !this.prevDirs.down) events.onDirPress?.('down');
    if (dirs.left && !this.prevDirs.left) events.onDirPress?.('left');
    if (dirs.right && !this.prevDirs.right) events.onDirPress?.('right');
    this.prevDirs = dirs;

    // Check D-pad / Strum bar (buttons 12/13 + DirectInput/HAT axis fallback)
    let strumUp = isBtnDown(binding.strumUp);
    let strumDown = isBtnDown(binding.strumDown);
    if (!strumUp && !strumDown && activePad.mapping !== 'standard') {
      if (dirs.up) strumUp = true;
      else if (dirs.down) strumDown = true;
    }

    const strumTriggered =
      (strumUp && !this.prevStrumUp) || (strumDown && !this.prevStrumDown);
    this.prevStrumUp = strumUp;
    this.prevStrumDown = strumDown;

    // Resolve lane presses across primary button, analog axis binding, and alternate fallbacks
    const nextLanes = [false, false, false, false, false];
    for (let lane = 0; lane < laneCount; lane++) {
      const axisBind = binding.laneAxes?.[lane];
      let axisDown = false;
      if (axisBind && axisBind.axis >= 0 && axisBind.axis < activePad.axes.length) {
        const delta = (activePad.axes[axisBind.axis] ?? 0) - axisBind.rest;
        const threshold = Math.min(0.65, Math.max(0.28, deadzone));
        axisDown = axisBind.sign === 1 ? delta > threshold : delta < -threshold;
      }
      const primaryDown = isBtnDown(binding.lanes[lane]);
      const alts = config.customBinding ? [] : binding.altLanes?.[lane] ?? [];
      const altDown = alts.some((a) => isBtnDown(a));
      nextLanes[lane] = primaryDown || axisDown || altDown;
    }

    const strumMode = config.strumRequired && binding.strumUp !== null && binding.strumDown !== null;

    if (strumMode) {
      // Classic Guitar Hero hardware behavior: hold fret + flick strum bar to hit
      if (strumTriggered) {
        for (let lane = 0; lane < laneCount; lane++) {
          if (nextLanes[lane]) {
            events.onLaneDown(lane);
          }
        }
      }
      for (let lane = 0; lane < laneCount; lane++) {
        if (!nextLanes[lane] && this.prevLaneState[lane]) {
          events.onLaneUp(lane);
        }
      }
    } else {
      // Direct fret tap mode (ideal for Xbox / PlayStation / Switch / Mobile Clips / Handhelds)
      for (let lane = 0; lane < laneCount; lane++) {
        if (nextLanes[lane] && !this.prevLaneState[lane]) {
          events.onLaneDown(lane);
        } else if (!nextLanes[lane] && this.prevLaneState[lane]) {
          events.onLaneUp(lane);
        }
      }
    }
    this.prevLaneState = nextLanes;

    // Prevent any button bound to a fret lane (e.g., Share/8=LT, Options/9=RT) from firing action shortcuts
    const laneButtonSet = new Set(binding.lanes.slice(0, laneCount).filter((idx) => idx >= 0));

    // Power Mode / Overdrive / Star Power (button, R3/RS fallback when unbound, or guitar tilt axis)
    let odDown =
      binding.overdrive !== null && !laneButtonSet.has(binding.overdrive)
        ? isBtnDown(binding.overdrive)
        : false;
    if (!odDown && !config.customBinding && !laneButtonSet.has(11) && isBtnDown(11)) {
      odDown = true;
    }
    if (!odDown && brand === 'guitar' && activePad.axes.length >= 4 && activePad.axes[3] < -0.75) {
      odDown = true;
    }
    if (odDown && !this.prevOverdrive) {
      events.onOverdrive();
    }
    this.prevOverdrive = odDown;

    // Pause / Start / Options / Plus
    const pauseDown =
      binding.pause !== null && !laneButtonSet.has(binding.pause)
        ? isBtnDown(binding.pause)
        : false;
    if (pauseDown && !this.prevPause) {
      events.onPause();
    }
    this.prevPause = pauseDown;

    // Confirm (pre-start / pause resume / results retry)
    const confirmDown =
      binding.confirm !== null && !laneButtonSet.has(binding.confirm)
        ? isBtnDown(binding.confirm)
        : false;
    if (confirmDown && !this.prevConfirm) {
      events.onConfirm();
    }
    this.prevConfirm = confirmDown;

    // Back / Return to List (B / Circle / Nintendo B / Red Fret)
    const backDown = !laneButtonSet.has(backIdx) ? isBtnDown(backIdx) : false;
    if (backDown && !this.prevBack) {
      events.onBack?.();
    }
    this.prevBack = backDown;

    // Restart Song on pause/results (Y / Triangle / Nintendo X / Yellow Fret)
    const restartDown = !laneButtonSet.has(restartIdx) ? isBtnDown(restartIdx) : false;
    if (restartDown && !this.prevRestart) {
      events.onRestart?.();
    }
    this.prevRestart = restartDown;

    // Optional whammy bar modulation for sustain sparks
    if (binding.whammyAxis !== null && activePad.axes.length > binding.whammyAxis) {
      const val = Math.abs(activePad.axes[binding.whammyAxis] ?? 0);
      events.onWhammy?.(val > 0.2 ? val : 0);
    }

    return true;
  }
}
