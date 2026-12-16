import { build } from "esbuild";
import assert from "node:assert/strict";

const bundle=await build({entryPoints:["cloud/worker.mjs"],bundle:true,format:"esm",write:false});
const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
let writes=0, calls=0;
globalThis.caches={default:{match:async()=>undefined,put:async()=>{writes++;}}};
const request=(path,headers)=>worker.fetch(new Request("https://example.org/v1/"+path,{headers}),{}, {waitUntil(){}});
const catalog=await (await request("catalog")).json();
const path="audio/"+catalog[0].id;
globalThis.fetch=async(url,{headers})=>{
  calls++;
  assert.equal(url,catalog[0].url);
  return new Response("OggS",{status:headers.has("range")?206:200});
};
assert.equal((await request(path+"?url=other")).status,404);
assert.equal((await request("audio/unknown")).status,404);
assert.equal((await request(path,{Range:"bytes=0-2,5-10"})).status,416);
assert.equal(calls,0);
assert.equal((await request(path,{Range:"bytes=0-3"})).status,206);
assert.equal(writes,0);
assert.equal((await request(path)).status,200);
assert.equal(writes,1);
console.log("Worker route and cache tests passed");
