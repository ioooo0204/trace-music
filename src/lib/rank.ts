/*
 * opencc 按需导入。
 *
 * 体积实测（opencc-js dist）：
 *   full.js  1167KB  ← 原来用的这个，把整包都拉进来
 *   cn2t.js  1075KB  ← 简转繁，只有「搜繁体」这一处需要
 *   t2cn.js   107KB  ← 繁转简，排序和歌词匹配处处要用
 *
 * 所以 t2cn 同步引入（核心路径），cn2t 改成动态导入（只在需要搜繁体时加载）。
 * 这一项能把主包砍掉约 1MB。
 */
import { Converter as T2CnConverter } from "opencc-js/t2cn";
import type { Track } from "./types";

const toSimp = T2CnConverter({ from: "tw", to: "cn" });

// 简转繁：惰性加载，首次用到才拉那 1MB
let toTradFn: ((s: string) => string) | null = null;
async function ensureToTrad(): Promise<(s: string) => string> {
  if (!toTradFn) {
    const mod = await import("opencc-js/cn2t");
    toTradFn = mod.Converter({ from: "cn", to: "tw" });
  }
  return toTradFn;
}

/**
 * 搜索排序：原唱优先。
 *
 * 实测教训：
 *  - JOOX 是港台曲库，搜「交换余生」搜不到，搜「交換餘生」才行 -> 繁简双向都搜
 *  - 用「同名结果的条数」判断歌手代表性是错的：翻唱数量远超原唱，
 *    会把翻唱顶到第一。改用「音源内部排名」（srcRank）作为热度信号，
 *    因为 JOOX 自身返回的第 1 条就是原唱。
 */

const ASCII_MARKERS =
  /\b(cover|covered|remix|live|karaoke|instrumental|tribute|acoustic|sped up|slowed|8d|nightcore|reverb|piano|dj|mashup|lofi|lo-fi|bootleg|rework|originally performed|made famous|in the style)\b/g;
const CJK_MARKERS =
  /(翻唱|翻自|混音|现场|演唱会|卡拉ok|伴奏|纯音乐|致敬|钢琴|重混|串烧|dj版|教学|弹唱|片段|铃声|女声版|男声版|童声|抖音|烟嗓)/g;

export function norm(s: string): string {
  return toSimp(s.normalize("NFKC")).toLowerCase();
}

export function toTraditional(s: string): string {
  // 同步版本只在已加载时可用；正常路径走 queryVariants 的异步版本
  return toTradFn ? toTradFn(s) : s;
}

export function letters(s: string): string {
  return norm(s).replace(/[^\p{L}\p{N}]+/gu, "");
}

export function baseTitle(s: string): string {
  const t = norm(s)
    .replace(/\(.*?\)|\[.*?\]|（.*?）|【.*?】/g, " ")
    .split(/\s+-\s+/)[0];
  return letters(t);
}

export function primaryArtist(a: string): string {
  return a.split(/\s*(?:,|&|feat\.?|ft\.?|\/|、|;|×|\sx\s|\sand\s|与|和)\s*/i)[0] ?? a;
}

export function versionHits(t: Track): string[] {
  const hay = norm(`${t.title} ${t.album ?? ""} ${t.artist}`);
  const hits = new Set<string>();
  for (const m of hay.matchAll(ASCII_MARKERS)) hits.add(m[1]);
  for (const m of hay.matchAll(CJK_MARKERS)) hits.add(m[1]);
  // 括号里的「xx版」视为改编；原版/专辑版/国语版等除外
  for (const m of norm(t.title).matchAll(/[(（\[【]([^)）\]】]{1,24})[)）\]】]/g)) {
    const c = m[1].trim();
    if (/版|翻|唱|奏/.test(c) && !/原|专辑|完整|正式|电影|国语|普通话|录音室|影视|主题曲|Hi-?res/i.test(c)) hits.add(c);
  }
  return [...hits];
}

/** 生成搜索变体：原文 + 繁体 + 简体 */
/**
 * 生成查询变体：原文 + 繁体 + 简体。
 *
 * 为什么要繁简双向：JOOX 是港台曲库，搜「交换余生」搜不到，
 * 必须搜「交換餘生」。反过来搜繁体也要试简体。
 *
 * 简转繁字典有 1MB，改成异步：只在前几次搜索时加载一次，之后命中缓存。
 * 查询里没有中文就完全跳过，不白拉字典。
 */
