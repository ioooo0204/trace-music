import { fetchJson, isMobileShell } from "./net";
import { normalizeTrackDisplay } from "./rank";
import type { SourceId, Track } from "./types";

/**
 * 音源数据映射层：把各平台返回的原始结构转成统一的 Track。
 *
 * 实测结论（2026-12-09）：
 *  - JOOX 公开曲目返回 play_url_list，CORS `*`，206 分片
 *  - 酷我 antiserver 可用，返回 302 到 mp3 直链
 *  - B站 走 wbi 签名 search -> pagelist -> playurl，取 dash.audio，CDN 偶发 403，需轮询 backupUrl
 *  - Audius / Jamendo 公开 API，CORS `*`
 *
 * 网络请求统一走 net.ts（桌面本地服务 / 手机 plugin-http）。
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

export async function getJson<T>(url: string, _init?: RequestInit, timeout = 12000): Promise<T> {
  return await fetchJson<T>(url, { headers: { "user-agent": UA }, timeout });
}

const popFromCount = (n: number | undefined, max: number) =>
  Math.max(0, Math.min(1, Math.log10((n ?? 0) + 1) / max));

// ---------------- JOOX ----------------
// 签名算法来自 musicdl：md5(SALT + 按插入顺序的 k=v&k=v)，值用 encodeURIComponent + !'()* 转义
// 浏览器端用 Web Crypto 无法同步做 md5，因此 JOOX 的搜索与解析都走本地服务（server/joox.ts）。

interface JooxTrack {
  id: string;
  name: string;
  album_name?: string;
  artist_list?: { id: string; name: string }[];
  play_duration?: number;
  images?: { width: number; height: number; url: string }[];
  vip_flag?: number;
  is_playable?: boolean;
}

export function mapJoox(t: JooxTrack, rankIndex = 0): Track | null {
  if (!t?.id || !t.name || t.is_playable === false || t.vip_flag === 1) return null;
  const cover = t.images?.find((i) => i.width >= 300)?.url ?? t.images?.[0]?.url;
  return normalizeTrackDisplay({
    key: `joox:${t.id}`,
    title: t.name,
    artist: (t.artist_list ?? []).map((a) => a.name).join(", ") || "未知歌手",
    album: t.album_name,
    cover,
    duration: t.play_duration,
    source: "joox",
    sid: t.id,
    full: true,
    // 源内排名即热度：JOOX 自身按相关度排序，第 1 条最可信
    popularity: Math.max(0.15, 1 - rankIndex * 0.055),
    srcRank: rankIndex,
  });
}

// ---------------- 酷我 ----------------
interface KuwoRow {
  MUSICRID?: string;
  SONGNAME?: string;
  ARTIST?: string;
  ALBUM?: string;
  DURATION?: string;
  web_albumpic_short?: string;
}

/** 酷我返回的是非法 JSON（单引号 + &nbsp;），需要预处理 */
export function parseKuwoPayload(raw: string): KuwoRow[] {
  const txt = raw.replace(/\\+'/g, "’").replace(/'/g, '"').replace(/&nbsp;/g, " ").replace(/&apos;|&#39;/g, "'");
  const out: KuwoRow[] = [];
  for (const block of txt.split(/\{/)) {
    if (!block.includes("MUSICRID") || /"ONLINE":"0"|"PAY":"[1-9]/.test(block)) continue;
    const id = /"MUSICRID":"MUSIC_(\d+)"/.exec(block)?.[1];
    if (!id) continue;
    out.push({
      MUSICRID: id,
      SONGNAME: /"SONGNAME":"([^"]*)"/.exec(block)?.[1],
      ARTIST: /"ARTIST":"([^"]*)"/.exec(block)?.[1],
      ALBUM: /"ALBUM":"([^"]*)"/.exec(block)?.[1],
      DURATION: /"DURATION":"([^"]*)"/.exec(block)?.[1],
      web_albumpic_short: /"web_albumpic_short":"([^"]*)"/.exec(block)?.[1],
    });
  }
  return out;
}

