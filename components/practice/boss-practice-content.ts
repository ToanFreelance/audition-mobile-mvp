"use client";

import type { EntryIdentity } from "../entry/entry-session";
import { getCharacterCatalogEntry } from "../character/character-catalog";
import { defaultM3CreatorOutfit } from "../character/m3-creator-outfits";
import { parseM3LobbyAppearance } from "../character/m3-lobby-appearance";
import { resolveBossPracticeEnsemble } from "../character/gameplay-ensemble";
import { prepareLobbyMatchFreezeInput, isUniqueFreshFrozenLobbyMusic, verifyFrozenBossPracticeContent } from "../multiplayer/lobby-match-content";
import type { LobbyMatchFreezeInput } from "../../multiplayer/lobby-match-freeze";
import type { MatchManifest } from "../../multiplayer/types";
import { BOSS_PRACTICE_MODE, freezeLocalBossPracticeManifest } from "../../multiplayer/boss-practice-contract";
import { REVIEWED_FLYING_TEMPLE_FINISH_PENALTY_POLICY_V2 as policy } from "../../multiplayer/reviewed-scoring-policy";

/** Phase A: existing reviewed CC0 pilot only, never an arbitrary media URL.
 * Separate local mode; no room ID usable for mounted admission.
 */
export const BOSS_PRACTICE_SONG_ID=policy.songId;
export const BOSS_PRACTICE_STAGE_ID="bright-stage-v1";
export const BOSS_PRACTICE_REVIEWED_AUDIO=Object.freeze({...policy.reviewedAudio,audioVersion:policy.audioVersion});

function equalValues(a:readonly number[],b:readonly number[]) {
  return a.length===b.length&&a.every((v,i)=>v===b[i]);
}
export function buildBossPracticeManifest(identity: EntryIdentity, freeze: LobbyMatchFreezeInput, nonce: string): MatchManifest {
  if(!/^[a-f0-9-]{36}$/i.test(nonce)||!identity.participantId.startsWith("player-") ||
    freeze.audioVersion!==policy.audioVersion||freeze.audioHash!==policy.audioHash||
    freeze.chartVersion!==policy.chartVersion||freeze.chartHash!==policy.chartHash||
    freeze.gameplayConfigVersion!==policy.configVersion||freeze.gameplayConfigHash!==policy.configHash||
    freeze.bpmExact!==policy.bpmExact||freeze.spaceStartMs!==policy.spaceStartMs||
    freeze.finishRestTurns!==policy.finishRestTurns||!equalValues(freeze.sequenceCounts,policy.sequenceCounts)||
    !equalValues(freeze.commandLengths,policy.commandLengths))
    throw Error("Nội dung luyện tập không khớp bài đã xác minh.");
  const player=getCharacterCatalogEntry(identity.profile.characterAssetId);
  const look=player?.m3RigFamily?parseM3LobbyAppearance(player.id,identity.profile):null;
  if(!player||!look||!identity.profile.name.trim())throw Error("Nhân vật tài khoản chưa sẵn sàng.");
  const boss=getCharacterCatalogEntry(player.id==="m3-drophunter"?"m3-neurohacker":"m3-drophunter");
  const bossLook=boss?.m3RigFamily?parseM3LobbyAppearance(boss.id,{...boss.defaultAppearance,m3Outfit:defaultM3CreatorOutfit(boss.id)}):null;
  if(!boss||!bossLook)throw Error("Không tải được diện mạo AI Boss.");
  const manifest=freezeLocalBossPracticeManifest({
    manifestVersion:1,roomId:"local-practice-"+nonce,matchId:"practice-"+nonce,roomRevision:0,
    participants:[
      {participantId:"practice-human",displayName:identity.profile.name,kind:"human",role:"host",slotIndex:0,
        avatar:{characterId:player.id,characterAssetId:player.id,outfit:{},accessoryIds:[],m3Appearance:look}},
      {participantId:"practice-boss",displayName:"AI Boss",kind:"bot",role:"guest",slotIndex:1,botProfile:"mixed",
        avatar:{characterId:boss.id,characterAssetId:boss.id,outfit:{},accessoryIds:[],m3Appearance:bossLook}},
    ],
    content:{songId:BOSS_PRACTICE_SONG_ID,audioVersion:freeze.audioVersion,audioHash:freeze.audioHash,
      chartVersion:freeze.chartVersion,chartHash:freeze.chartHash,characterRuntimeVersion:freeze.characterRuntimeVersion,
      animationReleaseVersion:freeze.animationReleaseVersion,animationReleaseHash:freeze.animationReleaseHash},
    gameplay:{modeId:BOSS_PRACTICE_MODE,configVersion:freeze.gameplayConfigVersion,configHash:freeze.gameplayConfigHash,
      seed:freeze.seed,bpmExact:freeze.bpmExact,spaceStartMs:freeze.spaceStartMs,
      sequenceCounts:[...freeze.sequenceCounts],commandLengths:[...freeze.commandLengths],finishRestTurns:freeze.finishRestTurns},
  });
  const ensemble=resolveBossPracticeEnsemble(manifest,"practice-human");
  if(ensemble.error||ensemble.actors.length!==2)throw Error("Không xác minh được nhân vật luyện tập.");
  return manifest;
}

