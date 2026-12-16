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

const ASCII_MARKERS =
  /\b(cover|covered|remix|live|demo|first take|concert|re-recorded|karaoke|instrumental|tribute|acoustic|sped up|slowed|8d|nightcore|reverb|piano|dj|mashup|lofi|lo-fi|bootleg|rework|ver|version|edit|acapella|a cappella|unplugged|orchestra|synth|pitched|ringtone|bgm|0\.\dx|1\.\dx|originally performed|made famous|in the style)\b/g;
const CJK_MARKERS =
  /(女声|男声|翻唱|翻录|重制版|重录版|试听版|翻自|翻弹|二创|改编|鬼畜|混音|现场|演唱会|卡拉ok|伴奏|纯音乐|致敬|钢琴|吉他|古筝|二胡|唢呐|笛子|萨克斯|小提琴|口琴|电音|重混|串烧|dj版|教学|弹唱|清唱|阿卡贝拉|剧情版|念白|戏腔|纯享|群星|变速|升调|降调|慢速|加速|舞曲|环绕|3d|片段|铃声|女声版|男声版|童声|治愈版|温柔版|沧桑版|热播版|网红版|抖音|烟嗓)/g;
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
  return a.split(/\s*(?:,|&|\bfeat\.?\s+|\bft\.?\s+|\/|、|;|×|\sx\s|\sand\s|与)\s*/i)[0] ?? a;
}

/** 从翻唱的括号署名生成检索词，署名本身不作为原唱证据。 */
export function originalQuery(track: Track): string {
  const title = track.title.normalize("NFKC");
  const credit = /[(【[]\s*(?:原唱|翻自|cover\b)\s*[:：]?\s*([^）)】\]]+)/i.exec(title)?.[1];
  const name = title.replace(/\(.*?\)|\[.*?\]|【.*?】/g, " ").split(/\s+-\s+/)[0].trim();
  return [name || title, credit?.trim()].filter(Boolean).join(" ");
}

