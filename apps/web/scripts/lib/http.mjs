/**
 * Single HTTP client for the data pipeline: descriptive User-Agent, timeout,
 * and retries only where a retry can help.
 *
 * Why a User-Agent: Node's fetch sends `User-Agent: node`, which
 * overpass-api.de answers with HTTP 406 (reproduced on 30/11/2026, while the
 * same request with a descriptive UA gets 200). Public data endpoints expect
 * automated clients to identify themselves — without personal contact data.
 */

import { createWriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const USER_AGENT = 'fuel-radar-data-pipeline/1.0 (+https://github.com/lingelo/fuel-radar)';

export class HttpError extends Error {
  constructor(message, { status, retryable }) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retryable = retryable;
  }
}

/** 408, 429 and 5xx are worth retrying; other 4xx (400, 403, 404, 406…) are not. */
export function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

/** Exponential backoff (base × 2^(n-1)), overridden by Retry-After seconds, capped. */
export function retryDelayMs(attempt, { baseDelayMs, maxDelayMs, retryAfter } = {}) {
  const fromHeader = Number(retryAfter);
  const raw = Number.isFinite(fromHeader) && fromHeader > 0 ? fromHeader * 1000 : baseDelayMs * 2 ** (attempt - 1);
  return Math.min(raw, maxDelayMs);
}

/** setTimeout that rejects as soon as `signal` aborts (source deadline). */
function defaultSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(timer); reject(signal.reason); }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableError(err) {
  if (err instanceof HttpError) return err.retryable;
  // Network failures (TypeError: fetch failed), timeouts (TimeoutError/AbortError),
  // truncated bodies, invalid JSON from a maintenance page: all transient.
  return true;
}

/**
 * Runs `attemptFn(attempt)` until it resolves, retrying transient failures.
 * `signal` is the caller's overall deadline: once aborted, no more attempts
 * and no more waiting (the per-request `timeoutMs` alone does not bound the
 * sum of attempts × timeout + backoff).
 * @template T
 * @param {(attempt: number) => Promise<T>} attemptFn
 */
export async function withRetry(attemptFn, { attempts = 3, baseDelayMs = 5000, maxDelayMs = 60_000, sleep = defaultSleep, log = console, label = 'request', signal } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (signal?.aborted) throw signal.reason;
    try {
      return await attemptFn(attempt);
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw signal.reason;
      if (!isRetryableError(err) || attempt === attempts) break;
      const delay = retryDelayMs(attempt, { baseDelayMs, maxDelayMs, retryAfter: err.retryAfter });
      log.warn(`  ${label} failed (${err.message}) — retry ${attempt + 1}/${attempts} in ${Math.round(delay / 1000)}s`);
      await sleep(delay, signal);
    }
  }
  throw lastErr;
}

async function fetchOnce(url, { method = 'GET', headers = {}, body, timeoutMs = 120_000, fetchImpl = fetch, signal }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetchImpl(url, {
    method,
    headers: { 'User-Agent': USER_AGENT, ...headers },
    body,
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (!res.ok) {
    // Drain so the socket is released before a retry.
    await res.body?.cancel().catch(() => {});
    const err = new HttpError(`HTTP ${res.status} for ${url}`, { status: res.status, retryable: isRetryableStatus(res.status) });
    err.retryAfter = res.headers.get('retry-after');
    throw err;
  }
  return res;
}

/** Fetch with retries; resolves with an `ok` Response. */
export function fetchWithRetry(url, options = {}) {
  return withRetry(() => fetchOnce(url, options), { label: url, ...options });
}

/** Fetch + JSON parse, both retried (a maintenance HTML page is transient). */
export function fetchJson(url, options = {}) {
  return withRetry(async () => {
    const res = await fetchOnce(url, { ...options, headers: { Accept: 'application/json', ...options.headers } });
    const raw = await res.text();
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error(`invalid JSON from ${url} (${raw.length} bytes)`);
    }
  }, { label: url, ...options });
}

/** Fetch the whole body as text, retried as a whole (a body cut mid-stream is transient). */
export function fetchText(url, options = {}) {
  return withRetry(async () => {
    const res = await fetchOnce(url, options);
    return res.text();
  }, { label: url, ...options });
}

/**
 * Fetch the whole body as bytes (binary files: text decoding would corrupt
 * them), retried as a whole. `maxBytes` bounds memory against a runaway body.
 * @returns {Promise<Buffer>}
 */
export function fetchBuffer(url, options = {}) {
  const { maxBytes = 64 * 1024 * 1024 } = options;
  return withRetry(async () => {
    const res = await fetchOnce(url, options);
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new HttpError(`${declared} bytes from ${url}, above the ${maxBytes}-byte limit`, { status: res.status, retryable: false });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new HttpError(`${buf.length} bytes from ${url}, above the ${maxBytes}-byte limit`, { status: res.status, retryable: false });
    return buf;
  }, { label: url, ...options });
}

/** Stream a download to `dest`, retried as a whole; a partial file is removed. */
export function downloadToFile(url, dest, options = {}) {
  return withRetry(async () => {
    const res = await fetchOnce(url, options);
    try {
      await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
    } catch (err) {
      await unlink(dest).catch(() => {});
      throw err;
    }
  }, { label: url, ...options });
}
