import { useState, type CSSProperties } from 'react';

export interface BackdropLayer {
  id: string;
  src: string;
  active: boolean;
  dimmed?: boolean;
}

interface AnimatedCharacterBackdropProps {
  /** Single full-bleed character artwork path */
  imageSrc?: string;
  /** Optional cross-fading layers (used on Albums view) */
  layers?: BackdropLayer[];
  /** Accent color for spotlights and subtle aura */
  accentColor?: string;
  /** Layout mode: full viewport behind menus vs upper stage wall during gameplay */
  variant?: 'page' | 'stage';
  /** Animated silhouette character rig overlay */
  rig?: 'guitarist' | 'band' | 'none';
  /** Animation energy level (gameplay reacts dynamically to song state) */
  intensity?: 'calm' | 'groove' | 'solo' | 'low';
  /** Song BPM driving head-bob, strumming, and crowd wave speed */
  bpm?: number;
  /** Golden drifting encore confetti (Scores view) */
  showConfetti?: boolean;
  /** Subtle live equalizer strip along lower studio backdrop (Master List preview) */
  showEq?: boolean;
  eqActive?: boolean;
  /** Extra scrim strength for dense list pages */
  scrim?: 'hero' | 'list' | 'stage';
}

const EMBERS = [
  { left: '12%', bottom: '8%', dx: '18px', dur: '9.5s', delay: '0s', size: 3 },
  { left: '28%', bottom: '12%', dx: '-14px', dur: '11s', delay: '-3.2s', size: 2.5 },
  { left: '46%', bottom: '6%', dx: '12px', dur: '8.5s', delay: '-1.5s', size: 3 },
  { left: '63%', bottom: '10%', dx: '-20px', dur: '10.2s', delay: '-5.4s', size: 3.5 },
  { left: '74%', bottom: '16%', dx: '16px', dur: '8.8s', delay: '-2.1s', size: 2.5 },
  { left: '84%', bottom: '9%', dx: '-12px', dur: '11.4s', delay: '-6.3s', size: 3 },
  { left: '91%', bottom: '14%', dx: '-16px', dur: '9.2s', delay: '-4.1s', size: 2.5 },
  { left: '54%', bottom: '18%', dx: '22px', dur: '10.8s', delay: '-7.2s', size: 2 },
];

const CONFETTI = [
  { left: '8%', dx: '28px', dur: '13s', delay: '-1s', w: 5, h: 9 },
  { left: '19%', dx: '-24px', dur: '11.5s', delay: '-5s', w: 4, h: 8 },
  { left: '34%', dx: '34px', dur: '14s', delay: '-3s', w: 5, h: 8 },
  { left: '48%', dx: '-18px', dur: '12s', delay: '-7.5s', w: 4, h: 9 },
  { left: '61%', dx: '26px', dur: '10.5s', delay: '-2s', w: 6, h: 8 },
  { left: '73%', dx: '-30px', dur: '13.5s', delay: '-6s', w: 5, h: 9 },
  { left: '82%', dx: '22px', dur: '11.8s', delay: '-4s', w: 4, h: 7 },
  { left: '91%', dx: '-26px', dur: '12.6s', delay: '-8.2s', w: 5, h: 9 },
];

const EQ_BARS = [
  { dur: '0.68s', delay: '0s', h: 28 },
  { dur: '0.52s', delay: '-0.2s', h: 46 },
  { dur: '0.78s', delay: '-0.4s', h: 36 },
  { dur: '0.48s', delay: '-0.1s', h: 60 },
  { dur: '0.72s', delay: '-0.3s', h: 42 },
  { dur: '0.56s', delay: '-0.5s', h: 54 },
  { dur: '0.84s', delay: '-0.15s', h: 32 },
  { dur: '0.62s', delay: '-0.35s', h: 50 },
  { dur: '0.50s', delay: '-0.25s', h: 44 },
  { dur: '0.76s', delay: '-0.45s', h: 30 },
  { dur: '0.60s', delay: '-0.05s', h: 48 },
  { dur: '0.70s', delay: '-0.32s', h: 34 },
];

