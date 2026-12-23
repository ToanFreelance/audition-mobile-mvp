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
}>;

const firstEndByRuntime = new WeakMap<object, LocalResults>();

export function sameLocalResultsScope(a: Scope, b: Scope): boolean {
  return a.runtime === b.runtime && a.transport === b.transport
    && a.matchId === b.matchId && a.startRevision === b.startRevision;
}

/** Called only at the current transport's natural AUDIO END edge. */
export function rememberNaturalResultsEnd(
  scope: Scope, atMs: number, stats: MultiplayerGameplaySnapshot["stats"],
): void {
  if (!Number.isFinite(atMs)) return;
  const cached = firstEndByRuntime.get(scope.runtime);
  if (cached && sameLocalResultsScope(cached.scope, scope)) return;
  firstEndByRuntime.set(scope.runtime, Object.freeze({
    scope: Object.freeze({ ...scope }),
    showAtMs: atMs + RESULTS_REVEAL_DELAY_MS,
    stats: Object.freeze({ ...stats }),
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
