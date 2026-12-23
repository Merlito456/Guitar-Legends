import type { ChartNote, CompiledChart, Difficulty, GuitarSection, LaneCount, SongBlueprint } from '../types/game';

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) + 1;
}

interface LevelParams {
  subdivision: number;
  densityScale: number;
  chordChance: number;
  sustainChance: number;
  hopoChance: number;
  minGapSec: number;
}

const LEVEL_PARAMS: Record<Difficulty, LevelParams> = {
  easy: {
    subdivision: 1,
    densityScale: 0.5,
    chordChance: 0.0,
    sustainChance: 0.36,
    hopoChance: 0.0,
    minGapSec: 0.42,
  },
  medium: {
    subdivision: 2,
    densityScale: 0.72,
    chordChance: 0.12,
    sustainChance: 0.25,
    hopoChance: 0.1,
    minGapSec: 0.28,
  },
  hard: {
    subdivision: 2,
    densityScale: 0.92,
    chordChance: 0.22,
    sustainChance: 0.18,
    hopoChance: 0.24,
    minGapSec: 0.19,
  },
  expert: {
    subdivision: 4,
    densityScale: 1.15,
    chordChance: 0.26,
    sustainChance: 0.14,
    hopoChance: 0.36,
    minGapSec: 0.135,
  },
};

function mapLane(raw: number, laneCount: LaneCount): number {
  const clamped = Math.max(0, Math.min(4, raw));
  if (laneCount === 5) return clamped;
  return Math.min(3, Math.round((clamped / 4) * 3));
}

/**
 * Compiles local audio files STRICTLY using real Goertzel-detected guitar pitches
 * and real measured post-attack sustain durations — zero random lane scrambling!
 */
