"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { clone as cloneSkinnedActor } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { CameraPreset } from "./PortraitGameMenu";
import type { MatchCameraMode } from "./settings/game-prefs";
import { CharacterActor, disposeObjectResources } from "./character/CharacterActor";
import type { CharacterPresentation, CharacterPresentationEvent } from "./character/character-types";
import { frozenStageActorIdentityKey, resolveM3Stage3dAvatar } from "./character/m3-stage3d-qa-gate";
import { ensembleSafeVerticalFov, ensembleCenterX, ensemblePosition, initialEnsembleOrder, updateEnsembleOrder, type GameplayEnsemble, type EnsembleScores } from "./character/gameplay-ensemble";
import type { EnsembleActorIdentity } from "./character/gameplay-ensemble";
import { gameplayPortraitLookKey,renderGameplayActorPortrait,type GameplayPortraitRequest } from "./multiplayer/waiting-room-portrait";
import { REMOTE_JUDGEMENT_WINDOW_MS } from "../multiplayer/remote-judgement";
import { REMOTE_JUDGEMENT_CANVAS_WIDTH, REMOTE_JUDGEMENT_CANVAS_HEIGHT, paintJudgementVisual,
  localJudgementVisualBounds, packRemoteJudgementLabels, projectedHudObstacles } from "./judgement-visual";
import type { AvatarSnapshot } from "../multiplayer/types";
import { CHARACTER_STAGE_POSITION, getCharacterCameraFrame } from "./character/framing";
import { resolveSoloCharacterProfile } from "./character/character-profile";
import { parseM3LobbyAppearance } from "./character/m3-lobby-appearance";
import { getCharacterCatalogEntry, isCharacterAssetId, type CharacterAssetId } from "./character/character-catalog";
import {
  DEFAULT_STAGE_ID,
  resolveRuntimeStageCatalogEntry,
  resolveStageCatalogEntry,
} from "./stage/stage-catalog";
import { createStageEnvironment } from "./stage/stage-runtime";
import { getStagePresentationCameraPose, getMatchStageCameraPose, selectMatchCameraStyle, type StageCameraPose } from "./stage/stageCamera";
import type { PerformanceDiagnostics } from "./diagnostics/performance-diagnostics";

const COLORS = { pink: 0xff4fd8, cyan: 0x62d8ff, violet: 0x8c7dff, floor: 0x130f28 };
const MOBILE_DPR_CAP = 1.25;
const MOBILE_NEON_DPR_CAP = 1.25;
const NEON_CHARACTER_STAGE_Z_OFFSET = 2.0;
const DESKTOP_DPR_CAP = 1.6;
const STAGE_VISUAL_COMPARE_SONG_TIME_MS = 12_000;
const NEON_GOLDEN_COMPARE_WIDTH = 941;
const NEON_GOLDEN_COMPARE_HEIGHT = 1672;
const NEON_GOLDEN_COMPARE_HORIZONTAL_FOV_SCALE = 1.145;

function isMobileStageProfile() {
  return window.matchMedia("(pointer: coarse)").matches || window.innerWidth <= 768;
}

function getStagePixelRatio(neonPresentation: boolean) {
  const mobileProfile = isMobileStageProfile();
  const cap = mobileProfile
    ? (neonPresentation ? MOBILE_NEON_DPR_CAP : MOBILE_DPR_CAP)
    : DESKTOP_DPR_CAP;
  return Math.min(window.devicePixelRatio || 1, cap);
}

function getNeonGameplayCameraFrame(frame: ReturnType<typeof getCharacterCameraFrame>, portrait: boolean) {
  if (!portrait) return frame;
  return {
    ...frame,
    fov: Math.max(41, frame.fov + 3),
    y: frame.y + 0.68,
    z: frame.z + 6.8,
    targetY: frame.targetY + 0.20,
  };
}

/**
 * S2.5C fixed portrait composition for Haunted Classroom.
 * Formation count changes positions of QA characters ONLY: FOV, camera
 * position and target cannot branch based on the number of participants.
 * Preserve the previously five-person-safe composition at every count.
 */
function getHauntedClassroomFrame(
  frame: ReturnType<typeof getCharacterCameraFrame>,
  portrait: boolean,
) {
  if (!portrait) return frame;
  return {
    ...frame,
    // A small (~5–8%) widening so the windows and desks on both sides
    // remain visible, WITHOUT switching pose at actor counts 1/3/4/5.
    fov: Math.max(40, frame.fov + 2),
    y: frame.y + .43,
    z: frame.z + 1.85,
    targetY: frame.targetY + .17,
    targetZ: frame.targetZ + .38,
  };
}

// Center-out formation inside the marked circle, for stage-lab QA only.
const HAUNTED_PREVIEW_POSITIONS: Readonly<Record<number, ReadonlyArray<readonly [number, number]>>> = {
  1: [[0, .5]],
  2: [[-1.15, .65], [1.15, .65]],
  3: [[0, .42], [-1.5, .81], [1.5, .81]],
  4: [[-.77, .43], [.77, .43], [-2.18, 1.03], [2.18, 1.03]],
  5: [[0, .35], [-1.28, .78], [1.28, .78], [-2.50, 1.2], [2.50, 1.2]],
};

// Only Basketball gets this portrait presentation framing; global gameplay
// camera presets, cinematic clock and other accepted environments stay intact.
function getBasketballGameplayCameraFrame(frame: ReturnType<typeof getCharacterCameraFrame>, portrait: boolean) {
  if (!portrait) return frame;
  return { ...frame, fov: Math.max(41, frame.fov + 3), y: frame.y + 0.35,
    z: frame.z + 3.5, targetY: frame.targetY + 0.35 };
}

function getBasketballPresentationPose(pose: StageCameraPose, basketball: boolean, portrait: boolean): StageCameraPose {
  if (!basketball || !portrait || pose.preset !== "gameplay_portrait_locked") return pose;
  return { ...pose, ...getBasketballGameplayCameraFrame(
    { fov: pose.fov, y: pose.y, z: pose.z, targetY: pose.targetY, targetZ: pose.targetZ }, portrait,
  ) };
}

function getNeonPresentationPose(
  pose: StageCameraPose,
  neonPresentation: boolean,
  portrait: boolean,
): StageCameraPose {
  if (!neonPresentation || !portrait || pose.preset !== "gameplay_portrait_locked") return pose;
  return {
    ...pose,
    fov: Math.max(41, pose.fov + 3),
    y: pose.y + 0.68,
    z: pose.z + 6.8,
    targetY: pose.targetY + 0.20,
  };
}

function getNeonGoldenComparePose(pose: StageCameraPose): StageCameraPose {
  if (pose.preset !== "gameplay_portrait_locked") return pose;
  return {
    ...pose,
    // Registered from the owner's 2026-10-05 compare capture against the
    // accepted golden plate. The runtime stage needed an isotropic ~4.6%
    // reduction plus an ~30 px upward shift at canonical portrait size.
    // Dolly back for scale and lower the look target for the vertical shift;
    // keep this comparison-only until the owner accepts the composition.
    z: 26.0,
    targetY: 1.86,
  };
}

function applyNeonCharacterFill(root: THREE.Object3D) {
  const cloned = new Map<string, THREE.MeshStandardMaterial>();

  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;

    const sources = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = sources.map(source => {
      if (!(source instanceof THREE.MeshStandardMaterial)) return source;

      const cached = cloned.get(source.uuid);
      if (cached) return cached;

      const material = source.clone();
      if (material.map) {
        // Reuse the albedo texture as a very soft self-fill so skin, hair and
        // clothes keep their authored colors instead of receiving white emissive.
        material.emissive.setHex(0xffffff);
        material.emissiveMap = material.map;
        material.emissiveIntensity = 0.185;
      } else {
        material.emissive.copy(material.color);
        material.emissiveIntensity = Math.min(
          0.10,
          Math.max(material.emissiveIntensity, 0.065),
        );
      }
      material.needsUpdate = true;
      cloned.set(source.uuid, material);
      return material;
    });

    mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });
}

type Stage3DProps = {
  cameraPreset?: CameraPreset;
  isPlaying?: boolean;
  characterEvent?: CharacterPresentationEvent | null;
  getSongTimeMs?: () => number;
  bpm?: number;
  selectedStageId?: string | null;
  /** Frozen MatchManifest avatar for multiplayer; solo falls back to Character Creation draft. */
  characterAssetId?: CharacterAssetId;
  /** Frozen participant avatar and animation release for multiplayer. */
  characterAvatar?: AvatarSnapshot;
  m3FrozenReleaseVersion?: number;
  ensemble?: GameplayEnsemble;
  ensembleScores?: EnsembleScores;
  resultsPortraitCapture?: GameplayPortraitRequest;
  matchCameraMode?: MatchCameraMode;
  verifiedReturnedPeerIds?: readonly string[];
  remotePresentationDispatchRef?: { current: ((id: string, event: CharacterPresentationEvent) => void) | null };
  visualCompareMode?: boolean;
  hideCharacter?: boolean;
  /** Isolated classroom visual QA only; not multiplayer participants or game state. */
  previewActorCount?: number;
  fixedPresentationTimeSeconds?: number;
  performanceDiagnostics?: PerformanceDiagnostics | null;
  remotePresentationDiagnosticScope?: string;
  /** Multiplayer entry: avoid the four-second solo cinematic shot sequence. */
  skipIntroCamera?: boolean;
  /** Frozen session identity; selects the same cinematic style on every device. */
  cinematicMatchId?: string;
  /** Fires only after stage and actor have settled and a complete frame was painted. */
  onPresentationReady?: () => void;
  onPresentationFailure?: (message: string) => void;
};

