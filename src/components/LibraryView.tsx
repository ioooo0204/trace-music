import { ChevronRight, Clock, Heart, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { reorderPlaylist } from "@/lib/db";
import type { Track } from "@/lib/types";
import { clearHistory, fetchHistory, fetchPlaylistTracks, removeFromPlaylist, useLib } from "@/store/library";
import TrackList from "./TrackList";
import { Cover, Empty, ModeButton, PlayAll, SectionTitle } from "./ui";

type View = { kind: "root" } | { kind: "favs" } | { kind: "recent" } | { kind: "playlist"; id: number; name: string };

export default function LibraryView({
  onNavigate,
  onAddToPlaylist,
  initialView,
}: {
  onNavigate: (p: string) => void;
  onAddToPlaylist?: (t: Track) => void;
  /** 桌面侧边栏直接跳到某个子页（我喜欢的 / 最近播放 / 具体歌单） */
  initialView?: "favs" | "recent" | { id: number; name: string };
}) {
  const [view, setView] = useState<View>(() => {
    if (initialView === "favs") return { kind: "favs" };
    if (initialView === "recent") return { kind: "recent" };
    if (initialView && typeof initialView === "object") {
      return { kind: "playlist", id: initialView.id, name: initialView.name };
    }
    return { kind: "root" };
  });

  // 侧栏再次点击不同歌单时同步过来
  useEffect(() => {
    if (initialView === "favs") setView({ kind: "favs" });
    else if (initialView === "recent") setView({ kind: "recent" });
    else if (initialView && typeof initialView === "object") {
      setView({ kind: "playlist", id: initialView.id, name: initialView.name });
    } else setView({ kind: "root" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialView === "favs" ? "favs" : initialView === "recent" ? "recent" : JSON.stringify(initialView)]);
  const favs = useLib((s) => s.favs);
  const playlists = useLib((s) => s.playlists);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  useEffect(() => {
    void useLib.getState().init();
  }, []);

  if (view.kind === "favs") return <SubList title="我喜欢的音乐" load={() => Promise.resolve(favs)} onBack={() => setView({ kind: "root" })} onAddToPlaylist={onAddToPlaylist} />;
  if (view.kind === "recent")
    return <SubList title="最近播放" load={() => fetchHistory(100)} onBack={() => setView({ kind: "root" })} clearable onAddToPlaylist={onAddToPlaylist} />;
  if (view.kind === "playlist")
    return (
      <SubList
        title={view.name}
        load={() => fetchPlaylistTracks(view.id)}
        onBack={() => setView({ kind: "root" })}
        playlistId={view.id}
        onAddToPlaylist={onAddToPlaylist}
      />
    );

  return (
    <div>
      <h1 className="mb-5 text-2xl font-black tracking-tight">我的音乐</h1>

      <div className="space-y-1">
        <Row
          icon={<Heart className="h-5 w-5 text-[var(--accent)]" />}
          title="我喜欢的音乐"
          sub={`${favs.length} 首`}
          onClick={() => setView({ kind: "favs" })}
        />
        <Row
          icon={<Clock className="h-5 w-5 text-[var(--muted)]" />}
          title="最近播放"
          sub="按播放时间排序"
          onClick={() => setView({ kind: "recent" })}
        />
      </div>

      <SectionTitle
        title="我的歌单"
        sub={`${playlists.length} 个`}
        action={
          <button onClick={() => setAdding((a) => !a)} className="flex items-center gap-1 text-sm text-[var(--accent)]">
            <Plus className="h-4 w-4" /> 新建
          </button>
        }
      />

      {adding && (
        <form
          className="mb-3 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            await useLib.getState().createPlaylist(name.trim());
            setName("");
            setAdding(false);
          }}
        >
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="歌单名称，回车创建"
            maxLength={40}
            className="flex-1 rounded-xl bg-[var(--panel)] px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
          />
          <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 text-sm text-white">
            创建
          </button>
        </form>
      )}

      {playlists.length === 0 && !adding ? (
        <Empty>还没有歌单，点右上角新建</Empty>
      ) : (
        <div className="space-y-1">
          {playlists.map((p) => (
            <div
              key={p.id}
              onClick={() => setView({ kind: "playlist", id: p.id, name: p.name })}
              className="group flex cursor-pointer items-center gap-3 rounded-xl px-2 py-2 hover:bg-[var(--panel2)]"
            >
              <Cover src={p.covers[0]} className="h-11 w-11 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{p.name}</div>
                <div className="text-xs text-[var(--muted)]">{p.count} 首</div>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const next = prompt(`重命名歌单「${p.name}」`, p.name);
                  if (next && next.trim() && next.trim() !== p.name) {
                    void useLib.getState().renamePlaylist(p.id, next.trim());
                    // 用函数式更新，避免外层 view 已被类型收窄
                    setView((v) =>
                      v.kind === "playlist" && v.id === p.id ? { kind: "playlist", id: p.id, name: next.trim() } : v,
                    );
                  }
                }}
                className="rounded p-1.5 text-[var(--muted)] opacity-100 hover:text-[var(--accent)] md:opacity-0 md:group-hover:opacity-100"
                aria-label="重命名歌单"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirm(`删除歌单「${p.name}」？`)) void useLib.getState().deletePlaylist(p.id);
                }}
                className="rounded p-1.5 text-[var(--muted)] opacity-100 hover:text-red-400 md:opacity-0 md:group-hover:opacity-100"
                aria-label="删除歌单"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      <SectionTitle title="设置" />
      <Row icon={<span className="text-lg">⚙️</span>} title="设置" sub="音源、音质、主题" onClick={() => onNavigate("settings")} />
    </div>
  );
}

function Row({ icon, title, sub, onClick }: { icon: React.ReactNode; title: string; sub?: string; onClick: () => void }) {
  return (
    <div onClick={onClick} className="flex cursor-pointer items-center gap-3 rounded-xl px-2 py-3 hover:bg-[var(--panel2)]">
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--panel)]">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{title}</div>
        {sub && <div className="text-xs text-[var(--muted)]">{sub}</div>}
      </div>
      <ChevronRight className="h-4 w-4 text-[var(--muted)]" />
    </div>
  );
}

