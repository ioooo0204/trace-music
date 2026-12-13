import { fetchJson, isMobileShell } from "./net";
import { mapItunes, type ItunesRow } from "./providers";
import type { Track } from "./types";

/**
 * 榜单与每日推荐。
 *
 * 数据源：Apple Music 官方 RSS（rss.marketingtools.apple.com）
 * 实测：该域名需要走代理（直连 SSL 失败），通过代理返回 200。
 * 无需任何账号。
 */

export interface ChartDef {
  id: string;
  name: string;
  desc: string;
  by: string;
  group: "official" | "genre";
  from: string;
  to: string;
}

export const CHARTS: ChartDef[] = [
  { id: "apple-cn", name: "热歌榜 · 中国大陆", desc: "Apple Music 中国大陆区最多播放", by: "Apple Music", group: "official", from: "#ff5f6d", to: "#ffc371" },
  { id: "apple-tw", name: "热歌榜 · 台湾", desc: "Apple Music 台湾区最多播放", by: "Apple Music", group: "official", from: "#f857a6", to: "#ff5858" },
  { id: "apple-hk", name: "热歌榜 · 香港", desc: "Apple Music 香港区最多播放", by: "Apple Music", group: "official", from: "#7f00ff", to: "#e100ff" },
  { id: "apple-kr", name: "热歌榜 · 韩国", desc: "Apple Music 韩国区最多播放", by: "Apple Music", group: "official", from: "#00c6ff", to: "#0072ff" },
  { id: "apple-us", name: "热歌榜 · 美国", desc: "Apple Music 美国区最多播放", by: "Apple Music", group: "official", from: "#11998e", to: "#38ef7d" },
  { id: "apple-jp", name: "热歌榜 · 日本", desc: "Apple Music 日本区最多播放", by: "Apple Music", group: "official", from: "#f093fb", to: "#f5576c" },
];

export const getChartDef = (id: string) => CHARTS.find((c) => c.id === id);

/**
 * Apple Music 官方榜单。
 *
 * 桌面：走本地服务（服务端用 curl 转发，绕开 SSL 问题）
 * 手机：直连 RSS + lookup。
 *   实测（Redmi / Android 16 + Clash Meta TUN 模式）：
 *     - 未开代理：RSS 不通（000），只能拿到关键词搜索结果的假榜单
 *     - 开 TUN：RSS 通（200，约 3.9 秒）
 *   所以手机端先试官方 RSS，失败才退到搜索，不死写成降级。
 */
async function appleChart(cc: string, limit = 50): Promise<Track[]> {
  if (isMobileShell()) {
    /*
     * 手机端直接取官方 RSS。
     * 实测（Android 16 + Clash TUN，2026-12-09）：
     *   cn 200/3.9s  tw 200/14.3s  hk 200/10.9s  kr 200/7.7s
     *   us 504/31.2s jp 502/1.5s   ← Apple 服务端网关错误，非本地问题
     * 所以逐区域处理：某区域失败就跳过，不因此把整份榜单标成降级。
     */
    return await appleChartDirect(cc, limit);
  }
  const d = await fetchJson<{ tracks: ItunesRow[] }>(`/api/chart?cc=${cc}&limit=${limit}`, {
    local: true,
    timeout: 30000,
  });
  const out: Track[] = [];
  (d.tracks ?? []).forEach((r, i) => {
    const t = mapItunes(r, cc, Math.max(0.2, 1 - (i / Math.max(d.tracks.length, 1)) * 0.7));
    if (t) out.push(t);
  });
  return out;
}

/**
 * 手机端直取官方榜单：RSS 拿 trackId 顺序，lookup 补详情。
 * 与 server/charts.ts 的 appleChart 逻辑一致，只是跑在手机侧。
 */
const RSS_BASE = "https://rss.marketingtools.apple.com/api/v2";
const ITUNES_BASE = "https://itunes.apple.com";

interface RssFeed {
  feed?: { results?: { id?: string }[] };
}

async function appleChartDirect(cc: string, limit = 50): Promise<Track[]> {
  // 超时给足：实测国内经代理访问该域名，单次可达 22 秒。
  // 之前设 20 秒会把已成功的请求误判为失败，静默退化成关键词搜索。
  const feed = await fetchJson<RssFeed>(`${RSS_BASE}/${cc}/music/most-played/${limit}/songs.json`, {
    timeout: 45000,
  });
  const ids = (feed.feed?.results ?? []).map((r) => r.id).filter((x): x is string => !!x);
  if (!ids.length) throw new Error("RSS 无数据");

  const lk = await fetchJson<{ results?: ItunesRow[] }>(
    `${ITUNES_BASE}/lookup?id=${ids.join(",")}&country=${cc}`,
    { timeout: 30000 },
  );
  const byId = new Map<string, ItunesRow>();
  for (const r of lk.results ?? []) if (r.trackId) byId.set(String(r.trackId), r);

  const out: Track[] = [];
  ids.forEach((id, i) => {
    const r = byId.get(id);
    if (!r) return;
    const t = mapItunes(r, cc, Math.max(0.2, 1 - (i / Math.max(ids.length, 1)) * 0.7));
    if (t) out.push(t);
  });
  if (!out.length) throw new Error("榜单拼装为空");
  return out;
}

