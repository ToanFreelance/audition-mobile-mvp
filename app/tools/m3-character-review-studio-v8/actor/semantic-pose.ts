import * as T from "three";
import type { M3CharacterAssembler } from "@/components/character/m3-character-assembler";

const names = {
  hips: "hips", spine: "spine", chest: "chest", upperChest: "upper_chest", neck: "neck", head: "head",
  leftShoulder: "shoulder.L", rightShoulder: "shoulder.R",
  leftUpperArm: "upper_arm.L", rightUpperArm: "upper_arm.R",
  leftLowerArm: "lower_arm.L", rightLowerArm: "lower_arm.R", leftHand: "hand.L", rightHand: "hand.R",
  leftUpperLeg: "upper_leg.L", rightUpperLeg: "upper_leg.R",
  leftLowerLeg: "lower_leg.L", rightLowerLeg: "lower_leg.R",
  leftFoot: "foot.L", rightFoot: "foot.R", leftToes: "toes.L", rightToes: "toes.R",
} as const;
const fingers = Object.fromEntries((["left", "right"] as const).flatMap(side => {
  const suffix = side === "left" ? "L" : "R";
  return (["Thumb", "Index", "Middle", "Ring", "Little"] as const).flatMap(finger => {
    const semantics = finger === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"];
    return semantics.map((segment, i) => [
      side + finger + segment,
      finger.toLowerCase() + "." + ["proximal", "intermediate", "distal"][i] + "." + suffix,
    ]);
  });
}));
export type AvatarBone = string;
export type WirePose = { rot?: unknown; hip?: unknown; root?: unknown; poseSpace?: unknown };
type BindJoint = { semantic: AvatarBone; bone: T.Bone; rest: T.Quaternion; world: T.Quaternion;
  basis: T.Quaternion; basisInverse: T.Quaternion; neutral: T.Quaternion };
function boneByName(skeleton: T.Skeleton, raw: string) {
  const clean = T.PropertyBinding.sanitizeNodeName(raw);
  const matches = skeleton.bones.filter(b => b.name === raw || b.name === clean);
  if (matches.length !== 1) throw Error(`M3 bind joint ${raw}: ${matches.length} matches`);
  return matches[0];
}
function valid(v: unknown, n: number): v is number[] {
  return Array.isArray(v) && v.length === n && v.every(x => typeof x === "number" && Number.isFinite(x));
}

export function bindSemanticPose(assembler: M3CharacterAssembler) {
  const skel = assembler.skeleton;
  if (!skel) throw Error("M3 assembler returned no skeleton");
  const neutral = skel.bones.map(b => ({ bone: b, q: b.quaternion.clone(), p: b.position.clone(), s: b.scale.clone() }));
  skel.pose();
  assembler.root.updateWorldMatrix(true, true);
  const pos = (name: string) => boneByName(skel, name).getWorldPosition(new T.Vector3());
  const lateral = pos("upper_arm.L").sub(pos("upper_arm.R")).setY(0).normalize();
  const front = lateral.clone().cross(new T.Vector3(0, 1, 0)).normalize();
  if (lateral.x < .99 || front.z < .99) throw Error("M3 anatomical frame does not match VRM bind axes");
  // Both accepted raw GLTF bind frames are +X anatomical left, +Y up, +Z front.
  // Do not tilt this basis to the eyes/head/hips offset: it must remain metre-true.
  const anatomical = new T.Quaternion();
  const bones: BindJoint[] = (Object.entries({ ...names, ...fingers }) as [AvatarBone, string][]).map(([semantic, name]) => {
    const bone = boneByName(skel, name);
    const world = bone.getWorldQuaternion(new T.Quaternion()).normalize();
    const basis = world.clone().invert().multiply(anatomical);
    return { semantic, bone, world, basis, basisInverse: basis.clone().invert(),
      rest: bone.quaternion.clone(), neutral: neutral.find(b => b.bone === bone)!.q };
  });
  function depth(o: T.Object3D) { let n = 0; while (o.parent) { n++; o = o.parent; } return n; }
  bones.sort((a, b) => depth(a.bone) - depth(b.bone));
  const hip = bones.find(b => b.semantic === "hips")!.bone;
  const hipBind = hip.position.clone();
  const bindHipWorld = hip.getWorldPosition(new T.Vector3());
  // Convert normalized world metres to the raw hips-parent space, including
  // its scale. Motion uses the canonical skeleton once; never move the mesh.
  const parentInverse = hip.parent?.matrixWorld.clone().invert() ?? new T.Matrix4();
  const anatomicalInverse = anatomical.clone().invert();
  for (const { bone, q, p, s } of neutral) { bone.quaternion.copy(q); bone.position.copy(p); bone.scale.copy(s); }
  assembler.root.updateWorldMatrix(true, true);
  const delta = new T.Quaternion(), world = new T.Quaternion(), animatedParent = new T.Quaternion();
  const translation = new T.Vector3(), rootWorld = new T.Vector3(), local = new T.Vector3();
  function apply(frame: WirePose | undefined) {
    const rotations = frame?.rot && typeof frame.rot === "object" ? frame.rot as Record<string, unknown> : undefined;
    for (const b of bones) {
      const q = rotations?.[b.semantic];
      if (!rotations) { b.bone.quaternion.copy(b.neutral); continue; }
      if (!valid(q, 4)) { b.bone.quaternion.copy(b.semantic.includes("Arm") ? b.neutral : b.rest); continue; }
      delta.set(q[0], q[1], q[2], q[3]);
      if (delta.lengthSq() < 1e-12) { b.bone.quaternion.copy(b.rest); continue; }
      delta.normalize();
      if (frame?.poseSpace === "semantic-world-delta") {
        world.copy(anatomical).multiply(delta).multiply(anatomicalInverse).multiply(b.world);
        if (b.bone.parent) {
          b.bone.parent.getWorldQuaternion(animatedParent);
          b.bone.quaternion.copy(animatedParent.invert()).multiply(world).normalize();
        } else b.bone.quaternion.copy(world);
      } else {
        b.bone.quaternion.copy(b.rest).multiply(b.basis).multiply(delta).multiply(b.basisInverse).normalize();
      }
    }
    const h = frame?.hip, r = frame?.root;
    translation.set(0, 0, 0); rootWorld.set(0, 0, 0);
    if (valid(h, 3)) translation.set(h[0], h[1], h[2]);
    if (valid(r, 3)) rootWorld.set(r[0], r[1], r[2]).applyQuaternion(anatomical);
    translation.applyQuaternion(anatomical).add(rootWorld);
    if (translation.lengthSq() < 1e-18) hip.position.copy(hipBind);
    else hip.position.copy(local.copy(bindHipWorld).add(translation).applyMatrix4(parentInverse));
    assembler.root.updateWorldMatrix(true, true);
    return rootWorld;
  }
  return { bones, front, apply };
}
