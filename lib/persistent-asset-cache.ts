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

/**
 * The reviewed-audio caller owns integrity and decoded-duration validation.
 * This path never writes unvalidated encoded responses to Cache Storage and
 * never uses the legacy URL-only partition. No automatic network retry.
 */
export async function fetchValidatedReviewedAsset<T>(
  url: string,
  key: string,
  bypassCache: boolean,
  validate: (response: Response) => Promise<T>,
  invalidCache: () => void,
  canPersist: () => boolean,
): Promise<T> {
  let cache: Cache | null = null;
  let request: Request | null = null;
  let cached: Response | undefined;
  if (canUsePersistentCache()) {
    try {
      cache = await window.caches.open(CACHE_NAME);
      request = cacheRequest(key);
      if (!bypassCache) cached = await cache.match(request);
    } catch {
      // Cache access is best-effort; network integrity validation is mandatory.
    }
  }
  const checkReceipt = (response: Response) => {
    // Whole, exact, non-redirected asset; never persist partial or opaque data.
    if (!response.ok || response.status !== 200 || response.redirected || response.url !== url) {
      if (response.body) void response.body.cancel().catch(() => undefined);
      throw new Error("Reviewed audio response is invalid.");
    }
  };
  if (cached) {
    try {
      checkReceipt(cached);
      return await validate(cached);
    } catch (error) {
      // The next explicitly initiated preparation bypasses a bad hit even if
      // eviction itself fails. No in-attempt re-fetch or repeated decode.
      invalidCache();
      if (cache && request) {
        try { await cache.delete(request); } catch { /* bypass remains armed */ }
      }
      throw error;
    }
  }
  const response = await fetch(url, {
    method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
  });
  checkReceipt(response);
  // Retain one encoded response stream for persistence, not a second full
  // ArrayBuffer. The validator digests and decodes the original body once.
  let retained: Response | null = null;
  if (cache && request) {
    try { retained = response.clone(); } catch { /* still validate */ }
  }
  let result: T;
  try {
    result = await validate(response);
  } catch (error) {
    if (retained?.body) void retained.body.cancel().catch(() => undefined);
    throw error;
  }
  if (retained && cache && request && canPersist()) {
    try { await cache.put(request, retained); }
    catch { if (retained.body) void retained.body.cancel().catch(() => undefined); }
  } else if (retained?.body) {
    void retained.body.cancel().catch(() => undefined);
  }
  return result;
}
