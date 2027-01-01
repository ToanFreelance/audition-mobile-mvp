"use client";

import { DEFAULT_SOLO_SETTINGS, GOLDEN_V15_CONFIG_VERSION, GOLDEN_FIXED_TURN_CONFIG_VERSION, GOLDEN_FINISH_PENALTY_CONFIG_VERSION, GOLDEN_V15_SEQUENCE_COUNTS, goldenCadenceVersion } from "../../game/solo-easy";
import {
  isPlayableMusicConfig,
  type MusicConfig,
} from "../../game/music-config";
import {
  HUMAN_ANIMATION_LIBRARY_URL,
  HUMAN_FINISH_MOCAP_URL,
  HUMAN_DANCE_MOCAP_URL,
} from "../character/human-animation-library";
import {
  CHARACTER_CATALOG_VERSION,
  resolveCharacterAssetUrl,
} from "../character/character-catalog";
import { loadPublishedDanceRelease, loadPublishedDanceReleaseIdentity, PUBLISHED_DANCE_BUNDLE_URL, publishedDanceReleaseCacheKey } from "../character/published-animation-library";
import { avatarCharacterAssetId } from "../../multiplayer/avatar-character";
import { m3SelectedAssetFiles, loadM3AssetBytes, m3CacheKey } from "../character/m3-asset-cache";
import { fetchPersistentAsset, isPersistentAssetCached } from "../../lib/persistent-asset-cache";
import { resolveRuntimeStageCatalogEntry } from "../stage/stage-catalog";
import { runLobbyWarmupTasks, type LobbyWarmupTask, type LobbyWarmupProgress, type LobbyAssetWarmupMode } from "../../multiplayer/lobby-asset-warmup";
import { isM3CatalogAvatar, resolveM3Stage3dAvatar, M3_STAGE3D_RUNTIME_VERSION, M3_STAGE3D_QA_RUNTIME_VERSION, isM3Stage3dRuntimeVersion } from "../character/m3-stage3d-qa-gate";
import { HUMAN_CHARACTER_ASSET_URL } from "../character/human-animation-library";
import { generateLobbyMatchSeed, type LobbyMatchFreezeInput } from "../../multiplayer/lobby-match-freeze";
import type { MatchManifest, RoomState } from "../../multiplayer/types";
import type { PresentationResourceReadiness } from "../../multiplayer/match-start-protocol";
import { selectLobbyMusicConfig } from "../../multiplayer/lobby-song-config";
import { WAITING_REVIEWED_AUDIO_CLIENT_ENABLED } from "../../multiplayer/waiting-reviewed-audio-contract";

const LEGACY_GAMEPLAY_CONFIG_VERSION = "solo-easy-locked-v1";
const GAMEPLAY_CONFIG_VERSION = GOLDEN_FINISH_PENALTY_CONFIG_VERSION;
const QA_PINNED_RELEASE_WARMUP = process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID === "1346275720";

type FrozenQaPhase = "music" | "published-release" | "identity" | "audio" | "legacy-characters"
  | "m3-wardrobe" | "m3-retarget" | "base-animations" | "dance-fallback" | "finish-fallback";
function qaAssetErrorKind(error: unknown): string {
  if (error instanceof SyntaxError) return "json-syntax";
  if (error instanceof TypeError) return "type-error";
  if (!(error instanceof Error)) return "unknown";
  if (error.name === "AbortError" || error.name === "TimeoutError") return error.name;
  if (error.name === "PublishedAnimationTransportError") return "published-transport";
  return "error";
}
function qaAssetNote(label: string, row: object): void {
  try { console.info(label + " " + JSON.stringify(row)); }
  catch { /* QA diagnostics do not affect asset readiness. */ }
}
function traceFrozenQa<T>(phase: FrozenQaPhase, work: () => Promise<T>): Promise<T> {
  if (!QA_PINNED_RELEASE_WARMUP) return work();
  const started = performance.now();
  const finish = (outcome: string) => qaAssetNote("[qa-frozen-assets]", { phase, outcome,
    elapsedMs: Math.min(600_000, Math.round(performance.now() - started)) });
  return work().then(result => { finish("ok"); return result; }, error => {
    finish(qaAssetErrorKind(error));
    throw error;
  });
}

