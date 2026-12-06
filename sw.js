const V="techai-v2",CORE=["/","/manifest.webmanifest","/icon-192.png","/icon-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=="GET"||u.origin!==location.origin||u.pathname.startsWith("/.netlify/"))return;
  if(r.headers.has("range")||/\.(mp3|mp4|m4a|wav|ogg)$/i.test(u.pathname))return; // áudio e vídeo vão direto à rede (o Safari exige isso)
  if(r.mode==="navigate"){
    e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(V).then(c=>c.put("/",cp));return res}).catch(()=>caches.match("/")));
    return;
  }
  e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{
    if(res.ok&&/\.(png|webmanifest)$/.test(u.pathname)){const cp=res.clone();caches.open(V).then(c=>c.put(r,cp))}
    return res;
  })));
});
