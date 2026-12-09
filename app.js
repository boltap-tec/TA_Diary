/* ============================================================
   TA Diary — offline web app (localStorage, multi-officer)
   Mirrors the AppSheet "Main" table logic + govt TA/DA rules.
   ============================================================ */

/* ---------------- storage layer ---------------- */
const LS = {
  get(k, d){ try{ return JSON.parse(localStorage.getItem(k)) ?? d; }catch{ return d; } },
  set(k, v){ localStorage.setItem(k, JSON.stringify(v)); },
};
const DB = {
  get profiles(){ return LS.get('ta_profiles', []); },
  set profiles(v){ LS.set('ta_profiles', v); },
  get active(){ return localStorage.getItem('ta_active') || (this.profiles[0]?.email || ''); },
  set active(v){ localStorage.setItem('ta_active', v); },
  get p(){ return this.profiles.find(x => x.email === this.active) || null; },
  saveProfile(p){
    const arr = this.profiles.filter(x => x.email !== p.email);
    arr.push(p); this.profiles = arr; this.active = p.email;
  },
  get allE(){ return LS.get('ta_entries', []); },
  set allE(v){ LS.set('ta_entries', v); },
  get e(){ return this.allE.filter(x => x.email === this.active); },
  get allV(){ return LS.get('ta_visits', []); },
  set allV(v){ LS.set('ta_visits', v); },
  get v(){ return this.allV.filter(x => x.email === this.active); },
};

const $  = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const ADMIN = 'arulece05@gmail.com';   // super-admin: switch officers / manage users / view PINs
// Sub-admin = a "profile controller": a normal user who may ALSO create new officers + PINs,
// but has no other admin power and cannot view other users' PINs.
const isSuperAdmin = () => DB.active===ADMIN;
const isSubAdmin   = () => !!(DB.p && DB.p.is_sub_admin);
const canManageProfiles = () => isSuperAdmin() || isSubAdmin();

/* =========================================================
   SUPABASE CLOUD LAYER (optional, gated by config.USE_AUTH)
   When enabled: login uses Supabase Auth, data syncs to the
   ta_* tables. When disabled/offline: app stays localStorage.
   ========================================================= */
let _sb=null;
function sbClient(){
  if(_sb) return _sb;
  const c=window.TA_CONFIG||{};
  if(window.supabase && c.SUPABASE_URL && c.SUPABASE_ANON_KEY && !/YOUR-/.test(c.SUPABASE_URL))
    _sb=window.supabase.createClient(c.SUPABASE_URL, c.SUPABASE_ANON_KEY, {auth:{persistSession:true, storageKey:'ta_sb_auth'}});
  return _sb;
}
const sbOn = () => !!(window.TA_CONFIG && window.TA_CONFIG.USE_AUTH) && !!sbClient();
const pinToPass = pin => pin + 'Aa#tadiary';   // internal password derived from the PIN (never shown)

/* row <-> app-object converters */
const rowToEntry = r => ({id:r.id,email:r.email,today:r.today||'',leaveType:r.leave_type||'',officeFrom:r.office_from||'',officeTo:r.office_to||'',
  fromDate:r.from_date||'',fromTime:r.from_time?String(r.from_time).slice(0,5):'',toDate:r.to_date||'',toTime:r.to_time?String(r.to_time).slice(0,5):'',
  mode:r.mode||'',distance:+r.distance||0,fare:+r.fare||0,days:+r.days||0,trip:+r.trip||0,completed:r.completed||'',
  diaryDetail:r.diary_detail||'',diaryShort:r.diary_short||'',taShort:r.ta_short||'',purpose:r.purpose||''});
const entryToRow = e => ({id:e.id,email:e.email,today:e.today||'',leave_type:e.leaveType||'',office_from:e.officeFrom||'',office_to:e.officeTo||'',
  from_date:e.fromDate||null,from_time:e.fromTime||null,to_date:e.toDate||null,to_time:e.toTime||null,mode:e.mode||'',
  distance:+e.distance||0,fare:+e.fare||0,days:+e.days||0,trip:parseInt(e.trip)||0,completed:e.completed||'',
  diary_detail:e.diaryDetail||'',diary_short:e.diaryShort||'',ta_short:e.taShort||'',purpose:e.purpose||''});
const rowToVisit = r => ({id:r.id,email:r.email,date:r.date||'',office:r.office||'',pincode:r.pincode||'',ref:r.ref||'',hw:r.hw||[],sw:r.sw||[],
  aptDtr:r.apt_dtr||'',boBal:r.bo_bal||'',disc:r.disc||'',purpose:r.purpose||'',result:r.result||''});
const visitToRow = v => ({id:v.id,email:v.email,date:v.date||null,office:v.office||'',pincode:v.pincode||'',ref:v.ref||'',hw:v.hw||[],sw:v.sw||[],
  apt_dtr:v.aptDtr||'',bo_bal:v.boBal||'',disc:v.disc||'',purpose:v.purpose||'',result:v.result||''});
const rowToProfile = r => ({email:r.email,name:r.name||'',desg:r.designation||'',basic:r.basic||'',parent:r.parent_office||'',pincode:r.pincode||'',
  daily:+r.daily_ta_fare||0,mileage:+r.mileage_fare||0,maxBike:+r.max_bike||0,submitTo:r.submit_to||'',every:r.submit_every||'Fortnight',
  pin:r.pin||'',is_admin:!!r.is_admin,is_sub_admin:!!r.is_sub_admin,is_blocked:!!r.is_blocked,settings:(r.settings&&typeof r.settings==='object')?r.settings:null});
async function sbSetProfilePin(email,pin){ const c=sbClient(); if(!sbOn()) return; try{ await c.from('ta_profiles').update({pin}).eq('email',email); }catch(e){ console.warn('pin sync',e.message); } }
const profileToRow = p => ({email:p.email,name:p.name||'',designation:p.desg||'',basic:p.basic||'',parent_office:p.parent||'',pincode:p.pincode||'',
  daily_ta_fare:+p.daily||0,mileage_fare:+p.mileage||0,max_bike:+p.maxBike||0,submit_to:p.submitTo||'',submit_every:p.every||'Fortnight'});

/* Fetch every row of a table, paging past Supabase's 1000-row-per-request cap.
   Without this, tables larger than 1000 rows (entries, routes, …) load only
   partially, so recent entries silently go missing from the app. */
async function sbSelectAll(table, orderCol){
  const c=sbClient(); const size=1000;
  const page=(from, count)=>{
    let q=c.from(table).select('*', count?{count:'exact'}:undefined).range(from, from+size-1);
    if(orderCol) q=q.order(orderCol,{ascending:true});
    return q;
  };
  // First page also returns the total row count, so the remaining pages can be
  // fetched all at once instead of one after another.
  const first = await page(0, true);
  if(first.error) throw first.error;
  const out=[...(first.data||[])];
  const total = first.count ?? out.length;
  if(out.length<size || total<=size) return out;
  const rest=[];
  for(let from=size; from<total; from+=size) rest.push(page(from,false));
  for(const r of await Promise.all(rest)){ if(r.error) throw r.error; out.push(...(r.data||[])); }
  return out;
}

