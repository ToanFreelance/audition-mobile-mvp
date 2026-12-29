import { fetchPersistentAsset, fetchValidatedReviewedAsset, type ReviewedAssetTiming } from "../lib/persistent-asset-cache";
import type { ReviewedAudioIdentity } from "../multiplayer/types";
import type { ReviewedEncodedCandidate } from "../multiplayer/waiting-reviewed-audio";

type ReviewedTransportIdentity = ReviewedAudioIdentity & { audioVersion: string };

type AudioSessionLike = { type: string };

type RunState = {
  startContextTime: number;
  offsetSeconds: number;
};

function getAudioSession(): AudioSessionLike | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession ?? null;
}

// WebAudio scheduling and the authoritative song clock must read the SAME
// AudioContext timeline. Safari may return a valid-but-frozen
// getOutputTimestamp().contextTime (often 0) until the output hardware has
// produced an output timestamp. It is not a safe clock for beat scheduling.
const SHARED_RESUME_TIMEOUT_MS = 2_000;

async function resumeSharedAudioContext(context: AudioContext, force = false) {
  if (!force && context.state === "running") return;
  if (context.state === "closed") throw new Error("Shared WebAudio context is closed.");
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      context.resume(),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(
          "Shared WebAudio activation timed out. Safari may have suspended the audio context.",
        )), SHARED_RESUME_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
  // AudioContext.state can change asynchronously during resume(). Read
  // through a fresh accessor so TS does not preserve pre-await narrowing.
  const readContextState = (): AudioContextState => context.state;
  if (readContextState() !== "running") {
    throw new Error(`Shared WebAudio context is not running (state: ${readContextState()}).`);
  }
}

