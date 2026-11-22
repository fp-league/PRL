/* PRL — Pinnacle Racing League site */
(() => {
'use strict';

const PASS_HASH = '348a3d21c3b40791b354104a13439c3d3a063de128cb7a2d676bbc17704a3f47';  // PBKDF2-SHA256, 250k rounds
const PASS_SALT = 'prl-admin-v2';
const GH = { owner:'fp-league', repo:'prl', branch:'main', path:'data.json' };
const API = `https://api.github.com/repos/${GH.owner}/${GH.repo}`;
const TOKEN_KEY = 'prl_gh_token';
const app = document.getElementById('app');

/* ---------- data (live from GitHub) ---------- */
const clone = o => JSON.parse(JSON.stringify(o));
let D = null;
const TIERED = ['home','standings','teams','drivers','calendar','results','driver'];
let tier = 't1';
try { tier = localStorage.getItem('prl_tier') || 't1'; } catch(e){}
function setData(o){
  if (!o || typeof o !== 'object') throw new Error('bad data');
  o = deepClean(o);
  o.league = o.league && typeof o.league === 'object' ? o.league : { name:'PRL', full:'Pinnacle Racing League', season:'' };
  o.points = Array.isArray(o.points) && o.points.length ? o.points.map(n => Math.max(0, Math.min(100, +n || 0))).slice(0, 30) : [25,18,15,12,10,8,6,4,2,1];
  if (o.tiers && typeof o.tiers === 'object') for (const t of Object.values(o.tiers)) ['drivers','calendar','results'].forEach(k => { if (!Array.isArray(t[k])) t[k] = []; });
  // migrate old single-tier format
  if (!o.tiers) { o.tiers = { t1:{ name:'Tier 1', drivers:o.drivers||[], calendar:o.calendar||[], results:o.results||[] }, t2:{ name:'Tier 2', drivers:[], calendar:[], results:[] } }; }
  delete o.drivers; delete o.calendar; delete o.results;
  o.teams = o.teams || []; o.news = o.news || []; o.transfers = o.transfers || []; o.hall = o.hall || []; o.archive = o.archive || []; o.live = o.live || { mode:'auto', url:'', note:'' };
  if (!o.tiers[tier]) tier = Object.keys(o.tiers)[0];
  ['drivers','calendar','results'].forEach(k => Object.defineProperty(o, k, {
    get(){ return o.tiers[tier][k]; }, set(v){ o.tiers[tier][k] = v; }, enumerable:false, configurable:true }));
  D = o; return o;
}
const tierIds = () => Object.keys(D.tiers);
const tierName = (id = tier) => (D.tiers[id] && D.tiers[id].name) || id.toUpperCase();
let tokenMem = '';                                   // decrypted key lives in memory only
const getToken = () => tokenMem;
const ENC_KEY = 'prl_gh_key_enc';
const hasStoredKey = () => { try { return !!localStorage.getItem(ENC_KEY) || !!localStorage.getItem(TOKEN_KEY); } catch(_) { return false; } };
const _b64e = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const _b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function _aesKey(pass, salt){
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name:'PBKDF2', salt, iterations:250000, hash:'SHA-256' }, base, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}
async function storeKey(tok, pass){
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name:'AES-GCM', iv }, await _aesKey(pass, salt), new TextEncoder().encode(tok));
  localStorage.setItem(ENC_KEY, JSON.stringify({ salt:_b64e(salt), iv:_b64e(iv), ct:_b64e(ct) }));
  localStorage.removeItem(TOKEN_KEY);
}
async function unlockKey(pass){
  try {
    const old = localStorage.getItem(TOKEN_KEY);           // migrate keys saved by the old version
    if (old) { await storeKey(old, pass); tokenMem = old; return true; }
    const j = JSON.parse(localStorage.getItem(ENC_KEY) || 'null'); if (!j) return false;
    const pt = await crypto.subtle.decrypt({ name:'AES-GCM', iv:_b64d(j.iv) }, await _aesKey(pass, _b64d(j.salt)), _b64d(j.ct));
    tokenMem = new TextDecoder().decode(pt); return true;
  } catch(_) { return false; }
}
function forgetKey(){ tokenMem = ''; try { localStorage.removeItem(ENC_KEY); localStorage.removeItem(TOKEN_KEY); } catch(_){} }
const ghHeaders = (raw) => {
  const h = { 'Accept': raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' };
  const t = getToken(); if (t) h.Authorization = 'Bearer ' + t;
  return h;
};
async function loadData(){
  // 1) straight from the repo via the GitHub API (always the newest version)
  try {
    const r = await fetch(`${API}/contents/${GH.path}?ref=${GH.branch}&t=${Date.now()}`, { headers: ghHeaders(true), cache:'no-store' });
    if (r.ok) return await r.json();
  } catch(e){}
  // 2) fallback: the copy served by GitHub Pages
  const r2 = await fetch(`${GH.path}?t=${Date.now()}`, { cache:'no-store' });
  if (!r2.ok) throw new Error('No data');
  return await r2.json();
}

/* ---------- input hygiene ---------- */
const safeUrl = u => { u = String(u || '').trim(); if (!u) return '';
  if (/^https:\/\//i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) return '';   // no javascript:, data:, http:, etc.
  return /^[\w./-]+$/.test(u) ? u : ''; };
const LIM = { name:60, title:140, body:6000, bio:600, note:600, def:200 };
function clean(v, k){
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v;
  if (typeof v !== 'string') return v;
  v = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (k === 'image' || k === 'photo' || k === 'url') return safeUrl(v);
  if (k === 'color') return /^#[0-9a-f]{3,8}$/i.test(v) ? v : '#888888';
  return v.slice(0, LIM[k] || LIM.def);
}
function deepClean(o, k){
  if (Array.isArray(o)) return o.slice(0, 500).map(x => deepClean(x, k));
  if (o && typeof o === 'object') { const r = {}; for (const [kk, vv] of Object.entries(o)) { if (kk === '__proto__' || kk === 'constructor' || kk === 'prototype') continue; r[kk] = deepClean(vv, kk); } return r; }
  return clean(o, k);
}

/* ---------- auto-save: every admin change is committed to the repo ---------- */
const b64 = s => { const b = new TextEncoder().encode(s); let bin = ''; b.forEach(x => bin += String.fromCharCode(x)); return btoa(bin); };
let syncTimer = null, syncMsgs = [], syncing = false, syncAgain = false;
function setSync(state, text){
  const el = document.getElementById('syncState');
  if (el) { el.className = 'sync ' + state; el.innerHTML = text; }
  setSync.last = [state, text];
}
function save(msg){
  toast(msg || 'Saved');
  syncMsgs.push(msg || 'update');
  setSync('pending', '● Saving…');
  clearTimeout(syncTimer); syncTimer = setTimeout(sync, 900);
}
async function sync(){
  if (syncing) { syncAgain = true; return; }
  if (!getToken()) { setSync('err', '⚠ Not connected to GitHub — changes not live'); return; }
  syncing = true;
  const message = 'Admin: ' + [...new Set(syncMsgs)].join(', ');
  syncMsgs = [];
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      let sha;
      const g = await fetch(`${API}/contents/${GH.path}?ref=${GH.branch}&t=${Date.now()}`, { headers: ghHeaders(), cache:'no-store' });
      if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error(g.status);
      const p = await fetch(`${API}/contents/${GH.path}`, { method:'PUT', headers: { ...ghHeaders(), 'Content-Type':'application/json' },
        body: JSON.stringify({ message, content: b64(JSON.stringify(D, null, 2) + '\n'), sha, branch: GH.branch }) });
      if (p.ok) { setSync('ok', '✓ Live — saved ' + new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})); break; }
      if (p.status === 409 || p.status === 422) continue;   // file changed underneath us — grab new sha and retry
      if (p.status === 401 || p.status === 403) throw new Error('auth');
      throw new Error(p.status);
    }
  } catch(e) {
    setSync('err', e.message === 'auth' ? '⚠ GitHub token rejected — reconnect in Settings' : '⚠ Save failed — will retry');
    if (e.message !== 'auth') { syncMsgs.push('retry'); syncTimer = setTimeout(sync, 5000); }
  }
  syncing = false;
  if (syncAgain) { syncAgain = false; sync(); }
}
/* upload an image file into the repo (resized), returns its path */
async function uploadImage(file, base, dir = 'tracks'){
  if (!getToken()) throw new Error('auth');
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new Error('type');
  if (file.size > 10 * 1024 * 1024) throw new Error('size');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  const png = /png|webp|gif|svg/.test(file.type);   // keep transparency for track maps
  const blob = await new Promise(r => cv.toBlob(r, png ? 'image/png' : 'image/jpeg', .88));
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
  const path = `assets/${dir}/${base}-${Date.now().toString(36)}.${png ? 'png' : 'jpg'}`;
  const res = await fetch(`${API}/contents/${path}`, { method:'PUT', headers:{ ...ghHeaders(), 'Content-Type':'application/json' },
    body: JSON.stringify({ message:`Admin: track image ${path}`, content:data, branch:GH.branch }) });
  if (res.status === 401 || res.status === 403) throw new Error('auth');
  if (!res.ok) throw new Error('upload');
  return path;
}
window.addEventListener('beforeunload', e => { if (syncMsgs.length || syncing) { e.preventDefault(); e.returnValue = ''; } });
const uid = p => p + Math.random().toString(36).slice(2, 8);

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isRes = d => d && d.role === 'Reserve';
const team = id => D.teams.find(t => t.id === id) || { name: '—', color: '#555', id: '' };
const driver = id => D.drivers.find(d => d.id === id) || { name: 'Unknown', number: '', team: '' };
const flag = cc => (cc && cc.length === 2) ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1F1A5 + c.charCodeAt(0))) : '';
const carSVG = (c, n) => window.carTop(c, n);
const carSide = (c, n) => window.carSide(c, null, n);
const fmtDate = (s, opts) => { const d = new Date(s); return isNaN(d) ? esc(s) : d.toLocaleDateString('en-GB', opts || { day:'numeric', month:'short', year:'numeric' }); };
const fmtTime = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' }); };
const byRound = () => [...D.calendar].sort((a,b) => a.round - b.round);
const resultFor = r => D.results.find(x => x.round === r);

function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------- standings engine ---------- */
function compute(upTo = Infinity){
  const pts = D.points || [25,18,15,12,10,8,6,4,2,1];
  const ds = {}, ts = {};
  D.drivers.forEach(d => ds[d.id] = { id:d.id, pts:0, wins:0, pods:0, poles:0, fl:0, starts:0, best:99, finishes:[] });
  D.teams.forEach(t => ts[t.id] = { id:t.id, pts:0, wins:0, pods:0, best:99 });
  [...D.results].filter(r => r.round <= upTo).sort((a,b)=>a.round-b.round).forEach(r => {
    let pos = 0;
    r.entries.forEach(e => {
      const s = ds[e.d] || (ds[e.d] = { id:e.d, pts:0, wins:0, pods:0, poles:0, fl:0, starts:0, best:99, finishes:[] });
      const t = ts[e.t] || (ts[e.t] = { id:e.t, pts:0, wins:0, pods:0, best:99 });
      s.starts++;
      if (e.dnf) { s.finishes.push('DNF'); return; }
      pos++;
      const p = pts[pos-1] || 0;
      s.pts += p; t.pts += p;
      s.finishes.push(pos);
      if (pos === 1) { s.wins++; t.wins++; }
      if (pos <= 3) { s.pods++; t.pods++; }
      s.best = Math.min(s.best, pos); t.best = Math.min(t.best, pos);
    });
    if (r.pole && ds[r.pole]) ds[r.pole].poles++;
    if (r.fl && ds[r.fl]) ds[r.fl].fl++;
  });
  const sorter = (a,b) => b.pts - a.pts || b.wins - a.wins || b.pods - a.pods || a.best - b.best;
  return {
    drivers: Object.values(ds).filter(s => { const d = D.drivers.find(x => x.id === s.id); return d ? (!isRes(d) || s.starts) : s.starts; }).sort(sorter),
    teams: Object.values(ts).filter(s => D.teams.some(t=>t.id===s.id)).sort(sorter),
    d: ds, t: ts
  };
}
function classify(r){
  let pos = 0; const pts = D.points;
  return r.entries.map(e => {
    if (e.dnf) return { ...e, pos:'DNF', pts:0 };
    pos++; return { ...e, pos, pts: pts[pos-1] || 0 };
  });
}
function nextRace(){
  const now = Date.now();
  return byRound().find(r => !resultFor(r.round) && new Date(r.date).getTime() > now - 3*3600e3)
      || byRound().find(r => !resultFor(r.round));
}

/* ---------- shared bits ---------- */
const head = (kicker, title, ghost, sub='') => `
  <div class="page-head">
    <div class="kicker">${TIERED.includes(current) ? `<span class="kt">${esc(tierName())}</span>` : ''}${kicker}</div>
    <h1>${title}</h1>
    ${sub ? `<p class="sub">${sub}</p>` : ''}
    <div class="ghost">${ghost}</div>
  </div>`;