/* pull this user's data (RLS returns own rows, or all for admin) + shared tables into the local cache */
async function sbPull(){
  const c=sbClient(); if(!c) return;
  try{
    const [offs, rts, profs, ents, vis] = await Promise.all([
      sbSelectAll('ta_offices','name'), sbSelectAll('ta_routes','office_from'),
      sbSelectAll('ta_profiles','email'), sbSelectAll('ta_entries','id'), sbSelectAll('ta_visits','id')
    ]);
    { const m={}; offs.forEach(o=>m[(o.name||'').toLowerCase()]=o.pincode); (window.TA_SEED=window.TA_SEED||{}).officePins=m; }
    { const m={}; rts.forEach(r=>m[(r.office_from||'').toLowerCase()+'||'+(r.office_to||'').toLowerCase()]={d:+r.distance||0,f:+r.fare||0}); (window.TA_SEED=window.TA_SEED||{}).routes=m; }
    if(profs.length){ DB.profiles = profs.map(rowToProfile); hydrateSettingsFromProfiles(); }
    // Edits made while this download was running (background sync after a fast
    // login) must not be overwritten by the slightly older server copy.
    DB.allE = mergeLocalEdits(ents.map(rowToEntry), DB.allE, syncEdits.e);
    DB.allV = mergeLocalEdits(vis.map(rowToVisit), DB.allV, syncEdits.v);
    return true;
  }catch(e){ console.warn('sbPull failed (using cached data):', e.message); return false; }
  finally{ syncEdits.e.clear(); syncEdits.v.clear(); }
}
// ids saved (true) or deleted (false) while a pull is in flight
const syncEdits={ e:new Map(), v:new Map() };
function mergeLocalEdits(server, local, edits){
  if(!edits.size) return server;
  const byId=new Map(local.map(x=>[x.id,x]));
  const out=server.filter(x=>!edits.has(x.id));
  edits.forEach((saved,id)=>{ if(saved && byId.has(id)) out.push(byId.get(id)); });
  return out;
}
function markSynced(email){ const m=LS.get('ta_synced',{}); m[email]=Date.now(); LS.set('ta_synced',m); }
// Refresh the local copy after a fast login, then redraw whatever screen is open.
let bgSyncing=false;
async function sbBackgroundSync(email){
  if(bgSyncing) return; bgSyncing=true;
  try{
    const ok=await sbPull();
    if(!ok || DB.active!==email) return;
    markSynced(email);
    renderHeader();
    if(typeof curView!=='undefined'){
      if(curView==='home') renderHome();
      else if(curView==='month') renderMonth();
      else if(curView==='visit') renderVisits();
      else if(curView==='reports') renderReportSummary();
      // the entry form is left alone so nothing being typed is disturbed
    }
  } finally { bgSyncing=false; }
}
/* best-effort writes */
async function sbUpsertEntry(e){ const c=sbClient(); if(!sbOn()) return; if(bgSyncing) syncEdits.e.set(e.id,true); try{ await c.from('ta_entries').upsert(entryToRow(e)); }catch(err){ console.warn('entry sync',err.message); } }
async function sbDeleteEntry(id){ const c=sbClient(); if(!sbOn()) return; if(bgSyncing) syncEdits.e.set(id,false); try{ await c.from('ta_entries').delete().eq('id',id); }catch(err){} }
async function sbUpsertVisit(v){ const c=sbClient(); if(!sbOn()) return; if(bgSyncing) syncEdits.v.set(v.id,true); try{ await c.from('ta_visits').upsert(visitToRow(v)); }catch(err){ console.warn('visit sync',err.message); } }
async function sbDeleteVisit(id){ const c=sbClient(); if(!sbOn()) return; if(bgSyncing) syncEdits.v.set(id,false); try{ await c.from('ta_visits').delete().eq('id',id); }catch(err){} }
async function sbUpsertProfile(p){ const c=sbClient(); if(!sbOn()) return; try{ await c.from('ta_profiles').upsert(profileToRow(p)); }catch(err){ console.warn('profile sync',err.message); } }
// Per-user settings live on the officer's ta_profiles row (jsonb `settings`) so they
// follow the user to any browser/device instead of being stuck in one browser's localStorage.
async function sbSaveSettings(email,settings){ const c=sbClient(); if(!sbOn()) return; try{ await c.from('ta_profiles').update({settings}).eq('email',email); }catch(err){ console.warn('settings sync',err.message); } }
// Copy cloud settings into the local cache so userSettings()/applyFont() read them.
function hydrateSettingsFromProfiles(){
  const all = LS.get('ta_user_settings', {}); let changed=false;
  DB.profiles.forEach(p=>{ if(p.settings && typeof p.settings==='object'){ all[p.email]={ ...SETTINGS_DEFAULTS, ...p.settings }; changed=true; } });
  if(changed) LS.set('ta_user_settings', all);
}
async function sbSetBlocked(email,val){ const c=sbClient(); if(!sbOn()) return; try{ await c.from('ta_profiles').update({is_blocked:val}).eq('email',email); }catch(err){} }
async function sbSetSubAdmin(email,val){ const c=sbClient(); if(!sbOn()) return; try{ await c.from('ta_profiles').update({is_sub_admin:val}).eq('email',email); }catch(err){ console.warn('sub_admin sync',err.message); } }
// Create a Supabase Auth login for a new officer WITHOUT disturbing the current
// session — uses a throwaway client that persists nothing. Needs "Confirm email"
// OFF and email signups enabled in the Supabase project.
async function sbCreateLogin(email,pin){
  const c=window.TA_CONFIG||{};
  if(!(window.supabase && c.SUPABASE_URL && c.SUPABASE_ANON_KEY)) return {ok:false,msg:'cloud mode is off'};
  try{
    const tmp=window.supabase.createClient(c.SUPABASE_URL,c.SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const {error}=await tmp.auth.signUp({email,password:pinToPass(pin||'1234')});
    if(error){ if(/registered|already|exists/i.test(error.message)) return {ok:true,existed:true}; return {ok:false,msg:error.message}; }
    return {ok:true};
  }catch(e){ return {ok:false,msg:e.message}; }
}
async function sbDeleteProfile(email){ const c=sbClient(); if(!sbOn()) return; try{ await c.from('ta_profiles').delete().eq('email',email); }catch(err){} }

/* ---------------- PIN / login / access ---------------- */
const getPin = email => (LS.get('ta_pins', {})[email]) || '1234';
const setPin = (email, pin) => { const m = LS.get('ta_pins', {}); m[email] = pin; LS.set('ta_pins', m); };
const isBlocked = email => (LS.get('ta_blocked', [])||[]).includes(email);

function showLogin(){
  $('#emailList').innerHTML = '';   // don't reveal the full email list; suggest only after 4+ chars typed
  $('#loginMsg').classList.remove('err');
  $('#loginMsg').innerHTML='Default PIN is <b>1234</b>. You can change it anytime in Profile.';
  $('#loginView').classList.add('open');
}
// Suggest matching emails only after the officer types the first 4 characters.
$('#loginEmail').addEventListener('input', ()=>{
  const q=$('#loginEmail').value.trim().toLowerCase();
  if(q.length<4){ $('#emailList').innerHTML=''; return; }
  $('#emailList').innerHTML = DB.profiles
    .filter(p=>(p.email||'').toLowerCase().includes(q))
    .map(p=>`<option value="${esc(p.email)}">`).join('');
});
async function doLogin(){
  const email=$('#loginEmail').value.trim().toLowerCase();
  const pin=$('#loginPin').value.trim();
  if(!email||!pin){ loginErr('Enter your email and PIN.'); return; }

  /* ----- Cloud mode: Supabase Auth ----- */
  if(sbOn()){
    loginErr('Signing in…'); $('#loginMsg').classList.remove('err');
    try{
      const { data, error } = await sbClient().auth.signInWithPassword({ email, password: pinToPass(pin) });
      if(error){ loginErr('Incorrect email or PIN. (Default PIN is 1234)'); return; }
      DB.active=email; localStorage.setItem('ta_session',email);
      // Fast path: if this device has already synced this officer's data once,
      // open Home straight away from the local copy and refresh it in the
      // background. First sign-in on a device still waits for the download,
      // otherwise Home would show the bundled sample data.
      const synced = LS.get('ta_synced', {});
      if(synced[email] && DB.p){
        finishLoginUI();
        sbBackgroundSync(email);
      } else {
        loginErr('Loading your data…'); $('#loginMsg').classList.remove('err');
        if(await sbPull()) markSynced(email);
        finishLoginUI();
      }
    }catch(e){ loginErr('Network error — check your connection and try again.'); }
    return;
  }

  /* ----- Local mode (default): per-device PIN ----- */
  const prof=DB.profiles.find(p=>p.email.toLowerCase()===email);
  if(!prof){ loginErr('No profile found for that email.'); return; }
  if(isBlocked(prof.email)){ loginErr('This account has been blocked. Please contact the admin.'); return; }
  if(pin!==getPin(prof.email)){ loginErr('Incorrect PIN. (Default is 1234)'); return; }
  finishLogin(prof.email);
}
function finishLoginUI(){
  $('#loginView').classList.remove('open'); $('#loginPin').value='';
  renderHeader(); go('home'); toast('Welcome, '+(DB.p?.name||''));
  // Admin: nudge once at login if the weekly backup is overdue.
  if(DB.active===ADMIN && backupDue()) setTimeout(openBackupModal, 900);
}
function finishLogin(email){
  DB.active=email; localStorage.setItem('ta_session',email);
  finishLoginUI();
}
function loginErr(m){ const el=$('#loginMsg'); el.textContent=m; el.classList.add('err'); }
function logout(){
  localStorage.removeItem('ta_session');          // end session; data & PINs are kept
  if(sbOn()){ try{ sbClient().auth.signOut(); }catch(e){} }
  ['#menuModal','#settingsModal','#sheet','#userModal'].forEach(s=>$(s)&&$(s).classList.remove('open'));
  $('#loginEmail').value=''; $('#loginPin').value='';
  showLogin();
  const el=$('#loginMsg'); el.classList.remove('err'); el.innerHTML='Signed out. Enter your email and PIN to sign in.';
}

/* ---------------- date / time helpers ---------------- */
const todayISO = () => new Date().toLocaleDateString('en-CA');   // local YYYY-MM-DD (avoids UTC off-by-one before ~5:30am IST)
function fmtDate(iso){ if(!iso) return ''; const [y,m,d]=iso.split('-'); return `${d}/${m}/${y}`; }
function weekday(iso){ if(!iso) return ''; return new Date(iso+'T00:00').toLocaleDateString('en-US',{weekday:'long'}); }
function addDays(iso,n){ const [y,m,d]=iso.split('-').map(Number); const dt=new Date(Date.UTC(y,m-1,d)); dt.setUTCDate(dt.getUTCDate()+n); return dt.toISOString().slice(0,10); }
function fmtTime(t){ if(!t) return ''; const [h,m]=t.split(':'); let hh=+h; const ap=hh>=12?'PM':'AM'; hh=hh%12||12; return `${hh}:${m} ${ap}`; }
function fmtTime24(t){ if(!t) return ''; const [h,m]=t.split(':'); return `${(''+h).padStart(2,'0')}:${(''+(m||'00')).padStart(2,'0')}`; }  // railway time
const MON=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const MONF=['January','February','March','April','May','June','July','August','September','October','November','December'];

/* APT office directory (name → pincode) from seed */
function officePin(name){
  if(!name) return '';
  const key=name.trim().toLowerCase();
  const dir=(window.TA_SEED&&window.TA_SEED.officePins)||{};
  if(dir[key]) return dir[key];
  const v=DB.allV.find(x=>(x.office||'').trim().toLowerCase()===key && x.pincode);
  return v?v.pincode:'';
}
/* route (from||to) → {d,f} from seed Office sheet + all entries */
function routeDF(from,to){
  const k=(from||'').trim().toLowerCase()+'||'+(to||'').trim().toLowerCase();
  const r=(window.TA_SEED&&window.TA_SEED.routes)||{};
  return r[k]||null;
}

const isLeave = t => (t||'').startsWith('Leave');
const isField = t => t==='Outside';
const isOffice= t => t==='Parent_Office';

/* Govt DA-day fraction from hours away: <6h→0.3, 6-12h→0.7, >12h→1.0 */
function daFraction(hours){
  if(hours<=0) return 0;
  if(hours<6) return 0.3;
  if(hours<=12) return 0.7;
  return 1.0;
}
function tripHours(fromDate,fromTime,toDate,toTime){
  if(!fromTime||!toTime) return 0;
  const a=new Date(`${fromDate}T${fromTime}`), b=new Date(`${toDate||fromDate}T${toTime}`);
  return (b-a)/36e5;
}

/* sort a list of entries chronologically */
function sortEntries(list){
  return list.slice().sort((a,b)=>{
    const ka=(a.fromDate||'')+(a.fromTime||'0')+a.id, kb=(b.fromDate||'')+(b.fromTime||'0')+b.id;
    return ka<kb?-1:ka>kb?1:0;
  });
}

/* =========================================================
   ENTRY LOGIC ENGINE (AppSheet Main formulas)
   ========================================================= */
function computeContext(){
  const p = DB.p || {};
  const parent = p.parent || 'Parent Office';

  // --- next date: the day AFTER the latest day the officer actually recorded activity.
  // We anchor on the latest From_Date (the day an entry started) — NOT the max To_Date —
  // because a stray/oversized To-date on some earlier entry would otherwise push the next
  // date weeks ahead (e.g. a same-day trip saved with a leftover To-date from a default).
  // Anchoring on From_Date is also delete-safe: removing any row simply recomputes the max.
  const allList = sortEntries(DB.e);
  const lastAll = allList[allList.length - 1];
  // For a brand-new user (no entries yet) leave the next date blank so they pick their own.
  let fromDate = '', maxFrom = '';
  if (lastAll){
    maxFrom = allList.reduce((mx,e)=>{ const d=e.fromDate||''; return d>mx?d:mx; }, '');
    // A genuine multi-day tour that STARTED on that latest day may end later — honour its
    // To-date so the next date clears the tour. A same-day timed trip (has both From & To
    // time) always ends the same day, so its date is From_Date even if a bad To-date lingers.
    let endDate = maxFrom;
    DB.e.forEach(e=>{ if((e.fromDate||'')!==maxFrom) return;
      const td = (e.fromTime && e.toTime) ? (e.fromDate||'') : (e.toDate||e.fromDate||'');
      if(td>endDate) endDate=td; });
    // Stay on the latest day only while its final leg is still on tour (return pending).
    const legsOnLast = sortEntries(DB.e.filter(e => isField(e.today) && (e.fromDate||'')===maxFrom));
    const lastLegOnLast = legsOnLast[legsOnLast.length-1];
    const openTripOnLast = !!(lastLegOnLast && lastLegOnLast.completed!=='Yes');
    fromDate = openTripOnLast ? maxFrom : addDays(endDate,1);
  }
  const lastAllCompleted = !lastAll || lastAll.completed === 'Yes';

  // --- trip context: based only on office/outside entries ---
  const list = sortEntries(DB.e.filter(e => isField(e.today) || isOffice(e.today)));
  const last = list[list.length - 1];
  const lastCompleted = !last || last.completed === 'Yes';
  const tripType = lastCompleted ? 'Start' : 'Return';
  const completedTrips = new Set(list.filter(e=>e.completed==='Yes').map(e=>e.trip)).size;
  const tripNumber = completedTrips + 1;
  const ongoing = !lastCompleted && last;
  const officeFrom = ongoing ? (last.officeTo || parent) : parent;

  let autoToday = '';
  if (ongoing && isField(last.today)) autoToday='Outside';
  else if (weekday(fromDate)==='Sunday') autoToday='Holiday';
  return { parent, last, lastAll, lastCompleted, lastAllCompleted, tripType, tripNumber, ongoing, officeFrom, fromDate, autoToday };
}

/* =========================================================
   NAVIGATION
   ========================================================= */
let editingId = null;
// Scroll memory: when you leave Home / Month for the entry form (Edit, ＋),
// remember where you were and land back on the same spot when you return.
let curView='home', returnView=null;
const scrollMemo={};
function go(view){
  if(view==='visit' && !visitOn(DB.active)) view='home';   // Visit is optional / off by default
  const from=curView;
  if(from!==view) scrollMemo[from]=window.scrollY;
  if(view==='entry' && (from==='home'||from==='month')) returnView=from;
  const restore = (from==='entry' && view===returnView) ? (scrollMemo[view]||0) : 0;
  if(from==='entry' && view!=='entry') returnView=null;
  curView=view;
  $$('.view').forEach(v=>v.classList.remove('active'));
  $('#view-'+view).classList.add('active');
  $$('.tab').forEach(t=>t.classList.toggle('active', t.dataset.view===view));
  window.scrollTo(0,0);
  if(view==='home') renderHome();
  if(view==='entry'){ if(!editingId) resetEntryForm(); animateEntryFields(); }
  if(view==='reports') renderReportSummary();
  if(view==='visit') renderVisits();
  if(view==='profile') loadProfileForm();
  if(view==='month') renderMonth();
  // back from the entry form → put the list where it was (after it has been rendered)
  if(restore){ window.scrollTo(0,restore); setTimeout(()=>{ if(curView===view && window.scrollY<restore-5) window.scrollTo(0,restore); },60); }
}
let forceDate=null;   // when adding an entry for a specific date (from Month view)
$$('.tab, .quick-btn').forEach(t=>t.addEventListener('click',()=>{
  const v=t.dataset.view; if(!v) return;
  if(v==='entry'){ editingId=null; go('entry'); } else go(v);
}));

/* =========================================================
   HEADER / USER SWITCH
   ========================================================= */
function initials(name){ return (name||'?').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase()||'?'; }

/* ----- Per-user settings (font, Visit toggle, entry auto-fill). Each officer
   keeps their own; stored on the device keyed by email. ----- */
const SETTINGS_DEFAULTS = { font:"'Times New Roman', serif", size:'12px',
  visit:false, autofillTime:false, autofillMode:false, stickyMode:false,
  showDiary:true, autofillTaShort:false, autoTaFromDetail:false, timeSource:'own',
  taFormat:'1', lang:'en' };
function userSettings(email){
  const all = LS.get('ta_user_settings', {});
  let s = all[email];
  if(!s){ // one-time migration from the older per-device / per-user keys
    const oldFont = LS.get('ta_settings', null);
    const oldVisit = !!(LS.get('ta_visit_on', {})[email]);
    s = {}; if(oldFont){ s.font=oldFont.font; s.size=oldFont.size; } if(oldVisit) s.visit=true;
  }
  return { ...SETTINGS_DEFAULTS, ...s };
}
function setUserSetting(email, key, val){
  const all = LS.get('ta_user_settings', {});
  all[email] = { ...SETTINGS_DEFAULTS, ...userSettings(email), [key]:val };
  LS.set('ta_user_settings', all);
  sbSaveSettings(email, all[email]);   // persist to the cloud so it follows the user across browsers
}
const visitOn = email => userSettings(email).visit;

/* ---- Language (English / Tamil) for the app UI. Reports, stored mode/period
   values and user data stay in their original form; only the on-screen chrome
   is translated. Strings are keyed by their English text. ---- */
let CURRENT_LANG = 'en';
const I18N = { ta: {
  // Login
  "Travelling Allowance & Tour Diary":"பயணப்படி & சுற்றுப்பயண நாட்குறிப்பு",
  "Email / User ID":"மின்னஞ்சல் / பயனர் ID","PIN":"PIN","Sign in":"உள்நுழை",
  // Header / nav
  "Tap to switch officer ▾":"அலுவலரை மாற்ற தட்டவும் ▾",
  "Home":"முகப்பு","Reports":"அறிக்கைகள்","Visit":"வருகை","Profile":"சுயவிவரம்",
  // Home
  "This month":"இந்த மாதம்","At HQ":"தலைமையகத்தில்","On tour":"சுற்றுப்பயணத்தில்",
  "Estimated travelling allowance":"மதிப்பிடப்பட்ட பயணப்படி",
  "Next diary entry":"அடுத்த நாட்குறிப்பு பதிவு","New":"புதியது","TA Bill":"TA பில்",
  "Month":"மாதம்","Diary":"நாட்குறிப்பு",
  "Search by date or office name":"தேதி அல்லது அலுவலகப் பெயரால் தேடுக",
  "All":"அனைத்தும்","Tour":"சுற்றுப்பயணம்","Office":"அலுவலகம்","Leave":"விடுப்பு",
  "First entry":"முதல் பதிவு","Pick your own date to start":"தொடங்க உங்கள் தேதியைத் தேர்வுசெய்யவும்",
  "Entries":"பதிவுகள்","Bike km":"பைக் கி.மீ","DA days":"DA நாட்கள்","Fare":"கட்டணம்",
  "km left":"கி.மீ மீதம்","Limit reached":"வரம்பு எட்டியது","Over limit by":"வரம்பை மீறியது",
  "Setup":"அமைவு","Trip":"பயணம்","Start Trip":"பயணம் தொடங்கு","Continue Trip":"பயணம் தொடர்","Return":"திரும்புதல்","Sunday — Holiday":"ஞாயிறு — விடுமுறை",
  // Entry form
  "New daily entry":"புதிய தினசரி பதிவு","Edit entry":"பதிவைத் திருத்து","Today's work":"இன்றைய பணி",
  "🏢 Office":"🏢 அலுவலகம்","🛵 Outside":"🛵 வெளியில்","🌿 Holiday":"🌿 விடுமுறை","🏖️ Leave":"🏖️ விடுப்பு",
  "Leave type":"விடுப்பு வகை","From Office/Place":"இருந்து அலுவலகம்/இடம்","To Office/Place":"செல்லும் அலுவலகம்/இடம்",
  "At Office":"அலுவலகத்தில்","Date":"தேதி","From date":"தொடக்க தேதி","To date":"இறுதி தேதி",
  "From time":"தொடங்கும் நேரம்","To time":"முடியும் நேரம்","Started date":"தொடங்கிய தேதி","Started time":"தொடங்கிய நேரம்",
  "Reached date":"சேர்ந்த தேதி","Reached time":"சேர்ந்த நேரம்",
  "Started":"தொடங்கியது","Reached":"சேர்ந்தது","Time":"நேரம்",
  "Mode":"போக்குவரத்து முறை","— select —":"— தேர்வு —","Other (type)…":"மற்றவை (தட்டச்சு)…",
  "Distance (km)":"தூரம் (கி.மீ)","Fare (₹)":"கட்டணம் (₹)",
  "Diary detail text":"நாட்குறிப்பு விவர உரை","Nature of work":"பணியின் தன்மை","Note (optional)":"குறிப்பு (விருப்பம்)",
  "Diary short text":"நாட்குறிப்பு சுருக்க உரை","TA short text":"TA சுருக்க உரை",
  "Trip completed?":"பயணம் முடிந்ததா?","No — still on tour":"இல்லை — இன்னும் சுற்றுப்பயணத்தில்","Yes — returned to HQ":"ஆம் — தலைமையகம் திரும்பியது",
  "Days (DA)":"நாட்கள் (DA)","Cancel":"ரத்து","Delete":"நீக்கு","Save entry":"பதிவை சேமி",
  // Month
  "Day by day":"நாள் வாரியாக","Tap a missing day to add":"விடுபட்ட நாளைச் சேர்க்க தட்டவும்",
  // Reports
  "From date":"தொடக்க தேதி","This fortnight":"இந்த பட்சம்","TA Bill (Tour)":"TA பில் (சுற்றுப்பயணம்)",
  "GAR-14A + food certificate":"GAR-14A + உணவு சான்று","Tour Diary":"சுற்றுப்பயண நாட்குறிப்பு",
  "Fortnightly diary of journeys":"பயணங்களின் பட்ச நாட்குறிப்பு","Visit Report":"வருகை அறிக்கை",
  "Word / Excel → APT Excel":"Word / Excel → APT Excel","Convert a Word or Excel journey table for APT upload":"Word / Excel பயண அட்டவணையை APT பதிவேற்றத்திற்கு மாற்று",
  "Select all shown":"காட்டப்பட்டவை அனைத்தும்","Clear":"அழி","🗑 Delete selected":"🗑 தேர்ந்தவற்றை நீக்கு",
  "Office hardware / software status":"அலுவலக வன்பொருள் / மென்பொருள் நிலை",
  // Visit form
  "Office Visit Report":"அலுவலக வருகை அறிக்கை","Office visited":"பார்வையிட்ட அலுவலகம்","Pincode":"பின்கோடு",
  "Visited on":"வருகை தேதி","Reference (if any)":"குறிப்பு (ஏதேனும்)","Hardware":"வன்பொருள்","Software":"மென்பொருள்",
  "Balance in APT and DTR":"APT மற்றும் DTR இருப்பு","BO Balance in DTR (Manual Daily A/c)":"DTR இல் BO இருப்பு (கையேடு தினசரி கணக்கு)",
  "Any other discrepancies":"வேறு ஏதேனும் முரண்பாடுகள்","Purpose of visit":"வருகையின் நோக்கம்","Result":"முடிவு",
  "Save & preview":"சேமித்து முன்னோட்டம்","Saved visit reports":"சேமித்த வருகை அறிக்கைகள்",
  // Profile
  "Name":"பெயர்","Designation":"பதவி","Basic pay":"அடிப்படை ஊதியம்","Parent office (HQ)":"தலைமை அலுவலகம் (HQ)",
  "HQ pincode":"HQ பின்கோடு","Daily DA fare (₹/day)":"தினசரி DA (₹/நாள்)","Mileage fare (₹/km)":"மைலேஜ் கட்டணம் (₹/கி.மீ)",
  "Max bike distance (km)":"அதிகபட்ச பைக் தூரம் (கி.மீ)","Diary submitted every":"நாட்குறிப்பு சமர்ப்பிப்பு காலம்",
  "Diary submitted to":"நாட்குறிப்பு சமர்ப்பிக்கப்படும் இடம்","Login PIN for a NEW officer":"புதிய அலுவலருக்கான உள்நுழைவு PIN",
  "＋ New officer":"＋ புதிய அலுவலர்","Save profile":"சுயவிவரத்தை சேமி","🔒 Change PIN":"🔒 PIN மாற்று",
  "New PIN (4–8 digits)":"புதிய PIN (4–8 இலக்கங்கள்)","Confirm new PIN":"புதிய PIN உறுதிப்படுத்து","Update PIN":"PIN புதுப்பி",
  // Report sheet
  "Report":"அறிக்கை","📤 Share":"📤 பகிர்","🖨 Print":"🖨 அச்சிடு",
  // User modal
  "Switch officer":"அலுவலரை மாற்று","Close":"மூடு",
  // Settings modal
  "Settings":"அமைப்புகள்","Language":"மொழி","English":"English","தமிழ் (Tamil)":"தமிழ் (Tamil)",
  "Report font style":"அறிக்கை எழுத்துரு பாணி","Report font size":"அறிக்கை எழுத்துரு அளவு",
  "TA Bill format":"TA பில் வடிவம்","Enable Office Visit Report":"அலுவலக வருகை அறிக்கையை இயக்கு",
  "Entry auto-fill":"பதிவு தானியங்கி நிரப்பல்","Copy From / To times from":"தொடக்க/இறுதி நேரங்களை இதிலிருந்து நகலெடு",
  "My own entries only":"எனது பதிவுகள் மட்டும்","All users' entries":"அனைத்து பயனர்களின் பதிவுகள்",
  "Auto-fill From / To time from last similar trip":"கடந்த ஒத்த பயணத்திலிருந்து தொடக்க/இறுதி நேரத்தை தானாக நிரப்பு",
  "Auto-fill Mode from last similar trip":"கடந்த ஒத்த பயணத்திலிருந்து போக்குவரத்து முறையை தானாக நிரப்பு",
  "Repeat the same date’s mode":"அதே தேதியின் போக்குவரத்து முறையை மீண்டும் பயன்படுத்து",
  "Auto-fill TA short text from previous date":"முந்தைய தேதியிலிருந்து TA சுருக்க உரையை தானாக நிரப்பு",
  "Make TA short text from Diary detail":"நாட்குறிப்பு விவரத்திலிருந்து TA சுருக்க உரையை உருவாக்கு",
  "Diary fields needed":"நாட்குறிப்பு புலங்கள் தேவை",
  "Change PIN":"PIN மாற்று","🚪 Logout":"🚪 வெளியேறு",
  // Menu modal
  "Menu":"பட்டி","⚙️ Settings (font, PIN, admin)":"⚙️ அமைப்புகள் (எழுத்துரு, PIN, நிர்வாகம்)",
  "⬇️ Export backup (JSON)":"⬇️ காப்புப்பிரதி ஏற்றுமதி (JSON)","📊 Export all data to Excel":"📊 அனைத்து தரவையும் Excel இல் ஏற்றுமதி",
  "⬆️ Import backup (JSON)":"⬆️ காப்புப்பிரதி இறக்குமதி (JSON)","🔄 Reload sample data (from Excel)":"🔄 மாதிரி தரவை மீளேற்று (Excel)",
  "🗑️ Clear all data":"🗑️ அனைத்து தரவையும் அழி",
  // Backup modal
  "🔔 Weekly backup":"🔔 வாராந்திர காப்புப்பிரதி","Remind me later":"பின்னர் நினைவூட்டு"
}};
// Translate one English string to the active language (falls back to English).
function t(s){ return (CURRENT_LANG==='ta' && I18N.ta[s]) ? I18N.ta[s] : s; }
// Apply the active language to every tagged element. data-i18n = textContent,
// data-i18n-ph = placeholder. The English text is the key, so switching back to
// English just restores the key.
function applyLang(lang){
  CURRENT_LANG = (lang==='ta') ? 'ta' : 'en';
  const map = CURRENT_LANG==='ta' ? I18N.ta : null;
  document.querySelectorAll('[data-i18n]').forEach(el=>{
    const key = el.getAttribute('data-i18n');
    el.textContent = (map && map[key]) ? map[key] : key;
  });
  document.querySelectorAll('[data-i18n-ph]').forEach(el=>{
    const key = el.getAttribute('data-i18n-ph');
    el.setAttribute('placeholder', (map && map[key]) ? map[key] : key);
  });
  document.documentElement.setAttribute('lang', CURRENT_LANG);
}
function applyVisitVisibility(){
  const on = visitOn(DB.active);
  ['#tabVisit','#qVisit','[data-r="visit"]'].forEach(s=>{ const el=$(s); if(el) el.style.display = on?'':'none'; });
  const q=$('#homeQuick'); if(q) q.classList.toggle('quick4', on);   // 4 cols with Visit, 3 without
  if(!on && $('#view-visit').classList.contains('active')) go('home');
}

function renderHeader(){
  const p=DB.p;
  const admin = DB.active===ADMIN;
  $('#avatar').textContent = initials(p?.name);
  $('#userName').textContent = p?.name || 'TA Diary';
  $('#userDesg').textContent = p ? ((p.desg||'Officer') + (admin?' ▾':'')) : 'Not signed in';
  applyFont();               // per-user report font
  applyLang(userSettings(DB.active).lang);   // per-user UI language
  applyVisitVisibility();
  refreshBackupBell();       // weekly backup reminder (admin)
}
$('#btnUser').onclick=()=>{
  if(DB.active!==ADMIN){ toast('Only the admin can switch officers'); return; }
  const list=$('#userList');
  const ps=DB.profiles.slice().sort((a,b)=>a.name.localeCompare(b.name));
  list.innerHTML = ps.length ? ps.map(p=>`
    <button class="user-row ${p.email===DB.active?'active':''}" data-email="${esc(p.email)}">
      <span class="avatar">${esc(initials(p.name))}</span>
      <span><span class="ur-name">${esc(p.name)}</span><br><span class="ur-desg">${esc(p.desg||'')}</span></span>
    </button>`).join('') : '<div class="empty">No officers yet. Add one in Profile.</div>';
  $$('#userList .user-row').forEach(b=>b.onclick=()=>{
    DB.active=b.dataset.email; $('#userModal').classList.remove('open');
    renderHeader(); go('home'); toast('Switched to '+(DB.p?.name||''));
  });
  $('#userModal').classList.add('open');
};
$('#userClose').onclick=()=>$('#userModal').classList.remove('open');

/* =========================================================
   HOME
   ========================================================= */
let homeFilter='all';
const homeSel=new Set(); let homeShown=[];   // Diary multi-select (ids ticked / ids currently listed)
// The Home summary covers the month of the latest date entered (the current month for a new user),
// so it does not show an empty ₹0 card when the diary has not reached this month yet.
function summaryMonth(){ const last=DB.e.reduce((mx,e)=>(e.fromDate||'')>mx?e.fromDate:mx,''); return (last||todayISO()).slice(0,7); }
function monthEntries(){ const ym=summaryMonth(); return DB.e.filter(e=>(e.fromDate||'').slice(0,7)===ym); }
// Mileage (km) of a journey: its distance when travelled by bike, else 0.
const mileageKm=e=>String(e.mode||'').trim().toLowerCase()==='bike'?(+e.distance||0):0;
function taOf(list, p){
  const es=list.filter(e=>isField(e.today));
  const bikeDist=es.reduce((s,e)=>s+mileageKm(e),0);   // sum of the Mileage column
  const fare=es.filter(e=>['Bus','Train'].includes(e.mode)).reduce((s,e)=>s+(+e.fare||0),0);
  const autoFare=es.filter(e=>e.mode==='Auto').reduce((s,e)=>s+(+e.fare||0),0);
  const days=es.reduce((s,e)=>s+(+e.days||0),0);
  const daily=days*(+p?.daily||0);
  const distRef=(p?.maxBike>0)?Math.min(bikeDist,p.maxBike):bikeDist;
  const mileage=distRef*(+p?.mileage||0);
  const amount=fare+autoFare+daily+mileage;
  return {es,bikeDist,fare,autoFare,days,daily,distRef,mileage,amount};
}
function renderNextCard(){
  const card=$('#nextEntry'); if(!card) return;
  if(!DB.p){ card.style.display='none'; return; }
  card.style.display='flex';
  const ctx=computeContext();
  const d=ctx.fromDate;                     // last entered date + 1 (per user)
  if(!d){                                   // brand-new user: no entries yet — let them pick a date
    $('#ncMon').textContent='—';
    $('#ncNum').textContent='＋';
    $('#ncDay').textContent=t('First entry');
    $('#ncNote').textContent=t('Pick your own date to start');
    return;
  }
  const [y,mo,da]=d.split('-');
  $('#ncMon').textContent=MON[+mo-1];
  $('#ncNum').textContent=+da;
  $('#ncDay').textContent=weekday(d);
  let note=fmtDate(d);
  if(ctx.ongoing) note+=` · ${t('Continue Trip')} ${ctx.tripNumber} (${t('Return')})`;
  else if(weekday(d)==='Sunday') note+=` · ${t('Sunday — Holiday')}`;
  else note+=` · ${t('Start Trip')} ${ctx.tripNumber}`;
  $('#ncNote').textContent=note;
}
$('#nextEntry').onclick=()=>{ if(!DB.p) return; editingId=null; go('entry'); };

function renderHome(){
  renderHeader();
  renderNextCard();
  const p=DB.p;
  const ctx=computeContext();
  const L = s => (CURRENT_LANG==='ta' && I18N.ta[s]) ? I18N.ta[s] : s;   // local: global t() is shadowed below
  $('#balStatus').textContent = !p ? L('Setup') : ctx.ongoing ? (L('On tour')+' · '+L('Trip')+' '+ctx.tripNumber) : L('At HQ');
  const t=taOf(monthEntries(), p);
  $('#balPeriod').textContent = new Date(summaryMonth()+'-01T00:00').toLocaleDateString('en-US',{month:'long',year:'numeric'});
  animateAmount(t.amount);
  const stats=$('#balStats'), statsHtml=`
    ${bstat(monthEntries().length,L('Entries'))}
    ${bstat(t.bikeDist.toFixed(0),L('Bike km'))}
    ${bstat(t.days.toFixed(1),L('DA days'))}
    ${bstat('₹'+t.fare.toFixed(0),L('Fare'))}`;
  if(stats.innerHTML!==statsHtml){                  // tiles pop in one by one, only when the numbers change
    stats.innerHTML=statsHtml;
    stats.classList.remove('pop'); void stats.offsetWidth; stats.classList.add('pop');
  }
  renderBikeMeter(t.bikeDist, +p?.maxBike||0, L);

  let items=sortEntries(DB.e).reverse();
  if(homeFilter==='Leave') items=items.filter(e=>isLeave(e.today));
  else if(homeFilter!=='all') items=items.filter(e=>e.today===homeFilter);
  const q=homeSearch.trim().toLowerCase();
  if(q) items=items.filter(e=>entryMatches(e,q));
  const box=$('#entryList');
  const mine=new Set(DB.e.map(e=>e.id)); [...homeSel].forEach(id=>{ if(!mine.has(id)) homeSel.delete(id); });
  homeShown=items.slice(0,120).map(e=>e.id);
  updateSelBar();
  if(!DB.p){ box.innerHTML=`<div class="empty"><div class="big">👤</div>No officer selected.<br>Add your profile to begin.</div>`; return; }
  const head = q ? `<div class="search-count">${items.length} ${items.length===1?'match':'matches'}${items.length>120?' · showing first 120':''}</div>` : '';
  box.innerHTML = head + (items.length ? items.slice(0,120).map(renderEntryCard).join('')
    : q ? `<div class="empty"><div class="big">🔍</div>No entries match “${esc(homeSearch.trim())}”.</div>`
    : `<div class="empty"><div class="big">🗒️</div>No entries yet.<br>Tap ＋ to add your first diary entry.</div>`);
  bindCardActions(box);
}
const bstat=(n,l)=>`<div class="bstat"><div class="bstat-n">${n}</div><div class="bstat-l">${l}</div></div>`;
/* Home card bike meter: the bike rides along the road to covered ÷ max bike km.
   Shown only when the officer has set a Max bike distance. */
function renderBikeMeter(km, max, L){
  const box=$('#bikeMeter'); if(!box) return;
  if(!(max>0)){ box.hidden=true; return; }
  const first=box.hidden; box.hidden=false;
  const pct=Math.min(100, km/max*100), over=km>max, reached=km>=max;
  $('#bmMax').textContent=Math.round(max);
  $('#bmFoot').textContent = over ? `${L('Over limit by')} ${Math.round(km-max)} km`
    : reached ? L('Limit reached') : `${Math.round(max-km)} ${L('km left')}`;
  box.classList.toggle('over', over);
  const key=pct+'|'+Math.round(km);
  if(!first && box._key===key) return;            // nothing moved: leave the bike parked
  const fromKm=first?0:(box._km||0); box._key=key; box._km=km;
  const still=matchMedia('(prefers-reduced-motion:reduce)').matches;
  box.classList.remove('parked','arrived');
  const set=()=>{ $('#bmFill').style.width=pct+'%'; $('#bmBike').style.left=pct+'%'; };
  if(first){ $('#bmFill').style.width='0%'; $('#bmBike').style.left='0%'; requestAnimationFrame(()=>requestAnimationFrame(set)); }
  else set();
  countUp($('#bmCovered'), fromKm, km, still?0:1400);   // km counts up as the bike rides
  clearTimeout(box._park);
  box._park=setTimeout(()=>{                       // bike arrives: wheels and puffs stop
    box.classList.add('parked');
    if(reached){ box.classList.add('arrived'); if(!still) bikeSparkles(box); }   // flag waves + gold burst
  }, still?0:1500);
}
function countUp(el, from, to, dur){
  cancelAnimationFrame(el._raf);
  if(!dur){ el.textContent=Math.round(to); return; }
  const t0=performance.now();
  const step=now=>{ const k=Math.min(1,(now-t0)/dur), e=1-Math.pow(1-k,3);
    el.textContent=Math.round(from+(to-from)*e); if(k<1) el._raf=requestAnimationFrame(step); };
  el._raf=requestAnimationFrame(step);
  clearTimeout(el._end); el._end=setTimeout(()=>{ cancelAnimationFrame(el._raf); el.textContent=Math.round(to); }, dur+50);   // always land on the exact km
}
function bikeSparkles(box){
  const at=box.querySelector('.bm-flag'); if(!at) return;
  for(let i=0;i<10;i++){
    const s=document.createElement('i'); s.className='bm-spark';
    const a=Math.PI*2*i/10+Math.random()*.4, r=18+Math.random()*14;
    s.style.setProperty('--dx',(Math.cos(a)*r).toFixed(1)+'px');
    s.style.setProperty('--dy',(Math.sin(a)*r).toFixed(1)+'px');
    s.style.animationDelay=(Math.random()*.12).toFixed(2)+'s';
    at.appendChild(s); setTimeout(()=>s.remove(), 1100);
  }
}
function animateAmount(target){
  const el=$('#balAmount'); const start=+el.dataset.v||0; const t0=performance.now(); const dur=550;
  el.dataset.v=target;
  function step(now){ const k=Math.min(1,(now-t0)/dur); const val=Math.round(start+(target-start)*(1-Math.pow(1-k,3)));
    el.textContent=val.toLocaleString('en-IN'); if(k<1) requestAnimationFrame(step); }
  requestAnimationFrame(step);
}
function catMeta(e){
  if(isLeave(e.today)) return {ic:'🏖️',cls:'ci-lev',label:e.leaveType || e.today.replace(/^Leave$/,'Leave (CL)')};
  if(e.today==='Holiday') return {ic:'🌿',cls:'ci-hol',label:'Holiday'};
  if(isOffice(e.today)) return {ic:'🏢',cls:'ci-off',label:e.officeFrom||DB.p?.parent||'Parent Office'};
  return {ic:'🛵',cls:'ci-out',label:`${e.officeFrom||'?'} → ${e.officeTo||'?'}`};
}
function renderEntryCard(e){
  const m=catMeta(e);
  const completed=e.completed==='Yes';
  const chip = isField(e.today) ? `<span class="chip ${completed?'ok':'no'}">${completed?'Trip done':'On tour'}</span>` : '';
  const tags=[];
  if(isField(e.today)){
    if(e.trip) tags.push(`<span class="tag">Trip ${e.trip}</span>`);
    if(e.mode) tags.push(`<span class="tag">${esc(e.mode)}</span>`);
    if(+e.distance) tags.push(`<span class="tag km">${e.distance} km</span>`);
    if(+e.fare) tags.push(`<span class="tag fare">₹${e.fare}</span>`);
    if(+e.days) tags.push(`<span class="tag day">${e.days} DA</span>`);
  }
  const time=(e.fromTime||e.toTime)?` · ${fmtTime(e.fromTime)}${e.toTime?(' → '+fmtTime(e.toTime)):''}`:'';
  const sel=homeSel.has(e.id);
  return `<div class="card${sel?' selected':''}">
    <div class="card-top">
      <div class="card-head">
        <label class="card-sel" title="Select"><input type="checkbox" data-sel="${e.id}"${sel?' checked':''} aria-label="Select entry"></label>
        <div class="card-icon ${m.cls}">${m.ic}</div>
        <div style="min-width:0">
          <div class="card-route">${esc(m.label)}</div>
          <div class="card-meta">${fmtDate(e.fromDate)} · ${weekday(e.fromDate)}${time}</div>
        </div>
      </div>${chip}
    </div>
    ${e.purpose?`<div class="card-purpose">${esc(e.purpose)}</div>`:''}
    ${tags.length?`<div class="card-tags">${tags.join('')}</div>`:''}
    <div class="card-actions">
      <button class="mini" data-edit="${e.id}">✏️ Edit</button>
      <button class="mini del" data-del="${e.id}">Delete</button>
    </div>
  </div>`;
}
function bindCardActions(box){
  $$('[data-edit]',box).forEach(b=>b.onclick=()=>{ editingId=b.dataset.edit; go('entry'); loadEntryForm(b.dataset.edit); });
  $$('[data-del]',box).forEach(b=>b.onclick=()=>{
    if(confirm('Delete this entry?')){ DB.allE=DB.allE.filter(e=>e.id!==b.dataset.del); sbDeleteEntry(b.dataset.del); homeSel.delete(b.dataset.del); toast('Entry deleted'); renderHome(); }
  });
  $$('[data-sel]',box).forEach(c=>c.onchange=()=>{
    if(c.checked) homeSel.add(c.dataset.sel); else homeSel.delete(c.dataset.sel);
    c.closest('.card').classList.toggle('selected',c.checked); updateSelBar();
  });
}

/* ---- Diary multi-select → bulk delete. The selection survives search / filter changes;
   "Select all shown" works on the cards currently listed. ---- */
function updateSelBar(){
  const bar=$('#selBar'); if(!bar) return;
  const n=homeSel.size;
  bar.style.display=n?'':'none';
  $('#selCount').textContent=`${n} selected`;
  const all=$('#selAll'), shownSel=homeShown.filter(id=>homeSel.has(id)).length;
  all.checked=homeShown.length>0 && shownSel===homeShown.length;
  all.indeterminate=shownSel>0 && shownSel<homeShown.length;
}
$('#selAll').onchange=e=>{ homeShown.forEach(id=>e.target.checked?homeSel.add(id):homeSel.delete(id)); renderHome(); };
$('#selClear').onclick=()=>{ homeSel.clear(); renderHome(); };
$('#selDelete').onclick=()=>{
  const ids=[...homeSel]; if(!ids.length) return;
  const dates=[...new Set(sortEntries(DB.e.filter(e=>homeSel.has(e.id))).map(e=>fmtDate(e.fromDate)))];
  const word=ids.length===1?'entry':'entries';
  if(!confirm(`Delete ${ids.length} selected ${word}?\n\nDates: ${dates.slice(0,8).join(', ')}${dates.length>8?' …':''}\n\nThis cannot be undone.`)) return;
  const gone=new Set(ids);
  DB.allE=DB.allE.filter(e=>!gone.has(e.id));
  ids.forEach(id=>sbDeleteEntry(id));
  homeSel.clear();
  toast(`${ids.length} ${word} deleted`);
  renderHome();
};
// Diary search: matches dates (02/11/2026, 2/11, 02-11-2026, 2026-11-02, Monday, Nov)
// and office / place names, plus purpose and leave type. All words must match.
let homeSearch='';
function entryMatches(e,q){
  const iso=e.fromDate||'';
  const [y,m,d]=iso.split('-');
  const hay=[
    iso, fmtDate(iso), d&&`${d}-${m}-${y}`, d&&`${d}.${m}.${y}`, d&&`${+d}/${+m}/${y}`, d&&`${+d}/${+m}`,
    iso&&weekday(iso), m&&MON[+m-1],
    e.toDate&&fmtDate(e.toDate),
    e.officeFrom, e.officeTo, catMeta(e).label, e.purpose, e.leaveType, e.today, e.mode,
    e.diaryShort, e.taShort
  ].filter(Boolean).join(' | ').toLowerCase();
  return q.split(/\s+/).every(w=>hay.includes(w));
}
let searchTimer=null;
$('#homeSearch').addEventListener('input',ev=>{
  homeSearch=ev.target.value;
  $('.search-box').classList.toggle('has-q',!!homeSearch);
  clearTimeout(searchTimer); searchTimer=setTimeout(renderHome,120);
});
$('#homeSearchClear').onclick=()=>{
  $('#homeSearch').value=''; homeSearch=''; $('.search-box').classList.remove('has-q'); renderHome(); $('#homeSearch').focus();
};
$$('#homeFilter button').forEach(b=>b.onclick=()=>{
  $$('#homeFilter button').forEach(x=>x.classList.remove('active')); b.classList.add('active');
  homeFilter=b.dataset.f; renderHome();
});

/* =========================================================
   ENTRY FORM
   ========================================================= */
let curToday='Outside';
function resetEntryForm(){
  editingId=null;
  $('#entryFormTitle').textContent=t('New daily entry');
  $('#btnDeleteEntry').style.display='none';
  const ctx=computeContext();
  $('#fOfficeTo').value=''; $('#fFromTime').value=''; $('#fToTime').value='';
  $('#fDistance').value=''; $('#fFare').value='';
  $('#fDiaryDetail').value=''; $('#fDiaryShort').value=''; $('#fTaShort').value='';
  setModeValue(''); $('#fDays').value=''; $('#fLeaveType').value='Leave (CL)';
  ['#fDays','#fDistance','#fFare','#fFromTime','#fToTime','#fMode','#fTaShort','#fCompleted'].forEach(s=>delete $(s).dataset.touched);
  $('#fCompleted').value='No'; $('#dfHint').textContent='';
  curToday=ctx.autoToday||'Outside';
  setToday(curToday);
  buildOfficeDatalist();
}
function setToday(v){
  curToday=v;
  $$('#todayWork button').forEach(b=>b.classList.toggle('active', b.dataset.v===v));
  const leave=isLeave(v), holiday=v==='Holiday', office=isOffice(v), field=isField(v);
  $('#leaveTypeField').style.display = leave?'block':'none';
  $('#tripFields').style.display='block';
  $('#wrapOffices').style.display   = (holiday||leave)?'none':(office?'block':'grid');
  $('#wrapOfficeTo').style.display  = field?'block':'none';
  // Order: From date, From time, then To date, To time.
  $('#wrapFromDT').style.display    = field?'grid':'block';   // From date shown for ALL; block = full width when no From time
  $('#wrapFromTime').style.display  = field?'block':'none';   // From time only for field trips
  $('#wrapToDT').style.display      = field?'grid':'none';    // To date + To time only for field trips
  $('#wrapMode').style.display      = field?'grid':'none';
  $('#wrapCompleted').style.display = field?'block':'none';
  $('#completeHint').style.display  = field?'block':'none';
  $('#wrapDiaryShort').style.display= field?'block':'none';
  $('#wrapTaShort').style.display   = field?'block':'none';
  $('#wrapDiaryDetail').style.display = (holiday||leave)?'block':'block';
  $('#lblOfficeFrom').textContent   = office?t('At Office'):t('From Office/Place');
  $('#lblPurpose').textContent      = office?t('Nature of work') : (holiday||leave)?t('Note (optional)') : t('Diary detail text');
  updateDateTimeLabels();
  updateDaysVisibility();
  updateModeFare();
  applyContextToForm();
  applyDiaryVisibility();
  refreshFieldStates();
}
// Hide the Diary fields (short text, long/detail text, OCR) when the officer
// turns off "Diary needed" in Settings. TA short text is not affected.
function applyDiaryVisibility(){
  if(userSettings(DB.active).showDiary===false){
    $('#wrapDiaryShort').style.display='none';
    $('#wrapDiaryDetail').style.display='none';
  }
}
$$('#todayWork button').forEach(b=>b.onclick=()=>{ setToday(b.dataset.v); animateEntryFields(); });

// Mark each entry field as "filled" (has a value) so CSS can highlight completed
// fields differently from empty ones. Runs on input/change and whenever the form
// is (re)built. Works for text, number, date, time, select and textarea alike.
function refreshFieldStates(pop){
  $$('#view-entry .field').forEach(f=>{
    const c=f.querySelector('input,select,textarea');
    const filled=!!(c && String(c.value).trim()!=='');
    const was=f.classList.contains('is-filled');
    f.classList.toggle('is-filled', filled);
    if(pop && filled && !was){                 // just went empty -> filled: little pop
      f.classList.remove('just-filled'); void f.offsetWidth; f.classList.add('just-filled');
      setTimeout(()=>f.classList.remove('just-filled'),360);
    }
  });
}
$('#view-entry').addEventListener('input', ()=>refreshFieldStates(true));
$('#view-entry').addEventListener('change', ()=>refreshFieldStates(true));

// Staggered slide-up of the currently visible entry fields (form open / work-type switch)
function animateEntryFields(){
  if(matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const fields=$$('#view-entry .field').filter(f=>f.offsetParent!==null);
  fields.forEach((f,i)=>{
    f.classList.remove('anim-in'); void f.offsetWidth;
    f.style.animationDelay=(i*35)+'ms';
    f.classList.add('anim-in');
  });
}

function updateDaysVisibility(){
  const show = isField(curToday) && $('#fCompleted').value==='Yes';
  $('#wrapDays').style.display = show ? 'block' : 'none';
}
function getMode(){ const v=$('#fMode').value; return v==='__custom' ? $('#fModeCustom').value.trim() : v; }
function setModeValue(m){
  const sel=$('#fMode'), opts=[...sel.options].map(o=>o.value);
  if(m && opts.includes(m)){ sel.value=m; $('#fModeCustom').value=''; $('#fModeCustom').style.display='none'; }
  else if(m){ sel.value='__custom'; $('#fModeCustom').value=m; $('#fModeCustom').style.display='block'; }
  else { sel.value=''; $('#fModeCustom').value=''; $('#fModeCustom').style.display='none'; }
}
function updateModeFare(){
  const m=getMode().toLowerCase();
  $('#wrapFare').style.display = (m==='bike'||m==='walk') ? 'none' : 'block';   // bike/walk: mileage, no fare
}
$('#fMode').addEventListener('change',()=>{
  $('#fModeCustom').style.display = $('#fMode').value==='__custom' ? 'block' : 'none';
  updateModeFare();
});
$('#fModeCustom').addEventListener('input',updateModeFare);
$('#fCompleted').addEventListener('change',()=>{ $('#fCompleted').dataset.touched='1'; updateDaysVisibility(); updateComplete(); });

function autofillDF(){
  if(editingId) return;
  const from=$('#fOfficeFrom').value.trim().toLowerCase();
  const to=$('#fOfficeTo').value.trim().toLowerCase();
  if(!from||!to){ $('#dfHint').textContent=''; return; }

  // 1) same-date return leg: if this date already has the reverse trip (to→from), reuse its dist/fare
  const date=$('#fFromDate').value;
  const rev=sortEntries(DB.e).reverse().find(e=>isField(e.today) && e.fromDate===date
    && (e.officeFrom||'').trim().toLowerCase()===to
    && (e.officeTo||'').trim().toLowerCase()===from);
  if(rev){
    if(!$('#fDistance').value && rev.distance) $('#fDistance').value=rev.distance;
    if(!$('#fFare').value && rev.fare) $('#fFare').value=rev.fare;
    $('#dfHint').textContent = `↺ same-day return: ${rev.distance||0}km${rev.fare?(' ₹'+rev.fare):''}`;
    // Times/mode for the return leg come from the latest PREVIOUS trip in this same
    // direction (a past return), NOT from today's onward leg (whose times differ).
    // Source is chosen in Settings: this officer's own entries, or all users'.
    const timeSrc = userSettings(DB.active).timeSource==='all' ? DB.allE : DB.e;
    const hist=sortEntries(timeSrc).reverse().find(e=>isField(e.today) && e.id!==rev.id
      && (e.officeFrom||'').trim().toLowerCase()===from
      && (e.officeTo||'').trim().toLowerCase()===to);
    applyTripAutofill(hist);
    return;
  }

  const matches=sortEntries(DB.allE).reverse().filter(e=>isField(e.today)  // any user's data
    && (e.officeFrom||'').trim().toLowerCase()===from
    && (e.officeTo||'').trim().toLowerCase()===to);
  if(!matches.length){
    const rt=routeDF(from,to);   // fall back to the imported Office route table
    if(rt){ if(!$('#fDistance').value&&rt.d)$('#fDistance').value=rt.d; if(!$('#fFare').value&&rt.f)$('#fFare').value=rt.f;
      $('#dfHint').textContent=`↺ ${rt.d||0}km${rt.f?(' ₹'+rt.f):''}`; }
    else { $('#dfHint').textContent=''; $('#distList').innerHTML=''; $('#fareList').innerHTML=''; }
    return;
  }
  const dset=[...new Set(matches.map(e=>+e.distance||0).filter(Boolean))];
  const fset=[...new Set(matches.map(e=>+e.fare||0).filter(Boolean))];
  $('#distList').innerHTML=dset.map(d=>`<option value="${d}">`).join('');
  $('#fareList').innerHTML=fset.map(f=>`<option value="${f}">`).join('');
  const r=matches[0];
  if(!$('#fDistance').value && r.distance) $('#fDistance').value=r.distance;
  if(!$('#fFare').value && r.fare) $('#fFare').value=r.fare;
  $('#dfHint').textContent = `↺ ${r.distance||0}km${r.fare?(' ₹'+r.fare):''}`;
  // Distance/fare above always use any officer's data. From/To time and mode are
  // copied from the source chosen in Settings — this officer's own entries, or all.
  const timeSrc = userSettings(DB.active).timeSource==='all' ? DB.allE : DB.e;
  const rTime=sortEntries(timeSrc).reverse().find(e=>isField(e.today)
    && (e.officeFrom||'').trim().toLowerCase()===from
    && (e.officeTo||'').trim().toLowerCase()===to);
  applyTripAutofill(rTime);
}
/* Copy From/To time and Mode from a matching earlier trip, if the officer enabled it. */
function applyTripAutofill(r){
  if(editingId || !r) return;
  const st=userSettings(DB.active);
  if(st.autofillTime){
    if(!$('#fFromTime').value && r.fromTime) $('#fFromTime').value=r.fromTime;
    if(!$('#fToTime').value   && r.toTime)   $('#fToTime').value  =r.toTime;
  }
  if(st.autofillMode && !getMode() && r.mode){ setModeValue(r.mode); updateModeFare(); }
}
['#fOfficeFrom','#fOfficeTo'].forEach(s=>$(s).addEventListener('input',()=>{
  suggestInput($(s), $('#officeList'), allOffices);
  updateComplete(); autofillDF(); updateDateTimeLabels();
}));
// When the From/To office is CHANGED (picked or edited), refresh the initialised
// data (distance, fare, and — if their auto-fill is on — times/mode) so stale
// values from the previous office don't stick. Fields the user typed are kept.
function officeChanged(){
  if(editingId) return;
  const st=userSettings(DB.active);
  delete $('#fCompleted').dataset.touched;   // a new To office re-applies the "Yes at HQ" default
  if(!$('#fDistance').dataset.touched) $('#fDistance').value='';
  if(!$('#fFare').dataset.touched)     $('#fFare').value='';
  if(st.autofillTime){
    if(!$('#fFromTime').dataset.touched) $('#fFromTime').value='';
    if(!$('#fToTime').dataset.touched)   $('#fToTime').value='';
  }
  if(st.autofillMode && !$('#fMode').dataset.touched){ setModeValue(''); updateModeFare(); }
  $('#dfHint').textContent='';
  autofillDF();
  updateComplete();
  updateDateTimeLabels();
}
['#fOfficeFrom','#fOfficeTo'].forEach(s=>$(s).addEventListener('change', officeChanged));
$('#fDiaryShort').addEventListener('input',()=>suggestInput($('#fDiaryShort'), $('#shortList'),   shortPoolFn));
$('#fTaShort').addEventListener('input',   ()=>{ $('#fTaShort').dataset.touched='1'; suggestInput($('#fTaShort'), $('#taShortList'), taPoolFn); });

function applyContextToForm(){
  if(editingId) return;
  const ctx=computeContext(); const box=$('#entryContext'); const reachNote=$('#reachNote');
  reachNote.style.display='none';
  const nd = forceDate || ctx.fromDate; forceDate=null;
  $('#fFromDate').value=nd; $('#fToDate').value=nd;   // default next date (or the date picked in Month view)
  if(isLeave(curToday)||curToday==='Holiday'){ box.classList.remove('show'); showFromDay(); return; }
  if(isOffice(curToday)){ $('#fOfficeFrom').value=ctx.parent; box.classList.remove('show'); showFromDay(); return; }
  $('#fOfficeFrom').value=ctx.officeFrom;
  // Same-date next leg: show, above the From Office, that the officer reached this
  // place at the previous leg's To time on this date — a reference for the new start.
  const reached=lastReachedTimeOnDate(nd, editingId);
  if(reached && ctx.officeFrom){
    reachNote.style.display='block';
    reachNote.innerHTML = CURRENT_LANG==='ta'
      ? `📍 ${fmtDate(nd)} அன்று <b>${fmtTime(reached)}</b> மணிக்கு <b>${esc(ctx.officeFrom)}</b> சேர்ந்தீர்கள் — உங்கள் அடுத்த பயணம் இங்கிருந்து தொடங்குகிறது.`
      : `📍 Reached <b>${esc(ctx.officeFrom)}</b> at <b>${fmtTime(reached)}</b> on ${fmtDate(nd)} — your next trip starts from here.`;
  }
  box.classList.add('show');
  if(CURRENT_LANG==='ta'){
    box.innerHTML = ctx.ongoing
      ? `🛵 <b>பயணம் ${ctx.tripNumber} தொடர்கிறது</b> (திரும்பும் பயணம்). <b>${esc(ctx.officeFrom)}</b> இலிருந்து. பயணத்தை முடிக்க "To" = <b>${esc(ctx.parent)}</b> அமைக்கவும்.`
      : `🚦 <b>${esc(ctx.parent)}</b> இலிருந்து <b>பயணம் ${ctx.tripNumber} தொடங்குகிறது</b>.`;
  } else {
    box.innerHTML = ctx.ongoing
      ? `🛵 <b>Continuing Trip ${ctx.tripNumber}</b> (Return leg). From <b>${esc(ctx.officeFrom)}</b>. Set "To" = <b>${esc(ctx.parent)}</b> to close the trip.`
      : `🚦 <b>Starting Trip ${ctx.tripNumber}</b> from <b>${esc(ctx.parent)}</b>.`;
  }
  // "Repeat the same date's mode": default to the mode already used on this date (any mode).
  if(userSettings(DB.active).stickyMode && !getMode()){
    const sameDay = sortEntries(DB.e).reverse().find(e=>isField(e.today) && e.fromDate===nd && (e.mode||'').trim());
    if(sameDay){ setModeValue(sameDay.mode); updateModeFare(); }
  }
  // Auto-fetch TA short text from the officer's most recent previous entry that has one.
  if(userSettings(DB.active).autofillTaShort && !$('#fTaShort').value){
    const prev = sortEntries(DB.e).reverse().find(e=>isField(e.today) && (e.taShort||'').trim());
    if(prev) $('#fTaShort').value = prev.taShort;
  }
  // Next trip on the same date: default From time to the time you last got back
  // (the previous leg's To time). The officer can still adjust it.
  if(isField(curToday) && !$('#fFromTime').dataset.touched && !$('#fFromTime').value){
    const last = lastReachedTimeOnDate(nd, null);
    if(last) $('#fFromTime').value = last;
  }
  showFromDay(); updateComplete(); updateDateTimeLabels();
}
// Latest To-time already recorded among this date's field legs (excludes the row being edited).
function lastReachedTimeOnDate(date, excludeId){
  return DB.e.filter(e=>isField(e.today) && e.id!==excludeId && e.fromDate===date && e.toTime)
             .reduce((mx,e)=> e.toTime>mx ? e.toTime : mx, '');
}
function showFromDay(){
  $('#fromDay').textContent = $('#fFromDate').value ? '· '+weekday($('#fFromDate').value) : '';
  $('#toDay').textContent   = $('#fToDate').value ? '· '+weekday($('#fToDate').value) : '';
}
// Date/time labels reflect the place names: e.g. "Karur DO" in From Office makes the
// From date/time labels read "Karur DO Started — Date/Time", and the To office name
// makes the To date/time labels read "<place> Reached — Date/Time". Falls back to
// generic wording when a place hasn't been typed yet.
function updateDateTimeLabels(){
  const field = isField(curToday);
  const from = $('#fOfficeFrom').value.trim();
  const to   = $('#fOfficeTo').value.trim();
  if(!field){ $('#lblFromDate').textContent = t('Date'); return; }
  const st=t('Started'), rc=t('Reached'), D=t('Date'), T=t('Time');
  $('#lblFromDate').textContent = from ? `${from} ${st} — ${D}` : t('Started date');
  $('#lblFromTime').textContent = from ? `${from} ${st} — ${T}` : t('Started time');
  $('#lblToDate').textContent   = to   ? `${to} ${rc} — ${D}`   : t('Reached date');
  $('#lblToTime').textContent   = to   ? `${to} ${rc} — ${T}`   : t('Reached time');
}
// DA days per govt rule: eligible only if a leg is >8km from HQ; hours = first departure of the
// date to this leg's To-time. <6h→0.3, 6–12h→0.7, >12h→1.0
function computeDAauto(){
  const date=$('#fFromDate').value;
  const curTo=$('#fToTime').value, curFrom=$('#fFromTime').value;
  const dayEntries=DB.e.filter(e=>isField(e.today)&&e.fromDate===date);
  const times=dayEntries.map(e=>e.fromTime).filter(Boolean);
  if(curFrom) times.push(curFrom);
  times.sort();
  const start=times[0], end=curTo;
  const dists=dayEntries.map(e=>+e.distance||0); dists.push(+$('#fDistance').value||0);
  const maxDist=Math.max(0,...dists);
  if(!start||!end) return {days:0,hrs:0,maxDist};
  const hrs=(new Date(`${date}T${end}`)-new Date(`${date}T${start}`))/36e5;
  const days = maxDist>8 ? daFraction(hrs) : 0;
  return {days,hrs,maxDist};
}
function updateComplete(){
  showFromDay();
  const to=$('#fOfficeTo').value.trim().toLowerCase();
  const parent=(DB.p?.parent||'').trim().toLowerCase();
  const backToHQ = to&&parent&&to===parent;
  if(backToHQ && !$('#fCompleted').dataset.touched) $('#fCompleted').value='Yes';
  updateDaysVisibility();
  // On a return-to-HQ leg the journey carries no purpose — hide the text boxes
  if(isField(curToday)){
    const showText = !backToHQ;
    $('#wrapDiaryDetail').style.display = showText?'block':'none';
    $('#wrapDiaryShort').style.display  = showText?'block':'none';
    $('#wrapTaShort').style.display     = showText?'block':'none';
    applyDiaryVisibility();
  }
  const {days,hrs,maxDist}=computeDAauto();
  if($('#fCompleted').value==='Yes' && !editingId && !$('#fDays').dataset.touched){ $('#fDays').value=days||''; }
  $('#daHint').textContent = hrs>0 ? `(${hrs.toFixed(1)}h, max ${maxDist}km ⇒ ${days})` : '';
  $('#completeHint').textContent = ($('#fCompleted').value==='Yes')
    ? '✅ Trip completed — DA auto-calculated (>8km & hours away). Editable.'
    : 'Mark "Yes" only on the leg where you return to HQ.';
}
// Remember which fields the officer typed by hand, so auto-fill / auto-refresh
// never overwrites a manual value.
['#fDays','#fDistance','#fFare','#fFromTime','#fToTime','#fToDate'].forEach(s=>
  $(s).addEventListener('input',()=>{ $(s).dataset.touched='1'; }));
$('#fMode').addEventListener('change',()=>{ $('#fMode').dataset.touched='1'; });
$('#fModeCustom').addEventListener('input',()=>{ $('#fMode').dataset.touched='1'; });
// Keep the To date following the From date until the officer sets To date themselves.
// This stops a stale To date (e.g. a leftover default) from lingering behind a changed
// From date and pushing the "next entry" date far ahead.
$('#fFromDate').addEventListener('input',()=>{
  if(!$('#fToDate').dataset.touched || $('#fToDate').value < $('#fFromDate').value)
    $('#fToDate').value = $('#fFromDate').value;
  showFromDay();
});
// Distance now also re-triggers the DA-day calc (previously only time/date did),
// so days are computed even when distance is filled after marking the trip done.
['#fFromTime','#fToTime','#fFromDate','#fToDate','#fDistance'].forEach(s=>$(s).addEventListener('input',updateComplete));

function loadEntryForm(id){
  const e=DB.allE.find(x=>x.id===id); if(!e) return;
  $('#entryFormTitle').textContent=t('Edit entry');
  $('#btnDeleteEntry').style.display='block';
  let base=e.today; if(isLeave(base)) base='Leave';
  setToday(base);
  if(isLeave(e.today)) $('#fLeaveType').value=e.leaveType||e.today;
  $('#fOfficeFrom').value=e.officeFrom||''; $('#fOfficeTo').value=e.officeTo||'';
  $('#fFromDate').value=e.fromDate||''; $('#fFromTime').value=e.fromTime||'';
  $('#fToDate').value=e.toDate||''; $('#fToTime').value=e.toTime||'';
  // A real multi-day To date is a deliberate value — keep it from auto-mirroring From date.
  if(e.toDate && e.toDate!==e.fromDate) $('#fToDate').dataset.touched='1';
  setModeValue(e.mode||''); $('#fDistance').value=e.distance||'';
  $('#fFare').value=e.fare||'';
  $('#fDiaryDetail').value=e.diaryDetail||e.purpose||'';
  $('#fDiaryShort').value=e.diaryShort||'';
  $('#fTaShort').value=e.taShort||'';
  $('#fCompleted').value=e.completed==='Yes'?'Yes':'No';
  $('#fCompleted').dataset.touched='1';   // editing: keep the saved choice, don't auto-flip at save
  $('#fDays').value=e.days||'';
  updateDaysVisibility(); updateModeFare(); buildOfficeDatalist();
  $('#entryContext').classList.remove('show'); $('#reachNote').style.display='none';
  showFromDay(); updateDateTimeLabels();
}
$('#btnDeleteEntry').onclick=()=>{
  if(editingId && confirm('Delete this entry?')){ DB.allE=DB.allE.filter(e=>e.id!==editingId); sbDeleteEntry(editingId); editingId=null; toast('Entry deleted'); go(returnView||'home'); }
};

$('#btnSaveEntry').onclick=()=>{
  if(!DB.p){ toast('Set up a Profile first'); go('profile'); return; }
  const ctx=computeContext();
  const leave=isLeave(curToday), holiday=curToday==='Holiday', office=isOffice(curToday);
  // Time sanity checks for field trips (times are HH:MM, so string compare works)
  if(!office && !holiday && !leave){
    const fd=$('#fFromDate').value;
    const ft=$('#fFromTime').value;
    const lastT=lastReachedTimeOnDate(fd, editingId);
    if(ft && lastT && ft < lastT){
      // Warn only — don't block the save; the officer may have a valid reason.
      toast(`Note: From time is before ${lastT}, when your last trip on ${fmtDate(fd)} ended.`);
    }
  }
  const leaveTypeVal = $('#fLeaveType').value.trim() || 'Leave';
  const today = leave ? 'Leave' : curToday;   // canonical category; custom label kept in leaveType
  const mode = office ? '' : getMode();
  const isBike = mode.toLowerCase()==='bike' || mode.toLowerCase()==='walk';
  const completedVal = office ? 'Yes' : $('#fCompleted').value;
  const diaryDetail = $('#fDiaryDetail').value.trim();
  const diaryShort  = $('#fDiaryShort').value.trim();
  let   taShort     = $('#fTaShort').value.trim();
  // Setting: derive the TA short from the Diary detail if none was entered.
  if(!taShort && !office && !holiday && !leave && userSettings(DB.active).autoTaFromDetail)
    taShort = deriveTaShort(diaryDetail);
  const e={
    id: editingId || uid(), email: DB.active, today,
    leaveType: leave ? leaveTypeVal : '',
    officeFrom: (holiday||leave)?(DB.p.parent||''):($('#fOfficeFrom').value.trim()||ctx.officeFrom),
    officeTo: office?(DB.p.parent||''):(holiday||leave)?'':$('#fOfficeTo').value.trim(),
    fromDate: $('#fFromDate').value||todayISO(),
    fromTime: (office||holiday||leave)?'':$('#fFromTime').value,
    toDate: $('#fToDate').value||$('#fFromDate').value||todayISO(),
    toTime: (office||holiday||leave)?'':$('#fToTime').value,
    mode,
    distance: office?0:(+$('#fDistance').value||0),
    fare: (office||isBike)?0:(+$('#fFare').value||0),
    diaryDetail, diaryShort, taShort,
    purpose: diaryDetail || (leave?leaveTypeVal:holiday?'Holiday':''),
    // DA days: when editing, keep the shown value. For a NEW completed trip, use the
    // typed value if the officer set one, else compute it fresh at save time so it's
    // never left at 0 just because the live calc didn't re-run.
    days: (holiday||leave||office)?0:(completedVal==='Yes'
      ?(editingId
        ?(+$('#fDays').value||0)
        :($('#fDays').dataset.touched?(+$('#fDays').value||0):(computeDAauto().days||+$('#fDays').value||0)))
      :0),
  };
  if(editingId){ const old=DB.allE.find(x=>x.id===editingId); e.trip=old?.trip||ctx.tripNumber; e.tripType=old?.tripType||ctx.tripType; }
  else { e.trip=(holiday||leave)?0:ctx.tripNumber; e.tripType=ctx.tripType; }
  if(holiday||leave){ e.completed='Yes'; e.trip=0; }
  else if(office){ e.completed='Yes'; }
  else{
    const toHQ=e.officeTo&&DB.p.parent&&e.officeTo.trim().toLowerCase()===DB.p.parent.trim().toLowerCase();
    // Returning to HQ defaults to "Yes", but if the officer set the dropdown
    // themselves (touched) keep their choice — so a trip can stay open on purpose.
    e.completed = (toHQ && !$('#fCompleted').dataset.touched) ? 'Yes' : $('#fCompleted').value;
  }
  const arr=DB.allE.filter(x=>x.id!==e.id); arr.push(e); DB.allE=arr;
  sbUpsertEntry(e);
  // If this is a NEW field entry whose day is not yet complete (not back to HQ),
  // keep the same date's next leg open automatically. Only a completed day sends
  // you home, so the next date is started by tapping ＋.
  const continueDay = !editingId && isField(today) && e.completed!=='Yes';
  toast(editingId?'Entry updated ✓':(continueDay?'Leg saved — continue this date ✓':'Entry saved ✓'));
  editingId=null;
  if(continueDay){ go('entry'); }   // context keeps the same trip/date on the next leg
  else go(returnView||'home');
};
$('#btnCancelEntry').onclick=()=>{ editingId=null; go(returnView||'home'); };

/* Suggestion pools (built fresh each call so they include the latest entries). */
const _uniq = arr => [...new Set(arr.filter(Boolean).map(x=>x.toString().trim()).filter(Boolean))];
function allOffices(){
  const arr=[].concat(DB.e.map(e=>e.officeTo), DB.e.map(e=>e.officeFrom), DB.v.map(v=>v.office));
  if(DB.p?.parent) arr.push(DB.p.parent);
  return _uniq(arr);
}
const shortPoolFn = () => _uniq(DB.e.map(e=>e.diaryShort));
const taPoolFn    = () => _uniq(DB.e.map(e=>e.taShort));
/* Fill a <datalist> with pool matches ONLY after 4+ characters are typed.
   Keeps the whole list from dumping on tap and covering the phone screen. */
function suggestInput(inputEl, datalistEl, poolFn, minLen=4){
  const q=(inputEl.value||'').trim().toLowerCase();
  if(q.length<minLen){ datalistEl.innerHTML=''; return; }
  const opts=(poolFn()||[]).filter(x=>x.toLowerCase().includes(q)).slice(0,8);
  datalistEl.innerHTML=opts.map(o=>`<option value="${esc(o)}">`).join('');
}
function buildOfficeDatalist(){
  const recent = sortEntries(DB.e).reverse();               // newest first
  const uniq = _uniq;
  // Datalists start EMPTY — options are added only after 4+ letters are typed
  // (see suggestInput), so nothing dumps on tap and the phone screen stays clear.
  $('#officeList').innerHTML=''; $('#shortList').innerHTML=''; $('#taShortList').innerHTML='';

  // The "Insert a saved note" picker stays a full dropdown (the user opens it on purpose).
  const ds=$('#diaryDetailSug');
  if(ds){
    const notes=uniq(recent.map(e=>e.diaryDetail)).slice(0,40);
    ds.innerHTML = '<option value="">💡 Insert a saved note…</option>'
      + notes.map(t=>`<option value="${esc(t)}">${esc(t.length>70?t.slice(0,70)+'…':t)}</option>`).join('');
  }
}
// insert a saved note into the (textarea) diary-detail field
$('#diaryDetailSug').addEventListener('change',function(){
  if(!this.value) return;
  const box=$('#fDiaryDetail');
  box.value = box.value.trim() ? box.value.trim()+'\n'+this.value : this.value;
  this.value='';
  maybeAutoTaShort();
});

/* ---- Diary detail → TA short text (offline, opt-in via Settings) ----
   Collects EVERY known topic found in the detail text (in the order they
   appear) and joins them, e.g. "Antivirus, Telnet, Windows update, Firmware".
   Falls back to the opening phrase only when nothing is recognised. */
const TA_SHORT_MAP = [
  // field / tour work
  [/\bsurprise\b/i,'Surprise Visit'],
  [/\bnight\s*halt\b/i,'Night Halt'],
  [/\bnew\b.*\bsub\s*office\b|\bnew\s*s\.?\s*o\b/i,'New S.O'],
  [/\bnew\b.*\bbranch\s*office\b|\bnew\s*b\.?\s*o\b/i,'New B.O'],
  [/\binspect|inspn/i,'Inspn'],
  [/\bcash\b.*\bverif/i,'Cash Verifn'],
  [/\bverif/i,'Verifn'],
  [/\benquir|inquir/i,'Enquiry'],
  [/\binvestigat/i,'Investigation'],
  [/\bcomplaint/i,'Complaint'],
  [/\bfraud/i,'Fraud'],
  [/\baudit/i,'Audit'],
  [/\btraining\b/i,'Training'],
  [/\bmeeting\b/i,'Meeting'],
  [/\baccount\s*opening|a\/c\s*opening/i,'A/c Opening'],
  // systems / IT (hardware & software visits)
  [/\banti[-\s]?virus\b|trend\s*micro/i,'Antivirus'],
  [/\btelnet\b/i,'Telnet'],
  [/\bwindows?\s*updates?\b|\bwin\s*update/i,'Windows update'],
  [/\bfirmware\b/i,'Firmware'],
  [/\bups\b/i,'UPS'],
  [/\bgenset\b/i,'Genset'],
  [/\brouter\b|\bswitch\b|\bnetwork\b|\binternet\b/i,'Network'],
  [/\bpassbook\s*printer\b/i,'Passbook printer'],
  [/\bprinter\b/i,'Printer'],
  [/\bscanner\b/i,'Scanner'],
  [/\bbiometric\b/i,'Biometric'],
  [/\bserver\b/i,'Server'],
  [/\bippb\b/i,'IPPB'],
  [/\baadha?ar\b|\badhar\b/i,'Aadhaar'],
  [/\bfinacle\b|\bcbs\b/i,'CBS'],
  [/\bapt\b/i,'APT'],
  [/\bdelivery\b/i,'Delivery'],
];
function deriveTaShort(detail){
  const text=(detail||'').replace(/\s+/g,' ').trim();
  if(!text) return '';
  // find every topic that appears, remembering where, then read them left→right
  const hits=[];
  for(const [re,label] of TA_SHORT_MAP){ const m=text.match(re); if(m) hits.push({label, at:m.index}); }
  if(hits.length){
    hits.sort((a,b)=>a.at-b.at);
    let labels=[...new Set(hits.map(h=>h.label))];
    if(labels.includes('Cash Verifn')) labels=labels.filter(l=>l!=='Verifn');   // avoid the double
    if(labels.includes('Passbook printer')) labels=labels.filter(l=>l!=='Printer');
    let out=labels.slice(0,7).join(', ');
    if(out.length>80) out=out.slice(0,80).replace(/,[^,]*$/,'').trim();          // trim to whole tags
    return out;
  }
  // fallback: opening clause / first ~6 words, capped
  let first=text.split(/[.,;\n]/)[0].trim();
  let s=first.split(' ').slice(0,6).join(' ') || first;
  if(s.length>32) s=s.slice(0,32).trim();
  return s ? s.charAt(0).toUpperCase()+s.slice(1) : '';
}
// Fill TA short from the detail text when the setting is on, it's a field (Outside)
// entry, and the officer hasn't typed a TA short themselves.
function maybeAutoTaShort(){
  if(!userSettings(DB.active).autoTaFromDetail) return;
  if(!isField(curToday)) return;
  const ta=$('#fTaShort');
  if(ta.dataset.touched) return;
  const derived=deriveTaShort($('#fDiaryDetail').value);
  if(derived) ta.value=derived;
}
// Recompute the TA short when the officer finishes editing the detail text.
$('#fDiaryDetail').addEventListener('change', maybeAutoTaShort);

/* =========================================================
   PROFILE
   ========================================================= */
function loadProfileForm(){
  const p=DB.p||{};
  $('#pName').value=p.name||''; $('#pDesg').value=p.desg||''; $('#pBasic').value=p.basic||'';
  $('#pEmail').value=p.email||''; $('#pParent').value=p.parent||''; $('#pPincode').value=p.pincode||'';
  $('#pDaily').value=p.daily||''; $('#pMileage').value=p.mileage||''; $('#pMaxBike').value=p.maxBike||'';
  $('#pSubmitTo').value=p.submitTo||''; $('#pEvery').value=p.every||'Fortnight';
  // Only the admin / a sub-admin (profile controller) may add new officers + set their PIN.
  const mgr=canManageProfiles();
  $('#btnNewProfile').style.display = mgr?'':'none';
  $('#pPinField').style.display     = mgr?'block':'none';
  $('#pPin').value='';
}
$('#btnNewProfile').onclick=()=>{
  if(!canManageProfiles()){ toast('Only the admin or a sub-admin can add new officers'); return; }
  ['#pName','#pDesg','#pBasic','#pEmail','#pParent','#pPincode','#pDaily','#pMileage','#pMaxBike','#pSubmitTo','#pPin'].forEach(s=>$(s).value='');
  $('#pName').focus(); toast('Enter details for the new officer');
};
$('#btnSaveProfile').onclick=async ()=>{
  const p={
    name:$('#pName').value.trim(), desg:$('#pDesg').value.trim(), basic:$('#pBasic').value.trim(),
    email:$('#pEmail').value.trim()||('user_'+uid()+'@local'),
    parent:$('#pParent').value.trim(), pincode:$('#pPincode').value.trim(),
    daily:+$('#pDaily').value||0, mileage:+$('#pMileage').value||0, maxBike:+$('#pMaxBike').value||0,
    submitTo:$('#pSubmitTo').value.trim(), every:$('#pEvery').value,
  };
  if(!p.name){ toast('Please enter a name'); return; }
  const emailLc=(p.email||'').toLowerCase();
  const isNew=!DB.profiles.some(x=>(x.email||'').toLowerCase()===emailLc);

  if(isNew){
    if(!canManageProfiles()){ toast('Only the admin or a sub-admin can add new officers'); return; }
    const pin=($('#pPin').value.trim())||'1234';
    // Register the new officer WITHOUT switching away from the manager who's adding them.
    DB.profiles=[...DB.profiles.filter(x=>(x.email||'').toLowerCase()!==emailLc), p];
    setPin(p.email,pin);
    if(sbOn()){
      toast('Creating login…');
      await sbUpsertProfile(p);            // create the profile row first…
      await sbSetProfilePin(p.email,pin);  // …then store the admin-visible PIN
      const r=await sbCreateLogin(p.email,pin);
      toast(r.ok ? `Officer added ✓ — login PIN ${pin}` : ('Profile saved, but login not created: '+(r.msg||'')+' — run create_users.sql or check Supabase Auth settings.'));
    } else { sbUpsertProfile(p); toast(`Officer added ✓ — PIN ${pin}`); }
    $('#pPin').value=''; renderHeader(); go('home'); return;
  }
  // Editing the current officer's own profile (unchanged behaviour).
  DB.saveProfile(p); sbUpsertProfile(p); renderHeader(); toast('Profile saved ✓'); go('home');
};

/* =========================================================
   REPORTS
   ========================================================= */
// Advance / Hotel are now entered inside the TA Bill (below the journey table), not on the Reports screen.
let taAdvance=0, taHotel=0, taBaseAmount=0;
function getRange(){ return { from:$('#rpFrom').value, to:$('#rpTo').value }; }
function entriesInRange(){
  const {from,to}=getRange();
  return sortEntries(DB.e).filter(e=>{
    const d=e.fromDate||''; if(from&&d<from)return false; if(to&&d>to)return false; return true;
  });
}
$$('#rpQuick button').forEach(b=>b.onclick=()=>{
  $$('#rpQuick button').forEach(x=>x.classList.remove('active')); b.classList.add('active');
  const now=new Date(),y=now.getFullYear(),m=now.getMonth();
  if(b.dataset.q==='thisMonth'){ $('#rpFrom').value=iso(y,m,1); $('#rpTo').value=iso(y,m+1,0); }
  else if(b.dataset.q==='thisFN'){ if(now.getDate()<=15){$('#rpFrom').value=iso(y,m,1);$('#rpTo').value=iso(y,m,15);}else{$('#rpFrom').value=iso(y,m,16);$('#rpTo').value=iso(y,m+1,0);} }
  else{ $('#rpFrom').value=''; $('#rpTo').value=''; }
  renderReportSummary();
});
function iso(y,m,d){ return new Date(y,m,d).toLocaleDateString('en-CA'); }
['#rpFrom','#rpTo'].forEach(s=>$(s).addEventListener('input',renderReportSummary));

function renderReportSummary(){
  const box=$('#reportSummary'); if(!box) return;   // summary card removed from Reports screen
  const {from,to}=getRange(); const t=taOf(entriesInRange(), DB.p);
  const advance=taAdvance, hotel=taHotel;
  const gross=t.amount+hotel, net=gross-advance;
  const label=(from||to)?`${fmtDate(from)||'…'} – ${fmtDate(to)||'…'}`:'All dates';
  box.innerHTML=`
    <div style="font-weight:800;margin-bottom:10px;font-size:14px">Period: ${label}</div>
    <div class="row"><span>Journeys (outside)</span><span>${t.es.length}</span></div>
    <div class="row"><span>Bus / train fare</span><span>₹${t.fare.toFixed(2)}</span></div>
    <div class="row"><span>Daily allowance (${t.days.toFixed(2)} days)</span><span>₹${t.daily.toFixed(2)}</span></div>
    <div class="row"><span>Mileage (${t.distRef.toFixed(0)}×₹${+DB.p?.mileage||0})</span><span>₹${t.mileage.toFixed(2)}</span></div>
    <div class="row"><span>Hotel rent / staying</span><span>₹${hotel.toFixed(2)}</span></div>
    <div class="row"><span>Gross total</span><span>₹${gross.toFixed(2)}</span></div>
    <div class="row"><span>Less: advance</span><span>₹${advance.toFixed(2)}</span></div>
    <div class="row"><span>Net payable</span><span>₹${net.toFixed(2)}</span></div>`;
}
$$('.report-card').forEach(c=>c.onclick=()=>{
  if(c.dataset.r==='aptword'){ $('#aptWordFile').click(); return; }
  if(!DB.p){ toast('Select an officer first'); return; }
  const r=c.dataset.r;
  if(r==='ta'){ openSheet('TA Bill (Tour)', docTA(), ()=>exportAptExcel(aptRowsFromEntries())); wireTADoc(); }
  if(r==='diary') openSheet('Tour Diary', docDiary());
  if(r==='visit') go('visit');
});

// Live Hotel / Advance inputs inside the TA Bill recompute the Gross, Net, words
// and advance-drawn line without regenerating the sheet (keeps typing focus).
function recomputeTA(){
  const hInp=$('#taHotelInp'), aInp=$('#taAdvInp');
  const hotel=+(hInp?.value)||0;
  const advance=+(aInp?.value)||0;
  taHotel=hotel; taAdvance=advance;                 // persist for print / re-open
  // reflect typed values into the value attribute so Word export (innerHTML) keeps them
  if(hInp) hInp.setAttribute('value', hInp.value);
  if(aInp) aInp.setAttribute('value', aInp.value);
  const gross=taBaseAmount+hotel, net=gross-advance;
  const set=(id,v)=>{ const el=$(id); if(el) el.textContent=v; };
  set('#taGross', gross.toFixed(2));
  set('#taNet',  net.toFixed(2));
  set('#taNet2', net.toFixed(2));
  set('#taWords', numWords(Math.round(net)));
  set('#taAdvDrawn', advance>0?advance.toFixed(2):'Nil');
}
function wireTADoc(){
  const h=$('#taHotelInp'), a=$('#taAdvInp');
  if(h) h.addEventListener('input', recomputeTA);
  if(a) a.addEventListener('input', recomputeTA);
}

/* =========================================================
   MONTH SUMMARY
   ========================================================= */
let monthCursor = todayISO().slice(0,7);
function shiftMonth(ym,delta){ let [y,m]=ym.split('-').map(Number); m+=delta; if(m<1){m=12;y--;} if(m>12){m=1;y++;} return `${y}-${String(m).padStart(2,'0')}`; }
const msStat=(n,l)=>`<div class="ms-stat"><div class="ms-n">${n}</div><div class="ms-l">${l}</div></div>`;
function renderMonth(){
  const [y,m]=monthCursor.split('-').map(Number);
  $('#monthTitle').textContent=MONF[m-1]+' '+y;
  const es=sortEntries(DB.e).filter(e=>(e.fromDate||'').slice(0,7)===monthCursor);
  const t=taOf(es, DB.p);
  const byDate={}; es.forEach(e=>{ (byDate[e.fromDate]=byDate[e.fromDate]||[]).push(e); });
  const days=new Date(y,m,0).getDate(); const today=todayISO();
  let missing=0;
  for(let d=1;d<=days;d++){ const iso=`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    if(iso<=today && !byDate[iso] && weekday(iso)!=='Sunday') missing++; }
  $('#monthSummary').innerHTML=`<div class="ms-grid">
      ${msStat('₹'+Math.round(t.amount).toLocaleString('en-IN'),'TA claim')}
      ${msStat(t.bikeDist.toFixed(0),'Bike km')}
      ${msStat(t.days.toFixed(1),'DA days')}
      ${msStat('₹'+t.fare.toFixed(0),'Fare')}
      ${msStat(es.length,'Entries')}
      ${msStat(missing,'Missing days')}
    </div>`;
  let html='';
  for(let d=1;d<=days;d++){
    const iso=`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const wd=weekday(iso), list=byDate[iso]||[], future=iso>today;
    if(list.length){
      const e=list[0], meta=catMeta(e), extra=list.length>1?` +${list.length-1} more`:'';
      html+=`<div class="mday has" data-edit="${e.id}">
        <div class="md-num">${d}<span>${wd.slice(0,3)}</span></div>
        <div class="md-body"><b>${esc(meta.label)}</b>${extra}<div class="md-sub">${esc(e.diaryDetail||e.purpose||'')}</div></div>
        <div class="md-ic">${meta.ic}</div></div>`;
    } else {
      const isSun=wd==='Sunday';
      html+=`<div class="mday ${future?'future':(isSun?'sun':'miss')}" ${future?'':`data-add="${iso}"`}>
        <div class="md-num">${d}<span>${wd.slice(0,3)}</span></div>
        <div class="md-body">${future?'<span class="md-sub">—</span>':`<span class="md-add">＋ ${isSun?'Add (Holiday?)':'Add entry'}</span>`}</div>
        <div class="md-ic">${future?'·':'◻'}</div></div>`;
    }
  }
  $('#monthGrid').innerHTML=html;
  $$('#monthGrid [data-edit]').forEach(b=>b.onclick=()=>{ editingId=b.dataset.edit; go('entry'); loadEntryForm(b.dataset.edit); });
  $$('#monthGrid [data-add]').forEach(b=>b.onclick=()=>{ forceDate=b.dataset.add; editingId=null; go('entry'); });
}
$('#monthPrev').onclick=()=>{ monthCursor=shiftMonth(monthCursor,-1); renderMonth(); };
$('#monthNext').onclick=()=>{ monthCursor=shiftMonth(monthCursor,1); renderMonth(); };

/* =========================================================
   TA BILL  (matches GAR-14A PDF, incl. Annexure-B)
   ========================================================= */
function periodLabel(){
  const {from,to}=getRange(); if(!from&&!to) return 'All dates';
  return `${fmtDate(from)} to ${fmtDate(to)}`;
}
function docTA(){
  const p=DB.p||{}; const t=taOf(entriesInRange(),p); const es=entriesInRange().filter(e=>isField(e.today));
  const advance=taAdvance;
  const hotel=taHotel;
  taBaseAmount=t.amount;                 // TA+DA+auto+mileage; gross = base + hotel
  const gross=t.amount+hotel;
  const net=gross-advance;
  const rows=es.map(e=>`<tr>
    <td class="dtcell">${fmtDate(e.fromDate)}<br>${fmtTime24(e.fromTime)}</td>
    <td>${esc(e.officeFrom)}</td>
    <td class="dtcell">${fmtDate(e.toDate)}<br>${fmtTime24(e.toTime)}</td>
    <td>${esc(e.officeTo)}</td>
    <td class="center">${esc(e.mode)}</td>
    <td class="num">${(+e.distance||0)?(+e.distance).toFixed(2):''}</td>
    <td class="num">${(+e.fare||0)?(+e.fare).toFixed(2):''}</td>
    <td class="num">${mileageKm(e)?mileageKm(e).toFixed(2):''}</td>
    <td class="center">${(+e.days||0)?(+e.days).toFixed(2):''}</td>
    <td>${esc(e.taShort||e.diaryShort||e.purpose)}</td></tr>`).join('') || `<tr><td colspan="10" class="center muted">No journeys in this period</td></tr>`;
  const words=numWords(Math.round(net));
  const dailyWords=numWords(Math.round(t.daily));

  // Format 2 (optional, per-officer setting): a CERTIFICATE block above the Tour Certificate.
  // Signatory block is fixed text (Karur Division) as requested; name/designation are dynamic.
  const taFormat = userSettings(DB.active).taFormat || '1';
  const certBlock = taFormat==='2' ? `
    <hr>
    <div class="center" style="font-weight:700">CERTIFICATE</div>
    <p class="small" style="margin:8px 0 0">This is to certify that Shri., <b>${esc(p.name)}</b>, <b>${esc(p.desg)}</b> , made journeys on the above mentioned dates.</p>
    <div class="right" style="margin-top:64px">/अधीक्षक डाकघर/ <b>Supdt. of Post Offices,</b>/</div>
    <div class="right" style="margin-top:6px">/ करूर डिवीजन/ <b>Karur&nbsp; Division,</b> करूर/<b>Karur-639001/</b></div>
    <div class="kv" style="margin-top:14px">Place :&nbsp; Karur</div>
    <div class="kv">Date :</div>` : '';

  const page1=`<div class="doc">
    <table class="nb"><tr>
      <td style="width:33%">G.A.R 14-A</td><td class="center">CENTRAL &nbsp; Sub-bill (Tour)</td>
      <td class="right">Sub-Bill No ……… <br>T.R.25</td></tr></table>
    <h1>TRAVELLING ALLOWANCE BILL FOR TOUR</h1>
    <div class="center small">(This bill should be prepared in duplicate — one for payment and other as office copy)</div>
    <div class="center" style="font-weight:700;margin:8px 0">PART-A (To be filled in by the Government servant)</div>
    <table class="nb kvt">
      <tr><td class="kvl">1. Name</td><td class="kvc">:</td><td><b>${esc(p.name)}</b></td></tr>
      <tr><td class="kvl">2. Designation</td><td class="kvc">:</td><td><b>${esc(p.desg)}</b></td></tr>
      <tr><td class="kvl">3. Pay Rs</td><td class="kvc">:</td><td><b>${esc(p.basic)}</b> (basic)</td></tr>
      <tr><td class="kvl">4. Headquarters</td><td class="kvc">:</td><td><b>${esc(p.parent)} - ${esc(p.pincode)}</b></td></tr>
    </table>
    <div class="kv">5. Details and purposes of Journey(s) performed &nbsp; <b>${periodLabel()}</b></div>
    <table class="tatbl">
      <colgroup><col style="width:11%"><col style="width:13.25%"><col style="width:11%"><col style="width:13.25%"><col style="width:5.5%">
        <col style="width:6.5%"><col style="width:6.5%"><col style="width:7.5%"><col style="width:5.5%"><col style="width:20%"></colgroup>
      <thead>
        <tr><th>-1</th><th>-2</th><th>-3</th><th>-4</th><th>-5</th><th>-6</th><th>-7</th><th>-8</th><th>-9</th><th>-10</th></tr>
        <tr><th>Date &amp; Time From</th><th>From Office/Place</th><th>Date &amp; Time To</th><th>To Office/Place</th>
            <th>Mode</th><th>Dist (Km)</th><th>Fare (Rs)</th><th style="overflow-wrap:normal;word-break:keep-all">Mileage (Km)</th><th>Days</th><th>Purpose of Journey</th></tr>
      </thead>
      <tbody>${rows}
        <tr class="tot"><td class="right" colspan="5">Total ${t.bikeDist.toFixed(0)} Kms by Bike</td>
          <td></td><td class="num">${t.fare.toFixed(2)}</td><td class="num">${t.bikeDist.toFixed(2)}</td>
          <td class="center">${t.days.toFixed(2)}</td><td></td></tr>
      </tbody>
    </table>
    <table style="margin-top:10px;width:65%">
      <thead><tr><th>Particulars</th><th style="width:130px">Amount (Rs.)</th></tr></thead>
      <tbody>
      <tr><td>Travelling Allowance (bus fare, train)</td><td class="num">${t.fare.toFixed(2)}</td></tr>
      <tr><td>Daily Allowance (${t.days.toFixed(2)} × ${(+p.daily||0).toFixed(2)})</td><td class="num">${t.daily.toFixed(2)}</td></tr>
      <tr><td>Auto fare</td><td class="num">${t.autoFare.toFixed(2)}</td></tr>
      <tr><td>Mileage ${t.distRef.toFixed(2)} (${t.distRef.toFixed(0)}×${+p.mileage||0})</td><td class="num">${t.mileage.toFixed(2)}</td></tr>
      <tr><td>Hotel Rent / Staying Charges</td><td class="num"><input id="taHotelInp" class="docinp num" type="number" step="1" min="0" value="${hotel||''}" placeholder="0.00"></td></tr>
      <tr class="tot"><td>Gross Total</td><td class="num" id="taGross">${gross.toFixed(2)}</td></tr>
      <tr><td>Less: Advance Received</td><td class="num"><input id="taAdvInp" class="docinp num" type="number" step="1" min="0" value="${advance||''}" placeholder="0.00"></td></tr>
      <tr class="tot"><td><b>Net Payable</b></td><td class="num"><b id="taNet">${net.toFixed(2)}</b></td></tr>
      </tbody>
    </table>
    <div class="kv" style="margin-top:6px"><b>RS. <span id="taNet2">${net.toFixed(2)}</span> /-</b> ( <span id="taWords">${esc(words)}</span> Only )</div>
    <div class="kv small">Amount of Advance of Travelling Allowances, if any, Drawn — Rs. <span id="taAdvDrawn">${advance>0?advance.toFixed(2):'Nil'}</span>/-</div>
    ${certBlock}
    <hr>
    <div style="font-weight:700">TOUR CERTIFICATE</div>
    <ol class="small">
      <li>I actually traveled by bus/vehicle as claimed in the T.A. bill.</li>
      <li>I was actually and not merely constructively in camp on days and other holidays during the period for which DA has been charged in this bill.</li>
      <li>I was not on casual leave on any day for which DA has been charged in this bill.</li>
      <li>Journeys were performed in the interest of service and no Govt. transport was utilized for the journey for which road mileage has been claimed.</li>
      <li>I was not treated as state guest during my halt and was not provided with boarding/lodging at state expenses. I was not provided with free railway card pass for journey for which railway fares have been claimed.</li>
    </ol>
    <div class="sign"><span>Place : ${esc((p.parent||'').replace(/\s*\d{6}\s*$/,'').split(/\s/)[0]||'')}<br>Date :</span>
      <span class="right"><b>${esc(p.name)}</b><br>${esc(p.desg)}<br>(Signature of the Govt. Servant)</span></div>
  </div>`;

  const page2=`<div class="doc partb">
    <div class="partb-title">PART-B (To be filled in the Bill Section)</div>
    <p>The net entitlement on account of travelling allowance works out to Rs. ____________________ as detailed below :-</p>
    <div class="kv">(a) Railways / air / bus / steamer fare : Rs. ______________________</div>
    <div class="kv">(b) Road mileage for ______________ Kms. @ Rs. ____________ per km.</div>
    <div class="kv">(c) Daily allowance</div>
    <div class="kv" style="padding-left:24px">(i) ____________ day @ Rs. ____________ per day.</div>
    <div class="kv" style="padding-left:24px">(ii) ____________ day @ Rs. ____________ per day.</div>
    <div class="kv">(d) Actual expenses &nbsp; Rs. ____________________</div>
    <div class="kv right">Gross Amount &nbsp; Rs. ____________________</div>
    <div class="kv">(e) Less amount of T.A. advance, if any, drawn vide voucher No.______ date ______ Rs. ______</div>
    <div class="kv right">Net amount &nbsp; Rs. ____________________</div>
    <p>The expenditure is debitable to ____________________</p>
    <div class="partb-signs">
      <div class="sign"><span>Initials of Bill Clerk</span><span>Signature of D.D.O.</span></div>
      <div class="sign"><span>Counter signed</span><span>Signature of Controlling Officer</span></div>
    </div>
  </div>`;

  // Use the selected filter range (From/To dates) for the tour period; fall back to
  // the actual entry span only when "All" is selected (no range set).
  const {from:rngFrom,to:rngTo}=getRange();
  const foodFrom = rngFrom? fmtDate(rngFrom) : (es.length? fmtDate(es[0].fromDate):periodLabel());
  const foodTo   = rngTo?   fmtDate(rngTo)   : (es.length? fmtDate(es[es.length-1].toDate||es[es.length-1].fromDate):'');
  const page3=`<div class="doc">
    <h2>ANNEXURE — 'B'</h2>
    <div class="center" style="font-weight:700;margin-bottom:10px">Expenditure incurred on account of Food bills during tour.</div>
    <p>This is to certify that I was on official tour from <b>${foodFrom} — ${foodTo}</b> and incurred expenditure
    on account of my food bills amounting to <b>Rs. ${t.daily.toFixed(2)}/-</b> (${esc(dailyWords)} Only)
    @ Rs. ${(+p.daily||0).toFixed(2)}/- per day.</p>
    <p>It is also certified that I have not been issued with any receipt on account of payments made towards my food
    bills as the Hotel / Restaurant / Stall where I had taken breakfast/lunch/dinner/snacks/beverage had no receipt
    book with them.</p>
    <div class="sign" style="margin-top:40px">
      <span>PLACE : ${esc((p.parent||'').replace(/\s*\d{6}\s*$/,'').split(/\s/)[0]||'')}<br>DATE :</span>
      <span class="right"><b>${esc(p.name)}</b><br>${esc(p.desg)}</span></div>
  </div>`;

  return page1+page2+page3;
}

/* =========================================================
   TOUR DIARY  (matches Diary PDF)
   ========================================================= */
function diaryTitle(){
  const {from,to}=getRange();
  if(from&&to){
    const df=new Date(from+'T00:00'), dt=new Date(to+'T00:00');
    if(df.getMonth()===dt.getMonth()&&df.getFullYear()===dt.getFullYear()){
      const mon=MON[df.getMonth()], yr=df.getFullYear();
      if(df.getDate()===1 && dt.getDate()<=15) return `FIRST FORTNIGHT - ${mon} ${yr}`;
      if(df.getDate()>=16) return `SECOND FORTNIGHT - ${mon} ${yr}`;
      if(df.getDate()===1) return `${mon} ${yr}`;
    }
    return `${fmtDate(from)} to ${fmtDate(to)}`;
  }
  return 'ALL DATES';
}
function docDiary(){
  const p=DB.p||{}; const es=entriesInRange();
  // DESCRIPTION: one line per entry that carries narrative (skip blank return legs)
  const descEntries=es.filter(e=>!isField(e.today) || (e.purpose && e.purpose.trim()));
  const descRows=descEntries.map(e=>{
    let place;
    if(isField(e.today)) place=e.officeTo||e.officeFrom||'';
    else if(isOffice(e.today)) place=e.officeFrom||p.parent||'';
    else place = isLeave(e.today) ? (e.leaveType||e.today) : 'Holiday';
    const details = e.diaryDetail || e.purpose || '';
    return `<tr>
      <td class="dd-date">${fmtDate(e.fromDate)}<br><span class="dd-wd">${weekday(e.fromDate)}</span></td>
      <td class="dd-place">${esc(place)}</td>
      <td>${esc(details)}</td></tr>`;
  }).join('') || `<tr><td colspan="3" class="center muted">No entries in this period</td></tr>`;

  const journeys=es.filter(e=>isField(e.today));
  const rows=journeys.map(e=>`<tr>
    <td class="dtcell">${fmtDate(e.fromDate)}<br>${fmtTime24(e.fromTime)}</td>
    <td>${esc(e.officeFrom)}</td>
    <td class="dtcell">${fmtDate(e.toDate)}<br>${fmtTime24(e.toTime)}</td>
    <td>${esc(e.officeTo)}</td>
    <td class="center">${esc(e.mode)}</td>
    <td class="num">${(+e.distance||0)?(+e.distance).toFixed(2):''}</td>
    <td class="num">${(+e.fare||0)?(+e.fare).toFixed(2):''}</td>
    <td class="center">${(+e.days||0)?(+e.days).toFixed(2):''}</td>
    <td>${esc(e.diaryShort||e.purpose)}</td></tr>`).join('') || `<tr><td colspan="9" class="center muted">No journeys</td></tr>`;

  return `<div class="doc">
    <h2>DIARY FOR THE ${esc(diaryTitle())}</h2>
    <div class="kv">1. Name &nbsp;: <b>${esc(p.name)}</b></div>
    <div class="kv">2. Designation &nbsp;: <b>${esc(p.desg)}</b></div>
    <div class="kv">3. Headquarters &nbsp;: <b>${esc(p.parent)} - ${esc(p.pincode)}</b></div>
    <div style="font-weight:700;margin:12px 0 6px">DESCRIPTION :</div>
    <table class="desct">
      <thead><tr><th>Date</th><th>Place/Office</th><th>Details of work / journey</th></tr></thead>
      <tbody>${descRows}</tbody>
    </table>
    <div style="font-weight:700;margin:16px 0 4px">Journey Details</div>
    <table class="diaryjt">
      <colgroup><col style="width:10%"><col style="width:15%"><col style="width:10%"><col style="width:15%">
        <col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:6%"><col style="width:23%"></colgroup>
      <thead>
        <tr><th>-1</th><th>-2</th><th>-3</th><th>-4</th><th>-5</th><th>-6</th><th>-7</th><th>-8</th><th>-9</th></tr>
        <tr><th>Date &amp; Time From</th><th>From Office/Place</th><th>Date &amp; Time To</th><th>To Office/Place</th><th>Mode</th><th>Dist Km</th><th>Fare</th><th>Days</th><th>Purpose of visit</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="kv" style="margin-top:14px">Submitted to : <b>${esc(p.submitTo||'—')}</b></div>
    <div class="right" style="margin-top:26px"><b>${esc(p.name)}</b><br>${esc(p.desg)}<br>${esc(p.parent)} - ${esc(p.pincode)}</div>
  </div>`;
}

/* =========================================================
   VISIT REPORT
   ========================================================= */
const HW=['Genset','UPS','System','Router, Switch','Laser Printer','Dot Matrix Printer',
  'Whether the passbook printer is working or not and the same is utilized optimally','Inkjet Adhar Printer'];
const SW=['APT module','Finacle','Adhar','NSP1','NSP2','Adhar Software','EKYC Kit'];
const STATUS=['Working','Not Working','N/A','Under Repair','Not Available'];
// admin-added custom modules
const getHW=()=>HW.concat(LS.get('ta_hw_extra',[]));
const getSW=()=>SW.concat(LS.get('ta_sw_extra',[]));

function buildVisitControls(){
  const row=(name,pfx,i)=>`<div class="vrow"><span>${i+1}. ${name}</span>
    <select data-vf="${pfx}${i}">${STATUS.map(s=>`<option>${s}</option>`).join('')}</select></div>`;
  $('#vHardware').innerHTML=getHW().map((n,i)=>row(n,'hw',i)).join('');
  $('#vSoftware').innerHTML=getSW().map((n,i)=>row(n,'sw',i)).join('');
}
// auto-fetch pincode from APT office directory when office chosen
$('#vOffice').addEventListener('input',()=>{ suggestInput($('#vOffice'), $('#officeList'), allOffices); const pin=officePin($('#vOffice').value); if(pin) $('#vPincode').value=pin; });
function renderVisits(){
  buildVisitControls();
  if(!$('#vDate').value) $('#vDate').value=todayISO();
  const list=DB.v.slice().reverse();
  const box=$('#visitList');
  box.innerHTML=list.length?list.map(v=>`<div class="card">
    <div class="card-top"><div class="card-head">
      <div class="card-icon ci-off">🖥️</div>
      <div style="min-width:0"><div class="card-route">${esc(v.office||'—')}</div>
      <div class="card-meta">${fmtDate(v.date)} · Pin ${esc(v.pincode||'—')}</div></div>
    </div></div>
    ${v.purpose?`<div class="card-purpose">${esc(v.purpose)}</div>`:''}
    <div class="card-actions">
      <button class="mini" data-vprint="${v.id}">🖨 Preview</button>
      <button class="mini del" data-vdel="${v.id}">Delete</button></div></div>`).join('')
    : `<div class="empty"><div class="big">🖥️</div>No visit reports yet.</div>`;
  $$('#visitList [data-vprint]').forEach(b=>b.onclick=()=>{ const v=DB.allV.find(x=>x.id===b.dataset.vprint); openSheet('Visit Report', docVisit(v)); });
  $$('#visitList [data-vdel]').forEach(b=>b.onclick=()=>{ if(confirm('Delete this visit report?')){ DB.allV=DB.allV.filter(x=>x.id!==b.dataset.vdel); sbDeleteVisit(b.dataset.vdel); renderVisits(); toast('Deleted'); } });
}
$('#btnSaveVisit').onclick=()=>{
  if(!DB.p){ toast('Select an officer first'); return; }
  const v={ id:uid(), email:DB.active, date:$('#vDate').value||todayISO(),
    office:$('#vOffice').value.trim(), pincode:$('#vPincode').value.trim(), ref:$('#vRef').value.trim(),
    aptDtr:$('#vAptDtr').value.trim(), boBal:$('#vBoBal').value.trim(), disc:$('#vDisc').value.trim(),
    purpose:$('#vPurpose').value.trim(), result:$('#vResult').value.trim(),
    hw:getHW().map((_,i)=>$(`[data-vf="hw${i}"]`)?.value||''), sw:getSW().map((_,i)=>$(`[data-vf="sw${i}"]`)?.value||'') };
  if(!v.office){ toast('Enter office name'); return; }
  const arr=DB.allV; arr.push(v); DB.allV=arr; sbUpsertVisit(v);
  $('#vOffice').value=''; $('#vPincode').value=''; $('#vPurpose').value=''; $('#vResult').value=''; $('#vRef').value='';
  toast('Visit report saved ✓'); renderVisits(); openSheet('Visit Report', docVisit(v));
};
$('#btnCancelVisit').onclick=()=>go('home');

function docVisit(v){
  const p=DB.p||{};
  const hw=getHW(), sw=getSW();
  const hwRows=hw.map((n,i)=>`<tr><td class="center">${i+1}</td><td>${esc(n)}</td><td class="center">${esc(v.hw?.[i]||'')}</td></tr>`).join('')
    + `<tr><td class="center">${hw.length+1}</td><td>Others, if any</td><td></td></tr>`;
  // software: base 1-5, then Balance/BO/Discrepancy, then Adhar Software + EKYC, then custom extras, then Others
  const swList=[];
  for(let i=0;i<5;i++) swList.push([sw[i], v.sw?.[i]]);
  swList.push(['Balance in APT and DTR', v.aptDtr]);
  swList.push(['BO Balance in DTR with Manual Daily Account', v.boBal]);
  swList.push(['Any Other Discrepancies', v.disc]);
  swList.push([sw[5], v.sw?.[5]]);   // Adhar Software
  swList.push([sw[6], v.sw?.[6]]);   // EKYC Kit
  sw.slice(7).forEach((n,k)=>swList.push([n, v.sw?.[7+k]]));   // admin custom SW
  swList.push(['Others, if any','']);
  const swRows=swList.map((r,i)=>`<tr><td class="center">${i+1}</td><td>${esc(r[0])}</td><td class="center">${esc(r[1]||'')}</td></tr>`).join('');
  const hqShort=(p.parent||'').replace(/\s*\d{6}\s*$/,'');
  return `<div class="doc">
    <h1>DEPARTMENT OF POSTS, INDIA</h1>
    <h2>Visit Report</h2>
    <div class="kv">Name : <b>${esc(p.name)}</b></div>
    <div class="kv">Visited On : <b>${fmtDate(v.date)}</b></div>
    <div class="kv">Reference If any : ${esc(v.ref)||'DO Orders'}</div>
    <div class="kv">Office Name : <b>${esc(v.office)} – ${esc(v.pincode)}</b></div>
    <table>
      <thead><tr><th style="width:34px">Sl.No.</th><th>Hardware</th><th style="width:120px">Working status</th></tr></thead>
      <tbody>${hwRows}</tbody>
    </table>
    <table>
      <thead><tr><th style="width:34px">Sl.No.</th><th>Software</th><th style="width:120px">Working status</th></tr></thead>
      <tbody>${swRows}</tbody>
    </table>
    <div class="kv"><b>Purpose of visit :</b> ${esc(v.purpose)}</div>
    <div class="kv"><b>Result :</b> ${esc(v.result)}</div>
    <div class="sign">
      <span>Postmaster / Sub Postmaster,<br>${esc(v.office)} – ${esc(v.pincode)}</span>
      <span class="right">${esc(p.name)}<br>${esc(p.desg)}<br>${esc(hqShort)} – ${esc(p.pincode)}</span>
    </div>
  </div>`;
}

/* =========================================================
   SHEET / MENU / BACKUP
   ========================================================= */
let sheetAptExport=null;   // set when the open sheet can be saved as APT Excel
function openSheet(title,html,aptExport){
  sheetAptExport=aptExport||null; $('#sheetApt').style.display=aptExport?'':'none';
  $('#sheetTitle').textContent=title; $('#sheetBody').innerHTML=html; $('#sheet').classList.add('open');
}
$('#sheetClose').onclick=()=>$('#sheet').classList.remove('open');

/* =========================================================
   Report export / share — works in the browser AND in the
   Android APK (Capacitor). In a native WebView an <a download>
   is ignored, so files are saved/shared through the native
   Filesystem + Share plugins instead.
   ========================================================= */
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const capPlugin = name => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;
function reportFilename(){ return ($('#sheetTitle').textContent||'report').replace(/[^\w]+/g,'_'); }
function blobToBase64(blob){
  return new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(String(r.result).split(',')[1]||''); r.onerror=rej; r.readAsDataURL(blob); });
}

