import {
  UA,
  neteaseLyricRequest,
  neteaseSearchRequest,
  neteaseUrlRequest,
} from "../src/lib/platform.ts";

export interface NeteaseSong {
  id: number;
  name: string;
  ar?: { id: number; name: string }[];
  al?: { id: number; name?: string; picUrl?: string };
  dt?: number;
  fee?: number;
}

export async function neteaseSearch(keyword: string, limit = 25): Promise<NeteaseSong[]> {
  const { url, headers } = neteaseSearchRequest(keyword, limit);
  const res = await fetch(url, { method: "POST", headers, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`netease search HTTP ${res.status}`);
  const json = (await res.json()) as { code?: number; result?: { songs?: NeteaseSong[] } };
  if (json.code && json.code !== 200) throw new Error(`netease code ${json.code}`);
  return json.result?.songs ?? [];
}

export async function neteaseUrl(id: string): Promise<string | null> {
  const res = await fetch(neteaseUrlRequest(id), {
    headers: { "user-agent": UA, range: "bytes=0-0" },
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
  });
  const target = res.headers.get("location") ?? res.url;
  if (!target || target.includes("/404") || !target.includes("126.net")) return null;
  return target.replace(/^http:\/\//, "https://");
}

export async function neteaseLyric(id: string): Promise<string | null> {
  const { url, headers } = neteaseLyricRequest(id);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) return null;
  const json = (await res.json()) as { lrc?: { lyric?: string } };
  return json.lrc?.lyric || null;
}
