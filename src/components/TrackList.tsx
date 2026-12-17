import { fmtTime } from "@/lib/time";
import { memo, useCallback } from "react";
import { ChevronDown, ChevronUp, Heart, ListPlus, Play, Trash2 } from "lucide-react";
import { originalQuery } from "@/lib/rank";
import { SOURCE_META } from "@/lib/providers";
import type { Track } from "@/lib/types";
import { useLib } from "@/store/library";
import { usePlayer } from "@/store/player";
import { SourceLink } from "./SourceLink";
import { Cover } from "./ui";

export default function TrackList({
  tracks,
  showCover = true,
  onFindOriginal,
  onAddToPlaylist,
  onRemove,
  onMove,
}: {
  tracks: Track[];
  showCover?: boolean;
  onFindOriginal?: (q: string) => void;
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

  const play = useCallback((index: number) => {
    usePlayer.getState().playList(tracks, index);
  }, [tracks]);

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
          onFindOriginal={onFindOriginal}
          onAddToPlaylist={onAddToPlaylist}
        />
      ))}
    </div>
  );
}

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
  onFindOriginal,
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
  onFindOriginal?: (q: string) => void;
  onAddToPlaylist?: (t: Track) => void;
}) {
  return (
    <div
      onClick={() => onPlay(index)}
      className={`group flex cursor-pointer items-center gap-1 sm:gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--panel2)] ${active ? "bg-[var(--panel2)]" : ""}`}
    >
      <span className={`w-6 shrink-0 text-center text-xs tabular-nums ${active ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>
        {active && playing ? (
          <span className="inline-flex h-3 items-end gap-0.5">
            {[0, 1, 2].map((k) => (
              <span
                key={k}
                className="eq-bar w-0.5 bg-[var(--accent)]"
                style={{ height: "100%", animationDelay: `${k * 0.15}s` }}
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
          {t.original && t.evidence?.length && (
            <span className="shrink-0 rounded bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] text-[var(--accent)]" title={t.evidence.map((id) => SOURCE_META[id].name).join("、") + " 的歌名与歌手一致"}>原唱候选</span>
          )}
          {t.source === "archive" && <span className="shrink-0 text-xs text-amber-500">开放 MP3 · 版本未核验</span>}
          {t.rough && t.source === "bili" && (
            <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">视频来源</span>
          )}
        </div>
        <div className="truncate text-xs text-[var(--muted)]">
          {t.artist}{t.license ? " · " + t.license : ""}
          {t.album ? ` · ${t.album}` : ""}
        </div>
      </div>

      {onFindOriginal && !t.original && (
        <button type="button" className="shrink-0 rounded-lg px-1 py-2 text-[11px] text-[var(--muted)] hover:text-[var(--accent)]"
          title={"查原唱 · " + originalQuery(t)}
          onClick={(e) => {
            e.stopPropagation();
            onFindOriginal(originalQuery(t));
          }}>查原唱</button>
      )}
      {t.full && t.pageUrl && <SourceLink track={t} />}
      <span className="hidden shrink-0 text-[10px] text-[var(--muted)] sm:block">
        {SOURCE_META[t.source].name}{t.alts?.length ? " +" + t.alts.length : ""}
      </span>
      <span className="hidden shrink-0 text-[11px] tabular-nums sm:block text-[var(--muted)]">{t.duration ? fmtTime(t.duration) : ""}</span>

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
});
