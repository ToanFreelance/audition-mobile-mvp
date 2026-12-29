import { fetchPublishedAnimationPayload } from "./published-animation-transport";
import { persistentRuntimeAssetCacheName } from "../../lib/persistent-asset-cache";

// REVIEWED mounted frozen release only. The general cache and legacy
// presentation paths are not changed. One actual optional native lookup and
// one actual optional write, with slots released on settlement, not timeout.
const LOOKUP_MS = 750;
const CACHE_BODY_MS = 1500;
const MAX_BODY = 32 * 1024 * 1024;
const MAX_WRITE = 16 * 1024 * 1024;
let pendingLookup = 0;
let pendingWrite = 0;
let pendingCacheBody = 0;
export type PinnedReleaseTiming = (phase: string, outcome: string, elapsed: number, bytes?:number) => void;
function trace(t: PinnedReleaseTiming | undefined, phase: string, outcome: string, from: number, bytes?:number) {
  try { t?.(phase, outcome, Math.max(0, Math.round(performance.now()-from)),bytes); } catch {}
}
type Storage = { cache: Cache; request: Request; cached: Response | undefined };
async function lookup(key: string, bypass: boolean, signal: AbortSignal, timing?: PinnedReleaseTiming): Promise<Storage | null> {
  const started = performance.now();
  if (typeof window === "undefined" || !("caches" in window) || pendingLookup || pendingCacheBody || signal.aborted) {
    trace(timing,"cache-lookup","skipped",started);
    return null;
  }
  pendingLookup++;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  let onAbort: (()=>void)|undefined;
  const work = (async()=>{
    const cache=await window.caches.open(persistentRuntimeAssetCacheName);
    const request=new Request(new URL("/__audition_runtime_asset_cache__/"+encodeURIComponent(key),window.location.origin),{method:"GET"});
    const cached=bypass ? undefined : await cache.match(request);
    if(expired || signal.aborted){if(cached?.body)try{await cached.body.cancel();}catch{}return null;}
    if(cached)pendingCacheBody++;
    return {cache,request,cached};
  })().catch(()=>null).finally(()=>{pendingLookup--;});
  try{
    const value=await Promise.race([work,new Promise<null>(resolve=>{
      onAbort=()=>{expired=true;resolve(null);};
      timer=setTimeout(onAbort,LOOKUP_MS);
      signal.addEventListener("abort",onAbort,{once:true});
    })]);
    trace(timing,"cache-lookup",expired?"timeout":!value?"unavailable":value.cached?"hit":bypass?"bypass":"miss",started);
    return value;
  }finally{if(timer!==undefined)clearTimeout(timer);if(onAbort)signal.removeEventListener("abort",onAbort);}
}
async function readBytes(response: Response, signal: AbortSignal, cached: boolean): Promise<Uint8Array<ArrayBuffer>> {
  if(!response.body){if(cached)pendingCacheBody--;throw Error("Pinned release body missing.");}
  let reader:ReadableStreamDefaultReader<Uint8Array>;
  try{reader=response.body.getReader();}catch(error){if(cached)pendingCacheBody--;throw error;}
  const chunks:Uint8Array[]=[];
  let settled:Promise<void>|null=null;
  const cancel=()=>{if(!settled)settled=reader.cancel().catch(()=>undefined);return settled;};
  let total=0, readExpired=false;
  let aborted: (()=>void)|undefined;
  let bodyTimer:ReturnType<typeof setTimeout>|undefined;
  const cancellation=new Promise<never>((_,reject)=>{
    aborted=()=>{readExpired=true;void cancel();reject(Error("Pinned release read aborted."));};
    signal.addEventListener("abort",aborted,{once:true});
    if(cached)bodyTimer=setTimeout(aborted,CACHE_BODY_MS);
    if(signal.aborted)aborted();
  });
  // Each read is raced against the same abort; no new native fetch is issued.
  try {
    while(true){
      const {done,value}=await Promise.race([reader.read(),cancellation]);
      if(readExpired||signal.aborted)throw Error("Pinned release read aborted.");
      if(done)break;
      if(!value)continue;
      total+=value.byteLength;
      if(total>MAX_BODY){void cancel();throw Error("Pinned release exceeds byte limit.");}
      chunks.push(value);
    }
    const bytes=new Uint8Array(total);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return bytes;
  } finally {
    if(bodyTimer!==undefined)clearTimeout(bodyTimer);
    if(aborted)signal.removeEventListener("abort",aborted);
    try{reader.releaseLock();}catch{}
    if(cached){if(settled)void (settled as Promise<void>).finally(()=>{pendingCacheBody--;});else pendingCacheBody--;}
  }
}
function discardCachedBody(response: Response) {
  // Keep the native cache-body slot until cancellation really settles.
  if (response.body) void response.body.cancel().catch(()=>undefined).finally(()=>{pendingCacheBody--;});
  else pendingCacheBody--;
}
export type PinnedReleasePayload = { json: unknown; persistValidated: () => void };
/**
 * Existing retry/HTTP/deadline policy remains the sole transport authority.
 * Body and JSON parsing remain sequential for A2. No speculative body flight.
 * Cache writes occur only when caller has verified exact frozen published identity.
 */
