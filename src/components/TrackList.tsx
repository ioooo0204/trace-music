import { memo } from "react";
import { ChevronDown, ChevronUp, Heart, ListPlus, Play, Trash2 } from "lucide-react";
import { SOURCE_META } from "@/lib/providers";
import { searchAll } from "@/lib/search";
import type { Track } from "@/lib/types";
import { useLib } from "@/store/library";
import { usePlayer } from "@/store/player";
import { useSettings } from "@/store/settings";
import { Cover, fmtTime } from "./ui";

/**
 * 榜单里的是 Apple Music 曲目（只有 30 秒试听）。
 * 点击时先去聚合源找同款完整版，找到就播完整版，找不到才退回试听。
 */
async function resolvePlayable(t: Track): Promise<Track> {
  if (t.source !== "itunes") return t;
  try {
    const found = await searchAll(`${t.title} ${t.artist}`, {
      sources: useSettings.getState().sources.filter((s) => s !== "itunes"),
      allowBiliFallback: false,
    });
    // 找同名同歌手的
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
    const hit =
      found.find((x) => norm(x.title) === norm(t.title) && norm(x.artist).includes(norm(t.artist).slice(0, 4))) ??
      found.find((x) => norm(x.title) === norm(t.title)) ??
      found[0];
    if (hit) return { ...hit, cover: hit.cover ?? t.cover, album: hit.album ?? t.album };
  } catch {
    /* 搜不到就用试听 */
  }
  return t;
}

export default function TrackList({
  tracks,
  showCover = true,
  onAddToPlaylist,
  onRemove,
  onMove,
}: {
  tracks: Track[];
  showCover?: boolean;
  /** 传入则每行显示「添加到歌单」按钮 */
  onAddToPlaylist?: (t: Track) => void;
  /** 传入则每行显示「移除」按钮（歌单内用） */
  onRemove?: (t: Track) => void;
  /** 传入则每行显示上移/下移按钮（歌单内排序用） */
  onMove?: (from: number, to: number) => void;
}) {
  const cur = usePlayer((s) => s.queue[s.index]);
  const playing = usePlayer((s) => s.playing);
  const favKeys = useLib((s) => s.favKeys);

  const play = async (index: number) => {
    const t = tracks[index];
    if (t.source === "itunes") {
      useLib.getState().say("正在查找完整版…");
      const resolved = await resolvePlayable(t);
      if (resolved.source === "itunes") useLib.getState().say("仅找到 30 秒试听");
      const queue = tracks.map((x, i) => (i === index ? resolved : x));
      usePlayer.getState().playList(queue, index);
      return;
    }
    usePlayer.getState().playList(tracks, index);
  };

  return (
    <div className="space-y-0.5">
      {tracks.map((t, i) => (
        <TrackRow
          key={`${t.key}-${i}`}
          t={t}
          index={i}
          active={cur?.key === t.key}
          playing={playing}
          showCover={showCover}
          isFav={!!favKeys[t.key]}
          isFirst={i === 0}
          isLast={i === tracks.length - 1}
          onPlay={play}
          onMove={onMove}
          onRemove={onRemove}
          onAddToPlaylist={onAddToPlaylist}
        />
      ))}
    </div>
  );
}




/**
 * 单行歌曲。
 *
 * 抽成 memo 组件：原来整个列表在一个函数里 map，收藏任意一首会让
 * 全部 40+ 行一起重渲染。memo 后只有 fav 状态或高亮行变化才重渲染。
 *
 * 比较函数只比关键字段，tracks 数组本身每次都是新引用，不能直接比。
 */
