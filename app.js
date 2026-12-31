
'use strict';
/* ---------- IndexedDB ---------- */
const DB_NAME='trip-cards', DB_VER=1;
let dbp=null;
function openDB(){
  if(dbp) return dbp;
  dbp=new Promise((res,rej)=>{
    const r=indexedDB.open(DB_NAME,DB_VER);
    r.onupgradeneeded=()=>{
      const db=r.result;
      if(!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if(!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
    };
    r.onsuccess=()=>res(r.result);
    r.onerror=()=>rej(r.error);
  });
  return dbp;
}
async function idb(store,mode,fn){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,mode);
    const req=fn(tx.objectStore(store));
    tx.oncomplete=()=>res(req?req.result:undefined);
    tx.onerror=()=>rej(tx.error);
    tx.onabort=()=>rej(tx.error);
  });
}
const kvGet=k=>idb('kv','readonly',s=>s.get(k));
const kvSet=(k,v)=>idb('kv','readwrite',s=>s.put(v,k));
async function photoGet(id){
  const v=await idb('photos','readonly',s=>s.get(id));
  if(!v) return null;
  if(v instanceof Blob) return v;
  if(v && v.buf) return new Blob([v.buf],{type:v.type||'image/jpeg'});
  if(v instanceof ArrayBuffer) return new Blob([v],{type:'image/jpeg'});
  return null;
}
async function photoPut(id,blob){
  const buf=await blob.arrayBuffer();
  return idb('photos','readwrite',s=>s.put({buf,type:blob.type||'image/jpeg'},id));
}
const photoDel=id=>idb('photos','readwrite',s=>s.delete(id));
const photoAll=async()=>{
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction('photos','readonly'), s=tx.objectStore('photos');
    const keys=s.getAllKeys(), vals=s.getAll();
    tx.oncomplete=()=>res(keys.result.map((k,i)=>{
      const v=vals.result[i];
      if(v instanceof Blob) return [k,v];
      if(v && v.buf) return [k,new Blob([v.buf],{type:v.type||'image/jpeg'})];
      if(v instanceof ArrayBuffer) return [k,new Blob([v],{type:'image/jpeg'})];
      return [k,null];
    }).filter(x=>x[1]));
    tx.onerror=()=>rej(tx.error);
  });
};
async function photoClear(){
  const db=await openDB();
  return new Promise((res,rej)=>{const tx=db.transaction('photos','readwrite');tx.objectStore('photos').clear();tx.oncomplete=res;tx.onerror=()=>rej(tx.error);});
}

/* ---------- state ----------
 data = { trips:[{id,name,start,end,created}], days:[{id,tripId,date,title}], spots:[{id,dayId,name,note,tip,photos:[pid]}], tracks:[{id,tripId,date,title,category,transit,ticket,note,photos:[pid],created}] }
 tracks is optional: older data without it is treated as [].
*/
let D={trips:[],days:[],spots:[],tracks:[],planSkip:{trips:[],days:[],items:[]}};
function normSkip(x){ x=x&&typeof x==='object'?x:{}; return {trips:Array.isArray(x.trips)?x.trips:[],days:Array.isArray(x.days)?x.days:[],items:Array.isArray(x.items)?x.items:[]}; }
const TRACK_CATS=['交通','买票','住宿','避坑','其他'];
function normTracks(a){ return Array.isArray(a)?a.filter(x=>x&&typeof x==='object').map(x=>({...x,photos:Array.isArray(x.photos)?x.photos:[],category:TRACK_CATS.includes(x.category)?x.category:(x.category||'其他')})):[] ; }
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const MIRROR='trip-cards-data';
function readMirror(){
  try{ const d=JSON.parse(localStorage.getItem(MIRROR)||'null'); if(d&&Array.isArray(d.trips)) return {trips:d.trips||[],days:d.days||[],spots:d.spots||[],tracks:normTracks(d.tracks),planSkip:normSkip(d.planSkip)}; }catch(e){}
  return null;
}
function writeMirror(){
  try{ localStorage.setItem(MIRROR, JSON.stringify(D)); }catch(e){}
}
function useData(d){ D={trips:d.trips||[],days:d.days||[],spots:d.spots||[],tracks:normTracks(d.tracks),planSkip:normSkip(d.planSkip)}; }
let loadFailed=false;
async function load(){
  loadFailed=false;
  let d=null, idbOk=false;
  try{ d=await kvGet('data'); idbOk=true; }catch(e){ console.error(e); dbp=null; try{ d=await kvGet('data'); idbOk=true; }catch(e2){ console.error(e2); } }
  const mirror=readMirror();
  if(idbOk && d && Array.isArray(d.trips) && d.trips.length){ useData(d); writeMirror(); return; }
  if(mirror && mirror.trips.length){
    useData(mirror);
    if(idbOk){ try{ await kvSet('data',JSON.parse(JSON.stringify(D))); }catch(e){ console.error(e); } }
    return;
  }
  if(idbOk && d && Array.isArray(d.trips)){ useData(d); return; }
  if(!idbOk) loadFailed=true;
}
async function save(){
  const plain=JSON.parse(JSON.stringify(D));
  writeMirror();
  try{ await kvSet('data',plain); }
  catch(e){
    console.error(e); dbp=null;
    try{ await kvSet('data',plain); }
    catch(e2){ console.error(e2); if(!readMirror()) throw e2; }
  }
}

const urlCache=new Map();
async function photoURL(id){
  if(urlCache.has(id)) return urlCache.get(id);
  try{
    const b=await photoGet(id);
    if(!b) return '';
    const u=URL.createObjectURL(b); urlCache.set(id,u); return u;
  }catch(e){ console.error(e); return ''; }
}

