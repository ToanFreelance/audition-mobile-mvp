import {BOSS_ROOM_MODE,isOfficialBossFrozenRoster} from "./boss-room-contract";
import type { MatchManifest } from "./types";
import { projectUnrankedResults, type ResultsRankingStatus, type ResultsScoreRow } from "./results-scoreboard";

/** Deliberate hard stop. No signed rank endpoint or product hookup is authorized. */
const RANK_DISPLAY_IMPLEMENTATION_RELEASED = true;
export const rankDisplayDraftEnabled = (): boolean => RANK_DISPLAY_IMPLEMENTATION_RELEASED;

export type RankDisplayScope = Readonly<{
  roomId: string; matchId: string; generation: number; epochMs: number;
  actorParticipantId: string; scoringVersion: "danceup-scoring-v2";
}>;
type RankRow = Readonly<{ participantId: string; score: number; rank: number }>;
const validatedRankProjection: unique symbol = Symbol("server rank projection");
const validatedRosterKey: unique symbol = Symbol("frozen rank roster");
export type ValidatedRankProjection = Readonly<RankDisplayScope & {
  ok: true; projectionVersion: 1; status: ResultsRankingStatus;
  rows: readonly RankRow[]; [validatedRankProjection]: true; [validatedRosterKey]: string;
}>;
type RankRead = Readonly<{
  manifest: Pick<MatchManifest, "roomId" | "matchId" | "participants" | "gameplay">;
  expected: RankDisplayScope;
}>;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value,key));
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const scoreValue = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const projectionKeys = ["ok","projectionVersion","roomId","matchId","generation","epochMs","actorParticipantId","scoringVersion","status","rows"] as const;
const rowKeys = ["participantId","score","rank"] as const;

function rosterKey(manifest: RankRead["manifest"]): string {
  return JSON.stringify(manifest.participants.filter(p=>p.kind==="human"||(manifest.gameplay.modeId===BOSS_ROOM_MODE&&isOfficialBossFrozenRoster(manifest)&&p.kind==="bot"))
    .map(p=>[p.participantId,p.kind,p.role,p.slotIndex,p.displayName]));
}
function sameExpected(value: RankDisplayScope, expected: RankDisplayScope): boolean {
  return value.roomId === expected.roomId && value.matchId === expected.matchId
    && value.generation === expected.generation && value.epochMs === expected.epochMs
    && value.actorParticipantId === expected.actorParticipantId
    && value.scoringVersion === expected.scoringVersion;
}

/** Structural/semantic validation only; cannot itself establish server origin.
 * Future caller must use the authorized authenticated own, no-store server read
 * and independently verified retained canonical scoring scope, never Realtime. */
function validateRankProjection(input: RankRead & { raw: unknown }): ValidatedRankProjection | null {
  const { manifest, expected, raw } = input;
  if (!expected.roomId || !expected.matchId || !expected.actorParticipantId
    || expected.roomId !== manifest.roomId || expected.matchId !== manifest.matchId
    || !positive(expected.generation) || !positive(expected.epochMs)
    || expected.scoringVersion !== "danceup-scoring-v2" || manifest.gameplay.scoringVersion !== "danceup-scoring-v2") return null;
  const humans = manifest.participants.filter(p => p.kind === "human");
  const boss=manifest.gameplay.modeId===BOSS_ROOM_MODE;
  if(boss&&!isOfficialBossFrozenRoster(manifest))return null;
  const roster = new Set((boss?manifest.participants:humans).map(p => p.participantId));
  const humanIds=new Set(humans.map(p=>p.participantId));
  if (humans.length < 1 || humans.length > 5 || humanIds.size !== humans.length
    || humans.some(p => typeof p.participantId !== "string"
      || !/^player-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(p.participantId)
      || !p.displayName?.trim())
    || !humanIds.has(expected.actorParticipantId)) return null;
  if (!record(raw) || !exactKeys(raw,projectionKeys) || raw.ok !== true || raw.projectionVersion !== 1
    || raw.roomId !== expected.roomId || raw.matchId !== expected.matchId
    || raw.generation !== expected.generation || raw.epochMs !== expected.epochMs
    || raw.actorParticipantId !== expected.actorParticipantId || raw.scoringVersion !== expected.scoringVersion
    || (raw.status !== "pending" && raw.status !== "unranked" && raw.status !== "final")
    || !Array.isArray(raw.rows)) return null;
  const rows: RankRow[] = [];
  if (raw.status !== "final") {
    if (raw.rows.length !== 0) return null;
  } else {
    if (raw.rows.length !== roster.size) return null;
    const seen = new Set<string>();
    for (const item of raw.rows) {
      if (!record(item) || !exactKeys(item,rowKeys) || typeof item.participantId !== "string"
        || !roster.has(item.participantId) || seen.has(item.participantId)
        || !scoreValue(item.score) || !positive(item.rank) || item.rank > roster.size) return null;
      seen.add(item.participantId);
      rows.push(Object.freeze({participantId:item.participantId,score:item.score,rank:item.rank}));
    }
    // Verify, do not invent, server competition rank; ties are 1,1,3.
    if (rows.some((row,index) => row.rank !== 1 + rows.filter(other => other.score > row.score).length
      || (index > 0 && (rows[index-1].rank > row.rank
        || (rows[index-1].rank === row.rank && rows[index-1].participantId >= row.participantId))))) return null;
  }
  return Object.freeze({ roomId:expected.roomId,matchId:expected.matchId,generation:expected.generation,
    epochMs:expected.epochMs,actorParticipantId:expected.actorParticipantId,scoringVersion:expected.scoringVersion,
    ok:true, projectionVersion:1, status:raw.status, rows:Object.freeze(rows),
    [validatedRankProjection]:true as const,[validatedRosterKey]:rosterKey(manifest) });
}

