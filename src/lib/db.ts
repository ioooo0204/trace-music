import { fetchJson, isMobileShell, postJson } from "./net";
import { normalizeTrackDisplay } from "./rank";
import type { PlaylistInfo, Track } from "./types";

/**
 * 统一数据层。
 *
 * 桌面：调本地 Node 服务（SQLite via node:sqlite）
 * 手机：用 @tauri-apps/plugin-sql（同样 SQLite，表结构一致）
 *
 * 两者表结构完全相同，导出的数据可以互相拷贝。
 */

// ---------------- 手机端：Tauri SQL ----------------
let dbPromise: Promise<import("@tauri-apps/plugin-sql").default> | null = null;

async function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const { default: Database } = await import("@tauri-apps/plugin-sql");
      const db = await Database.load("sqlite:trace.db");
      await db.execute(`
        CREATE TABLE IF NOT EXISTS favorites (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          track_key TEXT NOT NULL UNIQUE,
          track_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      await db.execute(`
        CREATE TABLE IF NOT EXISTS playlists (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      await db.execute(`
        CREATE TABLE IF NOT EXISTS playlist_tracks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          playlist_id INTEGER NOT NULL,
          track_key TEXT NOT NULL,
          track_json TEXT NOT NULL,
          added_at INTEGER NOT NULL,
          UNIQUE(playlist_id, track_key)
        );
      `);
      await db.execute(`
        CREATE TABLE IF NOT EXISTS history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          track_key TEXT NOT NULL UNIQUE,
          track_json TEXT NOT NULL,
          played_at INTEGER NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

// ---------------- 桌面端：本地服务 ----------------
async function api<T>(path: string, init?: { method?: string; body?: string }): Promise<T> {
  if (init?.method && init.method !== "GET") {
    return await postJson<T>(path, init.body ? JSON.parse(init.body) : {}, { local: true, method: init.method });
  }
  return await fetchJson<T>(path, { local: true });
}

/*
 * 惰性求值，不能写成模块级常量。
 *
 * 原因：Tauri 的 __TAURI_INTERNALS__ 注入时机可能晚于模块首次 import，
 * 那时 isMobileShell() 会返回 false，导致所有数据库调用打到
 * http://127.0.0.1:8787（手机上不存在）而静默失败 —— 收藏点了没反应。
 * 每次调用时判断，才能拿到真实环境。
 */
const isMobile = () => isMobileShell();

// ---------------- 统一接口 ----------------
export async function listFavorites(): Promise<Track[]> {
  if (isMobile()) {
    const db = await getDb();
    const rows = await db.select<{ track_json: string }[]>(
      "SELECT track_json FROM favorites ORDER BY created_at DESC",
    );
    return rows.map((r) => normalizeTrackDisplay(JSON.parse(r.track_json) as Track));
  }
  return (await api<{ tracks: Track[] }>("/api/favorites")).tracks.map(normalizeTrackDisplay);
}

export async function addFavorite(t: Track): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    await db.execute(
      "INSERT OR REPLACE INTO favorites (track_key, track_json, created_at) VALUES (?, ?, ?)",
      [t.key, JSON.stringify(t), Date.now()],
    );
    return;
  }
  await api("/api/favorites", { method: "POST", body: JSON.stringify({ track: t }) });
}

export async function removeFavorite(key: string): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    await db.execute("DELETE FROM favorites WHERE track_key = ?", [key]);
    return;
  }
  await fetchJson(`/api/favorites?key=${encodeURIComponent(key)}`, { local: true, method: "DELETE" });
}

export async function listPlaylists(): Promise<PlaylistInfo[]> {
  if (isMobile()) {
    const db = await getDb();
    const rows = await db.select<{ id: number; name: string }[]>(
      "SELECT id, name FROM playlists ORDER BY created_at DESC",
    );
    const out: PlaylistInfo[] = [];
    for (const p of rows) {
      const tracks = await db.select<{ track_json: string }[]>(
        "SELECT track_json FROM playlist_tracks WHERE playlist_id = ? ORDER BY added_at ASC LIMIT 4",
        [p.id],
      );
      const cnt = await db.select<{ c: number }[]>(
        "SELECT COUNT(*) as c FROM playlist_tracks WHERE playlist_id = ?",
        [p.id],
      );
      out.push({
        id: p.id,
        name: p.name,
        count: cnt[0]?.c ?? 0,
        covers: tracks
          .map((t) => (JSON.parse(t.track_json) as Track).cover)
          .filter((c): c is string => !!c),
      });
    }
    return out;
  }
  return (await api<{ playlists: PlaylistInfo[] }>("/api/playlists")).playlists;
}

export async function createPlaylist(name: string): Promise<PlaylistInfo> {
  if (isMobile()) {
    const db = await getDb();
    const r = await db.execute("INSERT INTO playlists (name, created_at) VALUES (?, ?)", [name.trim(), Date.now()]);
    return { id: Number(r.lastInsertId), name: name.trim(), count: 0, covers: [] };
  }
  const r = await api<{ playlist: PlaylistInfo }>("/api/playlists", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  return r.playlist;
}

export async function deletePlaylist(id: number): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    await db.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?", [id]);
    await db.execute("DELETE FROM playlists WHERE id = ?", [id]);
    return;
  }
  await fetchJson(`/api/playlists/${id}`, { local: true, method: "DELETE" });
}

export async function renamePlaylist(id: number, name: string): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    await db.execute("UPDATE playlists SET name = ? WHERE id = ?", [name.trim(), id]);
    return;
  }
  await api(`/api/playlists/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
}

export async function getPlaylistTracks(id: number): Promise<Track[]> {
  if (isMobile()) {
    const db = await getDb();
    const rows = await db.select<{ track_json: string }[]>(
      "SELECT track_json FROM playlist_tracks WHERE playlist_id = ? ORDER BY added_at ASC",
      [id],
    );
    return rows.map((r) => normalizeTrackDisplay(JSON.parse(r.track_json) as Track));
  }
  return (await api<{ tracks: Track[] }>(`/api/playlists/${id}/tracks`)).tracks.map(normalizeTrackDisplay);
}

export async function addToPlaylist(id: number, tracks: Track[]): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    for (const t of tracks) {
      await db.execute(
        "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_key, track_json, added_at) VALUES (?, ?, ?, ?)",
        [id, t.key, JSON.stringify(t), Date.now()],
      );
    }
    return;
  }
  await api(`/api/playlists/${id}/tracks`, { method: "POST", body: JSON.stringify({ tracks }) });
}

