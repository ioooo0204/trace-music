import { biliSearchDirect, jooxSearchDirect, kugouSearchDirect, kuwoSearchDirect, neteaseSearchDirect } from "./direct";
import { fetchJson, isMobileShell } from "./net";
import {
  JAMENDO_CLIENT_ID,
  getJson,
  isSourceBlocked,
  mapAudius,
  mapBili,
  mapJamendo,
  mapJoox,
  mapKugou,
  mapKuwo,
  mapNetease,
  parseKuwoPayload,
} from "./providers";
import { queryVariants, rankTracks, toSimpDisplay } from "./rank";
import type { SourceId, Track } from "./types";
import { useLib } from "@/store/library";

/**
 * 搜索聚合。
 *
 * 顺序：JOOX（主力，繁简双搜）-> 酷我（补充）-> Audius / Jamendo（国际）
 * B站 只在前面全空时兜底，且排在最后（音质一般 + 有风控）。
 *
 * 桌面走本地服务（/api/*），手机走直连（direct.ts）。业务逻辑完全一致。
 */

/* 命名注意：不是 React Hook，不能叫 useDirect，否则 oxlint 的 rules-of-hooks 直接报 error。 */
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
    : (await fetchJson<{ items: Parameters<typeof mapKugou>[0][] }>(`/api/kugou/search?q=${encodeURIComponent(q)}`, { local: true })).items;
  return items.map((it, i) => mapKugou(it, i)).filter((t): t is Track => !!t);
}

async function biliSearch(q: string): Promise<Track[]> {
  const items = isDirectMode()
    ? await biliSearchDirect(q)
    : (await fetchJson<{ items: Parameters<typeof mapBili>[0][] }>(`/api/bili/search?q=${encodeURIComponent(q)}`, { local: true })).items;
  return items.map(mapBili).filter((t): t is Track => !!t);
}

async function audiusSearch(q: string, limit = 20): Promise<Track[]> {
  const d = await getJson<{ data?: Parameters<typeof mapAudius>[0][] }>(
    `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&limit=${limit}&app_name=TraceMusic`,
  );
  return (d.data ?? []).map(mapAudius).filter((t): t is Track => !!t);
}

async function jamendoSearch(q: string, limit = 20): Promise<Track[]> {
  const d = await getJson<{ results?: Parameters<typeof mapJamendo>[0][] }>(
    `https://api.jamendo.com/v3.0/tracks/?client_id=${JAMENDO_CLIENT_ID}&format=json&limit=${limit}&search=${encodeURIComponent(q)}&include=musicinfo&imagesize=500&audioformat=mp32`,
  );
  return (d.results ?? []).map(mapJamendo);
}

/** 过滤明显不可用的结果：过短的片段、标题含「片段/铃声/试听」等 */
const SHORT_TITLE = /(片段|铃声|试听|preview|sample|30秒|一分钟|副歌)/i;
const MIN_DURATION = 60;

function usable(t: Track): boolean {
  if (SHORT_TITLE.test(t.title)) return false;
  if (t.duration != null && t.duration > 0 && t.duration < MIN_DURATION) return false;
  return true;
}

export interface SearchOptions {
  sources: SourceId[];
  allowBiliFallback?: boolean;
}

/**
 * 搜索结果缓存。
 *
 * 实测：同一查询连搜两次，第二次仍要 888ms —— 每次都在重新打网络。
 * 用户在搜索页反复输入、来回切页，这个浪费很明显。
 * 缓存 5 分钟 + 最多 40 条查询，key 里带上源列表避免误命中。
 */
const searchCache = new Map<string, { at: number; data: Track[] }>();
const SEARCH_TTL = 5 * 60_000;
const SEARCH_MAX = 40;

function searchCacheKey(q: string, sources: SourceId[]) {
  return `${q}|${[...sources].sort().join(",")}`;
}

function readSearchCache(key: string): Track[] | null {
  const hit = searchCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > SEARCH_TTL) {
    searchCache.delete(key);
    return null;
  }
  return hit.data;
}

function writeSearchCache(key: string, data: Track[]) {
  searchCache.set(key, { at: Date.now(), data });
  if (searchCache.size > SEARCH_MAX) {
    // 超量时丢掉最早的一条
    const oldest = [...searchCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) searchCache.delete(oldest[0]);
  }
}