/* ---------- helpers ---------- */
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const WD=['周日','周一','周二','周三','周四','周五','周六'];
function parseD(s){ if(!s) return null; const [y,m,d]=s.split('-').map(Number); return new Date(y,m-1,d); }
function fmtD(s){ const d=parseD(s); if(!d) return ''; return (d.getMonth()+1)+'月'+d.getDate()+'日 '+WD[d.getDay()]; }
function fmtRange(t){
  if(t.start&&t.end) return t.start===t.end?fmtD(t.start):fmtD(t.start)+' 至 '+fmtD(t.end);
  return fmtD(t.start||t.end)||'日期未填';
}
function todayStr(){ const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function addDays(s,n){ const d=parseD(s); d.setDate(d.getDate()+n); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
let toastT=null, pendingToast=null;
/* message to show once the next page has been drawn, so changing pages does not wipe it */
function toastAfter(msg){ pendingToast=msg; try{ sessionStorage.setItem('trip-cards-toast',msg); }catch(e){} }
function takeToast(){ let m=pendingToast; pendingToast=null; try{ const s=sessionStorage.getItem('trip-cards-toast'); sessionStorage.removeItem('trip-cards-toast'); if(!m&&s) m=s; }catch(e){} return m; }
function clearToast(){ clearTimeout(toastT); $('#toastBox').innerHTML=''; document.querySelectorAll('.sheet-note').forEach(n=>n.remove()); document.querySelectorAll('.acts.has-note').forEach(a=>a.classList.remove('has-note')); }
/* A message shown while a form or dialog is open goes inside that panel, just above its buttons,
   so it never floats over the panel or hides 取消 / 保存. */
function toast(msg){
  const b=$('#toastBox');
  const sh=document.querySelector('#overlay .sheet');
  if(sh){
    b.innerHTML='';
    let n=sh.querySelector('.sheet-note');
    if(!n){
      n=document.createElement('div'); n.className='sheet-note'; n.setAttribute('role','status');
      const acts=sh.querySelector(':scope > .acts');
      // inside the sticky button bar, so the note stays visible above the buttons even when the form is scrolled
      if(acts){ acts.classList.add('has-note'); acts.insertBefore(n,acts.firstChild); } else sh.appendChild(n);
    }
    n.textContent=msg;
    clearTimeout(toastT); toastT=setTimeout(()=>{ const a=n.parentElement; if(n.isConnected) n.remove(); if(a&&a.classList.contains('has-note')&&!a.querySelector('.sheet-note')) a.classList.remove('has-note'); },2600);
    return;
  }
  b.innerHTML='<div class="toast">'+esc(msg)+'</div>';
  clearTimeout(toastT); toastT=setTimeout(()=>b.innerHTML='',2400);
}
function syncTop(){
  const t=$('#top'); if(t) document.documentElement.style.setProperty('--topH', Math.round(t.getBoundingClientRect().height)+'px');
}
function keyboardOpen(){
  const vv=window.visualViewport;
  if(!vv) return false;
  const layout=document.documentElement.clientHeight||window.innerHeight;
  return layout-vv.height>120;
}
function syncVV(){
  const vv=window.visualViewport;
  const h=vv?vv.height:window.innerHeight, top=vv?vv.offsetTop:0;
  document.documentElement.style.setProperty('--vvh', Math.round(h)+'px');
  document.documentElement.style.setProperty('--vvtop', Math.round(top)+'px');
  const typing=document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && document.activeElement.closest('.sheet');
  document.documentElement.classList.toggle('kb', keyboardOpen() || !!typing);
  revealFocusedField();
}
function revealFocusedField(){
  const el=document.activeElement;
  if(!el || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return;
  const sh=el.closest('.sheet');
  if(!sh) return;
  const acts=sh.querySelector(':scope > .acts');
  const box=sh.getBoundingClientRect();
  const field=el.getBoundingClientRect();
  const label=el.previousElementSibling && el.previousElementSibling.tagName==='LABEL' ? el.previousElementSibling.getBoundingClientRect() : null;
  const actsH=acts ? acts.getBoundingClientRect().height : 0;
  const topLimit=box.top+8;
  const bottomLimit=box.bottom-actsH-10;
  const fieldTop=label ? Math.min(label.top, field.top) : field.top;
  if(field.bottom>bottomLimit) sh.scrollTop += field.bottom-bottomLimit;
  else if(fieldTop<topLimit) sh.scrollTop -= topLimit-fieldTop;
}
document.addEventListener('focusin', e=>{
  if(!e.target || !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  [60,200,400,700,1000,1400].forEach(ms=>setTimeout(()=>{ syncVV(); revealFocusedField(); }, ms));
});
document.addEventListener('focusout', ()=>setTimeout(syncVV, 250));
if(window.visualViewport){ visualViewport.addEventListener('resize',syncVV); visualViewport.addEventListener('scroll',syncVV); }
window.addEventListener('resize',()=>{syncVV();syncTop();});
window.addEventListener('orientationchange',()=>setTimeout(()=>{syncVV();syncTop();},200));
syncVV();
const coarse=()=>window.matchMedia && matchMedia('(pointer:coarse)').matches;
const tripOf=id=>D.trips.find(t=>t.id===id);
const dayOf=id=>D.days.find(d=>d.id===id);
const spotOf=id=>D.spots.find(s=>s.id===id);
function daysOf(tripId){ return D.days.filter(d=>d.tripId===tripId).sort((a,b)=>(a.date||'9').localeCompare(b.date||'9')); }
function spotsOf(dayId){ return D.spots.filter(s=>s.dayId===dayId); }
function dayNo(day){ return daysOf(day.tripId).findIndex(d=>d.id===day.id)+1; }
function dayLabel(day){ return day.title?day.title:'第 '+dayNo(day)+' 天'; }

/* ---------- modals ---------- */
function closeModal(){ $('#overlay').innerHTML=''; }
function confirmBox(title,msg,okText){
  return new Promise(res=>{
    clearToast();
    $('#overlay').innerHTML='<div class="modal center" id="mbg"><div class="sheet"><h2>'+esc(title)+'</h2><p>'+esc(msg)+'</p><div class="acts"><button class="btn ghost" id="mno">取消</button><button class="btn danger" id="myes">'+esc(okText||'删除')+'</button></div></div></div>';
    $('#mno').onclick=()=>{closeModal();res(false);};
    $('#myes').onclick=()=>{closeModal();res(true);};
    $('#mbg').onclick=e=>{ if(e.target.id==='mbg'){closeModal();res(false);} };
  });
}
function sheet(html,center,lock){
  clearToast();
  $('#overlay').innerHTML='<div class="modal'+(center?' center':'')+'" id="mbg"><div class="sheet">'+html+'</div></div>';
  $('#mbg').onclick=e=>{ if(e.target.id==='mbg' && !lock) closeModal(); };
  return $('#overlay .sheet');
}

/* ---------- pages & navigation ----------
 Four bottom tabs, each its own HTML page: 今天 index.html, 行程 trip.html, 履迹 footprints.html, 备份 backup.html.
 day.html?id= and card.html?id= are sub-pages opened from a tab.
 Tab switches use location.replace, so they never add history entries.
 Forward moves into sub-pages use location.href and add exactly one entry.
 The top-left back button never adds an entry: it pops with history.back() when we came from a page
 that leads here, otherwise it replaces the current entry with the parent page. */
const PAGE=(document.body.dataset.page==='home'?'today':document.body.dataset.page)||'today';
const PID=new URLSearchParams(location.search).get('id');
const HOME='index.html';
const tripURL=id=>'trip.html?id='+encodeURIComponent(id);
const dayURL=id=>'day.html?id='+encodeURIComponent(id);
const cardURL=id=>'card.html?id='+encodeURIComponent(id);
function goTo(url){ location.href=url; }
function fileOf(pathname){ const f=pathname.split('/').pop(); return f||'index.html'; }

/* ---------- active trip (shared by 今天 / 行程 / 履迹) ---------- */
const ACTIVE_KEY='trip-cards-active-trip';
function sortedTrips(){ return [...D.trips].sort((a,b)=>(b.start||'').localeCompare(a.start||'')||(b.created||0)-(a.created||0)); }
function tripsByDate(){
  return [...D.trips].sort((a,b)=>{
    const as=a.start||a.end||'', bs=b.start||b.end||'';
    if(as&&bs) return as.localeCompare(bs)||(a.created||0)-(b.created||0);
    if(as) return -1; if(bs) return 1;
    return (a.created||0)-(b.created||0);
  });
}
function dotD(s){ return s?s.replace(/-/g,'.'):''; }
/* compact range with year and no weekday: 2026.12.20 - 2027.01.06, 2026.05.01 - 05.05, 2026.12.24 */
function shortRange(t){
  let a=t.start||'', b=t.end||'';
  if(!a&&!b) return '未填日期';
  if(!a) a=b; if(!b) b=a;
  if(a===b) return dotD(a);
  if(a.slice(0,4)===b.slice(0,4)) return dotD(a)+' - '+dotD(b).slice(5);
  return dotD(a)+' - '+dotD(b);
}
function defaultTrip(){
  const today=todayStr();
  const covering=D.trips.filter(t=>t.start && t.start<=today && today<=(t.end||t.start)).sort((a,b)=>(b.created||0)-(a.created||0));
  if(covering[0]) return covering[0];
  // no trip contains today: pick the trip whose dates are nearest to today, so the current/most relevant trip shows by default
  const dated=D.trips.filter(t=>t.start||t.end);
  if(dated.length){
    const t0=parseD(today).getTime(), DAY=86400000;
    const dist=t=>{ const a=parseD(t.start||t.end).getTime(), b=parseD(t.end||t.start).getTime(); return t0<a?a-t0:(t0>b?t0-b:0); };
    return dated.sort((x,y)=>dist(x)-dist(y)||(y.created||0)-(x.created||0))[0];
  }
  return sortedTrips()[0]||null;
}
/* distance in ms from today to a trip's date span; 0 when the trip contains today, Infinity when undated */
function tripDist(t,today){
  if(!(t.start||t.end)) return Infinity;
  const t0=parseD(today||todayStr()).getTime();
  const a=parseD(t.start||t.end).getTime(), b=parseD(t.end||t.start).getTime();
  return t0<a?a-t0:(t0>b?t0-b:0);
}
/* trips shown as rows on 行程: all when there are at most 3; otherwise the 3 nearest to today, kept in date order */
let tripMoreOpen=false;
function tripListSplit(){
  const all=tripsByDate();
  if(all.length<=3) return {shown:all, rest:[]};
  const today=todayStr();
  const near=new Set([...all].sort((x,y)=>tripDist(x,today)-tripDist(y,today)||(y.created||0)-(x.created||0)).slice(0,3).map(x=>x.id));
  return {shown:all.filter(x=>near.has(x.id)), rest:all.filter(x=>!near.has(x.id))};
}
function setActiveTrip(id){ try{ if(id) localStorage.setItem(ACTIVE_KEY,id); else localStorage.removeItem(ACTIVE_KEY); }catch(e){} }
function activeTrip(){
  let id=null; try{ id=localStorage.getItem(ACTIVE_KEY); }catch(e){}
  const t=id?tripOf(id):null;
  if(t) return t;
  const d=defaultTrip();
  if(d) setActiveTrip(d.id);
  return d;
}

/* pages the back button may return to with history.back() */
function backParents(){
  if(PAGE==='day') return ['trip.html','index.html','footprints.html'];
  if(PAGE==='card') return ['day.html','index.html','trip.html','footprints.html'];
  return [];
}
function backFallback(){
  if(PAGE==='card' && dayOf(PID)) return dayURL(PID);
  if(PAGE==='day'){ const d=dayOf(PID); return d?'trip.html':'index.html'; }
  return HOME;
}
function goBack(){
  if(document.referrer && history.length>1){
    try{
      const r=new URL(document.referrer);
      if(r.origin===location.origin && backParents().includes(fileOf(r.pathname))){
        if(PAGE!=='card' || fileOf(r.pathname)!=='day.html' || new URLSearchParams(r.search).get('id')===PID){ history.back(); return; }
      }
    }catch(e){}
  }
  location.replace(backFallback());
}

/* ---------- bottom tab bar ---------- */
const TABS=[
  ['today','index.html','今天','<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'],
  ['trip','trip.html','行程','<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h3M8 18h6"/>'],
  ['footprints','footprints.html','履迹','<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 13h18M10 13v2h4v-2"/>'],
  ['backup','backup.html','备份','<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>']
];
function currentTab(){
  if(PAGE==='today') return 'today';
  if(PAGE==='trip'||PAGE==='day') return 'trip';
  if(PAGE==='footprints') return 'footprints';
  if(PAGE==='backup') return 'backup';
  if(PAGE==='card'){ try{ const f=fileOf(new URL(document.referrer).pathname); if(f==='index.html') return 'today'; if(f==='footprints.html') return 'footprints'; }catch(e){} return 'trip'; }
  return '';
}
function renderTabbar(){
  let nav=document.getElementById('tabbar');
  if(!nav){ nav=document.createElement('nav'); nav.id='tabbar'; nav.className='tabbar'; nav.setAttribute('aria-label','底部导航'); document.body.appendChild(nav); }
  const cur=currentTab();
  nav.innerHTML='<div class="in">'+TABS.map(t=>'<a href="'+t[1]+'" data-tab="'+t[0]+'"'+(t[0]===cur?' class="on" aria-current="page"':'')+'><svg viewBox="0 0 24 24">'+t[3]+'</svg><span>'+t[2]+'</span></a>').join('')+'</div>';
  nav.querySelectorAll('a').forEach(a=>a.onclick=e=>{
    e.preventDefault();
    const f=a.getAttribute('href');
    if(fileOf(location.pathname)===f && a.dataset.tab===currentTab() && (PAGE!=='day'&&PAGE!=='card')){ window.scrollTo(0,0); return; }
    location.replace(f);
  });
}

function setTop(o){
  $('#top').innerHTML=(o.back?'<button class="back" id="btnBack" aria-label="返回">‹</button>':'')+
    '<div class="tt"><h1>'+esc(o.title)+'</h1>'+(o.sub?'<div class="sub">'+esc(o.sub)+'</div>':'')+'</div>'+
    (o.search?searchBtnHTML(o.searchOn):'')+
    (o.act?'<button class="act" id="btnTopAct">'+esc(o.act)+'</button>':'');
  if(o.back) $('#btnBack').onclick=goBack;
  if(o.act&&o.onAct) $('#btnTopAct').onclick=o.onAct;
  if(o.search&&o.onSearch) $('#btnSearch').onclick=o.onSearch;
  syncTop();
}

function missing(url){ location.replace(url); }

async function render(){
  renderTabbar();
  try{
    if(PAGE==='trip'){
      if(PID && tripOf(PID)){
        setActiveTrip(PID);
        // drop ?id= from the address so switching trips later is not overridden by it
        try{ history.replaceState(history.state,'','trip.html'); }catch(e){}
      }
      return renderTrip();
    }
    if(PAGE==='day'){ if(!dayOf(PID)) return missing('trip.html'); setActiveTrip(dayOf(PID).tripId); return renderDay(PID); }
    if(PAGE==='card'){ if(!dayOf(PID)) return missing(HOME); return renderCard(PID); }
    if(PAGE==='backup') return renderBackup();
    if(PAGE==='footprints') return renderFootprints();
    return renderToday();
  }catch(e){ console.error(e); toast('页面出错了：'+e.message); }
  finally{ const m=takeToast(); if(m) toast(m); }
}


/* ---------- 行程计划与打卡 ----------
 计划内容放在 plans.js（window.TRIP_CARDS_PLANS）。每次打开时把计划补进已有记录：
 只新增缺少的旅行、日期和计划项目；已有的景点、照片、记录、打卡一律不动。
 计划项目就是当天的一个景点，所以打卡后仍可加照片、记录和小贴士。
 打卡时间存在景点的 doneAt 上，随记录一起存进 IndexedDB 和 localStorage 镜像，也会进备份。
 用户删掉的计划旅行、日期或项目记在 planSkip 里，之后不会被重新加回来。 */
function plans(){ return Array.isArray(window.TRIP_CARDS_PLANS)?window.TRIP_CARDS_PLANS:[]; }
function planKeyOfDay(d){ return d && d.planKey || ''; }
function findPlanTrip(pl){
  let t=D.trips.find(x=>x.planId===pl.id);
  if(t) return t;
  const pd=(pl.days||[]).map(x=>x.date).filter(Boolean);
  const covers=x=>x.start && pd.some(dt=>x.start<=dt && dt<=(x.end||x.start));
  t=D.trips.find(x=>x.start===pl.start && (x.end||x.start)===(pl.end||pl.start));
  if(t) return t;
  const inRange=D.trips.filter(covers);
  return inRange.find(x=>/日本/.test(x.name||'')) || inRange[0] || null;
}
function normName(s){ return String(s||'').replace(/[\s（）()·、，,]/g,'').toLowerCase(); }
function matchPlanItem(spots,it,used){
  const keys=[it.name,it.jp].concat(it.alias||[]).map(normName).filter(k=>k.length>=2);
  return spots.find(s=>!used.has(s.id) && !s.planItem && keys.some(k=>{ const n=normName(s.name); return n===k || n.includes(k); }));
}
function applyPlans(){
  if(loadFailed) return false;
  let changed=false;
  const skip=D.planSkip||(D.planSkip=normSkip(null));
  for(const pl of plans()){
    if(skip.trips.includes(pl.id)) continue;
    let t=findPlanTrip(pl);
    if(!t){
      t={id:uid(),name:pl.name,start:pl.start||'',end:pl.end||'',created:Date.now(),planId:pl.id};
      D.trips.push(t); changed=true;
    }else if(t.planId!==pl.id){ t.planId=pl.id; changed=true; }
    for(const pd of (pl.days||[])){
      const dk=pl.id+'/'+pd.date;
      if(skip.days.includes(dk)) continue;
      let d=D.days.find(x=>x.tripId===t.id && x.date===pd.date);
      if(!d){ d={id:uid(),tripId:t.id,date:pd.date,title:pd.title||'',planKey:dk}; D.days.push(d); changed=true; }
      else if(d.planKey!==dk){ if(dk==='japan-2026-winter/2027-01-01' && !d.title && pd.title) d.title=pd.title; d.planKey=dk; changed=true; }
      const mine=spotsOf(d.id);
      const used=new Set();
      const planSpots=[];
      for(const it of (pd.items||[])){
        const ik=dk+'/'+it.id;
        let s=mine.find(x=>x.planItem===it.id);
        if(!s && skip.items.includes(ik)) continue;
        if(!s){
          s=matchPlanItem(mine,it,used);
          if(s){ s.planItem=it.id; changed=true; }
        }
        if(!s){
          s={id:uid(),dayId:d.id,name:it.name,note:'',tip:'',photos:[],planItem:it.id};
          D.spots.push(s); mine.push(s); changed=true;
        }
        used.add(s.id);
        // 计划文字每次从 plans.js 同步，用户自己写的名称、记录、小贴士、照片和打卡不动
        const info={time:it.time||'',jp:it.jp||'',go:it.go||'',fee:it.fee||'',ptip:it.tip||'',planName:it.name};
        for(const k in info){ if(s[k]!==info[k]){ s[k]=info[k]; changed=true; } }
        planSpots.push(s);
      }
      // 顺序：计划项目按计划顺序在前，用户另外加的景点保持原顺序排在后面
      const others=D.spots.filter(x=>x.dayId===d.id && !planSpots.includes(x));
      const ordered=planSpots.concat(others);
      const before=D.spots.filter(x=>x.dayId===d.id);
      if(ordered.some((x,i)=>x!==before[i])){
        let j=0; D.spots=D.spots.map(x=>x.dayId===d.id?ordered[j++]:x); changed=true;
      }
    }
  }
  return changed;
}
function planItemsOfDay(dayId){ return spotsOf(dayId).filter(s=>s.planItem); }
function fmtTime(ts){ const d=new Date(ts); return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }
function planDetailHTML(s){
  return '<div class="pinfo">'+
    (s.go?'<div class="pl go"><b>怎么去</b>'+esc(s.go)+'</div>':'')+
    (s.fee?'<div class="pl fee"><b>门票和费用</b>'+esc(s.fee)+'</div>':'')+
    (s.ptip?'<div class="pl pt"><b>要点</b>'+esc(s.ptip)+'</div>':'')+
    '</div>';
}
function nextStopHTML(dayId){
  const items=planItemsOfDay(dayId);
  if(!items.length) return '';
  const done=items.filter(s=>s.doneAt).length;
  const n=items.find(s=>!s.doneAt);
  const prog='<div class="pprog"><span>已打卡 '+done+' / '+items.length+'</span><div class="bar"><i style="width:'+Math.round(done*100/items.length)+'%"></i></div></div>';
  if(!n) return '<section class="next done" id="nextStop"><div class="ntag">今天完成</div><div class="ndone">今天计划的 '+items.length+' 项都已打卡。</div>'+prog+'</section>';
  const idx=items.indexOf(n)+1;
  return '<section class="next" id="nextStop"><div class="ntag">下一站 · 第 '+idx+' 项</div>'+
    '<div class="ntime">建议时间 '+esc(n.time||'')+'</div>'+
    '<h2>'+esc(n.name)+(n.jp && n.jp!==n.name?'<small>'+esc(n.jp)+'</small>':'')+'</h2>'+
    planDetailHTML(n)+
    '<button class="btn check big" data-check="'+n.id+'">到了，打卡</button>'+prog+'</section>';
}
function bindPlanButtons(root){
  root.querySelectorAll('[data-check]').forEach(b=>b.onclick=async()=>{
    const s=spotOf(b.dataset.check); if(!s) return;
    s.doneAt=Date.now();
    try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; }
    render();
  });
  root.querySelectorAll('[data-undo]').forEach(b=>b.onclick=async()=>{
    const s=spotOf(b.dataset.undo); if(!s) return;
    delete s.doneAt;
    try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; }
    render();
  });
}

/* ---------- shared: spot list of one day (used by 今天 and day.html) ---------- */
async function spotListHTML(id){
  const ss=spotsOf(id);
  const hasPlan=ss.some(s=>s.planItem);
  const nextId=hasPlan ? (ss.find(s=>s.planItem && !s.doneAt)||{}).id : null;
  let html='';
  if(!ss.length){
    html+='<div class="card empty"><div class="ico">📍</div><p>这一天还没有记录景点。<br>把去过的地方加进来，配上几张照片（最多 6 张），再写一句小贴士。</p></div>';
  }
  if(hasPlan) html+='<h3 class="psec">当天计划</h3>';
  let extraHead=false, extraNo=0;
  for(let i=0;i<ss.length;i++){
    const s=ss[i];
    let ph='';
    for(const p of (s.photos||[])){ const u=await photoURL(p); if(u) ph+='<img src="'+u+'" data-view="'+p+'" alt="">'; }
    if(s.planItem){
      const no=ss.slice(0,i+1).filter(x=>x.planItem).length;
      html+='<div class="card spot plan'+(s.doneAt?' pd':'')+(s.id===nextId?' pnext':'')+'" data-plan="'+esc(s.planItem)+'">'+
        '<div class="hd"><span class="idx">'+(s.doneAt?'✓':no)+'</span><div class="ptitle"><div class="ptime">建议时间 '+esc(s.time||'')+'</div><h3>'+esc(s.name)+(s.jp && s.jp!==s.name?'<small>'+esc(s.jp)+'</small>':'')+'</h3>'+
        (s.doneAt?'<div class="pdone">已完成 '+fmtTime(s.doneAt)+'</div>':'')+'</div>'+
        (s.doneAt?'<button class="btn ghost sm pbtn" data-undo="'+s.id+'">撤销</button>':'<button class="btn check sm pbtn" data-check="'+s.id+'">打卡</button>')+
        '</div>'+
        planDetailHTML(s)+
        (s.note?'<div class="note">'+esc(s.note)+'</div>':'')+
        (ph?'<div class="photos">'+ph+'</div>':'')+
        (s.tip?'<div class="tip"><b>旅行小贴士</b>'+esc(s.tip)+'</div>':'')+
        '<div class="ops"><button class="btn ghost sm" data-editspot="'+s.id+'">照片和记录</button><button class="btn danger sm" data-delspot="'+s.id+'">删除</button></div></div>';
      continue;
    }
    if(hasPlan && !extraHead){ html+='<h3 class="psec">另外记录的景点</h3>'; extraHead=true; }
    extraNo++;
    html+='<div class="card spot"><div class="hd"><span class="idx">'+(hasPlan?extraNo:i+1)+'</span><h3>'+esc(s.name)+'</h3></div>'+
      (s.note?'<div class="note">'+esc(s.note)+'</div>':'')+
      (ph?'<div class="photos">'+ph+'</div>':'')+
      (s.tip?'<div class="tip"><b>旅行小贴士</b>'+esc(s.tip)+'</div>':'')+
      '<div class="ops"><button class="btn ghost sm" data-editspot="'+s.id+'">编辑</button><button class="btn danger sm" data-delspot="'+s.id+'">删除</button></div></div>';
  }
  html+='<button class="btn primary block" id="btnAddSpot">＋ 添加景点</button>';
  if(ss.length) html+='<button class="btn warm block" id="btnCard" style="margin-top:10px">查看当天行程卡</button>';
  return html;
}
function bindSpotList(id){
  const m=$('#main');
  bindPlanButtons(m);
  $('#btnAddSpot').onclick=()=>spotForm(id,null);
  const bc=$('#btnCard'); if(bc) bc.onclick=()=>goTo(cardURL(id));
  m.querySelectorAll('[data-editspot]').forEach(b=>b.onclick=()=>spotForm(id,spotOf(b.dataset.editspot)));
  m.querySelectorAll('[data-delspot]').forEach(b=>b.onclick=async()=>{
    const s=spotOf(b.dataset.delspot);
    const ok=await confirmBox('删除「'+s.name+'」？','这个景点的照片和小贴士也会一起删除，删了不能恢复。');
    if(!ok) return;
    await deleteSpot(s.id); await save(); toastAfter('已删除'); render();
  });
  m.querySelectorAll('[data-view]').forEach(img=>img.onclick=()=>viewPhoto(img.dataset.view));
}
function emptyTripsHTML(){
  if(loadFailed) return '<div class="card empty"><div class="ico">🧳</div><p>这次没能读出已保存的记录。<br>记录多半还在，请关掉页面再打开一次。</p><button class="btn primary" id="btnRetry">重新读取</button></div>';
  return '<div class="card empty"><div class="ico">🧳</div><p>还没有旅行记录。<br>新建一趟旅行，把每天去过的景点、照片和小贴士记下来，以后翻看就不会忘了。</p><button class="btn primary" id="btnNew">＋ 新建旅行</button></div>';
}
function bindEmptyTrips(){
  const nb=$('#btnNew'); if(nb) nb.onclick=()=>tripForm(null);
  const rb=$('#btnRetry'); if(rb) rb.onclick=()=>location.reload();
}

/* ---------- 今天 ---------- */
let todayViewId=null, todayViewTrip=null;
function nearestDay(tripId){
  const ds=daysOf(tripId);
  if(!ds.length) return null;
  const today=todayStr();
  const exact=ds.find(d=>d.date===today);
  if(exact) return exact;
  const t0=parseD(today).getTime();
  let best=null, bd=Infinity;
  for(const d of ds){ if(!d.date) continue; const diff=Math.abs(parseD(d.date).getTime()-t0); if(diff<bd){ bd=diff; best=d; } }
  return best||ds[0];
}
/* 今天页优先显示包含今天的那趟旅行。过去的旅行（如中亚）在行程页点开后会成为当前旅行，
   但不应该让今天页的下一站变成过去行程的项目。当前旅行包含今天时照旧显示它。 */
function todayTrip(){
  const t=activeTrip();
  const today=todayStr();
  const covers=x=>x.start && x.start<=today && today<=(x.end||x.start);
  if(t && covers(t)) return t;
  const covering=D.trips.filter(covers).sort((a,b)=>(b.created||0)-(a.created||0));
  return covering[0]||t;
}
async function renderToday(){
  const t=todayTrip();
  const m=$('#main');
  if(!t){
    setTop({title:'今天',sub:fmtD(todayStr())});
    m.innerHTML=emptyTripsHTML(); bindEmptyTrips(); return;
  }
  const ds=daysOf(t.id);
  let d=todayViewId && todayViewTrip===t.id ? dayOf(todayViewId) : null;
  if(!d || d.tripId!==t.id){ d=nearestDay(t.id); todayViewId=d?d.id:null; todayViewTrip=t.id; }
  if(!d){
    setTop({title:'今天',sub:t.name});
    m.innerHTML='<div class="card empty"><div class="ico">📅</div><p>这趟旅行还没有哪一天。<br>先加上一天，就能记录景点了。</p><button class="btn primary" id="btnAddDay">＋ 加一天</button></div>';
    $('#btnAddDay').onclick=()=>dayForm(t.id,null); return;
  }
  const idx=ds.findIndex(x=>x.id===d.id);
  const isToday=d.date===todayStr();
  setTop({title:isToday?'今天':dayLabel(d),sub:t.name,act:'行程卡',onAct:()=>goTo(cardURL(d.id))});
  const bar='<div class="daybar">'+
    '<button class="db-btn" id="dbPrev" aria-label="前一天"'+(idx<=0?' disabled':'')+'>‹</button>'+
    '<div class="db-mid"><div class="db-day">'+esc(dayLabel(d))+(isToday?'<span class="db-today">今天</span>':'')+'</div><div class="db-date">'+(d.date?esc(fmtD(d.date)):'日期未填')+' · '+spotsOf(d.id).length+' 个景点</div></div>'+
    '<button class="db-btn" id="dbNext" aria-label="后一天"'+(idx>=ds.length-1?' disabled':'')+'>›</button>'+
    '</div>'+
    (!isToday && ds.some(x=>x.date===todayStr())?'<div class="db-jump"><button id="dbToday">回到今天</button></div>':'');
  m.innerHTML=bar+nextStopHTML(d.id)+await spotListHTML(d.id);
  bindSpotList(d.id);
  bindPlanButtons(m);
  const go=k=>{ const nd=ds[idx+k]; if(nd){ todayViewId=nd.id; todayViewTrip=t.id; render(); window.scrollTo(0,0); } };
  $('#dbPrev').onclick=()=>go(-1);
  $('#dbNext').onclick=()=>go(1);
  const jt=$('#dbToday'); if(jt) jt.onclick=()=>{ todayViewId=null; render(); };
}

function tripForm(t){
  const edit=!!t;
  const sh=sheet('<h2>'+(edit?'编辑旅行':'新建旅行')+'</h2>'+
    '<label class="f">旅行名称</label><input class="t" id="fName" maxlength="40" placeholder="例如：日本家庭游" value="'+esc(edit?t.name:'')+'">'+
    '<div class="two"><div><label class="f">开始日期</label><input class="t" type="date" id="fStart" value="'+esc(edit?(t.start||''):todayStr())+'"></div>'+
    '<div><label class="f">结束日期</label><input class="t" type="date" id="fEnd" value="'+esc(edit?(t.end||''):todayStr())+'"></div></div>'+
    (edit?'':'<div class="phint">保存后会按日期自动生成每一天，之后也可以再加或删。</div>')+
    '<div class="acts"><button class="btn ghost" id="fCancel">取消</button><button class="btn primary" id="fOk">保存</button></div>',false,true);
  $('#fCancel').onclick=closeModal;
  if(!coarse()) $('#fName').focus();
  $('#fOk').onclick=async()=>{
    const name=$('#fName').value.trim();
    let start=$('#fStart').value, end=$('#fEnd').value;
    if(!name){ toast('请填写旅行名称'); return; }
    if(start&&end&&end<start){ const x=start; start=end; end=x; }
    if(!edit){
      const trip={id:uid(),name,start,end,created:Date.now()};
      D.trips.push(trip);
      if(start){
        const last=end||start; let d=start, n=0;
        while(d<=last && n<60){ D.days.push({id:uid(),tripId:trip.id,date:d,title:''}); d=addDays(d,1); n++; }
      }else{
        D.days.push({id:uid(),tripId:trip.id,date:'',title:''});
      }
      try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; } setActiveTrip(trip.id); todayViewId=null; closeModal(); toastAfter('旅行已创建'); if(PAGE==='today'||PAGE==='trip'||PAGE==='footprints') render(); else location.replace('trip.html');
    }else{
      t.name=name; t.start=start; t.end=end; try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; } closeModal(); toastAfter('已保存'); render();
    }
  };
}