function driverTable(S, limit){
  const rows = S.drivers.slice(0, limit || 999);
  if (!rows.length) return `<div class="empty">No drivers yet.</div>`;
  const lead = rows[0].pts;
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr>
    <th>Pos</th><th>Driver</th><th>Wins</th><th>Podiums</th><th class="gap">Gap</th><th class="num">Pts</th></tr></thead><tbody>
    ${rows.map((s,i) => { const d = driver(s.id), t = team(d.team); return `
      <tr class="${i===0?'top1':''}" style="--tc:${t.color};animation-delay:${i*35}ms">
        <td class="p">${i+1}</td>
        <td class="who"><span class="tc-bar"></span><a href="#driver-${esc(d.id)}" class="dlink"><b>${esc(d.name)}</b></a>${isRes(d) ? ' <span class="res-tag">RES</span>' : ''} <small style="display:inline;margin-left:6px">#${esc(d.number)}</small><small>${esc(t.name)}</small></td>
        <td>${s.wins}</td><td>${s.pods}</td>
        <td class="gap">${i===0 ? 'Leader' : '-' + (lead - s.pts)}</td>
        <td class="num">${s.pts}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}
function teamTable(S){
  if (!S.teams.length) return `<div class="empty">No teams yet.</div>`;
  const lead = S.teams[0].pts;
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr>
    <th>Pos</th><th>Team</th><th>Drivers</th><th>Wins</th><th class="gap">Gap</th><th class="num">Pts</th></tr></thead><tbody>
    ${S.teams.map((s,i) => { const t = team(s.id); const dr = D.drivers.filter(d => d.team === t.id).map(d => esc(d.name)).join(' · ') || '—'; return `
      <tr class="${i===0?'top1':''}" style="--tc:${t.color};animation-delay:${i*40}ms">
        <td class="p">${i+1}</td>
        <td class="who"><span class="tc-bar"></span><b>${esc(t.name)}</b></td>
        <td style="color:var(--mut);font-size:14px">${dr}</td>
        <td>${s.wins}</td>
        <td class="gap">${i===0 ? 'Leader' : '-' + (lead - s.pts)}</td>
        <td class="num">${s.pts}</td></tr>`; }).join('')}
  </tbody></table></div>`;
}
function newsCard(n, feature){
  return `<article class="card news-card reveal ${feature?'feature':''}" data-toggle>
    <span class="tag">${esc(n.tag || 'News')}</span>
    <h3>${esc(n.title)}</h3>
    <time>${fmtDate(n.date, { day:'numeric', month:'long', year:'numeric' })}</time>
    <p class="clamp">${esc(n.body).replace(/\n/g,'<br>')}</p>
  </article>`;
}
const hasDate = d => d && !isNaN(new Date(d));
function cdBlock(date){
  if (!hasDate(date)) return `<div class="countdown cd-msg"><div><b>DATE TBC</b></div></div>`;
  if (new Date(date) < Date.now()) return `<div class="countdown cd-msg"><div><b>RESULT PENDING</b></div></div>`;
  return `<div class="countdown" data-cd="${esc(date)}">
    <div><b data-u="d">00</b><span>DAYS</span></div><div><b data-u="h">00</b><span>HRS</span></div>
    <div><b data-u="m">00</b><span>MIN</span></div><div><b data-u="s">00</b><span>SEC</span></div></div>`;
}
function countdownHTML(r){
  if (!r) return '';
  return `<div class="next-race reveal">
    <div class="nr-info">
      <small>NEXT UP · ROUND ${r.round}</small>
      <h3>${flag(r.country)} ${esc(r.name)}</h3>
      <p>${esc(r.track)} · ${hasDate(r.date) ? fmtDate(r.date, { weekday:'short', day:'numeric', month:'short' }) + ' · ' + fmtTime(r.date) : 'Date TBC'}</p>
    </div>
    ${cdBlock(r.date)}
  </div>`;
}

/* ---------- modal + file helpers ---------- */
function showModal(html, cls = ''){
  const m = document.getElementById('modal');
  m.className = 'show ' + cls; m.innerHTML = `<div class="modal-box"><button class="modal-x" data-closemodal aria-label="Close">✕</button>${html}</div>`;
  document.body.classList.add('locked');
}
function closeModal(){ const m = document.getElementById('modal'); m.className = ''; m.innerHTML = ''; document.body.classList.remove('locked'); }
document.getElementById('modal').addEventListener('click', async e => {
  if (e.target.id === 'modal' || e.target.closest('[data-closemodal]')) return closeModal();
  const c = openGraphic.cur; if (!c) return;
  if (e.target.closest('[data-gfxdl]')) { downloadBlob(c.blob, c.name); toast('Downloading'); }
  if (e.target.closest('[data-gfxshare]')) { try { await navigator.share({ files:[c.file], title:'PRL results' }); } catch(_){} }
  if (e.target.closest('[data-gfxcopy]')) { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': c.blob })]); toast('Copied — paste it into Discord'); } catch(_) { toast('Copy blocked — use Download'); } }
});
function downloadBlob(blob, name){
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- add to calendar (.ics + Google) ---------- */
const icsDate = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/[,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
const SITE = `https://${GH.owner}.github.io/${GH.repo}/`;
function raceTitle(r){ return `PRL ${tierName()} R${r.round} — ${r.name}`; }
function icsFor(races){
  const now = icsDate(Date.now()), L = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Pinnacle Racing League//PRL//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:PRL ' + icsEsc(tierName())];
  races.filter(r => hasDate(r.date)).forEach(r => {
    const st = new Date(r.date), en = new Date(st.getTime() + 2 * 3600e3);
    L.push('BEGIN:VEVENT', `UID:prl-${tier}-r${r.round}@${GH.owner}.github.io`, 'DTSTAMP:' + now, 'DTSTART:' + icsDate(st), 'DTEND:' + icsDate(en),
      'SUMMARY:' + icsEsc(raceTitle(r)), 'LOCATION:' + icsEsc(r.track), 'DESCRIPTION:' + icsEsc('Pinnacle Racing League — ' + SITE + '#calendar'), 'URL:' + SITE + '#calendar',
      'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc('Lights out in 30 minutes — ' + r.name), 'END:VALARM', 'END:VEVENT');
  });
  L.push('END:VCALENDAR');
  return L.join('\r\n') + '\r\n';
}
function gcalLink(r){
  const st = new Date(r.date), en = new Date(st.getTime() + 2 * 3600e3);
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(raceTitle(r)) +
    '&dates=' + icsDate(st) + '/' + icsDate(en) + '&location=' + encodeURIComponent(r.track || '') + '&details=' + encodeURIComponent('Pinnacle Racing League\n' + SITE + '#calendar');
}
function calButtons(r){
  if (!hasDate(r.date) || new Date(r.date) < Date.now() || resultFor(r.round)) return '';
  return `<div class="cal-add"><button class="btn sm" data-ics="${r.round}"><span>📅 Add to calendar</span></button>
    <a class="btn sm ghost" href="${esc(gcalLink(r))}" target="_blank" rel="noopener"><span>Google Calendar</span></a></div>`;
}

/* ---------- results graphic (1080×1350 for Instagram / Discord) ---------- */
const loadImg = (src, cors) => new Promise(res => { const i = new Image(); if (cors) i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
async function makeGraphic(round){
  try { await Promise.all(['400 40px "Russo One"', '700 30px "Titillium Web"', '900 30px "Titillium Web"'].map(f => document.fonts.load(f))); } catch(_){}
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), OR = '#ff6a00', DISP = '"Russo One", Impact, sans-serif', BODY = '"Titillium Web", Arial, sans-serif';
  const r = byRound().find(x => x.round === round) || { name:'Round ' + round, track:'' }, res = resultFor(round), cl = classify(res);
  // background
  g.fillStyle = '#0a0a0a'; g.fillRect(0, 0, W, H);
  const rg = g.createRadialGradient(W * .85, 120, 20, W * .85, 120, 700); rg.addColorStop(0, 'rgba(255,106,0,.35)'); rg.addColorStop(1, 'rgba(255,106,0,0)');
  g.fillStyle = rg; g.fillRect(0, 0, W, H);
  g.save(); g.translate(W - 260, -40); g.transform(1, 0, -.28, 1, 0, 0);
  [[OR, 120], ['#fff', 26], ['#1a1a1a', 70]].reduce((x, [c, w]) => { g.fillStyle = c; g.fillRect(x, 0, w, 470); return x + w + 22; }, 0); g.restore();
  // track map, faint
  if (r.image) { const ti = await loadImg(/^https?:/.test(r.image) ? r.image : new URL(r.image, location.href).href, true);
    if (ti) { g.save(); g.globalAlpha = .16; if (isWiki(r.image)) g.filter = 'invert(1)'; const s = Math.min(560 / ti.width, 380 / ti.height); g.drawImage(ti, W - ti.width * s - 50, 60, ti.width * s, ti.height * s); g.restore(); } }
  // header
  const logo = await loadImg('assets/logo.png');
  if (logo) g.drawImage(logo, 60, 56, 96, 96 * logo.height / logo.width);
  g.fillStyle = '#fff'; g.font = `700 22px ${BODY}`; g.letterSpacing = '6px'; g.fillText('PINNACLE RACING LEAGUE', 176, 98);
  g.fillStyle = OR; g.fillText((tierName() + ' · ' + (D.league.season || '')).toUpperCase(), 176, 130); g.letterSpacing = '0px';
  g.fillStyle = OR; g.font = `900 30px ${BODY}`; g.fillText(`ROUND ${round} · RACE RESULT`, 60, 230);
  g.fillStyle = '#fff'; g.font = `400 ${r.name.length > 20 ? 64 : 80}px ${DISP}`; g.fillText(r.name.toUpperCase(), 56, 315, W - 110);
  g.fillStyle = '#9a9a9a'; g.font = `600 28px ${BODY}`; g.fillText((r.track || '') + (hasDate(r.date) ? '  ·  ' + fmtDate(r.date) : ''), 60, 360);
  // podium
  const pod = cl.filter(e => e.pos !== 'DNF').slice(0, 3), slots = [[1, 380, 230], [0, 70, 300], [2, 690, 190]], baseY = 760;
  slots.forEach(([i, x, h]) => { const e = pod[i]; if (!e) return; const d = driver(e.d), t = team(e.t), w = 300, y = baseY - h;
    g.fillStyle = '#151515'; g.fillRect(x, y, w, h); g.fillStyle = t.color; g.fillRect(x, y, w, 10);
    g.fillStyle = i === 0 ? OR : '#fff'; g.font = `400 ${[120, 92, 70][i]}px ${DISP}`; g.fillText(String(i + 1), x + 22, y + [130, 106, 84][i]);
    g.fillStyle = '#fff'; g.font = `900 ${d.name.length > 14 ? 26 : 32}px ${BODY}`; g.fillText(d.name.toUpperCase(), x + 22, baseY - 62, w - 40);
    g.fillStyle = '#aaa'; g.font = `600 22px ${BODY}`; g.fillText(t.name, x + 22, baseY - 30, w - 40);
    if (e.gap) { g.fillStyle = i === 0 ? OR : '#ddd'; g.font = `700 22px ${BODY}`; g.textAlign = 'right'; g.fillText(e.gap, x + w - 18, y + 50); g.textAlign = 'left'; }
  });
  // P4–P10
  let y = 820; cl.slice(3, 10).forEach((e, k) => { const d = driver(e.d), t = team(e.t);
    g.fillStyle = k % 2 ? '#111' : '#151515'; g.fillRect(60, y, W - 120, 52);
    g.fillStyle = t.color; g.fillRect(140, y + 10, 6, 32);
    g.fillStyle = e.pos === 'DNF' ? '#ff6b6b' : '#fff'; g.font = `400 26px ${DISP}`; g.fillText(String(e.pos), 80, y + 36);
    g.fillStyle = '#fff'; g.font = `700 26px ${BODY}`; g.fillText(d.name.toUpperCase(), 164, y + 35, 420);
    g.fillStyle = '#888'; g.font = `600 20px ${BODY}`; g.fillText(t.name, 600, y + 34, 220);
    g.textAlign = 'right'; g.fillStyle = OR; g.font = `400 24px ${DISP}`; g.fillText(e.pts ? '+' + e.pts : (e.pos === 'DNF' ? 'DNF' : ''), W - 80, y + 36); g.textAlign = 'left';
    y += 56; });
  // pole / fastest lap
  y = Math.max(y + 24, 1230);
  const chip = (x, lbl, name, c) => { g.fillStyle = c; g.fillRect(x, y, 8, 54); g.fillStyle = c; g.font = `900 20px ${BODY}`; g.fillText(lbl, x + 24, y + 22); g.fillStyle = '#fff'; g.font = `700 26px ${BODY}`; g.fillText(name.toUpperCase(), x + 24, y + 50, 380); };
  if (res.pole) chip(60, 'POLE POSITION', driver(res.pole).name, OR);
  if (res.fl) chip(560, 'FASTEST LAP', driver(res.fl).name, '#a238ff');
  // chequered footer
  for (let i = 0; i < W / 20; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : '#0a0a0a'; g.fillRect(i * 20, H - 40 + j * 20, 20, 20); }
  return cv;
}
async function openGraphic(round){
  showModal(`<div class="gfx-wait">Building graphic…</div>`, 'gfx');
  const cv = await makeGraphic(round);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const name = `PRL-${tier}-R${round}-results.png`, url = URL.createObjectURL(blob);
  const file = new File([blob], name, { type:'image/png' });
  const canShare = navigator.canShare && navigator.canShare({ files:[file] });
  showModal(`<img class="gfx-img" src="${url}" alt="Results graphic">
    <div class="actions gfx-actions">
      ${canShare ? `<button class="btn" data-gfxshare><span>📤 Share</span></button>` : ''}
      <button class="btn ${canShare ? 'ghost' : ''}" data-gfxdl><span>⬇ Download</span></button>
      ${window.ClipboardItem ? `<button class="btn ghost" data-gfxcopy><span>Copy image</span></button>` : ''}
    </div>`, 'gfx');
  openGraphic.cur = { blob, name, file };
}

/* ---------- LIVE race-night mode ---------- */
function liveState(){
  const L = D.live || {}; if (L.mode === 'off') return null;
  const now = Date.now(); let found = null;
  for (const id of tierIds()) for (const r of D.tiers[id].calendar) {
    if (!hasDate(r.date)) continue;
    const t = new Date(r.date).getTime();
    if (now >= t - 15*60e3 && now <= t + 150*60e3 && !D.tiers[id].results.some(x => x.round === r.round)) found = { race:r, tierId:id };
  }
  if (L.mode === 'on') return found || { race: nextRace() || null, tierId: tier };
  return found;
}
function streamEmbed(url){
  if (!url) return '';
  let m;
  if ((m = url.match(/twitch\.tv\/(?:videos\/)?([A-Za-z0-9_]+)/))) return `https://player.twitch.tv/?channel=${m[1]}&parent=${location.hostname}&muted=true`;
  if ((m = url.match(/(?:v=|youtu\.be\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})/))) return `https://www.youtube.com/embed/${m[1]}?autoplay=1&mute=1`;
  if ((m = url.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]+)/))) return `https://www.youtube.com/embed/live_stream?channel=${m[1]}&autoplay=1&mute=1`;
  return '';
}
function liveHTML(L){
  const r = L.race, url = safeUrl((D.live || {}).url), em = streamEmbed(url);
  return `<section class="live-zone">
    <div class="live-top"><span class="live-dot"></span><b>LIVE NOW</b><span>${r ? `${esc(tierName(L.tierId))} · Round ${r.round} · ${flag(r.country)} ${esc(r.name)}` : 'Race night'}</span></div>
    <div class="live-grid">
      <div class="live-player">${em ? `<iframe src="${esc(em)}" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen title="PRL live stream"></iframe>`
        : `<div class="live-noplayer">${carSide('#ff6a00', 1)}<p>${url ? 'Stream is on another site' : 'Stream link coming soon'}</p></div>`}</div>
      <div class="live-side">
        ${r && r.image ? `<div class="live-track">${trackImg(r.image, 'sc-track', r.track)}</div>` : ''}
        <h2>${r ? esc(r.name) : 'Race night'}</h2>
        <p>${r ? esc(r.track) + (hasDate(r.date) ? ' · Lights out ' + fmtTime(r.date) : '') : ''}</p>
        ${(D.live||{}).note ? `<p class="live-note">${esc(D.live.note)}</p>` : ''}
        ${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener"><span>▶ Open stream</span></a>` : ''}
        <a class="btn ghost" href="#results"><span>Results</span></a>
      </div>
    </div>
  </section>`;
}
function syncLive(){
  const L = D && liveState(), b = document.getElementById('liveBadge');
  document.body.classList.toggle('is-live', !!L); if (b) b.hidden = !L;
  return !!L;
}

/* ---------- pages ---------- */
const pages = {};

pages.home = () => {
  const S = compute();
  const top = S.drivers.slice(0,3);
  const news = [...D.news].sort((a,b) => (b.date||'').localeCompare(a.date||'')).slice(0,3);
  const rounds = byRound(), done = D.results.length, total = rounds.length;
  const nx = nextRace();
  const lastRes = [...D.results].sort((a,b) => b.round - a.round)[0];
  const lastRace = lastRes && rounds.find(r => r.round === lastRes.round);
  const leader = S.drivers[0] && S.drivers[0].starts ? S.drivers[0] : null;
  const lastTx = [...D.transfers].sort((a,b) => (b.date||'').localeCompare(a.date||''))[0];

  const pod = (s, cls, pos) => { if (!s) return `<div class="pod ${cls}"><div class="pos">${pos}</div><h4>TBD</h4></div>`;
    const d = driver(s.id), t = team(d.team);
    return `<div class="pod ${cls} tilt" style="--tc:${t.color}"><div class="pos">${pos}</div><div class="pod-car">${carSide(t.color, d.number)}</div><h4>${esc(d.name)}</h4><div class="tm">${esc(t.name)}</div><div class="pts"><span data-count="${s.pts}">0</span><small>PTS</small></div></div>`; };

  const tick = [
    nx && `<b>NEXT</b> R${nx.round} ${esc(nx.name)} · ${fmtDate(nx.date,{weekday:'short',day:'numeric',month:'short'})} ${fmtTime(nx.date)}`,
    leader && `<b>LEADER</b> ${esc(driver(leader.id).name)} · ${leader.pts} PTS`,
    lastRace && `<b>LAST WIN</b> ${esc(driver(classify(lastRes).find(e=>e.pos===1)?.d).name)} · ${esc(lastRace.name)}`,
    lastTx && `<b>TRANSFER</b> ${esc(lastTx.driver)} → ${lastTx.to ? esc(team(lastTx.to).name) : 'Released'}`,
    news[0] && `<b>NEWS</b> ${esc(news[0].title)}`,
    `<b>PRL</b> ${esc(D.league.season)}`
  ].filter(Boolean);
  const tickHTML = tick.map(t => `<span>${t}</span><i>◆</i>`).join('');

  const nIdx = nx ? rounds.findIndex(r => r.round === nx.round) : total - 1;
  const prog = total > 1 ? Math.max(0, nIdx) / (total - 1) * 100 : 0;

  let lastCard = '';
  if (lastRes) {
    const cl = classify(lastRes).filter(e => e.pos !== 'DNF').slice(0,3);
    const w = cl[0] && driver(cl[0].d), wt = cl[0] && team(cl[0].t);
    lastCard = `<h2 class="section-title">Last Race <a href="#results" data-round="${lastRes.round}">FULL RESULT →</a></h2>
    <a href="#results" data-round="${lastRes.round}" class="card last-race reveal" style="--tc:${wt ? wt.color : 'var(--or)'}">
      <div class="lr-left">
        <small>ROUND ${lastRes.round} · ${flag(lastRace?.country)} ${esc(lastRace?.track || '')}</small>
        <h3>${esc(lastRace?.name || 'Round ' + lastRes.round)}</h3>
        <div class="lr-win"><span>WINNER</span><b>${esc(w?.name || '—')}</b><em>${esc(wt?.name || '')}</em></div>
      </div>
      <div class="lr-pod">${cl.map((e,i) => `<div class="lr-p" style="--tc:${team(e.t).color};--h:${[100,72,56][i]}%"><b>${esc(driver(e.d).name)}</b><span>P${i+1}</span></div>`).join('')}</div>
    </a>`;
  }

  const L = liveState();
  return `${L ? liveHTML(L) : ''}
  <section class="hero" id="hero">
    <canvas class="hero-canvas"></canvas>
    <div class="hero-bg"></div>
    <div class="hero-stripes"><i></i><i></i><i></i></div>
    <div class="hero-inner">
      <span class="hero-tag">${esc(D.league.season)}</span>
      <h1 class="hero-title" aria-label="PRL"><span style="--i:0">P</span><span style="--i:1">R</span><em style="--i:2">L</em></h1>
      <h2>${esc(D.league.full)}</h2>
      <div class="hero-cta">
        <a href="#standings" class="btn"><span>Standings</span></a>
        <a href="#calendar" class="btn ghost"><span>Calendar</span></a>
        <button class="btn ghost replay" data-replay><span>▶ Lights out</span></button>
      </div>
    </div>
    <img class="hero-logo" src="assets/logo.png" alt="PRL logo">
    <div class="hero-car hc1 moving">${carSide('#ff6a00', 1)}</div>
    <div class="hero-car hc2 moving">${carSide('#f2f2f2', 2)}</div>
    <div class="ticker"><div class="ticker-track">${tickHTML}${tickHTML}${tickHTML}${tickHTML}</div></div>
  </section>
  ${countdownHTML(nx)}
  <div class="stats-row reveal">
    <div><b data-count="${done}">0</b><span>/ ${total} ROUNDS</span></div>
    <div><b data-count="${D.drivers.length}">0</b><span>DRIVERS</span></div>
    <div><b data-count="${D.teams.length}">0</b><span>TEAMS</span></div>
    <div><b data-count="${leader ? leader.pts : 0}">0</b><span>LEADER PTS</span></div>
  </div>
  <h2 class="section-title">The PRL Garage</h2>
  <div class="garage reveal" id="garage">
    <canvas></canvas>
    <div class="garage-ui">
      <div><small>LIVERY</small><b class="garage-name">PRL Orange</b></div>
      <div class="swatches">${[['#ff6a00','PRL Orange'], ...D.teams.map(t => [t.color, t.name])].map(([c,n],i) => `<button data-livery="${esc(c)}" title="${esc(n)}" style="--c:${esc(c)}" class="${i?'':'on'}"></button>`).join('')}</div>
    </div>
    <div class="garage-hint">⟲ Drag to spin</div>
    <div class="garage-fallback">${carSide('#ff6a00', 1)}</div>
  </div>
  <h2 class="section-title">Season Progress <a href="#calendar">CALENDAR →</a></h2>
  ${!total ? `<div class="empty">The ${esc(tierName())} calendar hasn't been announced yet.</div>` : ''}
  <div class="season-track reveal" style="--p:${prog}%;${total ? '' : 'display:none'}">
    <div class="st-line"><div class="st-fill"></div></div>
    ${rounds.map((r,i) => `<a href="#calendar" class="st-dot ${resultFor(r.round)?'done':''} ${nx&&nx.round===r.round?'next':''}" style="left:${total>1?i/(total-1)*100:0}%" title="R${r.round} ${esc(r.name)}"><span>${flag(r.country)}</span><small>R${r.round}</small></a>`).join('')}
    <div class="st-car">${carSVG('#ff6a00')}</div>
  </div>
  <h2 class="section-title">Championship Leaders <a href="#standings">FULL TABLE →</a></h2>
  <div class="podium reveal">${pod(top[1],'p2',2)}${pod(top[0],'p1',1)}${pod(top[2],'p3',3)}</div>
  ${lastCard}
  <h2 class="section-title">Latest News <a href="#news">ALL NEWS →</a></h2>
  <div class="grid g3">${news.map(n => newsCard(n)).join('') || '<div class="empty">No news yet.</div>'}</div>`;
};

/* home page effects: speed-streak canvas, parallax, count-ups */
function homeFX(){
  const hero = document.getElementById('hero'); if (!hero) return;
  const cv = hero.querySelector('.hero-canvas'), ctx = cv.getContext('2d');
  let W, H, P = [];
  const size = () => { const r = hero.getBoundingClientRect(); W = cv.width = r.width * devicePixelRatio; H = cv.height = r.height * devicePixelRatio; };
  size(); addEventListener('resize', size);
  const spawn = (y) => ({ x: Math.random() * W * 1.3 - W * .15, y: y ?? H + Math.random() * H * .3, l: (40 + Math.random() * 160) * devicePixelRatio,
    v: (6 + Math.random() * 16) * devicePixelRatio, a: .08 + Math.random() * .35, o: Math.random() < .3 });
  for (let i = 0; i < 70; i++) P.push(spawn(Math.random() * H));
  const ang = -1.2, dx = Math.cos(ang), dy = Math.sin(ang);
  (function loop(){
    if (!cv.isConnected) { removeEventListener('resize', size); return; }
    ctx.clearRect(0, 0, W, H);
    P.forEach((p, i) => {
      p.x += dx * p.v; p.y += dy * p.v;
      const g = ctx.createLinearGradient(p.x, p.y, p.x - dx * p.l, p.y - dy * p.l);
      const c = p.o ? '255,106,0' : '255,255,255';
      g.addColorStop(0, `rgba(${c},${p.a})`); g.addColorStop(1, `rgba(${c},0)`);
      ctx.strokeStyle = g; ctx.lineWidth = (p.o ? 2 : 1) * devicePixelRatio;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - dx * p.l, p.y - dy * p.l); ctx.stroke();
      if (p.y < -p.l || p.x > W + p.l) P[i] = spawn();
    });
    requestAnimationFrame(loop);
  })();
  hero.addEventListener('pointermove', e => {
    const r = hero.getBoundingClientRect();
    hero.style.setProperty('--mx', ((e.clientX - r.left) / r.width - .5).toFixed(3));
    hero.style.setProperty('--my', ((e.clientY - r.top) / r.height - .5).toFixed(3));
  });
}
function mountGarage(){
  const g = document.getElementById('garage'); if (!g || !window.PRLGarage) return;
  const io2 = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io2.disconnect();
    PRLGarage.mount(g, ['#ff6a00']); } }, { rootMargin: '200px' });
  io2.observe(g);
}
function countUps(){
  app.querySelectorAll('[data-count]').forEach(el => {
    const to = +el.dataset.count, t0 = performance.now(), dur = 1300;
    const step = now => { const k = Math.min(1, (now - t0) / dur); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

pages.standings = () => {
  const S = compute();
  const view = pages.standings.view || 'drivers';
  return head('Championship', 'Stand<span>ings</span>', 'P1') + `
    <div class="tabs" data-tabs="standings">
      <button class="${view==='drivers'?'on':''}" data-v="drivers"><span>Drivers</span></button>
      <button class="${view==='teams'?'on':''}" data-v="teams"><span>Constructors</span></button>
    </div>
    ${view === 'drivers' ? driverTable(S) + bumpChart() : teamTable(S)}`;
};

/* championship position after every round — animated bump chart */
function bumpChart(){
  const done = byRound().filter(r => resultFor(r.round));
  if (!done.length || !D.drivers.length) return '';
  const snaps = done.map(r => compute(r.round).drivers.map(x => x.id));
  const n = D.drivers.length, W = 900, H = Math.max(260, n * 26 + 40), L = 54, R = 120, T = 20, B = 30;
  const X = i => done.length > 1 ? L + i * (W - L - R) / (done.length - 1) : L + (W - L - R) / 2;
  const Y = p => T + (p - 1) * (H - T - B) / Math.max(1, n - 1);
  const seen = {};
  const lines = D.drivers.map(d => {
    const t = team(d.team); const mate = seen[d.team]; seen[d.team] = true;
    const pts = snaps.map((ids, i) => { const p = ids.indexOf(d.id) + 1; return p ? [X(i), Y(p)] : null; }).filter(Boolean);
    if (!pts.length) return '';
    const path = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const last = pts[pts.length - 1];
    const code = d.name.replace(/[^A-Za-z]/g,'').slice(0,3).toUpperCase();
    return `<g class="bl" data-bd="${esc(d.id)}" style="--c:${t.color}">
      <path d="${path}" pathLength="1" class="${mate ? 'mate' : ''}"/>
      ${pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="5"/>`).join('')}
      <text x="${last[0] + 14}" y="${last[1] + 4}">${esc(code)}</text></g>`;
  }).join('');
  return `<h2 class="section-title">Championship Battle</h2>
  <div class="panel bump-wrap reveal"><svg class="bump" viewBox="0 0 ${W} ${H}">
    ${done.map((r, i) => `<line x1="${X(i)}" x2="${X(i)}" y1="${T - 8}" y2="${H - B + 6}" class="bg"/><text x="${X(i)}" y="${H - 6}" class="bx">R${r.round}</text>`).join('')}
    ${Array.from({ length: n }, (_, i) => `<text x="${L - 16}" y="${Y(i + 1) + 4}" class="by">P${i + 1}</text>`).join('')}
    ${lines}
  </svg><p class="sub" style="margin-top:8px">Championship position after each round. Hover or tap a line to follow a driver.</p></div>`;
}

pages.transfers = () => {
  const list = [...D.transfers].sort((a,b) => (b.date||'').localeCompare(a.date||''));
  return head('Paddock Market', 'Trans<span>fers</span>', '⇄', 'Every signing, swap and release this season.') +
    (list.length ? `<div class="grid">${list.map(x => {
      const f = team(x.from), t = team(x.to);
      return `<div class="card tx reveal">
        <time>${fmtDate(x.date)}</time>
        <div class="drvname">${esc(x.driver)}<span class="tx-type">${esc(x.type || 'Transfer')}</span>${x.toTier ? `<span class="tx-tier">${x.fromTier && x.fromTier !== x.toTier ? esc(tierName(x.fromTier)) + ' → ' : ''}${esc(tierName(x.toTier))}</span>` : ''}</div>
        <span></span>
        <div class="from" style="--c:${x.from ? f.color : '#444'}">${x.from ? esc(f.name) : 'Free Agent'}</div>
        <div class="arrow">→</div>
        <div class="to" style="--c:${x.to ? t.color : '#444'}">${x.to ? esc(t.name) : 'Released'}</div>
        ${x.note ? `<div class="note">${esc(x.note)}</div>` : ''}
      </div>`; }).join('')}</div>`
    : `<div class="empty">The transfer window is quiet… for now.</div>`);
};

pages.news = () => {
  const list = [...D.news].sort((a,b) => (b.date||'').localeCompare(a.date||''));
  return head('Paddock Press', 'News', 'NEWS') +
    (list.length ? `<div class="grid g3">${list.map((n,i) => newsCard(n, i===0)).join('')}</div>` : `<div class="empty">No news yet.</div>`);
};

pages.teams = () => {
  const S = compute();
  return head('The Grid', 'Teams', String(D.teams.length).padStart(2,'0'), `${D.teams.length} constructors fighting for the PRL title.`) +
    `<div class="grid g3">${S.teams.map((s,i) => { const t = team(s.id);
      const dr = D.drivers.filter(d => d.team === t.id && !isRes(d)), rv = D.drivers.filter(d => d.team === t.id && isRes(d));
      return `<div class="card team-card reveal tilt" style="--tc:${t.color}">
        <div class="tpts">${s.pts}<small>PTS · P${i+1}</small></div>
        <h3>${esc(t.name)}</h3>
        <div class="team-car">${carSide(t.color, dr[0] ? dr[0].number : '')}</div>
        <div class="meta">${esc(t.base || '')}${t.principal ? ' · TP: ' + esc(t.principal) : ''}</div>
        ${dr.map(d => `<div class="tdrv"><span>${esc(d.name)}</span><span>#${esc(d.number)}</span></div>`).join('') || '<div class="tdrv"><span style="color:var(--mut)">Seats open</span><span></span></div>'}
        ${rv.map(d => `<div class="tdrv rv"><span>${esc(d.name)} <span class="res-tag">RESERVE</span></span><span>#${esc(d.number)}</span></div>`).join('')}
      </div>`; }).join('')}</div>`;
};

function h2hHTML(S){
  if (D.drivers.length < 2) return '';
  let [a, b] = pages.drivers.h2h || [];
  if (!D.drivers.some(x => x.id === a)) a = S.drivers[0].id;
  if (!D.drivers.some(x => x.id === b) || b === a) b = S.drivers.find(x => x.id !== a).id;
  pages.drivers.h2h = [a, b];
  const da = driver(a), db = driver(b), ta = team(da.team), tb = team(db.team);
  const sa = S.d[a], sb = S.d[b];
  const fin = id => D.results.map(r => classify(r).find(e => e.d === id)).filter(Boolean);
  const avg = id => { const f = fin(id).filter(e => e.pos !== 'DNF').map(e => e.pos); return f.length ? f.reduce((x,y)=>x+y,0)/f.length : null; };
  let ra = 0, rb = 0;
  D.results.forEach(r => { const cl = classify(r), ea = cl.find(e => e.d === a), eb = cl.find(e => e.d === b);
    if (!ea || !eb) return; const pa = ea.pos === 'DNF' ? 999 : ea.pos, pb = eb.pos === 'DNF' ? 999 : eb.pos;
    if (pa < pb) ra++; else if (pb < pa) rb++; });
  const rows = [
    ['Race head-to-head', ra, rb], ['Points', sa.pts, sb.pts], ['Wins', sa.wins, sb.wins], ['Podiums', sa.pods, sb.pods],
    ['Poles', sa.poles, sb.poles], ['Fastest laps', sa.fl, sb.fl],
    ['Best finish', sa.best < 99 ? sa.best : null, sb.best < 99 ? sb.best : null, true, 'P'],
    ['Average finish', avg(a), avg(b), true, 'P']
  ];
  const opts = sel => D.drivers.map(d => `<option value="${d.id}" ${d.id === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
  return `<h2 class="section-title" id="h2h">Head to Head</h2>
  <div class="h2h reveal" style="--ca:${ta.color};--cb:${tb.color}">
    <div class="h2h-top">
      <div class="h2h-side"><select data-h2hsel="0">${opts(a)}</select><div class="h2h-car a moving">${carSide(ta.color, da.number)}</div><b>${esc(da.name)}</b><span>${esc(ta.name)}</span></div>
      <div class="h2h-vs">VS</div>
      <div class="h2h-side b"><select data-h2hsel="1">${opts(b)}</select><div class="h2h-car b moving">${carSide(tb.color, db.number)}</div><b>${esc(db.name)}</b><span>${esc(tb.name)}</span></div>
    </div>
    ${rows.map(([lbl, x, y, low, pre]) => {
      const fx = x === null ? '—' : (pre || '') + (Number.isInteger(x) ? x : x.toFixed(1));
      const fy = y === null ? '—' : (pre || '') + (Number.isInteger(y) ? y : y.toFixed(1));
      let wa = 50; if (x !== null && y !== null && (x + y) > 0) wa = low ? (y / (x + y)) * 100 : (x / (x + y)) * 100;
      if (x !== null && y === null) wa = 100; if (x === null && y !== null) wa = 0;
      const lead = wa > 50 ? 'a' : wa < 50 ? 'b' : '';
      return `<div class="h2h-row ${lead}"><span class="va">${fx}</span><div class="h2h-bar"><i style="width:${wa}%"></i><em>${lbl}</em></div><span class="vb">${fy}</span></div>`;
    }).join('')}
  </div>`;
}

pages.drivers = () => {
  const S = compute();
  return head('The Grid', 'Dri<span>vers</span>', String(D.drivers.length).padStart(2,'0')) +
    (D.drivers.length > 1 ? `<div class="actions" style="margin-bottom:18px"><a href="#drivers" class="btn sm ghost" data-goh2h><span>⚔ Head to head</span></a></div>` : '') +
    (!D.drivers.length ? `<div class="empty">No ${esc(tierName())} drivers signed yet.</div>` : '') +
    `<div class="grid g4">${S.drivers.filter(s => !isRes(driver(s.id))).map(s => drvCard(S, s)).join('')}</div>` +
    (D.drivers.some(isRes) ? `<h2 class="section-title">Reserve Drivers</h2><p class="sub" style="margin:-6px 0 16px">On standby to jump into any seat when a race driver can't make it.</p>
      <div class="grid g4">${D.drivers.filter(isRes).map(d => drvCard(S, S.d[d.id] || { id:d.id, pts:0, wins:0, pods:0, poles:0, starts:0 })).join('')}</div>` : '') + h2hHTML(S);
};
function drvCard(S, s){
  const i = S.drivers.findIndex(x => x.id === s.id), d = driver(s.id), res = isRes(d), t = d.team ? team(d.team) : { name:'Reserve pool', color:'#9a9a9a' };
  return `<a href="#driver-${esc(d.id)}" class="card drv reveal tilt ${res ? 'is-res' : ''}" style="--tc:${t.color}">${res ? '<span class="res-badge">RESERVE</span>' : ''}
        <div class="big">${esc(d.number)}</div>
        <div class="drv-car">${carSide(t.color, d.number)}</div>
        <div class="flag">${flag(d.country)} ${esc(d.country || '')}${i >= 0 ? ' · P' + (i+1) : ''}${res && s.starts ? ' · ' + s.starts + ' start' + (s.starts > 1 ? 's' : '') : ''}</div>
        <h3>${esc(d.name)}</h3>
        <div class="tm">${res && d.team ? 'Reserve · ' : ''}${esc(t.name)}</div>
        <div class="stats">
          <div>${s.pts}<small>PTS</small></div>
          <div>${s.wins}<small>WINS</small></div>
          <div>${s.pods}<small>PODS</small></div>
          <div>${s.poles}<small>POLES</small></div>
        </div>
      </a>`;
}

const RAW = `https://raw.githubusercontent.com/${GH.owner}/${GH.repo}/${GH.branch}/`;
const isWiki = src => /upload\.wikimedia\.org/.test(src || '');
const trackImg = (src, cls, alt) => (src = safeUrl(src)) ? `<img class="${cls}${isWiki(src) ? ' inv' : ''}" src="${esc(src)}" alt="${esc(alt || 'Track map')}" loading="lazy" data-fb="${/^https:/.test(src) ? '' : '1'}">` : '';
// image fallbacks without inline handlers (lets the page run a strict content-security policy)
document.addEventListener('error', e => {
  const im = e.target; if (!(im instanceof HTMLImageElement)) return;
  if (im.dataset.fb === '1') { im.dataset.fb = '2'; im.src = RAW + im.getAttribute('src'); } else im.remove();
}, true);
const wikiCredit = src => {
  if (!isWiki(src)) return '';
  const m = decodeURIComponent(src).match(/\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/]+)/);
  return m ? `<a class="sc-credit" href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(m[1])}" target="_blank" rel="noopener">Map: Wikimedia Commons</a>` : '';
};

function showcaseHTML(r, isNext){
  if (!r) return '';
  const res = resultFor(r.round);
  return `<section class="showcase reveal" id="showcase">
    <div class="sc-img">
      <div class="sc-grid"></div>
      ${r.image ? trackImg(r.image, 'sc-track', r.track) : `<div class="sc-empty">${carSVG('#ff6a00')}<span>Track map coming soon</span></div>`}
      <div class="sc-sweep"></div>
      <div class="sc-round">R${String(r.round).padStart(2,'0')}</div>
      ${wikiCredit(r.image)}
    </div>
    <div class="sc-info">
      <small>${isNext ? '● NEXT RACE' : res ? 'COMPLETED' : 'RACE PREVIEW'} · ROUND ${r.round}</small>
      <h2>${flag(r.country)} ${esc(r.name)}</h2>
      <p class="sc-track-name">${esc(r.track)}</p>
      <div class="sc-when">${hasDate(r.date) ? `<b>${fmtDate(r.date, { weekday:'long', day:'numeric', month:'long' })}</b><span>Lights out ${fmtTime(r.date)}</span>` : `<b>Date TBC</b><span>Keep an eye on the news</span>`}</div>
      ${!res ? cdBlock(r.date)
        : `<a href="#results" data-round="${r.round}" class="btn sm"><span>View result</span></a>`}
      ${calButtons(r)}
      ${!isNext && nextRace() ? `<button class="btn sm ghost" data-focus="" style="margin-top:14px"><span>← Back to next race</span></button>` : ''}
    </div>
  </section>`;
}

pages.calendar = () => {
  const nx = nextRace();
  const focus = pages.calendar.focus && byRound().find(r => r.round === pages.calendar.focus);
  const show = focus || nx;
  return head('Season Schedule', 'Calen<span>dar</span>', String(D.calendar.length).padStart(2,'0')) +
    (D.calendar.some(r => hasDate(r.date) && new Date(r.date) > Date.now()) ? `<div class="actions" style="margin-bottom:18px"><button class="btn sm ghost" data-icsall><span>📅 Add the whole ${esc(tierName())} season to my calendar</span></button></div>` : '') +
    showcaseHTML(show, show && nx && show.round === nx.round) +
    (!D.calendar.length ? `<div class="empty">The ${esc(tierName())} calendar hasn't been announced yet.</div>` : '') +
    `<div class="cal" style="margin-top:28px">${byRound().map(r => {
      const res = resultFor(r.round); const isNext = nx && nx.round === r.round;
      const winner = res ? classify(res).find(e => e.pos === 1) : null;
      return `<${res ? `a href="#results" data-round="${r.round}"` : `div role="button" tabindex="0" data-focus="${r.round}"`} class="card race reveal ${res?'is-done':''} ${isNext?'is-next':''} ${show && show.round === r.round ? 'is-shown' : ''}">
        <div class="rn">${String(r.round).padStart(2,'0')}</div>
        <div class="race-mid">
          ${r.image ? trackImg(r.image, 'race-thumb', r.track) : ''}
          <div>
            <h3>${flag(r.country)} ${esc(r.name)}</h3>
            <p>${esc(r.track)}</p>
            ${winner ? `<div class="win">Winner: <b>${esc(driver(winner.d).name)}</b></div>` : ''}
          </div>
        </div>
        <div class="when">
          <b>${hasDate(r.date) ? fmtDate(r.date, { day:'numeric', month:'short' }) : 'TBC'}</b>
          <small>${hasDate(r.date) ? fmtTime(r.date) : ''}</small><br>
          <span class="status ${res?'done':isNext?'next':'up'}">${res?'Completed':isNext?'Next race':'Upcoming'}</span>
        </div>
      </${res ? 'a' : 'div'}>`; }).join('')}</div>`;
};

pages.driver = (id) => {
  const d = D.drivers.find(x => x.id === id);
  if (!d) return head('Driver', 'Not <span>found</span>', '?') + `<div class="empty">That driver isn't in ${esc(tierName())}. <a href="#drivers" style="color:var(--or)">Back to drivers</a></div>`;
  const S = compute(), st = S.d[d.id] || { pts:0, wins:0, pods:0, poles:0, fl:0, starts:0, best:99, finishes:[] };
  const pos = S.drivers.findIndex(x => x.id === d.id) + 1, t = team(d.team);
  const rounds = byRound().filter(r => resultFor(r.round));
  const rows = rounds.map(r => { const c = classify(resultFor(r.round)).find(e => e.d === d.id); return { r, c }; });
  const fin = rows.filter(x => x.c && x.c.pos !== 'DNF').map(x => x.c.pos);
  const avg = fin.length ? (fin.reduce((a,b)=>a+b,0) / fin.length).toFixed(1) : '—';
  const mate = D.drivers.find(x => x.team === d.team && x.id !== d.id);
  // form chart
  const n = Math.max(1, D.drivers.length), W = 640, H = 220, pad = 30;
  const pts = rows.map((x,i) => { const p = x.c ? (x.c.pos === 'DNF' ? n : x.c.pos) : null;
    return p === null ? null : { x: pad + (rows.length > 1 ? i * (W - 2*pad) / (rows.length - 1) : (W-2*pad)/2), y: pad + (p - 1) * (H - 2*pad) / Math.max(1, n - 1), p: x.c.pos, r: x.r.round }; });
  const line = pts.filter(Boolean).map((p,i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
  const chart = rows.length ? `<svg class="form-chart" viewBox="0 0 ${W} ${H + 20}">
      ${[1, Math.ceil(n/2), n].map(p => `<line x1="${pad}" x2="${W-pad}" y1="${pad + (p-1)*(H-2*pad)/Math.max(1,n-1)}" y2="${pad + (p-1)*(H-2*pad)/Math.max(1,n-1)}" class="fc-grid"/><text x="4" y="${pad + (p-1)*(H-2*pad)/Math.max(1,n-1) + 4}" class="fc-lbl">P${p}</text>`).join('')}
      <path d="${line}" class="fc-line" style="stroke:${t.color}" pathLength="1"/>
      ${pts.map(p => p ? `<g class="fc-pt"><circle cx="${p.x}" cy="${p.y}" r="${p.p===1?9:6}" fill="${p.p==='DNF'?'#ff3b3b':p.p<=3?'#ff6a00':'#fff'}" stroke="#0a0a0a" stroke-width="3"/><text x="${p.x}" y="${H+12}" class="fc-lbl" text-anchor="middle">R${p.r}</text></g>` : '').join('')}
    </svg>` : `<div class="empty">No races yet — the form guide fills in after round 1.</div>`;
  return `<section class="profile" style="--tc:${t.color}">
      <div class="pf-bg"><span>${esc(d.number)}</span></div>
      <div class="pf-left">
        <a href="#drivers" class="pf-back">← Drivers</a>
        <div class="kicker"><span class="kt">${esc(tierName())}</span>${flag(d.country)} ${esc(d.country || '')} · #${esc(d.number)}</div>
        <h1>${esc(d.name)}</h1>
        <div class="pf-team"><i></i>${isRes(d) ? `<span class="res-tag">RESERVE</span> ${d.team ? esc(t.name) : 'Reserve pool'}` : esc(t.name)}</div>
        ${d.bio ? `<p class="sub">${esc(d.bio)}</p>` : ''}
        <div class="pf-stats">
          <div><b>${pos ? 'P' + pos : '—'}</b><span>CHAMPIONSHIP</span></div>
          <div><b data-count="${st.pts}">0</b><span>POINTS</span></div>
          <div><b data-count="${st.wins}">0</b><span>WINS</span></div>
          <div><b data-count="${st.pods}">0</b><span>PODIUMS</span></div>
          <div><b data-count="${st.poles}">0</b><span>POLES</span></div>
          <div><b data-count="${st.fl}">0</b><span>FASTEST LAPS</span></div>
          <div><b>${st.best < 99 ? 'P' + st.best : '—'}</b><span>BEST FINISH</span></div>
          <div><b>${avg}</b><span>AVG FINISH</span></div>
        </div>
      </div>
      <div class="pf-right">
        ${d.photo ? `<div class="pf-photo">${trackImg(d.photo, '', d.name)}</div>` : ''}
        <div class="pf-car moving">${carSide(t.color, d.number)}</div>
      </div>
    </section>
    <h2 class="section-title">Form Guide</h2>
    <div class="panel reveal">${chart}</div>
    <h2 class="section-title">Race by Race</h2>
    <div class="grid g4">${rows.map(({r, c}) => `<a href="#results" data-round="${r.round}" class="card pf-race reveal ${c && c.pos===1 ? 'won' : ''}">
        <small>R${r.round} ${flag(r.country)}</small><b>${c ? (c.pos === 'DNF' ? 'DNF' : 'P' + c.pos) : '—'}</b><span>${esc(r.name)}</span><em>${c && c.pts ? '+' + c.pts + ' pts' : ''}${c && isRes(d) ? ` <i class="pf-seat" style="color:${team(c.t).color}">in the ${esc(team(c.t).name)}</i>` : ''}</em></a>`).join('') || '<div class="empty">No races yet.</div>'}</div>
    ${mate ? `<div class="actions" style="margin-top:28px"><a class="btn ghost" href="#drivers" data-h2h="${d.id}:${mate.id}"><span>⚔ Head to head vs teammate ${esc(mate.name)}</span></a></div>` : ''}`;
};

const trophySVG = (c = '#ff6a00') => `<svg viewBox="0 0 120 150" class="trophy" aria-hidden="true">
  <defs><linearGradient id="tg" x1="0" x2="1"><stop offset="0" stop-color="#8a5a1c"/><stop offset=".35" stop-color="#ffd27a"/><stop offset=".55" stop-color="#fff2c9"/><stop offset=".75" stop-color="#e9a93a"/><stop offset="1" stop-color="#7a4b12"/></linearGradient></defs>
  <path d="M30 14 Q14 14 12 30 Q12 52 38 60" fill="none" stroke="url(#tg)" stroke-width="7"/><path d="M90 14 Q106 14 108 30 Q108 52 82 60" fill="none" stroke="url(#tg)" stroke-width="7"/>
  <path d="M26 8 L94 8 L90 46 Q86 74 60 82 Q34 74 30 46 Z" fill="url(#tg)"/>
  <rect x="54" y="82" width="12" height="22" fill="url(#tg)"/><path d="M40 104 L80 104 L86 118 L34 118 Z" fill="url(#tg)"/>
  <rect x="28" y="118" width="64" height="24" rx="2" fill="#151515" stroke="${c}" stroke-width="2"/>
  <text x="60" y="135" text-anchor="middle" font-family="Arial Black,Arial" font-size="11" fill="${c}">PRL</text>
  <path d="M40 16 L46 16 L44 44 Q44 56 52 66 Q38 58 38 44 Z" fill="#fff" opacity=".45"/></svg>`;
function bindTiers(o){
  ['drivers','calendar','results'].forEach(k => Object.defineProperty(o, k, {
    get(){ return o.tiers[tier][k]; }, set(v){ o.tiers[tier][k] = v; }, enumerable:false, configurable:true }));
  return o;
}
function withArchive(snap, tid, fn){
  const oD = D, oT = tier;
  D = bindTiers({ league:{ ...oD.league, season:snap.label }, points:snap.points || oD.points, teams:snap.teams, tiers:snap.tiers, news:[], transfers:[], hall:[], live:{ mode:'off' } });
  tier = tid; try { return fn(); } finally { D = oD; tier = oT; }
}
function withTier(id, fn){ const old = tier; tier = id; try { return fn(); } finally { tier = old; } }

pages.hall = () => {
  const champs = [...D.hall].sort((a,b) => (b.season||'').localeCompare(a.season||'', undefined, { numeric:true }));
  const recs = [];
  tierIds().forEach(id => withTier(id, () => {
    if (!D.results.length) return;
    const S = compute(); const best = (k, lbl, unit) => { const top = [...S.drivers].sort((a,b) => b[k] - a[k])[0];
      if (top && top[k] > 0) { const d = driver(top.id); recs.push({ lbl, val: top[k], unit, who: d.name, id: d.id, team: team(d.team), tier: tierName(id) }); } };
    best('pts', 'Most points', 'pts'); best('wins', 'Most wins', 'wins'); best('pods', 'Most podiums', 'podiums');
    best('poles', 'Most poles', 'poles'); best('fl', 'Most fastest laps', 'fastest laps');
    let big = null; D.results.forEach(r => { const cl = classify(r); const w = cl[0]; if (w && w.gap && /^\+?\d/.test(cl[1]?.gap || '')) { const g = parseFloat((cl[1].gap||'').replace('+','')); if (!isNaN(g) && (!big || g > big.g)) big = { g, d: w.d, r: r.round }; } });
    if (big) { const d = driver(big.d); recs.push({ lbl:'Biggest winning margin', val:'+' + big.g.toFixed(3), unit:'sec (R' + big.r + ')', who:d.name, id:d.id, team:team(d.team), tier:tierName(id) }); }
  }));
  return head('Legends', 'Hall of <span>Fame</span>', 'HOF', 'Champions, records and the drivers who made history in the PRL.') + `
    <h2 class="section-title">Trophy Cabinet</h2>
    ${champs.length ? `<div class="grid g3 cabinet">${champs.map(h => `<div class="card champ reveal tilt">
        <div class="champ-trophy">${trophySVG()}</div>
        <small>${esc(h.season || '')}${h.tier ? ' · ' + esc(h.tier) : ''}</small>
        <h3>${esc(h.champion || 'TBD')}</h3>
        <div class="champ-team">${esc(h.team || '')}</div>
        ${h.constructor ? `<div class="champ-con">🏁 Constructors: <b>${esc(h.constructor)}</b></div>` : ''}
        ${h.note ? `<p>${esc(h.note)}</p>` : ''}
      </div>`).join('')}</div>`
    : `<div class="cabinet-empty reveal">${trophySVG()}${trophySVG('#fff')}${trophySVG()}<p>The cabinet is waiting for its first champion.</p></div>`}
    ${(D.archive || []).length ? `<h2 class="section-title">Past Seasons</h2>
      <div class="grid g3">${[...D.archive].reverse().map(a => `<a href="#season-${esc(a.id)}" class="card season-card reveal tilt"><small>ARCHIVED ${fmtDate(a.archivedAt)}</small><h3>${esc(a.label)}</h3>
        <span>${Object.values(a.tiers).map(t => `${esc(t.name)}: ${t.results.length} races`).join(' · ')}</span><em>View season →</em></a>`).join('')}</div>` : ''}
    <h2 class="section-title">This Season's Records</h2>
    ${recs.length ? `<div class="grid g3">${recs.map(x => `<a href="#driver-${esc(x.id)}" class="card rec reveal tilt" style="--tc:${x.team.color}">
        <small><span class="kt">${esc(x.tier)}</span>${esc(x.lbl)}</small><b>${esc(x.val)}</b><em>${esc(x.unit)}</em><span>${esc(x.who)} · ${esc(x.team.name)}</span></a>`).join('')}</div>`
    : `<div class="empty">Records appear once races have been run.</div>`}`;
};

pages.archive = (id) => {
  const snap = (D.archive || []).find(a => a.id === id);
  if (!snap) return head('Archive', 'Season <span>not found</span>', '?') + `<div class="empty"><a href="#hall" style="color:var(--or)">Back to the Hall of Fame</a></div>`;
  const tids = Object.keys(snap.tiers);
  let tid = pages.archive.tier; if (!snap.tiers[tid]) tid = tids[0];
  return withArchive(snap, tid, () => {
    const S = compute(); const champ = S.drivers[0] && S.drivers[0].pts ? driver(S.drivers[0].id) : null; const con = S.teams[0] && S.teams[0].pts ? team(S.teams[0].id) : null;
    const rounds = byRound().filter(r => resultFor(r.round));
    return head('Season Archive', esc(snap.label), '★', `Archived ${fmtDate(snap.archivedAt)} · ${rounds.length} races`) + `
      <div class="actions" style="margin-bottom:18px"><a href="#hall" class="btn sm ghost"><span>← Hall of Fame</span></a>
        <div class="tabs">${tids.map(x => `<button data-arch="${x}" class="${x===tid?'on':''}"><span>${esc(snap.tiers[x].name || x)}</span></button>`).join('')}</div></div>
      ${champ ? `<div class="arch-champ reveal" style="--tc:${team(champ.team).color}"><div class="champ-trophy">${trophySVG()}</div>
        <div><small>${esc(snap.tiers[tid].name || '')} DRIVERS' CHAMPION</small><h2>${esc(champ.name)}</h2><span>${esc(team(champ.team).name)} · ${S.drivers[0].pts} pts · ${S.drivers[0].wins} wins</span>
        ${con ? `<p>🏁 Constructors' champion: <b>${esc(con.name)}</b> (${S.teams[0].pts} pts)</p>` : ''}</div></div>` : ''}
      <h2 class="section-title">Final Drivers' Standings</h2>${driverTable(S).replace(/href="#driver-[^"]*"/g, '')}
      <h2 class="section-title">Final Constructors' Standings</h2>${teamTable(S)}
      <h2 class="section-title">Race Winners</h2>
      <div class="grid g4">${rounds.map(r => { const c = classify(resultFor(r.round)).filter(e => e.pos !== 'DNF');
        return `<div class="card pf-race reveal"><small>R${r.round} ${flag(r.country)}</small><span>${esc(r.name)}</span>
          ${c.slice(0,3).map((e,i) => `<div class="arch-pod"><i style="background:${team(e.t).color}"></i>P${i+1} ${esc(driver(e.d).name)}</div>`).join('')}</div>`; }).join('') || '<div class="empty">No races were run.</div>'}</div>`;
  });
};

pages.results = () => {
  const done = byRound().filter(r => resultFor(r.round));
  let sel = pages.results.round;
  if (!sel || !resultFor(sel)) sel = done.length ? done[done.length-1].round : null;
  pages.results.round = sel;
  const pills = `<div class="round-pills">${byRound().map(r =>
    `<button data-rr="${r.round}" class="${r.round===sel?'on':''}" ${resultFor(r.round)?'':'disabled'}>R${r.round} ${flag(r.country)}</button>`).join('')}</div>`;
  if (!sel) return head('Race Results', 'Res<span>ults</span>', 'R0') + pills + `<div class="empty">No races completed yet. Lights out soon.</div>`;
  const r = byRound().find(x => x.round === sel) || { name:'Round '+sel, track:'' };
  const res = resultFor(sel); const cl = classify(res);
  return head('Race Results', 'Res<span>ults</span>', 'R' + sel) + pills + `
    <div class="res-head">
      <div><div style="color:var(--or);font-weight:700;letter-spacing:.25em;font-size:12px">ROUND ${sel}</div><h2>${flag(r.country)} ${esc(r.name)}</h2><div style="color:var(--mut)">${esc(r.track)}${hasDate(r.date) ? ' · ' + fmtDate(r.date) : ''}</div></div>
      <div class="badges">
        <button class="btn sm" data-graphic="${sel}"><span>📸 Share graphic</span></button>
        ${res.pole ? `<div class="badge"><b>POLE</b>${esc(driver(res.pole).name)}</div>` : ''}
        ${res.fl ? `<div class="badge"><b>FASTEST LAP</b>${esc(driver(res.fl).name)}</div>` : ''}
      </div>
    </div>
    <div class="tower">
      <div class="tower-head"><span class="th-logo">PRL</span><span>${esc(r.name)}</span><span class="th-flag">🏁 FINAL</span></div>
      ${cl.map((e,i) => { const d = driver(e.d), t = team(e.t);
        const ch = (e.grid && e.pos !== 'DNF') ? (+e.grid - e.pos) : null;
        const code = (d.name || '???').replace(/[^A-Za-z]/g,'').slice(0,3).toUpperCase();
        return `<a href="#driver-${esc(e.d)}" class="trow ${e.pos===1?'win':''} ${e.pos==='DNF'?'out':''}" style="--tc:${t.color};--i:${i}">
          <span class="tpos">${e.pos}</span>
          <span class="tbar"></span>
          <span class="tcode">${esc(code)}</span>
          <span class="tname">${esc(d.name)}<small>${esc(t.name)}</small></span>
          <span class="tchg ${ch>0?'up':ch<0?'dn':''}">${ch===null?'':ch>0?'▲'+ch:ch<0?'▼'+(-ch):'—'}</span>
          ${res.fl===e.d ? '<span class="tfl" title="Fastest lap">FL</span>' : '<span></span>'}
          <span class="tgap">${e.pos==='DNF' ? 'DNF' : esc(e.gap || (e.pos===1 ? 'WINNER' : ''))}</span>
          <span class="tpts">${e.pts ? '+' + e.pts : ''}</span>
        </a>`; }).join('')}
    </div>
    ${res.notes ? `<p class="sub" style="margin-top:16px">${esc(res.notes)}</p>` : ''}`;
};

/* ---------- ADMIN ---------- */
let authed = false, passMem = '';
try { sessionStorage.removeItem('prl_admin'); } catch(e){}
const IDLE_MS = 20 * 60e3; let lastAct = Date.now();
['pointerdown','keydown'].forEach(ev => addEventListener(ev, () => lastAct = Date.now(), { passive:true }));
function lockAdmin(msg){ authed = false; passMem = ''; tokenMem = ''; if (current === 'admin') render(); if (msg) toast(msg); }
setInterval(() => { if (authed && Date.now() - lastAct > IDLE_MS && !syncing && !syncMsgs.length) lockAdmin('Admin locked after 20 min idle'); }, 30000);

async function passHash(s){
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(s), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name:'PBKDF2', salt:new TextEncoder().encode(PASS_SALT), iterations:250000, hash:'SHA-256' }, k, 256);
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2,'0')).join('');
}
/* wrong-passcode lockout: 5 tries, then an increasing wait */
const LOCK_KEY = 'prl_gate';
const gateState = () => { try { return JSON.parse(localStorage.getItem(LOCK_KEY)) || { n:0, until:0 }; } catch(_) { return { n:0, until:0 }; } };
const setGate = g => { try { localStorage.setItem(LOCK_KEY, JSON.stringify(g)); } catch(_){} };