export function versionHits(t: Track): string[] {
  const titleNorm = norm(t.title);
  const albumNorm = norm(t.album ?? "").replace(/\b(deluxe|expanded|anniversary) version\b/g, "");
  const artistNorm = norm(t.artist);
  const hay = `${titleNorm} ${albumNorm} ${artistNorm}`;
  const hits = new Set<string>();
  for (const m of hay.matchAll(ASCII_MARKERS)) hits.add(m[1]);
  for (const m of hay.matchAll(CJK_MARKERS)) hits.add(m[1]);
  if (/\bai\s*(?:cover|voice|翻唱|版)|ai[生成换声]|仿唱|模仿|降速|加快版|伴唱|消音版|重编版/i.test(hay)) hits.add("改编");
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
  if (!CJK_RE.test(q) || KANA_RE.test(q)) return out; // 纯英文/数字不需要繁简转换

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

// 不同平台有时会附带译名、艺名或影视出处。仅清理明确的非版本说明。
function artistName(name: string): string {
  return norm(toSimpDisplay(name)).replace(/^邓寓君\s*\(等什么君\)$/, "等什么君").replace(/^g\.?e\.?m\.?\s*邓紫棋$/, "邓紫棋")
    .replace(/^([a-z0-9 ._-]+)\s*\([ぁ-ヿ]+\)$/i, "$1").trim();
}

export function recordingTitle(name: string): string {
  const title = name.normalize("NFKC");
  if (/live|remix|cover|伴奏|翻唱|现场|版|重录|demo/i.test(title)) return title;
  return title.replace(/\s*\([^()]*?(?:主题曲|片尾曲|插曲|片头曲)\)$/, "")
    .replace(/([ぁ-ヿ][^()]*)\s*\([一-鿿]+\)$/, "$1").trim();
}

/** 保留所有演唱者及版本名。避免合唱、同名翻唱和不同场次互相换源。 */
export function recordingKey(t: Track): string {
  const artist = artistName(t.artist).split(/\s*[,、;&]\s*/).map(letters).filter(Boolean).join("|");
  const title = letters(recordingTitle(t.title));
  if (!artist || !title || FAKE_ARTIST_RE.test(norm(t.artist).trim()) || t.rough ||
      t.source === "commons" || t.source === "hearthis") return t.key;
  const markers = versionHits(t).sort().join(",");
  return JSON.stringify([title, artist, markers]);
}

/** 仅用于手动筛选。现场版等必须单独显示，不能用来自动换源。 */
export function samePerformerVersion(a: Track, b: Track): boolean {
  const artist = letters(artistName(primaryArtist(a.artist)));
  const title = baseTitle(a.title);
  return !!artist && !!title && !a.rough && !b.rough && title === baseTitle(b.title) &&
    artist === letters(artistName(primaryArtist(b.artist)));
}

function closeDuration(a: Track, b: Track): boolean {
  return !a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 6;
}

export function sameRecording(a: Track, b: Track): boolean {
  return recordingKey(a) === recordingKey(b) && closeDuration(a, b);
}

export interface Ranked {
  tracks: Track[];
  catalog: Track[];
}

export function rankResults(tracks: Track[], query: string): Ranked {
  const ql = norm(query).trim();
  const qk = letters(query);
  const seen = new Set<string>();
  const groups = new Map<string, Track[][]>();
  for (const t of tracks) {
    if (seen.has(t.key) || t.playable === false) continue;
    seen.add(t.key);
    const key = recordingKey(t);
    const buckets = groups.get(key) ?? [];
    let group = buckets.find((g) => g.every((x) => closeDuration(x, t)));
    if (!group) {
      group = [];
      buckets.push(group);
      groups.set(key, buckets);
    }
    group.push(t);
  }

  // 署名可以支持同名同歌手的另一版发行，但不允许把不同长度的音频互相替换。
  const credits = new Set(tracks.filter((t) => t.originalCredit && t.srcRank === 0 &&
    !versionHits(t).length).map(recordingKey));
  const scored = [...groups.values()].flat().map((group) => {
    const weight = (t: Track) => Math.max(0, 26 - (t.srcRank ?? 12) * 1.8) +
      (t.popularity ?? 0.3) * 10 - (t.rough ? 10 : 0);
    group.sort((a, b) => weight(b) - weight(a));
    const full = group.filter((t) => t.full);
    const releases = group.filter((t) => !t.full);
    const primary = full[0] ?? releases[0];
    const tk = baseTitle(primary.title);
    const ak = letters(artistName(primaryArtist(primary.artist)));
    const artistHit = ak.length >= 2 && qk.includes(ak);
    const titleQuery = artistHit ? qk.replace(ak, "") : qk;
    const exact = !!tk && (tk === titleQuery || tk === qk || letters(primary.title) === titleQuery);
    const partial = titleQuery && tk && (tk.includes(titleQuery) || (tk.length >= 2 && titleQuery.includes(tk)));
    const hits = versionHits(primary);
    const penalty = hits.filter((h) => !ql.includes(h)).length * 48;
    const support = [...new Set(group.filter((t) => !t.rough && (t.srcRank ?? 99) < 4).map((t) => t.source))];
    const credit = group.find((x) => x.originalCredit && (x.srcRank ?? 99) < 4);
    const backed = support.length >= 2 && (credit || releases.some((x) => support.includes(x.source)));
    const creditBonus = !hits.length && credits.has(recordingKey(primary))
      ? (credit ? 42 : 20) : credit && !hits.length ? 22 : 0;
    const score = weight(group[0]) + (exact ? 65 : partial ? 23 : 0) +
      (artistHit ? 46 : 0) + (ak === qk ? 26 : 0) + (backed ? 36 : 0) + creditBonus +
      Math.min(20, Math.max(0, support.length - 1) * 10) - Math.min(100, penalty);
    const candidate = exact && backed && !hits.length && (group.some((x) => x.srcRank === 0) || creditBonus === 20);
    const alts = full.slice(1).map(({ source, sid, full, qualities }) => ({ source, sid, full, qualities }));
    for (const alt of primary.alts ?? []) {
      if (alt.full && alt.sid && (alt.source !== primary.source || alt.sid !== primary.sid) &&
          !alts.some(c => c.sid === alt.sid && c.source === alt.source)) alts.push({ ...alt, qualities: alt.qualities });
    }
    const result: Track = {
      ...primary, score, original: false, evidence: support, variant: hits.length > 0,
      releaseYear: credit?.releaseYear ?? group.find((x) => x.releaseYear)?.releaseYear,
      mvUrl: group.find((x) => x.mvUrl)?.mvUrl,
      cover: primary.cover || group.find((t) => t.cover)?.cover,
      album: primary.album || group.find((t) => t.album)?.album,
      duration: primary.duration || group.find((t) => t.duration)?.duration,
      alts: alts.length ? alts : undefined,
    };
    return { result, releases, candidate, exact, artistHit, relevant: exact || partial || artistHit, score, ak, tk };
  }).sort((a, b) => b.score - a.score);

  // 先在全曲与发行目录中共同判断。如果领先的是仅有发行页的录音，不能把标记转给翻唱。
  const lead = scored[0];
  if (lead?.candidate && !scored.some((x) => x.ak !== lead.ak && x.tk === lead.tk &&
      x.score >= lead.score - 12 && (x.result.evidence?.length ?? 0) >= 2)) {
    lead.result.original = true;
  }
  const specific = scored.find((x) => x.exact && x.artistHit && x.tk !== qk);
  const relevant = scored.filter((x) => specific ? x.tk === specific.tk && x.artistHit : x.relevant);
  const visible = specific || relevant.some((x) => x.result.full) ? relevant : scored;
  const catalog = (relevant.length ? relevant : scored).filter((x) => x.releases.length)
    .map(({ result, releases }) => ({
      ...(releases.find((t) => t.pageUrl) ?? releases[0]), original: result.original, evidence: result.evidence, score: result.score,
      title: result.title, artist: result.artist, releaseYear: result.releaseYear, mvUrl: result.mvUrl,
      playable: result.full,
    }));
  return { tracks: visible.filter((x) => x.result.full).map((x) => x.result), catalog };
}