function compileFromLocalOnsets(
  song: SongBlueprint,
  difficulty: Difficulty,
  laneCount: LaneCount
): CompiledChart {
  const params = LEVEL_PARAMS[difficulty];
  const onsets = song.rawOnsets ?? [];
  const notes: ChartNote[] = [];
  let noteId = 1;
  let chordGroupId = 1;
  let lastTime = -10;
  let prevLane = 0;

  const strengthThreshold =
    difficulty === 'easy' ? 0.58 : difficulty === 'medium' ? 0.44 : difficulty === 'hard' ? 0.3 : 0.18;

  // Pre-build section- and stem-relative rank-based pitch maps so tight verse riffs never collapse onto lane 0
  // AND bass fallback notes (MIDI 28–48) map across the full fretboard instead of crowding lane 0!
  const sectionPitchMaps = new Map<string, Map<number, number>>();
  const sectionCounts = Math.max(1, song.sections.length);
  const defaultStem = song.instrument === 'bass' ? 'bass' : 'electric';

  for (let sIdx = 0; sIdx < sectionCounts; sIdx++) {
    const sec = song.sections[sIdx];
    const stemMidis = new Map<string, number[]>();

    for (const o of onsets) {
      const eligible = o.isSustainChange
        ? difficulty !== 'easy' &&
          !(difficulty === 'medium' && (o.sustainChangeKind === 'swell' || o.strength < 0.42)) &&
          !(difficulty === 'hard' && o.sustainChangeKind === 'swell' && o.strength < 0.34)
        : o.strength >= strengthThreshold;
      if (
        !eligible ||
        typeof o.pitchMidi !== 'number' ||
        (sec && !(o.timeSec >= sec.startSec && o.timeSec < sec.endSec))
      ) {
        continue;
      }
      const stemKey = o.sourceStem ?? defaultStem;
      let list = stemMidis.get(stemKey);
      if (!list) {
        list = [];
        stemMidis.set(stemKey, list);
      }
      list.push(o.pitchMidi);
    }

    for (const [stemKey, secMidis] of stemMidis.entries()) {
      const unique = Array.from(new Set(secMidis)).sort((a, b) => a - b);
      const laneMap = new Map<number, number>();
      if (unique.length === 1) {
        laneMap.set(unique[0], Math.floor(laneCount / 2));
      } else if (unique.length === 2) {
        laneMap.set(unique[0], laneCount === 5 ? 1 : 0);
        laneMap.set(unique[1], laneCount === 5 ? 3 : 2);
      } else {
        for (let k = 0; k < unique.length; k++) {
          laneMap.set(unique[k], Math.round((k / (unique.length - 1)) * (laneCount - 1)));
        }
      }
      sectionPitchMaps.set(`${sIdx}:${stemKey}`, laneMap);
    }
  }

  for (let i = 0; i < onsets.length; i++) {
    const o = onsets[i];
    const isSustainChange = Boolean(o.isSustainChange);

    // Difficulty-aware handling of subtle mid-sustain bends/slides/swells:
    // - Easy skips sustain transitions and extends the previous hold seamlessly
    // - Medium keeps clear pitch bends/slides and skips subtle swells
    // - Hard & Expert chart bends, slides, and subtle swells as legato HOPO chains
    const skipForDifficulty = isSustainChange
      ? difficulty === 'easy' ||
        (difficulty === 'medium' && (o.sustainChangeKind === 'swell' || o.strength < 0.42)) ||
        (difficulty === 'hard' && o.sustainChangeKind === 'swell' && o.strength < 0.34)
      : o.strength < strengthThreshold;

    const effectiveMinGap = isSustainChange
      ? Math.max(0.12, params.minGapSec * 0.88)
      : params.minGapSec;

    if (skipForDifficulty || o.timeSec - lastTime < effectiveMinGap) {
      // If a subtle sustain transition is skipped, bridge the parent sustain cleanly across it
      if (isSustainChange && notes.length > 0) {
        const prevNote = notes[notes.length - 1];
        if (prevNote.durationSec > 0 && o.timeSec >= prevNote.timeSec) {
          const extendedEnd = o.timeSec + Math.max(0.08, Number(o.sustainSec ?? 0));
          const extendedDur = extendedEnd - prevNote.timeSec;
          if (extendedDur > prevNote.durationSec && extendedDur <= 3.6) {
            prevNote.durationSec = Number(extendedDur.toFixed(3));
          }
        }
      }
      continue;
    }

    const secIdx = song.sections.findIndex((s) => o.timeSec >= s.startSec && o.timeSec < s.endSec);
    const sec = secIdx >= 0 ? song.sections[secIdx] : null;
    if (sec && !sec.guitarActive) continue;

    // Faithful section- & stem-relative pitch-to-lane mapping: same pitch = SAME lane, higher pitch = higher lane!
    const safeSecIdx = Math.max(0, secIdx);
    const stemKey = o.sourceStem ?? defaultStem;
    const secMap = sectionPitchMaps.get(`${safeSecIdx}:${stemKey}`);
    const lane =
      typeof o.pitchMidi === 'number' && secMap?.has(o.pitchMidi)
        ? secMap.get(o.pitchMidi)!
        : Math.min(laneCount - 1, Math.max(0, Math.floor(o.brightness * laneCount)));

    // Use TRUE measured pitch-locked sustain duration (clipped later against the next EMITTED note!)
    const isBassNote = song.instrument === 'bass' || o.sourceStem === 'bass';
    const measuredSustain = Number(o.sustainSec ?? 0);
    const minSustain = isBassNote ? 0.24 : 0.22;
    const durationSec = measuredSustain >= minSustain ? Number(measuredSustain.toFixed(3)) : 0;

    const isLegatoHopo =
      isSustainChange ||
      (o.timeSec - lastTime < 0.19 && lane !== prevLane && durationSec === 0 && params.hopoChance > 0.1);

    const currentGroup = chordGroupId++;
    notes.push({
      id: noteId++,
      timeSec: o.timeSec,
      lane,
      durationSec,
      isHopo: isLegatoHopo,
      chordGroupId: currentGroup,
      sectionIndex: safeSecIdx,
      state: 'pending',
      sustainProgress: 0,
    });

    // Honor real Goertzel root+fifth power-chord detection on Electric & Other Guitar; keep Bass & legato bends single-note!
    const shouldChord =
      !isBassNote &&
      !isSustainChange &&
      params.chordChance > 0.1 &&
      durationSec === 0 &&
      o.timeSec - lastTime >= Math.max(params.minGapSec * 1.45, 0.24) &&
      (o.isChord === true || (o.isChord === undefined && o.strength > 0.85));

    if (shouldChord) {
      const pairLane =
        lane <= laneCount - 3 ? lane + 2 : lane >= 2 ? lane - 2 : lane === 0 ? 1 : lane - 1;
      notes.push({
        id: noteId++,
        timeSec: o.timeSec,
        lane: Math.max(0, Math.min(laneCount - 1, pairLane)),
        durationSec: 0,
        isHopo: false,
        chordGroupId: currentGroup,
        sectionIndex: safeSecIdx,
        state: 'pending',
        sustainProgress: 0,
      });
    }

    lastTime = o.timeSec;
    prevLane = lane;
  }

  // Post-pass: clip any sustain ONLY against the next actually emitted note (never against skipped ripples!)
  const minSustainPost = song.instrument === 'bass' ? 0.24 : 0.22;
  for (let i = 0; i < notes.length; i++) {
    const cur = notes[i];
    if (cur.durationSec <= 0) continue;
    let nextTime = song.durationSec;
    for (let j = i + 1; j < notes.length; j++) {
      if (notes[j].timeSec > cur.timeSec + 0.02) {
        nextTime = notes[j].timeSec;
        break;
      }
    }
    const maxDur = Math.max(0, nextTime - cur.timeSec - 0.04);
    if (cur.durationSec > maxDur) {
      cur.durationSec = maxDur >= minSustainPost ? Number(maxDur.toFixed(3)) : 0;
    }
  }

  return buildStats(song, difficulty, laneCount, notes);
}

