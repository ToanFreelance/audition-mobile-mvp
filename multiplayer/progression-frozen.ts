import type { RoomState } from "./types";
import { parseAccountLevel } from "./progression-contract";

const ACCOUNT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GUEST_ID = /^guest-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function isAccountUuid(value: unknown): value is string {
  return typeof value === "string" && ACCOUNT_UUID.test(value);
}
export function accountIdFromParticipant(value: unknown): string | null {
  return typeof value === "string" && value.startsWith("player-") && isAccountUuid(value.slice(7)) ? value.slice(7) : null;
}

/** Reject client-supplied Level anywhere in an untrusted START manifest. */
export function hasSubmittedAccountLevel(value: unknown): boolean {
  const pending: unknown[] = [value];
  while (pending.length) {
    const entry = pending.pop();
    if (entry && typeof entry === "object") {
      if (Object.prototype.hasOwnProperty.call(entry, "accountLevel")) return true;
      for (const child of Object.values(entry)) pending.push(child);
    }
  }
  return false;
}

/** Server-only caller, post-authorized canonical allocation. SQL rechecks every Level under lock. */
export async function enrichFrozenAccountLevels(
  next: RoomState,
  readLevel: (userId: string) => Promise<unknown>,
): Promise<RoomState> {
  const start = next.matchStart;
  if (next.status !== "preloading" || !start || hasSubmittedAccountLevel(start.manifest)) {
    throw new Error("DM22_INVALID_CANONICAL_MANIFEST");
  }
  const participants = await Promise.all(start.manifest.participants.map(async participant => {
    if (participant.kind === "bot") return participant;
    if (participant.kind !== "human") throw new Error("DM22_INVALID_CANONICAL_PARTICIPANT");
    const userId = accountIdFromParticipant(participant.participantId);
    if (!userId) {
      if (GUEST_ID.test(participant.participantId)) return participant;
      throw new Error("DM22_INVALID_CANONICAL_ACCOUNT");
    }
    const accountLevel = parseAccountLevel(await readLevel(userId));
    if (accountLevel === null) throw new Error("DM22_ACCOUNT_LEVEL_UNAVAILABLE");
    return Object.freeze({ ...participant, accountLevel });
  }));
  const manifest = Object.freeze({ ...start.manifest, participants: Object.freeze(participants) });
  return { ...next, matchStart: Object.freeze({ ...start, manifest }) };
}