pages.admin = () => {
  if (!authed) return `<div class="gate" id="gate">
      <div class="lock">🔒</div><h2>Race Control</h2>
      <p class="sub" style="margin:0 auto">Admin access only. Enter the passcode.</p>
      <form id="gateForm"><input type="password" id="pass" placeholder="••••••••" autocomplete="current-password" autofocus>
      <button class="btn" style="width:100%;justify-content:center"><span>Unlock</span></button></form>
    </div>`;
  if (!getToken()) return head('Race Control', 'Ad<span>min</span>', 'RC') + connectView(true);
  const tab = pages.admin.tab || 'results';
  const tabs = ['results','drivers','teams','calendar','news','transfers','hall','settings'];
  const [st, txt] = setSync.last || ['ok', '✓ Connected — changes go live automatically'];
  return head('Race Control', 'Ad<span>min</span>', 'RC') + `
    <div class="admin-meta"><div id="syncState" class="sync ${st}">${txt}</div>
      <div class="editing-tier">Editing <b>${esc(tierName())}</b> <small>— switch with the tier toggle at the top</small></div></div>
    <div class="admin-tabs">${tabs.map(t => `<button data-at="${t}" class="${t===tab?'on':''}">${t}</button>`).join('')}
      <button data-logout style="margin-left:auto">Log out</button></div>
    <div id="adminBody">${adminTabs[tab]()}</div>`;
};

