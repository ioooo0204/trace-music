import { useState } from "react";
import * as db from "@/lib/db";
import { useLib } from "@/store/library";
import type { Track } from "@/lib/types";

const key = "trace-library-backup-v1";
type Snapshot = { date:string; favorites:Track[]; lists:{name:string; tracks:Track[]}[] };
function read(): Snapshot | null {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}

export function LocalBackup() {
  const [snapshot,setSnapshot] = useState(read);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  async function run(restore:boolean) {
    setBusy(true);
    setMessage("");
    try {
      const favorites = await db.listFavorites();
      const playlists = await db.listPlaylists();
      if (restore && snapshot) {
        const keys = new Set(favorites.map(t=>t.key));
        for(const t of [...snapshot.favorites].reverse()) if(!keys.has(t.key)) await db.addFavorite(t);
        let skipped=0;
        for(const list of snapshot.lists) {
          if(playlists.some(p=>p.name===list.name)) { skipped++; continue; }
          const p = await db.createPlaylist(list.name);
          if(list.tracks.length) {
            await db.addToPlaylist(p.id,list.tracks);
            await db.reorderPlaylist(p.id,list.tracks.map(t=>t.key));
          }
        }
        setMessage("已补回缺失收藏和歌单，跳过同名歌单 "+skipped+" 个");
      } else if(!restore) {
        const lists=[];
        for(const p of playlists) lists.push({name:p.name,tracks:await db.getPlaylistTracks(p.id)});
        const data={date:new Date().toLocaleString(),favorites,lists};
        localStorage.setItem(key,JSON.stringify(data));
        setSnapshot(data);
        setMessage("已保存到本机");
      }
    } catch { setMessage(restore?"恢复中断，请检查已恢复的曲目和歌单":"备份失败，请检查本机存储空间"); }
    finally {
      if(restore) {
        useLib.setState({loaded:false});
        await useLib.getState().init();
      }
      setBusy(false);
    }
  }
  return <div className="mb-6 space-y-2 text-sm">
    <p>{snapshot ? snapshot.date+" · "+snapshot.favorites.length+" 首收藏 · "+snapshot.lists.length+" 个歌单" : "尚无备份"}</p>
    <div className="flex gap-4">
      <button disabled={busy} onClick={()=>void run(false)}>{snapshot?"覆盖本机备份":"创建本机备份"}</button>
      <button className="disabled:opacity-40" disabled={busy||!snapshot} onClick={()=>void run(true)}>补回缺失项，跳过同名歌单</button>
    </div>
    <p role="status">{busy?"处理中…":message}</p>
  </div>;
}