function GuitaristRig({
  accentColor,
  beatDurSec,
  strumDurSec,
  energized,
  lowEnergy,
  compact,
}: {
  accentColor: string;
  beatDurSec: number;
  strumDurSec: number;
  energized: boolean;
  lowEnergy: boolean;
  compact?: boolean;
}) {
  const vars = {
    '--beat-dur': `${beatDurSec.toFixed(3)}s`,
    '--strum-dur': `${strumDurSec.toFixed(3)}s`,
  } as CSSProperties;

  return (
    <div
      style={vars}
      className={`pointer-events-none select-none ${
        compact ? 'w-[120px] sm:w-[155px] h-[140px] sm:h-[180px]' : 'w-[180px] sm:w-[240px] h-[240px] sm:h-[310px]'
      } ${lowEnergy ? 'opacity-40' : energized ? 'opacity-90' : 'opacity-65'} transition-opacity duration-300`}
    >
      <div className={energized ? 'w-full h-full animate-rig-jump' : 'w-full h-full animate-rig-sway'}>
        <svg viewBox="0 0 220 260" className="w-full h-full overflow-visible">
          {/* Subtle backlight halo behind performer */}
          <ellipse
            cx="112"
            cy="140"
            rx="68"
            ry="88"
            fill={accentColor}
            fillOpacity={energized ? 0.22 : 0.1}
          />
          {/* Legs */}
          <path
            d="M94 166 L74 248 L89 250 L108 176 L124 176 L142 250 L158 248 L136 166 Z"
            fill="#0A0C12"
            stroke={accentColor}
            strokeOpacity="0.35"
            strokeWidth="1.5"
          />
          {/* Torso / leather jacket */}
          <path
            d="M84 96 L140 96 L136 172 L92 172 Z"
            fill="#0C0E15"
            stroke={accentColor}
            strokeOpacity="0.45"
            strokeWidth="1.5"
          />
          {/* Guitar strap */}
          <path d="M95 96 L129 162" stroke={accentColor} strokeOpacity="0.6" strokeWidth="4" />

          {/* Animated head + hair */}
          <g className="animate-rig-head">
            <circle
              cx="112"
              cy="68"
              r="20"
              fill="#0C0E15"
              stroke={accentColor}
              strokeOpacity="0.55"
              strokeWidth="1.5"
            />
            <path
              d="M92 66 C88 46 106 36 124 44 C138 50 138 66 130 74 C124 58 106 52 92 66 Z"
              fill="#0A0C12"
            />
            {/* Flying hair silhouette wisps */}
            <path
              d="M92 58 L76 54 M96 48 L82 40 M128 50 L146 44 M134 60 L150 62"
              stroke={accentColor}
              strokeOpacity={energized ? 0.5 : 0.25}
              strokeWidth="2"
              strokeLinecap="round"
            />
          </g>

          {/* Fretting arm & guitar body + neck */}
          <g transform="rotate(-14 114 142)">
            {/* Guitar neck */}
            <rect x="118" y="128" width="84" height="7" rx="3" fill="#181C26" stroke={accentColor} strokeOpacity="0.6" strokeWidth="1" />
            {/* Headstock */}
            <path d="M200 124 L216 122 L214 138 L200 136 Z" fill="#0B0D13" stroke={accentColor} strokeOpacity="0.7" strokeWidth="1" />
            {/* Fret markers */}
            <circle cx="142" cy="131.5" r="1.4" fill={accentColor} fillOpacity={energized ? 0.95 : 0.5} />
            <circle cx="160" cy="131.5" r="1.4" fill={accentColor} fillOpacity={energized ? 0.95 : 0.5} />
            <circle cx="178" cy="131.5" r="1.4" fill={accentColor} fillOpacity={energized ? 0.95 : 0.5} />
            {/* Body */}
            <path
              d="M72 132 C72 114 96 106 108 118 C114 124 126 120 128 132 C130 146 116 154 106 149 C96 162 72 154 72 132 Z"
              fill="#11151F"
              stroke={accentColor}
              strokeOpacity="0.8"
              strokeWidth="1.8"
            />
            <circle cx="104" cy="133" r="4" fill={accentColor} fillOpacity={energized ? 0.65 : 0.3} />
          </g>

          {/* Animated strumming arm */}
          <g className="animate-rig-strum">
            <path
              d="M90 104 L74 136 L104 148"
              fill="none"
              stroke="#0C0E15"
              strokeWidth="13"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M90 104 L74 136 L104 148"
              fill="none"
              stroke={accentColor}
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      </div>
    </div>
  );
}

