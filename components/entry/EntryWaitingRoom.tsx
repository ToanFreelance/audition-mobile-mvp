"use client";

import { useEffect, useState } from "react";
import type { RoomState } from "../../multiplayer/types";
import { isCanonicalRoomSnapshot } from "../../multiplayer/room-sync";
import { recordC3StartCheckpoint } from "../multiplayer/c3-start-trace";
import WaitingRoomPanel from "../multiplayer/WaitingRoomPanel";
import StageLaunchArtwork from "../multiplayer/StageLaunchArtwork";
import styles from "./EntryWaitingRoom.module.css";
import EntryLoadingScreen from "./EntryLoadingScreen";
import { isEntryRoomId } from "./entry-session";
import { resolveWaitingRoomIdentity, roomAvatarMatchesSavedIdentity } from "./entry-room-identity";
import { mountedWaitingRequested } from "../../multiplayer/mounted-waiting-adapter";
import MountedWaitingRoomEntry from "./MountedWaitingRoomEntry";
import {probeOwnMountedEntryMode} from "../../multiplayer/mounted-waiting-dispatcher";
import {readRoomEntrySelection} from "../../multiplayer/room-entry-mode";

type ActiveEntry = {
  snapshot: RoomState;
  role: "host" | "guest";
  participantId: string;
};

type EntryWaitingRoomProps = {roomId:string;suppressLegacyAudioWarmup?:boolean};
/** Select the mounted P1a branch BEFORE any legacy identity/public GET effect.
 * Literal hard-disabled; old ordinary OFF behavior remains unchanged. */
