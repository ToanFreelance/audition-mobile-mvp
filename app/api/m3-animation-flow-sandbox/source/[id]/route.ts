import { CMU_PIN, WINDOWS } from "@/lib/m3-animation-flow-sandbox/fixtures";

import { ALLOWED_STUDIO_SOURCES } from "@/lib/m3-animation-flow-sandbox/studio";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ALLOWED_STUDIO_SOURCES.includes(id) && !Object.values(WINDOWS).some(window => window.id === id)) {
    return Response.json({ error: "CMU fixture not allowed" }, { status: 404 });
  }
  const subject = id.split("_")[0].padStart(3, "0");
  const path = `data/${subject}/${id}.bvh`;
  for (const url of [
    `https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/${CMU_PIN}/${path}`,
    `https://cdn.jsdelivr.net/gh/una-dinosauria/cmu-mocap@${CMU_PIN}/${path}`,
  ]) {
    try {
      const upstream = await fetch(url, { cache: "force-cache", signal: AbortSignal.timeout(6500) });
      if (!upstream.ok) continue;
      const text = await upstream.text();
      if (!text.startsWith("HIERARCHY") || !text.includes("MOTION")) continue;
      return new Response(text, { headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=86400, s-maxage=604800",
        "X-Animation-Source-Pin": CMU_PIN,
      } });
    } catch { /* Both mirrors point to the same immutable revision. */ }
  }
  return Response.json({ error: "CMU fixture unavailable; retry without a rig substitution" }, { status: 502 });
}