function connectView(first){
  return `<div class="panel">
    <h3>${first ? 'One-time setup: connect to GitHub' : 'GitHub connection'}</h3>
    ${first ? `<div class="note-box">So your changes save and go live automatically, this device needs a GitHub key (limited to just this repo) for the <b>${GH.owner}/${GH.repo}</b> repo. You only do this once per device.</div>` :
      `<p class="sub" style="margin:0 0 14px">${getToken() ? '✓ This device is connected. Every change is committed to the repo and goes live instantly.' : 'Not connected.'}</p>`}
    <ol class="steps">
      <li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com → New fine-grained token</a>.</li>
      <li><b>Resource owner:</b> ${GH.owner} · <b>Repository access:</b> Only select repositories → <b>${GH.repo}</b>.</li>
      <li><b>Permissions → Repository → Contents:</b> Read and write.</li>
      <li>Set an <b>expiration</b> (e.g. 90 days). Generate, copy it, and paste it below. It's encrypted with your passcode and kept in this browser only.</li>
    </ol>
    <form id="tokenForm" class="actions" style="margin-top:14px">
      <input type="password" id="tokenIn" placeholder="github_pat_…" autocomplete="off" style="flex:1;min-width:220px">
      <button class="btn sm"><span>${getToken() ? 'Replace key' : 'Connect'}</span></button>
      ${getToken() ? `<button type="button" class="btn sm danger" data-disconnect><span>Disconnect</span></button>` : ''}
    </form>
  </div>`;
}

