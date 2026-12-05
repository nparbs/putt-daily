// Leaderboard API: replay check, one run per device, cheat rejections, bots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'putt-test-'));
const { handlePlayers } = await import('../server/players.js');
const { cleanNick } = await import('../server/names.js');
const { generateCourse, dayNumber } = await import('../shared/daily.js');
const { botRound } = await import('../shared/bot.js');
const { replayRun } = await import('../shared/physics.js');

const day = dayNumber();
const course = generateCourse(day);
const good = botRound(course, 1).shots;
const goodTotal = good.reduce((a, s, k) => a + replayRun(course.holes[k], s).strokes, 0);

function fakeReq(body) {
  const listeners = {};
  const req = {
    method: 'POST',
    on(ev, fn) { listeners[ev] = fn; return req; },
    destroy() {},
  };
  setImmediate(() => { listeners.data?.(Buffer.from(JSON.stringify(body))); listeners.end?.(); });
  return req;
}
let ipN = 0;
const post = (body, ip = 'ip' + ipN++) => handlePlayers(fakeReq(body), new URL('http://x/api/run'), '/api/run', ip);
const get = (p, ip = 'reader') => handlePlayers({ method: 'GET' }, new URL('http://x' + p), new URL('http://x' + p).pathname, ip);

test('a real run is scored by the server replay', async () => {
  const r = await post({ day, pid: 'a'.repeat(16), nick: 'Tester', shots: good });
  assert.equal(r.status, 200);
  assert.equal(r.body.total, goodTotal);
  assert.equal(r.body.fresh, true);
});

test('one scored run per device per day', async () => {
  const other = botRound(course, 4).shots;
  const r = await post({ day, pid: 'a'.repeat(16), nick: 'Tester', shots: other });
  assert.equal(r.status, 200);
  assert.equal(r.body.fresh, false);
  assert.equal(r.body.total, goodTotal);   // first run stands
});

test('unfinished holes, extra shots, old days and bad names are rejected', async () => {
  const pid = 'c'.repeat(16);
  assert.equal((await post({ day, pid, nick: 'Cheat', shots: good.map(s => s.slice(0, 1)) })).body.error, 'unfinished');
  assert.equal((await post({ day, pid, nick: 'Cheat', shots: good.map(s => [...s, { ax: 1, ay: 0, p: 5 }]) })).body.error, 'extra shots');
  assert.equal((await post({ day: day - 3, pid, nick: 'Late', shots: good })).body.error, 'day');
  assert.equal((await post({ day, pid, nick: 'sh1t head', shots: good })).body.error, 'name');
  assert.equal((await post({ day, pid, nick: 'Cheat', shots: good.map(s => s.map(x => ({ ...x, p: 5000 }))) })).body.error, 'shots');
});

test('board ranks by total then finish time, with tagged bots on a quiet day', async () => {
  await post({ day, pid: 'b'.repeat(16), nick: 'Pal', shots: botRound(course, 3).shots });
  const r = await get('/api/board?pid=' + 'a'.repeat(16));
  assert.equal(r.status, 200);
  const e = r.body.entries;
  assert.equal(r.body.humans, 2);
  assert.ok(e.some(x => x.bot) && e.filter(x => !x.bot).length === 2);
  for (let i = 1; i < e.length; i++) assert.ok(e[i - 1].total <= e[i].total);
  assert.equal(e.find(x => x.you).nick, 'Tester');
  assert.equal(r.body.you.rank, e.find(x => x.you).r);
});

test('trails return shot lists for one hole', async () => {
  const r = await get(`/api/trails?day=${day}&hole=3`);
  assert.equal(r.status, 200);
  assert.ok(r.body.trails.length >= 2);
  for (const t of r.body.trails) assert.ok(Array.isArray(t.shots) && t.shots.length >= 1);
});

test('name filter: blocks abuse, keeps ordinary names', () => {
  for (const n of ['Cucumber', 'Essex Ed', 'Peacock', 'Torpedo', 'Grape', 'Raccoon', 'Hancock']) assert.equal(cleanNick(n), n);
  for (const n of ['f u c k', 'N1gg4', 'big ass', 'ab', 'x'.repeat(17)]) assert.equal(cleanNick(n), null);
});

test('challenge codes: stable per run, hide the device id, know their owner', async () => {
  const pid = 'd'.repeat(16);
  const a = await post({ day, pid, nick: 'Friend', shots: good });
  assert.match(a.body.code, /^[a-zA-Z0-9]{8}$/);
  assert.equal(a.invalidateOg, null);
  const b = await post({ day, pid, nick: 'Renamed', shots: good });
  assert.equal(b.body.code, a.body.code);
  assert.equal(b.invalidateOg, a.body.code);
  const c = await get('/api/challenge?c=' + a.body.code + '&pid=' + 'e'.repeat(16));
  assert.equal(c.status, 200);
  assert.equal(c.body.nick, 'Renamed');        // a later resend can change the name, not the score
  assert.equal(c.body.total, goodTotal);
  assert.equal(c.body.self, false);
  assert.equal(c.body.shots.length, 9);
  assert.ok(!('pid' in c.body));
  assert.equal((await get('/api/challenge?c=' + a.body.code + '&pid=' + pid)).body.self, true);
  assert.equal((await get('/api/challenge?c=nope')).status, 404);
});

test('shot of the day prefers people over bots', async () => {
  const r = await get('/api/shot?day=' + day);
  assert.equal(r.status, 200);
  const humanAce = good.some(s => s.length === 1 && replayRun(course.holes[good.indexOf(s)], s).holed);
  if (r.body.ace) {
    assert.ok(r.body.ace.hole >= 1 && r.body.ace.hole <= 9);
    if (humanAce) assert.equal(r.body.ace.bot, false);
  }
  assert.equal((await get('/api/shot?day=0')).status, 400);
});

