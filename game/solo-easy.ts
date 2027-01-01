import { PERFECT_CENTER, SCORE_ZONE_END, SCORE_ZONE_START } from './rhythm';
import type { ArrowToken, Direction } from './types';

export const SOLO_SEQUENCE_COUNTS = [1, 2, 3, 4, 5, 6, 6, 6, 6] as const;
// Each value is the total global-turn budget for its level. Command length is
// independent from that budget; hidden and penalty turns consume it too.
export const SOLO_COMMAND_LENGTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

// Golden Gameplay V15 removes the old shared pre-Finish slot. Keep the
// historical/default Solo settings unchanged for old frozen matches.
export const GOLDEN_V15_CONFIG_VERSION = "solo-easy-locked-v2";
export const GOLDEN_V15_CONFIG_HASH = "sha256:c8c03c4b61fb9ee93eb62a3231713650c884d45c11ac7fb988eac950246ce729";
export const GOLDEN_V15_SEQUENCE_COUNTS = [1, 2, 3, 4, 5, 6, 6, 6, 5] as const;

// Fixed-grid V3 retains V15's exact Finish timing but no longer lets
// personal suppression change the global Dance/Rest parity.
export const GOLDEN_FIXED_TURN_CONFIG_VERSION = "solo-easy-locked-v3";
export const GOLDEN_FIXED_TURN_CONFIG_HASH = "sha256:f023dd12a52cd9397133d5a61f4ae69240d33c7fcaf7f4984254f37cc4ec8a9d";

// V4 allows the next eligible Finish to consume the same personal MISS penalty.
export const GOLDEN_FINISH_PENALTY_CONFIG_VERSION = "solo-easy-locked-v4";
export const GOLDEN_FINISH_PENALTY_CONFIG_HASH = "sha256:6f1427a3333fb2167ca080ff0bb45509eaa05c9e1252f92c4e5a42027b7322ce";

type FrozenCadenceIdentity = {
  configVersion: string; configHash: string;
  sequenceCounts: readonly number[]; commandLengths: readonly number[]; finishRestTurns: number;
};

/** Exact frozen identity: v2, v3 and v4 share counts, but not execution semantics.
 * The historical non-V15 path is unchanged; mixed modern tuple fields fail. */
export function goldenCadenceVersion(config: FrozenCadenceIdentity): 1 | 2 | 3 | 4 {
  const sameList = (actual: readonly number[], expected: readonly number[]) => Array.isArray(actual)
    && actual.length === expected.length && expected.every((value, i) => actual[i] === value);
  const version2 = config.configVersion === GOLDEN_V15_CONFIG_VERSION;
  const hash2 = config.configHash === GOLDEN_V15_CONFIG_HASH;
  const version3 = config.configVersion === GOLDEN_FIXED_TURN_CONFIG_VERSION;
  const hash3 = config.configHash === GOLDEN_FIXED_TURN_CONFIG_HASH;
  const version4 = config.configVersion === GOLDEN_FINISH_PENALTY_CONFIG_VERSION;
  const hash4 = config.configHash === GOLDEN_FINISH_PENALTY_CONFIG_HASH;
  const counts = sameList(config.sequenceCounts, GOLDEN_V15_SEQUENCE_COUNTS);
  if (!version2 && !hash2 && !version3 && !hash3 && !version4 && !hash4 && !counts) return 1;
  if (!(version2 && hash2 || version3 && hash3 || version4 && hash4) || !counts
      || !sameList(config.commandLengths, SOLO_COMMAND_LENGTHS) || config.finishRestTurns !== 4)
    throw new Error("Invalid Golden frozen cadence.");
  return version4 ? 4 : version3 ? 3 : 2;
}
export function isGoldenV15Cadence(config: FrozenCadenceIdentity): boolean {
  return goldenCadenceVersion(config) >= 2;
}
export function isGoldenFixedTurnCadence(config: FrozenCadenceIdentity): boolean {
  return goldenCadenceVersion(config) >= 3;
}
export const ENDING_RESERVE_TURNS = 2;
export type SoloSettings = {
  sequenceCounts: readonly number[];
  commandLengths: readonly number[];
  endingReserveTurns: number;
  /** Shared room/global rest after any non-final Finish outcome. */
  finishRestTurns: number;
};
export const DEFAULT_SOLO_SETTINGS: SoloSettings = {
  sequenceCounts: SOLO_SEQUENCE_COUNTS,
  commandLengths: SOLO_COMMAND_LENGTHS,
  endingReserveTurns: ENDING_RESERVE_TURNS,
  finishRestTurns: 4,
};
export type SoloAppearance = { level: number; sequenceIndex: number; isFinish: boolean };
export const turnDurationMs = (bpmExact: number) => 4 * 60000 / bpmExact;
export const targetSpaceMs = (spaceStartMs: number, bpmExact: number, absoluteTurn: number) => spaceStartMs + absoluteTurn * turnDurationMs(bpmExact);
export const zoneEntryMs = (targetMs: number, bpmExact: number) => targetMs + (SCORE_ZONE_START - PERFECT_CENTER) / 100 * turnDurationMs(bpmExact);
export const zoneExitMs = (targetMs: number, bpmExact: number) => targetMs + (SCORE_ZONE_END - PERFECT_CENTER) / 100 * turnDurationMs(bpmExact);
export const missPenaltyTurns = (level: number) => level <= 5 ? 1 : 2;
export const successHiddenTurns = (level: number) => level <= 5 ? 0 : 1;