export default function Stage3D({
  cameraPreset = "center",
  isPlaying = false,
  characterEvent = null,
  getSongTimeMs,
  bpm = 110,
  selectedStageId = DEFAULT_STAGE_ID,
  characterAssetId,
  characterAvatar,
  m3FrozenReleaseVersion,
  ensemble,
  ensembleScores,
  resultsPortraitCapture,
  matchCameraMode,
  verifiedReturnedPeerIds,
  remotePresentationDispatchRef,
  visualCompareMode = false,
  hideCharacter = false,
  previewActorCount,
  fixedPresentationTimeSeconds,
  performanceDiagnostics,
  remotePresentationDiagnosticScope,
  skipIntroCamera = false,
  cinematicMatchId,
  onPresentationReady,
  onPresentationFailure,
}: Stage3DProps) {
  const selectedStageEntry = resolveStageCatalogEntry(selectedStageId);
  const stageEntry = resolveRuntimeStageCatalogEntry(selectedStageId);
  const neonPresentation = stageEntry.presentationProfileId === "neon-stage-v1";
  const basketballPresentation = stageEntry.presentationProfileId === "basketball-court-v1";
  const hauntedClassroomPresentation = stageEntry.presentationProfileId === "classroom-v1";
  const hostRef = useRef<HTMLDivElement | null>(null);
  const frozenActorKey = characterAvatar ? frozenStageActorIdentityKey(characterAvatar) : null;
  const frozenAvatarRef = useRef(characterAvatar);
  frozenAvatarRef.current = characterAvatar;
  const ensembleKey = ensemble ? JSON.stringify([ensemble.key, ensemble.localParticipantId]) : null;
  const ensembleRef = useRef(ensemble);
  ensembleRef.current = ensemble;
  const portraitCaptureRef=useRef(resultsPortraitCapture);
  portraitCaptureRef.current=resultsPortraitCapture;
  const ensembleScoresRef = useRef(ensembleScores);
  ensembleScoresRef.current = ensembleScores;
  const ensembleActorsRef = useRef(new Map<string, CharacterPresentation>());
  const characterRef = useRef<CharacterPresentation | null>(null);
  const latestCharacterEventRef = useRef(characterEvent);
  latestCharacterEventRef.current = characterEvent;
  const previewActorCountRef = useRef(previewActorCount);
  previewActorCountRef.current = previewActorCount;
  const cameraPresetRef = useRef(cameraPreset);
  const matchCameraModeRef=useRef(matchCameraMode);
  matchCameraModeRef.current=matchCameraMode;
  const verifiedReturnedPeerIdsRef=useRef(verifiedReturnedPeerIds);
  verifiedReturnedPeerIdsRef.current=verifiedReturnedPeerIds;
  const isPlayingRef = useRef(isPlaying);
  const getSongTimeMsRef = useRef(getSongTimeMs);
  const bpmRef = useRef(bpm);
  const diagnosticsRef = useRef(performanceDiagnostics);
  const remotePresentationDiagnosticScopeRef = useRef(remotePresentationDiagnosticScope);
  const onPresentationReadyRef = useRef(onPresentationReady);
  const onPresentationFailureRef = useRef(onPresentationFailure);
  diagnosticsRef.current = performanceDiagnostics;
  remotePresentationDiagnosticScopeRef.current = remotePresentationDiagnosticScope;
  onPresentationReadyRef.current = onPresentationReady;
  onPresentationFailureRef.current = onPresentationFailure;
  cameraPresetRef.current = cameraPreset;
  isPlayingRef.current = isPlaying;
  getSongTimeMsRef.current = getSongTimeMs;
  bpmRef.current = bpm;

  useEffect(() => {
    if (ensembleRef.current) ensembleActorsRef.current.forEach(actor => actor.setGameActive(isPlaying));
    else characterRef.current?.setGameActive(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    if (characterEvent) characterRef.current?.handlePresentationEvent(characterEvent);
  }, [characterEvent]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const presentationInitAt = performance.now();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(
      hauntedClassroomPresentation ? 0x111629
        : basketballPresentation ? 0x91c7ed : neonPresentation ? 0x020517 : 0x1b2d49,
    );
    scene.fog = hauntedClassroomPresentation ? new THREE.Fog(0x111629, 35, 66)
      : basketballPresentation ? new THREE.Fog(0x91c7ed, 42, 96)
      : neonPresentation ? null : new THREE.FogExp2(0x6b7f9f, 0.01);

    const initialCameraFrame = getCharacterCameraFrame("center", false);
    const camera = new THREE.PerspectiveCamera(initialCameraFrame.fov, 16 / 9, 0.1, 100);
    const cameraLookTarget = new THREE.Vector3(0, initialCameraFrame.targetY, initialCameraFrame.targetZ);
    camera.position.set(0, initialCameraFrame.y, initialCameraFrame.z);
    camera.lookAt(cameraLookTarget);

    // Rendering is optional; unavailable GPU must never stop the rhythm runtime.
    const canvas = document.createElement("canvas");
    let context: WebGL2RenderingContext | null;
    try { context=canvas.getContext("webgl2"); }
    catch { onPresentationFailureRef.current?.("Không thể khởi tạo WebGL2 trên thiết bị."); return; }
    if (!context) {
      onPresentationFailureRef.current?.("Không thể khởi tạo WebGL2 trên thiết bị.");
      return;
    }
    const renderContext=context;
    const mobileRenderProfile = isMobileStageProfile();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        context,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch (error) {
      onPresentationFailureRef.current?.("Không thể tạo renderer sân khấu trên thiết bị.");
      console.warn("[Stage3D] WebGL renderer initialization failed:", error);
      return;
    }
    // Compare captures must be sharp enough for edge/halo QA on Retina iPhones.
    // Backing resolution changes only; CSS viewport, FOV and camera anchors
    // remain unchanged. Gameplay retains its existing mobile DPR cap.
    const comparePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(
      visualCompareMode ? comparePixelRatio : getStagePixelRatio(neonPresentation),
    );
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = hauntedClassroomPresentation ? 1.40 : basketballPresentation ? 1.13 : neonPresentation ? 1.22 : 1.28;
    renderer.domElement.className = "stage-3d-canvas";
    host.appendChild(renderer.domElement);
    const diagnostics = diagnosticsRef.current;
    const stageDiagnosticScope = remotePresentationDiagnosticScopeRef.current;
    diagnostics?.bindRenderer(renderer);

    const stage = new THREE.Group();
    scene.add(stage);

    scene.add(new THREE.HemisphereLight(
      hauntedClassroomPresentation ? 0xc6c5f7
        : basketballPresentation ? 0xfff6eb : neonPresentation ? 0x8f7add : 0xdceeff,
      hauntedClassroomPresentation ? 0x584164
        : basketballPresentation ? 0x7890b1 : neonPresentation ? 0x360845 : 0x737b9c,
      hauntedClassroomPresentation ? 1.62
        : basketballPresentation ? 1.42 : neonPresentation ? 0.64 : 2.2,
    ));

    const key = new THREE.DirectionalLight(
      hauntedClassroomPresentation ? 0xeadcf7
        : basketballPresentation ? 0xfff0df : neonPresentation ? 0xeee3ff : 0xfff3ff,
      hauntedClassroomPresentation ? 1.52
        : basketballPresentation ? 1.82 : neonPresentation ? 0.98 : 3.0,
    );
    if (hauntedClassroomPresentation) key.position.set(-5, 10, 9);
    else if (basketballPresentation) key.position.set(-10, 19, 15);
    else key.position.set(-2.5, 8, 8);
    scene.add(key);

    if (neonPresentation) {
      const magentaRim = new THREE.DirectionalLight(0xff2fcb, 0.60);
      magentaRim.position.set(5, 5, -2);
      scene.add(magentaRim);
    } else if (!basketballPresentation && !hauntedClassroomPresentation) {
      const coolFill = new THREE.DirectionalLight(0x91dcff, 1.25);
      coolFill.position.set(-4, 5, 7);
      scene.add(coolFill);

      const warmRim = new THREE.DirectionalLight(0xffb2dd, 0.75);
      warmRim.position.set(4, 4, -3);
      scene.add(warmRim);
    }

    // Classroom-only performer readability rig. The dark-room scene itself
    // keeps its eerie purple windows; an isolated frontal softbox makes skin,
    // hair and clothes visible in both portrait gameplay and owner iPhone QA.
    // No shadows, bloom pipeline, renderer or gameplay-clock changes.
    // Intentionally skipped on the environment-only comparison.
    if (hauntedClassroomPresentation && !hideCharacter) {
      const actorSoftbox = new THREE.SpotLight(
        0xfff0eb, 30, 22, Math.PI / 6, 0.86, 1.15,
      );
      actorSoftbox.name = "HauntedClassroomActorFrontSoftbox";
      actorSoftbox.position.set(1.2, 8.5, 9.0);
      actorSoftbox.target.position.set(0, 1.65, 0.0);
      actorSoftbox.castShadow = false;
      scene.add(actorSoftbox, actorSoftbox.target);
      const actorRim = new THREE.SpotLight(
        0xceb0ff, 18, 19, Math.PI / 5, 0.82, 1.30,
      );
      actorRim.name = "HauntedClassroomActorVioletRim";
      actorRim.position.set(-4.5, 7.6, -5.5);
      actorRim.target.position.set(0, 1.7, 0.0);
      actorRim.castShadow = false;
      scene.add(actorRim, actorRim.target);
    }

    const accent = new THREE.SpotLight(COLORS.pink, 38, 22, Math.PI / 7, 0.58, 1.1);
    accent.position.set(0, 8, 4.5);
    accent.target.position.set(0, 1.8, 0);
    if (!neonPresentation && !basketballPresentation && !hauntedClassroomPresentation) scene.add(accent, accent.target);

    const wall = new THREE.Mesh(new THREE.BoxGeometry(19, 8.5, 0.6), new THREE.MeshStandardMaterial({ color: 0x0c0b1c, roughness: .88, metalness: .15 }));
    wall.position.set(0, 4.2, -3.2);
    stage.add(wall);

    for (let i = -5; i <= 5; i += 1) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.38, 7.1, .08), new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? 0x14132b : 0x0e0f20, roughness: .78, metalness: .18 }));
      panel.position.set(i * 1.7, 4.05, -2.88);
      stage.add(panel);
    }

    const frameMaterial = new THREE.MeshStandardMaterial({ color: 0x291347, emissive: 0x8c247f, emissiveIntensity: .8, metalness: .55, roughness: .35 });
    const topFrame = new THREE.Mesh(new THREE.BoxGeometry(16, .16, .18), frameMaterial);
    topFrame.position.set(0, 7.55, -2.55);
    stage.add(topFrame);
    for (const x of [-7.8, 7.8]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(.16, 7.6, .18), frameMaterial);
      pillar.position.set(x, 3.8, -2.55);
      stage.add(pillar);
    }

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(23, 20), new THREE.MeshStandardMaterial({ color: COLORS.floor, roughness: .55, metalness: .55 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 1.6);
    stage.add(floor);

    const grid = new THREE.GridHelper(20, 24, COLORS.pink, COLORS.violet);
    grid.position.set(0, .025, 1.6);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = .18;
    stage.add(grid);

    for (let i = 0; i < 7; i += 1) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.7 + i * .68, 1.72 + i * .68, 64), new THREE.MeshBasicMaterial({ color: i % 2 ? COLORS.cyan : COLORS.pink, transparent: true, opacity: .14, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0, .03, 1.6);
      stage.add(ring);
    }

    const signTexture = makeNeonSignTexture();
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.5), new THREE.MeshBasicMaterial({ map: signTexture, transparent: true, depthWrite: false }));
    sign.position.set(0, 6.0, -2.5);
    stage.add(sign);

    createSpeaker(stage, -6.2, 3.0, COLORS.cyan);
    createSpeaker(stage, 6.2, 3.0, COLORS.pink);
    createSpeaker(stage, -4.7, 1.7, COLORS.violet, .7);
    createSpeaker(stage, 4.7, 1.7, COLORS.violet, .7);

    // Keep the accepted procedural room as a fail-safe only. The Stage Catalog
    // decides which runtime asset and presentation profile replaces this group.
    const placeholderEnvironment = new THREE.Group();
    placeholderEnvironment.name = "ProceduralStageFallback";
    while (stage.children.length > 0) placeholderEnvironment.add(stage.children[0]);
    stage.add(placeholderEnvironment);

    const stageEnvironment = createStageEnvironment(stageEntry);
    stageEnvironment.root.visible = false;
    stage.add(stageEnvironment.root);
    host.dataset.stageSource = "placeholder";
    host.dataset.stageEmbeddedAnimations = "0";
    host.dataset.presentationReady = "0";
    if (cinematicMatchId) host.dataset.introCameraStyle = selectMatchCameraStyle(cinematicMatchId);
    let stageSettled = false;
    void stageEnvironment.load().then(result => {
      if (disposed) return;
      stageEnvironment.root.visible = true;
      placeholderEnvironment.visible = false;
      accent.visible = false;
      host.dataset.stageSource = result.stageId;
      host.dataset.stageEmbeddedAnimations = String(result.embeddedAnimations);
      host.dataset.stageMetrics = JSON.stringify(result);
      host.dataset.visualCompareReady = "1";
      stageSettled = true;
      host.dataset.stageEnvironmentReadyMs = String(Math.round(performance.now() - presentationInitAt));
    }).catch(error => {
      if (disposed) return;
      host.dataset.stageSource = "placeholder";
      host.dataset.stageError = error instanceof Error ? error.message : String(error);
      // The visual gate must not claim ready when the selected venue failed.
      onPresentationFailureRef.current?.("Không thể tải sân khấu đã chọn.");
      console.warn(`[Stage3D] ${stageEntry.displayName} failed; procedural stage remains active:`, error);
    });

    // Multiplayer identity is frozen by MatchManifest, not a client draft.
    // The solo path retains the existing persisted Character Creation behavior.
    let selectedCharacter = resolveSoloCharacterProfile(null);
    if (!ensembleRef.current && !frozenAvatarRef.current) {
      try { selectedCharacter = resolveSoloCharacterProfile(window.localStorage); }
      catch { /* inaccessible browser storage retains legacy fallback */ }
    }
    const runtimeCharacterAssetId = characterAssetId && isCharacterAssetId(characterAssetId)
      ? characterAssetId
      : selectedCharacter.characterAssetId;

    // Declared before synchronous legacy attach; async M3 import also observes it.
    let disposed = false;
    let character: CharacterPresentation | null = null;
    let characterSettled = hideCharacter && !ensembleRef.current;
    let qaActorModelReady = false;
    const frozenEnsemble = ensembleRef.current;
    let qaLastActorCount = -1;
    const qaFormationCopies: THREE.Object3D[] = [];
    const qaFormationEnabled = !frozenEnsemble && hauntedClassroomPresentation && previewActorCount !== undefined;
    const qaCount = () => qaFormationEnabled
      ? Math.min(5, Math.max(0, Math.floor(previewActorCountRef.current ?? 0))) : 1;

    const attachActor = (actor: CharacterPresentation, m3: boolean) => {
      if (disposed) { actor.dispose(); return; }
      if (m3) {
        // M3 detached SkinnedMesh bindings require canonical native bind space.
        if (actor.root.position.lengthSq() !== 0 ||
          actor.root.scale.distanceTo(new THREE.Vector3(1, 1, 1)) > 0.00001 ||
          actor.root.rotation.x !== 0 || actor.root.rotation.y !== 0 || actor.root.rotation.z !== 0) {
          actor.dispose();
          onPresentationFailureRef.current?.("M3 bind-space root is not identity.");
          return;
        }
        host.dataset.m3BindSpace = "native-until-gameplay-assembly-ready";
      } else {
        actor.root.position.set(
          CHARACTER_STAGE_POSITION.x,
          CHARACTER_STAGE_POSITION.y,
          CHARACTER_STAGE_POSITION.z + (neonPresentation ? NEON_CHARACTER_STAGE_Z_OFFSET : 0),
        );
      }
      character = actor;
      diagnostics?.actorCreated();
      characterRef.current = actor;
      actor.setGameActive(isPlayingRef.current);
      if (latestCharacterEventRef.current) actor.handlePresentationEvent(latestCharacterEventRef.current);
      stage.add(actor.root);
      host.dataset.characterAssetId = runtimeCharacterAssetId;
      host.dataset.characterProfileVersion = m3 && frozenAvatarRef.current ? "frozen-match-manifest" : String(selectedCharacter.version);
      host.dataset.characterSource = "loading";
      void actor.load().then(result => {
        if (disposed || character !== actor) return;
        if (!result || result.error || !result.metrics.animationClips.length) {
          // Expose the actual legacy fallback/error to QA without declaring
          // failed actors presentation-ready or weakening multiplayer gates.
          host.dataset.characterSource = result?.source === "fallback" ? "fallback" : "failed";
          if (result?.error) host.dataset.characterError = result.error;
          onPresentationFailureRef.current?.("Nhân vật hoặc animation chưa sẵn sàng.");
          return;
        }
        if (m3) {
          const stageActor = actor as CharacterPresentation & {
            getStage3dNormalization?: () => { scale: number; normalizedHeight: number; attachedMeshes: number } | null;
          };
          const normalization = stageActor.getStage3dNormalization?.();
          if (!normalization || normalization.attachedMeshes < 1) {
            throw new Error("M3 Gameplay skinned actor normalization is missing.");
          }
          host.dataset.m3BindSpace = "attached-normalized-stage3d";
          host.dataset.m3StageScale = normalization.scale.toFixed(4);
          host.dataset.m3StageHeight = normalization.normalizedHeight.toFixed(4);
        }
        characterSettled = true;
        host.dataset.stageActorReadyMs = String(Math.round(performance.now() - presentationInitAt));
        qaActorModelReady = true;
        if (neonPresentation && !m3) applyNeonCharacterFill(actor.root);
        host.dataset.characterSource = result.source;
        host.dataset.characterIdle = result.idleClip ?? "static";
        host.dataset.characterMetrics = JSON.stringify(result.metrics);
      }).catch(error => {
        if (disposed) return;
        host.dataset.characterSource = "failed";
        host.dataset.characterError = error instanceof Error ? error.message : String(error);
        const cause = error instanceof Error ? error.message : String(error);
        onPresentationFailureRef.current?.(
          m3 ? "M3 Stage3D: " + cause : "Không thể tải nhân vật và animation.",
        );
        console.warn("[Stage3D] actor loading failed:", error);
      });
    };

    type RemoteLabel = { sprite: THREE.Sprite; texture: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; atMs: number; eventId: number; frameVisibleEventId?: number };
    type EnsembleEntry = { actor: CharacterPresentation; ready: boolean; label: THREE.Sprite | null; labelSize?: {w:number;h:number}; head: THREE.Bone | null; headEnvelope?: THREE.Box3; returned: boolean; remoteLabel?: RemoteLabel };
    const ensembleEntries = new Map<string, EnsembleEntry>();
    let ensembleOrder: readonly string[] = frozenEnsemble ? initialEnsembleOrder(frozenEnsemble.actors.map(a => a.participantId), frozenEnsemble.seed) : [];
    const ensembleBaseZ = CHARACTER_STAGE_POSITION.z + (neonPresentation ? NEON_CHARACTER_STAGE_Z_OFFSET : 0);
    const ensembleFormationCenterX = frozenEnsemble && !frozenEnsemble.error && frozenEnsemble.actors.length > 0
      ? ensembleCenterX(frozenEnsemble.actors.length) : 0;
    let ensembleFailed = false;
    const failEnsemble = (message: string) => {
      if (disposed) return;
      ensembleFailed = true;
      characterSettled = false;
      host.dataset.characterSource = "failed";
      host.dataset.characterError = message;
      onPresentationFailureRef.current?.(message);
    };
    const findActorHead=(root:THREE.Object3D)=>{
      const skinBones=new Set<THREE.Bone>();
      root.traverse(node=>{
        const mesh=node as THREE.SkinnedMesh;
        if(mesh.isSkinnedMesh) for(const bone of mesh.skeleton?.bones??[]) skinBones.add(bone);
      });
      const heads:THREE.Bone[]=[];
      root.traverse(node=>{
        const bone=node as THREE.Bone;
        if(bone.isBone && skinBones.has(bone) && bone.name.replace(/^mixamorig[:_]?/i,"").toLowerCase()==="head") heads.push(bone);
      });
      return heads.length===1?heads[0]:null;
    };
    // Use the same authored M3 head/head_geo identity as the gameplay portrait,
    // plus the actor's exact assembled hair meshes. Sample once at load,
    // never scan a skin in RAF. The envelope is bone-local, so it follows
    // rotations and score-driven motion rather than a static world-height guess.
    // Other rigs / missing or oversized geometry retain the old conservative box.
    const captureNameHeadEnvelope=(root:THREE.Object3D,head:THREE.Bone):THREE.Box3|undefined=>{
      const meshes=new Set<THREE.Mesh>();
      let face=false,hair=false,vertices=0;
      root.traverse(node=>{
        if(!(node as THREE.Bone).isBone&&/^(?:head|head_geo)$/i.test(node.name)){
          node.traverse(part=>{const mesh=part as THREE.Mesh;if(mesh.isMesh){meshes.add(mesh);face=true;}});
        }
        if(/^m3-hair-/i.test(node.name)){
          const mesh=node as THREE.Mesh;if(mesh.isMesh){meshes.add(mesh);hair=true;}
        }
      });
      if(!face||!hair)return;
      for(const mesh of meshes)vertices+=mesh.geometry?.attributes.position?.count??0;
      if(!vertices||vertices>30000)return;
      root.updateWorldMatrix(true,true);
      const inverse=head.matrixWorld.clone().invert(),point=new THREE.Vector3(),scale=head.getWorldScale(new THREE.Vector3());
      if(![scale.x,scale.y,scale.z].every(n=>Number.isFinite(n)&&n>0))return;
      const envelope=new THREE.Box3();
      for(const mesh of meshes){
        const count=mesh.geometry?.attributes.position?.count??0;
        for(let i=0;i<count;i++){
          mesh.getVertexPosition(i,point);
          point.applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
          if(![point.x,point.y,point.z].every(Number.isFinite))return;
          envelope.expandByPoint(point);
        }
      }
      const size=envelope.getSize(new THREE.Vector3()).multiply(scale),center=envelope.getCenter(new THREE.Vector3()).multiply(scale);
      // Reject an unexpected whole-body node or degenerate attachment rather
      // than infer a crown. A small world margin covers minor jaw/hair motion.
      if(envelope.isEmpty()||![size.x,size.y,size.z].every(n=>Number.isFinite(n)&&n>=.10&&n<=1.9)||center.length()>1.2)return;
      envelope.expandByVector(new THREE.Vector3(.10/scale.x,.13/scale.y,.10/scale.z));
      return envelope;
    };
    type PlateRect={x:number;y:number;w:number;h:number};
    type PlateAnchor={id:string;x:number;top:number;bottom:number;depth:number;pxPerWorld:number;nameW?:number;nameH?:number};
    type PlateChoice={row:number;shift:number};
    // Frozen participant identity, not animated head height/x, owns packing
    // priority. Keep an attached (zero shift) lane while safe; try the other
    // vertical lanes before allowing any horizontal shift. The bounded lateral
    // fallback can never pull a nameplate away from its actual projected head.
    // This is per Stage3D instance (one frozen match), never persisted.
    const plateChoices=new Map<string,PlateChoice>();
    const centeredChoices:PlateChoice[]=Array.from({length:5},(_,row)=>({row,shift:0}));
    const sideChoices:PlateChoice[]=[];
    for(const shift of [-.5,.5,-1,1])for(let row=0;row<5;row++)sideChoices.push({row,shift});
    const packHeadplates=(anchors:readonly PlateAnchor[],width:number,height:number,obstacles:readonly PlateRect[])=>{
      const portrait=height>width,maxW=Math.min(portrait?124:138,Math.max(72,Math.floor((width-16)/3)));
      const top=Math.max(8,Math.round(height*(portrait?.13:.08))),bottom=Math.round(height*(portrait?.65:.84)),gap=4;
      // CSS pixels, not world units or DPR. Edge clamping counts toward this
      // same cap; when even a bounded shift cannot fit, hide rather than lie
      // about which dancer the plate belongs to.
      const overlap=(a:PlateRect,b:PlateRect,padding:number)=>a.x<b.x+b.w+padding&&a.x+a.w+padding>b.x&&a.y<b.y+b.h+padding&&a.y+a.h+padding>b.y;
      const occupied:PlateRect[]=[...obstacles];
      const result=new Map<string,PlateRect>();
      for(const a of [...anchors].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)){
        // Reserve the actual painted name and pointer, not a full-width
        // 118px transparent strip for every short name. Scale down only if
        // the viewport requires it; preserve a bounded lateral cap.
        const nativeW=a.nameW??118,nativeH=a.nameH??22,w=Math.min(maxW,nativeW),h=nativeH*w/nativeW;
        const sideLimit=Math.min(14,w*.12);
        let chosen:PlateRect|undefined, choice:PlateChoice|undefined;
        const previous=plateChoices.get(a.id);
        const tryChoice=(candidate:PlateChoice,padding=gap)=>{
          if(chosen)return;
          const intendedX=a.x-w/2+candidate.shift*sideLimit;
          // Centered lanes are exact, never silently clamped sideways.
          const x=candidate.shift===0?intendedX:Math.max(4,Math.min(width-w-4,intendedX));
          // Spare four CSS pixels between nominal lanes so small changes
          // in animated head heights don't force lane reassignment.
          const y=Math.min(a.top-h-gap-3-candidate.row*(h+gap+4),bottom-h);
          const r={x,y,w,h};
          if(y>=top&&x>=4&&x+w<=width-4&&Math.abs(x+w/2-a.x)<=sideLimit+1e-6&&
              !occupied.some(b=>overlap(r,b,padding))){chosen=r;choice=candidate;}
        };
        // A collision can temporarily raise a name. Do not pin it high
        // forever: compact toward its nearest centered lane with clearance
        // hysteresis before retaining the old lane.
        if(previous?.shift===0){
          for(const candidate of centeredChoices)if(candidate.row<previous.row)tryChoice(candidate,gap+3);
          tryChoice(previous);
        }
        // Do not permanently lock in an off-head fallback: reattach when a
        // centered lane opens with a little extra clearance. This hysteresis
        // avoids side/center oscillation at a marginal collision boundary.
        if(previous?.shift){
          for(const candidate of centeredChoices)tryChoice(candidate,gap+3);
          tryChoice(previous);
        }
        for(const candidate of centeredChoices)tryChoice(candidate);
        for(const candidate of sideChoices)tryChoice(candidate);
        if(chosen&&choice){result.set(a.id,chosen);occupied.push(chosen);plateChoices.set(a.id,choice);}
        // If no safe placement exists, hide the plate for this frame.
        // Keep only its relative preference, never a stale position.
      }
      return result;
    };
    const headPosition=new THREE.Vector3();
    const positionHeadLabels=(entry:EnsembleEntry)=>{
      if(!entry.head || entry.returned){
        if(entry.label)entry.label.visible=false;
        if(entry.remoteLabel)entry.remoteLabel.sprite.visible=false;
        return false;
      }
      entry.head.getWorldPosition(headPosition);
      stage.worldToLocal(headPosition);
      if(!Number.isFinite(headPosition.x)||!Number.isFinite(headPosition.y)||!Number.isFinite(headPosition.z)){
        if(entry.label)entry.label.visible=false;
        if(entry.remoteLabel)entry.remoteLabel.sprite.visible=false;
        return false;
      }
      // Nameplates are laid out after all real actor poses update, using the
      // current camera and all visible heads. Remote timing remains unchanged.
      if(entry.remoteLabel){entry.remoteLabel.sprite.position.copy(headPosition);entry.remoteLabel.sprite.position.y+=.92;}
      return true;
    };
    const plateViewport=new THREE.Vector2(),plateWorld=new THREE.Vector3(),plateNdc=new THREE.Vector3(),plateCamera=new THREE.Vector3(),
      plateCorner=new THREE.Vector3();
    const projectPlatePoint=(point:THREE.Vector3,width:number,height:number)=>{
      plateCamera.copy(point).applyMatrix4(camera.matrixWorldInverse);
      plateCorner.copy(point).project(camera);
      if(plateCamera.z>=-camera.near||![plateCorner.x,plateCorner.y,plateCorner.z,plateCamera.z].every(Number.isFinite))return null;
      return {x:(plateCorner.x+1)*width/2,y:(1-plateCorner.y)*height/2,
        depth:plateCorner.z,pxPerWorld:height*camera.projectionMatrix.elements[5]/(2*Math.abs(plateCamera.z))};
    };
    // Project ALL corners of the measured head-local envelope (or the old
    // world-aligned fallback around the animated joint), including the near
    // side. A near-plane intersection reserves the view instead of laying a
    // plate over a head. No mesh measurement or world AABB scan in RAF.
    const projectHeadBounds=(head:THREE.Vector3,bone:THREE.Bone,envelope:THREE.Box3|undefined,width:number,height:number):PlateRect=>{
      let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
      const xs=envelope?[envelope.min.x,envelope.max.x]:[-.60,.60],
        ys=envelope?[envelope.min.y,envelope.max.y]:[-.40,.75],
        zs=envelope?[envelope.min.z,envelope.max.z]:[-.60,.60];
      for(const dx of xs)for(const dy of ys)for(const dz of zs){
        if(envelope)plateNdc.set(dx,dy,dz).applyMatrix4(bone.matrixWorld);
        else{plateNdc.copy(head);plateNdc.x+=dx;plateNdc.y+=dy;plateNdc.z+=dz;}
        const p=projectPlatePoint(plateNdc,width,height);
        if(!p)return {x:0,y:0,w:width,h:height};
        left=Math.min(left,p.x);right=Math.max(right,p.x);top=Math.min(top,p.y);bottom=Math.max(bottom,p.y);
      }
      return {x:left-2,y:top-2,w:right-left+4,h:bottom-top+4};
    };
    // Frozen roster and HUD share the same committed stage subtree. Cache
    // actual CSS rectangles on size/layout changes; no DOM reads in RAF.
    // If the expected playing HUD cannot be measured, fail closed only for
    // decorative remote labels, not actors, names, or gameplay.
    let cachedRemoteHudObstacles:PlateRect[]|null=null;
    const gameplayHud=frozenEnsemble?host.closest(".audition-stage")?.querySelector(".audition-hud"):null;
    const hudItems=gameplayHud?Array.from(gameplayHud.querySelectorAll(
      ".hud-song,.portrait-top-actions,.level-panel,.leaderboard,.leaderboard .rank-line,.command-zone,.mobile-controls")):[];
    const refreshRemoteHudObstacles=()=>{
      cachedRemoteHudObstacles=null;
      if(!gameplayHud?.isConnected||!frozenEnsemble||!hudItems.length||
        (frozenEnsemble.actors.length>1&&!gameplayHud.querySelector(".leaderboard")))return;
      try{
        const hostRect=host.getBoundingClientRect();
        const rects=hudItems.map(item=>item.getBoundingClientRect());
        const leaderboard=gameplayHud.querySelector(".leaderboard");
        const boardRect=leaderboard?rects[hudItems.indexOf(leaderboard)]:undefined;
        if(frozenEnsemble.actors.length>1&&(!boardRect||boardRect.width<=0||boardRect.height<=0))return;
        cachedRemoteHudObstacles=projectedHudObstacles(hostRect,rects,host.clientWidth,host.clientHeight);
      }catch{/* Optional decoration must not break the rhythm runtime. */}
    };
    const placeEnsembleNameplates=(songTimeMs:number)=>{
      renderer.getSize(plateViewport);
      const width=plateViewport.x,height=plateViewport.y;
      if(width<1||height<1)return;
      camera.updateMatrixWorld();
      const anchors:PlateAnchor[]=[],obstacles:PlateRect[]=[];
      const remoteAnchors:PlateAnchor[]=[];let eligibleCount=0;
      const localEvent=latestCharacterEventRef.current;
      if(isPlayingRef.current&&localEvent&&songTimeMs>=localEvent.actionStartSongTimeMs&&
        songTimeMs-localEvent.actionStartSongTimeMs<REMOTE_JUDGEMENT_WINDOW_MS)
        obstacles.push(localJudgementVisualBounds(width,height));
      for(const [id,entry] of ensembleEntries){
        if(entry.label)entry.label.visible=false;
        const remoteEligible=Boolean(entry.remoteLabel?.sprite.visible);
        if(entry.remoteLabel)entry.remoteLabel.sprite.visible=false;
        if(!entry.ready||entry.returned||!entry.actor.root.visible)continue;
        if(!entry.head)continue;
        if(entry.label)eligibleCount++;
        entry.head.getWorldPosition(plateWorld);
        const head=projectHeadBounds(plateWorld,entry.head,entry.headEnvelope,width,height);
        obstacles.push(head);
        const p=projectPlatePoint(plateWorld,width,height);
        if(!p||p.depth< -1||p.depth>1||p.x<0||p.x>width||p.y<0||p.y>height)continue;
        const anchor={id,x:p.x,top:head.y,bottom:head.y+head.h,depth:p.depth,pxPerWorld:p.pxPerWorld,nameW:entry.labelSize?.w,nameH:entry.labelSize?.h};
        if(entry.label)anchors.push(anchor);
        if(remoteEligible)remoteAnchors.push(anchor);
      }
      const packed=packHeadplates(anchors,width,height,obstacles);
      for(const a of anchors){
        const r=packed.get(a.id),entry=ensembleEntries.get(a.id);
        if(!r||!entry?.label)continue;
        plateWorld.set(2*(r.x+r.w/2)/width-1,1-2*(r.y+r.h/2)/height,a.depth).unproject(camera);
        stage.worldToLocal(plateWorld);
        entry.label.position.copy(plateWorld);entry.label.scale.set(r.w/a.pxPerWorld,r.h/a.pxPerWorld,1);entry.label.visible=true;
      }
      // Remote labels follow exact projected heads. Reserve the packed nameplates and
      // local center legend; use only bounded lateral drift, then hide if no honest lane.
      if(remoteAnchors.length&&cachedRemoteHudObstacles){
        const packedRemote=packRemoteJudgementLabels(remoteAnchors.map(a=>({id:a.id,x:a.x,
          ceilingY:packed.get(a.id)?.y??a.top-8})),width,height,frozenEnsemble?.actors.length??0,
          [...obstacles,...packed.values(),...cachedRemoteHudObstacles]);
        for(const a of remoteAnchors){
          const r=packedRemote.get(a.id),label=ensembleEntries.get(a.id)?.remoteLabel;
          if(!r||!label)continue;
          plateWorld.set(2*(r.x+r.w/2)/width-1,1-2*(r.y+r.h/2)/height,a.depth).unproject(camera);
          stage.worldToLocal(plateWorld);
          label.sprite.position.copy(plateWorld);label.sprite.scale.set(r.w/a.pxPerWorld,r.h/a.pxPerWorld,1);
          label.sprite.visible=true;
          if(diagnostics&&label.sprite.material.opacity>0&&label.frameVisibleEventId!==label.eventId){
            label.frameVisibleEventId=label.eventId;countRemoteLabel("remoteLabelFrameVisible");
          }
        }
      }
      const degraded=String(eligibleCount-packed.size);
      if(host.dataset.ensembleNameLayoutDegraded!==degraded)host.dataset.ensembleNameLayoutDegraded=degraded;
    };
    const positionEnsembleEntry = (id: string, entry: EnsembleEntry, ease: number) => {
      if (!entry.ready) return;
      const index = ensembleOrder.indexOf(id);
      if (index < 0) return;
      const [x,z] = ensemblePosition(index,ensembleOrder.length);
      const root = entry.actor.root;
      root.position.x += (x-root.position.x)*ease;
      root.position.y = CHARACTER_STAGE_POSITION.y;
      root.position.z += (ensembleBaseZ+z-root.position.z)*ease;
    };
    const createEnsembleName = (name: string, local: boolean) => {
      // One 2x canvas per frozen identity; no per-frame paint/upload.
      const canvas = document.createElement("canvas"); canvas.width=248; canvas.height=local?62:44;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("Không thể tạo bảng tên nhân vật.");
      const font="800 32px sans-serif";
      ctx.font=font;
      const nameChars=Array.from(name);let visibleName=name;
      while(ctx.measureText(visibleName).width>232&&nameChars.length){nameChars.pop();visibleName=nameChars.join("")+"…";}
      canvas.width=Math.max(32,Math.ceil(ctx.measureText(visibleName).width+16));
      // Resizing clears the context. Restore the exact font/paint settings.
      ctx.font=font;ctx.textAlign="center";ctx.textBaseline="middle";ctx.lineJoin="round";
      ctx.strokeStyle="#0e1024";ctx.lineWidth=4;ctx.fillStyle=local?"#ffe68b":"#ffffff";
      const centerX=canvas.width/2,textY=canvas.height-22;
      ctx.strokeText(visibleName,centerX,textY);ctx.fillText(visibleName,centerX,textY);
      if(local){
        // Small downward pointer above the local name only. Its reserved
        // strip does not change the name baseline relative to the head.
        ctx.beginPath();ctx.moveTo(centerX-11,3);ctx.lineTo(centerX+11,3);ctx.lineTo(centerX,17);ctx.closePath();
        ctx.stroke();ctx.fill();
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace=THREE.SRGBColorSpace;
      texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map:texture,transparent:true,depthTest:false,depthWrite:false,toneMapped:false,fog:false }));
      label.renderOrder=100;label.visible=false;
      return {label,size:{w:canvas.width/2,h:canvas.height/2}};
    };
    const remoteLabelOutcomes = {
      remotePresentationValidArrival: "valid-arrival",
      remotePresentationActorUnavailable: "actor-unavailable",
      remotePresentationActorRefused: "actor-refused",
      remoteLabelDuplicate: "duplicate",
      remoteLabelExpired: "expired",
      remoteLabelNoHead: "no-head",
      remoteLabelAnchored: "anchored",
      remoteLabelAnchorFailed: "anchor-failed",
      remoteLabelFrameVisible: "eligible-frame",
    } as const;
    const countRemoteLabel = (key: keyof typeof remoteLabelOutcomes) => {
      if (!diagnostics) return;
      const prior=Number(host.dataset[key]??0);
      host.dataset[key]=String(Math.min(9999, Number.isFinite(prior)?prior+1:1));
      if (stageDiagnosticScope) diagnostics.recordRemotePresentation(stageDiagnosticScope, "stage", remoteLabelOutcomes[key]);
    };
    const dispatchRemotePresentation = (id: string, event: CharacterPresentationEvent) => {
      const now = getSongTimeMsRef.current?.();
      if (disposed || !frozenEnsemble || ensembleFailed || id === frozenEnsemble.localParticipantId || !isPlayingRef.current ||
          now === undefined || !Number.isFinite(now) || !Number.isFinite(event.actionStartSongTimeMs) || !Number.isSafeInteger(event.eventId) || now < event.actionStartSongTimeMs ||
          !Number.isFinite(event.remoteActionUntilSongTimeMs) || now >= (event.remoteActionUntilSongTimeMs ?? 0)) return;
      countRemoteLabel("remotePresentationValidArrival");
      const entry = ensembleEntries.get(id);
      if (!entry?.ready || entry.returned) { countRemoteLabel("remotePresentationActorUnavailable"); return; } // no deferred event
      if (entry.remoteLabel && event.eventId<=entry.remoteLabel.eventId) {
        countRemoteLabel("remoteLabelDuplicate"); return;
      }
      // The parent has already accepted this genuine peer judgement with its
      // exact frozen scope, original song time and monotonic cursor. An
      // optional animation/clip refusal (e.g. no MISS clip) is not a
      // judgement refusal. Keep the head label independent of choreography.
      try {
        if (!entry.actor.handlePresentationEvent(event, now)) countRemoteLabel("remotePresentationActorRefused");
      } catch { countRemoteLabel("remotePresentationActorRefused"); }
      try {
        if (!entry.head || !Number.isFinite(event.actionStartSongTimeMs) ||
            now-event.actionStartSongTimeMs >= REMOTE_JUDGEMENT_WINDOW_MS) {
          countRemoteLabel(entry.head?"remoteLabelExpired":"remoteLabelNoHead");
          if (entry.remoteLabel) entry.remoteLabel.sprite.visible=false;
          return;
        }
        if (!entry.remoteLabel) {
          const canvas = document.createElement("canvas");
          canvas.width=REMOTE_JUDGEMENT_CANVAS_WIDTH;canvas.height=REMOTE_JUDGEMENT_CANVAS_HEIGHT;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          const texture = new THREE.CanvasTexture(canvas);
          // The shared painter emits display sRGB colors, like the main DOM canvas.
          // Keep UI artwork out of the stage lighting/tone-mapping pipeline.
          texture.colorSpace = THREE.SRGBColorSpace;
          const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent:true, depthTest:false, depthWrite:false, toneMapped:false, fog:false }));
          sprite.renderOrder=101;
          sprite.scale.set(1.9,.475,1); sprite.visible=false;
          stage.add(sprite);
          entry.remoteLabel = { sprite, texture, ctx, atMs: event.actionStartSongTimeMs, eventId:event.eventId };
        }
        const label = entry.remoteLabel;
        // Fail closed if the browser cannot paint this event: never keep the
        // old label or make a half-drawn canvas eligible on the next RAF.
        label.sprite.visible=false;label.atMs=-Infinity;label.eventId=event.eventId;
        paintJudgementVisual(label.ctx,event.judgement,event.presentationPerfectStreak);
        label.atMs=event.actionStartSongTimeMs;
        label.texture.needsUpdate=true;
        label.sprite.visible=positionHeadLabels(entry);
        label.sprite.material.opacity=0;
        countRemoteLabel(label.sprite.visible?"remoteLabelAnchored":"remoteLabelAnchorFailed");
      } catch { /* Remote presentation is optional/lossy and never blocks the match. */ }
    };
    if (frozenEnsemble && remotePresentationDispatchRef) remotePresentationDispatchRef.current = dispatchRemotePresentation;
    const attachEnsembleActor = (identity: EnsembleActorIdentity, actor: CharacterPresentation) => {
      if (disposed || ensembleEntries.has(identity.participantId)) { actor.dispose(); return; }
      const m3 = Boolean(identity.appearance);
      if (m3 && (actor.root.position.lengthSq() !== 0 || actor.root.scale.distanceTo(new THREE.Vector3(1,1,1)) > .00001 ||
        actor.root.rotation.x !== 0 || actor.root.rotation.y !== 0 || actor.root.rotation.z !== 0)) {
        actor.dispose(); failEnsemble("M3 bind-space root is not identity."); return;
      }
      const entry: EnsembleEntry = { actor, ready:false, label:null, head:null, returned:false };
      ensembleEntries.set(identity.participantId, entry);
      ensembleActorsRef.current.set(identity.participantId, actor);
      diagnostics?.actorCreated();
      actor.setVisible(false);
      actor.setGameActive(isPlayingRef.current);
      if (identity.participantId === frozenEnsemble?.localParticipantId) {
        characterRef.current = actor;
        if (latestCharacterEventRef.current) actor.handlePresentationEvent(latestCharacterEventRef.current);
      }
      stage.add(actor.root);
      void actor.load().then(result => {
        if (disposed || ensembleEntries.get(identity.participantId) !== entry) return;
        if (!result || result.source !== "gltf" || result.error || !result.metrics.animationClips.length)
          throw Error("Nhân vật hoặc animation chưa sẵn sàng.");
        if (m3) {
          const normalization = (actor as CharacterPresentation & { getStage3dNormalization?: () => { attachedMeshes:number } | null }).getStage3dNormalization?.();
          if (!normalization || normalization.attachedMeshes < 1) throw Error("M3 gameplay attached normalization unavailable.");
        } else if (neonPresentation) applyNeonCharacterFill(actor.root);
        entry.head=findActorHead(actor.root);
        if (entry.head) {
          try {
            const name = identity.accountLevel === undefined ? identity.displayName : `Lv.${identity.accountLevel} ${identity.displayName}`;
            if(m3){
              try{entry.headEnvelope=captureNameHeadEnvelope(actor.root,entry.head);}
              catch{/* Optional geometry witness failed: keep the conservative box. */}
            }
            const nameplate=createEnsembleName(name, identity.participantId === frozenEnsemble?.localParticipantId);
            entry.label=nameplate.label;entry.labelSize=nameplate.size;
            stage.add(entry.label);
          } catch {
            if(entry.label){stage.remove(entry.label);entry.label.material.map?.dispose();entry.label.material.dispose();entry.label=null;}
            host.dataset.ensembleNameLabelFailed=String(Number(host.dataset.ensembleNameLabelFailed??0)+1);
          }
        } else host.dataset.ensembleHeadAnchorMissing=String(Number(host.dataset.ensembleHeadAnchorMissing??0)+1);
        entry.ready = true;
        positionEnsembleEntry(identity.participantId, entry, 1);
        positionHeadLabels(entry);
        actor.setVisible(!entry.returned);
        const count = [...ensembleEntries.values()].filter(e => e.ready).length;
        host.dataset.ensembleReadyCount = String(count);
        if (!ensembleFailed && count === frozenEnsemble?.actors.length) {
          characterSettled = true;
          host.dataset.characterSource = "gltf";
          host.dataset.stageActorReadyMs = String(Math.round(performance.now()-presentationInitAt));
        }
      }).catch(error => {
        if (disposed || ensembleEntries.get(identity.participantId) !== entry) return;
        entry.ready = false;
        actor.setVisible(false);
        if (entry.label) { stage.remove(entry.label); entry.label.material.map?.dispose(); entry.label.material.dispose(); entry.label=null; }
        failEnsemble(error instanceof Error ? error.message : "Không thể tải nhân vật.");
      });
    };
    if (frozenEnsemble) {
      host.dataset.ensembleRequiredCount = String(frozenEnsemble.actors.length);
      host.dataset.ensembleHeadAnchorMissing="0";
      host.dataset.ensembleNameLabelFailed="0";
      host.dataset.ensembleReadyCount = "0";
      host.dataset.characterSource = "loading";
      if (hideCharacter || frozenEnsemble.error) failEnsemble(frozenEnsemble.error ?? "Không thể ẩn nhân vật trong trận multiplayer.");
      else for (const identity of frozenEnsemble.actors) {
        if (identity.appearance) {
          void import("./character/M3GameplayQaActor").then(({ M3GameplayQaActor }) => {
            if (!disposed) attachEnsembleActor(identity, new M3GameplayQaActor(identity.assetId, identity.appearance!, identity.releaseVersion, true));
          }).catch(() => failEnsemble("Không thể khởi tạo M3 Stage3D."));
        } else attachEnsembleActor(identity, CharacterActor.fromAssetId(identity.assetId, identity.releaseVersion));
      }
    } else if (!hideCharacter) {
      let m3Choice: ReturnType<typeof resolveM3Stage3dAvatar> | "blocked" = null;
      if (frozenAvatarRef.current) {
        try { m3Choice = resolveM3Stage3dAvatar(frozenAvatarRef.current); }
        catch (error) {
          m3Choice = "blocked";
          host.dataset.characterError = error instanceof Error ? error.message : String(error);
          onPresentationFailureRef.current?.(host.dataset.characterError);
        }
      }
      if (m3Choice === "blocked") {
        host.dataset.characterSource = "blocked";
      } else if (m3Choice) {
        if (m3Choice.assetId !== runtimeCharacterAssetId ||
          !Number.isInteger(m3FrozenReleaseVersion) || (m3FrozenReleaseVersion ?? -1) < 0) {
          host.dataset.characterSource = "blocked";
          onPresentationFailureRef.current?.("M3 MatchManifest identity/release mismatch.");
        } else {
          // Legacy C1/C4 clients never import M3 actor/retarget chunks.
          void import("./character/M3GameplayQaActor").then(({ M3GameplayQaActor }) => {
            if (!disposed) attachActor(new M3GameplayQaActor(
              m3Choice.assetId, m3Choice.appearance, m3FrozenReleaseVersion, true,
            ), true);
          }).catch(error => {
            if (disposed) return;
            host.dataset.characterError = error instanceof Error ? error.message : String(error);
            onPresentationFailureRef.current?.("Không thể khởi tạo M3 Stage3D.");
          });
        }
      } else if (getCharacterCatalogEntry(runtimeCharacterAssetId)?.m3RigFamily) {
        // Local Solo only. A frozen manifest must always take the validated
        // branch above; never substitute a local look for a frozen identity.
        const appearance = !frozenAvatarRef.current && selectedCharacter.characterAssetId === runtimeCharacterAssetId
          ? parseM3LobbyAppearance(runtimeCharacterAssetId, selectedCharacter) : null;
        host.dataset.characterAssetId = runtimeCharacterAssetId;
        host.dataset.characterProfileVersion = String(selectedCharacter.version);
        if (!appearance) {
          host.dataset.characterSource = "blocked";
          onPresentationFailureRef.current?.("M3 Solo profile is unavailable or invalid.");
        } else {
          host.dataset.characterSource = "loading";
          void import("./character/M3GameplayQaActor").then(({ M3GameplayQaActor }) => {
            // Solo uses the existing local animation release resolution;
            // multiplayer still requires its exact frozen release version.
            if (!disposed) attachActor(new M3GameplayQaActor(
              runtimeCharacterAssetId, appearance, undefined, true,
            ), true);
          }).catch(error => {
            if (disposed) return;
            host.dataset.characterSource = "failed";
            host.dataset.characterError = error instanceof Error ? error.message : String(error);
            onPresentationFailureRef.current?.("Không thể khởi tạo M3 Solo.");
          });
        }
      } else {
        attachActor(CharacterActor.fromAssetId(runtimeCharacterAssetId), false);
      }
    } else {
      host.dataset.characterSource = "hidden";
    }

    // QA-only arrangement: one real CharacterActor/mixer and up to four
    // lightweight SkeletonUtils visual clones. No extra GLB loads, schedulers,
    // network participants or animation mixers; selection does not remount scene.
    const syncQaFormation = () => {
      if (!qaFormationEnabled || !character || !qaActorModelReady) return;
      const count = qaCount();
      if (count === qaLastActorCount) return;
      qaLastActorCount = count;
      character.root.visible = count > 0;
      const positions = HAUNTED_PREVIEW_POSITIONS[Math.max(1,count)] ?? HAUNTED_PREVIEW_POSITIONS[1];
      if (count > 0) {
        character.root.position.set(positions[0][0], CHARACTER_STAGE_POSITION.y, positions[0][1]);
      }
      while (qaFormationCopies.length < Math.max(0,count-1)) {
        const clone = cloneSkinnedActor(character.root);
        clone.name = "HauntedClassroomQaFormationCopy";
        stage.add(clone);
        qaFormationCopies.push(clone);
      }
      for (let i = 0; i < qaFormationCopies.length; i++) {
        const clone = qaFormationCopies[i];
        clone.visible = i < count-1;
        if (clone.visible) clone.position.set(
          positions[i+1][0], CHARACTER_STAGE_POSITION.y, positions[i+1][1],
        );
      }
      host.dataset.qaVisibleActors = String(count);
      host.dataset.qaFormationMode = "visual-clones";
    };

    const cameraTarget = (portrait: boolean) => {
      const frame = getCharacterCameraFrame(cameraPresetRef.current, portrait);
      return neonPresentation
        ? getNeonGameplayCameraFrame(frame, portrait)
        : basketballPresentation ? getBasketballGameplayCameraFrame(frame, portrait)
        : hauntedClassroomPresentation
          ? getHauntedClassroomFrame(frame, portrait)
          : frame;
    };

    let hasSized = false;
    const resize = () => {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      const portrait = height > width;
      const target = cameraTarget(portrait);
      if (!hasSized) {
        camera.fov = target.fov;
        camera.position.set(0, target.y, target.z);
        cameraLookTarget.set(0, target.targetY, target.targetZ);
        camera.lookAt(cameraLookTarget);
        hasSized = true;
      }
      const renderedAspect = width / height;
      camera.aspect = visualCompareMode && neonPresentation
        ? renderedAspect * NEON_GOLDEN_COMPARE_HORIZONTAL_FOV_SCALE
        : renderedAspect;
      camera.updateProjectionMatrix();
      // Preserve compare-only Retina backing through all resize callbacks.
      // The previous 1x override silently discarded the 2x initialization.
      renderer.setPixelRatio(
        visualCompareMode ? comparePixelRatio : getStagePixelRatio(neonPresentation),
      );
      renderer.setSize(width, height, false);
      if(frozenEnsemble)refreshRemoteHudObstacles();
      if (visualCompareMode) {
        host.dataset.visualCompareCanonicalWidth = String(NEON_GOLDEN_COMPARE_WIDTH);
        host.dataset.visualCompareCanonicalHeight = String(NEON_GOLDEN_COMPARE_HEIGHT);
        host.dataset.visualCompareAspect = String(NEON_GOLDEN_COMPARE_WIDTH / NEON_GOLDEN_COMPARE_HEIGHT);
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(host);
    // The live rank row order can change without changing the union of the
    // occupied row rectangles; observe sizes to catch real layout mutations.
    const hudObserver=gameplayHud&&frozenEnsemble?new ResizeObserver(refreshRemoteHudObstacles):null;
    if(hudObserver&&gameplayHud){
      hudObserver.observe(gameplayHud);
      for(const item of hudItems)hudObserver.observe(item);
    }
    resize();

    const clock = new THREE.Clock();
    let lastPresentationCamera = "gameplay_portrait_locked";
    let firstPresentationFrame = true;
    let presentationReadySent = false;
    // Camera-only offset: if assets load after audio begins, still show the
    // full authored intro after reveal. Gameplay/animation get real song time.
    let cameraIntroOriginSongMs = 0;
    let raf = 0;
    let renderFailed=false;
    let portraitInFlight=false,nextPortraitAt=0;
    const portraitAttempts=new Set<string>();
    const captureMissingResultsPortrait=()=>{
      const request=portraitCaptureRef.current;
      if(!request?.active||!frozenEnsemble||frozenEnsemble.error||ensembleFailed||disposed||renderFailed||document.hidden||isPlayingRef.current
        ||request.matchId!==cinematicMatchId||request.ensembleKey!==frozenEnsemble.key||ensembleRef.current?.key!==frozenEnsemble.key
        ||portraitInFlight||performance.now()<nextPortraitAt)return;
      for(const identity of frozenEnsemble.actors){
        const id=identity.participantId,entry=ensembleEntries.get(id),look=gameplayPortraitLookKey(frozenEnsemble.key,identity);
        if(!entry?.ready||entry.returned||!entry.actor.root.visible||!entry.head||portraitAttempts.has(id)||request.missing[id]!==look)continue;
        portraitAttempts.add(id);portraitInFlight=true;
        const actor=entry.actor,scope=request.scopeKey;
        void renderGameplayActorPortrait(renderer,scene,actor.root,entry.head).then(src=>{
          const latest=portraitCaptureRef.current;
          if(!src||disposed||renderFailed||document.hidden||isPlayingRef.current||!latest?.active||latest.scopeKey!==scope
            ||latest.matchId!==cinematicMatchId||latest.ensembleKey!==frozenEnsemble.key||ensembleRef.current?.key!==frozenEnsemble.key
            ||latest.missing[id]!==look||ensembleEntries.get(id)!==entry||entry.actor!==actor||entry.returned)return;
          latest.onCapture(scope,id,look,src);
        }).catch(()=>{/* Actual capture unavailable: truthful initials. */}).finally(()=>{
          portraitInFlight=false;nextPortraitAt=performance.now()+150;
        });
        break;
      }
    };
    const reportRenderFailure=()=>{
      if(disposed||renderFailed)return;
      renderFailed=true; cancelAnimationFrame(raf); raf=0;
      host.dataset.presentationReady="0"; host.dataset.stageError="WebGL render unavailable";
      onPresentationFailureRef.current?.("Không thể hiển thị sân khấu 3D trên thiết bị.");
    };
    const onContextLost=()=>{if(frozenEnsemble)reportRenderFailure();};
    if(frozenEnsemble)renderer.domElement.addEventListener("webglcontextlost",onContextLost);
    const scheduleFrame = () => {
      if (disposed || renderFailed || document.hidden || raf !== 0) return;
      raf = requestAnimationFrame(animate);
    };
    const animate = () => {
      raf = 0;
      if (disposed || renderFailed) return;
      if (document.hidden) return;
      const diagnosticFrameStart = diagnostics ? performance.now() : 0;
      const delta = Math.min(clock.getDelta(), .1);
      const liveTime = clock.elapsedTime;
      const t = Number.isFinite(fixedPresentationTimeSeconds)
        ? Math.max(0, fixedPresentationTimeSeconds ?? 0)
        : liveTime;
      const songTimeMs = visualCompareMode
        ? Math.max(STAGE_VISUAL_COMPARE_SONG_TIME_MS, t * 1000)
        : (getSongTimeMsRef.current?.() ?? 0);
      const portrait = host.clientHeight > host.clientWidth;
      const cameraSongTimeMs = Math.max(0, songTimeMs - cameraIntroOriginSongMs);
      const fixedMatchCamera = Boolean(cinematicMatchId && matchCameraModeRef.current === "fixed" && !visualCompareMode);
      const basePose = fixedMatchCamera
        ? getStagePresentationCameraPose(songTimeMs,false,portrait,cameraPresetRef.current)
        : cinematicMatchId && !visualCompareMode && !skipIntroCamera
        ? getMatchStageCameraPose(cameraSongTimeMs, isPlayingRef.current, portrait, cameraPresetRef.current, cinematicMatchId)
        : getStagePresentationCameraPose(
          songTimeMs,
          visualCompareMode ? false : isPlayingRef.current && !skipIntroCamera,
          portrait,
          cameraPresetRef.current,
        );
      const neonPose = getNeonPresentationPose(basePose, neonPresentation, portrait);
      const basketballPose = getBasketballPresentationPose(neonPose, basketballPresentation, portrait);
      const classroomPose: StageCameraPose = hauntedClassroomPresentation && portrait
        && basketballPose.preset === "gameplay_portrait_locked"
        ? { ...basketballPose, ...getHauntedClassroomFrame(basketballPose, portrait) }
        : basketballPose;
      const stagePose = visualCompareMode && neonPresentation
        ? getNeonGoldenComparePose(neonPose)
        : classroomPose;
      const pose = frozenEnsemble && !visualCompareMode
        ? {...stagePose,targetX:stagePose.targetX+ensembleFormationCenterX,
            fov:ensembleSafeVerticalFov(stagePose.fov,camera.aspect,stagePose.x,stagePose.z,ensembleBaseZ,frozenEnsemble.actors.length)}
        : stagePose;
      host.dataset.presentationCamera = pose.preset;
      if (qaFormationEnabled) {
        // iPhone QA instrumentation: confirms the camera pose remains exactly
        // unchanged while the owner switches between 0 and 5 actors.
        host.dataset.qaCameraFrame = [
          pose.fov, pose.x, pose.y, pose.z,
          pose.targetX, pose.targetY, pose.targetZ,
        ].map(value => value.toFixed(3)).join(":");
      }
      const shotChanged = pose.preset !== lastPresentationCamera;
      // Match camera styles use continuous, authored rails. The solo legacy
      // retains hard cuts at its named cinematic shot boundaries.
      const cutToIntroShot = !cinematicMatchId && shotChanged && pose.preset !== "gameplay_portrait_locked";
      const cameraEase = pose.preset === "gameplay_portrait_locked"
        ? 1 - Math.pow(1 - .14, delta * 60)
        : 1 - Math.pow(1 - .20, delta * 60);

      // Audition-style intro shots are cuts between safe compositions, not one
      // continuous camera rail through stage geometry. Snap at intro-shot
      // boundaries, then keep the subtle motion inside each shot. Blend only
      // when returning to the locked gameplay camera.
      if (fixedMatchCamera || visualCompareMode || cutToIntroShot || (Boolean(cinematicMatchId) && firstPresentationFrame) || (skipIntroCamera && firstPresentationFrame)) {
        // Visual comparison must be bit-stable: never depend on how many RAFs
        // elapsed before the screenshot was taken.
        camera.position.set(pose.x, pose.y, pose.z);
        camera.fov = pose.fov;
        cameraLookTarget.set(pose.targetX, pose.targetY, pose.targetZ);
      } else {
        camera.position.x += (pose.x - camera.position.x) * cameraEase;
        camera.position.y += (pose.y - camera.position.y) * cameraEase;
        camera.position.z += (pose.z - camera.position.z) * cameraEase;
        camera.fov += (pose.fov - camera.fov) * cameraEase;
        cameraLookTarget.x += (pose.targetX - cameraLookTarget.x) * cameraEase;
        cameraLookTarget.y += (pose.targetY - cameraLookTarget.y) * cameraEase;
        cameraLookTarget.z += (pose.targetZ - cameraLookTarget.z) * cameraEase;
      }
      lastPresentationCamera = pose.preset;
      camera.lookAt(cameraLookTarget);
      camera.updateProjectionMatrix();
      if (frozenEnsemble) {
        ensembleOrder = updateEnsembleOrder(ensembleOrder, ensembleScoresRef.current ?? {});
        if (host.dataset.ensembleFrontParticipantId !== (ensembleOrder[0] ?? "")) host.dataset.ensembleFrontParticipantId = ensembleOrder[0] ?? "";
        const ease = 1-Math.pow(1-.16,delta*60);
        for (const [id,entry] of ensembleEntries) {
          if((entry.returned || (!isPlayingRef.current && verifiedReturnedPeerIdsRef.current?.includes(id))) && id!==frozenEnsemble.localParticipantId){
            entry.returned=true;
            entry.actor.setVisible(false);
            if(entry.label)entry.label.visible=false;
            if(entry.remoteLabel)entry.remoteLabel.sprite.visible=false;
            continue;
          }
          if (!entry.ready) continue;
          positionEnsembleEntry(id,entry,ease);
          entry.actor.update(delta,t,songTimeMs);
          const anchored=positionHeadLabels(entry);
          if (entry.remoteLabel) {
            const label = entry.remoteLabel;
            const age = songTimeMs-label.atMs;
            label.sprite.visible = anchored && isPlayingRef.current && age >= 0 && age < REMOTE_JUDGEMENT_WINDOW_MS;
            label.sprite.material.opacity=Math.max(0,Math.min(1,age/100,(REMOTE_JUDGEMENT_WINDOW_MS-age)/180));
          }
        }
        placeEnsembleNameplates(songTimeMs);
      } else character?.update(delta, t, songTimeMs);
      syncQaFormation();
      if (stageEnvironment.root.visible) {
        stageEnvironment.setPresentationCamera(pose.preset);
        stageEnvironment.update(t, songTimeMs, bpmRef.current, isPlayingRef.current);
      } else {
        const signPulse = 1 + Math.max(0, Math.sin(t * Math.PI * 4.266)) * .008;
        sign.scale.set(signPulse, signPulse, signPulse);
      }
      try {
        if(frozenEnsemble && renderContext.isContextLost()){reportRenderFailure();return;}
        renderer.render(scene, camera);
        if(frozenEnsemble && renderContext.isContextLost()){reportRenderFailure();return;}
      } catch(error){if(!frozenEnsemble)throw error;reportRenderFailure();return;}
      if(renderFailed)return;
      firstPresentationFrame = false;
      if (!presentationReadySent && stageSettled && characterSettled) {
        presentationReadySent = true;
        cameraIntroOriginSongMs = songTimeMs;
        host.dataset.presentationReady = "1";
        host.dataset.stageFirstReadyFrameMs = String(Math.round(performance.now() - presentationInitAt));
        onPresentationReadyRef.current?.();
      }
      // Best-effort Results-only work AFTER actual main frame, never on song
      // clock/START path or beat-critical gameplay.
      captureMissingResultsPortrait();
      if (diagnostics) diagnostics.frame(diagnosticFrameStart, performance.now() - diagnosticFrameStart);
      scheduleFrame();
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
        return;
      }
      scheduleFrame();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    scheduleFrame();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      observer.disconnect();
      hudObserver?.disconnect();
      diagnostics?.unbindRenderer(renderer);
      if (remotePresentationDispatchRef?.current === dispatchRemotePresentation) remotePresentationDispatchRef.current = null;
      for (const [id,entry] of ensembleEntries) {
        if (ensembleActorsRef.current.get(id) === entry.actor) ensembleActorsRef.current.delete(id);
        if (characterRef.current === entry.actor) characterRef.current = null;
        stage.remove(entry.actor.root);
        entry.actor.dispose();
        diagnostics?.actorDisposed();
        if (entry.remoteLabel) {
          stage.remove(entry.remoteLabel.sprite);
          entry.remoteLabel.texture.dispose();
          entry.remoteLabel.sprite.material.dispose();
        }
        if (entry.label) {
          stage.remove(entry.label);
          entry.label.material.map?.dispose();
          entry.label.material.dispose();
        }
      }
      ensembleEntries.clear();
      if (character) diagnostics?.actorDisposed();
      // The visual copies share geometry and materials with the loaded actor;
      // detach them before disposing the authoritative CharacterActor resources.
      for (const clone of qaFormationCopies) stage.remove(clone);
      qaFormationCopies.length = 0;
      character?.dispose();
      stageEnvironment.dispose();
      if (character && characterRef.current === character) characterRef.current = null;
      disposeObjectResources(scene);
      if(frozenEnsemble)renderer.domElement.removeEventListener("webglcontextlost",onContextLost);
      renderer.dispose();
      // Explicitly release backing stores when this scene is removed, instead
      // of retaining a second WebGL context until Safari decides to run GC.
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
      scene.clear();
    };
  }, [stageEntry, neonPresentation, hideCharacter, visualCompareMode, fixedPresentationTimeSeconds, characterAssetId, frozenActorKey, m3FrozenReleaseVersion, skipIntroCamera, cinematicMatchId, ensembleKey, remotePresentationDispatchRef]);

  return (
    <div
      ref={hostRef}
      className="stage-3d"
      data-camera-preset={cameraPreset}
      data-match-camera-mode={matchCameraMode}
      data-preview-actor-count={!ensemble && hauntedClassroomPresentation && previewActorCount !== undefined ? Math.min(5,Math.max(0,previewActorCount)) : undefined}
      data-selected-stage-id={selectedStageId ?? DEFAULT_STAGE_ID}
      data-stage-catalog-id={selectedStageEntry.id}
      data-visual-compare-mode={visualCompareMode ? "1" : "0"}
      data-stage-environment-kind={selectedStageEntry.kind}
      data-stage-catalog-status={selectedStageEntry.status}
      data-stage-selectable={String(selectedStageEntry.selectable)}
      data-stage-runtime-fallback={String(selectedStageEntry.id !== stageEntry.id)}
      data-stage-runtime-catalog-id={stageEntry.id}
      data-stage-runtime-asset-id={stageEntry.runtimeAssetId}
      data-stage-presentation-profile={stageEntry.presentationProfileId}
      aria-label="3D music performance stage"
    />
  );
}