export function mapKuwo(r: KuwoRow): Track | null {
  if (!r.MUSICRID || !r.SONGNAME) return null;
  const artist = (r.ARTIST ?? "").replace(/\\+u0026/g, " & ").replace(/&amp;/g, "&");
  return normalizeTrackDisplay({
    key: `kuwo:${r.MUSICRID}`,
    title: r.SONGNAME,
    artist: artist || "未知歌手",
    album: r.ALBUM || undefined,
    cover: r.web_albumpic_short ? `https://img1.kuwo.cn/star/albumcover/${r.web_albumpic_short}` : undefined,
    duration: r.DURATION ? Number(r.DURATION) : undefined,
    source: "kuwo",
    sid: r.MUSICRID,
    full: true,
    popularity: 0.4,
  });
}

// ---------------- B站 ----------------
export function mapBili(v: {
  bvid: string;
  title: string;
  author: string;
  duration: string;
  pic: string;
}): Track | null {
  if (!v.bvid || !v.title) return null;
  const title = v.title.replace(/<[^>]+>/g, "");
  const duration = v.duration?.split(":").reduce((n, part) => n * 60 + Number(part), 0);
  return normalizeTrackDisplay({
    key: `bili:${v.bvid}`,
    title,
    artist: v.author,
    cover: v.pic?.startsWith("//") ? `https:${v.pic}` : v.pic,
    duration: Number.isFinite(duration) ? duration : undefined,
    source: "bili",
    sid: v.bvid,
    full: true,
    rough: true,
    qualities: [
      { id: "30280", label: "高品质", detail: "AAC 192k" },
      { id: "30232", label: "标准", detail: "AAC 132k" },
      { id: "30216", label: "流畅", detail: "AAC 64k" },
    ],
    popularity: 0.3,
  });
}

// ---------------- Apple Music / iTunes ----------------
export interface ItunesRow {
  trackId?: number;
  kind?: string;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackViewUrl?: string;
  trackTimeMillis?: number;
}

export function mapItunes(r: ItunesRow, cc: string, popularity = 0.4): Track | null {
  if (!r.trackId || !r.trackName) return null;
  const track: Track = {
    key: `itunes:${cc}_${r.trackId}`,
    title: r.trackName,
    artist: r.artistName ?? "未知歌手",
    album: r.collectionName,
    cover: r.artworkUrl100?.replace(/\/\d+x\d+bb\./, "/600x600bb."),
    duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : undefined,
    source: "itunes",
    sid: `${cc}_${r.trackId}`,
    full: false,
    pageUrl: r.trackViewUrl,
    sample: r.previewUrl && /^https:\/\/(?:[a-z0-9.-]+\.mzstatic\.com|audio-ssl\.itunes\.apple\.com)\//i.test(r.previewUrl) ? r.previewUrl : undefined,
    popularity,
  };
  // 日韩区保留原有文字（避免日文汉字被转成简体），其余中文/港台区转简体
  return cc === "jp" || cc === "kr" ? track : normalizeTrackDisplay(track);
}

// ---------------- Audius ----------------
interface AudiusTrack {
  id: string;
  title: string;
  duration?: number;
  play_count?: number;
  is_streamable?: boolean;
  user?: { name?: string };
  artwork?: Record<string, string> | null;
}

export function mapAudius(t: AudiusTrack): Track | null {
  if (!t?.id || !t.title || t.is_streamable === false) return null;
  return normalizeTrackDisplay({
    key: `audius:${t.id}`,
    title: t.title,
    artist: t.user?.name ?? "Audius Artist",
    cover: t.artwork?.["480x480"] ?? t.artwork?.["150x150"],
    duration: t.duration,
    source: "audius",
    sid: t.id,
    full: true,
    popularity: popFromCount(t.play_count, 6.5),
  });
}

