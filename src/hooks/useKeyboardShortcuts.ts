import { useEffect } from "react";
import { usePlayer } from "@/store/player";
import { useSettings } from "@/store/settings";
import type { KeyBinding } from "@/lib/shortcuts";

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