function createSpeaker(parent: THREE.Group, x: number, y: number, accent: number, scale = 1) {
  const group = new THREE.Group(); group.position.set(x, y, -1.55); group.scale.setScalar(scale);
  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(.9, 3.3, .8), new THREE.MeshStandardMaterial({ color: 0x101020, roughness: .6 }));
  cabinet.position.y = -1.25; group.add(cabinet);
  for (const [yy, size] of [[-.35, .34], [-1.05, .25]] as const) {
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(size, size * 1.15, .12, 24), new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: .75 }));
    cone.rotation.x = Math.PI / 2; cone.position.set(0, yy, .43); group.add(cone);
  }
  parent.add(group);
}

function makeNeonSignTexture() {
  const canvas = document.createElement("canvas"); canvas.width = 900; canvas.height = 260;
  const ctx = canvas.getContext("2d")!; ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = "900 78px Arial Black, Arial, sans-serif";
  ctx.shadowColor = "#ff4fd8"; ctx.shadowBlur = 28; ctx.fillStyle = "#f67ce8"; ctx.fillText("AUDITION", 450, 145);
  ctx.shadowBlur = 12; ctx.font = "700 34px Arial, sans-serif"; ctx.fillStyle = "#f2dcff"; ctx.fillText("CLUB", 450, 62);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; return texture;
}
