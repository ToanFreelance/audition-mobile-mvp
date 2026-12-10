const PROFILE_TIMEOUT_MS = 12_000;
const PROFILE_UNAVAILABLE = "Không xác minh được nhân vật của tài khoản. Hãy thử lại.";

/**
 * Account-owned character is resolved BEFORE routing, so an established
 * player never renders the heavyweight 3D Creator during login.
 *
 * The server remains source-of-truth. Never use a guest localStorage draft as
 * evidence that an authenticated account owns a character.
 */
export async function resolveAccountLanding(requestedRoute?: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROFILE_TIMEOUT_MS);
  let data: { ok?: boolean; profile?: { characterAssetId?: string } | null } | null;
  try {
    const response = await fetch("/api/account/character", {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    });
    if (!response.ok) throw new Error(PROFILE_UNAVAILABLE);
    data = await response.json() as typeof data;
  } catch {
    throw new Error(PROFILE_UNAVAILABLE);
  } finally {
    clearTimeout(timeout);
  }
  if (data?.ok !== true) throw new Error(PROFILE_UNAVAILABLE);
  if (data.profile === null) return "/character/create";
  if (typeof data.profile?.characterAssetId !== "string" || !data.profile.characterAssetId.trim()) {
    throw new Error(PROFILE_UNAVAILABLE);
  }
  // Preserve intentional Room Browser deep links but not stale Creator links.
  if (requestedRoute && /^\/rooms(?:\/|\?|$)/.test(requestedRoute) &&
      !requestedRoute.startsWith("//") && !requestedRoute.includes("\\")) {
    return requestedRoute;
  }
  return "/rooms";
}
