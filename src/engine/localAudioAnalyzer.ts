import type { ChartSourceStem, GuitarSection, GuitarTechnique, InstrumentMode, SongBlueprint } from '../types/game';
import { COVER_SOLO } from '../data/library';

export interface LocalAnalysisProgress {
  stage: string;
  progress: number;
}

export interface LocalAnalysisResult {
  blueprint: SongBlueprint;
  guitarSpectrumPreview: number[];
}

export interface PreviewPhraseResult {
  detectedBpm: number;
  beatGridOffsetSec: number;
  phraseBeats: number;
  previewDurationSec: number;
  totalNotesAnalyzed: number;
  phraseNotes: Array<{
    beatOffset: number;
    lane: number;
    sustainBeats: number;
    isChord?: boolean;
    isHopo?: boolean;
  }>;
  sectionPhrases: {
    riff: PreviewPhraseResult['phraseNotes'];
    sustained: PreviewPhraseResult['phraseNotes'];
    lead: PreviewPhraseResult['phraseNotes'];
  };
  spectrum: number[];
  sustainCount: number;
}

interface InstrumentProfile {
  mode: InstrumentMode;
  stem: ChartSourceStem;
  fftSize: number;
  hopSec: number;
  minHz: number;
  maxHz: number;
  timeHalf: number;
  freqHalf: number;
  percPenalty: number;
  minMidi: number;
  maxMidi: number;
  pitchWindowSec: number;
  pitchSkipSec: number;
  tonalityFloor: number;
  sustainFloorRatio: number;
  minSustainSec: number;
  maxSustainSec: number;
  freqs: number[];
  beaterCancel: boolean; // Subtracts 2–4.5kHz kick beater click spikes in bass mode!
}

function buildFreqs(minMidi: number, maxMidi: number): number[] {
  const out: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    out.push(440 * Math.pow(2, (m - 69) / 12));
  }
  return out;
}

const ELECTRIC_PROFILE: InstrumentProfile = {
  mode: 'electric',
  stem: 'electric',
  fftSize: 512, // At ~16 kHz gives crisp 31.25 Hz bins AND runs 4x faster on mobile!
  hopSec: 0.018,
  minHz: 220, // Eliminates kick drum, floor tom & bass fundamentals completely!
  maxHz: 6400, // Electric guitar cabinet bite, pinch harmonics & screaming lead overtones
  timeHalf: 3, // ~126ms horizontal ridge -> demands sustained guitar strings, kills snare clicks
  freqHalf: 4, // ~9-bin vertical slice -> catches snare cracks, hi-hats & cymbal splashes
  percPenalty: 3.6, // Strong drum suppression without mathematically killing real guitar tonality
  minMidi: 40, // E2 (82.4 Hz)
  maxMidi: 96, // C7 (2093 Hz) — full 24-fret solo bends & screaming pinch harmonics
  pitchWindowSec: 0.052,
  pitchSkipSec: 0.024,
  tonalityFloor: 0.2, // Clean harmonic gate that still accepts warm clean & distorted electric tones
  sustainFloorRatio: 0.24, // -12.4 dB relative to post-attack steady ring (amplitude, not broadband!)
  minSustainSec: 0.24,
  maxSustainSec: 5.0,
  freqs: buildFreqs(40, 96),
  beaterCancel: false,
};

/**
 * Fallback profile for acoustic, clean, nylon, jazz, or centered rhythm guitars
 * that the aggressive stereo mid-side + 900–3600 Hz electric speaker-bite gate rejects.
 */
const FALLBACK_GUITAR_PROFILE: InstrumentProfile = {
  mode: 'electric',
  stem: 'other-guitar',
  fftSize: 512, // At ~16 kHz gives fast mobile HPSS over warm guitar body & harmonics
  hopSec: 0.018,
  minHz: 95, // Preserves warm low E2/A2/D3 acoustic & clean guitar body fundamentals
  maxHz: 3800, // Cuts cymbal fizz while keeping acoustic steel-string sparkle
  timeHalf: 3,
  freqHalf: 4,
  percPenalty: 3.4, // Still rejects snare hits, claps, and hi-hats cleanly
  minMidi: 40, // E2 (82.4 Hz)
  maxMidi: 84, // C6 (1046.5 Hz)
  pitchWindowSec: 0.062, // Slightly longer window for clean low acoustic note separation
  pitchSkipSec: 0.026,
  tonalityFloor: 0.24, // Slightly stricter harmonic floor so vocals/drum breaks stay clean
  sustainFloorRatio: 0.26,
  minSustainSec: 0.24,
  maxSustainSec: 3.2,
  freqs: buildFreqs(40, 84),
  beaterCancel: false,
};

const BASS_PROFILE: InstrumentProfile = {
  mode: 'bass',
  stem: 'bass',
  fftSize: 2048, // Automatically uses 1024 at ~11 kHz for crisp ~10.7 Hz resolution!
  hopSec: 0.018,
  minHz: 38, // Low E1 (41.2 Hz) & drop-D/B0 low body
  maxHz: 680, // Bass fundamentals + crucial finger/pick growl harmonics (2f0..4f0)
  timeHalf: 4, // ~162ms horizontal ridge -> rejects short kick thumps (<100ms), keeps bass!
  freqHalf: 3, // Narrower vertical median to preserve close low bass harmonics
  percPenalty: 3.1,
  minMidi: 23, // B0 (30.87 Hz) — 5-string low B support
  maxMidi: 59, // B3 (246.94 Hz) — upper bass melody & slap pops
  pitchWindowSec: 0.095, // Long window (~10.7 Hz resolution for exact E1 vs F1 vs F#1!)
  pitchSkipSec: 0.038, // Clears initial kick-drum punch before reading true bass ring!
  tonalityFloor: 0.24,
  sustainFloorRatio: 0.3, // -10.5 dB relative to post-attack steady ring
  minSustainSec: 0.26,
  maxSustainSec: 3.2,
  freqs: buildFreqs(23, 59),
  beaterCancel: true,
};

function getProfile(mode: InstrumentMode): InstrumentProfile {
  return mode === 'bass' ? BASS_PROFILE : ELECTRIC_PROFILE;
}

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT (power-of-two size N).
 */
function fftInPlace(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

function medianOf(arr: Float32Array, len: number): number {
  for (let i = 1; i < len; i++) {
    const key = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > key) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = key;
  }
  return arr[len >> 1];
}

interface HpssAnalysis {
  frameCount: number;
  hopSamples: number;
  fps: number;
  harmonicFlux: Float32Array;
  harmonicEnergy: Float32Array;
  tonality: Float32Array;
  pitchChangeFlux: Float32Array;
  screamScore: Float32Array;
}

/**
 * 2nd-order Butterworth biquad filter (in-place) for steep electric guitar band isolation.
 */
function applyBiquadInPlace(
  buf: Float32Array,
  sampleRate: number,
  type: 'hp' | 'lp',
  cutoffHz: number,
  q = 0.7071
) {
  const omega = (2 * Math.PI * Math.min(cutoffHz, sampleRate * 0.45)) / sampleRate;
  const cosW = Math.cos(omega);
  const sinW = Math.sin(omega);
  const alpha = sinW / (2 * q);
  const a0 = 1 + alpha;
  const a1 = (-2 * cosW) / a0;
  const a2 = (1 - alpha) / a0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  if (type === 'hp') {
    b0 = ((1 + cosW) * 0.5) / a0;
    b1 = -(1 + cosW) / a0;
    b2 = b0;
  } else {
    b0 = ((1 - cosW) * 0.5) / a0;
    b1 = (1 - cosW) / a0;
    b2 = b0;
  }
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Downsamples a pre-low-passed signal by averaging adjacent blocks (natural anti-aliasing)
 * so 4-minute local songs analyze in ~1–2 seconds on Android phones without OOM or UI freeze.
 */
function downsampleSignal(
  input: Float32Array,
  srcRate: number,
  targetRate: number
): { signal: Float32Array; sampleRate: number } {
  const ratio = srcRate / targetRate;
  if (ratio <= 1.25) {
    return { signal: input, sampleRate: srcRate };
  }
  const factor = Math.max(2, Math.floor(ratio));
  const outLen = Math.floor(input.length / factor);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    const base = i * factor;
    for (let k = 0; k < factor; k++) sum += input[base + k];
    out[i] = sum / factor;
  }
  return { signal: out, sampleRate: srcRate / factor };
}

/**
 * Stereo Mid-Side (L - R) Electric Guitar Isolator + Cascaded 220–4400 Hz Bandpass:
 * - Strips dead-center lead vocals, kick drum, snare body & bass guitar completely on stereo mixes!
 * - Keeps centered mono electric guitar solos alive when side energy drops silent, then filters them
 *   through 24 dB/oct high-pass (220 Hz) + 12 dB/oct low-pass (4400 Hz).
 * - Automatically falls back to filtered mono if the file is dual-mono or L-R cancels silently.
 * - Downsamples to ~16 kHz after low-pass so full 4-minute songs finish quickly on mobile.
 */
function buildElectricIsolatedSignal(
  rawBuffer: AudioBuffer,
  mode: InstrumentMode
): { signal: Float32Array; sampleRate: number; stereoIsolated: boolean } {
  const len = rawBuffer.length;
  const origRate = rawBuffer.sampleRate;
  const ch0 = rawBuffer.getChannelData(0);

  if (mode !== 'electric') {
    return { signal: ch0, sampleRate: origRate, stereoIsolated: false };
  }

  let out = new Float32Array(len);
  let stereoIsolated = false;

  const fillMono = () => {
    if (rawBuffer.numberOfChannels >= 2) {
      const ch1 = rawBuffer.getChannelData(1);
      for (let i = 0; i < len; i++) {
        out[i] = (ch0[i] + ch1[i]) * 0.5;
      }
    } else {
      out.set(ch0);
    }
  };

  if (rawBuffer.numberOfChannels >= 2) {
    const ch1 = rawBuffer.getChannelData(1);
    let midSq = 0;
    let sideSq = 0;
    const stride = 4;
    for (let i = 0; i < len; i += stride) {
      const m = (ch0[i] + ch1[i]) * 0.5;
      const s = (ch0[i] - ch1[i]) * 0.5;
      midSq += m * m;
      sideSq += s * s;
    }
    const midRms = Math.sqrt(midSq / Math.max(1, len / stride)) + 1e-6;
    const sideRms = Math.sqrt(sideSq / Math.max(1, len / stride));

    if (sideRms / midRms >= 0.14) {
      stereoIsolated = true;
      const blockLen = Math.max(256, Math.floor(origRate * 0.025));
      for (let start = 0; start < len; start += blockLen) {
        const end = Math.min(len, start + blockLen);
        let bMidSq = 0;
        let bSideSq = 0;
        for (let i = start; i < end; i++) {
          const m = (ch0[i] + ch1[i]) * 0.5;
          const s = (ch0[i] - ch1[i]) * 0.5;
          bMidSq += m * m;
          bSideSq += s * s;
        }
        const bMid = Math.sqrt(bMidSq / (end - start)) + 1e-6;
        const bSide = Math.sqrt(bSideSq / (end - start));
        const ratio = bSide / bMid;

        // If electric guitar is panned wide (side strong), aggressively attenuate center vocals/drums/bass!
        const sideGain = ratio >= 0.24 ? 1.45 : 1.25;
        const midGain = ratio >= 0.32 ? 0.12 : ratio >= 0.18 ? 0.28 : 0.72;
        for (let i = start; i < end; i++) {
          const m = (ch0[i] + ch1[i]) * 0.5;
          const s = (ch0[i] - ch1[i]) * 0.5;
          out[i] = s * sideGain + m * midGain;
        }
      }

      // Guard against weird phase-cancelled files where L-R yields near silence
      let outSq = 0;
      for (let i = 0; i < len; i += stride) outSq += out[i] * out[i];
      const outRms = Math.sqrt(outSq / Math.max(1, len / stride));
      if (outRms < midRms * 0.08) {
        stereoIsolated = false;
        fillMono();
      }
    } else {
      fillMono();
    }
  } else {
    out.set(ch0);
  }

  // Steep 24 dB/oct high-pass at 220 Hz kills kick, floor tom, and bass fundamentals
  applyBiquadInPlace(out, origRate, 'hp', 220);
  applyBiquadInPlace(out, origRate, 'hp', 220);
  // Anti-alias low-pass at 6400 Hz preserves screaming pinch harmonics while staying below 8 kHz Nyquist
  applyBiquadInPlace(out, origRate, 'lp', 6400);

  // Downsample to ~16 kHz (Nyquist 8 kHz > 6.4 kHz guitar ceiling) for fast mobile execution
  const ds = downsampleSignal(out, origRate, 16000);
  return { signal: ds.signal, sampleRate: ds.sampleRate, stereoIsolated };
}

/**
 * Builds a clean full-band mono sum (L + R) * 0.5 without mid-side cancellation
 * so centered acoustic guitars, clean guitars, and bass fundamentals are preserved.
 */