// Mounted reviewed scheduling only: configure the audio route before taking
// the paired clock sample, not after mapping the immutable deadline.
export function configureSharedPlaybackSession() {
  const session = getAudioSession();
  if (session && session.type !== "playback") {
    try { session.type = "playback"; } catch {}
  }
}
const QA_REVIEWED_AUDIO_CLOCK_TRACE = process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID === "1346275720";
type ReviewedClockPhase = "gesture" | "preload" | "schedule";
async function verifySharedAudioClockProgress(context: AudioContext, isCurrent: () => boolean, phase: ReviewedClockPhase = "schedule", allowGestureConfirmation = false, confirmationStartedAt?: number): Promise<void> {
  const foreground = () => typeof document === "undefined" || document.visibilityState === "visible";
  if (!isCurrent() || !foreground() || context.state !== "running") throw new Error("Reviewed audio clock is unavailable.");
  const monoBefore = performance.now(), audioBefore = context.currentTime;
  await new Promise<void>(resolve => setTimeout(resolve, phase === "schedule" ? 100 : 200));
  const monoElapsed = performance.now() - monoBefore;
  const audioElapsed = (context.currentTime - audioBefore) * 1000;
  if (QA_REVIEWED_AUDIO_CLOCK_TRACE && Number.isFinite(monoElapsed) && Number.isFinite(audioElapsed)) {
    try { console.info("[qa-reviewed-audio-clock] " + JSON.stringify({ phase,
      monoElapsedMs: Math.round(monoElapsed), audioElapsedMs: Math.round(audioElapsed),
      state: context.state, visible: typeof document !== "undefined" && document.visibilityState === "visible",
      playback: getAudioSession()?.type === "playback" })); } catch {}
  }
  if (!isCurrent() || !foreground() || context.state !== "running") throw new Error("Reviewed audio clock was interrupted.");
  if (confirmationStartedAt !== undefined) {
    const totalElapsed = monoBefore + monoElapsed - confirmationStartedAt;
    if (!Number.isFinite(totalElapsed) || totalElapsed > 650 || totalElapsed < monoElapsed) {
      throw new Error("Reviewed audio gesture confirmation expired.");
    }
  }
  // A running state alone is not proof of an advancing Safari audio clock.
  if (!Number.isFinite(monoElapsed) || !Number.isFinite(audioElapsed) || monoElapsed < 60
      || (phase !== "schedule" && monoElapsed > 650)
      || audioElapsed <= 0 || Math.abs(monoElapsed - audioElapsed) > Math.max(80, monoElapsed * 0.15)) {
    // A finite, already advancing gesture with marginal drift may receive
    // one fresh confirmation window in the same user action. The original
    // predicate still applies to the second sample and the total window is bounded.
    if (phase === "gesture" && allowGestureConfirmation
        && Number.isFinite(monoElapsed) && Number.isFinite(audioElapsed)
        && monoElapsed >= 60 && monoElapsed <= 650 && audioElapsed > 0
        && audioElapsed >= monoElapsed * 0.70 && audioElapsed <= monoElapsed * 1.30
        && Math.abs(monoElapsed - audioElapsed) <= 120) {
      return verifySharedAudioClockProgress(context, isCurrent, phase, false, monoBefore);
    }
    const diagnostic = QA_REVIEWED_AUDIO_CLOCK_TRACE && Number.isFinite(monoElapsed) && Number.isFinite(audioElapsed)
      ? ` (${phase}: ${Math.round(monoElapsed)}ms / ${Math.round(audioElapsed)}ms)` : "";
    throw new Error("Reviewed WebAudio clock is not advancing in sync before scheduling." + diagnostic);
  }
}
// The Web Audio resume promise can resolve before its queued statechange.
// Arm before the silent prime for a reviewed waiting gesture. A newly created
// or initially non-running context can have one expected startup transition,
// but only before the proof begins. No later statechange is ignored.
const REVIEWED_STARTUP_SETTLE_MS = 120;
type ReviewedGestureStartupObserver = {
  beginProof(isCurrent: () => boolean): Promise<() => boolean>;
  trace(isCurrent: () => boolean): void;
  dispose(): void;
};
const reviewedGestureStartups = new WeakMap<AudioContext, ReviewedGestureStartupObserver>();
function armReviewedGestureStartup(context: AudioContext, freshContext: boolean): ReviewedGestureStartupObserver {
  reviewedGestureStartups.get(context)?.dispose();
  const initialState = context.state;
  const mayExpectRunning = freshContext || initialState !== "running";
  let startup = true, runningSeen = false, disposed = false;
  let interrupted: "visibility" | "state" | "disposed" | null = null;
  let wake: (() => void) | undefined;
  const invalidate = (reason: "visibility" | "state" | "disposed") => {
    interrupted ??= reason; wake?.();
  };
  const onVisibility = () => invalidate("visibility");
  const onState = () => {
    if (!startup || !mayExpectRunning || runningSeen || context.state !== "running") invalidate("state");
    else { runningSeen = true; wake?.(); }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  context.addEventListener("statechange", onState);
  const guard = (isCurrent: () => boolean) => !interrupted && !disposed && isCurrent()
    && context.state === "running" && (typeof document === "undefined" || document.visibilityState === "visible");
  const observer: ReviewedGestureStartupObserver = {
    async beginProof(isCurrent: () => boolean) {
      if (!guard(isCurrent)) throw new Error("Reviewed audio startup was interrupted.");
      if (mayExpectRunning && !runningSeen) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await new Promise<void>(resolve => { wake = resolve; timer = setTimeout(resolve, REVIEWED_STARTUP_SETTLE_MS); });
        } finally { wake = undefined; if (timer !== undefined) clearTimeout(timer); }
      }
      startup = false;
      if (!guard(isCurrent)) throw new Error("Reviewed audio startup was interrupted.");
      if (initialState !== "running" && !runningSeen) throw new Error("Reviewed audio startup transition was not verified.");
      return () => guard(isCurrent);
    },
    trace(isCurrent: () => boolean) {
      if (QA_REVIEWED_AUDIO_CLOCK_TRACE) {
        try { console.info("[qa-reviewed-audio-startup] " + JSON.stringify({ freshContext, initialState,
          runningSeen, interrupted, scopeCurrent: isCurrent(), state: context.state })); } catch {}
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true; invalidate("disposed");
      context.removeEventListener("statechange", onState);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      if (reviewedGestureStartups.get(context) === observer) reviewedGestureStartups.delete(context);
    },
  };
  reviewedGestureStartups.set(context, observer);
  return observer;
}
/** One explicitly requested, silent render prime. No media, score, or epoch.
 * The document must be foreground; expire even if a room never starts. */
