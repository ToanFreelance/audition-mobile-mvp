import type { MatchManifest } from "./types";

export const BOSS_PRACTICE_MODE="boss-practice" as const;
/** A local, noncanonical practice manifest: no scoring version marker, no
 * server match ID or authority. Both actors use the pure current V2 engine,
 * without a scoring capability, ledger, live score snapshot or submission.
 */
export function assertLocalBossPracticeManifest(manifest: MatchManifest) {
  const humans=manifest.participants.filter(p=>p.kind==="human");
  const bots=manifest.participants.filter(p=>p.kind==="bot");
  if(manifest.gameplay.modeId!==BOSS_PRACTICE_MODE || "scoringVersion" in manifest.gameplay ||
    !manifest.roomId.startsWith("local-practice-") || !manifest.matchId.startsWith("practice-") ||
    manifest.participants.length!==2 || humans.length!==1 || bots.length!==1 ||
    humans[0].role!=="host" || bots[0].role!=="guest" ||
    !humans[0].participantId || !bots[0].participantId ||
    humans[0].participantId===bots[0].participantId || humans[0].slotIndex===bots[0].slotIndex ||
    !bots[0].botProfile || !["perfect","miss","mixed","passive"].includes(bots[0].botProfile)) {
    throw new Error("Boss practice requires a separate local one-human/one-AI manifest.");
  }
}

/** Local config copy stays immutable across selection changes/replay. */
export function freezeLocalBossPracticeManifest(manifest: MatchManifest): MatchManifest {
  assertLocalBossPracticeManifest(manifest);
  const frozen = structuredClone(manifest);
  assertLocalBossPracticeManifest(frozen);
  const freeze = (value: unknown): void => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const nested of Object.values(value)) freeze(nested);
  };
  freeze(frozen);
  return frozen;
}

/** Existing protected TEST branch only; no production mode activation. */
export const BOSS_PRACTICE_TEST_ENABLED =
  process.env.NEXT_PUBLIC_VERCEL_ENV === "preview" &&
  process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8" &&
  process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID === "1346275720";
