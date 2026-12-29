const CACHE_NAME = "audition-runtime-assets-v1";
const CACHE_PATH = "/__audition_runtime_asset_cache__/";

export type PersistentAssetFetchOptions = {
  cacheKey: string;
  forceRefresh?: boolean;
  request?: RequestInit;
};

function canUsePersistentCache() {
  return typeof window !== "undefined" && "caches" in window;
}

function cacheRequest(cacheKey: string) {
  const url = new URL(CACHE_PATH + encodeURIComponent(cacheKey), window.location.origin);
  return new Request(url.toString(), { method: "GET" });
}

/**
 * Fetches an immutable/versioned runtime asset once and persists the response in
 * Cache Storage. Cache failures are presentation-only: network loading remains
 * the fallback and gameplay timing is never derived from this layer.
 */
export async function fetchPersistentAsset(
  url: string,
  options: PersistentAssetFetchOptions,
): Promise<Response> {
  const requestInit: RequestInit = {
    ...options.request,
    method: options.request?.method ?? "GET",
  };

  if (!canUsePersistentCache() || requestInit.method !== "GET") {
    return fetch(url, requestInit);
  }

  let cache: Cache | null = null;
  let keyRequest: Request | null = null;
  try {
    cache = await window.caches.open(CACHE_NAME);
    keyRequest = cacheRequest(options.cacheKey);
    if (!options.forceRefresh) {
      const cached = await cache.match(keyRequest);
      if (cached) return cached.clone();
    }
  } catch (error) {
    console.warn("[asset-cache] persistent cache lookup unavailable", error);
  }

  const response = await fetch(url, {
    ...requestInit,
    cache: "no-store",
  });

  if (response.ok && cache && keyRequest) {
    try {
      await cache.put(keyRequest, response.clone());
    } catch (error) {
      console.warn("[asset-cache] unable to persist runtime asset", error);
    }
  }

  return response;
}

// The native CacheStorage write may not be abortable. Keep actual slots
// occupied until the underlying operation settles, not just the caller timeout.
const VISUAL_CACHE_LOOKUP_LIMIT_MS = 750;
const VISUAL_CACHE_WRITE_LIMIT = 2;
const VISUAL_CACHE_BYTE_LIMIT = 16 * 1024 * 1024;
let pendingVisualWrites = 0;
let pendingVisualWriteBytes = 0;

