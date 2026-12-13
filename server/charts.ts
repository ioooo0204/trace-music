import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * Apple Music 榜单。
 *
 * 实测：rss.marketingtools.apple.com 直连 SSL 握手失败（GFW），
 *      通过系统代理 127.0.0.1:7897 可正常返回。
 * 实现：优先直连，失败则用 curl 走代理。
 */

const RSS = (cc: string, limit: number) =>
  `https://rss.marketingtools.apple.com/api/v2/${cc}/music/most-played/${limit}/songs.json`;

const ITUNES = (ids: string[], cc: string) =>
  `https://itunes.apple.com/lookup?id=${ids.join(",")}&country=${cc}`;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

export const PROXY = process.env.TRACE_PROXY ?? "http://127.0.0.1:7897";

export async function fetchJson<T>(url: string, useProxy = false, timeout = 20000): Promise<T> {
  const agent = url.startsWith("https://commons.wikimedia.org/") ? "TraceMusic/0.3 (https://github.com/ioooo0204/trace-music)" : UA;
  if (useProxy) {
    const { stdout } = await exec(
      "curl",
      ["-s", "-f", "-g", "--max-time", String(Math.round(timeout / 1000)), "-x", PROXY, "-A", agent, url],
      { maxBuffer: 20 * 1024 * 1024, timeout: timeout + 1000, windowsHide: true },
    );
    if (!stdout.trim()) throw new Error("empty proxy response");
    return JSON.parse(stdout) as T;
  }
  const res = await fetch(url, {
    headers: { "user-agent": agent, accept: "application/json" },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** 先直连，失败再走代理；两轮重试 */
async function fetchWithFallback<T>(url: string, timeout = 30000): Promise<T> {
  const attempts: (() => Promise<T>)[] = [
    () => fetchJson<T>(url, false, timeout),
    () => fetchJson<T>(url, true, timeout),
    () => fetchJson<T>(url, true, timeout),
  ];
  let lastErr: unknown;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

interface RssFeed {
  feed?: { results?: { id: string }[] };
}

interface ItunesResult {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
}

export async function appleChart(cc: string, limit = 50): Promise<ItunesResult[]> {
  const feed = await fetchWithFallback<RssFeed>(RSS(cc, limit), 30000);
  const ids = (feed.feed?.results ?? []).map((r) => r.id).filter(Boolean);
  if (!ids.length) return [];

  const lk = await fetchWithFallback<{ results?: ItunesResult[] }>(ITUNES(ids, cc), 30000);
  const byId = new Map<string, ItunesResult>();
  for (const r of lk.results ?? []) if (r.trackId) byId.set(String(r.trackId), r);

  return ids.map((id) => byId.get(id)).filter((r): r is ItunesResult => !!r);
}

// 进程内缓存：榜单 3 小时
const cache = new Map<string, { at: number; data: ItunesResult[] }>();
const TTL = 3 * 3600_000;

export async function appleChartCached(cc: string, limit = 50): Promise<ItunesResult[]> {
  const key = `${cc}:${limit}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL && hit.data.length) return hit.data;
  try {
    const data = await appleChart(cc, limit);
    if (data.length) cache.set(key, { at: Date.now(), data });
    return data.length ? data : (hit?.data ?? []);
  } catch {
    // 失败时返回过期缓存，保证页面不空
    return hit?.data ?? [];
  }
}
