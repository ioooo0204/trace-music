import { sameRecording, recordingTitle, versionHits } from "./rank";
import type { Track } from "./types";

// 只用于寻找参照片段，绝不把试听交给播放器。
export function matchingSamples(track: Track, rows: Track[]): string[] {
  if (!track.duration || versionHits(track).length) return [];
  const base = { ...track, rough: false };
  const urls = new Set<string>();
  for (const row of rows) {
    if (!row.sample || !row.duration || versionHits(row).length) continue;
    const title = recordingTitle(row.title).replace(/^([一-鿿]{2,})\s*[a-z ]+$/i, "$1");
    if (sameRecording(base, row) || sameRecording(base, { ...row, title })) urls.add(row.sample);
    if (urls.size === 3) break;
  }
  return [...urls];
}
