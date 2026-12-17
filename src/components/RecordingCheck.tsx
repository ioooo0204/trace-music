import { useEffect, useRef, useState } from "react";
import { inspectRecording } from "@/lib/verify";
import type { Track } from "@/lib/types";
import { useSettings } from "@/store/settings";

export function RecordingCheck({ tracks }: { tracks: Track[] }) {
  const [running,setRunning]=useState(false);
  const [rows,setRows]=useState<{title:string; text:string; ok:boolean}[]>([]);
  const [deep,setDeep]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const run=async()=>{
    const controller=new AbortController();
    request.current=controller;
    setRunning(true);
    setRows([]);
    const enabled=useSettings.getState().sources;
    for(const t of tracks){
      if(controller.signal.aborted) break;
      const result=await inspectRecording(t,enabled,controller.signal,deep).catch(()=>({ok:false,text:"检查失败"}));
      if(controller.signal.aborted) break;
      setRows(old=>[...old,{...result,title:t.title+" · "+t.artist}]);
    }
    if(request.current===controller)setRunning(false);
  };
  return (
    <details className="mb-4 rounded-xl bg-[var(--panel)] p-3 text-xs">
      <summary className="cursor-pointer font-medium">检查音源与修复 · {tracks.length} 首</summary>
      <p className="my-3 leading-relaxed text-[var(--muted)]">普通检查核对音频时长。深度检查会依次向已启用的 Apple Music 和 Deezer 查询发行试听，并在本机临时解码候选音频，建议使用 Wi-Fi。仅片段匹配的替代来源会优先使用。</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2"><input type="checkbox" disabled={running} checked={deep} onChange={e=>setDeep(e.target.checked)} />深度比对录音</label>
        <button className="rounded-full bg-brand px-3 py-2 text-white" onClick={()=>{
          if(running){request.current?.abort();setRunning(false);}else void run();
        }}>{running?"停止检查":"开始检查"}</button>
        <span role="status">已检查 {rows.length}/{tracks.length} · 检查通过 {rows.filter(x=>x.ok).length}</span>
      </div>
      <div className="mt-2 max-h-56 overflow-auto">
        {rows.map((r,i)=><div key={i} className="flex flex-wrap justify-between gap-1 py-1.5">
          <span className="truncate">{r.title}</span>
          <span className={r.ok?"text-[var(--muted)]":"text-amber-500"}>{r.text}</span>
        </div>)}
      </div>
    </details>
  );
}
