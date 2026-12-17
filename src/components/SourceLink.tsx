import { ExternalLink } from "lucide-react";
import { isTauri } from "@/lib/net";
import { SOURCE_META } from "@/lib/providers";
import type { Track } from "@/lib/types";
import { useLib } from "@/store/library";

const hosts: Partial<Record<Track["source"], string>> = {
  qq: "y.qq.com", itunes: "music.apple.com", deezer: "www.deezer.com",
  archive: "archive.org", commons: "commons.wikimedia.org", hearthis: "hearthis.at",
};

export function SourceLink({ track, video = false }: { track: Track; video?: boolean }) {
  const url = video ? track.mvUrl : track.pageUrl;
  const host = video ? "y.qq.com" : hosts[track.source];
  if (!url || !host || !url.startsWith("https://" + host + "/")) return null;
  const label = video ? "平台 MV" : track.full ? "来源与署名" : SOURCE_META[track.source].name;
  return (
    <button type="button" title={label} aria-label={label}
      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-2 text-xs text-[var(--accent)] hover:bg-[var(--panel2)]"
      onClick={async (e) => {
        e.stopPropagation();
        try {
          if (isTauri()) await (await import("@tauri-apps/plugin-shell")).open(url);
          else window.open(url, "_blank", "noopener,noreferrer");
        } catch {
          useLib.getState().say("暂时无法打开来源页");
        }
      }}
    >
      {(video || !track.full) && label}<ExternalLink className="size-3.5" />
    </button>
  );
}
