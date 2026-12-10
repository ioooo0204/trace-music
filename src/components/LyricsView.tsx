import { Music2, Pause, Play, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchLyrics } from "@/lib/client";
import { activeLineIndex, type Lyrics } from "@/lib/lyrics";
import { usePlayer } from "@/store/player";
import { Cover, fmtTime, ModeButton } from "./ui";

/**
 * 全屏歌词页。
 *
 * 交互对齐市面软件（网易云 / QQ 音乐）：
 *  - 顶部一条可拖动的进度条
 *  - 在歌词区上下滑动也能调进度：拖动时歌词跟随预览，松手才真正跳转
 *  - 点某一句直接跳到那一句
 *
 * 数据来源见 client.ts 的 fetchLyrics。
 */
export default function LyricsView({ open, onClose }: { open: boolean; onClose: () => void }) {
  const track = usePlayer((s) => s.queue[s.index]);
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const playing = usePlayer((s) => s.playing);

  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  // 拖动预览的时间（null 表示未拖动）
  const [preview, setPreview] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  // 拖动歌词区时的起点信息
  const dragStart = useRef<{ y: number; time: number } | null>(null);

  const total = duration || track?.duration || 0;
  // 拖动时用预览时间驱动歌词高亮，松手才真正 seek
  const effectiveTime = preview ?? currentTime;

  // 换歌或打开时重新取词
  useEffect(() => {
    if (!open || !track) return;
    let alive = true;
    setLoading(true);
    setFailed(false);
    setLyrics(null);
    fetchLyrics(track)
      .then((l) => {
        if (!alive) return;
        setLyrics(l);
        if (!l) setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, track?.key]);

  // 纯文本歌词没有时间轴，不做逐行高亮
  const idx = useMemo(
    () => (lyrics && !lyrics.plain ? activeLineIndex(lyrics.lines, effectiveTime) : -1),
    [lyrics, effectiveTime],
  );

  // 当前行滚动到容器中部（拖动时不自动滚，避免和手势打架）
  useEffect(() => {
    if (!open || dragging) return;
    const el = activeRef.current;
    const box = containerRef.current;
    if (!el || !box) return;
    const target = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }, [idx, open, dragging]);

  if (!open || !track) return null;

  const ratio = total > 0 ? Math.max(0, Math.min(1, effectiveTime / total)) : 0;

  const commitSeek = (t: number) => {
    usePlayer.getState().seekTo(t);
    setPreview(null);
    setDragging(false);
    dragStart.current = null;
  };

  // ---- 顶部进度条拖动 ----
  const barSeek = (clientX: number, commit: boolean) => {
    const el = barRef.current;
    if (!el || !total) return;
    const rect = el.getBoundingClientRect();
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setPreview(r * total);
    if (commit) commitSeek(r * total);
  };

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-[var(--bg)]">
      {/* 顶栏 */}
      <div
        className="flex shrink-0 items-center gap-3 px-4 pb-2"
        style={{ paddingTop: "calc(var(--safe-top) + 12px)" }}
      >
        <button
          onClick={onClose}
          className="rounded-lg p-2 text-[var(--muted)] transition-colors hover:bg-[var(--panel2)] hover:text-[var(--text)]"
          aria-label="关闭歌词"
        >
          <X className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{track.title}</div>
          <div className="truncate text-xs text-[var(--muted)]">{track.artist}</div>
        </div>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--muted)]">
          {fmtTime(effectiveTime)} / {fmtTime(total)}
        </span>
      </div>

      {/* 顶部进度条：视觉 3px，触摸区 28px */}
      <div
        ref={barRef}
        className="relative flex h-7 shrink-0 items-center px-4"
        onTouchStart={(e) => {
          setDragging(true);
          barSeek(e.touches[0].clientX, false);
        }}
        onTouchMove={(e) => barSeek(e.touches[0].clientX, false)}
        onTouchEnd={(e) => barSeek(e.changedTouches[0].clientX, true)}
        onMouseDown={(e) => {
          setDragging(true);
          barSeek(e.clientX, false);
        }}
        onMouseMove={(e) => dragging && barSeek(e.clientX, false)}
        onMouseUp={(e) => dragging && barSeek(e.clientX, true)}
        onMouseLeave={() => {
          if (dragging) {
            setPreview(null);
            setDragging(false);
          }
        }}
      >
        <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/15">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]"
            style={{ width: `${ratio * 100}%` }}
          />
        </div>
        <span
          className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-[var(--accent)] shadow"
          style={{ left: `calc(${ratio * 100}% - 5px)`, marginLeft: 16 }}
        />
      </div>

      {/* 歌词主体：上下滑动调进度 */}
      <div
        ref={containerRef}
        className="min-h-0 flex-1 overflow-y-auto px-6"
        style={{ paddingTop: "18vh", paddingBottom: "40vh", touchAction: "pan-y" }}
        onTouchStart={(e) => {
          // 只有单指垂直拖动才算调进度，否则交给滚动
          dragStart.current = { y: e.touches[0].clientY, time: currentTime };
        }}
        onTouchMove={(e) => {
          const st = dragStart.current;
          if (!st || !total) return;
          const dy = st.y - e.touches[0].clientY;
          /*
           * 灵敏度：屏幕高度的 1.2 倍对应整首歌时长。
           * 原来写死 200px，实测 800px 就把 4:19 的歌拉到头，太灵敏。
           * 按视口高度算，不同屏幕尺寸手感一致。
           */
          const span = (typeof window !== "undefined" ? window.innerHeight : 800) * 1.2;
          const delta = (dy / span) * total;
          const next = Math.max(0, Math.min(total, st.time + delta));
          setDragging(true);
          setPreview(next);
        }}
        onTouchEnd={() => {
          if (dragging && preview != null) commitSeek(preview);
          else {
            setDragging(false);
            dragStart.current = null;
          }
        }}
      >
        {loading && <div className="py-10 text-center text-sm text-[var(--muted)]">正在加载歌词…</div>}

        {!loading && failed && (
          <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-[var(--muted)]">
            <Music2 className="h-8 w-8 opacity-40" />
            <span>{track.source === "itunes" ? "试听版没有歌词" : "这首歌暂时没有歌词"}</span>
            <span className="text-xs opacity-60">
              {track.source === "itunes"
                ? "榜单曲目只提供 30 秒试听，换一首可完整播放的试试"
                : "换一首试试，或在设置里开启其它音源"}
            </span>
          </div>
        )}

        {!loading && lyrics?.plain && (
          <div className="mb-3 text-center text-[11px] text-[var(--muted)] opacity-70">
            纯文本歌词 · 无时间轴
          </div>
        )}

        {!loading && lyrics && !lyrics.empty && (
          <div className="mx-auto max-w-2xl space-y-1">
            {lyrics.lines.map((l, i) => {
              const active = i === idx;
              const passed = i < idx;
              return (
                <div
                  key={`${l.time}-${i}`}
                  ref={active ? activeRef : undefined}
                  onClick={lyrics.plain ? undefined : () => commitSeek(l.time)}
                  className={`rounded-lg px-3 py-2 text-center text-[15px] leading-relaxed transition-all duration-200 ${lyrics.plain ? "" : "cursor-pointer"} ${
                    active
                      ? "scale-[1.03] bg-[var(--panel2)] font-semibold text-[var(--accent)]"
                      : passed
                        ? "text-[var(--muted)] opacity-50"
                        : "text-[var(--text)] opacity-80"
                  }`}
                >
                  {l.text || "♪"}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 底部：封面 + 播放控制 */}
      <div
        className="flex shrink-0 items-center gap-3 border-t border-[var(--line)] px-4 py-3"
        style={{ paddingBottom: "calc(var(--safe-bottom) + 12px)" }}
      >
        <Cover src={track.cover} className="h-11 w-11 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium">{track.title}</div>
          <div className="truncate text-[10px] text-[var(--muted)]">{track.artist}</div>
        </div>
        <ModeButton />
        <button
          onClick={() => usePlayer.getState().toggle()}
          className="rounded-full bg-brand p-2.5 text-white"
          aria-label={playing ? "暂停" : "播放"}
        >
          {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
        </button>
      </div>
    </div>
  );
}