type MusicConfigResponse = {
  config?: MusicConfig | null;
  configs?: MusicConfig[];
  error?: string;
};

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, stableValue(nested)]),
  );
}

async function sha256(value: unknown) {
  const encoded = new TextEncoder().encode(JSON.stringify(stableValue(value)));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const hex = [...new Uint8Array(digest)]
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
  return `sha256:${hex}`;
}

const frozenUniqueLobbyMusic = new WeakMap<MusicConfig,string>();
export function isUniqueFreshFrozenLobbyMusic(music:MusicConfig,songId:string):boolean {
  return frozenUniqueLobbyMusic.get(music)===songId;
}
export async function fetchPlayableMusicConfig(songId: string, signal?: AbortSignal, observeUnique?: (unique:boolean)=>void) {
  // Lobby song IDs are product-facing stable slugs. music_charts rows currently
  // use generated UUID primary keys, so resolve against both id and authored title.
  const response = await fetch("/api/music-config", { cache: "no-store", signal });
  const data = await response.json() as MusicConfigResponse;
  if (!response.ok || !data.configs) {
    throw new Error(data.error ?? "Music config library is unavailable.");
  }

  const config = selectLobbyMusicConfig(data.configs, songId);
  if (!config) throw new Error(`Music config ${songId} is unavailable.`);
  if (!isPlayableMusicConfig(config)) {
    throw new Error(`Music config ${songId} has no playable authored timing.`);
  }
  if (observeUnique) {
    // Same existing normalizer and approved aliases; count all matches in
    // the already fetched list, never launch another metadata request.
    observeUnique(data.configs.filter(candidate=>selectLobbyMusicConfig([candidate],songId)===candidate).length===1);
  }
  return config;
}

/**
 * P5 lobby freeze adapter.
 *
 * The current music table does not yet persist binary audio checksums. Until
 * Phase 11 content versioning, audioHash is a deterministic identity fingerprint
 * over the authored audio reference/version metadata. Chart/gameplay hashes are
 * canonical metadata fingerprints. They are sufficient to freeze one MVP match
 * consistently, but are intentionally not presented as byte-level asset hashes.
 */
export async function prepareLobbyMatchFreezeInput(input: {
  roomId: string;
  roomRevision: number;
  songId: string;
  containsM3?: boolean;
  serverOwnsSeed?: boolean;
  signal?: AbortSignal;
}): Promise<LobbyMatchFreezeInput> {
  // Independent lightweight authoritative metadata reads; neither waits
  // for the other's network round trip. No use of speculative metadata.
  const [music, publishedIdentity] = await Promise.all([
    fetchPlayableMusicConfig(input.songId, input.signal),
    loadPublishedDanceReleaseIdentity(),
  ]);

  const audioIdentity = {
    songId: music.id,
    audioUrl: music.audioUrl,
    durationMs: music.durationMs,
    updatedAt: music.updatedAt || "unversioned",
  };
  const chartIdentity = {
    songId: music.id,
    bpmExact: music.BPM_exact,
    spaceStartMs: music.spaceStartMs,
    gameplay: music.gameplay,
    updatedAt: music.updatedAt || "unversioned",
  };
  const animationIdentity = publishedIdentity
    ? {
        releaseVersion: publishedIdentity.releaseVersion,
        sourceAssetIds: publishedIdentity.sourceAssetIds,
      }
    : {
        releaseVersion: 0,
        fallback: "built-in-human-animation-library",
      };
  const gameplayIdentity = {
    version: GAMEPLAY_CONFIG_VERSION,
    sequenceCounts: GOLDEN_V15_SEQUENCE_COUNTS,
    commandLengths: DEFAULT_SOLO_SETTINGS.commandLengths,
    finishRestTurns: DEFAULT_SOLO_SETTINGS.finishRestTurns,
  };

  const matchNonce = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

  return {
    matchId: `${input.roomId}-r${input.roomRevision}-${matchNonce}`,
    audioVersion: `music:${music.id}:${music.updatedAt || "unversioned"}`,
    audioHash: await sha256(audioIdentity),
    chartVersion: `chart:${music.id}:${music.updatedAt || "unversioned"}`,
    chartHash: await sha256(chartIdentity),
    characterRuntimeVersion: input.containsM3
      ? M3_STAGE3D_RUNTIME_VERSION : `character-catalog:v${CHARACTER_CATALOG_VERSION}`,
    animationReleaseVersion: publishedIdentity?.releaseVersion ?? 0,
    animationReleaseHash: await sha256(animationIdentity),
    gameplayConfigVersion: GAMEPLAY_CONFIG_VERSION,
    gameplayConfigHash: await sha256(gameplayIdentity),
    // Synced START sends a draft; the committed server manifest replaces this value.
    seed: input.serverOwnsSeed ? 0 : generateLobbyMatchSeed(),
    bpmExact: music.BPM_exact as number,
    spaceStartMs: music.spaceStartMs,
    sequenceCounts: GOLDEN_V15_SEQUENCE_COUNTS,
    commandLengths: DEFAULT_SOLO_SETTINGS.commandLengths,
    finishRestTurns: DEFAULT_SOLO_SETTINGS.finishRestTurns,
  };
}