/* ---- Word (.doc) ---- */
function reportWordBlob(){
  // Work on a copy: Word can't show <input>s, and it reads column widths from cells, not <col>.
  const src=$('#sheetBody'), body=src.cloneNode(true);
  const live=src.querySelectorAll('input.docinp');
  body.querySelectorAll('input.docinp').forEach((inp,i)=>{
    const v=parseFloat(live[i]&&live[i].value)||0;
    inp.replaceWith(document.createTextNode(v.toFixed(2)));
  });
  body.querySelectorAll('table').forEach(t=>{
    const cols=[...t.querySelectorAll('colgroup col')].map(c=>c.style.width);
    if(!cols.length) return;
    t.querySelectorAll('thead tr').forEach(tr=>{
      if(tr.children.length!==cols.length) return;
      [...tr.children].forEach((c,i)=>{ c.setAttribute('width',cols[i]); c.style.width=cols[i]; });
    });
  });
  const html='<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">'
    +'<head><meta charset="utf-8"><style>'
    // A4 with narrow sides (same as print) — without this Word uses 1-inch margins
    +'@page WordSection1{size:595.3pt 841.9pt;margin:34pt 23pt 34pt 23pt}div.WordSection1{page:WordSection1}'
    +'body{font-family:'+getComputedStyle(document.documentElement).getPropertyValue('--doc-font')+';}'
    +'table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:4px 6px;font-size:11px;vertical-align:top}'
    +'.nb td{border:none}table.kvt{width:auto}table.kvt td{padding:1px 0}td.kvl{width:110px;white-space:nowrap}td.kvc{width:14px;text-align:center}table.tatbl td,table.tatbl th{padding:3px 4px}.dtcell{white-space:nowrap}'
    +'h1{font-size:15px;text-align:center}h2{font-size:13px;text-align:center}.right{text-align:right}.center{text-align:center}.num{text-align:right}'
    +'.doc{page-break-after:always}.sign{display:flex;justify-content:space-between;margin-top:30px}</style></head><body><div class="WordSection1">'
    + body.innerHTML + '</div></body></html>';
  return new Blob(['﻿'+html],{type:'application/msword'});
}

