import {BOSS_ROOM_MODE,isOfficialBossFrozenRoster} from "./boss-room-contract";
import type { MatchManifest } from "./types";
import type { LiveScoreSnapshot } from "./live-score";

/** Non-economic client-reported terminal presentation only. Never rank or settle from this. */
export type ProvisionalTerminal = Readonly<{ score: number; lastResolvedTurn: number }>;
export type TerminalResults = Readonly<{ scopeKey: string; byParticipant: Readonly<Record<string, ProvisionalTerminal>> }>;
export const emptyTerminalResults = (scopeKey: string): TerminalResults =>
  Object.freeze({ scopeKey, byParticipant: Object.freeze({}) });
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const validScore = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Caller has already accepted this exact scoped cumulative event via acceptLiveScoreSnapshot.
 * Freeze the FIRST accepted END, independently of live-score repairs and formation. */
export function latchFirstAcceptedTerminal(
  previous: TerminalResults, scopeKey: string, accepted: LiveScoreSnapshot,
): TerminalResults {
  const current = previous.scopeKey === scopeKey ? previous : emptyTerminalResults(scopeKey);
  const id = accepted.participantId;
  if (accepted.audioEnded !== true || !validScore(accepted.stats.score) || own(current.byParticipant, id)) return current;
  return Object.freeze({
    scopeKey,
    byParticipant: Object.freeze({
      ...current.byParticipant,
      [id]: Object.freeze({ score: accepted.stats.score, lastResolvedTurn: accepted.lastResolvedTurn }),
    }),
  });
}

export type ResultsRankingStatus = "pending" | "unranked" | "final";
type ResultsScoreRowIdentity = Readonly<{
  participantId: string; displayName: string; local: boolean; returned: boolean;
}>;
export type UnrankedResultsScoreRow = ResultsScoreRowIdentity & Readonly<{
  score: number | null; status: "local" | "provisional" | "provisional-live" | "pending"; rank: null;
}>;
export type FinalResultsScoreRow = ResultsScoreRowIdentity & Readonly<{
  score: number; status: "final"; rank: number;
}>;
export type ResultsScoreRow = UnrankedResultsScoreRow | FinalResultsScoreRow;

/** Actual frozen human roster only, shown in manifest order (NOT rank order).
 * No authority for rank or economy exists in the current data contract. */
export function projectUnrankedResults(input: {
  manifest: Pick<MatchManifest, "participants"> & Partial<Pick<MatchManifest, "matchId"|"roomId"|"gameplay">>;
  bossPresentation?: Readonly<{roomId:string;matchId:string;bossId:string;score:number}>;
  localParticipantId: string;
  localNaturalScore: number;
  scopeKey: string;
  terminal: TerminalResults;
  verifiedReturnedPeerIds: readonly string[];
  /** Previously accepted, exact same-scope cumulative V1 peer data only.
   * A nonterminal sample is a visibly provisional fallback, never latched as END. */
  legacyV1Live?: Readonly<{ scopeKey: string; matchId: string; byParticipant: Readonly<Record<string, LiveScoreSnapshot>> }>;
}): readonly UnrankedResultsScoreRow[] {
  const m=input.manifest;
  const boss=m.gameplay?.modeId===BOSS_ROOM_MODE&&m.roomId&&m.matchId&&isOfficialBossFrozenRoster(m as MatchManifest);
  const participants = m.participants.filter(participant => participant.kind === "human" || (boss&&participant.kind==="bot"));
  if (!participants.some(p => p.kind==="human"&&p.participantId === input.localParticipantId) ||
    participants.some(p => !p.participantId?.trim() || !p.displayName?.trim()) ||
    new Set(participants.map(p => p.participantId)).size !== participants.length) return [];
  const terminal = input.terminal.scopeKey === input.scopeKey ? input.terminal.byParticipant : {};
  const returned = new Set(input.verifiedReturnedPeerIds);
  return Object.freeze(participants.map(participant => {
    const id = participant.participantId;
    const local = id === input.localParticipantId;
    const peer = own(terminal, id) ? terminal[id] : null;
    const live = input.manifest.matchId && input.legacyV1Live?.matchId === input.manifest.matchId
      && input.legacyV1Live.scopeKey === input.scopeKey && own(input.legacyV1Live.byParticipant, id)
      ? input.legacyV1Live.byParticipant[id] : null;
    const liveScore = live && live.matchId === input.legacyV1Live?.matchId && live.participantId === id
      && !("scoringVersion" in live) && live.audioEnded === false && validScore(live.stats.score)
      ? live.stats.score : null;
    const terminalScore = peer && validScore(peer.score) ? peer.score : null;
    const presentation=input.bossPresentation;
    if(participant.kind==="bot"){
      const score=presentation?.roomId===m.roomId&&presentation?.matchId===m.matchId&&presentation?.bossId===id&&validScore(presentation.score)
        ?presentation.score:null;
      return Object.freeze({participantId:id,displayName:participant.displayName,local:false,score,
        status:score===null?"pending" as const:"provisional" as const,returned:false,rank:null});
    }
    const score = local
      ? validScore(input.localNaturalScore) ? input.localNaturalScore : null
      : terminalScore ?? liveScore;
    return Object.freeze({
      participantId: id, displayName: participant.displayName, local, score,
      status: score === null ? "pending" as const : local ? "local" as const
        : terminalScore !== null ? "provisional" as const : "provisional-live" as const,
      returned: !local && returned.has(id), rank: null,
    });
  }));
}

/** Only existing locally captured PNG portraits enter this UI. Unknown look stays initials. */
export function isCapturedPortrait(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200000
    && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
