import * as THREE from "three";
import type { EnsembleActorIdentity } from "../character/gameplay-ensemble";
import type { RoomParticipant } from "../../multiplayer/types";
import { avatarCharacterAssetId } from "../../multiplayer/avatar-character";
import { getCharacterCatalogEntry, isCharacterAssetId } from "../character/character-catalog";
import type { M3CharacterAssembler } from "../character/m3-character-assembler";
import { parseM3LobbyAppearance } from "../character/m3-lobby-appearance";

const SIZE = 96;
export const WAITING_ROOM_PORTRAIT_LIMIT = 12;

// The canonical renderer does not assemble accessories in this lane. Never
// pass off an unequipped snapshot as the equipped player's actual look.
export function waitingRoomPortraitKey(participant: Pick<RoomParticipant, "avatar">): string | null {
  const { avatar } = participant;
  if (avatar.accessoryIds.length) return null;
  const id = avatarCharacterAssetId(avatar);
  if (!isCharacterAssetId(id) || !getCharacterCatalogEntry(id)?.m3RigFamily) return null;
  const appearance = parseM3LobbyAppearance(id, avatar.m3Appearance);
  return appearance ? id + ":" + JSON.stringify(appearance) : null;
}

const linearToSrgb = Array.from({ length: 256 }, (_, byte) => {
  const v = byte / 255;
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
});

async function encodePortrait(canvas: HTMLCanvasElement): Promise<string | null> {
  // Avoid synchronous canvas serialization. Neither the offscreen renderer
  // target nor the actor source is kept attached during this PNG encoding.
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!png || png.type !== "image/png") return null;
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = reader.result;
      resolve(typeof url === "string" && url.startsWith("data:image/png;") ? url : null);
    };
    reader.onerror = reader.onabort = () => resolve(null);
    reader.readAsDataURL(png);
  });
}

/** Render the already assembled, neutral source offscreen. Never move the
 * live scene actor or run another animation loop, renderer or asset loader. */
export async function renderWaitingRoomPortrait(
  renderer: THREE.WebGLRenderer,
  assembly: M3CharacterAssembler,
): Promise<string | null> {
  const model = assembly.root;
  // This is the detached assembly used as the live actor's clone source.
  if (model.parent) return null;
  model.updateMatrixWorld(true);
  const face = new THREE.Box3();
  model.traverse(object => {
    // Both rig files author a multi-primitive head node. GLTFLoader represents
    // that node as a Group containing the skinned face and mouth primitives.
    if (!(object as THREE.Bone).isBone && /^(?:head|head_geo)$/i.test(object.name)) {
      face.expandByObject(object);
    }
  });
  if (face.isEmpty()) return null;
  const center = face.getCenter(new THREE.Vector3());
  const length = face.getSize(new THREE.Vector3()).y;
  if (!Number.isFinite(length) || length <= 0) return null;
  const span = length * 0.77;
  const camera = new THREE.OrthographicCamera(-span, span, span, -span, 0.001, length * 10);
  center.y += length * 0.075;
  camera.position.copy(center).add(new THREE.Vector3(0, 0, length * 4));
  camera.lookAt(center);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff9fe, 0x9985b5, 1.5));
  const fill = new THREE.DirectionalLight(0xfff4ed, 1.9);
  fill.position.set(center.x - length, center.y + length, center.z + length * 3);
  scene.add(fill);

  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const imageCanvas = document.createElement("canvas");
  imageCanvas.width = imageCanvas.height = SIZE;
  const context = imageCanvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE);
  const previousTarget = renderer.getRenderTarget();
  try {
    // Three queues a WebGL2 pixel-pack buffer/fence before yielding. Restore
    // the onscreen target and detach the source synchronously so the next
    // lobby render or actor clone never sees the offscreen scene's state.
    let readback: ReturnType<THREE.WebGLRenderer["readRenderTargetPixelsAsync"]>;
    scene.add(model);
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      readback = renderer.readRenderTargetPixelsAsync(target, 0, 0, SIZE, SIZE, pixels);
    } finally {
      renderer.setRenderTarget(previousTarget);
      scene.remove(model);
    }
    await readback;
  } finally {
    target.dispose();
  }
  return encodePortraitPixels(imageCanvas, context, pixels);
}


async function encodePortraitPixels(imageCanvas:HTMLCanvasElement, context:CanvasRenderingContext2D, pixels:Uint8Array):Promise<string|null> {
  const rgba = context.createImageData(SIZE, SIZE);
  let visiblePixels = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const input = ((SIZE - 1 - y) * SIZE + x) * 4;
      const output = (y * SIZE + x) * 4;
      // The normal offscreen target is linear and has a bottom-left origin.
      rgba.data[output] = linearToSrgb[pixels[input]];
      rgba.data[output + 1] = linearToSrgb[pixels[input + 1]];
      rgba.data[output + 2] = linearToSrgb[pixels[input + 2]];
      rgba.data[output + 3] = pixels[input + 3];
      if (pixels[input + 3] >= 128) visiblePixels++;
    }
  }
  if (visiblePixels < SIZE * SIZE / 16) return null;
  context.putImageData(rgba, 0, 0);
  return encodePortrait(imageCanvas);
}

