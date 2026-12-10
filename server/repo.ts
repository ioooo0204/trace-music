import type { Track } from "../src/lib/types.ts";
import { db } from "./db.ts";

/** 收藏 / 歌单 / 历史 的数据访问层 */

const parse = (s: string): Track => JSON.parse(s) as Track;

// ---- 收藏 ----
export function listFavorites(): Track[] {
  const rows = db.prepare("SELECT track_json FROM favorites ORDER BY created_at DESC").all() as { track_json: string }[];
  return rows.map((r) => parse(r.track_json));
}

export function addFavorite(t: Track): void {
  db.prepare("INSERT OR REPLACE INTO favorites (track_key, track_json, created_at) VALUES (?, ?, ?)").run(
    t.key,
    JSON.stringify(t),
    Date.now(),
  );
}

export function removeFavorite(key: string): void {
  db.prepare("DELETE FROM favorites WHERE track_key = ?").run(key);
}

export function isFavorite(key: string): boolean {
  const row = db.prepare("SELECT 1 FROM favorites WHERE track_key = ?").get(key);
  return !!row;
}

// ---- 歌单 ----
export interface PlaylistRow {
  id: number;
  name: string;
  count: number;
  covers: string[];
}

export function listPlaylists(): PlaylistRow[] {
  const rows = db.prepare("SELECT id, name FROM playlists ORDER BY created_at DESC").all() as { id: number; name: string }[];
  return rows.map((p) => {
    const tracks = db
      .prepare("SELECT track_json FROM playlist_tracks WHERE playlist_id = ? ORDER BY added_at ASC LIMIT 4")
      .all(p.id) as { track_json: string }[];
    const all = db.prepare("SELECT COUNT(*) as c FROM playlist_tracks WHERE playlist_id = ?").get(p.id) as { c: number };
    const covers = tracks.map((t) => parse(t.track_json).cover).filter((c): c is string => !!c);
    return { id: p.id, name: p.name, count: all.c, covers };
  });
}

export function createPlaylist(name: string): { id: number; name: string; count: number; covers: string[] } {
  const info = db.prepare("INSERT INTO playlists (name, created_at) VALUES (?, ?)").run(name.trim(), Date.now());
  return { id: Number(info.lastInsertRowid), name: name.trim(), count: 0, covers: [] };
}

export function renamePlaylist(id: number, name: string): void {
  db.prepare("UPDATE playlists SET name = ? WHERE id = ?").run(name.trim(), id);
}

export function deletePlaylist(id: number): void {
  db.prepare("DELETE FROM playlists WHERE id = ?").run(id);
}

export function getPlaylistTracks(id: number): Track[] {
  const rows = db
    .prepare("SELECT track_json FROM playlist_tracks WHERE playlist_id = ? ORDER BY added_at ASC")
    .all(id) as { track_json: string }[];
  return rows.map((r) => parse(r.track_json));
}

export function addToPlaylist(playlistId: number, tracks: Track[]): void {
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_key, track_json, added_at) VALUES (?, ?, ?, ?)",
  );
  const now = Date.now();
  for (const t of tracks) stmt.run(playlistId, t.key, JSON.stringify(t), now);
}

export function removeFromPlaylist(playlistId: number, trackKey: string): void {
  db.prepare("DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_key = ?").run(playlistId, trackKey);
}

/**
 * 重排歌单：按传入的 trackKey 顺序重写 added_at。
 *
 * 用 added_at 当排序键而不是新增 position 列 —— 列表本来就按它排序，
 * 这样不用改表结构、不影响老数据，歌单封面也是取前 4 条，会跟着更新。
 * added_at 用 now + index 保证严格递增且互不相同。
 */
export function reorderPlaylist(playlistId: number, trackKeys: string[]): void {
  const stmt = db.prepare("UPDATE playlist_tracks SET added_at = ? WHERE playlist_id = ? AND track_key = ?");
  const base = Date.now();
  db.exec("BEGIN");
  try {
    trackKeys.forEach((k, i) => stmt.run(base + i, playlistId, k));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// ---- 历史 ----
export function listHistory(limit = 100): Track[] {
  const rows = db.prepare("SELECT track_json FROM history ORDER BY played_at DESC LIMIT ?").all(limit) as {
    track_json: string;
  }[];
  return rows.map((r) => parse(r.track_json));
}

export function recordPlay(t: Track): void {
  db.prepare("INSERT OR REPLACE INTO history (track_key, track_json, played_at) VALUES (?, ?, ?)").run(
    t.key,
    JSON.stringify(t),
    Date.now(),
  );
}

export function clearHistory(): void {
  db.prepare("DELETE FROM history").run();
}
