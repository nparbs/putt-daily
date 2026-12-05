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