// ---------------- Jamendo ----------------
interface JamendoTrack {
  id: string;
  name: string;
  duration?: number;
  artist_name?: string;
  album_name?: string;
  image?: string;
  album_image?: string;
  audiodownload_allowed?: boolean;
  audio?: string;
  audiodownload?: string;
}

export function mapJamendo(t: JamendoTrack): Track {
  return normalizeTrackDisplay({
    key: `jamendo:${t.id}`,
    title: t.name,
    artist: t.artist_name ?? "Jamendo Artist",
    album: t.album_name,
    cover: (t.album_image || t.image || "").replace("width=300", "width=500") || undefined,
    duration: t.duration,
    source: "jamendo",
    sid: t.id,
    full: true,
    qualities: t.audiodownload_allowed
      ? [
          { id: "flac", label: "无损", detail: "FLAC" },
          { id: "mp32", label: "高品质", detail: "MP3 VBR" },
          { id: "mp31", label: "标准", detail: "MP3 96k" },
        ]
      : [
          { id: "mp32", label: "高品质", detail: "MP3 VBR" },
          { id: "mp31", label: "标准", detail: "MP3 96k" },
        ],
    popularity: 0.3,
  });
}

// ---------------- 网易云 ----------------
interface NeteaseRow {
  id: number;
  name: string;
  ar?: { id: number; name: string }[];
  al?: { id: number; name?: string; picUrl?: string };
  dt?: number;
  fee?: number;
  privilege?: { st?: number; pl?: number };
  noCopyrightRcmd?: unknown;
}