const teamOpts = (sel, blank) => (blank ? `<option value="">${blank}</option>` : '') + D.teams.map(t => `<option value="${t.id}" ${t.id===sel?'selected':''}>${esc(t.name)}</option>`).join('');
const driverOpts = (sel, blank) => (blank ? `<option value="">${blank}</option>` : '') + D.drivers.map(d => `<option value="${d.id}" ${d.id===sel?'selected':''}>${esc(d.name)}</option>`).join('');

/* generic CRUD editor */
const CRUD = {
  drivers: { title:'Driver', id:'d', list:()=>[...D.drivers].sort((a,b)=>a.number-b.number),
    label:x=>`#${esc(x.number)} ${esc(x.name)}`, sub:x=>(isRes(x) ? 'RESERVE' + (x.team ? ' · ' + team(x.team).name : '') : team(x.team).name),
    fields:[{k:'name',l:'Name / Gamertag'},{k:'number',l:'Number',t:'number'},{k:'role',l:'Role',t:'select',o:['Race seat','Reserve']},{k:'team',l:'Team (reserves: optional)',t:'teamOpt'},{k:'country',l:'Country code (e.g. GB)'},{k:'photo',l:'Photo / helmet (optional)',t:'image',dir:'drivers'},{k:'bio',l:'Short bio (optional)',t:'textarea'}] },
  teams: { title:'Team', id:'t', list:()=>D.teams,
    label:x=>esc(x.name), sub:x=>`${x.base||''} ${x.principal?'· TP: '+x.principal:''}`,
    fields:[{k:'name',l:'Team name'},{k:'color',l:'Colour',t:'color'},{k:'base',l:'Base'},{k:'principal',l:'Team principal'}] },
  calendar: { title:'Race', id:'c', list:()=>byRound(),
    label:x=>`R${x.round} · ${esc(x.name)}`, sub:x=>`${x.track} · ${fmtDate(x.date)} ${fmtTime(x.date)}`,
    fields:[{k:'round',l:'Round',t:'number'},{k:'name',l:'Race name'},{k:'track',l:'Track'},{k:'country',l:'Country code'},{k:'date',l:'Date & time',t:'datetime-local'},{k:'image',l:'Track image',t:'image'}] },
  news: { title:'Article', id:'n', list:()=>[...D.news].sort((a,b)=>(b.date||'').localeCompare(a.date||'')),
    label:x=>esc(x.title), sub:x=>`${x.tag||''} · ${fmtDate(x.date)}`,
    fields:[{k:'title',l:'Headline'},{k:'tag',l:'Tag (e.g. Race Report)'},{k:'date',l:'Date',t:'date'},{k:'body',l:'Article',t:'textarea'}] },
  hall: { title:'Champion', id:'h', list:()=>[...D.hall].sort((a,b)=>(b.season||'').localeCompare(a.season||'')),
    label:x=>`🏆 ${esc(x.season)} — ${esc(x.champion)}`, sub:x=>`${x.tier||''} ${x.constructor ? '· Constructors: ' + x.constructor : ''}`,
    fields:[{k:'season',l:'Season (e.g. Season 1)'},{k:'tier',l:'Tier (e.g. Tier 1)'},{k:'champion',l:'Drivers champion'},{k:'team',l:'Their team'},{k:'constructor',l:'Constructors champion'},{k:'note',l:'Note (optional)',t:'textarea'}] },
  transfers: { title:'Transfer', id:'x', list:()=>[...D.transfers].sort((a,b)=>(b.date||'').localeCompare(a.date||'')),
    label:x=>`${esc(x.driver)} — ${x.from?esc(team(x.from).name):'Free Agent'} → ${x.to?esc(team(x.to).name):'Released'}`, sub:x=>`${x.type||'Transfer'} · ${fmtDate(x.date)}`,
    fields:[{k:'driver',l:'Driver',t:'driverText'},{k:'from',l:'From',t:'teamOpt'},{k:'to',l:'To',t:'teamOpt'},
            {k:'toTier',l:'Into tier',t:'tier'},{k:'type',l:'Type',t:'select',o:['Transfer','Signing','Promotion','Relegation','Swap','Release','Loan','Reserve']},{k:'date',l:'Date',t:'date'},{k:'note',l:'Note',t:'textarea'}] }
};
const editing = {};
function crudView(key){
  const c = CRUD[key]; const items = c.list(); const cur = editing[key] ? (D[key].find(x => x.id === editing[key]) || {}) : {};
  const input = f => {
    const v = cur[f.k] ?? '';
    switch (f.t) {
      case 'team': return `<select name="${f.k}">${teamOpts(v)}</select>`;
      case 'teamOpt': return `<select name="${f.k}">${teamOpts(v, f.k==='from'?'Free Agent':f.k==='team'?'No team (free reserve)':'Released / None')}</select>`;
      case 'select': return `<select name="${f.k}">${f.o.map(o=>`<option ${o===v?'selected':''}>${o}</option>`).join('')}</select>`;
      case 'textarea': return `<textarea name="${f.k}">${esc(v)}</textarea>`;
      case 'driverText': return `<input type="text" name="${f.k}" list="dl-drivers" value="${esc(v)}"><datalist id="dl-drivers">${D.drivers.map(d=>`<option value="${esc(d.name)}">`).join('')}</datalist>`;
      case 'tier': return `<select name="${f.k}">${tierIds().map(id => `<option value="${id}" ${id===(v||tier)?'selected':''}>${esc(tierName(id))}</option>`).join('')}</select>`;
      case 'image': return `<input type="hidden" name="${f.k}" value="${esc(v)}">
        ${v ? `<div class="img-prev">${trackImg(v, '', 'Current image')}<label class="chk"><input type="checkbox" name="_rm_${f.k}"> Remove</label></div>` : ''}
        <input type="file" name="_file_${f.k}" accept="image/*" class="file-in">`;
      case 'color': return `<input type="color" name="${f.k}" value="${esc(v||'#ff6a00')}">`;
      default: return `<input type="${f.t||'text'}" name="${f.k}" value="${esc(v)}">`;
    }
  };
  return `<div class="panel">
    <h3>${editing[key] ? 'Edit' : 'Add'} ${c.title}</h3>
    <form data-crud="${key}">
      <div class="form-grid">${c.fields.filter(f=>f.t!=='textarea').map(f => `<label class="field">${f.l}${input(f)}</label>`).join('')}</div>
      ${c.fields.filter(f=>f.t==='textarea').map(f => `<label class="field" style="margin-bottom:16px">${f.l}${input(f)}</label>`).join('')}
      ${key==='transfers' ? `<label class="chk" style="margin-bottom:14px"><input type="checkbox" name="_apply" checked> Also update the grid (moves the driver to the new team / tier, adds new signings, removes releases)</label>` : ''}
      <div class="actions"><button class="btn sm"><span>${editing[key] ? 'Save changes' : 'Add ' + c.title}</span></button>
      ${editing[key] ? `<button type="button" class="btn sm ghost" data-cancel="${key}"><span>Cancel</span></button>` : ''}</div>
    </form></div>
    <div class="panel"><h3>${c.title}s (${items.length})</h3><div class="row-list">
      ${items.map(x => `<div class="row-item"><div class="grow"><b>${c.label(x)}</b><small>${esc(c.sub(x))}</small></div>
        <button class="mini" data-edit="${key}:${x.id}">Edit</button><button class="mini del" data-del="${key}:${x.id}">Delete</button></div>`).join('') || '<div class="empty">Nothing here yet.</div>'}
    </div></div>`;
}

