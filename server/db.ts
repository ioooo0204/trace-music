import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

/**
 * 本地数据库：SQLite 单文件（node:sqlite 内置，无需安装任何数据库服务）。
 *
 * 上一版用 PostgreSQL，需要单独装服务、配账号密码，机器上没有就直接崩。
 * 换成 SQLite 后就是一个文件，拷走即带走。
 */

const DATA_DIR = process.env.TRACE_DATA_DIR ?? path.join(os.homedir(), ".trace-music");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, "trace.db");

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_key TEXT NOT NULL UNIQUE,
    track_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS playlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS playlist_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_key TEXT NOT NULL,
    track_json TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    UNIQUE(playlist_id, track_key)
  );

  CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_key TEXT NOT NULL UNIQUE,
    track_json TEXT NOT NULL,
    played_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_history_time ON history(played_at DESC);
  CREATE INDEX IF NOT EXISTS idx_pt_playlist ON playlist_tracks(playlist_id);
`);

export { db, DB_PATH, DATA_DIR };
