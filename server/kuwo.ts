const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

/**
 * 酷我。
 * 搜索：GET https://search.kuwo.cn/r.s?all=&ft=music&itemset=web_2013&client=kt&pn=0&rn=30&rformat=json&encoding=utf8
 *       返回非法 JSON（单引号 + &nbsp;），需预处理
 * 取流：GET https://antiserver.kuwo.cn/anti.s?type=convert_url&format=mp3&response=url&rid=MUSIC_{id}
 *       直接返回纯文本 URL，302 到 kw-bj.kuwo.cn 的 mp3
 */

export async function kuwoSearch(keyword: string, limit = 30): Promise<string> {
  const qs = new URLSearchParams({
    all: keyword,
    ft: "music",
    itemset: "web_2013",
    client: "kt",
    pn: "0",
    rn: String(limit),
    rformat: "json",
    encoding: "utf8",
  });
  const res = await fetch(`https://search.kuwo.cn/r.s?${qs}`, {
    headers: { "user-agent": UA, referer: "https://www.kuwo.cn/" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`kuwo search HTTP ${res.status}`);
  return await res.text();
}

export async function kuwoUrl(musicId: string): Promise<string | null> {
  const qs = new URLSearchParams({
    type: "convert_url",
    format: "mp3",
    response: "url",
    rid: `MUSIC_${musicId}`,
  });
  const res = await fetch(`https://antiserver.kuwo.cn/anti.s?${qs}`, {
    headers: { "user-agent": UA, referer: "https://www.kuwo.cn/" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;
  const txt = (await res.text()).trim();
  return txt.startsWith("http") ? txt : null;
}
