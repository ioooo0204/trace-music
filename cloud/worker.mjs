import catalog from "./catalog.json";
const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Expose-Headers":"Content-Length,Content-Range,Accept-Ranges" };
async function serve(request, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null,{headers:{...cors,"Access-Control-Allow-Methods":"GET, HEAD","Access-Control-Allow-Headers":"Range"}});
    if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405});
    if (url.pathname === "/v1/catalog") return new Response(JSON.stringify(catalog),{headers:{...cors,"Content-Type":"application/json","Cache-Control":"public, max-age=600"}});
    const item = catalog.find(t => url.pathname === "/v1/audio/" + t.id);
    if (!item || url.search) return new Response(null,{status:404});
    const headers = new Headers();
    const range = request.headers.get("Range");
    if (range && !/^bytes=(?:\d{1,12}-\d{0,12}|-\d{1,12})$/.test(range)) return new Response(null,{status:416});
    if (range) headers.set("Range",range);
    const key = new Request(url.href,{headers});
    const cache = caches.default;
    const cached = await cache.match(key).catch(()=>undefined);
    if (cached) return request.method==="HEAD" ? new Response(null,cached) : cached;
    headers.set("User-Agent","TraceMusic/0.4 (https://github.com/ioooo0204/trace-music)");
    const upstream = await fetch(item.url,{headers,method:request.method,redirect:"error",cf:{cacheTtl:0}});
    if (![200,206].includes(upstream.status)) return new Response(null,{status:upstream.status===416?416:502,headers:cors});
    const out = new Headers({...cors,"Content-Type":"audio/ogg","Cache-Control":"public, max-age=600","Accept-Ranges":"bytes"});
    for(const h of ["Content-Length","Content-Range","ETag"]) {
      const value=upstream.headers.get(h);
      if(value)out.set(h,value);
    }
    const response=new Response(upstream.body,{status:upstream.status,headers:out});
    if(request.method==="GET" && response.status===200 && !range) ctx.waitUntil(cache.put(key,response.clone()).catch(()=>{}));
    return response;
}

export default {
  async fetch(request, _env, ctx) {
    try { return await serve(request,ctx); }
    catch { return new Response("Source unavailable",{status:502,headers:cors}); }
  }
};
