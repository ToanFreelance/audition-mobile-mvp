"use client";

import type { EntryIdentity } from "../entry/entry-session";
import { getCharacterCatalogEntry } from "../character/character-catalog";
import { defaultM3CreatorOutfit } from "../character/m3-creator-outfits";
import { parseM3LobbyAppearance } from "../character/m3-lobby-appearance";
import { resolveBossPracticeEnsemble } from "../character/gameplay-ensemble";
import { prepareLobbyMatchFreezeInput, resolveFrozenLobbyMusic, isUniqueFreshFrozenLobbyMusic, preloadFrozenLobbyMatch } from "../multiplayer/lobby-match-content";
import type { LobbyMatchFreezeInput } from "../../multiplayer/lobby-match-freeze";
import type { MatchManifest } from "../../multiplayer/types";
import { BOSS_PRACTICE_MODE, freezeLocalBossPracticeManifest } from "../../multiplayer/boss-practice-contract";
import { REVIEWED_FLYING_TEMPLE_POLICY_V2 as policy } from "../../multiplayer/reviewed-scoring-policy";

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

/** Metadata only, no audio context or playback. Must be tied to current authenticated route lifetime. */
export async function prepareBossPracticeContent(identity: EntryIdentity) {
  const nonce=crypto.randomUUID();
  const freeze=await prepareLobbyMatchFreezeInput({roomId:"local-practice-"+nonce,roomRevision:0,
    songId:BOSS_PRACTICE_SONG_ID,containsM3:true});
  const manifest=buildBossPracticeManifest(identity,freeze,nonce);
  // Both read the exact same frozen identity concurrently; the existing
  // frozen-music helper coalesces that in-flight request. This branch warms
  // presentation resources only; reviewed audio bytes/decode still required.
  const [music,readiness]=await Promise.all([resolveFrozenLobbyMusic(manifest),preloadFrozenLobbyMatch(manifest,"reviewed-mounted")]);
  if(readiness.characterReadiness!=="ready"||readiness.animationReadiness!=="ready")
    throw Error("Tài nguyên nhân vật/animation chưa sẵn sàng.");
  if(!isUniqueFreshFrozenLobbyMusic(music,BOSS_PRACTICE_SONG_ID)||
    music.durationMs!==policy.reviewedAudio.durationMs)
      throw Error("Bài luyện tập không còn khớp danh mục đã xác minh.");
  return {manifest,music};
}
