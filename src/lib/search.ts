import { biliSearchDirect, jooxSearchDirect, kugouSearchDirect, kuwoSearchDirect, neteaseSearchDirect } from "./direct";
import { fetchJson, isMobileShell } from "./net";
import {
  SOURCE_META,
  isSourceBlocked,
  mapBili,
  mapJoox,
  mapKugouResults,
  mapKuwo,
  mapNetease,
  parseKuwoPayload,
} from "./providers";
import { queryVariants, letters, rankResults, recordingTitle, samePerformerVersion, sameRecording, toSimpDisplay, type Ranked } from "./rank";
import type { SourceId, Track } from "./types";
import { candidatesOf, type Candidate } from "./playback";
import { searchDiscovery } from "./discovery";

const isDirectMode = () => isMobileShell();

async function jooxSearch(q: string): Promise<Track[]> {
  const items = isDirectMode()
    ? await jooxSearchDirect(q)
    : (await fetchJson<{ items: Parameters<typeof mapJoox>[0][] }>(`/api/joox/search?q=${encodeURIComponent(q)}`, { local: true })).items;
  return items.map((it, i) => mapJoox(it, i)).filter((t): t is Track => !!t);
}

async function kuwoSearch(q: string): Promise<Track[]> {
  const raw = isDirectMode()
    ? await kuwoSearchDirect(q)
    : (await fetchJson<{ raw: string }>(`/api/kuwo/search?q=${encodeURIComponent(q)}`, { local: true })).raw;
  const rows = parseKuwoPayload(raw);
  const out: Track[] = [];
  rows.forEach((r, i) => {
    const t = mapKuwo(r);
    if (t) out.push({ ...t, srcRank: i });
  });
  return out;
}

async function neteaseSearch(q: string): Promise<Track[]> {
  const items = isDirectMode()
    ? await neteaseSearchDirect(q)
    : (await fetchJson<{ items: Parameters<typeof mapNetease>[0][] }>(`/api/netease/search?q=${encodeURIComponent(q)}`, { local: true })).items;
  return items.map((it, i) => mapNetease(it, i)).filter((t): t is Track => !!t);
}

async function kugouSearch(q: string): Promise<Track[]> {
  const items = isDirectMode()
    ? await kugouSearchDirect(q)
    : (await fetchJson<{ items: Parameters<typeof mapKugouResults>[0] }>(`/api/kugou/search?q=${encodeURIComponent(q)}`, { local: true })).items;
  return mapKugouResults(items);
}

async function biliSearch(q: string): Promise<Track[]> {
  const items = isDirectMode()
    ? await biliSearchDirect(q)
    : (await fetchJson<{ items: Parameters<typeof mapBili>[0][] }>(`/api/bili/search?q=${encodeURIComponent(q)}`, { local: true })).items;
  return items.map(mapBili).filter((t): t is Track => !!t).map((t, srcRank) => ({ ...t, srcRank }));
}

/** 过滤明显不可用的结果：过短的片段、标题含「片段/铃声/试听」等 */
const SHORT_TITLE = /(片段|铃声|试听|\bpreview\b|\bsample\b|30秒|一分钟版|副歌版)/i;
const MIN_DURATION = 60;

function usable(t: Track): boolean {
  if (SHORT_TITLE.test(t.title)) return false;
  if (t.duration != null && t.duration > 0 && t.duration < MIN_DURATION) return false;
  return true;
}

export interface SearchProgress extends Ranked {
  pending: SourceId[];
  failed: SourceId[];
  counts: Partial<Record<SourceId, number>>;
}

export interface SearchOptions {
  sources: SourceId[];
  allowBiliFallback?: boolean;
  onProgress?: (state: SearchProgress) => void;
  signal?: AbortSignal;
}

export function searchSource(source: SourceId, q: string): Promise<Track[]> {
  switch (source) {
    case "joox": return jooxSearch(q);
    case "netease": return neteaseSearch(q);
    case "kugou": return kugouSearch(q);
    case "kuwo": return kuwoSearch(q);
    case "bili": return biliSearch(q);
    default: return searchDiscovery(source, q);
  }
}

// 成功分源缓存。重试只补缺失源，同一时刻的相同请求共用一次网络访问。
const cache = new Map<string, { at: number; data: Track[] }>();
const active = new Map<string, Promise<Track[]>>();

