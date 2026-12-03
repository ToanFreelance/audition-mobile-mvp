import * as T from "three";
import { BVHLoader } from "three/examples/jsm/loaders/BVHLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { HUMAN_CHARACTER_ASSET_URL, loadHumanAnimationLibrary } from "@/components/character/human-animation-library";
import { applyPublishedDanceRelease, loadPublishedDanceRelease } from "@/components/character/published-animation-library";
import { M3_GAMEPLAY_BONE_PAIRS, retargetQuaterniusToM3 } from "@/components/character/m3-gameplay-retarget";
import { disposeObjectResources } from "@/components/character/CharacterActor";
import { CMU_PIN, PHASES, WINDOWS, type Phase, type Pipeline } from "./fixtures";

type Clips = Record<Phase, T.AnimationClip>;
const AXIS = new T.Vector3(0, 1, 0);
// CMU's zero-length hip/neck helpers remain in the hierarchy; transfer their rotation
// in world space via their mapped descendants. Track aliases are local to the fixture.
const CMU_ROLES = [
  "Hips", "LowerBack", "Spine", "Spine1", "Neck1", "Head",
  "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
  "RightShoulder", "RightArm", "RightForeArm", "RightHand",
  "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
  "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
] as const;

export function bone(skeleton: T.Skeleton, name: string): T.Bone {
  const found = skeleton.bones.filter(b => b.name === name || b.name === T.PropertyBinding.sanitizeNodeName(name));
  if (found.length !== 1) throw Error("Missing or ambiguous anatomical role: " + name);
  return found[0];
}

const pos = (b: T.Bone) => b.getWorldPosition(new T.Vector3());
const horizontalFacing = (l: T.Bone, r: T.Bone) =>
  pos(l).sub(pos(r)).cross(AXIS).normalize();
const yaw = (v: T.Vector3) => Math.atan2(v.x, v.z);

function legSize(hip: T.Bone, left: T.Bone, right: T.Bone) {
  return (pos(hip).distanceTo(pos(left)) + pos(hip).distanceTo(pos(right))) / 2;
}

export type SoleMarker = { joint: T.Bone; local: T.Vector3 };

export function soleMarkers(target: T.Skeleton, floor: number): SoleMarker[] {
  return ["foot.L", "toes.L", "foot.R", "toes.R"].map(name => {
    const joint = bone(target, name);
    const neutral = pos(joint);
    neutral.y = floor + .006;
    return { joint, local: joint.worldToLocal(neutral) };
  });
}