// Natural Results only: use actual already loaded actor on its current scene,
// one small target, no reparent, pose/mixer updates, new renderer or loader.
export async function renderGameplayActorPortrait(renderer:THREE.WebGLRenderer,scene:THREE.Scene,root:THREE.Object3D,head:THREE.Bone):Promise<string|null>{
  if(!root.visible||renderer.getRenderTarget()!==null||renderer.xr.enabled||renderer.shadowMap.enabled||renderer.getContext().isContextLost())return null;
  const members=new Set<THREE.Object3D>();root.traverse(o=>members.add(o));
  if(!members.has(head))return null;
  const face=new THREE.Box3();
  root.traverse(o=>{if(!(o as THREE.Bone).isBone&&/^(?:head|head_geo)$/i.test(o.name))face.expandByObject(o);});
  if(face.isEmpty())return null;
  const center=face.getCenter(new THREE.Vector3()),size=face.getSize(new THREE.Vector3());
  const span=Math.max(size.x,size.y)*0.77;
  const actualHead=head.getWorldPosition(new THREE.Vector3());
  if(!Number.isFinite(span)||span<.03||span>1.5||![center.x,center.y,center.z].every(Number.isFinite)||center.distanceTo(actualHead)>span*2)return null;
  // Reserve an unused layer. If no layer can isolate this actor, decline
  // rather than accidentally read a neighbouring actor or stage geometry.
  let used=0;const lights:THREE.Object3D[]=[];scene.traverse(o=>{used|=o.layers.mask;if((o as THREE.Light).isLight)lights.push(o);});
  let layer=-1;for(let i=31;i>=1;i--){if(!(used&(1<<i))){layer=i;break;}}
  if(layer<0)return null;
  const camera=new THREE.OrthographicCamera(-span,span,span,-span,.001,span*12);
  center.y+=size.y*.075;
  camera.position.copy(center).add(new THREE.Vector3(0,0,span*5));
  camera.lookAt(center);camera.layers.set(layer);
  const pixels=new Uint8Array(SIZE*SIZE*4);
  const imageCanvas=document.createElement("canvas");imageCanvas.width=SIZE;imageCanvas.height=SIZE;
  const ctx=imageCanvas.getContext("2d",{willReadFrequently:true});if(!ctx)return null;
  const masks=new Map<THREE.Object3D,number>();
  // Capture every setting before allocation. A failed capture may not
  // strand an allocated target or change the normal frame's settings.
  const oldBackground=scene.background,oldColor=renderer.getClearColor(new THREE.Color()).clone(),oldAlpha=renderer.getClearAlpha(),oldAutoClear=renderer.autoClear;
  const target=new THREE.WebGLRenderTarget(SIZE,SIZE);
  let readback:Promise<boolean>|null=null,failed=false;
  const restore=(fn:()=>void)=>{try{fn();}catch{failed=true;}};
  try{
    try{
      for(const o of [...members,...lights]){if(!masks.has(o))masks.set(o,o.layers.mask);o.layers.enable(layer);}
      scene.background=null;renderer.setClearColor(0,0);renderer.autoClear=true;
      renderer.setRenderTarget(target);renderer.clear(true,true,true);renderer.render(scene,camera);
      // Own the rejection immediately. Restoration may itself throw after
      // the WebGL fence has been queued; target disposal must still await
      // settlement and no failed-restoration portrait may be published.
      readback=Promise.resolve(renderer.readRenderTargetPixelsAsync(target,0,0,SIZE,SIZE,pixels)).then(()=>true,()=>false);
    }catch{failed=true;}
    finally{
      // Every restore is attempted synchronously before any readback await,
      // including after a different restore throws. Never touch actor pose.
      restore(()=>{renderer.autoClear=oldAutoClear;});
      restore(()=>{scene.background=oldBackground;});
      masks.forEach((mask,o)=>restore(()=>{o.layers.mask=mask;}));
      restore(()=>renderer.setRenderTarget(null));
      restore(()=>renderer.setClearColor(oldColor,oldAlpha));
    }
    const succeeded=readback===null?false:await readback;
    if(failed||!succeeded||renderer.getContext().isContextLost())return null;
  }finally{target.dispose();}
  return encodePortraitPixels(imageCanvas,ctx,pixels);
}

/** Full frozen ensemble (includes runtime rig/release/manifest), exact member and parsed appearance. */
export function gameplayPortraitLookKey(ensembleKey:string,actor:EnsembleActorIdentity):string{
  return JSON.stringify([ensembleKey,actor.participantId,actor.assetId,actor.appearance,actor.releaseVersion]);
}
export type GameplayPortraitRequest=Readonly<{
  scopeKey:string; matchId:string; ensembleKey:string;
  missing:Readonly<Record<string,string>>;
  active:boolean;
  onCapture:(scopeKey:string,participantId:string,lookKey:string,src:string)=>void;
}>;
