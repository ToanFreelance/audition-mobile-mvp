import { createArrowCommand, GOLDEN_V15_SEQUENCE_COUNTS, goldenCadenceVersion, isGoldenFixedTurnCadence, isGoldenV15Cadence, soloCycle, targetSpaceMs, zoneExitMs, type SoloSettings } from "../game/solo-easy";
import type { ArrowToken, Judgement } from "../game/types";
import type { MatchManifest } from "./types";

function fnv1a32(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mix32(value: number) {
  let mixed = value >>> 0;
  mixed ^= mixed >>> 16;
  mixed = Math.imul(mixed, 0x7feb352d);
  mixed ^= mixed >>> 15;
  mixed = Math.imul(mixed, 0x846ca68b);
  mixed ^= mixed >>> 16;
  return mixed >>> 0;
}

function seededUnit(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function deriveDeterministicSeed(matchSeed: number, absoluteTurn: number, purpose: string) {
  return mix32((matchSeed >>> 0) ^ mix32(absoluteTurn >>> 0) ^ fnv1a32(purpose));
}

export function soloSettingsFromManifest(manifest: MatchManifest): SoloSettings {
  isGoldenV15Cadence(manifest.gameplay);
  return {
    sequenceCounts: manifest.gameplay.sequenceCounts,
    commandLengths: manifest.gameplay.commandLengths,
    endingReserveTurns: 0,
    finishRestTurns: manifest.gameplay.finishRestTurns,
  };
}

export function sharedAppearanceAtTurn(manifest: MatchManifest, absoluteTurn: number) {
  if (!Number.isInteger(absoluteTurn) || absoluteTurn < 0) throw new Error("absoluteTurn must be a non-negative integer.");
  const settings = soloSettingsFromManifest(manifest);
  const firstCycle = soloCycle(1, settings);
  if (absoluteTurn < firstCycle.length) return firstCycle[absoluteTurn];
  const repeatCycle = soloCycle(6, settings);
  return repeatCycle[(absoluteTurn - firstCycle.length) % repeatCycle.length];
}

/** Historical frozen cadence reserved the last ordinary L9 slot. V15 removes it. */
export function isSharedPreFinishRestTurn(manifest: MatchManifest, absoluteTurn: number) {
  const appearance = sharedAppearanceAtTurn(manifest, absoluteTurn);
  if (isGoldenV15Cadence(manifest.gameplay)) return false;
  return appearance.level === 9 && !appearance.isFinish
    && appearance.sequenceIndex === manifest.gameplay.sequenceCounts[8] - 2;
}

export function firstFinishTurn(manifest: MatchManifest) {
  const cycle = soloCycle(1, soloSettingsFromManifest(manifest));
  const index = cycle.findIndex(appearance => appearance.isFinish);
  if (index < 0) throw new Error("Gameplay settings do not contain Finish.");
  return index;
}

export function repeatCycleTurns(manifest: MatchManifest) {
  return soloCycle(6, soloSettingsFromManifest(manifest)).length;
}

export function latestFinishTurnAtOrBefore(manifest: MatchManifest, absoluteTurn: number) {
  const first = firstFinishTurn(manifest);
  if (absoluteTurn < first) return null;
  const repeat = repeatCycleTurns(manifest);
  return first + Math.floor((absoluteTurn - first) / repeat) * repeat;
}

export function isSharedFinishRestTurn(manifest: MatchManifest, absoluteTurn: number) {
  const finish = latestFinishTurnAtOrBefore(manifest, absoluteTurn);
  if (finish === null) return false;
  const distance = absoluteTurn - finish;
  return distance >= 1 && distance <= manifest.gameplay.finishRestTurns;
}

// Fixed v3/v4 use the same immutable chart slots as V15. The first L6
// starts at T15; after each Finish, four shared RestFinish slots consume
// existing slots, so parity re-anchors to the first L6 command after them.
const firstFixedL6 = GOLDEN_V15_SEQUENCE_COUNTS.slice(0,5).reduce<number>((n,c)=>n+c,0);
const firstFixedFinish = GOLDEN_V15_SEQUENCE_COUNTS.reduce<number>((n,c)=>n+c,0)-1;
const fixedRepeat = GOLDEN_V15_SEQUENCE_COUNTS.slice(5).reduce<number>((n,c)=>n+c,0);
export function isSharedFixedDanceRestTurn(manifest: MatchManifest, absoluteTurn: number) {
  if (!isGoldenFixedTurnCadence(manifest.gameplay) || absoluteTurn < firstFixedL6) return false;
  if (absoluteTurn < firstFixedFinish) return (absoluteTurn-firstFixedL6)%2===1;
  if (absoluteTurn===firstFixedFinish) return false;
  const offset=(absoluteTurn-firstFixedFinish-1)%fixedRepeat;
  const rest=manifest.gameplay.finishRestTurns;
  return offset>=rest && offset<fixedRepeat-1 && (offset-rest)%2===1;
}

type FixedCursor={turn:number;reveal:number};
/** Normalize a fixed-grid cursor even on catch-up: room rests never admit
 * input or emit a MISS. A command following a rest reveals at its center. */
export function normalizeFixedGridCursor(manifest:MatchManifest,turn:number,reveal:number):FixedCursor {
  if (!isGoldenFixedTurnCadence(manifest.gameplay)) throw Error("Expected fixed turn cadence.");
  const start=turn,g=manifest.gameplay;
  while (isSharedFixedDanceRestTurn(manifest,turn)||isSharedFinishRestTurn(manifest,turn)) turn++;
  if (turn>start) reveal=targetSpaceMs(g.spaceStartMs,g.bpmExact,turn-1);
  return {turn,reveal:Math.max(0,reveal)};
}
/** The same transition drives active players, deterministic AI, and score
 * verification. A MISS consumes one eligible command; global rests do not
 * consume that penalty. Frozen v3 protects FINISH; v4 permits suppressing
 * FINISH, preserving the four shared RestFinish slots and next cycle. */
export function afterFixedGridJudgement(manifest:MatchManifest, previous:{
  absoluteTurn:number; judgement:Judgement; atSongTimeMs:number;
}):FixedCursor {
  if (!isGoldenFixedTurnCadence(manifest.gameplay)) throw Error("Expected fixed turn cadence.");
  const g=manifest.gameplay,active=describeSharedTurn(manifest,previous.absoluteTurn);
  if (active.roomRest) throw Error("Cannot resolve a fixed rest.");
  if (active.isFinish) {
    const next=previous.absoluteTurn+g.finishRestTurns+1;
    return normalizeFixedGridCursor(manifest,next,targetSpaceMs(g.spaceStartMs,g.bpmExact,next-1));
  }
  let next=previous.absoluteTurn+1;
  let penalty=previous.judgement==="miss";
  const finishCanConsumePenalty=goldenCadenceVersion(g)===4;
  for (;;) {
    const turn=describeSharedTurn(manifest,next);
    if (turn.isFinish && !finishCanConsumePenalty) break;
    if (turn.roomRest) {next++;continue;}
    if (penalty) {penalty=false;next++;continue;}
    break;
  }
  const suppressed=next>previous.absoluteTurn+1;
  const priorTarget=targetSpaceMs(g.spaceStartMs,g.bpmExact,next-1);
  const reveal=suppressed
    ? (describeSharedTurn(manifest,next).level>=6 ? priorTarget : zoneExitMs(priorTarget,g.bpmExact))
    : previous.atSongTimeMs;
  return normalizeFixedGridCursor(manifest,next,reveal);
}

export function createDeterministicCommand(manifest: MatchManifest, absoluteTurn: number): ArrowToken[] {
  const appearance = sharedAppearanceAtTurn(manifest, absoluteTurn);
  const seed = deriveDeterministicSeed(manifest.gameplay.seed, absoluteTurn, "shared-command");
  return createArrowCommand(
    appearance.level,
    appearance.isFinish,
    seededUnit(seed),
    manifest.gameplay.commandLengths,
  );
}

export function hashArrowCommand(command: readonly ArrowToken[]) {
  const serialized = command.map(token => `${token.displayDirection}:${token.requiredDirection}:${token.reverse ? 1 : 0}`).join("|");
  return fnv1a32(serialized).toString(16).padStart(8, "0");
}

export function describeSharedTurn(manifest: MatchManifest, absoluteTurn: number) {
  const appearance = sharedAppearanceAtTurn(manifest, absoluteTurn);
  const command = createDeterministicCommand(manifest, absoluteTurn);
  return {
    absoluteTurn,
    level: appearance.level,
    sequenceIndex: appearance.sequenceIndex,
    isFinish: appearance.isFinish,
    roomRest: isSharedFinishRestTurn(manifest, absoluteTurn) || isSharedFixedDanceRestTurn(manifest, absoluteTurn),
    targetSpaceMs: targetSpaceMs(manifest.gameplay.spaceStartMs, manifest.gameplay.bpmExact, absoluteTurn),
    command,
    commandHash: hashArrowCommand(command),
  };
}
