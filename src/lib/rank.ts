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

const KANA_RE = /[\u3040-\u30ff\uff66-\uff9f]/;
const CJK_RE = /[\u4e00-\u9fff]/;

/**
 * 界面展示用繁转简：保留日文（含假名）、韩文、英文等其他语言原样。
 */
export function toSimpDisplay(s: string): string {
  if (!s || !CJK_RE.test(s) || KANA_RE.test(s)) return s;
  return toSimp(s).replace(/甚么/g, "什么");
}

/** 将 Track 展示字段（歌名/歌手/专辑）转为简体，含日文假名的曲目保留原样 */
export function normalizeTrackDisplay(t: Track): Track {
  const hasKana =
    KANA_RE.test(t.title) || KANA_RE.test(t.artist) || (t.album ? KANA_RE.test(t.album) : false);
  if (hasKana) return t;
  const title = toSimpDisplay(t.title);
  const artist = toSimpDisplay(t.artist);
  const album = t.album ? toSimpDisplay(t.album) : t.album;
  if (title === t.title && artist === t.artist && album === t.album) return t;
  return { ...t, title, artist, album };
}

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
  /\b(cover|covered|remix|live|karaoke|instrumental|tribute|acoustic|sped up|slowed|8d|nightcore|reverb|piano|dj|mashup|lofi|lo-fi|bootleg|rework|ver|version|edit|acapella|a cappella|unplugged|orchestra|synth|pitched|ringtone|bgm|0\.\dx|1\.\dx|originally performed|made famous|in the style)\b/g;
const CJK_MARKERS =
  /(翻唱|翻自|翻弹|二创|改编|鬼畜|混音|现场|演唱会|卡拉ok|伴奏|纯音乐|致敬|钢琴|吉他|古筝|二胡|唢呐|笛子|萨克斯|小提琴|口琴|电音|重混|串烧|dj版|教学|弹唱|清唱|阿卡贝拉|剧情版|念白|戏腔|纯享|群星|变速|升调|降调|慢速|加速|舞曲|环绕|3d|片段|铃声|女声版|男声版|童声|治愈版|温柔版|沧桑版|热播版|网红版|抖音|烟嗓)/g;
const FAKE_ARTIST_RE = /^(未知歌手|群星|华语群星|网络歌手|various artists|va|dj|unknown)$/;
const CREDIT_ORIGINAL_RE = /(?:[(（[【]\s*原唱|原唱\s*[:：\s])/;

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
  const titleNorm = norm(t.title);
  const albumNorm = norm(t.album ?? "");
  const artistNorm = norm(t.artist);
  const hay = `${titleNorm} ${albumNorm} ${artistNorm}`;
  const hits = new Set<string>();
  for (const m of hay.matchAll(ASCII_MARKERS)) hits.add(m[1]);
  for (const m of hay.matchAll(CJK_MARKERS)) hits.add(m[1]);
  // 标题或专辑中出现「(原唱: XXX)」几乎一定是翻唱标注原唱
  if (CREDIT_ORIGINAL_RE.test(titleNorm) || CREDIT_ORIGINAL_RE.test(albumNorm)) {
    hits.add("原唱标注");
  }
  if (FAKE_ARTIST_RE.test(artistNorm.trim())) {
    hits.add("非原唱歌手");
  }
  // 括号里的「xx版」或翻唱/伴奏/Live 视为改编；原版/专辑版/国语版等除外
  for (const m of titleNorm.matchAll(/[(（[【]([^)）\]】]{1,24})[)）\]】]/g)) {
    const c = m[1].trim();
    if (c.includes("原唱")) {
      hits.add(c);
      continue;
    }
    if (
      /版|翻|唱|奏|cover|live|dj|remix|ver/i.test(c) &&
      !/^(原版|专辑版|完整版|正式版|电影版|国语版|普通话版|录音室版|影视版|主题曲版|hi-?res)$/i.test(c)
    ) {
      hits.add(c);
    }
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

    return {
      t: { ...t, score },
      tk,
      ak,
      hits,
      score,
      titleScore,
      artistStrong: artistHit || (ak.length >= 2 && ak === qk),
      rel: titleScore > 0 || artistHit,
    };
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
  const metaOf = new Map<
    string,
    {
      score: number;
      titleScore: number;
      artistStrong: boolean;
      bestSrcRank: number;
      sources: number;
      rel: boolean;
    }
  >();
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
    const sources = new Set(arr.map((x) => x.t.source)).size;
    // 多源共识加分：多个独立音源都返回同一首歌+同一歌手时，更可能是正版原唱
    const groupScore = best.score + Math.min(28, (sources - 1) * 14);
    metaOf.set(primary.t.key, {
      score: groupScore,
      titleScore: Math.max(...arr.map((x) => x.titleScore)),
      artistStrong: arr.some((x) => x.artistStrong),
      bestSrcRank: Math.min(...arr.map((x) => x.t.srcRank ?? 99)),
      sources,
      rel: arr.some((x) => x.rel),
    });
    out.push({
      ...primary.t,
      cover: primary.t.cover ?? best.t.cover,
      album: primary.t.album ?? best.t.album,
      duration: primary.t.duration ?? best.t.duration,
      alts: alts.length ? alts : undefined,
      score: groupScore,
    });
  }

  out.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const relevant = out.filter((t) => metaOf.get(t.key)?.rel);
  if (relevant.length >= 5) {
    out.length = 0;
    out.push(...relevant);
  }

  // 原唱标记（宁缺毋滥，避免把翻唱标成原唱）：
  //   1. 排在第一位，完整可播，非 B站 等粗源
  //   2. 无任何版本/翻唱/伴奏/原唱标注/群星等标记
  //   3. 标题高度匹配，且满足以下之一：
  //      - 用户搜索词里命中了该歌手（artistStrong）
  //      - 多音源共识（>=2 个独立平台均返回同歌同歌手且源内排名靠前）
  //      - JOOX 自身第一名且标题精确匹配，同时不存在紧咬的其它第一名候选
  if (out[0]) {
    const t0 = out[0];
    const m0 = metaOf.get(t0.key);
    const h = versionHits(t0).filter((x) => !ql.includes(x));
    const m1 = out[1] ? metaOf.get(out[1].key) : undefined;
    const contested = m1 ? m1.bestSrcRank === 0 && m1.score >= (m0?.score ?? 0) - 10 : false;
    const jooxSoleLead =
      t0.source === "joox" && (t0.srcRank ?? 99) === 0 && (m0?.titleScore ?? 0) >= 50 && !contested;
    const multiSourceLead = (m0?.sources ?? 1) >= 2 && (m0?.bestSrcRank ?? 99) <= 1;

    if (
      m0?.rel &&
      !t0.rough &&
      t0.full !== false &&
      !h.length &&
      m0.score > 45 &&
      m0.titleScore >= 32 &&
      (m0.artistStrong || multiSourceLead || jooxSoleLead)
    ) {
      out[0] = { ...t0, original: true };
    }
  }
  return out;
}