test('read-only endpoints reject POST', async () => {
  for (const p of ['/api/board', '/api/trails?day=' + day + '&hole=1', '/api/challenge?c=abcdefgh', '/api/shot?day=' + day]) {
    const u = new URL('http://x' + p);
    const r = await handlePlayers({ method: 'POST' }, u, u.pathname, 'reader');
    assert.equal(r.status, 405);
  }
});

test('link-preview image is a 1200 x 630 PNG', async () => {
  const { ogImage, iconPng } = await import('../server/og.js');
  const buf = await ogImage(course, { nick: 'Sam', total: 30, diff: 4 });
  assert.deepEqual([...buf.subarray(0, 4)], [137, 80, 78, 71]);
  assert.equal(buf.readUInt32BE(16), 1200);
  assert.equal(buf.readUInt32BE(20), 630);
  const icon = await iconPng(64);
  assert.deepEqual([...icon.subarray(0, 4)], [137, 80, 78, 71]);
  assert.equal(icon.readUInt32BE(16), 64);
  assert.equal(icon.readUInt32BE(20), 64);
});

test('day 0 is rejected and oversized POST returns 413 without destroying socket', async () => {
  const pid = 'f'.repeat(16);
  assert.equal((await post({ day: 0, pid, nick: 'Zero', shots: good })).body.error, 'day');

  let destroyed = false;
  const listeners = {};
  const bigReq = {
    method: 'POST',
    on(ev, fn) { listeners[ev] = fn; return bigReq; },
    destroy() { destroyed = true; },
  };
  setImmediate(() => {
    listeners.data?.(Buffer.alloc(20000, 'a'));
    listeners.end?.();
  });
  const r = await handlePlayers(bigReq, new URL('http://x/api/run'), '/api/run', 'big-ip');
  assert.equal(r.status, 413);
  assert.equal(r.body.error, 'too big');
  assert.equal(destroyed, false);
});

test('GET /api/shot seeds bots on an unseeded day and aceCache invalidates on rename', async () => {
  // Find a historical day <= today where bots have not been seeded yet.
  const prevDay = day > 1 ? day - 1 : day;
  const shotBefore = await get('/api/shot?day=' + prevDay);
  assert.equal(shotBefore.status, 200);
  // Board should now already have bots seeded (even if no human played prevDay).
  const board = await get('/api/board?day=' + prevDay);
  assert.equal(board.status, 200);
  assert.ok(board.body.entries.some(x => x.bot));

  // If a human currently holds shot of the day on `day`, renaming them updates /api/shot immediately.
  const curShot = await get('/api/shot?day=' + day);
  if (curShot.body.ace && !curShot.body.ace.bot) {
    const holder = curShot.body.ace.nick;
    const pid = holder === 'Tester' ? 'a'.repeat(16) : holder === 'Pal' ? 'b'.repeat(16) : 'd'.repeat(16);
    await post({ day, pid, nick: 'AceRenamed', shots: good });
    const after = await get('/api/shot?day=' + day);
    assert.equal(after.body.ace.nick, 'AceRenamed');
  }
});

test('shared botFields produces bit-identical bot rounds', async () => {
  const { botFields, BOTS } = await import('../shared/bot.js');
  const fields = botFields(course);
  for (let i = 0; i < BOTS.length; i++) {
    assert.deepEqual(botRound(course, i, fields), botRound(course, i));
  }
});

test('bounded rate limiter enforces cap, LRU retention, window reset and sweep', async () => {
  const { createLimiter } = await import('../server/ratelimit.js');
  const lim = createLimiter({ maxEntries: 3, sweepMs: 0 });
  assert.equal(lim.hit('a', 2, 1000, 0), false);
  assert.equal(lim.hit('b', 2, 1000, 0), false);
  assert.equal(lim.hit('c', 2, 1000, 0), false);
  assert.equal(lim.size, 3);
  // Refresh 'a' so 'b' becomes LRU
  assert.equal(lim.hit('a', 2, 1000, 100), false);
  assert.equal(lim.hit('a', 2, 1000, 200), true);
  // Inserting 'd' evicts 'b', keeping 'a' and 'c' and capping size at 3
  assert.equal(lim.hit('d', 2, 1000, 300), false);
  assert.equal(lim.size, 3);
  assert.equal(lim.hit('a', 2, 1000, 400), true);   // 'a' still limited
  assert.equal(lim.hit('b', 2, 1000, 400), false);  // 'b' was evicted -> fresh
  assert.equal(lim.size, 3);
  // Window expiry resets counter and sweep clears expired entries
  assert.equal(lim.hit('a', 2, 1000, 1001), false);
  lim.sweep(2500);
  assert.equal(lim.size, 0);
});

test('weather ignores cf-* headers unless TRUST_CLOUDFLARE=1', async () => {
  const { handleWeather } = await import('../server/weather.js');
  const prev = process.env.TRUST_CLOUDFLARE;
  delete process.env.TRUST_CLOUDFLARE;
  try {
    const req = {
      headers: { 'cf-connecting-ip': '1.2.3.4', 'cf-iplatitude': '41.8', 'cf-iplongitude': '-87.6' },
      socket: { remoteAddress: '127.0.0.1' },
    };
    const r = await handleWeather(req, new URL('http://x/api/weather'));
    assert.equal(r.status, 200);
    assert.equal(r.body.src, 'none');
  } finally {
    if (prev === undefined) delete process.env.TRUST_CLOUDFLARE;
    else process.env.TRUST_CLOUDFLARE = prev;
  }
});
