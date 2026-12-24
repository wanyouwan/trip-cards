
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
 data = { trips:[{id,name,start,end,created}], days:[{id,tripId,date,title}], spots:[{id,dayId,name,note,tip,photos:[pid]}] }
*/
let D={trips:[],days:[],spots:[]};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const MIRROR='trip-cards-data';
function readMirror(){
  try{ const d=JSON.parse(localStorage.getItem(MIRROR)||'null'); if(d&&Array.isArray(d.trips)) return {trips:d.trips||[],days:d.days||[],spots:d.spots||[]}; }catch(e){}
  return null;
}
function writeMirror(){
  try{ localStorage.setItem(MIRROR, JSON.stringify(D)); }catch(e){}
}
function useData(d){ D={trips:d.trips||[],days:d.days||[],spots:d.spots||[]}; }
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
 Each view is its own HTML page: index.html (trips), trip.html?id=, day.html?id=, card.html?id=, backup.html.
 Forward moves use normal links (location.href) and add exactly one history entry.
 The top-left back button never adds an entry: it pops with history.back() when we came from the parent
 page, otherwise it replaces the current entry with the parent page. */
const PAGE=document.body.dataset.page||'home';
const PID=new URLSearchParams(location.search).get('id');
const HOME='index.html';
const tripURL=id=>'trip.html?id='+encodeURIComponent(id);
const dayURL=id=>'day.html?id='+encodeURIComponent(id);
const cardURL=id=>'card.html?id='+encodeURIComponent(id);
function goTo(url){ location.href=url; }
function fileOf(pathname){ const f=pathname.split('/').pop(); return f||'index.html'; }
/* where the back button of this page leads, and which page counts as its parent */
function parentInfo(){
  if(PAGE==='day'){ const d=dayOf(PID); return {url:d?tripURL(d.tripId):HOME, file:'trip.html', id:d?d.tripId:null}; }
  if(PAGE==='card'){ return {url:dayOf(PID)?dayURL(PID):HOME, file:'day.html', id:PID}; }
  return {url:HOME, file:'index.html', id:null};
}
function cameFromParent(p){
  if(!document.referrer || history.length<=1) return false;
  try{
    const r=new URL(document.referrer);
    if(r.origin!==location.origin) return false;
    if(fileOf(r.pathname)!==p.file) return false;
    if(p.id!=null && new URLSearchParams(r.search).get('id')!==p.id) return false;
    return true;
  }catch(e){ return false; }
}
function goBack(){
  const p=parentInfo();
  if(cameFromParent(p)) history.back(); else location.replace(p.url);
}

function setTop(o){
  $('#top').innerHTML=(o.back?'<button class="back" id="btnBack" aria-label="返回">‹</button>':'')+
    '<div class="tt"><h1>'+esc(o.title)+'</h1>'+(o.sub?'<div class="sub">'+esc(o.sub)+'</div>':'')+'</div>'+
    (o.act?'<button class="act" id="btnTopAct">'+esc(o.act)+'</button>':'');
  if(o.back) $('#btnBack').onclick=goBack;
  if(o.act&&o.onAct) $('#btnTopAct').onclick=o.onAct;
  syncTop();
}

function missing(url){ location.replace(url); }

async function render(){
  try{
    if(PAGE==='trip'){ if(!tripOf(PID)) return missing(HOME); return renderTrip(PID); }
    if(PAGE==='day'){ if(!dayOf(PID)) return missing(HOME); return renderDay(PID); }
    if(PAGE==='card'){ if(!dayOf(PID)) return missing(HOME); return renderCard(PID); }
    if(PAGE==='backup') return renderBackup();
    return renderHome();
  }catch(e){ console.error(e); toast('页面出错了：'+e.message); }
  finally{ const m=takeToast(); if(m) toast(m); }
}