/**
 * Consume the *entire* asset to preserve the canonical LOADED gate, but do
 * not retain another full-sized ArrayBuffer just for warmup. A 3–5 MB GLB or
 * audio file can otherwise overlap WebAudio decoding and Three.js allocations
 * on memory-limited iOS Safari.
 */
export async function preloadAssetBytes(url: string, label: string, signal?: AbortSignal) {
  const response = await fetch(url, { cache: "force-cache", signal });
  await consumeAssetResponse(response, label);
}

/** Match the existing WebAudioTransport cache key. Even on a cache hit,
 * consume the entire response before the official LOADED acknowledgement. */
export async function preloadLobbyAudioBytes(url: string, signal?: AbortSignal) {
  const response = await fetchPersistentAsset(url, {
    cacheKey: "audio:" + url,
    request: { cache: "force-cache", signal },
  });
  await consumeAssetResponse(response, "Match audio");
}

async function consumeAssetResponse(response: Response, label: string) {
  if (!response.ok) throw new Error(`${label} preload failed (${response.status}).`);
  if (!response.body) {
    // Compatibility with older/partial fetch implementations.
    await response.arrayBuffer();
    return;
  }
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done } = await reader.read();
      if (done) break;
      // Every byte is consumed, but no chunks are accumulated in JS heap.
    }
  } finally {
    reader.releaseLock();
  }
}

async function frozenContentIdentity(
  music: MusicConfig,
  published: Awaited<ReturnType<typeof loadPublishedDanceRelease>>,
  characterRuntimeVersion: string,
  gameplay: MatchManifest["gameplay"],
) {
  const audioIdentity = {
    songId: music.id,
    audioUrl: music.audioUrl,
    durationMs: music.durationMs,
    updatedAt: music.updatedAt || "unversioned",
  };
  const chartIdentity = {
    songId: music.id,
    bpmExact: music.BPM_exact,
    spaceStartMs: music.spaceStartMs,
    gameplay: music.gameplay,
    updatedAt: music.updatedAt || "unversioned",
  };
  const animationIdentity = published
    ? {
        releaseVersion: published.info.releaseVersion,
        sourceAssetIds: published.info.sourceAssetIds,
      }
    : {
        releaseVersion: 0,
        fallback: "built-in-human-animation-library",
      };
  // Verify the frozen identity, not the current START default. Existing
  // legacy matches retain their original config; v2/v3/v4 differ even though
  // their sequence counts match.
  const cadence = goldenCadenceVersion(gameplay);
  const golden = cadence>=2;
  const version = cadence===4 ? GAMEPLAY_CONFIG_VERSION : cadence===3 ? GOLDEN_FIXED_TURN_CONFIG_VERSION : cadence===2 ? GOLDEN_V15_CONFIG_VERSION : LEGACY_GAMEPLAY_CONFIG_VERSION;
  const gameplayIdentity = {
    version,
    sequenceCounts: golden ? GOLDEN_V15_SEQUENCE_COUNTS : DEFAULT_SOLO_SETTINGS.sequenceCounts,
    commandLengths: DEFAULT_SOLO_SETTINGS.commandLengths,
    finishRestTurns: DEFAULT_SOLO_SETTINGS.finishRestTurns,
  };

  return {
    audioVersion: `music:${music.id}:${music.updatedAt || "unversioned"}`,
    audioHash: await sha256(audioIdentity),
    chartVersion: `chart:${music.id}:${music.updatedAt || "unversioned"}`,
    chartHash: await sha256(chartIdentity),
    characterRuntimeVersion,
    animationReleaseVersion: published?.info.releaseVersion ?? 0,
    animationReleaseHash: await sha256(animationIdentity),
    gameplayConfigVersion: version,
    gameplayConfigHash: await sha256(gameplayIdentity),
  };
}