function buildMonoSumSignal(rawBuffer: AudioBuffer): Float32Array {
  const len = rawBuffer.length;
  const ch0 = rawBuffer.getChannelData(0);
  if (rawBuffer.numberOfChannels < 2) {
    return ch0;
  }
  const ch1 = rawBuffer.getChannelData(1);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (ch0[i] + ch1[i]) * 0.5;
  }
  return out;
}

/**
 * Slices a time window from a mono buffer and filters/downsamples it for a fallback stem:
 * - 'other-guitar': 95–3800 Hz warm guitar bandpass, downsampled to ~16 kHz.
 * - 'bass': downsampled to ~11 kHz so 38–680 Hz bass has sharp ~10.7 Hz FFT bins
 *   AND 2000–4500 Hz kick-beater click cancellation still works cleanly!
 */
function buildWindowSignalForStem(
  monoFull: Float32Array,
  origRate: number,
  startSec: number,
  endSec: number,
  stem: 'other-guitar' | 'bass'
): { signal: Float32Array; sampleRate: number } {
  const startIdx = Math.max(0, Math.floor(startSec * origRate));
  const endIdx = Math.min(monoFull.length, Math.ceil(endSec * origRate));
  const slice = new Float32Array(Math.max(0, endIdx - startIdx));
  if (slice.length > 0) {
    slice.set(monoFull.subarray(startIdx, endIdx));
  }

  if (stem === 'other-guitar') {
    // 24 dB/oct HPF at 95 Hz retains low E2/A2 acoustic/clean guitar body, cuts kick sub-thump
    applyBiquadInPlace(slice, origRate, 'hp', 95);
    applyBiquadInPlace(slice, origRate, 'hp', 95);
    // Anti-alias LPF at 3800 Hz removes cymbal fizz & sibilance before downsampling
    applyBiquadInPlace(slice, origRate, 'lp', 3800);
    return downsampleSignal(slice, origRate, 16000);
  }

  // Bass window: keep up to ~4.8 kHz so the 2–4.5 kHz kick-beater click detector stays accurate
  applyBiquadInPlace(slice, origRate, 'hp', 34);
  applyBiquadInPlace(slice, origRate, 'lp', 4800);
  return downsampleSignal(slice, origRate, 11025);
}

/**
 * Aggressive Fitzgerald Harmonic-Percussive Source Separation (HPSS) with stem-specific gating:
 * - Electric stem: strips snare/kick/hat bursts, bass, AND low-mid hum using 900–3600 Hz cabinet bite.
 * - Other-guitar stem: warm harmonic guitar extraction (95–3800 Hz) with strong drum rejection and no mid-side loss.
 * - Bass stem: high-res FFT over 38–680 Hz with kick-beater click cancellation.
 */
async function computeHarmonicInstrumentStem(
  mono: Float32Array,
  sampleRate: number,
  profile: InstrumentProfile,
  maxDurationSec?: number,
  onChunkProgress?: (ratio: number) => void
): Promise<HpssAnalysis> {
  const fftSize =
    profile.stem === 'bass'
      ? sampleRate <= 16000
        ? 1024
        : profile.fftSize
      : sampleRate <= 24000
      ? 512
      : profile.fftSize;
  const hopSamples = Math.max(128, Math.floor(sampleRate * profile.hopSec));
  const usableSamples = maxDurationSec
    ? Math.min(mono.length, Math.floor(maxDurationSec * sampleRate))
    : mono.length;
  const frameCount = Math.max(8, Math.floor((usableSamples - fftSize) / hopSamples));
  const fps = sampleRate / hopSamples;

  const binHz = sampleRate / fftSize;
  const minBin = Math.max(1, Math.floor(profile.minHz / binHz));
  const maxBin = Math.min((fftSize >> 1) - 3, Math.ceil(profile.maxHz / binHz));
  const bandBins = Math.max(6, maxBin - minBin + 1);

  // For bass mode: monitor kick beater click zone (2000–4500 Hz) to suppress simultaneous kick hits!
  const clickMinBin = Math.floor(2000 / binHz);
  const clickMaxBin = Math.min((fftSize >> 1) - 2, Math.ceil(4500 / binHz));

  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const spec = new Float32Array(frameCount * bandBins);
  const clickEnergy = new Float32Array(frameCount);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSamples;
    for (let i = 0; i < fftSize; i++) {
      const sample = start + i < usableSamples ? mono[start + i] : 0;
      re[i] = sample * hann[i];
      im[i] = 0;
    }
    fftInPlace(re, im);
    const rowOff = f * bandBins;
    for (let b = 0; b < bandBins; b++) {
      const k = minBin + b;
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      spec[rowOff + b] = Math.log1p(mag * 0.85);
    }

    if (profile.beaterCancel) {
      let cSum = 0;
      for (let k = clickMinBin; k <= clickMaxBin; k++) {
        cSum += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      }
      clickEnergy[f] = cSum / Math.max(1, clickMaxBin - clickMinBin + 1);
    }
    if (f > 0 && f % 1500 === 0) {
      onChunkProgress?.((f / frameCount) * 0.45);
      await yieldFrame();
    }
  }

  const timeHalf = profile.timeHalf;
  const freqHalf = profile.freqHalf;
  const tScratch = new Float32Array(timeHalf * 2 + 1);
  const fScratch = new Float32Array(freqHalf * 2 + 1);

  const hSpec = new Float32Array(frameCount * bandBins);
  const harmonicEnergy = new Float32Array(frameCount);
  const harmonicFlux = new Float32Array(frameCount);
  const pitchChangeFlux = new Float32Array(frameCount);
  const tonality = new Float32Array(frameCount);
  const screamScore = new Float32Array(frameCount);
  const isElectricStem = profile.stem === 'electric';
  const screamMinBin = Math.max(0, Math.floor(2200 / binHz) - minBin);
  const screamMaxBin = Math.min(bandBins - 1, Math.ceil(6200 / binHz) - minBin);
  let maxScreamRaw = 0;

  for (let f = 0; f < frameCount; f++) {
    const rowOff = f * bandBins;
    let sumH = 0;
    let sumP = 0;
    let sumMag = 0;
    let logMagSum = 0;
    let screamPeak = 0;
    let screamSum = 0;
    let screamCnt = 0;

    for (let b = 0; b < bandBins; b++) {
      const hz = (minBin + b) * binHz;
      // Use a shorter horizontal median above 1200 Hz on electric stems so fast bends & wide vibrato survive
      const tHalf = isElectricStem && hz >= 1200 ? Math.max(1, timeHalf - 1) : timeHalf;
      let tLen = 0;
      const f0 = Math.max(0, f - tHalf);
      const f1 = Math.min(frameCount - 1, f + tHalf);
      for (let tf = f0; tf <= f1; tf++) {
        tScratch[tLen++] = spec[tf * bandBins + b];
      }
      const H = medianOf(tScratch, tLen);

      let fLen = 0;
      const b0 = Math.max(0, b - freqHalf);
      const b1 = Math.min(bandBins - 1, b + freqHalf);
      for (let tb = b0; tb <= b1; tb++) {
        fScratch[fLen++] = spec[rowOff + tb];
      }
      const P = medianOf(fScratch, fLen);

      const h2 = H * H;
      const p2 = P * P * profile.percPenalty;
      const maskH = h2 / (h2 + p2 + 1e-6);

      const val = spec[rowOff + b];
      const hVal = val * maskH;
      hSpec[rowOff + b] = hVal;

      if (isElectricStem && b >= screamMinBin && b <= screamMaxBin) {
        if (hVal > screamPeak) screamPeak = hVal;
        screamSum += hVal;
        screamCnt++;
      }

      // Weight tonality strongly toward harmonic ridges so empty silent bins don't tank tonality!
      sumH += hVal * hVal;
      sumP += val * (1 - maskH) * val * (1 - maskH);
      sumMag += val;
      logMagSum += Math.log(val + 1e-5);
    }

    const geoMean = Math.exp(logMagSum / bandBins);
    const arithMean = sumMag / bandBins + 1e-6;
    const flatness = Math.min(1, geoMean / arithMean);
    const harmonicDominance = Math.sqrt(sumH) / (Math.sqrt(sumH) + Math.sqrt(sumP) * 0.85 + 1e-5);

    // Electric Guitar Speaker-Bite Gate: only applied to primary 'electric' isolation so
    // warm acoustic, nylon, clean & rhythm guitars are captured in 'other-guitar' fallback!
    let guitarMask = 1.0;
    if (isElectricStem) {
      let lowSum = 0;
      let lowCnt = 0;
      let biteSum = 0;
      let biteCnt = 0;
      for (let b = 0; b < bandBins; b++) {
        const hz = (minBin + b) * binHz;
        const hv = hSpec[rowOff + b];
        if (hz >= 220 && hz <= 780) {
          lowSum += hv;
          lowCnt++;
        } else if (hz >= 900 && hz <= 3600) {
          biteSum += hv;
          biteCnt++;
        }
      }
      const lowAvg = lowSum / Math.max(1, lowCnt);
      const biteAvg = biteSum / Math.max(1, biteCnt);
      const biteRatio = biteAvg / (lowAvg + 1e-5);
      // Still accepts warm clean electric guitar tones while strongly attenuating vocal/bass-only hum!
      guitarMask = Math.max(0.22, Math.min(1.0, (biteRatio - 0.1) / 0.3));

      // Narrowband scream prominence: flat cymbal washes have low peak/mean; pinch harmonics & wails spike sharply
      const screamMean = screamSum / Math.max(1, screamCnt);
      const prominence = screamPeak / (screamMean + 1e-4);
      const sRaw =
        prominence > 2.8 && screamPeak > 0.14
          ? screamPeak * Math.min(3.5, (prominence - 2.6) / 1.8) * Math.max(0.25, guitarMask)
          : 0;
      screamScore[f] = sRaw;
      if (sRaw > maxScreamRaw) maxScreamRaw = sRaw;
    }

    tonality[f] = Math.max(
      0,
      Math.min(1, harmonicDominance * (1.22 - flatness * 0.72) * (0.45 + 0.55 * guitarMask))
    );
    harmonicEnergy[f] = (sumMag / bandBins) * (0.35 + 0.65 * guitarMask) * harmonicDominance;

    if (f > 0 && f % 900 === 0) {
      onChunkProgress?.(0.45 + (f / frameCount) * 0.55);
      await yieldFrame();
    }
  }

  // Normalize screamScore using a floor so songs without real screaming leads stay low
  if (isElectricStem && maxScreamRaw > 0) {
    const screamNorm = Math.max(0.55, maxScreamRaw);
    for (let f = 0; f < frameCount; f++) {
      screamScore[f] = Math.min(1, screamScore[f] / screamNorm);
    }
  }

  // Normalize kick-beater click spike rise for bass mode
  const clickRise = new Float32Array(frameCount);
  if (profile.beaterCancel) {
    let maxClick = 1e-5;
    for (let f = 1; f < frameCount; f++) {
      const r = Math.max(0, clickEnergy[f] - clickEnergy[f - 1]);
      clickRise[f] = r;
      if (r > maxClick) maxClick = r;
    }
    for (let f = 0; f < frameCount; f++) clickRise[f] /= maxClick;
  }

  let maxFlux = 1e-5;
  let maxPitchFlux = 1e-5;
  for (let f = 2; f < frameCount; f++) {
    const curOff = f * bandBins;
    const prevOff = (f - 2) * bandBins;
    const prev1Off = (f - 1) * bandBins;
    const fScream = isElectricStem ? screamScore[f] : 0;
    let fluxSum = 0;
    let peakJump = 0;

    for (let b = 0; b < bandBins; b++) {
      const cur = hSpec[curOff + b];
      const prev = Math.max(hSpec[prevOff + b], hSpec[prev1Off + b] * 0.85);
      const diff = cur - prev;
      if (diff > 0) {
        const hz = (minBin + b) * binHz;
        let w = 1.0;
        if (isElectricStem) {
          // Boost electric crunch/riff body (280–2600 Hz) and lift high lead (>2600 Hz) only when scream prominence spikes
          w = hz >= 280 && hz <= 2600 ? 1.4 : hz > 2600 ? 1.18 + fScream * 0.52 : 0.72;
        } else if (profile.stem === 'other-guitar') {
          // Boost warm acoustic/clean guitar fundamentals & string pick harmonics (110–2600 Hz)
          w = hz >= 110 && hz <= 1800 ? 1.38 : hz > 1800 && hz <= 3000 ? 1.12 : 0.76;
        } else {
          // Boost bass root (48–220 Hz) + finger/pick harmonic growl (220–560 Hz)
          w = hz >= 48 && hz <= 220 ? 1.42 : hz > 220 && hz <= 560 ? 1.15 : 0.7;
        }
        fluxSum += diff * w;
        if (diff > peakJump) peakJump = diff;
      }
    }

    const tonalGate = tonality[f] >= profile.tonalityFloor ? Math.pow(tonality[f], 1.32) : 0.04;
    // Cancel kick beater spikes on bass onset flux without killing sustained bass notes!
    const beaterPenalty = profile.beaterCancel ? Math.max(0.2, 1 - clickRise[f] * 0.72) : 1;
    const screamRise = isElectricStem ? Math.max(0, fScream - screamScore[f - 2]) : 0;
    const screamSpikeBoost = isElectricStem ? fScream * (0.42 + screamRise * 0.9) * 2.1 : 0;

    const gFlux = fluxSum * tonalGate * beaterPenalty;
    const pFlux = (fluxSum * 0.48 + peakJump * 6.2 + screamSpikeBoost) * tonalGate * beaterPenalty;

    harmonicFlux[f] = gFlux;
    pitchChangeFlux[f] = pFlux;
    if (gFlux > maxFlux) maxFlux = gFlux;
    if (pFlux > maxPitchFlux) maxPitchFlux = pFlux;
  }

  for (let f = 0; f < frameCount; f++) {
    harmonicFlux[f] /= maxFlux;
    pitchChangeFlux[f] /= maxPitchFlux;
  }

  return {
    frameCount,
    hopSamples,
    fps,
    harmonicFlux,
    harmonicEnergy,
    tonality,
    pitchChangeFlux,
    screamScore,
  };
}

