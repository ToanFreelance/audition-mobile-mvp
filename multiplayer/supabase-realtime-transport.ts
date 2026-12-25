import { activeBindingDraftEnabled } from "./active-binding-draft";
import {
  MULTIPLAYER_TRANSPORT_VERSION,
  isRoomTransportEnvelope,
  type AckProvenSocketOwner,
  type MultiplayerRoomTransport,
  type RoomTransportEnvelope,
  type RoomTransportEventListener,
  type RoomTransportPayload,
  type RoomTransportPresence,
  type RoomTransportPresenceListener,
  type RoomTransportStatus,
  type RoomTransportStatusListener,
} from "./transport";

type RealtimeFrame = {
  topic: string;
  event: string;
  payload: unknown;
  ref: string | null;
  join_ref: string | null;
};

type RealtimeReplyPayload = {
  status?: string;
  response?: unknown;
};

type PresenceStatePayload = Record<string, {
  metas?: Array<Record<string, unknown>>;
}>;

type PresenceDiffPayload = {
  joins?: PresenceStatePayload;
  leaves?: PresenceStatePayload;
};

/** LOCAL DRAFT owner identity: object identity plus exact scope/attempt generation. */
export type PlayingReplacementOwner = Readonly<{scopeGeneration:number;attemptGeneration:number}>;
/** Only explicit socket/open/ACK timeout failures are retryable. Denials and
 * unknown exceptions remain ordinary errors, not network authority. */
export class PlayingReplacementNetworkError extends Error {}

