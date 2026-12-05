"use client";

import { useEffect, useRef } from "react";
import * as T from "three";
import { M3CharacterAssembler } from "@/components/character/m3-character-assembler";
import { getCharacterCatalogEntry, type M3RigFamily } from "@/components/character/character-catalog";
import { isValidM3CreatorOutfit, type M3CreatorOutfit } from "@/components/character/m3-creator-outfits";
import { bindSemanticPose, type WirePose } from "./semantic-pose";
import styles from "./actor.module.css";

const alternate = {
  drophunter: { top: "lightshirt", bottom: "sportshorts" },
  neurohacker: { top: "logotee", bottom: "cargoshorts" },
} as const;
const accepted = {
  drophunter: { hairStyle: "short", hairColor: "red", skinTone: "originalskin",
    m3Outfit: { top: "shirt", bottom: "casualshorts" } },
  neurohacker: { hairStyle: "hair1", hairColor: "yellow", skinTone: "originalskin",
    m3Outfit: { top: "simpleshirt", bottom: "shorts" } },
} as const;
type Rig = M3RigFamily;
type Loaded = {
  rig: Rig; actor: M3CharacterAssembler; pose: ReturnType<typeof bindSemanticPose>; floor: number;
  height: number; center: T.Vector3; meshes: number; triangles: number; outfit: M3CreatorOutfit; wardrobeQueue: Promise<void>;
};
type Config = { rig: Rig; angle: number; tracking: "fixed" | "follow";
  motionRadius: number; outfit?: M3CreatorOutfit };
const bearings: Record<string, number> = { front: 0, "3/4": Math.PI / 4, "three-quarter": Math.PI / 4, quarter: Math.PI / 4, side: Math.PI / 2, rear: Math.PI };
function asRig(value: unknown): Rig | undefined {
  if (value === "drophunter" || value === "m3-drophunter") return "drophunter";
  if (value === "neurohacker" || value === "m3-neurohacker") return "neurohacker";
}
function angleFor(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.abs(value) > Math.PI * 2 ? T.MathUtils.degToRad(value) : value;
  if (typeof value === "string") return bearings[value];
}
function meshStats(actor: M3CharacterAssembler) {
  let meshes = 0, triangles = 0;
  actor.root.traverse(node => {
    const mesh = node as T.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    mesh.frustumCulled = false;
    meshes++;
    triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
  });
  return { meshes, triangles };
}

