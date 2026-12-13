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
