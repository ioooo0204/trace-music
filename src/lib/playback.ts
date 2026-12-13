import type { Alt, SourceId, Track } from "./types";
import { isSourceBlocked, SOURCE_META } from "./providers";

export type Candidate = Pick<Alt, "source" | "sid" | "qualities">;
const until = new Map<string, number>();
const failures = new Map<SourceId, { count: number; at: number }>();
const key = (c: Candidate) => c.source + ":" + c.sid;

// 仅本次运行有效。个别坏链降低该录音优先级，连续失败才影响整个平台。
export function recordAvailability(c: Candidate, success: boolean, now = Date.now()) {
  if (success) {
    until.delete(key(c));
    failures.delete(c.source);
    return;
  }
  until.set(key(c), now + 5 * 60_000);
  if (until.size > 200) until.delete(until.keys().next().value!);
  const previous = failures.get(c.source);
  const count = previous && now - previous.at < 60_000 ? previous.count + 1 : 1;
  failures.set(c.source, { count, at: now });
}

export function candidatesOf(track: Track, preferred?: SourceId, now = Date.now()): Candidate[] {
  const seen = new Set<string>();
  const list: Candidate[] = [];
  for (const c of [track, ...(track.alts ?? [])]) {
    if (!c.full || !c.sid || seen.has(key(c)) || !SOURCE_META[c.source] ||
        SOURCE_META[c.source].catalog || isSourceBlocked(c.source)) continue;
    seen.add(key(c));
    list.push({ source: c.source, sid: c.sid, qualities: c.qualities });
  }
  const penalty = (c: Candidate) => {
    const f = failures.get(c.source);
    return (preferred === c.source ? -10 : 0) + ((until.get(key(c)) ?? 0) > now ? 4 : 0) +
      (f && f.count >= 2 && now - f.at < 60_000 ? 2 : 0);
  };
  return list.sort((a, b) => penalty(a) - penalty(b));
}

export function truncatedAudio(expected: number | undefined, actual: number) {
  if (!Number.isFinite(actual) || actual <= 0) return false;
  if (expected && expected >= 75 && actual + 12 < expected * 0.85) return true;
  return actual < 59 && (!expected || expected >= 75);
}