/* ---------- 行程 ---------- */
async function renderTrip(){
  const t=activeTrip();
  if(!t){
    setTop({title:'行程',sub:'每天去过的地方'});
    $('#main').innerHTML=emptyTripsHTML(); bindEmptyTrips(); return;
  }
  const id=t.id;
  setTop({title:'行程',sub:'我的旅行 · 共 '+D.trips.length+' 趟',search:true,onSearch:tripSearchSheet});
  const ds=daysOf(id);
  const today=todayStr();
  const {shown,rest}=tripListSplit();
  const restSel=rest.find(x=>x.id===id)||null;
  const rowHTML=(x,extra)=>{
    const on=x.id===id;
    const cur=x.start && x.start<=today && today<=(x.end||x.start);
    return '<button class="tl-row'+(on?' on':'')+'" data-trip="'+x.id+'"'+(extra?' data-extra="1"':'')+(on?' aria-current="true"':'')+'><span class="tl-dot"></span><span class="tl-name">'+esc(x.name)+'</span>'+(cur?'<span class="tl-now">进行中</span>':'')+'<span class="tl-range">'+esc(shortRange(x))+'</span></button>';
  };
  let html='<div class="triplist" id="tripList"><div class="tl-hd"><b>旅行列表</b><button class="btn warm sm" id="btnNewTrip">＋ 新建旅行</button></div><div class="tl-rows">';
  for(const x of shown) html+=rowHTML(x,false);
  html+='</div>';
  if(rest.length){
    const curSel=restSel && restSel.start && restSel.start<=today && today<=(restSel.end||restSel.start);
    html+='<div class="tl-more'+(tripMoreOpen?' open':'')+'" id="tripMore">'+
      '<button class="tl-toggle'+(restSel?' on':'')+'" id="tripMoreBtn" aria-expanded="'+(tripMoreOpen?'true':'false')+'" aria-controls="tripExtra">'+
      (restSel
        ? '<span class="tl-dot"></span><span class="tl-name">'+esc(restSel.name)+'</span>'+(curSel?'<span class="tl-now">进行中</span>':'')+'<span class="tl-range">'+esc(shortRange(restSel))+'</span><span class="tl-cue">更多</span>'
        : '<span class="tl-more-label">更多行程（还有 '+rest.length+' 趟）</span>')+
      '<span class="tl-chev" aria-hidden="true"></span></button>'+
      '<div class="tl-extra" id="tripExtra"'+(tripMoreOpen?'':' aria-hidden="true"')+'><div class="tl-extra-in"><div class="tl-rows">'+rest.map(x=>rowHTML(x,true)).join('')+'</div></div></div>'+
      '</div>';
  }
  html+='</div>';
  const nSpots=D.spots.filter(s=>ds.some(d=>d.id===s.dayId)).length;
  html+='<div class="triphead"><div class="th-name">'+esc(t.name)+'</div><div class="th-meta">'+esc(shortRange(t))+' · '+ds.length+' 天 · '+nSpots+' 个景点</div>'+
    '<div class="tripacts"><button class="btn ghost sm" id="btnEditTrip">编辑旅行</button><button class="btn ghost sm" id="btnText">一键文本</button><button class="btn warm sm" id="btnAddDay">＋ 添加一天</button><button class="btn danger sm" id="btnDelTrip">删除旅行</button></div></div>';
  html+='<div class="sec-title"><h2>每天行程</h2><span class="n">'+ds.length+' 天</span></div>';
  if(!ds.length){
    html+='<div class="card empty"><div class="ico">📅</div><p>这趟旅行还没有哪一天。<br>点上面的「添加一天」加上第一天。</p></div>';
  }
  for(let i=0;i<ds.length;i++){
    const d=ds[i], ss=spotsOf(d.id);
    const pics=[]; for(const s of ss) for(const p of (s.photos||[])) pics.push(p);
    let th='';
    for(const p of pics.slice(0,4)){ const u=await photoURL(p); if(u) th+='<img src="'+u+'" alt="">'; }
    if(pics.length>4) th+='<div class="more">+'+(pics.length-4)+'</div>';
    html+='<div class="card day" data-day="'+d.id+'"><div class="hd"><span class="num">'+esc(dayLabel(d))+'</span><span class="dt">'+(d.date?esc(fmtD(d.date))+(d.date===todayStr()?' · 今天':''):'日期未填')+'<br>'+ss.length+' 个景点</span>'+
      '<span class="ops"><button class="btn ghost sm" data-editday="'+d.id+'">编辑</button><button class="btn danger sm" data-delday="'+d.id+'">删除</button></span></div>'+
      '<div class="names">'+(ss.length?ss.map(s=>esc(s.name)).join('、'):'<span class="none">还没记录景点，点进来添加</span>')+'</div>'+
      (th?'<div class="thumbs">'+th+'</div>':'')+'</div>';
  }
  if(ds.length) html+='<button class="btn warm block" id="btnAddDay2">＋ 添加一天</button>';
  $('#main').innerHTML=html;
  const m=$('#main');
  m.querySelectorAll('[data-trip]').forEach(b=>b.onclick=()=>{
    const wasOpen=tripMoreOpen; tripMoreOpen=false;
    if(b.dataset.trip===id){ if(wasOpen) render(); return; }
    setActiveTrip(b.dataset.trip); todayViewId=null; render();
  });
  const moreBtn=$('#tripMoreBtn');
  if(moreBtn) moreBtn.onclick=()=>{
    tripMoreOpen=!tripMoreOpen;
    const box=$('#tripMore'), ex=$('#tripExtra');
    box.classList.toggle('open',tripMoreOpen);
    moreBtn.setAttribute('aria-expanded',tripMoreOpen?'true':'false');
    if(tripMoreOpen) ex.removeAttribute('aria-hidden'); else ex.setAttribute('aria-hidden','true');
  };
  $('#btnNewTrip').onclick=()=>tripForm(null);
  $('#btnEditTrip').onclick=()=>tripForm(t);
  $('#btnText').onclick=()=>textExportSheet(id);
  m.querySelectorAll('[data-day]').forEach(el=>el.onclick=e=>{ if(e.target.closest('button')) return; goTo(dayURL(el.dataset.day)); });
  m.querySelectorAll('[data-editday]').forEach(b=>b.onclick=()=>dayForm(id,dayOf(b.dataset.editday)));
  m.querySelectorAll('[data-delday]').forEach(b=>b.onclick=async()=>{
    const d=dayOf(b.dataset.delday), ss=spotsOf(d.id);
    const ok=await confirmBox('删除'+dayLabel(d)+'？','这一天的 '+ss.length+' 个景点和照片都会一起删除，删了不能恢复。');
    if(!ok) return;
    await deleteDay(d.id); await save(); toastAfter('已删除'); render();
  });
  $('#btnAddDay').onclick=()=>dayForm(id,null);
  const ad2=$('#btnAddDay2'); if(ad2) ad2.onclick=()=>dayForm(id,null);
  $('#btnDelTrip').onclick=async()=>{
    const nt=tracksOf(id).length;
    const ok=await confirmBox('删除「'+t.name+'」？','这趟旅行的所有天数、景点、照片'+(nt?'和 '+nt+' 条履迹':'')+'都会一起删除，删了不能恢复。');
    if(!ok) return;
    const tt=tripOf(id); if(tt&&tt.planId&&!D.planSkip.trips.includes(tt.planId)) D.planSkip.trips.push(tt.planId);
    for(const d of daysOf(id)) await deleteDay(d.id);
    for(const k of tracksOf(id)) await deleteTrack(k.id);
    D.trips=D.trips.filter(x=>x.id!==id);
    setActiveTrip(null); todayViewId=null;
    await save(); toastAfter('已删除');
    if(PID){ location.replace('trip.html'); return; }
    render();
  };
}
async function deleteDay(dayId){
  const dd=dayOf(dayId); if(dd&&dd.planKey&&!D.planSkip.days.includes(dd.planKey)) D.planSkip.days.push(dd.planKey);
  for(const s of spotsOf(dayId)) await deleteSpot(s.id);
  D.days=D.days.filter(d=>d.id!==dayId);
}
async function deleteSpot(spotId){
  const s=spotOf(spotId); if(!s) return;
  if(s.planItem){ const d=dayOf(s.dayId); if(d&&d.planKey){ const k=d.planKey+'/'+s.planItem; if(!D.planSkip.items.includes(k)) D.planSkip.items.push(k); } }
  for(const p of (s.photos||[])){ await photoDel(p); if(urlCache.has(p)){URL.revokeObjectURL(urlCache.get(p)); urlCache.delete(p);} }
  D.spots=D.spots.filter(x=>x.id!==spotId);
}
function dayForm(tripId,d){
  const edit=!!d, ds=daysOf(tripId);
  let defDate='';
  if(!edit){ const last=ds.filter(x=>x.date).slice(-1)[0]; const t=tripOf(tripId); defDate=last?addDays(last.date,1):(t.start||todayStr()); }
  sheet('<h2>'+(edit?'编辑这一天':'加一天')+'</h2>'+
    '<label class="f">日期</label><input class="t" type="date" id="dDate" value="'+esc(edit?(d.date||''):defDate)+'">'+
    '<label class="f">标题（可不填）</label><input class="t" id="dTitle" maxlength="30" placeholder="不填就显示“第几天”，例如：京都一日" value="'+esc(edit?(d.title||''):'')+'">'+
    '<div class="acts"><button class="btn ghost" id="dCancel">取消</button><button class="btn primary" id="dOk">保存</button></div>',false,true);
  $('#dCancel').onclick=closeModal;
  $('#dOk').onclick=async()=>{
    const date=$('#dDate').value, title=$('#dTitle').value.trim();
    if(edit){ d.date=date; d.title=title; }
    else D.days.push({id:uid(),tripId,date,title});
    try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; } closeModal(); toastAfter('已保存'); render();
  };
}

