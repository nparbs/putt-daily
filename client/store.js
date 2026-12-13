// Device storage. Every access is wrapped; an in-memory copy keeps the game
// working when localStorage is blocked.
const KEYS = { nick: 'pd.nick', days: 'pd.days', runs: 'pd.runs' };
const mem = {};

function get(k, fallback) {
  if (k in mem) return mem[k];
  try {
    const v = localStorage.getItem(k);
    if (v != null) { mem[k] = JSON.parse(v); return mem[k]; }
  } catch (_) {}
  return fallback;
}
function set(k, v) {
  mem[k] = v;
  try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {}
}

export const NICK_RE = /^[A-Za-z0-9 _-]{3,16}$/;
export function validNick(s) { return typeof s === 'string' && NICK_RE.test(s.trim()); }
export function getNick() { const n = get(KEYS.nick, ''); return validNick(n) ? n : ''; }
export function setNick(n) { set(KEYS.nick, n.trim()); }

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function days() { const d = get(KEYS.days, {}); return isObj(d) ? d : {}; }
export function getDay(n) { const d = days()[n]; return isObj(d) ? d : null; }
export function getScored(n) { const d = getDay(n); return d && isObj(d.sc) && Array.isArray(d.sc.s) && d.sc.s.length === 9 ? d.sc : null; }   // { s:[9], t, p }
export function getBest(n) { const d = getDay(n); return d && Number.isFinite(d.b) && Number.isFinite(d.bp) ? { t: d.b, p: d.bp } : null; }

// Random device id: the server keeps one scored run per id per day. No account.
export function pid() {
  let v = get('pd.pid', '');
  if (typeof v !== 'string' || !/^[a-f0-9]{16,32}$/.test(v)) {
    const b = new Uint8Array(12);
    try { crypto.getRandomValues(b); } catch (_) { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
    v = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    set('pd.pid', v);
  }
  return v;
}

// holes: the shot list of each hole, kept with the scored run so it can be
// (re)sent to the leaderboard.
export function recordRun(day, mode, strokes, parTotal, holes) {
  const all = days();
  const d = isObj(all[day]) ? all[day] : {};
  const t = strokes.reduce((a, b) => a + b, 0);
  if (mode === 'daily' && !isObj(d.sc)) d.sc = { s: strokes.slice(), t, p: parTotal, h: holes || null, sub: null };
  if (!Number.isFinite(d.b) || t < d.b) { d.b = t; d.bp = parTotal; }
  all[day] = d;
  set(KEYS.days, all);
}

// Leaderboard result for the scored run: { rank, of, humans, better } or { err }.
export function setSubmit(day, sub) {
  const all = days();
  if (!isObj(all[day]) || !isObj(all[day].sc)) return;
  all[day].sc.sub = sub;
  set(KEYS.days, all);
}

// Consecutive days with a scored run, counting back from today (or yesterday
// if today is not played yet).
export function streak(today) {
  let n = getScored(today) ? today : today - 1, c = 0;
  while (n >= 1 && getScored(n)) { c++; n--; }
  return c;
}

// In-progress runs: slot 'daily' or 'practice'. { day, mode, idx, strokes, shots }
function runs() { const r = get(KEYS.runs, {}); return isObj(r) ? r : {}; }
function okRun(r) {
  return isObj(r) && Number.isInteger(r.day) && r.day >= 1 && Number.isInteger(r.idx) && r.idx >= 0 && r.idx < 9 &&
    Array.isArray(r.strokes) && r.strokes.length === r.idx && Array.isArray(r.shots);
}
export function loadRun(slot) {
  const r = runs()[slot];
  return okRun(r) ? r : null;
}
export function saveRun(slot, run) {
  const all = runs();
  if (run) all[slot] = run; else delete all[slot];
  set(KEYS.runs, all);
}

// A friend's shared run to play against: { code, day, nick, total, par, diff, strokes, shots }.
export function getRival() {
  const r = get('pd.rival', null);
  return isObj(r) && Number.isInteger(r.day) && Array.isArray(r.shots) && r.shots.length === 9 && Array.isArray(r.strokes) && r.strokes.length === 9 ? r : null;
}
export function setRival(r) { set('pd.rival', r || null); }

// False when the browser blocks storage (some private modes): progress then
// lasts only until the page is closed.
export const storageOk = (() => {
  try { localStorage.setItem('pd.t', '1'); localStorage.removeItem('pd.t'); return true; } catch (_) { return false; }
})();

// ---- backup code: "PD1.<base64url json>.<checksum>". Scored days, best scores and the nickname;
// no device id and no shot lists. Import only ever adds: it never deletes or overwrites.
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16).padStart(8, '0'); };
const b64e = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = (s) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
export const BACKUP_MAX = 60000;

