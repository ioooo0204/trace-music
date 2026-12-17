import { archiveStream } from "./archive";
import { truncatedAudio } from "./playback";
import {
  biliAudioDirect,
  jooxTrackDirect,
  kugouUrlDirect,
  kuwoUrlDirect,
  neteaseLyricDirect,
  neteaseUrlDirect,
} from "./direct";
import { decodeBase64Utf8, parseLrc, type Lyrics } from "./lyrics";
import { fetchAudioBlobUrl, fetchJson, isMobileShell } from "./net";
import { BILI_HEADERS } from "./platform";
import { publicStream } from "./discovery";
import { JAMENDO_CLIENT_ID } from "./discoveryRequest";
import { getJson } from "./providers";
import { letters, norm, primaryArtist } from "./rank";
import type { SourceId, Track } from "./types";

export interface Resolved {
  url: string;
  quality?: string;
}

/*
 * 命名注意：不能叫 useDirect。
 *
 * 它只是个判断环境的普通函数，不是 React Hook。叫 useXxx 会被
 * react-hooks/rules-of-hooks 当成 Hook 校验，在 fetchLyrics / resolveUrl
 * 这类非组件函数里调用直接报 error（npm run lint 挂掉）。
 */
const isDirectMode = () => isMobileShell();

// ---- 歌词缓存：同一首歌不重复拉 ----
const lyricCache = new Map<string, Lyrics>();

/**
 * 取歌词。
 *
 * 优先级：
 *  1. JOOX 的 lrc_content（base64 标准 LRC，实测 3400 字符 / 1388 字节 UTF-8）
 *  2. LRCLIB 公开接口（按歌名+歌手查，覆盖非 JOOX 源）
 *  3. 都没有返回 null，UI 显示「暂无歌词」
 */
/**
 * 清洗歌名/歌手，提高匹配率。
 *
 * 榜单里的名字常带这些噪音，LRCLIB 里存的是干净版本：
 *   눈이 오잔아(feat. 허이즈)  →  눈이 오잔아
 *   晴天 (Live)               →  晴天
 *   晴天 - Single             →  晴天
 */
