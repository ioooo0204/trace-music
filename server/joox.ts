import { jooxSearchRequest, jooxTrackRequest, defaultHash, type JooxSearchItem } from "../src/lib/platform.ts";

export async function jooxSearch(keyword: string, country = "hk"): Promise<JooxSearchItem[]> {
  const { url, headers } = jooxSearchRequest(keyword, country);
  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`joox search HTTP ${res.status}`);
  const json = (await res.json()) as { tracks?: JooxSearchItem[][] };
  // tracks 是二维数组：[[{...}], [{...}]]
  const flat = (json.tracks ?? []).flat();
  return flat.filter((t) => t && t.id && t.name);
}

export interface JooxTrackDetail {
  name?: string;
  album_name?: string;
  artist_list?: { name: string }[];
  play_duration?: number;
  play_url_list?: string[];
  images?: { width: number; url: string }[];
  lrc_content?: string;
  error_code?: string;
  error?: string;
}

export async function jooxTrack(sid: string, country = "hk"): Promise<JooxTrackDetail> {
  const { url, headers } = jooxTrackRequest(sid, defaultHash, country);
  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`joox track HTTP ${res.status}`);
  return (await res.json()) as JooxTrackDetail;
}
