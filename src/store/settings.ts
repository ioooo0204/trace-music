import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { ALL_SOURCES, availableSources } from "@/lib/providers";
import {
  DEFAULT_APP_KEYS,
  DEFAULT_GLOBAL_KEYS,
  type ActionId,
  type KeyBinding,
} from "@/lib/shortcuts";
import type { SourceId } from "@/lib/types";

/** 全局默认音质。播放时若该曲有此档位就用它，没有则自动降级到可用的最高档。 */
export type PreferredQuality = "flac" | "320" | "128";

interface SettingsState {
  sources: SourceId[];
  knownSources: SourceId[];
  theme: "dark" | "light";
  searchHistory: string[];
  /** 默认音质偏好 */
  preferQuality: PreferredQuality;
  /** 应用内快捷键（窗口聚焦时生效，改完立即生效） */
  appKeys: Record<ActionId, KeyBinding>;
  /** 全局快捷键（最小化也生效，改完要重启应用） */
  globalKeys: Record<ActionId, KeyBinding>;
  toggleSource: (id: SourceId) => void;
  setAllSources: () => void;
  setTheme: (t: "dark" | "light") => void;
  setPreferQuality: (q: PreferredQuality) => void;
  pushSearch: (q: string) => void;
  clearSearch: () => void;
  setAppKey: (action: ActionId, b: KeyBinding) => void;
  setGlobalKey: (action: ActionId, b: KeyBinding) => void;
  resetKeys: () => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      /*
       * 初始音源：用当前端真正可用的列表，不带手机端注定 403 的 B站。
       * 桌面端 availableSources() 等于 ALL_SOURCES，行为不变。
       */
      sources: availableSources().filter(id=>id!=="archive"),
      knownSources: [...ALL_SOURCES],
      theme: "dark",
      searchHistory: [],
      preferQuality: "flac",
      appKeys: { ...DEFAULT_APP_KEYS },
      globalKeys: { ...DEFAULT_GLOBAL_KEYS },
      toggleSource: (id) => {
        const cur = get().sources;
        if (cur.includes(id)) {
          if (cur.length === 1) return;
          set({ sources: cur.filter((s) => s !== id) });
        } else set({ sources: [...cur, id] });
      },
      // 「全选」同样只选当前端可用的源
      setAllSources: () => set({ sources: availableSources() }),
      setTheme: (theme) => set({ theme }),
      setPreferQuality: (preferQuality) => set({ preferQuality }),
      pushSearch: (q) => {
        const s = q.trim();
        if (!s) return;
        set({ searchHistory: [s, ...get().searchHistory.filter((x) => x !== s)].slice(0, 12) });
      },
      clearSearch: () => set({ searchHistory: [] }),
      setAppKey: (action, b) => set({ appKeys: { ...get().appKeys, [action]: b } }),
      setGlobalKey: (action, b) => set({ globalKeys: { ...get().globalKeys, [action]: b } }),
      resetKeys: () =>
        set({ appKeys: { ...DEFAULT_APP_KEYS }, globalKeys: { ...DEFAULT_GLOBAL_KEYS } }),
    }),
    {
      name: "trace-settings",
      storage: createJSONStorage(() => localStorage),
      /*
       * 老版本存的数据里没有 appKeys / globalKeys。
       * 合并时用默认值兜底，否则升级后读到 undefined 会整块快捷键失效。
       */
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SettingsState>;
        const known = new Set<SourceId>(p.knownSources ?? ["joox", "kuwo", "bili", "audius", "jamendo"]);
        const available = availableSources();
        const baseSources = available.filter((id) => (p.sources ?? current.sources).includes(id));
        // 升级后新增的音源自动为用户启用，保留原有手动开关状态
        const added = available.filter((id) => id!=="archive" && !known.has(id) && !baseSources.includes(id));
        return {
          ...current,
          ...p,
          sources: baseSources.length ? [...baseSources, ...added] : available,
          knownSources: [...ALL_SOURCES],
          appKeys: { ...DEFAULT_APP_KEYS, ...(p.appKeys ?? {}) },
          globalKeys: { ...DEFAULT_GLOBAL_KEYS, ...(p.globalKeys ?? {}) },
        };
      },
    },
  ),
);
