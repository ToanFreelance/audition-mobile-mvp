import type { MultiplayerGameplayJudgementEvent } from "./gameplay-runtime";
import type { LiveScoreSnapshot } from "./live-score";
import type { LiveScoreSnapshotV2 } from "./live-score-v2";
import type { MatchLoadedAck } from "./match-start-protocol";
import type { MatchManifest, RoomState } from "./types";

export const MULTIPLAYER_TRANSPORT_VERSION = 1 as const;

export type RoomTransportStatus = "idle" | "connecting" | "connected" | "disconnected" | "error";

export type RoomTransportPresence = {
  participantId: string;
  displayName: string;
  kind: "human" | "bot";
  role: "host" | "guest";
  roomRevision: number;
};

export type RoomTransportPayload =
  | {
      kind: "room-snapshot";
      roomRevision: number;
      snapshot: RoomState;
    }
  | {
      /** Canonical RoomState emitted by the server-owned lobby_rooms store. */
      kind: "server-room-snapshot";
      roomRevision: number;
      snapshot: RoomState;
    }
  | {
      /** Guest asks the authoritative host for the latest canonical room snapshot. */
      kind: "room-sync-request";
      roomRevision: number;
    }
  | {
      /** Guest intent only. Host validates revision/identity and owns the RoomState mutation. */
      kind: "guest-ready-intent";
      roomRevision: number;
      participantId: string;
      ready: boolean;
    }
  | {
      kind: "room-revision";
      roomRevision: number;
      reason: "participant" | "song" | "mode" | "slot" | "other";
    }
  | {
      kind: "match-manifest";
      roomRevision: number;
      manifest: MatchManifest;
    }
  | {
      kind: "client-load-state";
      roomRevision: number;
      matchId: string;
      startRevision: number;
      participantId: string;
      state: "loading" | "failed";
      detail?: string;
    }
  | {
      kind: "match-loaded-ack";
      ack: MatchLoadedAck;
    }
  | {
      kind: "match-start-cancelled";
      roomRevision: number;
      matchId: string;
      startRevision: number;
      reason: string;
    }
  | {
      /** P4.3 legacy start-epoch metadata retained for transport regression QA. */
      kind: "match-start-epoch";
      roomRevision: number;
      matchId: string;
      startAtServerMs: number;
    }
  | {
      /** P4.4 versioned start epoch bound to one preload/start session. */
      kind: "match-start-epoch-v2";
      roomRevision: number;
      matchId: string;
      startRevision: number;
      startAtServerMs: number;
    }
  | {
      /** P4.5 player-local result metadata. Never a shared timeline command. */
      kind: "player-judgement";
      roomRevision: number;
      matchId: string;
      startRevision: number;
      event: MultiplayerGameplayJudgementEvent;
    }
  | {
      /** RC02: cumulative, client-reported display metadata; no RoomState mutation. */
      kind: "player-score-snapshot";
      roomRevision: number;
      matchId: string;
      startRevision: number;
      update: LiveScoreSnapshot;
    }
  | {
      /** Dormant V2 evidence shape; not accepted by historical V1 consumers. */
      kind: "player-score-snapshot-v2";
      roomRevision: number;
      matchId: string;
      startRevision: number;
      update: LiveScoreSnapshotV2;
    }
  | {
      kind: "qa-ping";
      nonce: string;
    }
  | {
      kind: "qa-pong";
      nonce: string;
    };

export type RoomTransportEnvelope = {
  transportVersion: typeof MULTIPLAYER_TRANSPORT_VERSION;
  roomId: string;
  senderParticipantId: string;
  messageId: string;
  payload: RoomTransportPayload;
};

export type RoomTransportEventListener = (event: RoomTransportEnvelope) => void;
export type RoomTransportPresenceListener = (presence: readonly RoomTransportPresence[]) => void;
export type RoomTransportStatusListener = (status: RoomTransportStatus, detail?: string) => void;

/** Opaque local socket identity; never membership or server authority. */
declare const ackProvenSocketOwnerBrand: unique symbol;
export type AckProvenSocketOwner = Readonly<{[ackProvenSocketOwnerBrand]: true}>;

export interface MultiplayerRoomTransport {
  readonly roomId: string;
  readonly participantId: string;
  readonly status: RoomTransportStatus;

  /** Optional for legacy transports; null until the exact current socket is admitted. */
  getAckProvenSocketOwner?(): AckProvenSocketOwner | null;
  connect(): Promise<void>;
  disconnect(): void;
  send(payload: RoomTransportPayload): Promise<void>;

  onEvent(listener: RoomTransportEventListener): () => void;
  onPresence(listener: RoomTransportPresenceListener): () => void;
  onStatus(listener: RoomTransportStatusListener): () => void;
}

export function isRoomTransportEnvelope(value: unknown): value is RoomTransportEnvelope {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RoomTransportEnvelope>;
  if (candidate.transportVersion !== MULTIPLAYER_TRANSPORT_VERSION) return false;
  if (typeof candidate.roomId !== "string" || !candidate.roomId) return false;
  if (typeof candidate.senderParticipantId !== "string" || !candidate.senderParticipantId) return false;
  if (typeof candidate.messageId !== "string" || !candidate.messageId) return false;
  if (!candidate.payload || typeof candidate.payload !== "object") return false;
  return typeof (candidate.payload as { kind?: unknown }).kind === "string";
}