export function soloCycle(startLevel: 1 | 6, settings = DEFAULT_SOLO_SETTINGS): SoloAppearance[] {
  const appearances: SoloAppearance[] = [];
  for (let level: number = startLevel; level <= 9; level++) {
    const budget = settings.sequenceCounts[level - 1];
    const ordinaryCount = level === 9 ? Math.max(0, budget - 1) : budget;
    for (let sequenceIndex = 0; sequenceIndex < ordinaryCount; sequenceIndex++) {
      appearances.push({ level, sequenceIndex, isFinish: false });
    }
    if (level === 9) {
      appearances.push({ level, sequenceIndex: ordinaryCount, isFinish: true });
    }
  }
  return appearances;
}

export function oppositeDirection(direction: Direction): Direction {
  return ({ left: 'right', right: 'left', up: 'down', down: 'up' } as const)[direction];
}
export function renderedArrowDirection(token: ArrowToken, completed: boolean): Direction {
  return completed && token.reverse ? token.requiredDirection : token.displayDirection;
}
export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value ^= value + Math.imul(value ^ value >>> 7, 61 | value);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}
export function createArrowCommand(level: number, isFinish = false, random: () => number = Math.random, lengths: readonly number[] = SOLO_COMMAND_LENGTHS): ArrowToken[] {
  const directions: Direction[] = ['left', 'up', 'down', 'right'];
  const length = Math.max(1, Math.floor(lengths[level - 1] ?? level));
  const reverseIndex = isFinish ? Math.floor(random() * length) : -1;
  return Array.from({ length }, (_, index) => {
    const displayDirection = directions[Math.floor(random() * 4)];
    const reverse = index === reverseIndex;
    return { displayDirection, requiredDirection: reverse ? oppositeDirection(displayDirection) : displayDirection, reverse };
  });
}

export function lastPlayableTurn(durationMs: number, spaceStart: number, bpm: number, reserve = ENDING_RESERVE_TURNS) {
  const turnMs = turnDurationMs(bpm);
  // Always keep the complete scoring window inside the audio, even at reserve=0.
  const ending = Math.max(reserve * turnMs, zoneExitMs(0, bpm));
  return Math.floor((durationMs - ending - spaceStart) / turnMs);
}
/** Cost measured from one Finish target to the next Finish target. */
export function repeatCycleCost(settings = DEFAULT_SOLO_SETTINGS) {
  const globalTurns = settings.sequenceCounts.slice(5, 9).reduce((sum, count) => sum + count, 0);
  return { playableAppearances: soloCycle(6, settings).length, hiddenTurns: 0, globalTurns };
}
export function repeatCycleTurns(settings = DEFAULT_SOLO_SETTINGS) {
  return repeatCycleCost(settings).globalTurns;
}
/** Whole-turn plan, recalculated after every Finish. Player outcome never changes it. */
export function planAfterFinish(finishTurn: number, lastTurn: number, settings = DEFAULT_SOLO_SETTINGS) {
  const cycleTurns = repeatCycleTurns(settings);
  const available = lastTurn - finishTurn;
  const repeatCycles = Math.max(0, Math.floor(available / cycleTurns));
  const spareTurns = Math.max(0, available - repeatCycles * cycleTurns);
  const restTurns = repeatCycles ? Math.floor(spareTurns / repeatCycles) : 0;
  return { cycleCost: repeatCycleCost(settings), availableTurns: available, finalFinish: repeatCycles === 0, repeatCycles, restTurns, nextAbsoluteTurn: finishTurn + 1 + restTurns };
}
export function minimumRemainingTurns(appearances: readonly SoloAppearance[], from: number) {
  return appearances.slice(from).reduce((turns, appearance) => turns + (appearance.isFinish ? 0 : 1), 0);
}