function retainProjectionCore(input: RankRead & { raw: unknown; previous?: ValidatedRankProjection | null }): ValidatedRankProjection | null {
  const candidate = validateRankProjection(input);
  // First immutable terminal survives a later pending/error/conflicting response,
  // but never another room/match/gen/epoch/actor or a changed frozen roster.
  const prior = input.previous;
  if (prior?.[validatedRankProjection] === true && sameExpected(prior,input.expected)
    && prior[validatedRosterKey]===rosterKey(input.manifest)) {
    const checkedPrior = validateRankProjection({ ...input, raw: Object.fromEntries(Object.entries(prior)) });
    if (checkedPrior && checkedPrior.status !== "pending") return prior;
    if (!candidate && checkedPrior) return prior;
  }
  return candidate;
}

/** Hard OFF until a separately authorized authenticated server read is integrated.
 * There is no network path, receipt minting, or peer score authority here. */
export function retainAuthenticatedRankProjection(input: RankRead & { raw: unknown; previous?: ValidatedRankProjection | null }): ValidatedRankProjection | null {
  if (!rankDisplayDraftEnabled()) return null;
  return retainProjectionCore(input);
}
type RankDisplayInput = Parameters<typeof projectUnrankedResults>[0] & RankRead & {
  projection?: ValidatedRankProjection | null;
};
const validatedRankDisplay: unique symbol = Symbol("validated rank display");
export type RankedResultsDisplay = Readonly<{ rankingStatus: ResultsRankingStatus; rows: readonly ResultsScoreRow[];
  [validatedRankDisplay]: true }>;
function freezeDisplay(rankingStatus: ResultsRankingStatus, rows: readonly ResultsScoreRow[]): RankedResultsDisplay {
  return Object.freeze({rankingStatus,rows,[validatedRankDisplay]:true as const});
}
/** The UI must not render ranks supplied through ordinary row props. */
export function authenticatedRankDisplay(value: RankedResultsDisplay | null | undefined): RankedResultsDisplay | null {
  return rankDisplayDraftEnabled() && value?.[validatedRankDisplay] === true ? value : null;
}

function projectRankDisplayCore(input: RankDisplayInput): RankedResultsDisplay {
  const fallback = projectUnrankedResults(input);
  const projection = input.projection;
  if (!projection || projection[validatedRankProjection] !== true || !sameExpected(projection,input.expected)
    || projection[validatedRosterKey]!==rosterKey(input.manifest)
    || input.localParticipantId !== input.expected.actorParticipantId) {
    return freezeDisplay("pending",fallback);
  }
  const current = validateRankProjection({...input,raw:Object.fromEntries(Object.entries(projection))});
  if (!current || current.status !== "final") {
    return freezeDisplay(current?.status ?? "pending",fallback);
  }
  if (fallback.length !== current.rows.length) return freezeDisplay("pending",fallback);
  const identityById = new Map(fallback.map(row=>[row.participantId,row]));
  // Preserve immutable server rank order including ties, never derive rank from slots/live score.
  const orderedRows = current.rows.map(final => {
    const row = identityById.get(final.participantId)!; // exact complete frozen roster validated above
    return Object.freeze({...row,status:"final" as const,score:final.score,rank:final.rank});
  });
  return freezeDisplay("final",Object.freeze(orderedRows));
}

/** Current runtime stays explicitly unranked. Future wiring must pass an
 * authenticated validated projection and a retained exact canonical V2 scope. */
export function projectRankResultsDraft(input: RankDisplayInput): RankedResultsDisplay {
  if (!rankDisplayDraftEnabled()) return freezeDisplay("pending",projectUnrankedResults(input));
  return projectRankDisplayCore(input);
}