function assertFrozenContent(
  manifest: MatchManifest,
  identity: Awaited<ReturnType<typeof frozenContentIdentity>>,
) {
  const expected = manifest.content;
  const gameplay = manifest.gameplay;
  if (identity.audioVersion !== expected.audioVersion || identity.audioHash !== expected.audioHash) {
    throw new Error("Frozen audio identity no longer matches the MatchManifest.");
  }
  if (identity.chartVersion !== expected.chartVersion || identity.chartHash !== expected.chartHash) {
    throw new Error("Frozen chart identity no longer matches the MatchManifest.");
  }
  if (identity.characterRuntimeVersion !== expected.characterRuntimeVersion) {
    throw new Error("Frozen character runtime no longer matches the MatchManifest.");
  }
  if (identity.animationReleaseVersion !== expected.animationReleaseVersion
    || identity.animationReleaseHash !== expected.animationReleaseHash) {
    throw new Error("Frozen animation release no longer matches the MatchManifest.");
  }
  if (identity.gameplayConfigVersion !== gameplay.configVersion
    || identity.gameplayConfigHash !== gameplay.configHash) {
    throw new Error("Frozen gameplay config no longer matches the MatchManifest.");
  }
}

// PRELOADING and audio preparation often begin in the same React commit.
 // Share only concurrent, identical frozen metadata reads, never stale
 // metadata from WAITING or a completed request across matches.
const frozenMusicInFlight = new Map<string, Promise<MusicConfig>>();
export function resolveFrozenLobbyMusic(manifest: MatchManifest): Promise<MusicConfig> {
  const content = manifest.content;
  const key = JSON.stringify([manifest.matchId, content.songId, content.audioVersion,
    content.audioHash, content.chartVersion, content.chartHash,
    manifest.gameplay.bpmExact, manifest.gameplay.spaceStartMs]);
  const pending = frozenMusicInFlight.get(key);
  if (pending) return pending;
  const task = verifyFrozenLobbyMusic(manifest).finally(() => {
    if (frozenMusicInFlight.get(key) === task) frozenMusicInFlight.delete(key);
  });
  frozenMusicInFlight.set(key, task);
  return task;
}

async function verifyFrozenLobbyMusic(manifest: MatchManifest, signal?: AbortSignal) {
  let unique=false;
  const music = await fetchPlayableMusicConfig(manifest.content.songId,signal,
    WAITING_REVIEWED_AUDIO_CLIENT_ENABLED?(value=>{unique=value;}):undefined);
  const audioIdentity = {
    songId: music.id,
    audioUrl: music.audioUrl,
    durationMs: music.durationMs,
    updatedAt: music.updatedAt || "unversioned",
  };
  const chartIdentity = {
    songId: music.id,
    bpmExact: music.BPM_exact,
    spaceStartMs: music.spaceStartMs,
    gameplay: music.gameplay,
    updatedAt: music.updatedAt || "unversioned",
  };
  const [audioHash, chartHash] = await Promise.all([
    sha256(audioIdentity),
    sha256(chartIdentity),
  ]);
  const audioVersion = `music:${music.id}:${music.updatedAt || "unversioned"}`;
  const chartVersion = `chart:${music.id}:${music.updatedAt || "unversioned"}`;

  if (audioVersion !== manifest.content.audioVersion || audioHash !== manifest.content.audioHash) {
    throw new Error("Frozen gameplay audio no longer matches the MatchManifest.");
  }
  if (chartVersion !== manifest.content.chartVersion || chartHash !== manifest.content.chartHash) {
    throw new Error("Frozen gameplay chart no longer matches the MatchManifest.");
  }
  if (music.BPM_exact !== manifest.gameplay.bpmExact
    || music.spaceStartMs !== manifest.gameplay.spaceStartMs) {
    throw new Error("Frozen gameplay timing no longer matches the MatchManifest.");
  }
  if (unique) frozenUniqueLobbyMusic.set(music,manifest.content.songId);
  return music;
}