export function bakeCmuWindow(text: string, phase: Phase, target: T.Skeleton, floor: number) {
  const window = WINDOWS[phase];
  const { skeleton, clip } = new BVHLoader().parse(text);
  if (clip.duration < window.end) throw Error("CMU fixture is shorter than its curated window");
  const rawHips = bone(skeleton, "Hips");
  const srcTrack = clip.tracks.find(t => t.name === "Hips.position");
  if (!srcTrack) throw Error("Missing CMU root translation");
  const sourceRoot = new T.Group();
  sourceRoot.add(rawHips);
  sourceRoot.updateMatrixWorld(true);
  // BVHLoader constructs the Skeleton before updating the bone matrices.
  skeleton.calculateInverses();
  const left = bone(skeleton, "LeftArm");
  const right = bone(skeleton, "RightArm");
  const legs = legSize(rawHips, bone(skeleton, "LeftFoot"), bone(skeleton, "RightFoot"));
  const sourceFacing = yaw(horizontalFacing(left, right));
  const rename = new Map<string, string>(CMU_ROLES.map((name, i) => [name, M3_GAMEPLAY_BONE_PAIRS[i][0]]));
  for (const [from, to] of rename) bone(skeleton, from).name = to;
  const clipAsRoles = new T.AnimationClip(phase, clip.duration, clip.tracks.flatMap(t => {
    const [src, prop] = t.name.split(".");
    if (prop !== "quaternion") return [];
    const copy = t.clone();
    copy.name = (rename.get(src) ?? src) + "." + prop;
    return [copy];
  }));

  const hips = bone(target, "hips");
  const saved = target.bones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()] as const);
  let bindHips!: T.Vector3;
  let bindRotation!: T.Quaternion;
  let parent!: T.Matrix4;
  let scale = 0, targetFacing = 0;
  let points!: SoleMarker[];
  try {
    target.pose();
    hips.updateWorldMatrix(true, true);
    bindHips = hips.position.clone();
    bindRotation = hips.quaternion.clone();
    parent = hips.parent!.matrixWorld.clone();
    points = soleMarkers(target, floor);
    const worldScale = parent.getMaxScaleOnAxis();
    if (!Number.isFinite(worldScale) || worldScale <= 0) throw Error("Invalid M3 bind scale");
    scale = legSize(hips, bone(target, "foot.L"), bone(target, "foot.R")) / legs;
    targetFacing = yaw(horizontalFacing(bone(target, "upper_arm.L"), bone(target, "upper_arm.R")));
  } finally {
    saved.forEach(([p, q, s], i) => {
      target.bones[i].position.copy(p);
      target.bones[i].quaternion.copy(q);
      target.bones[i].scale.copy(s);
    });
    hips.updateWorldMatrix(true, true);
  }
  if (!Number.isFinite(scale) || scale <= 0) throw Error("Invalid CMU/M3 leg scale");

  // Explicit endpoint samples preserve the real endpoint (including a fractional frame).
  const count = Math.ceil((window.end - window.start) * 30);
  const times = Float32Array.from({ length: count + 1 }, (_, i) =>
    (window.end - window.start) * i / count);
  const sliced = new T.AnimationClip(phase, window.end - window.start, clipAsRoles.tracks.map(track => {
    const it = new T.QuaternionLinearInterpolant(track.times, track.values, 4);
    const values = new Float32Array(times.length * 4);
    times.forEach((at, i) => values.set(it.evaluate(window.start + at), i * 4));
    return new T.QuaternionKeyframeTrack(track.name, times, values);
  }));
  const { clips, report } = retargetQuaterniusToM3(sourceRoot, skeleton, target, [sliced]);
  const output = clips[0];
  const rootIt = new T.LinearInterpolant(srcTrack.times, srcTrack.values, 3);
  const initial = new T.Vector3().fromArray(rootIt.evaluate(window.start));
  // Translate once at the pelvis. Wrapper/world origin stays fixed. Use anatomical
  // scale and source-vs-target facing, not centimeters or BVH absolute position.
  const values = new Float32Array(times.length * 3);
  const inv = parent.clone().invert();
  const bindWorld = bindHips.clone().applyMatrix4(parent);
  // Source hips Y is a floor-relative channel (no offset in these four fixtures).
  // Preserve authored pelvis height against that floor rather than stacking it on M3 bind Y.
  // Ratio of bind legs converts displacement; scaled difference vs CMU bind legs
  // retains meaningful crouch/vertical changes before any small shared ground calibration.
  const sourceGroundHip = (Math.abs(bone(skeleton, "foot_l").getWorldPosition(new T.Vector3()).y)
    + Math.abs(bone(skeleton, "foot_r").getWorldPosition(new T.Vector3()).y)) / 2;
  times.forEach((at, i) => {
    const sample = new T.Vector3().fromArray(rootIt.evaluate(window.start + at));
    const heightOffset = (sample.y - sourceGroundHip) * scale;
    sample.sub(initial).multiplyScalar(scale).applyAxisAngle(AXIS, targetFacing - sourceFacing);
    sample.y = heightOffset;
    sample.add(bindWorld).applyMatrix4(inv).toArray(values, i * 3);
  });
  // CMU's rest thighs/shins angle outward while M3's are almost vertical.
  // A bind-relative quaternion alone can invert the lateral stride and cross
  // the knees in an otherwise uncrossed authored stance. Preserve its twist
  // prior, but fit the arm/leg swing to the actual authored segment direction.
  const limbRoles = [7, 8, 11, 12, 14, 15, 16, 18, 19, 20];
  const limbs = limbRoles.map(index => {
    const [srcFrom, dstFrom] = M3_GAMEPLAY_BONE_PAIRS[index];
    const [srcTo, dstTo] = M3_GAMEPLAY_BONE_PAIRS[index + 1];
    const from = bone(target, dstFrom);
    const to = bone(target, dstTo);
    return { from, to, srcFrom: bone(skeleton, srcFrom), srcTo: bone(skeleton, srcTo),
      quats: new Float32Array(times.length * 4), directions: [] as T.Vector3[] };
  });
  const sourceLegs = ["foot_l", "ball_l", "foot_r", "ball_r"].map(name => bone(skeleton, name));
  const sourcePosition = srcTrack.clone();
  sourcePosition.name = rawHips.name + ".position";
  const sourceProbe = new T.AnimationClip(phase, clip.duration, [...clipAsRoles.tracks, sourcePosition]);
  const sourceMixer = new T.AnimationMixer(sourceRoot);
  const sourceAction = sourceMixer.clipAction(sourceProbe).setLoop(T.LoopOnce, 1);
  sourceAction.clampWhenFinished = true;
  sourceAction.play();
  const sourceLow = times.map(at => {
    sourceMixer.setTime(window.start + at);
    sourceRoot.updateMatrixWorld(true);
    for (const limb of limbs) {
      limb.directions.push(pos(limb.srcTo).sub(pos(limb.srcFrom)).normalize()
        .applyAxisAngle(AXIS, targetFacing - sourceFacing));
    }
    return Math.min(...sourceLegs.map(joint => pos(joint).y));
  });
  sourceMixer.stopAllAction();
  sourceMixer.uncacheRoot(sourceRoot);
  const sourceFloor = Math.min(...sourceLow);
  const pelvisTrack = new T.VectorKeyframeTrack(hips.uuid + ".position", times, values);
  output.tracks.push(pelvisTrack);
  let targetRoot: T.Object3D = hips;
  while (targetRoot.parent && (targetRoot.parent as T.Scene).isScene !== true) targetRoot = targetRoot.parent;
  const probe = new T.AnimationMixer(targetRoot);
  const action = probe.clipAction(output).setLoop(T.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const grounded = (pelvisTrack.values as Float32Array).slice();
  try {
    // Solve a single vertical offset from retargeted heel/toe landmarks to the
    // source's floor-relative lower foot. Preserve lift; do not lock XZ or hide slip.
    times.forEach((at, i) => {
      probe.setTime(at);
      targetRoot.updateMatrixWorld(true);
      for (const limb of limbs) {
        const now = pos(limb.to).sub(pos(limb.from)).normalize();
        const swing = new T.Quaternion().setFromUnitVectors(now, limb.directions[i]);
        const world = limb.from.getWorldQuaternion(new T.Quaternion()).premultiply(swing);
        const parentWorld = limb.from.parent!.getWorldQuaternion(new T.Quaternion());
        limb.from.quaternion.copy(parentWorld.invert().multiply(world).normalize());
        if (i > 0 && limb.from.quaternion.dot(new T.Quaternion().fromArray(limb.quats, (i - 1) * 4)) < 0) {
          const q = limb.from.quaternion;
          q.set(-q.x, -q.y, -q.z, -q.w);
        }
        limb.from.quaternion.toArray(limb.quats, i * 4);
        limb.from.updateWorldMatrix(false, true);
      }
      const low = Math.min(...points.map(p => p.joint.localToWorld(p.local.clone()).y));
      const desired = floor + .006 + (sourceLow[i] - sourceFloor) * scale;
      const corrected = new T.Vector3().fromArray(pelvisTrack.values, i * 3).applyMatrix4(parent);
      corrected.y += desired - low;
      corrected.applyMatrix4(inv).toArray(grounded, i * 3);
    });
  } finally {
    probe.stopAllAction();
    probe.uncacheRoot(targetRoot);
    saved.forEach(([p, q, s], i) => {
      target.bones[i].position.copy(p);
      target.bones[i].quaternion.copy(q);
      target.bones[i].scale.copy(s);
    });
    targetRoot.updateMatrixWorld(true);
  }
  for (const limb of limbs) {
    const track = output.tracks.find(t => t.name === limb.from.uuid + ".quaternion")!;
    // The anatomical swing sampler uses the same endpoint-inclusive time grid
    // as the clearance solver and does not assume the gameplay baker's grid.
    output.tracks[output.tracks.indexOf(track)] = new T.QuaternionKeyframeTrack(
      track.name, times, limb.quats);
  }
  pelvisTrack.values = grounded;
  return { clip: output, bindRotation, mapped: report.boneTrackCount };
}

