import { version } from "../../package.json";
/**
 * 检查更新。
 *
 * 走 GitHub Releases API，不依赖签名密钥，两端同一套逻辑：
 *  - Windows：找到 .exe 安装包，下载到临时目录后直接启动安装程序
 *  - Android：找到 .apk，交给系统浏览器下载（安装必须用户手动确认）
 *
 * 为什么不用 tauri-plugin-updater：
 * 那个插件需要 minisign 密钥对，私钥要放进 GitHub Secrets，
 * 而且安卓端不支持静默安装，仍然要用户点确认。两套逻辑收益不大，
 * 这里用 Releases API 一套打通两端，配置只有「仓库名」一项。
 */

/** 改成你自己的仓库。这两项变了记得同步改 GitHub Actions 里的名字。 */
export const REPO_OWNER = "ioooo0204";
export const REPO_NAME = "trace-music";
const API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

export interface UpdateInfo {
  /** 是否有新版本 */
  hasUpdate: boolean;
  /** 线上最新版本号，形如 0.2.0 */
  latest: string;
  /** 当前版本号 */
  current: string;
  /** 更新说明（Release body，Markdown 原文） */
  notes: string;
  /** 发布时间 */
  publishedAt: string;
  /** Windows 安装包地址，可能为 null */
  windowsUrl: string | null;
  /** Android 安装包地址，可能为 null */
  androidUrl: string | null;
  /** 没有对应平台的包时，退到这个地址让用户自己挑 */
  pageUrl: string;
}

/** 把 "v0.2.0" / "0.2.0" 拆成数字数组，方便比较 */
function parseVer(v: string): number[] {
  return v
    .trim()
    .replace(/^v/i, "")
    .split(".")
    .map((x) => Number.parseInt(x.replace(/[^\d].*$/, ""), 10) || 0);
}

/** a 是否比 b 新 */
export function isNewer(a: string, b: string): boolean {
  const pa = parseVer(a);
  const pb = parseVer(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

interface GhAsset {
  name: string;
  browser_download_url: string;
}

interface GhRelease {
  tag_name: string;
  body: string;
  published_at: string;
  html_url: string;
  assets: GhAsset[];
}

/**
 * 查询最新版本。
 *
 * 失败会抛错，由调用方决定怎么提示。不在这里吞异常 ——
 * 网络失败和「已是最新」是两回事，不能混成一个结果。
 */
export async function checkUpdate(currentVersion: string): Promise<UpdateInfo> {
  const res = await fetch(API, {
    signal: AbortSignal.timeout(15000),
    headers: {
      accept: "application/vnd.github+json",
      // 不带头的话 GitHub 会拒绝部分匿名请求
      "user-agent": "Trace-Music-Updater",
    },
  });

  if (res.status === 404) {
    // 仓库还没有 Release，不算错误
    throw new Error("尚未发布任何版本");
  }
  if (!res.ok) {
    throw new Error(`GitHub 返回 HTTP ${res.status}`);
  }

  const rel = (await res.json()) as GhRelease;
  const latest = rel.tag_name.replace(/^v/i, "");

  const assets = rel.assets ?? [];
  const winAsset = assets.find((a) => /\.exe$/i.test(a.name) && /setup/i.test(a.name)) ?? assets.find((a) => /\.exe$/i.test(a.name));
  const apkAsset = assets.find((a) => /\.apk$/i.test(a.name));

  return {
    hasUpdate: isNewer(latest, currentVersion),
    latest,
    current: currentVersion,
    notes: rel.body ?? "",
    publishedAt: rel.published_at ?? "",
    windowsUrl: winAsset?.browser_download_url ?? null,
    androidUrl: apkAsset?.browser_download_url ?? null,
    pageUrl: rel.html_url || RELEASES_PAGE,
  };
}

/**
 * 取当前应用版本。
 *
 * 浏览器里（开发调试）没有 Tauri 就退回到 package.json 的版本号常量。
 */
export async function currentVersion(): Promise<string> {
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    return await getVersion();
  } catch {
    return version;
  }
}