/* ---- PDF (real file, one report-page per PDF page) ---- */
function reportPdfBlob(){
  if(!window.html2pdf) return Promise.reject(new Error('PDF engine not loaded'));
  const opt={
    margin:[8,8,8,8],
    image:{type:'jpeg',quality:0.98},
    // windowWidth = width without the scrollbar: html2pdf centres its copy of the page, and
    // html2canvas renders it in a scrollbar-less frame — a width mismatch shifts the copy
    // ~8px right and clips the right edge (table border, "Sub-Bill No").
    html2canvas:{scale:2,useCORS:true,backgroundColor:'#ffffff',scrollX:0,scrollY:0,windowWidth:document.documentElement.clientWidth},
    jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},
    // page breaks come from CSS (.doc + .doc) so there's no blank leading page
    pagebreak:{mode:['css','legacy'],avoid:['tr']}
  };
  // Lock the sheet to a fixed pixel width while capturing so the document renders
  // at a predictable size on every device (phone/APK included). Without this,
  // max-width:100% shrinks it on narrow screens and html2pdf's width math
  // misaligns the page (content shifted / clipped). Restored right after.
  const sb=$('#sheetBody');
  sb.classList.add('pdfexport');
  const done=()=>sb.classList.remove('pdfexport');
  return window.html2pdf().set(opt).from(sb).outputPdf('blob').then(
    b=>{ done(); return b; },
    e=>{ done(); throw e; }
  );
}

