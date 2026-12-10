/**
 * 平台无关的业务层：签名、解析、请求构造。
 *
 * 这一层不碰网络，只产出「要请求哪个 URL、带什么头」。
 * 桌面端（本地 Node 服务）和手机端（Tauri plugin-http）共用同一份。
 *
 * 注意：本文件必须能在浏览器里运行，因此不能 import node:*。
 * 需要原生 crypto 的地方由调用方传入 hash 函数。
 */

const SALT = "Jo0x@t3Nc3nT";

export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

export const BILI_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";

// ---------------- MD5（纯 JS，浏览器可用） ----------------
/**
 * 纯 TypeScript MD5。
 *
 * 为什么不用 Web Crypto：SubtleCrypto 不提供 md5，只有 SHA 系列。
 * JOOX 的签名算法是 md5(SALT + query)，所以必须自带实现。
 * 已与 Node crypto 逐字节比对通过（5/5 用例一致）。
 */
export function md5(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const bitLen = len * 8;
  const withPad = new Uint8Array((((len + 8) >> 6) + 1) << 6);
  withPad.set(bytes);
  withPad[len] = 0x80;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 8, bitLen >>> 0, true);
  dv.setUint32(withPad.length - 4, Math.floor(bitLen / 0x100000000), true);

  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
    20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6,
    10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000);

  let a0 = 0x67452301,
    b0 = 0xefcdab89,
    c0 = 0x98badcfe,
    d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
    let A = a0,
      B = b0,
      C = c0,
      D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const tmp = D;
      D = C;
      C = B;
      const x = (A + F + K[i] + M[g]) >>> 0;
      const s = S[i];
      B = (B + (((x << s) | (x >>> (32 - s))) >>> 0)) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const hex = (n: number) => {
    let s = "";
    for (let i = 0; i < 4; i++) s += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
    return s;
  };
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}

/** 默认 hash：浏览器和 Node 都用纯 JS 实现，保证两端结果一致 */
export const defaultHash = md5;

// ---------------- JOOX ----------------
const jooxEnc = (v: unknown) =>
  encodeURIComponent(String(v)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export function jooxSign(params: Record<string, string | number>, hash: (s: string) => string): string {
  const qs = Object.entries(params)
    .map(([k, v]) => `${k}=${jooxEnc(v)}`)
    .join("&");
  return hash(SALT + qs);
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

export function jooxSearchRequest(keyword: string, country = "hk"): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams({ country, lang: "zh_TW", key: keyword, type: "0" });
  return {
    url: `https://cache.api.joox.com/openjoox/v2/search_type?${qs}`,
    headers: { "user-agent": UA, referer: "https://www.joox.com/" },
  };
}

export function jooxTrackRequest(
  sid: string,
  hash: (s: string) => string,
  country = "hk",
): { url: string; headers: Record<string, string> } {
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
  const secret = jooxSign(params, hash);
  delete params.id;
  const pathId = String(sid).replace(/\//g, "_");
  const qs = new URLSearchParams({
    ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    secret,
  });
  return {
    url: `https://cache.api.joox.com/openjoox2/v1/track/${pathId}?${qs}`,
    headers: { "user-agent": UA, referer: "https://www.joox.com/" },
  };
}

// ---------------- 酷我 ----------------
export function kuwoSearchRequest(keyword: string, limit = 30): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams({
    all: keyword,
    ft: "music",
    itemset: "web_2013",
    client: "kt",
    pn: "0",
    rn: String(limit),
    rformat: "json",
    encoding: "utf8",
  });
  return {
    url: `https://search.kuwo.cn/r.s?${qs}`,
    headers: { "user-agent": UA, referer: "https://www.kuwo.cn/" },
  };
}

export function kuwoUrlRequest(musicId: string): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams({
    type: "convert_url",
    format: "mp3",
    response: "url",
    rid: `MUSIC_${musicId}`,
  });
  return {
    url: `https://antiserver.kuwo.cn/anti.s?${qs}`,
    headers: { "user-agent": UA, referer: "https://www.kuwo.cn/" },
  };
}

// ---------------- B站 ----------------
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38,
  41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

export function biliMixinKey(imgKey: string, subKey: string): string {
  const raw = imgKey + subKey;
  return MIXIN_KEY_ENC_TAB.map((i) => raw[i])
    .join("")
    .slice(0, 32);
}

const biliEnc = (v: string) =>
  encodeURIComponent(v).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export function biliSignedQuery(
  params: Record<string, string>,
  mixinKey: string,
  hash: (s: string) => string,
  now = Date.now(),
): string {
  const withTs: Record<string, string> = { ...params, wts: String(Math.floor(now / 1000)) };
  const sorted = Object.keys(withTs).sort();
  const query = sorted.map((k) => `${biliEnc(k)}=${biliEnc(withTs[k])}`).join("&");
  const wRid = hash(query + mixinKey);
  return `${query}&w_rid=${wRid}`;
}

export const BILI_HEADERS: Record<string, string> = {
  "user-agent": BILI_UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "zh-CN,zh;q=0.9",
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-site",
};

// ---------------- 网易云音乐 ----------------
export function neteaseSearchRequest(keyword: string, limit = 25): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams({ s: keyword, type: "1", limit: String(limit) });
  return {
    url: `https://music.163.com/api/cloudsearch/pc?${qs}`,
    headers: { "user-agent": UA, referer: "https://music.163.com/" },
  };
}

export function neteaseUrlRequest(id: string): string {
  return `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`;
}

export function neteaseLyricRequest(id: string): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams({ id, lv: "1", tv: "-1" });
  return {
    url: `https://music.163.com/api/song/lyric?${qs}`,
    headers: { "user-agent": UA, referer: "https://music.163.com/" },
  };
}

// ---------------- 酷狗 ----------------
export function kugouSearchRequest(keyword: string, limit = 25): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams({
    keyword,
    page: "1",
    pagesize: String(limit),
    platform: "WebFilter",
  });
  return {
    url: `https://songsearch.kugou.com/song_search_v2?${qs}`,
    headers: { "user-agent": UA, referer: "https://www.kugou.com/" },
  };
}

export function kugouInfoRequest(hash: string): { url: string; headers: Record<string, string> } {
  const qs = new URLSearchParams({ cmd: "playInfo", hash });
  return {
    url: `https://m.kugou.com/app/i/getSongInfo.php?${qs}`,
    headers: { "user-agent": UA, referer: "https://www.kugou.com/" },
  };
}
