// v0.9: colour-blind marks, backup code, hole stats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'putt-v09-'));
const { holeClass, SHARE_GLYPH, shareSquares, CLASSES } = await import('../client/marks.js');
const store = await import('../client/store.js');
const { handlePlayers } = await import('../server/players.js');
const { generateCourse, dayNumber } = await import('../shared/daily.js');
const { botRound } = await import('../shared/bot.js');

test('every result class has its own shape in the share text', () => {
  assert.equal(new Set(CLASSES.map(c => SHARE_GLYPH[c])).size, 5);
  assert.deepEqual([[1, 3], [2, 3], [3, 3], [4, 3], [6, 3], [1, 1], [3, 5]].map(([s, p]) => holeClass(s, p)),
    ['ace', 'under', 'par', 'bogey', 'worse', 'ace', 'under']);
  const sq = [...shareSquares([1, 2, 3, 4, 7, 3, 3, 3, 3], [3, 3, 3, 3, 3, 3, 3, 3, 3])];
  assert.equal(sq.length, 9);
  assert.equal(sq[0], SHARE_GLYPH.ace);
  assert.equal(sq[4], SHARE_GLYPH.worse);
});

test('backup code round-trips and merges without overwriting', () => {
  store.setNick('Tester');
  store.recordRun(3, 'daily', [3, 3, 3, 3, 3, 3, 3, 3, 3], 27, null);
  store.recordRun(4, 'daily', [2, 3, 3, 3, 3, 3, 3, 3, 3], 27, null);
  const code = store.exportBackup();
  assert.match(code, /^PD1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
  store.recordRun(3, 'practice', [2, 3, 3, 3, 3, 3, 3, 3, 3], 27, null);   // a better practice best
  const r = store.importBackup(code, 50);
  assert.equal(r.ok, true);
  assert.equal(store.getScored(3).t, 27);              // still the scored run
  assert.equal(store.getBest(3).t, 26);                // better local best kept
  assert.equal(store.getScored(4).t, 26);
});

test('bad backup codes are rejected and change nothing', () => {
  const before = JSON.stringify([store.getDay(3), store.getDay(4), store.getNick()]);
  const good = store.exportBackup();
  const flipped = good.slice(0, 10) + (good[10] === 'A' ? 'B' : 'A') + good.slice(11);
  const body = JSON.stringify({ v: 1, n: '', d: { 9: ['999999999', 27, 27, 27] } });   // valid checksum, invalid strokes
  const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16).padStart(8, '0'); };
  const forged = 'PD1.' + Buffer.from(body).toString('base64url') + '.' + fnv(body);
  const future = JSON.stringify({ v: 1, n: '', d: { 400: ['333333333', 27, 27, 27] } });
  const farCode = 'PD1.' + Buffer.from(future).toString('base64url') + '.' + fnv(future);
  for (const bad of ['', 'hello', 'PD1.', 'PD1.!!!.00000000', flipped, forged, farCode, good.slice(0, -3), null, 'x'.repeat(70000)]) {
    assert.ok(store.importBackup(bad, 50).err, String(bad).slice(0, 20));
  }
  assert.equal(JSON.stringify([store.getDay(3), store.getDay(4), store.getNick()]), before);
});

const get = (p) => handlePlayers({ method: 'GET' }, new URL('http://x' + p), new URL('http://x' + p).pathname, 'ip-hs');
const post = (body) => {
  const l = {};
  const req = { method: 'POST', on(ev, fn) { l[ev] = fn; return req; }, destroy() {} };
  setImmediate(() => { l.data?.(Buffer.from(JSON.stringify(body))); l.end?.(); });
  return handlePlayers(req, new URL('http://x/api/run'), '/api/run', 'ip-run' + Math.random());
};

test('/api/holestats averages people only and is cached', async () => {
  const day = dayNumber(), course = generateCourse(day);
  let r = await get('/api/holestats?day=' + day);
  assert.equal(r.status, 200);
  assert.equal(r.body.players, 0);
  assert.equal(r.body.holes.length, 9);
  assert.equal(r.body.holes[0].avg, null);
  await post({ day, pid: 'd'.repeat(16), nick: 'Hole Stat', shots: botRound(course, 1).shots });
  r = await get('/api/holestats?day=' + day);
  assert.equal(r.body.players, 0, 'cached for a minute');
  assert.equal(r.cacheSec, 60);
  assert.equal((await get('/api/holestats?day=0')).status, 400);
  assert.equal((await get('/api/holestats?day=' + (day + 1))).status, 400);
  assert.equal((await get('/api/holestats')).status, 400);
});
