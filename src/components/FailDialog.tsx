import { useEffect, useState } from "react";
import { searchMusic } from "@/lib/search";
import { useSettings } from "@/store/settings";
import type { Track } from "@/lib/types";
import { originalQuery, samePerformerVersion, recordingTitle } from "@/lib/rank";
import { AlertTriangle, RotateCw, Shuffle, SkipForward } from "lucide-react";
import { SourceLink } from "./SourceLink";
import { SOURCE_META } from "@/lib/providers";
import { usePlayer } from "@/store/player";

/**
 * 播放失败弹窗。
 * 按 YG 的要求：失败必须提示，由用户选择「重试 / 换源 / 跳过」，不自动跳过。
 */
export default function FailDialog({ onSearch }: { onSearch: (q: string) => void }) {
  const fail = usePlayer((s) => s.fail);
  const [live, setLive] = useState<{ requested: Track; version: Track }>();
  useEffect(() => {
    if (!fail || fail.track.rough || fail.track.variant) return;
    const requested = fail.track;
    const controller = new AbortController();
    const sources = useSettings.getState().sources.filter((s) => ["netease", "kugou", "kuwo", "joox"].includes(s));
    const query = recordingTitle(requested.title) + " " + requested.artist;
    void searchMusic(query, { sources, signal: controller.signal }).then(({ tracks }) => {
      const version = tracks.find((t) => samePerformerVersion(requested, t) && t.key !== requested.key &&
        /现场|演唱会|\blive\b/i.test(t.title) && !/伴奏|翻唱|纯音乐|串烧|remix|dj/i.test(t.title));
      if (version && !controller.signal.aborted) setLive({ requested, version });
    }).catch(() => {});
    return () => controller.abort();
  }, [fail]);
  if (!fail) return null;

  const { track, message, triedIndex, candidates } = fail;
  const tried = candidates[triedIndex];
  const nextCand = candidates.find((c) => c.source !== candidates[0]?.source);

  const doRetry = () => usePlayer.getState().reload();
  const doSwitch = () => usePlayer.getState().reload(nextCand?.source);
  const doSkip = () => {
    const player = usePlayer.getState();
    player.clearFail();
    if (player.queue.length > 1) player.next(false);
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl bg-[var(--panel)] p-5 shadow-2xl">
        <div className="flex items-center gap-2 text-amber-400">
          <AlertTriangle className="h-5 w-5" />
          <span className="font-semibold">无法播放</span>
        </div>

        <div className="mt-3 text-sm text-[var(--muted)]">
          <div className="truncate font-medium text-[var(--text)]">{track.title}</div>
          <div className="truncate">{track.artist}</div>
        </div>

        <div className="mt-2 rounded-lg bg-[var(--panel2)] px-3 py-2 text-xs text-[var(--muted)]">
          {message}
          {tried && <span className="ml-1">（{SOURCE_META[tried.source].name} 已尝试）</span>}
        </div>

        <div className="mt-4 flex flex-col gap-2">
          <button
            onClick={doRetry}
            className="flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-2.5 text-sm font-medium text-white"
          >
            <RotateCw className="h-4 w-4" /> 重试
          </button>
          <button
            onClick={doSwitch}
            disabled={!nextCand}
            className="flex items-center justify-center gap-2 rounded-xl border border-[var(--line)] py-2.5 text-sm disabled:opacity-40"
          >
            <Shuffle className="h-4 w-4" />
            {nextCand ? `换源（${SOURCE_META[nextCand.source].name}）` : "没有备用源"}
          </button>
          {live?.requested === track && (
            <button className="rounded-lg border border-[var(--accent)] p-2 text-sm" onClick={() => {
              const player = usePlayer.getState();
              const queue = [...player.queue];
              queue[player.index] = live.version;
              player.playList(queue, player.index);
            }}>试播现场版 · {live.version.artist} · {live.version.title}</button>
          )}
          <button className="rounded-lg bg-[var(--panel2)] py-2.5 text-sm" onClick={() => {
            usePlayer.getState().clearFail();
            onSearch(originalQuery(track));
          }}>搜索其他版本</button>
          {track.mvUrl && <SourceLink track={track} video />}
          <button
            onClick={doSkip}
            className="flex items-center justify-center gap-2 rounded-xl border border-[var(--line)] py-2.5 text-sm"
          >
            <SkipForward className="h-4 w-4" /> {usePlayer.getState().queue.length > 1 ? "跳过" : "关闭"}
          </button>
        </div>
      </div>
    </div>
  );
}
