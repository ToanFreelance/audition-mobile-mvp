const PROFILE_TIMEOUT_MS = 12_000;
const PROFILE_UNAVAILABLE = "Không xác minh được nhân vật của tài khoản. Hãy thử lại.";
const SESSION_UNAVAILABLE = "Chưa xác minh được phiên đăng nhập. Hãy kiểm tra kết nối và thử lại.";

// Same UUID contract as the account-owned Creator editor, without loading its
// character modules while the Entry screen checks an anonymous session.
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isAccountId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && ACCOUNT_ID.test(value);
}

export type LandingAccount = { id: string; email: string | null };

export function parseLandingAccount(value: unknown): LandingAccount | null {
  if (!value || typeof value !== "object") return null;
  const account = value as Record<string, unknown>;
  if (!isAccountId(account.id) || (account.email !== null && typeof account.email !== "string")) return null;
  return { id: account.id, email: account.email };
}

async function readVerifiedAccount(signal: AbortSignal): Promise<LandingAccount> {
  const response = await fetch("/api/auth", {
    credentials: "same-origin", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error(SESSION_UNAVAILABLE);
  const data = await response.json() as { authenticated?: unknown; user?: unknown } | null;
  const verified = parseLandingAccount(data?.user);
  if (signal.aborted || data?.authenticated !== true || !verified) throw new Error(SESSION_UNAVAILABLE);
  return verified;
}

/** Login normally returns the new account. If that receipt is incomplete,
 * verify the actual session before using it; never route from a local draft. */
export async function resolveLoginAccount(user: unknown): Promise<LandingAccount> {
  const account = parseLandingAccount(user);
  if (account) return account;
  const receiptId = user && typeof user === "object" ? (user as Record<string, unknown>).id : undefined;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROFILE_TIMEOUT_MS);
  try {
    const verified = await readVerifiedAccount(controller.signal);
    if (isAccountId(receiptId) && verified.id !== receiptId) throw new Error(SESSION_UNAVAILABLE);
    return verified;
  } catch {
    throw new Error(SESSION_UNAVAILABLE);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Account-owned character is resolved BEFORE routing, so an established
 * player never renders the heavyweight 3D Creator during login.
 *
 * The server remains source-of-truth. Never use a guest localStorage draft as
 * evidence that an authenticated account owns a character.
 */
export async function resolveAccountLanding(expectedOwnerId: string, requestedRoute?: string): Promise<string> {
  if (!isAccountId(expectedOwnerId)) throw new Error(PROFILE_UNAVAILABLE);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROFILE_TIMEOUT_MS);
  let data: { ok?: unknown; ownerId?: unknown; profile?: unknown; revision?: unknown } | null;
  try {
    const response = await fetch("/api/account/character", {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    });
    if (!response.ok) throw new Error(PROFILE_UNAVAILABLE);
    data = await response.json() as typeof data;
    if (data?.ok !== true || data.ownerId !== expectedOwnerId) throw new Error(PROFILE_UNAVAILABLE);
    let destination = "/character/create";
    if (data.profile !== null || data.revision !== null) {
      if (!data.profile || typeof data.profile !== "object" ||
          typeof data.revision !== "number" || !Number.isSafeInteger(data.revision) || data.revision < 1) {
        throw new Error(PROFILE_UNAVAILABLE);
      }
      // Use the existing catalog/draft parser for the stored profile, but only
      // load it on the saved-character path. A legacy absent optional outfit
      // is valid; do not silently accept an explicitly malformed M3 outfit.
      const { parseCharacterCreationDraft } = await import("../character/character-profile");
      const profile = parseCharacterCreationDraft(JSON.stringify(data.profile));
      if (!profile) throw new Error(PROFILE_UNAVAILABLE);
      const rawOutfit = (data.profile as Record<string, unknown>).m3Outfit;
      if ((profile.characterAssetId === "m3-drophunter" || profile.characterAssetId === "m3-neurohacker")
          && rawOutfit !== undefined) {
        const { isValidM3CreatorOutfit } = await import("../character/m3-creator-outfits");
        if (!isValidM3CreatorOutfit(profile.characterAssetId, rawOutfit)) throw new Error(PROFILE_UNAVAILABLE);
      }
      // Preserve intentional Room Browser deep links but not stale Creator links.
      destination = requestedRoute && /^\/rooms(?:\/|\?|$)/.test(requestedRoute) &&
          !requestedRoute.startsWith("//") && !requestedRoute.includes("\\") ? requestedRoute : "/rooms";
    }
    // A valid but delayed profile receipt can belong to an account which is
    // no longer signed in. Recheck the actual session immediately before routing.
    const active = await readVerifiedAccount(controller.signal);
    if (active.id !== expectedOwnerId) throw new Error(PROFILE_UNAVAILABLE);
    return destination;
  } catch {
    throw new Error(PROFILE_UNAVAILABLE);
  } finally {
    clearTimeout(timeout);
  }
}