export async function fetchPinnedPublishedJson(url:string,key:string,forceRefresh:boolean,timeoutMs:number,timing?:PinnedReleaseTiming):Promise<PinnedReleasePayload>{
  let store:Storage|null=null,cacheHit=false;
  return fetchPublishedAnimationPayload(
    async(signal,attempt)=>{
      store=await lookup(key,forceRefresh||attempt>0,signal,timing);
      if(signal.aborted){
        if(store?.cached)discardCachedBody(store.cached);
        throw Error("Pinned release fetch aborted.");
      }
      // Optional CacheStorage can contain stale HTTP errors. Only a
      // genuine network response may establish permanent absence.
      if(store?.cached && !store.cached.ok){
        discardCachedBody(store.cached);
        store={...store,cached:undefined};
        trace(timing,"cache-status","discarded",performance.now());
      }
      cacheHit=Boolean(store?.cached);
      if(store?.cached)return store.cached;
      const start=performance.now();
      try{
        const response=await fetch(url,{method:"GET",cache:"no-store",headers:{Accept:"application/json"},signal});
        trace(timing,"network-headers","ok",start);
        return response;
      }catch(e){trace(timing,"network-headers","error",start);throw e;}
    },
    "frozen published release",timeoutMs,
    async(response,signal)=>{
      const readAt=performance.now();
      let bytes:Uint8Array<ArrayBuffer>;
      try{bytes=await readBytes(response,signal,cacheHit);trace(timing,"body-read","ok",readAt,bytes.byteLength);}
      catch(e){trace(timing,"body-read","error",readAt);throw e;}
      const parseAt=performance.now();
      let json:unknown;
      try{json=JSON.parse(new TextDecoder().decode(bytes));trace(timing,"json-parse","ok",parseAt);}
      catch(e){trace(timing,"json-parse","error",parseAt);throw e;}
      const ownedStore=store, eligible=!cacheHit && ownedStore && bytes.byteLength<=MAX_WRITE;
      let retained:Uint8Array<ArrayBuffer>|null=eligible?bytes:null;
      return {json,persistValidated(){
        if(!retained||!ownedStore||pendingWrite){retained=null;trace(timing,"cache-write","skipped",performance.now());return;}
        const validated=retained;retained=null;pendingWrite++;
        const writeAt=performance.now();
        // This cache is keyed by the existing versioned asset key; the
        // representation has no fabricated origin. The exact decoded
        // release/version/source identity was checked by the caller.
        void Promise.resolve().then(()=>ownedStore.cache.put(ownedStore.request,new Response(validated,{status:200,headers:{"Content-Type":"application/json"}})))
          .then(()=>trace(timing,"cache-write","ok",writeAt),()=>trace(timing,"cache-write","error",writeAt))
          .finally(()=>{pendingWrite--;});
      }};
    }
  );
}