/**
 * Harmonic-Comb Goertzel Pitch & Power-Chord Detector.
 * - Electric: reinforces f0 + 2*f0 + 3*f0 + fifth(1.498*f0) to lock root of distorted power chords
 *   AND reports real `isChord` when a strong simultaneous perfect-fifth interval (+7 semitones) rings!
 * - Bass: uses long 4096-sample Hann window for exact low-end semitone separation (B0/E1/F1/F#1/G1).
 */
function detectInstrumentPitchMidi(
  samples: Float32Array,
  startIdx: number,
  windowLen: number,
  sampleRate: number,
  windowedBuf: Float32Array,
  hannBuf: Float32Array,
  profile: InstrumentProfile
): { midi: number; confidence: number; isChord: boolean } {
  const N = Math.min(windowLen, samples.length - startIdx);
  if (N < 512) return { midi: profile.minMidi + 12, confidence: 0, isChord: false };

  for (let n = 0; n < N; n++) {
    windowedBuf[n] = samples[startIdx + n] * hannBuf[n];
  }

  const freqs = profile.freqs;
  const energies = new Float32Array(freqs.length);
  let totalEnergy = 1e-5;

  for (let idx = 0; idx < freqs.length; idx++) {
    const freq = freqs[idx];
    const k = (freq * N) / sampleRate;
    const omega = (2 * Math.PI * k) / N;
    const coeff = 2 * Math.cos(omega);
    let q1 = 0;
    let q2 = 0;
    for (let n = 0; n < N; n++) {
      const q0 = coeff * q1 - q2 + windowedBuf[n];
      q2 = q1;
      q1 = q0;
    }
    const power = Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff);
    energies[idx] = power;
    totalEnergy += power;
  }

  let bestIdx = 0;
  let bestScore = -1;
  for (let idx = 0; idx < freqs.length; idx++) {
    const octIdx = idx + 12;
    const fifthIdx = idx + 7;
    const fifthOctIdx = idx + 19;

    const h1 = energies[idx];
    const h2 = octIdx < freqs.length ? energies[octIdx] : 0;
    const h3 = fifthOctIdx < freqs.length ? energies[fifthOctIdx] : 0;
    const f5 = fifthIdx < freqs.length ? energies[fifthIdx] : 0;

    // Electric power-chord comb includes faint fifth reinforcement to stay locked on root note!
    // Require meaningful fundamental presence so silent sub-octaves cannot steal a bright note!
    const score =
      profile.mode === 'electric'
        ? h1 * 1.15 + h2 * 0.45 + h3 * 0.24 + f5 * 0.14
        : h1 * 1.18 + h2 * 0.52 + h3 * 0.26;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }

  // Sub-octave guard: in bass mode reject silent sub-octaves; in electric mode keep threshold
  // forgiving because 220 Hz high-pass intentionally attenuates low E2/A2 fundamentals relative to 2f0/3f0.
  const octUp = bestIdx + 12;
  const subOctRatio = profile.mode === 'electric' ? 0.08 : 0.22;
  if (octUp < freqs.length && energies[bestIdx] < energies[octUp] * subOctRatio) {
    bestIdx = octUp;
  }

  // Real Electric Guitar power-chord detection (simultaneous root + strong +7 semitone fifth)
  let isChord = false;
  if (profile.mode === 'electric') {
    const fifthIdx = bestIdx + 7;
    const rootE = energies[bestIdx] + 1e-6;
    if (fifthIdx < freqs.length) {
      const fifthRatio = energies[fifthIdx] / rootE;
      if (fifthRatio >= 0.48 && energies[fifthIdx] > totalEnergy * 0.065) {
        isChord = true;
      }
    }
  }

  const confidence = Math.min(1, bestScore / (totalEnergy * 0.28 + 1e-4));
  return { midi: profile.minMidi + bestIdx, confidence, isChord };
}

/**
 * Stabilizes octave-flip artifacts relative to the local median melody register.
 */
function stabilizeOctaveJumps(midis: number[], protectedFlags?: boolean[]): number[] {
  const out = midis.slice();
  for (let i = 2; i < out.length; i++) {
    // Never fold screaming/pinch-harmonic high lead notes back down into the rhythm riff octave
    if (protectedFlags?.[i]) continue;
    const windowStart = Math.max(0, i - 4);
    const recent = out.slice(windowStart, i).sort((a, b) => a - b);
    const med = recent[Math.floor(recent.length * 0.5)];
    let cur = out[i];
    // Fold extreme harmonic octave jumps back near the active playing register
    if (cur - med >= 11 && cur - 12 >= med - 8) {
      cur -= 12;
    } else if (med - cur >= 11 && cur + 12 <= med + 8) {
      cur += 12;
    }
    out[i] = cur;
  }
  return out;
}

/**
 * Maps a phrase's real unique MIDI pitches strictly to ordered fretboard lanes (0..laneCount-1)
 * so repeated pitches ALWAYS hit the exact same lane and melody contours (up/down) never flatten!
 */
function mapPhraseMidisToLanes(midis: number[], laneCount = 5): Map<number, number> {
  const unique = Array.from(new Set(midis)).sort((a, b) => a - b);
  const map = new Map<number, number>();
  if (unique.length === 0) return map;
  if (unique.length === 1) {
    map.set(unique[0], Math.floor(laneCount / 2));
    return map;
  }
  if (unique.length === 2) {
    map.set(unique[0], 1);
    map.set(unique[1], Math.min(laneCount - 1, 3));
    return map;
  }
  const maxLane = laneCount - 1;
  for (let i = 0; i < unique.length; i++) {
    const norm = i / (unique.length - 1);
    map.set(unique[i], Math.round(norm * maxLane));
  }
  return map;
}

/**
 * Single-frequency Goertzel power evaluation on a pre-windowed buffer.
 */
function goertzelPower(windowedBuf: Float32Array, N: number, freq: number, sampleRate: number): number {
  const omega = (2 * Math.PI * freq) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let q1 = 0;
  let q2 = 0;
  for (let n = 0; n < N; n++) {
    const q0 = coeff * q1 - q2 + windowedBuf[n];
    q2 = q1;
    q1 = q0;
  }
  return Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff);
}

/**
 * Measures locked harmonic amplitude (sqrt(P(f0) + 0.55*P(2f0) + 0.25*P(3f0))) AND
 * tone-to-neighbor SNR so vocals/drums/other instruments cannot create fake sustains,
 * and empty spectrum bins cannot prematurely cut off real single-string sustains!
 */
function measureNoteAmplitudeAndSnr(
  samples: Float32Array,
  startIdx: number,
  windowLen: number,
  sampleRate: number,
  f0: number,
  windowedBuf: Float32Array,
  hannBuf: Float32Array,
  mode: InstrumentMode
): { amp: number; snr: number } {
  const safeStart = Math.max(0, Math.min(samples.length - windowLen - 1, startIdx));
  if (safeStart < 0 || windowLen < 256 || samples.length < windowLen) {
    return { amp: 0, snr: 0 };
  }
  for (let n = 0; n < windowLen; n++) {
    windowedBuf[n] = samples[safeStart + n] * hannBuf[n];
  }

  const nyquist = sampleRate * 0.45;
  const p1 = goertzelPower(windowedBuf, windowLen, f0, sampleRate);
  const p2 = f0 * 2 < nyquist ? goertzelPower(windowedBuf, windowLen, f0 * 2, sampleRate) : 0;
  const p3 = f0 * 3 < nyquist ? goertzelPower(windowedBuf, windowLen, f0 * 3, sampleRate) : 0;
  const p4 = mode === 'electric' && f0 * 4 < nyquist ? goertzelPower(windowedBuf, windowLen, f0 * 4, sampleRate) : 0;
  const p5 = mode === 'electric' && f0 * 5 < nyquist ? goertzelPower(windowedBuf, windowLen, f0 * 5, sampleRate) : 0;

  // Include 4th & 5th harmonics in electric mode so low E2–C3 chords still track full sustains after 220 Hz HPF!
  const notePower =
    mode === 'bass'
      ? p1 + 0.65 * p2 + 0.28 * p3
      : p1 + 0.7 * p2 + 0.55 * p3 + 0.4 * p4 + 0.25 * p5;

  // Compare against wider detuned neighbors (+/- 2.5 semitones) so distortion & power-chord shimmer
  // do NOT falsely cancel out a real ringing guitar sustain!
  const nLow = goertzelPower(windowedBuf, windowLen, f0 * 0.8655, sampleRate);
  const nHigh = goertzelPower(windowedBuf, windowLen, f0 * 1.1553, sampleRate);
  const neighborNoise = (nLow + nHigh) * 0.5 + 1e-8;

  const amp = Math.sqrt(notePower) / windowLen;
  const snr = Math.sqrt(notePower / neighborNoise);
  return { amp, snr };
}

/**
 * True per-note pitch-locked sustain tracker:
 * 1. Anchors reference amplitude to the POST-ATTACK steady-state ring (not the huge pick spike).
 * 2. Steps forward checking ONLY that specific note's fundamental + 2nd/3rd harmonics & SNR.
 * 3. Allows 1 grace dip for natural vibrato/tremolo/beating without breaking real holds.
 */
function measurePitchLockedSustainSec(
  mono: Float32Array,
  sampleRate: number,
  onsetSec: number,
  nextOnsetSec: number | null,
  midi: number,
  hpss: HpssAnalysis,
  windowLen: number,
  windowedBuf: Float32Array,
  hannBuf: Float32Array,
  profile: InstrumentProfile,
  absAmpFloor: number
): number {
  const f0 = 440 * Math.pow(2, (midi - 69) / 12);
  const hopSec = profile.mode === 'bass' ? 0.05 : 0.042;
  const maxEndSec = Math.min(
    mono.length / sampleRate - windowLen / sampleRate - 0.02,
    onsetSec + profile.maxSustainSec,
    nextOnsetSec !== null ? Math.max(onsetSec + 0.05, nextOnsetSec - 0.03) : Infinity
  );
  if (maxEndSec - onsetSec < profile.minSustainSec * 0.7) {
    return 0;
  }

  // Sample post-attack steady ring (skip pick transient spike!)
  const probeTimes = [
    onsetSec + profile.pitchSkipSec,
    onsetSec + profile.pitchSkipSec + 0.045,
    onsetSec + profile.pitchSkipSec + 0.09,
  ].filter((t) => t < maxEndSec);

  if (probeTimes.length === 0) return 0;

  const refAmps: number[] = [];
  for (const pt of probeTimes) {
    const startIdx = Math.floor(pt * sampleRate);
    const { amp } = measureNoteAmplitudeAndSnr(
      mono,
      startIdx,
      windowLen,
      sampleRate,
      f0,
      windowedBuf,
      hannBuf,
      profile.mode
    );
    refAmps.push(amp);
  }
  refAmps.sort((a, b) => a - b);
  // Use middle/upper-middle steady value so neither transient spike nor momentary dip skews reference
  const refAmp = refAmps[Math.min(refAmps.length - 1, Math.floor(refAmps.length * 0.5))];
  if (refAmp < absAmpFloor * 1.15) return 0;

  const keepAmpThreshold = Math.max(absAmpFloor, refAmp * profile.sustainFloorRatio);
  const minSnr = profile.mode === 'bass' ? 1.12 : 1.03;

  let lastGoodSec = onsetSec;
  let dipGrace = 0;

  for (let t = onsetSec + profile.pitchSkipSec + hopSec; t <= maxEndSec; t += hopSec) {
    const startIdx = Math.floor(t * sampleRate);
    const { amp, snr } = measureNoteAmplitudeAndSnr(
      mono,
      startIdx,
      windowLen,
      sampleRate,
      f0,
      windowedBuf,
      hannBuf,
      profile.mode
    );

    const frameIdx = Math.min(hpss.frameCount - 1, Math.max(0, Math.floor(t * hpss.fps)));
    const tonalOk = hpss.tonality[frameIdx] >= 0.08;

    if (amp >= keepAmpThreshold && snr >= minSnr && tonalOk) {
      lastGoodSec = t + (windowLen / sampleRate) * 0.36;
      dipGrace = 0;
    } else {
      dipGrace++;
      // Allow up to 2 transient dips (~126ms) for vibrato, bends, or passing drum hits
      if (dipGrace >= 3) break;
    }
  }

  const measuredSec = Math.min(maxEndSec - onsetSec, lastGoodSec - onsetSec);
  if (measuredSec < profile.minSustainSec) return 0;
  return Number(Math.min(profile.maxSustainSec, measuredSec).toFixed(3));
}