type PendingReply = {
  socket: WebSocket;
  topic: string;
  resolve: () => void;
  reject: (error: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

export type SupabaseRealtimeTransportConfig = {
  supabaseUrl: string;
  publishableKey: string;
  roomId: string;
  presence: RoomTransportPresence;
};

const JOIN_TIMEOUT_MS = 8_000;
const PUSH_TIMEOUT_MS = 6_000;
const HEARTBEAT_MS = 25_000;

let messageCounter = 0;

function nextMessageId(prefix: string) {
  messageCounter = (messageCounter + 1) >>> 0;
  return `${prefix}-${Date.now().toString(36)}-${messageCounter.toString(36)}`;
}

export function sanitizeRealtimeRoomId(roomId: string) {
  const normalized = roomId.trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) throw new Error("roomId must contain at least one safe character.");
  return normalized.slice(0, 64);
}

export function realtimeTopicForRoom(roomId: string) {
  return `realtime:audition-room:${sanitizeRealtimeRoomId(roomId)}`;
}

export function buildSupabaseRealtimeWebSocketUrl(supabaseUrl: string, publishableKey: string) {
  const parsed = new URL(supabaseUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Supabase URL must use http or https.");
  }
  if (!publishableKey.trim()) throw new Error("Supabase publishable key is required.");
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  parsed.pathname = "/realtime/v1/websocket";
  parsed.search = "";
  parsed.searchParams.set("apikey", publishableKey.trim());
  parsed.searchParams.set("vsn", "1.0.0");
  return parsed.toString();
}

function presenceFromMeta(key: string, meta: Record<string, unknown>): RoomTransportPresence | null {
  const participantId = typeof meta.participantId === "string" && meta.participantId
    ? meta.participantId
    : key;
  const displayName = typeof meta.displayName === "string" ? meta.displayName : participantId;
  const kind = meta.kind === "bot" ? "bot" : meta.kind === "human" ? "human" : null;
  const role = meta.role === "host" ? "host" : meta.role === "guest" ? "guest" : null;
  const roomRevision = Number(meta.roomRevision);
  if (!kind || !role || !Number.isInteger(roomRevision) || roomRevision < 0) return null;
  return { participantId, displayName, kind, role, roomRevision };
}

export class SupabaseRealtimeRoomTransport implements MultiplayerRoomTransport {
  readonly roomId: string;
  readonly participantId: string;

  private readonly websocketUrl: string;
  private readonly topic: string;
  private readonly presencePayload: RoomTransportPresence;
  private socket: WebSocket | null = null;
  private ackProvenSocketOwner: { socket: WebSocket; token: AckProvenSocketOwner } | null = null;
  private playingFence: {socket:WebSocket;owner:PlayingReplacementOwner;joined:boolean} | null = null;
  private admittingPlayingOwner: {socket:WebSocket;owner:PlayingReplacementOwner} | null = null;
  private currentStatus: RoomTransportStatus = "idle";
  private refCounter = 0;
  private joinRef: string | null = null;
  private heartbeatId: ReturnType<typeof setInterval> | null = null;
  private connectAttempt: { socket: WebSocket; promise: Promise<void> } | null = null;
  private opening: { socket: WebSocket; cancel: (error: Error) => void } | null = null;
  private heartbeatProbe: { socket: WebSocket; promise: Promise<void> } | null = null;
  private readonly pending = new Map<string, PendingReply>();
  private readonly eventListeners = new Set<RoomTransportEventListener>();
  private readonly presenceListeners = new Set<RoomTransportPresenceListener>();
  private readonly statusListeners = new Set<RoomTransportStatusListener>();
  private readonly presenceByKey = new Map<string, RoomTransportPresence>();

  constructor(config: SupabaseRealtimeTransportConfig) {
    this.roomId = sanitizeRealtimeRoomId(config.roomId);
    this.participantId = config.presence.participantId;
    this.websocketUrl = buildSupabaseRealtimeWebSocketUrl(config.supabaseUrl, config.publishableKey);
    this.topic = realtimeTopicForRoom(this.roomId);
    this.presencePayload = { ...config.presence };
  }

  get status() {
    return this.playingFence ? "connecting" : this.currentStatus;
  }

  /** Identity comparison only; signed scope and binding must be verified separately. */
  getAckProvenSocketOwner(): AckProvenSocketOwner | null {
    const owner = this.ackProvenSocketOwner;
    return !this.playingFence && this.currentStatus === "connected" && owner
      && owner.socket === this.socket && owner.socket.readyState === WebSocket.OPEN
      ? owner.token : null;
  }

  onEvent(listener: RoomTransportEventListener) {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onPresence(listener: RoomTransportPresenceListener) {
    this.presenceListeners.add(listener);
    if (!this.playingFence) listener([...this.presenceByKey.values()]);
    return () => this.presenceListeners.delete(listener);
  }

  onStatus(listener: RoomTransportStatusListener) {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  connect(): Promise<void> {
    if (this.playingFence) return Promise.reject(new Error("Unverified Playing replacement."));
    return this.connectOwned();
  }

  /** Dormant entry; no normal connect() or app observer can admit this socket. */
  connectPlayingReplacementDraft(owner:PlayingReplacementOwner):Promise<void> {
    if (!activeBindingDraftEnabled()) return Promise.reject(new Error("Playing replacement disabled."));
    return this.beginFencedReplacement(owner);
  }

  admitPlayingReplacementDraft(owner:PlayingReplacementOwner):boolean {
    return activeBindingDraftEnabled() && this.admitFencedReplacement(owner);
  }

  commitPlayingReplacementDraft(owner:PlayingReplacementOwner,eligible:()=>boolean):boolean {
    return activeBindingDraftEnabled() && this.commitFencedReplacement(owner,eligible);
  }

  cancelPlayingReplacementDraft(owner:PlayingReplacementOwner):void {
    if (activeBindingDraftEnabled()) this.cancelFencedReplacement(owner);
  }

  private beginFencedReplacement(owner:PlayingReplacementOwner):Promise<void> {
    const fence=this.playingFence;
    if (fence?.owner===owner) return this.connectAttempt?.promise ?? Promise.resolve();
    if (fence || this.socket || this.connectAttempt) return Promise.reject(new Error("Realtime socket already owned."));
    if (!Number.isSafeInteger(owner.scopeGeneration) || owner.scopeGeneration<0
      || !Number.isSafeInteger(owner.attemptGeneration) || owner.attemptGeneration<0) return Promise.reject(new Error("Invalid Playing owner."));
    return this.connectOwned(owner);
  }

  private admitFencedReplacement(owner:PlayingReplacementOwner):boolean {
    const fence=this.playingFence;
    if (!fence || fence.owner!==owner || !fence.joined || fence.socket!==this.socket
      || fence.socket.readyState!==WebSocket.OPEN || this.currentStatus!=="connecting") return false;
    if (this.admittingPlayingOwner) return false;
    this.admittingPlayingOwner={socket:fence.socket,owner};
    return true;
  }

  private commitFencedReplacement(owner:PlayingReplacementOwner,eligible:()=>boolean):boolean {
    const fence=this.playingFence, admitting=this.admittingPlayingOwner;
    if (!fence || !admitting || admitting.owner!==owner || fence.owner!==owner
      || fence.socket!==admitting.socket || this.socket!==admitting.socket
      || this.currentStatus!=="connecting") return false;
    const current=()=>this.admittingPlayingOwner===admitting&&this.playingFence===fence&&this.socket===admitting.socket
      &&admitting.socket.readyState===WebSocket.OPEN&&eligible();
    let committed=false;
    try {
      if (!current()) return false;
      // Connected callbacks run with the application fence STILL held. A
      // callback may invalidate eligibility without calling cancel. Check it
      // after each callback and release the fence only on final owner commit.
      this.currentStatus="connected";
      for (const listener of this.statusListeners) {
        if (!current()) return false;
        listener("connected");
      }
      if (!current()) return false;
      this.playingFence=null;
      this.admittingPlayingOwner=null;
      this.ackProvenSocketOwner={socket:admitting.socket,token:Object.freeze({}) as AckProvenSocketOwner};
      committed=true;
      return true;
    } catch { return false; }
    finally {
      if (!committed&&this.admittingPlayingOwner===admitting&&this.socket===admitting.socket)
        this.retireSocket(admitting.socket,new Error("Playing admission invalidated."),"disconnected");
    }
  }

  private cancelFencedReplacement(owner:PlayingReplacementOwner):void {
    const fence=this.playingFence;
    const admitting=this.admittingPlayingOwner;
    if (fence?.owner===owner) this.retireSocket(fence.socket,new Error("Playing replacement canceled."),"disconnected");
    else if (admitting?.owner===owner) this.retireSocket(admitting.socket,new Error("Playing replacement canceled."),"disconnected");
  }

  private connectOwned(owner?:PlayingReplacementOwner): Promise<void> {
    if (this.connectAttempt) return this.connectAttempt.promise;
    if (this.currentStatus === "connected") return this.probeHeartbeat();
    if (typeof WebSocket === "undefined") return Promise.reject(new Error("WebSocket is unavailable in this environment."));

    if (this.socket) this.retireSocket(this.socket, new Error("Replacing stale realtime socket."), "disconnected");
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.websocketUrl);
    } catch {
      const error = new Error("Realtime WebSocket connection failed.");
      this.setStatus("error", error.message);
      return Promise.reject(error);
    }
    this.socket = socket;
    if (owner) this.playingFence={socket,owner,joined:false};
    const promise = this.joinSocket(socket).catch(error => {
      this.retireSocket(socket, error instanceof Error ? error : new Error("Realtime connection failed."), "error");
      throw error;
    }).finally(() => {
      if (this.connectAttempt?.socket === socket) this.connectAttempt = null;
    });
    this.connectAttempt = { socket, promise };
    this.setStatus("connecting");
    return promise;
  }

  private async joinSocket(socket: WebSocket) {
    // Install every callback on its exact socket before waiting for open.
    socket.onmessage = event => {
      if (this.socket === socket) this.handleMessage(socket, event.data);
    };
    socket.onclose = event => {
      // Only the reviewed abnormal-close code is transient. Normal closure,
      // policy rejection, application codes and missing/unknown codes are not.
      const error = event?.code === 1006
        ? new PlayingReplacementNetworkError("Realtime WebSocket closed.")
        : new Error("Realtime WebSocket closed.");
      this.retireSocket(socket, error, "disconnected");
    };
    // Browser ErrorEvent carries no trustworthy transport-failure code and
    // may precede a policy refusal. Fail closed rather than retry blindly.
    socket.onerror = () => this.retireSocket(socket, new Error("Realtime WebSocket error."), "error");
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timeoutId);
        if (this.opening?.socket === socket) this.opening = null;
        if (error) reject(error);
        else resolve();
      };
      const timeoutId = setTimeout(() => finish(new PlayingReplacementNetworkError("Realtime WebSocket open timed out.")), JOIN_TIMEOUT_MS);
      this.opening = { socket, cancel: finish };
      socket.onopen = () => {
        if (this.socket === socket) finish();
      };
      if (socket.readyState === WebSocket.OPEN) finish();
    });

    this.requireCurrentSocket(socket);
    const joinRef = this.nextRef();
    this.joinRef = joinRef;
    await this.pushWithAck(socket, "phx_join", {
      config: {
        broadcast: { ack: true, self: false },
        presence: { enabled: true, key: this.participantId },
        postgres_changes: [],
        private: false,
      },
    }, JOIN_TIMEOUT_MS, joinRef);
    this.requireCurrentSocket(socket);
    await this.pushWithAck(socket, "presence", {
      type: "presence",
      event: "track",
      payload: this.presencePayload,
    });
    this.requireCurrentSocket(socket);
    const fence=this.playingFence;
    if (fence?.socket===socket) fence.joined=true;
    this.startHeartbeat(socket);
    if (!fence) {
      this.ackProvenSocketOwner={socket,token:Object.freeze({}) as AckProvenSocketOwner};
      this.setStatus("connected");
    }
  }

  disconnect() {
    const socket = this.socket;
    if (!socket) {
      this.setStatus("disconnected");
      return;
    }
    // Leave is best effort; a failed send must not prevent local cancellation.
    if (this.joinRef && socket.readyState === WebSocket.OPEN) {
      try { this.sendFrame(socket, "phx_leave", {}, this.nextRef()); } catch { /* already disconnected */ }
    }
    this.retireSocket(socket, new Error("Transport disconnected."), "disconnected");
  }

  async send(payload: RoomTransportPayload) {
    const socket = this.socket;
    if (this.playingFence || this.currentStatus !== "connected" || !socket) throw new Error("Transport is not connected.");
    const envelope: RoomTransportEnvelope = {
      transportVersion: MULTIPLAYER_TRANSPORT_VERSION,
      roomId: this.roomId,
      senderParticipantId: this.participantId,
      messageId: nextMessageId(this.participantId),
      payload,
    };
    await this.pushWithAck(socket, "broadcast", {
      type: "broadcast",
      event: "room-event",
      payload: envelope,
    });
  }

  private nextRef() {
    this.refCounter += 1;
    return String(this.refCounter);
  }

  private setStatus(status: RoomTransportStatus, detail?: string) {
    this.currentStatus = status;
    for (const listener of this.statusListeners) listener(status, detail);
  }

  private requireCurrentSocket(socket: WebSocket) {
    if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error("Realtime WebSocket is not open or was replaced.");
    }
  }

  private sendFrame(socket: WebSocket, event: string, payload: unknown, ref: string) {
    this.requireCurrentSocket(socket);
    const frame: RealtimeFrame = {
      topic: event === "heartbeat" ? "phoenix" : this.topic,
      event,
      payload,
      ref,
      join_ref: event === "heartbeat" || event === "phx_join" ? null : this.joinRef,
    };
    if (event === "phx_join") frame.join_ref = ref;
    socket.send(JSON.stringify(frame));
  }

  private pushWithAck(socket: WebSocket, event: string, payload: unknown, timeoutMs = PUSH_TIMEOUT_MS, forcedRef?: string) {
    const topic = event === "heartbeat" ? "phoenix" : this.topic;
    const ref = forcedRef ?? this.nextRef();
    return new Promise<void>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        const pending = this.pending.get(ref);
        if (pending?.socket !== socket) return;
        this.pending.delete(ref);
        reject(new PlayingReplacementNetworkError(`${event} acknowledgement timed out.`));
      }, timeoutMs);
      this.pending.set(ref, { socket, topic, resolve, reject, timeoutId });
      try {
        this.sendFrame(socket, event, payload, ref);
      } catch (error) {
        clearTimeout(timeoutId);
        this.pending.delete(ref);
        reject(error instanceof Error ? error : new Error(`${event} send failed.`));
      }
    });
  }

  private handleMessage(socket: WebSocket, raw: unknown) {
    if (this.socket !== socket || typeof raw !== "string") return;
    let frame: RealtimeFrame;
    try {
      frame = JSON.parse(raw) as RealtimeFrame;
    } catch {
      return;
    }

    if (!frame || typeof frame !== "object") return;

    if (frame.event === "phx_reply" && typeof frame.ref === "string" && frame.ref) {
      const pending = this.pending.get(frame.ref);
      if (!pending || pending.socket !== socket || pending.topic !== frame.topic) return;
      clearTimeout(pending.timeoutId);
      this.pending.delete(frame.ref);
      const reply = frame.payload as RealtimeReplyPayload;
      if (reply?.status === "ok") pending.resolve();
      else pending.reject(new Error(`Realtime ${frame.ref} rejected: ${JSON.stringify(reply?.response ?? {})}`));
      return;
    }

    // ACKs and channel failure remain internal; never buffer or replay any
    // application event/presence on an unverified replacement.
    if (this.playingFence?.socket===socket && frame.event!=="phx_error" && frame.event!=="phx_close") return;

    if (frame.event === "broadcast" && frame.topic === this.topic) {
      const broadcast = frame.payload as { event?: unknown; payload?: unknown };
      if (broadcast?.event !== "room-event" || !isRoomTransportEnvelope(broadcast.payload)) return;
      if (broadcast.payload.roomId !== this.roomId) return;
      for (const listener of this.eventListeners) listener(broadcast.payload);
      return;
    }

    if (frame.event === "presence_state" && frame.topic === this.topic) {
      this.replacePresence(frame.payload as PresenceStatePayload);
      return;
    }

    if (frame.event === "presence_diff" && frame.topic === this.topic) {
      this.applyPresenceDiff(frame.payload as PresenceDiffPayload);
      return;
    }

    if (frame.topic === this.topic && (frame.event === "phx_error" || frame.event === "phx_close")) {
      this.retireSocket(socket, new Error("Realtime channel closed or failed."), "error");
    }
  }

  private replacePresence(payload: PresenceStatePayload) {
    this.presenceByKey.clear();
    for (const [key, value] of Object.entries(payload ?? {})) {
      const meta = value?.metas?.at(-1);
      if (!meta) continue;
      const presence = presenceFromMeta(key, meta);
      if (presence) this.presenceByKey.set(key, presence);
    }
    this.emitPresence();
  }

  private applyPresenceDiff(payload: PresenceDiffPayload) {
    for (const key of Object.keys(payload?.leaves ?? {})) this.presenceByKey.delete(key);
    for (const [key, value] of Object.entries(payload?.joins ?? {})) {
      const meta = value?.metas?.at(-1);
      if (!meta) continue;
      const presence = presenceFromMeta(key, meta);
      if (presence) this.presenceByKey.set(key, presence);
    }
    this.emitPresence();
  }

  private emitPresence() {
    const snapshot = [...this.presenceByKey.values()].sort((a, b) => a.participantId.localeCompare(b.participantId));
    for (const listener of this.presenceListeners) listener(snapshot);
  }

  private probeHeartbeat(): Promise<void> {
    const socket = this.socket;
    if (!socket || (this.currentStatus !== "connected" && !(this.playingFence?.socket===socket && this.playingFence.joined))) {
      return Promise.reject(new Error("Realtime transport is not connected."));
    }
    if (this.heartbeatProbe?.socket === socket) return this.heartbeatProbe.promise;
    const promise = this.pushWithAck(socket, "heartbeat", {}).catch(error => {
      this.retireSocket(socket, error instanceof Error ? error : new Error("Realtime heartbeat failed."), "error");
      throw error;
    }).finally(() => {
      if (this.heartbeatProbe?.socket === socket) this.heartbeatProbe = null;
    });
    this.heartbeatProbe = { socket, promise };
    return promise;
  }

  private startHeartbeat(socket: WebSocket) {
    this.stopHeartbeat();
    this.heartbeatId = setInterval(() => {
      if (this.socket !== socket || (this.currentStatus !== "connected" && !(this.playingFence?.socket===socket && this.playingFence.joined))) return;
      void this.probeHeartbeat().catch(() => { /* socket owner already retired */ });
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat() {
    if (this.heartbeatId !== null) clearInterval(this.heartbeatId);
    this.heartbeatId = null;
  }

  private retireSocket(socket: WebSocket, error: Error, status: "error" | "disconnected") {
    if (this.socket !== socket) return;
    // Invalidate ownership before cancellation/close; old callbacks, timer and
    // promise continuations cannot touch their replacement's status or replies.
    this.ackProvenSocketOwner = null;
    this.socket = null;
    if (this.playingFence?.socket===socket) this.playingFence=null;
    if (this.admittingPlayingOwner?.socket===socket) this.admittingPlayingOwner=null;
    this.joinRef = null;
    this.stopHeartbeat();
    if (this.connectAttempt?.socket === socket) this.connectAttempt = null;
    if (this.heartbeatProbe?.socket === socket) this.heartbeatProbe = null;
    if (this.opening?.socket === socket) this.opening.cancel(error);
    for (const [ref, pending] of this.pending) {
      if (pending.socket !== socket) continue;
      clearTimeout(pending.timeoutId);
      this.pending.delete(ref);
      pending.reject(error);
    }
    try { socket.close(1000, "client disconnect"); } catch { /* already closed */ }
    this.presenceByKey.clear();
    this.setStatus(status, error.message);
    if (!this.socket) this.emitPresence();
  }
}
