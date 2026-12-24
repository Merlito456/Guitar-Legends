import type { AlbumSongEntry, SongBlueprint } from '../types/game';
import { analyzeLocalGuitarFile } from '../engine/localAudioAnalyzer';
import { driveSongKey } from './albums';

export interface PrepareEntryProgress {
  stage: string;
  progress: number;
}

/**
 * Returns an entry's existing analyzed blueprint, or downloads & analyzes
 * its Google Drive audio file to build a playable SongBlueprint.
 */
export async function prepareEntryBlueprint(
  entry: AlbumSongEntry,
  onProgress?: (p: PrepareEntryProgress) => void
): Promise<SongBlueprint | null> {
  if (entry.blueprint) {
    return entry.blueprint;
  }

  if (!entry.driveTrack) {
    return null;
  }

  const track = entry.driveTrack;
  onProgress?.({ stage: `Downloading "${track.title}"`, progress: 0.05 });

  const res = await fetch(
    `/api/drive/audio?id=${encodeURIComponent(track.id)}&ext=${encodeURIComponent(track.ext)}`
  );
  if (!res.ok) {
    let message = 'Could not download audio from Google Drive.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // keep fallback message
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const mime = blob.type && blob.type.startsWith('audio/') ? blob.type : 'audio/mpeg';
  const file = new File([blob], track.name, { type: mime });

  const result = await analyzeLocalGuitarFile(
    file,
    0.68,
    (p) => {
      onProgress?.({ stage: p.stage, progress: p.progress });
    },
    'electric'
  );

  if (!result.blueprint.rawOnsets || result.blueprint.rawOnsets.length === 0) {
    throw new Error(`No clear guitar or bass notes found in "${track.title}". Try a different track.`);
  }

  return {
    ...result.blueprint,
    id: driveSongKey(track.id),
    title: track.title,
    artist: track.folderTitle || 'Google Drive',
    driveFileId: track.id,
  };
}