/**
 * Isolated local Boss practice: verify the same frozen music and published
 * release identity, but let the actual Stage3D actors own wardrobe/rig/base
 * animation acquisition. No duplicate serial byte preloader, no LOADED
 * receipt or change to the canonical multiplayer resource gate.
 */
export async function verifyFrozenBossPracticeContent(manifest: MatchManifest, signal: AbortSignal) {
  if (manifest.gameplay.modeId !== "boss-practice" ||
      !manifest.roomId.startsWith("local-practice-") ||
      manifest.content.characterRuntimeVersion !== M3_STAGE3D_RUNTIME_VERSION ||
      manifest.participants.length !== 2 ||
      !manifest.participants.every(p => isM3CatalogAvatar(p.avatar))) {
    throw new Error("Invalid local Boss practice content.");
  }
  const checkCurrent = () => {
    if (signal.aborted) throw new Error("Đã hủy chuẩn bị luyện tập.");
  };
  checkCurrent();
  const [music, published] = await Promise.all([
    verifyFrozenLobbyMusic(manifest, signal),
    manifest.content.animationReleaseVersion > 0
      ? loadPublishedDanceRelease(false, manifest.content.animationReleaseVersion, manifest.content.animationReleaseHash)
      : Promise.resolve(null),
  ]);
  checkCurrent();
  const identity = await frozenContentIdentity(music, published, M3_STAGE3D_RUNTIME_VERSION, manifest.gameplay);
  checkCurrent();
  assertFrozenContent(manifest, identity);
  return music;
}

/**
 * P5.3 warms the frozen match resources only. It does not create an
 * AudioContext, schedule a shared start, render countdown state, or navigate.
 */