export async function removeFromPlaylist(id: number, key: string): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    await db.execute("DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_key = ?", [id, key]);
    return;
  }
  await fetchJson(`/api/playlists/${id}/tracks?key=${encodeURIComponent(key)}`, {
    local: true,
    method: "DELETE",
  });
}

/**
 * 重排歌单。用 added_at 当排序键（列表本来就按它排），
 * 不新增 position 列，老数据不需要迁移。
 */
export async function reorderPlaylist(id: number, keys: string[]): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    const base = Date.now();
    for (let i = 0; i < keys.length; i++) {
      await db.execute("UPDATE playlist_tracks SET added_at = ? WHERE playlist_id = ? AND track_key = ?", [
        base + i,
        id,
        keys[i],
      ]);
    }
    return;
  }
  await postJson(`/api/playlists/${id}/reorder`, { keys }, { local: true });
}

export async function listHistory(limit = 100): Promise<Track[]> {
  if (isMobile()) {
    const db = await getDb();
    const rows = await db.select<{ track_json: string }[]>(
      "SELECT track_json FROM history ORDER BY played_at DESC LIMIT ?",
      [limit],
    );
    return rows.map((r) => normalizeTrackDisplay(JSON.parse(r.track_json) as Track));
  }
  return (await api<{ tracks: Track[] }>(`/api/history?limit=${limit}`)).tracks.map(normalizeTrackDisplay);
}

export async function recordPlay(t: Track): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    await db.execute(
      "INSERT OR REPLACE INTO history (track_key, track_json, played_at) VALUES (?, ?, ?)",
      [t.key, JSON.stringify(t), Date.now()],
    );
    return;
  }
  await api("/api/history", { method: "POST", body: JSON.stringify({ track: t }) });
}

export async function clearHistory(): Promise<void> {
  if (isMobile()) {
    const db = await getDb();
    await db.execute("DELETE FROM history");
    return;
  }
  await fetchJson("/api/history", { local: true, method: "DELETE" });
}

