const CACHE='trip-v12';
const ASSETS=['./','index.html','trip.html','day.html','card.html','footprints.html','backup.html','app.css','app.js','plans.js','manifest.json','icon-180.png','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>Promise.all(ASSETS.map(u=>fetch(new Request(u,{cache:'reload'})).then(r=>{if(r.ok)return c.put(u,r);})))).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
function put(req,res){if(res.ok){const cp=res.clone();const u=new URL(req.url);u.search='';u.hash='';caches.open(CACHE).then(c=>c.put(u.href,cp));}}
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const path=new URL(e.request.url).pathname;
  // pages, scripts and styles: network first, so an update shows up right away; fall back to the cache offline
  if(e.request.mode==='navigate' || /\.(html|js|css)$/.test(path) || path.endsWith('/')){
    e.respondWith(fetch(new Request(e.request.url,{cache:'no-store'})).then(res=>{put(e.request,res);return res;}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||fetch(e.request).then(res=>{if(res.ok){const cp=res.clone();caches.open(CACHE).then(c=>c.put(e.request,cp));}return res;}).catch(()=>caches.match('index.html'))));
});
