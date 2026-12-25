import type { MultiplayerGameplaySnapshot } from "./gameplay-runtime";

export const RESULTS_REVEAL_DELAY_MS = 4_000;

type Scope = Readonly<{
  runtime: object;
  transport: object;
  matchId: string;
  startRevision?: number;
}>;

export type LocalResults = Readonly<{
  scope: Scope;
  showAtMs: number;
  stats: Readonly<MultiplayerGameplaySnapshot["stats"]>;
  maxPerfectStreak?: number;
}>;

const firstEndByRuntime = new WeakMap<object, LocalResults>();
export const RESULTS_RETURN_MAX_VISIBLE_MS = 30_000;
type ReturnPresentation = { revealedAtMs: number; intent: boolean };
const returnByResults = new WeakMap<LocalResults, ReturnPresentation>();

/** Only a mounted, actually visible Results panel calls this. Idempotent
 * for the immutable natural-end result; never arms from the network. */
export function rememberVisibleResults(results: LocalResults, now: number): boolean {
  if (firstEndByRuntime.get(results.scope.runtime) !== results
    || !Number.isFinite(now) || now < results.showAtMs) return false;
  if (!returnByResults.has(results)) returnByResults.set(results, { revealedAtMs: now, intent: false });
  return true;
}

export function localResultsReturnTiming(results: LocalResults, now: number) {
  const state = returnByResults.get(results);
  if (!state || firstEndByRuntime.get(results.scope.runtime) !== results
    || !Number.isFinite(now) || now < state.revealedAtMs) return null;
  return { remainingMs: Math.max(0, RESULTS_RETURN_MAX_VISIBLE_MS - (now - state.revealedAtMs)), intent: state.intent };
}

/** One local manual or expiry intent; not a return receipt. */
export function latchLocalResultsReturn(results: LocalResults, now: number, manual: boolean): boolean {
  const timing = localResultsReturnTiming(results, now);
  const state = returnByResults.get(results);
  if (!timing || !state || timing.intent || (!manual && timing.remainingMs > 0)) return false;
  state.intent = true;
  return true;
}

export function sameLocalResultsScope(a: Scope, b: Scope): boolean {
  return a.runtime === b.runtime && a.transport === b.transport
    && a.matchId === b.matchId && a.startRevision === b.startRevision;
}

/** Called only at the current transport's natural AUDIO END edge. */
export function rememberNaturalResultsEnd(
  scope: Scope, atMs: number, stats: MultiplayerGameplaySnapshot["stats"],
  maxPerfectStreak?: number,
): void {
  if (!Number.isFinite(atMs)) return;
  const cached = firstEndByRuntime.get(scope.runtime);
  if (cached && sameLocalResultsScope(cached.scope, scope)) return;
  firstEndByRuntime.set(scope.runtime, Object.freeze({
    scope: Object.freeze({ ...scope }),
    showAtMs: atMs + RESULTS_REVEAL_DELAY_MS,
    stats: Object.freeze({ ...stats }),
    ...(maxPerfectStreak !== undefined && Number.isSafeInteger(maxPerfectStreak)
      && maxPerfectStreak >= 0 && maxPerfectStreak <= stats.perfect ? { maxPerfectStreak } : {}),
  }));
}

/** A local presentation deadline only. It cannot end gameplay, return a member,
 * grant rewards, or release another START. No timestamp or stats fallback can
 * synthesize a result without a witnessed end of this exact match scope. */
export function localResultsAtEnd(scope: Scope, audioEnded: boolean): LocalResults | null {
  const cached = firstEndByRuntime.get(scope.runtime);
  const matched = cached && sameLocalResultsScope(cached.scope, scope) ? cached : null;
  if (!audioEnded) {
    if (matched) firstEndByRuntime.delete(scope.runtime);
    return null;
  }
  return matched;
}
