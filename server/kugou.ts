import { kugouInfoRequest, kugouSearchRequest } from "../src/lib/platform.ts";

export interface KugouRow {
  FileHash?: string;
  HQFileHash?: string;
  SongName?: string;
  SingerName?: string;
  AlbumName?: string;
  Duration?: number;
  Price?: number;
  HQPrice?: number;
  Privilege?: number;
  Image?: string;
}

export async function kugouSearch(keyword: string, limit = 25): Promise<KugouRow[]> {
  const { url, headers } = kugouSearchRequest(keyword, limit);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`kugou search HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { lists?: KugouRow[] } };
  return json.data?.lists ?? [];
}

export async function kugouUrl(hash: string): Promise<string | null> {
  const { url, headers } = kugouInfoRequest(hash);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return null;
  const json = (await res.json()) as { status?: number; url?: string; backup_url?: string[] };
  if (json.status !== 1) return null;
  const raw = json.url || json.backup_url?.[0] || "";
  return raw.startsWith("http") ? raw.replace(/^http:\/\//, "https://") : null;
}
