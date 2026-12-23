/**
 * Procedural Concert Audience Silhouette Layer for Guitar Legends.
 * Renders animated concertgoers along both sides of the stage horizon behind the fretboard,
 * reacting live to beats, streaks, Power Mode, guitar rests, and Rock Meter danger/boos.
 */

export interface CrowdPerson {
  relX: number; // -0.5 to 0.5 offset from centerX (skips center guitarist gap)
  heightScale: number;
  widthScale: number;
  phase: number;
  hasPhoneLight: boolean;
  armRaiseBias: number; // 0..1 natural tendency to raise hands
  layer: 0 | 1; // 0 = back row, 1 = front row
}

export interface CrowdState {
  people: CrowdPerson[];
  cheerPulse: number; // 0..1 jump/cheer burst
  clapPulse: number; // 0..1 on-beat clap snap
  booPulse: number; // 0..1 head-shake / red upset flash
  lightWave: number; // 0..1 warm phone-light flicker intensity
}

export function createCrowdState(): CrowdState {
  const people: CrowdPerson[] = [];
  // Distribute 28 silhouettes flanking the center stage (keeping guitarist clear!)
  const slots = 14; // per side
  for (let side of [-1, 1]) {
    for (let i = 0; i < slots; i++) {
      const t = (i + 0.35 + ((i * 7) % 10) * 0.03) / slots;
      const relX = side * (0.145 + t * 0.38);
      const layer: 0 | 1 = i % 2 === 0 ? 0 : 1;
      people.push({
        relX,
        heightScale: 0.78 + ((i * 37 + (side > 0 ? 11 : 0)) % 100) * 0.0044,
        widthScale: 0.85 + ((i * 19 + (side > 0 ? 5 : 0)) % 100) * 0.0032,
        phase: ((i * 1.7 + (side > 0 ? 0.9 : 0)) % (Math.PI * 2)),
        hasPhoneLight: i % 3 === 1,
        armRaiseBias: ((i * 53 + (side > 0 ? 17 : 0)) % 100) / 100,
        layer,
      });
    }
  }
  return {
    people,
    cheerPulse: 0,
    clapPulse: 0,
    booPulse: 0,
    lightWave: 0,
  };
}

export function resetCrowdState(state: CrowdState) {
  state.cheerPulse = 0;
  state.clapPulse = 0;
  state.booPulse = 0;
  state.lightWave = 0;
}

export function triggerCrowdReaction(
  state: CrowdState,
  kind: 'cheer' | 'clap' | 'boo' | 'ooh',
  strength = 1
) {
  if (kind === 'cheer') {
    state.cheerPulse = Math.max(state.cheerPulse, Math.min(1, strength));
  } else if (kind === 'clap') {
    state.clapPulse = Math.max(state.clapPulse, Math.min(1, strength));
  } else if (kind === 'boo') {
    state.booPulse = Math.max(state.booPulse, Math.min(1, strength));
  } else if (kind === 'ooh') {
    state.cheerPulse = Math.max(state.cheerPulse, 0.55 * strength);
    state.lightWave = Math.max(state.lightWave, 0.8);
  }
}

export function updateCrowdVisuals(state: CrowdState, dt: number) {
  state.cheerPulse = Math.max(0, state.cheerPulse - dt * 1.15);
  state.clapPulse = Math.max(0, state.clapPulse - dt * 5.2);
  state.booPulse = Math.max(0, state.booPulse - dt * 1.05);
  state.lightWave = Math.max(0, state.lightWave - dt * 0.45);
}

export interface CrowdDrawParams {
  centerX: number;
  horizonY: number;
  width: number;
  isLandscapePhone: boolean;
  bpm: number;
  songTime: number;
  animTimeSec: number;
  phase: 'loading' | 'countdown' | 'playing' | 'paused' | 'ended';
  rockMeter: number;
  combo: number;
  guitarActive: boolean;
  overdriveActive: boolean;
}

