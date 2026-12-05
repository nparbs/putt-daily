// Bounded in-memory fixed-window rate limiter with LRU eviction and periodic sweep.
export function createLimiter({ maxEntries = 20000, sweepMs = 60_000 } = {}) {
  const map = new Map();
  const sweep = (now = Date.now()) => {
    for (const [k, v] of map) if (now > v.reset) map.delete(k);
  };
  const timer = sweepMs > 0 ? setInterval(() => sweep(), sweepMs) : null;
  if (timer) timer.unref();

  function hit(key, max, windowMs, now = Date.now()) {
    let b = map.get(key);
    if (b && now <= b.reset) {
      map.delete(key);
      map.set(key, b);
      return ++b.n > max;
    }
    if (b) map.delete(key);
    else if (map.size >= maxEntries) map.delete(map.keys().next().value);
    b = { n: 1, reset: now + windowMs };
    map.set(key, b);
    return b.n > max;
  }

  return {
    hit,
    sweep,
    get size() { return map.size; },
    clear() { map.clear(); },
    stop() { if (timer) clearInterval(timer); },
  };
}