/* ---------- home ---------- */
async function renderHome(){
  setTop({title:'旅行卡',sub:'记下每天去过的景点',act:'备份',onAct:()=>goTo('backup.html')});
  const m=$('#main');
  const trips=[...D.trips].sort((a,b)=>(b.start||'').localeCompare(a.start||'')||b.created-a.created);
  let html='';
  if(loadFailed && !trips.length){
    html='<div class="card empty"><div class="ico">🧳</div><p>这次没能读出已保存的记录。<br>记录多半还在，请关掉页面再打开一次。</p><button class="btn primary" id="btnRetry">重新读取</button></div>';
  }else if(!trips.length){
    html='<div class="card empty"><div class="ico">🧳</div><p>还没有旅行记录。<br>新建一趟旅行，把每天去过的景点、照片和小贴士记下来，以后翻看就不会忘了。</p><button class="btn primary" id="btnNew">＋ 新建旅行</button></div>';
  }else{
    for(const t of trips){
      const ds=daysOf(t.id); const ss=D.spots.filter(s=>ds.some(d=>d.id===s.dayId));
      let cover='';
      for(const s of ss){ if(s.photos&&s.photos.length){ cover=await photoURL(s.photos[0]); if(cover) break; } }
      html+='<div class="card trip" data-trip="'+t.id+'">'+(cover?'<img class="cover" src="'+cover+'" alt="">':'<div class="cover">🗺️</div>')+
        '<div class="info"><h2>'+esc(t.name)+'</h2><div class="meta">'+esc(fmtRange(t))+'</div><div class="meta">'+ds.length+' 天 · '+ss.length+' 个景点</div></div><div class="chev">›</div></div>';
    }
    html+='<button class="btn primary block" id="btnNew">＋ 新建旅行</button>';
    html+='<div style="text-align:center;margin-top:14px"><button class="btn ghost sm" id="btnBk">备份与恢复</button></div>';
  }
  m.innerHTML=html;
  const nb=$('#btnNew'); if(nb) nb.onclick=()=>tripForm(null);
  const rb=$('#btnRetry'); if(rb) rb.onclick=()=>location.reload();
  const bb=$('#btnBk'); if(bb) bb.onclick=()=>goTo('backup.html');
  m.querySelectorAll('[data-trip]').forEach(el=>el.onclick=()=>goTo(tripURL(el.dataset.trip)));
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
      try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; } closeModal(); toastAfter('旅行已创建'); goTo(tripURL(trip.id));
    }else{
      t.name=name; t.start=start; t.end=end; try{ await save(); }catch(e){ toast('保存失败，请再试一次'); return; } closeModal(); toastAfter('已保存'); render();
    }
  };
}