export async function preloadFrozenLobbyMatch(
  manifest: MatchManifest,
  audioPreloadMode: "legacy" | "reviewed-mounted" = "legacy",
): Promise<{
  characterReadiness: PresentationResourceReadiness;
  animationReadiness: PresentationResourceReadiness;
}> {
  const hasM3 = manifest.participants.some(participant => isM3CatalogAvatar(participant.avatar));
  const frozenVersion = manifest.content.characterRuntimeVersion;
  if (hasM3 !== isM3Stage3dRuntimeVersion(frozenVersion)) {
    throw new Error("Frozen M3 runtime version does not match the participants.");
  }
  // Preserve old frozen QA matches without rewriting their manifest. New
  // normal M3 matches freeze the accepted runtime version instead.
  const characterRuntimeVersion = hasM3
    ? (frozenVersion === M3_STAGE3D_QA_RUNTIME_VERSION ? M3_STAGE3D_QA_RUNTIME_VERSION : M3_STAGE3D_RUNTIME_VERSION)
    : `character-catalog:v${CHARACTER_CATALOG_VERSION}`;

  // Validate every frozen appearance before any LOADED acknowledgement.
  const m3Files = new Map<string, ReturnType<typeof m3SelectedAssetFiles>[number]>();
  for (const participant of manifest.participants) {
    const selected = resolveM3Stage3dAvatar(participant.avatar);
    if (!selected) continue;
    for (const file of m3SelectedAssetFiles(selected.assetId, selected.appearance)) {
      m3Files.set(file.family + ":" + file.file, file);
    }
  }

  const [music, published] = await Promise.all([
    traceFrozenQa("music", () => resolveFrozenLobbyMusic(manifest)),
    manifest.content.animationReleaseVersion > 0
      ? traceFrozenQa("published-release", () => loadPublishedDanceRelease(false, manifest.content.animationReleaseVersion,
        audioPreloadMode === "reviewed-mounted" ? manifest.content.animationReleaseHash : undefined))
      : Promise.resolve(null),
  ]);
  await traceFrozenQa("identity", async () => {
    const identity = await frozenContentIdentity(music, published, characterRuntimeVersion, manifest.gameplay);
    assertFrozenContent(manifest, identity);
  });
  // The reviewed mounted caller already verified/decode-pinned this exact audio
  // via WebAudioTransport; do not acquire it again through the legacy cache.
  if (audioPreloadMode === "legacy") {
    await traceFrozenQa("audio", () => preloadLobbyAudioBytes(music.audioUrl));
  }

  // Keep legacy fallback semantics. M3 selected wardrobe bytes must all load.
  const characterUrls = new Set(
    manifest.participants.filter(participant => !isM3CatalogAvatar(participant.avatar))
      .map(participant => resolveCharacterAssetUrl(avatarCharacterAssetId(participant.avatar))),
  );
  let characterReadiness: PresentationResourceReadiness = "ready";
  try {
    await traceFrozenQa("legacy-characters", async () => {
      for (const url of characterUrls) await preloadAssetBytes(url, "Character model");
    });
  } catch (error) {
    console.warn("[lobby-preload] legacy character warmup failed; fallback remains allowed", error);
    characterReadiness = "fallback-ready";
  }
  await traceFrozenQa("m3-wardrobe", async () => {
    for (const file of m3Files.values()) {
      // Persistent bytes are reused by M3CharacterAssembler during countdown.
      await loadM3AssetBytes(file.family, file.file);
    }
  });
  if (hasM3) await traceFrozenQa("m3-retarget", () => preloadAssetBytes(HUMAN_CHARACTER_ASSET_URL, "M3 retarget source"));

  let animationReadiness: PresentationResourceReadiness = "ready";
  try {
    await traceFrozenQa("base-animations", () => preloadAssetBytes(HUMAN_ANIMATION_LIBRARY_URL, "Base animation library"));
    // Match the exact optional CMU sources used by M3GameplayQaActor when no
    // frozen published dance/Finish clips exist; no new animation scheduler.
    if (hasM3 && !published) await traceFrozenQa("dance-fallback", () => preloadAssetBytes(HUMAN_DANCE_MOCAP_URL, "M3 Dance 01–08 fallback"));
    if (!hasM3 || !published?.finalSourceClips.length) {
      await traceFrozenQa("finish-fallback", () => preloadAssetBytes(HUMAN_FINISH_MOCAP_URL, "Finish animation fallback"));
    }
  } catch (error) {
    if (hasM3) throw error;
    console.warn("[lobby-preload] base animation warmup failed; presentation fallback remains allowed", error);
    animationReadiness = "fallback-ready";
  }
  return { characterReadiness, animationReadiness };
}

/**
 * P5.7A speculative, local-only asset warmup. No match ID, LOADED ACK,
 * RoomState mutation, AudioContext, decoded audio, GLTF parse or renderer.
 * START always resolves authoritative fresh metadata and frozen PRELOADING
 * still validates the exact version, appearance and complete asset bytes.
 */
