import { getCharacterCatalogEntry, isAvailableCharacterChoice } from "./character-catalog";
import { type CharacterCreationProfileV1 } from "./character-profile";
import { parseM3LobbyAppearance } from "./m3-lobby-appearance";

const DRAFT_PREFIX = "audition.accountCharacterCreatorDraft.v1:";
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isCreatorAccountId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && ACCOUNT_ID.test(value);
}

// This is a same-tab editor draft, not an official or Guest character profile.
// Preserve the raw input (including a blank name) while validating the full look.
export function readAccountCreatorDraft(ownerId: string): CharacterCreationProfileV1 | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_PREFIX + ownerId);
    if (!raw || raw.length > 2048) return null;
    const data = JSON.parse(raw);
    if (data?.ownerId !== ownerId || !data.profile) return null;
    const draft = data.profile;
    if (draft.version !== 1 || (draft.characterAssetId !== "m3-drophunter" && draft.characterAssetId !== "m3-neurohacker")
      || typeof draft.name !== "string" || draft.name.length > 14) return null;
    const entry = getCharacterCatalogEntry(draft.characterAssetId);
    if (!entry?.creatorReady || entry.gender !== draft.gender
      || typeof draft.face !== "string" || !isAvailableCharacterChoice(entry.appearance.faces, draft.face)) return null;
    const look = parseM3LobbyAppearance(entry.id, draft);
    if (!look) return null;
    return { version: 1, gender: entry.gender, characterAssetId: entry.id,
      name: draft.name, face: draft.face, ...look };
  } catch { return null; }
}

export function storeAccountCreatorDraft(ownerId: string, profile: CharacterCreationProfileV1) {
  try { sessionStorage.setItem(DRAFT_PREFIX + ownerId, JSON.stringify({ ownerId, profile })); }
  catch { /* A disabled storage surface does not disable character creation. */ }
}

export function clearAccountCreatorDraft(ownerId: string) {
  try { sessionStorage.removeItem(DRAFT_PREFIX + ownerId); }
  catch { /* The server character remains authoritative. */ }
}
