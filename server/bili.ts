import crypto from "node:crypto";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";

/**
 * B站音频。
 *
 * 实测要点（2026-12-09）：
 *  - `/x/web-interface/search/type` 有严格风控：node/curl 直接返回 412 HTML。
 *    `/x/web-interface/wbi/search/type` 需要 wbi 签名（w_rid），签名后正常返回 20 条。
 *  - 首页 cookie（buvid3 + b_nut）必须带上。
 *  - 取流链路：pagelist(cid) -> playurl?fnval=16 -> dash.audio
 *  - CDN 节点随机，同一个 baseUrl 有时 206 有时 403，必须轮询 backupUrl
 *  - 音频请求需带 Referer（localhost 也可），CORS 返回 `*`
 */

interface BiliSearchItem {
  bvid: string;
  title: string;
  author: string;
  duration: string;
  pic: string;
}

const cookieJar = new Map<string, string>();
let lastRequestAt = 0;
let riskUntil = 0;

const MIN_INTERVAL = 900;

const BROWSER_HEADERS = {
  "user-agent": UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "zh-CN,zh;q=0.9",
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-site",
};

class BiliRiskError extends Error {
  constructor() {
    super("bilibili risk control");
  }
}

function cookieHeader(): string {
  return [...cookieJar].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function throttle(): Promise<void> {
  const wait = Math.max(0, lastRequestAt + MIN_INTERVAL - Date.now());
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt = Date.now();
}

async function biliFetch(url: string, referer = "https://www.bilibili.com"): Promise<Response> {
  await throttle();
  const res = await fetch(url, {
    headers: { ...BROWSER_HEADERS, referer, cookie: cookieHeader() },
    signal: AbortSignal.timeout(12000),
  });
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [kv] = c.split(";");
    const i = kv.indexOf("=");
    if (i > 0) cookieJar.set(kv.slice(0, i), kv.slice(i + 1));
  }
  return res;
}

async function biliJson<T>(url: string, referer?: string): Promise<T> {
  const res = await biliFetch(url, referer);
  const text = await res.text();
  if (text.trimStart().startsWith("<")) {
    riskUntil = Date.now() + 60_000;
    throw new BiliRiskError();
  }
  return JSON.parse(text) as T;
}

async function ensureCookies(): Promise<void> {
  if (cookieJar.size > 0) return;
  try {
    const res = await biliFetch("https://www.bilibili.com/");
    await res.text();
  } catch {
    /* 失败也能试，只是可能被拦 */
  }
}

function assertNotRisk(): void {
  if (Date.now() < riskUntil) throw new BiliRiskError();
}

// ---- wbi 签名 ----
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38,
  41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

let wbiCache: { key: string; at: number } | null = null;

async function getMixinKey(): Promise<string> {
  if (wbiCache && Date.now() - wbiCache.at < 30 * 60_000) return wbiCache.key;
  const nav = await biliJson<{ data?: { wbi_img?: { img_url: string; sub_url: string } } }>(
    "https://api.bilibili.com/x/web-interface/nav",
  );
  const imgKey = nav.data?.wbi_img?.img_url.split("/").pop()?.split(".")[0] ?? "";
  const subKey = nav.data?.wbi_img?.sub_url.split("/").pop()?.split(".")[0] ?? "";
  if (!imgKey || !subKey) throw new Error("wbi keys missing");
  const raw = imgKey + subKey;
  const key = MIXIN_KEY_ENC_TAB.map((i) => raw[i]).join("").slice(0, 32);
  wbiCache = { key, at: Date.now() };
  return key;
}

function encWbi(v: string): string {
  return encodeURIComponent(v).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

async function signedQuery(params: Record<string, string>): Promise<string> {
  const mixinKey = await getMixinKey();
  // 显式标注类型：`{...params, wts}` 的推断结果会丢掉索引签名，
  // 下面 withTs[k] 用 string 下标就会被判成 any（TS7053）。
  const withTs: Record<string, string> = { ...params, wts: String(Math.floor(Date.now() / 1000)) };
  const sorted = Object.keys(withTs).sort();
  const query = sorted.map((k) => `${encWbi(k)}=${encWbi(withTs[k])}`).join("&");
  const wRid = crypto.createHash("md5").update(query + mixinKey).digest("hex");
  return `${query}&w_rid=${wRid}`;
}

export async function biliSearch(keyword: string): Promise<BiliSearchItem[]> {
  assertNotRisk();
  await ensureCookies();
  const q = await signedQuery({ search_type: "video", keyword, page: "1" });
  const json = await biliJson<{ code?: number; data?: { result?: BiliSearchItem[] } }>(
    `https://api.bilibili.com/x/web-interface/wbi/search/type?${q}`,
  );
  if (json.code !== 0) throw new Error(`bili search code ${json.code}`);
  return json.data?.result ?? [];
}

interface BiliAudio {
  id: number;
  baseUrl: string;
  backupUrl?: string[];
  bandwidth: number;
  codecs?: string;
}

export async function biliAudioUrls(bvid: string): Promise<{ id: number; urls: string[]; bandwidth: number }[]> {
  assertNotRisk();
  await ensureCookies();
  const ref = `https://www.bilibili.com/video/${bvid}`;

  const pv = await biliJson<{ data?: { cid: number }[] }>(
    `https://api.bilibili.com/x/player/pagelist?bvid=${bvid}`,
    ref,
  );
  const cid = pv.data?.[0]?.cid;
  if (!cid) throw new Error("bili cid missing");

  const pu = await biliJson<{ code?: number; data?: { dash?: { audio?: BiliAudio[] } } }>(
    `https://api.bilibili.com/x/player/playurl?fnval=16&bvid=${bvid}&cid=${cid}`,
    ref,
  );
  if (pu.code !== 0) throw new Error(`bili playurl code ${pu.code}`);

  const audios = pu.data?.dash?.audio ?? [];
  return audios
    .map((a) => ({
      id: a.id,
      bandwidth: a.bandwidth,
      urls: [a.baseUrl, ...(a.backupUrl ?? [])].filter(Boolean),
    }))
    .sort((a, b) => b.bandwidth - a.bandwidth);
}

/**
 * 逐个试 CDN 地址，返回第一个返回 206/200 的。
 *
 * 实测：不同 CDN 节点对 Referer 的容忍度不同
 *  - xy*.mcdn.bilivideo.cn 等 P2P 节点：任意 referer 甚至不带都能 206
 *  - upos-sz-mirrorcos.bilivideo.com 等源站节点：只认 https://www.bilibili.com/，
 *    带 localhost 或空 referer 会 403
 * 所以每个候选地址用两种 referer 各试一次。
 */
export async function biliPickPlayable(urls: string[]): Promise<string | null> {
  const referers = ["https://www.bilibili.com/", "http://localhost:3000/"];
  for (const u of urls) {
    for (const ref of referers) {
      try {
        const res = await fetch(u, {
          headers: { "user-agent": UA, referer: ref, range: "bytes=0-1023" },
          signal: AbortSignal.timeout(8000),
        });
        if (res.status === 206 || res.status === 200) return u;
      } catch {
        /* try next */
      }
    }
  }
  return null;
}