function lookup(source: SourceId, query: string) {
  const key = JSON.stringify([isDirectMode(), source, query]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return Promise.resolve(hit.data);
  const current = active.get(key);
  if (current) return current;
  const request = searchSource(source, query).then((tracks) => {
    const data = tracks.filter(usable);
    if (data.length) {
      cache.set(key, { at: Date.now(), data });
      if (cache.size > 360) cache.delete(cache.keys().next().value!);
    }
    return data;
  }).finally(() => active.delete(key));
  active.set(key, request);
  return request;
}

async function fromSource(source: SourceId, query: string) {
  if (source !== "kuwo") {
    return lookup(source, ["netease", "kugou", "qq"].includes(source) ? toSimpDisplay(query) : query);
  }
  const variants = await queryVariants(query);
  const results = await Promise.allSettled(variants.map((q) => lookup(source, q)));
  if (results.every((r) => r.status === "rejected")) throw new Error("搜索失败");
  return results.flatMap((r) => r.status === "fulfilled" ? r.value : []);
}

export async function searchMusic(q: string, opts: SearchOptions): Promise<SearchProgress> {
  const query = q.trim();
  const sources = [...new Set(opts.sources)].filter((s) =>
    !isSourceBlocked(s) && (s !== "bili" || opts.allowBiliFallback !== false));
  const pending = new Set(sources);
  const failed: SourceId[] = [];
  const results = new Map<SourceId, Track[]>();
  const counts: SearchProgress["counts"] = {};
  let snapshot: SearchProgress = { tracks: [], catalog: [], counts, pending: [], failed: [] };
  if (!query || opts.signal?.aborted) return snapshot;
  let refinement: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const publish = () => {
    timer = undefined;
    if (opts.signal?.aborted) return;
    snapshot = {
      ...rankResults(sources.flatMap((s) => results.get(s) ?? []), query),
      counts: { ...counts }, pending: [...pending], failed: [...failed],
    };
    const original = snapshot.catalog.find((t) => t.original && !t.playable);
    // 只有歌名时，按多方一致的歌手补搜一次。同歌手的不同版本由排序器分开展示。
    if (!refinement && original && !pending.has("qq") && !pending.has("itunes") && letters(query) === letters(recordingTitle(original.title))) {
      const target = recordingTitle(original.title) + " " + original.artist;
      const extra = sources.filter((s) => ["netease", "kugou", "kuwo"].includes(s));
      refinement = Promise.all(extra.map(async (source) => {
        const hits = await fromSource(source, target).catch(() => []);
        if (opts.signal?.aborted) return;
        const matches = hits.filter((t) => t.full && samePerformerVersion(original, t)).map((t) => ({ ...t, srcRank: 99 }));
        if (!matches.length) return;
        const combined = [...(results.get(source) ?? []), ...matches];
        results.set(source, combined);
        counts[source] = new Set(combined.map((t) => t.key)).size;
      })).then(() => {});
    }
    opts.onProgress?.(snapshot);
  };
  await Promise.all(sources.map(async (source) => {
    try {
      const data = await fromSource(source, query);
      const combined = [...data, ...(results.get(source) ?? [])];
      results.set(source, combined);
      counts[source] = new Set(combined.map((t) => t.key)).size;
    } catch {
      failed.push(source);
    }
    pending.delete(source);
    if (opts.signal?.aborted || !opts.onProgress || !pending.size || timer) return;
    timer = setTimeout(publish, snapshot.tracks.length ? 180 : 45);
  }));
  clearTimeout(timer);
  publish();
  if (refinement) {
    await refinement;
    publish();
  }
  return snapshot;
}

/** 榜单、歌单、连续播放共用。仅在确认同一录音后才能替换，没命中就返回目录项，由播放器提示。 */
export async function matchChartTrack(t: Track, sources: SourceId[], signal: AbortSignal): Promise<Track> {
  if (t.source !== "itunes") return t;
  const enabled = sources.filter((s) => !SOURCE_META[s].catalog && s !== "archive" && s !== "commons" && s !== "hearthis");
  const stop = new AbortController();
  let resolve!: (track: Track) => void;
  const done = new Promise<Track>((res) => { resolve = res; });
  const cancel = () => resolve(t);
  const timeout = setTimeout(cancel, 5500);
  signal.addEventListener("abort", cancel, { once: true });
  const accept = ({ tracks }: Ranked) => {
    const match = tracks.find((x) => x.full && x.duration && !x.variant && sameRecording(t, x));
    if (match && match.duration && t.duration && !match.variant) resolve({ ...match, cover: match.cover || t.cover, album: match.album || t.album });
  };
  try {
    if (signal.aborted) return t;
    void searchMusic(recordingTitle(t.title) + " " + t.artist, {
      sources: enabled, allowBiliFallback: false, signal: stop.signal, onProgress: accept,
    }).then(cancel, cancel);
    return await done;
  } finally {
    clearTimeout(timeout);
    stop.abort();
    signal.removeEventListener("abort", cancel);
  }
}

/** 旧收藏可能只有一个地址。失败后只补查同歌手、同版本且时长相近的其他录音地址。 */
export async function additionalCandidates(
  track: Track, enabled: SourceId[], tried: Candidate[], signal: AbortSignal,
): Promise<Candidate[]> {
  if (signal.aborted || !track.duration || track.variant || track.rough || track.source === "archive" || track.source === "commons" || track.source === "hearthis") return [];
  const seen = new Set(tried.map((c) => c.source + ":" + c.sid));
  const extra: Candidate[] = [];
  const title = recordingTitle(track.title);
  const sources = enabled.filter((s) => ["netease", "kugou", "kuwo"].includes(s));
  const tasks = sources.map(async (source) => {
    for (const q of [title + " " + track.artist, title]) {
      if (signal.aborted) return;
      const hits = await fromSource(source, q).catch(() => []);
      for (const t of hits) {
        if (t.full && t.duration && sameRecording(track, t)) {
          for (const c of candidatesOf(t)) {
            const key = c.source + ":" + c.sid;
            if (!seen.has(key)) {
              extra.push(c);
              seen.add(key);
            }
          }
        }
      }
      if (extra.some((c) => c.source === source)) return;
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish!: () => void;
  const deadline = new Promise<void>((resolve) => {
    finish = resolve;
    timer = setTimeout(resolve, 4500);
  });
  signal.addEventListener("abort", finish, { once: true });
  try {
    await Promise.race([Promise.allSettled(tasks), deadline]);
    return signal.aborted ? [] : extra.slice(0, 4);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", finish);
  }
}
