import * as THREE from "three";
import type { RoomParticipant } from "../../multiplayer/types";
import { avatarCharacterAssetId } from "../../multiplayer/avatar-character";
import { getCharacterCatalogEntry, isCharacterAssetId } from "../character/character-catalog";
import type { M3CharacterAssembler } from "../character/m3-character-assembler";
import { parseM3LobbyAppearance } from "../character/m3-lobby-appearance";

const SIZE = 96;
export const WAITING_ROOM_PORTRAIT_LIMIT = 12;

// The canonical renderer does not assemble accessories in this lane. Never
// pass off an unequipped snapshot as the equipped player's actual look.
export function waitingRoomPortraitKey(participant: RoomParticipant): string | null {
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
