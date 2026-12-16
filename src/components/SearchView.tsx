import { Search as SearchIcon, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SOURCE_META } from "@/lib/providers";
import { useLib } from "@/store/library";
import { baseTitle, letters, samePerformerVersion } from "@/lib/rank";
import { OriginalMatch } from "./OriginalMatch";
import { SourceLink } from "./SourceLink";
import { searchMusic, type SearchProgress } from "@/lib/search";
import type { Track } from "@/lib/types";
import { useSettings } from "@/store/settings";
import TrackList from "./TrackList";
import { Cover, Empty, Skeleton } from "./ui";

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
  const [results, setResults] = useState<SearchProgress>();
  const [view, setView] = useState<"tracks" | "catalog">("tracks");
  const [submitted, setSubmitted] = useState("");
  const request = useRef<AbortController | null>(null);
  const suggested = results?.catalog.find((t) => t.original) ?? results?.tracks.find((t) => t.original);
  const favorites = useLib((s) => s.favs);
  const pinned = favorites.filter((t) => {
    const title = baseTitle(t.title), artist = letters(t.artist), query = letters(submitted);
    return !!title && (query === title || query === title + artist || query === artist + title);
  });
  const [studioOnly, setStudioOnly] = useState(true);
  const conflict = suggested && pinned.length > 0 && !pinned.some(t => letters(t.artist) === letters(suggested.artist));
  const lead = studioOnly && conflict ? undefined : suggested;
  const tracks = results?.tracks ?? [];
  const [artistOnly, setArtistOnly] = useState(false);
  const versions = lead ? tracks.filter((t) => samePerformerVersion(lead, t)) : [];
  const selected = artistOnly && lead ? versions : tracks;
  const shown = studioOnly ? selected.filter((t) => !t.rough && !t.variant && ((!!t.original && !conflict) || (letters(t.artist) === letters(submitted) && !!letters(submitted)) || t.source === "commons" || (!lead && !results?.catalog.length && (t.source === "jamendo" || t.source === "audius")))) : selected;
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
    async (kw: string, tab: "tracks" | "catalog" = "tracks") => {
      const s = kw.trim();
      if (!s) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      document.querySelector("main")?.scrollTo({ top: 0 });
      setStudioOnly(true);
      setArtistOnly(false);
      setSubmitted(s);
      setResults(undefined);
      setView(tab);
      setQ(s);
      onQueryChange?.(s);
      setLoading(true);
      setSearched(true);
      setErr(null);
      useSettings.getState().pushSearch(s);
      try {
        const result = await searchMusic(s, { sources, signal: controller.signal, onProgress: setResults });
        if (controller.signal.aborted) return;
        if (result.failed.length === sources.length) setErr("所有平台暂时无法连接，请检查网络后重试");
        if (!result.tracks.length && result.catalog.length && !useLib.getState().favs.some(t=>baseTitle(t.title)===letters(s))) setView("catalog");
        if (!result.catalog.length && result.tracks.length) setView("tracks");
      } catch (e) {
        if (!controller.signal.aborted) setErr((e as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [sources, onQueryChange, setStudioOnly, setArtistOnly],
  );

  const findOriginal = useCallback((query: string) => {
    void run(query, "catalog");
  }, [run]);

  const lastSeq = useRef(-1);
  useEffect(() => () => { request.current?.abort(); lastSeq.current = -1; }, []);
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
              request.current?.abort();
              setLoading(false);
              setSearched(false);
              setResults(undefined);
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

      {searched && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {(["tracks", "catalog"] as const).map((tab) => (
              <button key={tab} type="button" aria-pressed={view === tab}
                className={`rounded-full px-3 py-2 ${view === tab ? "bg-[var(--accent)] text-white" : "bg-[var(--panel)] text-[var(--muted)]"}`}
                onClick={() => setView(tab)}>
                {tab === "tracks" ? "在线歌曲" : "发行目录"} {results?.[tab].length ?? 0}
              </button>
            ))}
            <span role="status" className="ml-auto text-[var(--muted)]">
              {loading ? results?.pending.length ? `还有 ${results.pending.length} 个平台` : "正在搜索…" :
                results?.failed.length ? `${results.failed.length} 个平台暂不可用` : "搜索完成"}
            </span>
          </div>
          {results && (
            <details className="px-1 text-xs text-[var(--muted)]">
              <summary className="cursor-pointer">各平台返回情况</summary>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {sources.map((id) => (
                  <span key={id} className="rounded-md bg-[var(--panel)] px-2 py-1">
                    {SOURCE_META[id].name} {results.counts[id] ?? (results.failed.includes(id) ? "失败" : "…")}
                  </span>
                ))}
                {!loading && !!results.failed.length && (
                  <button className="text-[var(--accent)]" onClick={() => void run(submitted, view)}>重试失败平台</button>
                )}
              </div>
            </details>
          )}
          {view === "tracks" && pinned.length > 0 && (
            <section className="rounded-xl border border-[var(--line)] p-2">
              <h2 className="px-2 pt-1 text-xs text-[var(--accent)]">你收藏的版本</h2>
              <TrackList tracks={pinned} onAddToPlaylist={onAddToPlaylist} />
            </section>
          )}
          {lead && <OriginalMatch release={lead} tracks={tracks} loading={loading} />}
          {view === "tracks" && !!tracks.length && (
            <div className="flex flex-wrap gap-3 px-1 text-xs text-[var(--muted)]">
              {lead && (!!versions.length || artistOnly) && (
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={artistOnly} onChange={(e) => setArtistOnly(e.target.checked)}
                    className="accent-[var(--accent)]" />
                  只看同歌手的同名版本（{versions.length}）
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={studioOnly} onChange={(e) => setStudioOnly(e.target.checked)}
                  className="accent-[var(--accent)]" />
                原唱候选与开放录音{studioOnly && " · " + shown.length + " 首"}
              </label>
            </div>
          )}
          {view === "catalog" && (
            <p className="px-1 text-xs text-[var(--muted)]">发行页可在原平台打开。点击歌名可按歌手重搜。没有多平台一致的证据时，不标原唱。</p>
          )}
          {loading && !results?.[view].length && Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
          {view === "tracks" && results && (
            <TrackList tracks={shown} onFindOriginal={findOriginal} onAddToPlaylist={onAddToPlaylist} />
          )}
          {view === "catalog" && results?.catalog.map((t) => (
            <div key={t.key} className="flex items-center gap-2 rounded-xl px-2 hover:bg-[var(--panel2)]">
              <Cover src={t.cover} className="size-10 shrink-0 rounded-lg" />
              <button className="min-w-0 flex-1 py-2 text-left" onClick={() => void run(t.title + " " + t.artist)}>
                <div className="truncate text-sm">{t.title}</div>
                <div className="truncate text-xs text-[var(--muted)]">{t.artist}{t.album && " · " + t.album}</div>
              </button>
              <SourceLink track={t} />
            </div>
          ))}
          {view === "tracks" && !pinned.length && !shown.length && !!tracks.length && <Empty>暂未确认原版音源。取消筛选可手动查看其他版本。</Empty>}
          {!loading && !results?.[view].length && (
            <Empty>{err ?? (view === "catalog" ? "没有匹配的发行记录" :
              results?.catalog.length ? "暂未匹配到整首音源，可在发行目录按歌手重搜" : "未找到歌曲，请换个关键词或检查平台设置")}</Empty>
          )}
        </div>
      )}
    </div>
  );
}
