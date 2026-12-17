import { resolveUrl } from "./client";
import { searchSource, additionalCandidates } from "./search";
import { recordingTitle, versionHits } from "./rank";
import { matchingSamples } from "./references";
import { candidatesOf, truncatedAudio, type Candidate } from "./playback";
import { restoreRecording, rememberAudio, knownFingerprint } from "./recordings";
import { SOURCE_META } from "./providers";
import type { Track, SourceId } from "./types";

export function metadata(url: string, expected: number | undefined, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted) return resolve(false);
    const audio = new Audio();
    const stop = () => finish(false);
    const timer = setTimeout(stop, 8000);
    function finish(ok: boolean) {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      audio.onloadedmetadata = audio.onerror = null;
      audio.removeAttribute("src");
      audio.load();
      resolve(ok);
    }
    signal.addEventListener("abort", stop, { once: true });
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) && audio.duration > 0 &&
      !truncatedAudio(expected,audio.duration) && (!expected || Math.abs(audio.duration-expected)<=6));
    audio.onerror = stop;
    audio.src = url;
  });
}

// 仅手动核验时解码，限制单文件体积和时长，原始音频不会写入存储。
async function samples(url:string, signal:AbortSignal) {
  const abort = AbortSignal.any([signal,AbortSignal.timeout(25000)]);
  const r = await fetch(url,{signal:abort,cache:"no-store"});
  const length=Number(r.headers.get("content-length"));
  if (!r.ok || !length || length>12_000_000) {
    await r.body?.cancel();
    throw Error("无法在内存限制内比对");
  }
  const ctx = new OfflineAudioContext(1,1,8000);
  const decoded=await ctx.decodeAudioData(await r.arrayBuffer());
  if(decoded.duration>480) throw Error("录音太长");
  return decoded.getChannelData(0).slice();
}

async function compare(ref:Float32Array, full:Float32Array, signal:AbortSignal) {
  signal.throwIfAborted();
  const worker=new Worker(new URL("./compare.worker.ts",import.meta.url),{type:"module"});
  try {
    return await new Promise<number>((resolve,reject)=>{
      const stop=()=>reject(Error("已取消"));
      signal.addEventListener("abort",stop,{once:true});
      worker.onerror=()=>{signal.removeEventListener("abort",stop);reject(Error("比对失败"));};
      worker.onmessage=(e)=>{signal.removeEventListener("abort",stop);resolve(e.data);};
      worker.postMessage([ref,full]);
    });
  } finally { worker.terminate(); }
}

// 每首歌独立缓存解码结果。前一个目录通过后不再请求后续目录。
async function readPreview(url:string,signal:AbortSignal) {
  try { return await samples(url,signal); }
  catch(error) {
    signal.throwIfAborted();
    if(!(error instanceof TypeError)) return;
    return samples(url,signal).catch(()=>undefined);
  }
}

function verifier(t:Track, enabled:SourceId[], signal:AbortSignal) {
  const title=recordingTitle(t.title).replace(/^([一-鿿]{2,})\s*\([一-鿿]+\)$/, "$1");
  const query=title+" "+t.artist.replace(/^邓寓君.*$/,"等什么君");
  const refs = new Map<string, Promise<Float32Array | undefined>>();
  const sources = new Map<SourceId, string[]>();
  return async (url:string) => {
    if(!t.duration || t.duration>480 || versionHits(t).length) return;
    let full:Float32Array | undefined;
    let compared=false;
    for(const source of ["itunes","deezer"] as const) {
      if(!enabled.includes(source)) continue;
      signal.throwIfAborted();
      if(!sources.has(source)) {
        const rows=await searchSource(source,query).catch(()=>[]);
        sources.set(source,matchingSamples({...t,title},rows));
      }
      for(const sample of sources.get(source)!) {
        signal.throwIfAborted();
        if(!refs.has(sample)) refs.set(sample,readPreview(sample,signal));
        const ref=await refs.get(sample);
        if(!ref || ref.length<96000 || ref.length>800000) continue;
        full ??= await samples(url,signal);
        const score=await compare(ref,full,signal);
        compared=true;
        if(score>=0.78) return source;
      }
    }
    return compared ? false : undefined;
  };
}

export async function inspectRecording(t:Track,enabled:SourceId[],signal:AbortSignal,deep:boolean) {
  const saved=restoreRecording(t);
  t=saved;
  const tried:Candidate[]=[];
  const list=candidatesOf(saved).filter(c=>enabled.includes(c.source));
  signal.throwIfAborted();
  const verify=verifier(t,enabled,signal);
  let pending:string|undefined;
  let mismatch=false;
  for(let pass=0;pass<2;pass++){
    const items=pass===0 ? list : await additionalCandidates(t,enabled,tried,signal);
    for(const c of items.slice(0,4)){
      signal.throwIfAborted();
      tried.push(c);
      try {
        const {url}=await resolveUrl(c.source,c.sid,undefined,t.duration);
        if(!await metadata(url,t.duration,signal))continue;
        const label=SOURCE_META[c.source].name;
        let verified=knownFingerprint(t,c);
        let proof="";
        if(deep && !verified){
          const result=await verify(url).catch(()=>undefined);
          if(result===false){mismatch=true;continue;}
          if(result){verified=true;proof=SOURCE_META[result].name+" ";}
        }
        signal.throwIfAborted();
        const changed=c.source!==saved.source || c.sid!==saved.sid;
        if(verified) {
          rememberAudio(t,{...c,full:true},true);
          return {ok:true,text:label+" · "+proof+(changed?"片段匹配，已换源":"片段匹配")};
        }
        pending ??= label+" · "+(changed?"有候选，待核验":"时长匹配，录音未核验");
        if(!deep) return {ok:!changed,text:pending};
        if(!changed && !mismatch) return {ok:false,text:pending};
      } catch { signal.throwIfAborted(); }
    }
  }
  return {ok:false,text:mismatch?"录音比对未通过":pending ?? "未找到可用同版地址"};
}
