import { NextRequest, NextResponse } from "next/server";
import { isSameOrigin, propagateSession, resolveAccountSession, type AccountSession } from "../../../../lib/account-auth";
import { serverStorageRequest } from "../../../../lib/server-storage";
import { parseOwnProgression } from "../../../../multiplayer/progression-contract";
import { isAccountUuid } from "../../../../multiplayer/progression-frozen";

export const dynamic = "force-dynamic";
const DM22_OWN_INIT_IMPLEMENTATION_RELEASED = false; // Explicit hard stop until coordinated TEST activation.

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0" } });
}
export async function POST(request: NextRequest) {
  if (!DM22_OWN_INIT_IMPLEMENTATION_RELEASED || process.env.DM22_PROGRESSION_OWN_INIT_ENABLED !== "1") return json({ error: "Not found" }, 404);
  if (!isSameOrigin(request)) return json({ error: "Invalid request origin" }, 403);
  let session: AccountSession | null = null;
  const generic = () => propagateSession(json({ error: "Account progression unavailable." }, 503), session);
  try {
    if ((await request.text()).trim() !== "") return json({ error: "Unexpected request body" }, 400);
    session = await resolveAccountSession(request);
    if (!session || !isAccountUuid(session.user.id)) return json({ error: "Authentication required" }, 401);
    const response = await serverStorageRequest("/rest/v1/rpc/dm22_own_progression_init_v1", {
      method: "POST", body: JSON.stringify({ p_user_id: session.user.id }),
    });
    if (!response.ok) return generic();
    const progression = parseOwnProgression(await response.json());
    if (!progression) return generic();
    return propagateSession(json({ ok: true, progression }), session);
  } catch { return generic(); }
}