export function exportBackup() {
  const all = days(), d = {};
  for (const k of Object.keys(all)) {
    const n = Number(k), e = all[k];
    if (!Number.isInteger(n) || n < 1 || !isObj(e)) continue;
    const sc = getScored(n), has = sc || (Number.isFinite(e.b) && Number.isFinite(e.bp));
    if (!has) continue;
    d[n] = [sc ? sc.s.join('') : '', sc ? sc.p : 0, Number.isFinite(e.b) ? e.b : 0, Number.isFinite(e.bp) ? e.bp : 0];
  }
  const body = JSON.stringify({ v: 1, n: getNick(), d });
  return 'PD1.' + b64e(body) + '.' + fnv(body);
}

// Returns { ok: true, added, kept } or { err: 'format' | 'checksum' | 'data' | 'size' }.
export function importBackup(code, today = 1e9) {
  if (typeof code !== 'string') return { err: 'format' };
  code = code.replace(/\s+/g, '');
  if (code.length > BACKUP_MAX) return { err: 'size' };
  const m = /^PD1\.([A-Za-z0-9_-]+)\.([0-9a-f]{8})$/.exec(code);
  if (!m) return { err: 'format' };
  let body, data;
  try { body = b64d(m[1]); } catch (_) { return { err: 'format' }; }
  if (fnv(body) !== m[2]) return { err: 'checksum' };
  try { data = JSON.parse(body); } catch (_) { return { err: 'format' }; }
  if (!isObj(data) || data.v !== 1 || !isObj(data.d) || (data.n !== '' && !validNick(data.n))) return { err: 'data' };
  const clean = [];
  for (const k of Object.keys(data.d)) {
    const n = Number(k), e = data.d[k];
    if (!/^\d{1,5}$/.test(k) || n < 1 || n > today + 1) return { err: 'data' };
    if (!Array.isArray(e) || e.length !== 4 || typeof e[0] !== 'string') return { err: 'data' };
    const [s, p, b, bp] = e;
    if (![p, b, bp].every(Number.isInteger) || p < 0 || p > 100 || b < 0 || b > 100 || bp < 0 || bp > 100) return { err: 'data' };
    let sc = null;
    if (s !== '') {
      if (!/^[1-8]{9}$/.test(s) || p < 9) return { err: 'data' };
      sc = s.split('').map(Number);
    } else if (p !== 0) return { err: 'data' };
    if (b && (b < 9 || bp < 9)) return { err: 'data' };
    if (sc && !b) return { err: 'data' };
    clean.push({ n, sc, p, b, bp });
  }
  // everything checked: now merge
  const all = days();
  let added = 0, kept = 0;
  for (const c of clean) {
    const d = isObj(all[c.n]) ? all[c.n] : {};
    let changed = false;
    if (c.sc && !isObj(d.sc)) { d.sc = { s: c.sc, t: c.sc.reduce((a, b) => a + b, 0), p: c.p, h: null, sub: { err: 'restored' } }; changed = true; }
    if (c.b && (!Number.isFinite(d.b) || c.b < d.b)) { d.b = c.b; d.bp = c.bp; changed = true; }
    if (changed) { all[c.n] = d; added++; } else kept++;
  }
  if (added) set(KEYS.days, all);
  if (data.n && !getNick()) setNick(data.n);
  return { ok: true, added, kept };
}

// Totals over every scored daily run on this device.
export function stats(today, pars) {
  const all = days();
  const out = { played: 0, sumDiff: 0, best: null, bestDay: 0, streak: streak(today), longest: 0,
    holes: { ace: 0, under: 0, par: 0, bogey: 0, worse: 0 }, dist: new Array(9).fill(0) };
  let run = 0, prev = -1;
  const scored = Object.keys(all).map(Number).filter(n => Number.isInteger(n) && n >= 1 && isObj(all[n]) && isObj(all[n].sc) && Array.isArray(all[n].sc.s) && all[n].sc.s.length === 9).sort((a, b) => a - b);
  for (const n of scored) {
    const sc = all[n].sc, d = sc.t - sc.p;
    out.played++; out.sumDiff += d;
    if (out.best == null || d < out.best) { out.best = d; out.bestDay = n; }
    run = n === prev + 1 ? run + 1 : 1; prev = n;
    out.longest = Math.max(out.longest, run);
    out.dist[Math.max(0, Math.min(8, d + 3))]++;          // buckets: <=-3, -2, -1, E, +1, +2, +3, +4, >=+5
    const hp = pars(n);
    sc.s.forEach((s, i) => {
      const x = s - hp[i];
      if (s === 1) out.holes.ace++;
      else if (x < 0) out.holes.under++;
      else if (x === 0) out.holes.par++;
      else if (x === 1) out.holes.bogey++;
      else out.holes.worse++;
    });
  }
  return out;
}