function buildStats(
  song: SongBlueprint,
  difficulty: Difficulty,
  laneCount: LaneCount,
  notes: ChartNote[]
): CompiledChart {
  const totalSec = Math.max(1, song.durationSec);
  const activeSec = song.sections.reduce(
    (sum, s) => (s.guitarActive ? sum + Math.max(0, s.endSec - s.startSec) : sum),
    0
  );

  let peakNps = 0;
  let left = 0;
  for (let right = 0; right < notes.length; right++) {
    while (notes[right].timeSec - notes[left].timeSec > 2.0) {
      left++;
    }
    const nps = (right - left + 1) / 2.0;
    if (nps > peakNps) peakNps = nps;
  }

  return {
    songId: song.id,
    difficulty,
    laneCount,
    bpm: song.bpm,
    beatGridOffsetSec: Number.isFinite(song.beatGridOffsetSec)
      ? song.beatGridOffsetSec!
      : song.firstGuitarBeatSec,
    durationSec: song.durationSec,
    notes,
    sections: song.sections,
    guitarActiveRatio: Math.min(1, activeSec / totalSec),
    peakNotesPerSec: Number(peakNps.toFixed(1)),
  };
}

export function compileGuitarChart(
  song: SongBlueprint,
  difficulty: Difficulty,
  laneCount: LaneCount
): CompiledChart {
  if (song.source === 'local' && song.rawOnsets && song.rawOnsets.length > 0) {
    return compileFromLocalOnsets(song, difficulty, laneCount);
  }

  const params = LEVEL_PARAMS[difficulty];
  const rand = seededRand(hashString(`${song.id}:${difficulty}:${laneCount}`));
  const beatDur = 60 / Math.max(55, Math.min(230, song.bpm));
  const gridOrigin = Number.isFinite(song.beatGridOffsetSec)
    ? song.beatGridOffsetSec!
    : song.firstGuitarBeatSec;

  const notes: ChartNote[] = [];
  let noteId = 1;
  let chordGroupId = 1;
  let lastNoteTime = -10;
  let lastLane = -1;

  song.sections.forEach((sec: GuitarSection, sectionIndex: number) => {
    if (!sec.guitarActive || sec.technique === 'rest') {
      return;
    }

    const endSec = Math.min(song.durationSec - 0.5, sec.endSec);

    // 1. PRIORITY PATH: Deterministic real melodic phraseNotes transcription (accurate pitch & sustains!)
    if (Array.isArray(sec.phraseNotes) && sec.phraseNotes.length > 0) {
      const phraseLenBeats = Math.max(2, sec.phraseBeats || 8);
      const phraseDurSec = phraseLenBeats * beatDur;
      const startBeatAligned = Math.ceil((Math.max(song.firstGuitarBeatSec, sec.startSec) - gridOrigin) / beatDur);
      let phraseStart = gridOrigin + startBeatAligned * beatDur;

      while (phraseStart < endSec - 0.25) {
        for (const pn of sec.phraseNotes) {
          const noteTime = Number((phraseStart + pn.beatOffset * beatDur).toFixed(3));
          if (noteTime < sec.startSec - 0.05 || noteTime >= endSec) continue;

          // Filter density cleanly by difficulty without distorting real melody or sustains!
          const isQuarterAligned = Math.abs(pn.beatOffset - Math.round(pn.beatOffset)) < 0.08;
          const isEighthAligned = Math.abs(pn.beatOffset * 2 - Math.round(pn.beatOffset * 2)) < 0.08;
          if (difficulty === 'easy' && !isQuarterAligned && pn.sustainBeats < 0.5) continue;
          if (difficulty === 'medium' && !isEighthAligned) continue;
          if (noteTime - lastNoteTime < params.minGapSec) continue;

          const lane = mapLane(pn.lane, laneCount);
          const sustainSec =
            pn.sustainBeats >= 0.42
              ? Number(Math.min(endSec - noteTime, pn.sustainBeats * beatDur).toFixed(3))
              : 0;
          const makeChord =
            song.instrument !== 'bass' && Boolean(pn.isChord) && params.chordChance > 0 && sustainSec < 0.25;
          const groupId = chordGroupId++;

          notes.push({
            id: noteId++,
            timeSec: noteTime,
            lane,
            durationSec: sustainSec,
            isHopo: Boolean(pn.isHopo) && !makeChord && sustainSec === 0 && params.hopoChance > 0.08,
            chordGroupId: groupId,
            sectionIndex,
            state: 'pending',
            sustainProgress: 0,
          });

          if (makeChord) {
            const secondLane =
              lane <= laneCount - 3 ? lane + 2 : lane >= 2 ? lane - 2 : lane === 0 ? 1 : lane - 1;
            notes.push({
              id: noteId++,
              timeSec: noteTime,
              lane: secondLane,
              durationSec: 0,
              isHopo: false,
              chordGroupId: groupId,
              sectionIndex,
              state: 'pending',
              sustainProgress: 0,
            });
          }

          lastNoteTime = noteTime;
          lastLane = lane;
        }
        phraseStart += phraseDurSec;
      }
      // Clip any sustain whose tail overlaps the next melody note inside this section
      for (let i = 0; i < notes.length; i++) {
        const cur = notes[i];
        if (cur.sectionIndex !== sectionIndex || cur.durationSec <= 0) continue;
        let nextTime = endSec;
        for (let j = i + 1; j < notes.length; j++) {
          if (notes[j].timeSec > cur.timeSec + 0.02) {
            nextTime = notes[j].timeSec;
            break;
          }
        }
        const maxDur = Math.max(0, nextTime - cur.timeSec - 0.04);
        if (cur.durationSec > maxDur) {
          cur.durationSec = maxDur >= 0.24 ? Number(maxDur.toFixed(3)) : 0;
        }
      }
      return;
    }

    // 2. STRUCTURED FALLBACK: Rhythm-pattern + motif contour aligned cleanly to beat grid
    const motif = sec.motif.length > 0 ? sec.motif : [0, 2, 1, 3];
    const hasPattern = Array.isArray(sec.rhythmPattern) && sec.rhythmPattern.length >= 4;
    const sectionSubdiv =
      sec.subdivision === 'triplet'
        ? difficulty === 'easy'
          ? 1
          : 3
        : sec.subdivision === 'sixteenth'
        ? difficulty === 'expert'
          ? 4
          : difficulty === 'hard'
          ? 2
          : 1
        : params.subdivision;

    const stepDur = beatDur / sectionSubdiv;
    const rawStart = Math.max(song.firstGuitarBeatSec, sec.startSec);
    const stepsFromOrigin = Math.ceil((rawStart - gridOrigin) / stepDur);
    const alignedStart = gridOrigin + stepsFromOrigin * stepDur;
    if (endSec <= alignedStart) return;

    const totalSteps = Math.floor((endSec - alignedStart) / stepDur);
    let motifIdx = 0;
    const maxNotesPerBeat =
      difficulty === 'expert' ? 3.2 : difficulty === 'hard' ? 2.4 : difficulty === 'medium' ? 1.6 : 1.0;
    const targetNotesPerBeat = Math.min(
      maxNotesPerBeat,
      sec.notesPerBeat * params.densityScale * (0.65 + sec.intensity * 0.45)
    );
    const baseProbPerStep = Math.min(0.88, targetNotesPerBeat / sectionSubdiv);

    // Collect step triggers first so sustain length fills REAL gap until next riff note!
    const scheduledSteps: Array<{ timeSec: number; lane: number; isAccent: boolean; gapSteps: number }> = [];
    for (let step = 0; step < totalSteps; step++) {
      const timeSec = Number((alignedStart + step * stepDur).toFixed(3));
      const globalStep = stepsFromOrigin + step;
      const stepInBeat = ((globalStep % sectionSubdiv) + sectionSubdiv) % sectionSubdiv;
      const beatIndex = Math.floor(globalStep / sectionSubdiv);
      const isDownbeat = beatIndex % 4 === 0 && stepInBeat === 0;
      const isOnBeat = stepInBeat === 0;

      let shouldSpawn = false;
      let isAccent = isDownbeat;

      if (hasPattern && sec.rhythmPattern) {
        const pat = sec.rhythmPattern;
        const patSlot = Math.floor(
          ((globalStep % (sectionSubdiv * 4)) / (sectionSubdiv * 4)) * pat.length
        );
        const maskVal = pat[Math.abs(patSlot) % pat.length] ?? 0;
        if (difficulty === 'easy') shouldSpawn = maskVal === 2 || (maskVal === 1 && isOnBeat);
        else if (difficulty === 'medium') shouldSpawn = maskVal === 2 || (maskVal === 1 && (isOnBeat || rand() < 0.55));
        else shouldSpawn = maskVal >= 1;
        isAccent = maskVal === 2 || isDownbeat;
      } else {
        let p = baseProbPerStep;
        if (isDownbeat) p = Math.min(0.88, p + 0.18);
        else if (isOnBeat) p = Math.min(0.75, p + 0.04);
        else if (sec.technique === 'strum') p *= 0.35;
        else if (sec.technique === 'solo' || sec.technique === 'arpeggio') p = Math.min(0.95, p * 1.24);
        else if (sec.technique === 'riff') p = stepInBeat === 1 ? p * 1.2 : p * 0.85;
        else if (sec.technique === 'palm-mute') p = stepInBeat === 1 && beatIndex % 2 === 0 ? p * 1.22 : p * 0.72;
        shouldSpawn = rand() <= p;
      }

      if (!shouldSpawn) continue;
      if (scheduledSteps.length > 0 && timeSec - scheduledSteps[scheduledSteps.length - 1].timeSec < params.minGapSec) {
        continue;
      }

      // Lock motif strictly to musical bar position so skipped steps never drift the melody out of phase!
      const barSlot = ((globalStep % (sectionSubdiv * 4)) + sectionSubdiv * 4) % (sectionSubdiv * 4);
      const motifSlot = hasPattern
        ? Math.floor((barSlot / (sectionSubdiv * 4)) * motif.length)
        : Math.floor((barSlot / sectionSubdiv) % motif.length);
      const rawLane = motif[motifSlot % motif.length];
      void motifIdx;
      motifIdx++;
      const lane = mapLane(rawLane, laneCount);

      if (scheduledSteps.length > 0) {
        scheduledSteps[scheduledSteps.length - 1].gapSteps =
          Math.round((timeSec - scheduledSteps[scheduledSteps.length - 1].timeSec) / stepDur);
      }
      scheduledSteps.push({ timeSec, lane, isAccent, gapSteps: sectionSubdiv * 2 });
    }

    for (let i = 0; i < scheduledSteps.length; i++) {
      const s = scheduledSteps[i];
      const gapSec = s.gapSteps * stepDur;
      // Only sustain when there's genuinely a musical ringout gap in the phrase!
      const isNaturalHold =
        sec.technique !== 'palm-mute' &&
        gapSec >= beatDur * 0.9 &&
        (sec.technique === 'strum' || (s.isAccent && gapSec >= beatDur * 1.1) || gapSec >= beatDur * 1.45);

      const durationSec = isNaturalHold
        ? Number(Math.min(endSec - s.timeSec, Math.min(2.4, gapSec * 0.82)).toFixed(3))
        : 0;

      const makeChord =
        song.instrument !== 'bass' &&
        params.chordChance > 0 &&
        s.isAccent &&
        (sec.technique === 'power-chords' || (sec.technique === 'strum' && durationSec === 0)) &&
        rand() < params.chordChance * 1.65;

      const isHopo =
        !makeChord &&
        durationSec === 0 &&
        !s.isAccent &&
        s.lane !== lastLane &&
        s.timeSec - lastNoteTime <= beatDur * 0.58 &&
        rand() < params.hopoChance;

      const groupId = chordGroupId++;
      notes.push({
        id: noteId++,
        timeSec: s.timeSec,
        lane: s.lane,
        durationSec,
        isHopo,
        chordGroupId: groupId,
        sectionIndex,
        state: 'pending',
        sustainProgress: 0,
      });

      if (makeChord) {
        const secondLane =
          s.lane <= laneCount - 3 ? s.lane + 2 : s.lane >= 2 ? s.lane - 2 : s.lane === 0 ? 1 : s.lane - 1;
        notes.push({
          id: noteId++,
          timeSec: s.timeSec,
          lane: secondLane,
          durationSec: 0,
          isHopo: false,
          chordGroupId: groupId,
          sectionIndex,
          state: 'pending',
          sustainProgress: 0,
        });
      }

      lastNoteTime = durationSec > 0 ? s.timeSec + durationSec * 0.72 : s.timeSec;
      lastLane = s.lane;
    }
  });

  notes.sort((a, b) => a.timeSec - b.timeSec || a.lane - b.lane);
  return buildStats(song, difficulty, laneCount, notes);
}
