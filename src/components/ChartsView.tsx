import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { CHARTS, getChartTracks, getDaily } from "@/lib/charts";
import type { Track } from "@/lib/types";
import TrackList from "./TrackList";
import { Empty, PlayAll, Skeleton } from "./ui";

export default function ChartsView({
  initialChart,
  onAddToPlaylist,
}: {
  /** 从首页榜单卡片直达时带进来的榜单 id（如 apple-cn） */
  initialChart?: string;
  onAddToPlaylist?: (t: Track) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(initialChart ?? null);

  if (openId) return <ChartDetail id={openId} onBack={() => setOpenId(null)} onAddToPlaylist={onAddToPlaylist} />;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-black tracking-tight">排行榜</h1>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <button
          onClick={() => setOpenId("daily")}
          className="relative overflow-hidden rounded-2xl bg-brand p-4 text-left text-white shadow-lg"
        >
          <div className="text-sm font-bold">每日推荐</div>
          <div className="mt-1 text-[10px] text-white/75">权威榜单精选 · 每天更新</div>
        </button>
        {CHARTS.map((c) => (
          <button
            key={c.id}
            onClick={() => setOpenId(c.id)}
            className="relative overflow-hidden rounded-2xl p-4 text-left text-white shadow-lg transition-transform hover:scale-[1.02]"
            style={{ backgroundImage: `linear-gradient(135deg, ${c.from}, ${c.to})` }}
          >
            <div className="text-sm font-bold leading-tight">{c.name}</div>
            <div className="mt-1 text-[10px] text-white/75">{c.by}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function ChartDetail({ id, onBack, onAddToPlaylist }: { id: string; onBack: () => void; onAddToPlaylist?: (t: Track) => void }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState({ name: "", desc: "", by: "", from: "#ff4d6d", to: "#8b5cf6" });

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      if (id === "daily") {
        const d = await getDaily().catch(() => null);
        if (!alive) return;
        setTracks(d?.tracks ?? []);
        setMeta({ name: "每日推荐", desc: `${d?.date ?? ""} · 由权威榜单混合精选，每天更新`, by: "Trace 精选", from: "#ff4d6d", to: "#8b5cf6" });
      } else {
        const def = CHARTS.find((c) => c.id === id);
        const t = await getChartTracks(id).catch(() => []);
        if (!alive) return;
        setTracks(t);
        if (def) setMeta({ name: def.name, desc: def.desc, by: def.by, from: def.from, to: def.to });
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  return (
    <div>
      <button onClick={onBack} className="mb-3 flex items-center gap-1 text-sm text-[var(--muted)]">
        <ArrowLeft className="h-4 w-4" /> 返回
      </button>
      <div
        className="relative mb-5 overflow-hidden rounded-3xl p-6 text-white shadow-xl"
        style={{ backgroundImage: `linear-gradient(135deg, ${meta.from}, ${meta.to})` }}
      >
        <div className="absolute -right-10 -top-10 h-56 w-56 rounded-full bg-white/15 blur-2xl" />
        <div className="relative">
          <span className="rounded-full bg-black/20 px-2.5 py-0.5 text-xs backdrop-blur">{meta.by}</span>
          <h1 className="mt-3 text-3xl font-black tracking-tight">{meta.name}</h1>
          <p className="mt-2 text-sm text-white/85">{meta.desc}</p>
          <p className="mt-1 text-xs text-white/70">{tracks.length} 首</p>
          <div className="mt-4">
            {tracks.length ? <PlayAll tracks={tracks} /> : null}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : tracks.length ? (
        <TrackList tracks={tracks} onAddToPlaylist={onAddToPlaylist} />
      ) : (
        <Empty>榜单暂时无法获取，请稍后刷新重试</Empty>
      )}
    </div>
  );
}