let resDraft = null;
function resultsView(){
  const rounds = byRound();
  if (!rounds.length) return `<div class="empty">Add races in the Calendar tab first.</div>`;
  const nx = nextRace();
  let rnd = adminTabs.round ?? (nx ? nx.round : rounds[0].round);
  adminTabs.round = rnd;
  if (!resDraft || resDraft.round !== rnd) {
    const ex = resultFor(rnd);
    resDraft = ex ? clone(ex) : { round:rnd, entries:D.drivers.filter(d => !isRes(d)).map(d => ({ d:d.id, t:d.team, dnf:false })), pole:'', fl:'', notes:'' };
  }
  let p = 0;
  return `<div class="panel">
    <h3>Enter Race Result</h3>
    <div class="form-grid">
      <label class="field">Round<select id="resRound">${rounds.map(r=>`<option value="${r.round}" ${r.round===rnd?'selected':''}>R${r.round} · ${esc(r.name)}${resultFor(r.round)?' ✓':''}</option>`).join('')}</select></label>
      <label class="field">Pole position<select id="resPole">${driverOpts(resDraft.pole,'—')}</select></label>
      <label class="field">Fastest lap<select id="resFl">${driverOpts(resDraft.fl,'—')}</select></label>
    </div>
    <p class="sub" style="margin:0 0 12px">Put drivers in finishing order with the arrows. Optional: grid slot and gap (e.g. 1:32:10.4 for the winner, +3.214 or +1 LAP for others) — these power the TV timing tower. Tick DNF for retirements; ✕ removes drivers who didn't race. <b>Reserve standing in?</b> ✕ the regular driver, add the reserve below and pick whose seat they took — the points go to that team.</p>
    <div class="order-list">${resDraft.entries.map((e,i) => { const t = team(e.t); const lbl = e.dnf ? 'DNF' : 'P' + (++p); return `
      <div class="order-item ${e.dnf?'dnf':''}" style="--tc:${t.color}">
        <span class="pnum">${lbl}</span>
        <span><b>${esc(driver(e.d).name)}</b> ${isRes(driver(e.d)) || e.t !== driver(e.d).team
          ? `<span class="res-tag">RESERVE</span> <select class="seat" data-seat="${i}" title="Which team's car they drove">${teamOpts(e.t, '— pick team seat —')}</select>`
          : `<small style="color:var(--mut)">${esc(t.name)}</small>`}</span>
        <span class="rx"><input type="number" min="1" placeholder="Grid" title="Starting position" data-grid="${i}" value="${esc(e.grid||'')}"><input type="text" placeholder="${p===1&&!e.dnf?'Time':'+Gap'}" title="Race time / gap (optional)" data-gap="${i}" value="${esc(e.gap||'')}"></span>
        <label class="chk"><input type="checkbox" data-dnf="${i}" ${e.dnf?'checked':''}>DNF</label>
        <span style="display:flex;gap:4px"><button class="mini" data-mv="${i}:-1">▲</button><button class="mini" data-mv="${i}:1">▼</button></span>
        <button class="mini del" data-rm="${i}" title="Didn't race">✕</button>
      </div>`; }).join('')}</div>
    ${D.drivers.filter(d => !resDraft.entries.some(e=>e.d===d.id)).length ? `<div class="actions" style="margin-top:10px"><select id="resAdd">${D.drivers.filter(d => !resDraft.entries.some(e=>e.d===d.id)).map(d=>`<option value="${d.id}">${isRes(d) ? '🔁 Reserve: ' : ''}${esc(d.name)}</option>`).join('')}</select><button class="mini" data-addrow>+ Add driver / reserve</button></div>` : ''}
    <label class="field" style="margin-top:16px">Race notes (optional)<textarea id="resNotes" style="min-height:70px">${esc(resDraft.notes||'')}</textarea></label>
    <div class="actions" style="margin-top:16px">
      <button class="btn" data-saveres><span>Save Result</span></button>
      ${resultFor(rnd) ? `<button class="btn danger" data-delres><span>Delete Result</span></button>` : ''}
    </div>
  </div>`;
}

