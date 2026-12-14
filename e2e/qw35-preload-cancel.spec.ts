import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { POST } from "../app/api/multiplayer/room/route";
import { DEFAULT_SOLO_SETTINGS } from "../game/solo-easy";
import { beginLobbyPreload, restoreRoomMatchStartSession } from "../multiplayer/lobby-start-handoff";
import { createLoadedAckForSession } from "../multiplayer/match-start-protocol";
import { addParticipant, setGuestReady, setParticipantLoadState } from "../multiplayer/room-state";
import { freezeLobbyMatch, type LobbyMatchFreezeInput } from "../multiplayer/lobby-match-freeze";
import { isCanonicalRoomSnapshot } from "../multiplayer/room-sync";
import type { RoomState } from "../multiplayer/types";
import { createP53QaGuestParticipant, createP53SyncedWaitingRoomBase } from "../multiplayer/waiting-room-qa";

const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
const c = "00000000-0000-4000-8000-000000000003";
const host = "player-" + a, guest = "player-" + b, peer = "player-" + c;
const origin = "https://qw35-fixture.invalid", db = "https://qw35-store.invalid";
const roomId = "mvp-qw35";
function input(matchId: string): LobbyMatchFreezeInput {
  return {
    matchId, audioVersion: "a", audioHash: "sha256:a", chartVersion: "c", chartHash: "sha256:c",
    characterRuntimeVersion: "m3", animationReleaseVersion: 1, animationReleaseHash: "sha256:m3",
    gameplayConfigVersion: "1", gameplayConfigHash: "sha256:locked", seed: 11,
    bpmExact: 101.0504, spaceStartMs: 10083, sequenceCounts: DEFAULT_SOLO_SETTINGS.sequenceCounts,
    commandLengths: DEFAULT_SOLO_SETTINGS.commandLengths, finishRestTurns: DEFAULT_SOLO_SETTINGS.finishRestTurns,
  };
}
function makeRoom() {
  const initial = createP53SyncedWaitingRoomBase(roomId);
  const previousHost = initial.hostParticipantId;
  let waiting: RoomState = { ...initial, hostParticipantId: host,
    participants: initial.participants.map(p => p.participantId === previousHost ? { ...p, participantId: host } : p),
    slots: initial.slots.map(s => s.state === "occupied" && s.participantId === previousHost ? { ...s, participantId: host } : s),
  };
  waiting = addParticipant(waiting, { ...createP53QaGuestParticipant(), participantId: guest, readyState: "ready" });
  waiting = addParticipant(waiting, { ...createP53QaGuestParticipant(), participantId: peer, slotIndex: 2, readyState: "ready" });
  let room = beginLobbyPreload(waiting, host, freezeLobbyMatch(waiting, host, input("old-match")), 3).room;
  for (const p of [host, guest, peer]) room = setParticipantLoadState(room, p, "loaded");
  expect(isCanonicalRoomSnapshot(room)).toBe(true);
  return room;
}

function payload(room: RoomState, action: string, actorParticipantId = host) {
  const binding = room.matchStart!;
  return { action, roomId, expectedRevision: room.revision, actorParticipantId,
    matchId: binding.matchId, roomRevision: binding.roomRevision, startRevision: binding.startRevision };
}

async function request(body: Record<string, unknown>, token: "a" | "b" | "c" | null = "a", source = origin) {
  return POST(new NextRequest(origin + "/api/multiplayer/room", {
    method: "POST", headers: { origin: source, host: new URL(origin).host, "content-type": "application/json",
      ...(token ? {cookie:"audition_account_access=fixture-" + token} : {}) },
    body: JSON.stringify(body),
  }));
}

async function withStore(f: (h: {
  initial: RoomState; current(): RoomState; attempted: string[]; applied: string[];
  delayPreloadResult(status: "waiting" | "countdown"): void;
}) => Promise<void>) {
  const env = { SUPABASE_URL:db, NEXT_PUBLIC_SUPABASE_URL:db,
    SUPABASE_SERVICE_ROLE_KEY:"sb_secret_fixture-only", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"fixture-public-not-a-secret" };
  const old = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const original = global.fetch;
  const initial = makeRoom();
  let current = initial, release: (() => void) | undefined, delay: string | undefined;
  let hold = Promise.resolve();
  const attempted:string[] = [], applied:string[] = [];
  const row = () => ({ room_id: roomId, revision: current.revision, snapshot: current });
  global.fetch = async (target, opts) => {
    const url = new URL(String(target));
    expect(url.origin).toBe(db); // Any unintended network/storage action fails test.
    if (url.pathname === "/auth/v1/user") {
      const token = new Headers(opts?.headers).get("authorization");
      const id = token === "Bearer fixture-a" ? a : token === "Bearer fixture-b" ? b : token === "Bearer fixture-c" ? c : null;
      return id ? Response.json({ id }) : Response.json({ error:"fixture unauthorized" }, {status:401});
    }
    expect(opts?.method).toBe("POST");
    const body = JSON.parse(String(opts?.body));
    expect(body.p_room_id).toBe(roomId);
    if (url.pathname === "/rest/v1/rpc/get_lobby_room") return Response.json([row()]);
    expect(url.pathname).toBe("/rest/v1/rpc/compare_and_swap_lobby_room");
    const next = body.p_snapshot as RoomState;
    attempted.push(next.status);
    if (next.status === delay) await hold;
    const accepted = body.p_expected_revision === current.revision;
    if (accepted) {
      expect(next.revision).toBe(current.revision + 1);
      current = next;
      applied.push(next.status);
    }
    if (next.status !== delay) release?.();
    return Response.json([{...row(),applied:accepted}]);
  };
  try {
    await f({initial,current:()=>current,attempted,applied,delayPreloadResult:(status)=>{
      delay=status;hold=new Promise<void>(resolve=>{release=resolve});
    }});
  } finally { global.fetch=original; for(const [k,v] of Object.entries(old)) {if(v===undefined)delete process.env[k];else process.env[k]=v;} }
}