/* ---- Deliver a blob: share via the OS, or save/download ---- */
async function deliverFile(blob, filename, share){
  if(isNative()){
    const Filesystem=capPlugin('Filesystem'), Share=capPlugin('Share');
    const data=await blobToBase64(blob);
    if(share && Share){
      await Filesystem.writeFile({path:filename,data,directory:'CACHE',recursive:true});
      const {uri}=await Filesystem.getUri({path:filename,directory:'CACHE'});
      await Share.share({title:filename,url:uri});
      return;
    }
    // save/download: try public Documents, fall back to cache + share sheet
    try{
      await Filesystem.writeFile({path:filename,data,directory:'DOCUMENTS',recursive:true});
      toast('Saved to Documents › '+filename);
    }catch(e){
      await Filesystem.writeFile({path:filename,data,directory:'CACHE',recursive:true});
      const {uri}=await Filesystem.getUri({path:filename,directory:'CACHE'});
      if(Share){ await Share.share({title:filename,url:uri}); } else { toast('Saved: '+filename); }
    }
    return;
  }
  // Browser: native share if asked & available, else download
  if(share && navigator.canShare){
    const file=new File([blob],filename,{type:blob.type});
    if(navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file],title:filename}); return; }catch(e){ if(e&&e.name==='AbortError') return; } }
  }
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),4000);
  if(share) toast('Sharing not available here — file downloaded instead');
}

