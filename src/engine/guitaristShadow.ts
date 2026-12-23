import type { CompiledChart, GameHudSnapshot } from '../types/game';
import { LANE_META } from '../types/game';

export interface GuitaristShadowState {
  noteCursor: number;
  fretTarget: number;
  fretCurrent: number;
  strumPos: number; // -1 = up, +1 = down across strings
  strumTarget: number;
  strumDir: 1 | -1;
  strumFlash: number; // 0..1 string strike glint
  hitGlow: number; // 0..1 rim glow pulse
  chordFlash: number; // 0..1 spotlight flare on chords
  sustainEnergy: number; // 0..1 while sustaining a note
  leanCurrent: number; // -1..1 body lean
  headImpulse: number; // 0..1 headbang punch
  lastLaneColor: string;
  lastTriggerSec: number;
}

export function createGuitaristShadowState(): GuitaristShadowState {
  return {
    noteCursor: 0,
    fretTarget: 0.35,
    fretCurrent: 0.35,
    strumPos: 0.15,
    strumTarget: 0.15,
    strumDir: 1,
    strumFlash: 0,
    hitGlow: 0,
    chordFlash: 0,
    sustainEnergy: 0,
    leanCurrent: 0,
    headImpulse: 0,
    lastLaneColor: '#F59E0B',
    lastTriggerSec: -10,
  };
}

export function resetGuitaristShadow(state: GuitaristShadowState) {
  state.noteCursor = 0;
  state.fretTarget = 0.35;
  state.fretCurrent = 0.35;
  state.strumPos = 0.15;
  state.strumTarget = 0.15;
  state.strumDir = 1;
  state.strumFlash = 0;
  state.hitGlow = 0;
  state.chordFlash = 0;
  state.sustainEnergy = 0;
  state.leanCurrent = 0;
  state.headImpulse = 0;
  state.lastLaneColor = '#F59E0B';
  state.lastTriggerSec = -10;
}

function triggerStrum(
  state: GuitaristShadowState,
  lane: number,
  laneCount: number,
  isChord: boolean,
  energy: number,
  color: string,
  songTime: number
) {
  const denom = Math.max(1, laneCount - 1);
  // Lower lanes sit toward headstock (0.12), higher lanes toward body (0.88)
  state.fretTarget = 0.12 + (lane / denom) * 0.76;

  // Alternate picking on fast single notes; strong downstroke on chords or spaced notes
  const dtSince = songTime - state.lastTriggerSec;
  if (isChord || dtSince > 0.28) {
    state.strumDir = 1;
  } else {
    state.strumDir = state.strumDir === 1 ? -1 : 1;
  }
  state.strumTarget = state.strumDir === 1 ? 1.0 : -0.95;
  state.strumFlash = Math.min(1, Math.max(state.strumFlash, isChord ? 1 : 0.72 * energy));
  state.hitGlow = Math.min(1, Math.max(state.hitGlow, isChord ? 1 : 0.65 * energy));
  if (isChord) {
    state.chordFlash = 1;
    state.headImpulse = Math.min(1, state.headImpulse + 0.75);
  } else {
    state.headImpulse = Math.min(1, state.headImpulse + 0.28 * energy);
  }
  state.lastLaneColor = color;
  state.lastTriggerSec = songTime;
}

export function notifyGuitaristPlayerHit(
  state: GuitaristShadowState,
  lane: number,
  laneCount: number,
  isChord: boolean,
  isPerfect: boolean,
  songTime: number
) {
  const meta = LANE_META[lane] ?? LANE_META[2];
  triggerStrum(state, lane, laneCount, isChord, isPerfect ? 1.0 : 0.8, meta.glow, songTime);
}