export function primeReviewedAudioContext(context: AudioContext, gestureStartup?: { freshContext: boolean }): () => void {
  const source = context.createBufferSource();
  source.buffer = context.createBuffer(1, 128, context.sampleRate);
  source.loop = true;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let startupObserver: ReviewedGestureStartupObserver | undefined;
  const stop = () => {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    startupObserver?.dispose();
    try { source.stop(); } catch {}
    try { source.disconnect(); } catch {}
  };
  const onVisibility = () => { if (document.visibilityState !== "visible") stop(); };
  if (document.visibilityState !== "visible") throw new Error("Audio activation requires the foreground.");
  try {
    if (gestureStartup) startupObserver = armReviewedGestureStartup(context, gestureStartup.freshContext);
    source.connect(context.destination);
    source.start();
    document.addEventListener("visibilitychange", onVisibility);
    timer = setTimeout(stop, 120_000);
    return stop;
  } catch (error) { stop(); throw error; }
}
export async function verifyReviewedAudioGestureClock(context: AudioContext, isCurrent: () => boolean) {
  // Arm before forced resume, using any observer installed before the prime.
  const observer = reviewedGestureStartups.get(context) ?? armReviewedGestureStartup(context, false);
  try {
    await resumeSharedAudioContext(context, true);
    const gestureCurrent = await observer.beginProof(isCurrent);
    await verifySharedAudioClockProgress(context, gestureCurrent, "gesture", true);
  } finally {
    observer.trace(isCurrent);
    observer.dispose();
  }
}

function mapCurrentReviewedAudioDeadline(context: AudioContext, localDeadlineMs: number): number {
  const before = performance.now(), audioNow = context.currentTime, after = performance.now();
  if (context.state !== "running" || !Number.isFinite(localDeadlineMs)
      || !Number.isFinite(audioNow) || !Number.isFinite(before) || !Number.isFinite(after)
      || after < before || after - before > 25 || after >= localDeadlineMs) {
    throw new Error("Shared audio deadline cannot be mapped safely; epoch was not moved.");
  }
  return audioNow + (localDeadlineMs - (before + after) / 2) / 1000;
}

export function createWebAudioContext() {
  const Ctor = window.AudioContext
    ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error("Web Audio API is unavailable.");
  return new Ctor();
}

export class WebAudioTransport {
  private context: AudioContext | null = null;
  private ownsContext = true;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private run: RunState | null = null;
  private offsetSeconds = 0;
  private preparing: Promise<void> | null = null;
  private destroyed = false;
  private sourceEndedNaturally = false;
  private musicVolume: number | null = null;
  private musicGain: GainNode | null = null;
  private reviewedByteSha256: string | null = null;
  private readonly reviewedIdentity: ReviewedTransportIdentity | undefined;
  private reviewedCacheBypass = false;

  constructor(
    private url: string,
    context?: AudioContext,
    private fetchCache: RequestCache = "no-store",
    reviewedIdentity?: ReviewedTransportIdentity,
    private waitingEncoded:ReviewedEncodedCandidate|null=null,
  ) {
    if (reviewedIdentity !== undefined) {
      const source = new URL(url);
      if (!reviewedIdentity || typeof reviewedIdentity !== "object" || Array.isArray(reviewedIdentity)
        || typeof reviewedIdentity.sha256 !== "string"
        || source.protocol !== "https:" || source.username || source.password || source.search || source.hash
        || source.href !== url || typeof reviewedIdentity.audioVersion !== "string"
        || !reviewedIdentity.audioVersion || reviewedIdentity.audioVersion.length > 512
        || !/^[a-f0-9]{64}$/.test(reviewedIdentity.sha256)
        || !Number.isSafeInteger(reviewedIdentity.durationMs) || reviewedIdentity.durationMs <= 0
        || reviewedIdentity.durationMs > Number.MAX_SAFE_INTEGER - 34_000
        || Object.keys(reviewedIdentity).sort().join("|") !== "audioVersion|durationMs|sha256") {
        throw new Error("Reviewed audio identity is invalid.");
      }
      this.reviewedIdentity = { ...reviewedIdentity };
    }
    if (!reviewedIdentity && this.waitingEncoded) { this.waitingEncoded.discard(); this.waitingEncoded=null; }
    if (context) {
      if (context.state === "closed") throw new Error("Injected AudioContext is already closed.");
      this.context = context;
      this.ownsContext = false;
    }
  }

  get durationMs() {
    return (this.buffer?.duration ?? 0) * 1000;
  }

  /** Exact encoded bytes and actual decoded duration, checked before gated
   * LOADED. Metadata fingerprints and URLs can never substitute for bytes. */
  matchesReviewedAudio(identity: { sha256: string; durationMs: number }): boolean {
    return Boolean(this.buffer && this.reviewedByteSha256 !== null
      && /^[a-f0-9]{64}$/.test(identity.sha256)
      && Number.isSafeInteger(identity.durationMs) && identity.durationMs > 0
      && this.reviewedByteSha256 === identity.sha256
      && Math.round(this.durationMs) === identity.durationMs);
  }

