import { BarChart3, Compass, Heart, Plus, Search as SearchIcon, Settings, Sun, Moon, Clock, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, lazy, Suspense } from "react";
import AudioEngine from "./components/AudioEngine";
import Discover from "./components/Discover";
import FailDialog from "./components/FailDialog";
import { Cover, MiniPlayer, PlayerBar, TabBar } from "./components/ui";
import { useLib } from "./store/library";
import { usePlayer } from "./store/player";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useSettings } from "./store/settings";
import type { Track } from "./lib/types";
import { useMediaKeys } from "./hooks/useMediaKeys";

/*
 * 代码分割：非首屏组件懒加载。
 *
 * 首屏只需要 发现页 + 播放条 + TabBar。榜单页、搜索页、我的、设置、
 * 歌词页、队列、歌单弹窗都按需加载，主包体积能降下来，
 * 手机冷启动和首次交互都更快。
 */
const ChartsView = lazy(() => import("./components/ChartsView"));
const SearchView = lazy(() => import("./components/SearchView"));
const LibraryView = lazy(() => import("./components/LibraryView"));
const SettingsView = lazy(() => import("./components/SettingsView"));
const LyricsView = lazy(() => import("./components/LyricsView"));
const QueuePanel = lazy(() => import("./components/QueuePanel"));
const PlaylistPicker = lazy(() => import("./components/PlaylistPicker"));

/** 懒加载组件的占位，避免切换时闪白 */
function PageFallback() {
  return <div className="py-16 text-center text-sm text-[var(--muted)]">加载中…</div>;
}

type Page =
  | { kind: "discover" }
  | { kind: "charts"; chart?: string }
  | { kind: "search"; q?: string; seq?: number }
  | { kind: "library"; view?: "favs" | "recent" | { id: number; name: string } }
  | { kind: "settings" };