function StageBandRigs({
  accentColor,
  beatDurSec,
  strumDurSec,
  energized,
  lowEnergy,
}: {
  accentColor: string;
  beatDurSec: number;
  strumDurSec: number;
  energized: boolean;
  lowEnergy: boolean;
}) {
  const vars = {
    '--beat-dur': `${beatDurSec.toFixed(3)}s`,
    '--strum-dur': `${strumDurSec.toFixed(3)}s`,
  } as CSSProperties;

  return (
    <div
      style={vars}
      className={`pointer-events-none select-none w-full h-full flex items-end justify-between px-[6%] sm:px-[10%] pb-2 ${
        lowEnergy ? 'opacity-35' : energized ? 'opacity-90' : 'opacity-65'
      } transition-opacity duration-300`}
    >
      {/* Left: Lead Guitarist */}
      <GuitaristRig
        accentColor={accentColor}
        beatDurSec={beatDurSec}
        strumDurSec={strumDurSec}
        energized={energized}
        lowEnergy={lowEnergy}
        compact
      />

      {/* Center-back: Drummer */}
      <div className="hidden sm:flex flex-col items-center pb-3 opacity-80">
        <svg viewBox="0 0 180 120" className="w-[150px] h-[100px] overflow-visible">
          <g className="animate-rig-head">
            <circle cx="90" cy="24" r="13" fill="#0B0D13" stroke={accentColor} strokeOpacity="0.4" strokeWidth="1.2" />
          </g>
          <path d="M68 42 L112 42 L108 78 L72 78 Z" fill="#0B0D13" />
          {/* Animated drum sticks */}
          <g className="animate-rig-drum-l">
            <line x1="72" y1="54" x2="42" y2="26" stroke={accentColor} strokeOpacity="0.7" strokeWidth="2.5" strokeLinecap="round" />
          </g>
          <g className="animate-rig-drum-r">
            <line x1="108" y1="54" x2="138" y2="26" stroke={accentColor} strokeOpacity="0.7" strokeWidth="2.5" strokeLinecap="round" />
          </g>
          {/* Cymbals & Kick */}
          <ellipse cx="44" cy="48" rx="22" ry="4" fill="#171B26" stroke={accentColor} strokeOpacity="0.4" />
          <ellipse cx="136" cy="48" rx="22" ry="4" fill="#171B26" stroke={accentColor} strokeOpacity="0.4" />
          <circle cx="90" cy="92" r="24" fill="#0D1018" stroke={accentColor} strokeOpacity="0.55" strokeWidth="2" />
          <circle cx="90" cy="92" r="9" fill={accentColor} fillOpacity={energized ? 0.22 : 0.08} />
        </svg>
      </div>

      {/* Right: Bassist (mirrored guitarist silhouette) */}
      <div className="scale-x-[-1] opacity-80">
        <GuitaristRig
          accentColor={energized ? '#FDE68A' : accentColor}
          beatDurSec={beatDurSec * 1.15}
          strumDurSec={strumDurSec * 1.25}
          energized={energized}
          lowEnergy={lowEnergy}
          compact
        />
      </div>
    </div>
  );
}

