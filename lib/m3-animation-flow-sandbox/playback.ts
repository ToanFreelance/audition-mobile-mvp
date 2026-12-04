import * as T from "three";
import type { Phase, Pipeline } from "./fixtures";
import { SONG, STUDIO_CUES, readSong, type StudioId } from "./studio";
import type { SoleMarker } from "./pipelines";

const UP = new T.Vector3(0, 1, 0);
export const shortestTurn = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));
const durationRate = (bpm: number) => bpm / 120;
export type Snapshot = {
  phase: string; previous: string | null; blend: number; progress: number; auto: boolean; recovering: boolean;
  x: number; z: number; pelvis: number; yaw: number; feet: Foot[];
};
type Foot = { x: number; y: number; z: number; contact: boolean; slip: number };
type Layer = { action: T.AnimationAction; clip: T.AnimationClip; phase: string; age: number; rate: number };

export class SandboxPlayback {
  private readonly mixer: T.AnimationMixer;
  private active: Layer | null = null;
  private outgoing: Layer | null = null;
  private fadeMs = 1;
  private fadeAge = 0;
  private next: Phase[] = [];
  private recovering = false;
  private songIndex = -1;
  private songTime = 0;
  private footPrev: T.Vector3[] | null = null;
  private plant: (T.Vector3 | null)[] = [null, null];
  private readonly parent: T.Matrix4;
  private readonly parentInverse: T.Matrix4;
  private readonly parentRotation: T.Quaternion;
  private readonly forward: T.Vector3;
  private readonly anchor: T.Vector3;

  constructor(private root: T.Group, private hips: T.Bone, private soles: SoleMarker[],
    private readonly clips: Record<string, T.AnimationClip>, private readonly bindRotation: T.Quaternion,
    private readonly mode: Pipeline, private readonly floor: number, anatomicalForward: T.Vector3) {
    this.mixer = new T.AnimationMixer(root);
    root.updateMatrixWorld(true);
    this.parent = hips.parent!.matrixWorld.clone();
    this.parentInverse = this.parent.clone().invert();
    this.parentRotation = hips.parent!.getWorldQuaternion(new T.Quaternion());
    this.forward = anatomicalForward.normalize();
    this.anchor = hips.getWorldPosition(new T.Vector3());
    this.enter("REST", 0);
    this.active!.age = this.active!.clip.duration;
    this.advance(0, 120, .35);
  }

  private worldYaw(local: T.Quaternion) {
    const delta = this.parentRotation.clone()
      .multiply(local).multiply(this.bindRotation.clone().invert()).multiply(this.parentRotation.clone().invert());
    const look = this.forward.clone().applyQuaternion(delta);
    return Math.atan2(look.x, look.z);
  }

  private place(phase: string, first: boolean) {
    const clip = this.clips[phase].clone();
    if (this.mode === "quaternius") return clip;
    const position = clip.tracks.find(t => t.name === this.hips.uuid + ".position")!;
    const rotation = clip.tracks.find(t => t.name === this.hips.uuid + ".quaternion")!;
    const entry = new T.Vector3().fromArray(position.values, first ? position.values.length - 3 : 0).applyMatrix4(this.parent);
    const to = first ? this.anchor : this.hips.getWorldPosition(new T.Vector3());
    const turn = shortestTurn(this.worldYaw(first ? this.bindRotation : this.hips.quaternion) -
      this.worldYaw(new T.Quaternion().fromArray(rotation.values, first ? rotation.values.length - 4 : 0)));
    const shift = new T.Quaternion().setFromAxisAngle(UP, turn);
    const local = this.parentRotation.clone().invert().multiply(shift).multiply(this.parentRotation);
    for (let i = 0; i < position.values.length; i += 3) {
      const point = new T.Vector3().fromArray(position.values, i).applyMatrix4(this.parent);
      const y = point.y;
      point.sub(entry).applyQuaternion(shift).add(to);
      point.y = y; // No accumulating vertical placement offset.
      point.applyMatrix4(this.parentInverse).toArray(position.values, i);
    }
    for (let i = 0; i < rotation.values.length; i += 4) {
      new T.Quaternion().fromArray(rotation.values, i).premultiply(local).normalize()
        .toArray(rotation.values, i);
    }
    return clip;
  }

  private enter(phase: string, fadeSeconds: number, rate = 1) {
    // Old actions are retired before allocating the next one; never 3 active layers.
    this.release(this.outgoing);
    this.outgoing = this.active;
    const clip = this.place(phase, !this.active);
    const action = this.mixer.clipAction(clip).setLoop(T.LoopOnce, 1);
    action.play().paused = true; // Absolute local samples; only the caller supplies elapsed WebAudio.
    this.active = { action, phase, age: 0, clip, rate };
    this.fadeMs = fadeSeconds * 1000;
    this.fadeAge = 0;
  }

  private release(layer: Layer | null) {
    if (!layer) return;
    layer.action.stop();
    this.mixer.uncacheClip(layer.clip);
  }

  request(kind: "dance" | "finish" | "auto", bpm: number, fadeBeats: number) {
    if (this.songIndex >= 0 || this.outgoing || this.active?.phase === "Finish" || this.recovering) return false;
    this.next = kind === "auto" ? ["Dance B", "Finish"] : [];
    const phase = kind === "finish" ? "Finish" :
      kind === "auto" || this.active?.phase !== "Dance A" ? "Dance A" : "Dance B";
    this.enter(phase, fadeBeats * 60 / bpm);
    return true;
  }

