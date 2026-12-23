import {
  P37_DANCE_POOL_ID, P37_DANCE_POOL_SOURCE_VERSION, P37_DANCE_POOL_VERSION,
} from "../../../../components/character/animation-pool";
import { validateRuntimeAnimationBundle } from "../../../../components/character/runtime-animation-bundle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PATH = "/api/qa/published-animation";
const UPSTREAM = "https://uaosdkrfxidiwqljmelg.supabase.co/functions/v1/p37-animation-publish";
const QA_REF = "pc1-preview/dm37-qa-b920bc8";
const QA_BRANCH_HOST = "audition-mobile-mvp-git-pc1-pre-daf2fc-toan-freelances-projects.vercel.app";
const REPO_ID = "1346275720";
const META_MAX = 128 * 1024;
const BUNDLE_MAX = 24 * 1024 * 1024;
const MAX_IDS = 512;
const RESPONSE = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" };

function reject(status: number) {
  return new Response('{"error":"Animation projection unavailable"}', { status, headers: RESPONSE });
}

function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
function ids(x: unknown): x is string[] {
  return Array.isArray(x) && x.length <= MAX_IDS
    && x.every(x => typeof x === "string" && x.length > 0 && x.length <= 160)
    && new Set(x).size === x.length;
}
function version(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x > 0 && x <= 9_999_999_999;
}

function projectManifest(input: unknown) {
  if (!record(input) || input.schemaVersion !== 1 || input.poolId !== P37_DANCE_POOL_ID
    || input.poolVersion !== P37_DANCE_POOL_VERSION || input.sourceVersion !== P37_DANCE_POOL_SOURCE_VERSION
    || !version(input.releaseVersion)) throw Error();
  const { normalIds, finalIds, idleIds, approvedIds, clipCount, releaseVersion } = input;
  if (!ids(normalIds) || !normalIds.length || !ids(finalIds) || !ids(idleIds) || !ids(approvedIds)) throw Error();
  const source = [...new Set([...normalIds, ...finalIds, ...idleIds])];
  const approved = new Set(approvedIds);
  if (clipCount !== source.length || source.some(id => !approved.has(id))) throw Error();
  return {
    schemaVersion: 1, poolId: P37_DANCE_POOL_ID, poolVersion: P37_DANCE_POOL_VERSION,
    sourceVersion: P37_DANCE_POOL_SOURCE_VERSION, releaseVersion,
    normalIds, finalIds, idleIds, approvedIds, clipCount,
  };
}

function projectBundle(input: unknown, release: number) {
  if (!record(input) || input.releaseVersion !== release || input.status !== "published"
    || !ids(input.processingIds) || !Array.isArray(input.clips) || input.clips.length > MAX_IDS
    || !ids(input.normalIds) || !input.normalIds.length || !ids(input.finalIds) || !ids(input.idleIds)) throw Error();
  const out = validateRuntimeAnimationBundle(input);
  const inventory = new Set(out.processingIds);
  if (out.clips.length !== inventory.size) throw Error();
  const clipIds = new Set<string>();
  const names = new Set<string>();
  for (const clip of out.clips) {
    const key = clip.runtimeClipName.toLowerCase();
    if (!inventory.has(clip.assetId) || clipIds.has(clip.assetId) || names.has(key)
      || !Array.isArray(clip.clip.tracks) || clip.clip.tracks.length !== clip.trackCount) throw Error();
    clipIds.add(clip.assetId);
    names.add(key);
  }
  return out;
}

async function readJson(response: Response, max: number) {
  const declared = response.headers.get("content-length");
  if ((declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max))
    || !response.body) throw Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) throw Error();
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join("")) as unknown;
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  }
}

export function HEAD() { return reject(405); }

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (process.env.VERCEL_ENV !== "preview" || process.env.VERCEL_GIT_COMMIT_REF !== QA_REF
    || process.env.VERCEL_GIT_REPO_ID !== REPO_ID || !process.env.VERCEL_URL
    || (url.origin !== "https://" + process.env.VERCEL_URL
      && !(process.env.VERCEL_BRANCH_URL === QA_BRANCH_HOST && url.origin === "https://" + QA_BRANCH_HOST))
    || url.pathname !== PATH) return reject(403);
  if (request.method !== "GET") return reject(405);
  const isManifest = url.search === "?manifest=1";
  const release = /^\?release=([1-9]\d{0,9})$/.exec(url.search);
  if (!isManifest && !release) return reject(400);
  const expected = UPSTREAM + url.search;
  const max = isManifest ? META_MAX : BUNDLE_MAX;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(isManifest ? 8_000 : 16_000)]);
  try {
    // This is a public server-to-server read. Do not reuse request headers, tokens or cookies.
    const upstream = await fetch(expected, {
      method: "GET", headers: { Accept: "application/json" }, credentials: "omit",
      cache: "no-store", redirect: "manual", signal,
    });
    if (upstream.status !== 200 || upstream.redirected || upstream.url !== expected
      || !/^application\/json(?:\s*;|$)/i.test(upstream.headers.get("content-type") ?? "")) {
      void upstream.body?.cancel().catch(() => {});
      return reject(502);
    }
    const body = await readJson(upstream, max);
    const projection = isManifest ? projectManifest(body) : projectBundle(body, Number(release![1]));
    const bytes = new TextEncoder().encode(JSON.stringify(projection));
    if (bytes.byteLength > max || signal.aborted) return reject(502);
    let offset = 0;
    // Stream the validated projection; no upstream response header (including Set-Cookie)
    // is copied. The Fetch client has no cookie jar.
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset === bytes.byteLength) { controller.close(); return; }
        const end = Math.min(offset + 64 * 1024, bytes.byteLength);
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
      },
    });
    return new Response(stream, { status: 200, headers: RESPONSE });
  } catch {
    return reject(502);
  }
}
