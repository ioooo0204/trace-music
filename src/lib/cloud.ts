import catalog from "../../cloud/catalog.json";
import { letters } from "./rank";
import type { Track } from "./types";

export const CLOUD_ORIGIN = "https://trace-yueting-stream-04.3093872731-d97.workers.dev";
const prefix=CLOUD_ORIGIN+"/v1/audio/";
export function cloudTracks(query:string): Track[] {
  const q=letters(query);
  if(!q) return [];
  return catalog.filter(row=>letters(row.title+" "+row.artist).includes(q)).map(row=>({
    key:"commons:"+row.id,source:"commons",sid:row.url,full:true,
    title:row.title,artist:row.artist,license:row.license,pageUrl:row.pageUrl,
    duration:row.duration,alts:[{source:"commons",sid:prefix+row.id,full:true}],
  }));
}
export function isCloudAudio(url:string) {
  return catalog.some(row=>url===prefix+row.id);
}
