import { AlertTriangle, RotateCw, Shuffle, SkipForward } from "lucide-react";
import { resolveUrl } from "@/lib/client";
import { SOURCE_META } from "@/lib/providers";
import { usePlayer } from "@/store/player";

/**
 * 播放失败弹窗。
 * 按 YG 的要求：失败必须提示，由用户选择「重试 / 换源 / 跳过」，不自动跳过。
 */
export default function FailDialog() {
  const fail = usePlayer((s) => s.fail);
  const quality = usePlayer((s) => s.quality);
  if (!fail) return null;

  const { track, message, triedIndex, candidates } = fail;
  const tried = candidates[triedIndex];
  const nextCand = candidates[triedIndex + 1];

  const doRetry = () => {
    usePlayer.getState().clearFail();
    usePlayer.getState().reload();
  };

  const doSwitch = async () => {
    if (!nextCand) {
      // 没有别的源了，退化成重试
      doRetry();
      return;
    }
    usePlayer.getState().clearFail();
    usePlayer.setState({ loading: true });
    try {
      const r = await resolveUrl(nextCand.source, nextCand.sid, quality === "auto" ? undefined : quality);
      const a = document.querySelector("audio");
      if (a) {
        a.src = r.url;
        a.load();
        await a.play();
      }
    } catch {
      usePlayer.getState().reportFail({
        track,
        message: `${SOURCE_META[nextCand.source].name} 也不可用`,
        triedIndex: triedIndex + 1,
        candidates,
      });
    }
  };

  const doSkip = () => {
    usePlayer.getState().clearFail();
    usePlayer.getState().next(false);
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
          <button
            onClick={doSkip}
            className="flex items-center justify-center gap-2 rounded-xl border border-[var(--line)] py-2.5 text-sm"
          >
            <SkipForward className="h-4 w-4" /> 跳过
          </button>
        </div>
      </div>
    </div>
  );
}
