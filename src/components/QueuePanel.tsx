import { fmtTime } from "@/lib/time";
import { ListMusic, Trash2, X } from "lucide-react";
import { usePlayer } from "@/store/player";
import { Cover } from "./ui";

/**
 * 播放队列面板。
 *
 * 之前只能按顺序听，没法看「接下来是哪几首」，也不能跳选或删单曲。
 * store 里的 playAt / removeAt / clearQueue 早已实现，这里补上界面入口。
 */
export default function QueuePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);

  if (!open) return null;

  const total = queue.length;

  return (
    <>
      {/* 遮罩 */}
      <div className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm" onClick={onClose} />

      {/* 面板：桌面从右侧滑出，移动端从底部滑出 */}
      <div
        className="fixed z-[61] flex flex-col overflow-hidden border-[var(--line)] bg-[var(--panel)] shadow-2xl
                   inset-x-0 bottom-0 max-h-[70vh] rounded-t-2xl border-t
                   md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[380px] md:rounded-none md:border-l md:border-t-0"
      >
        {/* 头部 */}
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--line)] px-4 py-3">
          <ListMusic className="h-4 w-4 text-[var(--accent)]" />
          <span className="text-sm font-semibold">播放队列</span>
          <span className="text-xs text-[var(--muted)]">{total} 首</span>
          <div className="ml-auto flex items-center gap-1">
            {total > 0 && (
              <button
                onClick={() => {
                  usePlayer.getState().clearQueue();
                  onClose();
                }}
                /*
                 * 图标 + 文字：原来只有垃圾桶图标，用户看不出这是「清空队列」，
                 * 容易误以为是删除当前这一首。
                 */
                className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-[var(--muted)] transition-colors hover:bg-[var(--panel2)] hover:text-red-400"
                title="清空队列"
                aria-label="清空队列"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空
              </button>
            )}
            <button
              onClick={onClose}
              className="rounded-lg p-2 text-[var(--muted)] transition-colors hover:bg-[var(--panel2)] hover:text-[var(--text)]"
              aria-label="关闭队列"
              title="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 列表 */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {total === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--muted)]">队列是空的</div>
          ) : (
            <div className="space-y-0.5">
              {queue.map((t, i) => {
                const active = i === index;
                return (
                  <div
                    key={`${t.key}-${i}`}
                    onClick={() => usePlayer.getState().playAt(i)}
                    className={`group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 transition-colors ${
                      active ? "bg-[var(--panel2)]" : "hover:bg-[var(--panel2)]/60"
                    }`}
                  >
                    <span
                      className={`w-5 shrink-0 text-center text-[11px] tabular-nums ${
                        active ? "text-[var(--accent)]" : "text-[var(--muted)]"
                      }`}
                    >
                      {active && playing ? "▶" : i + 1}
                    </span>
                    <Cover src={t.cover} className="h-9 w-9 shrink-0 rounded-md" />
                    <div className="min-w-0 flex-1">
                      <div className={`truncate text-xs font-medium ${active ? "text-[var(--accent)]" : ""}`}>
                        {t.title}
                      </div>
                      <div className="truncate text-[10px] text-[var(--muted)]">{t.artist}</div>
                    </div>
                    <span className="shrink-0 text-[10px] tabular-nums text-[var(--muted)]">
                      {t.duration ? fmtTime(t.duration) : ""}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        usePlayer.getState().removeAt(i);
                      }}
                      className="shrink-0 rounded p-1.5 text-[var(--muted)] opacity-100 transition-opacity hover:text-red-400 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                      aria-label="从队列移除"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
