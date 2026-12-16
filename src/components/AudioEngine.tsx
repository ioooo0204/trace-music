import { restoreRecording, rememberAudio } from "@/lib/recordings";
import { useEffect, useRef } from "react";
import { resolveUrl } from "@/lib/client";
import { candidatesOf, recordAvailability, truncatedAudio } from "@/lib/playback";
import type { Track } from "@/lib/types";
import { useLib } from "@/store/library";
import { usePlayer } from "@/store/player";
import { additionalCandidates, matchChartTrack } from "@/lib/search";
import { useSettings } from "@/store/settings";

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
  const recorded = useRef("");
  const track = usePlayer((s) => s.queue[s.index]);
  const nonce = usePlayer((s) => s.nonce);
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const seekTarget = usePlayer((s) => s.seekTarget);
  const play = useRef<(() => void) | null>(null);

  useEffect(() => {
    const a = el.current;
    if (!a || !track || (!nonce && !usePlayer.getState().playing)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const current = () => !signal.aborted && usePlayer.getState().nonce === nonce;
    let attempt = 0;
    let blob: string | undefined;
    let resume = usePlayer.getState().currentTime;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const reset = () => {
      clearTimeout(timeout);
      play.current = null;
      a.onerror = a.onloadedmetadata = a.onplaying = a.onwaiting = a.onended = a.ontimeupdate = null;
      a.pause();
      a.removeAttribute("src");
      a.load();
      if (blob) URL.revokeObjectURL(blob);
      blob = undefined;
    };

    const start = async () => {
      const state = usePlayer.getState();
      usePlayer.setState({ loading: true, error: null, activeTrack: undefined });
      const matched = await matchChartTrack(restoreRecording(track), useSettings.getState().sources, signal);
      if (!current()) return;
      const sources = useSettings.getState().sources;
      const retry = state.retryCandidates?.map((c) => ({ ...c, full: true })) ?? [];
      const candidates = candidatesOf({ ...matched, alts: [...(matched.alts ?? []), ...retry] }, state.retrySource)
        .filter((c) => sources.includes(c.source) && (c.source !== state.skipAddress?.source || c.sid !== state.skipAddress.sid));
      let expanded = false;
      if (!candidates.length) {
        const replacements = await additionalCandidates(matched, sources, state.skipAddress ? [state.skipAddress] : [], signal);
        if (!current()) return;
        expanded = true;
        candidates.push(...replacements);
        if (!candidates.length) {
          state.reportFail({ track, message: state.skipAddress ? "没有其他同版音源。点重试可恢复原音源，也可按原歌手重搜。" : "暂未找到同版免费整首音源，可按原歌手重搜。", triedIndex: -1, candidates });
          return;
        }
      }

      // 解析错误、媒体事件和 play() 拒绝共用一个入口，每次尝试最多推进一次。
      const load = async (index: number): Promise<void> => {
        const id = ++attempt;
        const valid = () => current() && attempt === id;
        const c = candidates[index];
        reset();
        const fail = (message: string) => {
          if (!valid()) return;
          recordAvailability(c, false);
          if (a.currentTime > 0) resume = a.currentTime;
          if (index + 1 < candidates.length) {
            usePlayer.setState({ loading: true });
            void load(index + 1);
          } else {
            attempt++;
            reset();
            const report = () => usePlayer.getState().reportFail({ track, message, triedIndex: index, candidates });
            if (expanded) return report();
            expanded = true;
            usePlayer.setState({ loading: true });
            void additionalCandidates(matched, sources, state.skipAddress ? [...candidates, state.skipAddress] : candidates, signal).then((extra) => {
              if (!current()) return;
              if (!extra.length) return report();
              candidates.push(...extra);
              void load(index + 1);
            });
          }
        };
        const watch = () => {
          clearTimeout(timeout);
          timeout = setTimeout(() => {
            if (valid() && usePlayer.getState().playing) fail("音频加载超时");
          }, 18000);
        };
        try {
          watch();
          const quality = pickQuality(c.qualities, state.quality);
          const { url } = await resolveUrl(c.source, c.sid, quality, matched.duration);
          if (!valid()) {
            if (url.startsWith("blob:")) URL.revokeObjectURL(url);
            return;
          }
          if (url.startsWith("blob:")) blob = url;
          const actual = { ...matched, ...c, full: true };
          usePlayer.setState({ activeTrack: actual, duration: 0 });
          a.onerror = () => { if (a.error) fail("音频加载失败"); };
          a.onloadedmetadata = () => {
            if (!valid() || !a.readyState) return;
            const duration = Number.isFinite(a.duration) ? a.duration : 0;
            if (duration && actual.duration && Math.abs(duration - actual.duration) > 10) {
              fail("录音时长不符，未播放此版本");
              return;
            }
            if (truncatedAudio(actual.duration, duration)) {
              fail("音源只返回了片段");
              return;
            }
            usePlayer.setState({ duration });
            const target = usePlayer.getState().seekTarget ?? resume;
            if (target > 0 && duration) a.currentTime = Math.min(target, duration - 0.25);
            usePlayer.getState().consumeSeek();
          };
          a.ontimeupdate = () => {
            if (valid() && a.readyState) usePlayer.setState({ currentTime: a.currentTime });
          };
          a.onwaiting = () => {
            if (!valid() || a.paused) return;
            usePlayer.setState({ loading: true });
            watch();
          };
          a.onplaying = () => {
            if (!valid() || a.paused) return;
            clearTimeout(timeout);
            recordAvailability(c, true);
            if (track.source === c.source && track.sid === c.sid && a.duration > 0 && Math.abs(a.duration - (track.duration ?? 0)) <= 6) rememberAudio(track, { ...c, full: true });
            usePlayer.setState({ loading: false, error: null });
            const mark = track.key + "#" + nonce;
            if (recorded.current !== mark) {
              recorded.current = mark;
              useLib.getState().recordPlay(matched.full ? matched : { ...actual, key: c.source + ":" + c.sid });
            }
          };
          a.onended = () => {
            if (valid() && a.ended) usePlayer.getState().next(true);
          };
          play.current = () => {
            watch();
            void a.play().catch((e: Error) => {
              if (!valid() || e.name === "AbortError") return;
              if (e.name === "NotAllowedError") {
                clearTimeout(timeout);
                usePlayer.setState({ playing: false, loading: false });
              } else fail("音频播放失败");
            });
          };
          a.src = url;
          a.load();
          if (usePlayer.getState().playing) play.current();
          else usePlayer.setState({ loading: false });
        } catch (e) {
          fail(e instanceof Error && !e.message.includes("http") ? e.message : "音源解析失败");
        }
      };
      await load(0);
    };
    void start();
    return () => {
      controller.abort();
      reset();
    };
  }, [track, nonce]);

  useEffect(() => {
    const a = el.current;
    if (!a) return;
    if (playing && a.paused) play.current?.();
    if (!playing) a.pause();
  }, [playing]);

  useEffect(() => {
    if (el.current) el.current.volume = muted ? 0 : volume;
  }, [volume, muted]);

  useEffect(() => {
    const a = el.current;
    if (!a?.readyState || seekTarget == null) return;
    const target = Number.isFinite(a.duration) ? Math.min(seekTarget, a.duration - 0.25) : seekTarget;
    a.currentTime = Math.max(0, target);
    usePlayer.getState().consumeSeek();
  }, [seekTarget]);

  // 媒体会话
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!track) {
      navigator.mediaSession.metadata = null;
      document.title = "Trace 悦听";
      return;
    }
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
    set("play", () => { if (!usePlayer.getState().playing) usePlayer.getState().toggle(); });
    set("pause", () => usePlayer.setState({ playing: false }));
    set("previoustrack", () => usePlayer.getState().prev());
    set("nexttrack", () => usePlayer.getState().next(false));
    set("seekto", (d) => d.seekTime != null && usePlayer.getState().seekTo(d.seekTime));
  }, []);

  return <audio ref={el} preload="auto" playsInline />;
}
