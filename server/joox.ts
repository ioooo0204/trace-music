import crypto from "node:crypto";

/**
 * JOOX 官方接口签名。
 *
 * 来自 musicdl 的实现：
 *   secret = md5(SALT + "k1=v1&k2=v2&...")，值用 encodeURIComponent 并把 !'()* 额外转义
 *   搜索：GET  https://cache.api.joox.com/openjoox/v2/search_type?country=&lang=&key=&type=0
 *   取流：GET  https://cache.api.joox.com/openjoox2/v1/track/{id}?country=&lang=&lyric=1&fs=1&im=0&uid=&usk=&secret=
 *
 * 实测：play_url_list 返回 4 条地址，CORS `*`，206 分片，单曲 ~10MB MP3。
 */

const SALT = "Jo0x@t3Nc3nT";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

const enc = (v: unknown) =>
  encodeURIComponent(String(v)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

function sign(params: Record<string, string | number>): string {
  const qs = Object.entries(params)
    .map(([k, v]) => `${k}=${enc(v)}`)
    .join("&");
  return crypto.createHash("md5").update(SALT + qs).digest("hex");
}

export interface JooxSearchItem {
  id: string;
  name: string;
  album_name?: string;
  artist_list?: { id: string; name: string }[];
  play_duration?: number;
  images?: { width: number; height: number; url: string }[];
  vip_flag?: number;
  is_playable?: boolean;
}

export async function jooxSearch(keyword: string, country = "hk"): Promise<JooxSearchItem[]> {
  const qs = new URLSearchParams({ country, lang: "zh_TW", key: keyword, type: "0" });
  const res = await fetch(`https://cache.api.joox.com/openjoox/v2/search_type?${qs}`, {
    headers: { "user-agent": UA, referer: "https://www.joox.com/" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`joox search HTTP ${res.status}`);
  const json = (await res.json()) as { tracks?: JooxSearchItem[][] };
  // tracks 是二维数组：[[{...}], [{...}]]
  const flat = (json.tracks ?? []).flat();
  return flat.filter((t) => t && t.id && t.name);
}

export interface JooxTrackDetail {
  name?: string;
  album_name?: string;
  artist_list?: { name: string }[];
  play_duration?: number;
  play_url_list?: string[];
  images?: { width: number; url: string }[];
  lrc_content?: string;
  error_code?: string;
  error?: string;
}

export async function jooxTrack(sid: string, country = "hk"): Promise<JooxTrackDetail> {
  const params: Record<string, string | number> = {
    country,
    lang: "zh_TW",
    lyric: 1,
    fs: 1,
    im: 0,
    uid: "142420656",
    usk: "2a5d97d05dc8fe238150184eaf3519ad",
    id: sid,
  };
  const secret = sign(params);
  delete params.id;
  const pathId = String(sid).replace(/\//g, "_");
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), secret });
  const res = await fetch(`https://cache.api.joox.com/openjoox2/v1/track/${pathId}?${qs}`, {
    headers: { "user-agent": UA, referer: "https://www.joox.com/" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`joox track HTTP ${res.status}`);
  return (await res.json()) as JooxTrackDetail;
}
