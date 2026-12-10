import { Search as SearchIcon, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { searchAll } from "@/lib/search";
import type { Track } from "@/lib/types";
import { useSettings } from "@/store/settings";
import TrackList from "./TrackList";
import { Empty, Skeleton } from "./ui";

/*
 * 热门搜索兜底词。
 *
 * 正常情况从每日推荐（Apple 各区域榜单）动态取歌名，见 charts.getHotSearches。
 * 这份只在榜单完全拿不到时使用（比如代理没开、Apple 网关 5xx），
 * 保证搜索页不空着。用经典老歌是因为覆盖面广、几乎一定能搜到。
 */
const HOT_FALLBACK = ["晴天", "稻香", "七里香", "江南", "十年", "泡沫", "演员", "吻别", "后来", "倔强", "李白", "消愁"];

export default function SearchView({
  initialQuery = "",
  searchSeq = 0,
  onQueryChange,
  onAddToPlaylist,
}: {
  initialQuery?: string;
  searchSeq?: number;
  onQueryChange?: (q: string) => void;
  onAddToPlaylist?: (t: Track) => void;
}) {
  const [q, setQ] = useState(initialQuery);
  const [results, setResults] = useState<Track[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const sources = useSettings((s) => s.sources);
  const history = useSettings((s) => s.searchHistory);
  const [hot, setHot] = useState<string[]>(HOT_FALLBACK);

  /*
   * 回车触发搜索。
   *
   * 用 React 的 onKeyDown 直接处理（挂在 input 上），
   * 不要用 ref + addEventListener 那一套 —— 实测在 Tauri WebView 里
   * effect 绑定会失效，而 React 合成事件走 root 代理，稳定可用。
   *
   * isComposing 判断：中文输入法选词时按回车不该触发搜索。
   */
  const onEnterSearch = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const kw = e.currentTarget.value.trim();
    if (kw) void run(kw);
  };

  // 热门搜索：优先用每日推荐的真实歌名，拿不到才退回兜底词
  useEffect(() => {
    let alive = true;
    void import("@/lib/charts")
      .then((m) => m.getHotSearches(12))
      .then((list) => {
        if (alive && list.length >= 4) setHot(list);
      })
      .catch(() => {
        /* 保持兜底词 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(
    async (kw: string) => {
      const s = kw.trim();
      if (!s) return;
      setQ(s);
      onQueryChange?.(s);
      setLoading(true);
      setSearched(true);
      setErr(null);
      useSettings.getState().pushSearch(s);
      try {
        const r = await searchAll(s, { sources });
        setResults(r);
        if (r.length === 0) setErr("没找到能播放的歌曲");
      } catch (e) {
        setErr((e as Error).message);
        setResults([]);
      } finally {
        setLoading(false);
      }
    },
    [sources, onQueryChange],
  );

  const lastSeq = useRef(-1);
  useEffect(() => {
    if (initialQuery && searchSeq !== lastSeq.current) {
      lastSeq.current = searchSeq;
      void run(initialQuery);
    }
  }, [initialQuery, searchSeq, run]);

  return (
    <div>
      {/* 桌面端由顶栏提供唯一搜索框，这里仅在移动端展示 */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(q);
        }}
        className="relative md:hidden"
      >
        <SearchIcon className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
        <input
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            onQueryChange?.(e.target.value);
          }}
          onKeyDown={onEnterSearch}
          enterKeyHint="search"
          placeholder="搜索歌曲、歌手（原唱优先）"
          className="w-full rounded-full bg-[var(--panel)] py-3 pl-11 pr-10 text-sm outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent)]/40"
        />
        {q && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              onQueryChange?.("");
            }}
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[var(--muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </form>

      {!searched && (
        <div className="mt-6 space-y-5">
          {history.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--muted)]">搜索历史</span>
                <button onClick={() => useSettings.getState().clearSearch()} className="text-[11px] text-[var(--muted)]">
                  清空
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {history.map((h) => (
                  <button
                    key={h}
                    onClick={() => void run(h)}
                    className="rounded-full bg-[var(--panel)] px-3 py-1.5 text-xs"
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <div className="mb-2 text-xs font-medium text-[var(--muted)]">热门搜索</div>
            <div className="flex flex-wrap gap-2">
              {hot.map((h) => (
                <button
                  key={h}
                  onClick={() => void run(h)}
                  className="rounded-full bg-[var(--panel)] px-3 py-1.5 text-xs hover:bg-[var(--panel2)]"
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {loading && (
        <div className="mt-4 space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      )}

      {!loading && searched && results.length > 0 && (
        <div className="mt-3">
          <div className="mb-2 px-2 text-xs text-[var(--muted)]">
            找到 {results.length} 首可播放
          </div>
          <TrackList tracks={results} onAddToPlaylist={onAddToPlaylist} />
        </div>
      )}

      {!loading && searched && results.length === 0 && <Empty>{err ?? "没找到能播放的歌曲"}</Empty>}
    </div>
  );
}