export function AnimatedCharacterBackdrop({
  imageSrc,
  layers,
  accentColor = '#F59E0B',
  variant = 'page',
  rig = 'none',
  intensity = 'calm',
  bpm = 112,
  showConfetti = false,
  showEq = false,
  eqActive = false,
  scrim = 'list',
}: AnimatedCharacterBackdropProps) {
  const [failedSrcs, setFailedSrcs] = useState<Set<string>>(() => new Set());

  const markFailed = (src: string) => {
    setFailedSrcs((prev) => {
      if (prev.has(src)) return prev;
      const next = new Set(prev);
      next.add(src);
      return next;
    });
  };

  const safeBpm = Math.max(65, Math.min(200, bpm || 112));
  const beatDurSec = 60 / safeBpm;
  const strumDurSec = intensity === 'solo' ? beatDurSec * 0.5 : beatDurSec;
  const energized = intensity === 'solo';
  const lowEnergy = intensity === 'low';
  const isStage = variant === 'stage';

  const renderedLayers: BackdropLayer[] =
    layers && layers.length > 0
      ? layers
      : imageSrc
      ? [{ id: 'primary', src: imageSrc, active: true }]
      : [];

  return (
    <div
      className={`${
        isStage ? 'absolute inset-0' : 'fixed inset-0'
      } z-0 overflow-hidden pointer-events-none select-none bg-[#07080C]`}
      aria-hidden="true"
    >
      {/* Fallback ambient gradient mesh (visible if image fails or loads slowly) */}
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(ellipse at 72% 35%, ${accentColor}26 0%, #0E1017 52%, #07080C 100%)`,
        }}
      />

      {/* Character backdrop artwork with compositor-only breathing/solo camera drift */}
      <div
        className={`absolute inset-0 ${
          energized ? 'animate-char-solo' : 'animate-char-breathe'
        }`}
      >
        {renderedLayers.map((layer) => {
          if (failedSrcs.has(layer.src)) return null;
          return (
            <img
              key={layer.id}
              src={layer.src}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => markFailed(layer.src)}
              className={`absolute inset-0 w-full h-full object-cover ${
                isStage ? 'object-center' : 'object-[70%_center] sm:object-center'
              } transition-opacity duration-500 ${
                layer.active
                  ? layer.dimmed
                    ? 'opacity-40 grayscale'
                    : isStage
                    ? energized
                      ? 'opacity-90'
                      : lowEnergy
                      ? 'opacity-40 grayscale'
                      : 'opacity-72'
                    : scrim === 'hero'
                    ? 'opacity-90'
                    : 'opacity-65'
                  : 'opacity-0'
              }`}
            />
          );
        })}
      </div>

      {/* Sweeping volumetric arena spotlight cones */}
      <div className="absolute inset-0 overflow-hidden">
        <div
          className="animate-beam-left absolute -top-[18%] left-[12%] w-[32%] h-[145%]"
          style={{
            background: `linear-gradient(180deg, ${accentColor}${energized ? '55' : '2E'} 0%, ${accentColor}0D 52%, transparent 82%)`,
            clipPath: 'polygon(44% 0%, 56% 0%, 100% 100%, 0% 100%)',
          }}
        />
        <div
          className="animate-beam-right absolute -top-[18%] right-[8%] w-[34%] h-[145%]"
          style={{
            background: `linear-gradient(180deg, rgba(244,245,247,${energized ? '0.26' : '0.13'}) 0%, ${accentColor}14 55%, transparent 84%)`,
            clipPath: 'polygon(42% 0%, 58% 0%, 100% 100%, 0% 100%)',
          }}
        />
      </div>

      {/* Subtle band/stage color aura */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background: `radial-gradient(circle at ${isStage ? '50% 40%' : '22% 24%'}, ${accentColor}, transparent 58%)`,
          opacity: energized ? 0.28 : 0.14,
        }}
      />

      {/* Contrast scrims tuned per page type for crisp AA legibility */}
      {isStage ? (
        <>
          <div className="absolute inset-0 bg-gradient-to-b from-[#0B0C10]/35 via-[#0B0C10]/48 to-[#0B0C10]" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B0C10]/55 via-transparent to-[#0B0C10]/55" />
        </>
      ) : scrim === 'hero' ? (
        <>
          <div className="absolute inset-0 bg-gradient-to-r from-[#07080C]/92 via-[#07080C]/62 to-[#07080C]/20" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#07080C] via-[#07080C]/45 to-[#07080C]/32" />
        </>
      ) : (
        <>
          <div className="absolute inset-0 bg-gradient-to-r from-[#07080C]/94 via-[#07080C]/80 to-[#07080C]/58" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#07080C] via-[#07080C]/68 to-[#07080C]/48" />
        </>
      )}

      {/* Animated stage character silhouette rig */}
      {rig === 'band' && isStage ? (
        <StageBandRigs
          accentColor={accentColor}
          beatDurSec={beatDurSec}
          strumDurSec={strumDurSec}
          energized={energized}
          lowEnergy={lowEnergy}
        />
      ) : rig === 'guitarist' ? (
        <div className="hidden md:block absolute right-6 lg:right-12 bottom-6 opacity-80">
          <GuitaristRig
            accentColor={accentColor}
            beatDurSec={beatDurSec}
            strumDurSec={strumDurSec}
            energized={energized}
            lowEnergy={lowEnergy}
          />
        </div>
      ) : null}

      {/* Waving crowd silhouettes along bottom edge during gameplay */}
      {isStage ? (
        <div
          className="absolute inset-x-0 bottom-0 h-8 sm:h-11 flex items-end justify-around px-1 overflow-hidden opacity-75"
          style={{ '--beat-dur': `${(beatDurSec * 1.6).toFixed(3)}s` } as CSSProperties}
        >
          {Array.from({ length: 18 }).map((_, i) => (
            <div
              key={i}
              className="animate-crowd-wave w-4 sm:w-6 rounded-t-full bg-[#07080C]"
              style={{
                height: `${52 + ((i * 19) % 38)}%`,
                animationDelay: `${-(i * 0.14).toFixed(2)}s`,
              }}
            />
          ))}
        </div>
      ) : null}

      {/* Subtle studio equalizer strip (Master Song List preview feedback) */}
      {showEq ? (
        <div
          className={`hidden sm:flex items-end gap-1.5 absolute right-10 bottom-20 h-16 transition-opacity duration-300 ${
            eqActive ? 'opacity-65' : 'opacity-18'
          }`}
        >
          {EQ_BARS.map((bar, i) => (
            <div
              key={i}
              className={`w-1.5 rounded-t-sm ${eqActive ? 'animate-eq-bar' : ''}`}
              style={
                {
                  height: `${bar.h}px`,
                  backgroundColor: accentColor,
                  transform: eqActive ? undefined : 'scaleY(0.28)',
                  '--eq-dur': bar.dur,
                  animationDelay: bar.delay,
                } as CSSProperties
              }
            />
          ))}
        </div>
      ) : null}

      {/* Rising concert dust motes / stage embers */}
      <div className="absolute inset-0 overflow-hidden">
        {EMBERS.map((mote, idx) => (
          <span
            key={idx}
            className="animate-stage-ember absolute rounded-full"
            style={
              {
                left: mote.left,
                bottom: mote.bottom,
                width: `${mote.size}px`,
                height: `${mote.size}px`,
                backgroundColor: idx % 2 === 0 ? accentColor : '#FDE68A',
                '--ember-dx': mote.dx,
                '--ember-dur': energized ? '5.8s' : mote.dur,
                '--ember-delay': mote.delay,
              } as CSSProperties
            }
          />
        ))}
      </div>

      {/* Golden drifting encore confetti (Scores view) */}
      {showConfetti ? (
        <div className="absolute inset-0 overflow-hidden">
          {CONFETTI.map((c, idx) => (
            <span
              key={idx}
              className="animate-confetti-fall absolute top-0 rounded-[1px]"
              style={
                {
                  left: c.left,
                  width: `${c.w}px`,
                  height: `${c.h}px`,
                  backgroundColor: idx % 3 === 0 ? '#FBBF24' : idx % 3 === 1 ? '#F59E0B' : '#FEF3C7',
                  '--confetti-dx': c.dx,
                  '--confetti-dur': c.dur,
                  '--confetti-delay': c.delay,
                } as CSSProperties
              }
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
