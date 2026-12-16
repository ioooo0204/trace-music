import { recordingKey, versionHits, normalizeTrackDisplay } from "./rank";
import type { Track, Alt } from "./types";
import { candidatesOf } from "./playback";

// 曲目主键继续服务于原有 SQLite 外键。录音标识仅用于跨平台查找已验证的地址。
export function recordingId(t: Track) {
  if (t.rough || !t.duration || t.source === "commons" || t.source === "hearthis") return "item:" + t.key;
  return "rec:" + recordingKey(t) + ":" + Math.round(t.duration);
}

type Entry = { time: number; audio: Alt; verified: boolean };
const prefix = "trace-recordings-v1";
function entries(): Record<string, Entry> {
  try { return JSON.parse(localStorage.getItem(prefix) || "{}") ?? {}; } catch { return {}; }
}
export function rememberAudio(t: Track, audio: Alt, verified = false) {
  if (!audio.full || !audio.sid || audio.source === "joox" || !t.duration || versionHits(t).length) return;
  const id = recordingId(t);
  const map = entries();
  const old = map[id];
  const same = old?.audio?.source === audio.source && old?.audio?.sid === audio.sid;
  if(old?.verified && !verified && !same && Date.now()-old.time<30*86400000) return;
  if (same && ((!verified && old.verified) || (Date.now() - old.time < 3600000 && (!verified || old.verified)))) return;
  map[id] = { time: Date.now(), audio: { source: audio.source, sid: audio.sid, qualities: audio.qualities, full: true }, verified: verified || !!(same && old.verified && Date.now()-old.time<30*86400000) };
  const recent = Object.entries(map).sort((a,b) => b[1].time - a[1].time).slice(0,500);
  try { localStorage.setItem(prefix, JSON.stringify(Object.fromEntries(recent))); } catch { /* 仍可播放 */ }
}

export function restoreRecording(t: Track, map = entries()): Track {
  const track = normalizeTrackDisplay(t);
  const hit = map[recordingId(track)];
  if (!hit?.audio || (!hit.verified && (track.source !== hit.audio.source || track.sid !== hit.audio.sid)) || Date.now() - hit.time > 30 * 86400000) return track;
  const {audio} = hit;
  if (!candidatesOf({...track, ...audio, alts: []}).length) return track;
  const alts = candidatesOf(track).filter(c => c.source !== audio.source || c.sid !== audio.sid)
    .map(c => ({ ...c, full: true }));
  return {...track, ...audio, alts};
}
export function restoreList(tracks: Track[]) {
  const map = entries();
  return tracks.map(t => restoreRecording(t, map));
}
export function knownFingerprint(t: Track, audio: Pick<Alt, "source" | "sid">) {
  const item = entries()[recordingId(t)];
  return !!item?.verified && item.audio.sid === audio.sid && item.audio.source === audio.source &&
    Date.now() - item.time < 30 * 86400000;
}
