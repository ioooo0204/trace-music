import { Heart, Library, Search, BarChart3, Compass, Settings, Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, ListOrdered, Volume2, VolumeX, ListMusic } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SOURCE_META } from "@/lib/providers";
import type { Track } from "@/lib/types";
import { MODE_META, usePlayer, type Mode } from "@/store/player";
import { useSettings } from "@/store/settings";
import type { KeyBinding } from "@/lib/shortcuts";

export function fmtTime(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0:00";
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function Cover({ src, className = "", alt = "" }: { src?: string; className?: string; alt?: string }) {
  return (
    <div className={`overflow-hidden bg-[var(--panel2)] ${className}`}>
      {src ? <img src={src} alt={alt} className="h-full w-full object-cover" loading="lazy" /> : null}
    </div>
  );
}

export function SectionTitle({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="mb-3 mt-6 flex items-end justify-between">
      <div>
        <h2 className="text-lg font-bold tracking-tight">{title}</h2>
        {sub && <p className="mt-0.5 text-xs text-[var(--muted)]">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-12 text-center text-sm text-[var(--muted)]">{children}</div>;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-[var(--panel2)] ${className}`} />;
}

/** 曲目行 */
export function TrackRow({ t, index, onPlay }: { t: Track; index?: number; onPlay: () => void }) {
  const cur = usePlayer((s) => s.queue[s.index]);
  const playing = usePlayer((s) => s.playing);
  const active = cur?.key === t.key;
  return (
    <div
      onClick={onPlay}
      className={`group flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-[var(--panel2)] ${active ? "bg-[var(--panel2)]" : ""}`}
    >
      {index != null && (
        <span className={`w-6 shrink-0 text-center text-xs tabular-nums ${active ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>
          {active && playing ? <EqBars /> : index + 1}
        </span>
      )}
      <Cover src={t.cover} className="h-11 w-11 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        <div className={`flex items-center gap-2 truncate text-sm font-medium ${active ? "text-[var(--accent)]" : ""}`}>
          <span className="truncate">{t.title}</span>
          {t.original && (
            <span className="shrink-0 rounded bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-normal text-[var(--accent)]">原唱</span>
          )}
          {t.rough && (
            <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-normal text-amber-400">音质一般</span>
          )}
        </div>
        <div className="truncate text-xs text-[var(--muted)]">
          {t.artist}
          {t.album ? ` · ${t.album}` : ""}
        </div>
      </div>
      <div className="shrink-0 text-[10px] text-[var(--muted)] opacity-70">{SOURCE_META[t.source].name}</div>
      <div className="shrink-0 text-[11px] tabular-nums text-[var(--muted)]">{t.duration ? fmtTime(t.duration) : ""}</div>
      <button
        aria-label="收藏"
        onClick={(e) => {
          e.stopPropagation();
        }}
        className="shrink-0 rounded p-1 text-[var(--muted)] opacity-0 transition-opacity hover:text-[var(--accent)] group-hover:opacity-100"
      >
        <Heart className="h-4 w-4" />
      </button>
    </div>
  );
}

function EqBars() {
  return (
    <span className="inline-flex h-3 items-end gap-0.5">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="w-0.5 bg-[var(--accent)]"
          style={{ height: `${[60, 100, 40][i]}%`, animation: `eq 0.9s ease-in-out ${i * 0.15}s infinite` }}
        />
      ))}
    </span>
  );
}

/** 播放全部按钮 */
/**
 * 「播放全部」。
 *
 * 固定从第一首开始，与市面软件一致（网易云 / QQ 音乐都是这样）。
 * 想随机播放在播放条的模式按钮里切「随机播放」。
 * 原来这里读设置页的 playAllShuffle 开关，已按需求删除 —— 功能与模式按钮重复。
 */
export function PlayAll({ tracks }: { tracks: Track[] }) {
  if (!tracks.length) return null;
  return (
    <button
      onClick={() => usePlayer.getState().playList(tracks, 0)}
      className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white"
    >
      <Play className="h-4 w-4 fill-current" /> 播放全部
    </button>
  );
}

/**
 * 播放模式按钮。
 *
 * 四种模式循环切换：列表循环 → 单曲循环 → 随机播放 → 顺序播放。
 * size 用于手机端（小一点），默认桌面尺寸。
 */
export function ModeButton({ size = "md" }: { size?: "sm" | "md" }) {
  const mode = usePlayer((s) => s.mode);
  const cycle = usePlayer((s) => s.cycleMode);
  const icons: Record<Mode, typeof Repeat> = { loop: Repeat, single: Repeat1, shuffle: Shuffle, list: ListOrdered };
  const Icon = icons[mode];
  const active = mode === "single" || mode === "shuffle";
  return (
    <button
      title={MODE_META[mode].label}
      aria-label={MODE_META[mode].label}
      onClick={(e) => {
        e.stopPropagation();
        cycle();
      }}
      className={`shrink-0 rounded-full transition-colors ${
        size === "sm" ? "p-2" : "p-2"
      } ${active ? "text-[var(--accent)]" : "text-[var(--muted)] hover:text-[var(--text)]"}`}
    >
      <Icon className={size === "sm" ? "h-4 w-4" : "h-4 w-4"} />
    </button>
  );
}

/** 进度条 */
/**
 * 进度条（桌面端）。
 *
 * 拖动时实时预览时间，松手才真正跳转 —— 与手机端迷你条、
 * 歌词页的手感一致。原来每移动一像素就 seek 一次，
 * 拖动过程音频会疯狂抖动。
 */
export function ProgressBar({ compact }: { compact?: boolean }) {
  const cur = usePlayer((s) => s.currentTime);
  const dur = usePlayer((s) => s.duration);
  const track = usePlayer((s) => s.queue[s.index]);
  const total = dur || track?.duration || 0;
  const barRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);

  const shown = preview ?? cur;

  const ratioFromEvent = (clientX: number): number | null => {
    const el = barRef.current;
    if (!el || !total) return null;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const commit = (clientX: number) => {
    const r = ratioFromEvent(clientX);
    if (r === null) return;
    usePlayer.getState().seekTo(r * total);
    setPreview(null);
    setDragging(false);
  };

  return (
    <div className="flex w-full items-center gap-2 text-[11px] tabular-nums text-[var(--muted)]">
      <span className={compact ? "w-9 text-right" : "w-10 text-right"}>{fmtTime(shown)}</span>
      <div
        ref={barRef}
        onMouseDown={(e) => {
          setDragging(true);
          const r = ratioFromEvent(e.clientX);
          if (r !== null) setPreview(r * total);
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          const r = ratioFromEvent(e.clientX);
          if (r !== null) setPreview(r * total);
        }}
        onMouseUp={(e) => dragging && commit(e.clientX)}
        onMouseLeave={() => {
          if (dragging) {
            setPreview(null);
            setDragging(false);
          }
        }}
        className="group relative flex-1 cursor-pointer py-2"
      >
        <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--panel2)]">
          <div
            className="h-full bg-[var(--accent)]"
            style={{ width: total ? `${Math.min(100, (shown / total) * 100)}%` : "0%" }}
          />
        </div>
      </div>
      <span className={compact ? "w-9" : "w-10"}>{fmtTime(total)}</span>
    </div>
  );
}

/** 底部播放条（桌面） */
export function PlayerBar({ onOpenQueue, onOpenLyrics }: { onOpenQueue?: () => void; onOpenLyrics?: () => void }) {
  const track = usePlayer((s) => s.queue[s.index]);
  const playing = usePlayer((s) => s.playing);
  const loading = usePlayer((s) => s.loading);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const toggle = usePlayer((s) => s.toggle);
  const next = usePlayer((s) => s.next);
  const prev = usePlayer((s) => s.prev);
  const quality = usePlayer((s) => s.quality);
  const setQuality = usePlayer((s) => s.setQuality);
  const queueLen = usePlayer((s) => s.queue.length);

  if (!track) return null;

  const qs = track.qualities;

  return (
    <footer className="border-t border-[var(--line)] bg-[var(--glass)] backdrop-blur-xl">
      {/*
        整条播放栏可点进歌词页，与手机端一致。

        注意：stopPropagation 只能加在具体控件上，不能加在布局容器上 ——
        加在容器（比如中间那一列、右侧那一块）会把整片区域的点击都吞掉，
        用户点容器里的空白处就没反应。之前就是踩了这个坑。
      */}
      <div
        onClick={onOpenLyrics}
        className={`flex items-center gap-4 px-4 py-2.5 ${onOpenLyrics ? "cursor-pointer" : ""}`}
      >
        <div className="flex min-w-0 items-center gap-3 md:w-[240px]">
          <Cover src={track.cover} className="h-11 w-11 shrink-0 rounded-lg" />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{track.title}</div>
            <div className="truncate text-xs text-[var(--muted)]">{track.artist}</div>
          </div>
        </div>

        <div className="flex flex-1 flex-col items-center gap-1">
          <div className="flex items-center gap-3">
            <ModeButton />
            <button
              onClick={(e) => {
                e.stopPropagation();
                prev();
              }}
              className="rounded-full p-2 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggle();
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-white shadow-lg"
            >
              {loading && playing ? (
                <span className="text-xs">…</span>
              ) : playing ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              )}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                next(false);
              }}
              className="rounded-full p-2 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <SkipForward className="h-4 w-4" />
            </button>
            {qs && qs.length > 0 && (
              <select
                value={quality}
                onChange={(e) => setQuality(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                className="rounded-md bg-[var(--panel2)] px-2 py-1 text-[11px] text-[var(--muted)] outline-none"
                title="音质"
              >
                {qs.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          {/* 进度条内部自己 stopPropagation，外层容器不拦 */}
          <div onClick={(e) => e.stopPropagation()} className="w-full">
            <ProgressBar compact />
          </div>
        </div>

        <div className="hidden items-center gap-2 md:flex md:w-[180px] md:justify-end">
          {onOpenQueue && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenQueue();
              }}
              className="relative rounded p-1.5 text-[var(--muted)] hover:text-[var(--text)]"
              title="播放队列"
              aria-label="播放队列"
            >
              <ListMusic className="h-4 w-4" />
              {queueLen > 1 && (
                <span className="absolute -right-0.5 -top-0.5 rounded-full bg-[var(--accent)] px-1 text-[9px] leading-tight text-white">
                  {queueLen > 99 ? "99+" : queueLen}
                </span>
              )}
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              usePlayer.getState().toggleMute();
            }}
            className="rounded p-1.5 text-[var(--muted)] hover:text-[var(--text)]"
          >
            {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={muted ? 0 : volume}
            onChange={(e) => usePlayer.getState().setVolume(Number(e.target.value))}
            onClick={(e) => e.stopPropagation()}
            className="h-1 w-24 accent-[var(--accent)]"
          />
          <span className="text-[10px] text-[var(--muted)]">{SOURCE_META[track.source].name}</span>
        </div>
      </div>
    </footer>
  );
}

/** 移动端迷你播放条 */
/**
 * 移动端迷你播放条。
 *
 * 交互对齐市面软件（网易云 / QQ 音乐）：
 *  - 点整条任意位置进入歌词页（不再需要单独的麦克风按钮）
 *  - 底部有一条可拖动的进度条，触摸区 24px 高防误触
 *  - 播放/暂停、队列按钮各自 stopPropagation，不会误触进歌词
 */
export function MiniPlayer({ onOpenQueue, onOpenLyrics }: { onOpenQueue?: () => void; onOpenLyrics?: () => void }) {
  const track = usePlayer((s) => s.queue[s.index]);
  const playing = usePlayer((s) => s.playing);
  const queueLen = usePlayer((s) => s.queue.length);
  const cur = usePlayer((s) => s.currentTime);
  const dur = usePlayer((s) => s.duration);
  const barRef = useRef<HTMLDivElement>(null);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  if (!track) return null;

  const total = dur || track.duration || 0;
  const ratio = dragRatio ?? (total > 0 ? Math.min(1, cur / total) : 0);

  const seekFromClientX = (clientX: number, commit: boolean) => {
    const el = barRef.current;
    if (!el || !total) return;
    const rect = el.getBoundingClientRect();
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setDragRatio(r);
    if (commit) {
      usePlayer.getState().seekTo(r * total);
      setDragRatio(null);
      setDragging(false);
    }
  };

  return (
    <div
      onClick={onOpenLyrics}
      // bottom 偏移要加上安全区，否则会被 TabBar 的安全区内边距顶开
      className="fixed inset-x-0 z-30 mx-2 rounded-xl bg-[var(--panel)]/95 shadow-lg backdrop-blur md:hidden"
      style={{ bottom: "calc(var(--safe-bottom) + 62px)", marginBottom: 4 }}
    >
      <div className="flex items-center gap-3 px-3 pb-1 pt-2">
        <Cover src={track.cover} className="h-9 w-9 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium">{track.title}</div>
          <div className="truncate text-[10px] text-[var(--muted)]">{track.artist}</div>
        </div>
        {onOpenQueue && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOpenQueue();
            }}
            className="relative rounded-full p-2 text-[var(--muted)]"
            aria-label="播放队列"
          >
            <ListMusic className="h-4 w-4" />
            {queueLen > 1 && (
              <span className="absolute -right-0.5 top-0 rounded-full bg-[var(--accent)] px-1 text-[9px] leading-tight text-white">
                {queueLen > 99 ? "99+" : queueLen}
              </span>
            )}
          </button>
        )}
        {/* 播放模式：手机端原来完全没有，只能顺序播 */}
        <ModeButton size="sm" />
        <button
          onClick={(e) => {
            e.stopPropagation();
            usePlayer.getState().toggle();
          }}
          className="rounded-full bg-brand p-2 text-white"
          aria-label={playing ? "暂停" : "播放"}
        >
          {playing ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
        </button>
      </div>

      {/*
        进度条：视觉 2px，触摸区 24px。
        用 onTouchStart/Move/End 处理拖动，onClick 交给父级进歌词，
        所以拖动时 stopPropagation，避免松手误触发进歌词页。
      */}
      <div
        ref={barRef}
        className="relative flex h-6 items-center px-3"
        onTouchStart={(e) => {
          e.stopPropagation();
          setDragging(true);
          seekFromClientX(e.touches[0].clientX, false);
        }}
        onTouchMove={(e) => {
          e.stopPropagation();
          if (dragging) seekFromClientX(e.touches[0].clientX, false);
        }}
        onTouchEnd={(e) => {
          e.stopPropagation();
          if (dragging) seekFromClientX(e.changedTouches[0].clientX, true);
        }}
        onMouseDown={(e) => {
          e.stopPropagation();
          setDragging(true);
          seekFromClientX(e.clientX, false);
        }}
        onMouseMove={(e) => {
          if (dragging) seekFromClientX(e.clientX, false);
        }}
        onMouseUp={(e) => {
          if (dragging) seekFromClientX(e.clientX, true);
        }}
        onMouseLeave={() => {
          if (dragging) {
            setDragRatio(null);
            setDragging(false);
          }
        }}
      >
        <div className="relative h-0.5 w-full overflow-hidden rounded-full bg-white/15">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]"
            style={{ width: `${ratio * 100}%` }}
          />
        </div>
        <span
          className="pointer-events-none absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-[var(--accent)]"
          style={{ left: `calc(${ratio * 100}% - 4px)`, marginLeft: 12 }}
        />
      </div>
    </div>
  );
}

/** 底部 Tab（移动端） */
export function TabBar({ tab, onTab }: { tab: string; onTab: (t: string) => void }) {
  const tabs = [
    { id: "discover", label: "发现", icon: Compass },
    { id: "charts", label: "榜单", icon: BarChart3 },
    { id: "search", label: "搜索", icon: Search },
    { id: "library", label: "我的", icon: Library },
  ];
  return (
    // safe-b 在 index.css 里定义为 padding-bottom: env(safe-area-inset-bottom)
    <nav className="safe-b fixed inset-x-0 bottom-0 z-40 flex border-t border-[var(--line)] bg-[var(--glass)] backdrop-blur-xl md:hidden">
      {tabs.map((t) => {
        const active = tab === t.id;
        return (
          <button
            key={t.id}
            onClick={() => onTab(t.id)}
            className={`flex h-[60px] flex-1 flex-col items-center justify-center gap-1 text-[11px] ${active ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}
          >
            <t.icon className="h-5 w-5" />
            {t.label}
          </button>
        );
      })}
    </nav>
  );
}

/** 键盘快捷键 */
/**
 * 应用内快捷键。
 *
 * 键位从 useSettings.appKeys 读，用户在设置页改完立即生效。
 * 依赖 appKeys 而不是空数组：改键后要重新绑定监听器。
 */
export function useKeyboardShortcuts() {
  const appKeys = useSettings((s) => s.appKeys);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable))
        return;

      const hit = (b: KeyBinding) =>
        b.code === e.code && b.ctrl === e.ctrlKey && b.alt === e.altKey && b.shift === e.shiftKey && b.meta === e.metaKey;

      const p = usePlayer.getState();
      if (hit(appKeys.toggle)) {
        e.preventDefault();
        p.toggle();
      } else if (hit(appKeys.next)) {
        e.preventDefault();
        p.next(false);
      } else if (hit(appKeys.prev)) {
        e.preventDefault();
        p.prev();
      } else if (hit(appKeys.mute)) {
        e.preventDefault();
        p.toggleMute();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [appKeys]);
}

export { ListMusic, Settings };