async function doReport(kind /* 'share-pdf' | 'save-pdf' | 'save-word' */){
  try{
    if(kind==='save-word'){ await deliverFile(reportWordBlob(), reportFilename()+'.doc', false); if(!isNative()) toast('Word file saved'); return; }
    toast('Preparing PDF…');
    const blob=await reportPdfBlob();
    await deliverFile(blob, reportFilename()+'.pdf', kind==='share-pdf');
  }catch(e){
    // PDF engine unavailable → fall back to the Word document
    await deliverFile(reportWordBlob(), reportFilename()+'.doc', kind==='share-pdf');
    toast('PDF unavailable — used Word instead');
  }
}
$('#sheetShare').onclick=()=>doReport('share-pdf');
$('#sheetPrint').onclick=()=>doReport('save-pdf');
$('#sheetWord').onclick =()=>doReport('save-word');
// Direct browser print (uses @media print styles) — print now or Save as PDF from the dialog
$('#sheetPrintNow').onclick=()=>window.print();

$('#btnMenu').onclick=()=>$('#menuModal').classList.add('open');
$('#miClose').onclick=()=>$('#menuModal').classList.remove('open');

/* ---- Settings (per-user: font + Visit + auto-fill; plus PIN + admin) ---- */
function applyFont(){
  const s=userSettings(DB.active);
  document.documentElement.style.setProperty('--doc-font',s.font);
  document.documentElement.style.setProperty('--doc-size',s.size);
  return s;
}
function openSettings(){
  const s=applyFont();
  $('#setFont').value=s.font; $('#setFontSize').value=s.size; $('#setNewPin').value='';
  $('#setVisit').checked      = s.visit;
  $('#setAfTime').checked     = s.autofillTime;
  $('#setAfMode').checked     = s.autofillMode;
  $('#setStickyMode').checked = s.stickyMode;
  $('#setAfTa').checked       = s.autofillTaShort;
  $('#setDiary').checked      = s.showDiary;
  $('#setAutoTa').checked     = s.autoTaFromDetail;
  $('#setTimeSource').value   = s.timeSource || 'own';
  $('#setTaFormat').value     = s.taFormat || '1';
  $('#setLang').value         = s.lang || 'en';
  $('#setWhose').textContent  = 'These settings apply to ' + (DB.p?.name || DB.active || 'this officer') + ' only.';
  const admin=DB.active===ADMIN;
  $('#adminSettings').style.display = admin?'block':'none';
  if(admin){
    renderAdminSettings();
    // refresh profiles (and their current PINs) from Supabase for an up-to-date list
    if(sbOn()){ sbClient().from('ta_profiles').select('*').then(({data})=>{ if(data){ DB.profiles=data.map(rowToProfile); renderAdminSettings(); } }); }
  }
  $('#menuModal').classList.remove('open'); $('#settingsModal').classList.add('open');
}
$('#miSettings').onclick=openSettings;
$('#settingsClose').onclick=()=>$('#settingsModal').classList.remove('open');
function saveFont(){
  setUserSetting(DB.active,'font',$('#setFont').value);
  setUserSetting(DB.active,'size',$('#setFontSize').value);
  applyFont(); toast('Font updated');
}
$('#setVisit').onchange=()=>{
  setUserSetting(DB.active,'visit',$('#setVisit').checked);
  applyVisitVisibility();
  toast($('#setVisit').checked ? 'Office Visit Report enabled' : 'Office Visit Report hidden');
};
$('#setAfTime').onchange     =()=>{ setUserSetting(DB.active,'autofillTime',$('#setAfTime').checked);   toast('Saved'); };
$('#setAfMode').onchange     =()=>{ setUserSetting(DB.active,'autofillMode',$('#setAfMode').checked);   toast('Saved'); };
$('#setStickyMode').onchange =()=>{ setUserSetting(DB.active,'stickyMode',$('#setStickyMode').checked); toast('Saved'); };
$('#setAfTa').onchange        =()=>{ setUserSetting(DB.active,'autofillTaShort',$('#setAfTa').checked); toast('Saved'); };
$('#setAutoTa').onchange      =()=>{ setUserSetting(DB.active,'autoTaFromDetail',$('#setAutoTa').checked);
  if($('#view-entry').classList.contains('active')) maybeAutoTaShort();
  toast($('#setAutoTa').checked ? 'TA short will be made from Diary detail' : 'Saved'); };
$('#setTimeSource').onchange  =()=>{ setUserSetting(DB.active,'timeSource',$('#setTimeSource').value);
  toast($('#setTimeSource').value==='all' ? 'Times will use all users’ entries' : 'Times will use your own entries'); };
$('#setDiary').onchange       =()=>{ setUserSetting(DB.active,'showDiary',$('#setDiary').checked);
  if($('#view-entry').classList.contains('active')) setToday(curToday);   // re-apply field visibility now
  toast($('#setDiary').checked ? 'Diary fields shown' : 'Diary fields hidden'); };
$('#setFont').onchange=saveFont;
$('#setFontSize').onchange=saveFont;
$('#setTaFormat').onchange   =()=>{ setUserSetting(DB.active,'taFormat',$('#setTaFormat').value);
  toast('TA Bill format '+$('#setTaFormat').value+' selected'); };
$('#setLang').onchange       =()=>{ const lang=$('#setLang').value; setUserSetting(DB.active,'lang',lang);
  applyLang(lang);
  // Re-render dynamic (JS-generated) text so the status chip, next-entry card and
  // place-aware entry labels pick up the new language right away.
  if($('#view-home').classList.contains('active')) renderHome();
  if($('#view-entry').classList.contains('active')) setToday(curToday);
  toast(lang==='ta' ? 'மொழி: தமிழ்' : 'Language: English'); };
// Unified PIN change — works in both cloud (Supabase password) and local (device PIN) modes.
async function changePin(newPin){
  if(!/^\d{4,8}$/.test(newPin)) return {ok:false, msg:'PIN must be 4–8 digits.'};
  if(sbOn()){
    try{
      // A PIN change updates the signed-in account's password. If the admin is
      // only *viewing* another officer (switched view), refuse — otherwise the
      // admin's own password would be overwritten and only that person could log in.
      const { data } = await sbClient().auth.getSession();
      const authEmail = data && data.session && data.session.user && data.session.user.email;
      if(authEmail && DB.active && authEmail.toLowerCase()!==DB.active.toLowerCase())
        return {ok:false, msg:'You can only change the PIN for the officer who is signed in. Ask them to sign in and change it themselves.'};
      const {error}=await sbClient().auth.updateUser({ password:pinToPass(newPin) });
      if(error) return {ok:false, msg:'Could not update PIN: '+error.message};
      await sbSetProfilePin(DB.active, newPin);   // keep the visible PIN column in sync
    }catch(e){ return {ok:false, msg:'Network error. Please try again.'}; }
  } else {
    if(!DB.active) return {ok:false, msg:'Sign in first.'};
    setPin(DB.active,newPin);
  }
  // update local cache so the admin list shows the new PIN immediately
  DB.profiles = DB.profiles.map(x => x.email===DB.active ? {...x, pin:newPin} : x);
  return {ok:true, msg:'PIN updated ✓'};
}
$('#setSavePin').onclick=async ()=>{
  const r=await changePin($('#setNewPin').value.trim());
  toast(r.msg); if(r.ok) $('#setNewPin').value='';
};
$('#btnChangePin').onclick=async ()=>{
  const a=$('#pNewPin').value.trim(), b=$('#pNewPin2').value.trim();
  const msg=$('#changePinMsg');
  if(a!==b){ msg.textContent='The two PINs do not match.'; msg.style.color='#b91c1c'; return; }
  const r=await changePin(a);
  msg.textContent=r.msg; msg.style.color=r.ok?'var(--ok)':'#b91c1c';
  if(r.ok){ $('#pNewPin').value=''; $('#pNewPin2').value=''; toast(r.msg); }
};

