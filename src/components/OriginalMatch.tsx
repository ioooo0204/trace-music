import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { resolveUrl } from "@/lib/client";
import { candidatesOf, recordAvailability, truncatedAudio } from "@/lib/playback";
import { SOURCE_META } from "@/lib/providers";
import type { Track } from "@/lib/types";
import { usePlayer } from "@/store/player";
import { SourceLink } from "./SourceLink";
import { Cover } from "./ui";

// 只为排名最高的原唱候选读取媒体元数据，不自动播放，不将临时音频地址写入收藏。
function checkMetadata(url: string, expected: number | undefined, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted) return resolve(false);
    const audio = new Audio();
    const stop = () => finish(false);
    const timeout = setTimeout(stop, 5500);
    const finish = (ok: boolean) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
      audio.onloadedmetadata = audio.onerror = null;
      audio.removeAttribute("src");
      audio.load();
      resolve(ok);
    };
    signal.addEventListener("abort", stop, { once: true });
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) && audio.duration > 0 &&
      !truncatedAudio(expected, audio.duration) && (!expected || Math.abs(expected - audio.duration) <= 10));
    audio.onerror = stop;
    audio.src = url;
  });
}

export function OriginalMatch({ release, tracks, loading }: { release: Track; tracks: Track[]; loading: boolean }) {
  const track = tracks.find((t) => t.original);
  const [checked, setChecked] = useState<{ track: Track; source?: string }>();
  useEffect(() => {
    if (!track || loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    const check = async () => {
      for (const c of candidatesOf(track).slice(0, 2)) {
        if (signal.aborted) return;
        try {
          const { url } = await resolveUrl(c.source, c.sid, undefined, track.duration);
          const ok = await checkMetadata(url, track.duration, signal);
          if (signal.aborted) return;
          if (!ok) recordAvailability(c, false);
          if (ok) {
            recordAvailability(c, true);
            setChecked({ track, source: SOURCE_META[c.source].name });
            return;
          }
        } catch {
          if (!signal.aborted) recordAvailability(c, false);
          // 检测失败不等于歌曲永久不可用，保留手动重试。
        }
      }
      if (!signal.aborted) setChecked({ track });
    };
    void check();
    return () => controller.abort();
  }, [track, loading]);
  const ready = checked?.track === track && checked?.source;
  const status = loading ? "正在匹配音源…" : !track ? "暂无同版免费整首音源" :
    checked?.track !== track ? "正在核对音频时长…" : ready ? ready + " · 时长匹配" : "暂未验证音频，可手动尝试";
  return (
    <section className="rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-3 sm:p-4">
      <div className="flex items-center gap-3">
        <Cover src={release.cover} className="size-14 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <div className="mb-1 text-xs text-[var(--accent)]">
            原唱候选{release.releaseYear ? " · " + release.releaseYear : ""}
          </div>
          <h2 className="truncate text-sm font-semibold" title={release.title}>{release.title} · {release.artist}</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">{status}</p>
        </div>
        {track && (
          <button type="button" className="flex shrink-0 items-center gap-1 rounded-full bg-brand px-3 py-2 text-xs text-white"
            onClick={() => usePlayer.getState().playList([track])}>
            <Play className="size-3.5 fill-current" />播放
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-1 text-xs text-[var(--muted)]">
        <span className="mr-auto">{release.evidence?.map((id) => SOURCE_META[id].name).join("、")} 信息一致</span>
        <SourceLink track={release} />
        <SourceLink track={release} video />
      </div>
    </section>
  );
}