/* ---------- day ---------- */
/* ---------- day ---------- */
async function renderDay(id){
  const d=dayOf(id), t=tripOf(d.tripId);
  setTop({back:true,title:dayLabel(d),sub:t.name+(d.date?' · '+fmtD(d.date):''),act:'行程卡',onAct:()=>goTo(cardURL(id))});
  $('#main').innerHTML=await spotListHTML(id);
  bindSpotList(id);
}
async function viewPhoto(pid){
  const u=await photoURL(pid); if(!u) return;
  $('#overlay').innerHTML='<div class="viewer" id="vw"><img src="'+u+'" alt=""><button class="x" aria-label="关闭">×</button></div>';
  $('#vw').onclick=closeModal;
}

/* photo picking */
let pickResolve=null, photoBusy=false;
$('#filePhoto').onchange=async e=>{
  const f=e.target.files&&e.target.files[0]; e.target.value='';
  const r=pickResolve; pickResolve=null;
  if(!f||!r) return;
  photoBusy=true; const t0=Date.now();
  try{ toast('正在处理照片…'); const out=await compress(f); photoBusy=false;
    // keep the note on screen briefly even when the photo is small and finishes instantly
    setTimeout(()=>{ if(!photoBusy) document.querySelectorAll('.sheet-note').forEach(n=>{ if(n.textContent==='正在处理照片…'){ const a=n.parentElement; n.remove(); if(a&&a.classList.contains('has-note')&&!a.querySelector('.sheet-note')) a.classList.remove('has-note'); } }); }, Math.max(0,900-(Date.now()-t0)));
    r(out); }
  catch(err){ photoBusy=false; console.error(err); toast('这张照片读不出来，请换一张 JPEG 或 PNG'); r(null); }
};
function pickPhoto(){ return new Promise(res=>{ pickResolve=res; $('#filePhoto').click(); }); }

async function compress(file){
  let src=null, w=0, h=0;
  try{
    src=await createImageBitmap(file,{imageOrientation:'from-image'}); w=src.width; h=src.height;
  }catch(e){
    src=await new Promise((res,rej)=>{ const im=new Image(); const u=URL.createObjectURL(file); im.onload=()=>{URL.revokeObjectURL(u);res(im);}; im.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('decode'));}; im.src=u; });
    w=src.naturalWidth; h=src.naturalHeight;
  }
  const MAX=1280, k=Math.min(1,MAX/Math.max(w,h));
  const cw=Math.max(1,Math.round(w*k)), ch=Math.max(1,Math.round(h*k));
  const c=document.createElement('canvas'); c.width=cw; c.height=ch;
  const ctx=c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,cw,ch); ctx.drawImage(src,0,0,cw,ch);
  if(src.close) src.close();
  const blob=await new Promise(res=>c.toBlob(res,'image/jpeg',0.82));
  if(!blob) throw new Error('encode');
  return {blob,w:cw,h:ch};
}

