import { fetchJson, fetchText, resolveFinalUrl } from "./net";
import {
  BILI_HEADERS,
  UA,
  biliMixinKey,
  biliSignedQuery,
  defaultHash,
  jooxSearchRequest,
  jooxTrackRequest,
  kugouInfoRequest,
  kugouSearchRequest,
  kuwoSearchRequest,
  kuwoUrlRequest,
  neteaseLyricRequest,
  neteaseSearchRequest,
  neteaseUrlRequest,
  type JooxSearchItem,
} from "./platform";

/**
 * 手机端直连实现。
 *
 * 桌面端这些活由本地 Node 服务干；手机端没有 Node，改用 Tauri 的 plugin-http
 * （Rust 层发请求，不受浏览器 CORS 限制），业务逻辑与 platform.ts 完全共用。
 */

// ---- JOOX ----
export async function jooxSearchDirect(keyword: string): Promise<JooxSearchItem[]> {
  const { url, headers } = jooxSearchRequest(keyword);
  const json = await fetchJson<{ tracks?: JooxSearchItem[][] }>(url, { headers });
  return (json.tracks ?? []).flat().filter((t) => t && t.id && t.name);
}

export interface JooxTrackDetail {
  name?: string;
  album_name?: string;
  artist_list?: { name: string }[];
  play_duration?: number;
  play_url_list?: string[];
  images?: { width: number; url: string }[];
  lrc_content?: string;
}

export async function jooxTrackDirect(sid: string): Promise<JooxTrackDetail> {
  const { url, headers } = jooxTrackRequest(sid, defaultHash);
  return await fetchJson<JooxTrackDetail>(url, { headers });
}

// ---- 酷我 ----
export async function kuwoSearchDirect(keyword: string): Promise<string> {
  const { url, headers } = kuwoSearchRequest(keyword);
  return await fetchText(url, { headers });
}

export async function kuwoUrlDirect(musicId: string): Promise<string | null> {
  const { url, headers } = kuwoUrlRequest(musicId);
  const txt = (await fetchText(url, { headers })).trim();
  return txt.startsWith("http") ? txt : null;
}

// ---- 网易云 ----
export interface NeteaseSongItem {
  id: number;
  name: string;
  ar?: { id: number; name: string }[];
  al?: { id: number; name?: string; picUrl?: string };
  dt?: number;
  fee?: number;
}

export async function neteaseSearchDirect(keyword: string): Promise<NeteaseSongItem[]> {
  const { url, headers } = neteaseSearchRequest(keyword);
  const json = await fetchJson<{ code?: number; result?: { songs?: NeteaseSongItem[] } }>(url, {
    method: "POST",
    headers,
  });
  if (json.code && json.code !== 200) throw new Error("网易云暂不可用");
  return json.result?.songs ?? [];
}