  /** Predict the fixed shot from baked tracks without touching mixer state. */
  songTravel() {
    const path = [new T.Vector3()];
    let position = new T.Vector3();
    let heading = 0;
    for (const cue of STUDIO_CUES) {
      if (cue.id === "Ready") continue;
      const clip = this.clips[cue.id];
      const motion = clip.tracks.find(t => t.name === this.hips.uuid + ".position")!;
      const rotation = clip.tracks.find(t => t.name === this.hips.uuid + ".quaternion")!;
      const first = new T.Vector3().fromArray(motion.values).applyMatrix4(this.parent);
      const turn = shortestTurn(heading - this.worldYaw(new T.Quaternion().fromArray(rotation.values)));
      const clipStart = position;
      for (let i = 0; i < motion.values.length; i += 3) {
        position = new T.Vector3().fromArray(motion.values, i).applyMatrix4(this.parent)
          .sub(first).applyAxisAngle(UP, turn).add(clipStart);
        position.y = 0;
        path.push(position);
      }
      heading = this.worldYaw(new T.Quaternion().fromArray(rotation.values, rotation.values.length - 4)) + turn;
    }
    return path;
  }

  beginSong() {
    this.release(this.outgoing);
    this.release(this.active);
    this.outgoing = this.active = null;
    this.footPrev = null;
    this.plant = [null, null];
    this.next = [];
    this.recovering = false;
    this.songIndex = 0;
    this.songTime = 0;
    this.enter("Ready", 0);
    this.active!.age = this.active!.clip.duration;
    this.advance(0, SONG.bpm, .5);
  }

  advanceSong(timeMs: number, fadeBeats: number) {
    const song = readSong(Math.max(timeMs, this.songTime));
    // Consume boundaries in order on a delayed frame, using audio time only.
    // No unbounded per-frame catchup, no restarting or adding global turns.
    while (this.songIndex < song.cueIndex) {
      const cue = STUDIO_CUES[this.songIndex + 1];
      this.advance((cue.startMs - this.songTime) / 1000, SONG.bpm, fadeBeats);
      this.songTime = cue.startMs;
      this.songIndex++;
      const id: StudioId = cue.id;
      const rate = id === "REST" ? 1 : this.clips[id].duration / ((cue.endMs - cue.startMs) / 1000);
      this.enter(id, fadeBeats * 60 / SONG.bpm, rate);
    }
    const result = this.advance((song.time - this.songTime) / 1000, SONG.bpm, fadeBeats);
    this.songTime = song.time;
    return result;
  }

  advance(seconds: number, bpm: number, fadeBeats: number): Snapshot {
    this.fadeAge += seconds * 1000;
    const phase = this.active!.phase;
    const layer = this.active!;
    layer.age += seconds * durationRate(bpm) * layer.rate;
    if (this.outgoing) this.outgoing.age += seconds * durationRate(bpm) * this.outgoing.rate;
    const t = this.outgoing && this.fadeMs > 0 ? Math.min(1, this.fadeAge / this.fadeMs) : 1;
    const blend = t * t * (3 - 2*t);
    layer.action.time = Math.min(layer.clip.duration, layer.age);
    layer.action.setEffectiveWeight(blend);
    if (this.outgoing) {
      this.outgoing.action.time = Math.min(this.outgoing.clip.duration, this.outgoing.age);
      this.outgoing.action.setEffectiveWeight(1 - blend);
      if (t === 1) { this.release(this.outgoing); this.outgoing = null; }
    }
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    const root = this.hips.getWorldPosition(new T.Vector3());
    const markers = this.soles.map(marker => marker.joint.localToWorld(marker.local.clone()));
    const footPoints = [markers[1], markers[3]];
    const feet = footPoints.map((point, i) => {
      const previous = this.footPrev?.[i];
      const displacement = previous ? Math.hypot(point.x - previous.x, point.z - previous.z) : 0;
      const speed = seconds > 0 ? displacement / seconds : 0;
      const y = Math.min(point.y, markers[i * 2].y) - this.floor;
      const contact = y <= .075 && y >= -.035 && speed < .35;
      if (!contact) this.plant[i] = null;
      else if (!this.plant[i]) this.plant[i] = point;
      const plant = this.plant[i];
      return { x: point.x, y, z: point.z, contact, slip: plant ? Math.hypot(point.x - plant.x, point.z - plant.z) : 0 };
    });
    this.footPrev = footPoints;
    const snap = { phase, previous: this.outgoing?.phase ?? null, blend,
      progress: Math.min(1, layer.age / layer.clip.duration), auto: this.next.length > 0, recovering: this.recovering && layer.age < layer.clip.duration,
      x: root.x - this.anchor.x, z: root.z - this.anchor.z,
      pelvis: root.y - this.floor, yaw: this.worldYaw(this.hips.quaternion), feet };
    if (this.songIndex < 0 && !this.outgoing && snap.progress >= 1) {
      if (phase === "Finish") {
        this.recovering = true;
        this.enter("REST", fadeBeats * 60 / bpm);
      } else if (this.next.length) this.enter(this.next.shift()!, fadeBeats * 60 / bpm);
      else if (phase === "REST") this.recovering = false;
    }
    return snap;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
  }
}