function spotForm(dayId,s){
  const edit=!!s;
  // working copy of photos: {pid?, blob?, url, isNew}
  const work=(edit?(s.photos||[]):[]).map(pid=>({pid,isNew:false}));
  const newBlobs=new Map();
  const sh=sheet('<h2>'+(edit?'编辑景点':'添加景点')+'</h2>'+
    '<label class="f">景点名称</label><input class="t" id="sName" maxlength="40" placeholder="例如：清水寺" value="'+esc(edit?s.name:'')+'">'+
    '<label class="f kb-hide">照片（最多 6 张）</label><div class="pgrid" id="sPhotos"></div><div class="phint">手机照片会自动缩小保存，不用担心占空间。</div>'+
    '<label class="f">简单记录（可不填）</label><textarea class="t" id="sNote" maxlength="300" placeholder="看到了什么、和谁一起、有什么感受">'+esc(edit?(s.note||''):'')+'</textarea>'+
    '<label class="f">旅行小贴士（可不填）</label><textarea class="t" id="sTip" maxlength="300" placeholder="例如：早上开门前去人少；门票要提前买">'+esc(edit?(s.tip||''):'')+'</textarea>'+
    '<div class="acts"><button class="btn ghost" id="sCancel">取消</button><button class="btn primary" id="sOk">保存</button></div>',false,true);
  async function drawPhotos(){
    const g=$('#sPhotos'); if(!g) return;
    let h='';
    for(let i=0;i<work.length;i++){
      const w=work[i];
      const u=w.isNew?w.url:await photoURL(w.pid);
      h+='<div class="pslot"><img src="'+u+'" alt=""><div class="pb"><button data-rep="'+i+'">更换</button><button data-rm="'+i+'">移除</button></div></div>';
    }
    if(work.length<6) h+='<button class="padd" id="sAdd"><span>＋</span>添加照片</button>';
    g.innerHTML=h;
    const add=$('#sAdd'); if(add) add.onclick=async()=>{ const o=await pickPhoto(); if(!o) return; if(work.length>=6) return; work.push({isNew:true,blob:o.blob,url:URL.createObjectURL(o.blob)}); drawPhotos(); };
    g.querySelectorAll('[data-rep]').forEach(b=>b.onclick=async()=>{ const i=+b.dataset.rep; const o=await pickPhoto(); if(!o) return; const old=work[i]; if(old.isNew) URL.revokeObjectURL(old.url); work[i]={isNew:true,blob:o.blob,url:URL.createObjectURL(o.blob)}; drawPhotos(); });
    g.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{ const i=+b.dataset.rm; const old=work[i]; if(old.isNew) URL.revokeObjectURL(old.url); work.splice(i,1); drawPhotos(); });
  }
  drawPhotos();
  if(!edit && !coarse()) $('#sName').focus();
  $('#sCancel').onclick=closeModal;
  $('#sOk').onclick=async()=>{
    if(photoBusy){ toast('照片还在处理，请稍等一下再保存'); return; }
    const name=$('#sName').value.trim();
    if(!name){ toast('请填写景点名称'); return; }
    const note=$('#sNote').value.trim(), tip=$('#sTip').value.trim();
    const ids=[];
    for(const w of work.slice(0,6)){
      if(w.isNew){ const pid=uid(); await photoPut(pid,w.blob); ids.push(pid); }
      else ids.push(w.pid);
    }
    if(edit){
      for(const p of (s.photos||[])) if(!ids.includes(p)){ await photoDel(p); if(urlCache.has(p)){URL.revokeObjectURL(urlCache.get(p)); urlCache.delete(p);} }
      s.name=name; s.note=note; s.tip=tip; s.photos=ids;
    }else{
      D.spots.push({id:uid(),dayId,name,note,tip,photos:ids});
    }
    try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; } closeModal(); toastAfter('已保存'); render();
  };
}

/* ---------- day card ---------- */
async function renderCard(id){
  const d=dayOf(id), t=tripOf(d.tripId), ss=spotsOf(id);
  setTop({back:true,title:'当天行程卡',sub:t.name});
  let html='<div class="dcard" id="dcard"><div class="ch"><div class="sun"></div><div class="tripname">'+esc(t.name)+'</div><h2>'+esc(dayLabel(d))+'</h2><div class="dt">'+esc(fmtD(d.date)||'')+(ss.length?' · 去了 '+ss.length+' 个景点':'')+'</div></div><div class="cb">';
  if(!ss.length) html+='<div class="empty"><p>这一天还没有记录景点。</p></div>';
  for(let i=0;i<ss.length;i++){
    const s=ss[i];
    let ph='';
    for(const p of (s.photos||[])){ const u=await photoURL(p); if(u) ph+='<img src="'+u+'" data-view="'+p+'" alt="">'; }
    html+='<div class="cs"><h3><i>'+(i+1)+'</i>'+esc(s.name)+'</h3>'+
      (s.note?'<div class="note">'+esc(s.note)+'</div>':'')+
      (ph?'<div class="ph">'+ph+'</div>':'')+
      (s.tip?'<div class="tip"><b>旅行小贴士</b>'+esc(s.tip)+'</div>':'')+'</div>';
  }
  html+='</div><div class="cf">旅行卡 · 记录走过的地方</div></div>';
  html+='<button class="btn warm block" id="btnExport">保存为图片</button>';
  html+='<p style="text-align:center;font-size:12.5px;color:var(--muted);margin-top:8px">也可以直接截屏保存这张卡。</p>';
  $('#main').innerHTML=html;
  $('#main').querySelectorAll('[data-view]').forEach(img=>img.onclick=()=>viewPhoto(img.dataset.view));
  $('#btnExport').onclick=()=>exportCard(d).catch(e=>{console.error(e);toast('生成图片失败，可以直接截屏');});
}