export async function loadPipeline(mode: Pipeline, target: T.Skeleton, floor: number, signal: AbortSignal) {
  if (mode === "cmu") {
    const entries = await Promise.all(PHASES.map(async phase => {
      const response = await fetch("/api/m3-animation-flow-sandbox/source/" + WINDOWS[phase].id, { signal });
      if (!response.ok || response.headers.get("X-Animation-Source-Pin") !== CMU_PIN) {
        throw Error("Pinned CMU source unavailable: " + WINDOWS[phase].id);
      }
      return [phase, await response.text()] as const;
    }));
    signal.throwIfAborted();
    const clips = {} as Clips;
    let bindRotation = new T.Quaternion();
    for (const [phase, text] of entries) {
      const baked = bakeCmuWindow(text, phase, target, floor);
      clips[phase] = baked.clip;
      bindRotation = baked.bindRotation;
    }
    return { clips, bindRotation, source: "CMU · four pinned V2 windows", mapped: 22 };
  }
  const gltf = await new GLTFLoader().loadAsync(HUMAN_CHARACTER_ASSET_URL);
  try {
    signal.throwIfAborted();
    let src: T.Skeleton | undefined;
    gltf.scene.traverse(node => { if ((node as T.SkinnedMesh).isSkinnedMesh) src ??= (node as T.SkinnedMesh).skeleton; });
    if (!src) throw Error("Quaternius source skeleton missing");
    const published = await loadPublishedDanceRelease(false);
    let mesh: T.SkinnedMesh | undefined;
    gltf.scene.traverse(node => { if ((node as T.SkinnedMesh).isSkinnedMesh) mesh ??= node as T.SkinnedMesh; });
    const library = await loadHumanAnimationLibrary(mesh!, {
      skipLegacyNormalDanceMocap: Boolean(published),
      skipLegacyFinishMocap: Boolean(published?.finalSourceClips.length),
    });
    signal.throwIfAborted();
    const all = published ? applyPublishedDanceRelease(library, published).clips : library;
    const names = ["HumanDance01", "HumanDance02", "HumanFinish", "Idle"];
    const selected = names.map(name => {
      const clip = all.find(c => c.name === name);
      if (!clip) throw Error("Quaternius comparison clip unavailable: " + name);
      return clip;
    });
    const baked = retargetQuaterniusToM3(gltf.scene, src, target, selected);
    return {
      clips: Object.fromEntries(PHASES.map((phase, i) => [phase, baked.clips[i]])) as Clips,
      bindRotation: bone(target, "hips").quaternion.clone(), mapped: baked.report.boneTrackCount,
      source: published ? "Quaternius → M3 · release " + published.info.releaseVersion
        : "Quaternius → M3 · legacy library fallback (not published release)",
    };
  } finally { disposeObjectResources(gltf.scene); }
}
