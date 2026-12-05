export const RIGS=Object.freeze(['drophunter','neurohacker']);
export const STATUS=Object.freeze({ready:'Ready','needs-refinement':'Needs refinement',failed:'Failed','not-exercised':'Not exercised'});
export const PACK_SHA256='2a9bad1b9c0ed3df143b10d45ea269b6483abc784e29373ec0388427de049b1f';
const ALLOWED=new Set(['hips','spine','chest','upperChest','neck','head','leftShoulder','rightShoulder','leftUpperArm','rightUpperArm','leftLowerArm','rightLowerArm','leftHand','rightHand','leftUpperLeg','rightUpperLeg','leftLowerLeg','rightLowerLeg','leftFoot','rightFoot','leftToes','rightToes',...['left','right'].flatMap(s=>['ThumbMetacarpal','ThumbProximal','ThumbDistal',...['Index','Middle','Ring','Little'].flatMap(f=>['Proximal','Intermediate','Distal'].map(p=>f+p))].map(k=>s+k))]);
function arr16(str,len,inv){
 if(typeof str!=='string')throw Error('Retarget track thiếu dữ liệu.');
 const b=atob(str);
 if(b.length!==len*2)throw Error('Retarget track sai số frame.');
 const out=new Float32Array(len);
 for(let i=0;i<len;i++){
  const x=b.charCodeAt(2*i)|(b.charCodeAt(2*i+1)<<8);
  out[i]=((x<<16)>>16)*inv;
 }
 return out;
}
export function validatePack(raw,bank){
 if(raw?.format!=='m3-v8-rig-pack-1'||raw.sourceBank!=='da9b80552766325e95117ddd34589f7cd74b14c2ac82dc5aeed74dd4c4e608eb'||!raw.rigs)throw Error('Rig pack không khớp V8/V7.');
 const ids=new Set(bank.motions.map(m=>m.id));
 for(const rig of RIGS){
  const o=raw.rigs[rig];if(!o||!o.clips||!o.status)throw Error('Rig pack thiếu rig.');
  for(const [id,c] of Object.entries(o.clips)){
   if(!ids.has(id)||!Number.isInteger(c.frames)||c.frames<2||c.frames>900||c.fps!==30||c.frames!==bank.motions.find(m=>m.id===id).frames||!c.rot||Object.keys(c.rot).some(k=>!ALLOWED.has(k)))throw Error('Rig pack sai motion hoặc tên xương.');
  }
  for(const [id,s] of Object.entries(o.status)){
   if(!ids.has(id)||!Object.hasOwn(STATUS,s)||s==='ready'&&!o.clips[id])throw Error('Rig pack sai trạng thái.');
  }
 }
 return raw;
}
export function decodeClip(c){
 const rot={};for(const [k,v] of Object.entries(c.rot)) rot[k]=arr16(v,c.frames*4,1/32767);
 const hip=arr16(c.hip,c.frames*3,1/1000);let radius=0;for(let i=0;i<hip.length;i+=3)radius=Math.max(radius,Math.hypot(hip[i],hip[i+2]));
 return {frames:c.frames,fps:c.fps,duration:(c.frames-1)/c.fps,hip,rot,radius};
}
function slerp(a,b,t){
 let dot=a.reduce((k,x,i)=>k+x*b[i],0);if(dot<0){b=b.map(x=>-x);dot=-dot;}
 t=Math.max(0,Math.min(1,t));const ang=Math.acos(Math.min(1,dot)),den=Math.sin(ang);
 const out=a.map((x,i)=>den<.001?x+(b[i]-x)*t:(x*Math.sin((1-t)*ang)+b[i]*Math.sin(t*ang))/den);
 const length=Math.hypot(...out);
 return length>1e-7?out.map(x=>x/length):[0,0,0,1];
}
const poseAt=(c,p)=>{const i=Math.max(0,Math.min(c.frames-1,Math.floor(p))),j=Math.min(c.frames-1,i+1),t=Math.max(0,Math.min(1,p-i)),rot={};
 for(const [k,a] of Object.entries(c.rot))rot[k]=slerp(Array.from(a.subarray(i*4,i*4+4)),Array.from(a.subarray(j*4,j*4+4)),t);
 return {hip:[0,1,2].map(k=>c.hip[i*3+k]+(c.hip[j*3+k]-c.hip[i*3+k])*t),rot};
};
export function mix(a,b,t){
 if(!a)return b;if(!b)return a;
 const f=Math.max(0,Math.min(1,t)),q=f*f*(3-2*f),rot={};
 for(const k of new Set([...Object.keys(a.rot),...Object.keys(b.rot)]))rot[k]=slerp(a.rot[k]??[0,0,0,1],b.rot[k]??[0,0,0,1],q);
 return {hip:a.hip.map((x,i)=>x+(b.hip[i]-x)*q),rot};
}
export function sampleRig(c,p,meta,inGame,decodedIdle){
 if(!c)return null;
 if(meta.recipe&&meta.frames!==c.frames){
  const {entryFrames:e,loopFrames:l,exitFrames:x,previewLoops:n}=meta.recipe;
  const cut=meta.frames-1-x,f=Math.min(meta.frames-1,Math.max(0,p*c.fps));
  const native=f<e?f:f<cut?e+((f-e)%l):e+n*l+f-cut;
  if(inGame&&p>meta.duration&&decodedIdle)return mix(poseAt(c,native),poseAt(decodedIdle,(p-meta.duration)%decodedIdle.duration*decodedIdle.fps),(p-meta.duration)/.85);
  return poseAt(c,native);
 }
 if(p<=c.duration||!inGame)return poseAt(c,p*c.fps);
 if(meta.category==='Finish'&&decodedIdle)return mix(poseAt(c,c.frames-1),poseAt(decodedIdle,(p-c.duration)%decodedIdle.duration*decodedIdle.fps),(p-c.duration)/.85);
 const length=c.duration||1/30;
 if(meta.nativeLoop||meta.category==='Idle')return poseAt(c,p%length*c.fps);
 const fade=Math.min(.28,length*.18),phase=(p-length)%(length+fade);
 return phase<fade?mix(poseAt(c,c.frames-1),poseAt(c,0),phase/fade):poseAt(c,(phase-fade)*c.fps);
}


// This offset is in the presentation layer only: the incoming action starts
// at the cue; its own root trajectory plus an eased residual returns to stage.
export const ANCHOR_SPEED_MPS = 1.25;
export function planAnchor(prior, incoming, poseSeconds) {
 if(!prior||!incoming)return null;
 const x=prior.hip[0]-incoming.hip[0],z=prior.hip[2]-incoming.hip[2];
 return { x,z, seconds:Math.max(poseSeconds,1.5*Math.hypot(x,z)/ANCHOR_SPEED_MPS) };
}
export function applyAnchor(pose,incoming,plan,elapsed) {
 if(!plan||elapsed>=plan.seconds)return pose;
 const t=Math.max(0,Math.min(1,elapsed/plan.seconds)), residual=1-t*t*(3-2*t);
 return {...pose,hip:[incoming.hip[0]+residual*plan.x,pose.hip[1],incoming.hip[2]+residual*plan.z]};
}