export function updateGuitaristShadow(
  state: GuitaristShadowState,
  dt: number,
  songTime: number,
  chart: CompiledChart,
  phase: GameHudSnapshot['phase'],
  currentSectionIdx: number,
  overdriveActive: boolean
) {
  const sec = chart.sections[currentSectionIdx];
  const guitarActive = sec ? sec.guitarActive : true;
  const intensity = sec ? sec.intensity : 0.5;
  const isSolo = sec ? sec.technique === 'solo' : false;

  let holdingSustain = false;

  if (phase === 'playing') {
    const notes = chart.notes;
    // Keep cursor aligned if song seeked backwards
    if (state.noteCursor > notes.length) state.noteCursor = 0;

    // Shadow the song's exact chart notes & chords
    while (state.noteCursor < notes.length && notes[state.noteCursor].timeSec <= songTime) {
      const note = notes[state.noteCursor];
      const age = songTime - note.timeSec;
      state.noteCursor++;
      if (age > 0.22) continue; // skip stale notes if jumped forward

      // Group simultaneous chord notes into a single powerful chord strum
      let isChord = false;
      let maxLane = note.lane;
      while (
        state.noteCursor < notes.length &&
        Math.abs(notes[state.noteCursor].timeSec - note.timeSec) < 0.025
      ) {
        isChord = true;
        if (notes[state.noteCursor].lane > maxLane) maxLane = notes[state.noteCursor].lane;
        state.noteCursor++;
      }

      const meta = LANE_META[maxLane] ?? LANE_META[2];
      triggerStrum(state, maxLane, chart.laneCount, isChord, isSolo ? 1.0 : 0.85, meta.glow, songTime);
    }

    // Detect if a sustain note in the song is currently ringing
    const scanStart = Math.max(0, state.noteCursor - 6);
    for (let i = scanStart; i < Math.min(notes.length, state.noteCursor + 1); i++) {
      const n = notes[i];
      if (n.durationSec > 0.16 && songTime >= n.timeSec && songTime <= n.timeSec + n.durationSec) {
        holdingSustain = true;
        break;
      }
    }
  } else if (phase === 'paused') {
    // Freeze expressive motion gently while paused
    return;
  } else {
    // Ready / countdown subtle idle breathing
    state.fretTarget = 0.28 + Math.sin(songTime * 0.8) * 0.08;
    state.strumTarget = 0.22;
  }

  // Smooth spring interpolations
  const fretRate = Math.min(1, dt * (phase === 'playing' ? 16 : 6));
  state.fretCurrent += (state.fretTarget - state.fretCurrent) * fretRate;

  // Return picking hand gently toward neutral rest when idle
  if (!guitarActive && phase === 'playing') {
    state.strumTarget = 0.65;
  } else if (songTime - state.lastTriggerSec > 0.34 && !holdingSustain) {
    state.strumTarget *= Math.pow(0.08, dt);
  }
  const strumRate = Math.min(1, dt * 24);
  state.strumPos += (state.strumTarget - state.strumPos) * strumRate;

  const sustainTarget = holdingSustain ? 1 : 0;
  state.sustainEnergy += (sustainTarget - state.sustainEnergy) * Math.min(1, dt * 8);

  state.strumFlash = Math.max(0, state.strumFlash - dt * 5.2);
  state.hitGlow = Math.max(0, state.hitGlow - dt * 3.1);
  state.chordFlash = Math.max(0, state.chordFlash - dt * 2.6);
  state.headImpulse = Math.max(0, state.headImpulse - dt * 4.2);

  // Expressive rock lean (leans back slightly on solos, sustains & overdrive)
  const targetLean =
    phase !== 'playing'
      ? 0
      : !guitarActive
      ? 0.05
      : holdingSustain
      ? -0.65
      : isSolo
      ? -0.45
      : overdriveActive
      ? -0.35
      : (intensity - 0.5) * -0.45;
  state.leanCurrent += (targetLean - state.leanCurrent) * Math.min(1, dt * 5.5);
}