export default function ActorStage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = hostRef.current!, status = statusRef.current!;
    const abort = new AbortController();
    const scene = new T.Scene();
    scene.background = new T.Color("#132741");
    scene.fog = new T.Fog("#132741", 8, 20);
    const grid = new T.GridHelper(8, 32, "#4aafc4", "#335372");
    const floorPlane = new T.Mesh(new T.PlaneGeometry(50, 50), new T.MeshStandardMaterial({ color: "#182b44", roughness: 1 }));
    floorPlane.rotateX(-Math.PI / 2);
    const marker = new T.Mesh(new T.RingGeometry(.157, .168, 64),
      new T.MeshBasicMaterial({ color: "#72f5df", side: T.DoubleSide }));
    marker.rotateX(-Math.PI / 2);
    const axis = new T.Line(new T.BufferGeometry().setFromPoints([
      new T.Vector3(-.20, 0, 0), new T.Vector3(.20, 0, 0),
      new T.Vector3(0, 0, 0), new T.Vector3(0, 0, .24),
    ]), new T.LineBasicMaterial({ color: 0x55dbcf }));
    const key = new T.DirectionalLight(0xffede1, 2.5);
    key.position.set(3, 4.8, 5);
    const rim = new T.DirectionalLight(0x8abcff, 1.7);
    rim.position.set(-2, 3, -3);
    scene.add(grid, floorPlane, marker, axis, key, rim, new T.HemisphereLight(0xfffaff, 0x9cafd0, 2.1));
    const camera = new T.PerspectiveCamera(33, 1, .035, 40);
    const center = new T.Vector3(), root = new T.Vector3();
    let renderer: T.WebGLRenderer | undefined, resize: ResizeObserver | undefined;
    let raf = 0, active: Loaded | undefined, requested = 0, dirty = true, lost = false;
    let config: Config = { rig: "drophunter", angle: 0, tracking: "fixed", motionRadius: 0 };
    let pose: WirePose | undefined;
    let applied: WirePose | undefined;
    let appliedActor: Loaded | undefined;
    let frameIndex = 0;
    const loadedActors = new Map<Rig, Promise<Loaded>>();
    const live = new Set<M3CharacterAssembler>();
    const diagnosticsEnabled = new URLSearchParams(window.location.search).has("diagnostics");
    const send = (details: Record<string, unknown>) => {
      if (window.parent !== window) window.parent.postMessage({ type: "v8-state", source: "M3CharacterAssembler",
        renderer: "webgl", rig: config.rig, ...details }, location.origin);
    };
    const show = (message: string, retainActor = false) => {
      status.hidden = !message;
      status.dataset.retain = retainActor ? "true" : "false";
      status.textContent = message;
    };
    const report = (rigState: Loaded) => {
      host.dataset.ready = "true";
      host.dataset.rig = config.rig;
      host.dataset.meshCount = String(rigState.meshes);
      host.dataset.triangles = String(rigState.triangles);
      host.dataset.bones = String(rigState.pose.bones.length);
      host.dataset.outfit = rigState.outfit.top + "/" + rigState.outfit.bottom;
      host.dataset.floor = String(rigState.floor);
      host.dataset.baseLoads = String(rigState.actor.baseLoads);
      send({ ready: true, phase: "ready", rig: config.rig, meshCount: rigState.meshes,
        triangles: rigState.triangles, skinned: rigState.meshes, mappedBones: rigState.pose.bones.length,
        baseLoads: rigState.actor.baseLoads, maxBindDelta: rigState.actor.maxBindDelta,
        outfit: rigState.outfit, floor: rigState.floor, height: rigState.height });
    };
    function load(rig: Rig) {
      let pending = loadedActors.get(rig);
      if (pending) return pending;
      const assetId = rig === "drophunter" ? "m3-drophunter" : "m3-neurohacker";
      const entry = getCharacterCatalogEntry(assetId);
      if (!entry?.creatorReady || !entry.lobbyReady || !entry.runtimeReady || entry.m3RigFamily !== rig) {
        return Promise.reject(Error("M3 actor is not ready in Character Catalog"));
      }
      const look = accepted[rig];
      pending = M3CharacterAssembler.create(assetId, look, { signal: abort.signal })
        .then(actor => {
          if (abort.signal.aborted) { actor.dispose(); throw Error("M3 actor stage closed"); }
          live.add(actor);
          try {
            const mapped = bindSemanticPose(actor);
            const box = new T.Box3().setFromObject(actor.root, true);
            const height = box.max.y - box.min.y;
            if (!(height >= .8 && height <= 2.6)) throw Error("Unexpected assembled M3 dimensions");
            const { meshes, triangles } = meshStats(actor);
            if (!meshes || !triangles) throw Error("M3 actor has no rendered geometry");
            return { rig, actor, pose: mapped, floor: box.min.y, height, center: box.getCenter(new T.Vector3()),
              meshes, triangles, outfit: look.m3Outfit, wardrobeQueue: Promise.resolve() };
          } catch (e) { actor.dispose(); live.delete(actor); throw e; }
        }).catch(e => { loadedActors.delete(rig); throw e; });
      loadedActors.set(rig, pending);
      return pending;
    }
    async function select() {
      const token = ++requested, { rig, outfit } = config;
      host.dataset.ready = "false";
      const retainActor = active?.rig === rig;
      if (active && !retainActor) { active.actor.root.removeFromParent(); active = undefined; dirty = true; }
      show(retainActor ? "Loading wardrobe…" : "Loading actual M3 WebGL actor…", retainActor);
      send({ ready: false, phase: "loading" });
      try {
        const next = await load(rig);
        if (token !== requested || abort.signal.aborted || lost) return;
        const desired = outfit ?? accepted[rig].m3Outfit;
        const wardrobeWork = next.wardrobeQueue.then(async () => {
          if (token !== requested || abort.signal.aborted || lost) return;
          if (desired.top === next.outfit.top && desired.bottom === next.outfit.bottom) return;
          try {
            await next.actor.updateAppearance({ ...accepted[rig], m3Outfit: desired });
            next.outfit = desired;
          } catch (e) {
            // A failed two-piece wardrobe operation may have attached one item.
            // Try restoring the last proven outfit, then truthfully report the error.
            await next.actor.updateAppearance({ ...accepted[rig], m3Outfit: next.outfit }).catch(() => {});
            throw e;
          }
          const { meshes, triangles } = meshStats(next.actor);
          next.meshes = meshes; next.triangles = triangles;
        });
        next.wardrobeQueue = wardrobeWork.catch(() => {});
        await wardrobeWork;
        if (token !== requested || abort.signal.aborted || lost) return;
        if (active !== next) {
          active?.actor.root.removeFromParent();
          active = next;
          scene.add(next.actor.root);
        }
        grid.position.y = next.floor - .003;
        floorPlane.position.y = next.floor - .005;
        marker.position.y = axis.position.y = next.floor - .001;
        show("");
        dirty = true;
        report(next);
      } catch (e) {
        if (token !== requested || abort.signal.aborted || lost) return;
        const error = e instanceof Error ? e.message : String(e);
        host.dataset.ready = "false";
        show((retainActor ? "Wardrobe unavailable: " : "M3 WebGL unavailable: ") + error, retainActor);
        send({ ready: false, phase: "error", error });
      }
    }
    function onMessage(e: MessageEvent) {
      if (e.origin !== location.origin || e.source !== window.parent || !e.data || typeof e.data !== "object") return;
      const m = e.data as Record<string, unknown>;
      if (m.type !== "v8-pose" && m.type !== "v8-config" && m.type !== "v8-retry") return;
      if (m.type === "v8-retry") { if (renderer && !lost) void select(); return; }
      const old = config;
      const rig = asRig(m.rig) ?? old.rig;
      const outfit = isValidM3CreatorOutfit("m3-" + rig, m.outfit) ? m.outfit
        : m.preset === "alt" ? alternate[rig] : m.preset === "default" || m.preset === "accepted" ? accepted[rig].m3Outfit
          : rig !== old.rig ? undefined : old.outfit;
      config = { rig, outfit, angle: angleFor(m.angle ?? m.camera ?? m.view) ?? old.angle,
        tracking: m.tracking === "fixed" || m.tracking === "follow" ? m.tracking : old.tracking,
        motionRadius: typeof m.motionRadius === "number" && Number.isFinite(m.motionRadius)
          ? T.MathUtils.clamp(m.motionRadius, 0, 3.5) : old.motionRadius };
      if (m.type === "v8-pose") pose = { rot: m.rot, hip: m.hip, root: m.root, poseSpace: m.poseSpace };
      else if (rig !== old.rig) pose = undefined;
      if (rig !== old.rig || outfit?.top !== old.outfit?.top || outfit?.bottom !== old.outfit?.bottom) void select();
      dirty = true;
    }
    const onLost = (e: Event) => {
      e.preventDefault(); lost = true; host.dataset.ready = "false";
      show("WebGL context lost. Waiting for browser recovery…");
      send({ ready: false, phase: "error", error: "WebGL context lost" });
    };
    const onRestored = () => { lost = false; dirty = true; if (active) { show(""); report(active); } else void select(); };
    try {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.domElement.setAttribute("aria-label", "M3 WebGL actor stage with fixed floor anchor");
      renderer.domElement.addEventListener("webglcontextlost", onLost);
      renderer.domElement.addEventListener("webglcontextrestored", onRestored);
      host.prepend(renderer.domElement);
      const layout = () => {
        renderer?.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight), false);
        dirty = true;
      };
      resize = new ResizeObserver(layout); resize.observe(host); layout();
      window.addEventListener("message", onMessage);
      send({ ready: false, phase: "listening" });
      if (window.parent === window) {
        config.rig = asRig(new URLSearchParams(location.search).get("rig")) ?? config.rig;
      }
      void select();
      const render = () => {
        if (dirty && !lost && renderer && host.clientWidth > 0 && host.clientHeight > 0) {
          dirty = false;
          if (active && (pose !== applied || active !== appliedActor)) {
            root.copy(active.pose.apply(pose)); applied = pose; appliedActor = active;
          }
          const height = active?.height ?? 1.75, floor = active?.floor ?? 0;
          center.set(active?.center.x ?? 0, floor + height * .52, active?.center.z ?? 0);
          if (config.tracking === "follow" && active) {
            const hips = active.pose.bones.find(b => b.semantic === "hips")!.bone.getWorldPosition(root);
            center.x = hips.x;
            center.z = hips.z;
          }
          camera.aspect = host.clientWidth / host.clientHeight;
          const orbit = config.angle + (active ? Math.atan2(active.pose.front.x, active.pose.front.z) : 0);
          const framedWidth = height * .91 + (config.tracking === "fixed" ? config.motionRadius * 2 : 0);
          const extent = Math.max(height * 1.32, framedWidth / camera.aspect);
          const distance = extent / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)));
          camera.position.set(center.x + Math.sin(orbit) * distance,
            center.y + height * .16, center.z + Math.cos(orbit) * distance);
          camera.lookAt(center);
          camera.updateProjectionMatrix();
          renderer.render(scene, camera);
          frameIndex++;
          if (diagnosticsEnabled) {
            host.dataset.frame = String(frameIndex);
            host.dataset.drawCalls = String(renderer.info.render.calls);
            host.dataset.drawTriangles = String(renderer.info.render.triangles);
            if (active) {
              const coordinates = Object.fromEntries(active.pose.bones.filter(b =>
                ["hips","head","leftHand","rightHand","leftFoot","rightFoot","leftToes","rightToes"].includes(b.semantic))
                .map(({ semantic, bone }) => {
                  const world = bone.getWorldPosition(new T.Vector3()), ndc = world.clone().project(camera);
                  return [semantic, { world: world.toArray(), ndc: ndc.toArray() }];
                }));
              host.dataset.joints = JSON.stringify(coordinates);
              host.dataset.camera = JSON.stringify({ pos: camera.position.toArray(), target: center.toArray() });
            }
          }
        }
        raf = requestAnimationFrame(render);
      };
      raf = requestAnimationFrame(render);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      show("M3 WebGL unavailable: " + error);
      send({ ready: false, phase: "error", error });
    }
    return () => {
      abort.abort(); cancelAnimationFrame(raf);
      resize?.disconnect();
      window.removeEventListener("message", onMessage);
      for (const actor of live) { actor.root.removeFromParent(); actor.dispose(); }
      scene.traverse(node => {
        const drawable = node as T.Mesh;
        drawable.geometry?.dispose();
        const material = drawable.material;
        if (Array.isArray(material)) material.forEach(m => m.dispose());
        else material?.dispose();
      });
      renderer?.domElement.removeEventListener("webglcontextlost", onLost);
      renderer?.domElement.removeEventListener("webglcontextrestored", onRestored);
      renderer?.domElement.remove();
      renderer?.dispose();
    };
  }, []);
  return <div className={styles.host} ref={hostRef} data-m3-stage><div className={styles.status} ref={statusRef} role="status" /></div>;
}