/* ---- Admin controls ---- */
function renderAdminSettings(){
  const hwx=LS.get('ta_hw_extra',[]), swx=LS.get('ta_sw_extra',[]);
  $('#customModules').innerHTML =
    hwx.map((m,i)=>`<span class="cmod">HW: <b>${esc(m)}</b> <button data-rmhw="${i}">×</button></span>`).join('')
    + swx.map((m,i)=>`<span class="cmod">SW: <b>${esc(m)}</b> <button data-rmsw="${i}">×</button></span>`).join('')
    || '<span class="hint">No custom modules added.</span>';
  $$('#customModules [data-rmhw]').forEach(b=>b.onclick=()=>{ const a=LS.get('ta_hw_extra',[]); a.splice(+b.dataset.rmhw,1); LS.set('ta_hw_extra',a); renderAdminSettings(); buildVisitControls(); });
  $$('#customModules [data-rmsw]').forEach(b=>b.onclick=()=>{ const a=LS.get('ta_sw_extra',[]); a.splice(+b.dataset.rmsw,1); LS.set('ta_sw_extra',a); renderAdminSettings(); buildVisitControls(); });

  const ps=DB.profiles.slice().sort((a,b)=>a.name.localeCompare(b.name));
  const blocked=LS.get('ta_blocked',[]);
  $('#setResetUser').innerHTML=ps.map(p=>`<option value="${esc(p.email)}">${esc(p.name)} — ${esc(p.email)}${blocked.includes(p.email)?' (BLOCKED)':''}</option>`).join('');
  $('#adminUsers').innerHTML=ps.filter(p=>p.email!==ADMIN).map(p=>`
    <div class="admin-user">
      <span><b>${esc(p.name)}</b>${p.is_sub_admin?' <span class="ur-role">🛡️ Sub-admin</span>':''}<br><span class="ur-desg">${esc(p.email)}${blocked.includes(p.email)?' · BLOCKED':''}</span>
        <br><span class="ur-pin">🔑 PIN: <b>${esc(p.pin||getPin(p.email))}</b></span></span>
      <span class="au-actions">
        <button class="mini" data-subadmin="${esc(p.email)}">${p.is_sub_admin?'Remove sub-admin':'Make sub-admin'}</button>
        <button class="mini" data-block="${esc(p.email)}">${blocked.includes(p.email)?'Unblock':'Block'}</button>
        <button class="mini del" data-remove="${esc(p.email)}">Remove</button>
      </span></div>`).join('') || '<span class="hint">No other users.</span>';
  $$('#adminUsers [data-subadmin]').forEach(b=>b.onclick=()=>toggleSubAdmin(b.dataset.subadmin));
  $$('#adminUsers [data-block]').forEach(b=>b.onclick=()=>toggleBlock(b.dataset.block));
  $$('#adminUsers [data-remove]').forEach(b=>b.onclick=()=>removeUser(b.dataset.remove));
}
// Grant / revoke the "sub-admin" (profile controller) role. Super-admin only.
function toggleSubAdmin(email){
  const arr=DB.profiles; const p=arr.find(x=>x.email===email); if(!p) return;
  p.is_sub_admin=!p.is_sub_admin; DB.profiles=arr;   // persist to local cache
  sbSetSubAdmin(email, p.is_sub_admin);
  renderAdminSettings();
  toast(p.is_sub_admin?'Granted sub-admin — can add officers':'Removed sub-admin');
}
$('#setAddHw').onclick=()=>{ const v=$('#setNewHw').value.trim(); if(!v)return; const a=LS.get('ta_hw_extra',[]); a.push(v); LS.set('ta_hw_extra',a); $('#setNewHw').value=''; renderAdminSettings(); buildVisitControls(); toast('Hardware module added'); };
$('#setAddSw').onclick=()=>{ const v=$('#setNewSw').value.trim(); if(!v)return; const a=LS.get('ta_sw_extra',[]); a.push(v); LS.set('ta_sw_extra',a); $('#setNewSw').value=''; renderAdminSettings(); buildVisitControls(); toast('Software module added'); };
$('#setResetPin').onclick=()=>{ const em=$('#setResetUser').value; if(!em)return; setPin(em,'1234'); toast('PIN reset to 1234'); };
function toggleBlock(email){ const a=LS.get('ta_blocked',[]); const i=a.indexOf(email); if(i>=0)a.splice(i,1); else a.push(email); LS.set('ta_blocked',a); sbSetBlocked(email,i<0); renderAdminSettings(); toast('User '+(i>=0?'unblocked':'blocked')); }
function removeUser(email){
  const prof=DB.profiles.find(p=>p.email===email);
  if(!confirm(`Remove ${prof?.name||email} and ALL their entries & visit reports? This cannot be undone.`)) return;
  DB.profiles=DB.profiles.filter(p=>p.email!==email);
  DB.allE=DB.allE.filter(e=>e.email!==email);
  DB.allV=DB.allV.filter(v=>v.email!==email);
  LS.set('ta_blocked',LS.get('ta_blocked',[]).filter(x=>x!==email));
  const pm=LS.get('ta_pins',{}); delete pm[email]; LS.set('ta_pins',pm);
  sbDeleteProfile(email);
  renderAdminSettings(); toast('User removed');
}

