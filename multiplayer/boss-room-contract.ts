import type { BotParticipant, RoomState, MatchManifest } from "./types";

export const BOSS_ROOM_MODE = "boss-easy-battle" as const;
export const BOSS_ROOM_PROTOCOL = "boss-room-v1" as const;
export const BOSS_ROOM_SLOT = 1 as const;
export const BOSS_ROOM_CAPACITY = 5 as const;
export const BOSS_ROOM_NAME = "AI Boss" as const;
// Closed, existing approved M3 appearance. No user/account/lease identity.
export const BOSS_ROOM_AVATAR = {
  characterId: "m3-drophunter", characterAssetId: "m3-drophunter",
  m3Appearance: { hairStyle: "short", hairColor: "original", skinTone: "originalskin",
    m3Outfit: { top: "shirt", bottom: "casualshorts" } },
  outfit: {}, accessoryIds: [], petId: null, titleId: null,
} as const;

export function bossRoomParticipantId(roomId:string) {
  if (!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(roomId)) throw Error("Invalid Boss room identity.");
  return "boss-" + roomId;
}

export function createReservedBoss(roomId:string):BotParticipant {
  return {participantId:bossRoomParticipantId(roomId),displayName:BOSS_ROOM_NAME,
    kind:"bot",role:"guest",slotIndex:BOSS_ROOM_SLOT,readyState:"ready",loadState:"loaded",
    connectionState:"connected",botProfile:"mixed",avatar:{
      ...BOSS_ROOM_AVATAR,m3Appearance:{...BOSS_ROOM_AVATAR.m3Appearance,m3Outfit:{...BOSS_ROOM_AVATAR.m3Appearance.m3Outfit}},
      outfit:{},accessoryIds:[]}};
}

/** Pure exact topology guard; no human credential or bot-provided authority.
 * Loaded on a virtual bot denotes no network client barrier, never a human
 * LOADED receipt. Every actual human still validates the entire frozen roster.
 */
export function bossRoomRosterValid(room:RoomState):boolean {
  if(room.modeId!==BOSS_ROOM_MODE)return true;
  if(!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(room.roomId)||room.maxPlayers!==BOSS_ROOM_CAPACITY||
    room.participants.length<2||room.participants.length>BOSS_ROOM_CAPACITY)return false;
  const expected=createReservedBoss(room.roomId),bot=room.participants.filter(p=>p.kind==="bot");
  const humans=room.participants.filter(p=>p.kind==="human");
  if(bot.length!==1||humans.length<1||humans.length>4)return false;
  const b=bot[0],a=b.avatar,e=expected.avatar;
  if(b.participantId!==expected.participantId||b.displayName!==expected.displayName||b.slotIndex!==BOSS_ROOM_SLOT||
    b.role!=="guest"||b.readyState!=="ready"||b.loadState!=="loaded"||b.connectionState!=="connected"||b.botProfile!=="mixed"||
    a.characterId!==e.characterId||a.characterAssetId!==e.characterAssetId||
    a.m3Appearance?.hairStyle!==e.m3Appearance?.hairStyle||a.m3Appearance?.hairColor!==e.m3Appearance?.hairColor||
    a.m3Appearance?.skinTone!==e.m3Appearance?.skinTone||
    a.m3Appearance?.m3Outfit?.top!==e.m3Appearance?.m3Outfit.top||a.m3Appearance?.m3Outfit?.bottom!==e.m3Appearance?.m3Outfit.bottom||
    Object.keys(a.outfit).length!==0||a.accessoryIds.length!==0||a.petId!==null||a.titleId!==null)return false;
  const host=humans.filter(h=>h.role==="host"&&h.slotIndex===0&&h.participantId===room.hostParticipantId);
  if(host.length!==1||humans.some(h=>h!==host[0]&&(h.role!=="guest"||h.slotIndex<2||h.slotIndex>4))||
    humans.some(h=>!/^player-[0-9a-f-]{36}$/.test(h.participantId)))return false;
  if(room.slots.length!==6||new Set(room.slots.map(s=>s.slotIndex)).size!==6||
    new Set(room.participants.map(p=>p.slotIndex)).size!==room.participants.length||
    new Set(room.participants.map(p=>p.participantId)).size!==room.participants.length)return false;
  for(const slot of room.slots){
    const p=room.participants.find(x=>x.slotIndex===slot.slotIndex);
    if(slot.slotIndex===5){if(slot.state!=="closed"||p)return false;continue;}
    if(slot.state==="occupied"){if(!p||p.participantId!==slot.participantId)return false;}
    else if(p||slot.slotIndex===0||slot.slotIndex===BOSS_ROOM_SLOT)return false;
  }
  return true;
}