async function lookupVisualCache(key: string, forceRefresh: boolean, signal: AbortSignal) {
  if (!canUsePersistentCache() || signal.aborted) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish: (() => void) | undefined;
  try {
    return await Promise.race([
      (async () => {
        const cache = await window.caches.open(CACHE_NAME);
        const request = cacheRequest(key);
        const cached = forceRefresh ? undefined : await cache.match(request);
        return { cache, request, cached };
      })().catch(() => null),
      new Promise<null>(resolve => {
        finish = () => resolve(null);
        timer = setTimeout(finish, VISUAL_CACHE_LOOKUP_LIMIT_MS);
        signal.addEventListener("abort", finish, { once: true });
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (finish) signal.removeEventListener("abort", finish);
  }
}

async function readVisualCacheBody(response: Response, signal: AbortSignal): Promise<ArrayBuffer | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish: (() => void) | undefined;
  try {
    return await Promise.race([
      response.arrayBuffer().catch(() => null),
      new Promise<null>(resolve => {
        finish = () => resolve(null);
        timer = setTimeout(finish, 1_500);
        signal.addEventListener("abort", finish, { once: true });
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (finish) signal.removeEventListener("abort", finish);
  }
}

/** Visual byte loader only: validate the complete payload before persistence.
 * Renderer receives bytes immediately; best effort writes have a hard actual
 * concurrency and byte cap. Hung cache lookup falls back to the same origin. */
export async function fetchValidatedVisualAssetBytes(
  url: string, key: string, forceRefresh: boolean, signal: AbortSignal,
  validate: (data: ArrayBuffer) => boolean,
  onPersistence: (settled: Promise<void>) => void,
): Promise<ArrayBuffer> {
  const storage = await lookupVisualCache(key, forceRefresh, signal);
  if (signal.aborted) throw new Error("Visual asset request cancelled");
  if (storage?.cached) {
    const bytes = await readVisualCacheBody(storage.cached, signal);
    if (signal.aborted) throw new Error("Visual asset request cancelled");
    if (bytes && validate(bytes)) return bytes;
    // Unavailable or invalid cached content does not force a CDN retry.
    // Fetch the same primary source first, then validate complete bytes.
  }
  const response = await fetch(url, { method: "GET", cache: "no-store", signal });
  if (!response.ok) throw new Error("Visual asset HTTP " + response.status);
  const bytes = await response.arrayBuffer();
  if (signal.aborted || !validate(bytes)) throw new Error("Visual asset is invalid");
  // Do not retain a queue of full ArrayBuffers or enqueue unlimited writes.
  // At pressure, skip optional persistence; validated rendering still works.
  if (storage && pendingVisualWrites < VISUAL_CACHE_WRITE_LIMIT
    && pendingVisualWriteBytes + bytes.byteLength <= VISUAL_CACHE_BYTE_LIMIT) {
    pendingVisualWrites++;
    pendingVisualWriteBytes += bytes.byteLength;
    let reserved = true;
    const release = () => {
      if (!reserved) return;
      reserved = false;
      pendingVisualWrites--;
      pendingVisualWriteBytes -= bytes.byteLength;
    };
    try {
      const write = storage.cache.put(storage.request, new Response(bytes, {
        headers: { "Content-Type": response.headers.get("Content-Type") ?? "application/octet-stream" },
      })).catch(() => undefined).finally(release);
      onPersistence(write);
    } catch { release(); }
  }
  return bytes;
}

export const persistentRuntimeAssetCacheName = CACHE_NAME;

// Lightweight cache status check for the iPhone QA route. No personal profile
// or bearer tokens are ever written to Cache Storage.
export async function isPersistentAssetCached(cacheKey: string): Promise<boolean> {
  if (!canUsePersistentCache()) return false;
  try {
    const cache = await window.caches.open(CACHE_NAME);
    return Boolean(await cache.match(cacheRequest(cacheKey)));
  } catch { return false; }
}

/** Removes one immutable byte cache entry for isolated QA only. Never clears
 * audio cache, session cookies, account profiles or other users' cache. */
export async function removePersistentAssetCached(cacheKey: string): Promise<boolean> {
  if (!canUsePersistentCache()) return false;
  try {
    const cache = await window.caches.open(CACHE_NAME);
    return cache.delete(cacheRequest(cacheKey));
  } catch { return false; }
}

// Reviewed audio uses a separate optional cache budget. A timed-out native
// CacheStorage lookup or stalled write still occupies its actual slot until it
// settles. Neither optional persistence nor lookup can block decoded audio.
const REVIEWED_CACHE_LOOKUP_LIMIT_MS = 750;
const REVIEWED_CACHE_MAX_BYTES = 32 * 1024 * 1024;
let pendingReviewedLookups = 0;
let pendingReviewedWrites = 0;
export type ReviewedAssetPhase = "cache-lookup" | "network-headers" | "cache-validation" | "network-validation" | "cache-write" | "cache-eviction" | "cache-retention";
export type ReviewedAssetTiming = (phase: ReviewedAssetPhase, outcome: string, elapsedMs: number) => void;
function reviewedAssetTiming(trace: ReviewedAssetTiming | undefined, phase: ReviewedAssetPhase, outcome: string, started: number) {
  if (trace) try { trace(phase, outcome, Math.max(0, Math.min(600_000, Math.round(performance.now() - started)))); } catch {}
}
async function lookupReviewedCache(key: string, bypassCache: boolean, trace?: ReviewedAssetTiming) {
  const started = performance.now();
  if (!canUsePersistentCache() || pendingReviewedLookups >= 1) {
    reviewedAssetTiming(trace, "cache-lookup", "skipped", started);
    return null;
  }
  pendingReviewedLookups++;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const work = (async () => {
    const cache = await window.caches.open(CACHE_NAME);
    const request = cacheRequest(key);
    const cached = bypassCache ? undefined : await cache.match(request);
    if (expired) {
      if (cached?.body) try { await cached.body.cancel(); } catch {}
      return null;
    }
    return { cache, request, cached };
  })().catch(() => null).finally(() => { pendingReviewedLookups--; });
  try {
    const result = await Promise.race([work, new Promise<null>(resolve => {
      timer = setTimeout(() => { expired = true; resolve(null); }, REVIEWED_CACHE_LOOKUP_LIMIT_MS);
    })]);
    reviewedAssetTiming(trace, "cache-lookup", expired ? "timeout" : !result ? "unavailable"
      : result.cached ? "hit" : bypassCache ? "bypass" : "miss", started);
    return result;
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

/**
 * The reviewed-audio caller owns integrity and decoded-duration validation.
 * This path never writes unvalidated encoded responses to Cache Storage and
 * never uses the legacy URL-only partition. No automatic network retry.
 */
export async function fetchValidatedReviewedAsset<T>(
  url: string,
  key: string,
  bypassCache: boolean,
  validate: (readComplete: () => Promise<ArrayBuffer>) => Promise<T>,
  invalidCache: () => void,
  canPersist: () => boolean,
  encodedByteLength?: () => number | null,
  trace?: ReviewedAssetTiming,
): Promise<T> {
  const storage = await lookupReviewedCache(key, bypassCache, trace);
  const cache = storage?.cache ?? null;
  const request = storage?.request ?? null;
  const cached = storage?.cached;
  const checkReceipt = (response: Response) => {
    // Whole, exact, non-redirected asset; never persist partial or opaque data.
    if (!response.ok || response.status !== 200 || response.redirected || response.url !== url) {
      if (response.body) void response.body.cancel().catch(() => undefined);
      throw new Error("Reviewed audio response is invalid.");
    }
  };
  if (cached) {
    const started = performance.now();
    try {
      checkReceipt(cached);
      const result = await validate(() => cached.arrayBuffer());
      reviewedAssetTiming(trace, "cache-validation", "ok", started);
      return result;
    } catch (error) {
      reviewedAssetTiming(trace, "cache-validation", "invalid", started);
      // The next explicitly initiated preparation bypasses a bad hit even if
      // eviction itself fails. No in-attempt re-fetch or repeated decode.
      invalidCache();
      // Do not start a possibly hung deletion that could race a later valid
      // same-key put. The explicit next prepare bypasses this bad hit; a
      // successful validated put may replace it. If put is skipped, future
      // hits remain fail-closed and never become authority.
      reviewedAssetTiming(trace, "cache-eviction", "skipped-bypass", performance.now());
      throw error;
    }
  }
  const networkStarted = performance.now();
  let response: Response;
  try {
    response = await fetch(url, { method: "GET", credentials: "omit", redirect: "error", cache: "no-store" });
    checkReceipt(response);
    reviewedAssetTiming(trace, "network-headers", "ok", networkStarted);
  } catch (error) {
    reviewedAssetTiming(trace, "network-headers", "failed", networkStarted);
    throw error;
  }
  // Reserve the single actual persistence slot before cloning. A declared
  // bounded body is required; the validator's measured complete byte length
  // must agree before the retained native response can be persisted.
  const declared = Number(response.headers.get("Content-Length") ?? "");
  let retained: Response | null = null;
  let reserved = false;
  const release = () => {
    if (reserved) { reserved = false; pendingReviewedWrites--; }
  };
  let retainedCancellation: Promise<void> | null = null;
  const cancelRetained = () => {
    if (retainedCancellation) return retainedCancellation;
    const clone = retained;
    retained = null;
    retainedCancellation = (async () => {
      if (clone?.body) try { await clone.body.cancel(); } catch {}
    })();
    return retainedCancellation;
  };
  const cancelAndRelease = () => { void cancelRetained().finally(release); };
  const encoding = response.headers.get("Content-Encoding");
  if (cache && request && response.body && pendingReviewedWrites < 1 && Number.isSafeInteger(declared)
    && declared > 0 && declared <= REVIEWED_CACHE_MAX_BYTES && encodedByteLength
    && (encoding === null || encoding.toLowerCase() === "identity")) {
    pendingReviewedWrites++;
    reserved = true;
    try { retained = response.clone(); } catch { release(); /* still validate */ }
  }
  // Only clone for an eligible optional write. Read that original stream
  // incrementally; on the first actual length overflow, cancel the native tee
  // branch immediately without awaiting cancellation or retrying network.
  // Continue the original complete read for mandatory digest/decode. A native
  // browser can buffer a chunk internally, so this is not a JS-heap hard cap.
  const readComplete = async (): Promise<ArrayBuffer> => {
    if (!retained || !response.body) return response.arrayBuffer();
    let bounded: Uint8Array<ArrayBuffer>;
    try { bounded = new Uint8Array(declared); }
    catch {
      cancelAndRelease();
      return response.arrayBuffer();
    }
    let total = 0;
    let overflow: Uint8Array<ArrayBufferLike>[] | null = null;
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (!overflow && total + value.byteLength <= declared) {
          bounded.set(value, total);
        } else {
          if (!overflow) {
            // Keep the mandatory original prefix; drop only the optional tee.
            overflow = [bounded.subarray(0, total)];
            reviewedAssetTiming(trace, "cache-retention", "overflow-cancelled", performance.now());
            cancelAndRelease();
          }
          overflow.push(value);
        }
        total += value.byteLength;
      }
    } finally { reader.releaseLock(); }
    if (!overflow) {
      if (total !== declared) cancelAndRelease();
      return total === declared ? bounded.buffer : bounded.slice(0, total).buffer;
    }
    const complete = new Uint8Array(total);
    let offset = 0;
    for (const chunk of overflow) { complete.set(chunk, offset); offset += chunk.byteLength; }
    return complete.buffer;
  };
  let result: T;
  const validationStarted = performance.now();
  try {
    result = await validate(readComplete);
    reviewedAssetTiming(trace, "network-validation", "ok", validationStarted);
  } catch (error) {
    reviewedAssetTiming(trace, "network-validation", "invalid", validationStarted);
    cancelAndRelease();
    throw error;
  }
  let eligible = false;
  try { eligible = Boolean(retained && cache && request && canPersist() && encodedByteLength?.() === declared); } catch { /* persistence optional */ }
  if (retained && cache && request && eligible) {
    const writeStarted = performance.now();
    try {
      // Call once, but do not await optional storage. Keep the reservation
      // until the real write settles; no retry, no accumulating write queue.
      void cache.put(request, retained).then(() => { reviewedAssetTiming(trace, "cache-write", "ok", writeStarted); },
        async () => { reviewedAssetTiming(trace, "cache-write", "failed", writeStarted); await cancelRetained(); })
        .finally(release);
    } catch {
      reviewedAssetTiming(trace, "cache-write", "failed", writeStarted);
      cancelAndRelease();
    }
  } else {
    cancelAndRelease();
    reviewedAssetTiming(trace, "cache-write", "skipped", performance.now());
  }
  return result;
}
