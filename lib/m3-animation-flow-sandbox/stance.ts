import * as T from "three";

export type FootSample = { toe: T.Vector3; heel: T.Vector3 };
export const smoothstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
const speed = (a: T.Vector3, b: T.Vector3, dt: number) =>
  a.distanceTo(b) / dt;

/** Classify full supports only, from source motion in scale-normalized meters.
 * Both landmarks must be slow: a grounded heel-toe pivot is not a full plant.
 * Reject short contacts and taper offline at both edges (including clip seams). */
export function plantWeights(times: ArrayLike<number>, feet: readonly FootSample[], floor: number) {
  const weights = new Float32Array(feet.length);
  if (feet.length < 2 || feet.length !== times.length) return weights;
  const still = feet.map(({ toe, heel }, i) => {
    const before = Math.max(0, i - 1);
    const after = Math.min(feet.length - 1, i + 1);
    const dt = times[after] - times[before];
    return dt > 0 && Math.abs(toe.y - floor) <= .047 &&
      speed(feet[before].toe, toe, i > 0 ? times[i] - times[before] : dt) < .18 &&
      speed(toe, feet[after].toe, i < after ? times[after] - times[i] : dt) < .18 &&
      speed(feet[before].heel, heel, i > 0 ? times[i] - times[before] : dt) < .25 &&
      speed(heel, feet[after].heel, i < after ? times[after] - times[i] : dt) < .25;
  });
  for (let first = 0; first < still.length;) {
    if (!still[first]) { first++; continue; }
    let last = first;
    while (still[last + 1]) last++;
    if (times[last] - times[first] >= .135) {
      for (let i = first; i <= last; i++) {
        weights[i] = smoothstep(Math.min(times[i] - times[first], times[last] - times[i]) / .075);
      }
    }
    first = last + 1;
  }
  return weights;
}

/** Two-bone world-space solution. Length and natural knee plane are conserved;
 * clamp near straight extension to avoid flipping the knee pole. */
export function kneeTarget(hip: T.Vector3, knee: T.Vector3, ankle: T.Vector3, goal: T.Vector3, poleDirection?: T.Vector3) {
  const upper = hip.distanceTo(knee), lower = knee.distanceTo(ankle);
  const axis = goal.clone().sub(hip);
  if (axis.lengthSq() < 1e-10) axis.copy(ankle).sub(hip);
  if (axis.lengthSq() < 1e-10 || Math.min(upper, lower) < 1e-5) return { knee: knee.clone(), ankle: ankle.clone() };
  const d = T.MathUtils.clamp(axis.length(), Math.abs(upper - lower) + 1e-5, upper + lower - 1e-5);
  axis.normalize();
  const along = (upper * upper - lower * lower + d * d) / (2 * d);
  const pole = poleDirection?.clone() ?? knee.clone().sub(hip);
  pole.addScaledVector(axis, -pole.dot(axis));
  if (pole.lengthSq() < 1e-9) return { knee: knee.clone(), ankle: ankle.clone() };
  pole.normalize();
  return {
    knee: hip.clone().addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along))),
    ankle: hip.clone().addScaledVector(axis, d),
  };
}

export const worldPosition = (bone: T.Bone) => bone.getWorldPosition(new T.Vector3());

function setWorldRotation(bone: T.Bone, rotation: T.Quaternion) {
  const parent = bone.parent?.getWorldQuaternion(new T.Quaternion()) ?? new T.Quaternion();
  bone.quaternion.copy(parent.invert().multiply(rotation)).normalize();
  bone.updateWorldMatrix(false, true);
}

function aim(bone: T.Bone, child: T.Bone, goal: T.Vector3) {
  const start = worldPosition(bone);
  const direction = worldPosition(child).sub(start).normalize();
  const wanted = goal.clone().sub(start).normalize();
  if (direction.lengthSq() < .99 || wanted.lengthSq() < .99) return;
  const swing = new T.Quaternion().setFromUnitVectors(direction, wanted);
  setWorldRotation(bone, bone.getWorldQuaternion(new T.Quaternion()).premultiply(swing));
}

export function stabilizeLeg(thigh: T.Bone, shin: T.Bone, foot: T.Bone, offset: T.Vector3, poleDirection?: T.Vector3) {
  const h = worldPosition(thigh), k = worldPosition(shin), a = worldPosition(foot);
  const { knee, ankle } = kneeTarget(h, k, a, a.clone().add(offset), poleDirection);
  const footRotation = foot.getWorldQuaternion(new T.Quaternion());
  aim(thigh, shin, knee);
  aim(shin, foot, ankle);
  setWorldRotation(foot, footRotation);
}
