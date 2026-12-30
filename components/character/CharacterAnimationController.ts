import * as THREE from "three";
import type {
  CharacterAnimationState,
  CharacterChoreographyId,
  CharacterDanceEvent,
  CharacterPresentationEvent,
} from "./character-types";

export const DANCE_BLEND_DURATION_MS = 150;

// Kept as an exported compatibility fixture for the completed P3.4 robot tests.
// Live P3.7 choreography uses CHARACTER_CLIP_MAP's human IDs below.
export const ROBOT_EXPRESSIVE_CLIP_MAP = {
  idle: "Idle",
  miss: "No",
  dance: "Dance",
  wave: "Wave",
  yes: "Yes",
  punch: "Punch",
  "walk-jump": "WalkJump",
  "thumbs-up": "ThumbsUp",
  "finish-jump": "Jump",
} as const;

export const CHARACTER_CLIP_MAP = {
  "dance-01": "HumanDance01",
  "dance-02": "HumanDance02",
  "dance-03": "HumanDance03",
  "dance-04": "HumanDance04",
  "dance-05": "HumanDance05",
  "dance-06": "HumanDance06",
  "dance-07": "HumanDance07",
  "dance-08": "HumanDance08",
  "finish-special": "HumanFinish",
  // Legacy semantic IDs remain accepted so isolated controller fixtures and
  // tooling can still exercise the old RobotExpressive clips.
  dance: "Dance",
  wave: "Wave",
  yes: "Yes",
  punch: "Punch",
  "walk-jump": "WalkJump",
  "thumbs-up": "ThumbsUp",
  "finish-jump": "Jump",
} as const satisfies Record<CharacterChoreographyId, string>;

const IDLE_CLIP_CANDIDATES = ["Idle"] as const;
const MISS_CLIP_CANDIDATES = ["HumanMiss", ROBOT_EXPRESSIVE_CLIP_MAP.miss] as const;
const FINAL_DANCE_CLIP_PREFIX = "humanfinaldance";

type ActionKind = "idle" | "dance" | "miss" | "finish";

type ActionSlot = {
  action: THREE.AnimationAction;
  clip: THREE.AnimationClip;
  clipName: string;
  kind: ActionKind;
  eventId: number | null;
  actionStartSongTimeMs: number | null;
  localTimeSeconds: number;
  clipTimeSeconds: number;
  weight: number;
};

type BlendState = {
  startSongTimeMs: number;
  durationMs: number;
  progress: number;
};

export function deriveLoopedClipTimeSeconds(
  songTimeMs: number,
  actionStartSongTimeMs: number,
  clipDurationSeconds: number,
) {
  const elapsedSeconds = Math.max(0, songTimeMs - actionStartSongTimeMs) / 1000;
  if (!(clipDurationSeconds > 0)) return 0;
  return elapsedSeconds % clipDurationSeconds;
}

export function deriveBlendProgress(songTimeMs: number, blendStartSongTimeMs: number, durationMs: number) {
  if (!(durationMs > 0)) return 1;
  return THREE.MathUtils.clamp((songTimeMs - blendStartSongTimeMs) / durationMs, 0, 1);
}

export class CharacterAnimationController {
  private readonly clipsByName = new Map<string, THREE.AnimationClip>();
  private readonly finalClipNames: string[];
  private readonly actionLanes = new Map<string, THREE.AnimationAction[]>();
  private readonly clonedClips = new Set<THREE.AnimationClip>();
  private activeSlot: ActionSlot | null = null;
  private previousSlot: ActionSlot | null = null;
  private blend: BlendState | null = null;
  private mode: CharacterAnimationState["mode"] = "idle";
  private lastEventId: number | null = null;
  // Active remote ownership survives frames. The separate unpainted marker
  // tracks whether this exact slot ever contributed to an evaluated skeleton.
  private remoteActionFence: { owner: ActionSlot; admissionUntilMs: number | null; playbackUntilMs: number | null } | null = null;
  private unpaintedRemoteSlot: ActionSlot | null = null;
  private gameActive = false;
  private latestSongTimeMs = 0;
  private disposed = false;

  constructor(
    private readonly mixer: THREE.AnimationMixer,
    clips: THREE.AnimationClip[],
  ) {
    for (const clip of clips) this.clipsByName.set(clip.name.toLowerCase(), clip);
    this.finalClipNames = clips
      .filter(clip => clip.name.toLowerCase().startsWith(FINAL_DANCE_CLIP_PREFIX))
      .map(clip => clip.name)
      .sort((a, b) => a.localeCompare(b));
    this.installIdleImmediately();
  }