function cleanName(s: string): string {
  return s
    .replace(/[（(][^)）]*[)）]/g, " ") // 去括号内容
    .replace(/\s*[-–—]\s*(Single|EP|Live|Remaster(ed)?|Deluxe|Version).*$/i, "")
    .replace(/\b(feat\.?|ft\.?|featuring)\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 繁→简：复用 rank.ts 的 opencc 转换，别手写映射表（漏字就会匹配失败） */
const toSimplified = (s: string) => norm(s);

/**
 * 取歌词。
 *
 * 优先级（逐级降级，任一级命中即返回）：
 *  1. JOOX 原生 lrc_content（base64 标准 LRC，带时间轴，质量最好）
 *  2. LRCLIB /api/get 精确匹配（歌名 + 歌手 + 专辑 + 时长）
 *  3. LRCLIB /api/search 模糊搜索，本地按标题相似度挑最佳
 *
 * 未匹配到整首音源的目录项不加载歌词。
 */
export async function fetchLyrics(t: Track): Promise<Lyrics | null> {
  if (!t.full) return null;
  const cacheKey = t.source + ":" + t.sid;
  const cached = lyricCache.get(cacheKey);
  if (cached) return cached;
  const save = (l: Lyrics) => {
    if (lyricCache.size >= 100) lyricCache.delete(lyricCache.keys().next().value!);
    lyricCache.set(cacheKey, l);
    return l;
  };

  // ---- 1. JOOX 原生歌词 ----
  const jooxSid = t.source === "joox" ? t.sid : t.alts?.find((a) => a.source === "joox")?.sid;
  if (jooxSid) {
    try {
      const detail = isDirectMode()
        ? await jooxTrackDirect(jooxSid)
        : await fetchJson<{ lyric: string | null }>(`/api/joox/track?sid=${encodeURIComponent(jooxSid)}`, {
            local: true,
            timeout: 20000,
          });
      const b64 = "lyric" in detail ? detail.lyric : detail.lrc_content;
      if (b64) {
        const parsed = parseLrc(decodeBase64Utf8(b64));
        if (!parsed.empty) return save(parsed);
      }
    } catch {
      /* 落到网易云 / LRCLIB */
    }
  }

  // ---- 1.5 网易云原生歌词 ----
  const neSid = t.source === "netease" ? t.sid : t.alts?.find((a) => a.source === "netease")?.sid;
  if (neSid) {
    try {
      const raw = isDirectMode()
        ? await neteaseLyricDirect(neSid)
        : (await fetchJson<{ lyric: string | null }>(`/api/netease/lyric?sid=${encodeURIComponent(neSid)}`, { local: true })).lyric;
      if (raw) {
        const parsed = parseLrc(raw);
        if (!parsed.empty) return save(parsed);
      }
    } catch {
      /* 落到 LRCLIB */
    }
  }

  const title = cleanName(t.title);
  const artist = cleanName(t.artist);

  // ---- 2. LRCLIB 精确匹配 ----
  const pairs = [[t.title, t.artist]];
  if (title !== t.title || artist !== t.artist) pairs.push([title, artist]);
  for (const [tt, ar] of pairs) {
    if (!tt || !ar) continue;
    try {
      const q = new URLSearchParams({ track_name: tt, artist_name: ar });
      if (t.album) q.set("album_name", cleanName(t.album));
      if (t.duration) q.set("duration", String(Math.round(t.duration)));
      const d = await getJson<{ syncedLyrics?: string; plainLyrics?: string }>(
        `https://lrclib.net/api/get?${q}`,
      );
      const raw = d.syncedLyrics || d.plainLyrics;
      if (raw) {
        const parsed = parseLrc(raw);
        if (!parsed.empty) return save(parsed);
      }
    } catch {
      /* 换下一个写法 */
    }
  }

  // ---- 3. LRCLIB 模糊搜索 ----
  const queries = [
    `${title} ${artist}`,
    `${toSimplified(title)} ${toSimplified(artist)}`,
    title,
  ].filter((x) => x.trim().length > 1);

  for (const q of new Set(queries)) {
    try {
      const list = await getJson<
        { trackName?: string; artistName?: string; duration?: number; syncedLyrics?: string; plainLyrics?: string }[]
      >(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
      if (!Array.isArray(list) || !list.length) continue;

      const want = letters(title);
      const singer = letters(primaryArtist(artist));
      const hit = list.find((x) => want && singer && letters(cleanName(x.trackName ?? "")) === want &&
        letters(primaryArtist(x.artistName ?? "")) === singer &&
        (!t.duration || !x.duration || Math.abs(t.duration - x.duration) <= 6) &&
        (x.syncedLyrics || x.plainLyrics));
      const raw = hit?.syncedLyrics || hit?.plainLyrics;
      if (raw) {
        const parsed = parseLrc(raw);
        if (!parsed.empty) return save(parsed);
      }
    } catch {
      /* 换下一个查询 */
    }
  }

  return null;
}

/**
 * 解析播放地址。失败抛错，由播放器决定「重试 / 换源 / 跳过」。
 *
 * 桌面走本地服务，手机走直连（Tauri plugin-http 绕 CORS）。
 */
export async function resolveUrl(source: SourceId, sid: string, quality?: string, expected?: number): Promise<Resolved> {
  switch (source) {
    case "joox": {
      const detail = isDirectMode()
        ? await jooxTrackDirect(sid).then((t) => ({ urls: t.play_url_list, duration: t.play_duration }))
        : await fetchJson<{ urls: string[]; duration?: number }>('/api/joox/track?sid='+encodeURIComponent(sid), { local: true });
      if (detail.duration && truncatedAudio(expected, detail.duration)) throw new Error("JOOX 只提供试听片段");
      const url = detail.urls?.[0];
      if (!url) throw new Error("JOOX 无可用地址");
      // JOOX 返回的 URL 里 &amp; 需要还原
      return { url: url.replace(/&amp;/g, "&") };
    }
    case "kuwo": {
      const url = isDirectMode()
        ? await kuwoUrlDirect(sid)
        : (await fetchJson<{ url: string | null }>(`/api/kuwo/url?sid=${encodeURIComponent(sid)}`, { local: true })).url;
      if (!url) throw new Error("酷我无可用地址");
      return { url };
    }
    case "netease": {
      const url = isDirectMode()
        ? await neteaseUrlDirect(sid)
        : (await fetchJson<{ url: string | null }>(`/api/netease/url?sid=${encodeURIComponent(sid)}`, { local: true })).url;
      if (!url) throw new Error("网易云无可用地址");
      return { url };
    }
    case "kugou": {
      const url = isDirectMode()
        ? await kugouUrlDirect(sid)
        : (await fetchJson<{ url: string | null }>(`/api/kugou/url?sid=${encodeURIComponent(sid)}`, { local: true })).url;
      if (!url) throw new Error("酷狗无可用地址");
      return { url };
    }
    case "bili": {
      if (isDirectMode()) {
        const r = await biliAudioDirect(sid, quality);
        if (!r) throw new Error("B站无可用地址");
        if (r.needsReferer && r.referer) {
          /*
           * 该节点强制校验 Referer，<audio> 发不出来会 403。
           * 用 plugin-http（能带任意头）把音频取成 blob 再播。
           * 实测约 2MB/首，首次会等 1~3 秒。
           */
          const blobUrl = await fetchAudioBlobUrl(r.url, {
            "user-agent": BILI_HEADERS["user-agent"],
            referer: r.referer,
          });
          return { url: blobUrl };
        }
        return { url: r.url };
      }
      const qs = new URLSearchParams({ sid });
      if (quality) qs.set("quality", quality);
      const d = await fetchJson<{ url: string | null }>(`/api/bili/url?${qs}`, { local: true });
      if (!d.url) throw new Error("B站无可用地址");
      return { url: d.url };
    }
    case "archive": return {url: await archiveStream(sid)};
    case "hearthis":
    case "commons":
      return { url: publicStream(source, sid) };
    case "audius":
      return { url: `https://api.audius.co/v1/tracks/${encodeURIComponent(sid)}/stream?app_name=TraceMusic` };
    case "itunes":
    case "qq":
    case "deezer":
      throw new Error("发行目录仅用于匹配整首音源");
    case "jamendo": {
      const fmt = quality === "flac" || quality === "mp31" ? quality : "mp32";
      const d = await getJson<{ results?: { audio?: string; audiodownload?: string }[] }>(
        `https://api.jamendo.com/v3.0/tracks/?client_id=${JAMENDO_CLIENT_ID}&format=json&id=${encodeURIComponent(sid)}&audioformat=${fmt}`,
      );
      const t = d.results?.[0];
      if (!t) throw new Error("Jamendo 无此曲");
      if (fmt === "flac" && t.audiodownload) return { url: t.audiodownload, quality: "flac" };
      if (!t.audio) throw new Error("Jamendo 无地址");
      return { url: t.audio, quality: fmt };
    }
    default:
      throw new Error(`不支持的音源: ${source}`);
  }
}

export { checkLocal } from "./net";