export async function warmWaitingRoomAssets(
  room: RoomState,
  signal: AbortSignal,
  onProgress: (progress: LobbyWarmupProgress) => void,
  mode: LobbyAssetWarmupMode = "legacy",
): Promise<LobbyWarmupProgress> {
  const tasks: LobbyWarmupTask[] = [];
  const addUrl = (url: string, label: string) => tasks.push({
    id: "url:" + url, run: () => preloadAssetBytes(url, label, signal),
  });
  // Selected song only: use the exact same URL/cache mode as frozen preload.
  const songId = room.selectedSongId;
  if (mode === "legacy" && songId) tasks.push({ id: "selected-song", run: async () => {
    const music = await fetchPlayableMusicConfig(songId, signal);
    const key = "audio:" + music.audioUrl;
    if (signal.aborted || await isPersistentAssetCached(key)) return;
    if (signal.aborted) return;
    await preloadLobbyAudioBytes(music.audioUrl, signal);
  }});
  const stageId = resolveRuntimeStageCatalogEntry(room.selectedStageId).runtimeAssetId;
  if (stageId === "bright-stage-v1" || stageId === "neon-stage-v1") {
    tasks.push({ id: "stage:" + stageId, run: async () => {
      const response = await fetch("/api/stage-runtime?stageId=" + stageId, { cache: "no-store", signal });
      if (!response.ok) throw new Error("Warmup stage metadata unavailable.");
      const runtime = await response.json() as { stageId?: string; sha256?: string; url?: string };
      if (runtime.stageId !== stageId || !runtime.sha256 || !runtime.url) throw new Error("Invalid warmup stage identity.");
      const key = "stage:" + stageId + ":" + runtime.sha256;
      if (signal.aborted || await isPersistentAssetCached(key)) return;
      if (signal.aborted) return;
      const asset = await fetchPersistentAsset(runtime.url, {
        cacheKey: key, request: { signal, headers: { Accept: "model/gltf-binary,application/octet-stream,*/*" } },
      });
      await consumeAssetResponse(asset, "Warmup stage");
    }});
  }
  // Basketball and Haunted Classroom are procedural; no second scene is built.
  if (stageId === "neon-stage-v1") addUrl("/stages/neon-stage-v1/concept-led-artwork-e28.svg", "Neon LED artwork");
  const hasM3 = room.participants.some(p => isM3CatalogAvatar(p.avatar));
  for (const participant of room.participants) {
    if (!isM3CatalogAvatar(participant.avatar)) {
      addUrl(resolveCharacterAssetUrl(avatarCharacterAssetId(participant.avatar)), "Warmup character");
      continue;
    }
    // Malformed looks fail closed in frozen PRELOADING, not as a background
    // blocker. Keep them visible in the warmup status as a partial result.
    try {
      const selected = resolveM3Stage3dAvatar(participant.avatar);
      if (!selected) continue;
      for (const file of m3SelectedAssetFiles(selected.assetId, selected.appearance)) {
        const key = m3CacheKey(file.family, file.file);
        tasks.push({ id: key, run: async () => {
          if (signal.aborted || await isPersistentAssetCached(key)) return;
          if (!signal.aborted) await loadM3AssetBytes(file.family, file.file);
        }});
      }
    } catch {
      tasks.push({ id: "invalid-look:" + participant.participantId, run: async () => {
        throw new Error("Invalid M3 warmup appearance.");
      }});
    }
  }
  addUrl(HUMAN_ANIMATION_LIBRARY_URL, "Warmup base animation");
  if (hasM3) addUrl(HUMAN_CHARACTER_ASSET_URL, "Warmup M3 retarget source");
  addUrl(HUMAN_FINISH_MOCAP_URL, "Warmup Finish fallback");
  // Warm the immutable release bytes without parsing the full clip bundle or
  // replacing the current published library. The authoritative loader parses
  // and validates the frozen release after START.
  // The speculative mounted path omits non-cancellable release identity I/O.
  // START retains its mandatory fresh manifest and release validation.
  if (mode === "legacy") tasks.push({ id: "published-animation", run: async () => {
    if (QA_PINNED_RELEASE_WARMUP && mode === "legacy") {
      try {
        const identity = await loadPublishedDanceReleaseIdentity();
        if (signal.aborted) return;
        if (!identity) throw new Error("QA published animation identity unavailable.");
        const published = await loadPublishedDanceRelease(false, identity.releaseVersion);
        if (signal.aborted) return;
        if (!published || published.info.releaseVersion !== identity.releaseVersion
          || published.info.sourceAssetIds.length !== identity.sourceAssetIds.length
          || !published.info.sourceAssetIds.every((id, index) => id === identity.sourceAssetIds[index])) {
          throw new Error("QA published animation identity mismatch.");
        }
        qaAssetNote("[qa-published-warmup]", { outcome: "validated",
          version: published.info.releaseVersion, clips: published.info.sourceAssetIds.length });
      } catch (error) {
        if (!signal.aborted) qaAssetNote("[qa-published-warmup]", { outcome: qaAssetErrorKind(error) });
        throw error;
      }
      return;
    }
    const identity = await loadPublishedDanceReleaseIdentity();
    if (signal.aborted) return;
    if (!identity) {
      if (hasM3) await preloadAssetBytes(HUMAN_DANCE_MOCAP_URL, "Warmup M3 dance fallback", signal);
      return;
    }
    const version = identity.releaseVersion;
    const key = publishedDanceReleaseCacheKey(version);
    if (await isPersistentAssetCached(key) || signal.aborted) return;
    const response = await fetchPersistentAsset(PUBLISHED_DANCE_BUNDLE_URL + "?release=" + version, {
      cacheKey: key, request: { signal, headers: { Accept: "application/json" } },
    });
    await consumeAssetResponse(response, "Warmup published animation");
  }});
  // QA validates the pinned real release first, then keeps the ordinary
  // optional serial warmup. Do not gate READY on unrelated optional assets.
  if (QA_PINNED_RELEASE_WARMUP && mode === "legacy") tasks.unshift(tasks.pop()!);
  // Keep every generation serial and deduplicated; no large parallel reads.
  return runLobbyWarmupTasks(tasks, signal, onProgress);
}

