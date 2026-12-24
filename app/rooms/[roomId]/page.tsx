import EntryWaitingRoom from "../../../components/entry/EntryWaitingRoom";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;
  // Server-derived presentation suppression only, never an authorization flag.
  // Mirror the authoritative route's exact Preview gate; no client inputs.
  const suppressLegacyAudioWarmup = process.env.DANCEUP_QG36_RETURN_V1 === "1"
    && process.env.VERCEL_ENV === "preview"
    && process.env.VERCEL_GIT_REPO_OWNER === "ToanFreelance"
    && process.env.VERCEL_GIT_REPO_SLUG === "audition-mobile-mvp"
    && process.env.VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8";
  return <EntryWaitingRoom roomId={roomId}
    key={suppressLegacyAudioWarmup ? "reviewed-qa-room" : undefined}
    suppressLegacyAudioWarmup={suppressLegacyAudioWarmup} />;
}
