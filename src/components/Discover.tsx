import { Search, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { CHARTS, getChartTracks, getDaily } from "@/lib/charts";
import type { Track } from "@/lib/types";
import TrackList from "./TrackList";
import { Cover, Empty, PlayAll, SectionTitle, Skeleton } from "./ui";

function ChartCard({ name, by, from, to, onClick }: { name: string; by: string; from: string; to: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="group relative w-36 shrink-0 overflow-hidden rounded-2xl p-3 text-left text-white shadow-lg transition-transform hover:scale-[1.03] md:w-44"
      style={{ backgroundImage: `linear-gradient(135deg, ${from}, ${to})` }}
    >
      <div className="absolute -right-4 -top-4 h-16 w-16 rounded-full bg-white/20 blur-xl" />
      <div className="relative text-sm font-bold leading-tight">{name}</div>
      <div className="relative mt-1 text-[10px] text-white/75">{by}</div>
      <div className="relative mt-6 flex h-8 w-8 items-center justify-center rounded-full bg-white/20 opacity-0 backdrop-blur transition-opacity group-hover:opacity-100">
        <Sparkles className="h-4 w-4" />
      </div>
    </button>
  );
}

export default function Discover({ onNavigate, onAddToPlaylist }: { onNavigate: (p: string) => void; onAddToPlaylist?: (t: Track) => void }) {
  const [daily, setDaily] = useState<{ date: string; tracks: Track[] } | null>(null);
  const [cn, setCn] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [d, c] = await Promise.all([getDaily().catch(() => null), getChartTracks("apple-cn").catch(() => [])]);
      if (!alive) return;
      setDaily(d);
      setCn(c);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  /*
   * 日期兜底不能用 "--".split("-")：那是三个空串，m/d 拿到 "" 而不是 "--"，
   * 加载中会渲染出「 / 月」这种空日期。这里显式判空。
   */
  const [dateY, dateM, dateD] = (daily?.date ?? "").split("-");
  const m = dateY ? dateM : null;
  const d = dateY ? dateD : null;
  const dailyCount = daily?.tracks.length ?? 0;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between md:hidden">
        <div className="text-2xl font-black tracking-tight">
          Trace <span className="text-brand">悦听</span>
        </div>
      </div>
      <button
        onClick={() => onNavigate("search")}
        className="mb-5 flex w-full items-center gap-2 rounded-full bg-[var(--panel)] px-4 py-3 text-sm text-[var(--muted)] md:hidden"
      >
        <Search className="h-4 w-4" /> 搜索歌曲、歌手
      </button>

      {/* 每日推荐 */}
      <section className="fade-up">
        <div className="relative overflow-hidden rounded-3xl bg-brand p-5 text-white shadow-2xl">
          <div className="absolute -right-10 -top-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
          <div className="relative flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-white/80">
                <Sparkles className="h-4 w-4" /> 每日推荐 · 权威榜单精选
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-5xl font-black tracking-tight">{loading ? "--" : (d ?? "--")}</span>
                <span className="text-lg font-semibold text-white/80">/ {loading ? "--" : (m ?? "--")} 月</span>
              </div>
              <p className="mt-2 max-w-md text-sm text-white/80">
                {loading
                  ? "正在汇总各区域榜单…"
                  : dailyCount
                    ? `汇聚 Apple Music 各区域榜单，每天为你精选 ${dailyCount} 首。`
                    : "今日榜单暂时取不到，稍后下拉重试。"}
              </p>
              <div className="mt-5">{daily?.tracks.length ? <PlayAll tracks={daily.tracks} /> : null}</div>
            </div>
            <div className="relative hidden h-40 w-52 shrink-0 sm:block">
              {(daily?.tracks ?? [])
                .filter((t) => t.cover)
                .slice(0, 3)
                .map((t, i) => (
                  <div key={t.key} style={{ position: "absolute", left: i * 36, top: i % 2 ? 22 : 0, zIndex: 3 - i }}>
                    <Cover
                      src={t.cover}
                      className="h-32 w-32 rounded-2xl shadow-2xl ring-2 ring-white/30"
                      alt={t.title}
                    />
                  </div>
                ))}
            </div>
          </div>
        </div>

        <div className="mt-4">
          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : daily?.tracks.length ? (
            <TrackList tracks={daily.tracks.slice(0, 8)} onAddToPlaylist={onAddToPlaylist} />
          ) : (
            <Empty>今日推荐正在准备中，稍后刷新试试</Empty>
          )}
        </div>
      </section>

      {/* 权威榜单 */}
      <SectionTitle title="权威榜单" sub="全部来自 Apple Music 官方公开榜单" />
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 md:mx-0 md:px-0">
        {CHARTS.map((c) => (
          <ChartCard
            key={c.id}
            name={c.name}
            by={c.by}
            from={c.from}
            to={c.to}
            onClick={() => onNavigate(`chart:${c.id}`)}
          />
        ))}
      </div>

      {/* 华语热歌 */}
      <SectionTitle title="华语热歌" sub="Apple Music 中国大陆区 · 实时榜" />
      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : cn.length ? (
        <TrackList tracks={cn.slice(0, 12)} onAddToPlaylist={onAddToPlaylist} />
      ) : (
        <Empty>榜单暂时无法获取</Empty>
      )}
    </div>
  );
}





