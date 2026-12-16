import { Check, Download, Loader2, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { isMobileShell } from "@/lib/net";
import { RELEASES_PAGE, checkUpdate, currentVersion, type UpdateInfo } from "@/lib/update";

/**
 * 检查更新。
 *
 * 两端同一套流程：
 *  - 点「检查更新」→ 拉 GitHub Releases 最新版本 → 比版本号
 *  - 有新版本：Windows 下载安装包并启动安装程序；Android 交给浏览器下载
 *
 * 为什么不自动检查：一开就发网络请求，用户不知道软件在联网；
 * 而且国内访问 GitHub 不稳定，自动检查失败会弹出莫名其妙的提示。
 */
export function UpdateChecker() {
  const [state, setState] = useState<"idle" | "checking" | "done" | "error">("idle");
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const mobile = isMobileShell();

  const doCheck = async () => {
    setState("checking");
    setErr(null);
    setInfo(null);
    try {
      const ver = await currentVersion();
      const r = await checkUpdate(ver);
      setInfo(r);
      setState("done");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  };

  /**
   * Windows：下载 exe 到临时目录后启动安装程序。
   *
   * 用 plugin-http 拉字节（能绕过浏览器 CORS），再用 shell 打开 —— 
   * 直接交给系统执行，用户看到正常的安装向导。
   */
  const downloadWindows = async () => {
    if (!info?.windowsUrl) return;
    setDownloading(true);
    setProgress(0);
    try {
      const { fetch } = await import("@tauri-apps/plugin-http");
      const { writeFile, BaseDirectory } = await import("@tauri-apps/plugin-fs");
      const { open } = await import("@tauri-apps/plugin-shell");

      const res = await fetch(info.windowsUrl);
      if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);

      const total = Number(res.headers.get("content-length") ?? 0);
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;

      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.length;
            if (total) setProgress(Math.round((loaded / total) * 100));
          }
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        chunks.push(buf);
        if (total) setProgress(100);
      }

      // 合并分片
      const size = chunks.reduce((n, c) => n + c.length, 0);
      const out = new Uint8Array(size);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.length;
      }

      const filename = `Trace-Update-${info.latest}.exe`;
      await writeFile(filename, out, { baseDir: BaseDirectory.Temp });
      /*
       * 路径拼接必须用 path.join，不能手写 `${dir}${filename}`。
       * tempDir() 在 Windows 上返回 "...\Temp"（不带尾部反斜杠），
       * 直接拼会得到 "...\TempTrace-Update-0.2.0.exe" —— 文件根本不存在，
       * 安装程序永远起不来。join 会按平台补分隔符。
       */
      const { tempDir, join } = await import("@tauri-apps/api/path");
      const full = await join(await tempDir(), filename);
      await open(full);
      setDownloading(false);
      setProgress(0);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setDownloading(false);
      setState("error");
    }
  };

  /** Android：交给系统浏览器下载，装的时候用户自己确认 */
  const [manualLink, setManualLink] = useState("");
  const openInBrowser = async (download = false) => {
    const url = (download && mobile ? info?.androidUrl : undefined) || info?.pageUrl || RELEASES_PAGE;
    setManualLink(url);
    try {
      const { open } = await import("@tauri-apps/plugin-shell");
      await open(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <section className="rounded-2xl bg-[var(--panel)] p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold">检查更新</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {info ? `当前 ${info.current} · 最新 ${info.latest}` : "从 GitHub 获取最新版本"}
          </p>
        </div>
        <button
          onClick={() => void doCheck()}
          disabled={state === "checking"}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 py-1.5 text-xs transition-colors hover:text-[var(--text)] disabled:opacity-50"
        >
          {state === "checking" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {state === "checking" ? "检查中…" : "检查"}
        </button>
      </div>

      {mobile && state !== "error" && (
        <button className="mt-3 py-2 text-xs underline" onClick={() => void openInBrowser()}>用浏览器打开发布页</button>
      )}
      {manualLink && (
        <label className="mt-2 block text-xs">浏览器没打开？长按复制链接
          <input readOnly value={manualLink} onFocus={(e) => e.target.select()}
            className="mt-1 w-full select-text rounded bg-[var(--panel2)] p-2" />
        </label>
      )}
      {state === "error" && (
        <div className="mt-3 flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400">
          <X className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="min-w-0">
            <div>检查失败：{err}</div>
            <div className="mt-1 opacity-70">
              国内访问 GitHub 可能不稳定，可稍后重试或直接打开发布页。
            </div>
            <button onClick={() => void openInBrowser()} className="mt-1 underline">
              打开发布页
            </button>
          </div>
        </div>
      )}

      {state === "done" && info && !info.hasUpdate && (
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--panel2)] px-3 py-2 text-xs text-[var(--muted)]">
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          已是最新版本
        </div>
      )}

      {state === "done" && info && info.hasUpdate && (
        <div className="mt-3 rounded-lg bg-[var(--accent)]/10 px-3 py-2.5">
          <div className="flex items-center gap-2 text-sm font-medium text-[var(--accent)]">
            <Download className="h-4 w-4" />
            发现新版本 {info.latest}
          </div>

          {info.notes && (
            <div className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap text-xs text-[var(--muted)]">
              {info.notes}
            </div>
          )}

          {downloading ? (
            <div className="mt-2">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--panel2)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <div className="mt-1 text-[10px] text-[var(--muted)]">正在下载 {progress}%</div>
            </div>
          ) : (
            <button
              onClick={() => {
                if (mobile) void openInBrowser(true);
                else if (info.windowsUrl) void downloadWindows();
                else void openInBrowser();
              }}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white"
            >
              <Download className="h-3.5 w-3.5" />
              {mobile ? "下载新版" : info.windowsUrl ? "下载并安装" : "打开下载页"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
