import assert from "node:assert/strict";
import catalog from "../cloud/catalog.json" with { type: "json" };
const origin="https://trace-yueting-stream-04.3093872731-d97.workers.dev";
try {
 const r=await fetch(origin+"/v1/catalog",{signal:AbortSignal.timeout(10000)});
 assert.equal(r.status,200);
 const data=await r.json();
 assert.deepEqual(data,catalog);
 for(const row of data){
   const res=await fetch(origin+"/v1/audio/"+row.id,{headers:{Range:"bytes=0-255"},signal:AbortSignal.timeout(15000)});
   assert.equal(res.status,206);
   const body=Buffer.from(await res.arrayBuffer());
   assert.equal(body.length,256);
   assert.equal(body.toString("ascii",0,4),"OggS");
 }
 console.log("Cloud catalog and both range requests passed");
} catch(e) {
 console.warn("Cloud check failed, direct sources remain enabled:", e.message);
 process.exitCode=1;
}
