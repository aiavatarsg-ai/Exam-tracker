type Bucket = { tokens: number; resetAt: number; lastSeen: number };

const WINDOW_MS = 60_000;

// Hard cap on tracked buckets so an attacker cannot grow the map without limit
// (each unique spoofed key would otherwise allocate memory forever).
const MAX_BUCKETS = 5_000;

// Backstop applied across every client. Per-IP buckets can be evaded by rotating
// a forged X-Forwarded-For value, this one cannot: no matter how many identities
// are claimed, the instance as a whole still cannot exceed GLOBAL_LIMIT/minute.
const GLOBAL_LIMIT = 3_000;
const GLOBAL_KEY = "__global__";

// First matching rule wins, so the narrow patterns must come first.
const RULES: Array<{ pattern: RegExp; limit: number }> = [
  { pattern: /^\/auth\//, limit: 20 },
  { pattern: /^\/login/, limit: 30 },
  { pattern: /^\/settings\/security/, limit: 60 },
  { pattern: /^\/admin/, limit: 120 },
  { pattern: /^/, limit: 240 },
];

const buckets = new Map<string, Bucket>();

function limitFor(pathname: string) {
  return RULES.find(({ pattern }) => pattern.test(pathname))?.limit ?? 240;
}

/**
 * Rightmost X-Forwarded-For entry: the one appended by our own edge proxy, so it
 * is the value an upstream client cannot forge. Falls back to x-real-ip, then to
 * a shared bucket for direct connections.
 */
function clientKey(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const entries = forwarded.split(",").map((entry) => entry.trim()).filter(Boolean);
    const last = entries[entries.length - 1];
    if (last) return last.slice(0, 64);
  }
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim().slice(0, 64);
  return "direct";
}

/** Drop expired buckets first, then the least recently used ones if still over cap. */
function prune(now: number) {
  if (buckets.size < MAX_BUCKETS) return;

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }

  // Map iteration follows insertion order, and every hit re-inserts its entry,
  // so the front of the map is the least recently used side.
  const excess = buckets.size - MAX_BUCKETS;
  if (excess <= 0) return;
  let dropped = 0;
  for (const key of buckets.keys()) {
    buckets.delete(key);
    if (++dropped >= excess) break;
  }
}

function consume(key: string, limit: number, now: number) {
  const existing = buckets.get(key);
  // Re-insert so this key moves to the end of the insertion order (LRU).
  buckets.delete(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { tokens: limit - 1, resetAt: now + WINDOW_MS, lastSeen: now });
    return { allowed: true as const, limit, remaining: limit - 1, resetAt: now + WINDOW_MS };
  }

  if (existing.tokens <= 0) {
    buckets.set(key, { ...existing, lastSeen: now });
    return { allowed: false as const, limit, remaining: 0, resetAt: existing.resetAt };
  }

  existing.tokens -= 1;
  existing.lastSeen = now;
  buckets.set(key, existing);
  return { allowed: true as const, limit, remaining: existing.tokens, resetAt: existing.resetAt };
}

export type RateLimitResult = ReturnType<typeof checkRateLimit>;

export function checkRateLimit(request: Request) {
  const url = new URL(request.url);
  const now = Date.now();
  prune(now);

  const limit = limitFor(url.pathname);
  const ipResult = consume(`${clientKey(request)}:${limit}`, limit, now);

  // The global bucket only consumes a token when the per-client one passed, so
  // a flood still burns through it and gets rejected.
  if (ipResult.allowed) {
    const globalResult = consume(GLOBAL_KEY, GLOBAL_LIMIT, now);
    if (!globalResult.allowed) {
      return {
        allowed: false as const,
        limit: GLOBAL_LIMIT,
        remaining: 0,
        resetAt: globalResult.resetAt,
        scope: "global" as const,
      };
    }
    return { ...ipResult, scope: "client" as const };
  }

  return { ...ipResult, scope: "client" as const };
}

export function rateLimitHeaders(result: RateLimitResult) {
  const headers = new Headers();
  headers.set("X-RateLimit-Limit", String(result.limit));
  headers.set("X-RateLimit-Remaining", String(result.remaining));
  headers.set("Retry-After", String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))));
  return headers;
}
