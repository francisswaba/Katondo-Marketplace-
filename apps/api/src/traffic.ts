import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Traffic protection: per-visitor request limits and a short shared cache.
 *
 * Both live in this server's memory. There is one API server today; if more are added, each keeps its
 * own counts, so the limits only get looser (never stricter) and nothing breaks. Addresses are held
 * only for the length of the window and are never written anywhere.
 *
 * Variables (all optional):
 *   RATE_LIMIT_PER_MINUTE        requests per address per minute for reads        (default 600)
 *   RATE_LIMIT_WRITES_PER_MINUTE requests per address per minute for changes      (default 120)
 *   RATE_LIMIT_ENABLED=false     turns the limits off
 *   CACHE_SECONDS                how long public listing data is reused           (default 30; 0 turns it off)
 *
 * The defaults are generous on purpose: many phones on one mobile network share a single address.
 */

type Window = { count: number; resetAt: number };

const windows = new Map<string, Window>();
let lastSweep = Date.now();

function hit(key: string, windowMs: number, now = Date.now()): Window {
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    for (const [name, entry] of windows) if (entry.resetAt <= now) windows.delete(name);
    if (windows.size > 50_000) windows.clear();
  }
  const current = windows.get(key);
  if (current && current.resetAt > now) {
    current.count += 1;
    return current;
  }
  const fresh = { count: 1, resetAt: now + windowMs };
  windows.set(key, fresh);
  return fresh;
}

function tooMany(response: Response, entry: Window) {
  const seconds = Math.max(1, Math.ceil((entry.resetAt - Date.now()) / 1000));
  response.set('Retry-After', String(seconds));
  response.status(429).json({ error: `Too many requests. Please wait ${seconds} second${seconds === 1 ? '' : 's'} and try again.`, retryAfterSeconds: seconds });
}

const number = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

/** Paths that must never be limited: health checks and calls from payment and video providers. */
const exempt = (path: string) => path === '/health' || path.includes('/webhook');

/** One limit for reads and a lower one for changes, per address, applied to everything under /api. */
export function generalLimit(): RequestHandler {
  const reads = number(process.env.RATE_LIMIT_PER_MINUTE, 600);
  const writes = number(process.env.RATE_LIMIT_WRITES_PER_MINUTE, 120);
  return (request: Request, response: Response, next: NextFunction) => {
    if (process.env.RATE_LIMIT_ENABLED === 'false' || exempt(request.path) || request.method === 'OPTIONS') return next();
    const write = request.method !== 'GET' && request.method !== 'HEAD';
    const entry = hit(`${write ? 'w' : 'r'}:${request.ip ?? 'unknown'}`, 60_000);
    if (entry.count > (write ? writes : reads)) return tooMany(response, entry);
    next();
  };
}

/** A tighter limit for one route, such as asking for a confirmation code. */
export function strictLimit(bucket: string, max: number, windowMs: number): RequestHandler {
  return (request: Request, response: Response, next: NextFunction) => {
    if (process.env.RATE_LIMIT_ENABLED === 'false') return next();
    const entry = hit(`${bucket}:${request.ip ?? 'unknown'}`, windowMs);
    if (entry.count > max) return tooMany(response, entry);
    next();
  };
}

/* ---------- Short shared cache ---------- */

type Cached = { value: unknown; expiresAt: number };
const cache = new Map<string, Cached>();
const loading = new Map<string, Promise<unknown>>();

/**
 * Reuses the result of a database read for a few seconds. Identical requests that arrive together
 * share one database query. Only use it for data that is the same for every visitor.
 */
export async function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  const seconds = process.env.CACHE_SECONDS === undefined ? 30 : Number(process.env.CACHE_SECONDS);
  if (!(seconds > 0)) return load();
  const now = Date.now();
  const found = cache.get(key);
  if (found && found.expiresAt > now) return found.value as T;
  const running = loading.get(key);
  if (running) return running as Promise<T>;
  const promise = load().then((value) => {
    if (cache.size > 500) cache.clear();
    cache.set(key, { value, expiresAt: Date.now() + seconds * 1000 });
    return value;
  }).finally(() => { loading.delete(key); });
  loading.set(key, promise);
  return promise;
}

export function forgetAll() {
  cache.clear();
}

/** Any successful change under /api clears the cache, so a new listing or a sale shows up straight away. */
export function clearCacheAfterChanges(): RequestHandler {
  return (request: Request, response: Response, next: NextFunction) => {
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
      response.on('finish', () => { if (response.statusCode < 400) forgetAll(); });
    }
    next();
  };
}