export async function neteaseUrlDirect(id: string): Promise<string | null> {
  const r = await resolveFinalUrl(neteaseUrlRequest(id), {
    headers: { "user-agent": UA, range: "bytes=0-0" },
  });
  if (r.status >= 400 || !r.url || r.url.includes("/404") || !r.url.includes("126.net")) return null;
  return r.url.replace(/^http:\/\//, "https://");
}

export async function neteaseLyricDirect(id: string): Promise<string | null> {
  const { url, headers } = neteaseLyricRequest(id);
  const json = await fetchJson<{ lrc?: { lyric?: string } }>(url, { headers });
  return json.lrc?.lyric || null;
}

// ---- 酷狗 ----
export interface KugouSearchItem {
  FileHash?: string;
  HQFileHash?: string;
  SongName?: string;
  SingerName?: string;
  AlbumName?: string;
  Duration?: number;
  Price?: number;
  HQPrice?: number;
  Privilege?: number;
  Image?: string;
}

export async function kugouSearchDirect(keyword: string): Promise<KugouSearchItem[]> {
  const { url, headers } = kugouSearchRequest(keyword);
  const json = await fetchJson<{ data?: { lists?: KugouSearchItem[] } }>(url, { headers });
  return json.data?.lists ?? [];
}

export async function kugouUrlDirect(hash: string): Promise<string | null> {
  const { url, headers } = kugouInfoRequest(hash);
  const json = await fetchJson<{ status?: number; url?: string; backup_url?: string[] }>(url, { headers });
  if (json.status !== 1) return null;
  const raw = json.url || json.backup_url?.[0] || "";
  return raw.startsWith("http") ? raw.replace(/^http:\/\//, "https://") : null;
}

// ---- B站 ----
let wbiCache: { key: string; at: number } | null = null;

/**
 * B站 cookie。
 *
 * 必须带 buvid3，否则 wbi 搜索接口返回 412（风控）。
 * 桌面端由服务端请求 bilibili.com 首页拿 Set-Cookie；
 * 手机端没有 cookie 容器，改用 /x/frontend/finger/spi 接口直接取，
 * 实测返回 {"code":0,"data":{"b_3":"...","b_4":"..."}}，无需浏览器环境。
 */
let cookieCache: { header: string; at: number } | null = null;

async function getBiliCookie(): Promise<string> {
  if (cookieCache && Date.now() - cookieCache.at < 60 * 60_000) return cookieCache.header;
  try {
    const d = await fetchJson<{ data?: { b_3?: string; b_4?: string } }>(
      "https://api.bilibili.com/x/frontend/finger/spi",
      { headers: BILI_HEADERS },
    );
    const b3 = d.data?.b_3 ?? "";
    const b4 = d.data?.b_4 ?? "";
    const header = [b3 && `buvid3=${b3}`, b4 && `buvid4=${b4}`].filter(Boolean).join("; ");
    if (header) {
      cookieCache = { header, at: Date.now() };
      return header;
    }
  } catch {
    /* 拿不到就裸请求，可能被拦 */
  }
  return "";
}

async function getMixinKey(): Promise<string> {
  if (wbiCache && Date.now() - wbiCache.at < 30 * 60_000) return wbiCache.key;
  const cookie = await getBiliCookie();
  const nav = await fetchJson<{ data?: { wbi_img?: { img_url: string; sub_url: string } } }>(
    "https://api.bilibili.com/x/web-interface/nav",
    { headers: { ...BILI_HEADERS, ...(cookie ? { cookie } : {}) } },
  );
  const imgKey = nav.data?.wbi_img?.img_url.split("/").pop()?.split(".")[0] ?? "";
  const subKey = nav.data?.wbi_img?.sub_url.split("/").pop()?.split(".")[0] ?? "";
  if (!imgKey || !subKey) throw new Error("wbi keys missing");
  const key = biliMixinKey(imgKey, subKey);
  wbiCache = { key, at: Date.now() };
  return key;
}

export interface BiliSearchItem {
  bvid: string;
  title: string;
  author: string;
  duration: string;
  pic: string;
}

export async function biliSearchDirect(keyword: string): Promise<BiliSearchItem[]> {
  const mixinKey = await getMixinKey();
  const cookie = await getBiliCookie();
  const q = biliSignedQuery({ search_type: "video", keyword, page: "1" }, mixinKey, defaultHash);
  const json = await fetchJson<{ code?: number; data?: { result?: BiliSearchItem[] } }>(
    `https://api.bilibili.com/x/web-interface/wbi/search/type?${q}`,
    {
      headers: {
        ...BILI_HEADERS,
        referer: "https://www.bilibili.com",
        ...(cookie ? { cookie } : {}),
      },
    },
  );
  if (json.code !== 0) throw new Error(`bili search code ${json.code}`);
  return json.data?.result ?? [];
}

interface BiliAudio {
  id: number;
  baseUrl: string;
  backupUrl?: string[];
  bandwidth: number;
}

export async function biliAudioDirect(
  bvid: string,
  quality?: string,
): Promise<{
  url: string;
  bandwidth: number;
  id: number;
  /** 该地址必须带 Referer 才能取，<audio> 直接播会 403，需要先取成 blob */
  needsReferer?: boolean;
  referer?: string;
} | null> {
  const ref = `https://www.bilibili.com/video/${bvid}`;
  const pv = await fetchJson<{ data?: { cid: number }[] }>(
    `https://api.bilibili.com/x/player/pagelist?bvid=${bvid}`,
    { headers: { ...BILI_HEADERS, referer: ref } },
  );
  const cid = pv.data?.[0]?.cid;
  if (!cid) return null;

  const pu = await fetchJson<{ code?: number; data?: { dash?: { audio?: BiliAudio[] } } }>(
    `https://api.bilibili.com/x/player/playurl?fnval=16&bvid=${bvid}&cid=${cid}`,
    { headers: { ...BILI_HEADERS, referer: ref } },
  );
  const audios = (pu.data?.dash?.audio ?? []).sort((a, b) => b.bandwidth - a.bandwidth);
  if (!audios.length) return null;

  const tier = (quality && audios.find((a) => String(a.id) === quality)) || audios[0];

  /*
   * 关键：这里必须「不带 Referer」探测。
   *
   * 原因（实测，Android 16）：
   *   upos-sz-estgcos.bilivideo.com  → 无 Referer 403
   *   upos-sz-estgoss.bilivideo.com  → 无 Referer 403
   *   xy*.mcdn.bilivideo.cn          → 无 Referer 206
   * 而 HTML <audio> 标签无法发送 Referer，所以带 Referer 探测通过 ≠ 能播。
   * 只挑「无 Referer 也能 206」的节点，才能真正播出来。
   */
  const candidates = [tier.baseUrl, ...(tier.backupUrl ?? [])].filter(Boolean);
  // 先试 xy* 这类无 Referer 也放行的节点，省时间
  const ordered = [
    ...candidates.filter((u) => !/upos-sz-/.test(u)),
    ...candidates.filter((u) => /upos-sz-/.test(u)),
  ];

  for (const u of ordered) {
    try {
      const res = await fetch(u, {
        // 故意不传 referer，模拟 <audio> 的真实请求
        headers: { "user-agent": BILI_HEADERS["user-agent"], range: "bytes=0-1023" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 206 || res.status === 200) {
        return { url: u, bandwidth: tier.bandwidth, id: tier.id };
      }
    } catch {
      /* try next */
    }
  }

  /*
   * 全部直连节点都要 Referer（实测 upos-sz-mirror* 系列全是这样）。
   * 返回第一个地址并标记 needsReferer，由上层用 plugin-http 取成 blob 播放 —— 
   * 那条路能带 Referer，不受 <audio> 限制。
   */
  const fallback = candidates[0];
  if (fallback) {
    return { url: fallback, bandwidth: tier.bandwidth, id: tier.id, needsReferer: true, referer: ref };
  }
  return null;
}
