import * as T from "three";
import { M3_GAMEPLAY_BONE_PAIRS } from "@/components/character/m3-gameplay-retarget";
import { bone } from "./pipelines";
import type { Key, Phrase } from "./phrase-types";
import { stabilizeLeg } from "./stance";
import { anchorPlacement, ease } from "./stage-anchor";

const UP = new T.Vector3(0,1,0);
const rad = T.MathUtils.degToRad;
const ZERO = [0,0,0] as const;
const ARMS = [4,6,12,4,6,12] as const;
const LEFT = [.13,0,0] as const, RIGHT = [-.13,0,0] as const;
const position = (o:T.Object3D) => o.getWorldPosition(new T.Vector3());
const world = (o:T.Object3D) => o.getWorldQuaternion(new T.Quaternion());

export function samplePhrase(keys: readonly Key[], beat: number) {
  let i = keys.findIndex((key,j) => j > 0 && beat <= key.b);
  if (i < 1) i = keys.length - 1;
  const a = keys[i-1], b = keys[i];
  const t = ease(T.MathUtils.clamp((beat-a.b)/(b.b-a.b),0,1));
  const lerp = (from: readonly number[], to: readonly number[]) => from.map((n,j)=>T.MathUtils.lerp(n,to[j],t));
  return { root:lerp(a.root??ZERO,b.root??ZERO), l:lerp(a.l??LEFT,b.l??LEFT),
    r:lerp(a.r??RIGHT,b.r??RIGHT), torso:lerp(a.torso??ZERO,b.torso??ZERO),
    arms:lerp(a.arms??ARMS,b.arms??ARMS), yaw:T.MathUtils.lerp(a.yaw??0,b.yaw??0,t) };
}

const setWorld = (o:T.Bone, q:T.Quaternion) => {
  o.quaternion.copy(world(o.parent!).invert().multiply(q)).normalize();
  o.updateWorldMatrix(false,true);
};
const aim = (o:T.Bone, child:T.Bone, direction:T.Vector3) => {
  const actual = position(child).sub(position(o)).normalize();
  const q = new T.Quaternion().setFromUnitVectors(actual,direction.normalize());
  setWorld(o,world(o).premultiply(q));
};

/** Bake original stage-space keys onto the actual M3 bind skeleton.
 * The whole-skeleton pose is restored after baking. One hips position track
 * owns translation. Foot targets are measured in stage space, not tied to hips. */
export function createPhraseBaker(target:T.Skeleton, root:T.Group, floor:number) {
  const joints = M3_GAMEPLAY_BONE_PAIRS.map(([,id])=>bone(target,id));
  const hips = joints[0], rigParent = hips.parent!;
  const saved = target.bones.map(b=>({ p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone() }));
  target.pose();
  root.updateMatrixWorld(true);
  const bind = joints.map(b=>b.quaternion.clone());
  const hipsOrigin = position(hips);
  const parentInverse=rigParent.matrixWorld.clone().invert();
  const right = position(joints[7]).sub(position(joints[11])).setY(0).normalize(); // anatomical left at +X
  const front = right.clone().cross(UP).normalize();
  const chains = [joints.slice(14,17),joints.slice(18,21)];
  const ankles = chains.map(chain=>({ q:world(chain[2]), y:position(chain[2]).y - floor }));
  const restore = () => {
    saved.forEach(({p,q,s},i)=>{ const b=target.bones[i]; b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); });
    root.updateMatrixWorld(true);
  };
  return { bindRotation:bind[0], restore, bake(id:string, phrase:Phrase) {
    const keys=phrase.keys;
    if (keys[0]?.b!==0 || keys.at(-1)?.b!==4 || keys.some((k,i)=>i>0 && k.b<=keys[i-1].b)) {
      throw Error("Unordered phrase "+id);
    }
    const samples = 96;
    const times = Float32Array.from({length:samples+1},(_,i)=>i*2/samples);
    const hTrack=new Float32Array(times.length*3);
    const tracks=joints.map(()=>new Float32Array(times.length*4));
    const poses=Array.from(times,t=>samplePhrase(keys,t*2));
    const path=anchorPlacement(poses.map(p=>({ x:p.root[0],z:p.root[1],yaw:rad(p.yaw) })));
    for (let i=0;i<times.length;i++) {
      const pose=poses[i];
      joints.forEach((b,j)=>b.quaternion.copy(bind[j]));
      const turn=new T.Quaternion().setFromAxisAngle(UP,path[i].yaw);
      const forward=front.clone().applyQuaternion(turn), side=right.clone().applyQuaternion(turn);
      const {x,z}=path[i], lift=pose.root[2];
      hips.position.copy(hipsOrigin.clone().addScaledVector(right,x).addScaledVector(front,z)
        .addScaledVector(UP,lift-.065).applyMatrix4(parentInverse));
      root.updateMatrixWorld(true);
      setWorld(hips,world(hips).premultiply(turn));
      const [lean,roll,twist]=pose.torso;
      const q = new T.Quaternion().setFromAxisAngle(side,rad(lean))
        .multiply(new T.Quaternion().setFromAxisAngle(forward,rad(roll)))
        .multiply(new T.Quaternion().setFromAxisAngle(UP,rad(twist)));
      setWorld(joints[2],world(joints[2]).premultiply(q));
      for (const n of [0,1]) {
        const [thigh,knee,foot]=chains[n];
        const plant=n===0?pose.l:pose.r;
        const goal=hipsOrigin.clone().setY(floor+ankles[n].y+plant[2])
          .addScaledVector(right,plant[0]).addScaledVector(front,plant[1]);
        // In bind space the M3 knee pole can point inward. Choose a stable
        // anatomical outward/forward knee plane rather than bending toward
        // the centre line when both feet are deliberately planted apart.
        const pole=forward.clone().addScaledVector(side,n===0 ? .52 : -.52);
        stabilizeLeg(thigh,knee,foot,goal.sub(position(foot)),pole);
        setWorld(foot,ankles[n].q.clone().premultiply(turn));
        const [upper,fore,hand]=joints.slice(n===0?7:11,n===0?10:14);
        const [liftDeg,sweep,bend]=pose.arms.slice(n*3,n*3+3);
        const lateral=side.clone().multiplyScalar(n===0?1:-1);
        const raise=rad(liftDeg), across=rad(sweep);
        const horizontal=lateral.clone().multiplyScalar(Math.cos(across)).addScaledVector(forward,Math.sin(across));
        const elbow=horizontal.multiplyScalar(Math.sin(raise)).addScaledVector(UP,-Math.cos(raise)).normalize();
        aim(upper,fore,elbow.clone());
        const fold=forward.clone().addScaledVector(UP,.48).addScaledVector(lateral,-.42);
        fold.addScaledVector(elbow,-fold.dot(elbow)).normalize();
        const wrist=elbow.multiplyScalar(Math.cos(rad(bend))).addScaledVector(fold,Math.sin(rad(bend)));
        aim(fore,hand,wrist);
      }
      hips.position.toArray(hTrack,i*3);
      joints.forEach((b,j)=>{
        const q=b.quaternion.clone();
        if(i>0 && q.dot(new T.Quaternion().fromArray(tracks[j],(i-1)*4))<0) q.set(-q.x,-q.y,-q.z,-q.w);
        q.toArray(tracks[j],i*4);
      });
    }
    return new T.AnimationClip(id,2,[
      new T.VectorKeyframeTrack(hips.uuid+".position",times,hTrack),
      ...joints.map((b,j)=>new T.QuaternionKeyframeTrack(b.uuid+".quaternion",times,tracks[j])),
    ]);
  } };
}