function SubList({
  title,
  load,
  onBack,
  clearable,
  playlistId,
  onAddToPlaylist,
}: {
  title: string;
  load: () => Promise<Track[]>;
  onBack: () => void;
  clearable?: boolean;
  playlistId?: number;
  onAddToPlaylist?: (t: Track) => void;
}) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  /*
   * 依赖里带上 title 才能重载。
   *
   * 三个 SubList 是同一个组件实例（条件 return，位置不变），从歌单 A 点到
   * 歌单 B 时只换了 props，依赖数组为空 → effect 不重跑 → 标题变成 B 而
   * 列表还是 A 的歌。title 在每个分支都不同，用它当 key 足够。
   */
  useEffect(() => {
    let alive = true;
    setLoading(true);
    load().then((t) => {
      if (alive) {
        setTracks(t);
        setLoading(false);
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title]);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <button onClick={onBack} className="text-sm text-[var(--muted)]">
          ← 返回
        </button>
        {clearable && tracks.length > 0 && (
          <button
            onClick={async () => {
              await clearHistory();
              setTracks([]);
            }}
            className="text-xs text-[var(--muted)] hover:text-red-400"
          >
            清空
          </button>
        )}
        {playlistId != null && <span className="text-xs text-[var(--muted)]">{tracks.length} 首</span>}
      </div>
      <h1 className="mb-3 text-2xl font-black tracking-tight">{title}</h1>

      {/*
        收藏页 / 歌单页的操作栏：播放全部 + 播放模式。
        对齐市面软件：进到「我喜欢的音乐」或某个歌单，第一眼就能整张播放并切模式。
      */}
      {!loading && tracks.length > 0 && (
        <div className="mb-4 flex items-center gap-2">
          <PlayAll tracks={tracks} />
          <ModeButton />
          <span className="ml-auto text-xs text-[var(--muted)]">{tracks.length} 首</span>
        </div>
      )}

      {loading ? (
        <Empty>加载中…</Empty>
      ) : tracks.length ? (
        <TrackList
          tracks={tracks}
          onAddToPlaylist={onAddToPlaylist}
          onMove={
            playlistId != null && tracks.length > 1
              ? (from, to) => {
                  const next = [...tracks];
                  const [moved] = next.splice(from, 1);
                  next.splice(to, 0, moved);
                  setTracks(next);
                  void reorderPlaylist(
                    playlistId,
                    next.map((x) => x.key),
                  );
                }
              : undefined
          }
          onRemove={
            playlistId != null
              ? (t) => {
                  void removeFromPlaylist(playlistId, t.key).then(() =>
                    setTracks((prev) => prev.filter((x) => x.key !== t.key)),
                  );
                }
              : undefined
          }
        />
      ) : (
        <Empty>还没有歌曲</Empty>
      )}
    </div>
  );
}










