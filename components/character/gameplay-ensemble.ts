import type { MatchManifest, M3LobbyAppearance } from "../../multiplayer/types";
import {BOSS_ROOM_MODE,isOfficialBossFrozenRoster} from "../../multiplayer/boss-room-contract";
import { assertLocalBossPracticeManifest } from "../../multiplayer/boss-practice-contract";
import { avatarCharacterAssetId } from "../../multiplayer/avatar-character";
import { deriveDeterministicSeed } from "../../multiplayer/determinism";
import { parseAccountLevel } from "../../multiplayer/progression-contract";
import { accountIdFromParticipant } from "../../multiplayer/progression-frozen";
import { CHARACTER_CATALOG_VERSION, isCharacterAssetId, type CharacterAssetId } from "./character-catalog";
import { NORMALIZED_CHARACTER_HEIGHT } from "./framing";
import { frozenStageActorIdentityKey, resolveM3Stage3dAvatar, isM3Stage3dRuntimeVersion } from "./m3-stage3d-qa-gate";

export type EnsembleActorIdentity = Readonly<{
  participantId: string;
  displayName: string;
  accountLevel?: number;
  slotIndex: number;
  assetId: CharacterAssetId;
  appearance: M3LobbyAppearance | null;
  releaseVersion: number;
}>;
export type GameplayEnsemble = Readonly<{
  key: string;
  localParticipantId: string;
  seed: number;
  actors: readonly EnsembleActorIdentity[];
  error: string | null;
}>;
export type EnsembleScores = Readonly<Record<string, number | null | undefined>>;

/** Only the immutable canonical match roster can create multiplayer actors. */
export function resolveGameplayEnsemble(manifest: MatchManifest, localParticipantId: string): GameplayEnsemble {
  return resolveEnsemble(manifest, localParticipantId, false);
}

/** Local practice only; never used by canonical room resolution. */
export function resolveBossPracticeEnsemble(manifest: MatchManifest, localParticipantId: string): GameplayEnsemble {
  return resolveEnsemble(manifest, localParticipantId, true);
}

function resolveEnsemble(manifest: MatchManifest, localParticipantId: string, practice: boolean): GameplayEnsemble {
  try {
    if (practice) {
      assertLocalBossPracticeManifest(manifest);
      if (!manifest.participants.some(p => p.participantId === localParticipantId && p.kind === "human"))
        throw Error("Missing practice human.");
    }
    const officialBoss=!practice&&manifest.gameplay.modeId===BOSS_ROOM_MODE;
    if(officialBoss&&(!isOfficialBossFrozenRoster(manifest)||!manifest.participants.some(p=>p.participantId===localParticipantId&&p.kind==="human")))throw Error("Invalid official Boss roster.");
    if (!manifest.matchId || !Number.isInteger(manifest.gameplay.seed) || manifest.gameplay.seed < 0 || manifest.gameplay.seed > 0xffffffff ||
      !Number.isInteger(manifest.content.animationReleaseVersion) || manifest.content.animationReleaseVersion < 0 ||
      manifest.participants.length < 1 || manifest.participants.length > 5) throw Error("Invalid frozen gameplay roster.");
    const ids = new Set<string>(), slots = new Set<number>();
    const identities = manifest.participants.map(p => {
      if ((p.kind !== "human" && !((practice||officialBoss) && p.kind === "bot")) || !p.participantId?.trim() || !p.displayName?.trim() || ids.has(p.participantId) ||
        !Number.isInteger(p.slotIndex) || p.slotIndex < 0 || p.slotIndex > 5 || slots.has(p.slotIndex)) throw Error("Invalid frozen human identity/slot.");
      ids.add(p.participantId); slots.add(p.slotIndex);
      if (!p.avatar || (p.avatar.characterAssetId !== undefined && (typeof p.avatar.characterAssetId !== "string" || !p.avatar.characterAssetId.trim())) || (p.avatar.characterAssetId === undefined && (typeof p.avatar.characterId !== "string" || !p.avatar.characterId.trim()))) throw Error("Frozen character identity is missing or invalid.");
      const assetId = avatarCharacterAssetId(p.avatar);
      if (!isCharacterAssetId(assetId)) throw Error("Unknown frozen character.");
      const m3 = resolveM3Stage3dAvatar(p.avatar);
      if ((practice||officialBoss) && !m3) throw Error("Practice actor requires a valid M3 appearance.");
      const appearance = m3 ? Object.freeze({ ...m3.appearance, m3Outfit: Object.freeze({ ...m3.appearance.m3Outfit }) }) : null;
      const accountLevel = p.kind === "human" && accountIdFromParticipant(p.participantId) ? parseAccountLevel(p.accountLevel) : null;
      return { actor: Object.freeze({ participantId: p.participantId, displayName: p.displayName, slotIndex: p.slotIndex,
        ...(accountLevel !== null ? { accountLevel } : {}),
        assetId, appearance, releaseVersion: manifest.content.animationReleaseVersion }), avatarKey: frozenStageActorIdentityKey(p.avatar) };
    }).sort((a,b) => a.actor.participantId < b.actor.participantId ? -1 : a.actor.participantId > b.actor.participantId ? 1 : 0);
    if (!ids.has(localParticipantId)) throw Error("Frozen local participant missing.");
    const runtimeVersion = manifest.content.characterRuntimeVersion;
    const hasM3 = identities.some(i=>Boolean(i.actor.appearance));
    if (hasM3 ? !isM3Stage3dRuntimeVersion(runtimeVersion) : runtimeVersion !== "character-catalog:v"+CHARACTER_CATALOG_VERSION) throw Error("Frozen actor runtime mismatch.");
    if (!/^sha256:[a-f0-9]{64}$/.test(manifest.content.animationReleaseHash)) throw Error("Frozen animation identity invalid.");
    return Object.freeze({ key: JSON.stringify([...(practice ? ["local-boss-practice"] : []), manifest.matchId, manifest.gameplay.seed, manifest.content.characterRuntimeVersion, manifest.content.animationReleaseVersion, manifest.content.animationReleaseHash,
      identities.map(i => [i.actor.participantId,i.actor.displayName,i.actor.slotIndex,i.avatarKey,...(i.actor.accountLevel === undefined ? [] : [i.actor.accountLevel])])]), localParticipantId,
      seed: manifest.gameplay.seed, actors: Object.freeze(identities.map(i=>i.actor)), error: null });
  } catch {
    return Object.freeze({ key: JSON.stringify([...(practice ? ["local-boss-practice"] : []),manifest.matchId,"invalid-frozen-roster"]), localParticipantId,
      seed: manifest.gameplay.seed, actors: Object.freeze([]), error: "Danh sách nhân vật của trận không hợp lệ." });
  }
}