export async function searchAll(q: string, opts: SearchOptions): Promise<Track[]> {
  const query = q.trim();
  if (!query) return [];

  const cacheKey = searchCacheKey(query, opts.sources);
  const cached = readSearchCache(cacheKey);
  if (cached) return cached;

  const on = new Set(opts.sources);
  const variants = await queryVariants(query);

  /*
   * 分两组发请求：
   *   fast —— JOOX / 酷我 / B站，华语主力，通常 200~500ms
   *   slow —— Audius / Jamendo，国际源，实测 1~2 秒
   * 先等 fast 返回并出结果，slow 只额外等一小会儿（见下方），
   * 不再让国际源把首屏拖到 2 秒。
   */
  const fastTasks: Promise<Track[]>[] = [];
  const slowTasks: Promise<Track[]>[] = [];

  const simpQuery = toSimpDisplay(query);

  if (on.has("joox")) {
    fastTasks.push(
      Promise.allSettled(variants.map((v) => jooxSearch(v))).then((rs) =>
        rs.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
      ),
    );
  }
  if (on.has("netease")) {
    fastTasks.push(neteaseSearch(simpQuery).catch(() => []));
  }
  if (on.has("kugou")) {
    fastTasks.push(kugouSearch(simpQuery).catch(() => []));
  }
  if (on.has("kuwo")) {
    fastTasks.push(
      Promise.allSettled(variants.map((v) => kuwoSearch(v))).then((rs) =>
        rs.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
      ),
    );
  }
  if (on.has("audius")) slowTasks.push(audiusSearch(query).catch(() => []));
  if (on.has("jamendo")) slowTasks.push(jamendoSearch(query).catch(() => []));

  /*
   * B站：长尾兜底，桌面端可用；手机端关闭。
   *
   * 手机端实测 api.bilibili.com 固定返回 403，即使 UA / cookie(buvid3) /
   * wbi 签名全部正确 —— B站 对请求来源做设备指纹校验，桌面走本地服务才能过。
   *
   * 判断放在这里（每次搜索求值）而不是模块加载时：Tauri 注入
   * __TAURI_INTERNALS__ 的时机可能晚于模块首次 import，写成模块级常量
   * 会永久取到 false，之前在 db.ts 上踩过这个坑。
   */
  const biliEnabled = on.has("bili") && opts.allowBiliFallback !== false && !isSourceBlocked("bili");
  const biliTask: Promise<Track[]> = biliEnabled
    ? Promise.race([
        biliSearch(query).catch((e: unknown) => {
          const msg = e instanceof Error ? e.message : String(e);
          console.warn(`[bili] 搜索失败：${msg}`);
          useLib.getState().say(`B站 搜索失败：${msg.slice(0, 40)}`);
          return [] as Track[];
        }),
        new Promise<Track[]>((res) => setTimeout(() => res([]), 9000)),
      ])
    : Promise.resolve([]);
  fastTasks.push(biliTask);

  /*
   * 主力源先返回，国际源限时补齐。
   *
   * 实测（本机，2026-12-10）：
   *   JOOX 423ms / 酷我 206ms / Audius 1839ms / Jamendo 1198ms
   * 原来 allSettled 等全部收完才返回，被最慢的国际源拖到 1.8 秒。
   * 现在主力源先 await 出结果，国际源最多再等 700ms（华语结果够多就不等）。
   */
  const fastSettled = await Promise.allSettled(fastTasks);
  const fast = fastSettled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));

  let slow: Track[] = [];
  if (slowTasks.length > 0) {
    // 已经搜到 15 首以上华语结果，就不值得再等国际源
    const hasEnough = fast.filter((t) => /[\u4e00-\u9fa5]/.test(t.title)).length >= 15;
    const waitMs = hasEnough ? 0 : 700;
    slow = (
      await Promise.race([
        Promise.allSettled(slowTasks),
        new Promise<PromiseSettledResult<Track[]>[]>((res) =>
          setTimeout(() => res(slowTasks.map(() => ({ status: "fulfilled" as const, value: [] as Track[] }))), waitMs),
        ),
      ])
    ).flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  }

  const all = [...fast, ...slow];

  const ranked = rankTracks(all.filter(usable), query);
  // 只缓存有结果的查询：空结果可能是网络抖动，不该固化
  if (ranked.length) writeSearchCache(cacheKey, ranked);
  return ranked;
}

/** 手动搜索指定源（调试用） */
export async function searchSource(source: SourceId, q: string): Promise<Track[]> {
  switch (source) {
    case "joox":
      return jooxSearch(q);
    case "netease":
      return neteaseSearch(q);
    case "kugou":
      return kugouSearch(q);
    case "kuwo":
      return kuwoSearch(q);
    case "bili":
      return biliSearch(q);
    case "audius":
      return audiusSearch(q);
    case "jamendo":
      return jamendoSearch(q);
    default:
      return [];
  }
}




