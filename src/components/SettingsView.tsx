import { LocalBackup } from "./LocalBackup";
import { Check, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { checkLocal } from "@/lib/client";
import { isMobileShell } from "@/lib/net";
import { ALL_SOURCES, SOURCE_META, isSourceBlocked } from "@/lib/providers";
import {
  ACTIONS,
  bindingFromEvent,
  bindingLabel,
  sameBinding,
  toAccelerator,
  type ActionId,
} from "@/lib/shortcuts";
import { usePlayer } from "@/store/player";
import { useSettings, type PreferredQuality } from "@/store/settings";
import { UpdateChecker } from "./UpdateChecker";
import { SectionTitle } from "./ui";

const QUALITY_OPTIONS: { id: PreferredQuality; label: string; sub: string }[] = [
  { id: "flac", label: "无损", sub: "FLAC" },
  { id: "320", label: "高品", sub: "320kbps" },
  { id: "128", label: "标准", sub: "128kbps" },
];

export default function SettingsView({ onBack }: { onBack: () => void }) {
  const sources = useSettings((s) => s.sources);
  const preferQuality = useSettings((s) => s.preferQuality);
  const theme = useSettings((s) => s.theme);
  const [health, setHealth] = useState<string>("检查中…");

  useEffect(() => {
    // 安卓没有本地服务，不必去探测
    if (isMobileShell()) return;
    checkLocal()
      .then((ok) => setHealth(ok ? "正常" : "未连接（请先启动本地服务）"))
      .catch(() => setHealth("未连接"));
  }, []);

  return (
    <div className="max-w-2xl">
      <button onClick={onBack} className="mb-4 text-sm text-[var(--muted)]">
        ← 返回
      </button>
      <h1 className="mb-5 text-2xl font-black tracking-tight">设置</h1>

      <section className="rounded-2xl bg-[var(--panel)] p-5">
        <h2 className="font-semibold">外观</h2>
        <div className="mt-3 flex gap-3">
          {(["dark", "light"] as const).map((t) => (
            <button
              key={t}
              onClick={() => useSettings.getState().setTheme(t)}
              className={`flex flex-1 items-center justify-center gap-2 rounded-xl border py-3 text-sm ${
                theme === t ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-[var(--line)]"
              }`}
            >
              {t === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              {t === "dark" ? "深色" : "浅色"}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-4 rounded-2xl bg-[var(--panel)] p-5">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">音乐平台</h2>
          <button onClick={() => useSettings.getState().setAllSources()} className="text-sm text-[var(--accent)]">
            全选
          </button>
        </div>
        <p className="mt-1 text-xs text-[var(--muted)]">
          勾选的平台会收到搜索词。发行目录只用于核对版本和打开平台页面，不会加入播放队列。原唱候选由多平台信息推断。
        </p>
        <div className="mt-3 space-y-2">
          {ALL_SOURCES.map((id) => {
            /*
             * 手机端禁用 B站：api.bilibili.com 从手机请求固定 403，
             * B站 对请求来源做设备指纹校验，桌面走本地服务才能过。
             * 显示为不可选并说明原因，避免用户勾了却一直搜不到结果。
             * 判定逻辑集中在 providers.isSourceBlocked，和搜索侧的过滤共用一份。
             */
            const unsupported = isSourceBlocked(id);
            const on = sources.includes(id) && !unsupported;
            const meta = SOURCE_META[id];
            return (
              <button
                key={id}
                disabled={unsupported}
                onClick={() => !unsupported && useSettings.getState().toggleSource(id)}
                className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left ${
                  unsupported
                    ? "cursor-not-allowed border-[var(--line)] opacity-45"
                    : on
                      ? "border-[var(--accent)]/60 bg-[var(--accent)]/10"
                      : "border-[var(--line)]"
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                    on ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--line)]"
                  }`}
                >
                  {on && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className="flex-1">
                  <span className="block text-sm font-medium">
                    {meta.name}
                    <span
                      className={`ml-2 rounded px-1.5 py-0.5 text-[10px] ${
                        unsupported
                          ? "bg-[var(--panel2)] text-[var(--muted)]"
                          : meta.rough
                            ? "bg-amber-500/15 text-amber-400"
                            : "bg-[var(--accent)]/15 text-[var(--accent)]"
                      }`}
                    >
                      {unsupported ? "手机端不可用" : meta.catalog ? "发行目录" : meta.rough ? "音质一般" : "在线音源"}
                    </span>
                  </span>
                  <span className="block text-xs text-[var(--muted)]">
                    {unsupported ? "B站 限制手机直连，桌面端可用" : meta.desc}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-4 rounded-2xl bg-[var(--panel)] p-5">
        <h2 className="font-semibold">音质</h2>
        <p className="mt-1 text-xs text-[var(--muted)]">
          优先选择该档位。这首歌没有时自动退到可用的最高档，实际音质由平台提供。
        </p>
        <div className="mt-3 flex gap-2">
          {QUALITY_OPTIONS.map((q) => {
            const on = preferQuality === q.id;
            return (
              <button
                key={q.id}
                onClick={() => {
                  useSettings.getState().setPreferQuality(q.id);
                  // 同步到播放器，下一首立即生效
                  usePlayer.getState().setQuality(q.id);
                }}
                className={`flex-1 rounded-xl border py-3 text-center text-sm ${
                  on ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-[var(--line)]"
                }`}
              >
                <div className="font-medium">{q.label}</div>
                <div className="text-[10px] text-[var(--muted)]">{q.sub}</div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-4 rounded-2xl bg-[var(--panel)] p-5 text-sm">
        <h2 className="mb-2 font-semibold">{isMobileShell() ? "音源连接方式" : "本地服务"}</h2>
        <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
          <span
            className={`h-2 w-2 rounded-full ${
              isMobileShell() ? "bg-blue-500" : health.startsWith("正常") ? "bg-green-500" : "bg-red-500"
            }`}
          />
          {isMobileShell() ? "直连各平台（经系统代理）" : health}
        </div>
        <p className="mt-2 text-xs text-[var(--muted)]">
          {isMobileShell()
            ? "手机端不走本地服务，直接请求各平台接口。Apple 榜单需要代理可用。"
            : "数据保存在 SQLite 单文件，不需要安装数据库。收藏、歌单、历史都在本地。"}
          {isMobileShell() && " 收藏、歌单、历史同样存在本地。"}
        </p>
      </section>

      {/* 快捷键只在桌面端显示：手机没有物理键盘，显示出来没意义 */}
      {!isMobileShell() && (
        <>
          <SectionTitle title="键盘快捷键" sub="点击键位可改成自己习惯的" />
          <section className="rounded-2xl bg-[var(--panel)] p-5">
            <ShortcutEditor />

            <p className="mt-4 text-xs text-[var(--muted)]">
              应用内快捷键改完立即生效。全局快捷键（窗口最小化、游戏全屏时也响应）改完需要重启应用。
            </p>
            <p className="mt-2 text-xs text-[var(--muted)]">
              关窗后程序留在系统托盘，左键托盘图标可恢复。
            </p>
            <button
              onClick={() => useSettings.getState().resetKeys()}
              className="mt-3 rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--muted)] transition-colors hover:text-[var(--text)]"
            >
              恢复默认键位
            </button>
          </section>
        </>
      )}

      <SectionTitle title="本机备份" sub="仅保留一份收藏和歌单，不含音频，清除应用数据会丢失" />
      <LocalBackup />
      <SectionTitle title="关于" sub={isMobileShell() ? "版本与更新" : "版本、更新、发布"} />
      <UpdateChecker />
    </div>
  );
}




/**
 * 快捷键编辑器。
 *
 * 点某一项进入「等待按键」状态，按下想要的组合键即保存。
 * 按 Esc 取消。
 *
 * 两栏：应用内 / 全局。全局那些由 Rust 侧注册，改完提示重启。
 */
function ShortcutEditor() {
  const appKeys = useSettings((s) => s.appKeys);
  const globalKeys = useSettings((s) => s.globalKeys);
  // 正在等待按键的那一项："app:next" / "global:toggle"
  const [capturing, setCapturing] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  // 进入设置页时把当前键位同步给 Rust：
  // 用户上次改的键位在应用重启后要重新注册，否则会退回默认值
  useEffect(() => {
    void syncGlobalShortcuts();
  }, []);

  useEffect(() => {
    if (!capturing) return;
    const [scope, action] = capturing.split(":") as ["app" | "global", ActionId];

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === "Escape") {
        setCapturing(null);
        setHint(null);
        return;
      }

      const b = bindingFromEvent(e);
      if (!b) {
        setHint("这个键不能用作快捷键");
        return;
      }

      // 检查是否和同组其它动作冲突
      const group = scope === "app" ? appKeys : globalKeys;
      const clash = ACTIONS.find((a) => a.id !== action && sameBinding(group[a.id], b));
      if (clash) {
        setHint(`和「${clash.label}」冲突了`);
        return;
      }

      if (scope === "app") {
        useSettings.getState().setAppKey(action, b);
      } else {
        useSettings.getState().setGlobalKey(action, b);
        void syncGlobalShortcuts();
      }

      setCapturing(null);
      setHint(scope === "global" ? "已保存并生效" : "已保存");
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [capturing, appKeys, globalKeys]);

  const Row = ({ scope, action }: { scope: "app" | "global"; action: ActionId }) => {
    const meta = ACTIONS.find((a) => a.id === action)!;
    const group = scope === "app" ? appKeys : globalKeys;
    const key = `${scope}:${action}`;
    const active = capturing === key;

    return (
      <div className="flex items-center justify-between gap-3 py-2">
        <span className="text-sm">{meta.label}</span>
        <button
          onClick={() => {
            setHint(null);
            setCapturing(active ? null : key);
          }}
          className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs tabular-nums transition-colors ${
            active
              ? "animate-pulse border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]"
              : "border-[var(--line)] text-[var(--muted)] hover:text-[var(--text)]"
          }`}
        >
          {active ? "请按键…" : bindingLabel(group[action])}
        </button>
      </div>
    );
  };

  return (
    <div>
      <div className="text-xs font-medium text-[var(--muted)]">应用内</div>
      <div className="mt-1 divide-y divide-[var(--line)]">
        {/* 应用内：全部动作，按 ACTIONS 里的声明顺序（播放/暂停 → 下一首 → 上一首 → 静音） */}
        {ACTIONS.map((a) => (
          <Row key={`app-${a.id}`} scope="app" action={a.id} />
        ))}
      </div>

      <div className="mt-4 text-xs font-medium text-[var(--muted)]">全局（最小化也响应）</div>
      <div className="mt-1 divide-y divide-[var(--line)]">
        {ACTIONS.filter((a) => a.global).map((a) => (
          <Row key={`global-${a.id}`} scope="global" action={a.id} />
        ))}
      </div>

      {hint && <p className="mt-3 text-xs text-[var(--accent)]">{hint}</p>}
    </div>
  );
}



/**
 * 把用户配的全局快捷键下发给 Rust 重新注册。
 *
 * 注册失败（被别的软件占用）不会抛错，只是静默不生效 ——
 * 用户回到设置页会看到键位显示正常但按了没反应。
 * 这里把失败项打日志，方便排查。
 */
async function syncGlobalShortcuts(): Promise<void> {
  if (isMobileShell()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const keys = useSettings.getState().globalKeys;
    const bindings = ACTIONS.filter((a) => a.global)
      .map((a) => [a.id, toAccelerator(keys[a.id])] as [string, string])
      .filter(([, accel]) => accel.length > 0);

    const res = await invoke<[string, boolean][]>("set_global_shortcuts", { bindings });
    const failed = res.filter(([, ok]) => !ok).map(([id]) => id);
    if (failed.length) console.warn("[shortcuts] 注册失败（可能被其它软件占用）：", failed);
  } catch (e) {
    console.warn("[shortcuts] 下发失败：", e);
  }
}