/* ---- OCR (Diary detail text) ---- */
function ensureTesseract(){ return new Promise((res,rej)=>{ if(window.Tesseract) return res();
  const s=document.createElement('script'); s.src='https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  s.onload=res; s.onerror=rej; document.head.appendChild(s); }); }
// Pre-process a photo for OCR: normalise resolution (upscale small shots, cap
// huge ones), convert to grayscale, then stretch contrast so text edges are
// crisp. This lifts Tesseract accuracy a lot on clear printed pages — the main
// gains available on-device without a cloud OCR service.
function preprocessImage(file){
  return new Promise(resolve=>{
    const url=URL.createObjectURL(file), img=new Image();
    img.onload=()=>{
      const longest=Math.max(img.width,img.height)||1;
      const target=Math.min(2200, Math.max(1600, longest));   // aim for 1600–2200px on the long side
      const scale=target/longest;
      const w=Math.max(1,Math.round(img.width*scale)), h=Math.max(1,Math.round(img.height*scale));
      const c=document.createElement('canvas'); c.width=w; c.height=h;
      const cx=c.getContext('2d'); cx.drawImage(img,0,0,w,h);
      URL.revokeObjectURL(url);
      try{
        const im=cx.getImageData(0,0,w,h), d=im.data;
        let mn=255,mx=0;
        for(let i=0;i<d.length;i+=4){                        // grayscale + find min/max
          const g=(d[i]*0.299+d[i+1]*0.587+d[i+2]*0.114)|0;
          d[i]=d[i+1]=d[i+2]=g; if(g<mn)mn=g; if(g>mx)mx=g;
        }
        const range=Math.max(1,mx-mn);
        for(let i=0;i<d.length;i+=4){                        // contrast stretch to full 0–255
          let v=((d[i]-mn)*255/range)|0; v=v<0?0:v>255?255:v;
          d[i]=d[i+1]=d[i+2]=v;
        }
        cx.putImageData(im,0,0);
      }catch(e){/* tainted/large canvas — fall back to the plain resized image */}
      c.toBlob(b=>resolve(b||file),'image/png');            // PNG keeps text edges sharp
    };
    img.onerror=()=>{ URL.revokeObjectURL(url); resolve(file); };
    img.src=url;
  });
}
let _ocrWorker=null;
async function ocrWorker(st){
  await ensureTesseract();
  if(_ocrWorker) return _ocrWorker;                 // reuse across scans (much faster after the first)
  st.textContent='Loading OCR engine (one-time)…';
  _ocrWorker=await Tesseract.createWorker('eng',1,{logger:m=>{
    if(m.status==='recognizing text') st.textContent='Scanning… '+Math.round(m.progress*100)+'%';
  }});
  try{ await _ocrWorker.setParameters({
    tessedit_pageseg_mode: '6',        // treat the photo as a single uniform block of text
    preserve_interword_spaces: '1',    // keep spacing between words
  }); }catch(e){/* older tesseract build — ignore */}
  return _ocrWorker;
}
$('#ocrBtn').onclick=()=>$('#ocrFile').click();
$('#ocrFile').onchange=async(ev)=>{
  const f=ev.target.files[0]; if(!f) return; const st=$('#ocrStatus'); const btn=$('#ocrBtn');
  btn.disabled=true; st.textContent='Preparing image…';
  try{
    const img=await preprocessImage(f);
    const w=await ocrWorker(st);
    st.textContent='Scanning…';
    const {data}=await w.recognize(img);
    const txt=(data.text||'').replace(/[ \t]+\n/g,'\n').replace(/\n{2,}/g,'\n').trim();
    if(!txt){ st.textContent='No readable text found — try a clearer, well-lit, straight photo.'; }
    else{ const box=$('#fDiaryDetail'); box.value=(box.value?box.value.trim()+'\n':'')+txt; maybeAutoTaShort(); st.textContent='✓ Added '+txt.length+' characters.'; }
  }catch(e){ st.textContent='⚠ OCR failed — it needs internet the first time. Please retry online.'; }
  btn.disabled=false; ev.target.value='';
};

/* ---- Login ---- */
$('#loginBtn').onclick=doLogin;
$('#loginPin').addEventListener('keydown',e=>{ if(e.key==='Enter') doLogin(); });
$('#miExport').onclick=async ()=>{
  const data={profiles:DB.profiles,active:DB.active,entries:DB.allE,visits:DB.allV,exported:new Date().toISOString()};
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
  await deliverFile(blob, `ta-diary-backup-${todayISO()}.json`, false);   // saves on APK too
  markBackupDone(); if(!isNative()) toast('Backup saved');
  $('#menuModal').classList.remove('open');
};

/* ---- Export ALL data to a real Excel workbook (Entries / Visits / Profiles) ---- */
async function exportExcel(){
  if(!window.XLSX){ toast('Excel engine not loaded'); return; }
  $('#menuModal').classList.remove('open'); toast('Preparing Excel…');
  const nameOf={}; DB.profiles.forEach(p=>nameOf[p.email]=p.name||'');
  const wb=XLSX.utils.book_new();
  const entries=sortEntries(DB.allE).map(e=>({
    Name:nameOf[e.email]||'', Email:e.email, Date:e.fromDate, Weekday:weekday(e.fromDate), Category:e.today,
    'From Office':e.officeFrom, 'To Office':e.officeTo, 'From Time':e.fromTime, 'To Date':e.toDate, 'To Time':e.toTime,
    Mode:e.mode, Distance:+e.distance||0, Fare:+e.fare||0, Days:+e.days||0, Trip:e.trip, Completed:e.completed,
    'Diary Detail':e.diaryDetail, 'Diary Short':e.diaryShort, 'TA Short':e.taShort, Purpose:e.purpose }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(entries.length?entries:[{Note:'No entries'}]), 'Entries');
  const visits=DB.allV.map(v=>({ Name:nameOf[v.email]||'', Email:v.email, Date:v.date, Office:v.office, Pincode:v.pincode,
    Hardware:(v.hw||[]).filter(Boolean).join(', '), Software:(v.sw||[]).filter(Boolean).join(', '),
    'APT/DTR':v.aptDtr, 'BO Balance':v.boBal, Discrepancies:v.disc, Purpose:v.purpose, Result:v.result }));
  if(visits.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(visits), 'Visits');
  const profs=DB.profiles.map(p=>({ Name:p.name, Email:p.email, Designation:p.desg, Basic:p.basic,
    'Parent Office':p.parent, Pincode:p.pincode, 'Daily DA':p.daily, Mileage:p.mileage, 'Max Bike':p.maxBike,
    'Submit To':p.submitTo, Every:p.every }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(profs), 'Profiles');
  const arr=XLSX.write(wb,{type:'array',bookType:'xlsx'});
  const blob=new Blob([arr],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  await deliverFile(blob, `ta-diary-${todayISO()}.xlsx`, false);
  markBackupDone(); if(!isNative()) toast('Excel exported ✓');
}
$('#miExcel').onclick=exportExcel;

/* =========================================================
   APT EXCEL  (journey table upload format of the APT software)
   Same sheet name, headers and all-text cells as APT's own
   Journey_Details_Template.xlsx — only the table, no headings/totals.
   ========================================================= */
const APT_HEAD=['From Date','From Time','From Place','To Date','To Time','To Place','Mode','Distance (Km)','Fare Paid','Remarks'];
const aptText=s=>String(s??'').replace(/\s+/g,' ').trim();
const aptMode=m=>{ m=aptText(m); return /^(by\s+)?train$/i.test(m)?'Rail':m; };   // APT's template calls it "Rail"
const aptNum=v=>{ const m=String(v??'').replace(/,/g,'').match(/\d+(\.\d+)?/); return m?String(+m[0]):'0'; };
/* APT accepts plain text only: letters, digits and spaces — no symbols at all (not even , or .),
   at most 50 characters (cut at a word boundary). Applied to the Remarks column only. */
const APT_MAX=50, APT_TEXT_COLS=[9];   // Remarks
function aptClean(s){
  s=aptText(String(s??'').replace(/['"`‘’“”]/g,'').replace(/[^\p{L}\p{M}\p{N}\s]/gu,' '));
  if(s.length<=APT_MAX) return s;
  const cut=s.slice(0,APT_MAX+1), sp=cut.lastIndexOf(' ');
  return (sp>APT_MAX*0.6?cut.slice(0,sp):s.slice(0,APT_MAX)).trim();
}
const aptCleanRow=r=>r.map((v,i)=>APT_TEXT_COLS.includes(i)?aptClean(v):v);

/* Bike journeys: Fare Paid = km × the officer's Mileage fare (₹/km). The officer's
   "Max bike distance" caps the km paid across the whole export, in date order, exactly as
   the TA bill summary does — so the Bike fares always add up to the summary Mileage amount
   and never exceed it. Rows after the cap is used up get 0. Distance stays the real km. */
const aptIsBike=r=>diaryMode(r[6])==='Bike';
function aptBikeFares(rows, p=DB.p){
  const rate=+p?.mileage||0, max=+p?.maxBike||0;
  if(!rate) return {rows, info:null};
  const key=r=>{ const [d,m,y]=String(r[0]).split('/'); return `${y}-${m}-${d} ${r[1]||''}`; };
  const out=rows.map(r=>r.slice());
  let left=max>0?max:Infinity, km=0, paidKm=0;
  out.map((r,i)=>i).filter(i=>aptIsBike(out[i])).sort((a,b)=>key(out[a])<key(out[b])?-1:key(out[a])>key(out[b])?1:a-b)
    .forEach(i=>{
      const d=+out[i][7]||0, use=Math.min(d,left);
      km+=d; paidKm+=use; left-=use;
      out[i][8]=String(+(use*rate).toFixed(2));
    });
  return {rows:out, info: km ? {rate,max,km,paidKm,amount:+(paidKm*rate).toFixed(2)} : null};
}
/* What goes into the APT sheet: bike fares worked out, Remarks cleaned, only the 10 APT columns.
   APT takes Mode of travel as "Road" for every journey (Bike, Bus, Jeep, …) — set here, after the
   bike fares, so the real mode is still used for those and for saving to the diary. */
const APT_MODE='Road';
const aptFinalRows=rows=>aptBikeFares(rows).rows.map(r=>{ r=r.slice(0,APT_HEAD.length); r[6]=APT_MODE; return aptCleanRow(r); });

function aptRowsFromEntries(){
  return entriesInRange().filter(e=>isField(e.today)).map(e=>[
    fmtDate(e.fromDate), fmtTime24(e.fromTime), aptText(e.officeFrom),
    fmtDate(e.toDate||e.fromDate), fmtTime24(e.toTime), aptText(e.officeTo),
    aptMode(e.mode), aptNum(e.distance), aptNum(e.fare), aptText(e.taShort||e.diaryShort||e.purpose) ]);
}
async function exportAptExcel(rows){
  if(!window.XLSX){ toast('Excel engine not loaded'); return; }
  if(!rows.length){ toast('No journeys in this period'); return; }
  rows=aptFinalRows(rows);
  const ws=XLSX.utils.aoa_to_sheet([APT_HEAD,...rows]);          // every value is a string → text cells
  Object.keys(ws).forEach(k=>{ if(/^[AD]\d+$/.test(k)) ws[k].z='@'; });   // date columns: Text format, as in the template
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'JourneyDetails');
  const arr=XLSX.write(wb,{type:'array',bookType:'xlsx'});
  try{
    await deliverFile(new Blob([arr],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}), 'APT Excel.xlsx', false);
    if(!isNative()) toast('APT Excel saved ✓');
  }catch(e){ toast('Could not save: '+e.message); }
}

/* ---- Word → APT Excel: read every table out of a Word file ----
   A table is an array of rows; a row is an array of {t:text, cont:true if this
   cell only continues a vertically merged cell above, span:true if it only
   continues a horizontally merged cell}. */
function docxTables(buf){
  const zip=XLSX.CFB.read(new Uint8Array(buf),{type:'array'});
  const file=XLSX.CFB.find(zip,'/word/document.xml');
  if(!file) throw new Error('Not a Word document');
  const xml=new DOMParser().parseFromString(new TextDecoder().decode(new Uint8Array(file.content)),'application/xml');
  const all=(n,tag)=>[...n.getElementsByTagNameNS('*',tag)];
  const up=(n,tag)=>{ for(n=n.parentNode;n;n=n.parentNode) if(n.localName===tag) return n; return null; };
  const val=n=>n&&(n.getAttribute('w:val')||n.getAttribute('val'));
  const runText=n=>{
    if(n.localName==='t') return n.textContent;
    if(n.localName==='noBreakHyphen') return '-';
    return ['br','cr','tab'].includes(n.localName) && n.parentNode.localName==='r' ? ' ' : '';
  };
  const cellText=tc=>all(tc,'p').filter(p=>up(p,'tc')===tc)
    .map(p=>all(p,'*').filter(n=>up(n,'p')===p).map(runText).join('')).join(' ');
  return all(xml,'tbl').map(tbl=>{
    const out=[];
    all(tbl,'tr').filter(tr=>up(tr,'tbl')===tbl).forEach(tr=>{
      const row=[], above=out[out.length-1]||[];
      all(tr,'tc').filter(tc=>up(tc,'tr')===tr).forEach(tc=>{
        const own=tag=>all(tc,tag).find(n=>up(n,'tc')===tc);
        const vm=own('vMerge'), cont=!!vm && val(vm)!=='restart';
        const text=cont&&above[row.length] ? above[row.length].t : aptText(cellText(tc));
        const span=+val(own('gridSpan'))||1;
        for(let i=0;i<span;i++) row.push({t:text,cont,span:i>0});
      });
      out.push(row);
    });
    return out;
  });
}
function htmlTables(text){   // ".doc" files saved by this app are HTML inside
  const doc=new DOMParser().parseFromString(text,'text/html');
  doc.querySelectorAll('br').forEach(b=>b.replaceWith(' '));
  return [...doc.querySelectorAll('table')].map(tbl=>{
    const out=[...tbl.rows].map(()=>[]);
    [...tbl.rows].forEach((tr,r)=>{
      let c=0;
      [...tr.cells].forEach(td=>{
        while(out[r][c]) c++;
        const text=aptText(td.textContent);
        for(let i=0;i<td.rowSpan && r+i<out.length;i++)
          for(let j=0;j<td.colSpan;j++) out[r+i][c+j]={t:text,cont:i>0,span:j>0};
        c+=td.colSpan;
      });
    });
    return out;
  });
}

/* ---- dates & times as people type them in Word ---- */
const APT_DATE=/\b(\d{4})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4}|\d{2})\b|\b(\d{1,2})[\s.\-]*([A-Za-z]{3})[A-Za-z]*[\s.,\-]*(\d{4}|\d{2})\b/;
function aptDate(s){
  const m=String(s||'').match(APT_DATE); if(!m) return '';
  let y,mo,d;
  if(m[1]){ y=m[1]; mo=+m[2]; d=+m[3]; }
  else if(m[4]){ d=+m[4]; mo=+m[5]; y=m[6]; }
  else { d=+m[7]; mo=MON.indexOf(m[8].toUpperCase())+1; y=m[9]; }
  if(mo<1||mo>12||d<1||d>31) return '';
  return `${String(d).padStart(2,'0')}/${String(mo).padStart(2,'0')}/${y.length===2?'20'+y:y}`;
}
function aptTime(s){
  s=String(s||'').replace(APT_DATE,' ');
  const m=s.match(/(\d{1,2})\s*[:.]\s*(\d{2})(?!\d)(?:\s*[:.]\s*\d{2})?\s*([ap])?/i)
    || s.match(/\b(\d{2})(\d{2})\b/) || s.match(/\b(\d{1,2})()\s*([ap])\.?\s*m/i);
  if(!m) return '';
  let h=+m[1]; const mi=m[2]||'00', ap=(m[3]||'').toLowerCase();
  if(ap==='p'&&h<12) h+=12;
  if(ap==='a'&&h===12) h=0;
  return h>23||+mi>59?'':`${String(h).padStart(2,'0')}:${mi}`;
}

/* Which APT column does each Word column feed? Decided from its heading text. */
function aptColumns(heads){
  const map={};
  const put=(k,i)=>{ if(map[k]===undefined) map[k]=i; };
  heads.forEach((h,i)=>{
    const s=h.toLowerCase();
    if(/remark|purpose/.test(s)) return put('remarks',i);
    if(/mileage/.test(s)) return put('mileage',i);
    if(/distance|\bdist\b|\bkms?\b/.test(s)) return put('dist',i);
    if(/fare/.test(s)) return put('fare',i);
    if(/\bmode\b|convey/.test(s)) return put('mode',i);
    if(/\bdays\b|no\.?\s*of\s*days?|\bda\s*days?\b/.test(s)) return put('days',i);
    const side=/\bfrom\b|depart/.test(s)?'from':/\bto\b|arriv/.test(s)?'to':'';
    const date=/\bdate\b/.test(s), time=/\btime\b|\bhours?\b|\bhrs\b/.test(s);
    if(date) put(side+'Date',i);
    if(time) put(side+'Time',i);
    if(!date&&!time&&side) put(side+'Place',i);
  });
  // one key per APT column: a plain "Date"/"Time" heading feeds the From side, Mileage stands in for Distance
  const m={...map};
  if(m.fromDate===undefined) m.fromDate=map.Date;
  if(m.fromTime===undefined) m.fromTime=map.Time;
  if(m.dist===undefined) m.dist=map.mileage;
  const out={}; APT_FIELDS.forEach(f=>{ if(m[f.k]!==undefined) out[f.k]=m[f.k]; });
  return out;
}
/* The APT columns, in sheet order; `req` = needed to read a journey at all.
   `db` = not an APT column: only kept with the journey when it is saved to the diary. */
const APT_FIELDS=[
  {k:'fromDate',l:'From Date',req:1},{k:'fromTime',l:'From Time'},{k:'fromPlace',l:'From Place',req:1},
  {k:'toDate',l:'To Date'},{k:'toTime',l:'To Time'},{k:'toPlace',l:'To Place',req:1},
  {k:'mode',l:'Mode'},{k:'dist',l:'Distance (Km)'},{k:'fare',l:'Fare Paid'},{k:'remarks',l:'Remarks'},
  {k:'days',l:'No. of days',db:1}];
const aptMapOk=m=>!!m && APT_FIELDS.every(f=>!f.req||m[f.k]!==undefined);

/* Every table that holds dated rows: its headings (text above the first dated row),
   the column map guessed from them, and the first dated row as a sample. */
function aptLayouts(tables){
  return tables.map(tb=>{
    const width=Math.max(0,...tb.map(r=>r.length));
    const first=tb.findIndex(r=>r.some(c=>c&&aptDate(c.t)));
    if(first<0) return null;
    const heads=Array.from({length:width},(_,i)=>{
      const parts=[];
      tb.slice(0,first).forEach(r=>{ const c=r[i]; if(c&&c.t&&!c.cont&&!parts.includes(c.t)) parts.push(c.t); });
      return parts.join(' ');
    });
    const sample=Array.from({length:width},(_,i)=>{   // first non-empty value below the headings
      for(const r of tb.slice(first)){ const c=r[i]; if(c&&c.t) return c.t; } return '';
    });
    return {tb,first,width,heads,sample,auto:aptColumns(heads)};
  }).filter(Boolean);
}
/* The table the user maps: the first one whose headings were recognised, else the longest. */
const aptMainLayout=ls=>ls.find(l=>aptMapOk(l.auto)) || ls.slice().sort((a,b)=>(b.tb.length-b.first)-(a.tb.length-a.first))[0];

/* All journey tables → APT rows. Tables as wide as the main one use the confirmed map
   (continuation pages often repeat or drop the headings); others use their own headings.
   `skipped` = dated rows without From / To place. */
function aptRowsFromLayouts(layouts, main, mainMap){
  const rows=[]; let skipped=0;
  layouts.forEach(L=>{
    const map = L.width===main.width ? mainMap : (aptMapOk(L.auto) ? L.auto : null);
    if(!map) return;
    let prevDate='';
    L.tb.slice(L.first).forEach(r=>{
      if(r.some(c=>c&&/^(grand\s+|sub\s*-?\s*)?total\b/i.test(c.t))) return;
      const cell=k=>{ const c=r[map[k]]; return c&&!c.span?c.t:''; };
      const num=k=>{ const c=r[map[k]]; return c&&!c.cont&&!c.span?aptNum(c.t):'0'; };   // a merged amount counts once
      const ownDate=aptDate(cell('fromDate'));
      const fromPlace=cell('fromPlace'), toPlace=cell('toPlace');
      if(!fromPlace||!toPlace){ if(ownDate) skipped++; return; }
      const fromDate=ownDate||prevDate; prevDate=fromDate;
      const time=side=>aptTime(cell(side+'Time')||cell(side+'Date'));   // "Date & Time" columns hold both
      rows.push([fromDate, time('from'), fromPlace, aptDate(cell('toDate'))||fromDate, time('to'), toPlace,
        aptMode(cell('mode')), num('dist'), num('fare'), cell('remarks'),
        map.days===undefined?'':num('days')]);   // [10] = No. of days: for the diary only, never exported
    });
  });
  return {rows,skipped};
}

/* ---- Column mapping: ask when something is not matched, then show the final mapping to confirm.
   A confirmed mapping is remembered for files with the same headings. ---- */
const colLetter=i=>{ let s=''; for(i++;i>0;i=Math.floor((i-1)/26)) s=String.fromCharCode(65+(i-1)%26)+s; return s; };
const aptHeadSig=L=>L.width+'|'+L.heads.map(h=>h.toLowerCase()).join('|');
function aptColName(L,i){ return `${colLetter(i)} · ${L.heads[i]||'(no heading)'}`; }
const aptUnused=(L,map)=>{ const used=new Set(Object.values(map));
  return L.heads.map((h,i)=>i).filter(i=>!used.has(i) && (L.heads[i]||L.sample[i])); };

async function askAptMapping(L, start){
  const opts=sel=>`<option value="">— Not in file —</option>`+L.heads.map((h,i)=>
    `<option value="${i}"${sel===i?' selected':''}>${esc(aptColName(L,i))}${L.sample[i]?' (e.g. '+esc(L.sample[i].slice(0,24))+')':''}</option>`).join('');
  const html=`Pick which column of your file goes into each APT column. <b>*</b> = needed.<br>
    <span style="font-size:12px">If From / To Time is not set, the time is read from the Date column.
    <b>No. of days</b> is not put in the APT Excel — it is only saved with the journeys in your diary.</span>
    <div style="margin-top:12px">${APT_FIELDS.map(f=>`
      <label style="display:grid;grid-template-columns:104px 1fr;gap:8px;align-items:center;margin:0 0 6px;font-size:13px;font-weight:700;color:var(--ink)">${f.l}${f.req?' *':''}${f.db?'<br><span style="font-weight:400;font-size:11px">diary only</span>':''}
        <select data-f="${f.k}" style="padding:8px 10px;font-size:13px">${opts(start[f.k])}</select></label>`).join('')}</div>`;
  const read=()=>{ const m={}; $$('#askMsg select[data-f]').forEach(s=>{ if(s.value!=='') m[s.dataset.f]=+s.value; }); return m; };
  const k=await askChoice('Map columns', html,
    [{key:'next',label:'Next — review mapping',primary:true},{key:'cancel',label:'Cancel'}],
    ()=>{ const upd=()=>{ $('#askBtns [data-k="next"]').disabled=!aptMapOk(read()); };
          $$('#askMsg select').forEach(s=>s.onchange=upd); upd(); });
  return k==='next'?read():null;
}
function aptMappingSummary(L,map){
  const unused=aptUnused(L,map);
  return `<table class="aptt" style="width:100%;font-size:13px"><thead><tr><th>APT column</th><th>From your file</th><th>Sample</th></tr></thead><tbody>
    ${APT_FIELDS.map(f=>{ const i=map[f.k];
      return `<tr><td><b>${f.l}</b>${f.db?'<br><span style="font-size:11px">diary only, not in APT</span>':''}</td>`+(i===undefined
        ? `<td class="aptmiss" colspan="2">${/Time$/.test(f.k)?'— (taken from the Date column)':/^toDate$/.test(f.k)?'— (same as From Date)':f.k==='days'?'— (worked out from the times)':'— (left blank)'}</td>`
        : `<td>${esc(aptColName(L,i))}</td><td>${esc(L.sample[i]||'')}</td>`)+`</tr>`; }).join('')}
    </tbody></table>`+
    (unused.length?`<div style="margin-top:10px;font-size:13px">Not used: ${unused.map(i=>esc(aptColName(L,i))).join(', ')}</div>`:'');
}
/* Resolves with the confirmed map, or null if the user cancelled. */
async function confirmAptMapping(L){
  const saved=LS.get('ta_apt_colmaps',{}), sig=aptHeadSig(L);
  let map=saved[sig] ? {...saved[sig]} : {...L.auto};
  // Ask first when a needed column is missing or a column of the file is not used (unless already decided for these headings)
  if(!aptMapOk(map) || (!saved[sig] && aptUnused(L,map).length)){ map=await askAptMapping(L,map); if(!map) return null; }
  for(;;){
    const k=await askChoice('Mapping summary', aptMappingSummary(L,map),
      [{key:'ok',label:'Confirm & convert',primary:true},{key:'edit',label:'Change mapping'},{key:'cancel',label:'Cancel'}]);
    if(k==='ok'){ saved[sig]=map; LS.set('ta_apt_colmaps',saved); return map; }
    if(k!=='edit') return null;
    const m=await askAptMapping(L,map); if(!m) return null; map=m;
  }
}

function docAptPreview(rows,skipped,name){
  const missing=rows.filter(r=>r.slice(0,7).some(v=>!v)).length;
  const bike=aptBikeFares(rows).info, shown=aptFinalRows(rows);
  const bikeNote=bike?` Bike fare = km × ₹${bike.rate}`+(bike.max>0?`, limited to the maximum ${bike.max} km`:'')+
    `: ${bike.paidKm} of ${bike.km} km paid = <b>₹${bike.amount}</b> (same as the Mileage in the TA bill summary).`:
    (rows.some(aptIsBike)&&!(+DB.p?.mileage)?' Bike fare is not worked out — set the Mileage fare (₹/km) in your Profile.':'');
  return `<div class="doc">
    <h2>APT Excel — ${esc(name)}</h2>
    <div class="kv"><b>${rows.length}</b> journey(s) found.${skipped?` <b>${skipped}</b> dated row(s) without From / To place were left out.`:''}${missing?` <b>${missing}</b> row(s) have blank cells (shaded) — fill them in the Excel before uploading.`:''}${bikeNote}</div>
    <table class="aptt"><thead><tr>${APT_HEAD.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${shown.map(r=>`<tr>${r.map((v,i)=>`<td${!v&&i<7?' class="aptmiss"':''}>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>
  </div>`;
}
/* ---- Excel / CSV → the same table shape as docxTables: one table per sheet.
   Real Excel dates & times are written out as dd/mm/yyyy and HH:MM so the
   journey reader sees them exactly as it would in a Word table. ---- */
function excelTables(wb){
  const p2=n=>String(n).padStart(2,'0');
  const cellText=c=>{
    if(!c) return '';
    if(c.t==='n' && c.z && XLSX.SSF.is_date(c.z)){
      const mins=Math.round((c.v%1)*1440)%1440;   // nearest minute (stored times like 0.70833 are 16:59:59.9)
      const d=XLSX.SSF.parse_date_code(Math.floor(c.v)); if(!d) return '';
      const time=`${p2(Math.floor(mins/60))}:${p2(mins%60)}`, hasTime=mins>0;
      if(c.v<1) return time;                                  // a time-only cell
      return `${p2(d.d)}/${p2(d.m)}/${d.y}`+(hasTime?' '+time:'');
    }
    return aptText(c.w!=null?c.w:c.v);
  };
  return wb.SheetNames.map(n=>{
    const ws=wb.Sheets[n]; if(!ws||!ws['!ref']) return [];
    const R=XLSX.utils.decode_range(ws['!ref']);
    const out=[];
    for(let r=R.s.r;r<=R.e.r;r++){
      const row=[];
      for(let c=R.s.c;c<=R.e.c;c++) row.push({t:cellText(ws[XLSX.utils.encode_cell({r,c})]),cont:false,span:false});
      out.push(row);
    }
    (ws['!merges']||[]).forEach(m=>{   // merged cells: copy the text, mark the copies as continuations
      const top=out[m.s.r-R.s.r]?.[m.s.c-R.s.c]; if(!top) return;
      for(let r=m.s.r;r<=m.e.r;r++) for(let c=m.s.c;c<=m.e.c;c++){
        if(r===m.s.r&&c===m.s.c) continue;
        const cell=out[r-R.s.r]?.[c-R.s.c]; if(!cell) continue;
        cell.t=top.t; cell.cont=r>m.s.r; cell.span=c>m.s.c;
      }
    });
    return out;
  });
}
async function convertWord(file){
  if(!window.XLSX){ toast('Excel engine not loaded'); return; }
  try{
    const buf=await file.arrayBuffer(), b=new Uint8Array(buf);
    const zipHas=p=>{ try{ return !!XLSX.CFB.find(XLSX.CFB.read(b,{type:'array'}),p); }catch(e){ return false; } };
    const ext=(file.name.match(/\.([a-z0-9]+)$/i)||[])[1]?.toLowerCase()||'';
    let tables, kind='Word';
    if(ext==='csv'){ kind='Excel'; tables=excelTables(XLSX.read(new TextDecoder().decode(b),{type:'string',raw:true})); }
    else if(b[0]===0x50&&b[1]===0x4B){
      if(zipHas('/xl/workbook.xml')){ kind='Excel'; tables=excelTables(XLSX.read(b,{type:'array',cellNF:true})); }
      else tables=docxTables(buf);
    }
    else if(b[0]===0xD0&&b[1]===0xCF){
      if(/^xl/.test(ext) || zipHas('Workbook') || zipHas('Book')){ kind='Excel'; tables=excelTables(XLSX.read(b,{type:'array',cellNF:true})); }
      else { alert('This is an old-format Word file (.doc).\n\nOpen it in Word, choose Save As → Word Document (.docx), then upload that file.'); return; }
    }
    else tables=htmlTables(new TextDecoder().decode(b));
    const layouts=aptLayouts(tables);
    if(!layouts.length){ alert(`No journey table found in this ${kind} file.\n\nThe table needs rows with dates (e.g. 03/11/2026).`); return; }
    const main=aptMainLayout(layouts);
    const map=await confirmAptMapping(main); if(!map) return;
    const {rows,skipped}=aptRowsFromLayouts(layouts,main,map);
    if(!rows.length){ alert('No journeys could be read with this mapping.\n\nCheck that From Place and To Place point to the right columns.'); return; }
    await offerSaveAptRows(rows);   // right after the mapping is confirmed: keep these journeys in the diary?
    openSheet('APT Excel', docAptPreview(rows,skipped,file.name), ()=>exportAptExcel(rows));
  }catch(e){ console.warn('word/excel convert',e); alert('Could not read this file. Upload a Word (.docx) or Excel (.xlsx, .xls, .csv) file.'); }
}

/* ---- A small choice dialog: resolves with the key of the button tapped (null if closed). ---- */
function askChoice(title, html, buttons, onOpen){
  return new Promise(res=>{
    const m=$('#askModal');
    $('#askTitle').textContent=title; $('#askMsg').innerHTML=html;
    $('#askBtns').innerHTML=buttons.map((b,i)=>
      `<button class="btn ${b.primary?'primary':'ghost'} block" data-k="${b.key}" style="margin-top:${i?8:0}px">${esc(b.label)}</button>`).join('');
    const done=k=>{ m.classList.remove('open'); m.onclick=null; res(k); };
    $$('#askBtns [data-k]').forEach(b=>b.onclick=ev=>{ ev.stopPropagation(); done(b.dataset.k); });
    m.onclick=ev=>{ if(ev.target===m) done(null); };
    if(onOpen) onOpen(m);
    m.classList.add('open'); m.querySelector('.modal-card').scrollTop=0;
  });
}

/* ---- Word → APT rows → diary entries for the signed-in officer ---- */
const isoFromDMY=s=>{ const m=String(s||'').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m?`${m[3]}-${m[2]}-${m[1]}`:''; };
function diaryMode(m){
  const s=aptText(m).toLowerCase();
  if(/rail|train/.test(s)) return 'Train';
  if(/bus/.test(s)) return 'Bus';
  if(/bike|two.?wheel|motor|scooter/.test(s)) return 'Bike';
  if(/walk|foot/.test(s)) return 'Walk';
  return aptText(m);
}
function aptRowsToEntries(rows){
  const parent=(DB.p?.parent||'').trim().toLowerCase();
  const fileDays=rows.some(r=>r[10]!==undefined&&r[10]!=='');   // "No. of days" column was mapped
  const list=rows.map(r=>{
    const remarks=aptText(r[9]), mode=diaryMode(r[6]);
    return { id:uid(), email:DB.active, today:'Outside', leaveType:'',
      fromDate:isoFromDMY(r[0]), fromTime:r[1]||'', officeFrom:r[2],
      toDate:isoFromDMY(r[3])||isoFromDMY(r[0]), toTime:r[4]||'', officeTo:r[5],
      mode, distance:+r[7]||0, fare:/^(bike|walk)$/i.test(mode)?0:(+r[8]||0),
      diaryDetail:remarks, diaryShort:'', taShort:remarks, purpose:remarks, days:fileDays?(+r[10]||0):0 };
  }).filter(e=>e.fromDate);
  // Trip numbers continue after the officer's existing trips; a leg ending at HQ closes the trip.
  let trip=Math.max(0,...DB.e.map(e=>+e.trip||0))+1, open=false;
  sortEntries(list).forEach(e=>{
    e.trip=trip; e.tripType=open?'Return':'Start';
    const home=parent && e.officeTo.trim().toLowerCase()===parent;
    e.completed=home?'Yes':'No';
    if(home && !fileDays){
      // DA days for the day, as the entry form works it out: first start → this arrival, if any leg > 8 km
      const day=list.filter(x=>x.fromDate===e.fromDate);
      const start=day.map(x=>x.fromTime).filter(Boolean).sort()[0];
      const maxDist=Math.max(0,...day.map(x=>x.distance));
      if(start && e.toTime && maxDist>8) e.days=daFraction(tripHours(e.fromDate,start,e.toDate,e.toTime));
    }
    if(home){ trip++; open=false; } else open=true;
  });
  return list;
}
async function offerSaveAptRows(rows){
  if(!DB.p || !DB.active){ toast('Set up a Profile to save journeys to the diary'); return; }
  const who=esc(DB.p.name||DB.active);
  const want=await askChoice('Save to your diary?',
    `Do you also want to keep these <b>${rows.length}</b> journey(s) in the diary of <b>${who}</b>?<br>`+
    `They can then be used later in TA bills, the diary and other reports.`,
    [{key:'yes',label:'Yes, save to my diary',primary:true},{key:'no',label:'No, only make the APT Excel'}]);
  if(want!=='yes') return;

  const entries=aptRowsToEntries(rows);
  if(!entries.length){ toast('No valid dates to save'); return; }
  const norm=s=>String(s||'').trim().toLowerCase();
  const mine=DB.e, usedDates=new Set(mine.map(e=>e.fromDate));
  const isDup=n=>mine.some(e=>e.fromDate===n.fromDate && norm(e.officeFrom)===norm(n.officeFrom)
    && norm(e.officeTo)===norm(n.officeTo) && (!e.fromTime||!n.fromTime||e.fromTime===n.fromTime));
  const dups=entries.filter(isDup);
  const onUsed=entries.filter(n=>usedDates.has(n.fromDate));
  let toSave=entries;
  if(onUsed.length){
    const dates=[...new Set(onUsed.map(e=>e.fromDate))].sort();
    const fresh=entries.filter(n=>!usedDates.has(n.fromDate));
    const pick=await askChoice('Already in your diary',
      (dups.length?`<b>${dups.length}</b> journey(s) look like duplicates — same date, time and places are already saved.<br>`:'')+
      `<b>${onUsed.length}</b> journey(s) fall on ${dates.length} date(s) that already have diary entries:<br>`+
      `<span style="font-size:13px">${dates.map(fmtDate).join(', ')}</span><br><br>`+
      `Do you still want to keep them in the database?`,
      [{key:'all',label:`Yes, save all ${entries.length} (keep duplicates)`,primary:true},
       ...(fresh.length?[{key:'new',label:`Save only the ${fresh.length} on new dates`}]:[]),
       {key:'none',label:'No, don\'t save'}]);
    if(pick==='all') toSave=entries;
    else if(pick==='new') toSave=fresh;
    else { toast('Not saved to diary'); return; }
  }
  DB.allE=[...DB.allE, ...toSave];
  toSave.forEach(sbUpsertEntry);
  toast(`${toSave.length} journey(s) saved to diary ✓`);
}
$('#aptWordFile').onchange=e=>{ const f=e.target.files[0]; e.target.value=''; if(f) convertWord(f); };
$('#sheetApt').onclick=()=>{ if(sheetAptExport) sheetAptExport(); };

/* ---- Weekly backup reminder (admin) ---- */
function markBackupDone(){ LS.set('ta_last_backup', todayISO()); refreshBackupBell(); }
function daysSinceBackup(){ const d=LS.get('ta_last_backup',null); return d? Math.floor((new Date(todayISO())-new Date(d))/864e5) : Infinity; }
function backupDue(){ return daysSinceBackup()>=7; }
function refreshBackupBell(){
  const admin=DB.active===ADMIN, bell=$('#btnBell'); if(!bell) return;
  bell.style.display = admin ? '' : 'none';
  const dot=$('#bellDot'); if(dot) dot.style.display = (admin && backupDue()) ? '' : 'none';
}
function openBackupModal(){
  const n=daysSinceBackup(), last=LS.get('ta_last_backup',null);
  $('#backupMsg').innerHTML = last
    ? `Last backup: <b>${fmtDate(last)}</b> (${n===0?'today':n+' day'+(n>1?'s':'')+' ago'}).<br>`+(backupDue()?'⚠️ It\'s time for your weekly backup.':'You\'re up to date — you can back up again anytime.')
    : `No backup has been taken on this device yet.<br>Please export a backup to keep the data safe.`;
  $('#menuModal').classList.remove('open'); $('#backupModal').classList.add('open');
}
$('#btnBell').onclick=openBackupModal;
$('#bkClose').onclick=()=>$('#backupModal').classList.remove('open');
$('#bkJson').onclick=()=>{ $('#backupModal').classList.remove('open'); $('#miExport').click(); };
$('#bkExcel').onclick=()=>{ $('#backupModal').classList.remove('open'); exportExcel(); };
$('#miImport').onclick=()=>$('#importFile').click();
$('#importFile').onchange=(ev)=>{
  const f=ev.target.files[0]; if(!f) return; const r=new FileReader();
  r.onload=()=>{ try{ const d=JSON.parse(r.result);
    if(Array.isArray(d.profiles)) DB.profiles=d.profiles; else if(d.profile) DB.profiles=[d.profile];
    if(d.active) DB.active=d.active;
    if(Array.isArray(d.entries)) DB.allE=d.entries;
    if(Array.isArray(d.visits)) DB.allV=d.visits;
    toast('Backup imported ✓'); $('#menuModal').classList.remove('open'); renderHeader(); go('home');
  }catch{ toast('Invalid backup file'); } };
  r.readAsText(f);
};
$('#miReseed').onclick=()=>{ if(confirm('Reload the sample data from the Excel export? This replaces current data.')){ loadSeed(true); $('#menuModal').classList.remove('open'); renderHeader(); go('home'); toast('Sample data reloaded'); } };
$('#miLogout').onclick=logout;
$('#setLogout').onclick=logout;
$('#miClear').onclick=()=>{ if(confirm('Delete ALL data for ALL officers? Cannot be undone.')){ ['ta_profiles','ta_entries','ta_visits','ta_active'].forEach(k=>localStorage.removeItem(k)); $('#menuModal').classList.remove('open'); renderHeader(); toast('All data cleared'); go('home'); } };

/* =========================================================
   HELPERS
   ========================================================= */
function esc(s){ return (s??'').toString().replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function toast(m){ const t=$('#toast'); t.textContent=m; t.classList.add('show'); clearTimeout(t._t); t._t=setTimeout(()=>t.classList.remove('show'),2200); }
function numWords(n){
  n=Math.round(n); if(n===0) return 'Rupees Zero';
  const a=['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const b=['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  const two=x=>x<20?a[x]:b[Math.floor(x/10)]+(x%10?' '+a[x%10]:'');
  const three=x=>x>=100?a[Math.floor(x/100)]+' Hundred'+(x%100?' '+two(x%100):''):two(x);
  let out='',cr=Math.floor(n/1e7);n%=1e7;let l=Math.floor(n/1e5);n%=1e5;let th=Math.floor(n/1e3);n%=1e3;
  if(cr)out+=three(cr)+' Crore ';if(l)out+=three(l)+' Lakh ';if(th)out+=three(th)+' Thousand ';if(n)out+=three(n);
  return 'Rupees '+out.trim();
}

/* =========================================================
   SEED / INIT
   ========================================================= */
function loadSeed(force){
  if(!window.TA_SEED) return;
  if(!force && DB.profiles.length) return;
  DB.profiles=window.TA_SEED.profiles||[];
  DB.allE=window.TA_SEED.entries||[];
  DB.allV=window.TA_SEED.visits||[];
  DB.active=window.TA_SEED.active||(DB.profiles[0]?.email||'');
}
(function init(){
  loadSeed(false);
  applyFont();
  const now=new Date(),y=now.getFullYear(),m=now.getMonth();
  if(now.getDate()<=15){ $('#rpFrom').value=iso(y,m,1); $('#rpTo').value=iso(y,m,15); }
  else{ $('#rpFrom').value=iso(y,m,16); $('#rpTo').value=iso(y,m+1,0); }
  $('#rpQuick button[data-q="thisFN"]').classList.add('active');
  buildVisitControls();
  renderHeader(); renderHome();

  // ----- Always require a fresh login. No device stays bound to a person; -----
  // ----- anyone can open the app and sign in with their email + PIN.      -----
  localStorage.removeItem('ta_session');
  if(sbOn()){ try{ sbClient().auth.signOut(); }catch(e){} }
  showLogin();
})();