/** Slot zero is the leader in the front row. Seed purpose separate from shared commands. */
export function initialEnsembleOrder(ids: readonly string[], seed: number): string[] {
  const order = [...ids].sort();
  if (order.length > 1) {
    const front = deriveDeterministicSeed(seed, 0, "gameplay-formation-front") % order.length;
    [order[0],order[front]] = [order[front],order[0]];
  }
  return order;
}
const validScore = (value: number | null | undefined): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
/** Strictly higher real cumulative score can swap with incumbent. Tie/missing holds; others keep their slots. */
export function updateEnsembleOrder(order: readonly string[], scores: EnsembleScores): readonly string[] {
  if (order.length < 2 || !validScore(scores[order[0]])) return order;
  let best = 0;
  for (let i=1;i<order.length;i++) {
    const score = scores[order[i]];
    if (validScore(score) && score > (scores[order[best]] as number)) best=i;
  }
  if (!best) return order;
  const next = [...order]; [next[0],next[best]]=[next[best],next[0]]; return next;
}
/** Center the group, not one account. Keep slot 0 in front; on paired
 * fronts it is the right member. Rear row spread compensates perspective
 * (~19.5 stage units to the camera), keeping projected gaps nearly equal.
 * Five: three behind, two in the gaps. No camera or identity dependency. */
const POSITIONS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  1: [[0,0]],
  2: [[1.22,0],[-1.22,0]],
  3: [[0,0],[-1.95,-.95],[1.95,-.95]],
  4: [[.871,0],[-.871,0],[2.7,-.7],[-2.7,-.7]],
  5: [[1.331,0],[-1.331,0],[0,-1.1],[-2.8,-1.1],[2.8,-1.1]],
};
export function ensemblePosition(index: number, count = 5): readonly [number, number] {
  const positions = Number.isInteger(count) ? POSITIONS[count] : undefined;
  if (!positions || !Number.isInteger(index) || index < 0 || index >= positions.length) throw Error("Invalid ensemble formation slot.");
  return positions[index];
}

/** Reframe the frozen group's horizontal envelope, WITHOUT translating
 * the formation or changing the authored camera position/rail. */
export function ensembleCenterX(count: number): number {
  const positions = Number.isInteger(count) ? POSITIONS[count] : undefined;
  if (!positions) throw Error("Invalid ensemble formation count.");
  let left = 0, right = 0;
  for (const [x] of positions) { left = Math.min(left,x); right = Math.max(right,x); }
  return (left + right) / 2;
}

/** Nominal conservative horizontal fit; actual animated extrema require visual QA. */
export function ensembleSafeVerticalFov(baseFov:number,aspect:number,cameraX:number,cameraZ:number,baseZ:number,count:number):number {
  if(!Number.isFinite(baseFov)||!Number.isFinite(aspect)||!Number.isFinite(cameraX)||!Number.isFinite(cameraZ)||
     !Number.isFinite(baseZ)||aspect<=0||!Number.isInteger(count)||count<2||count>5)return baseFov;
  const radius=NORMALIZED_CHARACTER_HEIGHT/2;
  let extent=0;
  for(let i=0;i<count;i++)extent=Math.max(extent,Math.abs(ensemblePosition(i,count)[0]));
  extent+=radius;
  const distance=Math.max(1,cameraZ-baseZ-radius);
  const needed=2*Math.atan((extent+Math.abs(cameraX))/(distance*aspect))*180/Math.PI;
  return Math.max(baseFov,Math.min(75,needed));
}