function loadImg(u){ return new Promise((res,rej)=>{ const im=new Image(); im.onload=()=>res(im); im.onerror=rej; im.src=u; }); }
const NO_START='，。、；：？！）」』】》”’,.;:?!)]';
function wrapText(ctx,text,maxW){
  const lines=[];
  for(const para of String(text).split('\n')){
    let cur='';
    for(const ch of para){
      if(ctx.measureText(cur+ch).width>maxW && cur && !NO_START.includes(ch)){ lines.push(cur); cur=ch; } else cur+=ch;
    }
    lines.push(cur);
  }
  return lines;
}
function rrect(ctx,x,y,w,h,r){ ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function drawCover(ctx,im,x,y,w,h,r){
  const k=Math.max(w/im.width,h/im.height), sw=w/k, sh=h/k, sx=(im.width-sw)/2, sy=(im.height-sh)/2;
  ctx.save(); rrect(ctx,x,y,w,h,r); ctx.clip(); ctx.drawImage(im,sx,sy,sw,sh,x,y,w,h); ctx.restore();
}
async function exportCard(d){
  toast('正在生成图片…');
  const t=tripOf(d.tripId), ss=spotsOf(d.id);
  const W=1080, S=2, P=56, FONT='"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
  const items=[];
  for(const s of ss){
    const imgs=[]; for(const p of (s.photos||[])){ const u=await photoURL(p); if(u) imgs.push(await loadImg(u)); }
    items.push({s,imgs});
  }
  const meas=document.createElement('canvas').getContext('2d');
  const innerW=W-P*2, textX=P+64, textW=W-P-textX;
  // layout pass
  let y=300;
  const blocks=[];
  for(const it of items){
    const b={it,y0:y};
    meas.font='700 40px '+FONT; b.name=wrapText(meas,it.s.name,textW); y+=b.name.length*54+6;
    if(it.s.note){ meas.font='30px '+FONT; b.note=wrapText(meas,it.s.note,textW); y+=b.note.length*44+8; }
    if(it.imgs.length){ const n=it.imgs.length, cols=n>2?3:2; const pw=n===1?420:(textW-20*(cols-1))/cols; b.cols=cols; b.pw=pw; b.ph=pw*0.75; b.total=Math.ceil(n/cols)*(b.ph+20)-20; y+=b.total+18; }
    if(it.s.tip){ meas.font='30px '+FONT; b.tip=wrapText(meas,it.s.tip,textW-48); b.tipH=b.tip.length*44+70; y+=b.tipH+10; }
    y+=28; b.y1=y; y+=30; blocks.push(b);
  }
  if(!items.length) y+=80;
  const H=y+70;
  const c=document.createElement('canvas'); c.width=W; c.height=H;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#fffdf9'; ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#1f9a8a'; ctx.fillRect(0,0,W,250);
  ctx.fillStyle='#ffc98a'; ctx.beginPath(); ctx.arc(W-60,20,120,0,Math.PI*2); ctx.fill();
  ctx.fillStyle='#fffaf3';
  ctx.font='30px '+FONT; ctx.fillText(t.name,P,80);
  ctx.font='700 76px "Kaiti SC","STKaiti","KaiTi",serif'; ctx.fillText(dayLabel(d),P,170);
  ctx.font='30px '+FONT; ctx.fillText((fmtD(d.date)||'')+(ss.length?'  ·  去了 '+ss.length+' 个景点':''),P,222);
  for(let i=0;i<blocks.length;i++){
    const b=blocks[i], it=b.it; let y=b.y0;
    ctx.fillStyle='#f28a62'; ctx.beginPath(); ctx.arc(P+24,y+22,24,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#fffaf3'; ctx.font='700 26px '+FONT; ctx.textAlign='center'; ctx.fillText(String(i+1),P+24,y+31); ctx.textAlign='left';
    ctx.fillStyle='#4a2f22'; ctx.font='700 40px '+FONT;
    for(const ln of b.name){ ctx.fillText(ln,textX,y+36); y+=54; } y+=6;
    if(b.note){ ctx.fillStyle='#4a2f22'; ctx.font='30px '+FONT; for(const ln of b.note){ ctx.fillText(ln,textX,y+30); y+=44; } y+=8; }
    if(it.imgs.length){
      it.imgs.forEach((im,j)=>drawCover(ctx,im,textX+(j%b.cols)*(b.pw+20),y+Math.floor(j/b.cols)*(b.ph+20),b.pw,b.ph,20));
      y+=b.total+18;
    }
    if(b.tip){
      ctx.fillStyle='#fff0dc'; rrect(ctx,textX,y,textW,b.tipH,20); ctx.fill();
      ctx.fillStyle='#b8652a'; ctx.font='700 26px '+FONT; ctx.fillText('旅行小贴士',textX+24,y+40);
      ctx.fillStyle='#4a2f22'; ctx.font='30px '+FONT; let ty=y+58;
      for(const ln of b.tip){ ctx.fillText(ln,textX+24,ty+30); ty+=44; }
      y+=b.tipH+10;
    }
    if(i<blocks.length-1){ ctx.strokeStyle='#f3dfc9'; ctx.lineWidth=3; ctx.setLineDash([10,10]); ctx.beginPath(); ctx.moveTo(P,b.y1+14); ctx.lineTo(W-P,b.y1+14); ctx.stroke(); ctx.setLineDash([]); }
  }
  if(!items.length){ ctx.fillStyle='#9a6f55'; ctx.font='32px '+FONT; ctx.textAlign='center'; ctx.fillText('这一天还没有记录景点',W/2,360); ctx.textAlign='left'; }
  ctx.fillStyle='#fff0dc'; ctx.fillRect(0,H-70,W,70);
  ctx.fillStyle='#8a5520'; ctx.font='26px '+FONT; ctx.textAlign='center'; ctx.fillText('旅行卡 · 记录走过的地方',W/2,H-26); ctx.textAlign='left';
  const blob=await new Promise(res=>c.toBlob(res,'image/png'));
  if(!blob) throw new Error('toBlob');
  const name=t.name+'_'+dayLabel(d).replace(/\s/g,'')+'.png';
  const file=new File([blob],name,{type:'image/png'});
  const url=URL.createObjectURL(blob);
  if(navigator.canShare && navigator.canShare({files:[file]})){
    try{ await navigator.share({files:[file],title:name}); toast('已打开分享'); setTimeout(()=>URL.revokeObjectURL(url),60000); return; }
    catch(e){ if(e&&e.name==='AbortError'){ URL.revokeObjectURL(url); return; } }
  }
  clearToast();
  sheet('<h2>行程卡图片</h2><img src="'+url+'" style="width:100%;border-radius:14px;display:block" alt=""><p style="margin-top:10px;font-size:13.5px;color:var(--muted)">长按图片可以保存到相册。也可以点下面的按钮下载。</p><div class="acts"><button class="btn ghost" id="xClose">关闭</button><a class="btn primary" id="xDl" download="'+esc(name)+'" href="'+url+'" style="text-decoration:none">下载图片</a></div>');
  $('#xClose').onclick=()=>{ closeModal(); setTimeout(()=>URL.revokeObjectURL(url),1000); };
}

/* ---------- search (行程 / 履迹) ---------- */
const SEARCH_SVG='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';
function searchBtnHTML(on){ return '<button class="sbtn'+(on?' on':'')+'" id="btnSearch" aria-label="搜索" aria-pressed="'+(on?'true':'false')+'">'+SEARCH_SVG+'<span>搜索</span></button>'; }
const normQ=s=>String(s||'').toLowerCase().replace(/\s+/g,' ').trim();
function hasQ(text,q){ return normQ(text).includes(q); }
/* date written several ways so 12-23, 12.23, 12月23日, 2026 all match */
function dateWords(s){
  const d=parseD(s); if(!d) return '';
  const y=d.getFullYear(), m=d.getMonth()+1, dd=d.getDate(), p=n=>String(n).padStart(2,'0');
  return [s, y+'.'+p(m)+'.'+p(dd), m+'月'+dd+'日', y+'年'+m+'月'+dd+'日', m+'-'+dd, p(m)+'-'+p(dd), m+'/'+dd].join(' ');
}
function snippet(text,q,len){
  const s=String(text||'').replace(/\s+/g,' ').trim(); len=len||46;
  if(!s) return '';
  const i=normQ(s).indexOf(q);
  if(i<0) return s.length>len?s.slice(0,len)+'…':s;
  const a=Math.max(0,i-10), b=Math.min(s.length,a+len);
  return (a>0?'…':'')+s.slice(a,b)+(b<s.length?'…':'');
}
function hl(text,q){
  const s=String(text||''); if(!q) return esc(s);
  const low=s.toLowerCase(); let out='', i=0;
  while(i<s.length){
    const j=low.indexOf(q,i);
    if(j<0){ out+=esc(s.slice(i)); break; }
    out+=esc(s.slice(i,j))+'<mark>'+esc(s.slice(j,j+q.length))+'</mark>';
    i=j+q.length;
  }
  return out;
}
function tripSearchResultsHTML(raw){
  const q=normQ(raw);
  if(!q) return '<div class="sr-hint">输入关键词，搜索全部旅行里的旅行名、日期、景点、感悟和小贴士。</div>';
  const cur=activeTrip();
  const trips=tripsByDate();
  const ordered=[...trips.filter(x=>cur&&x.id===cur.id),...trips.filter(x=>!cur||x.id!==cur.id)];
  let html='', total=0;
  for(const t of ordered){
    const items=[];
    if(hasQ(t.name,q)||hasQ(shortRange(t),q)) items.push('<button class="sr-item" data-srtrip="'+esc(t.id)+'"><span class="sr-kind k-trip">旅行</span><span class="sr-body"><b>'+hl(t.name,q)+'</b><small>'+esc(shortRange(t))+' · '+daysOf(t.id).length+' 天</small></span></button>');
    for(const d of daysOf(t.id)){
      const label=dayLabel(d), dl=d.date?fmtD(d.date):'日期未填';
      const names=spotsOf(d.id).map(x=>x.name).join('、');
      if((d.date&&hasQ(dateWords(d.date)+' '+dl,q))||(d.title&&hasQ(d.title,q)))
        items.push('<button class="sr-item" data-srday="'+esc(d.id)+'"><span class="sr-kind k-day">某天</span><span class="sr-body"><b>'+hl(label,q)+'</b><small>'+hl(dl,q)+(names?' · '+esc(names):' · 还没记录景点')+'</small></span></button>');
      for(const sp of spotsOf(d.id)){
        const fields=[['感悟',sp.note],['小贴士',sp.tip]];
        const nameHit=hasQ(sp.name,q);
        const fh=fields.filter(([,v])=>v&&hasQ(v,q));
        if(!nameHit && !fh.length) continue;
        const snip=fh.length?fh.map(([lab,v])=>'<small><i>'+lab+'</i>'+hl(snippet(v,q),q)+'</small>').join(''):(sp.note?'<small>'+esc(snippet(sp.note,'',40))+'</small>':'');
        items.push('<button class="sr-item" data-srday="'+esc(d.id)+'"><span class="sr-kind k-spot">景点</span><span class="sr-body"><b>'+hl(sp.name,q)+'</b><small class="sr-where">'+esc(dl)+' · '+esc(label)+'</small>'+snip+'</span></button>');
      }
    }
    if(!items.length) continue;
    total+=items.length;
    html+='<div class="sr-group"><div class="sr-ghd"><b>'+esc(t.name)+'</b>'+(cur&&cur.id===t.id?'<span class="sr-cur">当前旅行</span>':'')+'<span class="sr-gr">'+esc(shortRange(t))+'</span></div>'+items.join('')+'</div>';
  }
  if(!total) return '<div class="sr-hint">没有找到包含「'+esc(raw.trim())+'」的内容。<br>可以试试景点名、小贴士里的词或日期。</div>';
  return '<div class="sr-count">共找到 '+total+' 条</div>'+html;
}
function tripSearchSheet(){
  const sh=sheet('<div class="sr-top"><h2>搜索行程</h2><button class="sr-x" id="srClose" aria-label="关闭">✕</button></div>'+
    '<div class="sr-box"><span class="sr-ico">'+SEARCH_SVG+'</span><input class="t" id="srQ" type="search" enterkeyhint="search" autocomplete="off" placeholder="搜景点、感悟、小贴士、日期"><button class="sr-clear" id="srClear" aria-label="清除" hidden>✕</button></div>'+
    '<div class="sr-res" id="srRes"></div>');
  sh.classList.add('sr-sheet');
  const inp=$('#srQ'), res=$('#srRes'), clr=$('#srClear');
  const draw=()=>{ res.innerHTML=tripSearchResultsHTML(inp.value); clr.hidden=!inp.value;
    res.querySelectorAll('[data-srtrip]').forEach(b=>b.onclick=()=>{ setActiveTrip(b.dataset.srtrip); todayViewId=null; closeModal(); if(PAGE==='trip'){ render(); window.scrollTo(0,0);} else location.replace('trip.html'); });
    res.querySelectorAll('[data-srday]').forEach(b=>b.onclick=()=>{ const d=dayOf(b.dataset.srday); if(!d) return; setActiveTrip(d.tripId); closeModal(); goTo(dayURL(d.id)); });
  };
  inp.oninput=draw;
  clr.onclick=()=>{ inp.value=''; draw(); inp.focus(); };
  $('#srClose').onclick=closeModal;
  draw();
  try{ inp.focus({preventScroll:true}); }catch(e){ inp.focus(); }
}
let tkSearchOpen=false, tkQuery='', tkFocus=false;
function trackMatches(k,q){
  q=normQ(q);
  return [k.title,k.transit,k.ticket,k.note,k.category||'其他',k.date,k.date?dateWords(k.date):''].some(v=>hasQ(v,q));
}
function tkSearchBarHTML(){
  return '<div class="sr-box tk-srch" id="tkSrch"><span class="sr-ico">'+SEARCH_SVG+'</span><input class="t" id="tkQ" type="search" enterkeyhint="search" autocomplete="off" placeholder="搜坐车、买票、标题、备注" value="'+esc(tkQuery)+'"><button class="sr-clear" id="tkQClear" aria-label="清除"'+(tkQuery?'':' hidden')+'>✕</button><button class="sr-close" id="tkQClose">关闭</button></div>';
}
function bindTkSearch(){
  const inp=$('#tkQ'); if(!inp) return;
  inp.oninput=()=>{ tkQuery=inp.value; tkFocus=true; const pos=inp.selectionStart; render().then(()=>{ const n=$('#tkQ'); if(n){ try{ n.focus({preventScroll:true}); n.setSelectionRange(pos,pos); }catch(e){} } }); };
  $('#tkQClear').onclick=()=>{ tkQuery=''; tkFocus=true; render(); };
  $('#tkQClose').onclick=()=>{ tkSearchOpen=false; tkQuery=''; tkFocus=false; render(); };
  if(tkFocus){ tkFocus=false; try{ inp.focus({preventScroll:true}); }catch(e){ inp.focus(); } }
}

/* ---------- 履迹 ---------- */
const trackOf=id=>D.tracks.find(k=>k.id===id);
function tracksOf(tripId){ return D.tracks.filter(k=>k.tripId===tripId).sort((a,b)=>(a.date||'9').localeCompare(b.date||'9')||(a.created||0)-(b.created||0)); }
async function deleteTrack(trackId){
  const k=trackOf(trackId); if(!k) return;
  for(const p of (k.photos||[])){ await photoDel(p); if(urlCache.has(p)){URL.revokeObjectURL(urlCache.get(p)); urlCache.delete(p);} }
  D.tracks=D.tracks.filter(x=>x.id!==trackId);
}
function defaultTrackDate(t){
  const today=todayStr();
  const a=t.start||'', b=t.end||t.start||'';
  if(a && a<=today && today<=b) return today;
  const ds=daysOf(t.id).filter(d=>d.date);
  if(ds.length){
    const t0=parseD(today).getTime(); let best=ds[0], bd=Infinity;
    for(const d of ds){ const diff=Math.abs(parseD(d.date).getTime()-t0); if(diff<bd){ bd=diff; best=d; } }
    return best.date;
  }
  if(a||b){
    const cands=[a,b].filter(Boolean).sort((x,y)=>Math.abs(parseD(x)-parseD(today))-Math.abs(parseD(y)-parseD(today)));
    return cands[0];
  }
  return '';
}
function trackDateLabel(k){ if(!k.date) return '日期未填'; const d=parseD(k.date); return d.getFullYear()+'.'+String(d.getMonth()+1).padStart(2,'0')+'.'+String(d.getDate()).padStart(2,'0'); }
let tkFilter='全部';
async function renderFootprints(){
  const t=activeTrip();
  const m=$('#main');
  if(!t){
    setTop({title:'履迹',sub:'怎么坐车、怎么买票'});
    if(loadFailed){ m.innerHTML=emptyTripsHTML(); bindEmptyTrips(); return; }
    m.innerHTML='<div class="card empty"><div class="ico">🎫</div><p>还没有旅行。<br>先到「行程」里新建一趟旅行，再来记下怎么坐车、怎么买票。</p><button class="btn primary" id="btnGoTrip">去行程新建旅行</button></div>';
    $('#btnGoTrip').onclick=()=>location.replace('trip.html');
    return;
  }
  const all=tracksOf(t.id);
  setTop({title:'履迹',sub:t.name+' · '+all.length+' 条记录',search:true,searchOn:tkSearchOpen,onSearch:()=>{
    tkSearchOpen=!tkSearchOpen; if(!tkSearchOpen) tkQuery=''; tkFocus=tkSearchOpen; render();
  }});
  const q=tkSearchOpen?tkQuery.trim():'';
  const catOk=k=>tkFilter==='全部'||(k.category||'其他')===tkFilter;
  const list=all.filter(k=>catOk(k) && (!q || trackMatches(k,q)));
  let html='';
  if(tkSearchOpen) html+=tkSearchBarHTML();
  html+='<div class="tk-bar"><button class="btn warm" id="btnAddTrack">＋ 记一条履迹</button></div>';
  html+='<div class="pills tk-pills"><button class="pill'+(tkFilter==='全部'?' on':'')+'" data-tk="全部">全部 '+all.length+'</button>'+
    TRACK_CATS.map(c=>'<button class="pill'+(tkFilter===c?' on':'')+'" data-tk="'+c+'">'+c+' '+all.filter(k=>(k.category||'其他')===c).length+'</button>').join('')+'</div>';
  const others=q?D.tracks.filter(k=>k.tripId!==t.id && tripOf(k.tripId) && trackMatches(k,q)):[];
  if(q){
    html+='<div class="sr-count" id="tkCount">「'+esc(t.name)+'」'+(tkFilter==='全部'?'':' · '+esc(tkFilter))+'：找到 '+list.length+' 条'+(others.length?'，其他旅行还有 '+others.length+' 条':'')+'</div>';
  }
  if(!list.length){
    if(q) html+='<div class="card empty sr-empty"><div class="ico">🔍</div><p>「'+esc(t.name)+'」里没有找到包含「'+esc(q)+'」的履迹'+(tkFilter==='全部'?'':'（当前只看「'+esc(tkFilter)+'」分类）')+'。<br>可以换个关键词'+(tkFilter==='全部'?'':'，或点「全部」再搜')+'。</p></div>';
    else html+='<div class="card empty"><div class="ico">🎫</div><p>'+(all.length?'这个分类下还没有记录。':'这趟旅行还没有履迹。<br>把怎么坐车、怎么买票、住哪里和踩过的坑记下来，下次出发前翻一翻。')+'</p></div>';
  }
  let lastDate=null;
  for(const k of list){
    const dk=k.date||'';
    if(dk!==lastDate){ html+='<div class="tk-date">'+esc(trackDateLabel(k))+'</div>'; lastDate=dk; }
    let ph='';
    for(const p of (k.photos||[])){ const u=await photoURL(p); if(u) ph+='<img src="'+u+'" data-view="'+p+'" alt="">'; }
    const sec=(lab,val,cls)=>val?'<div class="tk-sec'+(cls?' '+cls:'')+'"><b>'+lab+'</b><div>'+esc(val)+'</div></div>':'';
    html+='<div class="card track" data-track="'+k.id+'"><div class="tk-hd"><span class="tk-cat c-'+esc(k.category||'其他')+'">'+esc(k.category||'其他')+'</span><h3>'+esc(k.title||'（未填标题）')+'</h3></div>'+
      sec('怎么坐车',k.transit)+sec('怎么买票',k.ticket,'ticket')+sec('备注',k.note)+
      (ph?'<div class="photos tk-ph">'+ph+'</div>':'')+
      '<div class="ops"><button class="btn ghost sm" data-edittk="'+k.id+'">编辑</button><button class="btn danger sm" data-deltk="'+k.id+'">删除</button></div></div>';
  }
  if(q && others.length){
    html+='<div class="sr-other-hd">其他旅行里的履迹 · '+others.length+' 条</div>';
    const order=tripsByDate().map(x=>x.id);
    others.sort((a,b)=>order.indexOf(a.tripId)-order.indexOf(b.tripId)||(a.date||'9').localeCompare(b.date||'9'));
    for(const k of others){
      const ot=tripOf(k.tripId);
      let ph='';
      for(const p of (k.photos||[])){ const u=await photoURL(p); if(u) ph+='<img src="'+u+'" data-view="'+p+'" alt="">'; }
      const sec=(lab,val,cls)=>val?'<div class="tk-sec'+(cls?' '+cls:'')+'"><b>'+lab+'</b><div>'+esc(val)+'</div></div>':'';
      html+='<div class="card track other" data-track="'+k.id+'"><div class="tk-from"><span>'+esc(ot.name)+'</span><span>'+esc(trackDateLabel(k))+'</span></div><div class="tk-hd"><span class="tk-cat c-'+esc(k.category||'其他')+'">'+esc(k.category||'其他')+'</span><h3>'+esc(k.title||'（未填标题）')+'</h3></div>'+
        sec('怎么坐车',k.transit)+sec('怎么买票',k.ticket,'ticket')+sec('备注',k.note)+
        (ph?'<div class="photos tk-ph">'+ph+'</div>':'')+
        '<div class="ops"><button class="btn ghost sm" data-gototrip="'+esc(k.tripId)+'">查看这趟旅行的履迹</button></div></div>';
    }
  }
  m.innerHTML=html;
  $('#btnAddTrack').onclick=()=>trackForm(t.id,null);
  bindTkSearch();
  m.querySelectorAll('[data-gototrip]').forEach(b=>b.onclick=()=>{ setActiveTrip(b.dataset.gototrip); tkFilter='全部'; render(); window.scrollTo(0,0); });
  m.querySelectorAll('[data-tk]').forEach(b=>b.onclick=()=>{ tkFilter=b.dataset.tk; render(); });
  m.querySelectorAll('[data-view]').forEach(img=>img.onclick=e=>{ e.stopPropagation(); viewPhoto(img.dataset.view); });
  m.querySelectorAll('[data-edittk]').forEach(b=>b.onclick=()=>trackForm(trackOf(b.dataset.edittk).tripId,trackOf(b.dataset.edittk)));
  m.querySelectorAll('[data-deltk]').forEach(b=>b.onclick=async()=>{
    const k=trackOf(b.dataset.deltk);
    const ok=await confirmBox('删除这条履迹？','「'+(k.title||'未填标题')+'」的内容和照片都会一起删除，删了不能恢复。');
    if(!ok) return;
    await deleteTrack(k.id); await save(); toastAfter('已删除'); render();
  });
}

function trackForm(tripId,k){
  const edit=!!k, t=tripOf(tripId);
  const work=(edit?(k.photos||[]):[]).map(pid=>({pid,isNew:false}));
  let cat=edit?(TRACK_CATS.includes(k.category)?k.category:'其他'):'交通';
  const defDate=edit?(k.date||''):defaultTrackDate(t);
  sheet('<h2>'+(edit?'编辑履迹':'记一条履迹')+'</h2>'+
    '<label class="f">日期</label><input class="t" type="date" id="kDate" value="'+esc(defDate)+'">'+
    '<label class="f">标题或路段</label><input class="t" id="kTitle" maxlength="40" placeholder="例如：京都站到清水五条" value="'+esc(edit?(k.title||''):'')+'">'+
    '<label class="f">分类</label><div class="pills catpick" id="kCats">'+TRACK_CATS.map(c=>'<button type="button" class="pill'+(c===cat?' on':'')+'" data-cat="'+c+'">'+c+'</button>').join('')+'</div>'+
    '<label class="f">怎么坐车</label><textarea class="t" id="kTransit" maxlength="500" placeholder="路线、换乘、从哪个出口出、大概多久">'+esc(edit?(k.transit||''):'')+'</textarea>'+
    '<label class="f">怎么买票</label><textarea class="t" id="kTicket" maxlength="500" placeholder="官网还是窗口买、票价多少、要不要另外买基础票">'+esc(edit?(k.ticket||''):'')+'</textarea>'+
    '<label class="f">其他经验或避坑</label><textarea class="t" id="kNote" maxlength="500" placeholder="下次要注意什么">'+esc(edit?(k.note||''):'')+'</textarea>'+
    '<label class="f kb-hide">照片（可不加，最多 6 张）</label><div class="pgrid" id="kPhotos"></div><div class="phint">例如车票、站台指示牌、入口的照片。</div>'+
    '<div class="acts"><button class="btn ghost" id="kCancel">取消</button><button class="btn primary" id="kOk">保存</button></div>',false,true);
  const cats=$('#kCats');
  cats.querySelectorAll('[data-cat]').forEach(b=>b.onclick=()=>{ cat=b.dataset.cat; cats.querySelectorAll('[data-cat]').forEach(x=>x.classList.toggle('on',x===b)); });
  async function drawPhotos(){
    const g=$('#kPhotos'); if(!g) return;
    let h='';
    for(let i=0;i<work.length;i++){
      const w=work[i];
      const u=w.isNew?w.url:await photoURL(w.pid);
      h+='<div class="pslot"><img src="'+u+'" alt=""><div class="pb"><button data-rep="'+i+'">更换</button><button data-rm="'+i+'">移除</button></div></div>';
    }
    if(work.length<6) h+='<button class="padd" id="kAdd"><span>＋</span>添加照片</button>';
    g.innerHTML=h;
    const add=$('#kAdd'); if(add) add.onclick=async()=>{ const o=await pickPhoto(); if(!o) return; if(work.length>=6) return; work.push({isNew:true,blob:o.blob,url:URL.createObjectURL(o.blob)}); drawPhotos(); };
    g.querySelectorAll('[data-rep]').forEach(b=>b.onclick=async()=>{ const i=+b.dataset.rep; const o=await pickPhoto(); if(!o) return; const old=work[i]; if(old.isNew) URL.revokeObjectURL(old.url); work[i]={isNew:true,blob:o.blob,url:URL.createObjectURL(o.blob)}; drawPhotos(); });
    g.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{ const i=+b.dataset.rm; const old=work[i]; if(old.isNew) URL.revokeObjectURL(old.url); work.splice(i,1); drawPhotos(); });
  }
  drawPhotos();
  $('#kCancel').onclick=closeModal;
  $('#kOk').onclick=async()=>{
    if(photoBusy){ toast('照片还在处理，请稍等一下再保存'); return; }
    const title=$('#kTitle').value.trim(), date=$('#kDate').value;
    const transit=$('#kTransit').value.trim(), ticket=$('#kTicket').value.trim(), note=$('#kNote').value.trim();
    if(!title && !transit && !ticket && !note){ toast('请至少填写标题或一项内容'); return; }
    const ids=[];
    for(const w of work.slice(0,6)){
      if(w.isNew){ const pid=uid(); await photoPut(pid,w.blob); ids.push(pid); }
      else ids.push(w.pid);
    }
    if(edit){
      for(const p of (k.photos||[])) if(!ids.includes(p)){ await photoDel(p); if(urlCache.has(p)){URL.revokeObjectURL(urlCache.get(p)); urlCache.delete(p);} }
      Object.assign(k,{title,date,category:cat,transit,ticket,note,photos:ids});
    }else{
      D.tracks.push({id:uid(),tripId,date,title,category:cat,transit,ticket,note,photos:ids,created:Date.now()});
    }
    try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; } closeModal(); toastAfter('已保存'); render();
  };
}