function settingsView(){
  const out = JSON.stringify(D, null, 2);
  const Lv = D.live || {};
  return connectView(false) + `
  <div class="panel">
    <h3>🏁 End of season</h3>
    <p class="sub" style="margin:0 0 14px">Saves <b>${esc(D.league.season)}</b> — every tier's drivers, teams, calendar and results — into the Archive (shown on the Hall of Fame page), then starts the next season.</p>
    <div class="form-grid">
      <label class="field" style="grid-column:span 2">New season name<input type="text" id="arNext" placeholder="e.g. F1 26 — Season 2"></label>
    </div>
    <label class="chk"><input type="checkbox" id="arHall" checked> Add the champions to the Hall of Fame trophy cabinet</label>
    <label class="chk"><input type="checkbox" id="arRes" checked> Clear results for the new season</label>
    <label class="chk"><input type="checkbox" id="arCal"> Clear the calendar too</label>
    <div class="actions" style="margin-top:14px"><button class="btn sm danger" data-archive><span>Archive season & start the next</span></button></div>
  </div>
  <div class="panel">
    <h3>🔴 Race night (LIVE mode)</h3>
    <p class="sub" style="margin:0 0 14px">On <b>Auto</b> the site goes LIVE from 15 min before a race until 2½ hours after (or until its result is saved), then switches back by itself. Paste a Twitch channel or YouTube live link to embed the stream.</p>
    <div class="form-grid">
      <label class="field">Mode<select id="lvMode">${[['auto','Auto (by race time)'],['on','Force LIVE now'],['off','Off']].map(([v,l]) => `<option value="${v}" ${(Lv.mode||'auto')===v?'selected':''}>${l}</option>`).join('')}</select></label>
      <label class="field" style="grid-column:span 2">Stream link<input type="text" id="lvUrl" placeholder="https://twitch.tv/yourchannel or YouTube link" value="${esc(Lv.url||'')}"></label>
      <label class="field" style="grid-column:span 2">Message (optional)<input type="text" id="lvNote" placeholder="e.g. Commentary by …" value="${esc(Lv.note||'')}"></label>
    </div>
    <div class="actions"><button class="btn sm" data-savelive><span>Save live settings</span></button></div>
  </div>`
  + `
  <div class="panel">
    <h3>League settings</h3>
    <div class="form-grid">
      <label class="field">Short name<input type="text" id="lgName" value="${esc(D.league.name)}"></label>
      <label class="field">Full name<input type="text" id="lgFull" value="${esc(D.league.full)}"></label>
      <label class="field">Season label<input type="text" id="lgSeason" value="${esc(D.league.season)}"></label>
      ${tierIds().map(id => `<label class="field">${id.toUpperCase()} name<input type="text" data-tiername="${id}" value="${esc(tierName(id))}"></label>`).join('')}
      <label class="field">Points (comma separated)<input type="text" id="lgPts" value="${D.points.join(', ')}"></label>
    </div>
    <div class="actions"><button class="btn sm" data-savelg><span>Save settings</span></button>
    <button class="btn sm ghost" data-reset><span>Reload live data</span></button></div>
  </div>
  <div class="panel">
    <h3>Backup</h3>
    <p class="sub" style="margin:0 0 12px">Every save is already kept in the repo's history. You can also copy a backup, or paste one in to restore it (restoring goes live immediately).</p>
    <div class="actions" style="margin-bottom:12px"><button class="btn sm" data-copy><span>Copy backup</span></button></div>
    <textarea id="exportBox" readonly style="min-height:140px;font-family:monospace;font-size:12px">${esc(out)}</textarea>
    <textarea id="importBox" placeholder="Paste a backup here to restore…" style="min-height:90px;font-family:monospace;font-size:12px;margin-top:12px"></textarea>
    <div class="actions" style="margin-top:12px"><button class="btn sm danger" data-import><span>Restore backup</span></button></div>
  </div>`;
}

const adminTabs = {
  results: resultsView,
  drivers: () => crudView('drivers'), teams: () => crudView('teams'), calendar: () => crudView('calendar'),
  news: () => crudView('news'), transfers: () => crudView('transfers'), hall: () => crudView('hall'), settings: settingsView
};
const rerenderAdmin = () => { const b = document.getElementById('adminBody'); if (b) { render(true); } };

/* ---------- tier switch ---------- */
function syncTierUI(){
  const box = document.getElementById('tierSwitch'); if (!box || !D) return;
  const ids = tierIds();
  if (box.dataset.ids !== ids.join() + ids.map(i => tierName(i)).join()) {
    box.dataset.ids = ids.join() + ids.map(i => tierName(i)).join();
    box.innerHTML = `<span class="ts-pill"></span>` + ids.map(id => `<button type="button" data-tier="${id}">${esc(tierName(id))}</button>`).join('');
    box.querySelectorAll('button').forEach(b => b.onclick = () => switchTier(b.dataset.tier));
  }
  const pill = box.querySelector('.ts-pill'), on = box.querySelector(`[data-tier="${tier}"]`);
  box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === on));
  if (on) { pill.style.left = on.offsetLeft + 'px'; pill.style.width = on.offsetWidth + 'px'; }
}
let tierBusy = false;
function switchTier(id){
  if (id === tier || tierBusy || !D.tiers[id]) return;
  tierBusy = true; tier = id; try { localStorage.setItem('prl_tier', id); } catch(_){}
  resDraft = null; Object.keys(editing).forEach(k => editing[k] = null); adminTabs.round = undefined; pages.results.round = null;
  syncTierUI(); syncLive();
  const fx = document.getElementById('tierfx');
  fx.querySelector('b').textContent = tierName(id);
  fx.dataset.n = (tierIds().indexOf(id) + 1);
  fx.className = ''; void fx.offsetWidth; fx.className = 'run';
  setTimeout(() => { render(); }, 620);
  setTimeout(() => { fx.className = ''; tierBusy = false; }, 1450);
}
addEventListener('resize', () => syncTierUI());

/* ---------- router & render ---------- */
const ROUTES = ['home','standings','transfers','news','teams','drivers','calendar','results','hall','admin'];
let current = null, first = true;
function route(){ const h = location.hash.slice(1); if (/^driver-/.test(h)) return 'driver'; if (/^season-/.test(h)) return 'archive'; return ROUTES.includes(h) ? h : 'home'; }

function render(keepScroll){
  const r = route();
  const y = window.scrollY;
  current = r;
  app.innerHTML = `<div class="page">${r === 'driver' ? pages.driver(location.hash.slice(8)) : r === 'archive' ? pages.archive(location.hash.slice(8)) : pages[r]()}</div>`;
  syncTierUI();
  document.title = (r === 'home' ? '' : r.charAt(0).toUpperCase() + r.slice(1) + ' · ') + 'PRL — Pinnacle Racing League';
  document.querySelectorAll('#desknav a, .menu-links a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + (r === 'driver' ? 'drivers' : r === 'archive' ? 'hall' : r)));
  moveInk();
  if (keepScroll) { window.scrollTo(0, y); app.querySelector('.page').style.animation = 'none'; }
  else window.scrollTo(0, 0);
  observe(); tick();
  if (r === 'home') { homeFX(); countUps(); mountGarage(); }
  if (r === 'driver') countUps();
  if (r === 'drivers' && pages.drivers.jump) { pages.drivers.jump = false; setTimeout(() => document.getElementById('h2h')?.scrollIntoView({ behavior:'smooth' }), 400); }
}

function go(){
  closeMenu();
  if (first) { first = false; render(); return; }
  const w = document.getElementById('wipe');
  w.className = ''; void w.offsetWidth; w.className = 'in';
  setTimeout(() => { render(); w.className = 'out'; setTimeout(() => w.className = '', 420); }, 380);
}
window.addEventListener('hashchange', go);

/* ---------- nav ink ---------- */
const nav = document.getElementById('desknav'), ink = nav.querySelector('.nav-ink');
function placeInk(a){
  if (!a) { ink.style.opacity = 0; return; }
  ink.style.opacity = 1; ink.style.left = a.offsetLeft + 'px'; ink.style.width = a.offsetWidth + 'px';
}
function moveInk(){ placeInk(nav.querySelector('a.active')); }
nav.querySelectorAll('a').forEach(a => a.addEventListener('mouseenter', () => placeInk(a)));
nav.addEventListener('mouseleave', moveInk);
window.addEventListener('resize', moveInk);

/* ---------- menu ---------- */
const burger = document.getElementById('burger');
function closeMenu(){ document.body.classList.remove('menu-open','locked'); burger.setAttribute('aria-expanded','false'); }
burger.addEventListener('click', () => {
  const open = !document.body.classList.contains('menu-open');
  document.body.classList.toggle('menu-open', open); document.body.classList.toggle('locked', open);
  burger.setAttribute('aria-expanded', String(open));
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

/* ---------- scroll progress + reveal ---------- */
window.addEventListener('scroll', () => {
  const h = document.documentElement.scrollHeight - innerHeight;
  document.getElementById('topbar').style.setProperty('--scroll', (h > 0 ? scrollY / h * 100 : 0) + '%');
}, { passive:true });
let io;
function observe(){
  const els = app.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('vis')); return; }
  io && io.disconnect();
  io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('vis'); io.unobserve(e.target); } }), { threshold:.08 });
  els.forEach((e,i) => { e.style.transitionDelay = (i % 6) * 60 + 'ms'; io.observe(e); });
}

/* ---------- countdown ---------- */
function tick(){
  document.querySelectorAll('[data-cd]').forEach(el => {
    let ms = Math.max(0, new Date(el.dataset.cd) - Date.now());
    const u = { d: Math.floor(ms/864e5), h: Math.floor(ms/36e5)%24, m: Math.floor(ms/6e4)%60, s: Math.floor(ms/1e3)%60 };
    for (const k in u) { const b = el.querySelector(`[data-u="${k}"]`); if (b) b.textContent = String(u[k]).padStart(2,'0'); }
  });
}
setInterval(tick, 1000);

/* ---------- 3D tilt + shine on cards ---------- */
if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
  app.addEventListener('pointermove', e => {
    const c = e.target.closest('.tilt'); if (!c) return;
    const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    c.style.setProperty('--rx', ((.5 - y) * 8).toFixed(2) + 'deg');
    c.style.setProperty('--ry', ((x - .5) * 10).toFixed(2) + 'deg');
    c.style.setProperty('--gx', (x * 100).toFixed(1) + '%'); c.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
  });
  app.addEventListener('pointerout', e => {
    const c = e.target.closest('.tilt'); if (c && !c.contains(e.relatedTarget)) { c.style.removeProperty('--rx'); c.style.removeProperty('--ry'); }
  });
}

