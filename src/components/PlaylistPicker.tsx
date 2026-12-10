import { Check, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { PlaylistInfo, Track } from "@/lib/types";
import { useLib } from "@/store/library";
import { Cover } from "./ui";

/**
 * 「添加到歌单」弹窗。
 *
 * 之前点「添加到歌单」没有选择框，只能新建歌单，没法把歌加进已有歌单。
 */
export default function PlaylistPicker({
  open,
  tracks,
  onClose,
}: {
  open: boolean;
  tracks: Track[];
  onClose: () => void;
}) {
  const playlists = useLib((s) => s.playlists);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [added, setAdded] = useState<Record<number, true>>({});

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setName("");
      setAdded({});
    }
  }, [open]);

  if (!open || !tracks.length) return null;

  const addTo = async (pl: PlaylistInfo) => {
    await useLib.getState().addToPlaylist(pl.id, tracks);
    setAdded((a) => ({ ...a, [pl.id]: true }));
  };

  const create = async () => {
    const n = name.trim();
    if (!n) return;
    const pl = await useLib.getState().createPlaylist(n);
    if (pl) {
      await useLib.getState().addToPlaylist(pl.id, tracks);
      setAdded((a) => ({ ...a, [pl.id]: true }));
      setCreating(false);
      setName("");
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-x-4 top-1/2 z-[71] mx-auto max-w-sm -translate-y-1/2 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--panel)] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--line)] px-4 py-3">
          <span className="text-sm font-semibold">添加到歌单</span>
          <span className="text-xs text-[var(--muted)]">{tracks.length} 首</span>
          <button
            onClick={onClose}
            className="ml-auto rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--panel2)] hover:text-[var(--text)]"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[50vh] overflow-y-auto p-2">
          {playlists.length === 0 && !creating && (
            <div className="px-2 py-6 text-center text-xs text-[var(--muted)]">还没有歌单，新建一个</div>
          )}

          {playlists.map((pl) => (
            <button
              key={pl.id}
              onClick={() => void addTo(pl)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-[var(--panel2)]"
            >
              <Cover src={pl.covers[0]} className="h-9 w-9 shrink-0 rounded-md" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium">{pl.name}</div>
                <div className="text-[10px] text-[var(--muted)]">{pl.count} 首</div>
              </div>
              {added[pl.id] && <Check className="h-4 w-4 shrink-0 text-[var(--accent)]" />}
            </button>
          ))}
        </div>

        <div className="border-t border-[var(--line)] p-2">
          {creating ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="歌单名"
                maxLength={40}
                className="min-w-0 flex-1 rounded-lg bg-[var(--panel2)] px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg bg-brand px-3 py-2 text-xs font-medium text-white"
              >
                创建
              </button>
            </form>
          ) : (
            <button
              onClick={() => setCreating(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-xs text-[var(--muted)] transition-colors hover:bg-[var(--panel2)] hover:text-[var(--text)]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建歌单
            </button>
          )}
        </div>
      </div>
    </>
  );
}