  setGameActive(active: boolean) {
    if (this.disposed || active === this.gameActive) return;
    this.gameActive = active;
    if (!active) {
      this.lastEventId = null;
      this.installIdleImmediately();
    }
  }

  handlePresentationEvent(event: CharacterPresentationEvent, remoteSongTimeMs?: number) {
    if (this.disposed || !this.gameActive || event.eventId === this.lastEventId) return false;
    const remote = remoteSongTimeMs !== undefined;
    const oneShot = event.kind === "fail" || event.isFinish;
    if (remote) {
      const clipName = event.kind === "fail"
        ? MISS_CLIP_CANDIDATES.find(name => this.clipsByName.has(name.toLowerCase()))
        : event.isFinish ? this.selectFinalClipName(event) : CHARACTER_CLIP_MAP[event.choreographyId];
      const clip = clipName ? this.clipsByName.get(clipName.toLowerCase()) : undefined;
      if (!clip || !Number.isFinite(clip.duration) || clip.duration <= 0 || !Number.isFinite(remoteSongTimeMs) ||
          remoteSongTimeMs < event.actionStartSongTimeMs ||
          (oneShot && remoteSongTimeMs >= event.actionStartSongTimeMs + clip.duration*1000)) return false;
      if(event.remoteActionUntilSongTimeMs!==undefined && (!Number.isFinite(event.remoteActionUntilSongTimeMs) ||
          remoteSongTimeMs>=event.remoteActionUntilSongTimeMs))return false;
      // A valid successor must never blend a never-painted or already-expired
      // remote pose. A painted, still-relevant remote predecessor may blend.
      const active = this.activeSlot;
      const fence = this.remoteActionFence;
      if (active && fence?.owner === active) {
        const untilMs = this.unpaintedRemoteSlot === active ? fence.admissionUntilMs : fence.playbackUntilMs;
        const pastDeadline = untilMs !== null && remoteSongTimeMs >= untilMs;
        const pastOneShot = (active.kind === "miss" || active.kind === "finish")
          && active.actionStartSongTimeMs !== null
          && remoteSongTimeMs >= active.actionStartSongTimeMs + active.clip.duration * 1000;
        if (this.unpaintedRemoteSlot === active || pastDeadline || pastOneShot) this.installIdleImmediately();
      }
    }
    this.lastEventId = event.eventId;
    const accepted = event.kind === "dance" ? this.transitionToDance(event) : this.transitionToMiss(event);
    if (remote && accepted && this.activeSlot) {
      this.unpaintedRemoteSlot = this.activeSlot;
      // The existing remote admission deadline was verified above. Only a
      // locally projected ordinary Boss dance may outlive that deadline,
      // until its next authored resolved cue. MISS/Finish remain one-shots.
      const admissionUntilMs=event.remoteActionUntilSongTimeMs??null;
      const playbackUntilMs=event.localBossPlaybackUntilSongTimeMs;
      const untilMs=event.kind==="dance"&&!event.isFinish&&admissionUntilMs!==null&&
        typeof playbackUntilMs==="number"&&Number.isFinite(playbackUntilMs)&&playbackUntilMs>=admissionUntilMs
        ? playbackUntilMs:admissionUntilMs;
      this.remoteActionFence = { owner: this.activeSlot, admissionUntilMs, playbackUntilMs: untilMs };
    }
    return accepted;
  }

  update(deltaSeconds: number, songTimeMs: number) {
    if (this.disposed) return;
    this.latestSongTimeMs = Math.max(0, songTimeMs);
    const fence = this.remoteActionFence;
    // The playback extension is unavailable until this exact slot has been
    // evaluated by the mixer with positive weight. Reject a late first frame
    // using the original event admission deadline, even inside Boss REST.
    if (fence && fence.owner === this.activeSlot) {
      const untilMs = this.unpaintedRemoteSlot === this.activeSlot ? fence.admissionUntilMs : fence.playbackUntilMs;
      if (untilMs !== null && this.latestSongTimeMs >= untilMs) this.installIdleImmediately();
    }

    if (
      (this.activeSlot?.kind === "miss" || this.activeSlot?.kind === "finish")
      && this.activeSlot.actionStartSongTimeMs !== null
    ) {
      const completionSongTimeMs =
        this.activeSlot.actionStartSongTimeMs + this.activeSlot.clip.duration * 1000;
      if (this.latestSongTimeMs >= completionSongTimeMs) {
        if (this.unpaintedRemoteSlot === this.activeSlot) this.installIdleImmediately();
        else this.transitionToIdle(completionSongTimeMs, (this.latestSongTimeMs - completionSongTimeMs) / 1000);
      }
    }

    const safeDelta = Math.max(0, deltaSeconds);
    if (this.previousSlot) this.updateSlotTime(this.previousSlot, safeDelta, this.latestSongTimeMs);
    if (this.activeSlot) this.updateSlotTime(this.activeSlot, safeDelta, this.latestSongTimeMs);

    if (this.activeSlot && this.previousSlot && this.blend) {
      const progress = deriveBlendProgress(
        this.latestSongTimeMs,
        this.blend.startSongTimeMs,
        this.blend.durationMs,
      );
      this.blend.progress = progress;
      this.setSlotWeight(this.previousSlot, 1 - progress);
      this.setSlotWeight(this.activeSlot, progress);
      if (progress >= 1) this.finishBlend();
    } else if (this.activeSlot) {
      this.setSlotWeight(this.activeSlot, 1);
    }

    // Beat-critical actions receive explicit clip times. update(0) evaluates
    // the blended skeleton only; WebAudio remains the phase authority.
    this.mixer.update(0);
    if (this.activeSlot && this.unpaintedRemoteSlot === this.activeSlot && this.activeSlot.weight > 0) {
      this.unpaintedRemoteSlot = null;
    }
  }

