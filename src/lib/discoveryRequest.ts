/** 桌面服务和 Android 共用，平台和请求目标由代码限定。 */
export type DiscoveryId = "qq" | "itunes" | "deezer" | "hearthis" | "commons" | "audius" | "jamendo" | "archive";

export const JAMENDO_CLIENT_ID = "d3fcb55b";

export function storefront(q: string) {
  if (/[\u3040-\u30ff]/u.test(q)) return "jp";
  if (/[\uac00-\ud7af]/u.test(q)) return "kr";
  return /\p{Script=Han}/u.test(q) ? "tw" : "us";
}

export function discoveryUrl(source: string, q: string): string {
  const term = encodeURIComponent(q);
  switch (source) {
    case "archive": {
      const text = q.replace(/[^\p{L}\p{N} ]/gu, " ").trim();
      if (!text) throw new Error("缺少检索词");
      const params = new URLSearchParams({
        q: 'mediatype:audio AND (title:"'+text+'" OR creator:"'+text+'") AND format:"VBR MP3" AND licenseurl:(http*creativecommons.org*)',
        rows: "12", output: "json",
      });
      for (const field of ["identifier","creator","title","licenseurl"]) params.append("fl[]",field);
      return "https://archive.org/advancedsearch.php?" + params;
    }
    case "archive-file":
      if (!/^[a-z0-9][a-z0-9_.-]{0,159}$/i.test(q)) throw new Error("无效的录音编号");
      return "https://archive.org/metadata/" + q;
    case "qq":
      return "https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&w=" + term + "&p=1&n=30";
    case "itunes":
      return "https://itunes.apple.com/search?term=" + term + "&country=" + storefront(q) + "&entity=song&limit=30";
    case "deezer":
      return "https://api.deezer.com/search?limit=25&q=" + term;
    case "hearthis":
      return "https://api-v2.hearthis.at/search/?t=" + term + "&count=25";
    case "commons":
      return "https://commons.wikimedia.org/w/api.php?" + new URLSearchParams({
        action: "query", format: "json", formatversion: "2", generator: "search",
        gsrsearch: q + " filetype:audio", gsrnamespace: "6", gsrlimit: "15",
        prop: "videoinfo", viprop: "url|size|extmetadata",
      });
    case "audius":
      return "https://api.audius.co/v1/tracks/search?query=" + term + "&limit=30&app_name=TraceMusic";
    case "jamendo":
      return "https://api.jamendo.com/v3.0/tracks/?client_id=" + JAMENDO_CLIENT_ID +
        "&format=json&limit=30&search=" + term + "&imagesize=500&audioformat=mp32";
    default:
      throw new Error("未知平台");
  }
}