export interface DrawGuitaristOpts {
  centerX: number;
  horizonY: number;
  width: number;
  isLandscapePhone: boolean;
  songTime: number;
  bpm: number;
  beatGridOffsetSec: number;
  phase: GameHudSnapshot['phase'];
  guitarActive: boolean;
  sectionIntensity: number;
  isSolo: boolean;
  overdriveActive: boolean;
  guitarMuted?: boolean;
  animTimeSec: number;
}

export function drawGuitaristShadow(
  ctx: CanvasRenderingContext2D,
  state: GuitaristShadowState,
  opts: DrawGuitaristOpts
) {
  const {
    centerX,
    horizonY,
    width,
    isLandscapePhone,
    songTime,
    bpm,
    beatGridOffsetSec,
    phase,
    guitarActive,
    sectionIntensity,
    isSolo,
    overdriveActive,
    guitarMuted = false,
    animTimeSec,
  } = opts;

  if (horizonY < 48) return;

  const charH = isLandscapePhone
    ? Math.min(horizonY * 0.94, 88)
    : Math.min(horizonY * 0.84, 248);
  const s = charH / 156;
  const anchorY = horizonY + (isLandscapePhone ? 10 : 22) * s;

  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  const beatDur = 60 / safeBpm;
  const timeRef = phase === 'playing' ? songTime - beatGridOffsetSec : animTimeSec * 0.85;
  const beatPhase = (timeRef / beatDur) * Math.PI * 2;
  const beatPulse = Math.pow(0.5 + 0.5 * Math.cos(beatPhase), 3);

  const energy =
    phase !== 'playing'
      ? 0.22
      : guitarMuted
      ? 0.18
      : guitarActive
      ? 0.45 + sectionIntensity * 0.55 + (overdriveActive ? 0.25 : 0)
      : 0.22;

  const rimColor = guitarMuted
    ? '#64748B'
    : overdriveActive
    ? '#FDE047'
    : state.chordFlash > 0.25
    ? '#FBBF24'
    : state.hitGlow > 0.2
    ? state.lastLaneColor
    : '#F59E0B';

  const rimAlpha = guitarMuted
    ? 0.16
    : overdriveActive
    ? 0.72 + state.hitGlow * 0.22
    : 0.28 + state.hitGlow * 0.45 + beatPulse * 0.14;

  // --- 1. Dramatic Backlit Stage Spotlights & Horizon Haze ---
  ctx.save();

  // Twin volumetric light beams sweeping behind the guitarist
  const beamSweep = Math.sin(animTimeSec * (isSolo ? 2.4 : 0.95)) * (width * 0.08);
  const beamAlphaBase =
    (overdriveActive ? 0.2 : 0.1) + state.chordFlash * 0.14 + beatPulse * 0.04;
  const drawBeam = (ox: number, spread: number, targetOffset: number) => {
    const grad = ctx.createLinearGradient(ox, 0, centerX + targetOffset, anchorY);
    grad.addColorStop(0, overdriveActive ? `rgba(251,191,36,${beamAlphaBase * 1.15})` : `rgba(245,158,11,${beamAlphaBase})`);
    grad.addColorStop(0.65, `rgba(245,158,11,${beamAlphaBase * 0.28})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(ox - spread * 0.22, -6);
    ctx.lineTo(ox + spread * 0.22, -6);
    ctx.lineTo(centerX + targetOffset + spread, anchorY + 18);
    ctx.lineTo(centerX + targetOffset - spread, anchorY + 18);
    ctx.closePath();
    ctx.fill();
  };
  drawBeam(centerX - width * 0.26 + beamSweep * 0.5, charH * 0.78, -charH * 0.15 + beamSweep);
  drawBeam(centerX + width * 0.26 - beamSweep * 0.5, charH * 0.78, charH * 0.15 - beamSweep);

  // Warm central backlight halo separating the dark silhouette from the stage video
  const haloR = charH * (0.98 + state.chordFlash * 0.28 + beatPulse * 0.06);
  const haloY = anchorY - charH * 0.56;
  const haloGrad = ctx.createRadialGradient(centerX, haloY, charH * 0.05, centerX, haloY, haloR);
  if (overdriveActive) {
    haloGrad.addColorStop(0, 'rgba(253, 224, 71, 0.48)');
    haloGrad.addColorStop(0.45, 'rgba(245, 158, 11, 0.24)');
    haloGrad.addColorStop(1, 'rgba(0,0,0,0)');
  } else {
    haloGrad.addColorStop(0, `rgba(245, 158, 11, ${(0.24 + state.hitGlow * 0.2 + state.chordFlash * 0.18).toFixed(3)})`);
    haloGrad.addColorStop(0.5, 'rgba(148, 163, 184, 0.10)');
    haloGrad.addColorStop(1, 'rgba(0,0,0,0)');
  }
  ctx.fillStyle = haloGrad;
  ctx.beginPath();
  ctx.arc(centerX, haloY, haloR, 0, Math.PI * 2);
  ctx.fill();

  // --- 2. Compute Articulated Rock Pose ---
  const bobY = (Math.sin(beatPhase) * 0.5 + 0.5) * 4.2 * energy;
  const hipSwayX = Math.sin(beatPhase * 0.5) * (isSolo ? 6.5 : 3.6) * energy;
  const torsoTilt =
    state.leanCurrent * 0.22 +
    Math.sin(beatPhase * 0.5) * 0.07 * energy;

  const headNod =
    phase === 'playing' && guitarActive
      ? Math.pow(0.5 + 0.5 * Math.sin(beatPhase - 0.6), 2) * (isSolo ? 0.22 : 0.16) * energy +
        state.headImpulse * 0.18 -
        state.sustainEnergy * 0.22
      : Math.sin(animTimeSec * 1.6) * 0.05;

  const shadowFill = '#050609';

  ctx.translate(centerX, anchorY);
  ctx.scale(s, s);

  // Subtle grounded cast aura behind boots
  const floorGlow = ctx.createRadialGradient(0, -10, 4, 0, -10, 92);
  floorGlow.addColorStop(0, overdriveActive ? 'rgba(251,191,36,0.28)' : 'rgba(245,158,11,0.16)');
  floorGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = floorGlow;
  ctx.beginPath();
  ctx.ellipse(0, -10, 92, 18, 0, 0, Math.PI * 2);
  ctx.fill();

  const hipX = hipSwayX;
  const hipY = -66 + bobY;

  // --- 3. Wide Rock Stance Legs (extending behind horizon mist) ---
  ctx.fillStyle = shadowFill;
  ctx.strokeStyle = rimColor;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Back/left leg braced out
  ctx.beginPath();
  ctx.moveTo(hipX - 18, hipY - 4);
  ctx.quadraticCurveTo(hipX - 28, hipY + 28, -32, 8);
  ctx.lineTo(-14, 8);
  ctx.quadraticCurveTo(hipX - 10, hipY + 26, hipX - 2, hipY + 6);
  ctx.closePath();
  ctx.fill();
  ctx.save();
  ctx.globalAlpha = rimAlpha * 0.55;
  ctx.beginPath();
  ctx.moveTo(hipX - 18, hipY - 4);
  ctx.quadraticCurveTo(hipX - 28, hipY + 28, -32, 8);
  ctx.stroke();
  ctx.restore();

  // Front/right leg bent in rock stance
  ctx.beginPath();
  ctx.moveTo(hipX + 18, hipY - 4);
  ctx.quadraticCurveTo(hipX + 30, hipY + 26, 36, 8);
  ctx.lineTo(16, 8);
  ctx.quadraticCurveTo(hipX + 12, hipY + 28, hipX + 2, hipY + 6);
  ctx.closePath();
  ctx.fill();
  ctx.save();
  ctx.globalAlpha = rimAlpha * 0.55;
  ctx.beginPath();
  ctx.moveTo(hipX + 18, hipY - 4);
  ctx.quadraticCurveTo(hipX + 30, hipY + 26, 36, 8);
  ctx.stroke();
  ctx.restore();

  // --- 4. Torso, Flared Jacket, Head & Hair ---
  ctx.save();
  ctx.translate(hipX, hipY);
  ctx.rotate(torsoTilt);

  // Subtle jacket tails / strap flare swaying behind waist
  const tailSway = Math.sin(beatPhase * 0.5 - 0.8) * 6 * energy - state.leanCurrent * 8;
  ctx.fillStyle = shadowFill;
  ctx.beginPath();
  ctx.moveTo(-18, -2);
  ctx.quadraticCurveTo(-24 + tailSway, 16, -28 + tailSway, 24);
  ctx.lineTo(-10 + tailSway * 0.4, 16);
  ctx.lineTo(12 + tailSway * 0.3, 18);
  ctx.lineTo(25 + tailSway * 0.7, 22);
  ctx.quadraticCurveTo(22, 10, 18, -2);
  ctx.closePath();
  ctx.fill();

  // Torso V-taper + shoulders
  ctx.beginPath();
  ctx.moveTo(-17, 2);
  ctx.quadraticCurveTo(-21, -24, -27, -46);
  ctx.quadraticCurveTo(-22, -55, -8, -56);
  ctx.lineTo(8, -56);
  ctx.quadraticCurveTo(23, -55, 28, -45);
  ctx.quadraticCurveTo(21, -24, 17, 2);
  ctx.closePath();
  ctx.fill();

  // Crisp shoulder & torso backlight rim highlight
  ctx.save();
  ctx.globalAlpha = rimAlpha * 0.9;
  ctx.strokeStyle = rimColor;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(-26, -45);
  ctx.quadraticCurveTo(-22, -55, -8, -56);
  ctx.lineTo(8, -56);
  ctx.quadraticCurveTo(23, -55, 28, -45);
  ctx.stroke();
  ctx.restore();

  // Head + dynamic windswept rock hair
  ctx.save();
  ctx.translate(0, -56);
  ctx.rotate(headNod);

  // Neck
  ctx.fillStyle = shadowFill;
  ctx.fillRect(-6, -8, 12, 11);

  // Head & sculpted rock hair silhouette
  const hairFlip = headNod * 18 + Math.sin(beatPhase) * 3.5 * energy;
  ctx.beginPath();
  ctx.moveTo(-10, -14);
  ctx.bezierCurveTo(-13, -24, -9, -35, 2, -35);
  // Flowing spiky hair sweeping back-right
  ctx.bezierCurveTo(10, -35, 16, -29 + hairFlip * 0.25, 21 + hairFlip * 0.4, -23 + hairFlip * 0.35);
  ctx.lineTo(15 + hairFlip * 0.25, -18 + hairFlip * 0.2);
  ctx.lineTo(22 + hairFlip * 0.5, -12 + hairFlip * 0.3);
  ctx.quadraticCurveTo(13, -8, 11, -11);
  // Jawline facing left toward fretboard
  ctx.quadraticCurveTo(7, -4, -3, -5);
  ctx.quadraticCurveTo(-11, -6, -12, -11);
  ctx.closePath();
  ctx.fill();

  // Head rim backlight
  ctx.save();
  ctx.globalAlpha = rimAlpha * 0.95;
  ctx.strokeStyle = rimColor;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.moveTo(-11, -17);
  ctx.bezierCurveTo(-12, -26, -8, -35, 2, -35);
  ctx.bezierCurveTo(10, -35, 16, -29 + hairFlip * 0.25, 20 + hairFlip * 0.35, -23 + hairFlip * 0.35);
  ctx.stroke();
  ctx.restore();
  ctx.restore(); // end head

  // --- 5. Left (Fretting) Arm behind Guitar Neck ---
  // Compute guitar transform first so BOTH hands lock precisely to the instrument!
  const guitarX = 6;
  const guitarY = -20;
  const guitarAngle =
    -0.36 -
    (isSolo ? 0.19 : 0) -
    state.sustainEnergy * 0.16 +
    (guitarActive ? 0 : 0.18) +
    Math.sin(beatPhase) * 0.035 * energy;

  const cosG = Math.cos(guitarAngle);
  const sinG = Math.sin(guitarAngle);
  const toTorso = (gx: number, gy: number) => ({
    x: guitarX + gx * cosG - gy * sinG,
    y: guitarY + gx * sinG + gy * cosG,
  });

  // Exact point on the guitar neck gripped by the fretting hand (0 = headstock, 1 = body)
  const fretLocalX = -82 + state.fretCurrent * 50;
  const fretLocalY = 2;
  const fretHand = toTorso(fretLocalX, fretLocalY);
  const lShoulderX = -23;
  const lShoulderY = -44;
  const lElbowX = (lShoulderX + fretHand.x) * 0.5 - 6;
  const lElbowY = Math.max(lShoulderY, fretHand.y) + 18;

  ctx.strokeStyle = shadowFill;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(lShoulderX, lShoulderY);
  ctx.quadraticCurveTo(lElbowX, lElbowY, fretHand.x, fretHand.y);
  ctx.stroke();

  // Subtle rim along outer left arm
  ctx.save();
  ctx.globalAlpha = rimAlpha * 0.7;
  ctx.strokeStyle = rimColor;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(lShoulderX - 2, lShoulderY - 3);
  ctx.quadraticCurveTo(lElbowX - 4, lElbowY + 2, fretHand.x - 2, fretHand.y + 3);
  ctx.stroke();
  ctx.restore();

  // --- 6. Sculpted Electric Guitar Silhouette ---
  ctx.save();
  ctx.translate(guitarX, guitarY);
  ctx.rotate(guitarAngle);

  // Guitar neck & headstock extending to the left (-X)
  ctx.fillStyle = shadowFill;
  ctx.beginPath();
  ctx.moveTo(-22, -4.5);
  ctx.lineTo(-86, -3.2);
  ctx.lineTo(-105, -7.8); // classic rock headstock flare
  ctx.lineTo(-112, -2.5);
  ctx.lineTo(-108, 3.2);
  ctx.lineTo(-86, 3.5);
  ctx.lineTo(-22, 4.8);
  ctx.closePath();
  ctx.fill();

  // Tuning peg silhouette hints along headstock
  for (let p = 0; p < 6; p++) {
    ctx.beginPath();
    ctx.arc(-90 - p * 3.1, -6.8 - p * 0.4, 1.35, 0, Math.PI * 2);
    ctx.fill();
  }

  // Offset double-cutaway electric guitar body
  ctx.beginPath();
  ctx.moveTo(-24, -6);
  ctx.bezierCurveTo(-30, -18, -19, -22, -13, -11); // upper horn
  ctx.bezierCurveTo(-5, -9, 1, -13, 10, -19); // waist up
  ctx.bezierCurveTo(26, -24, 34, -12, 33, 2); // rear bout
  ctx.bezierCurveTo(34, 17, 23, 24, 8, 19); // lower rear bout
  ctx.bezierCurveTo(-1, 13, -8, 11, -16, 17); // waist down
  ctx.bezierCurveTo(-24, 21, -29, 13, -23, 6); // lower horn
  ctx.closePath();
  ctx.fill();

  // Crisp glowing rim outline on top edge of guitar body & neck
  ctx.save();
  ctx.globalAlpha = rimAlpha * 1.05;
  ctx.strokeStyle = rimColor;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(-108, -4.5);
  ctx.lineTo(-86, -3.2);
  ctx.lineTo(-24, -5.2);
  ctx.bezierCurveTo(-29, -17, -19, -22, -13, -11);
  ctx.bezierCurveTo(-5, -9, 1, -13, 10, -19);
  ctx.bezierCurveTo(26, -24, 34, -12, 33, 2);
  ctx.stroke();
  ctx.restore();

  // Subtle glowing guitar strings from bridge to nut (flash brightly on strum!)
  const stringAlpha = 0.22 + state.strumFlash * 0.72 + (overdriveActive ? 0.28 : 0);
  ctx.save();
  ctx.globalAlpha = Math.min(1, stringAlpha);
  ctx.strokeStyle = state.strumFlash > 0.35 || overdriveActive ? '#FFFFFF' : rimColor;
  ctx.lineWidth = state.strumFlash > 0.3 ? 1.2 : 0.7;
  for (let st = -1; st <= 1; st++) {
    const jitter = state.strumFlash > 0.08 ? Math.sin(animTimeSec * 90 + st * 2) * state.strumFlash * 1.6 : 0;
    ctx.beginPath();
    ctx.moveTo(-86, st * 1.6);
    ctx.quadraticCurveTo(-22, st * 1.8 + jitter, 17, st * 2.2);
    ctx.stroke();
  }
  ctx.restore();

  // Subtle pickup & bridge metallic glints
  ctx.fillStyle = overdriveActive ? 'rgba(254, 240, 138, 0.55)' : 'rgba(226, 232, 240, 0.26)';
  ctx.fillRect(-10, -5, 4, 10);
  ctx.fillRect(4, -5, 4, 10);
  ctx.fillRect(15, -6, 3, 12);

  // Dynamic strum slash glint right across the strings on every strike
  if (state.strumFlash > 0.06) {
    ctx.save();
    ctx.globalAlpha = state.strumFlash * 0.85;
    ctx.strokeStyle = overdriveActive ? '#FEF08A' : '#FFFFFF';
    ctx.lineWidth = 1.8 + state.strumFlash * 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 16, -0.75, 0.75);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore(); // end guitar local space

  // --- 7. Right (Picking / Strumming) Arm across Guitar Body ---
  const strumHandLocalX = 2 + (state.strumDir === 1 ? 2 : -1);
  const strumHandLocalY = state.strumPos * 14;
  const pickHand = toTorso(strumHandLocalX, strumHandLocalY);
  const rShoulderX = 24;
  const rShoulderY = -43;
  const rElbowX = rShoulderX + 12;
  const rElbowY = rShoulderY + 24;

  ctx.strokeStyle = shadowFill;
  ctx.lineWidth = 10.5;
  ctx.beginPath();
  ctx.moveTo(rShoulderX, rShoulderY);
  ctx.quadraticCurveTo(rElbowX, rElbowY, pickHand.x, pickHand.y);
  ctx.stroke();

  // Subtle rim edge on right forearm/shoulder
  ctx.save();
  ctx.globalAlpha = rimAlpha * 0.8;
  ctx.strokeStyle = rimColor;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(rShoulderX + 3, rShoulderY - 2);
  ctx.quadraticCurveTo(rElbowX + 4, rElbowY - 1, pickHand.x + 2, pickHand.y - 2);
  ctx.stroke();
  ctx.restore();

  // Gripping hands silhouette caps
  ctx.fillStyle = shadowFill;
  ctx.beginPath();
  ctx.arc(fretHand.x, fretHand.y, 4.6, 0, Math.PI * 2);
  ctx.arc(pickHand.x, pickHand.y, 4.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore(); // end torso
  ctx.restore(); // end guitarist transform/spotlights

  // Soft horizon stage fog strip blending the silhouette seamlessly into the fretboard edge
  ctx.save();
  const fogH = isLandscapePhone ? 24 : 44;
  const fogGrad = ctx.createLinearGradient(0, horizonY - fogH, 0, horizonY + 14);
  fogGrad.addColorStop(0, 'rgba(11,12,16,0)');
  fogGrad.addColorStop(0.75, 'rgba(11,12,16,0.58)');
  fogGrad.addColorStop(1, 'rgba(11,12,16,0.92)');
  ctx.fillStyle = fogGrad;
  ctx.fillRect(0, horizonY - fogH, width, fogH + 14);
  ctx.restore();
}