/** 手机端榜单降级：用 iTunes 搜索接口取华语热门（无需代理） */
async function appleChartMobile(cc: string, limit = 50): Promise<Track[]> {
  const terms = ["华语热门", "热歌", "流行"];
  const out: Track[] = [];
  const seen = new Set<number>();
  for (const term of terms) {
    try {
      const d = await fetchJson<{ results?: ItunesRow[] }>(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=25&country=${cc}`,
        { timeout: 15000 },
      );
      for (const r of d.results ?? []) {
        if (r.trackId && !seen.has(r.trackId)) {
          seen.add(r.trackId);
          const t = mapItunes(r, cc, 0.5);
          if (t) out.push(t);
        }
        if (out.length >= limit) return out;
      }
    } catch {
      /* try next term */
    }
  }
  return out;
}

/**
 * 榜单缓存（内存 + localStorage）。
 *
 * 实测手机端经代理取一次官方榜单可达 20+ 秒，每次开页面都重拉不可接受。
 * 缓存 3 小时；失败时用过期缓存兜底，保证页面不空。
 */
const CACHE_TTL = 3 * 3600_000;
const memCache = new Map<string, { at: number; data: Track[] }>();

function cacheKey(id: string) {
  return `trace-chart-v3:${id}`;
}

function readCache(id: string): { at: number; data: Track[] } | null {
  const mem = memCache.get(id);
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(cacheKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at: number; data: Track[] };
    if (!parsed?.data?.length) return null;
    memCache.set(id, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(id: string, data: Track[]) {
  const entry = { at: Date.now(), data };
  memCache.set(id, entry);
  try {
    localStorage.setItem(cacheKey(id), JSON.stringify(entry));
  } catch {
    /* 存储满或隐私模式，忽略 */
  }
}

const inflight = new Map<string, Promise<Track[]>>();

export function getChartTracks(id: string): Promise<Track[]> {
  const existing = inflight.get(id);
  if (existing) return existing;
  const task = loadChart(id).finally(() => inflight.delete(id));
  inflight.set(id, task);
  return task;
}

async function loadChart(id: string): Promise<Track[]> {
  const def = getChartDef(id);
  if (!def) return [];

  const hit = readCache(id);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.data;

  const cc = id.replace(/^apple-/, "");
  try {
    const fresh = await appleChart(cc);
    if (fresh.length) {
      writeCache(id, fresh);
      return fresh;
    }
  } catch {
    /* 落到下面的过期缓存 */
  }
  return hit?.data ?? [];
}

// ---- 每日推荐 ----
function seedFrom(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function todayCN(): string {
  const d = new Date(Date.now() + 8 * 3600_000);
  return d.toISOString().slice(0, 10);
}

const DAILY_MIX: { id: string; take: number }[] = [
  { id: "apple-cn", take: 14 },
  { id: "apple-tw", take: 6 },
  { id: "apple-hk", take: 5 },
  { id: "apple-kr", take: 3 },
  { id: "apple-us", take: 3 },
  { id: "apple-jp", take: 3 },
];

export async function getDaily(): Promise<{ date: string; tracks: Track[] }> {
  const date = todayCN();
  const rnd = seedFrom(`trace-daily-${date}`);
  const lists = await Promise.all(DAILY_MIX.map((m) => getChartTracks(m.id).catch(() => [])));

  /*
   * 全部区域都拿不到官方榜单时（如代理未开），退到关键词搜索，
   * 保证首页不为空。只要任一区域成功就不降级 —— 用户看到的是真榜单。
   */
  const allEmpty = lists.every((l) => l.length === 0);
  if (allEmpty && isMobileShell()) {
    const fb = await appleChartMobile("cn", 30);
    return { date, tracks: shuffle(fb, rnd) };
  }

  const seen = new Set<string>();
  const artistCount = new Map<string, number>();
  const picked: Track[] = [];

  DAILY_MIX.forEach((m, idx) => {
    const pool = shuffle(lists[idx].slice(0, 40), rnd);
    let n = 0;
    for (const t of pool) {
      if (n >= m.take) break;
      const dk = `${t.title.toLowerCase()}|${t.artist.toLowerCase()}`;
      const ac = artistCount.get(t.artist) ?? 0;
      if (seen.has(dk) || ac >= 2) continue;
      seen.add(dk);
      artistCount.set(t.artist, ac + 1);
      picked.push(t);
      n++;
    }
  });

  return { date, tracks: shuffle(picked, rnd) };
}

/**
 * 热门搜索词。
 *
 * 原来 SearchView 里硬编码了 12 个歌名（晴天、稻香、七里香…），永远不变，
 * 用户搜到的都是老歌。改成从每日推荐里取歌名 —— 跟榜单同步，每天更新。
 *
 * 取歌名而不是歌手名：搜歌名更容易直接命中目标曲目，
 * 搜歌手名会混进一堆翻唱和伴奏。
 *
 * 拿不到榜单时返回空数组，由调用方决定是否用兜底词。
 */
export async function getHotSearches(limit = 12): Promise<string[]> {
  try {
    const { tracks } = await getDaily();
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of tracks) {
      // 去掉括号内容（feat. / Live / Remaster），搜索命中率更高
      const clean = t.title
        .replace(/[（(][^)）]*[)）]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (clean.length < 2 || clean.length > 20) continue;
      const k = clean.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(clean);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

