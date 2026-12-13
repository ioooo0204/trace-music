import { toSimpDisplay } from "./rank";

/**
 * LRC 歌词解析。
 *
 * JOOX 返回的 lrc_content 是 base64 编码的标准 LRC 文本，
 * 实测解码后含 [ti:]/[ar:] 元信息与 [mm:ss.xx] 时间轴。
 */

export interface LyricLine {
  /** 该行开始时间（秒） */
  time: number;
  text: string;
}

export interface Lyrics {
  title?: string;
  artist?: string;
  album?: string;
  lines: LyricLine[];
  /** 只有元信息、没有正文时为 true */
  empty: boolean;
  /**
   * 无时间轴（纯文本歌词）。
   * LRCLIB 里不少条目只有 plainLyrics，没有 syncedLyrics。
   * 这种也能显示，只是不做逐行高亮和滚动跟随。
   */
  plain?: boolean;
}

/** base64 → UTF-8 文本 */
export function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  if (!clean) return "";
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

const META_RE = /^\[(ti|ar|al|by|offset):(.*)\]$/i;
const TIME_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/**
 * 解析 LRC。
 * 一行可带多个时间标签（如 [00:12.00][01:30.00]副歌），会展开成多条。
 * 若整篇没有任何时间标签，按纯文本歌词处理（plain=true，全部 time=0）。
 */
export function parseLrc(raw: string): Lyrics {
  const out: Lyrics = { lines: [], empty: true };
  if (!raw.trim()) return out;

  // 若歌词本身包含日文假名，保留日文原字；纯中文繁体歌词转为简体
  const convert = /[\u3040-\u30ff\uff66-\uff9f]/.test(raw) ? (s: string) => s : toSimpDisplay;

  // 先收集纯文本行，供无时间轴时兜底
  const plainLines: string[] = [];
  let offset = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const meta = META_RE.exec(line);
    if (meta) {
      const key = meta[1].toLowerCase();
      const val = convert(meta[2].trim());
      if (key === "offset" && Number.isFinite(Number(val))) offset = Number(val) / 1000;
      if (key === "ti") out.title = val;
      else if (key === "ar") out.artist = val;
      else if (key === "al") out.album = val;
      continue;
    }

    // 收集这一行所有时间标签
    const times: number[] = [];
    TIME_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TIME_RE.exec(line))) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const fracRaw = m[3] ?? "0";
      const frac = Number(fracRaw.padEnd(3, "0")) / 1000;
      times.push(min * 60 + sec + frac);
    }

    const text = convert(line.replace(TIME_RE, "").trim());

    if (!times.length) {
      // 没有时间标签：先记下来，最后判断是不是纯文本歌词
      if (text) plainLines.push(text);
      continue;
    }

    // 纯元信息行（[by:] 之类）已在上方处理；这里保留空文本行作为间奏
    for (const t of times) out.lines.push({ time: t, text });
  }

  // 整篇无时间轴 → 当纯文本歌词用
  if (!out.lines.length && plainLines.length) {
    out.plain = true;
    out.lines = plainLines.map((text) => ({ time: 0, text }));
    out.empty = false;
    return out;
  }

  if (offset) for (const line of out.lines) line.time = Math.max(0, line.time - offset);
  out.lines.sort((a, b) => a.time - b.time);
  out.empty = out.lines.filter((l) => l.text.length > 0).length === 0;
  return out;
}

/** 找当前时间对应的行索引；无匹配返回 -1 */
export function activeLineIndex(lines: LyricLine[], time: number): number {
  if (!lines.length) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= time + 0.05) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