  matchesReviewedTransportIdentity(identity: ReviewedTransportIdentity): boolean {
    return this.reviewedIdentity?.audioVersion === identity.audioVersion
      && this.matchesReviewedAudio(identity);
  }

  get ready() {
    return Boolean(this.buffer);
  }

  get playing() {
    return Boolean(this.source && this.run);
  }

  /** True only after the current source naturally emits ended, never from its playhead. */
  get naturallyEnded() {
    return this.sourceEndedNaturally;
  }

  /** Read-only diagnostics, never used to derive or control song time. */
  getEpochClockProbe() {
    const context = this.context;
    return {
      state: context?.state ?? "unavailable",
      contextTimeSec: context?.currentTime ?? null,
      scheduledStartSec: this.run?.startContextTime ?? null,
      sourceActive: Boolean(this.source && this.run),
    } as const;
  }

  private ensureContext() {
    if (this.context && this.context.state !== "closed") return this.context;
    if (!this.ownsContext) throw new Error("Injected AudioContext is no longer available.");
    this.disconnectMusicGain();
    this.context = createWebAudioContext();
    return this.context;
  }

  /** Opt in before playback. Later calls only adjust the existing output node. */
  setMusicVolume(percent: number) {
    if (!Number.isInteger(percent) || percent < 0 || percent > 100 || this.destroyed) return;
    if (this.musicVolume === percent && this.musicGain) return;
    this.musicVolume = percent;
    const context = this.context;
    if (!context || context.state === "closed") return;
    if (this.musicGain) this.musicGain.gain.setValueAtTime(percent / 100, context.currentTime);
    else this.musicOutput(context);
  }

  private musicOutput(context: AudioContext): AudioNode {
    if (this.musicVolume === null) return context.destination;
    if (!this.musicGain) {
      const gain = context.createGain();
      gain.gain.setValueAtTime(this.musicVolume / 100, context.currentTime);
      gain.connect(context.destination);
      this.musicGain = gain;
    }
    return this.musicGain;
  }

  private disconnectMusicGain() {
    this.musicGain?.disconnect();
    this.musicGain = null;
  }

  async unlock() {
    const context = this.ensureContext();
    if (context.state !== "running") await context.resume();
  }