interface SustainTransition {
  timeSec: number;
  pitchMidi: number;
  sustainSec: number;
  kind: 'slide' | 'bend' | 'swell';
  strength: number;
}

const SUSTAIN_SHIFT_DELTAS = [-7, -5, -4, -3, -2, 2, 3, 4, 5, 7];
const MICRO_BEND_DELTAS = [-1.0, -0.5, 0.5, 1.0];

/**
 * Enhanced pitch-locked sustain tracker that ALSO detects subtle musical changes inside a held note:
 * 1. Pitch slides / bends / legato HOPOs (2–7 semitone shift sustained across >=2 hops).
 * 2. Soft re-articulations / dynamic swells (same-pitch dip followed by a controlled swell).
 * Preserves the exact steady-state sustain anchor & dipGrace feel of measurePitchLockedSustainSec.
 */
function measurePitchLockedSustainWithTransitions(
  mono: Float32Array,
  sampleRate: number,
  onsetSec: number,
  nextOnsetSec: number | null,
  startMidi: number,
  hpss: HpssAnalysis,
  windowLen: number,
  windowedBuf: Float32Array,
  hannBuf: Float32Array,
  profile: InstrumentProfile,
  absAmpFloor: number
): { sustainSec: number; transitions: SustainTransition[] } {
  const hopSec = profile.mode === 'bass' ? 0.05 : 0.042;
  const maxEndSec = Math.min(
    mono.length / sampleRate - windowLen / sampleRate - 0.02,
    onsetSec + profile.maxSustainSec,
    nextOnsetSec !== null ? Math.max(onsetSec + 0.05, nextOnsetSec - 0.03) : Infinity
  );
  if (maxEndSec - onsetSec < profile.minSustainSec * 0.7) {
    return { sustainSec: 0, transitions: [] };
  }

  let activeMidi = startMidi;
  let activeF0 = 440 * Math.pow(2, (activeMidi - 69) / 12);

  // Anchor reference amplitude on the post-attack steady ring (skip pick transient spike)
  const probeTimes = [
    onsetSec + profile.pitchSkipSec,
    onsetSec + profile.pitchSkipSec + 0.045,
    onsetSec + profile.pitchSkipSec + 0.09,
  ].filter((t) => t < maxEndSec);

  if (probeTimes.length === 0) return { sustainSec: 0, transitions: [] };

  const refAmps: number[] = [];
  for (const pt of probeTimes) {
    const startIdx = Math.floor(pt * sampleRate);
    const { amp } = measureNoteAmplitudeAndSnr(
      mono,
      startIdx,
      windowLen,
      sampleRate,
      activeF0,
      windowedBuf,
      hannBuf,
      profile.mode
    );
    refAmps.push(amp);
  }
  refAmps.sort((a, b) => a - b);
  const refAmp = refAmps[Math.min(refAmps.length - 1, Math.floor(refAmps.length * 0.5))];
  if (refAmp < absAmpFloor * 1.15) return { sustainSec: 0, transitions: [] };

  const keepAmpThreshold = Math.max(absAmpFloor, refAmp * profile.sustainFloorRatio);
  const minSnr = profile.mode === 'bass' ? 1.12 : 1.03;

  // Segment state for tracking subtle mid-sustain shifts & swells
  const isElectricStem = profile.stem === 'electric';
  const maxTransitions = isElectricStem ? 6 : 3;
  const minTransitionCooldown = isElectricStem ? 0.18 : 0.22;
  const transitions: SustainTransition[] = [];

  let segStartSec = onsetSec;
  let segLastGoodSec = onsetSec;
  let emaAmp = refAmp;
  let troughAmp = refAmp;
  let sawDipForSwell = false;
  let swellConfirmCount = 0;
  let dipGrace = 0;
  let hopIdx = 0;

  let pendingShiftMidi: number | null = null;
  let pendingShiftCount = 0;
  let pendingShiftTime = 0;
  let pendingShiftStrength = 0.45;

  const commitSegmentEnd = (endSec: number) => {
    const dur = Math.max(0, Math.min(maxEndSec, endSec) - segStartSec);
    if (transitions.length === 0) {
      return dur;
    }
    const prevT = transitions[transitions.length - 1];
    prevT.sustainSec = dur >= profile.minSustainSec * 0.85 ? Number(dur.toFixed(3)) : 0;
    return 0;
  };

  let rootSustainSec = 0;

  for (let t = onsetSec + profile.pitchSkipSec + hopSec; t <= maxEndSec; t += hopSec) {
    hopIdx++;
    const startIdx = Math.floor(t * sampleRate);
    let { amp, snr } = measureNoteAmplitudeAndSnr(
      mono,
      startIdx,
      windowLen,
      sampleRate,
      activeF0,
      windowedBuf,
      hannBuf,
      profile.mode
    );

    const frameIdx = Math.min(hpss.frameCount - 1, Math.max(0, Math.floor(t * hpss.fps)));
    const tonalOk = hpss.tonality[frameIdx] >= 0.08;
    const elapsedInSeg = t - segStartSec;
    const timeRemaining = maxEndSec - t;

    // 0. Continuous fractional-MIDI ridge tracking on electric stems so slow bends & wide vibrato stay locked!
    if (isElectricStem && tonalOk && (amp < emaAmp * 0.9 || snr < 1.25)) {
      let bestMicroMidi = activeMidi;
      let bestMicroAmp = amp;
      let bestMicroSnr = snr;
      for (let d = 0; d < MICRO_BEND_DELTAS.length; d++) {
        const candMidi = activeMidi + MICRO_BEND_DELTAS[d];
        if (candMidi < profile.minMidi || candMidi > profile.maxMidi) continue;
        const candF0 = 440 * Math.pow(2, (candMidi - 69) / 12);
        const { amp: mAmp, snr: mSnr } = measureNoteAmplitudeAndSnr(
          mono,
          startIdx,
          windowLen,
          sampleRate,
          candF0,
          windowedBuf,
          hannBuf,
          profile.mode
        );
        if (
          mAmp > bestMicroAmp * 1.18 &&
          mAmp >= Math.max(absAmpFloor * 1.05, emaAmp * 0.42) &&
          mSnr >= 1.06
        ) {
          bestMicroMidi = candMidi;
          bestMicroAmp = mAmp;
          bestMicroSnr = mSnr;
        }
      }
      if (bestMicroMidi !== activeMidi) {
        const glideRatio = bestMicroAmp > amp * 1.32 ? 1.0 : 0.6;
        activeMidi = activeMidi + (bestMicroMidi - activeMidi) * glideRatio;
        activeF0 = 440 * Math.pow(2, (activeMidi - 69) / 12);
        amp = bestMicroAmp;
        snr = bestMicroSnr;
      }
    }

    // 1. Probe for subtle mid-sustain pitch change (slide / bend / legato HOPO)
    const canTransition =
      transitions.length < maxTransitions &&
      elapsedInSeg >= minTransitionCooldown &&
      timeRemaining >= 0.14 &&
      tonalOk;

    const shouldProbePitch =
      canTransition && (amp < emaAmp * 0.82 || snr < 1.2 || hopIdx % 2 === 0);

    let shiftedThisHop = false;
    if (shouldProbePitch) {
      let bestCandMidi: number | null = null;
      let bestCandAmp = 0;
      let bestCandSnr = 0;
      const baseMidi = Math.round(activeMidi);

      for (let d = 0; d < SUSTAIN_SHIFT_DELTAS.length; d++) {
        const candMidi = baseMidi + SUSTAIN_SHIFT_DELTAS[d];
        if (candMidi < profile.minMidi || candMidi > profile.maxMidi) continue;
        const candF0 = 440 * Math.pow(2, (candMidi - 69) / 12);
        const { amp: cAmp, snr: cSnr } = measureNoteAmplitudeAndSnr(
          mono,
          startIdx,
          windowLen,
          sampleRate,
          candF0,
          windowedBuf,
          hannBuf,
          profile.mode
        );
        if (
          cAmp > bestCandAmp &&
          cAmp >= Math.max(absAmpFloor * 1.12, emaAmp * 0.48) &&
          cAmp > amp * 1.32 &&
          cSnr >= 1.08
        ) {
          bestCandAmp = cAmp;
          bestCandMidi = candMidi;
          bestCandSnr = cSnr;
        }
      }

      if (bestCandMidi !== null) {
        if (pendingShiftMidi === bestCandMidi) {
          pendingShiftCount++;
        } else {
          pendingShiftMidi = bestCandMidi;
          pendingShiftCount = 1;
          pendingShiftTime = t;
          const ratioStrength = Math.min(1, bestCandAmp / Math.max(1e-5, refAmp));
          pendingShiftStrength = Number(
            Math.max(0.36, Math.min(0.68, 0.34 + ratioStrength * 0.28 + Math.min(0.12, (bestCandSnr - 1.08) * 0.25))).toFixed(3)
          );
        }

        if (pendingShiftCount >= 2) {
          // Confirmed subtle pitch bend / slide!
          const dist = Math.abs(bestCandMidi - baseMidi);
          const kind: 'slide' | 'bend' = dist <= 3 ? 'bend' : 'slide';
          const prevDur = commitSegmentEnd(pendingShiftTime - 0.02);
          if (transitions.length === 0) rootSustainSec = prevDur;

          transitions.push({
            timeSec: Number(pendingShiftTime.toFixed(3)),
            pitchMidi: bestCandMidi,
            sustainSec: 0,
            kind,
            strength: pendingShiftStrength,
          });

          activeMidi = bestCandMidi;
          activeF0 = 440 * Math.pow(2, (activeMidi - 69) / 12);
          segStartSec = pendingShiftTime;
          segLastGoodSec = t + (windowLen / sampleRate) * 0.36;
          emaAmp = bestCandAmp;
          troughAmp = bestCandAmp;
          sawDipForSwell = false;
          swellConfirmCount = 0;
          dipGrace = 0;
          pendingShiftMidi = null;
          pendingShiftCount = 0;
          shiftedThisHop = true;
        }
      } else {
        pendingShiftMidi = null;
        pendingShiftCount = 0;
      }
    } else if (!canTransition) {
      pendingShiftMidi = null;
      pendingShiftCount = 0;
    }

    if (shiftedThisHop) continue;

    // 2. Same-pitch hold + subtle amplitude swell detection
    if (amp >= keepAmpThreshold && snr >= minSnr && tonalOk) {
      if (canTransition && elapsedInSeg >= 0.26) {
        if (amp < troughAmp) troughAmp = amp;
        if (troughAmp <= emaAmp * 0.58) {
          sawDipForSwell = true;
        }
        if (
          sawDipForSwell &&
          amp >= troughAmp * 1.48 &&
          amp >= absAmpFloor * 1.3 &&
          amp >= refAmp * 0.34 &&
          snr >= 1.1
        ) {
          swellConfirmCount++;
          if (swellConfirmCount >= 2) {
            const swellTime = t - hopSec;
            const prevDur = commitSegmentEnd(swellTime - 0.02);
            if (transitions.length === 0) rootSustainSec = prevDur;

            const swellStrength = Number(
              Math.max(0.28, Math.min(0.52, 0.24 + (amp / Math.max(1e-5, refAmp)) * 0.26)).toFixed(3)
            );
            transitions.push({
              timeSec: Number(swellTime.toFixed(3)),
              pitchMidi: Math.round(activeMidi),
              sustainSec: 0,
              kind: 'swell',
              strength: swellStrength,
            });

            segStartSec = swellTime;
            segLastGoodSec = t + (windowLen / sampleRate) * 0.36;
            emaAmp = amp;
            troughAmp = amp;
            sawDipForSwell = false;
            swellConfirmCount = 0;
            dipGrace = 0;
            continue;
          }
        } else {
          swellConfirmCount = 0;
        }
      }

      // Smooth running envelope gently so slow decay doesn't look like a sudden dip
      emaAmp = emaAmp * 0.8 + amp * 0.2;
      segLastGoodSec = t + (windowLen / sampleRate) * 0.36;
      dipGrace = 0;
    } else {
      dipGrace++;
      if (dipGrace >= 3) break;
    }
  }

  const finalDur = commitSegmentEnd(segLastGoodSec);
  if (transitions.length === 0) {
    rootSustainSec = finalDur;
  }

  const trimmedRoot =
    rootSustainSec >= profile.minSustainSec
      ? Number(Math.min(profile.maxSustainSec, rootSustainSec).toFixed(3))
      : 0;

  return { sustainSec: trimmedRoot, transitions };
}