export function drawCrowdSilhouettes(
  ctx: CanvasRenderingContext2D,
  state: CrowdState,
  params: CrowdDrawParams
) {
  const {
    centerX,
    horizonY,
    width,
    isLandscapePhone,
    bpm,
    songTime,
    animTimeSec,
    phase,
    rockMeter,
    combo,
    guitarActive,
    overdriveActive,
  } = params;

  const isPlaying = phase === 'playing';
  const isDanger = isPlaying && rockMeter < 30;
  const energy = isPlaying
    ? Math.max(0, Math.min(1, (rockMeter - 25) / 70 + (combo >= 15 ? 0.25 : 0) + (overdriveActive ? 0.4 : 0)))
    : 0.2;
  const showLights =
    isPlaying && !isDanger && (overdriveActive || (!guitarActive && rockMeter >= 50) || state.lightWave > 0.15);

  const beatPhase = ((isPlaying ? songTime : animTimeSec) * (bpm / 60)) * Math.PI * 2;
  const baseH = isLandscapePhone
    ? Math.min(34, horizonY * 0.42)
    : Math.min(54, horizonY * 0.22);

  ctx.save();

  // Subtle ambient mood wash behind the crowd (warm gold on cheer/power, uneasy red on boo/danger)
  const moodColor =
    state.booPulse > 0.12 || isDanger
      ? `rgba(239, 68, 68, ${(0.08 + state.booPulse * 0.14).toFixed(3)})`
      : overdriveActive || state.cheerPulse > 0.12
      ? `rgba(251, 191, 36, ${(0.07 + state.cheerPulse * 0.12).toFixed(3)})`
      : null;

  if (moodColor) {
    const wash = ctx.createLinearGradient(0, horizonY - baseH * 1.4, 0, horizonY + 4);
    wash.addColorStop(0, 'rgba(0,0,0,0)');
    wash.addColorStop(1, moodColor);
    ctx.fillStyle = wash;
    ctx.fillRect(0, horizonY - baseH * 1.4, width, baseH * 1.4 + 4);
  }

  for (let layer = 0; layer <= 1; layer++) {
    const isBack = layer === 0;
    const fill = isBack ? 'rgba(10, 12, 18, 0.72)' : 'rgba(6, 7, 11, 0.94)';
    const rim = isDanger || state.booPulse > 0.25
      ? 'rgba(248, 113, 113, 0.28)'
      : overdriveActive
      ? 'rgba(253, 224, 71, 0.36)'
      : 'rgba(255, 255, 255, 0.11)';

    for (let i = 0; i < state.people.length; i++) {
      const p = state.people[i];
      if (p.layer !== layer) continue;

      const x = centerX + p.relX * width;
      const h = baseH * p.heightScale * (isBack ? 0.9 : 1.0);
      const shoulderW = Math.max(10, h * 0.42 * p.widthScale);
      const headR = Math.max(4, h * 0.165);

      // Motion: jumping on high energy/cheers, shaking head side-to-side on boo/danger
      const jump = isDanger
        ? 0
        : Math.max(0, Math.sin(beatPhase + p.phase)) *
          (2 + energy * 6 + state.cheerPulse * 9 + (overdriveActive ? 6 : 0));
      const headShake =
        (isDanger || state.booPulse > 0.15)
          ? Math.sin(animTimeSec * 14 + p.phase) * (2.2 + state.booPulse * 2.5)
          : Math.sin(beatPhase * 0.5 + p.phase) * 1.1;

      const groundY = horizonY + (isBack ? 1 : 4) - jump;
      const headY = groundY - h * 0.78;
      const headX = x + headShake;

      // Shoulders + torso silhouette
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(x - shoulderW, groundY + 4);
      ctx.quadraticCurveTo(x - shoulderW, groundY - h * 0.56, headX, groundY - h * 0.62);
      ctx.quadraticCurveTo(x + shoulderW, groundY - h * 0.56, x + shoulderW, groundY + 4);
      ctx.closePath();
      ctx.fill();

      // Head silhouette
      ctx.beginPath();
      ctx.arc(headX, headY, headR, 0, Math.PI * 2);
      ctx.fill();

      // Soft rim highlight on top edge of head
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(headX, headY, headR, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();

      // Raised arms: cheer/power pump, rhythmic clap above head, or angry shaking fists on boo
      const armsUp =
        state.cheerPulse > 0.18 ||
        overdriveActive ||
        state.clapPulse > 0.15 ||
        (isPlaying && p.armRaiseBias < energy * 0.82) ||
        (state.booPulse > 0.35 && p.armRaiseBias > 0.62);

      if (armsUp) {
        const isClapping = state.clapPulse > 0.12 && !isDanger && state.booPulse < 0.25;
        const spread = isClapping
          ? Math.max(2, (1 - state.clapPulse) * shoulderW * 0.75)
          : shoulderW * (0.58 + Math.sin(beatPhase + p.phase) * 0.12);
        const armTopY = headY - h * (0.34 + state.cheerPulse * 0.22 + (overdriveActive ? 0.14 : 0));

        ctx.strokeStyle = fill;
        ctx.lineWidth = Math.max(2.6, headR * 0.56);
        ctx.lineCap = 'round';

        ctx.beginPath();
        ctx.moveTo(x - shoulderW * 0.65, groundY - h * 0.5);
        ctx.lineTo(headX - spread, armTopY);
        ctx.moveTo(x + shoulderW * 0.65, groundY - h * 0.5);
        ctx.lineTo(headX + spread, armTopY);
        ctx.stroke();

        // Crisp little clap flash spark between hands on beat!
        if (isClapping && p.armRaiseBias > 0.4 && state.clapPulse > 0.45) {
          ctx.fillStyle = overdriveActive
            ? `rgba(254, 240, 138, ${(state.clapPulse * 0.7).toFixed(2)})`
            : `rgba(244, 245, 247, ${(state.clapPulse * 0.55).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(headX, armTopY - 1, 2.2 + state.clapPulse * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Warm swaying phone lights / lighters during rests, Power Mode, or recovery moments
      if (showLights && p.hasPhoneLight) {
        const lx = x + Math.sin(animTimeSec * 2.2 + p.phase) * 6;
        const ly = headY - h * 0.48 + Math.cos(animTimeSec * 1.6 + p.phase) * 2.5;
        const flicker = 0.55 + 0.45 * Math.sin(animTimeSec * 6.3 + p.phase * 2.1);
        ctx.fillStyle = overdriveActive
          ? `rgba(253, 224, 71, ${(0.75 * flicker).toFixed(2)})`
          : `rgba(255, 244, 214, ${(0.7 * flicker).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(lx, ly, isLandscapePhone ? 1.8 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}