export type BossPreparationStep = "profile" | "metadata" | "reviewed-content";
const STEP_LABELS: Record<BossPreparationStep,string> = {
  profile:"Kiểm tra tài khoản và nhân vật",
  metadata:"Kiểm tra danh mục bài nhạc",
  "reviewed-content":"Xác minh bài nhạc và phiên bản animation",
};
export const BOSS_PREPARATION_STEP_LABELS = STEP_LABELS;
const STEP_TIMEOUT_MS: Record<BossPreparationStep,number> = {
  profile:15_000,metadata:20_000,"reviewed-content":45_000,
};

/** Bounded route-owned wait: abort fetch/body where supported. A nonabortable
 * shared native release request may finish, but cannot continue this attempt.
 */
export async function runBossPreparationStep<T>(step:BossPreparationStep,parent:AbortSignal,
  work:(signal:AbortSignal)=>Promise<T>,onStep:(step:BossPreparationStep)=>void):Promise<T> {
  if(parent.aborted)throw Error("Đã hủy chuẩn bị luyện tập.");
  onStep(step);
  const child=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let rejectWait:(cause:Error)=>void=()=>{};
  const cancellation=new Promise<never>((_,reject)=>{rejectWait=reject;});
  const cancel=()=>{rejectWait(Error("Đã hủy chuẩn bị luyện tập."));child.abort();};
  parent.addEventListener("abort",cancel,{once:true});
  timer=setTimeout(()=>{rejectWait(Error(STEP_LABELS[step]+" quá thời gian. Hãy thử lại."));child.abort();},STEP_TIMEOUT_MS[step]);
  try {
    const result=await Promise.race([Promise.resolve().then(()=>{
      if(child.signal.aborted)throw Error("Đã hủy chuẩn bị luyện tập.");
      return work(child.signal);
    }),cancellation]);
    if(parent.aborted||child.signal.aborted)throw Error("Đã hủy chuẩn bị luyện tập.");
    return result;
  }finally{
    if(timer!==undefined)clearTimeout(timer);
    parent.removeEventListener("abort",cancel);
  }
}

/** Metadata and frozen release only. Actual scene is the single owner of
 * selected wardrobe/retarget/base animations, with real readiness callbacks.
 * Reviewed audio bytes/hash/duration/decode remain mandatory at user START.
 */
export async function prepareBossPracticeContent(identity: EntryIdentity, signal:AbortSignal,
  onStep:(step:BossPreparationStep)=>void) {
  const nonce=crypto.randomUUID();
  const freeze=await runBossPreparationStep("metadata",signal,child=>prepareLobbyMatchFreezeInput({
    roomId:"local-practice-"+nonce,roomRevision:0,songId:BOSS_PRACTICE_SONG_ID,containsM3:true,signal:child
  }),onStep);
  const manifest=buildBossPracticeManifest(identity,freeze,nonce);
  const music=await runBossPreparationStep("reviewed-content",signal,
    child=>verifyFrozenBossPracticeContent(manifest,child),onStep);
  if(!isUniqueFreshFrozenLobbyMusic(music,BOSS_PRACTICE_SONG_ID)||
    music.durationMs!==policy.reviewedAudio.durationMs)
      throw Error("Bài luyện tập không còn khớp danh mục đã xác minh.");
  return {manifest,music};
}