function Toast() {
  const toast = useLib((s) => s.toast);
  return (
    <div
      className={`pointer-events-none fixed inset-x-0 top-4 z-[100] flex justify-center transition-all duration-300 ${
        toast ? "translate-y-0 opacity-100" : "-translate-y-4 opacity-0"
      }`}
    >
      <div className="rounded-full bg-black/85 px-5 py-2 text-sm text-white shadow-xl backdrop-blur">{toast}</div>
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState<Page>({ kind: "discover" });
  const [q, setQ] = useState("");
  const theme = useSettings((s) => s.theme);
  const playlists = useLib((s) => s.playlists);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [queueOpen, setQueueOpen] = useState(false);
  const [pickerTracks, setPickerTracks] = useState<Track[] | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);

  useKeyboardShortcuts();
  useMediaKeys();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    void useLib.getState().init();
    void usePlayer.persist.rehydrate();
    void useSettings.persist.rehydrate();
  }, []);

  /*
   * 返回处理：安卓返回键 / 侧滑手势 / 浏览器后退，统一走一套。
   *
   * 之前只接了 window 的 popstate，桌面浏览器有效，但安卓的系统侧滑手势
   * 走的是 Tauri 原生返回事件，没打通 —— 侧滑会直接退出 App（实测）。
   * 现在接 onBackButtonPress，它会接管默认行为，由我们决定回退到哪。
   *
   * 顺序：先关弹层 → 再回退页面栈 → 栈空才允许退出。
   */
  const pageStack = useRef<Page[]>([]);
  const skipPush = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchSeq = useRef(0);

  const pushPage = (next: Page) => {
    if (skipPush.current) {
      skipPush.current = false;
    } else {
      pageStack.current.push(page);
      try {
        history.pushState({ trace: pageStack.current.length }, "");
      } catch {
        /* 某些环境不支持，忽略 */
      }
    }
    setPage(next);
  };

  // 回退一步；返回 true 表示已处理，false 表示该退出 App 了
  const goBackOne = useCallback((): boolean => {
    if (queueOpen) {
      setQueueOpen(false);
      return true;
    }
    if (lyricsOpen) {
      setLyricsOpen(false);
      return true;
    }
    if (pickerTracks !== null) {
      setPickerTracks(null);
      return true;
    }
    const prev = pageStack.current.pop();
    if (prev) {
      skipPush.current = true;
      setPage(prev);
      return true;
    }
    return false;
  }, [queueOpen, lyricsOpen, pickerTracks]);

  // 桌面浏览器 / 网页端
  useEffect(() => {
    const onPop = () => {
      goBackOne();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [goBackOne]);

  // 安卓：返回键 + 侧滑手势
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;
    (async () => {
      try {
        const { onBackButtonPress } = await import("@tauri-apps/api/app");
        const handle = await onBackButtonPress(() => {
          const handled = goBackOne();
          if (!handled) {
            // 已在一级页，按返回才真的退出
            void import("@tauri-apps/api/app").then((m) => m.exit(0));
          }
        });
        if (disposed) void handle.unregister();
        else unlisten = () => void handle.unregister();
      } catch {
        // 非安卓平台：不注册，交给上面的 popstate
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [goBackOne]);


  const nav = (id: string) => {
    /*
     * 支持 "chart:<id>" 直达某个榜单。
     *
     * Discover 的榜单卡片传的是 `chart:apple-cn` 这种 id，原来这里的
     * 三元链没有对应分支，全部落到最后一个 else → 打开「设置」页。
     * 现在单独识别前缀，并让未知 id 直接不跳（比静默跳到设置页好排查）。
     */
    let next: Page;
    if (id.startsWith("chart:")) next = { kind: "charts", chart: id.slice("chart:".length) };
    else if (id === "discover") next = { kind: "discover" };
    else if (id === "charts") next = { kind: "charts" };
    else if (id === "search") next = { kind: "search" };
    else if (id === "library") next = { kind: "library" };
    else if (id === "settings") next = { kind: "settings" };
    else return;

    // 同一个一级页不重复压栈
    if (next.kind === page.kind && (next.kind !== "search" || page.kind !== "search")) {
      setPage(next);
      return;
    }
    if (next.kind === "search") {
      setTimeout(() => searchInputRef.current?.focus(), 0);
    }
    pushPage(next);
  };

  const goSearch = (kw: string) => {
    const s = kw.trim();
    if (!s) return;
    setQ(s);
    searchSeq.current += 1;
    const next: Page = { kind: "search", q: s, seq: searchSeq.current };
    if (page.kind === "search") setPage(next);
    else pushPage(next);
  };

  const tabId = page.kind === "charts" ? "charts" : page.kind === "search" ? "search" : page.kind === "discover" ? "discover" : "library";

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex min-h-0 min-w-0 flex-1 md:grid md:grid-cols-[220px_1fr]">
        {/* 桌面侧栏 */}
        <aside className="hidden flex-col overflow-y-auto border-r border-[var(--line)] bg-[var(--panel)]/50 px-3 py-4 md:flex">
          <div className="flex items-center gap-2 px-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-sm font-black text-white">T</span>
            <span className="text-base font-extrabold tracking-tight">
              Trace <span className="text-brand">悦听</span>
            </span>
          </div>

          <nav className="mt-5 flex flex-col gap-0.5">
            <SideItem icon={Compass} label="发现音乐" active={page.kind === "discover"} onClick={() => nav("discover")} />
            <SideItem icon={BarChart3} label="排行榜" active={page.kind === "charts"} onClick={() => nav("charts")} />
            <SideItem icon={SearchIcon} label="搜索" active={page.kind === "search"} onClick={() => nav("search")} />
          </nav>

          <div className="mb-1 mt-5 px-3 text-[11px] font-medium tracking-wider text-[var(--muted)]">我的音乐</div>
          <SideItem icon={Heart} label="我喜欢的音乐" active={false} onClick={() => setPage({ kind: "library", view: "favs" })} />
          <SideItem icon={Clock} label="最近播放" active={false} onClick={() => setPage({ kind: "library", view: "recent" })} />

          <div className="mb-1 mt-4 flex items-center justify-between px-3 text-[11px] font-medium tracking-wider text-[var(--muted)]">
            <span>我的歌单</span>
            <button onClick={() => setAdding((a) => !a)} className="rounded p-0.5 hover:text-[var(--text)]">
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {adding && (
            <form
              className="px-1 pb-1"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newName.trim()) return;
                await useLib.getState().createPlaylist(newName.trim());
                setNewName("");
                setAdding(false);
              }}
            >
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="歌单名，回车创建"
                maxLength={40}
                className="w-full rounded-lg bg-[var(--panel2)] px-2.5 py-1.5 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
              />
            </form>
          )}

          {playlists.map((p) => (
            <button
              key={p.id}
              onClick={() => setPage({ kind: "library", view: { id: p.id, name: p.name } })}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--muted)] hover:bg-[var(--panel2)] hover:text-[var(--text)]"
            >
              <Cover src={p.covers[0]} className="h-7 w-7 shrink-0 rounded" />
              <span className="truncate">{p.name}</span>
            </button>
          ))}

          <div className="mt-auto pt-4">
            <SideItem icon={Settings} label="设置" active={page.kind === "settings"} onClick={() => nav("settings")} />
          </div>
        </aside>

        {/* 主区域 */}
        {/*
          min-w-0 必需：flex 子项默认 min-width:auto，会被内容（长歌名、长描述）
          撑开，实测 412px 屏幕下文档宽被撑到 966px，右侧内容被裁掉。
        */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* 桌面顶栏 */}
          <header className="hidden items-center gap-3 px-6 pb-2 pt-4 md:flex">
            <form
              className="relative w-full max-w-md"
              onSubmit={(e) => {
                e.preventDefault();
                goSearch(q);
              }}
            >
              <SearchIcon className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
              <input
                ref={searchInputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  // 与搜索页一致：显式接回车，不依赖 <form onSubmit>
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  goSearch(e.currentTarget.value);
                }}
                enterKeyHint="search"
                placeholder="搜索歌曲、歌手（原唱优先）"
                className="w-full rounded-full bg-[var(--panel)] py-2.5 pl-10 pr-9 text-sm outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent)]/40"
              />
              {q && (
                <button
                  type="button"
                  onClick={() => {
                    setQ("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label="清空搜索"
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-[var(--muted)] hover:text-[var(--text)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </form>
            <div className="ml-auto flex items-center gap-2">
              <button
                onClick={() => useSettings.getState().setTheme(theme === "dark" ? "light" : "dark")}
                className="rounded-full bg-[var(--panel)] p-2.5 text-[var(--muted)] hover:text-[var(--text)]"
              >
                {theme === "dark" ? <Sun className="h-[17px] w-[17px]" /> : <Moon className="h-[17px] w-[17px]" />}
              </button>
            </div>
          </header>

          <main className="min-h-0 flex-1 overflow-y-auto">
            {/*
              移动端：pt 用安全区变量，避开状态栏和刘海
              桌面端：pd 用常规间距
              pb-44 给底部 MiniPlayer(60px) + TabBar(60px) 留空间
            */}
            <div
              className="mx-auto w-full max-w-[1100px] px-4 pb-44 md:px-6 md:pb-8"
              style={{ paddingTop: "calc(var(--safe-top) + 16px)" }}
            >
              {page.kind === "discover" && (
                <Discover onNavigate={nav} onAddToPlaylist={(t) => setPickerTracks([t])} />
              )}
              <Suspense fallback={<PageFallback />}>
                {page.kind === "charts" && <ChartsView initialChart={page.chart} onAddToPlaylist={(t) => setPickerTracks([t])} />}
                {page.kind === "search" && (
                  <SearchView
                    initialQuery={page.q}
                    searchSeq={page.seq}
                    onQueryChange={setQ}
                    onAddToPlaylist={(t) => setPickerTracks([t])}
                  />
                )}
                {page.kind === "library" && (
                  <LibraryView key={JSON.stringify(page.view)} initialView={page.view} onNavigate={nav} onAddToPlaylist={(t) => setPickerTracks([t])} />
                )}
                {page.kind === "settings" && <SettingsView onBack={() => setPage({ kind: "library" })} />}
              </Suspense>
            </div>
          </main>
        </div>
      </div>

      <PlayerBar onOpenQueue={() => setQueueOpen(true)} onOpenLyrics={() => setLyricsOpen(true)} />
      <MiniPlayer onOpenQueue={() => setQueueOpen(true)} onOpenLyrics={() => setLyricsOpen(true)} />
      <TabBar tab={tabId} onTab={nav} />
      <Suspense fallback={null}>
        <QueuePanel open={queueOpen} onClose={() => setQueueOpen(false)} />
        <LyricsView open={lyricsOpen} onClose={() => setLyricsOpen(false)} />
        {pickerTracks && <PlaylistPicker
          tracks={pickerTracks}
          onClose={() => setPickerTracks(null)}
        />}
      </Suspense>
      <FailDialog onSearch={goSearch} />
      <Toast />
      <AudioEngine />
    </div>
  );
}

function SideItem({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof Compass;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
        active ? "bg-[var(--panel2)] font-medium text-[var(--text)]" : "text-[var(--muted)] hover:bg-[var(--panel2)]/60 hover:text-[var(--text)]"
      }`}
    >
      <Icon className={`h-4 w-4 ${active ? "text-[var(--accent)]" : ""}`} />
      {label}
    </button>
  );
}