  async prepare() {
    if (this.buffer) return;
    if (this.preparing) return this.preparing;
    this.preparing = (async () => {
      const context = this.ensureContext();
      const reviewed = this.reviewedIdentity;
      let decoded: AudioBuffer;
      let sha256: string | null = null;
      if (reviewed) {
        const subtle = globalThis.crypto?.subtle;
        if (!subtle) throw new Error("Reviewed audio integrity is unavailable.");
        const identityKey = "audio:reviewed-anonymous-v2:" + JSON.stringify([
          this.url, reviewed.audioVersion, reviewed.sha256, reviewed.durationMs,
        ]);
        let encodedBytes: number | null = null;
        const trace: ReviewedAssetTiming | undefined = QA_REVIEWED_AUDIO_CLOCK_TRACE
          ? (phase, outcome, elapsedMs) => {
              try { console.info("[qa-reviewed-audio-assets] " + JSON.stringify({ phase, outcome, elapsedMs })); } catch {}
            } : undefined;
        const measure = async <T>(phase: "body-read" | "hash" | "decode", work: () => Promise<T>): Promise<T> => {
          if (!QA_REVIEWED_AUDIO_CLOCK_TRACE) return work();
          const started = performance.now();
          const log = (outcome: string) => {
            try { console.info("[qa-reviewed-audio-assets] " + JSON.stringify({ phase, outcome,
              elapsedMs: Math.max(0, Math.min(600_000, Math.round(performance.now() - started))),
              ...(phase === "body-read" && encodedBytes !== null ? { encodedBytes } : {}),
            })); } catch {}
          };
          try { const value = await work(); log("ok"); return value; }
          catch (error) { log("failed"); throw error; }
        };
        const validate=async (readComplete:()=>Promise<ArrayBuffer>)=>{
            const bytes = await measure("body-read", async () => {
              const complete = await readComplete();
              encodedBytes = complete.byteLength;
              return complete;
            });
            const observed = await measure("hash", async () => {
              const digest = await subtle.digest("SHA-256", bytes);
              const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
              if (actual !== reviewed.sha256) throw new Error("Reviewed audio digest mismatch.");
              return actual;
            });
            const buffer = await measure("decode", async () => {
              const complete = await context.decodeAudioData(bytes);
              if (Math.round(complete.duration * 1000) !== reviewed.durationMs)
                throw new Error("Reviewed audio duration mismatch.");
              return complete;
            });
            sha256 = observed;
            return buffer;
          };
        const optional=this.waitingEncoded;
        this.waitingEncoded=null;
        const prepareOptional=async():Promise<AudioBuffer|null>=>{
          if(!optional)return null;
          const bytes=optional.take(this.url,reviewed);
          if(!bytes)return null;
          try{
            const result=await validate(async()=>bytes);
            if(QA_REVIEWED_AUDIO_CLOCK_TRACE)try{console.info('[qa-reviewed-audio-assets] '+JSON.stringify({phase:"waiting-encoded-adoption",outcome:"validated"}));}catch{}
            return result;
          }catch{
            // Corrupt/unusable candidate is not a mandatory network failure;
            // dispose once and enter the ordinary reviewed path below.
            if(QA_REVIEWED_AUDIO_CLOCK_TRACE)try{console.info('[qa-reviewed-audio-assets] '+JSON.stringify({phase:"waiting-encoded-adoption",outcome:"discarded"}));}catch{}
            return null;
          }
        };
        const adopted=optional?await prepareOptional():null;
        if(optional&&this.destroyed)throw new Error("Reviewed audio preparation cancelled.");
        if(adopted)decoded=adopted;
        else decoded = await fetchValidatedReviewedAsset(this.url, identityKey,
          this.reviewedCacheBypass || this.fetchCache === "reload" || this.fetchCache === "no-cache",
          validate,
          () => { this.reviewedCacheBypass = true; },
          () => !this.destroyed,
          () => encodedBytes,
          trace,
        );
        this.reviewedCacheBypass = false;
      } else {
        // Preserve the original legacy URL key, request options and single flight.
        const response = await fetchPersistentAsset(this.url, {
          cacheKey: "audio:" + this.url,
          forceRefresh: this.fetchCache === "reload" || this.fetchCache === "no-cache",
          request: { cache: this.fetchCache },
        });
        if (!response.ok) throw new Error(`Audio HTTP ${response.status}`);
        const bytes = await response.arrayBuffer();
        decoded = await context.decodeAudioData(bytes);
      }
      if (this.destroyed) return;
      this.buffer = decoded;
      this.reviewedByteSha256 = sha256;
      this.offsetSeconds = Math.min(this.offsetSeconds, decoded.duration);
    })().finally(() => {
      this.preparing = null;
    });
    return this.preparing;
  }

  async getDecodedBuffer() {
    await this.prepare();
    if (!this.buffer) throw new Error("Decoded AudioBuffer is unavailable.");
    return this.buffer;
  }