export async function queryVariants(q: string): Promise<string[]> {
  const out = [q];
  if (!/[\u4e00-\u9fa5]/.test(q)) return out; // 纯英文/数字不需要繁简转换

  try {
    const toTrad = await ensureToTrad();
    const trad = toTrad(q);
    if (trad !== q) out.push(trad);
  } catch {
    /* 字典加载失败就用原文 */
  }

  const simp = toSimp(q);
  if (!out.includes(simp)) out.push(simp);
  return out;
}

export function rankTracks(tracks: Track[], query: string): Track[] {
  const ql = norm(query).trim();
  const qk = letters(query);

  const info = tracks.map((t) => {
    const tk = baseTitle(t.title);
    const ak = letters(primaryArtist(t.artist));
    const hits = versionHits(t).filter((h) => !ql.includes(h));
    return { t, tk, ak, hits };
  });

  const scored = info.map(({ t, tk, ak, hits }) => {
    const artistHit = ak.length >= 2 && qk.includes(ak);
    const rem = artistHit ? qk.replace(ak, "") : qk;

    let titleScore = 0;
    if (rem) {
      if (tk === rem) titleScore = 50;
      else if (tk.startsWith(rem)) titleScore = 32;
      else if (tk.includes(rem) || (tk.length >= 2 && rem.includes(tk))) titleScore = 20;
    }

    // 源内排名：第 1 条最可信，越靠后越不可信
    const rank = t.srcRank ?? 12;
    const rankScore = Math.max(0, 26 - rank * 1.8);

    const penalty = Math.min(90, hits.length * 45);
    const score =
      titleScore +
      (artistHit ? 35 : 0) +
      (ak.length >= 2 && ak === qk ? 30 : 0) +
      rankScore +
      (t.popularity ?? 0.3) * 12 +
      (t.full ? 2 : 0) -
      (t.rough ? 6 : 0) -
      penalty;

    return { t: { ...t, score }, tk, ak, hits, score, rel: titleScore > 0 || artistHit };
  });

  // 跨源合并同一首歌
  const merged = new Map<string, typeof scored>();
  for (const s of scored) {
    const gk = `${s.tk}|${s.ak}|${s.hits.sort().join(",")}`;
    const arr = merged.get(gk) ?? [];
    arr.push(s);
    merged.set(gk, arr);
  }

  const out: Track[] = [];
  const relOf = new Map<string, boolean>();
  for (const arr of merged.values()) {
    arr.sort((a, b) => b.score - a.score);
    const best = arr[0];
    // 主音源：优先 JOOX（干净音源），其次得分最高
    const primary = arr.find((x) => x.t.source === "joox") ?? best;
    const rest = arr.filter((x) => x !== primary);
    const alts = [
      ...(primary.t.alts ?? []),
      ...rest.map((x) => ({ source: x.t.source, sid: x.t.sid, full: x.t.full, qualities: x.t.qualities })),
    ];
    relOf.set(primary.t.key, arr.some((x) => x.rel));
    out.push({
      ...primary.t,
      cover: primary.t.cover ?? best.t.cover,
      album: primary.t.album ?? best.t.album,
      duration: primary.t.duration ?? best.t.duration,
      alts: alts.length ? alts : undefined,
      score: best.score,
    });
  }

  out.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const relevant = out.filter((t) => relOf.get(t.key));
  if (relevant.length >= 5) {
    out.length = 0;
    out.push(...relevant);
  }

  // 原唱标记：必须同时满足
  //   1. 排在第一位
  //   2. 无任何版本标记（翻唱/Live/伴奏/女声版…）
  //   3. 音源内部排名靠前（srcRank <= 1），或歌手名与搜索词高度吻合
  if (out[0]) {
    const t0 = out[0];
    const h = versionHits(t0).filter((x) => !ql.includes(x));
    const ak0 = letters(primaryArtist(t0.artist));
    const artistStrong = ak0.length >= 2 && (qk.includes(ak0) || ak0 === qk);
    const rankStrong = (t0.srcRank ?? 99) <= 1;
    if (!h.length && relOf.get(t0.key) && (t0.score ?? 0) > 40 && (rankStrong || artistStrong)) {
      out[0] = { ...t0, original: true };
    }
  }
  return out;
}