/* ---------- events ---------- */
app.addEventListener('click', async e => {
  const t = e.target.closest('button, [data-toggle], [data-round], [data-replay], [data-focus], [data-h2h], [data-goh2h], [data-bd], [data-season], [data-arch]');
  if (!t) return;
  if (t.dataset.toggle !== undefined) { t.classList.toggle('open'); return; }
  if (t.dataset.replay !== undefined) { intro(true); return; }
  if (t.dataset.ics) { const r = byRound().find(x => x.round === +t.dataset.ics); downloadBlob(new Blob([icsFor([r])], { type:'text/calendar' }), `PRL-R${r.round}.ics`); toast('Open the file to add it to your calendar'); return; }
  if (t.dataset.icsall !== undefined) { downloadBlob(new Blob([icsFor(byRound())], { type:'text/calendar' }), `PRL-${tierName().replace(/\s+/g,'')}-season.ics`); toast('Open the file to add every race'); return; }
  if (t.dataset.graphic) { openGraphic(+t.dataset.graphic); return; }
  if (t.dataset.arch !== undefined) { pages.archive.tier = t.dataset.arch; render(true); return; }
  if (t.dataset.h2h) { pages.drivers.h2h = t.dataset.h2h.split(':'); pages.drivers.jump = true; return; }
  if (t.dataset.goh2h !== undefined) { e.preventDefault(); document.getElementById('h2h')?.scrollIntoView({ behavior:'smooth' }); return; }
  if (t.dataset.bd) { const svg = t.closest('svg'); const on = t.classList.contains('hl'); svg.querySelectorAll('.bl').forEach(g => g.classList.remove('hl')); svg.classList.toggle('focus', !on); if (!on) t.classList.add('hl'); return; }
  if (t.dataset.focus !== undefined) { pages.calendar.focus = t.dataset.focus ? +t.dataset.focus : null; render(true);
    document.getElementById('showcase')?.scrollIntoView({ behavior:'smooth', block:'start' }); return; }
  if (t.dataset.round) { pages.results.round = +t.dataset.round; return; }
  if (t.closest('[data-tabs="standings"]') && t.dataset.v) { pages.standings.view = t.dataset.v; render(true); return; }
  if (t.dataset.rr) { pages.results.round = +t.dataset.rr; render(true); return; }

  /* admin */
  if (t.dataset.at) { pages.admin.tab = t.dataset.at; render(true); return; }
  if (t.dataset.logout !== undefined) { lockAdmin('Locked'); return; }
  if (t.dataset.edit) { const [k,id] = t.dataset.edit.split(':'); editing[k] = id; render(true); app.querySelector('form[data-crud]')?.scrollIntoView({behavior:'smooth', block:'center'}); return; }
  if (t.dataset.cancel) { editing[t.dataset.cancel] = null; render(true); return; }
  if (t.dataset.del) {
    const [k,id] = t.dataset.del.split(':');
    if (t.dataset.confirm !== '1') { t.dataset.confirm = '1'; t.textContent = 'Sure?'; setTimeout(() => { t.dataset.confirm=''; t.textContent='Delete'; }, 2500); return; }
    D[k] = D[k].filter(x => x.id !== id); save('Deleted'); render(true); return;
  }
  if (t.dataset.mv) { const [i,d] = t.dataset.mv.split(':').map(Number); const a = resDraft.entries; const j = i + d;
    if (j >= 0 && j < a.length) { [a[i], a[j]] = [a[j], a[i]]; } render(true); return; }
  if (t.dataset.rm) { resDraft.entries.splice(+t.dataset.rm, 1); render(true); return; }
  if (t.dataset.addrow !== undefined) { const id = document.getElementById('resAdd').value; resDraft.entries.push({ d:id, t:driver(id).team, dnf:false }); render(true); return; }
  if (t.dataset.saveres !== undefined) {
    resDraft.pole = document.getElementById('resPole').value; resDraft.fl = document.getElementById('resFl').value;
    resDraft.notes = document.getElementById('resNotes').value.trim();
    if (resDraft.entries.some(e => !e.t)) { toast('Pick a team seat for each reserve'); return; }
    D.results = D.results.filter(r => r.round !== resDraft.round).concat(clone(resDraft));
    save(`Round ${resDraft.round} result saved`); render(true); return;
  }
  if (t.dataset.delres !== undefined) {
    if (t.dataset.confirm !== '1') { t.dataset.confirm='1'; t.querySelector('span').textContent='Click again to delete'; return; }
    D.results = D.results.filter(r => r.round !== adminTabs.round); resDraft = null; save('Result deleted'); render(true); return;
  }
  if (t.dataset.copy !== undefined) { try { await navigator.clipboard.writeText(document.getElementById('exportBox').value); toast('Copied!'); } catch(_) { document.getElementById('exportBox').select(); toast('Press Ctrl/Cmd + C to copy'); } return; }
  if (t.dataset.import !== undefined) {
    try { let s = document.getElementById('importBox').value.trim().replace(/^window\.PRL_DATA\s*=\s*/, '').replace(/;\s*$/, '');
      const o = JSON.parse(s); if (!(o.tiers || o.drivers) || !o.teams) throw 0; setData(o); resDraft = null; save('Restored backup'); render(true); }
    catch(_) { toast('Could not read that backup'); } return;
  }
  if (t.dataset.archive !== undefined) {
    const next = document.getElementById('arNext').value.trim();
    if (!next) return toast('Give the new season a name first');
    if (t.dataset.confirm !== '1') { t.dataset.confirm = '1'; t.querySelector('span').textContent = 'Click again to confirm'; return; }
    const snap = { id: uid('s'), label: D.league.season, archivedAt: new Date().toISOString().slice(0,10), points: clone(D.points), teams: clone(D.teams), tiers: clone(D.tiers) };
    if (document.getElementById('arHall').checked) tierIds().forEach(id => withTier(id, () => {
      const S = compute(); const c = S.drivers[0], k = S.teams[0];
      if (c && c.pts) D.hall.push({ id: uid('h'), season: D.league.season, tier: tierName(id), champion: driver(c.id).name, team: team(driver(c.id).team).name, constructor: k && k.pts ? team(k.id).name : '' });
    }));
    D.archive.push(snap);
    tierIds().forEach(id => { if (document.getElementById('arRes').checked) D.tiers[id].results = []; if (document.getElementById('arCal').checked) D.tiers[id].calendar = []; });
    D.league.season = next; setSeason(); resDraft = null;
    save('Season archived'); render(true); return;
  }
  if (t.dataset.savelive !== undefined) {
    const lu = document.getElementById('lvUrl').value.trim();
    if (lu && !safeUrl(lu)) { toast('Stream link must start with https://'); return; }
    D.live = { mode: ['auto','on','off'].includes(document.getElementById('lvMode').value) ? document.getElementById('lvMode').value : 'auto', url: safeUrl(lu), note: clean(document.getElementById('lvNote').value.trim(), 'note') };
    save('Live settings saved'); syncLive(); render(true); return;
  }
  if (t.dataset.disconnect !== undefined) { forgetKey(); setSync.last = null; toast('Disconnected'); render(true); return; }
  if (t.dataset.savelg !== undefined) {
    D.league.name = document.getElementById('lgName').value.trim() || 'PRL';
    D.league.full = document.getElementById('lgFull').value.trim();
    D.league.season = document.getElementById('lgSeason').value.trim();
    const p = document.getElementById('lgPts').value.split(',').map(x => parseInt(x,10)).filter(x => !isNaN(x));
    if (p.length) D.points = p;
    document.querySelectorAll('[data-tiername]').forEach(i => { if (i.value.trim()) D.tiers[i.dataset.tiername].name = i.value.trim(); });
    save('Settings saved'); setSeason(); render(true); return;
  }
  if (t.dataset.reset !== undefined) {
    if (t.dataset.confirm !== '1') { t.dataset.confirm='1'; t.querySelector('span').textContent='Click again to discard'; return; }
    try { setData(await loadData()); resDraft = null; setSync.last = null; toast('Reloaded live data'); render(true); } catch(_) { toast('Could not reach GitHub'); } return;
  }
});

app.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.gap !== undefined && resDraft) resDraft.entries[+t.dataset.gap].gap = t.value.trim();
  if (t.dataset.grid !== undefined && resDraft) resDraft.entries[+t.dataset.grid].grid = t.value ? +t.value : '';
});
app.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.seat !== undefined && resDraft) { resDraft.entries[+t.dataset.seat].t = t.value; render(true); return; }
  if (t.dataset.h2hsel !== undefined) { pages.drivers.h2h[+t.dataset.h2hsel] = t.value; render(true); return; }
  if (t.id === 'resRound') { adminTabs.round = +t.value; resDraft = null; render(true); }
  if (t.dataset.dnf) { const i = +t.dataset.dnf; const a = resDraft.entries; a[i].dnf = t.checked;
    // move DNFs to the bottom
    if (t.checked) { const [x] = a.splice(i,1); a.push(x); }
    render(true); }
});

app.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'gateForm') {
    const v = document.getElementById('pass').value;
    const gs = gateState();
    if (gs.until > Date.now()) { toast(`Too many tries — wait ${Math.ceil((gs.until - Date.now()) / 1000)}s`); return; }
    const btn = f.querySelector('button'); btn.disabled = true;
    let ok = false;
    try { ok = (await passHash(v)) === PASS_HASH; } catch(_) { ok = false; }
    btn.disabled = false;
    if (!ok) { gs.n++; if (gs.n >= 5) gs.until = Date.now() + Math.min(15 * 60e3, 30e3 * 2 ** (gs.n - 5)); setGate(gs); }
    if (ok) { setGate({ n:0, until:0 }); authed = true; passMem = v; lastAct = Date.now();
      if (hasStoredKey() && !(await unlockKey(v))) toast('Saved GitHub key could not be unlocked — reconnect');
      toast('Welcome to Race Control');
      try { setData(await loadData()); } catch(_){}  // make sure we edit the very latest version
      render(); }
    else { const g = document.getElementById('gate'); g.classList.remove('shake'); void g.offsetWidth; g.classList.add('shake'); toast('Wrong passcode'); }
    return;
  }
  if (f.id === 'tokenForm') {
    const tok = document.getElementById('tokenIn').value.trim();
    if (!tok) return toast('Paste your token first');
    try {
      const r = await fetch(API, { headers: { 'Accept':'application/vnd.github+json', Authorization:'Bearer ' + tok } });
      if (!r.ok) throw 0;
      const j = await r.json();
      if (j.full_name && j.full_name.toLowerCase() !== `${GH.owner}/${GH.repo}`.toLowerCase()) { toast('That key is for a different repo'); return; }
      if (j.permissions && !j.permissions.push) { toast('That key can\'t write to the repo'); return; }
      if (/^gh[pousr]_/.test(tok) && !/^github_pat_/.test(tok)) toast('Tip: a fine-grained key (github_pat_…) limited to this repo is safer');
      if (!passMem) { toast('Unlock admin first'); return; }
      try { await storeKey(tok, passMem); tokenMem = tok; } catch(_) { toast('Browser storage blocked'); return; }
      setSync.last = ['ok', '✓ Connected — changes go live automatically'];
      setData(await loadData()); toast('Connected to GitHub'); render(true);
    } catch(_) { toast('GitHub didn\'t accept that key'); }
    return;
  }
  if (f.dataset.crud) {
    const k = f.dataset.crud, c = CRUD[k], fd = new FormData(f), obj = {};
    c.fields.forEach(fl => { let v = (fd.get(fl.k) ?? '').toString().trim(); if (fl.t === 'number') v = Math.max(0, Math.min(999, Math.round(Number(v) || 0))); obj[fl.k] = clean(v, fl.k); });
    if (k === 'drivers' && !obj.name) return toast('Name required');
    if (k === 'teams' && !obj.name) return toast('Team name required');
    if (k === 'calendar' && !obj.name) return toast('Race name required');
    for (const fl of c.fields.filter(x => x.t === 'image')) {
      if (fd.get('_rm_' + fl.k)) obj[fl.k] = '';
      const file = fd.get('_file_' + fl.k);
      if (file && file.size) {
        const btn = f.querySelector('button.btn'); btn.disabled = true; btn.querySelector('span').textContent = 'Uploading image…';
        const base = k === 'calendar' ? `${tier}-r${obj.round}` : `${k}-${(obj.name || obj.champion || 'img').toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,30)}`;
        try { obj[fl.k] = await uploadImage(file, base, fl.dir || 'tracks'); }
        catch(err) { toast({ auth:'Connect GitHub in Settings first', type:'Use a PNG, JPG, WebP or GIF image', size:'Image too big (max 10 MB)' }[err.message] || 'Image upload failed'); btn.disabled = false; btn.querySelector('span').textContent = 'Try again'; return; }
      }
    }
    if (k === 'hall' && !obj.champion) return toast('Champion name required');
    if (k === 'news' && !obj.title) return toast('Headline required');
    if (k === 'transfers' && !obj.driver) return toast('Driver required');
    if (k === 'news' && !obj.date) obj.date = new Date().toISOString().slice(0,10);
    if (k === 'transfers' && !obj.date) obj.date = new Date().toISOString().slice(0,10);
    if (k === 'transfers') {
      // find the driver in any tier
      let fromTier = null, d = null;
      for (const id of tierIds()) { const x = D.tiers[id].drivers.find(x => x.name.toLowerCase() === obj.driver.toLowerCase()); if (x) { fromTier = id; d = x; break; } }
      obj.fromTier = fromTier || obj.toTier;
      if (fd.get('_apply') && !editing[k]) {
        if (d) D.tiers[fromTier].drivers = D.tiers[fromTier].drivers.filter(x => x !== d);
        if (obj.to) {
          const nd = d || { id: uid('d'), name: obj.driver, number: 0, country: '' };
          nd.team = obj.to; D.tiers[obj.toTier].drivers.push(nd);
        }
      }
    }
    if (editing[k]) { const i = D[k].findIndex(x => x.id === editing[k]); D[k][i] = { ...D[k][i], ...obj }; editing[k] = null; save(c.title + ' updated'); }
    else { D[k].push({ id: uid(c.id), ...obj }); save(c.title + ' added'); }
    render(true);
  }
});

/* ---------- install as an app (PWA) ---------- */
let installEvt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function syncInstall(){ document.querySelectorAll('[data-install]').forEach(b => b.hidden = standalone() || !(installEvt || isIOS())); }
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; syncInstall(); });
addEventListener('appinstalled', () => { installEvt = null; syncInstall(); toast('PRL installed 🏁'); });
document.addEventListener('click', async e => {
  if (!e.target.closest('[data-install]')) return;
  closeMenu();
  if (installEvt) { installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; syncInstall(); return; }
  showModal(`<div class="ios-help"><img src="assets/icons/icon-192.png" alt=""><h3>Add PRL to your Home Screen</h3>
    <ol><li>Tap the <b>Share</b> button <span class="ios-ico">⬆︎</span> in Safari's toolbar.</li><li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>. PRL opens full-screen like a real app.</li></ol></div>`);
});
syncInstall();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- boot ---------- */
function setSeason(){ document.getElementById('season-label').textContent = D.league.season || ''; }
(async () => {
  try { setData(await loadData()); }
  catch(e) { app.innerHTML = `<div class="empty" style="margin-top:60px">Couldn't load league data. Please refresh.</div>`; return; }
  setSeason(); go();
  let wasLive = syncLive();
  setInterval(() => { const now = syncLive(); if (now !== wasLive) { wasLive = now; if (current === 'home') render(true); } }, 30000);
  // keep visitors up to date: quietly refresh every 60s (not while an admin is editing)
  setInterval(async () => {
    if (current === 'admin' || document.hidden) return;
    try { const n = await loadData(); if (JSON.stringify(n) !== JSON.stringify(D)) { setData(n); setSeason(); render(true); } } catch(_){}
  }, 90000);
})();

/* ---------- INTRO: lights out → cars launch → logo ---------- */
function intro(force){
  const box = document.getElementById('intro');
  let seen = false; try { seen = sessionStorage.getItem('prl_intro') === '1'; } catch(_){}
  if ((seen && !force) || matchMedia('(prefers-reduced-motion: reduce)').matches) { box.classList.add('gone'); return; }
  box.className = ''; document.body.classList.add('intro-on');
  const row = box.querySelector('.lights-row'), ls = [...row.querySelectorAll('span')];
  row.classList.remove('out'); ls.forEach(l => l.classList.remove('on'));
  const cols = ['#FF8000','#E8002D','#3671C6','#27F4D2','#229971','#FF87BC','#64C4FF','#6692FF','#B6BABD','#BB0A30','#C9B37E','#ff6a00'];
  const colors = (D && D.teams && D.teams.length) ? D.teams.map(t => t.color) : cols;
  const cars = box.querySelector('.intro-cars');
  cars.innerHTML = Array.from({ length: 12 }, (_, i) => {
    const col = i % 2, rw = Math.floor(i / 2);
    const left = `calc(50% + ${col ? 7.5 : -7.5}vh)`, top = `${50 + rw * 16 + (col ? 8 : 0)}vh`;
    const d = (i * 75 + Math.random() * 60) | 0, wob = (Math.random() * 1.4 - .7).toFixed(2);
    return `<div class="icar" style="left:${left};top:${top};--d:${d}ms;--wob:${wob}vh;--c:${colors[i % colors.length]}"><span class="slot"></span>${carSVG(colors[i % colors.length], i + 1)}</div>`;
  }).join('');
  const T = []; const at = (ms, fn) => T.push(setTimeout(fn, ms));
  const step = 480; ls.forEach((l, i) => at(400 + i * step, () => { l.classList.add('on'); window.PRLSound && PRLSound.beep(440, .12); }));
  const out = 400 + 5 * step + 350 + Math.random() * 600;  // random hold, like the real thing
  const finish = () => { T.forEach(clearTimeout); box.classList.add('exit'); document.body.classList.remove('intro-on');
    setTimeout(() => { box.classList.add('gone'); }, 850); try { sessionStorage.setItem('prl_intro','1'); } catch(_){} };
  at(out, () => { row.classList.add('out'); box.classList.add('launch'); window.PRLSound && PRLSound.launch(); });
  at(out + 1150, () => box.classList.add('flash'));
  at(out + 1500, () => box.classList.add('logo'));
  at(out + 3700, finish);
  box.querySelector('.intro-skip').onclick = finish;
}
intro();
window.PRL_replayIntro = () => intro(true);
})();
