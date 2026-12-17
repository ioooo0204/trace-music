import { discoveryUrl } from "./discoveryRequest";
import { fetchJson, isMobileShell } from "./net";
import type { Track } from "./types";

type Item = { identifier?: string; title?: string; creator?: string; licenseurl?: string };
type Entry = {
  metadata?: Item & { "access-restricted-item"?: string };
  is_dark?: boolean;
  files?: { name?: string; private?: string; source?: string; size?: string; length?: string }[];
};

function license(item: Item) {
  const match = typeof item.licenseurl === "string" && item.licenseurl.match(
    /^https?:\/\/creativecommons\.org\/(?:licenses\/(by(?:-nc)?(?:-sa|-nd)?)|publicdomain\/(zero|mark))\/(\d\.\d)(?:\/[a-z.]+)?\/?$/i,
  );
  return match ? "CC " + (match[1] || match[2]).toUpperCase() + " " + match[3] : "";
}

// 搜索只取目录。未核验的上传者信息不得用于自动匹配原唱。
export function archiveRows(data: unknown): Track[] {
  const docs = (data as { response?: { docs?: Item[] } })?.response?.docs;
  if (!Array.isArray(docs)) throw new Error("公开目录暂不可用");
  return docs.flatMap((item,srcRank) => {
    if (!item || typeof item.title !== "string" || !item.title.trim() ||
        typeof item.creator !== "string" || !item.creator.trim() || !license(item)) return [];
    const sid = item.identifier;
    if (!sid || typeof sid !== "string") return [];
    try { discoveryUrl("archive-file",sid); } catch { return []; }
    return [{
      key:"archive:"+sid, source:"archive" as const, sid, full:true, rough:true, srcRank,
      title:item.title, artist:item.creator, license:license(item), pageUrl:"https://archive.org/details/"+sid,
    }];
  });
}

export function archiveFile(id: string, entry: Entry) {
  discoveryUrl("archive-file",id);
  const meta = entry.metadata;
  if (entry.is_dark || !meta || meta.identifier !== id || !license(meta) ||
      meta["access-restricted-item"] === "true" || !Array.isArray(entry.files)) throw new Error("录音未开放");
  const files = entry.files.filter(f=>typeof f.name === "string" && /\.mp3$/i.test(f.name));
  const file = files[0];
  if (files.length !== 1 || file.private || file.source !== "original" || !file.name ||
      /[\\/]/.test(file.name) || [...file.name].some(c=>c.charCodeAt(0)<32) || !(Number(file.size)>0)) throw new Error("没有单曲原始 MP3");
  const seconds=String(file.length ?? "").split(":").reduce((total,part)=>total*60+Number(part),0);
  if (!(seconds>=30 && seconds<=1200) || Number(file.size)>60_000_000) throw new Error("无法确认单曲时长");
  return "https://archive.org/download/" + id + "/" + encodeURIComponent(file.name);
}

// 只缓存短期文件地址，播放时仍由浏览器按需读取 MP3。
const links = new Map<string,{url:string; until:number}>();
export async function archiveStream(id: string) {
  const cached = links.get(id);
  if (cached && cached.until>Date.now()) return cached.url;
  const target = discoveryUrl("archive-file",id);
  const mobile = isMobileShell();
  const entry = await fetchJson<Entry>(mobile ? target : "/api/discovery?source=archive-file&q="+encodeURIComponent(id),
    { local: !mobile, timeout: 9000 });
  const url = archiveFile(id,entry);
  if(links.size>=64) links.delete(links.keys().next().value!);
  links.set(id,{url,until:Date.now()+300000});
  return url;
}