/* ---------- backup ---------- */
const blobToDataURL=b=>new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result); r.onerror=rej; r.readAsDataURL(b); });
async function dataURLToBlob(u){ const r=await fetch(u); return r.blob(); }
async function renderBackup(){
  setTop({title:'备份与恢复',sub:'导出保存，或从备份文件恢复'});
  const n=(await photoAll()).length;
  const spots=D.spots.length;
  $('#main').innerHTML='<div class="card backup"><h2 style="margin:0 0 8px;font-size:18px">一键文本</h2>'+
    '<p>把一趟旅行按日期整理成一篇完整的文字记录，包含每天的景点、感悟、小贴士和履迹。可以只导出文字，也可以导出带照片的图文页。</p>'+
    (D.trips.length?'<label class="f" for="txTrip">选择旅行</label><select class="t tx-sel" id="txTrip">'+tripsByDate().map(x=>'<option value="'+x.id+'"'+(activeTrip()&&x.id===activeTrip().id?' selected':'')+'>'+esc(x.name)+'（'+esc(shortRange(x))+'）</option>').join('')+'</select><button class="btn primary block" id="btnText" style="margin-top:10px">一键文本</button>':'<p style="margin:0">还没有旅行，新建旅行后就能导出。</p>')+
    '</div>'+
    '<div class="card backup"><h2 style="margin:0 0 8px;font-size:18px">导出备份</h2>'+
    '<p>把所有旅行、天数、景点、小贴士、履迹和照片打包成一个文件保存。换手机或清理浏览器之前，记得先导出。</p>'+
    '<p>现在有 '+D.trips.length+' 趟旅行、'+spots+' 个景点、'+D.tracks.length+' 条履迹、'+n+' 张照片。</p>'+
    '<button class="btn primary block" id="btnExp">导出备份文件</button></div>'+
    '<div class="card backup"><h2 style="margin:0 0 8px;font-size:18px">导入备份</h2>'+
    '<p>选择以前导出的备份文件。可以合并到现有记录里，也可以替换现有记录。</p>'+
    '<button class="btn warm block" id="btnImp">选择备份文件</button></div>'+
    '<div class="card backup"><p style="margin:0">记录和照片只存在这台设备的浏览器里，不会上传到任何地方。删除浏览器数据或卸载主屏幕图标前，请先导出备份。</p></div>';
  $('#btnExp').onclick=exportBackup;
  const bt=$('#btnText'); if(bt) bt.onclick=()=>textExportSheet($('#txTrip').value);
  $('#btnImp').onclick=()=>$('#fileImport').click();
}
async function exportBackup(){
  try{
    toast('正在打包…');
    const photos={};
    for(const [k,b] of await photoAll()){ try{ photos[k]=await blobToDataURL(b); }catch(e){ console.error(e); } }
    const out={app:'trip-cards',version:1,exportedAt:new Date().toISOString(),data:D,photos};
    const blob=new Blob([JSON.stringify(out)],{type:'application/json'});
    const name='旅行卡备份_'+todayStr()+'.json';
    const file=new File([blob],name,{type:'application/json'});
    if(navigator.canShare && navigator.canShare({files:[file]})){
      try{ await navigator.share({files:[file],title:name}); toast('已打开分享'); return; }catch(e){ if(e&&e.name==='AbortError') return; }
    }
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    toast('备份已导出');
  }catch(e){ console.error(e); toast('导出失败：'+e.message); }
}
$('#fileImport').onchange=async e=>{
  const f=e.target.files&&e.target.files[0]; e.target.value='';
  if(!f) return;
  let obj;
  try{ obj=JSON.parse(await f.text()); }catch(err){ toast('这个文件读不出来，请选旅行卡导出的备份'); return; }
  if(!obj||obj.app!=='trip-cards'||!obj.data||!Array.isArray(obj.data.trips)){ toast('这不是旅行卡的备份文件'); return; }
  importChoice(obj);
};
function importChoice(obj){
  const pc=obj.photos?Object.keys(obj.photos).length:0;
  sheet('<h2>导入备份</h2><p>文件里有 '+obj.data.trips.length+' 趟旅行、'+(obj.data.spots||[]).length+' 个景点、'+(Array.isArray(obj.data.tracks)?obj.data.tracks.length:0)+' 条履迹、'+pc+' 张照片。</p>'+
    '<button class="choice" id="impMerge"><b>合并到现有记录</b><small>现有记录保留，文件里的旅行会加进来</small></button>'+
    '<button class="choice" id="impReplace"><b>替换现有记录</b><small>先清空现在的全部记录，再放入文件里的内容</small></button>'+
    '<div class="acts"><button class="btn ghost" id="impCancel">取消</button></div>');
  $('#impCancel').onclick=closeModal;
  $('#impMerge').onclick=()=>doImport(obj,'merge');
  $('#impReplace').onclick=async()=>{
    if(D.trips.length){ const ok=await confirmBox('替换现有记录？','现在的 '+D.trips.length+' 趟旅行和照片会被清空，换成备份文件里的内容。','替换'); if(!ok){ importChoice(obj); return; } }
    doImport(obj,'replace');
  };
}
async function doImport(obj,mode){
  try{
    const src=obj.data, photos=obj.photos||{};
    if(mode==='replace'){
      await photoClear(); for(const u of urlCache.values()) URL.revokeObjectURL(u); urlCache.clear();
      D={trips:[],days:[],spots:[],tracks:[],planSkip:normSkip(null)};
    }
    if(!Array.isArray(D.tracks)) D.tracks=[];
    const tripMap={}, dayMap={}, phMap={};
    for(const t of src.trips||[]){
      const nt={...t};
      if(mode==='merge'||tripOf(nt.id)){ if(tripOf(nt.id)) nt.id=uid(); }
      tripMap[t.id]=nt.id; D.trips.push(nt);
    }
    for(const d of src.days||[]){
      if(!tripMap[d.tripId]) continue;
      const nd={...d,tripId:tripMap[d.tripId]};
      if(dayOf(nd.id)) nd.id=uid();
      dayMap[d.id]=nd.id; D.days.push(nd);
    }
    for(const s of src.spots||[]){
      if(!dayMap[s.dayId]) continue;
      const ns={...s,dayId:dayMap[s.dayId],photos:[]};
      if(spotOf(ns.id)) ns.id=uid();
      for(const p of (s.photos||[]).slice(0,6)){
        if(!photos[p]) continue;
        const np=uid(); await photoPut(np,await dataURLToBlob(photos[p])); ns.photos.push(np);
      }
      D.spots.push(ns);
    }
    for(const k of normTracks(src.tracks)){
      if(!tripMap[k.tripId]) continue;
      const nk={...k,tripId:tripMap[k.tripId],photos:[]};
      if(trackOf(nk.id)) nk.id=uid();
      for(const p of (k.photos||[]).slice(0,6)){
        if(!photos[p]) continue;
        const np=uid(); await photoPut(np,await dataURLToBlob(photos[p])); nk.photos.push(np);
      }
      D.tracks.push(nk);
    }
    try{ applyPlans(); }catch(e){ console.error(e); }
    await save(); closeModal(); toastAfter('导入完成'); location.replace(HOME);
  }catch(e){ console.error(e); toast('导入失败：'+e.message); }
}


