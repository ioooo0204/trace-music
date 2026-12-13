import http from "node:http";
import { jooxSearch, jooxTrack } from "./joox.ts";
import { kuwoSearch, kuwoUrl } from "./kuwo.ts";
import { neteaseLyric, neteaseSearch, neteaseUrl } from "./netease.ts";
import { kugouSearch, kugouUrl } from "./kugou.ts";
import { biliAudioUrls, biliPickPlayable, biliSearch } from "./bili.ts";
import { discoveryUrl } from "../src/lib/discoveryRequest.ts";
import { appleChartCached, fetchJson } from "./charts.ts";
import * as repo from "./repo.ts";
import { DB_PATH } from "./db.ts";

/**
 * Trace 本地服务。
 *
 * 存在理由（实测）：
 *  1. JOOX 需要 MD5 签名，浏览器 Web Crypto 的 md5 不可用（只能 async 且无 md5）
 *  2. 酷我、B站 接口无 CORS，浏览器直连会被拦
 *
 * 只做转发和签名，不落盘、不缓存音频。
 */

const PORT = Number(process.env.TRACE_PORT ?? 8787);

const UA_STREAM =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "cache-control": "no-store",
  });
  res.end(data);
};

async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? (JSON.parse(raw) as T) : ({} as T);
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    });
    return res.end();
  }

  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const p = url.pathname;

  try {
    if (p === "/api/discovery") {
      const source = url.searchParams.get("source") ?? "";
      const q = url.searchParams.get("q")?.trim();
      if (!q || q.length > 256) return json(res, 400, { error: "invalid query" });
      const target = discoveryUrl(source, q);
      // 沿用榜单的可选本地代理。限制单次耗时，先到的源独立展示。
      const directOnly = source === "qq" || source === "itunes";
      const data = directOnly
        ? await fetchJson(target, false, 8000)
        : await fetchJson(target, false, 3200).catch(() => fetchJson(target, true, 5000));
      return json(res, 200, data);
    }

    // ---- JOOX ----
    if (p === "/api/joox/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q) return json(res, 400, { error: "q required" });
      const items = await jooxSearch(q);
      return json(res, 200, { items });
    }

    if (p === "/api/joox/track") {
      const sid = url.searchParams.get("sid");
      if (!sid) return json(res, 400, { error: "sid required" });
      const d = await jooxTrack(sid);
      const urls = (d.play_url_list ?? []).filter((u) => u.startsWith("http"));
      return json(res, 200, {
        name: d.name,
        album: d.album_name,
        artists: (d.artist_list ?? []).map((a) => a.name),
        duration: d.play_duration,
        urls,
        lyric: d.lrc_content ?? null,
      });
    }

    // ---- 酷我 ----
    if (p === "/api/kuwo/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q) return json(res, 400, { error: "q required" });
      const raw = await kuwoSearch(q);
      return json(res, 200, { raw });
    }

    if (p === "/api/kuwo/url") {
      const sid = url.searchParams.get("sid");
      if (!sid) return json(res, 400, { error: "sid required" });
      const u = await kuwoUrl(sid);
      return json(res, 200, { url: u });
    }

    // ---- 网易云 ----
    if (p === "/api/netease/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q) return json(res, 400, { error: "q required" });
      const items = await neteaseSearch(q);
      return json(res, 200, { items });
    }

    if (p === "/api/netease/url") {
      const sid = url.searchParams.get("sid");
      if (!sid) return json(res, 400, { error: "sid required" });
      const u = await neteaseUrl(sid);
      return json(res, 200, { url: u });
    }

    if (p === "/api/netease/lyric") {
      const sid = url.searchParams.get("sid");
      if (!sid) return json(res, 400, { error: "sid required" });
      const lyric = await neteaseLyric(sid);
      return json(res, 200, { lyric });
    }

    // ---- 酷狗 ----
    if (p === "/api/kugou/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q) return json(res, 400, { error: "q required" });
      const items = await kugouSearch(q);
      return json(res, 200, { items });
    }

    if (p === "/api/kugou/url") {
      const sid = url.searchParams.get("sid");
      if (!sid) return json(res, 400, { error: "sid required" });
      const u = await kugouUrl(sid);
      return json(res, 200, { url: u });
    }

    // ---- B站 ----
    if (p === "/api/bili/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q) return json(res, 400, { error: "q required" });
      const items = await biliSearch(q);
      return json(res, 200, { items });
    }

    if (p === "/api/bili/url") {
      const sid = url.searchParams.get("sid");
      if (!sid) return json(res, 400, { error: "sid required" });
      const tiers = await biliAudioUrls(sid);
      const wanted = url.searchParams.get("quality");
      const tier = wanted ? tiers.find((t) => String(t.id) === wanted) ?? tiers[0] : tiers[0];
      if (!tier) return json(res, 404, { error: "no audio" });
      const picked = await biliPickPlayable(tier.urls);
      if (!picked) return json(res, 404, { error: "no playable cdn" });
      // 通过本地转发播放：部分 CDN 节点要求 Referer 为 bilibili.com，
      // 浏览器发不出该 Referer，只能由服务端代取并透传 Range。
      const proxied = `http://127.0.0.1:${PORT}/api/bili/stream?u=${encodeURIComponent(picked)}`;
      return json(res, 200, { url: proxied, bandwidth: tier.bandwidth, id: tier.id });
    }

    if (p === "/api/bili/stream") {
      const target = url.searchParams.get("u");
      if (!target) return json(res, 400, { error: "u required" });
      const range = req.headers.range;
      const upstream = await fetch(target, {
        headers: {
          "user-agent": UA_STREAM,
          referer: "https://www.bilibili.com/",
          ...(range ? { range } : {}),
        },
        signal: AbortSignal.timeout(30000),
      });
      const headers: Record<string, string> = {
        "content-type": upstream.headers.get("content-type") ?? "audio/mp4",
        "access-control-allow-origin": "*",
        "accept-ranges": "bytes",
      };
      const cr = upstream.headers.get("content-range");
      const cl = upstream.headers.get("content-length");
      if (cr) headers["content-range"] = cr;
      if (cl) headers["content-length"] = cl;
      res.writeHead(upstream.status, headers);
      if (!upstream.body) return res.end();
      const reader = upstream.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      return res.end();
    }

    if (p === "/api/health") return json(res, 200, { ok: true, db: DB_PATH });

    // ---- 收藏 ----
    if (p === "/api/favorites") {
      if (req.method === "GET") return json(res, 200, { tracks: repo.listFavorites() });
      if (req.method === "POST") {
        const body = await readJson<{ track: Parameters<typeof repo.addFavorite>[0] }>(req);
        repo.addFavorite(body.track);
        return json(res, 200, { ok: true });
      }
      if (req.method === "DELETE") {
        const key = url.searchParams.get("key");
        if (key) repo.removeFavorite(key);
        return json(res, 200, { ok: true });
      }
    }

    // ---- 歌单 ----
    if (p === "/api/playlists") {
      if (req.method === "GET") return json(res, 200, { playlists: repo.listPlaylists() });
      if (req.method === "POST") {
        const body = await readJson<{ name: string }>(req);
        if (!body.name?.trim()) return json(res, 400, { error: "name required" });
        return json(res, 200, { playlist: repo.createPlaylist(body.name) });
      }
    }

    const pm = /^\/api\/playlists\/(\d+)(\/tracks)?$/.exec(p);
    if (pm) {
      const pid = Number(pm[1]);
      const isTracks = !!pm[2];
      if (!isTracks) {
        if (req.method === "PATCH") {
          const body = await readJson<{ name: string }>(req);
          repo.renamePlaylist(pid, body.name);
          return json(res, 200, { ok: true });
        }
        if (req.method === "DELETE") {
          repo.deletePlaylist(pid);
          return json(res, 200, { ok: true });
        }
        if (req.method === "GET") return json(res, 200, { tracks: repo.getPlaylistTracks(pid) });
      } else {
        if (req.method === "GET") return json(res, 200, { tracks: repo.getPlaylistTracks(pid) });
        if (req.method === "POST") {
          const body = await readJson<{ tracks: Parameters<typeof repo.addToPlaylist>[1] }>(req);
          repo.addToPlaylist(pid, body.tracks ?? []);
          return json(res, 200, { ok: true });
        }
        if (req.method === "DELETE") {
          const key = url.searchParams.get("key");
          if (key) repo.removeFromPlaylist(pid, key);
          return json(res, 200, { ok: true });
        }
      }
    }

    // ---- 歌单内排序 ----
    const rm = /^\/api\/playlists\/(\d+)\/reorder$/.exec(p);
    if (rm && req.method === "POST") {
      const pid = Number(rm[1]);
      const body = await readJson<{ keys: string[] }>(req);
      if (!Array.isArray(body.keys)) return json(res, 400, { error: "keys required" });
      repo.reorderPlaylist(pid, body.keys);
      return json(res, 200, { ok: true });
    }

    // ---- 历史 ----
    if (p === "/api/history") {
      if (req.method === "GET") return json(res, 200, { tracks: repo.listHistory(Number(url.searchParams.get("limit") ?? 100)) });
      if (req.method === "POST") {
        const body = await readJson<{ track: Parameters<typeof repo.recordPlay>[0] }>(req);
        repo.recordPlay(body.track);
        return json(res, 200, { ok: true });
      }
      // DELETE 一律清空全部历史（前端「清空」按钮就是这么用的），
      // 不接受 key 参数做单条删除 —— 传了也会被忽略。不要指望它只删一条。
      if (req.method === "DELETE") {
        repo.clearHistory();
        return json(res, 200, { ok: true });
      }
    }

    // ---- 榜单 ----
    if (p === "/api/chart") {
      const cc = url.searchParams.get("cc") ?? "cn";
      const limit = Math.min(100, Number(url.searchParams.get("limit") ?? 50));
      const tracks = await appleChartCached(cc, limit);
      return json(res, 200, { tracks });
    }

    return json(res, 404, { error: "not found" });
  } catch (e) {
    if (res.headersSent) return res.destroy();
    return json(res, 500, { error: (e as Error).message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[trace] local service on http://127.0.0.1:${PORT}`);
});