export function isReviewedBossSong(songId:string|null):boolean {
  // Current exact TEST V2 enrollment already exists for these two charts.
  // Server reviews the full current policy before START, not this UI hint.
  return songId==="flying-temple"||songId==="aloha";
}

/** Explicit default-off release, pinned TEST preview only. DB/API migration
 * must be gated independently before either provider flag is activated. */
export const BOSS_ONLINE_TEST_CLIENT_ENABLED =
  process.env.NEXT_PUBLIC_VERCEL_ENV==="preview" &&
  process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF==="pc1-preview/dm37-qa-b920bc8" &&
  process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID==="1346275720" &&
  process.env.NEXT_PUBLIC_DANCEUP_BOSS_ONLINE_ENABLED==="1";
export type BossRoomMode = typeof BOSS_ROOM_MODE;
export type BossRoomProtocol = typeof BOSS_ROOM_PROTOCOL;

/** Frozen roster check for Boss-only ensemble and authoritative rank readers.
 * Verify the exact bot avatar and reserved role; a human is the local actor. */
export function isOfficialBossFrozenRoster(manifest:Pick<MatchManifest,"roomId"|"participants"|"gameplay">):boolean{
  if(manifest.gameplay.modeId!==BOSS_ROOM_MODE||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(manifest.roomId)||
    manifest.participants.length<2||manifest.participants.length>5)return false;
  const expected=createReservedBoss(manifest.roomId);
  const bots=manifest.participants.filter(p=>p.kind==="bot");
  if(bots.length!==1)return false;
  const b=bots[0],a=b.avatar,e=expected.avatar;
  if(b.participantId!==expected.participantId||b.displayName!==BOSS_ROOM_NAME||b.slotIndex!==BOSS_ROOM_SLOT||b.role!=="guest"||
    b.botProfile!=="mixed"||Object.prototype.hasOwnProperty.call(b,"accountLevel")||
    !a||a.characterId!==e.characterId||a.characterAssetId!==e.characterAssetId||
    a.m3Appearance?.hairStyle!==e.m3Appearance?.hairStyle||a.m3Appearance?.hairColor!==e.m3Appearance?.hairColor||
    a.m3Appearance?.skinTone!==e.m3Appearance?.skinTone||a.m3Appearance?.m3Outfit?.top!==e.m3Appearance?.m3Outfit.top||
    a.m3Appearance?.m3Outfit?.bottom!==e.m3Appearance?.m3Outfit.bottom||Object.keys(a.outfit).length!==0||
    a.accessoryIds.length!==0||a.petId!==null||a.titleId!==null)return false;
  const humans=manifest.participants.filter(p=>p.kind==="human");
  return humans.length+1===manifest.participants.length&&humans.length>=1&&humans.length<=4&&
    humans.filter(p=>p.role==="host"&&p.slotIndex===0).length===1&&
    humans.every(p=>/^player-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(p.participantId)&&
      !!p.displayName.trim()&&(p.role==="host"?p.slotIndex===0:p.role==="guest"&&p.slotIndex>=2&&p.slotIndex<=4))&&
    new Set(manifest.participants.map(p=>p.participantId)).size===manifest.participants.length&&
    new Set(manifest.participants.map(p=>p.slotIndex)).size===manifest.participants.length;
}