/* ---------- 一键文本 ---------- */
function mdD(s){ return s?s.slice(5):''; }
function buildTripText(tripId){
  const t=tripOf(tripId); if(!t) return {text:'',blocks:[],undatedTracks:[]};
  const days=daysOf(tripId), tracks=tracksOf(tripId);
  const dates=[...new Set([...days.map(d=>d.date||''),...tracks.map(k=>k.date||'')])].filter(Boolean).sort();
  const dayBlocks=[];
  const spotLines=(d)=>{
    const lines=[];
    for(const sp of spotsOf(d.id)){
      const it={kind:'spot',text:'去了'+sp.name+'。'+(sp.note?String(sp.note).trim():''),photos:(sp.photos||[]).slice(),name:sp.name,note:sp.note||'',tip:sp.tip||''};
      if(sp.tip) it.tipText='小贴士：'+String(sp.tip).trim();
      lines.push(it);
    }
    return lines;
  };
  const trackLine=(k)=>({kind:'track',k,photos:(k.photos||[]).slice()});
  for(const dt of dates){
    const items=[];
    for(const d of days.filter(x=>x.date===dt)) items.push(...spotLines(d));
    for(const k of tracks.filter(x=>x.date===dt)) items.push(trackLine(k));
    dayBlocks.push({label:mdD(dt),date:dt,items});
  }
  for(const d of days.filter(d=>!d.date && spotsOf(d.id).length)) dayBlocks.push({label:dayLabel(d)+'（日期未填）',date:'',items:spotLines(d)});
  const undatedTracks=tracks.filter(k=>!k.date);
  const paras=b=>{
    const ps=[];
    for(const it of b.items){
      if(it.kind==='spot'){ let p=it.text; if(it.tipText) p+='\n'+it.tipText; ps.push(p); }
      else{
        const k=it.k; const ls=[];
        ls.push((k.category&&k.category!=='其他'?'【'+k.category+'】':'')+(k.title||'履迹'));
        if(k.transit) ls.push('怎么坐车：'+String(k.transit).trim());
        if(k.ticket) ls.push('怎么买票：'+String(k.ticket).trim());
        if(k.note) ls.push('备注：'+String(k.note).trim());
        ps.push(ls.join('\n'));
      }
    }
    return ps;
  };
  const chunks=[t.name+(t.start||t.end?'（'+shortRange(t)+'）':'')];
  for(const b of dayBlocks){ const ps=paras(b); chunks.push(b.label+(ps.length?'\n'+ps.join('\n\n'):'\n这一天没有记录。')); }
  if(undatedTracks.length){ chunks.push('没填日期的履迹\n'+paras({items:undatedTracks.map(trackLine)}).join('\n\n')); }
  if(!dayBlocks.length && !undatedTracks.length) chunks.push('这趟旅行还没有记录。');
  return {text:chunks.join('\n\n'),title:t.name,blocks:dayBlocks,undatedTracks};
}
function safeFileName(s){ return String(s||'旅行').replace(/[\\/:*?"<>|\s]+/g,'_').slice(0,40)||'旅行'; }
async function shareOrDownload(blob,name,doneMsg){
  const file=new File([blob],name,{type:blob.type});
  if(navigator.canShare && navigator.canShare({files:[file]})){
    try{ await navigator.share({files:[file],title:name}); toast('已打开分享'); return 'share'; }catch(e){ if(e&&e.name==='AbortError') return 'abort'; }
  }
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  toast(doneMsg); return 'download';
}
async function buildTripHTML(tripId){
  const r=buildTripText(tripId); const t=tripOf(tripId);
  const img=async pid=>{ try{ const b=await photoGet(pid); return b?await blobToDataURL(b):''; }catch(e){ console.error(e); return ''; } };
  const photosHTML=async ids=>{ let h=''; for(const p of ids){ const u=await img(p); if(u) h+='<img src="'+u+'" alt="" loading="lazy">'; } return h?'<div class="ph">'+h+'</div>':''; };
  const ml=s=>esc(s).replace(/\n/g,'<br>');
  const renderItems=async items=>{
    let h='';
    for(const it of items){
      if(it.kind==='spot'){
        h+='<section class="it"><h3>'+esc(it.name)+'</h3>'+(it.note?'<p>'+ml(it.note)+'</p>':'')+await photosHTML(it.photos)+(it.tip?'<div class="tip"><b>旅行小贴士</b>'+ml(it.tip)+'</div>':'')+'</section>';
      }else{
        const k=it.k;
        h+='<section class="it tk"><div class="cat">'+esc(k.category||'其他')+'</div><h3>'+esc(k.title||'履迹')+'</h3>'+
          (k.transit?'<div class="sec"><b>怎么坐车</b><p>'+ml(k.transit)+'</p></div>':'')+
          (k.ticket?'<div class="sec ticket"><b>怎么买票</b><p>'+ml(k.ticket)+'</p></div>':'')+
          (k.note?'<div class="sec"><b>备注</b><p>'+ml(k.note)+'</p></div>':'')+await photosHTML(it.photos)+'</section>';
      }
    }
    return h;
  };
  let body='';
  for(const b of r.blocks){
    body+='<div class="day"><div class="dh">'+esc(b.label)+'</div>'+(b.items.length?await renderItems(b.items):'<p class="none">这一天没有记录。</p>')+'</div>';
  }
  if(r.undatedTracks.length) body+='<div class="day"><div class="dh">没填日期的履迹</div>'+await renderItems(r.undatedTracks.map(k=>({kind:'track',k,photos:(k.photos||[]).slice()})))+'</div>';
  if(!r.blocks.length && !r.undatedTracks.length) body+='<p class="none">这趟旅行还没有记录。</p>';
  return '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<title>'+esc(t.name)+' · 图文记录</title>\n<style>\n'+
    'body{margin:0;background:#fff6ec;color:#4a2f22;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;font-size:16px;line-height:1.7;-webkit-text-size-adjust:100%}\n'+
    '.wrap{max-width:640px;margin:0 auto;padding:0 16px 40px}\n'+
    'header{background:#1f9a8a;color:#fffaf3;padding:28px 20px 22px;border-radius:0 0 22px 22px;margin:0 -16px 18px}\n'+
    'header h1{margin:0;font-size:26px;letter-spacing:.04em}header .r{font-size:14px;opacity:.95;margin-top:4px}\n'+
    '.day{margin-bottom:18px}.dh{display:inline-block;background:#ffc98a;color:#6a3d12;font-weight:800;border-radius:12px;padding:3px 12px;margin:0 0 8px 2px;font-size:17px}\n'+
    '.it{background:#fffdf9;border-radius:18px;padding:14px 16px;margin-bottom:10px;box-shadow:0 1px 2px rgba(170,110,60,.07),0 6px 18px rgba(170,110,60,.10)}\n'+
    '.it h3{margin:0 0 4px;font-size:18px}.it p{margin:4px 0;word-break:break-word}\n'+
    '.ph{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}.ph img{width:100%;min-width:0;aspect-ratio:4/3;object-fit:cover;border-radius:12px;display:block}.ph:has(>img:nth-child(3)){grid-template-columns:repeat(3,minmax(0,1fr))}\n'+
    '.tip{margin-top:10px;background:#fff0dc;border-radius:12px;padding:8px 11px;font-size:14.5px}.tip b{display:block;color:#b8652a;font-size:12.5px}\n'+
    '.tk{border-left:4px solid #1f9a8a}.cat{display:inline-block;background:#dcf3ee;color:#157a6d;font-size:12px;font-weight:700;border-radius:8px;padding:1px 8px;margin-bottom:4px}\n'+
    '.sec{margin-top:8px}.sec b{display:block;font-size:12.5px;color:#157a6d}.sec.ticket b{color:#b8652a}.sec p{margin:0}\n'+
    '.none{color:#9a6f55}.foot{text-align:center;color:#9a6f55;font-size:12.5px;margin-top:24px}\n'+
    '</style>\n</head>\n<body>\n<div class="wrap">\n<header><h1>'+esc(t.name)+'</h1><div class="r">'+esc(shortRange(t))+'</div></header>\n'+body+'\n<div class="foot">旅行卡 · 图文记录</div>\n</div>\n</body>\n</html>\n';
}
function textExportSheet(tripId){
  const t=tripOf(tripId); if(!t){ toast('请先选择一趟旅行'); return; }
  let mode='text';
  const draw=()=>{
    const r=buildTripText(tripId);
    sheet('<h2>一键文本</h2><div class="tx-trip">'+esc(t.name)+' · '+esc(shortRange(t))+'</div>'+
      '<div class="pills tx-tabs"><button class="pill'+(mode==='text'?' on':'')+'" data-txm="text">不带照片（纯文本）</button><button class="pill'+(mode==='html'?' on':'')+'" data-txm="html">带照片（图文页）</button></div>'+
      (mode==='text'
        ? '<textarea class="t tx-prev" id="txPrev" readonly>'+esc(r.text)+'</textarea><div class="phint">按日期整理，包含每天的景点、感悟、小贴士和履迹。</div><div class="acts"><button class="btn ghost" id="txClose">关闭</button><button class="btn warm" id="txDl">下载 TXT</button><button class="btn primary" id="txCopy">一键复制</button></div>'
        : '<div class="tx-html"><p>生成一个单独的网页文件，文字和照片都在里面。存到手机或电脑后，不联网也能直接打开看。</p><div class="tx-file">'+esc(safeFileName(t.name))+'-图文记录.html</div></div><div class="acts"><button class="btn ghost" id="txClose">关闭</button><button class="btn primary" id="txHtml">生成图文页</button></div>'),false,false);
    document.querySelectorAll('[data-txm]').forEach(b=>b.onclick=()=>{ mode=b.dataset.txm; draw(); });
    $('#txClose').onclick=closeModal;
    const cp=$('#txCopy'); if(cp) cp.onclick=async()=>{
      const txt=r.text; let ok=false;
      try{ if(navigator.clipboard&&navigator.clipboard.writeText){ await navigator.clipboard.writeText(txt); ok=true; } }catch(e){}
      if(!ok){
        const ta=$('#txPrev');
        try{ ta.focus(); ta.select(); ta.setSelectionRange(0,txt.length); ok=document.execCommand('copy'); }catch(e){}
      }
      if(!ok){
        try{ const ta=document.createElement('textarea'); ta.value=txt; ta.style.position='fixed'; ta.style.opacity='0'; document.body.appendChild(ta); ta.select(); ok=document.execCommand('copy'); ta.remove(); }catch(e){}
      }
      toast(ok?'已复制全文':'没能自动复制，请长按上面的文字全选后复制');
    };
    const dl=$('#txDl'); if(dl) dl.onclick=()=>shareOrDownload(new Blob([r.text],{type:'text/plain;charset=utf-8'}),safeFileName(t.name)+'-旅行记录.txt','文本已下载').catch(e=>{console.error(e);toast('下载失败');});
    const hb=$('#txHtml'); if(hb) hb.onclick=async()=>{
      try{ toast('正在生成图文页…'); const h=await buildTripHTML(tripId); await shareOrDownload(new Blob([h],{type:'text/html;charset=utf-8'}),safeFileName(t.name)+'-图文记录.html','图文页已下载'); }
      catch(e){ console.error(e); toast('生成失败：'+e.message); }
    };
  };
  draw();
}

/* ---------- start ---------- */
let booted=false, refreshing=null;
async function refresh(){
  if(refreshing) return refreshing;
  refreshing=(async()=>{
    try{ await load(); }catch(e){ console.error(e); }
    try{ if(applyPlans()) await save(); }catch(e){ console.error(e); }
    await render();
  })();
  try{ await refreshing; } finally { refreshing=null; }
}
/* returning with the browser back button or the iPhone swipe-back can restore a cached page (bfcache);
   read the saved records again so anything added or changed since is shown right away */
window.addEventListener('pageshow',e=>{
  if(!booted) return;
  closeModal();
  refresh();
});
(async()=>{
  try{ await load(); }catch(e){ console.error(e); }
  try{ if(applyPlans()) await save(); }catch(e){ console.error(e); }
  await render();
  booted=true;
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(navigator.storage&&navigator.storage.persist) navigator.storage.persist().catch(()=>{});
})();