test("Host explicitly cancels pre-epoch, resets humans, retains RoomState and needs fresh START", async () => {
  await withStore(async ({initial,current,applied}) => {
    const r=await request(payload(initial,"cancel-preload"));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store, max-age=0");
    const out=current();
    expect(applied).toEqual(["waiting"]);
    expect(out).toMatchObject({revision:initial.revision+1,matchStart:null,status:"waiting",
      slots:initial.slots,hostParticipantId:host,roomId,selectedSongId:initial.selectedSongId,
      selectedStageId:initial.selectedStageId,modeId:initial.modeId});
    expect(out.participants).toEqual(initial.participants.map(p=>p.kind==="bot"?p:
      {...p,loadState:"idle",readyState:p.role==="guest"?"not-ready":"not-applicable"}));
    expect(()=>freezeLobbyMatch(out,host,input("fresh-match"))).toThrow(/participants-not-ready/);
    const readied=setGuestReady(setGuestReady(out,guest,true),peer,true);
    const fresh=beginLobbyPreload(readied,host,freezeLobbyMatch(readied,host,input("fresh-match")),4).room;
    expect(fresh.matchStart).toMatchObject({matchId:"fresh-match",startRevision:4});
    const oldAck=createLoadedAckForSession(restoreRoomMatchStartSession(initial.matchStart!,initial.participants),guest);
    const stale=await request({ action:"loaded",roomId,expectedRevision:out.revision,actorParticipantId:guest,ack:oldAck },"b");
    const epoch=await request({...payload(initial,"issue-countdown"),expectedRevision:out.revision});
    expect([stale.status,epoch.status]).toEqual([400,400]);
    expect(applied).toEqual(["waiting"]);
  });
});

test("canonical human Guest explicit self-leave opens only own slot and cancels in one revision", async () => {
  await withStore(async ({initial,current,applied}) => {
    const r=await request(payload(initial,"leave-preload",guest),"b");
    expect(r.status).toBe(200);
    expect(applied).toEqual(["waiting"]);
    expect(current().revision).toBe(initial.revision+1);
    expect(current().slots.find(s=>s.slotIndex===1)).toEqual({slotIndex:1,state:"open"});
    expect(current().slots.filter(s=>s.slotIndex!==1)).toEqual(initial.slots.filter(s=>s.slotIndex!==1));
    expect(current().participants.find(p=>p.participantId===guest)).toBeUndefined();
    expect(current().participants.find(p=>p.participantId===peer)).toMatchObject({readyState:"not-ready",loadState:"idle"});
    expect(current().matchStart).toBeNull();
  });
});

test("origin, session, role, victim, stale tuple or malformed live revision cannot write", async () => {
  await withStore(async ({initial,current,attempted})=>{
    expect((await request(payload(initial,"cancel-preload"),"a","https://foreign.invalid")).status).toBe(403);
    expect((await request(payload(initial,"cancel-preload"),null)).status).toBe(401);
    expect((await request(payload(initial,"leave-preload",peer),"b")).status).toBe(403);
    for(const bad of [{matchId:"other-match"},{roomRevision:999},{startRevision:999},{startRevision:"3"},{expectedRevision:-1}]){
      expect((await request({...payload(initial,"cancel-preload"),...bad})).status).toBe(400);
    }
    expect((await request(payload(initial,"cancel-preload",guest),"b")).status).toBe(400);
    expect((await request(payload(initial,"leave-preload"),"a")).status).toBe(400);
    expect((await request({...payload(initial,"leave-preload",guest),participantId:peer},"b")).status).toBe(400);
    const stale=await request({...payload(initial,"cancel-preload"),expectedRevision:initial.revision-1});
    expect(stale.status).toBe(200);
    expect(await stale.json()).toMatchObject({conflict:true,snapshot:{revision:initial.revision}});
    expect(attempted).toEqual([]);
    expect(current()).toBe(initial);
  });
});

for (const first of ["waiting","countdown"] as const) {
  test(`one same-revision CAS wins when ${first} is ordered first`, async () => {
    await withStore(async ({initial,current,attempted,applied,delayPreloadResult})=>{
      delayPreloadResult(first==="waiting"?"countdown":"waiting");
      const [leave,epoch]=await Promise.all([
        request(payload(initial,"leave-preload",guest),"b"),
        request(payload(initial,"issue-countdown")),
      ]);
      expect([leave.status,epoch.status]).toEqual([200,200]);
      const results=await Promise.all([leave.json(),epoch.json()]);
      expect(results.map(result=>result.conflict===true)).toEqual(first==="waiting"?[false,true]:[true,false]);
      expect([...attempted].sort()).toEqual(["countdown","waiting"]);
      expect(applied).toEqual([first]);
      expect(current().revision).toBe(initial.revision+1);
      if(first==="countdown") {
        const committed=current();
        expect(committed.matchStart!.startAtServerMs).toBeGreaterThan(0);
        expect(committed.participants.find(p=>p.participantId===guest)).toBeTruthy();
        expect((await request(payload(committed,"cancel-preload"))).status).toBe(400);
        expect((await request(payload(committed,"leave-preload",guest),"b")).status).toBe(400);
        expect(current()).toBe(committed);
      }
    });
  });
}