export default function EntryWaitingRoom(props:EntryWaitingRoomProps){
  if(mountedWaitingRequested())return <ClassifiedEntryWaitingRoom key={props.roomId} {...props}/>;
  return <LegacyEntryWaitingRoom {...props}/>;
}
function ClassifiedEntryWaitingRoom(props:EntryWaitingRoomProps){
 const {roomId}=props;
 const [selection,setSelection]=useState<{mode:"mounted"}|{mode:"legacy";entry:ActiveEntry}|null>(null);
 const [error,setError]=useState("");
 useEffect(()=>{
   let current=true;const abort=new AbortController();
   const revoke=()=>{current=false;abort.abort();};window.addEventListener("pagehide",revoke);
   void(async()=>{
     try{
       if(!isEntryRoomId(roomId))throw Error("Mã phòng không hợp lệ.");
       const resolved=await resolveWaitingRoomIdentity();if(!current)return;
       if(resolved.kind==="signed-out"){window.location.replace("/auth?next="+encodeURIComponent("/rooms/"+roomId));return;}
       const identity=resolved.identity;if(!identity){window.location.replace("/character/create");return;}
       const prior=await probeOwnMountedEntryMode(roomId,identity.participantId,()=>current);
       if(!current)return;
       if(prior==="blocked")throw Error("Chưa xác minh quyền tham gia hiện tại.");
       if(prior==="mounted"){setSelection({mode:"mounted"});return;}
       const pair=await readRoomEntrySelection(roomId,abort.signal);if(!current)return;
       if(!pair)throw Error("Chưa xác minh chế độ phòng.");
       if(pair.mode.controlMode==="mounted")throw Error("Cần biên nhận tham gia đã xác minh. Quay lại sảnh phòng.");
       const member=pair.snapshot.participants.find(p=>p.participantId===identity.participantId);
       if(!member||member.kind!=="human"||!roomAvatarMatchesSavedIdentity(member,identity))throw Error("Tài khoản hoặc nhân vật không khớp phòng.");
       setSelection({mode:"legacy",entry:{snapshot:pair.snapshot,participantId:identity.participantId,role:member.role}});
     }catch(cause){if(current)setError(cause instanceof Error?cause.message:"Không mở được phòng.");}
   })();
   return()=>{window.removeEventListener("pagehide",revoke);revoke();};
 },[roomId]);
 if(error)return <main className={styles.cover} data-testid="entry-room-cover"><StageLaunchArtwork/><section className={styles.status} role="status" aria-live="polite"><strong>KHÔNG VÀO ĐƯỢC PHÒNG</strong><p>{error}</p><a href="/rooms">← Quay lại sảnh phòng</a></section></main>;
 if(!selection)return <EntryLoadingScreen phase="room"/>;
 return selection.mode==="mounted"?<MountedWaitingRoomEntry key={roomId} roomId={roomId}/>:<LegacyEntryWaitingRoom {...props} classifiedEntry={selection.entry}/>;
}
function LegacyEntryWaitingRoom({ roomId, suppressLegacyAudioWarmup = false,classifiedEntry }: EntryWaitingRoomProps&{classifiedEntry?:ActiveEntry}) {
  const [entry, setEntry] = useState<ActiveEntry | null>(classifiedEntry??null);
  const [error, setError] = useState("");
  useEffect(() => {
    if(classifiedEntry)return; // same room/revision already verified by the classifier branch
    if (!isEntryRoomId(roomId)) {
      setError("Mã phòng không hợp lệ.");
      return;
    }
    let canceled = false;
    void (async () => {
      try {
        // Authenticated participants use the SAME server identity as Room
        // Browser; a signed-out session returns to account entry.
        // Both are existing read-only requests. Resolve identity and read
        // room concurrently; do not display anything until both are validated.
        recordC3StartCheckpoint("entry-identity-room-fetch");
        const roomRead = fetch(
          "/api/multiplayer/room?roomId=" + encodeURIComponent(roomId),
          { credentials: "same-origin", cache: "no-store" },
        ).then(response => ({ response, error: null }), (error: unknown) => ({ response: null, error }));
        const resolved = await resolveWaitingRoomIdentity();
        if (canceled) return;
        recordC3StartCheckpoint("entry-identity-ready");
        if (resolved.kind === "signed-out") {
          window.location.replace("/auth?next=" + encodeURIComponent("/rooms/" + roomId));
          return;
        }
        const identity = resolved.identity;
        if (!identity) {
          window.location.replace("/character/create");
          return;
        }
        const { response, error: roomReadError } = await roomRead;
        if (!response) throw roomReadError;
        if (canceled) return;
        const data = await response.json() as {
          ok: boolean; error?: string; snapshot?: RoomState;
        };
        if (!response.ok || !data.ok || !data.snapshot) {
          throw new Error(data.error ?? "Không tìm thấy phòng.");
        }
        if (canceled) return;
        if (data.snapshot.roomId !== roomId || !isCanonicalRoomSnapshot(data.snapshot)) {
          throw new Error("Trạng thái phòng không hợp lệ.");
        }
        recordC3StartCheckpoint("entry-room-snapshot-ready");
        const member = data.snapshot.participants.find(
          participant => participant.participantId === identity.participantId
        );
        if (!member || member.kind !== "human") {
          // Do not treat a mismatch as a missing account character. It may be
          // a stale room from a prior profile or a wrong participant ID.
          setError("Tài khoản hiện tại không có mặt trong phòng này. Hãy quay lại Room Browser và tạo hoặc tham gia phòng mới.");
          return;
        }
        if (!roomAvatarMatchesSavedIdentity(member, identity)) {
          setError("Nhân vật trong RoomState không khớp với nhân vật đã lưu. Hãy quay lại Room Browser và tạo phòng mới.");
          return;
        }
        recordC3StartCheckpoint("entry-member-appearance-verified");
        setEntry({
          snapshot: data.snapshot,
          role: member.role,
          participantId: member.participantId,
        });
      } catch (cause) {
        if (!canceled) setError(cause instanceof Error ? cause.message : "Không mở được phòng.");
      }
    })();
    return () => { canceled = true; };
  }, [roomId,classifiedEntry]);

  if (error) return (
    <main className={styles.cover} data-testid="entry-room-cover">
      <StageLaunchArtwork />
      <section className={styles.status} role="status" aria-live="polite">
        <strong>KHÔNG VÀO ĐƯỢC PHÒNG</strong>
        <p>{error}</p>
        <a href="/rooms">← Quay lại sảnh phòng</a>
      </section>
    </main>
  );
  if (!entry) return <EntryLoadingScreen phase="room" />;
  return (
    <WaitingRoomPanel
      // P5.6 owner-accepted golden-sketch stage, including reflective floor.
      // The fallback/default preset is only for isolated QA experiments.
      visualPreset="sketch"
      suppressLegacyAudioWarmup={suppressLegacyAudioWarmup}
      initialRoom={entry.snapshot}
      initialSync={{
        roomId,
        role: entry.role,
        participantId: entry.participantId,
        entryFlow: true,
      }}
    />
  );
}