  async getSchedulingContextTimeSec(isCurrent?: () => boolean, phase: ReviewedClockPhase = "schedule") {
    if (isCurrent && !isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
    await this.prepare();
    if (isCurrent && !isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
    const context = this.ensureContext();
    if (isCurrent) configureSharedPlaybackSession();
    await resumeSharedAudioContext(context);
    if (isCurrent) await verifySharedAudioClockProgress(context, isCurrent, phase);
    if (isCurrent && !isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
    return context.currentTime;
  }

  private stopSource() {
    this.sourceEndedNaturally = false;
    const source = this.source;
    this.source = null;
    this.run = null;
    if (!source) return;
    source.onended = null;
    try { source.stop(); } catch {}
    try { source.disconnect(); } catch {}
  }

  getCurrentTimeMs() {
    const context = this.context;
    const run = this.run;
    if (!context || !run) return this.offsetSeconds * 1000;
    // AudioContext.currentTime is the WebAudio rendering/scheduling clock.
    // Never use getOutputTimestamp as a substitute; an iOS output timestamp
    // can remain at zero even while the scheduled context clock advances.
    const seconds = run.offsetSeconds + Math.max(0, context.currentTime - run.startContextTime);
    const duration = this.buffer?.duration ?? Number.POSITIVE_INFINITY;
    return Math.min(seconds, duration) * 1000;
  }

  async play() {
    await this.prepare();
    const context = this.ensureContext();
    const buffer = this.buffer;
    if (!buffer) throw new Error("Decoded AudioBuffer is unavailable.");

    const session = getAudioSession();
    if (session) {
      try { session.type = "playback"; } catch {}
    }
    if (context.state !== "running") await context.resume();

    this.stopSource();
    const offset = Math.min(Math.max(0, this.offsetSeconds), Math.max(0, buffer.duration - 0.001));
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.musicOutput(context));
    const when = context.currentTime + 0.06;
    this.run = { startContextTime: when, offsetSeconds: offset };
    this.source = source;
    source.onended = () => {
      if (this.source !== source) return;
      this.sourceEndedNaturally = true;
      this.offsetSeconds = buffer.duration;
      this.source = null;
      this.run = null;
    };
    source.start(when, offset);
  }

  /**
   * Schedule playback on an already-mapped AudioContext epoch.
   * A past epoch is rejected instead of silently moving the room start time.
   */
  async playAtContextTime(
    startContextTimeSec: number,
    offsetMs = 0,
    latestLocalMonotonicMs?: number,
    isCurrent?: () => boolean,
  ) {
    if (!Number.isFinite(startContextTimeSec)) throw new Error("startContextTimeSec must be finite.");
    if (!Number.isFinite(offsetMs) || offsetMs < 0) throw new Error("offsetMs must be a non-negative finite value.");
    if (latestLocalMonotonicMs !== undefined && !Number.isFinite(latestLocalMonotonicMs)) {
      throw new Error("latestLocalMonotonicMs must be finite.");
    }
    if (isCurrent && !isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
    await this.prepare();
    if (isCurrent && !isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
    const context = this.ensureContext();
    const buffer = this.buffer;
    if (!buffer) throw new Error("Decoded AudioBuffer is unavailable.");

    if (isCurrent) configureSharedPlaybackSession();
    else {
      const session = getAudioSession();
      if (session) {
        try { session.type = "playback"; } catch {}
      }
    }
    await resumeSharedAudioContext(context);
    if (isCurrent && !isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
    // A suspended AudioContext clock may freeze while wall/monotonic time
    // advances beyond the shared server epoch. Checking currentTime ALONE
    // would schedule audio after the match had already begun.
    if (latestLocalMonotonicMs !== undefined && performance.now() > latestLocalMonotonicMs) {
      throw new Error("Shared server start epoch expired before WebAudio scheduling; epoch was not moved.");
    }
    if ((!isCurrent || latestLocalMonotonicMs === undefined) && startContextTimeSec < context.currentTime) {
      throw new Error("Shared AudioContext start epoch is already late.");
    }

    if (isCurrent && !isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
    this.stopSource();
    const offset = Math.min(Math.max(0, offsetMs / 1000), Math.max(0, buffer.duration - 0.001));
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.musicOutput(context));
    if (isCurrent) {
      try {
        if (!isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
        // Remap only to the original monotonic deadline, before it passes.
        // No change to the server epoch, offset, or gameplay clock.
        if (latestLocalMonotonicMs !== undefined) {
          startContextTimeSec = mapCurrentReviewedAudioDeadline(context, latestLocalMonotonicMs);
        }
      } catch (error) {
        try { source.disconnect(); } catch {}
        throw error;
      }
    }
    this.run = { startContextTime: startContextTimeSec, offsetSeconds: offset };
    this.source = source;
    source.onended = () => {
      if (this.source !== source) return;
      this.sourceEndedNaturally = true;
      this.offsetSeconds = buffer.duration;
      this.source = null;
      this.run = null;
    };
    if (!isCurrent) {
      source.start(startContextTimeSec, offset);
      return;
    }
    // Cancellation belongs to this exact allocated node, never a later source.
    const cancelOwnedSource = () => {
      if (this.source === source) this.stopSource();
    };
    try {
      if (!isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
      source.start(startContextTimeSec, offset);
      if (!isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
      return cancelOwnedSource;
    } catch (error) {
      cancelOwnedSource();
      throw error;
    }
  }

  pause() {
    if (this.playing) this.offsetSeconds = this.getCurrentTimeMs() / 1000;
    this.stopSource();
  }

  seek(ms: number) {
    const durationMs = this.durationMs;
    const nextMs = Math.max(0, durationMs > 0 ? Math.min(durationMs, ms) : ms);
    const wasPlaying = this.playing;
    this.pause();
    this.offsetSeconds = nextMs / 1000;
    if (wasPlaying) void this.play();
  }

  reset() {
    this.stopSource();
    this.offsetSeconds = 0;
  }

  async destroy() {
    this.destroyed = true;
    this.waitingEncoded?.discard();
    this.waitingEncoded=null;
    this.stopSource();
    this.disconnectMusicGain();
    this.buffer = null;
    this.reviewedByteSha256 = null;
    const context = this.context;
    this.context = null;
    if (this.ownsContext && context && context.state !== "closed") {
      try { await context.close(); } catch {}
    }
  }
}
