/**
 * 统一网络层。
 *
 * 两端差异只在这里：
 *  - 桌面（Tauri/浏览器）：调本地 Node 服务 127.0.0.1:8787
 *  - 手机（Tauri Android）：用 @tauri-apps/plugin-http，走 Rust 层发请求，天然绕过 CORS
 *
 * 业务代码只认这里的 fetchJson / fetchText，不关心底层。
 */

export const LOCAL_API = import.meta.env.VITE_LOCAL_API ?? "http://127.0.0.1:8787";

/** 是否运行在 Tauri 环境里 */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 是否移动端（安卓） */
export function isMobileShell(): boolean {
  if (!isTauri()) return false;
  return /Android|iPhone|iPad/i.test(navigator.userAgent);
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

let nativeFetch: FetchFn | null = null;

/** 懒加载 plugin-http 的 fetch（只在 Tauri 环境里可用） */
async function getNativeFetch(): Promise<FetchFn> {
  if (nativeFetch) return nativeFetch;
  const mod = await import("@tauri-apps/plugin-http");
  nativeFetch = mod.fetch as FetchFn;
  return nativeFetch;
}

export interface FetchOpts {
  headers?: Record<string, string>;
  timeout?: number;
  /** 走本地服务（默认 false） */
  local?: boolean;
  method?: string;
  body?: string;
}

/**
 * 发请求。优先级：
 *  1. local=true  -> 本地 Node 服务（桌面）
 *  2. Tauri 环境  -> plugin-http（绕过 CORS，两端都可用）
 *  3. 其它        -> 浏览器原生 fetch
 */
async function request(url: string, opts: FetchOpts = {}): Promise<Response> {
  const target = opts.local ? `${LOCAL_API}${url}` : url;
  const init: RequestInit = {
    method: opts.method ?? "GET",
    headers: { accept: "application/json", ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(opts.timeout ?? 15000),
  };
  if (opts.body !== undefined) init.body = opts.body;

  if (isTauri()) {
    const f = await getNativeFetch();
    return f(target, init);
  }

  return fetch(target, init);
}

export async function fetchJson<T>(url: string, opts: FetchOpts = {}): Promise<T> {
  const res = await request(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return (await res.json()) as T;
}

export async function fetchText(url: string, opts: FetchOpts = {}): Promise<string> {
  const res = await request(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return await res.text();
}

export async function resolveFinalUrl(url: string, opts: FetchOpts = {}): Promise<{ status: number; url: string }> {
  const res = await request(url, opts);
  return { status: res.status, url: res.url || url };
}

export async function postJson<T>(url: string, body: unknown, opts: FetchOpts = {}): Promise<T> {
  const res = await request(url, {
    ...opts,
    method: opts.method ?? "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...(opts.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * 取音频并转成本地 blob URL。
 *
 * 为什么需要：B站部分 CDN 节点（upos-sz-*）强制校验 Referer，
 * 而 HTML <audio> 标签无法发送 Referer，直接设 src 会 403。
 * 这里用 plugin-http（Rust 层，可带任意请求头）把音频拉下来，
 * 转成 blob: 再交给 <audio>，绕开 Referer 限制。
 *
 * 代价：整首下载到内存后才开始播，长音频会有延迟。
 * 所以只在直连节点全部 403 时才走这条路。
 */
export async function fetchAudioBlobUrl(
  url: string,
  headers: Record<string, string>,
  onProgress?: (loaded: number, total: number) => void,
): Promise<string> {
  const res = await request(url, { headers, timeout: 60000 });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const total = Number(res.headers.get("content-length") ?? 0);
  const reader = res.body?.getReader();
  if (!reader) {
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.length;
      onProgress?.(loaded, total);
    }
  }
  const blob = new Blob(chunks as BlobPart[], { type: "audio/mp4" });
  return URL.createObjectURL(blob);
}

/** 本地服务健康检查（仅桌面） */
export async function checkLocal(): Promise<boolean> {
  try {
    const d = await fetchJson<{ ok: boolean }>("/api/health", { local: true, timeout: 3000 });
    return d.ok === true;
  } catch {
    return false;
  }
}