  getState(): CharacterAnimationState {
    return {
      mode: this.mode,
      activeClip: this.activeSlot?.clipName ?? null,
      previousClip: this.previousSlot?.clipName ?? null,
      activeEventId: this.activeSlot?.eventId ?? null,
      actionStartSongTimeMs: this.activeSlot?.actionStartSongTimeMs ?? null,
      clipTimeSeconds: this.activeSlot?.clipTimeSeconds ?? 0,
      previousClipTimeSeconds: this.previousSlot?.clipTimeSeconds ?? null,
      blendProgress: this.blend?.progress ?? 1,
      activeWeight: this.activeSlot?.weight ?? 0,
      previousWeight: this.previousSlot?.weight ?? 0,
      transitioning: this.previousSlot !== null,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearRemotePresentationOwner();
    this.mixer.stopAllAction();
    for (const clip of this.clonedClips) this.mixer.uncacheClip(clip);
    this.actionLanes.clear();
    this.clonedClips.clear();
    this.activeSlot = null;
    this.previousSlot = null;
    this.blend = null;
  }

  private transitionToDance(event: CharacterDanceEvent) {
    const kind: ActionKind = event.isFinish ? "finish" : "dance";
    const clipName = event.isFinish
      ? this.selectFinalClipName(event)
      : CHARACTER_CLIP_MAP[event.choreographyId];
    const slot = this.createSlot(
      clipName,
      kind,
      event.actionStartSongTimeMs,
      event.eventId,
    );
    if (!slot) return false;
    this.mode = "dance";
    this.beginBlend(slot, event.actionStartSongTimeMs);
    return true;
  }

  private selectFinalClipName(event: CharacterDanceEvent) {
    if (this.finalClipNames.length === 0) return CHARACTER_CLIP_MAP[event.choreographyId];
    const stableKey = (event.presentationVariantKey ?? event.absoluteTurn) >>> 0;
    return this.finalClipNames[stableKey % this.finalClipNames.length];
  }

  private transitionToMiss(event: Extract<CharacterPresentationEvent, { kind: "fail" }>) {
    const slot = this.createFirstAvailableSlot(
      MISS_CLIP_CANDIDATES,
      "miss",
      event.actionStartSongTimeMs,
      event.eventId,
    );
    if (!slot) {
      this.transitionToIdle(event.actionStartSongTimeMs);
      return false;
    }
    this.mode = "miss";
    this.beginBlend(slot, event.actionStartSongTimeMs);
    return true;
  }

  private transitionToIdle(startSongTimeMs: number, initialLocalTimeSeconds = 0) {
    this.clearRemotePresentationOwner();
    if (this.activeSlot?.kind === "idle" && !this.previousSlot) return true;
    const slot = this.createFirstAvailableSlot(
      IDLE_CLIP_CANDIDATES,
      "idle",
      null,
      null,
      initialLocalTimeSeconds,
    );
    if (!slot) {
      this.stopSlot(this.previousSlot);
      this.stopSlot(this.activeSlot);
      this.previousSlot = null;
      this.activeSlot = null;
      this.blend = null;
      this.mode = "idle";
      return false;
    }
    this.mode = "idle";
    this.beginBlend(slot, startSongTimeMs);
    return true;
  }

  private clearRemotePresentationOwner() {
    this.remoteActionFence = null;
    this.unpaintedRemoteSlot = null;
  }

  private installIdleImmediately() {
    this.clearRemotePresentationOwner();
    this.stopSlot(this.previousSlot);
    this.stopSlot(this.activeSlot);
    this.previousSlot = null;
    this.activeSlot = null;
    this.blend = null;
    this.mode = "idle";
    const slot = this.createFirstAvailableSlot(IDLE_CLIP_CANDIDATES, "idle", null, null);
    this.activeSlot = slot;
    if (slot) this.setSlotWeight(slot, 1);
  }

  private beginBlend(nextSlot: ActionSlot, startSongTimeMs: number) {
    // A successfully installed successor supersedes the exact remote owner.
    this.clearRemotePresentationOwner();
    this.stopSlot(this.previousSlot);
    this.previousSlot = this.activeSlot;
    this.activeSlot = nextSlot;
    if (!this.previousSlot) {
      this.blend = null;
      this.setSlotWeight(nextSlot, 1);
      return;
    }
    this.setSlotWeight(this.previousSlot, 1);
    this.setSlotWeight(nextSlot, 0);
    this.blend = {
      startSongTimeMs,
      durationMs: DANCE_BLEND_DURATION_MS,
      progress: 0,
    };
  }

  private finishBlend() {
    this.stopSlot(this.previousSlot);
    this.previousSlot = null;
    this.blend = null;
    if (this.activeSlot) this.setSlotWeight(this.activeSlot, 1);
  }

  private updateSlotTime(slot: ActionSlot, deltaSeconds: number, songTimeMs: number) {
    if (slot.actionStartSongTimeMs !== null) {
      const elapsedSeconds = Math.max(0, songTimeMs - slot.actionStartSongTimeMs) / 1000;
      slot.clipTimeSeconds = slot.kind === "dance"
        ? deriveLoopedClipTimeSeconds(songTimeMs, slot.actionStartSongTimeMs, slot.clip.duration)
        : Math.min(elapsedSeconds, slot.clip.duration);
    } else {
      slot.localTimeSeconds += deltaSeconds;
      slot.clipTimeSeconds = slot.clip.duration > 0
        ? slot.localTimeSeconds % slot.clip.duration
        : 0;
    }
    slot.action.time = slot.clipTimeSeconds;
  }

  private createFirstAvailableSlot(
    clipNames: readonly string[],
    kind: ActionKind,
    actionStartSongTimeMs: number | null,
    eventId: number | null,
    localTimeSeconds = 0,
  ) {
    for (const clipName of clipNames) {
      const slot = this.createSlot(clipName, kind, actionStartSongTimeMs, eventId, localTimeSeconds);
      if (slot) return slot;
    }
    return null;
  }

  private createSlot(
    clipName: string,
    kind: ActionKind,
    actionStartSongTimeMs: number | null,
    eventId: number | null,
    localTimeSeconds = 0,
  ): ActionSlot | null {
    const action = this.actionFor(clipName);
    if (!action) return null;
    const clip = action.getClip();
    const oneShot = kind === "miss" || kind === "finish";
    action.reset();
    action.enabled = true;
    action.paused = true;
    action.clampWhenFinished = oneShot;
    action.setLoop(oneShot ? THREE.LoopOnce : THREE.LoopRepeat, oneShot ? 1 : Infinity);
    action.setEffectiveTimeScale(1);
    action.setEffectiveWeight(0);
    action.play();
    return {
      action,
      clip,
      clipName,
      kind,
      eventId,
      actionStartSongTimeMs,
      localTimeSeconds,
      clipTimeSeconds: 0,
      weight: 0,
    };
  }

  private actionFor(clipName: string) {
    const clipKey = clipName.toLowerCase();
    const sourceClip = this.clipsByName.get(clipKey);
    if (!sourceClip) return null;

    const excluded = new Set([
      this.activeSlot?.action,
      this.previousSlot?.action,
    ].filter((action): action is THREE.AnimationAction => Boolean(action)));
    const lanes = this.actionLanes.get(clipKey) ?? [];
    const available = lanes.find((action) => !excluded.has(action));
    if (available) return available;

    const clip = lanes.length === 0 ? sourceClip : sourceClip.clone();
    if (clip !== sourceClip) this.clonedClips.add(clip);
    const action = this.mixer.clipAction(clip);
    lanes.push(action);
    this.actionLanes.set(clipKey, lanes);
    return action;
  }

  private setSlotWeight(slot: ActionSlot, weight: number) {
    slot.weight = THREE.MathUtils.clamp(weight, 0, 1);
    slot.action.enabled = slot.weight > 0;
    slot.action.setEffectiveWeight(slot.weight);
  }

  private stopSlot(slot: ActionSlot | null) {
    if (!slot) return;
    slot.action.stop();
    slot.weight = 0;
  }
}
