import { useEffect, useRef } from "react";
import { resolveUrl } from "@/lib/client";
import type { SourceId, Track } from "@/lib/types";
import { useLib } from "@/store/library";
import { usePlayer } from "@/store/player";

export const audioRef: { current: HTMLAudioElement | null } = { current: null };

type Cand = { source: SourceId; sid: string; qualities?: Track["qualities"] };

function candidatesOf(t: Track): Cand[] {
  const main: Cand = { source: t.source, sid: t.sid, qualities: t.qualities };
  const alts: Cand[] = (t.alts ?? []).map((a) => ({ source: a.source, sid: a.sid, qualities: a.qualities }));
  return [main, ...alts];
}

/**
 * 在可用档位里挑一个。
 *
 * 优先级：用户明确选的 > 设置页默认偏好 > 可用的最高档。
 * 之前偏好不存在时直接返回 undefined（等于「不给提示」），
 * 现在退到该曲可用的最高档，保证总是取到最好的音质。
 */
const QUALITY_RANK: Record<string, number> = { flac: 3, 320: 2, 128: 1 };

function pickQuality(qs: Track["qualities"], pref: string): string | undefined {
  if (!qs || qs.length === 0) return undefined;
  if (pref !== "auto" && qs.some((q) => q.id === pref)) return pref;

  // 偏好档位这首歌没有 → 取可用的最高档
  const sorted = [...qs].sort((a, b) => (QUALITY_RANK[b.id] ?? 0) - (QUALITY_RANK[a.id] ?? 0));
  return sorted[0]?.id;
}

