import { isStageCatalogId, STAGE_CATALOG } from "../stage/stage-catalog";

// These persisted choices have labels but no W12 capture. They are not new options.
export const LEGACY_STAGES = [
  { id: "studio-81", name: "Studio 81", detail: "Classic neon club", icon: "◫" },
  { id: "neon-club", name: "Neon Club", detail: "Blue & magenta arena", icon: "◇" },
  { id: "purple-hall", name: "Purple Hall", detail: "Deep violet showcase", icon: "✦" },
  { id: "city-night", name: "City Night", detail: "Skyline dance floor", icon: "▤" },
] as const;

// Four immutable W12 WebGL captures; never derive a path from untrusted IDs.
export function getStagePickerThumbnail(stageId: string | null | undefined): string | undefined {
  switch (stageId) {
    case "bright-stage-v1":
    case "neon-stage-v1":
    case "basketball-court-v1":
    case "classroom-v1":
      return `/stage-picker/${stageId}.webp`;
    default:
      return undefined;
  }
}

// Resolve only an exact confirmed selection, never the runtime fallback for
// unknown, unverified or historical IDs.
export function getRoomStagePresentation(stageId: string | null | undefined) {
  if (isStageCatalogId(stageId) && STAGE_CATALOG[stageId].selectable) {
    return { id: stageId, name: STAGE_CATALOG[stageId].displayName, thumbnail: getStagePickerThumbnail(stageId) };
  }
  const legacy = LEGACY_STAGES.find(stage => stage.id === stageId);
  return legacy && { id: legacy.id, name: legacy.name, thumbnail: undefined };
}