/* ---------- trip ---------- */
async function renderTrip(id){
  const t=tripOf(id);
  setTop({back:true,title:t.name,sub:fmtRange(t),act:'编辑',onAct:()=>tripForm(t)});
  const ds=daysOf(id);
  let html='<div class="sec-title"><h2>每天行程</h2><span class="n">'+ds.length+' 天 · '+D.spots.filter(s=>ds.some(d=>d.id===s.dayId)).length+' 个景点</span></div>';
  if(!ds.length){
    html+='<div class="card empty"><div class="ico">📅</div><p>这趟旅行还没有哪一天。<br>点下面的按钮加上第一天。</p></div>';
  }
  for(let i=0;i<ds.length;i++){
    const d=ds[i], ss=spotsOf(d.id);
    const pics=[]; for(const s of ss) for(const p of (s.photos||[])) pics.push(p);
    let th='';
    for(const p of pics.slice(0,4)){ const u=await photoURL(p); if(u) th+='<img src="'+u+'" alt="">'; }
    if(pics.length>4) th+='<div class="more">+'+(pics.length-4)+'</div>';
    html+='<div class="card day" data-day="'+d.id+'"><div class="hd"><span class="num">'+esc(dayLabel(d))+'</span><span class="dt">'+(d.date?esc(fmtD(d.date))+'<br>':'日期未填<br>')+ss.length+' 个景点</span>'+
      '<span class="ops"><button class="btn ghost sm" data-editday="'+d.id+'">编辑</button><button class="btn danger sm" data-delday="'+d.id+'">删除</button></span></div>'+
      '<div class="names">'+(ss.length?ss.map(s=>esc(s.name)).join('、'):'<span class="none">还没记录景点，点进来添加</span>')+'</div>'+
      (th?'<div class="thumbs">'+th+'</div>':'')+'</div>';
  }
  html+='<button class="btn warm block" id="btnAddDay">＋ 加一天</button>';
  html+='<div style="margin-top:18px;text-align:center"><button class="btn danger sm" id="btnDelTrip">删除这趟旅行</button></div>';
  $('#main').innerHTML=html;
  const m=$('#main');
  m.querySelectorAll('[data-day]').forEach(el=>el.onclick=e=>{ if(e.target.closest('button')) return; goTo(dayURL(el.dataset.day)); });
  m.querySelectorAll('[data-editday]').forEach(b=>b.onclick=()=>dayForm(id,dayOf(b.dataset.editday)));
  m.querySelectorAll('[data-delday]').forEach(b=>b.onclick=async()=>{
    const d=dayOf(b.dataset.delday), ss=spotsOf(d.id);
    const ok=await confirmBox('删除'+dayLabel(d)+'？','这一天的 '+ss.length+' 个景点和照片都会一起删除，删了不能恢复。');
    if(!ok) return;
    await deleteDay(d.id); await save(); toastAfter('已删除'); render();
  });
  $('#btnAddDay').onclick=()=>dayForm(id,null);
  $('#btnDelTrip').onclick=async()=>{
    const ok=await confirmBox('删除「'+t.name+'」？','这趟旅行的所有天数、景点和照片都会一起删除，删了不能恢复。');
    if(!ok) return;
    for(const d of daysOf(id)) await deleteDay(d.id);
    D.trips=D.trips.filter(x=>x.id!==id);
    await save(); toastAfter('已删除'); location.replace(HOME);
  };
}
async function deleteDay(dayId){
  for(const s of spotsOf(dayId)) await deleteSpot(s.id);
  D.days=D.days.filter(d=>d.id!==dayId);
}
async function deleteSpot(spotId){
  const s=spotOf(spotId); if(!s) return;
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
async function renderDay(id){
  const d=dayOf(id), t=tripOf(d.tripId), ss=spotsOf(id);
  setTop({back:true,title:dayLabel(d),sub:t.name+(d.date?' · '+fmtD(d.date):''),act:'行程卡',onAct:()=>goTo(cardURL(id))});
  let html='';
  if(!ss.length){
    html+='<div class="card empty"><div class="ico">📍</div><p>这一天还没有记录景点。<br>把今天去过的地方加进来，配上一两张照片，再写一句小贴士。</p></div>';
  }
  for(let i=0;i<ss.length;i++){
    const s=ss[i];
    let ph='';
    for(const p of (s.photos||[])){ const u=await photoURL(p); if(u) ph+='<img src="'+u+'" data-view="'+p+'" alt="">'; }
    html+='<div class="card spot"><div class="hd"><span class="idx">'+(i+1)+'</span><h3>'+esc(s.name)+'</h3></div>'+
      (s.note?'<div class="note">'+esc(s.note)+'</div>':'')+
      (ph?'<div class="photos">'+ph+'</div>':'')+
      (s.tip?'<div class="tip"><b>旅行小贴士</b>'+esc(s.tip)+'</div>':'')+
      '<div class="ops"><button class="btn ghost sm" data-editspot="'+s.id+'">编辑</button><button class="btn danger sm" data-delspot="'+s.id+'">删除</button></div></div>';
  }
  html+='<button class="btn primary block" id="btnAddSpot">＋ 添加景点</button>';
  if(ss.length) html+='<button class="btn warm block" id="btnCard" style="margin-top:10px">查看当天行程卡</button>';
  $('#main').innerHTML=html;
  const m=$('#main');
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
    '<label class="f kb-hide">照片（最多 2 张）</label><div class="pgrid" id="sPhotos"></div><div class="phint">手机照片会自动缩小保存，不用担心占空间。</div>'+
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
    if(work.length<2) h+='<button class="padd" id="sAdd"><span>＋</span>添加照片</button>';
    g.innerHTML=h;
    const add=$('#sAdd'); if(add) add.onclick=async()=>{ const o=await pickPhoto(); if(!o) return; if(work.length>=2) return; work.push({isNew:true,blob:o.blob,url:URL.createObjectURL(o.blob)}); drawPhotos(); };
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
    for(const w of work.slice(0,2)){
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
    if(it.imgs.length){ const pw=it.imgs.length===1?420:(textW-20)/2; b.pw=pw; b.ph=pw*0.75; y+=b.ph+18; }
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
      it.imgs.forEach((im,j)=>drawCover(ctx,im,textX+j*(b.pw+20),y,b.pw,b.ph,20));
      y+=b.ph+18;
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

/* ---------- backup ---------- */
const blobToDataURL=b=>new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result); r.onerror=rej; r.readAsDataURL(b); });
async function dataURLToBlob(u){ const r=await fetch(u); return r.blob(); }
async function renderBackup(){
  setTop({back:true,title:'备份与恢复'});
  const n=(await photoAll()).length;
  const spots=D.spots.length;
  $('#main').innerHTML='<div class="card backup"><h2 style="margin:0 0 8px;font-size:18px">导出备份</h2>'+
    '<p>把所有旅行、天数、景点、小贴士和照片打包成一个文件保存。换手机或清理浏览器之前，记得先导出。</p>'+
    '<p>现在有 '+D.trips.length+' 趟旅行、'+spots+' 个景点、'+n+' 张照片。</p>'+
    '<button class="btn primary block" id="btnExp">导出备份文件</button></div>'+
    '<div class="card backup"><h2 style="margin:0 0 8px;font-size:18px">导入备份</h2>'+
    '<p>选择以前导出的备份文件。可以合并到现有记录里，也可以替换现有记录。</p>'+
    '<button class="btn warm block" id="btnImp">选择备份文件</button></div>'+
    '<div class="card backup"><p style="margin:0">记录和照片只存在这台设备的浏览器里，不会上传到任何地方。删除浏览器数据或卸载主屏幕图标前，请先导出备份。</p></div>';
  $('#btnExp').onclick=exportBackup;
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
  sheet('<h2>导入备份</h2><p>文件里有 '+obj.data.trips.length+' 趟旅行、'+(obj.data.spots||[]).length+' 个景点、'+pc+' 张照片。</p>'+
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
      D={trips:[],days:[],spots:[]};
    }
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
      for(const p of (s.photos||[]).slice(0,2)){
        if(!photos[p]) continue;
        const np=uid(); await photoPut(np,await dataURLToBlob(photos[p])); ns.photos.push(np);
      }
      D.spots.push(ns);
    }
    await save(); closeModal(); toastAfter('导入完成'); location.replace(HOME);
  }catch(e){ console.error(e); toast('导入失败：'+e.message); }
}

/* ---------- start ---------- */
let booted=false, refreshing=null;
async function refresh(){
  if(refreshing) return refreshing;
  refreshing=(async()=>{
    try{ await load(); }catch(e){ console.error(e); }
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
  await render();
  booted=true;
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(navigator.storage&&navigator.storage.persist) navigator.storage.persist().catch(()=>{});
})();