/**
 * Adaptive Harmonic Onset Picker with Peak Replacement & Sliding-Window Density Guard.
 * Prevents distorted guitars, compressed mixes, vibrato, or bleed from triggering
 * machine-gun walls of notes.
 */
function pickAdaptiveOnsets(
  hpss: HpssAnalysis,
  sampleRate: number,
  profile: InstrumentProfile,
  sensitivity: number,
  restGate: number
): Array<{ frameIdx: number; rawTime: number; strength: number }> {
  const win = profile.mode === 'bass' ? 14 : 16;
  const clampedSens = Math.max(0.05, Math.min(0.95, sensitivity));

  // Compute global positive flux distribution so threshold adapts to compressed/loud songs
  const activeFlux: number[] = [];
  for (let i = win; i < hpss.frameCount - 4; i++) {
    if (hpss.harmonicEnergy[i] >= restGate && hpss.tonality[i] >= profile.tonalityFloor) {
      const v = hpss.pitchChangeFlux[i];
      if (v > 0.02) activeFlux.push(v);
    }
  }
  activeFlux.sort((a, b) => a - b);
  const p50 = activeFlux[Math.floor(activeFlux.length * 0.5)] ?? 0.08;
  const p75 = activeFlux[Math.floor(activeFlux.length * 0.75)] ?? 0.16;

  // Dual threshold: multiplicative prominence over local neighborhood + adaptive global floor
  const localMult = profile.mode === 'bass' ? 1.36 - clampedSens * 0.24 : 1.32 - clampedSens * 0.28;
  const thresholdBias =
    (profile.mode === 'bass' ? 0.16 : 0.14) - clampedSens * 0.08;
  const globalFloor = Math.max(
    profile.mode === 'bass' ? 0.11 : 0.1,
    profile.mode === 'bass'
      ? p50 * (1.12 - clampedSens * 0.32) + p75 * 0.16
      : p50 * (1.02 - clampedSens * 0.32) + p75 * 0.14
  );

  // Musical refractory gap (supports crisp 16th-note runs without allowing noise bursts)
  const minGap = profile.mode === 'bass' ? 0.15 : 0.095;
  const replaceWindow = minGap * 1.15;

  const peaks: Array<{ frameIdx: number; rawTime: number; strength: number }> = [];

  for (let i = win; i < hpss.frameCount - 4; i++) {
    if (hpss.harmonicEnergy[i] < restGate) continue;
    if (hpss.tonality[i] < profile.tonalityFloor) continue;

    let localAvg = 0;
    for (let k = i - win; k < i + 2; k++) localAvg += hpss.pitchChangeFlux[k];
    localAvg /= win + 2;

    const val = hpss.pitchChangeFlux[i];
    if (
      val < globalFloor ||
      val <= localAvg * localMult + thresholdBias * 0.55 ||
      val < hpss.pitchChangeFlux[i - 1] ||
      val < hpss.pitchChangeFlux[i + 1]
    ) {
      continue;
    }

    const rawTime = (i * hpss.hopSamples) / sampleRate;
    const strength = Math.min(1, Number((val * 1.05).toFixed(3)));
    const prev = peaks[peaks.length - 1];

    if (prev && rawTime - prev.rawTime < replaceWindow) {
      // If a significantly stronger true attack hits just after a weak ripple, replace it
      if (strength > prev.strength * 1.22) {
        peaks[peaks.length - 1] = { frameIdx: i, rawTime, strength };
      }
      continue;
    }

    peaks.push({ frameIdx: i, rawTime, strength });
  }

  // Sliding 1.0-second density cap: generous enough for real solos while blocking runaway noise
  const maxNps =
    profile.mode === 'bass'
      ? Math.round(5 + clampedSens * 2) // 5–7 bass notes/sec max
      : Math.round(7 + clampedSens * 5); // 7–12 electric notes/sec max

  const kept: Array<{ frameIdx: number; rawTime: number; strength: number }> = [];
  for (const peak of peaks) {
    // Count kept peaks within trailing 1.0s window
    let winStart = kept.length;
    while (winStart > 0 && peak.rawTime - kept[winStart - 1].rawTime <= 1.0) {
      winStart--;
    }
    const countInWin = kept.length - winStart;
    if (countInWin < maxNps) {
      kept.push(peak);
    } else {
      // Replace the weakest peak inside the crowded 1-second window if this one is stronger
      let weakestIdx = winStart;
      for (let j = winStart + 1; j < kept.length; j++) {
        if (kept[j].strength < kept[weakestIdx].strength) weakestIdx = j;
      }
      if (peak.strength > kept[weakestIdx].strength * 1.1) {
        kept.splice(weakestIdx, 1);
        kept.push(peak);
      }
    }
  }

  return kept;
}

function estimateTempoFromHarmonicFlux(flux: Float32Array, fps: number): number {
  const minLag = Math.floor((60 / 192) * fps);
  const maxLag = Math.floor((60 / 72) * fps);
  const maxCorrLen = Math.min(flux.length - maxLag - 1, Math.floor(fps * 45));
  if (maxCorrLen <= 16) return 120;

  let bestLag = Math.floor((60 / 120) * fps);
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < maxCorrLen; i += 2) {
      corr += flux[i] * flux[i + lag];
    }
    const candBpm = (60 * fps) / lag;
    const prior = Math.exp(-Math.pow(Math.log2(candBpm / 124) / 0.58, 2));
    const weighted = corr * (0.58 + 0.42 * prior);
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
    }
  }
  return Math.max(68, Math.min(195, Math.round((60 * fps) / bestLag)));
}

function buildSpectrumPreview(energy: Float32Array, bins = 32): number[] {
  const binFrames = Math.max(1, Math.floor(energy.length / bins));
  let maxBin = 1e-5;
  const out: number[] = [];
  for (let b = 0; b < bins; b++) {
    let avg = 0;
    const start = b * binFrames;
    const end = Math.min(energy.length, start + binFrames);
    for (let i = start; i < end; i++) avg += energy[i];
    avg /= Math.max(1, end - start);
    if (avg > maxBin) maxBin = avg;
    out.push(avg);
  }
  for (let b = 0; b < bins; b++) {
    out[b] = Number((out[b] / maxBin).toFixed(3));
  }
  return out;
}

interface RawStemNote {
  timeSec: number;
  strength: number;
  pitchMidi: number;
  sustainSec: number;
  isChord: boolean;
  isSustainChange?: boolean;
  sustainChangeKind?: 'slide' | 'bend' | 'swell';
  isScream?: boolean;
  screamScore?: number;
  sourceStem: ChartSourceStem;
}

interface TimeSpan {
  start: number;
  end: number;
}

function mergeTimeSpans(spans: TimeSpan[]): TimeSpan[] {
  if (spans.length === 0) return [];
  const sorted = spans.slice().sort((a, b) => a.start - b.start);
  const merged: TimeSpan[] = [{ start: sorted[0].start, end: sorted[0].end }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end) {
      if (cur.end > last.end) last.end = cur.end;
    } else {
      merged.push({ start: cur.start, end: cur.end });
    }
  }
  return merged;
}

function computeUncoveredGaps(
  covered: TimeSpan[],
  rangeStart: number,
  rangeEnd: number,
  minGapSec: number
): TimeSpan[] {
  const merged = mergeTimeSpans(covered);
  const gaps: TimeSpan[] = [];
  let cursor = rangeStart;
  for (const span of merged) {
    if (span.end <= cursor) continue;
    if (span.start >= rangeEnd) break;
    const gapEnd = Math.min(rangeEnd, span.start);
    if (gapEnd - cursor >= minGapSec) {
      gaps.push({ start: cursor, end: gapEnd });
    }
    if (span.end > cursor) cursor = span.end;
  }
  if (rangeEnd - cursor >= minGapSec) {
    gaps.push({ start: cursor, end: rangeEnd });
  }
  return gaps;
}

function computeRms(buf: Float32Array, stride = 4): number {
  if (buf.length === 0) return 0;
  let sq = 0;
  let cnt = 0;
  for (let i = 0; i < buf.length; i += stride) {
    const v = buf[i];
    sq += v * v;
    cnt++;
  }
  return Math.sqrt(sq / Math.max(1, cnt));
}

/**
 * Analyzes a sliced time window where electric guitar is absent using either:
 * - 'other-guitar' (full mono sum, 95–3800 Hz warm guitar bandpass, NO mid-side stripping)
 * - 'bass' (full mono sum, 38–680 Hz HPSS with 2–4.5 kHz kick-beater click cancellation)
 * Respects strict tonality & pitch-confidence gates so pure silence/drum breaks stay clean rests.
 */
async function analyzeGapWindowForStem(
  monoFull: Float32Array,
  origRate: number,
  durationSec: number,
  gap: TimeSpan,
  stem: 'other-guitar' | 'bass',
  sensitivity: number,
  beatGridOffsetSec: number,
  sixteenthDur: number,
  globalMonoRms: number
): Promise<RawStemNote[]> {
  const padSec = 0.35;
  const sliceStart = Math.max(0, gap.start - padSec);
  const sliceEnd = Math.min(durationSec, gap.end + padSec);
  if (sliceEnd - sliceStart < 1.1) return [];

  const profile = stem === 'bass' ? BASS_PROFILE : FALLBACK_GUITAR_PROFILE;
  const { signal, sampleRate } = buildWindowSignalForStem(
    monoFull,
    origRate,
    sliceStart,
    sliceEnd,
    stem
  );

  // Skip near-silent windows so dead air or muted intros never spawn fake notes
  const winRms = computeRms(signal, 4);
  const minRmsRatio = stem === 'bass' ? 0.08 : 0.11;
  if (globalMonoRms > 1e-5 && winRms < globalMonoRms * minRmsRatio) {
    return [];
  }

  const hpss = await computeHarmonicInstrumentStem(signal, sampleRate, profile);

  const sortedE = Array.from(hpss.harmonicEnergy).sort((a, b) => a - b);
  const medianHarmonicE = sortedE[Math.floor(sortedE.length * 0.5)] || 0;
  if (medianHarmonicE < 0.002) return [];

  const restGate = medianHarmonicE * (stem === 'bass' ? 0.34 : 0.3);
  const adaptivePeaks = pickAdaptiveOnsets(hpss, sampleRate, profile, sensitivity, restGate);
  if (adaptivePeaks.length === 0) return [];

  const maxWinCap = stem === 'bass' ? 2048 : 2048;
  const pitchWindowSamples = Math.min(maxWinCap, Math.floor(sampleRate * profile.pitchWindowSec));
  if (signal.length <= pitchWindowSamples + 64) return [];

  const hannBuf = new Float32Array(pitchWindowSamples);
  const windowedBuf = new Float32Array(pitchWindowSamples);
  for (let n = 0; n < pitchWindowSamples; n++) {
    hannBuf[n] = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (pitchWindowSamples - 1)));
  }

  // Slightly stricter pitch confidence gate for fallback so unpitched drum breaks stay clean rests
  const pitchConfGate = Math.max(0.22, (stem === 'bass' ? 0.34 : 0.36) - sensitivity * 0.12);

  const pitched: Array<{
    frameIdx: number;
    rawLocalTime: number;
    absSnappedTime: number;
    strength: number;
    pitchMidi: number;
    isChord: boolean;
    initialAmp: number;
  }> = [];

  for (let c = 0; c < adaptivePeaks.length; c++) {
    const cur = adaptivePeaks[c];
    const absRaw = sliceStart + cur.rawTime;
    // Keep strictly inside the uncovered gap window (excluding edge padding context)
    if (absRaw < gap.start || absRaw > gap.end) continue;

    const pitchStart = Math.max(
      0,
      Math.min(
        signal.length - pitchWindowSamples - 1,
        Math.floor((cur.rawTime + profile.pitchSkipSec) * sampleRate)
      )
    );
    const { midi, confidence, isChord } = detectInstrumentPitchMidi(
      signal,
      pitchStart,
      pitchWindowSamples,
      sampleRate,
      windowedBuf,
      hannBuf,
      profile
    );

    if (confidence < pitchConfGate && hpss.tonality[cur.frameIdx] < 0.5) {
      continue;
    }

    const f0 = 440 * Math.pow(2, (midi - 69) / 12);
    const { amp } = measureNoteAmplitudeAndSnr(
      signal,
      pitchStart,
      pitchWindowSamples,
      sampleRate,
      f0,
      windowedBuf,
      hannBuf,
      profile.mode
    );

    const prev = pitched[pitched.length - 1];
    if (
      prev &&
      prev.pitchMidi === midi &&
      cur.rawTime - prev.rawLocalTime < 0.28 &&
      cur.strength < 0.56 &&
      amp < prev.initialAmp * 1.18
    ) {
      continue;
    }

    const gridStep = Math.round((absRaw - beatGridOffsetSec) / sixteenthDur);
    const snappedAbs = beatGridOffsetSec + gridStep * sixteenthDur;
    const absSnappedTime = Number(
      Math.max(gap.start, Math.min(gap.end, absRaw * 0.65 + snappedAbs * 0.35)).toFixed(3)
    );

    pitched.push({
      frameIdx: cur.frameIdx,
      rawLocalTime: cur.rawTime,
      absSnappedTime,
      strength: cur.strength,
      pitchMidi: midi,
      isChord: stem === 'other-guitar' ? isChord : false,
      initialAmp: amp,
    });
  }

  if (pitched.length === 0) return [];

  const sortedAmps = pitched.map((p) => p.initialAmp).sort((a, b) => a - b);
  const medianNoteAmp = sortedAmps[Math.floor(sortedAmps.length * 0.5)] || 0.01;
  const absAmpFloor = medianNoteAmp * (stem === 'bass' ? 0.14 : 0.12);

  const out: RawStemNote[] = [];
  for (let c = 0; c < pitched.length; c++) {
    const cur = pitched[c];
    const next = pitched[c + 1];
    const { sustainSec, transitions } = measurePitchLockedSustainWithTransitions(
      signal,
      sampleRate,
      cur.rawLocalTime,
      next ? next.rawLocalTime : null,
      cur.pitchMidi,
      hpss,
      pitchWindowSamples,
      windowedBuf,
      hannBuf,
      profile,
      absAmpFloor
    );

    out.push({
      timeSec: cur.absSnappedTime,
      strength: cur.strength,
      pitchMidi: cur.pitchMidi,
      sustainSec,
      isChord: cur.isChord,
      sourceStem: stem,
    });

    for (const tr of transitions) {
      const absTr = sliceStart + tr.timeSec;
      if (absTr > gap.end) continue;
      const gridStep = Math.round((absTr - beatGridOffsetSec) / sixteenthDur);
      const snappedTr = beatGridOffsetSec + gridStep * sixteenthDur;
      const trTime = Number(Math.max(cur.absSnappedTime + 0.12, absTr * 0.72 + snappedTr * 0.28).toFixed(3));
      if (next && trTime >= next.absSnappedTime - 0.08) continue;
      out.push({
        timeSec: trTime,
        strength: tr.strength,
        pitchMidi: tr.pitchMidi,
        sustainSec: tr.sustainSec,
        isChord: false,
        isSustainChange: true,
        sustainChangeKind: tr.kind,
        sourceStem: stem,
      });
    }
  }

  return out;
}