const TrackRow = memo(function TrackRow({
  t,
  index,
  active,
  playing,
  showCover,
  isFav,
  isFirst,
  isLast,
  onPlay,
  onMove,
  onRemove,
  onAddToPlaylist,
}: {
  t: Track;
  index: number;
  active: boolean;
  playing: boolean;
  showCover: boolean;
  isFav: boolean;
  isFirst: boolean;
  isLast: boolean;
  onPlay: (i: number) => void;
  onMove?: (from: number, to: number) => void;
  onRemove?: (t: Track) => void;
  onAddToPlaylist?: (t: Track) => void;
}) {
  return (
    <div
      onClick={() => onPlay(index)}
      className={`group flex cursor-pointer items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--panel2)] ${active ? "bg-[var(--panel2)]" : ""}`}
    >
      <span className={`w-6 shrink-0 text-center text-xs tabular-nums ${active ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>
        {active && playing ? (
          <span className="inline-flex h-3 items-end gap-0.5">
            {[0, 1, 2].map((k) => (
              <span
                key={k}
                className="w-0.5 bg-[var(--accent)]"
                style={{ height: `${[60, 100, 40][k]}%`, animation: `eq 0.9s ease-in-out ${k * 0.15}s infinite` }}
              />
            ))}
          </span>
        ) : (
          index + 1
        )}
      </span>

      {showCover && <Cover src={t.cover} className="h-10 w-10 shrink-0 rounded-lg" />}

      <div className="min-w-0 flex-1">
        <div className={`flex items-center gap-2 truncate text-sm ${active ? "font-medium text-[var(--accent)]" : ""}`}>
          <span className="truncate">{t.title}</span>
          {t.original && (
            <span className="shrink-0 rounded bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] text-[var(--accent)]">原唱</span>
          )}
          {t.rough && (
            <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">音质一般</span>
          )}
        </div>
        <div className="truncate text-xs text-[var(--muted)]">
          {t.artist}
          {t.album ? ` · ${t.album}` : ""}
        </div>
      </div>

      <span className="hidden shrink-0 text-[10px] text-[var(--muted)] opacity-60 sm:block">
        {SOURCE_META[t.source].name}
      </span>
      <span className="shrink-0 text-[11px] tabular-nums text-[var(--muted)]">{t.duration ? fmtTime(t.duration) : ""}</span>

      {onMove && (
        <div className="flex shrink-0 flex-col">
          <button
            aria-label="上移"
            disabled={isFirst}
            onClick={(e) => {
              e.stopPropagation();
              onMove(index, index - 1);
            }}
            className="rounded px-1 text-[var(--muted)] hover:text-[var(--accent)] disabled:opacity-20"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            aria-label="下移"
            disabled={isLast}
            onClick={(e) => {
              e.stopPropagation();
              onMove(index, index + 1);
            }}
            className="rounded px-1 text-[var(--muted)] hover:text-[var(--accent)] disabled:opacity-20"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {onRemove && (
        <button
          aria-label="从歌单移除"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(t);
          }}
          className="shrink-0 rounded p-1.5 text-[var(--muted)] transition-colors hover:text-red-400"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}

      {onAddToPlaylist && (
        <button
          aria-label="添加到歌单"
          onClick={(e) => {
            e.stopPropagation();
            onAddToPlaylist(t);
          }}
          className="shrink-0 rounded p-1.5 text-[var(--muted)] transition-opacity hover:text-[var(--accent)] [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
        >
          <ListPlus className="h-4 w-4" />
        </button>
      )}

      <button
        aria-label="收藏"
        onClick={(e) => {
          e.stopPropagation();
          void useLib.getState().toggleFav(t);
        }}
        className={`shrink-0 rounded p-1.5 transition-opacity ${
          isFav
            ? "text-[var(--accent)]"
            : "text-[var(--muted)] opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
        }`}
      >
        <Heart className={`h-4 w-4 ${isFav ? "fill-current" : ""}`} />
      </button>

      <Play className="hidden h-3.5 w-3.5 shrink-0 text-[var(--muted)] opacity-0 group-hover:opacity-100 [@media(hover:hover)]:block" />
    </div>
  );
}, (a, b) =>
  a.t.key === b.t.key &&
  a.index === b.index &&
  a.active === b.active &&
  a.playing === b.playing &&
  a.isFav === b.isFav &&
  a.showCover === b.showCover &&
  a.isFirst === b.isFirst &&
  a.isLast === b.isLast &&
  !!a.onMove === !!b.onMove &&
  !!a.onRemove === !!b.onRemove &&
  !!a.onAddToPlaylist === !!b.onAddToPlaylist,
);
