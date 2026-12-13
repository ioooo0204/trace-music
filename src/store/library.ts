import { create } from "zustand";
import * as db from "@/lib/db";
import type { PlaylistInfo, Track } from "@/lib/types";

/**
 * 音乐库状态。
 * 数据读写在 lib/db.ts 里统一处理：桌面走本地服务，手机走 Tauri SQL。
 */

interface LibState {
  loaded: boolean;
  favs: Track[];
  favKeys: Record<string, true>;
  playlists: PlaylistInfo[];
  toast: string | null;
  init: () => Promise<void>;
  refreshPlaylists: () => Promise<void>;
  toggleFav: (t: Track) => Promise<void>;
  createPlaylist: (name: string) => Promise<PlaylistInfo | null>;
  addToPlaylist: (pid: number, tracks: Track[]) => Promise<boolean>;
  deletePlaylist: (pid: number) => Promise<void>;
  renamePlaylist: (pid: number, name: string) => Promise<void>;
  say: (msg: string) => void;
  recordPlay: (t: Track) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useLib = create<LibState>((set, get) => ({
  loaded: false,
  favs: [],
  favKeys: {},
  playlists: [],
  toast: null,

  say: (msg) => {
    set({ toast: msg });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), 1800);
  },

  init: async () => {
    if (get().loaded) return;
    set({ loaded: true });
    try {
      const [f, p] = await Promise.all([db.listFavorites(), db.listPlaylists()]);
      const favKeys: Record<string, true> = {};
      f.forEach((t) => (favKeys[t.key] = true));
      set({ favs: f, favKeys, playlists: p });
    } catch {
      set({ loaded: false });
    }
  },

  refreshPlaylists: async () => {
    try {
      set({ playlists: await db.listPlaylists() });
    } catch {
      /* ignore */
    }
  },

  toggleFav: async (t) => {
    const has = !!get().favKeys[t.key];
    const keys = { ...get().favKeys };
    if (has) {
      delete keys[t.key];
      set({ favKeys: keys, favs: get().favs.filter((x) => x.key !== t.key) });
      get().say("已取消喜欢");
    } else {
      keys[t.key] = true;
      set({ favKeys: keys, favs: [t, ...get().favs] });
      get().say("已添加到「我喜欢的音乐」");
    }
    try {
      if (has) await db.removeFavorite(t.key);
      else await db.addFavorite(t);
    } catch (err) {
      // 静默失败会让用户以为「点了没反应」，必须回滚并说明原因
      if (has) {
        set({ favKeys: { ...get().favKeys, [t.key]: true }, favs: [t, ...get().favs] });
      } else {
        const k = { ...get().favKeys };
        delete k[t.key];
        set({ favKeys: k, favs: get().favs.filter((x) => x.key !== t.key) });
      }
      const msg = err instanceof Error ? err.message : String(err);
      get().say(`保存失败：${msg.slice(0, 60)}`);
    }
  },

  createPlaylist: async (name) => {
    try {
      const pl = await db.createPlaylist(name);
      set({ playlists: [pl, ...get().playlists] });
      return pl;
    } catch {
      get().say("创建失败");
      return null;
    }
  },

  addToPlaylist: async (pid, tracks) => {
    try {
      await db.addToPlaylist(pid, tracks);
      get().say("已添加到歌单");
      void get().refreshPlaylists();
      return true;
    } catch {
      get().say("添加失败");
      return false;
    }
  },

  deletePlaylist: async (pid) => {
    try {
      await db.deletePlaylist(pid);
      set({ playlists: get().playlists.filter((p) => p.id !== pid) });
      get().say("歌单已删除");
    } catch {
      get().say("删除失败");
    }
  },

  renamePlaylist: async (pid, name) => {
    try {
      await db.renamePlaylist(pid, name);
      void get().refreshPlaylists();
      get().say("已重命名");
    } catch {
      get().say("重命名失败");
    }
  },

  recordPlay: (t) => {
    void db.recordPlay(t).catch(() => {});
  },
}));

export async function fetchHistory(limit = 100): Promise<Track[]> {
  try {
    return await db.listHistory(limit);
  } catch {
    return [];
  }
}

export async function clearHistory(): Promise<void> {
  await db.clearHistory();
}

export async function fetchPlaylistTracks(pid: number): Promise<Track[]> {
  try {
    return await db.getPlaylistTracks(pid);
  } catch {
    return [];
  }
}

export async function removeFromPlaylist(pid: number, key: string): Promise<void> {
  await db.removeFromPlaylist(pid, key);
}
