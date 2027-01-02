/** Explicit per-tab TEST-only continuity for existing read-only perf diagnostics.
 * Never stores any room, player, account, receipt, score or credential.
 * No server request and no navigation/reload side effect.
 */
const TEST_PREVIEW = process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID === "1346275720";
const KEY = "danceup:qa:perf-opt-in:v1";
type OptInStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function resolvePerformanceDiagnosticsOptIn(search: string, testPreview: boolean, storage?: OptInStorage): boolean {
  const requested = new URLSearchParams(search).get("perf");
  // Existing explicit perf=1 room behavior outside TEST stays unchanged.
  if (!testPreview || !storage) return requested === "1";
  try {
    if (requested === "1") { storage.setItem(KEY, "1"); return true; }
    if (requested === "0") { storage.removeItem(KEY); return false; }
    return storage.getItem(KEY) === "1";
  } catch {
    // Storage can be unavailable in private/Safari modes. No fallback to
    // persistent storage, cookies or network and no impact on auth/admission.
    return requested === "1";
  }
}
export function readPerformanceDiagnosticsOptIn(): boolean {
  if (typeof window === "undefined") return false;
  let storage: OptInStorage | undefined;
  if (TEST_PREVIEW) {
    try { storage = window.sessionStorage; } catch { /* explicit query still works */ }
  }
  const enabled = resolvePerformanceDiagnosticsOptIn(window.location.search, TEST_PREVIEW, storage);
  // Carry only a finite rendering choice through /auth → /rooms in this TEST tab.
  if (TEST_PREVIEW && storage) {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("perf");
    try {
      if (!enabled || requested === "0") storage.removeItem(ART_KEY);
      else if (requested === "1") storage.setItem(ART_KEY, artChoice(params.get("hudArt")));
    } catch { /* Blocked storage never changes diagnostic activation. */ }
  }
  return enabled;
}

const ART_KEY = "danceup:qa:hud-art:v1";
type HudArt = "baseline" | "cache" | "keys" | "both" | "instant" | "halo";
function artChoice(value: string | null): HudArt {
  if (value === null) return "halo";
  return value === "baseline" || value === "keys" || value === "both" || value === "instant" || value === "halo" ? value : "cache";
}

export function readLiveHudArt(diagnostics: boolean): HudArt {
  if (!TEST_PREVIEW || typeof window === "undefined") return "baseline";
  // Ordinary PC1 TEST uses the approved presentation, never enabling telemetry.
  if (!diagnostics) return "halo";
  const params = new URLSearchParams(window.location.search);
  if (params.get("perf") === "1") return artChoice(params.get("hudArt"));
  if (params.get("perf") === "0") return "halo";
  try {
    return window.sessionStorage.getItem(KEY) === "1"
      ? artChoice(window.sessionStorage.getItem(ART_KEY)) : "halo";
  } catch { return "halo"; }
}
