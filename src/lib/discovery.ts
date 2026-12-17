import { archiveRows, archiveStream } from "./archive";
import { cloudTracks, isCloudAudio } from "./cloud";
import { discoveryUrl, storefront, type DiscoveryId } from "./discoveryRequest";
import { fetchJson, isMobileShell } from "./net";
import { mapAudius, mapItunes, mapJamendo, type ItunesRow } from "./providers";
import { normalizeTrackDisplay } from "./rank";
import type { Track } from "./types";

interface QQRow {
  songmid: string;
  vid?: string;
  pubtime?: number;
  songname: string;
  singer?: { name: string }[];
  albummid?: string;
  albumname?: string;
  interval?: number;
}

interface DeezerRow {
  preview?: string;
  id: number;
  title: string;
  artist?: { name?: string };
  album?: { title?: string; cover_medium?: string };
  duration?: number;
}

interface HearRow {
  id: string;
  private: string;
  title: string;
  duration: string;
  user?: { username?: string };
  artwork_url?: string;
  permalink_url?: string;
  stream_url?: string;
}

interface CommonsPage {
  pageid: number;
  title: string;
  index: number;
  videoinfo?: {
    url: string;
    duration: number;
    extmetadata?: Record<string, { value: string }>;
  }[];
}

function clean(s?: string) {
  return (s ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

export function publicStream(source: "commons" | "hearthis", sid: string): string {
  if(source==="commons" && isCloudAudio(sid)) return sid;
  const url = new URL(sid);
  const allowed = source === "commons"
    ? url.hostname === "upload.wikimedia.org" && url.pathname.startsWith("/wikipedia/commons/")
    : ["hearthis.app", "hearthis.at"].includes(url.hostname) && url.pathname.endsWith("/listen/");
  if (!allowed || url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new Error("录音地址不可用");
  }
  return url.href;
}

function mapHearthis(r: HearRow): Track | null {
  if (!r.id || String(r.private) !== "0" || !r.title || !r.stream_url || !Number(r.duration)) return null;
  const sid = publicStream("hearthis", r.stream_url);
  return {
    key: "hearthis:" + r.id, source: "hearthis", sid, full: true,
    title: clean(r.title), artist: clean(r.user?.username) || "未知歌手",
    cover: r.artwork_url, pageUrl: r.permalink_url, duration: Number(r.duration),
  };
}

function mapCommons(r: CommonsPage): Track | null {
  const v = r.videoinfo?.[0];
  const m = v?.extmetadata;
  const license = clean(m?.LicenseShortName?.value);
  if (!v?.duration || !license || !/\.(ogg|oga|mp3|flac|wav|m4a)(\?|$)/i.test(v.url)) return null;
  return {
    key: "commons:" + r.pageid, source: "commons", sid: publicStream("commons", v.url), full: true,
    title: clean(m?.ObjectName?.value) || r.title.replace(/^File:|\.[a-z0-9]+$/gi, ""),
    artist: clean(m?.Artist?.value).slice(0, 160) || "作者见来源页",
    license, pageUrl: "https://commons.wikimedia.org/?curid=" + r.pageid,
    duration: Math.round(v.duration),
  };
}

function mapQQ(r: QQRow): Track | null {
  const artist = r.singer?.map((a) => clean(a.name)).join(", ");
  if (!artist || !r.songname || !/^[a-z0-9]+$/i.test(r.songmid ?? "")) return null;
  return {
    key: "qq:" + r.songmid, source: "qq", sid: r.songmid, full: false,
    title: clean(r.songname), artist, album: clean(r.albumname), duration: r.interval,
    cover: r.albummid ? "https://y.gtimg.cn/music/photo_new/T002R300x300M000" + r.albummid + ".jpg" : undefined,
    pageUrl: "https://y.qq.com/n/ryqq/songDetail/" + r.songmid,
    mvUrl: r.vid && /^[a-z0-9]{8,16}$/i.test(r.vid) ? "https://y.qq.com/n/ryqq/mv/" + r.vid : undefined,
    releaseYear: r.pubtime && r.pubtime > 0 ? new Date(r.pubtime * 1000).getUTCFullYear() : undefined,
  };
}

function mapDeezer(r: DeezerRow): Track | null {
  if (!r.id || !r.title || !r.artist?.name) return null;
  return {
    key: "deezer:" + r.id, source: "deezer", sid: String(r.id), full: false,
    title: r.title, artist: r.artist.name, album: r.album?.title, duration: r.duration,
    sample: /^https:\/\/[a-z0-9-]+-preview\.dzcdn\.net\/(?:api\/|track\/)/i.test(r.preview ?? "") ? r.preview : undefined,
    cover: r.album?.cover_medium, pageUrl: "https://www.deezer.com/track/" + r.id,
  };
}

function rows<T>(items: T[] | undefined, map: (row: T) => Track | null) {
  if (!Array.isArray(items)) throw new Error("平台未返回歌曲列表");
  return items.flatMap((row, srcRank) => {
    try {
      const track = map(row);
      return track?.title && track.artist ? [{ ...normalizeTrackDisplay(track), srcRank }] : [];
    } catch {
      // 单条录音格式异常不影响其余结果。
      return [];
    }
  });
}

export function mapDiscovery(source: DiscoveryId, q: string, data: unknown): Track[] {
  switch (source) {
    case "qq":
      return rows((data as {data?: {song?: {list: QQRow[]}}}).data?.song?.list, mapQQ);
    case "itunes":
      return rows((data as {results: ItunesRow[]}).results, (r) => mapItunes(r, storefront(q)));
    case "deezer":
      return rows((data as {data: DeezerRow[]}).data, mapDeezer);
    case "archive": return archiveRows(data);
    case "hearthis":
      return rows(data as HearRow[], mapHearthis);
    case "commons": {
      const response = data as {error?: unknown; query?: {pages: CommonsPage[]}};
      if (response.error) throw new Error("维基共享暂不可用");
      return rows(response.query?.pages.sort((a, b) => a.index - b.index) ?? [], mapCommons);
    }
    case "audius":
      return rows((data as {data: Parameters<typeof mapAudius>[0][]}).data, mapAudius);
    case "jamendo":
      return rows((data as {results: Parameters<typeof mapJamendo>[0][]}).results, mapJamendo);
  }
}

export async function searchDiscovery(source: DiscoveryId, q: string) {
  const builtIn = source === "commons" ? cloudTracks(q) : [];
  const mobile = isMobileShell();
  const url = mobile ? discoveryUrl(source, q) : "/api/discovery?" + new URLSearchParams({ source, q });
  const data = await fetchJson(url, {
    local: !mobile, timeout: 9000,
    headers: mobile ? { "user-agent": "TraceMusic/0.3 (https://github.com/ioooo0204/trace-music)" } : {},
  }).catch((e) => { if(builtIn.length) return {}; throw e; });
  if(source==="archive") {
    const tracks=archiveRows(data).slice(0,4);
    const valid=await Promise.all(tracks.map(t=>archiveStream(t.sid).then(()=>true,()=>false)));
    return tracks.filter((_,i)=>valid[i]);
  }
  try { return [...builtIn,...mapDiscovery(source, q, data)]; }
  catch(e) { if(builtIn.length) return builtIn; throw e; }
}
