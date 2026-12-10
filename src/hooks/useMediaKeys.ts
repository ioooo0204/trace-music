import { useEffect } from "react";
import { usePlayer } from "@/store/player";

/**
 * 全局媒体键监听（仅桌面生效）。
 *
 * Rust 侧在 lib.rs 里注册了全局快捷键（Ctrl+Alt+Space、媒体键、
 * Ctrl+Alt+左右），触发时 emit("media-key", action)。
 * 这里把动作分派给播放器 store。
 *
 * 安卓没有这些快捷键，listen 会安静失败，不影响使用。
 */
export function useMediaKeys() {
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;

    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const fn = await listen<string>("media-key", (e) => {
          const p = usePlayer.getState();
          switch (e.payload) {
            case "toggle":
              p.toggle();
              break;
            case "next":
              p.next(false);
              break;
            case "prev":
              p.prev();
              break;
          }
        });
        if (disposed) fn();
        else unlisten = fn;
      } catch {
        // 浏览器或安卓：没有 Tauri event 能力
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
