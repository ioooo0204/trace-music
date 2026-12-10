import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { normalizeTrackDisplay } from "@/lib/rank";
import type { SourceId, Track } from "@/lib/types";
import { useSettings } from "./settings";

export type Mode = "loop" | "single" | "shuffle" | "list";

export const MODE_META: Record<Mode, { label: string }> = {
  loop: { label: "列表循环" },
  single: { label: "单曲循环" },
  shuffle: { label: "随机播放" },
  list: { label: "顺序播放" },
};

const MODE_ORDER: Mode[] = ["loop", "single", "shuffle", "list"];

/** 播放失败弹窗的动作 */
export type FailAction = "retry" | "switch" | "skip";

export interface FailState {
  track: Track;
  message: string;
  /** 已尝试过的候选索引 */
  triedIndex: number;
  candidates: { source: SourceId; sid: string; qualities?: Track["qualities"] }[];
}

interface PlayerState {
  queue: Track[];
  index: number;
  nonce: number;
  playing: boolean;
  loading: boolean;
  error: string | null;
  mode: Mode;
  volume: number;
  muted: boolean;
  quality: string;
  currentTime: number;
  duration: number;
  fail: FailState | null;
  /** 待执行的跳转目标（秒）。AudioEngine 消费后置空。 */
  seekTarget: number | null;

  playList: (tracks: Track[], start?: number) => void;
  playTrack: (t: Track) => void;
  playAt: (i: number) => void;
  addNext: (t: Track) => void;
  addEnd: (t: Track) => void;
  removeAt: (i: number) => void;
  clearQueue: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  toggle: () => void;
  /** 真正跳转音频位置（歌词点行、进度条拖动、「上一首」回到开头） */
  seekTo: (t: number) => void;
  consumeSeek: () => void;
  cycleMode: () => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setQuality: (q: string) => void;
  reload: () => void;
  reportFail: (f: FailState) => void;
  clearFail: () => void;
  set: (p: Partial<PlayerState>) => void;
}

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => ({
      queue: [],
      index: -1,
      nonce: 0,
      playing: false,
      loading: false,
      error: null,
      mode: "loop",
      volume: 0.8,
      muted: false,
      // 初始音质读设置页的默认偏好，而不是写死 flac
      quality: useSettings.getState().preferQuality,
      currentTime: 0,
      duration: 0,
      seekTarget: null,
      fail: null,

      set: (p) => set(p),

      playList: (tracks, start = 0) =>
        set((s) => ({
          queue: tracks,
          index: Math.max(0, Math.min(start, tracks.length - 1)),
          nonce: s.nonce + 1,
          playing: tracks.length > 0,
          error: null,
          seekTarget: null,
          fail: null,
          currentTime: 0,
        })),

      playTrack: (t) => {
        const { queue, index } = get();
        const exist = queue.findIndex((x) => x.key === t.key);
        if (exist >= 0) return get().playAt(exist);
        const q = [...queue];
        q.splice(index + 1, 0, t);
        set((s) => ({ queue: q, index: index + 1, nonce: s.nonce + 1, playing: true, error: null, fail: null, currentTime: 0 }));
      },

      playAt: (i) =>
        set((s) => ({ index: i, nonce: s.nonce + 1, playing: true, error: null, fail: null, currentTime: 0 })),

      addNext: (t) => {
        const { queue, index } = get();
        if (!queue.length) return get().playList([t], 0);
        if (queue[index]?.key === t.key) return;
        const q = [...queue];
        q.splice(index + 1, 0, t);
        set({ queue: q });
      },

      addEnd: (t) => {
        const { queue } = get();
        if (!queue.length) return get().playList([t], 0);
        if (queue.some((x) => x.key === t.key)) return;
        set({ queue: [...queue, t] });
      },

      removeAt: (i) => {
        const { queue, index } = get();
        const q = queue.filter((_, k) => k !== i);
        if (!q.length) return set({ queue: [], index: -1, playing: false, currentTime: 0, duration: 0 });
        if (i < index) set({ queue: q, index: index - 1 });
        else if (i > index) set({ queue: q });
        else set((s) => ({ queue: q, index: Math.min(index, q.length - 1), nonce: s.nonce + 1 }));
      },

      clearQueue: () => set((s) => ({ queue: [], index: -1, playing: false, currentTime: 0, duration: 0, nonce: s.nonce + 1 })),

      next: (auto = false) => {
        const s = get();
        const n = s.queue.length;
        if (!n) return;
        if (auto && s.mode === "single") {
          set((x) => ({ nonce: x.nonce + 1, currentTime: 0 }));
          return;
        }
        let ni: number;
        if (s.mode === "shuffle") {
          if (n === 1) ni = 0;
          else {
            do ni = Math.floor(Math.random() * n);
            while (ni === s.index);
          }
        } else {
          ni = s.index + 1;
          if (ni >= n) {
            if (s.mode === "list" && auto) {
              return set({ playing: false, currentTime: 0 });
            }
            ni = 0;
          }
        }
        get().playAt(ni);
      },

      prev: () => {
        const s = get();
        const n = s.queue.length;
        if (!n) return;
        /*
         * 播放超过 3 秒时，「上一首」先回到开头。
         * 这里必须用 seekTo 而不是 seek —— seek 只改显示值，
         * audio 元素不会跳，下一次 onTimeUpdate 又把显示值覆盖回去，
         * 表现就是「点了上一首没反应」。seekTo 会写 seekTarget，由
         * AudioEngine 真正操作 currentTime。
         */
        if (s.currentTime > 3) return get().seekTo(0);
        get().playAt((s.index - 1 + n) % n);
      },

      toggle: () => {
        const s = get();
        if (!s.queue.length) return;
        set({ playing: !s.playing });
      },

      /*
       * 只有一个 seek 入口：seekTo 同时写 currentTime 和 seekTarget，
       * 由 AudioEngine 真正操作 audio.currentTime。
       * 原来还有一个只改显示值的 seek，调用方很容易选错 —— 已删除。
       */
      seekTo: (t) => set({ currentTime: Math.max(0, t), seekTarget: Math.max(0, t) }),
      consumeSeek: () => set({ seekTarget: null }),

      cycleMode: () => {
        const m = get().mode;
        set({ mode: MODE_ORDER[(MODE_ORDER.indexOf(m) + 1) % MODE_ORDER.length] });
      },

      setVolume: (v) => set({ volume: Math.max(0, Math.min(1, v)), muted: false }),
      toggleMute: () => set((s) => ({ muted: !s.muted })),

      setQuality: (q) => set((s) => ({ quality: q, nonce: s.nonce + 1 })),

      reload: () => set((s) => ({ nonce: s.nonce + 1, fail: null, error: null })),

      reportFail: (f) => set({ fail: f, loading: false, playing: false }),
      clearFail: () => set({ fail: null }),
    }),
    {
      name: "trace-player",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ queue: s.queue, index: s.index, mode: s.mode, volume: s.volume, quality: s.quality }),
      // 刷新后不要自动恢复播放：浏览器自动播放策略会拦截，且用户没要求续播
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.queue = state.queue.map(normalizeTrackDisplay);
          state.playing = false;
          state.loading = false;
          state.fail = null;
          state.currentTime = 0;
          state.duration = 0;
        }
      },
    },
  ),
);

export const currentTrack = (s: PlayerState): Track | undefined => s.queue[s.index];