/**
 * Dual-Instrument HPSS Audio Analyzer with Automatic Multi-Stem Fallback (100% pure DSP — ZERO AI):
 * - Primary mode 'electric': isolates electric guitar first, then automatically detects
 *   other guitars (acoustic/clean/rhythm) and bass guitar inside every window where electric guitar is absent.
 * - Direct mode 'bass': isolates bass guitar across the entire track.
 */
export async function analyzeLocalGuitarFile(
  file: File,
  sensitivity: number,
  onProgress?: (p: LocalAnalysisProgress) => void,
  instrument: InstrumentMode = 'electric'
): Promise<LocalAnalysisResult> {
  const profile = getProfile(instrument);
  const label = instrument === 'bass' ? 'bass guitar' : 'electric guitar';

  onProgress?.({ stage: 'Decoding audio stream', progress: 0.08 });
  await yieldFrame();
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();
  let rawBuffer: AudioBuffer;
  try {
    rawBuffer = await decodeCtx.decodeAudioData(arrayBuffer);
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  const durationSec = Math.max(10, rawBuffer.duration);
  const origRate = rawBuffer.sampleRate;
  const monoFull = instrument === 'electric' ? buildMonoSumSignal(rawBuffer) : rawBuffer.getChannelData(0);
  const globalMonoRms = computeRms(monoFull, 8);

  onProgress?.({
    stage:
      instrument === 'bass'
        ? 'Filtering bass guitar band (38–680 Hz)'
        : 'Filtering electric guitar band (220–4400 Hz)',
    progress: 0.16,
  });
  await yieldFrame();
  const { signal: mono, sampleRate, stereoIsolated } = buildElectricIsolatedSignal(rawBuffer, instrument);

  onProgress?.({
    stage:
      instrument === 'bass'
        ? 'Separating bass fundamentals from kick drums (HPSS)'
        : stereoIsolated
        ? 'Isolating stereo electric guitars (stripping vocals & drums)'
        : 'Isolating electric guitar crunch & harmonics (HPSS)',
    progress: 0.22,
  });
  await yieldFrame();
  const hpss = await computeHarmonicInstrumentStem(mono, sampleRate, profile, undefined, (ratio) => {
    onProgress?.({
      stage:
        instrument === 'bass'
          ? 'Separating bass fundamentals (HPSS)'
          : stereoIsolated
          ? 'Isolating stereo electric guitars (HPSS)'
          : 'Isolating electric guitar harmonics (HPSS)',
      progress: 0.22 + ratio * 0.34,
    });
  });

  onProgress?.({ stage: `Locking onto ${label} phrasing`, progress: 0.58 });
  await yieldFrame();
  const bpm = estimateTempoFromHarmonicFlux(hpss.harmonicFlux, hpss.fps);
  const beatDur = 60 / bpm;

  let bestPhaseSec = 0;
  let bestPhaseEnergy = -1;
  const scanSec = Math.min(durationSec - 1, 55);
  for (let p = 0; p < 64; p++) {
    const phaseSec = (p / 64) * beatDur;
    let energy = 0;
    for (let t = phaseSec; t < scanSec; t += beatDur) {
      const idx = Math.floor(t * hpss.fps);
      if (idx >= 0 && idx < hpss.frameCount) {
        energy += hpss.harmonicFlux[idx] + (hpss.harmonicFlux[idx + 1] ?? 0) * 0.45;
      }
    }
    if (energy > bestPhaseEnergy) {
      bestPhaseEnergy = energy;
      bestPhaseSec = phaseSec;
    }
  }
  const beatGridOffsetSec = Number(bestPhaseSec.toFixed(3));

  const sortedE = Array.from(hpss.harmonicEnergy).sort((a, b) => a - b);
  const medianHarmonicE = sortedE[Math.floor(sortedE.length * 0.5)] || 0.005;
  const restGate = medianHarmonicE * (instrument === 'bass' ? 0.28 : 0.22);

  let adaptivePeaks = pickAdaptiveOnsets(hpss, sampleRate, profile, sensitivity, restGate);
  // In pure bass mode, keep relaxed retry if the track is unusually quiet.
  // In electric mode, let missing electric passages fall through to our real other-guitar & bass detector!
  if (instrument === 'bass') {
    const minExpectedPeaks = Math.max(8, Math.floor(durationSec / 7));
    if (adaptivePeaks.length < minExpectedPeaks) {
      const relaxedProfile: InstrumentProfile = {
        ...profile,
        tonalityFloor: Math.min(0.08, profile.tonalityFloor),
      };
      adaptivePeaks = pickAdaptiveOnsets(
        hpss,
        sampleRate,
        relaxedProfile,
        Math.min(0.9, sensitivity + 0.3),
        medianHarmonicE * 0.1
      );
    }
  }

  const sixteenthDur = beatDur / 4;
  const candidateFrames: Array<{ frameIdx: number; rawTime: number; snappedTime: number; strength: number }> =
    adaptivePeaks.map((p) => {
      const gridStep = Math.round((p.rawTime - beatGridOffsetSec) / sixteenthDur);
      const snappedTime = beatGridOffsetSec + gridStep * sixteenthDur;
      const timeSec = Number(Math.max(0, p.rawTime * 0.65 + snappedTime * 0.35).toFixed(3));
      return {
        frameIdx: p.frameIdx,
        rawTime: p.rawTime,
        snappedTime: timeSec,
        strength: p.strength,
      };
    });

  onProgress?.({
    stage:
      instrument === 'bass'
        ? 'Tracking sub-semitone bass pitch (B0–B3)'
        : 'Tracking electric pitch, bends & screams (E2–C7)',
    progress: 0.64,
  });

  const maxWinCap = instrument === 'bass' ? 4096 : 2048;
  const pitchWindowSamples = Math.min(maxWinCap, Math.floor(sampleRate * profile.pitchWindowSec));
  const hannBuf = new Float32Array(pitchWindowSamples);
  const windowedBuf = new Float32Array(pitchWindowSamples);
  for (let n = 0; n < pitchWindowSamples; n++) {
    hannBuf[n] = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (pitchWindowSamples - 1)));
  }

  const rawPitchResults: RawStemNote[] = [];
  const primaryStem: ChartSourceStem = instrument === 'bass' ? 'bass' : 'electric';

  const pitchConfGate = Math.max(0.14, (instrument === 'bass' ? 0.28 : 0.27) - sensitivity * 0.13);

  const samplePeakScreamScore = (timeSec: number): number => {
    if (primaryStem !== 'electric') return 0;
    const fStart = Math.max(0, Math.floor(timeSec * hpss.fps));
    const fEnd = Math.min(hpss.frameCount - 1, fStart + Math.ceil(0.18 * hpss.fps));
    let peak = 0;
    for (let f = fStart; f <= fEnd; f++) {
      if (hpss.screamScore[f] > peak) peak = hpss.screamScore[f];
    }
    return peak;
  };

  // First pass: detect confident pitched onsets & estimate global per-note noise floor
  const pitchedOnsets: Array<{
    frameIdx: number;
    rawTime: number;
    snappedTime: number;
    strength: number;
    pitchMidi: number;
    isChord: boolean;
    initialAmp: number;
    screamScore: number;
  }> = [];

  for (let c = 0; c < candidateFrames.length; c++) {
    const cur = candidateFrames[c];
    const pitchStart = Math.max(
      0,
      Math.min(
        mono.length - pitchWindowSamples - 1,
        Math.floor((cur.rawTime + profile.pitchSkipSec) * sampleRate)
      )
    );
    const { midi, confidence, isChord } = detectInstrumentPitchMidi(
      mono,
      pitchStart,
      pitchWindowSamples,
      sampleRate,
      windowedBuf,
      hannBuf,
      profile
    );

    const localScream = samplePeakScreamScore(cur.rawTime);

    if (confidence < pitchConfGate && hpss.tonality[cur.frameIdx] < 0.46 && localScream < 0.55) {
      continue; // Reject unpitched percussive leak!
    }

    const f0 = 440 * Math.pow(2, (midi - 69) / 12);
    const { amp } = measureNoteAmplitudeAndSnr(
      mono,
      pitchStart,
      pitchWindowSamples,
      sampleRate,
      f0,
      windowedBuf,
      hannBuf,
      profile.mode
    );

    // Suppress weak spurious re-trigger at the exact same pitch while the previous note rings!
    const prev = pitchedOnsets[pitchedOnsets.length - 1];
    if (
      prev &&
      prev.pitchMidi === midi &&
      cur.rawTime - prev.rawTime < 0.16 &&
      cur.strength < 0.36 &&
      localScream < 0.5 &&
      amp < prev.initialAmp * 1.12
    ) {
      continue;
    }

    pitchedOnsets.push({
      frameIdx: cur.frameIdx,
      rawTime: cur.rawTime,
      snappedTime: cur.snappedTime,
      strength: cur.strength,
      pitchMidi: midi,
      isChord,
      initialAmp: amp,
      screamScore: localScream,
    });
    if (c > 0 && c % 45 === 0) {
      onProgress?.({
        stage: `Tracking ${instrument === 'bass' ? 'bass' : 'electric'} pitch (${c}/${candidateFrames.length})`,
        progress: 0.64 + (c / Math.max(1, candidateFrames.length)) * 0.1,
      });
      await yieldFrame();
    }
  }

  // Only do a relaxed pitch retry in pure bass mode (in electric mode, real gaps fall back to other-guitar & bass!)
  if (instrument === 'bass' && pitchedOnsets.length < 6 && candidateFrames.length >= 6) {
    for (let c = 0; c < candidateFrames.length; c++) {
      const cur = candidateFrames[c];
      const pitchStart = Math.max(
        0,
        Math.min(
          mono.length - pitchWindowSamples - 1,
          Math.floor((cur.rawTime + profile.pitchSkipSec) * sampleRate)
        )
      );
      const { midi, isChord } = detectInstrumentPitchMidi(
        mono,
        pitchStart,
        pitchWindowSamples,
        sampleRate,
        windowedBuf,
        hannBuf,
        profile
      );
      const f0 = 440 * Math.pow(2, (midi - 69) / 12);
      const { amp } = measureNoteAmplitudeAndSnr(
        mono,
        pitchStart,
        pitchWindowSamples,
        sampleRate,
        f0,
        windowedBuf,
        hannBuf,
        profile.mode
      );
      pitchedOnsets.push({
        frameIdx: cur.frameIdx,
        rawTime: cur.rawTime,
        snappedTime: cur.snappedTime,
        strength: cur.strength,
        pitchMidi: midi,
        isChord,
        initialAmp: amp,
        screamScore: 0,
      });
      if (c > 0 && c % 60 === 0) await yieldFrame();
    }
  }

  const sortedAmps = pitchedOnsets.map((p) => p.initialAmp).sort((a, b) => a - b);
  const medianNoteAmp = sortedAmps[Math.floor(sortedAmps.length * 0.5)] || 0.01;
  const absAmpFloor = medianNoteAmp * (instrument === 'bass' ? 0.14 : 0.12);

  // Second pass: true pitch-locked sustain measurement + subtle mid-sustain slide/bend/swell detection!
  for (let c = 0; c < pitchedOnsets.length; c++) {
    const cur = pitchedOnsets[c];
    const next = pitchedOnsets[c + 1];
    const { sustainSec, transitions } = measurePitchLockedSustainWithTransitions(
      mono,
      sampleRate,
      cur.rawTime,
      next ? next.rawTime : null,
      cur.pitchMidi,
      hpss,
      pitchWindowSamples,
      windowedBuf,
      hannBuf,
      profile,
      absAmpFloor
    );

    const isRootScream = primaryStem === 'electric' && cur.screamScore >= 0.42;
    rawPitchResults.push({
      timeSec: cur.snappedTime,
      strength: cur.strength,
      pitchMidi: cur.pitchMidi,
      sustainSec,
      isChord: cur.isChord && !isRootScream,
      isScream: isRootScream || undefined,
      screamScore: cur.screamScore > 0.05 ? Number(cur.screamScore.toFixed(3)) : undefined,
      sourceStem: primaryStem,
    });

    for (const tr of transitions) {
      const gridStep = Math.round((tr.timeSec - beatGridOffsetSec) / sixteenthDur);
      const snappedTr = beatGridOffsetSec + gridStep * sixteenthDur;
      const trTime = Number(Math.max(cur.snappedTime + 0.12, tr.timeSec * 0.72 + snappedTr * 0.28).toFixed(3));
      if (next && trTime >= next.snappedTime - 0.08) continue;
      const trScream =
        primaryStem === 'electric'
          ? Math.max(
              samplePeakScreamScore(tr.timeSec),
              tr.kind === 'bend' || tr.kind === 'slide' ? cur.screamScore * 0.88 : 0
            )
          : 0;
      const isTrScream = primaryStem === 'electric' && trScream >= 0.42;
      rawPitchResults.push({
        timeSec: trTime,
        strength: tr.strength,
        pitchMidi: tr.pitchMidi,
        sustainSec: tr.sustainSec,
        isChord: false,
        isSustainChange: true,
        sustainChangeKind: tr.kind,
        isScream: isTrScream || undefined,
        screamScore: trScream > 0.05 ? Number(trScream.toFixed(3)) : undefined,
        sourceStem: primaryStem,
      });
    }

    if (c > 0 && c % 50 === 0) {
      onProgress?.({
        stage: `Measuring sustains & bends (${c}/${pitchedOnsets.length})`,
        progress: 0.74 + (c / Math.max(1, pitchedOnsets.length)) * 0.06,
      });
      await yieldFrame();
    }
  }

  // Fallback Pass: wherever electric guitar is absent (>= 1.5s gap), detect whatever other guitar
  // (acoustic / clean / centered rhythm) is playing, and then bass guitar in any remaining gaps!
  const guitarSpectrumPreview = buildSpectrumPreview(hpss.harmonicEnergy, 32);

  if (instrument === 'electric') {
    const electricCoverage: TimeSpan[] = rawPitchResults.map((n) => ({
      start: Math.max(0, n.timeSec - 0.22),
      end: Math.min(durationSec, n.timeSec + Math.max(n.sustainSec, 0.55) + 0.45),
    }));
    const electricGaps = computeUncoveredGaps(electricCoverage, 0, durationSec, 1.5);

    if (electricGaps.length > 0) {
      const handoffMargin = 0.16;
      const fallbackNotes: RawStemNote[] = [];

      for (let g = 0; g < electricGaps.length; g++) {
        const gap = electricGaps[g];
        const ratio = (g + 1) / electricGaps.length;
        onProgress?.({
          stage: `Detecting other guitars & bass in gaps (${g + 1}/${electricGaps.length})`,
          progress: 0.8 + ratio * 0.12,
        });
        await yieldFrame();

        // 1. Detect any other guitar (acoustic / clean / rhythm / centered guitar)
        const otherGuitarNotes = await analyzeGapWindowForStem(
          monoFull,
          origRate,
          durationSec,
          gap,
          'other-guitar',
          sensitivity,
          beatGridOffsetSec,
          sixteenthDur,
          globalMonoRms
        );

        // Build coverage from other-guitar notes inside this gap
        const otherCoverage: TimeSpan[] = otherGuitarNotes.map((n) => ({
          start: Math.max(gap.start, n.timeSec - 0.22),
          end: Math.min(gap.end, n.timeSec + Math.max(n.sustainSec, 0.55) + 0.45),
        }));

        // 2. Any sub-gap still uncovered (>= 0.85s) gets scanned for bass guitar!
        const bassGaps = computeUncoveredGaps(otherCoverage, gap.start, gap.end, 0.85);
        const bassNotes: RawStemNote[] = [];
        for (const bGap of bassGaps) {
          const foundBass = await analyzeGapWindowForStem(
            monoFull,
            origRate,
            durationSec,
            bGap,
            'bass',
            sensitivity,
            beatGridOffsetSec,
            sixteenthDur,
            globalMonoRms
          );
          bassNotes.push(...foundBass);
        }

        // Only keep fallback notes that maintain a clean playable handoff gap from neighboring notes
        const keptOther = otherGuitarNotes.filter((n) =>
          rawPitchResults.every((e) => Math.abs(e.timeSec - n.timeSec) >= handoffMargin)
        );
        const keptBass = bassNotes.filter(
          (n) =>
            rawPitchResults.every((e) => Math.abs(e.timeSec - n.timeSec) >= handoffMargin) &&
            keptOther.every((o) => Math.abs(o.timeSec - n.timeSec) >= handoffMargin)
        );

        fallbackNotes.push(...keptOther, ...keptBass);
      }

      if (fallbackNotes.length > 0) {
        rawPitchResults.push(...fallbackNotes);
        // Reflect newly recovered fallback energy gently in the studio preview spectrum
        const bins = guitarSpectrumPreview.length;
        for (const fn of fallbackNotes) {
          const bin = Math.min(bins - 1, Math.max(0, Math.floor((fn.timeSec / durationSec) * bins)));
          const boost = fn.sourceStem === 'bass' ? 0.34 : 0.46;
          if (guitarSpectrumPreview[bin] < boost) {
            guitarSpectrumPreview[bin] = Number(Math.max(guitarSpectrumPreview[bin], Math.min(0.85, boost * 0.6 + fn.strength * 0.35)).toFixed(3));
          }
        }
      }
    }
  }

  rawPitchResults.sort((a, b) => a.timeSec - b.timeSec);

  // Stabilize octave jumps & compute MIDI brightness normalization PER STEM
  // so bass notes (MIDI 28–48) never distort electric/guitar octaves or flatten onto lane 0!
  const stems: ChartSourceStem[] = ['electric', 'other-guitar', 'bass'];
  const stemRange = new Map<ChartSourceStem, { low: number; span: number }>();

  for (const st of stems) {
    const indices: number[] = [];
    for (let i = 0; i < rawPitchResults.length; i++) {
      if (rawPitchResults[i].sourceStem === st) indices.push(i);
    }
    if (indices.length === 0) continue;

    const stabilized = stabilizeOctaveJumps(
      indices.map((i) => rawPitchResults[i].pitchMidi),
      indices.map((i) => Boolean(rawPitchResults[i].isScream))
    );
    for (let k = 0; k < indices.length; k++) {
      rawPitchResults[indices[k]].pitchMidi = stabilized[k];
    }

    const sorted = stabilized.slice().sort((a, b) => a - b);
    const defaultLow = st === 'bass' ? 28 : 45;
    const defaultHigh = st === 'bass' ? 48 : 69;
    const low = sorted[Math.floor(sorted.length * 0.08)] ?? defaultLow;
    const high = sorted[Math.floor(sorted.length * 0.92)] ?? defaultHigh;
    stemRange.set(st, { low, span: Math.max(4, high - low) });
  }

  const rawOnsets = rawPitchResults.map((r) => {
    const range = stemRange.get(r.sourceStem) ?? { low: 45, span: 24 };
    return {
      timeSec: r.timeSec,
      strength: r.strength,
      brightness: Number(Math.max(0, Math.min(0.99, (r.pitchMidi - range.low) / range.span)).toFixed(3)),
      pitchMidi: r.pitchMidi,
      sustainSec: r.sustainSec,
      isChord: r.isChord || undefined,
      isSustainChange: r.isSustainChange || undefined,
      sustainChangeKind: r.sustainChangeKind,
      isScream: r.isScream || undefined,
      screamScore: r.screamScore,
      sourceStem: r.sourceStem,
    };
  });

  onProgress?.({ stage: `Building ${label} chart`, progress: 0.94 });

  const sectionDur = Math.max(10, durationSec / 10);
  const sections: GuitarSection[] = [];
  for (let s = 0; s < Math.ceil(durationSec / sectionDur); s++) {
    const startSec = Number((s * sectionDur).toFixed(2));
    const endSec = Number(Math.min(durationSec, (s + 1) * sectionDur).toFixed(2));
    if (endSec - startSec < 2) continue;

    const secOnsets = rawOnsets.filter((o) => o.timeSec >= startSec && o.timeSec < endSec);
    const onsetsPerSec = secOnsets.length / Math.max(1, endSec - startSec);
    const avgBright = secOnsets.reduce((acc, o) => acc + o.brightness, 0) / Math.max(1, secOnsets.length);
    const sustainRatio = secOnsets.filter((o) => o.sustainSec > 0).length / Math.max(1, secOnsets.length);
    const chordRatio = secOnsets.filter((o) => o.isChord).length / Math.max(1, secOnsets.length);
    const guitarActive = secOnsets.length >= 2 && onsetsPerSec >= 0.22;

    const elecCount = secOnsets.filter((o) => o.sourceStem === 'electric').length;
    const otherCount = secOnsets.filter((o) => o.sourceStem === 'other-guitar').length;
    const bassCount = secOnsets.filter((o) => o.sourceStem === 'bass').length;

    let secStem: ChartSourceStem | 'rest' = 'rest';
    if (guitarActive) {
      if (elecCount >= otherCount && elecCount >= bassCount && elecCount > 0) secStem = 'electric';
      else if (otherCount >= bassCount && otherCount > 0) secStem = 'other-guitar';
      else secStem = 'bass';
    }

    let technique: GuitarTechnique = 'riff';
    if (!guitarActive) technique = 'rest';
    else if (secStem === 'bass') {
      technique = sustainRatio > 0.45 ? 'strum' : 'riff';
    } else if (secStem === 'other-guitar') {
      technique = chordRatio > 0.28 ? 'power-chords' : sustainRatio > 0.42 ? 'strum' : avgBright > 0.65 ? 'arpeggio' : 'riff';
    } else if (chordRatio > 0.34) technique = 'power-chords';
    else if (onsetsPerSec > 2.9 || avgBright > 0.68) technique = 'solo';
    else if (sustainRatio > 0.45) technique = 'strum';
    else if (onsetsPerSec > 1.85) technique = 'power-chords';
    else if (avgBright < 0.34) technique = 'palm-mute';
    else technique = 'riff';

    const name = !guitarActive
      ? instrument === 'bass'
        ? 'Bass Rest'
        : 'Rest'
      : secStem === 'bass'
      ? s === 0
        ? 'Intro Bassline'
        : sustainRatio > 0.45
        ? 'Sustained Bass Groove'
        : `Bass Groove ${s + 1}`
      : secStem === 'other-guitar'
      ? s === 0
        ? 'Intro Acoustic / Clean'
        : technique === 'strum'
        ? 'Clean / Acoustic Chords'
        : `Other Guitar ${s + 1}`
      : s === 0
      ? 'Intro Riff'
      : technique === 'solo'
      ? 'Lead Solo'
      : technique === 'power-chords'
      ? 'Power Chords'
      : technique === 'strum'
      ? 'Sustained Chords'
      : `Guitar Riff ${s + 1}`;

    sections.push({
      id: `local-sec-${s}`,
      name,
      startSec,
      endSec,
      guitarActive,
      technique,
      intensity: guitarActive ? Math.min(1, Number((onsetsPerSec / 3.6).toFixed(2))) : 0,
      notesPerBeat: guitarActive
        ? Number(Math.min(3.5, Math.max(0.5, (onsetsPerSec * 60) / bpm)).toFixed(2))
        : 0,
      motif: [0, 1, 2, 3, 2, 1],
      primaryStem: secStem,
    });
  }

  const audioUrl = URL.createObjectURL(file);
  const title = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || `Local ${label}`;
  const sustainCount = rawOnsets.filter((o) => (o.sustainSec ?? 0) > 0).length;
  const sustainChangeCount = rawOnsets.filter((o) => o.isSustainChange).length;
  const screamCount = rawOnsets.filter((o) => o.isScream).length;
  const chordCount = rawOnsets.filter((o) => o.isChord).length;
  const electricTotal = rawOnsets.filter((o) => o.sourceStem === 'electric').length;
  const otherTotal = rawOnsets.filter((o) => o.sourceStem === 'other-guitar').length;
  const bassTotal = rawOnsets.filter((o) => o.sourceStem === 'bass').length;

  const fallbackParts: string[] = [];
  if (otherTotal > 0) fallbackParts.push(`${otherTotal} other guitar`);
  if (bassTotal > 0) fallbackParts.push(`${bassTotal} bass`);

  const blueprint: SongBlueprint = {
    id: `local-${instrument}-${Date.now()}`,
    source: 'local',
    title,
    artist: instrument === 'bass' ? 'Local Bass Stem' : 'Local Electric Stem',
    localCover: COVER_SOLO,
    bpm,
    beatGridOffsetSec,
    timeSignature: '4/4',
    musicalKey:
      instrument === 'bass'
        ? 'B0–B3 Bass Bank'
        : fallbackParts.length > 0
        ? 'Electric + Fallback'
        : 'E2–C7 Electric Bank',
    guitarTuning: instrument === 'bass' ? 'Bass HPSS 2048' : 'Electric + Auto Fallback',
    guitarStyle:
      instrument === 'bass'
        ? 'Bass Guitar (Kick-Rejected)'
        : fallbackParts.length > 0
        ? 'Electric Primary · Bass & Guitar Fallback'
        : 'Electric Guitar (Drum-Rejected)',
    instrument,
    firstGuitarBeatSec: rawOnsets[0]?.timeSec ?? beatGridOffsetSec,
    durationSec: Number(durationSec.toFixed(1)),
    analysisSummary:
      instrument === 'bass'
        ? `Isolated ${rawOnsets.length} bass notes (${sustainCount} true sustains, ${sustainChangeCount} sustain shifts) using kick-cancelled HPSS & B0–B3 pitch tracking at ${bpm} BPM.`
        : `Charted ${rawOnsets.length} notes (${electricTotal} electric${fallbackParts.length > 0 ? `, ${fallbackParts.join(', ')} fallback` : ''} · ${chordCount} power chords, ${sustainCount} sustains, ${sustainChangeCount} bends/swells${screamCount > 0 ? `, ${screamCount} screams` : ''}) using ${stereoIsolated ? 'stereo Mid-Side isolation + ' : ''}auto gap detection at ${bpm} BPM.`,
    sections,
    localAudioUrl: audioUrl,
    rawOnsets,
    analyzedAt: Date.now(),
  };

  onProgress?.({ stage: `${instrument === 'bass' ? 'Bass' : 'Multi-stem guitar'} chart ready`, progress: 1 });
  return { blueprint, guitarSpectrumPreview };
}