export default function AudioEngine() {
  const el = useRef<HTMLAudioElement>(null);
  const attempt = useRef({ id: 0, cand: 0 });
  const recorded = useRef("");

  const track = usePlayer((s) => s.queue[s.index]);
  const nonce = usePlayer((s) => s.nonce);
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const seekTarget = usePlayer((s) => s.seekTarget);

  useEffect(() => {
    audioRef.current = el.current;
    void usePlayer.persist.rehydrate();
    return () => {
      audioRef.current = null;
    };
  }, []);

  // 加载音源：失败时弹窗，不自动跳过
  useEffect(() => {
    const a = el.current;
    if (!a) return;
    if (!track) {
      a.pause();
      a.removeAttribute("src");
      return;
    }

    const id = ++attempt.current.id;
    const cands = candidatesOf(track);
    usePlayer.setState({ loading: true, error: null });

    const load = async (ci: number): Promise<void> => {
      if (attempt.current.id !== id) return;
      const c = cands[ci];
      if (!c) {
        // 所有候选都失败 -> 弹窗让用户决定
        usePlayer.getState().reportFail({
          track,
          message: "这首歌的所有音源都暂时不可用",
          triedIndex: ci - 1,
          candidates: cands,
        });
        return;
      }
      attempt.current.cand = ci;
      try {
        const r = await resolveUrl(c.source, c.sid, pickQuality(c.qualities, usePlayer.getState().quality));
        if (attempt.current.id !== id) return;
        a.src = r.url;
        a.load();
        // 只有用户明确要播放时才 play()；否则停在待播状态
        if (usePlayer.getState().playing) {
          try {
            await a.play();
          } catch (e) {
            const name = (e as Error).name;
            // 自动播放被拦不算失败，只是没播
            if (name === "NotAllowedError" || name === "AbortError") {
              usePlayer.setState({ playing: false, loading: false });
              return;
            }
            throw e;
          }
        } else {
          usePlayer.setState({ loading: false });
        }
      } catch (e) {
        if (attempt.current.id !== id) return;
        const name = (e as Error).name;
        if (name === "NotAllowedError" || name === "AbortError") {
          usePlayer.setState({ playing: false, loading: false });
          return;
        }
        // 自动尝试下一个候选（同一次播放内）
        if (ci + 1 < cands.length) {
          await load(ci + 1);
        } else {
          usePlayer.getState().reportFail({
            track,
            message: (e as Error).message || "音源解析失败",
            triedIndex: ci,
            candidates: cands,
          });
        }
      }
    };

    if (!a.paused) a.pause();
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.key, nonce]);

  // 播放/暂停意图
  useEffect(() => {
    const a = el.current;
    if (!a || !a.getAttribute("src")) return;
    if (playing) {
      if (a.paused) a.play().catch((e: Error) => e.name === "NotAllowedError" && usePlayer.setState({ playing: false }));
    } else if (!a.paused) {
      a.pause();
    }
  }, [playing]);

  useEffect(() => {
    if (el.current) el.current.volume = muted ? 0 : volume;
  }, [volume, muted]);

  /*
   * 跳转：歌词点行、进度条拖动都写 seekTarget。
   * 必须在这里真正操作 audio 元素 —— 只改 store 的 currentTime 是不够的，
   * 音频不跳，下一次 onTimeUpdate 就把显示值覆盖回去了。
   */
  useEffect(() => {
    const a = el.current;
    if (!a || seekTarget == null) return;
    const dur = Number.isFinite(a.duration) ? a.duration : 0;
    const target = dur > 0 ? Math.min(seekTarget, dur - 0.25) : seekTarget;
    try {
      a.currentTime = Math.max(0, target);
      usePlayer.setState({ currentTime: Math.max(0, target) });
    } catch {
      /* 元数据未就绪时忽略，下次触发再跳 */
    }
    usePlayer.getState().consumeSeek();
  }, [seekTarget]);

  // 媒体会话
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !track) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album ?? "",
      artwork: track.cover ? [{ src: track.cover, sizes: "512x512" }] : [],
    });
    document.title = `${track.title} - ${track.artist} · Trace`;
  }, [track]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (n: MediaSessionAction, f: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(n, f);
      } catch {
        /* unsupported */
      }
    };
    set("play", () => usePlayer.setState({ playing: true }));
    set("pause", () => usePlayer.setState({ playing: false }));
    set("previoustrack", () => usePlayer.getState().prev());
    set("nexttrack", () => usePlayer.getState().next(false));
    set("seekto", (d) => d.seekTime != null && usePlayer.getState().seekTo(d.seekTime));
  }, []);

  return (
    <audio
      ref={el}
      preload="auto"
      playsInline
      onTimeUpdate={(e) => usePlayer.setState({ currentTime: e.currentTarget.currentTime })}
      onLoadedMetadata={(e) =>
        usePlayer.setState({ duration: Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0 })
      }
      onDurationChange={(e) =>
        usePlayer.setState({ duration: Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0 })
      }
      onPlay={() => usePlayer.setState({ playing: true })}
      onPlaying={() => {
        usePlayer.setState({ loading: false, playing: true, error: null });
        /*
         * 记录播放历史。
         *
         * 原来这里算出一个 mark 却只是赋值给 recorded.current，从没写库 ——
         * 「最近播放」永远是空的。补上 recordPlay，并按「歌 key + nonce」
         * 去重：同一首歌在同一次播放里 onPlaying 可能触发多次（缓冲恢复、
         * 拖动后重新播放），不能重复写。
         */
        const t = usePlayer.getState().queue[usePlayer.getState().index];
        const mark = `${t?.key}#${usePlayer.getState().nonce}`;
        if (t && recorded.current !== mark) {
          recorded.current = mark;
          useLib.getState().recordPlay(t);
        }
      }}
      onCanPlay={() => usePlayer.setState({ loading: false })}
      onWaiting={() => usePlayer.setState({ loading: true })}
      onEnded={() => usePlayer.getState().next(true)}
      onError={() => {
        const a = el.current;
        if (!a?.getAttribute("src")) return;
        const t = usePlayer.getState().queue[usePlayer.getState().index];
        if (!t) return;
        const cands = candidatesOf(t);
        const ci = attempt.current.cand;
        if (ci + 1 < cands.length) {
          // 同一次播放内自动试下一个候选
          const nextC = cands[ci + 1];
          attempt.current.cand = ci + 1;
          resolveUrl(nextC.source, nextC.sid, pickQuality(nextC.qualities, usePlayer.getState().quality))
            .then((r) => {
              a.src = r.url;
              a.load();
              if (usePlayer.getState().playing) void a.play();
            })
            .catch(() => {
              usePlayer.getState().reportFail({
                track: t,
                message: "音频加载失败",
                triedIndex: ci + 1,
                candidates: cands,
              });
            });
        } else {
          usePlayer.getState().reportFail({ track: t, message: "音频加载失败", triedIndex: ci, candidates: cands });
        }
      }}
    />
  );
}