/** Mounted-only P1a. Optional cache hints, not frozen resource validation.
 * The actual waiting renderer owns wardrobe loading; never duplicate it. */
export function mountedWaitingPreparationTasks(
  room: RoomState, allActorsReady: boolean, stageGeneration: number,
): import("../../multiplayer/waiting-preparation-coordinator").WaitingPreparationTask[] {
  const tasks: import("../../multiplayer/waiting-preparation-coordinator").WaitingPreparationTask[] = [];
  const consumeOptional=async(response:Response,label:string,signal:AbortSignal)=>{
    if(signal.aborted || !response.ok){
      if(response.body) try{await response.body.cancel();}catch{}
      return false;
    }
    await consumeAssetResponse(response,label);
    return !signal.aborted;
  };
  if (!allActorsReady) return tasks;
  const url=(path:string,label:string)=>tasks.push({key:"static:"+path,remember:true,run:async signal=>{
    const response=await fetch(path,{cache:"force-cache",signal});
    return consumeOptional(response,label,signal);
  }});
  const stageId=resolveRuntimeStageCatalogEntry(room.selectedStageId).runtimeAssetId;
  if (stageId==="bright-stage-v1" || stageId==="neon-stage-v1") {
    tasks.push({key:"stage-selection:"+stageGeneration,remember:true,run:async signal=>{
      const response=await fetch("/api/stage-runtime?stageId="+stageId,{cache:"no-store",signal});
      if (!response.ok || signal.aborted) {
        if(response.body) try{await response.body.cancel();}catch{}
        return false;
      }
      const runtime=await response.json() as {stageId?:string;sha256?:string;url?:string};
      if (signal.aborted || runtime.stageId!==stageId || !runtime.sha256 || !runtime.url) return false;
      const key="stage:"+stageId+":"+runtime.sha256;
      if (await isPersistentAssetCached(key)) return !signal.aborted;
      if (signal.aborted) return false;
      const asset=await fetchPersistentAsset(runtime.url,{cacheKey:key,request:{signal,headers:{Accept:"model/gltf-binary,application/octet-stream,*/*"}}});
      return consumeOptional(asset,"Warmup stage",signal);
    }});
  }
  if (stageId==="neon-stage-v1") url("/stages/neon-stage-v1/concept-led-artwork-e28.svg","Neon LED artwork");
  const hasM3=room.participants.some(p=>isM3CatalogAvatar(p.avatar));
  for (const p of room.participants) {
    if (!isM3CatalogAvatar(p.avatar)) {
      url(resolveCharacterAssetUrl(avatarCharacterAssetId(p.avatar)),"Warmup character");
      continue;
    }
    try {
      const selected=resolveM3Stage3dAvatar(p.avatar);
      if (!selected) throw new Error("Invalid M3 appearance");
      for (const file of m3SelectedAssetFiles(selected.assetId, selected.appearance)) {
        const key=m3CacheKey(file.family,file.file);
        tasks.push({key:"inspect:"+key,remember:true,run:async signal=>
          !signal.aborted && await isPersistentAssetCached(key) && !signal.aborted});
      }
    } catch {
      tasks.push({key:"invalid-look:"+p.participantId,run:async()=>false});
    }
  }
  url(HUMAN_ANIMATION_LIBRARY_URL,"Warmup base animation");
  if (hasM3) url(HUMAN_CHARACTER_ASSET_URL,"Warmup M3 retarget source");
  url(HUMAN_FINISH_MOCAP_URL,"Warmup Finish fallback");
  return tasks;
}