/**
 * Dual-Instrument HPSS Preview Analyzer (used on real Deezer/iTunes 30-second song previews).
 * 100% pure DSP — ZERO AI.
 */
export async function extractPreviewPhrase(
  arrayBuffer: ArrayBuffer,
  knownBpm: number,
  instrument: InstrumentMode = 'electric'
): Promise<PreviewPhraseResult | null> {
  const profile = getProfile(instrument);
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  const decodeCtx = new AudioCtx();
  let rawBuffer: AudioBuffer;
  try {
    rawBuffer = await decodeCtx.decodeAudioData(arrayBuffer);
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  if (rawBuffer.duration < 5) return null;
  const { signal: mono, sampleRate } = buildElectricIsolatedSignal(rawBuffer, instrument);

  const hpss = await computeHarmonicInstrumentStem(mono, sampleRate, profile, 32);

  let detectedBpm = knownBpm;
  if (!Number.isFinite(detectedBpm) || detectedBpm < 60 || detectedBpm > 210) {
    detectedBpm = estimateTempoFromHarmonicFlux(hpss.harmonicFlux, hpss.fps);
  } else {
    detectedBpm = Math.round(detectedBpm);
  }

  const beatDur = 60 / detectedBpm;
  let bestPhaseSec = 0;
  let bestPhaseEnergy = -1;
  for (let p = 0; p < 64; p++) {
    const phaseSec = (p / 64) * beatDur;
    let energy = 0;
    for (let t = phaseSec; t < rawBuffer.duration - 0.5; t += beatDur) {
      const idx = Math.floor(t * hpss.fps);
      if (idx >= 0 && idx < hpss.frameCount) {
        energy += hpss.harmonicFlux[idx] + (hpss.harmonicFlux[idx + 1] ?? 0) * 0.45;
      }
    }
    if (energy > bestPhaseEnergy) {
      bestPhaseEnergy = energy;
      bestPhaseSec = phaseSec;
    }
  }

  const sortedE = Array.from(hpss.harmonicEnergy).sort((a, b) => a - b);
  const medianHarmonicE = sortedE[Math.floor(sortedE.length * 0.5)] || 0.01;
  const restGate = medianHarmonicE * (instrument === 'bass' ? 0.27 : 0.24);

  const maxWinCap = instrument === 'bass' ? 4096 : 2048;
  const pitchWindowSamples = Math.min(maxWinCap, Math.floor(sampleRate * profile.pitchWindowSec));
  const hannBuf = new Float32Array(pitchWindowSamples);
  const windowedBuf = new Float32Array(pitchWindowSamples);
  for (let n = 0; n < pitchWindowSamples; n++) {
    hannBuf[n] = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (pitchWindowSamples - 1)));
  }

  const candidateFrames = pickAdaptiveOnsets(hpss, sampleRate, profile, 0.45, restGate);
  if (candidateFrames.length < 4) return null;

  // First pass: detect confirmed pitched preview onsets & drop spurious same-pitch re-triggers
  const confirmed: Array<{ rawTime: number; midi: number; isChord: boolean; initialAmp: number }> = [];
  for (let c = 0; c < candidateFrames.length; c++) {
    const cur = candidateFrames[c];
    const pitchStart = Math.max(
      0,
      Math.min(
        mono.length - pitchWindowSamples - 1,
        Math.floor((cur.rawTime + profile.pitchSkipSec) * sampleRate)
      )
    );
    const { midi, confidence, isChord } = detectInstrumentPitchMidi(
      mono,
      pitchStart,
      pitchWindowSamples,
      sampleRate,
      windowedBuf,
      hannBuf,
      profile
    );

    if (confidence < 0.21 && hpss.tonality[cur.frameIdx] < 0.44) {
      continue;
    }

    const f0 = 440 * Math.pow(2, (midi - 69) / 12);
    const { amp } = measureNoteAmplitudeAndSnr(
      mono,
      pitchStart,
      pitchWindowSamples,
      sampleRate,
      f0,
      windowedBuf,
      hannBuf,
      profile.mode
    );

    const prev = confirmed[confirmed.length - 1];
    if (prev && prev.midi === midi && cur.rawTime - prev.rawTime < 0.26 && amp < prev.initialAmp * 1.15) {
      continue;
    }

    confirmed.push({ rawTime: cur.rawTime, midi, isChord, initialAmp: amp });
  }

  const sortedPrevAmps = confirmed.map((p) => p.initialAmp).sort((a, b) => a - b);
  const medianPrevAmp = sortedPrevAmps[Math.floor(sortedPrevAmps.length * 0.5)] || 0.01;
  const prevAbsFloor = medianPrevAmp * (instrument === 'bass' ? 0.14 : 0.13);

  const pitched: Array<{ rawTime: number; midi: number; sustainSec: number; isChord: boolean }> = [];
  for (let c = 0; c < confirmed.length; c++) {
    const cur = confirmed[c];
    const next = confirmed[c + 1];
    const sustainSec = measurePitchLockedSustainSec(
      mono,
      sampleRate,
      cur.rawTime,
      next ? next.rawTime : null,
      cur.midi,
      hpss,
      pitchWindowSamples,
      windowedBuf,
      hannBuf,
      profile,
      prevAbsFloor
    );
    pitched.push({ rawTime: cur.rawTime, midi: cur.midi, sustainSec, isChord: cur.isChord });
  }

  if (pitched.length < 3) return null;

  // Stabilize octave errors across the detected preview melody
  const stabilizedPrevMidis = stabilizeOctaveJumps(pitched.map((p) => p.midi));
  for (let i = 0; i < pitched.length; i++) {
    pitched[i].midi = stabilizedPrevMidis[i];
  }

  const phraseBeats = 8;
  const phraseDurSec = phraseBeats * beatDur;

  const compileWindow = (windowNotes: typeof pitched, winStart: number): PreviewPhraseResult['phraseNotes'] => {
    const laneMap = mapPhraseMidisToLanes(
      windowNotes.map((n) => n.midi),
      5
    );
    const out: PreviewPhraseResult['phraseNotes'] = [];
    const usedOffsets = new Set<string>();
    let prevLane = -1;
    let prevBeat = -1;
    for (const note of windowNotes) {
      const relBeats = Math.round(((note.rawTime - winStart) / beatDur) * 4) / 4;
      if (relBeats < 0 || relBeats >= phraseBeats) continue;
      const key = relBeats.toFixed(2);
      if (usedOffsets.has(key)) continue;
      usedOffsets.add(key);

      const lane = laneMap.get(note.midi) ?? 2;
      const sustainBeats = note.sustainSec > 0 ? Number((note.sustainSec / beatDur).toFixed(2)) : 0;
      out.push({
        beatOffset: relBeats,
        lane,
        sustainBeats,
        isChord: instrument === 'electric' && note.isChord ? true : undefined,
        isHopo:
          sustainBeats === 0 && prevLane !== -1 && prevLane !== lane && relBeats - prevBeat <= 0.55
            ? true
            : undefined,
      });
      prevLane = lane;
      prevBeat = relBeats;
    }
    return out;
  };

  interface WindowCand {
    start: number;
    notes: typeof pitched;
    riffScore: number;
    sustainScore: number;
    leadScore: number;
  }
  const candidates: WindowCand[] = [];

  for (let start = bestPhaseSec; start + phraseDurSec <= rawBuffer.duration - 0.2; start += beatDur * 2) {
    const inside = pitched.filter((p) => p.rawTime >= start && p.rawTime < start + phraseDurSec);
    if (inside.length < 3 || inside.length > 16) continue;
    const uniquePitches = new Set(inside.map((n) => n.midi)).size;
    const sustainCount = inside.filter((n) => n.sustainSec > 0).length;
    const totalSustainSec = inside.reduce((sum, n) => sum + n.sustainSec, 0);
    const avgMidi = inside.reduce((sum, n) => sum + n.midi, 0) / inside.length;
    const crowdPenalty = Math.max(0, inside.length - 12) * 0.9;
    const contourBonus = uniquePitches >= 3 && uniquePitches <= 7 ? 3.5 : 0;

    candidates.push({
      start,
      notes: inside,
      riffScore: uniquePitches * 2.5 + sustainCount * 1.4 + contourBonus - crowdPenalty,
      sustainScore: totalSustainSec * 3.2 + sustainCount * 2.4 + uniquePitches * 0.8 - crowdPenalty * 0.5,
      leadScore: avgMidi * 0.2 + uniquePitches * 2.2 + inside.length * 0.5 - crowdPenalty,
    });
  }

  const pickBest = (
    scorer: (c: WindowCand) => number,
    avoidStarts: number[]
  ): WindowCand | null => {
    if (candidates.length === 0) return null;
    const distinct = candidates.filter((c) => avoidStarts.every((s) => Math.abs(c.start - s) >= phraseDurSec * 0.45));
    const pool = distinct.length > 0 ? distinct : candidates;
    return pool.reduce((best, cur) => (scorer(cur) > scorer(best) ? cur : best));
  };

  const riffWin = pickBest((c) => c.riffScore, []);
  const sustainedWin = pickBest((c) => c.sustainScore, riffWin ? [riffWin.start] : []);
  const leadWin = pickBest(
    (c) => c.leadScore,
    [riffWin?.start, sustainedWin?.start].filter((v): v is number => v !== undefined)
  );

  const fallbackNotes = pitched.slice(0, Math.min(12, pitched.length));
  const riffNotes = riffWin ? compileWindow(riffWin.notes, riffWin.start) : compileWindow(fallbackNotes, fallbackNotes[0].rawTime);
  const sustainedNotes = sustainedWin ? compileWindow(sustainedWin.notes, sustainedWin.start) : riffNotes;
  const leadNotes = leadWin ? compileWindow(leadWin.notes, leadWin.start) : riffNotes;

  if (riffNotes.length < 3) return null;

  const totalSustains = pitched.filter((p) => p.sustainSec > 0).length;

  return {
    detectedBpm,
    beatGridOffsetSec: Number(bestPhaseSec.toFixed(3)),
    phraseBeats,
    previewDurationSec: Number(rawBuffer.duration.toFixed(1)),
    totalNotesAnalyzed: pitched.length,
    phraseNotes: riffNotes,
    sectionPhrases: {
      riff: riffNotes,
      sustained: sustainedNotes,
      lead: leadNotes,
    },
    spectrum: buildSpectrumPreview(hpss.harmonicEnergy, 32),
    sustainCount: totalSustains,
  };
}