export function mapNetease(s: NeteaseRow, rankIndex = 0): Track | null {
  if (!s?.id || !s.name) return null;
  // fee: 0 免费 / 8 低音质免费（可完整播），1 VIP / 4 付费专辑过滤掉
  if (s.fee !== 0 && s.fee !== 8) return null;
  if ((s.privilege?.st ?? 0) < 0 || s.privilege?.pl === 0 || s.noCopyrightRcmd) return null;
  const cover = s.al?.picUrl ? s.al.picUrl.replace(/^http:\/\//, "https://") : undefined;
  return normalizeTrackDisplay({
    key: `netease:${s.id}`,
    title: s.name,
    artist: (s.ar ?? []).map((a) => a.name).join(", ") || "未知歌手",
    album: s.al?.name || undefined,
    cover,
    duration: s.dt ? Math.round(s.dt / 1000) : undefined,
    source: "netease",
    sid: String(s.id),
    full: true,
    qualities: [{ id: "128", label: "标准", detail: "MP3" }],
    popularity: Math.max(0.15, 1 - rankIndex * 0.055),
    srcRank: rankIndex,
  });
}

// ---------------- 酷狗 ----------------
interface KugouRow {
  FileHash?: string;
  HQFileHash?: string;
  SongName?: string;
  SingerName?: string;
  AlbumName?: string;
  Duration?: number;
  Price?: number;
  HQPrice?: number;
  HQPrivilege?: number;
  Grp?: KugouRow[];
  IsOriginal?: number;
  PublishDate?: string;
  MixSongID?: string | number;
  Privilege?: number;
  Image?: string;
}

export function mapKugou(r: KugouRow, rankIndex = 0): Track | null {
  if (!r?.FileHash || !r.SongName) return null;
  // 只保留免费且可完整播放的曲目
  if (r.Price !== 0 || r.Privilege !== 0) return null;
  const sid = r.HQPrice === 0 && r.HQPrivilege === 0 && r.HQFileHash ? r.HQFileHash : r.FileHash;
  const cover = r.Image ? r.Image.replace("{size}", "400").replace(/^http:\/\//, "https://") : undefined;
  const artist = (r.SingerName ?? "").replace(/、/g, ", ") || "未知歌手";
  return normalizeTrackDisplay({
    key: `kugou:${sid}`,
    title: r.SongName,
    artist,
    album: r.AlbumName || undefined,
    cover,
    duration: r.Duration,
    source: "kugou",
    originalCredit: r.IsOriginal === 1,
    releaseYear: releaseYear(r.PublishDate),
    sid,
    full: true,
    qualities: [{ id: "128", label: "标准", detail: "MP3" }],
    popularity: Math.max(0.15, 1 - rankIndex * 0.055),
    srcRank: rankIndex,
  });
}

function releaseYear(date?: string) {
  const year = Number(date?.slice(0, 4));
  return year >= 1900 && year <= new Date().getFullYear() ? year : undefined;
}

/** 搜索结果会把同一录音的不同发行版本折叠在 Grp 里。每条独立检查权限。 */
export function mapKugouResults(items: KugouRow[]): Track[] {
  const out: Track[] = [];
  items.forEach((row, index) => {
    if (!row?.SongName) return;
    const main = mapKugou(row, index);
    if (main) out.push(main);
    else if (row.IsOriginal === 1 && row.MixSongID && row.SingerName) {
      // 受限发行仅用于核对署名，不保留播放哈希，也不进入候选播放列表。
      out.push(normalizeTrackDisplay({
        key: "kugou:credit:" + row.MixSongID, sid: "", full: false, source: "kugou",
        title: row.SongName, artist: row.SingerName.replace(/、/g, ", "), album: row.AlbumName,
        duration: row.Duration, originalCredit: true, releaseYear: releaseYear(row.PublishDate), srcRank: index,
        cover: row.Image?.replace("{size}", "400").replace(/^http:/, "https:"),
      }));
    }
    if (Array.isArray(row.Grp)) {
      for (const release of row.Grp) {
        const t = mapKugou(release, index);
        if (t) out.push(t);
      }
    }
  });
  return out;
}

export const ALL_SOURCES: SourceId[] = [ "netease", "kugou", "kuwo", "bili", "audius", "jamendo", "hearthis", "archive", "commons", "qq", "itunes", "deezer"];

/**
 * 某平台不支持、需要按端屏蔽的音源。
 *
 * B站 对请求来源做设备指纹校验，手机端 plugin-http 直连固定 403（桌面端走
 * 本地服务才能过）。这里集中定义一次，设置页的禁用态和搜索时的过滤都读它，
 * 避免两边各写一份 `id === "bili" && isMobileShell()` 而慢慢走样。
 */
export function isSourceBlocked(id: SourceId): boolean {
  return id === "joox" || (id === "bili" && isMobileShell());
}

/** 当前端可用的音源列表（设置页「全选」和初始化都用它，避免把不可用的源塞回去） */
export function availableSources(): SourceId[] {
  return ALL_SOURCES.filter((id) => !isSourceBlocked(id));
}

export const SOURCE_META: Record<SourceId, { name: string; desc: string; rough?: boolean; catalog?: boolean }> = {
  joox: { name: "JOOX", desc: "华语与港台 · 公开可播曲目" },
  netease: { name: "网易云", desc: "华语/独立 · 免费曲库含歌词" },
  kugou: { name: "酷狗", desc: "华语流行 · 免费直链" },
  kuwo: { name: "酷我", desc: "华语补充" },
  bili: { name: "B站", desc: "长尾补充 · 音质一般", rough: true },
  audius: { name: "Audius", desc: "国际独立音乐 · 完整播放" },
  jamendo: { name: "Jamendo", desc: "CC 授权音乐 · 含无损" },
  hearthis: { name: "hearthis.at", desc: "独立音乐与 DJ 公开录音" },
  archive: { name: "Internet Archive", desc: "开放 MP3 · 启用后搜索，取消原唱筛选可播放", rough: true },
  commons: { name: "维基共享", desc: "古典与开放授权录音" },
  qq: { name: "QQ 音乐", desc: "华语发行信息与歌手核对", catalog: true },
  itunes: { name: "Apple Music", desc: "多地区发行信息与榜单", catalog: true },
  deezer: { name: "Deezer", desc: "国际发行信息与歌手核对", catalog: true },
};

export function isQualitySupported(quality?: string): boolean {
  return quality != null && quality !== "auto";
}
